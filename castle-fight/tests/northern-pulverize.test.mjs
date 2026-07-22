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

function fresh(rng) {
  const state = createGame({
    human: northern,
    playerRace: northern,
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

test("Wandigoo's Pulverize (always-proc rng) hits nearby enemies for 80, farther ones for half", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const wandigoo = addUnit(state, "n012", "player", 500, y);
  // Root splash fixtures (moveSpeed 0) so icon-sized body separation cannot
  // shove victims out of the authored 75/125-wu pulverize rings.
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  // Pulverize's authored 150/250 diameters become 75/125-wu radii measured
  // from the primary target (not the attacker).
  const innerVictim = addUnit(state, "footman", "ai", 580, y, {
    id: "innerVictim",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  const outerVictim = addUnit(state, "footman", "ai", 620, y, {
    id: "outerVictim",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  primary.target = { type: "unit", id: wandigoo.id };

  tick(state, 0.05);

  const innerLoss = innerVictim.maxHp - innerVictim.hp;
  const outerLoss = outerVictim.maxHp - outerVictim.hp;
  assert.ok(innerLoss > 0, "nearby enemy should take pulverize splash damage");
  assert.ok(outerLoss > 0, "farther enemy (within 250) should also take reduced splash damage");
  assert.ok(
    Math.abs(outerLoss - innerLoss / 2) < 0.01,
    `outer damage (${outerLoss}) should be half of inner damage (${innerLoss})`,
  );
});

test("Wandigoo's Pulverize never procs when rng always rolls above the 25% chance", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const wandigoo = addUnit(state, "n012", "player", 500, y);
  const primary = addUnit(state, "footman", "ai", 520, y, { id: "primary", hp: 10000, maxHp: 10000 });
  const innerVictim = addUnit(state, "footman", "ai", 540, y, {
    id: "innerVictim",
    hp: 10000,
    maxHp: 10000,
  });
  primary.target = { type: "unit", id: wandigoo.id };

  tick(state, 0.05);

  assert.equal(innerVictim.hp, innerVictim.maxHp, "no proc should mean no splash damage");
});
