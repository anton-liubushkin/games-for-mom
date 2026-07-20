import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const northern = JSON.parse(readFileSync(join(root, "data/northern.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: northern,
    playerRace: northern,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng: () => 1,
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
    mana: overrides.mana ?? definition.mana ?? 0,
    maxMana: overrides.maxMana ?? definition.mana ?? 0,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Ice Troll Shadow Priest's Frost Armor grants armor and chills melee attackers who hit the armored ally", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const priest = addUnit(state, "n015", "player", 500, y, { mana: 250, maxMana: 250 });
  const ally = addUnit(state, "n011", "player", 520, y, { id: "ally", hp: 100000, maxHp: 100000 });
  const meleeAttacker = addUnit(state, "footman", "ai", 540, y, {
    id: "meleeAttacker",
    hp: 10000,
    maxHp: 10000,
  });
  meleeAttacker.target = { type: "unit", id: ally.id };

  for (let i = 0; i < 30; i += 1) tick(state, 0.1);

  assert.ok(ally.statuses?.frost_armor, "ally should carry the Frost Armor buff");
  assert.equal(ally.statuses.frost_armor.armorBonus, 3.5);
  assert.ok(
    meleeAttacker.statuses?.slow?.remaining > 0,
    "melee attacker who hit the armored ally should be chilled",
  );
  assert.equal(meleeAttacker.statuses.slow.moveSpeedFactor, 0.5);
});
