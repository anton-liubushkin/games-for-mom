import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";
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
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng: () => 0.1,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function place(state, side, defId, col = 0) {
  const result = tryPlaceBuilding(state, side, defId, { col, row: 0 });
  assert.equal(result.ok, true, `${defId} place`);
  return result.building;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId] ?? state.unitsById[defId];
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
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Anti Air Tower carries the Poisoned Arrows ability from CFDE raw data", () => {
  const tower = orc.buildings.find((b) => b.id === "o000");
  const poison = tower.abilities.find((a) => a.id === "poisoned_arrows");
  assert.ok(poison, "Anti Air Tower must carry poisoned_arrows");
  assert.equal(poison.dps, 5);
  assert.equal(poison.duration, 4);
  assert.equal(poison.slowAmount, 0.25);
  assert.equal(poison.attackSpeedBonus, 0.25);
});

test("Anti Air Tower's Poisoned Arrows damages and slows a hit target over time", () => {
  const state = fresh();
  const tower = place(state, "player", "o000");
  const victim = addUnit(state, "footman", "ai", tower.x + 60, tower.y, {
    hp: 100000,
    maxHp: 100000,
  });

  for (let i = 0; i < 40 && !victim.statuses.poison; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(victim.statuses.poison, "tower hit must poison the victim");
  assert.equal(victim.statuses.poison.dps, 5);
  assert.equal(victim.statuses.poison.remaining, 4);
  assert.ok(victim.statuses.slow, "poison must also slow the victim");
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.75);
  assert.equal(victim.statuses.slow.attackSpeedFactor, 0.75);
});

test("Wyvern Rider's Minor Poison Attack also slows attack speed, not just movement", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 100000,
    maxHp: 100000,
  });
  addUnit(state, "o009", "player", 500, y, {
    attackTimer: 0,
    target: { type: "unit", id: victim.id },
  });

  for (let i = 0; i < 20 && !victim.statuses.poison; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(victim.statuses.poison, "wyvern hit must poison the victim");
  assert.equal(victim.statuses.poison.dps, 12);
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.75);
  assert.equal(
    victim.statuses.slow.attackSpeedFactor,
    0.75,
    "tooltip explicitly slows attack speed too, not just movement",
  );
});
