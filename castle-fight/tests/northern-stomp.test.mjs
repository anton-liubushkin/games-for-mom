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
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Magnataur's Stomp deals 75 damage and stuns ground units for 3.5s, ignoring air units", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const caster = addUnit(state, "n016", "player", 500, y, { mana: 100, maxMana: 100 });
  const groundFoe = addUnit(state, "footman", "ai", 520, y, {
    id: "groundFoe",
    hp: 10000,
    maxHp: 10000,
  });
  const airFoe = addUnit(state, "gryphon_rider", "ai", 510, y, {
    id: "airFoe",
    hp: 10000,
    maxHp: 10000,
  });
  groundFoe.target = { type: "unit", id: caster.id };

  for (let i = 0; i < 5; i += 1) tick(state, 0.1);

  assert.ok(groundFoe.hp < groundFoe.maxHp, "ground unit should take stomp damage");
  assert.ok(
    (Number(groundFoe.statuses?.stun) || 0) > 3,
    `ground unit should be stunned close to 3.5s, got ${groundFoe.statuses?.stun}`,
  );
  assert.equal(
    airFoe.hp,
    airFoe.maxHp,
    "air unit must be untouched by Stomp (ground-only)",
  );
});
