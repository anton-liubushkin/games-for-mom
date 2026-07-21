import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace, aiRace = human) {
  const state = createGame({
    human: playerRace,
    playerRace,
    aiRace,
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

function place(state, side, defId, slot = 0) {
  const col = slot * 2;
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

test("Death Pit Sudden Death kills a random enemy and starts cooldown", () => {
  const state = fresh(undead);
  const pit = place(state, "player", "h00A");
  const foe = addUnit(state, "footman", "ai", pit.x + 40, pit.y, {
    id: "victim",
  });

  tick(state, 0.05);

  assert.equal(foe.hp, 0);
  assert.equal(pit.spellCds.sudden_death, 15);
});

test("Ceremonial Totem Tribal Blessing buffs a random ally", () => {
  const state = fresh(orc);
  const totem = place(state, "player", "h02R");
  const ally = addUnit(state, "o001", "player", totem.x + 30, totem.y, {
    id: "grunt",
  });
  const beforeHp = ally.maxHp;

  tick(state, 0.05);

  assert.equal(totem.spellCds.tribal_blessing, 10);
  assert.ok(ally.maxHp > beforeHp);
  assert.ok(ally.statuses.tribal_blessing);
  assert.equal(ally.statuses.tribal_blessing.flatDamage, 20);
});
