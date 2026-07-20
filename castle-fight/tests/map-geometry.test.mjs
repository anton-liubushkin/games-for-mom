import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMapFromGeometry,
  wc3ToBrowser,
} from "../js/engine/map-geometry.js";
import { baseFrontX, createMap } from "../js/engine/map.js";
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
  assert.ok(map.baseWalls.length >= 4);
  assert.ok(map.forests.length > 0);
  assert.equal(map.trees.length, geometry.trees.length);
  assert.ok(map.playerCastle.x < map.width / 2);
  assert.ok(map.aiCastle.x > map.width / 2);

  const playerStart = wc3ToBrowser(geometry, geometry.starts[1]);
  const aiStart = wc3ToBrowser(geometry, geometry.starts[4]);
  assert.equal(map.playerCastle.x + map.playerCastle.w / 2, playerStart.x);
  assert.equal(map.aiCastle.x + map.aiCastle.w / 2, aiStart.x);

  assert.equal(
    map.columnXs.player.length,
    map.columnXs.ai.length,
    "player and AI build columns must match",
  );
  assert.equal(map.columnXs.player.length, map.cols);
});

test("buildMapFromGeometry uses the primary inner fence lines", () => {
  const map = buildMapFromGeometry(geometry);
  const playerFence = wc3ToBrowser(geometry, { x: -2016, y: 0 }).x;
  const aiFence = wc3ToBrowser(geometry, { x: 2016, y: 0 }).x;

  assert.equal(baseFrontX(map, "player"), playerFence);
  assert.equal(baseFrontX(map, "ai"), aiFence);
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
