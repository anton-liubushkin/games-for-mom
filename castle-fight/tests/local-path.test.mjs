import test from "node:test";
import assert from "node:assert/strict";
import {
  findLocalPath,
  segmentBlocked,
  buildBodyIndex,
  NAV_CELL_RADII,
  NAV_FAIL_WAIT,
  NAV_BLACKLIST_TTL,
  NAV_DENSITY_COST,
} from "../js/engine/local-path.js";
import {
  createGame,
  moveUnitToward,
  separateUnits,
  UNIT_SEPARATION_RADIUS,
  UNIT_RADIUS,
  PATH_CLEARANCE_PAD,
} from "../js/engine/game.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

function pushUnit(g, id, x, y, side = "player", extra = {}) {
  g.units.push({
    id,
    defId: "footman",
    side,
    lane: 0,
    x,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
    ...extra,
  });
  return g.units.find((u) => u.id === id);
}

test("segmentBlocked detects standing body on the line", () => {
  assert.equal(
    segmentBlocked(0, 0, 200, 0, {
      solids: [],
      pad: 0,
      standing: [{ x: 100, y: 0, id: "a" }],
      standingRadius: UNIT_SEPARATION_RADIUS,
    }),
    true,
  );
  assert.equal(
    segmentBlocked(0, 0, 200, 0, {
      solids: [],
      pad: 0,
      standing: [{ x: 100, y: 80, id: "a" }],
      standingRadius: UNIT_SEPARATION_RADIUS,
    }),
    false,
  );
});

test("findLocalPath returns null radii list includes 32", () => {
  assert.deepEqual(NAV_CELL_RADII, [2, 4, 8, 16, 32]);
});

test("findLocalPath flanks a standing blocker instead of going through", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const path = findLocalPath({
    startX: 900,
    startY: y,
    goalX: 1200,
    goalY: y,
    mapWidth: g.map.width,
    mapHeight: g.map.height,
    cellSize: g.map.cellSize,
    solids: [],
    pad: PATH_CLEARANCE_PAD,
    standing: [{ x: 1050, y, id: "blocker" }],
    standingRadius: UNIT_SEPARATION_RADIUS,
    ignoreStandingIds: [],
  });
  assert.ok(path?.points?.length, "expected a path");
  const maxAbsDy = Math.max(...path.points.map((p) => Math.abs(p.y - y)));
  assert.ok(maxAbsDy > UNIT_SEPARATION_RADIUS * 0.5, "path must leave the spine");
  for (const p of path.points) {
    assert.ok(
      Math.hypot(p.x - 1050, p.y - y) >= UNIT_SEPARATION_RADIUS - 1,
      `waypoint inside blocker (${p.x},${p.y})`,
    );
  }
});

test("clear chase does not allocate a navPath", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const rear = pushUnit(g, "rear", 800, y, "player", {
    pathPhase: "chase",
    target: { type: "unit", id: "ghost" },
  });
  const stats = { moveSpeed: 270, isAir: false };
  moveUnitToward(g, rear, stats, 1100, y, 0.05);
  assert.equal(rear.navPath, null);
});

test("rear does not teleport sideways past a standing ally", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const front = pushUnit(g, "front", 1000, y, "player", {
    heldPosition: true,
    pathPhase: "attack",
    target: { type: "unit", id: "dummy" },
  });
  const rear = pushUnit(g, "rear", 1000 - UNIT_SEPARATION_RADIUS * 2 + 4, y, "player", {
    pathPhase: "chase",
    target: { type: "unit", id: "enemy" },
  });
  pushUnit(g, "enemy", 1300, y, "ai", { moveSpeed: 0, heldPosition: true });
  const stats = { moveSpeed: 270, isAir: false };
  // One move step + one speed-capped yield — never a full body-radius teleport.
  const maxStep = stats.moveSpeed * 0.05 * 2.15;
  for (let i = 0; i < 40; i += 1) {
    const ox = rear.x;
    const oy = rear.y;
    moveUnitToward(g, rear, stats, 1300, y, 0.05);
    const step = Math.hypot(rear.x - ox, rear.y - oy);
    assert.ok(
      step <= maxStep,
      `teleport-like step ${step.toFixed(1)} > ${maxStep.toFixed(1)} at frame ${i}`,
    );
    separateUnits(g);
  }
  assert.ok(
    Math.hypot(front.x - 1000, front.y - y) < 4,
    "standing ally must stay put",
  );
  assert.ok(
    rear.navPath?.points?.length || Math.abs(rear.y - y) > UNIT_RADIUS,
    "rear should be navigating a flank or already off-spine",
  );
});

test("third unit flanks two standing allies instead of oscillating between backs", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const a = pushUnit(g, "a", 1100, y - UNIT_SEPARATION_RADIUS * 0.7, "player", {
    heldPosition: true,
    pathPhase: "attack",
    target: { type: "unit", id: "dummy" },
  });
  const b = pushUnit(g, "b", 1100, y + UNIT_SEPARATION_RADIUS * 0.7, "player", {
    heldPosition: true,
    pathPhase: "attack",
    target: { type: "unit", id: "dummy" },
  });
  const rear = pushUnit(g, "rear", 1100 - UNIT_SEPARATION_RADIUS * 2.2, y, "player", {
    pathPhase: "chase",
    target: { type: "unit", id: "enemy" },
  });
  pushUnit(g, "enemy", 1400, y, "ai", { moveSpeed: 0, heldPosition: true });
  const stats = { moveSpeed: 270, isAir: false };
  const a0 = { x: a.x, y: a.y };
  const b0 = { x: b.x, y: b.y };
  let osc = 0;
  let prevSide = Math.sign(rear.y - y) || 1;
  for (let i = 0; i < 100; i += 1) {
    moveUnitToward(g, rear, stats, 1400, y, 0.05);
    separateUnits(g);
    const side = Math.sign(rear.y - y) || prevSide;
    if (side !== prevSide && Math.abs(rear.y - y) > 8) osc += 1;
    prevSide = side;
  }
  assert.ok(Math.hypot(a.x - a0.x, a.y - a0.y) < 5, "anchor A moved");
  assert.ok(Math.hypot(b.x - b0.x, b.y - b0.y) < 5, "anchor B moved");
  const past = rear.x > 1100 + 30;
  const wideFlank = Math.abs(rear.y - y) > UNIT_SEPARATION_RADIUS * 1.6;
  assert.ok(past || wideFlank, "rear must clear past or take a wide flank");
  assert.ok(osc < 14, `side thrash count ${osc}`);
});

test("findLocalPath fails inside a sealed solid pocket", () => {
  const g = fresh();
  const cx = 3000;
  const cy = g.map.laneYs[0];
  // Solid ring: outer box with an inner hole too small once pad is applied —
  // approximate by filling neighbors so the start cell has no free egress.
  const solids = [];
  const step = g.map.cellSize / 4;
  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      solids.push({
        cx: cx + dx * step,
        cy: cy + dy * step,
        hw: step * 0.55,
        hh: step * 0.55,
      });
    }
  }
  const path = findLocalPath({
    startX: cx,
    startY: cy,
    goalX: cx + 800,
    goalY: cy,
    mapWidth: g.map.width,
    mapHeight: g.map.height,
    cellSize: g.map.cellSize,
    solids,
    pad: PATH_CLEARANCE_PAD,
    standing: [],
    standingRadius: UNIT_SEPARATION_RADIUS,
  });
  assert.equal(path, null);
});

test("unreachable chase blacklists target after fail wait", () => {
  const g = fresh();
  const cx = 4000;
  const cy = 3600; // off-road mid pocket — avoid lane gate special cases
  // Forest box seals the unit; goal is outside to the east.
  const inner = 70;
  const thick = 90;
  g.map.forests = [
    { x: cx - inner - thick, y: cy - inner - thick, w: inner * 2 + thick * 2, h: thick },
    { x: cx - inner - thick, y: cy + inner, w: inner * 2 + thick * 2, h: thick },
    { x: cx - inner - thick, y: cy - inner, w: thick, h: inner * 2 },
    { x: cx + inner, y: cy - inner, w: thick, h: inner * 2 },
  ];
  const rear = pushUnit(g, "rear", cx, cy, "player", {
    pathPhase: "chase",
    target: { type: "unit", id: "far" },
  });
  pushUnit(g, "far", cx + 600, cy, "ai", { moveSpeed: 0, heldPosition: true });
  const stats = { moveSpeed: 270, isAir: false };
  // Confirm A* cannot escape the forest box.
  assert.equal(
    findLocalPath({
      startX: cx,
      startY: cy,
      goalX: cx + 600,
      goalY: cy,
      mapWidth: g.map.width,
      mapHeight: g.map.height,
      cellSize: g.map.cellSize,
      solids: g.map.forests.map((f) => ({
        cx: f.x + f.w / 2,
        cy: f.y + f.h / 2,
        hw: f.w / 2,
        hh: f.h / 2,
      })),
      pad: PATH_CLEARANCE_PAD,
      standing: [],
      standingRadius: UNIT_SEPARATION_RADIUS,
    }),
    null,
    "forest box must be sealed for A*",
  );
  const ticks = Math.ceil((NAV_FAIL_WAIT + 0.3) / 0.05) + 10;
  for (let i = 0; i < ticks; i += 1) {
    moveUnitToward(g, rear, stats, cx + 600, cy, 0.05);
  }
  assert.ok(
    rear.targetBlacklist?.far > 0,
    `expected blacklist, target=${JSON.stringify(rear.target)} bl=${JSON.stringify(rear.targetBlacklist)} failWait=${rear.navPath?.failWait}`,
  );
  assert.equal(rear.target, null);
  assert.equal(rear.pathPhase, "march");
});

test("jammed (high pathStall) ally hard-blocks local A* like a standing unit", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  // Not heldPosition — only stalled in a crowd spine.
  const jammed = pushUnit(g, "jam", 1050, y, "player", {
    pathStall: 12,
    pathPhase: "chase",
  });
  const path = findLocalPath({
    startX: 900,
    startY: y,
    goalX: 1300,
    goalY: y,
    mapWidth: g.map.width,
    mapHeight: g.map.height,
    cellSize: g.map.cellSize,
    solids: [],
    pad: PATH_CLEARANCE_PAD,
    standing: [{ x: jammed.x, y: jammed.y, id: jammed.id }],
    standingRadius: UNIT_SEPARATION_RADIUS,
  });
  assert.ok(path?.points?.length, "expected flank around jammed body");
  const maxAbsDy = Math.max(...path.points.map((p) => Math.abs(p.y - y)));
  assert.ok(maxAbsDy > UNIT_SEPARATION_RADIUS * 0.5, "must leave jammed spine");
});

test("chase treats pathStall jammer as blocking and builds a navPath", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  // Midfield — avoid ownCastleBypass redirecting the chase goal near the keep.
  const x0 = g.map.width * 0.45;
  pushUnit(g, "jam", x0 + 150, y, "player", {
    pathStall: 14,
    pathPhase: "chase",
  });
  const rear = pushUnit(g, "rear", x0, y, "player", {
    pathPhase: "chase",
    target: { type: "unit", id: "enemy" },
  });
  pushUnit(g, "enemy", x0 + 450, y, "ai", { moveSpeed: 0, heldPosition: true });
  moveUnitToward(g, rear, { moveSpeed: 270, isAir: false }, x0 + 450, y, 0.05);
  assert.ok(
    rear.navPath?.points?.length,
    "jammed ally on the line should trigger A* navPath",
  );
});

test("soft density cost prefers the open flank over a packed corridor", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  // Hard blocker on the spine; dense soft bodies only on the north flank.
  const standing = [{ x: 1100, y, id: "anchor" }];
  const densityBodies = [];
  for (let i = 0; i < 10; i += 1) {
    densityBodies.push({
      x: 1050 + i * 12,
      y: y - UNIT_SEPARATION_RADIUS * 1.4,
      id: `crowd_${i}`,
    });
  }
  const path = findLocalPath({
    startX: 950,
    startY: y,
    goalX: 1300,
    goalY: y,
    mapWidth: g.map.width,
    mapHeight: g.map.height,
    cellSize: g.map.cellSize,
    solids: [],
    pad: PATH_CLEARANCE_PAD,
    standing,
    standingRadius: UNIT_SEPARATION_RADIUS,
    densityBodies,
    densityRadius: UNIT_SEPARATION_RADIUS * 1.15,
    densityCost: NAV_DENSITY_COST,
  });
  assert.ok(path?.points?.length);
  const avgY =
    path.points.reduce((s, p) => s + p.y, 0) / path.points.length;
  // South (higher y on this map? lane — actually both flanks; packed is NORTH = lower y).
  // Prefer avgY on the open side: south of lane (avgY > y) vs into the pack (avgY < y).
  assert.ok(
    avgY > y - UNIT_SEPARATION_RADIUS * 0.35,
    `path leaned into dense north pack (avgY=${avgY.toFixed(1)} lane=${y.toFixed(1)})`,
  );
});

test("buildBodyIndex segment hit matches linear standing scan", () => {
  const bodies = [
    { x: 100, y: 0, id: "a" },
    { x: 400, y: 200, id: "b" },
  ];
  const index = buildBodyIndex(bodies, 64);
  assert.equal(
    index.hitsSegment(0, 0, 200, 0, 28, null),
    true,
  );
  assert.equal(
    index.hitsSegment(0, 0, 200, 0, 28, new Set(["a"])),
    false,
  );
  assert.equal(segmentBlocked(0, 0, 200, 0, {
    solids: [],
    pad: 0,
    standing: bodies,
    standingRadius: 28,
    bodyIndex: index,
  }), true);
});
