import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, effectiveUnitStats } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Melee Kodo Rider carries the meleeOnly Melee Damage Aura from CFDE raw data", () => {
  const rider = orc.units.find((u) => u.id === "o008");
  const aura = rider.abilities.find((a) => a.id === "melee_damage_aura");
  assert.ok(aura, "Melee Kodo Rider must carry melee_damage_aura");
  assert.equal(aura.radius, 900);
  assert.equal(aura.damageBonus, 0.3);
  assert.equal(aura.meleeOnly, true);
});

test("Melee Damage Aura buffs a melee ally but not a ranged ally in range", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "o008", "player", 500, y);
  const melee = addUnit(state, "o002", "player", 520, y); // grunt, range 100
  const ranged = addUnit(state, "o00G", "player", 540, y); // Blood Shaman, range 380

  const meleeBaseDamage = state.player.unitsById.o002.damage;
  const rangedBaseDamage = state.player.unitsById.o00G.damage;

  const meleeStats = effectiveUnitStats(state, melee);
  const rangedStats = effectiveUnitStats(state, ranged);

  assert.ok(
    meleeStats.damage > meleeBaseDamage,
    "melee ally within range must gain the +30% damage bonus",
  );
  assert.equal(
    rangedStats.damage,
    rangedBaseDamage,
    "ranged ally must not gain the melee-only aura bonus",
  );
});
