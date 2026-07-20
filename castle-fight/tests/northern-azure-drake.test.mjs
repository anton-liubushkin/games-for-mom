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
    rng: () => 0.9,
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

test("Azure Drake's Splash Damage hits nearby enemies and Chilling Attack slows everyone hit", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const drake = addUnit(state, "n010", "player", 500, y);
  const primary = addUnit(state, "footman", "ai", 540, y, { id: "primary", hp: 10000, maxHp: 10000 });
  const splashVictim = addUnit(state, "footman", "ai", 560, y, {
    id: "splashVictim",
    hp: 10000,
    maxHp: 10000,
  });
  primary.target = { type: "unit", id: drake.id };

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(primary.hp < primary.maxHp, "primary target hit");
  assert.ok(splashVictim.hp < splashVictim.maxHp, "nearby unit hit by splash");
  assert.ok(primary.statuses?.slow, "primary target chilled");
  assert.ok(splashVictim.statuses?.slow, "splash victim also chilled");
});
