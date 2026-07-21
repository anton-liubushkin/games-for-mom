import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingWorkProgress,
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  rollTowerDamage,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { damageAfterArmor } from "../js/engine/combat.js";
import { drawFx } from "../js/render.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function sequenceRng(values, fallback = 0.99) {
  let calls = 0;
  const rng = () => {
    const value = values[calls] ?? fallback;
    calls += 1;
    return value;
  };
  rng.calls = () => calls;
  return rng;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 10_000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function place(state, side, defId, slotCol, slotRow = 0) {
  const col = slotCol * 2;
  const row = slotRow * 2;
  const result = tryPlaceBuilding(state, side, defId, { col, row });
  assert.equal(result.ok, true, `${side} ${defId} placement`);
  return result.building;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state.unitsById[defId];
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

test("Gjallarhorn Holy Power casts without mana cost and exposes cooldown progress", () => {
  const state = fresh();
  const horn = place(state, "player", "gjallarhorn", 0);
  const ally = addUnit(state, "footman", "player", horn.x + 25, horn.y, {
    statuses: { stun: 99 },
  });

  tick(state, 0.05);

  assert.equal(horn.mana, 0);
  assert.equal(horn.maxMana, 0);
  assert.equal(horn.spellCds.holy_power, 7);
  assert.deepEqual(ally.statuses.holy_power, {
    remaining: 60,
    attackSpeedBonus: 0.4,
    sourceId: horn.id,
  });
  assert.equal(effectiveUnitStats(state, ally).attackSpeedMultiplier, 1.4);
  assert.equal(buildingWorkProgress(state, horn), 0);
  assert.ok(state.fx.some((fx) => fx.type === "holy-power"));
});

test("building actives cast immediately without unit cast windup", () => {
  const state = fresh(() => 0.99);
  state.castWindupMax = 5;
  const horn = place(state, "player", "gjallarhorn", 0);
  const ally = addUnit(state, "footman", "player", horn.x + 25, horn.y, {
    statuses: { stun: 99 },
  });

  tick(state, 0.05);

  assert.equal(
    horn.spellCds.holy_power,
    7,
    "building must cast on the first ready frame",
  );
  assert.equal(
    horn.castWindups?.holy_power,
    undefined,
    "buildings must not arm unit think-delay windups",
  );
  assert.equal(ally.statuses.holy_power?.sourceId, horn.id);
});

test("Holy Power does not start cooldown without a useful nearby ally", () => {
  const state = fresh();
  const horn = place(state, "player", "gjallarhorn", 0);

  tick(state, 0.05);
  assert.equal(horn.spellCds.holy_power, 0);

  const ally = addUnit(state, "footman", "player", horn.x + 25, horn.y, {
    statuses: {
      stun: 99,
      holy_power: {
        remaining: 30,
        attackSpeedBonus: 0.55,
        sourceId: "stronger_horn",
      },
    },
  });
  tick(state, 0.05);

  assert.equal(horn.spellCds.holy_power, 0);
  assert.equal(ally.statuses.holy_power.attackSpeedBonus, 0.55);
  assert.equal(ally.statuses.holy_power.sourceId, "stronger_horn");
});

test("Holy Power gains five percent per additional living Horn and caps at 55 percent", () => {
  for (const [hornCount, destroyedCount, expected] of [
    [2, 0, 0.45],
    [5, 1, 0.55],
  ]) {
    const state = fresh();
    const horns = [];
    for (let index = 0; index < hornCount; index += 1) {
      horns.push(place(state, "player", "gjallarhorn", index));
    }
    for (let index = 0; index < destroyedCount; index += 1) {
      horns.at(-(index + 1)).hp = 0;
    }
    const ally = addUnit(
      state,
      "footman",
      "player",
      horns[0].x + 25,
      horns[0].y,
      { statuses: { stun: 99 } },
    );

    tick(state, 0.05);

    assert.equal(ally.statuses.holy_power.attackSpeedBonus, expected);
    assert.equal(
      horns.filter((horn) => horn.spellCds.holy_power === 7).length,
      1,
      "only one equal-strength cast should be spent",
    );
  }
});

test("Vessel of Purity does not cast or roll RNG when there is no corpse", () => {
  const rng = sequenceRng([]);
  const state = fresh(rng);
  const vessel = place(state, "player", "vessel_of_purity", 0);

  tick(state, 0.05);

  assert.equal(vessel.spellCds.purify, 0);
  assert.equal(rng.calls(), 0);
  assert.equal(buildingWorkProgress(state, vessel), 1);
  assert.deepEqual(state.revealAreas, []);
});

test("Purify consumes one random corpse and damages only enemies in its scaled area", () => {
  const rng = sequenceRng([0.75]);
  const state = fresh(rng);
  const vessel = place(state, "player", "vessel_of_purity", 0);
  const y = state.map.laneYs[0];
  state.corpses.push(
    {
      id: "corpse_first",
      x: 700,
      y,
      side: "player",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    },
    {
      id: "corpse_selected",
      x: 500,
      y,
      side: "ai",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    },
  );
  // Purify's authored 300 AoE is a diameter — halve before scaling.
  const purifyRadius = (300 / 2) * COMBAT_RANGE_SCALE;
  const enemy = addUnit(state, "footman", "ai", 520, y, {
    hp: 1000,
    maxHp: 1000,
    statuses: { stun: 99 },
  });
  const outside = addUnit(state, "footman", "ai", 520 + purifyRadius + 2, y, {
    hp: 1000,
    maxHp: 1000,
    statuses: { stun: 99 },
  });
  const ally = addUnit(state, "footman", "player", 500, y, {
    hp: 1000,
    maxHp: 1000,
    statuses: { stun: 99 },
  });

  tick(state, 0.05);

  const expectedDamage = damageAfterArmor(
    150,
    "spells",
    state.unitsById.footman.armorType,
    combatTable,
    state.unitsById.footman.armor,
  );
  assert.ok(Math.abs(enemy.hp - (1000 - expectedDamage)) < 1e-9);
  assert.equal(outside.hp, 1000);
  assert.equal(ally.hp, 1000);
  assert.deepEqual(state.corpses.map((corpse) => corpse.id), ["corpse_first"]);
  assert.equal(vessel.spellCds.purify, 15);
  assert.equal(rng.calls(), 1);
  assert.deepEqual(state.revealAreas, [
    {
      x: 500,
      y,
      radius: purifyRadius,
      side: "player",
      remaining: 7,
    },
  ]);
  assert.ok(state.fx.some((fx) => fx.type === "purify"));
  assert.ok(
    state.fx.some(
      (fx) =>
        fx.type === "reveal-area" &&
        fx.maxLife === 7 &&
        fx.maxR === purifyRadius,
    ),
  );
});

test("two living Heroic Shrines make independent Call to Arms rolls without recursion", () => {
  const rng = sequenceRng([0, 0]);
  const state = fresh(rng);
  const barracks = place(state, "player", "barracks", 0);
  place(state, "player", "heroic_shrine", 1);
  place(state, "player", "heroic_shrine", 2);
  place(state, "player", "heroic_shrine", 3);
  barracks.spawnTimer = 0;

  tick(state, 0.05);

  const footmen = state.units.filter(
    (unit) => unit.side === "player" && unit.defId === "footman",
  );
  assert.equal(footmen.length, 3, "one trained unit plus two shrine procs");
  assert.equal(rng.calls(), 2, "the third Shrine and proc spawns add no rolls");
});

test("Call to Arms applies two independent 16 percent rolls and ignores destroyed Shrines", () => {
  const rng = sequenceRng([0.1, 0.2]);
  const state = fresh(rng);
  const barracks = place(state, "player", "barracks", 0);
  place(state, "player", "heroic_shrine", 1);
  place(state, "player", "heroic_shrine", 2);
  const destroyed = place(state, "player", "heroic_shrine", 3);
  destroyed.hp = 0;
  barracks.spawnTimer = 0;

  tick(state, 0.05);

  assert.equal(
    state.units.filter((unit) => unit.defId === "footman").length,
    2,
  );
  assert.equal(rng.calls(), 2);
});

test("Call to Arms never rolls for or duplicates a legendary trained unit", () => {
  const rng = sequenceRng([0, 0]);
  const state = fresh(rng);
  const chapel = place(state, "player", "chapel", 0);
  place(state, "player", "heroic_shrine", 1);
  place(state, "player", "heroic_shrine", 2);
  chapel.spawnTimer = 0;

  tick(state, 0.05);

  assert.equal(
    state.units.filter((unit) => unit.defId === "crusader").length,
    1,
  );
  assert.equal(rng.calls(), 0);
});

test("Artillery rolls 299 plus 1d101 for 300 to 400 impact damage", () => {
  for (const [roll, expectedDamage] of [
    [0, 300],
    [0.999_999, 400],
  ]) {
    const rng = sequenceRng([roll, roll, roll]);
    const state = fresh(rng);
    const artillery = place(state, "player", "artillery", 0);
    artillery.attackTimer = 0;

    tick(state, 0.05);

    assert.equal(state.projectiles.length, 1);
    assert.equal(state.projectiles[0].payload.stats.damage, expectedDamage);
    assert.equal(rng.calls(), 3, "bucket, target, and damage each roll once");
  }
});

test("generic tower min/max roller includes Watch Tower endpoints and mean", () => {
  const tower = human.buildings.find(
    (building) => building.id === "watch_tower",
  ).tower;

  assert.equal(rollTowerDamage(tower, () => 0), 39);
  assert.equal(rollTowerDamage(tower, () => 0.999_999), 50);

  const outcomes = Array.from({ length: 12 }, (_, index) =>
    rollTowerDamage(tower, () => (index + 0.5) / 12),
  );
  assert.deepEqual(outcomes, [39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50]);
  assert.equal(
    outcomes.reduce((sum, value) => sum + value, 0) / outcomes.length,
    44.5,
  );
});

test("Artillery uses exact cooldown and scales its 320 AoE into combat space", () => {
  const rng = sequenceRng([0, 0, 0]);
  const state = fresh(rng);
  const artillery = place(state, "player", "artillery", 0);
  artillery.attackTimer = 0;

  tick(state, 0.05);

  assert.equal(artillery.attackTimer, 15);
  assert.equal(buildingWorkProgress(state, artillery), 0);
  // Artillery's 320 AoE (quarterRadius) is a diameter — halve before scaling.
  assert.equal(state.projectiles[0].payload.splash, (320 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(state.projectiles[0].payload.stats.attackType, "siege");
  assert.equal(state.projectiles[0].payload.stats.canAttackGround, true);
});

test("Holy Power, Purify, and reveal-area effects have minimal canvas rendering", () => {
  const arcs = [];
  const lineDashes = [];
  const ctx = {
    beginPath() {},
    arc(x, y, radius) {
      arcs.push({ x, y, radius });
    },
    stroke() {},
    fill() {},
    setLineDash(value) {
      lineDashes.push(value);
    },
    set fillStyle(value) {},
    set strokeStyle(value) {},
    set lineWidth(value) {},
  };

  for (const type of ["holy-power", "purify", "reveal-area"]) {
    drawFx(ctx, {
      type,
      x: 10,
      y: 20,
      r: 12,
      maxR: 120,
      life: 0.5,
      maxLife: type === "reveal-area" ? 7 : 0.55,
      side: "player",
    });
  }

  assert.deepEqual(arcs, [
    { x: 10, y: 20, radius: 12 },
    { x: 10, y: 20, radius: 12 },
    { x: 10, y: 20, radius: 120 },
  ]);
  assert.deepEqual(lineDashes, [[6, 5], []]);
});
