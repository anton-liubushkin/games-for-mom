import test from "node:test";
import assert from "node:assert/strict";
import {
  createMap,
  cellWorldPos,
  worldToCell,
  isOnLaneCorridor,
  allCells,
  laneForCell,
  cellColLeft,
} from "../js/engine/map.js";

test("pocket sizes are 5 / 4 / 5 with 2 back cols", () => {
  const map = createMap();
  assert.equal(map.northRows, 5);
  assert.equal(map.midRows, 4);
  assert.equal(map.southRows, 5);
  assert.equal(map.rows, 14);
  assert.equal(map.backCols, 2);
  assert.equal(map.frontCols, 6);
  assert.equal(map.cols, 8);
});

test("build cell centers are never on lane corridors", () => {
  const map = createMap();
  for (const cell of allCells(map)) {
    const pos = cellWorldPos(map, "player", cell);
    assert.equal(
      isOnLaneCorridor(map, pos.y),
      false,
      `cell ${cell.col},${cell.row} y=${pos.y} overlaps a road`,
    );
  }
});

test("worldToCell round-trips for every build cell including behind castle", () => {
  const map = createMap();
  for (const cell of allCells(map)) {
    const pos = cellWorldPos(map, "player", cell);
    const hit = worldToCell(map, "player", pos.x, pos.y);
    assert.deepEqual(hit, cell);
  }
  // Behind-castle columns sit left of the castle for the player.
  const behind = cellWorldPos(map, "player", { col: 0, row: 0 });
  assert.ok(behind.x < map.playerCastle.x);
  const front = cellWorldPos(map, "player", { col: map.cols - 1, row: 0 });
  assert.ok(front.x > map.playerCastle.x + map.playerCastle.w);
});

test("north pocket feeds top lane, south feeds bottom", () => {
  const map = createMap();
  assert.equal(laneForCell(map, { col: 0, row: 0 }), 0);
  assert.equal(laneForCell(map, { col: 0, row: map.rows - 1 }), 1);
});

test("click on lane center is not a build cell", () => {
  const map = createMap();
  const x = cellColLeft(map, "player", 3) + map.cellSize / 2;
  for (const y of map.laneYs) {
    assert.equal(worldToCell(map, "player", x, y), null);
  }
});
