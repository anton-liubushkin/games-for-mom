import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  effectiveUnitStats,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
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

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: undead,
    playerRace: undead,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function resolveProjectiles(state, limit = 200) {
  for (let i = 0; i < limit && state.projectiles.length; i += 1) {
    tick(state, 0.05);
  }
}

test("summon_skeleton_* templates match cfde-map-extract combat stats", () => {
  const pairs = [
    ["summon_skeleton_warrior", "u002"],
    ["summon_skeleton_archer", "n00D"],
    ["summon_greater_skeleton_warrior", "u00B"],
    ["summon_greater_skeleton_archer", "n01L"],
    ["summon_greater_skeletal_mage", "u003"],
  ];
  for (const [templateId, sourceId] of pairs) {
    const unit = undead.units.find((entry) => entry.id === templateId);
    const src = extract.objectsById[sourceId];
    assert.ok(unit, templateId);
    assert.ok(src, sourceId);
    assert.equal(unit.hp, src.hp, `${templateId} hp`);
    assert.equal(unit.armor, src.armor ?? 0, `${templateId} armor`);
    assert.equal(unit.damageBase, src.attackBase, `${templateId} damageBase`);
    if (src.attackType != null) {
      assert.equal(unit.attackType, src.attackType, `${templateId} attackType`);
    }
    if (src.attackRange != null) {
      assert.equal(unit.range, src.attackRange, `${templateId} range`);
    }
    if (src.attackCooldown != null) {
      assert.ok(
        Math.abs(unit.attackCooldown - src.attackCooldown) < 1e-6,
        `${templateId} attackCooldown`,
      );
    }
  }
});

test("Fear Aura reduces nearby enemy attack damage by 15%", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "u001", "player", 500, y, { attackTimer: 999 });
  const foe = addUnit(state, "footman", "ai", 520, y, { attackTimer: 999 });
  const far = addUnit(state, "footman", "ai", 5000, y, {
    id: "far",
    attackTimer: 999,
  });

  const base = state.ai.unitsById.footman.damage;
  assert.equal(effectiveUnitStats(state, foe).damage, base * 0.85);
  assert.equal(effectiveUnitStats(state, far).damage, base);
});

test("Astral Chains slows movement and attack speed instead of stunning", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const banshee = addUnit(state, "u001", "player", 500, y);
  const foe = addUnit(state, "footman", "ai", 520, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(banshee.spellCds.astral_chains > 0, "Astral Chains went on cooldown");
  assert.equal(banshee.mana, 240 - 25);
  assert.equal(Object.hasOwn(foe.statuses ?? {}, "stun"), false);
  assert.equal(foe.statuses.slow?.moveSpeedFactor, 0.7);
  assert.equal(foe.statuses.slow?.attackSpeedFactor, 0.7);
  assert.ok(foe.statuses.slow?.remaining >= 34);
});

test("City of Decay deals global DPS and does not stack across two buildings", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  assert.equal(
    tryPlaceBuilding(state, "player", "h01Q", { col: 0, row: 0 }).ok,
    true,
  );
  assert.equal(
    tryPlaceBuilding(state, "player", "h01Q", { col: 1, row: 0 }).ok,
    true,
  );
  const near = addUnit(state, "footman", "ai", 800, y, {
    id: "near",
    hp: 1000,
    maxHp: 1000,
  });
  const far = addUnit(state, "footman", "ai", state.map.width - 80, y, {
    id: "far",
    hp: 1000,
    maxHp: 1000,
  });

  tick(state, 0.05);

  const nearLoss = 1000 - near.hp;
  const farLoss = 1000 - far.hp;
  assert.ok(nearLoss > 0, "Decay damages enemies");
  assert.ok(Math.abs(nearLoss - farLoss) < 1e-9, "Decay is map-global");

  // A third tick with a single building must deal the same per-tick damage
  // as two buildings (non-stacking).
  const oneBuildingState = fresh();
  assert.equal(
    tryPlaceBuilding(oneBuildingState, "player", "h01Q", { col: 0, row: 0 }).ok,
    true,
  );
  const solo = addUnit(oneBuildingState, "footman", "ai", 800, y, {
    id: "solo",
    hp: 1000,
    maxHp: 1000,
  });
  tick(oneBuildingState, 0.05);
  assert.ok(
    Math.abs(1000 - solo.hp - nearLoss) < 1e-9,
    "two City of Decay buildings must not stack Decay DPS",
  );
});

test("Flesh Golem Pulverize hits inner ring harder than outer (half damage)", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const golem = addUnit(state, "n00E", "player", 500, y, { attackTimer: 0 });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  // Pulverize radii 150/250 → scaled AoE (raw/2)*0.4 = 30 / 50 from primary.
  const inner = addUnit(state, "footman", "ai", 540, y, {
    id: "inner",
    hp: 10000,
    maxHp: 10000,
  });
  const outer = addUnit(state, "footman", "ai", 560, y, {
    id: "outer",
    hp: 10000,
    maxHp: 10000,
  });
  golem.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  const innerLoss = 10000 - inner.hp;
  const outerLoss = 10000 - outer.hp;
  assert.ok(innerLoss > 0, "inner ring takes Pulverize damage");
  assert.ok(outerLoss > 0, "outer ring takes Pulverize damage");
  assert.ok(
    Math.abs(outerLoss - innerLoss / 2) < 0.01,
    `outer (${outerLoss}) should be half of inner (${innerLoss})`,
  );
});

test("Frostwyrm Chilling Attack applies chill slow on hit", () => {
  const state = fresh();
  for (const id of Object.keys(state.player.unitsById)) {
    state.player.unitsById[id] = {
      ...state.player.unitsById[id],
      moveSpeed: 0,
    };
  }
  for (const id of Object.keys(state.ai.unitsById)) {
    state.ai.unitsById[id] = { ...state.ai.unitsById[id], moveSpeed: 0 };
  }
  const y = state.map.laneYs[0];
  const wyrm = addUnit(state, "u000", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 560, y, {
    hp: 5000,
    maxHp: 5000,
  });
  wyrm.target = { type: "unit", id: victim.id };

  tick(state, 0.05);
  resolveProjectiles(state);

  assert.ok(victim.hp < 5000);
  assert.ok(victim.statuses?.slow?.remaining > 0 || victim.statuses?.chill);
  const slow = victim.statuses?.slow ?? victim.statuses?.chill;
  assert.ok(slow, "chill/slow status applied");
  assert.ok((Number(slow.remaining) || 0) >= 4);
});
