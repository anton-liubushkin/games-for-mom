import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import {
  bouncingAttackParams,
  createSkillRuntime,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const elemental = JSON.parse(
  readFileSync(join(root, "data/elemental.json"), "utf8"),
);
const nature = JSON.parse(readFileSync(join(root, "data/nature.json"), "utf8"));
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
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

function fresh(playerRace, rng = () => 0.99) {
  const state = createGame({
    human: playerRace,
    playerRace,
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
  assert.ok(definition, `missing unit ${defId}`);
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
  state.unitIndex = null;
  state.effectiveStatsCache?.clear();
  return unit;
}

function addBuilding(state, defId, side, x, y) {
  const definition = state[side].buildingsById[defId];
  assert.ok(definition, `missing building ${defId}`);
  const building = {
    id: `${side}_${defId}`,
    defId,
    side,
    lane: 0,
    cell: { col: 0, row: 0 },
    x,
    y,
    hp: definition.hp,
    maxHp: definition.hp,
    ...createSkillRuntime(definition),
  };
  state[side].buildings.push(building);
  state[side].buildingsById[building.id] = building;
  return building;
}

test("bouncingAttackParams reads tooltip text when numeric fields are absent", () => {
  const params = bouncingAttackParams({
    rawDescription:
      "This unit's attacks can hit up to 4 enemies, dealing 25% less damage on each bounce",
  });
  assert.equal(params.maxTargets, 4);
  assert.equal(params.damageReductionPerBounce, 0.25);
  assert.equal(params.bounceRange, 0);
});

test("bouncingAttackParams prefers authored bounceRange from war3map ua1f", () => {
  const params = bouncingAttackParams({
    maxTargets: 3,
    damageReductionPerBounce: 0.3,
    bounceRange: 450,
  });
  assert.equal(params.bounceRange, 450);
});

test("Greater Elemental of Water Illusion spawns a frailer copy on hit", () => {
  const state = fresh(elemental, () => 0.01); // force illusion proc
  const water = addUnit(state, "h02Y", "player", 200, 200);
  const foe = addUnit(state, "footman", "ai", 220, 200, { hp: 500, maxHp: 500 });
  water.target = { kind: "unit", id: foe.id };
  water.attackTimer = 0;

  const before = state.units.filter((u) => u.side === "player").length;
  for (let i = 0; i < 40 && state.units.filter((u) => u.isIllusion).length === 0; i += 1) {
    tick(state, 0.05);
  }
  const illusions = state.units.filter((u) => u.isIllusion);
  assert.ok(illusions.length >= 1, "illusion must spawn from on-hit proc");
  assert.ok(
    state.units.filter((u) => u.side === "player").length > before,
    "illusion adds an ally unit",
  );
  assert.equal(illusions[0].statuses.illusion.damageBonus, -0.4);
  assert.equal(illusions[0].statuses.illusion.damageTakenBonus, 1);
});

test("Greater Elemental of Fire Split replaces the unit after 15 attacks", () => {
  const state = fresh(elemental, () => 0.99);
  const fire = addUnit(state, "u00F", "player", 200, 200);
  const foe = addUnit(state, "footman", "ai", 250, 200, {
    hp: 20000,
    maxHp: 20000,
  });
  fire.target = { kind: "unit", id: foe.id };
  fire.attackTimer = 0;
  fire.attackCount = 14;

  for (let i = 0; i < 30 && state.units.some((u) => u.id === fire.id); i += 1) {
    tick(state, 0.05);
  }
  assert.ok(
    !state.units.some((u) => u.id === fire.id),
    "original unit is replaced on split",
  );
  const copies = state.units.filter(
    (u) => u.side === "player" && u.defId === "u00F" && !u.isIllusion,
  );
  assert.equal(copies.length, 2, "split must produce two identical copies");
});

test("Feral Rage buffs Ancient Bear damage after being hit", () => {
  const state = fresh(nature, () => 0.01); // force feral rage proc
  const bear = addUnit(state, "n02B", "player", 200, 200);
  const foe = addUnit(state, "footman", "ai", 220, 200);
  foe.target = { kind: "unit", id: bear.id };
  foe.attackTimer = 0;

  for (let i = 0; i < 40 && !bear.statuses?.feral_rage; i += 1) {
    tick(state, 0.05);
  }
  assert.ok(bear.statuses?.feral_rage, "feral rage status must apply on being hit");
  assert.equal(bear.statuses.feral_rage.damageBonus, 0.3);
  assert.ok(bear.statuses.feral_rage.remaining > 0);
});

test("Decaying Attack Death and Decay drains max-HP over time in a zone", () => {
  // Force the secondary (Death and Decay) roll: soul steal chance fails,
  // secondaryChance succeeds.
  let roll = 0;
  const state = fresh(undead, () => {
    roll += 1;
    // First resolveOnHitAbilities chance() for soul steal → fail (>=0.15)
    // Second chance() for secondaryChance → succeed (<0.1)
    if (roll === 1) return 0.99;
    if (roll === 2) return 0.01;
    return 0.99;
  });
  const lich = addUnit(state, "u00D", "player", 200, 200);
  const primary = addUnit(state, "footman", "ai", 220, 200, {
    hp: 1000,
    maxHp: 1000,
  });
  const neighbor = addUnit(state, "footman", "ai", 230, 200, {
    hp: 1000,
    maxHp: 1000,
  });
  lich.target = { kind: "unit", id: primary.id };
  lich.attackTimer = 0;

  for (let i = 0; i < 40 && state.hazards.length === 0; i += 1) {
    tick(state, 0.05);
  }
  assert.ok(state.hazards.length >= 1, "Death and Decay must spawn a hazard");
  const hazard = state.hazards[0];
  assert.ok(hazard.maxHpDrainPerSecond > 0);
  assert.ok(hazard.radius > 0);

  const before = neighbor.hp;
  tick(state, 1);
  assert.ok(
    neighbor.hp < before,
    "zone must drain a nearby enemy's max-HP fraction",
  );
});

test("Instability banks damage and explodes at 680 on the nearest enemy", () => {
  const state = fresh(elemental, () => 0.99);
  const wind = addUnit(state, "o00E", "player", 200, 200, {
    hp: 1300,
    maxHp: 1300,
  });
  const foe = addUnit(state, "footman", "ai", 240, 200, {
    hp: 2000,
    maxHp: 2000,
  });
  const before = foe.hp;

  // Force the bank just under threshold; next incoming hit triggers the burst.
  wind.instabilityBank = 679;
  foe.target = { kind: "unit", id: wind.id };
  foe.attackTimer = 0;
  for (let i = 0; i < 20 && foe.hp >= before; i += 1) {
    tick(state, 0.05);
  }
  assert.ok(foe.hp < before, "instability explosion must damage the nearest foe");
  assert.ok(
    (wind.instabilityBank ?? 0) < 680,
    "bank is consumed down below the threshold after firing",
  );
});

test("Touch of Pain kill spawns Ghost of Sorrow from map-extract stats", () => {
  const ghostDef = corrupted.units.find((u) => u.id === "n03C");
  assert.ok(ghostDef, "Ghost of Sorrow must exist in corrupted roster");
  assert.equal(ghostDef.hp, 390);
  assert.equal(ghostDef.armor, 6);
  assert.equal(ghostDef.damage, 44);
  assert.equal(ghostDef.damageBase, 44);
  assert.equal(ghostDef.attackCooldown, 1.2);
  assert.equal(ghostDef.attackType, "magic");
  assert.equal(ghostDef.armorType, "none");

  const state = fresh(corrupted, () => 0.01);
  const well = addBuilding(state, "h04K", "player", 100, 200);
  well.spellCds.touch_of_pain = 0;
  well.mana = 40;
  // One weak enemy that dies to the 160 spell bolt.
  addUnit(state, "footman", "ai", 400, 200, { hp: 50, maxHp: 200 });

  for (let i = 0; i < 40 && !state.units.some((u) => u.defId === "n03C"); i += 1) {
    tick(state, 0.25);
  }
  const ghosts = state.units.filter((u) => u.defId === "n03C");
  assert.equal(ghosts.length, 1, "kill must spawn exactly one Ghost of Sorrow");
  assert.equal(ghosts[0].side, "player");
  assert.equal(ghosts[0].maxHp, 390);
});
