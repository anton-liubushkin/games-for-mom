import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILDING_FOOTPRINT_CELLS,
  buildingFootprintCells,
  buildingFootprintHalf,
  canPlaceBuildingFootprint,
  createGame,
  placementAnchorFromWorld,
  productionSpawnPos,
  tryPlaceBuilding,
  tick,
} from "../js/engine/game.js";
import { cellTopLeft, laneYAt } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 50_000,
    startLumber: 50_000,
  });
}

test("buildings occupy a 2×2 footprint on the unchanged build grid", () => {
  assert.equal(BUILDING_FOOTPRINT_CELLS, 2);
  const cells = buildingFootprintCells({ col: 3, row: 5 });
  assert.deepEqual(cells, [
    { col: 3, row: 5 },
    { col: 4, row: 5 },
    { col: 3, row: 6 },
    { col: 4, row: 6 },
  ]);
});

test("placing a building marks all four cells occupied and centers the sprite", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  for (const cell of buildingFootprintCells({ col: 0, row: 0 })) {
    assert.ok(g.occupied.player.has(`${cell.col},${cell.row}`));
  }
  assert.equal(canPlaceBuildingFootprint(g, "player", { col: 0, row: 0 }), false);
  assert.equal(canPlaceBuildingFootprint(g, "player", { col: 1, row: 0 }), false);
  assert.equal(canPlaceBuildingFootprint(g, "player", { col: 2, row: 0 }), true);

  const b = placed.building;
  assert.equal(b.footprint, 2);
  // Center of the 2×2 block from the top-left of cell (0,0).
  assert.equal(b.x, g.map.cellSize);
  assert.equal(b.y, g.map.pockets[0].originY + g.map.cellSize);
});

test("adjacent 1-cell offset cannot host a second building", () => {
  const g = fresh();
  assert.equal(tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 }).ok, true);
  assert.equal(tryPlaceBuilding(g, "player", "chapel", { col: 1, row: 0 }).ok, false);
  assert.equal(tryPlaceBuilding(g, "player", "chapel", { col: 0, row: 1 }).ok, false);
  assert.equal(tryPlaceBuilding(g, "player", "chapel", { col: 2, row: 0 }).ok, true);
});

test("footprint cannot straddle the road gap between north and mid pockets", () => {
  const g = fresh();
  const north = g.map.pockets.find((p) => p.id === "north");
  const lastNorth = north.rowStart + north.rows - 1;
  assert.equal(
    canPlaceBuildingFootprint(g, "player", { col: 0, row: lastNorth }),
    false,
    "2×2 hanging into the next pocket across the road must be rejected",
  );
});

test("trained units spawn outside the building solid, not at its center", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 2 });
  assert.equal(placed.ok, true);
  const b = placed.building;
  const half = g.map.cellSize; // 2×2 → half-extent == one cell
  const spawn = productionSpawnPos(g, b, 0);
  assert.ok(
    Math.abs(spawn.x - b.x) >= half * 0.9 || Math.abs(spawn.y - b.y) >= half * 0.9,
    `spawn ${spawn.x},${spawn.y} must leave the ${half} half-box around ${b.x},${b.y}`,
  );

  b.spawnTimer = 0;
  tick(g, 0.05);
  const u = g.units.find((unit) => unit.side === "player");
  assert.ok(u);
  assert.ok(
    Math.abs(u.x - b.x) >= half * 0.85 || Math.abs(u.y - b.y) >= half * 0.85,
    "spawned unit must not sit inside the building footprint",
  );
});

test("roadside building spawns onto the road, not across it into the next pocket", () => {
  const g = fresh();
  const north = g.map.pockets.find((p) => p.id === "north");
  const anchorRow = north.rowStart + north.rows - 2; // 2×2 sits on the pocket's south lip
  const placed = tryPlaceBuilding(g, "player", "barracks", {
    col: 2,
    row: anchorRow,
  });
  assert.equal(placed.ok, true, "barracks must fit on the north pocket lip");
  const b = placed.building;
  const laneY = g.map.laneYs[b.lane ?? 0];
  const roadHalf = g.map.laneHalf;
  const spawn = productionSpawnPos(g, b, 0);

  // Must not jump the road gap into the mid-pocket build cells (~laneY + 256).
  const midPocketY = laneY + roadHalf + g.map.cellSize;
  assert.ok(
    spawn.y < midPocketY - 8,
    `spawn y=${spawn.y} jumped toward mid pocket (lane ${laneY}, mid~${midPocketY})`,
  );
  // Prefer the walkable road / near-lip over the far side of the keep.
  assert.ok(
    Math.abs(spawn.y - laneY) < Math.abs(b.y - laneY) + g.map.cellSize,
    `spawn y=${spawn.y} should stay near the lane (building ${b.y}, lane ${laneY})`,
  );
});

test("placement cursor aims at footprint center, not top-left cell", () => {
  const g = fresh();
  const mid = g.map.pockets.find((p) => p.id === "mid");
  const anchor = { col: 2, row: mid.rowStart + 2 };
  assert.equal(canPlaceBuildingFootprint(g, "player", anchor), true);
  const tl = cellTopLeft(g.map, "player", anchor);
  const half = buildingFootprintHalf(g.map);
  const centerX = tl.x + half;
  const centerY = tl.y + half;

  const fromCenter = placementAnchorFromWorld(g, "player", centerX, centerY);
  assert.deepEqual(fromCenter, anchor);

  // Cursor on the bottom-right cell of the footprint still resolves to same TL.
  const brX = tl.x + half + g.map.cellSize * 0.4;
  const brY = tl.y + half + g.map.cellSize * 0.4;
  assert.deepEqual(placementAnchorFromWorld(g, "player", brX, brY), anchor);
});

test("mid-equidistant building has no fixed lane and alternates on each spawn", () => {
  const g = fresh();
  const mid = g.map.pockets.find((p) => p.id === "mid");
  const placed = tryPlaceBuilding(g, "player", "barracks", {
    col: 2,
    row: mid.rowStart + 2,
  });
  assert.equal(placed.ok, true);
  const b = placed.building;
  const d0 = Math.abs(b.y - laneYAt(g.map, 0, b.x));
  const d1 = Math.abs(b.y - laneYAt(g.map, 1, b.x));
  assert.ok(Math.abs(d0 - d1) <= 1, `expected equidistant, got d0=${d0} d1=${d1}`);
  assert.equal(b.laneFlexible, true);
  assert.equal(b.lane, null);

  const lanes = [];
  for (let i = 0; i < 3; i += 1) {
    const before = g.units.length;
    b.spawnTimer = 0;
    tick(g, 0.05);
    const spawned = g.units.slice(before);
    assert.ok(spawned.length >= 1, `spawn ${i} produced a unit`);
    lanes.push(spawned[0].lane);
  }
  assert.deepEqual(lanes, [0, 1, 0]);
});

test("upper mid building keeps a fixed nearer lane", () => {
  const g = fresh();
  const mid = g.map.pockets.find((p) => p.id === "mid");
  const placed = tryPlaceBuilding(g, "player", "barracks", {
    col: 2,
    row: mid.rowStart,
  });
  assert.equal(placed.ok, true);
  const b = placed.building;
  assert.equal(b.laneFlexible, false);
  assert.equal(b.lane, 0);

  b.spawnTimer = 0;
  tick(g, 0.05);
  const u = g.units.find((unit) => unit.side === "player");
  assert.equal(u.lane, 0);
});
