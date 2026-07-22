/**
 * DOM wiring for screens, build panel, and castle garrison panel.
 */
import { canAfford } from "./engine/economy.js";
import {
  buildingProductionToggleReason,
  buildingUpgradeReason,
  castleItemCost,
} from "./engine/game.js";
import {
  buildingTooltipHtml,
  createTooltipHost,
  resourceTooltipHtml,
} from "./tooltips.js";
import { entityName, raceName, roleName, uiText } from "./i18n.js";

/**
 * Applies the configured locale catalog to every static text node marked
 * with `data-i18n="<ui key>"`, so the catalog becomes the runtime single
 * source of truth once `configureLocale` has run. Markup keeps the Russian
 * text authored in index.html so the first paint never flashes an
 * unlocalized/English placeholder while the catalog is still loading.
 * @param {ParentNode} [root]
 */
export function applyStaticI18n(root = document) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    el.textContent = uiText(el.dataset.i18n);
  }
}

/**
 * CFDE build-card order (matches curated Human toolbar):
 * Q W E R / A S / Y X / D F, then other hotkeys, then no-hotkey (Tiny, etc.).
 */
export const BUILD_MENU_HOTKEY_ORDER = [
  "Q",
  "W",
  "E",
  "R",
  "A",
  "S",
  "Y",
  "X",
  "D",
  "F",
  "Z",
  "C",
  "V",
];

function buildMenuSortKey(definition) {
  const hotkey = String(definition?.hotkey ?? "").toUpperCase();
  const idx = BUILD_MENU_HOTKEY_ORDER.indexOf(hotkey);
  const hotkeyRank = idx >= 0 ? idx : BUILD_MENU_HOTKEY_ORDER.length;
  const name = String(definition?.name ?? "");
  return { hotkeyRank, name };
}

export function rootBuildDefinitions(roster) {
  return [...(roster.buildings ?? []), ...(roster.upgrades ?? [])]
    .filter((definition) => definition.predecessorId == null)
    .sort((a, b) => {
      const ka = buildMenuSortKey(a);
      const kb = buildMenuSortKey(b);
      if (ka.hotkeyRank !== kb.hotkeyRank) return ka.hotkeyRank - kb.hotkeyRank;
      return ka.name.localeCompare(kb.name);
    });
}

export function buildCardViewModel(definition) {
  return {
    name: entityName(definition),
    role: definition?.role ? roleName(definition.role) : "—",
  };
}

export function buildingPanelViewModel(state, side = "player") {
  const id = state.selectedPlacedBuildingId;
  if (!id) return null;
  const building = state[side].buildings.find(
    (candidate) => candidate.id === id && candidate.hp > 0,
  );
  if (!building) return null;
  const definition = state.buildingsById[building.defId];
  if (!definition) return null;

  const toggleReason = buildingProductionToggleReason(
    state,
    side,
    building.id,
  );
  return {
    id: building.id,
    name: entityName(definition),
    hp: building.hp,
    maxHp: building.maxHp,
    mana: building.mana,
    maxMana: building.maxMana,
    production: {
      visible: toggleReason !== "not-production",
      on: building.productionOn === true,
      disabled: toggleReason != null,
      reason: toggleReason,
    },
    upgrades: (definition.upgradeToIds ?? []).map((targetId) => {
      const target = state.buildingsById[targetId];
      const reason = buildingUpgradeReason(state, side, building.id, targetId);
      return {
        id: targetId,
        name: entityName(target ?? { id: targetId }),
        icon: target?.icon ?? null,
        gold: Number(target?.gold) || 0,
        lumber: Number(target?.lumber) || 0,
        disabled: reason != null,
        reason,
      };
    }),
  };
}

/**
 * @param {{
 *   onPlay: (playerRaceId: string) => void,
 *   onRematch: () => void,
 *   onSelectRace?: (raceId: string) => void,
 *   onSelectBuilding: (id: string) => void,
 *   onRecruitDefender: (typeId: string) => void,
 *   onCloseCastlePanel: () => void,
 *   onToggleProduction: (buildingId: string) => void,
 *   onUpgradeBuilding: (buildingId: string, targetDefId: string) => void,
 *   onCloseBuildingPanel: () => void,
 *   onToggleFogOfWar?: (enabled: boolean) => void
 * }} handlers
 */
export function createUi(handlers) {
  const start = document.getElementById("start-screen");
  const match = document.getElementById("match-screen");
  const end = document.getElementById("end-screen");
  const panel = document.getElementById("build-panel");
  const castlePanel = document.getElementById("castle-panel");
  const buildingPanel = document.getElementById("building-panel");
  const castleCount = document.getElementById("castle-def-count");
  const goldEl = document.getElementById("hud-gold");
  const lumberEl = document.getElementById("hud-lumber");
  const goldWrap = document.getElementById("hud-gold-wrap");
  const lumberWrap = document.getElementById("hud-lumber-wrap");
  const playerHp = document.getElementById("hud-player-hp");
  const aiHp = document.getElementById("hud-ai-hp");
  const aiLabel = document.getElementById("hud-ai-name");
  const aiRaceEl = document.getElementById("hud-ai-race");
  const playerRaceEl = document.getElementById("hud-player-race");
  const fogToggle = document.getElementById("hud-fog");
  const raceGrid = document.getElementById("race-grid");
  const playBtn = document.getElementById("btn-play");
  const endCard = document.getElementById("end-card");
  const endTitle = document.getElementById("end-title");
  const tips = createTooltipHost();

  let selectedRaceId = null;
  let panelBuiltFor = null;
  /** @type {object|null} */
  let tipState = null;
  let resourceTipsBound = false;

  function bindResourceTips() {
    if (resourceTipsBound) return;
    resourceTipsBound = true;
    if (goldWrap) {
      tips.bind(goldWrap, () =>
        tipState ? resourceTooltipHtml(tipState, "gold") : "",
      );
    }
    if (lumberWrap) {
      tips.bind(lumberWrap, () =>
        tipState ? resourceTooltipHtml(tipState, "lumber") : "",
      );
    }
  }

  function unitsByIdFrom(stateOrHuman) {
    if (stateOrHuman?.unitsById) return stateOrHuman.unitsById;
    const human = stateOrHuman?.human ?? stateOrHuman;
    return Object.fromEntries((human?.units ?? []).map((u) => [u.id, u]));
  }

  playBtn?.addEventListener("click", () => {
    if (!selectedRaceId) return;
    handlers.onPlay(selectedRaceId);
  });
  document.getElementById("btn-rematch")?.addEventListener("click", () => {
    if (selectedRaceId) handlers.onPlay(selectedRaceId);
    else handlers.onRematch?.();
  });

  function renderRaceGrid(races) {
    if (!raceGrid) return;
    raceGrid.innerHTML = "";
    for (const race of races) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "race-card";
      btn.dataset.raceId = race.raceId;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", "false");
      const icon = race.icon
        ? `<img src="${race.icon}" alt="" width="40" height="40" />`
        : "";
      btn.innerHTML = `${icon}<span>${raceName(race)}</span>`;
      btn.addEventListener("click", () => {
        selectedRaceId = race.raceId;
        for (const el of raceGrid.querySelectorAll(".race-card")) {
          const on = el.dataset.raceId === selectedRaceId;
          el.classList.toggle("selected", on);
          el.setAttribute("aria-selected", on ? "true" : "false");
        }
        if (playBtn) playBtn.disabled = false;
        handlers.onSelectRace?.(selectedRaceId);
      });
      raceGrid.appendChild(btn);
    }
    // Default: Human if present, else first.
    const prefer =
      races.find((r) => r.raceId === "human")?.raceId ?? races[0]?.raceId;
    if (prefer) {
      raceGrid.querySelector(`[data-race-id="${prefer}"]`)?.click();
    }
  }
  document
    .getElementById("btn-castle-close")
    ?.addEventListener("click", () => handlers.onCloseCastlePanel());
  fogToggle?.addEventListener("change", () => {
    handlers.onToggleFogOfWar?.(!!fogToggle.checked);
  });
  document
    .getElementById("btn-building-close")
    ?.addEventListener("click", () => handlers.onCloseBuildingPanel());

  panel.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-building-id]");
    if (!(btn instanceof HTMLElement)) return;
    const id = btn.dataset.buildingId;
    if (id) handlers.onSelectBuilding(id);
  });

  castlePanel?.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-defender-type]");
    if (!(btn instanceof HTMLElement)) return;
    const typeId = btn.dataset.defenderType;
    if (typeId) handlers.onRecruitDefender(typeId);
  });

  buildingPanel?.addEventListener("click", (ev) => {
    const toggle = ev.target.closest("[data-production-building]");
    if (toggle instanceof HTMLElement) {
      handlers.onToggleProduction(toggle.dataset.productionBuilding);
      return;
    }
    const upgrade = ev.target.closest("[data-upgrade-target]");
    if (!(upgrade instanceof HTMLElement)) return;
    handlers.onUpgradeBuilding(
      upgrade.dataset.buildingId,
      upgrade.dataset.upgradeTarget,
    );
  });

  function show(name) {
    start.classList.toggle("active", name === "start");
    match.classList.toggle("active", name === "match");
    end.classList.toggle("active", name === "end");
  }

  function ensurePanel(human) {
    if (panelBuiltFor === human) return;
    panelBuiltFor = human;
    panel.innerHTML = "";
    const unitsById = unitsByIdFrom(human);
    for (const b of rootBuildDefinitions(human)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "build-btn";
      btn.dataset.buildingId = b.id;
      const hotkey = b.hotkey ? `[${b.hotkey}] ` : "";
      const icon = b.icon
        ? `<img class="build-icon square" src="${b.icon}" alt="" width="28" height="28" />`
        : "";
      const model = buildCardViewModel(b);
      btn.innerHTML =
        `${icon}<span class="build-btn-text"><span>${hotkey}${model.name}</span>` +
        `<span class="cost">${b.gold}з · ${b.lumber}д · ${model.role}</span></span>`;
      tips.bind(btn, () => buildingTooltipHtml(b, unitsById));
      panel.appendChild(btn);
    }
  }

  function reasonText(reason) {
    const labels = {
      resources: "Недостаточно ресурсов",
      destroyed: "Здание разрушено",
      ownership: "Чужое здание",
      "invalid-target": "Недоступное улучшение",
      ended: "Матч завершён",
    };
    return labels[reason] ?? "";
  }

  let buildingPanelSignature = "";

  /** One dock slot: build menu XOR selected building XOR castle garrison. */
  function syncDockMode(state) {
    const buildingModel = buildingPanelViewModel(state);
    const castleOpen = !!state.castlePanelOpen;
    if (buildingPanel) buildingPanel.hidden = buildingModel == null;
    if (castlePanel) castlePanel.hidden = !(castleOpen && buildingModel == null);
    panel.hidden = buildingModel != null || castleOpen;
    return buildingModel;
  }

  function syncBuildingPanel(state, model) {
    if (!buildingPanel || !model) {
      buildingPanelSignature = "";
      return;
    }

    buildingPanel.querySelector("[data-building-name]").textContent = model.name;
    buildingPanel.querySelector("[data-building-hp]").textContent =
      `${Math.ceil(model.hp)} / ${Math.ceil(model.maxHp)}`;
    const manaRow = buildingPanel.querySelector("[data-building-mana-row]");
    manaRow.hidden = model.maxMana <= 0;
    buildingPanel.querySelector("[data-building-mana]").textContent =
      `${Math.ceil(model.mana)} / ${Math.ceil(model.maxMana)}`;

    const toggle = buildingPanel.querySelector("[data-production-building]");
    toggle.hidden = !model.production.visible;
    toggle.dataset.productionBuilding = model.id;
    toggle.disabled = model.production.disabled;
    toggle.textContent = model.production.on
      ? uiText("productionOn")
      : uiText("productionOff");
    toggle.title = reasonText(model.production.reason);

    // Rebuild upgrade buttons only when their actionable state changes.
    // Recreating them every frame drops in-flight clicks.
    const signature = JSON.stringify({
      id: model.id,
      upgrades: model.upgrades,
    });
    if (signature !== buildingPanelSignature) {
      buildingPanelSignature = signature;
      const upgrades = buildingPanel.querySelector("[data-building-upgrades]");
      upgrades.innerHTML = "";
      for (const upgrade of model.upgrades) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "build-btn";
        button.dataset.buildingId = model.id;
        button.dataset.upgradeTarget = upgrade.id;
        button.disabled = upgrade.disabled;
        button.title = reasonText(upgrade.reason);
        const icon = upgrade.icon
          ? `<img class="build-icon square" src="${upgrade.icon}" alt="" width="28" height="28" />`
          : "";
        button.innerHTML =
          `${icon}<span class="build-btn-text"><span>${upgrade.name}</span>` +
          `<span class="cost">${upgrade.gold}з · ${upgrade.lumber}д</span>` +
          (upgrade.reason
            ? `<span class="button-reason">${reasonText(upgrade.reason)}</span>`
            : "") +
          `</span>`;
        const targetDef = tipState?.buildingsById?.[upgrade.id];
        if (targetDef) {
          tips.bind(button, () =>
            buildingTooltipHtml(targetDef, unitsByIdFrom(tipState), {
              asUpgrade: true,
            }),
          );
        }
        upgrades.appendChild(button);
      }
      buildingPanel.querySelector("[data-no-upgrades]").hidden =
        model.upgrades.length > 0;
    } else {
      const upgrades = buildingPanel.querySelector("[data-building-upgrades]");
      for (const button of upgrades.querySelectorAll("[data-upgrade-target]")) {
        const upgrade = model.upgrades.find(
          (entry) => entry.id === button.dataset.upgradeTarget,
        );
        if (!upgrade) continue;
        button.disabled = upgrade.disabled;
        button.title = reasonText(upgrade.reason);
      }
    }
  }

  function syncPanel(state) {
    ensurePanel(state.playerRace ?? state.human);
    if (panel.hidden) return;
    const eco = state.player.eco;
    for (const btn of panel.querySelectorAll("[data-building-id]")) {
      const id = btn.dataset.buildingId;
      const def = state.buildingsById[id];
      if (!def) continue;
      btn.classList.toggle("active", state.selectedBuildingId === id);
      btn.disabled = !canAfford(eco, def);
    }
  }

  function syncCastlePanel(state) {
    if (!castlePanel || castlePanel.hidden) return;

    const max = state.castleDefense.maxDefenders;
    const n = state.player.castleDefenders.length;
    const slot = state.selectedCastleSlot ?? 0;
    const occupied = state.player.castleDefenders.some((d) => d.slot === slot);
    const occupant = state.player.castleDefenders.find((d) => d.slot === slot);
    const occName = occupant
      ? state.castleDefense.types[occupant.typeId]?.name ?? occupant.typeId
      : "пусто";
    castleCount.textContent = `ячейка ${slot + 1} · ${occName} · ${n} / ${max}`;

    const eco = state.player.eco;
    for (const btn of castlePanel.querySelectorAll("[data-defender-type]")) {
      const typeId = btn.dataset.defenderType;
      const def = state.castleDefense.types[typeId];
      if (!def) continue;
      const cost = castleItemCost(state, "player", typeId) ?? {
        gold: Number(def.gold) || 0,
        lumber: 0,
      };
      const canBuy =
        !occupied && n < max && canAfford(eco, cost);
      btn.disabled = !canBuy;
      const costEl = btn.querySelector(".cost");
      if (costEl) {
        costEl.textContent =
          cost.lumber > 0
            ? `${cost.gold}з / ${cost.lumber}д`
            : `${cost.gold}з`;
      }
      let img = btn.querySelector("img.build-icon");
      if (!img && def.icon) {
        img = document.createElement("img");
        img.className = "build-icon circle";
        img.width = 28;
        img.height = 28;
        img.alt = "";
        btn.prepend(img);
      }
      if (img && def.icon) img.src = def.icon;
    }
  }

  function updateHud(state) {
    tipState = state;
    bindResourceTips();
    goldEl.textContent = String(Math.floor(state.player.eco.gold));
    lumberEl.textContent = String(Math.floor(state.player.eco.lumber));
    playerHp.textContent = String(Math.max(0, Math.ceil(state.player.castleHp)));
    aiHp.textContent = String(Math.max(0, Math.ceil(state.ai.castleHp)));
    aiLabel.textContent = state.personality?.label ?? uiText("hudAi");
    if (playerRaceEl) {
      const playerRace = state.playerRace ?? state.human;
      playerRaceEl.textContent = playerRace ? raceName(playerRace) : "—";
    }
    if (aiRaceEl) {
      aiRaceEl.textContent = state.aiRace ? raceName(state.aiRace) : "—";
    }
    const buildingModel = syncDockMode(state);
    syncPanel(state);
    syncCastlePanel(state);
    syncBuildingPanel(state, buildingModel);
  }

  function showTooltip(html, clientX, clientY) {
    tips.show(html, clientX, clientY);
  }

  function hideTooltip() {
    tips.hide();
  }

  function resetPanel() {
    panelBuiltFor = null;
    panel.innerHTML = "";
    tipState = null;
    tips.hide();
    panel.hidden = false;
    if (castlePanel) castlePanel.hidden = true;
    if (buildingPanel) buildingPanel.hidden = true;
    buildingPanelSignature = "";
  }

  function showEnd(winner) {
    const win = winner === "player";
    endCard.classList.toggle("win", win);
    endCard.classList.toggle("lose", !win);
    endTitle.textContent = win ? uiText("victory") : uiText("defeat");
    show("end");
  }

  function isFogOfWarEnabled() {
    return !!fogToggle?.checked;
  }

  return {
    show,
    updateHud,
    showEnd,
    resetPanel,
    showTooltip,
    hideTooltip,
    isFogOfWarEnabled,
    renderRaceGrid,
    getSelectedRaceId: () => selectedRaceId,
  };
}
