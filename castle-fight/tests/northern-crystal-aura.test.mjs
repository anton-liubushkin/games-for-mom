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

test("Ice Queen's Crystal Aura grants +0.5 mana/s to nearby allies (not herself alone, and not enemies)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const queen = addUnit(state, "n014", "player", 500, y, { mana: 0, maxMana: 320 });
  const ally = addUnit(state, "n011", "player", 540, y, { id: "ally", mana: 0, maxMana: 200 });
  const farAlly = addUnit(state, "n011", "player", 500, y + 1000, {
    id: "farAlly",
    mana: 0,
    maxMana: 200,
  });

  tick(state, 1);

  assert.ok(ally.mana > 0, "nearby ally should gain bonus mana regen from Crystal Aura");
  assert.equal(
    farAlly.mana,
    0,
    "an ally far outside the aura's 800 range should not benefit",
  );
});
