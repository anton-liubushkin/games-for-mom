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

test("Frost Launcher's Frost Bolt targets an enemy STRUCTURE, dealing chaos damage and freezing (disabling) it", () => {
  const state = fresh();
  const launcher = addBuilding(state, "h048", "player", 500, 500, { mana: 15, maxMana: 15 });
  const enemyTower = addBuilding(state, "tiny_watch_tower", "ai", 900, 500, {
    id: "enemyTower",
    hp: 100000,
    maxHp: 100000,
  });
  // A random enemy unit should never be a valid Frost Bolt target.
  const decoyUnit = addUnit(state, "footman", "ai", 505, 500, {
    id: "decoyUnit",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.1);
  for (let i = 0; i < 80 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(enemyTower.hp < enemyTower.maxHp, "the enemy structure should take chaos damage");
  assert.ok(
    (Number(enemyTower.statuses?.disabled) || 0) > 0,
    "the enemy structure should be frozen (disabled)",
  );
  assert.equal(decoyUnit.hp, decoyUnit.maxHp, "Frost Bolt must never hit a unit directly");
});

test("Greater Frost Launcher's Greater Frost Bolt freezes and damages everything (units + buildings) in its AoE", () => {
  const state = fresh();
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  const launcher = addBuilding(state, "h03L", "player", 500, 500, { mana: 18, maxMana: 18 });
  // footprint:1 — stub towers are not grid-placed; keep solids small so a unit
  // can sit in the scaled ~100-wu bolt AoE without being ejected every tick.
  const primaryTower = addBuilding(state, "tiny_watch_tower", "ai", 900, 500, {
    id: "primaryTower",
    hp: 100000,
    maxHp: 100000,
    footprint: 1,
  });
  const nearbyTower = addBuilding(state, "tiny_watch_tower", "ai", 910, 500, {
    id: "nearbyTower",
    hp: 100000,
    maxHp: 100000,
    footprint: 1,
  });
  const nearbyUnitFoe = addUnit(state, "footman", "ai", 820, 500, {
    id: "nearbyUnitFoe",
    hp: 100000,
    maxHp: 100000,
  });
  const farAwayTower = addBuilding(state, "tiny_watch_tower", "ai", 500, 900, {
    id: "farAwayTower",
    hp: 100000,
    maxHp: 100000,
    footprint: 1,
  });

  tick(state, 0.1);
  for (let i = 0; i < 80 && state.projectiles?.length; i += 1) {
    nearbyUnitFoe.x = 820;
    nearbyUnitFoe.y = 500;
    tick(state, 0.05);
  }

  assert.ok(primaryTower.hp < primaryTower.maxHp, "the struck structure takes damage");
  assert.ok(
    (Number(primaryTower.statuses?.disabled) || 0) > 0,
    "the struck structure is frozen (disabled)",
  );
  assert.ok(
    nearbyTower.hp < nearbyTower.maxHp,
    "a nearby building within the 200-range AoE should also take damage",
  );
  assert.ok(
    (Number(nearbyTower.statuses?.disabled) || 0) > 0,
    "a nearby building within the AoE should also be frozen",
  );
  assert.ok(
    nearbyUnitFoe.hp < nearbyUnitFoe.maxHp,
    "a nearby unit within the AoE ('freezes everything') should also take damage",
  );
  assert.ok(
    (Number(nearbyUnitFoe.statuses?.stun) || 0) > 0,
    "a nearby unit within the AoE should also be frozen (stunned)",
  );
  assert.equal(
    farAwayTower.hp,
    farAwayTower.maxHp,
    "a building far outside the AoE must be untouched",
  );
});

test("Greater Frost Bolt still applies AoE at impact point when the primary structure dies mid-flight", () => {
  const state = fresh();
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  addBuilding(state, "h03L", "player", 500, 500, { mana: 18, maxMana: 18 });
  const primaryTower = addBuilding(state, "tiny_watch_tower", "ai", 900, 500, {
    id: "primaryTower",
    hp: 100000,
    maxHp: 100000,
    footprint: 1,
  });
  const nearbyTower = addBuilding(state, "tiny_watch_tower", "ai", 910, 500, {
    id: "nearbyTower",
    hp: 100000,
    maxHp: 100000,
    footprint: 1,
  });
  const nearbyUnitFoe = addUnit(state, "footman", "ai", 820, 500, {
    id: "nearbyUnitFoe",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.1);
  assert.ok(state.projectiles?.length, "Greater Frost Bolt should spawn a projectile");
  primaryTower.hp = 0;

  for (let i = 0; i < 80 && state.projectiles?.length; i += 1) {
    nearbyUnitFoe.x = 820;
    nearbyUnitFoe.y = 500;
    tick(state, 0.05);
  }

  assert.equal(primaryTower.hp, 0, "the dead primary should not be re-damaged");
  assert.ok(
    nearbyTower.hp < nearbyTower.maxHp,
    "a nearby building should still take AoE damage at the impact point",
  );
  assert.ok(
    (Number(nearbyTower.statuses?.disabled) || 0) > 0,
    "a nearby building should still be frozen by the AoE",
  );
  assert.ok(
    nearbyUnitFoe.hp < nearbyUnitFoe.maxHp,
    "a nearby unit should still take AoE damage at the impact point",
  );
  assert.ok(
    (Number(nearbyUnitFoe.statuses?.stun) || 0) > 0,
    "a nearby unit should still be stunned by the AoE",
  );
});

test("Plain Frost Bolt is a no-op when the primary structure dies mid-flight", () => {
  const state = fresh();
  addBuilding(state, "h048", "player", 500, 500, { mana: 15, maxMana: 15 });
  const primaryTower = addBuilding(state, "tiny_watch_tower", "ai", 900, 500, {
    id: "primaryTower",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.1);
  assert.ok(state.projectiles?.length, "Frost Bolt should spawn a projectile");
  primaryTower.hp = 0;

  for (let i = 0; i < 80 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.equal(primaryTower.hp, 0, "the dead primary should remain untouched");
  assert.equal(
    Number(primaryTower.statuses?.disabled) || 0,
    0,
    "the dead primary should not be frozen",
  );
});
