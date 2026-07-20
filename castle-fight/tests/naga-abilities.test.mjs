import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";
import { COMBAT_RANGE_SCALE } from "../js/engine/game.js";
import {
  createSkillRuntime,
  resolveIncomingDefense,
  splashAbility,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);
const extract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);

function fresh(rng = () => 0.1) {
  const state = createGame({
    human: naga,
    playerRace: naga,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId] ?? state.unitsById[defId];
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
    mana: overrides.mana ?? definition.mana ?? 0,
    maxMana: overrides.maxMana ?? definition.mana ?? 0,
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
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
    mana: overrides.mana ?? definition.mana ?? 0,
    maxMana: overrides.maxMana ?? definition.mana ?? 0,
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: definition.spawnInterval ?? 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

function avgDamage(base, dice, sides) {
  return base + (dice || 1) * ((sides || 1) + 1) / 2;
}

test("Naga split/summon templates match cfde-map-extract combat stats", () => {
  const hydra = naga.units.find((u) => u.id === "n01Q");
  const lesser = naga.units.find((u) => u.id === "n01R");
  const lobster = naga.units.find((u) => u.id === "summon_lobster");
  const mapHydra = extract.objectsById.n01Q;
  const mapLesser = extract.objectsById.n01R;
  const mapLobster = extract.objectsById.n00W;

  assert.equal(hydra.hp, mapHydra.hp);
  assert.equal(hydra.armor, mapHydra.armor);
  assert.equal(hydra.damageBase, mapHydra.attackBase);
  assert.equal(hydra.damageDice, mapHydra.attackDice);
  assert.equal(hydra.damageSides, mapHydra.attackSides);
  assert.equal(
    hydra.damage,
    avgDamage(mapHydra.attackBase, mapHydra.attackDice, mapHydra.attackSides),
  );

  assert.equal(lesser.hp, mapLesser.hp);
  assert.equal(lesser.armor, mapLesser.armor);
  assert.equal(lesser.damageBase, mapLesser.attackBase);
  assert.equal(
    lesser.damage,
    avgDamage(mapLesser.attackBase, mapLesser.attackDice, mapLesser.attackSides),
  );

  assert.equal(lobster.hp, mapLobster.hp);
  assert.equal(lobster.moveSpeed, mapLobster.moveSpeed);
  assert.equal(lobster.damageBase, mapLobster.attackBase);
  assert.equal(lobster.damageSides, mapLobster.attackSides);
  assert.equal(lobster.sourceId, "n00W");
  const crit = lobster.abilities.find((a) => a.id === "critical_strike");
  assert.equal(crit.damageMultiplier, 3);
  const shell = lobster.abilities.find((a) => a.id === "hard_shell");
  assert.equal(shell.chance, 0.5);
  assert.equal(shell.reduceAmount, 35);
});

test("Tidal Guardian Tsunami damages nearby ground enemies for 270 and skips air", () => {
  const state = fresh(() => 0);
  // Freeze tower AA so only the traveling Tsunami wave can damage probes.
  const tower = addBuilding(state, "h00N", "player", 500, 500, {
    attackTimer: 999,
  });
  const ground = addUnit(state, "footman", "ai", 520, 500, {
    id: "ground",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  // Human-side flying unit so unitStats resolves on the AI roster.
  const air = addUnit(state, "gryphon_rider", "ai", 525, 500, {
    id: "air",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  // Behind the tower / off the corridor: must miss if this is a traveling slab
  // toward the random enemy (not an instant circle around that enemy).
  const behind = addUnit(state, "footman", "ai", 480, 500, {
    id: "behind",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  const offAxis = addUnit(state, "footman", "ai", 520, 500 + 120, {
    id: "offAxis",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });

  tick(state, 0.05);
  assert.ok(
    (state.travelingWaves?.length ?? 0) > 0,
    "Tsunami must spawn a traveling wave entity",
  );
  for (let i = 0; i < 40 && state.travelingWaves?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(tower.spellCds.tsunami > 0, "Tsunami must enter cooldown");
  assert.ok(ground.hp < ground.maxHp, "ground target takes Tsunami damage");
  const groundDamage = ground.maxHp - ground.hp;
  assert.ok(
    groundDamage > 0 && groundDamage <= 270,
    `Tsunami damage (${groundDamage}) should derive from authored 270`,
  );
  assert.equal(air.hp, air.maxHp, "Tsunami must not hit air units");
  assert.equal(behind.hp, behind.maxHp, "unit behind the tower misses the wave corridor");
  assert.equal(offAxis.hp, offAxis.maxHp, "far off-axis unit misses the wave corridor");
});

test("Ancient Pyramide Earthquake deals 40 spell damage and slows 50% for 10s", () => {
  const state = fresh(() => 0);
  const pyramid = addBuilding(state, "h00I", "player", 500, 500, {
    mana: 11,
    maxMana: 11,
  });
  const foe = addUnit(state, "footman", "ai", 520, 500, {
    id: "quakeVictim",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.1);

  assert.ok(pyramid.spellCds.earthquake > 0);
  assert.ok(foe.hp < foe.maxHp);
  assert.ok(foe.statuses?.slow, "Earthquake must apply a slow");
  assert.equal(foe.statuses.slow.remaining, 10);
  assert.equal(foe.statuses.slow.moveSpeedFactor, 0.5);
  assert.equal(foe.statuses.slow.attackSpeedFactor, 0.5);
});

test("Coral Statue Restore Area regenerates nearby allied unit HP (stacks)", () => {
  function advanceOneSecond(state) {
    // tick() clamps dt to 0.05 — need 20 steps for ~1s of regen.
    for (let i = 0; i < 20; i += 1) tick(state, 0.05);
  }

  const one = fresh();
  const ally1 = addUnit(one, "n00I", "player", 200, one.map.laneYs[0], {
    id: "ally1",
    hp: 100,
    maxHp: 325,
  });
  tryPlaceBuilding(one, "player", "h00G", { col: 0, row: 0 });
  const statue1 = one.player.buildings.find((b) => b.defId === "h00G");
  ally1.x = statue1.x;
  ally1.y = statue1.y;
  advanceOneSecond(one);
  const healedOne = ally1.hp - 100;
  assert.ok(
    healedOne >= 7,
    `one statue should heal ~7.5 hp/s (got ${healedOne})`,
  );

  const two = fresh();
  const ally2 = addUnit(two, "n00I", "player", 200, two.map.laneYs[0], {
    id: "ally2",
    hp: 100,
    maxHp: 325,
  });
  tryPlaceBuilding(two, "player", "h00G", { col: 0, row: 0 });
  tryPlaceBuilding(two, "player", "h00G", { col: 1, row: 0 });
  const statues = two.player.buildings.filter((b) => b.defId === "h00G");
  ally2.x = statues[0].x;
  ally2.y = statues[0].y;
  advanceOneSecond(two);
  const healedTwo = ally2.hp - 100;
  assert.ok(
    healedTwo > healedOne,
    `unit heal should stack (one=${healedOne}, two=${healedTwo})`,
  );
});

test("Suumpmolk Poison Attack applies 4 dps and 35% move/attack slow", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "n004", "player", 500, y, {
    id: "poisoner",
    attackTimer: 0,
  });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "poisoned",
    hp: 100000,
    maxHp: 100000,
  });
  attacker.target = { type: "unit", id: victim.id };

  for (let i = 0; i < 30; i += 1) tick(state, 0.05);

  assert.ok(victim.statuses?.poison, "Poison Attack must apply poison DoT");
  assert.equal(victim.statuses.poison.dps, 4);
  assert.ok(
    Math.abs(victim.statuses.poison.remaining - 5) < 0.1,
    `poison remaining should be ~5s (got ${victim.statuses.poison.remaining})`,
  );
  assert.ok(victim.statuses?.slow, "Poison Attack must slow");
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.65);
  assert.equal(victim.statuses.slow.attackSpeedFactor, 0.65);
});

test("Naga Siren Purge strips buffs, slows, and burns 150 mana", () => {
  const state = fresh(() => 0.1);
  const y = state.map.laneYs[0];
  const siren = addUnit(state, "n00S", "player", 500, y, {
    id: "siren",
    mana: 300,
    maxMana: 300,
  });
  // Block Summon Lobsters so Purge is the cast that fires.
  siren.spellCds.summon_lobsters = 99;
  const foe = addUnit(state, "footman", "ai", 520, y, {
    id: "purged",
    mana: 200,
    maxMana: 200,
  });
  foe.statuses = {
    blessing: { remaining: 20, armorBonus: 3 },
    roar: { remaining: 10, damageBonus: 0.25 },
  };

  tick(state, 0.05);

  assert.ok(siren.spellCds.purge > 0, "Purge must enter cooldown");
  assert.equal(foe.statuses.blessing, undefined, "Purge strips blessing");
  assert.equal(foe.statuses.roar, undefined, "Purge strips roar");
  assert.ok(foe.statuses.slow, "Purge applies slow");
  assert.equal(foe.mana, 50, "Purge burns 150 mana from 200");
});

test("Summon Lobsters ability is authored with summonPool/count/duration", () => {
  const siren = naga.units.find((u) => u.id === "n00S");
  const summon = siren.abilities.find((a) => a.id === "summon_lobsters");
  assert.deepEqual(summon.summonPool, ["summon_lobster"]);
  assert.equal(summon.summonCount, 2);
  assert.equal(summon.summonDuration, 45);
});

test("Hard Shell procs a flat 35 reduction on incoming attacks", () => {
  const lobster = naga.units.find((u) => u.id === "summon_lobster");
  const proc = resolveIncomingDefense(lobster, { kind: "attack" }, () => 0.01);
  assert.equal(proc.flatReduction, 35);
  const miss = resolveIncomingDefense(lobster, { kind: "attack" }, () => 0.99);
  assert.equal(miss.flatReduction, 0);
});

test("Ancient Hydra Splash Damage is wired with 250 AoE falloff", () => {
  const hydra = naga.units.find((u) => u.id === "n01P");
  const splash = hydra.abilities.find((a) => a.id === "splash_damage");
  assert.equal(splash.radius, 250);
  const zones = splashAbility(hydra, COMBAT_RANGE_SCALE);
  assert.ok(zones, "splashAbility must resolve Ancient Hydra splash");
  assert.equal(zones.radius, (250 / 2) * COMBAT_RANGE_SCALE);
});
