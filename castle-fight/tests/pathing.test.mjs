import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tryPlaceBuilding,
  tick,
  distToCastle,
  effectiveRange,
  flowSteerGoal,
} from "../js/engine/game.js";
import { baseFrontX, laneYAt } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 5000,
  });
}

test("spawned unit advances toward the enemy while drifting to the lane", () => {
  const g = fresh();
  tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 });
  const b = g.player.buildings[0];
  b.spawnTimer = 0;
  tick(g, 0.05);
  const u = g.units.find((x) => x.side === "player");
  assert.ok(u);
  assert.equal(u.pathPhase, "march");

  const startX = u.x;
  const startLaneDist = Math.abs(u.y - laneYAt(g.map, b.lane, u.x));
  for (let i = 0; i < 120; i++) tick(g, 0.05);
  const cur = g.units.find((x) => x.id === u.id);
  assert.ok(cur);
  assert.ok(cur.x > startX + 40, `should advance forward, x ${startX} → ${cur.x}`);
  assert.ok(
    Math.abs(cur.y - laneYAt(g.map, b.lane, cur.x)) < startLaneDist - 10,
    "should drift toward the lane while advancing",
  );
});

test("flow steer from a pocket is diagonal (forward + toward lane)", () => {
  const g = fresh();
  const unit = {
    id: "u",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 80,
    y: 40,
    hp: 320,
    maxHp: 320,
  };
  const goal = flowSteerGoal(g, unit);
  assert.ok(goal.x > unit.x, "goal must be ahead toward the enemy");
  assert.ok(goal.y > unit.y, "goal must pull down toward lane 0");
});

test("flow steer follows the curved lane centerline in midfield", () => {
  const g = fresh();
  const x0 = baseFrontX(g.map, "player");
  const x1 = baseFrontX(g.map, "ai");
  const unit = {
    id: "midfield",
    defId: "footman",
    side: "player",
    lane: 0,
    x: (x0 + x1) / 2,
    y: g.map.laneYs[0],
    hp: 320,
    maxHp: 320,
  };
  const look = (70 / 40) * g.map.cellSize;
  const aheadX = unit.x + look;
  const aheadLaneY = laneYAt(g.map, unit.lane, aheadX);
  assert.ok(aheadLaneY < unit.y, "test setup must pull north along the curve");

  const goal = flowSteerGoal(g, unit);

  assert.ok(goal.y < unit.y, "goal must pull toward the curved lane");
  assert.equal(goal.y, aheadLaneY, "march aims at look-ahead centerline");
  assert.equal(goal.x, aheadX);
});

test("dense friendly crowd keeps advancing instead of deadlock thrashing", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const startX = baseFrontX(g.map, "player") - 40;
  for (let i = 0; i < 14; i++) {
    g.units.push({
      id: `crowd${i}`,
      defId: "footman",
      side: "player",
      lane: 0,
      x: startX + (i % 4) * 3,
      y: y + ((i % 5) - 2) * 4,
      hp: 320,
      maxHp: 320,
      attackTimer: 99,
      target: null,
      pathPhase: "march",
    });
  }
  for (let t = 0; t < 160; t++) tick(g, 0.05);
  const alive = g.units.filter((u) => u.side === "player");
  assert.ok(alive.length >= 10);
  const avgX = alive.reduce((s, u) => s + u.x, 0) / alive.length;
  assert.ok(avgX > startX + 80, `crowd should advance, avgX=${avgX.toFixed(1)} start=${startX}`);
});

test("freshly spawned unit engages enemy in sight instead of walking past", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "player", "barracks", {
    col: 2,
    row: g.map.northRows - 2,
  });
  assert.equal(placed.ok, true);
  const b = placed.building;
  b.spawnTimer = 0;
  tick(g, 0.05);
  const ally = g.units.find((x) => x.side === "player");
  assert.ok(ally);

  // Enemy standing between building and road, in sight.
  g.units.push({
    id: "blocker",
    defId: "footman",
    side: "ai",
    lane: ally.lane,
    x: b.x + 30,
    y: (b.y + g.map.laneYs[ally.lane]) / 2,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  for (let i = 0; i < 50; i++) tick(g, 0.05);
  const blocker = g.units.find((u) => u.id === "blocker");
  assert.ok(blocker);
  assert.ok(blocker.hp < 320, "ally should fight during exit, not ignore the blocker");
});

test("melee on the road can leave it and damage the castle", () => {
  const g = fresh();
  g.ai.castleHp = 200;
  g.ai.castleMaxHp = 200;
  // Disable AI garrison so the test focuses on melee pathing.
  g.ai.castleDefenders = [];

  const c = g.map.aiCastle;
  const y = g.map.laneYs[0];
  const x = c.x - 20;
  assert.ok(distToCastle(g, "ai", x, y) > effectiveRange(g.unitsById.footman));

  g.units.push({
    id: "melee",
    defId: "footman",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  for (let i = 0; i < 200; i++) tick(g, 0.05);
  assert.ok(g.ai.castleHp < 200, "melee should walk off-road to the castle wall and hit it");
});
