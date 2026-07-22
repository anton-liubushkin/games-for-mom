import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  effectiveRange,
  weaponReach,
  UNIT_SEPARATION_RADIUS,
  moveUnitToward,
  resolveUnitOutOfSolids,
  separateUnits,
} from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 50_000,
    startLumber: 50_000,
    rng: () => 0.99,
  });
  g.player.castleDefenders = [];
  g.ai.castleDefenders = [];
  return g;
}

function push(g, id, side, x, y, extra = {}) {
  const def = g.unitsById.footman;
  g.units.push({
    id,
    defId: "footman",
    side,
    lane: 0,
    x,
    y,
    hp: def.hp,
    maxHp: def.hp,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...extra,
  });
  return g.units.find((u) => u.id === id);
}

test("weaponReach adds half a body radius for unit targets", () => {
  const authored = effectiveRange({ range: 90 });
  assert.equal(
    weaponReach(authored, "unit"),
    authored + UNIT_SEPARATION_RADIUS * 0.5,
  );
  assert.equal(weaponReach(authored, "building"), authored);
  assert.equal(weaponReach(authored, "castle"), authored);
});

test("melee at icon-contact distance stays in attack without chase twitch", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const reach = weaponReach(effectiveRange(g.unitsById.footman), "unit");
  // Centers just inside half-body reach (authored range + 0.5*body).
  const gap = reach - 4;
  const a = push(g, "a", "player", 1000, y, {
    target: { type: "unit", id: "b" },
    pathPhase: "attack",
  });
  const b = push(g, "b", "ai", 1000 + gap, y, {
    target: { type: "unit", id: "a" },
    pathPhase: "attack",
    hp: 50_000,
    maxHp: 50_000,
  });
  a.hp = 50_000;
  a.maxHp = 50_000;

  const ax0 = a.x;
  const ay0 = a.y;
  for (let i = 0; i < 20; i += 1) tick(g, 0.05);

  assert.equal(a.pathPhase, "attack");
  assert.equal(b.pathPhase, "attack");
  assert.ok(
    Math.hypot(a.x - ax0, a.y - ay0) < UNIT_SEPARATION_RADIUS * 0.35,
    `melee pair should not roam while in reach (Δ=${Math.hypot(a.x - ax0, a.y - ay0).toFixed(1)})`,
  );
  assert.equal(a.navPath, null);
  assert.equal(a.pathBypass, null);
});

test("moveUnitToward + solid resolve never exceeds moveSpeed*dt", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const c = g.map.aiCastle;
  // Plant the unit deep inside the enemy keep.
  const u = push(g, "stuck", "player", c.x + c.w / 2, c.y + c.h / 2, {
    pathPhase: "chase",
  });

  const dt = 0.05;
  const moveSpeed = 270;
  const stats = { moveSpeed, isAir: false };
  const x0 = u.x;
  const y0 = u.y;
  moveUnitToward(g, u, stats, c.x - 400, y, dt);
  const moved = Math.hypot(u.x - x0, u.y - y0);
  assert.ok(
    moved <= moveSpeed * dt + 1e-3,
    `displacement ${moved.toFixed(2)} exceeds cap ${moveSpeed * dt}`,
  );
});

test("separateUnits caps lateral push to moveSpeed*dt", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const a = push(g, "a", "player", 1000, y);
  const b = push(g, "b", "player", 1000.5, y + 0.5);
  const dt = 0.05;
  const sp = 270;
  // Override move speed via unit field used by effectiveUnitStats fallbacks —
  // footman stats come from definition; temporarily patch definition.
  const def = g.unitsById.footman;
  const prev = def.moveSpeed;
  def.moveSpeed = sp;
  try {
    const ay0 = a.y;
    const by0 = b.y;
    separateUnits(g, dt);
    assert.ok(Math.abs(a.y - ay0) <= sp * dt + 1e-3);
    assert.ok(Math.abs(b.y - by0) <= sp * dt + 1e-3);
  } finally {
    def.moveSpeed = prev;
  }
});

test("resolveUnitOutOfSolids respects maxPush budget", () => {
  const g = fresh();
  const c = g.map.aiCastle;
  const u = push(g, "in_keep", "player", c.x + c.w / 2, c.y + c.h / 2);
  const x0 = u.x;
  const y0 = u.y;
  const budget = 12;
  resolveUnitOutOfSolids(g, u, budget);
  assert.ok(
    Math.hypot(u.x - x0, u.y - y0) <= budget + 1e-3,
    "solid eject must not exceed maxPush",
  );
});
