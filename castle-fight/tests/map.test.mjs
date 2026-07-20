import test from "node:test";
import assert from "node:assert/strict";
import {
  createMap,
  baseFrontX,
  cellWorldPos,
  worldToCell,
  isOnLaneCorridor,
  laneYAt,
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

test("laneYAt matches baseline at base fronts and diverges at center", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;

  assert.equal(laneYAt(map, 0, x0), map.laneYs[0]);
  assert.equal(laneYAt(map, 1, x0), map.laneYs[1]);
  assert.equal(laneYAt(map, 0, x1), map.laneYs[0]);
  assert.equal(laneYAt(map, 1, x1), map.laneYs[1]);

  const gapBase = map.laneYs[1] - map.laneYs[0];
  const gapMid = laneYAt(map, 1, midX) - laneYAt(map, 0, midX);
  assert.ok(gapMid > gapBase + 20, `mid gap ${gapMid} vs base ${gapBase}`);
  assert.ok(laneYAt(map, 0, midX) < map.laneYs[0]);
  assert.ok(laneYAt(map, 1, midX) > map.laneYs[1]);
});

test("isOnLaneCorridor uses curved centerline when x is provided", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const y0mid = laneYAt(map, 0, midX);
  assert.equal(isOnLaneCorridor(map, y0mid, midX), true);
  // Far outside both curved corridors at midX
  const outside = y0mid - map.laneHalf - 5;
  assert.equal(isOnLaneCorridor(map, outside, midX), false);
  // Without x, baseline Y is still a corridor (backward compatible)
  assert.equal(isOnLaneCorridor(map, map.laneYs[0]), true);
  // With x at mid, a point on the baseline road Y that sits between the two
  // curved roads (in the widened mid gap south of lane0 corridor) is off-road:
  // only valid if that Y is actually outside both corridors — pick explicitly:
  const betweenRoads = (laneYAt(map, 0, midX) + map.laneHalf + laneYAt(map, 1, midX) - map.laneHalf) / 2;
  assert.equal(isOnLaneCorridor(map, betweenRoads, midX), false);
});

test("grab trees sit inside midforest beside roads, not on corridors", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  assert.ok(map.trees.length > 0);
  for (const tree of map.trees) {
    assert.equal(
      isOnLaneCorridor(map, tree.y, tree.x),
      false,
      `tree ${tree.id} must not sit on the road`,
    );
    assert.ok(tree.x > x0 && tree.x < x1, "grab trees stay in midfield");
    const top = laneYAt(map, 0, tree.x) + map.laneHalf;
    const bot = laneYAt(map, 1, tree.x) - map.laneHalf;
    assert.ok(
      tree.y > top && tree.y < bot,
      `tree ${tree.id} must sit between the roads`,
    );
  }
});
