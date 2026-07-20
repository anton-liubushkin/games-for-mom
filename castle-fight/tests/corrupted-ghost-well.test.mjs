import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, COMBAT_RANGE_SCALE } from "../js/engine/game.js";
import { createSkillRuntime, towerSplashZones } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const extract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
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
    manaRegen: definition.manaRegen ?? 0,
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

test("Ghost of Sorrow (n03C) combat stats match cfde-map-extract object data", () => {
  const ghost = corrupted.units.find((u) => u.id === "n03C");
  const extracted = extract.objectsById.n03C;
  assert.ok(ghost);
  assert.ok(extracted);
  assert.equal(ghost.hp, extracted.hp);
  assert.equal(ghost.armor, extracted.armor);
  assert.equal(ghost.armorType, "none");
  assert.equal(ghost.damageBase, extracted.attackBase);
  assert.equal(ghost.damage, extracted.attackBase);
  assert.ok(Math.abs(ghost.attackCooldown - extracted.attackCooldown) < 1e-6);
  assert.equal(ghost.attackType, extracted.attackType);
  assert.equal(ghost.moveSpeed, extracted.moveSpeed);
  assert.equal(ghost.bounty, 2);
});

test("Touch of Pain carries A057 manaCost=5 and Well of Pain regenerates mana", () => {
  const well = corrupted.buildings.find((b) => b.id === "h04K");
  const touch = well.abilities.find((a) => a.id === "touch_of_pain");
  assert.equal(touch.manaCost, 5);
  assert.equal(touch.cooldown, 1);
  assert.equal(touch.damage, 160);
  assert.equal(touch.spawnOnKill, "n03C");
  assert.equal(well.mana, 40);
  assert.equal(well.manaRegen, 4);
});

test("Touch of Pain spends 5 mana per cast and still spawns Ghost of Sorrow on kill", () => {
  const state = fresh(() => 0.01);
  const well = addBuilding(state, "h04K", "player", 100, 200);
  well.spellCds.touch_of_pain = 0;
  well.mana = 40;
  addUnit(state, "footman", "ai", 400, 200, { hp: 50, maxHp: 200 });

  for (let i = 0; i < 40 && !state.units.some((u) => u.defId === "n03C"); i += 1) {
    tick(state, 0.25);
  }

  const ghosts = state.units.filter((u) => u.defId === "n03C");
  assert.equal(ghosts.length, 1);
  assert.ok(well.mana <= 35, "each Touch of Pain must spend A057 amcs=5 mana");
  assert.equal(ghosts[0].maxHp, 390);
  assert.equal(ghosts[0].side, "player");
});

test("Touch of Pain burst is the mana bank: full pool fires several casts back-to-back", () => {
  const state = fresh(() => 0);
  state.castWindupMax = 0;
  const well = addBuilding(state, "h04K", "player", 100, 200);
  well.spellCds.touch_of_pain = 0;
  well.mana = 40;
  // Durable fodder so each cast lands without ending the fight early.
  for (let i = 0; i < 8; i += 1) {
    addUnit(state, "footman", "ai", 400 + i * 10, 200, {
      id: `fodder_${i}`,
      hp: 5000,
      maxHp: 5000,
      attackTimer: 999,
    });
  }

  let casts = 0;
  let prevMana = well.mana;
  // tick() clamps dt to 0.05 — 120 steps ≈ 6s, enough for several CD=1 casts.
  for (let i = 0; i < 120; i += 1) {
    tick(state, 0.05);
    if (well.mana < prevMana) casts += 1;
    prevMana = well.mana;
  }

  assert.ok(casts >= 4, `saved mana must release a burst of touches, got ${casts}`);
  assert.ok(well.mana < 40, "burst spending must drain the mana bank");
});

test("Tentacle Prison carries A04U manaCost=13; Forgotten One regen matches assumptions formula", () => {
  const forgotten = corrupted.buildings.find((b) => b.id === "h04R");
  const prison = forgotten.abilities.find((a) => a.id === "tentacle_prison");
  assert.equal(prison.manaCost, 13);
  assert.equal(prison.cooldown, 12);
  assert.equal(prison.summonCount, 6);
  assert.equal(prison.summonUnitId, "n01C");
  assert.ok(Math.abs(forgotten.manaRegen - 13 / (12 * 1.25)) < 1e-9);
});

test("Corrupted Protector (n01J) splash rings match war3map.w3u weapon fields", () => {
  const tower = corrupted.buildings.find((b) => b.id === "n01J");
  assert.equal(tower.tower.attackType, "chaos");
  // war3map.w3u n01J (offset 434661): ua1f=80 ua1h=140 ua1q=225, udp1=0.6 uqd1=0.4.
  assert.equal(tower.tower.fullRadius, 80);
  assert.equal(tower.tower.halfRadius, 140);
  assert.equal(tower.tower.quarterRadius, 225);
  assert.equal(tower.tower.splash, 225);
  assert.equal(tower.tower.mediumDamageFactor, 0.6);
  assert.equal(tower.tower.smallDamageFactor, 0.4);
  const splash = tower.abilities.find((a) => a.id === "splash_damage");
  assert.ok(splash, "n01J must expose a splash_damage ability entry");
  assert.equal(splash.fullRadius, 80);
  assert.equal(splash.halfRadius, 140);
  assert.equal(splash.quarterRadius, 225);
  const zones = towerSplashZones(tower.tower, COMBAT_RANGE_SCALE);
  assert.equal(zones.full, (80 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(zones.half, (140 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(zones.quarter, (225 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(zones.mediumFactor, 0.6);
  assert.equal(zones.smallFactor, 0.4);
});

test("Corrupted Protector (n01J) splash damages a foe standing near its target", () => {
  const state = fresh();
  const tower = addBuilding(state, "n01J", "player", 500, 500);
  const primary = addUnit(state, "footman", "ai", 660, 500, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  // Full-damage ring scales to (80/2)*COMBAT_RANGE_SCALE around the target;
  // keep the neighbour a few px away so it still sits inside the outer ring.
  const neighbour = addUnit(state, "footman", "ai", 672, 500, {
    id: "neighbour",
    hp: 10000,
    maxHp: 10000,
  });

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(primary.hp < primary.maxHp, "tower must hit its primary target");
  assert.ok(
    neighbour.hp < neighbour.maxHp,
    "splash must damage a foe near the primary target",
  );
});
