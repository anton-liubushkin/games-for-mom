import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  UNIT_RADIUS,
  separateUnits,
  resolveUnitOutOfSolids,
  tryPlaceBuilding,
} from "../js/engine/game.js";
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

test("separateUnits pushes stacked units apart", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  pushFootman(g, "a", 700, y);
  pushFootman(g, "b", 700, y);
  pushFootman(g, "c", 700.5, y);
  separateUnits(g);
  const [a, b, c] = g.units;
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= UNIT_RADIUS * 1.5);
  assert.ok(Math.hypot(a.x - c.x, a.y - c.y) >= UNIT_RADIUS * 1.5);
  assert.ok(Math.hypot(b.x - c.x, b.y - c.y) >= UNIT_RADIUS * 1.5);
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
  assert.ok(minPair >= UNIT_RADIUS, `expected spacing, got ${minPair}`);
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
  separateUnits(g);
  const [a, b] = g.units.filter((u) => u.defId === "gryphon_rider");
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= UNIT_RADIUS * 1.5);
});

test("ground unit is pushed out of a building footprint", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  const b = placed.building;
  pushFootman(g, "intruder", b.x, b.y, "player");
  const u = g.units.find((x) => x.id === "intruder");
  resolveUnitOutOfSolids(g, u);
  const half = g.map.cellSize * 0.48 + UNIT_RADIUS + 1;
  const insideX = Math.abs(u.x - b.x) < half - 0.5;
  const insideY = Math.abs(u.y - b.y) < half - 0.5;
  assert.ok(!(insideX && insideY), `unit still inside building at ${u.x},${u.y}`);
});

test("own-base buildings near the castle do not trap exiting units", () => {
  const g = fresh();
  // Classic choke: solids around the keep + front pocket cells.
  for (const cell of [
    { col: 2, row: 4 },
    { col: 3, row: 4 },
    { col: 2, row: 5 },
    { col: 3, row: 5 },
    { col: 7, row: 4 },
    { col: 7, row: 5 },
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
  separateUnits(g);
  const u = g.units.find((x) => x.id === "raider");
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
