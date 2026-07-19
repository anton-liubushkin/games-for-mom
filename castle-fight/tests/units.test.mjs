import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tryPlaceBuilding, tick, selectBuilding, cancelPlacement, tryPlace } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));

function fresh() {
  return createGame({ human, combatTable, startGold: 2000, startLumber: 2000, castleHp: 500 });
}

test("placing a spawner spends resources and occupies cell", () => {
  const g = fresh();
  const before = { gold: g.player.eco.gold, lumber: g.player.eco.lumber };
  const res = tryPlaceBuilding(g, "player", "footmen_barracks", { col: 0, row: 0 });
  assert.equal(res.ok, true);
  assert.ok(g.player.eco.gold < before.gold);
  assert.equal(g.player.buildings.length, 1);
  const again = tryPlaceBuilding(g, "player", "defenders_hall", { col: 0, row: 0 });
  assert.equal(again.ok, false);
  assert.equal(again.reason, "occupied");
});

test("cancel placement does not spend", () => {
  const g = fresh();
  const gold = g.player.eco.gold;
  selectBuilding(g, "knight_stables");
  cancelPlacement(g);
  assert.equal(g.selectedBuildingId, null);
  assert.equal(g.player.eco.gold, gold);
});

test("building eventually spawns a unit", () => {
  const g = fresh();
  tryPlaceBuilding(g, "player", "footmen_barracks", { col: 1, row: 1 });
  for (let i = 0; i < 400; i++) tick(g, 0.05);
  assert.ok(g.units.some((u) => u.side === "player"));
});

test("units damage enemy castle and can win", () => {
  const g = fresh();
  g.ai.castleHp = 80;
  g.ai.castleMaxHp = 80;
  // Spawn a siege unit near AI castle manually
  g.units.push({
    id: "u_test",
    defId: "mortar_team",
    side: "player",
    lane: 0,
    x: g.map.width - 40,
    y: g.map.laneYs[0],
    hp: 280,
    maxHp: 280,
    attackTimer: 0,
    targetId: null,
  });
  for (let i = 0; i < 200; i++) tick(g, 0.05);
  assert.equal(g.phase, "ended");
  assert.equal(g.winner, "player");
});

test("tryPlace uses selected building", () => {
  const g = fresh();
  selectBuilding(g, "defenders_hall");
  const res = tryPlace(g, { col: 2, row: 4 });
  assert.equal(res.ok, true);
  assert.equal(g.player.buildings[0].defId, "defenders_hall");
});
