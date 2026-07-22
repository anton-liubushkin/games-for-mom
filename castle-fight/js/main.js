import {
  createGame,
  selectBuilding,
  cancelPlacement,
  tryPlace,
  tick,
  snapCell,
  canPlaceBuildingFootprint,
  placementAnchorFromWorld,
  pointerInBuildZone,
  hitTestCastleSlot,
  openCastlePanel,
  closeCastlePanel,
  tryRecruitCastleDefender,
  hitTestBuilding,
  selectPlacedBuilding,
  closeBuildingPanel,
  toggleBuildingProduction,
  tryUpgradeBuilding,
} from "./engine/game.js";
import { pickPersonality, aiTryBuild } from "./engine/ai.js";
import { canAfford } from "./engine/economy.js";
import { preloadTerrainBackground, render } from "./render.js";
import { applyStaticI18n, createUi } from "./ui.js";
import { collectRosterIcons, preloadIcons } from "./icons.js";
import { buildingTooltipHtml } from "./tooltips.js";
import { hotkeyFromEvent } from "./hotkeys.js";
import {
  createCamera,
  edgeScrollVelocity,
  panCameraByScreen,
  resizeCamera,
  screenToWorld,
  zoomByFactor,
} from "./camera.js";
import {
  collectVisionSources,
  isPointVisibleToPlayer,
} from "./fog.js";
import { configureLocale, raceName } from "./i18n.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const matchScreen = document.getElementById("match-screen");
const stageWrap = matchScreen.querySelector(".stage-wrap");

let racesIndex = null;
/** @type {Record<string, object>} */
let racesById = {};
let combatTable;
let personalities;
let castleDefense;
let state = null;
let ghostCell = null;
let ghostValid = false;
let lastTs = 0;
let aiAcc = 0;
let running = false;
let camera = createCamera();
let dpr = 1;
/** @type {{ x: number, y: number } | null} */
let pointerInMatch = null;
const keysDown = new Set();

const ARROW_PAN_SPEED = 900;
const ZOOM_STEP = 1.12;

const ui = createUi({
  onPlay: (raceId) => startMatch(raceId),
  onRematch: () => startMatch(ui.getSelectedRaceId() ?? "human"),
  onSelectBuilding: (id) => {
    if (!state || state.phase !== "playing") return;
    closeCastlePanel(state);
    selectBuilding(state, id);
    ui.updateHud(state);
  },
  onRecruitDefender: (typeId) => {
    if (!state || state.phase !== "playing") return;
    const slot = state.selectedCastleSlot;
    tryRecruitCastleDefender(state, "player", typeId, slot);
    ui.updateHud(state);
  },
  onCloseCastlePanel: () => {
    if (!state) return;
    closeCastlePanel(state);
    ui.updateHud(state);
  },
  onToggleProduction: (buildingId) => {
    if (!state || state.phase !== "playing") return;
    toggleBuildingProduction(state, "player", buildingId);
    ui.updateHud(state);
  },
  onUpgradeBuilding: (buildingId, targetDefId) => {
    if (!state || state.phase !== "playing") return;
    tryUpgradeBuilding(state, "player", buildingId, targetDefId);
    ui.updateHud(state);
  },
  onCloseBuildingPanel: () => {
    if (!state) return;
    closeBuildingPanel(state);
    ui.updateHud(state);
  },
});

async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  return res.json();
}

async function boot() {
  let locale;
  [racesIndex, combatTable, personalities, castleDefense, locale] =
    await Promise.all([
      loadJson("./data/races.json"),
      loadJson("./data/combat-table.json"),
      loadJson("./data/ai-personalities.json"),
      loadJson("./data/castle-defense.json"),
      loadJson("./data/locales/ru.json"),
    ]);
  configureLocale(locale);
  applyStaticI18n();
  const loaded = await Promise.all(
    racesIndex.races.map(async (entry) => {
      const data = await loadJson(`./data/${entry.file}`);
      return [entry.raceId, data];
    }),
  );
  racesById = Object.fromEntries(loaded);
  const raceCards = racesIndex.races.map((entry) => ({
    ...entry,
    name: raceName(entry),
    icon: entry.icon ?? racesById[entry.raceId]?.buildings?.[0]?.icon,
  }));
  ui.renderRaceGrid(raceCards);
  await Promise.all([
    preloadIcons([
      ...raceCards.map((r) => r.icon),
      ...collectRosterIcons(castleDefense),
    ]),
    preloadTerrainBackground(),
  ]);
  ui.show("start");
  bindInput();
  requestAnimationFrame(frame);
}

function browserRng() {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return value[0] / 0x1_0000_0000;
}

function pickAiRace(rng, playerRaceId) {
  const ids = Object.keys(racesById);
  if (!ids.length) return racesById[playerRaceId];
  const pick = ids[Math.floor(rng() * ids.length)] ?? playerRaceId;
  return racesById[pick];
}

function startMatch(playerRaceId = "human") {
  const playerRace = racesById[playerRaceId] ?? racesById.human;
  if (!playerRace) {
    alert("Раса не загружена");
    return;
  }
  const rng = browserRng;
  const aiRace = pickAiRace(rng, playerRaceId);
  state = createGame({
    human: playerRace,
    playerRace,
    aiRace,
    combatTable,
    castleDefense,
    rng,
  });
  state.personality = pickPersonality(personalities, state.rng);
  ghostCell = null;
  ghostValid = false;
  aiAcc = 0;
  lastTs = 0;
  running = true;
  camera = createCamera();
  pointerInMatch = null;
  keysDown.clear();
  ui.resetPanel();
  ui.show("match");
  preloadIcons(collectRosterIcons(playerRace, aiRace, castleDefense));
  ui.updateHud(state);
  resizeCanvas();
}

/**
 * How much of the measured bottom chrome to reserve for fit/overscroll.
 * Full dock+margin felt ~1.5–2× too large in play.
 */
const BOTTOM_CHROME_INSET_FACTOR = 0.55;

function chromeInsets() {
  const matchRect = matchScreen.getBoundingClientRect();
  const hud = matchScreen.querySelector(".hud");
  const dock = document.getElementById("bottom-dock");

  let insetTop = 0;
  if (hud) {
    const hudRect = hud.getBoundingClientRect();
    // From match top through the HUD (includes its top margin).
    insetTop = Math.max(0, hudRect.bottom - matchRect.top);
  }

  let insetBottom = 0;
  if (dock && !dock.hidden) {
    const dockRect = dock.getBoundingClientRect();
    const raw = Math.max(0, matchRect.bottom - dockRect.top);
    insetBottom = raw * BOTTOM_CHROME_INSET_FACTOR;
  }

  return { insetTop, insetBottom };
}

function resizeCanvas() {
  if (!state) return;
  const rect = stageWrap.getBoundingClientRect();
  dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
  const viewW = Math.max(1, Math.floor(rect.width));
  const viewH = Math.max(1, Math.floor(rect.height));
  canvas.width = Math.floor(viewW * dpr);
  canvas.height = Math.floor(viewH * dpr);
  canvas.style.width = `${viewW}px`;
  canvas.style.height = `${viewH}px`;
  const insets = chromeInsets();
  resizeCamera(camera, {
    viewW,
    viewH,
    mapW: state.map.width,
    mapH: state.map.height,
    ...insets,
  });
}

function canvasCoords(ev) {
  const rect = canvas.getBoundingClientRect();
  return screenToWorld(camera, ev.clientX - rect.left, ev.clientY - rect.top);
}

function updatePointerFromEvent(ev) {
  const rect = matchScreen.getBoundingClientRect();
  const x = ev.clientX - rect.left;
  const y = ev.clientY - rect.top;
  if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    pointerInMatch = null;
    return;
  }
  pointerInMatch = { x, y };
}

function isZoomInKey(ev) {
  return (
    ev.code === "Equal" ||
    ev.code === "NumpadAdd" ||
    ev.key === "+" ||
    ev.key === "="
  );
}

function isZoomOutKey(ev) {
  return (
    ev.code === "Minus" ||
    ev.code === "NumpadSubtract" ||
    ev.key === "-" ||
    ev.key === "_"
  );
}

function bindInput() {
  matchScreen.addEventListener(
    "wheel",
    (ev) => {
      if (!state || state.phase !== "playing") return;
      ev.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const ax = ev.clientX - rect.left;
      const ay = ev.clientY - rect.top;
      if (ev.ctrlKey || ev.metaKey) {
        const factor = Math.exp(-ev.deltaY * 0.01);
        zoomByFactor(camera, factor, ax, ay);
      } else {
        panCameraByScreen(camera, ev.deltaX, ev.deltaY);
      }
    },
    { passive: false },
  );

  matchScreen.addEventListener("mousemove", updatePointerFromEvent);
  matchScreen.addEventListener("mouseleave", () => {
    pointerInMatch = null;
  });

  canvas.addEventListener("mousemove", (ev) => {
    updatePointerFromEvent(ev);
    if (!state || state.phase !== "playing") {
      ghostCell = null;
      ui.hideTooltip();
      return;
    }
    const { x, y } = canvasCoords(ev);

    if (state.selectedBuildingId) {
      const anchor = placementAnchorFromWorld(state, "player", x, y);
      ghostCell = anchor;
      if (!anchor) {
        // Still show a red ghost on the hovered cell when no 2×2 fits.
        ghostCell = snapCell(state, "player", x, y);
        ghostValid = false;
      } else {
        const def = state.buildingsById[state.selectedBuildingId];
        ghostValid =
          canPlaceBuildingFootprint(state, "player", anchor) &&
          canAfford(state.player.eco, def);
      }
      ui.hideTooltip();
      return;
    }

    ghostCell = null;
    let hovered =
      hitTestBuilding(state, "player", x, y) ||
      hitTestBuilding(state, "ai", x, y);
    if (
      hovered?.side === "ai" &&
      ui.isFogOfWarEnabled() &&
      !isPointVisibleToPlayer(
        state,
        hovered.x,
        hovered.y,
        collectVisionSources(state, "player"),
      )
    ) {
      hovered = null;
    }
    if (hovered) {
      const def = state.buildingsById[hovered.defId];
      ui.showTooltip(
        buildingTooltipHtml(def, state.unitsById),
        ev.clientX,
        ev.clientY,
      );
    } else {
      ui.hideTooltip();
    }
  });

  canvas.addEventListener("mouseleave", () => {
    ui.hideTooltip();
  });

  canvas.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    if (!state) return;
    cancelPlacement(state);
    closeCastlePanel(state);
    closeBuildingPanel(state);
    ghostCell = null;
    ui.updateHud(state);
  });

  canvas.addEventListener("mousedown", (ev) => {
    if (!state || state.phase !== "playing") return;
    const { x, y } = canvasCoords(ev);
    if (ev.button === 2) return;

    const castleSlot = hitTestCastleSlot(state, "player", x, y);
    if (castleSlot != null) {
      cancelPlacement(state);
      ghostCell = null;
      openCastlePanel(state, castleSlot);
      ui.updateHud(state);
      return;
    }

    const ownBuilding = hitTestBuilding(state, "player", x, y);
    if (ownBuilding) {
      cancelPlacement(state);
      ghostCell = null;
      selectPlacedBuilding(state, "player", ownBuilding.id);
      ui.updateHud(state);
      return;
    }

    closeBuildingPanel(state);
    if (!state.selectedBuildingId) {
      if (state.castlePanelOpen && !pointerInBuildZone(state, "player", x, y)) {
        closeCastlePanel(state);
      }
      ui.updateHud(state);
      return;
    }

    if (!pointerInBuildZone(state, "player", x, y)) {
      cancelPlacement(state);
      ghostCell = null;
      ui.updateHud(state);
      return;
    }

    const cell = placementAnchorFromWorld(state, "player", x, y);
    if (!cell) return;
    const res = tryPlace(state, cell);
    if (res.ok) ui.updateHud(state);
  });

  window.addEventListener("keydown", (ev) => {
    if (!state || state.phase !== "playing") return;

    if (ev.code.startsWith("Arrow")) {
      keysDown.add(ev.code);
      ev.preventDefault();
      return;
    }

    if (isZoomInKey(ev)) {
      ev.preventDefault();
      zoomByFactor(camera, ZOOM_STEP);
      return;
    }
    if (isZoomOutKey(ev)) {
      ev.preventDefault();
      zoomByFactor(camera, 1 / ZOOM_STEP);
      return;
    }

    const key = hotkeyFromEvent(ev);
    if (key === "Escape") {
      cancelPlacement(state);
      closeCastlePanel(state);
      closeBuildingPanel(state);
      ghostCell = null;
      ui.updateHud(state);
      return;
    }
    const building = Object.values(state.buildingsById).find(
      (definition) =>
        state.buildableBuildingIds.has(definition.id) &&
        definition.hotkey === key,
    );
    if (building) {
      closeCastlePanel(state);
      selectBuilding(state, building.id);
      ui.updateHud(state);
    }
  });

  window.addEventListener("keyup", (ev) => {
    keysDown.delete(ev.code);
  });

  window.addEventListener("blur", () => {
    keysDown.clear();
    pointerInMatch = null;
  });

  window.addEventListener("resize", resizeCanvas);
}

function tickCamera(dt) {
  let dx = 0;
  let dy = 0;
  if (keysDown.has("ArrowLeft")) dx -= ARROW_PAN_SPEED * dt;
  if (keysDown.has("ArrowRight")) dx += ARROW_PAN_SPEED * dt;
  if (keysDown.has("ArrowUp")) dy -= ARROW_PAN_SPEED * dt;
  if (keysDown.has("ArrowDown")) dy += ARROW_PAN_SPEED * dt;
  if (pointerInMatch) {
    const { vx, vy } = edgeScrollVelocity(
      pointerInMatch.x,
      pointerInMatch.y,
      camera.viewW,
      camera.viewH,
    );
    dx += vx * dt;
    dy += vy * dt;
  }
  if (dx !== 0 || dy !== 0) panCameraByScreen(camera, dx, dy);
}

function frame(ts) {
  requestAnimationFrame(frame);
  if (!running || !state) return;

  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  dt = Math.min(dt, 0.05);

  if (state.phase === "playing") {
    tickCamera(dt);
    tick(state, dt);
    aiAcc += dt;
    if (aiAcc >= 1.4) {
      aiAcc = 0;
      aiTryBuild(state, state.personality);
    }
    ui.updateHud(state);
    if (state.phase === "ended") {
      running = false;
      ui.showEnd(state.winner);
    }
  }

  render(ctx, state, {
    ghostCell,
    ghostValid,
    camera,
    dpr,
    fogOfWar: ui.isFogOfWarEnabled(),
  });
}

boot().catch((err) => {
  console.error(err);
  alert("Не удалось загрузить данные игры. См. консоль.");
});
