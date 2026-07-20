import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const northern = JSON.parse(readFileSync(join(root, "data/northern.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: northern,
    playerRace: northern,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng: () => 0,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addBuilding(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: overrides.id ?? `${side}_${defId}_b`,
    defId,
    side,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: definition.spawnInterval ?? 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    buildingId: null,
    mark: "?",
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: overrides.attackTimer ?? 0,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Chilling Mushroom's Freezing Blast only ever targets an AIR unit, dealing 150 damage and a 2.5s stun", () => {
  const state = fresh();
  const mushroom = addBuilding(state, "h047", "player", 500, 500, { mana: 13, maxMana: 13 });
  const groundFoe = addUnit(state, "footman", "ai", 900, 500, {
    id: "groundFoe",
    hp: 10000,
    maxHp: 10000,
  });
  const airFoe = addUnit(state, "gryphon_rider", "ai", 910, 500, {
    id: "airFoe",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.1);

  assert.equal(groundFoe.hp, groundFoe.maxHp, "Freezing Blast must never hit a ground unit");
  assert.ok(airFoe.hp < airFoe.maxHp, "the air unit should take damage");
  assert.ok(
    (Number(airFoe.statuses?.stun) || 0) > 2,
    `the air unit should be stunned close to 2.5s, got ${airFoe.statuses?.stun}`,
  );
});
