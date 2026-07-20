import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingDefinition,
  createGame,
  tryPlaceBuilding,
  unitDefinition,
  tick,
} from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(readFileSync(join(root, "data/castle-defense.json"), "utf8"));

function rosterWithCollidingIds(name, barracksGold, footmanHp) {
  const roster = structuredClone(human);
  roster.name = name;
  roster.buildings.find((building) => building.id === "barracks").gold =
    barracksGold;
  roster.units.find((unit) => unit.id === "footman").hp = footmanHp;
  roster.economy = {
    ...roster.economy,
    startGold: barracksGold * 10,
  };
  return roster;
}

test("each side resolves colliding roster ids from its own race", () => {
  const playerRace = rosterWithCollidingIds("Player", 100, 111);
  const aiRace = rosterWithCollidingIds("AI", 250, 222);
  const state = createGame({
    playerRace,
    aiRace,
    combatTable,
    castleDefense,
  });

  assert.equal(state.human, playerRace);
  assert.equal(state.roster, aiRace);
  assert.equal(state.player.buildingsById.barracks.gold, 100);
  assert.equal(state.ai.buildingsById.barracks.gold, 250);
  assert.equal(state.player.eco.gold, 1000);
  assert.equal(state.ai.eco.gold, 2500);
  assert.equal(tryPlaceBuilding(state, "player", "barracks", { col: 0, row: 0 }).ok, true);
  assert.equal(tryPlaceBuilding(state, "ai", "barracks", { col: 0, row: 0 }).ok, true);

  const [playerBuilding] = state.player.buildings;
  const [aiBuilding] = state.ai.buildings;
  assert.equal(buildingDefinition(state, playerBuilding).gold, 100);
  assert.equal(buildingDefinition(state, aiBuilding).gold, 250);

  for (let step = 0; step < 400; step += 1) tick(state, 0.05);
  const playerUnit = state.units.find((unit) => unit.side === "player");
  const aiUnit = state.units.find((unit) => unit.side === "ai");
  assert.equal(unitDefinition(state, playerUnit).hp, 111);
  assert.equal(unitDefinition(state, aiUnit).hp, 222);
});
