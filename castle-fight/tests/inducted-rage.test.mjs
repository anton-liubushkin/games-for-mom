import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE, createGame, tick } from "../js/engine/game.js";
import {
  createSkillRuntime,
  detonateDamageAt,
  detonateStatsForUnit,
  INDUCTED_RAGE_ATTACK_SPEED,
  INDUCTED_RAGE_DETONATE_DAMAGE,
  INDUCTED_RAGE_DETONATE_RADIUS,
  inductedRageAbility,
  registerInductedRageHit,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mech = JSON.parse(readFileSync(join(root, "data/mech.json"), "utf8"));
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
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
    human: mech,
    playerRace: mech,
    aiRace: corrupted,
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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  state.unitIndex = null;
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
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

test("Inducted Rage / Detonate stack tables match CFDE A09B + A09C", () => {
  const shredder = mech.units.find((u) => u.id === "n01T");
  const rage = inductedRageAbility(shredder);
  const detonate = shredder.abilities.find((a) => a.id === "detonate");
  assert.ok(rage);
  assert.equal(rage.chance, 0.6);
  assert.deepEqual(detonate.stackDamage, INDUCTED_RAGE_DETONATE_DAMAGE);
  assert.deepEqual(detonate.stackRadius, INDUCTED_RAGE_DETONATE_RADIUS);

  for (let hits = 0; hits <= 4; hits += 1) {
    const unit = { inductedRageHits: hits };
    assert.deepEqual(detonateStatsForUnit(detonate, unit, shredder), {
      damage: INDUCTED_RAGE_DETONATE_DAMAGE[hits],
      radius: INDUCTED_RAGE_DETONATE_RADIUS[hits],
    });
    assert.equal(INDUCTED_RAGE_ATTACK_SPEED[hits], hits * 0.5);
  }
});

test("registerInductedRageHit stacks attack speed to 200% and caps at 4 hits", () => {
  const shredder = mech.units.find((u) => u.id === "n01T");
  const rage = inductedRageAbility(shredder);
  const unit = { statuses: {} };
  for (let i = 0; i < 6; i += 1) {
    registerInductedRageHit(unit, rage, () => 0.99);
  }
  assert.equal(unit.inductedRageHits, 4);
  assert.equal(unit.statuses.inducted_rage.attackSpeedBonus, 2);
});

test("Well of Pain hit stacks Inducted Rage and can block the spell (60%)", () => {
  // rng < 0.6 → block; use 0.1 so the first Touch of Pain is blocked.
  const state = fresh(() => 0.1);
  const y = state.map.laneYs[0];
  const shredder = addUnit(state, "n01T", "player", 500, y, {
    hp: 1000,
    maxHp: 1000,
  });
  const well = addBuilding(state, "h04K", "ai", 100, y);
  well.spellCds.touch_of_pain = 0;
  well.mana = 40;

  for (let i = 0; i < 20 && (shredder.inductedRageHits ?? 0) < 1; i += 1) {
    tick(state, 0.25);
  }

  assert.equal(shredder.inductedRageHits, 1, "special-building hit must stack");
  assert.equal(shredder.statuses.inducted_rage.attackSpeedBonus, 0.5);
  assert.equal(
    shredder.hp,
    1000,
    "blocked Touch of Pain must deal no spell damage",
  );
});

test("Well of Pain hit that fails the block roll still stacks and damages", () => {
  // rng >= 0.6 → no block.
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const shredder = addUnit(state, "n01T", "player", 500, y, {
    hp: 1000,
    maxHp: 1000,
  });
  const well = addBuilding(state, "h04K", "ai", 100, y);
  well.spellCds.touch_of_pain = 0;
  well.mana = 40;

  for (let i = 0; i < 20 && (shredder.inductedRageHits ?? 0) < 1; i += 1) {
    tick(state, 0.25);
  }

  assert.equal(shredder.inductedRageHits, 1);
  assert.ok(shredder.hp < 1000, "unblocked Touch of Pain must damage the Shredder");
});

test("Inducted Rage Detonate at 4 hits uses 800 damage / 500 radius from A09B", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const shredder = addUnit(state, "n01T", "player", 500, y, {
    inductedRageHits: 4,
    statuses: { inducted_rage: { attackSpeedBonus: 2 } },
  });
  // Victim must exist on the AI (corrupted) roster — not Human footman.
  const victim = addUnit(state, "n01E", "ai", 500, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  shredder.hp = 0;
  tick(state, 0.05);

  const expectedFull = detonateDamageAt(0, aoeRadius(500), 800);
  const taken = victim.maxHp - victim.hp;
  assert.ok(expectedFull > 0);
  assert.ok(
    taken > expectedFull * 0.5,
    `4-hit Detonate should deal near-full 800 falloff damage, took ${taken}`,
  );
  assert.ok(
    taken > detonateDamageAt(0, aoeRadius(300), 50) * 2,
    "4-hit Detonate must outscale the base 50/300 explosion",
  );
});
