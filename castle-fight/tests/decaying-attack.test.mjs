import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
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

function fresh(rng) {
  const state = createGame({
    human: undead,
    playerRace: undead,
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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Lich King Decaying Attack soul steals a surviving victim and heals for 50% max HP", () => {
  // rng() < 0.15 makes the Soul Steal proc succeed on the very first check.
  const state = fresh(() => 0.01);
  const y = state.map.laneYs[0];
  const lichKing = addUnit(state, "u00D", "player", 500, y, {
    attackTimer: 0,
    hp: 400,
    maxHp: 950,
  });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 5000,
    maxHp: 5000,
    attackTimer: 999,
  });
  lichKing.target = { type: "unit", id: victim.id };

  // Lich King's attack is ranged (magic, 500 range) and resolves as a
  // travelling projectile — tick until it lands, same pattern as the Mortar
  // splash test in aoe-effects.test.mjs.
  tick(state, 0.05);
  for (let i = 0; i < 80 && state.projectiles.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(
    !state.units.some((u) => u.id === victim.id && u.hp > 0),
    "victim is executed by soul steal despite surviving the weapon hit",
  );
  assert.equal(lichKing.hp, 400 + 950 * 0.5);
});

test("Decaying Attack never procs when the roll misses", () => {
  // rng() always returns 0.99, so the 15% Soul Steal chance never succeeds.
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const lichKing = addUnit(state, "u00D", "player", 500, y, {
    attackTimer: 0,
    hp: 500,
    maxHp: 950,
  });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 5000,
    maxHp: 5000,
    attackTimer: 999,
  });
  lichKing.target = { type: "unit", id: victim.id };

  tick(state, 0.05);
  for (let i = 0; i < 80 && state.projectiles.length; i += 1) {
    tick(state, 0.05);
  }

  const survivor = state.units.find((u) => u.id === victim.id);
  assert.ok(survivor && survivor.hp > 0, "victim survives without the proc");
  assert.equal(lichKing.hp, 500);
});
