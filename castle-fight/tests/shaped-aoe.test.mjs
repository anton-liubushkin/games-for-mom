import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mech = JSON.parse(readFileSync(join(root, "data/mech.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: mech,
    playerRace: mech,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng: () => 0.99,
    castWindupMax: 0,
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
  return unit;
}

test("Flamegunner line hits behind its primary but misses an off-axis enemy", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gunner = addUnit(state, "z002", "player", 500, y, { attackTimer: 0 });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const behind = addUnit(state, "footman", "ai", 540, y, {
    id: "behind",
    hp: 10000,
    maxHp: 10000,
  });
  const offAxis = addUnit(state, "footman", "ai", 540, y + 20, {
    id: "off-axis",
    hp: 10000,
    maxHp: 10000,
  });
  gunner.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target must take the attack");
  assert.ok(behind.hp < behind.maxHp, "aligned enemy behind primary must be hit");
  assert.equal(offAxis.hp, offAxis.maxHp, "off-axis enemy must miss the line");
  assert.ok(
    state.fx.some((fx) => fx.type === "shape" && fx.kind === "capsule"),
    "line damage must emit capsule shape FX",
  );
});

test("frontal cleave does not hit an enemy behind the attacker", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const shredder = addUnit(state, "n01T", "player", 500, y, { attackTimer: 0 });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const behindAttacker = addUnit(state, "footman", "ai", 470, y, {
    id: "behind-attacker",
    hp: 10000,
    maxHp: 10000,
  });
  shredder.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target must take the attack");
  assert.equal(
    behindAttacker.hp,
    behindAttacker.maxHp,
    "frontal cleave must not hit behind the attacker",
  );
  assert.ok(
    state.fx.some((fx) => fx.type === "shape" && fx.kind === "cone"),
    "frontal cleave must emit cone shape FX",
  );
});
