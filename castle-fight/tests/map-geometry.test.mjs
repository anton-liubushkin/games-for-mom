import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMapFromGeometry,
  dualFenceXs,
  wc3ToBrowser,
} from "../js/engine/map-geometry.js";
import {
  allCells,
  baseFrontX,
  cellColLeft,
  createMap,
  isInsideBuildZone,
  cliffLevelAt,
} from "../js/engine/map.js";
import { createGame } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const geometry = JSON.parse(
  readFileSync(join(root, "data/cfde-map-geometry.json"), "utf8"),
);
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

test("wc3ToBrowser translates the playable origin and flips Y", () => {
  assert.deepEqual(
    wc3ToBrowser(geometry, {
      x: geometry.playable.minX,
      y: geometry.playable.maxY,
    }),
    { x: 0, y: 0 },
  );
  assert.deepEqual(
    wc3ToBrowser(geometry, {
      x: geometry.playable.maxX,
      y: geometry.playable.minY,
    }),
    {
      x: geometry.playable.width,
      y: geometry.playable.height,
    },
  );
});

test("buildMapFromGeometry derives the CFDE world and gameplay geometry", () => {
  const map = buildMapFromGeometry(geometry);

  assert.equal(map.width, geometry.playable.width);
  assert.equal(map.height, geometry.playable.height);
  assert.equal(map.laneYs[1] - map.laneYs[0], geometry.lanes.separation);
  assert.ok(map.baseWalls.length >= 8, "both inner and outer walls per side");
  assert.ok(map.forests.length > 0);
  assert.ok(
    map.trees.length < geometry.trees.length,
    "wall-line trees are filtered so fences stay clear",
  );
  assert.ok(map.playerCastle.x < map.width / 2);
  assert.ok(map.aiCastle.x > map.width / 2);
  // 4×4 keep, 5 cells from the map edge (4 build + 1 gap).
  assert.equal(map.playerCastle.w, 4 * map.cellSize);
  assert.equal(map.playerCastle.h, 4 * map.cellSize);
  assert.equal(map.playerCastle.x, 5 * map.cellSize);
  assert.equal(
    map.aiCastle.x,
    map.width - 5 * map.cellSize - map.aiCastle.w,
  );

  assert.equal(
    map.columnXs.player.length,
    map.columnXs.ai.length,
    "player and AI build columns must match",
  );
  assert.equal(map.columnXs.player.length, map.cols);
});

test("buildMapFromGeometry uses dual CFDE fence lines", () => {
  const map = buildMapFromGeometry(geometry);
  const player = dualFenceXs(geometry, "player");
  const ai = dualFenceXs(geometry, "ai");
  assert.equal(player.inner, -2016);
  assert.equal(player.outer, -3552);
  assert.equal(ai.inner, 2016);
  assert.equal(ai.outer, 3552);

  assert.equal(baseFrontX(map, "player"), wc3ToBrowser(geometry, { x: -2016, y: 0 }).x);
  assert.equal(baseFrontX(map, "ai"), wc3ToBrowser(geometry, { x: 2016, y: 0 }).x);
  assert.equal(map.baseOuterXs.player, wc3ToBrowser(geometry, { x: -3552, y: 0 }).x);
  assert.equal(map.baseOuterXs.ai, wc3ToBrowser(geometry, { x: 3552, y: 0 }).x);
});

test("build zones cover keep flanks and terrace mid between roads", () => {
  const map = buildMapFromGeometry(geometry);
  assert.ok(map.midRows > 0, "mid pocket between roads");
  const midY = map.height / 2;
  // Rear pocket behind the castle (cliff 2) — not on the keep footprint.
  const rearX = map.cellSize * 1.5;
  assert.equal(cliffLevelAt(map, rearX, midY), 2);
  assert.equal(isInsideBuildZone(map, "player", rearX, midY), true);
  // Keep footprint / flush ring is not buildable.
  const keepX = map.playerCastle.x + map.playerCastle.w / 2;
  assert.equal(isInsideBuildZone(map, "player", keepX, midY), false);
  // Terrace between walls, between the two roads.
  const terraceX = (map.baseOuterXs.player + map.baseFrontXs.player) / 2;
  assert.equal(cliffLevelAt(map, terraceX, midY), 1);
  assert.equal(isInsideBuildZone(map, "player", terraceX, midY), true);
});

test("build zones stay inside city walls (13 cells inset from map edges)", () => {
  const map = buildMapFromGeometry(geometry);
  const rearX = map.cellSize * 1.5;
  const edgePad = 13 * map.cellSize;
  // Just outside the inset — beyond the painted city N/S walls.
  assert.equal(isInsideBuildZone(map, "player", rearX, edgePad - map.cellSize / 2), false);
  assert.equal(
    isInsideBuildZone(map, "player", rearX, map.height - edgePad + map.cellSize / 2),
    false,
  );
  // Just inside the inset should still be buildable (north/south pockets).
  assert.equal(isInsideBuildZone(map, "player", rearX, edgePad + map.cellSize / 2), true);
  assert.equal(
    isInsideBuildZone(map, "player", rearX, map.height - edgePad - map.cellSize / 2),
    true,
  );
});

test("deep keep columns are continuous; mid keep-out punches the castle hole", () => {
  const map = buildMapFromGeometry(geometry);
  const deep = map.columnXs.player.slice(0, map.backCols);
  // Full strip edge → outer wall (no missing Xs above/below the keep).
  assert.deepEqual(deep.slice(0, 10), [
    0, 128, 256, 384, 512, 640, 768, 896, 1024, 1152,
  ]);
  assert.equal(map.playerCastle.x, 640);
  assert.equal(map.playerCastle.w, 512);

  const midRow = map.pockets.find((p) => p.id === "mid").rowStart + 2;
  const northRow = 0;
  const cells = allCells(map, "player");
  const onKeepoutStrip = (cell) => {
    const x = cellColLeft(map, "player", cell.col);
    return x >= 512 && x < 1280;
  };
  // Under the keep (mid): keep-out removes those cells from the build set.
  assert.equal(isInsideBuildZone(map, "player", 640 + 64, map.height / 2), false);
  assert.equal(
    cells.some((cell) => cell.row === midRow && onKeepoutStrip(cell)),
    false,
    "mid band has no placeable cells on the castle keep-out strip",
  );
  // North of the roads: same X is buildable (continuous deep keep).
  assert.equal(
    isInsideBuildZone(map, "player", 640 + 64, map.pockets[0].originY + 64),
    true,
  );
  assert.ok(
    cells.some((cell) => cell.row === northRow && cellColLeft(map, "player", cell.col) === 640),
    "north band keeps the column under the castle's X",
  );
});

test("terrace is 10 cols trimmed from a 12-col band without shifting survivors", () => {
  const map = buildMapFromGeometry(geometry);
  assert.equal(map.frontCols, 10);
  assert.equal(map.backCols, 22);
  // Previous 12-col terrace started at the outer wall; trim drops ±1 cell.
  const terrace = map.columnXs.player.slice(map.backCols);
  assert.deepEqual(
    terrace,
    [2976, 3104, 3232, 3360, 3488, 3616, 3744, 3872, 4000, 4128],
  );
  const deepLast = map.columnXs.player[map.backCols - 1];
  assert.ok(
    terrace[0] - (deepLast + map.cellSize) > 48,
    "gap between deep keep and terrace widens after trim",
  );
});

test("city walls include the mid segment between the two road gates", () => {
  const map = buildMapFromGeometry(geometry);
  const midY0 = map.laneYs[0] + map.laneHalf;
  const midY1 = map.laneYs[1] - map.laneHalf;
  const midWalls = map.baseWalls.filter(
    (wall) => wall.y < midY1 && wall.y + wall.h > midY0,
  );
  assert.ok(midWalls.length >= 4, "inner+outer mid walls on both sides");
  const midCenter = (midY0 + midY1) / 2;
  assert.ok(
    midWalls.some(
      (wall) =>
        wall.side === "player" &&
        wall.x === map.baseFrontXs.player &&
        wall.y <= midCenter &&
        wall.y + wall.h >= midCenter,
    ),
    "player inner fence blocks the mid pocket exit",
  );
});

test("createMap defaults to CFDE geometry", () => {
  const map = createMap();
  assert.equal(map.width, geometry.playable.width);
  assert.equal(map.height, geometry.playable.height);
});

test("createGame uses the same CFDE geometry as createMap", () => {
  const game = createGame({ human, combatTable, castleDefense });
  const map = createMap();

  assert.equal(game.map.width, map.width);
  assert.equal(game.map.height, map.height);
  assert.deepEqual(game.map.baseFrontXs, map.baseFrontXs);
});
