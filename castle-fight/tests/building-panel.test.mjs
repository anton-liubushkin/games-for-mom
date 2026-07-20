import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  closeBuildingPanel,
  createGame,
  hitTestBuilding,
  selectPlacedBuilding,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import * as ui from "../js/ui.js";
import { configureLocale } from "../js/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);
const locale = JSON.parse(
  readFileSync(join(root, "data/locales/ru.json"), "utf8"),
);
configureLocale(locale);
const { buildingPanelViewModel, rootBuildDefinitions } = ui;

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
  });
}

test("build menu contains only definitions without predecessors", () => {
  const roots = rootBuildDefinitions(human);
  assert.ok(roots.some((definition) => definition.id === "barracks"));
  assert.ok(roots.some((definition) => definition.id === "tiny_watch_tower"));
  assert.ok(!roots.some((definition) => definition.id === "stronghold"));
  assert.ok(roots.every((definition) => definition.predecessorId == null));
});

test("build menu orders root buildings by CF hotkey grid for any race", () => {
  const orc = JSON.parse(
    readFileSync(join(root, "data/orc.json"), "utf8"),
  );
  const roots = rootBuildDefinitions(orc);
  const hotkeys = roots.map((b) => b.hotkey).filter(Boolean);
  assert.deepEqual(hotkeys, ["Q", "W", "E", "R", "A", "S", "Y", "X", "D", "F"]);
  const humanRoots = rootBuildDefinitions(human);
  assert.equal(humanRoots[0].id, "barracks");
  assert.equal(humanRoots[1].id, "sniper_nest");
});

test("build cards display localized role labels", () => {
  const antiAir = [...human.buildings, ...human.upgrades].find(
    (definition) => definition.role === "aa",
  );
  assert.ok(antiAir, "Human anti-air building");

  assert.equal(typeof ui.buildCardViewModel, "function");
  assert.deepEqual(ui.buildCardViewModel(antiAir), {
    name: "Лагерь снайперов",
    role: "ПВО",
  });
});

test("building panel shows selected own building stats and upgrade blockers", () => {
  const state = fresh();
  const result = tryPlaceBuilding(state, "player", "chapel", {
    col: 0,
    row: 0,
  });
  assert.equal(result.ok, true);
  result.building.hp = 650;
  assert.equal(selectPlacedBuilding(state, "player", result.building.id), true);

  assert.deepEqual(buildingPanelViewModel(state), {
    id: result.building.id,
    name: "Часовня",
    hp: 650,
    maxHp: 1300,
    mana: 0,
    maxMana: 0,
    production: {
      visible: true,
      on: true,
      disabled: false,
      reason: null,
    },
    upgrades: [
      {
        id: "church",
        name: "Церковь",
        icon: "assets/icons/btnkeep.webp",
        gold: 260,
        lumber: 0,
        disabled: false,
        reason: null,
      },
    ],
  });

  state.player.eco.gold = 259;
  assert.equal(buildingPanelViewModel(state).upgrades[0].reason, "resources");
  assert.equal(buildingPanelViewModel(state).upgrades[0].disabled, true);
  state.player.eco.gold = 260;
  assert.equal(buildingPanelViewModel(state).upgrades[0].disabled, false);
});

test("building panel closes for enemy, missing, or cleared selection", () => {
  const state = fresh();
  const enemy = tryPlaceBuilding(state, "ai", "barracks", {
    col: 0,
    row: 0,
  }).building;
  assert.equal(selectPlacedBuilding(state, "player", enemy.id), false);
  assert.equal(buildingPanelViewModel(state), null);

  state.selectedPlacedBuildingId = "missing";
  assert.equal(buildingPanelViewModel(state), null);
  state.selectedPlacedBuildingId = null;
  assert.equal(buildingPanelViewModel(state), null);
});

test("own building hit testing selects reliably and explicit close clears focus", () => {
  const state = fresh();
  const building = tryPlaceBuilding(state, "player", "barracks", {
    col: 2,
    row: 0,
  }).building;

  assert.equal(
    hitTestBuilding(state, "player", building.x, building.y),
    building,
  );
  assert.equal(hitTestBuilding(state, "ai", building.x, building.y), null);
  assert.equal(selectPlacedBuilding(state, "player", building.id), true);
  closeBuildingPanel(state);
  assert.equal(state.selectedPlacedBuildingId, null);
});
