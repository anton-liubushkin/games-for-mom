import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  isLaneReachable,
  productionSpawnPos,
  moveUnitToward,
  tryPlaceBuilding,
  UNIT_RADIUS,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { laneYAt } from "../js/engine/map.js";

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

/** Tight 3×3 ring of own watch towers; center courtyard is free but sealed. */
function injectOwnTowerRing(state, cx, cy) {
  const gap = state.map.cellSize * 2 - 8; // centers ~touching 2×2 footprints
  const offsets = [
    [-gap, -gap],
    [0, -gap],
    [gap, -gap],
    [-gap, 0],
    [gap, 0],
    [-gap, gap],
    [0, gap],
    [gap, gap],
  ];
  let n = 0;
  for (const [dx, dy] of offsets) {
    state.player.buildings.push({
      id: `ring-${n++}`,
      defId: "watch_tower",
      side: "player",
      footprint: 2,
      x: cx + dx,
      y: cy + dy,
      hp: 500,
      maxHp: 500,
      cell: { col: 0, row: 0 },
      ...createSkillRuntime(state.player.buildingsById.watch_tower),
    });
  }
  return { cx, cy };
}

function injectEnemyTowerRing(state, cx, cy) {
  const gap = state.map.cellSize * 2 - 8;
  const offsets = [
    [-gap, -gap],
    [0, -gap],
    [gap, -gap],
    [-gap, 0],
    [gap, 0],
    [-gap, gap],
    [0, gap],
    [gap, gap],
  ];
  let n = 0;
  for (const [dx, dy] of offsets) {
    state.ai.buildings.push({
      id: `enemy-ring-${n++}`,
      defId: "watch_tower",
      side: "ai",
      footprint: 2,
      x: cx + dx,
      y: cy + dy,
      hp: 500,
      maxHp: 500,
      cell: { col: 0, row: 0 },
      ...createSkillRuntime(state.ai.buildingsById.watch_tower),
    });
  }
}

test("sealed own-tower courtyard is not lane-reachable; open road is", () => {
  const state = fresh();
  const laneY = laneYAt(state.map, 0, state.map.width * 0.35);
  const cx = state.map.width * 0.35;
  const cy = laneY - state.map.cellSize * 4;
  injectOwnTowerRing(state, cx, cy);

  assert.equal(
    isLaneReachable(state, cx, cy),
    false,
    "courtyard center must be sealed from the lane",
  );
  assert.equal(
    isLaneReachable(state, cx, laneY),
    true,
    "lane centerline must stay reachable",
  );
});

test("production spawn skips a sealed own courtyard next to the producer", () => {
  const state = fresh();
  const laneY = laneYAt(state.map, 0, state.map.width * 0.35);
  const cx = state.map.width * 0.35;
  const cy = laneY - state.map.cellSize * 4;
  injectOwnTowerRing(state, cx, cy);

  // Producer sits on the south rim — courtyard is a nearby free pocket.
  const southGap = state.map.cellSize * 2 - 8;
  const barracks = {
    id: "pocket-rax",
    defId: "barracks",
    side: "player",
    footprint: 2,
    lane: 0,
    x: cx,
    y: cy + southGap,
    hp: 1200,
    maxHp: 1200,
    cell: { col: 0, row: 0 },
    productionOn: true,
    ...createSkillRuntime(state.player.buildingsById.barracks),
  };
  state.player.buildings.push(barracks);

  const spawn = productionSpawnPos(state, barracks, 0, 0);
  assert.equal(
    isLaneReachable(state, spawn.x, spawn.y),
    true,
    `spawn (${spawn.x},${spawn.y}) must reach a lane`,
  );
  const half = state.map.cellSize - 4;
  assert.ok(
    Math.hypot(spawn.x - cx, spawn.y - cy) > half * 0.6,
    `spawn must not sit in the courtyard (spawn=${spawn.x},${spawn.y} court=${cx},${cy})`,
  );
});

test("unit trapped in own courtyard is ejected toward a lane", () => {
  const state = fresh();
  const laneY = laneYAt(state.map, 0, state.map.width * 0.35);
  const cx = state.map.width * 0.35;
  const cy = laneY - state.map.cellSize * 4;
  // Ring with a south gap so speed-capped eject can walk out (no teleport).
  const gap = state.map.cellSize * 2 - 8;
  const offsets = [
    [-gap, -gap],
    [0, -gap],
    [gap, -gap],
    [-gap, 0],
    [gap, 0],
    [-gap, gap],
    // omit [0, gap] — lane-facing mouth
    [gap, gap],
  ];
  let n = 0;
  for (const [dx, dy] of offsets) {
    state.player.buildings.push({
      id: `ring-${n++}`,
      defId: "watch_tower",
      side: "player",
      x: cx + dx,
      y: cy + dy,
      hp: 500,
      maxHp: 500,
      footprint: 2,
    });
  }

  const unit = {
    id: "pocket-unit",
    defId: "footman",
    side: "player",
    lane: 0,
    x: cx,
    y: cy,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);

  const stats = { moveSpeed: 270, isAir: false };
  const y0 = unit.y;
  for (let i = 0; i < 200; i += 1) {
    moveUnitToward(state, unit, stats, cx + 800, laneY, 0.05);
  }
  assert.ok(
    unit.y > y0 + 40,
    `eject should walk toward the lane mouth (y0=${y0}, y=${unit.y})`,
  );
  assert.equal(
    isLaneReachable(state, unit.x, unit.y),
    true,
    `unit still trapped at (${unit.x},${unit.y})`,
  );
  // No single-frame teleport: max travel is moveSpeed * dt * frames.
  const maxTravel = 270 * 0.05 * 200 + 1;
  assert.ok(
    Math.hypot(unit.x - cx, unit.y - cy) <= maxTravel,
    "pocket exit must stay within speed budget",
  );
});

test("unit trapped by enemy towers is not friendly-ejected", () => {
  const state = fresh();
  const laneY = laneYAt(state.map, 0, state.map.width * 0.55);
  const cx = state.map.width * 0.55;
  const cy = laneY - state.map.cellSize * 4;
  injectEnemyTowerRing(state, cx, cy);

  const unit = {
    id: "siege-pocket",
    defId: "footman",
    side: "player",
    lane: 0,
    x: cx,
    y: cy,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);

  assert.equal(isLaneReachable(state, unit.x, unit.y), false);
  const stats = { moveSpeed: 270, isAir: false };
  for (let i = 0; i < 40; i += 1) {
    moveUnitToward(state, unit, stats, cx + 800, laneY, 0.05);
  }
  // May jiggle inside the ring, but must not teleport out onto the road.
  assert.equal(isLaneReachable(state, unit.x, unit.y), false);
  assert.ok(
    Math.hypot(unit.x - cx, unit.y - cy) < state.map.cellSize * 1.5,
    `enemy pocket must keep the attacker inside (x=${unit.x}, y=${unit.y})`,
  );
});

test("open roadside barracks spawn stays lane-reachable", () => {
  const state = fresh();
  const north = state.map.pockets.find((p) => p.id === "north");
  const anchorRow = north.rowStart + north.rows - 2;
  const placed = tryPlaceBuilding(state, "player", "barracks", {
    col: 2,
    row: anchorRow,
  });
  assert.equal(placed.ok, true);
  const spawn = productionSpawnPos(state, placed.building, 0);
  assert.equal(isLaneReachable(state, spawn.x, spawn.y), true);
  assert.ok(Math.abs(spawn.y - laneYAt(state.map, placed.building.lane ?? 0, spawn.x)) < state.map.cellSize * 1.5);
});
