import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  UNIT_RADIUS,
  UNIT_SEPARATION_RADIUS,
  separateUnits,
  resolveUnitOutOfSolids,
  moveUnitToward,
  tryPlaceBuilding,
  buildingFootprintHalf,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { baseFrontX } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  return createGame({ human, combatTable, castleDefense, startGold: 5000, castleHp: 5000 });
}

function pushFootman(g, id, x, y, side = "player") {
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
  });
}

test("rear marcher goes around a stopped unit instead of shoving it forward", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  // Front holds fire in place but still has normal moveSpeed (real combat).
  pushFootman(g, "front", 900, y);
  pushFootman(g, "rear", 900 - UNIT_SEPARATION_RADIUS * 2 + 4, y);
  const front = g.units.find((u) => u.id === "front");
  const rear = g.units.find((u) => u.id === "rear");
  front.target = { kind: "unit", id: "dummy" };
  front.pathPhase = "attack";
  const frontX0 = front.x;
  const stats = { moveSpeed: 270, isAir: false };
  for (let i = 0; i < 80; i += 1) {
    // Only the rear unit tries to advance — front stays put like an in-range attacker.
    moveUnitToward(g, rear, stats, 1400, y, 0.05);
    separateUnits(g);
  }
  assert.ok(
    front.x < frontX0 + 8,
    `stopped front unit was shoved forward (Δx=${(front.x - frontX0).toFixed(1)})`,
  );
  const clearedPast = rear.x > front.x + UNIT_SEPARATION_RADIUS;
  const wentBeside = Math.abs(rear.y - front.y) > UNIT_SEPARATION_RADIUS * 0.85;
  assert.ok(
    clearedPast || wentBeside,
    `rear must go around, not stick on the spine (rear=${rear.x.toFixed(1)},${rear.y.toFixed(1)})`,
  );
});

test("rear marcher does not shove a stopped enemy forward either", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  pushFootman(g, "enemy", 900, y, "ai");
  pushFootman(g, "rear", 900 - UNIT_SEPARATION_RADIUS * 2 + 4, y, "player");
  const enemy = g.units.find((u) => u.id === "enemy");
  const rear = g.units.find((u) => u.id === "rear");
  enemy.target = { kind: "unit", id: "dummy" };
  enemy.pathPhase = "attack";
  const enemyX0 = enemy.x;
  const stats = { moveSpeed: 270, isAir: false };
  for (let i = 0; i < 80; i += 1) {
    moveUnitToward(g, rear, stats, 1400, y, 0.05);
    separateUnits(g);
  }
  assert.ok(
    enemy.x < enemyX0 + 8,
    `enemy blocker was shoved forward (Δx=${(enemy.x - enemyX0).toFixed(1)})`,
  );
  const clearedPast = rear.x > enemy.x + UNIT_SEPARATION_RADIUS;
  const wentBeside = Math.abs(rear.y - enemy.y) > UNIT_SEPARATION_RADIUS * 0.85;
  assert.ok(clearedPast || wentBeside, "must path around the enemy body");
});

test("separateUnits pushes stacked units apart", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  pushFootman(g, "a", 700, y);
  pushFootman(g, "b", 700, y);
  pushFootman(g, "c", 700.5, y);
  for (let i = 0; i < 40; i += 1) separateUnits(g, 0.05);
  const [a, b, c] = g.units;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= UNIT_SEPARATION_RADIUS * 1.5);
  assert.ok(Math.hypot(a.x - c.x, a.y - c.y) >= UNIT_SEPARATION_RADIUS * 1.5);
  assert.ok(Math.hypot(b.x - c.x, b.y - c.y) >= UNIT_SEPARATION_RADIUS * 1.5);
});

test("marching crowd does not stay in one pixel pile", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  for (let i = 0; i < 6; i++) {
    pushFootman(g, `u${i}`, 500 + i * 0.2, y);
  }
  for (let t = 0; t < 40; t++) tick(g, 0.05);

  const alive = g.units.filter((u) => u.side === "player");
  assert.ok(alive.length >= 4);
  let minPair = Infinity;
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const d = Math.hypot(alive[i].x - alive[j].x, alive[i].y - alive[j].y);
      if (d < minPair) minPair = d;
    }
  }
  assert.ok(minPair >= UNIT_SEPARATION_RADIUS, `expected spacing, got ${minPair}`);
});

test("air and ground do not push each other apart", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  pushFootman(g, "ground", 700, y);
  g.units.push({
    id: "air",
    defId: "gryphon_rider",
    side: "player",
    lane: 0,
    x: 700,
    y,
    hp: 540,
    maxHp: 540,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  separateUnits(g);
  const ground = g.units.find((u) => u.id === "ground");
  const air = g.units.find((u) => u.id === "air");
  assert.ok(Math.abs(ground.x - 700) < 1);
  assert.ok(Math.abs(ground.y - y) < 1);
  assert.ok(Math.abs(air.x - 700) < 1);
  assert.ok(Math.abs(air.y - y) < 1);
});

test("air units still separate from other air units", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  for (const id of ["a1", "a2"]) {
    g.units.push({
      id,
      defId: "gryphon_rider",
      side: "player",
      lane: 0,
      x: 650,
      y,
      hp: 300,
      maxHp: 300,
      attackTimer: 99,
      target: null,
      pathPhase: "march",
    });
  }
  // Speed-capped separation may need several passes to fully unstack.
  for (let i = 0; i < 40; i += 1) separateUnits(g, 0.05);
  const [a, b] = g.units.filter((u) => u.defId === "gryphon_rider");
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= UNIT_SEPARATION_RADIUS * 1.5);
});

test("ground unit is pushed out of a building footprint", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  const b = placed.building;
  pushFootman(g, "intruder", b.x, b.y, "player");
  const u = g.units.find((x) => x.id === "intruder");
  resolveUnitOutOfSolids(g, u);
  const half = g.map.cellSize - 4 + UNIT_RADIUS + 1;
  const insideX = Math.abs(u.x - b.x) < half - 0.5;
  const insideY = Math.abs(u.y - b.y) < half - 0.5;
  assert.ok(!(insideX && insideY), `unit still inside building at ${u.x},${u.y}`);
});

test("own 2×2 tower is a solid — units cannot sit inside any quadrant", () => {
  const g = fresh();
  g.player.eco.gold = 50_000;
  g.player.eco.lumber = 50_000;
  const placed = tryPlaceBuilding(g, "player", "watch_tower", { col: 2, row: 2 });
  assert.equal(placed.ok, true);
  const b = placed.building;
  const half = g.map.cellSize; // footprint half before inset
  for (const [dx, dy] of [
    [0, 0],
    [-0.45, -0.45],
    [0.45, -0.45],
    [-0.45, 0.45],
    [0.45, 0.45],
  ]) {
    const id = `own_${dx}_${dy}`;
    pushFootman(g, id, b.x + dx * half, b.y + dy * half, "player");
    const u = g.units.find((x) => x.id === id);
    resolveUnitOutOfSolids(g, u);
    const solidHalf = half - 4;
    const inside =
      Math.abs(u.x - b.x) < solidHalf - 1 && Math.abs(u.y - b.y) < solidHalf - 1;
    assert.equal(inside, false, `own tower still contains ${id} at ${u.x},${u.y}`);
  }
});

test("marching through an enemy 2×2 tower is blocked across the full footprint", () => {
  const g = fresh();
  g.ai.eco.gold = 50_000;
  g.ai.eco.lumber = 50_000;
  const placed = tryPlaceBuilding(g, "ai", "watch_tower", { col: 0, row: 2 });
  assert.equal(placed.ok, true);
  const b = placed.building;
  const half = g.map.cellSize - 4;
  // Start left of the tower, march right through its centerline.
  pushFootman(g, "raider", b.x - half - 40, b.y, "player");
  const u = g.units.find((x) => x.id === "raider");
  u.pathPhase = "march";
  for (let i = 0; i < 80; i++) {
    u.target = null;
    // Nudge toward the far side so movement keeps pressing into the solid.
    const goalX = b.x + half + 80;
    u.x += Math.sign(goalX - u.x) * 12;
    resolveUnitOutOfSolids(g, u);
  }
  assert.ok(
    u.x <= b.x - half + 2,
    `raider tunneled through tower to x=${u.x}, tower left=${b.x - half}`,
  );
});

test("own-base buildings near the castle do not trap exiting units", () => {
  const g = fresh();
  // Classic choke: solids around the keep + front pocket cells.
  for (const cell of [
    { col: 2, row: 4 },
    { col: 4, row: 4 },
    { col: 6, row: 4 },
    { col: 8, row: 4 },
    { col: 2, row: 6 },
    { col: 8, row: 6 },
  ]) {
    assert.equal(tryPlaceBuilding(g, "player", "barracks", cell).ok, true);
  }
  const spawned = tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 });
  assert.equal(spawned.ok, true);
  spawned.building.spawnTimer = 0;
  tick(g, 0.05);
  const u = g.units.find((x) => x.side === "player");
  assert.ok(u);

  const front = baseFrontX(g.map, "player");
  for (let i = 0; i < 550; i++) tick(g, 0.05);
  assert.ok(
    u.x > front + 30 && u.pathPhase === "march",
    `unit stuck in own base at ${u.x.toFixed(1)},${u.y.toFixed(1)} phase=${u.pathPhase}`,
  );
});

test("ground unit cannot remain inside enemy castle after separation", () => {
  const g = fresh();
  const c = g.map.aiCastle;
  const cx = c.x + c.w / 2;
  const cy = c.y + c.h / 2;
  pushFootman(g, "raider", cx, cy, "player");
  const u = g.units.find((x) => x.id === "raider");
  // Eject is speed-capped; walk it out over a few frames.
  for (let i = 0; i < 80; i += 1) separateUnits(g, 0.05);
  const inside =
    u.x > c.x + UNIT_RADIUS &&
    u.x < c.x + c.w - UNIT_RADIUS &&
    u.y > c.y + UNIT_RADIUS &&
    u.y < c.y + c.h - UNIT_RADIUS;
  assert.equal(inside, false);
});

test("siege impact spawns expanding splash FX", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  g.projectiles.push({
    id: "rock",
    x: 400,
    y,
    tx: 420,
    ty: y,
    speed: 500,
    side: "player",
    life: 2,
    kind: "siege",
    radius: 8,
    payload: {
      stats: {
        damage: 40,
        attackType: "siege",
        canAttackAir: false,
        canAttackGround: true,
      },
      intended: { type: "unit", id: "nobody" },
      splash: 38,
    },
  });
  for (let i = 0; i < 20; i++) tick(g, 0.02);
  const splash = g.fx.find((f) => f.type === "splash");
  assert.ok(splash, "expected splash FX after siege impact");
  assert.ok(splash.maxR >= 30);
  assert.ok(splash.r > 4);
});

test("holding fighter is not shoved aside by overlapping marchers", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  pushFootman(g, "front", 900, y);
  pushFootman(g, "rear", 900, y + UNIT_SEPARATION_RADIUS);
  const front = g.units.find((u) => u.id === "front");
  const rear = g.units.find((u) => u.id === "rear");
  front.target = { kind: "unit", id: "dummy" };
  front.pathPhase = "attack";
  front.heldPosition = true;
  const frontX0 = front.x;
  const frontY0 = front.y;
  for (let i = 0; i < 12; i += 1) separateUnits(g);
  assert.ok(
    Math.hypot(front.x - frontX0, front.y - frontY0) < 2,
    `fighter drifted (${(front.x - frontX0).toFixed(1)},${(front.y - frontY0).toFixed(1)})`,
  );
  assert.ok(
    Math.abs(rear.y - front.y) >= UNIT_SEPARATION_RADIUS * 1.5 - 2,
    "marcher must yield laterally around the anchored fighter",
  );
});

test("rears pinched between ally and building detour instead of spine-shoving", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const bx = g.map.width * 0.62;
  const by = y - 36;
  g.ai.buildings.push({
    id: "pinch-tower",
    defId: "watch_tower",
    side: "ai",
    footprint: 2,
    x: bx,
    y: by,
    hp: 500,
    maxHp: 500,
    cell: { col: 0, row: 0 },
    ...createSkillRuntime(g.ai.buildingsById.watch_tower),
  });
  const half = buildingFootprintHalf(g.map, 2) - 4;
  const frontY = by + half + UNIT_SEPARATION_RADIUS + 4;
  pushFootman(g, "front", bx, frontY);
  pushFootman(g, "r1", bx - UNIT_SEPARATION_RADIUS * 2 + 2, frontY);
  pushFootman(g, "r2", bx - UNIT_SEPARATION_RADIUS * 4 + 4, frontY);
  const front = g.units.find((u) => u.id === "front");
  const r1 = g.units.find((u) => u.id === "r1");
  const r2 = g.units.find((u) => u.id === "r2");
  front.target = { kind: "unit", id: "dummy" };
  front.pathPhase = "attack";
  front.heldPosition = true;
  const frontX0 = front.x;
  const frontY0 = front.y;
  const stats = { moveSpeed: 270, isAir: false };
  const goalX = bx + 220;
  const goalY = frontY;
  let osc = 0;
  const hist = [];
  for (let i = 0; i < 120; i += 1) {
    moveUnitToward(g, r1, stats, goalX, goalY, 0.05);
    moveUnitToward(g, r2, stats, goalX, goalY, 0.05);
    separateUnits(g);
    hist.push([r1.x, r1.y, r2.x, r2.y]);
    if (i >= 8) {
      // Only score thrash while still jammed behind the fighter (not end weave).
      const jammed =
        (r1.x < front.x + 12 && Math.abs(r1.y - front.y) < UNIT_SEPARATION_RADIUS * 1.6) ||
        (r2.x < front.x + 12 && Math.abs(r2.y - front.y) < UNIT_SEPARATION_RADIUS * 1.6);
      if (!jammed) continue;
      let path = 0;
      for (let j = i - 7; j <= i; j += 1) {
        path +=
          Math.hypot(hist[j][0] - hist[j - 1][0], hist[j][1] - hist[j - 1][1]) +
          Math.hypot(hist[j][2] - hist[j - 1][2], hist[j][3] - hist[j - 1][3]);
      }
      const net =
        Math.hypot(r1.x - hist[i - 8][0], r1.y - hist[i - 8][1]) +
        Math.hypot(r2.x - hist[i - 8][2], r2.y - hist[i - 8][3]);
      if (path > 48 && net < 18) osc += 1;
    }
  }
  assert.ok(
    Math.hypot(front.x - frontX0, front.y - frontY0) < 6,
    `anchored fighter was shoved (Δ=${Math.hypot(front.x - frontX0, front.y - frontY0).toFixed(1)})`,
  );
  const beside =
    Math.abs(r1.y - front.y) > UNIT_SEPARATION_RADIUS * 1.1 ||
    Math.abs(r2.y - front.y) > UNIT_SEPARATION_RADIUS * 1.1;
  const past = r1.x > front.x + 20 || r2.x > front.x + 20;
  assert.ok(beside || past, "at least one rear must leave the spine / clear past");
  assert.ok(osc < 24, `spine thrash frames ${osc}/120`);
});

test("while detouring, unit can switch to a nearer enemy", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  g.units.push({
    id: "hunter",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 600,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: { type: "unit", id: "far" },
    pathPhase: "march",
  });
  g.units.push({
    id: "far",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 720,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  g.units.push({
    id: "near",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 630,
    y: y + 8,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });

  tick(g, 0.05);
  const hunter = g.units.find((u) => u.id === "hunter");
  assert.equal(hunter.target?.type, "unit");
  assert.equal(hunter.target?.id, "near");
});
