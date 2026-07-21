import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveSight,
  pickTarget,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { baseFrontX, laneYAt } from "../js/engine/map.js";
import {
  calculateAuraBonuses,
  createSkillRuntime,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace = human, aiRace = orc) {
  const state = createGame({
    human: playerRace,
    playerRace,
    aiRace,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: overrides.lane ?? 0,
    buildingId: null,
    mark: "?",
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function midfieldX(map) {
  return (baseFrontX(map, "player") + baseFrontX(map, "ai")) / 2;
}

test("midfield ground units on opposite lanes do not acquire each other", () => {
  const state = fresh();
  const x = midfieldX(state.map);
  const y0 = laneYAt(state.map, 0, x);
  // Sit inside MIN_SIGHT but beyond CROSS_LANE_ACQUIRE so only the midfield
  // cross-lane cap (not raw sight) is what blocks acquisition.
  const foeY = y0 + 700;
  const attacker = addUnit(state, "sniper", "player", x, y0, { lane: 0 });
  const foe = addUnit(state, "o002", "ai", x, foeY, { lane: 1 });
  const distance = Math.hypot(attacker.x - foe.x, attacker.y - foe.y);
  const sight = effectiveSight(state.unitsById.sniper, state.map.width);

  assert.ok(distance <= sight, "fixture must prove sight alone reaches the foe");
  assert.ok(distance > 400, "fixture must sit beyond midfield cross-lane cap");
  assert.equal(pickTarget(state, attacker, state.unitsById.sniper), null);
});

test("base-pocket ground can still acquire a diagonal tower on the other lane", () => {
  const state = fresh();
  const placed = tryPlaceBuilding(state, "ai", "o000", {
    col: state.map.frontCols,
    row: state.map.northRows + state.map.midRows,
  });
  assert.equal(placed.ok, true);
  const tower = placed.building;
  assert.equal(tower.lane, 1);

  // Stand close enough that MIN_SIGHT (900) still covers the diagonal.
  const attacker = addUnit(
    state,
    "sniper",
    "player",
    tower.x - 40,
    tower.y - 500,
    { lane: 0 },
  );
  const sight = effectiveSight(state.unitsById.sniper, state.map.width);
  const distance = Math.hypot(attacker.x - tower.x, attacker.y - tower.y);

  assert.ok(attacker.x >= baseFrontX(state.map, "ai"));
  assert.ok(distance <= sight, "diagonal tower must be inside base sight");
  assert.equal(pickTarget(state, attacker, state.unitsById.sniper)?.id, tower.id);
});

test("vampiric aura in midfield does not buff an ally on the opposite lane", () => {
  const state = fresh(undead, undead);
  const x = midfieldX(state.map);
  const vampire = addUnit(
    state,
    "h01U",
    "player",
    x,
    laneYAt(state.map, 0, x),
    { lane: 0 },
  );
  const ally = addUnit(
    state,
    "n00B",
    "player",
    x,
    laneYAt(state.map, 1, x),
    { lane: 1 },
  );
  const definitionFor = (unit) => state[unit.side].unitsById[unit.defId];

  const bonuses = calculateAuraBonuses(
    ally,
    [vampire],
    definitionFor,
    COMBAT_RANGE_SCALE,
  );

  assert.equal(bonuses.lifestealFraction, 0);
});
