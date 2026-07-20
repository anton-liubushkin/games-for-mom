import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tryPlaceBuilding, tick, selectBuilding, cancelPlacement, tryPlace } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(readFileSync(join(root, "data/castle-defense.json"), "utf8"));

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 2000,
    startLumber: 2000,
    castleHp: 500,
  });
}

test("placing a spawner spends resources and occupies cell", () => {
  const g = fresh();
  const before = { gold: g.player.eco.gold };
  const res = tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 });
  assert.equal(res.ok, true);
  assert.ok(g.player.eco.gold < before.gold);
  assert.equal(g.player.buildings.length, 1);
  const again = tryPlaceBuilding(g, "player", "sniper_nest", { col: 0, row: 0 });
  assert.equal(again.ok, false);
  assert.equal(again.reason, "occupied");
});

test("placement requires and spends the building lumber cost", () => {
  const poor = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 2000,
    startLumber: 299,
  });
  const rejected = tryPlaceBuilding(poor, "player", "watch_tower", { col: 0, row: 0 });
  assert.deepEqual(rejected, { ok: false, reason: "resources" });
  assert.deepEqual(
    { gold: poor.player.eco.gold, lumber: poor.player.eco.lumber },
    { gold: 2000, lumber: 299 },
  );

  const funded = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 2000,
    startLumber: 300,
  });
  assert.equal(
    tryPlaceBuilding(funded, "player", "watch_tower", { col: 0, row: 0 }).ok,
    true,
  );
  assert.deepEqual(
    { gold: funded.player.eco.gold, lumber: funded.player.eco.lumber },
    { gold: 1850, lumber: 0 },
  );
});

test("cancel placement does not spend", () => {
  const g = fresh();
  const gold = g.player.eco.gold;
  selectBuilding(g, "gryphon_rock");
  cancelPlacement(g);
  assert.equal(g.selectedBuildingId, null);
  assert.equal(g.player.eco.gold, gold);
});

test("building eventually spawns a unit", () => {
  const g = fresh();
  tryPlaceBuilding(g, "player", "barracks", { col: 1, row: 1 });
  for (let i = 0; i < 400; i++) tick(g, 0.05);
  assert.ok(g.units.some((u) => u.side === "player"));
});

test("units damage enemy castle and can win", () => {
  const g = fresh();
  g.ai.castleHp = 80;
  g.ai.castleMaxHp = 80;
  const cx = g.map.aiCastle.x + g.map.aiCastle.w / 2;
  g.units.push({
    id: "u_test",
    defId: "mortar",
    side: "player",
    lane: 0,
    x: cx - 30,
    y: g.map.laneYs[0],
    hp: 280,
    maxHp: 280,
    attackTimer: 0,
    target: null,
  });
  for (let i = 0; i < 200; i++) tick(g, 0.05);
  assert.equal(g.phase, "ended");
  assert.equal(g.winner, "player");
});

test("tryPlace uses selected building", () => {
  const g = fresh();
  selectBuilding(g, "barracks");
  const res = tryPlace(g, { col: 2, row: 4 });
  assert.equal(res.ok, true);
  assert.equal(g.player.buildings[0].defId, "barracks");
});
