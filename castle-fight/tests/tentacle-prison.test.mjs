import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime, resolveOnHitAbilities } from "../js/engine/skills.js";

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

function addBuilding(state, defId, side, x, y) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: `${side}_${defId}_${state[side].buildings.length}`,
    defId,
    side,
    lane: 0,
    x,
    y,
    hp: definition.hp,
    maxHp: definition.hp,
    mana: definition.mana ?? 0,
    maxMana: definition.mana ?? 0,
    spawnTimer: 0,
    productionOn: false,
    ...createSkillRuntime(definition),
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
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Raised Tentacle combat stats come from raw war3map.w3u n01C", () => {
  const tentacle = corrupted.units.find((unit) => unit.id === "n01C");
  assert.ok(tentacle);
  assert.equal(tentacle.hp, 225);
  assert.equal(tentacle.damageBase, 14);
  assert.equal(tentacle.damageSides, 13);
  assert.equal(tentacle.damageMin, 14);
  assert.equal(tentacle.damageMax, 27);
  assert.equal(tentacle.attackType, "hero");
  assert.equal(tentacle.attackCooldown, 1);
  assert.equal(tentacle.range, 120);
  assert.equal(tentacle.armorType, "none");
  assert.equal(tentacle.armor, 0);
  assert.equal(tentacle.moveSpeed, 0);
  assert.equal(tentacle.bounty, 1);
  assert.equal(tentacle.canAttackAir, false);

  const extract = JSON.parse(
    readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
  );
  const extracted = extract.objectsById.n01C;
  assert.equal(extracted.attackBase, 14);
  assert.equal(extracted.attackSides, 13);
  assert.equal(extracted.attackCooldown, 1);
  assert.equal(extracted.attackRange, 120);
  assert.equal(extracted.attackType, "hero");

  const crit = tentacle.abilities.find(
    (ability) => ability.id === "critical_strike",
  );
  assert.ok(crit, "A050 lesser crit inherits base ACct defaults");
  assert.equal(crit.chance, 0.2);
  assert.equal(crit.damageMultiplier, 2);

  const a050 = extract.abilitiesById.A050;
  assert.equal(a050.parentId, "ACct");
  assert.equal(
    a050.modifications.some((mod) => mod.id === "Ocr1" || mod.id === "Ocr2"),
    false,
    "A050 must not override Ocr1/Ocr2 (inherits ACct 20%/2x)",
  );
});

test("Raised Tentacle A050 crit uses inherited ACct 20% / 2x on hit", () => {
  const tentacleDef = corrupted.units.find((unit) => unit.id === "n01C");
  const footman = human.units.find((unit) => unit.id === "footman");
  const crit = resolveOnHitAbilities(tentacleDef, footman, () => 0.19);
  assert.equal(crit.damageMultiplier, 2);
  const miss = resolveOnHitAbilities(tentacleDef, footman, () => 0.2);
  assert.equal(miss.damageMultiplier, 1);
});

test("Tentacle Prison ability data matches A04U mana cost and summon count", () => {
  const forgotten = corrupted.buildings.find((b) => b.id === "h04R");
  const prison = forgotten.abilities.find((a) => a.id === "tentacle_prison");
  assert.equal(prison.manaCost, 13);
  assert.equal(prison.cooldown, 12);
  assert.equal(prison.summonCount, 6);
  assert.equal(prison.summonUnitId, "n01C");
});

test("Tentacle Prison summons six Raised Tentacles around a random enemy", () => {
  const state = fresh(() => 0.01);
  const forgotten = addBuilding(state, "h04R", "player", 100, 200);
  forgotten.spellCds.tentacle_prison = 0;
  forgotten.mana = 40;
  addUnit(state, "footman", "ai", 400, 200);

  for (
    let i = 0;
    i < 40 && !state.units.some((unit) => unit.defId === "n01C");
    i += 1
  ) {
    tick(state, 0.25);
  }

  const tentacles = state.units.filter((unit) => unit.defId === "n01C");
  assert.equal(tentacles.length, 6, "must summon exactly six tentacles");
  assert.ok(tentacles.every((unit) => unit.side === "player"));
  assert.ok(tentacles.every((unit) => unit.maxHp === 225));
  assert.ok(
    forgotten.spellCds.tentacle_prison > 10,
    "12s cooldown from A04U tooltip",
  );
});
