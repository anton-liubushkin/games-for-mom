import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, effectiveUnitStats, tick } from "../js/engine/game.js";
import {
  berserkMissingHealthFlatDamage,
  createSkillRuntime,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: orc,
    playerRace: orc,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng: () => 0.1,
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

test("Berserk carries CFDE-verified numbers on all three Troll units", () => {
  for (const id of ["n00V", "n01O", "n02G"]) {
    const unit = orc.units.find((u) => u.id === id);
    const berserk = unit.abilities.find((a) => a.id === "berserk");
    assert.ok(berserk, `${id} must carry a berserk ability`);
    assert.equal(berserk.attackSpeedBonus, 2, `${id} +200% attack speed`);
    assert.equal(berserk.moveSpeedBonus, 0.25, `${id} +25% movement speed`);
    assert.equal(berserk.damageTakenBonus, 0.1, `${id} +10% damage taken`);
    assert.equal(berserk.duration, 6, `${id} 6 second rampage`);
  }
});

test("Troll Berserker goes into a rampage after landing a killing blow", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const berserker = addUnit(state, "n00V", "player", 500, y, {
    attackTimer: 0,
  });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 1,
    maxHp: 1,
  });

  tick(state, 0.05);

  assert.ok(victim.hp <= 0, "victim must die to the Berserker's attack");
  assert.ok(berserker.statuses.berserk, "killer must gain the Berserk status");
  assert.equal(berserker.statuses.berserk.attackSpeedBonus, 2);
  assert.equal(berserker.statuses.berserk.moveSpeedFactor, 1.25);
  assert.equal(berserker.statuses.berserk.damageTakenBonus, 0.1);
  assert.ok(berserker.statuses.berserk.remaining > 5.9);
});

test("Berserk does not trigger without a kill", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const berserker = addUnit(state, "n00V", "player", 500, y, {
    attackTimer: 0,
  });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.ok(victim.hp > 0, "victim must survive this hit");
  assert.equal(berserker.statuses.berserk, undefined);
});

test("Forest Troll Trapper Berserk grants +30 damage after losing 25% HP", () => {
  const trapper = orc.units.find((u) => u.id === "n02G");
  const berserk = trapper.abilities.find((a) => a.id === "berserk");
  assert.equal(berserk.missingHealthThreshold, 0.25);
  assert.equal(berserk.missingHealthFlatDamage, 30);

  const state = fresh();
  const y = state.map.laneYs[0];
  // Full HP: no bonus (missing 0% < 25%).
  const full = addUnit(state, "n02G", "player", 400, y, {
    hp: 1600,
    maxHp: 1600,
  });
  assert.equal(berserkMissingHealthFlatDamage(full, berserk), 0);
  assert.equal(effectiveUnitStats(state, full).damage, trapper.damage);

  // Just above threshold (lost < 25%): still no bonus.
  state.effectiveStatsCache?.clear();
  full.hp = 1201;
  assert.equal(berserkMissingHealthFlatDamage(full, berserk), 0);
  assert.equal(effectiveUnitStats(state, full).damage, trapper.damage);

  // At exactly 25% missing (hp 1200 / 1600): +30 flat damage.
  state.effectiveStatsCache?.clear();
  full.hp = 1200;
  assert.equal(berserkMissingHealthFlatDamage(full, berserk), 30);
  assert.equal(effectiveUnitStats(state, full).damage, trapper.damage + 30);
});

test("Berserk missing-HP damage rider is unique to Forest Troll Trapper", () => {
  for (const id of ["n00V", "n01O"]) {
    const unit = orc.units.find((u) => u.id === id);
    const berserk = unit.abilities.find((a) => a.id === "berserk");
    assert.equal(
      berserk.missingHealthThreshold,
      undefined,
      `${id} must not carry the Trapper HP rider`,
    );
    assert.equal(
      berserkMissingHealthFlatDamage(
        { hp: 1, maxHp: unit.hp },
        berserk,
      ),
      0,
    );
  }
});

test("Berserk status makes a unit take 10% more damage while it is active", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const berserkedVictim = addUnit(state, "n00V", "player", 500, y, {
    hp: 100000,
    maxHp: 100000,
    statuses: {
      berserk: {
        remaining: 6,
        attackSpeedBonus: 2,
        moveSpeedFactor: 1.25,
        damageTakenBonus: 0.1,
      },
    },
  });
  const plainVictim = addUnit(state, "n00V", "player", 900, y, {
    id: "plain",
    hp: 100000,
    maxHp: 100000,
  });
  addUnit(state, "footman", "ai", 520, y, {
    id: "atk1",
    attackTimer: 0,
    target: { type: "unit", id: berserkedVictim.id },
  });
  addUnit(state, "footman", "ai", 920, y, {
    id: "atk2",
    attackTimer: 0,
    target: { type: "unit", id: plainVictim.id },
  });

  tick(state, 0.05);

  const berserkedDamage = berserkedVictim.maxHp - berserkedVictim.hp;
  const plainDamage = plainVictim.maxHp - plainVictim.hp;
  assert.ok(berserkedDamage > 0 && plainDamage > 0);
  assert.ok(
    Math.abs(berserkedDamage / plainDamage - 1.1) < 0.01,
    `expected +10% damage taken, got ${berserkedDamage} vs ${plainDamage}`,
  );
});
