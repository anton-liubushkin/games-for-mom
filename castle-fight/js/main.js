import { createGame, selectBuilding, cancelPlacement, tryPlace, tick, snapCell, pointerInBuildZone } from "./engine/game.js";
import { pickPersonality, aiTryBuild } from "./engine/ai.js";
import { render } from "./render.js";
import { createUi } from "./ui.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");

let human;
let combatTable;
let personalities;
let state = null;
let ghostCell = null;
let ghostValid = false;
let lastTs = 0;
let aiAcc = 0;
let running = false;

const ui = createUi({
  onPlay: startMatch,
  onRematch: startMatch,
  onSelectBuilding: (id) => {
    if (!state || state.phase !== "playing") return;
    selectBuilding(state, id);
    ui.updateHud(state);
  },
});

async function loadJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`Failed to load ${path}`);
  return res.json();
}

async function boot() {
  [human, combatTable, personalities] = await Promise.all([
    loadJson("./data/human.json"),
    loadJson("./data/combat-table.json"),
    loadJson("./data/ai-personalities.json"),
  ]);
  ui.show("start");
  bindInput();
  requestAnimationFrame(frame);
}

function startMatch() {
  const personality = pickPersonality(personalities, Math.random);
  state = createGame({ human, combatTable, personality });
  ghostCell = null;
  ghostValid = false;
  aiAcc = 0;
  lastTs = 0;
  running = true;
  ui.show("match");
  ui.updateHud(state);
  resizeCanvas();
}

function resizeCanvas() {
  if (!state) return;
  canvas.width = state.map.width;
  canvas.height = state.map.height;
}

function canvasCoords(ev) {
  const rect = canvas.getBoundingClientRect();
  const x = ((ev.clientX - rect.left) / rect.width) * canvas.width;
  const y = ((ev.clientY - rect.top) / rect.height) * canvas.height;
  return { x, y };
}

function bindInput() {
  canvas.addEventListener("mousemove", (ev) => {
    if (!state?.selectedBuildingId) {
      ghostCell = null;
      return;
    }
    const { x, y } = canvasCoords(ev);
    const cell = snapCell(state, "player", x, y);
    ghostCell = cell;
    if (!cell) {
      ghostValid = false;
      return;
    }
    const key = `${cell.col},${cell.row}`;
    const def = state.buildingsById[state.selectedBuildingId];
    ghostValid =
      !state.occupied.player.has(key) &&
      state.player.eco.gold >= def.gold &&
      state.player.eco.lumber >= def.lumber;
  });

  canvas.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    if (!state) return;
    cancelPlacement(state);
    ghostCell = null;
    ui.updateHud(state);
  });

  canvas.addEventListener("mousedown", (ev) => {
    if (!state || state.phase !== "playing") return;
    const { x, y } = canvasCoords(ev);
    if (ev.button === 2) return;

    if (!state.selectedBuildingId) return;

    if (!pointerInBuildZone(state, "player", x, y)) {
      cancelPlacement(state);
      ghostCell = null;
      ui.updateHud(state);
      return;
    }

    const cell = snapCell(state, "player", x, y);
    if (!cell) return;
    const res = tryPlace(state, cell);
    if (res.ok) {
      // keep same building selected for rapid build (WC3-like)
      ui.updateHud(state);
    }
  });

  window.addEventListener("keydown", (ev) => {
    if (!state || state.phase !== "playing") return;
    if (ev.key === "Escape") {
      cancelPlacement(state);
      ghostCell = null;
      ui.updateHud(state);
      return;
    }
    const key = ev.key.toUpperCase();
    const building = human.buildings.find((b) => b.hotkey === key);
    if (building) {
      selectBuilding(state, building.id);
      ui.updateHud(state);
    }
  });

  window.addEventListener("resize", resizeCanvas);
}

function frame(ts) {
  requestAnimationFrame(frame);
  if (!running || !state) return;

  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  dt = Math.min(dt, 0.05);

  if (state.phase === "playing") {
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

  render(ctx, state, { ghostCell, ghostValid });
}

boot().catch((err) => {
  console.error(err);
  alert("Не удалось загрузить данные игры. См. консоль.");
});
