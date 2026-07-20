import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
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
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Shaman Buff spends mana and buffs a nearby ally", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const shaman = addUnit(state, "o003", "player", 500, y);
  assert.ok(shaman.mana > 0);
  assert.ok(shaman.manaRegen > 0);
  const ally = addUnit(state, "o005", "player", 520, y, { id: "axe" });
  const manaBefore = shaman.mana;

  tick(state, 0.05);

  assert.ok(shaman.mana < manaBefore);
  assert.ok(shaman.spellCds.shaman_buff > 0);
  assert.ok(ally.statuses.shaman_buff);
});
