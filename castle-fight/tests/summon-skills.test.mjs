import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nature = JSON.parse(readFileSync(join(root, "data/nature.json"), "utf8"));
const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace) {
  const state = createGame({
    human: playerRace,
    playerRace,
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
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Keeper Summon Treants creates two treants", () => {
  const state = fresh(nature);
  const y = state.map.laneYs[0];
  const keeper = addUnit(state, "e009", "player", 500, y);
  const before = state.units.length;

  tick(state, 0.05);

  assert.ok(keeper.spellCds.summon_treants > 0);
  const treants = state.units.filter((u) => u.defId === "summon_treant");
  assert.equal(treants.length, 2);
  assert.ok(state.units.length >= before + 2);
});

test("Naga Siren Summon Lobsters creates timed lobsters", () => {
  const state = fresh(naga);
  const y = state.map.laneYs[0];
  const siren = addUnit(state, "n00S", "player", 500, y);

  tick(state, 0.05);

  const lobsters = state.units.filter((u) => u.defId === "summon_lobster");
  assert.equal(lobsters.length, 2);
  assert.ok(lobsters.every((u) => Number(u.lifetime) === 45));
  assert.ok(siren.spellCds.summon_lobsters > 0);
});
