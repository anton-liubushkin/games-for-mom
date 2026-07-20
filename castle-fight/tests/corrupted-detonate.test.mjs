import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE, createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function aoeRadius(raw) {
  return (raw / 2) * COMBAT_RANGE_SCALE;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: corrupted,
    playerRace: corrupted,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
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

test("Infernal Tank (n01E) carries a wired Detonate ability matching CFDE tooltip", () => {
  const tank = corrupted.units.find((u) => u.id === "n01E");
  assert.equal(tank.name, "Infernal Tank");
  const detonate = tank.abilities.find((a) => a.id === "detonate");
  assert.ok(detonate, "Infernal Tank must carry a detonate-on-death ability");
  assert.equal(detonate.radius, 275);
  assert.equal(detonate.damage, 150);
});

test("infernalmachine (n01F) carries a wired Detonate ability with its own (lower) building-damage share", () => {
  const machine = corrupted.units.find((u) => u.id === "n01F");
  assert.equal(machine.name, "infernalmachine");
  const detonate = machine.abilities.find((a) => a.id === "detonate");
  assert.ok(detonate, "infernalmachine must carry a detonate-on-death ability");
  assert.equal(detonate.radius, 225);
  assert.equal(detonate.damage, 100);
  // CFDE map-extract A04V: Dda4 = 50 (50%), unlike n01E's A04Y Dda4 = 75 (75%, engine default).
  assert.equal(detonate.buildingDamageFactor, 0.5);
});

test("Infernal Tank detonates on death from ordinary combat damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const tank = addUnit(state, "n01E", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    attackTimer: 0,
  });
  const bystander = addUnit(state, "footman", "ai", 500 + aoeRadius(120), y, {
    id: "bystander",
    hp: 10000,
    maxHp: 10000,
  });
  killer.target = { type: "unit", id: tank.id };

  tick(state, 0.05);

  assert.ok(tank.hp <= 0, "Infernal Tank must die to the killer's attack");
  assert.ok(
    bystander.hp < bystander.maxHp,
    "a nearby enemy must take Detonate falloff damage when the Infernal Tank dies",
  );
});

test("infernalmachine detonates on death and Detonate is ground-only (flying units untouched)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const machine = addUnit(state, "n01F", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    attackTimer: 0,
  });
  const groundBystander = addUnit(state, "footman", "ai", 500 + aoeRadius(100), y, {
    id: "ground-bystander",
    hp: 10000,
    maxHp: 10000,
  });
  const flyingBystander = addUnit(state, "gryphon_rider", "ai", 500 + aoeRadius(100), y + 5, {
    id: "flying-bystander",
    hp: 10000,
    maxHp: 10000,
  });
  killer.target = { type: "unit", id: machine.id };

  tick(state, 0.05);

  assert.ok(machine.hp <= 0, "infernalmachine must die to the killer's attack");
  assert.ok(
    groundBystander.hp < groundBystander.maxHp,
    "a nearby ground enemy must take Detonate falloff damage",
  );
  assert.equal(
    flyingBystander.hp,
    flyingBystander.maxHp,
    "Detonate must not damage flying units (no 'air' in CFDE atar list)",
  );
});

test("Infernal Tank / infernalmachine Detonate does not grant enemy bounty on the self-inflicted portion", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01E", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: "player_n01E_0" };
  const goldBefore = state.ai.eco.gold;

  tick(state, 0.05);

  // The killer's attack legitimately grants bounty for the kill itself; Detonate's
  // splash damage on other units must not grant any *additional* bounty on its own.
  assert.ok(
    state.ai.eco.gold - goldBefore <= corrupted.units.find((u) => u.id === "n01E").bounty + 1,
    "Detonate splash must not grant extra bounty beyond the normal kill bounty",
  );
});
