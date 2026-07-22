import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, COMBAT_RANGE_SCALE } from "../js/engine/game.js";
import { createSkillRuntime, towerSplashZones } from "../js/engine/skills.js";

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

test("Icy Tower splash rings match war3map.w3u h03Q ua1f/ua1h/ua1q", () => {
  const tower = northern.buildings.find((b) => b.id === "h03Q");
  assert.equal(tower.tower.fullRadius, 35);
  assert.equal(tower.tower.halfRadius, 65);
  assert.equal(tower.tower.quarterRadius, 120);
  assert.equal(tower.tower.splash, 120);
  const splash = tower.abilities.find((a) => a.id === "splash_damage");
  assert.ok(splash);
  assert.equal(splash.fullRadius, 35);
  assert.equal(splash.halfRadius, 65);
  assert.equal(splash.quarterRadius, 120);
  const zones = towerSplashZones(tower.tower, COMBAT_RANGE_SCALE);
  assert.equal(zones.full, (35 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(zones.half, (65 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(zones.quarter, (120 / 2) * COMBAT_RANGE_SCALE);
});

test("Icy Tower splash damages a nearby foe and Chilling Attack slows whoever it hits", () => {
  const state = fresh();
  const tower = addBuilding(state, "h03Q", "player", 500, 500);
  const foe = addUnit(state, "footman", "ai", 700, 500, {
    id: "foe",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  // The authored 120-wu diameter gives a 60-wu outer splash radius.
  // Root fixtures so icon-sized separation cannot shove splashFoe out of the ring.
  const splashFoe = addUnit(state, "footman", "ai", 718, 500, {
    id: "splashFoe",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });

  for (let i = 0; i < 15; i += 1) tick(state, 0.1);

  assert.ok(foe.hp < foe.maxHp, "the tower should have hit the enemy");
  assert.ok(foe.statuses?.slow, "the enemy should be chilled after being hit");
  assert.ok(
    splashFoe.hp < splashFoe.maxHp,
    "a unit within the outer splash ring should take splash damage",
  );
  assert.ok(splashFoe.statuses?.slow, "splash victims also get Chilling Attack");
});
