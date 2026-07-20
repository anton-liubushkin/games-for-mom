import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveSight,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { cellWorldPos } from "../js/engine/map.js";
import {
  NORMAL_BUILDING_SIGHT_PX,
  TOWER_SIGHT_BONUS_PX,
  buildingSightRadius,
  collectVisionSources,
  isWorldVisible,
} from "../js/fog.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
  });
}

test("ordinary buildings use 300px sight; gun towers use range+50", () => {
  assert.equal(NORMAL_BUILDING_SIGHT_PX, 300);
  assert.equal(buildingSightRadius({}), 300);
  assert.equal(buildingSightRadius({ role: "melee" }), 300);
  assert.equal(
    buildingSightRadius({
      role: "tower",
      tower: { range: 950 },
    }),
    950 * COMBAT_RANGE_SCALE + TOWER_SIGHT_BONUS_PX,
  );
  // Artillery-style global range must not light the whole map.
  assert.equal(
    buildingSightRadius({
      role: "siege",
      tower: { range: 99999 },
    }),
    300,
  );
});

test("full player base strip is always visible without buildings", () => {
  const state = fresh();
  state.player.buildings = [];
  state.player.castleDefenders = [];
  const pos = cellWorldPos(state.map, "player", { col: 1, row: 1 });
  assert.equal(isWorldVisible(state, pos.x, pos.y, "player", []), true);
  // Lane corridor inside the base (not a build cell) stays revealed.
  assert.equal(
    isWorldVisible(state, state.map.playerCastle.x - 4, state.map.laneYs[0], "player", []),
    true,
  );
  // Behind the castle, near the map edge.
  assert.equal(isWorldVisible(state, 4, state.map.height / 2, "player", []), true);
  const midX = state.map.width / 2;
  const midY = state.map.height / 2;
  assert.equal(isWorldVisible(state, midX, midY, "player", []), false);
});

test("living units and buildings add vision circles", () => {
  const state = fresh();
  const placed = tryPlaceBuilding(state, "player", "barracks", {
    col: 0,
    row: 0,
  });
  assert.equal(placed.ok, true);
  const buildingR = buildingSightRadius(state.buildingsById.barracks);
  const sources = collectVisionSources(state, "player");
  assert.ok(sources.some((s) => Math.abs(s.r - buildingR) < 1e-6));

  const footman = state.unitsById.footman;
  state.units.push({
    id: "u1",
    defId: "footman",
    side: "player",
    hp: footman.hp,
    maxHp: footman.hp,
    x: state.map.width / 2,
    y: state.map.laneYs[0],
    lane: 0,
    mana: 0,
    maxMana: 0,
  });
  const unitR = effectiveSight(footman, state.map.width);
  const withUnit = collectVisionSources(state, "player");
  assert.ok(withUnit.some((s) => Math.abs(s.r - unitR) < 1e-6));
  assert.equal(
    isWorldVisible(
      state,
      state.map.width / 2,
      state.map.laneYs[0],
      "player",
      withUnit,
    ),
    true,
  );
});

test("dead units do not grant vision", () => {
  const state = fresh();
  // Fresh match starts with one castle archer — strip garrison for this check.
  state.player.castleDefenders = [];
  const before = collectVisionSources(state, "player").length;
  state.units.push({
    id: "u1",
    defId: "footman",
    side: "player",
    hp: 0,
    maxHp: 100,
    x: state.map.width / 2,
    y: state.map.laneYs[0],
    lane: 0,
  });
  const sources = collectVisionSources(state, "player");
  assert.equal(sources.length, before);
  assert.equal(
    isWorldVisible(state, state.map.width / 2, state.map.laneYs[0], "player", sources),
    false,
  );
});
