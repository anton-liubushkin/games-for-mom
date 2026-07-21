import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  tryRecruitCastleDefender,
  effectiveRange,
  effectiveSight,
  castleMaxDefenders,
  castleTurretPos,
  distToCastle,
  CASTLE_TURRET_MISSILE_SPEED_MULT,
  PROJECTILE_SPEED_WU,
  PROJECTILE_HIT_RADIUS,
} from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(extra = {}) {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 2000,
    ...extra,
  });
}

test("castle starts with one free archer", () => {
  const g = fresh();
  assert.equal(g.player.castleDefenders.length, 1);
  assert.equal(g.player.castleDefenders[0].typeId, "archer");
});

test("garrison range and sight cover most of the deep-keep approach", () => {
  const g = fresh();
  const archer = castleDefense.types.archer;
  const range = effectiveRange(archer, g.map.width);
  const sight = effectiveSight(archer, g.map.width);
  assert.equal(range, 975);
  assert.equal(sight, 1350);
  assert.ok(sight >= range);
  // Outer wall is farther than weapon range; turrets should still see well
  // past attack distance so fog matches the keep pocket they protect.
  const toOuter =
    g.map.baseOuterXs.player - (g.map.playerCastle.x + g.map.playerCastle.w);
  assert.ok(range > toOuter * 0.5, "range reaches past halfway to the outer wall");
});

test("castle shoots enemies on the nearby lane and spawns a projectile", () => {
  const g = fresh();
  const c = g.map.playerCastle;
  const range = effectiveRange(castleDefense.types.archer, g.map.width);
  const x = c.x + c.w + range * 0.9;
  const y = c.y + c.h / 2;
  assert.ok(distToCastle(g, "player", x, y) <= range);

  g.units.push({
    id: "raid",
    defId: "footman",
    side: "ai",
    lane: 0,
    x,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  // Pin the raider so the first tick only fires (no march drift).
  const raid0 = g.units.find((u) => u.id === "raid");
  raid0.attackTimer = 99;
  raid0.pathPhase = "hold";
  tick(g, 0.05);
  assert.ok(g.projectiles.length >= 1);
  const bolt = g.projectiles[0];
  const raid = g.units.find((u) => u.id === "raid");
  assert.equal(bolt.side, "player");
  // Home guidance tracks the living target each tick.
  assert.equal(bolt.tx, raid.x);
  assert.equal(bolt.ty, raid.y);
  assert.equal(bolt.guidance, "home");
  assert.ok(
    bolt.speed >= PROJECTILE_SPEED_WU.pierce * CASTLE_TURRET_MISSILE_SPEED_MULT - 1,
    "garrison bolts fly faster than stock pierce AA",
  );
  assert.equal(PROJECTILE_HIT_RADIUS, 128);
  assert.equal(raid.hp, 320, "damage waits for impact");

  for (let i = 0; i < 40 && g.projectiles.length; i++) {
    const raid = g.units.find((u) => u.id === "raid");
    if (raid) {
      raid.x = x;
      raid.y = y;
      raid.attackTimer = 99;
    }
    tick(g, 0.05);
  }
  assert.ok(g.units.find((u) => u.id === "raid").hp < 320);
});

test("castle garrison hits a marching raider (home aim + faster bolt)", () => {
  const g = fresh();
  const c = g.map.playerCastle;
  const range = effectiveRange(castleDefense.types.archer, g.map.width);
  let x = c.x + c.w + range * 0.85;
  const y = g.map.laneYs[0];
  assert.ok(distToCastle(g, "player", x, y) <= range);

  g.units.push({
    id: "raid",
    defId: "footman",
    side: "ai",
    lane: 0,
    x,
    y,
    hp: 500,
    maxHp: 500,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  for (const d of g.player.castleDefenders) d.attackTimer = 0;

  const hpBefore = 500;
  // March toward the castle while the bolt is in the air.
  for (let i = 0; i < 50; i++) {
    const raid = g.units.find((u) => u.id === "raid");
    if (!raid || raid.hp < hpBefore) break;
    raid.x = Math.max(c.x + c.w + 40, raid.x - 14);
    raid.y = y;
    raid.attackTimer = 99;
    tick(g, 0.05);
  }
  const raid = g.units.find((u) => u.id === "raid");
  assert.ok(raid, "raider still alive or present");
  assert.ok(raid.hp < hpBefore, "homing garrison shot connects while marching");
});

test("castle defenders cannot reach long-range mortar beyond garrison range", () => {
  const g = fresh();
  const c = g.map.playerCastle;
  const castleRange = effectiveRange(castleDefense.types.archer, g.map.width);
  const mortarRange = effectiveRange(g.unitsById.mortar, g.map.width);
  assert.ok(mortarRange > castleRange);

  let x = c.x + c.w + castleRange + 80;
  const y = g.map.laneYs[0];
  while (distToCastle(g, "player", x, y) <= castleRange) x += 20;

  g.units.push({
    id: "mortar",
    defId: "mortar",
    side: "ai",
    lane: 0,
    x,
    y,
    hp: 280,
    maxHp: 280,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  for (let i = 0; i < 60; i++) {
    tick(g, 0.05);
    // Keep mortar pinned outside range (otherwise it marches into the garrison).
    const u = g.units.find((u) => u.id === "mortar");
    if (!u) break;
    u.x = x;
    u.y = y;
  }
  assert.equal(g.units.find((u) => u.id === "mortar").hp, 280);
});

test("recruit up to max 4 defenders", () => {
  const g = fresh();
  assert.equal(castleMaxDefenders(g), 4);
  assert.equal(tryRecruitCastleDefender(g, "player", "archer").ok, true);
  assert.equal(tryRecruitCastleDefender(g, "player", "mage").ok, true);
  assert.equal(tryRecruitCastleDefender(g, "player", "archer").ok, true);
  assert.equal(g.player.castleDefenders.length, 4);
  const slots = new Set(g.player.castleDefenders.map((d) => d.slot));
  assert.equal(slots.size, 4);
  assert.equal(tryRecruitCastleDefender(g, "player", "mage").reason, "full");
});

test("four garrison turrets each fire from their own corner", () => {
  const g = fresh();
  tryRecruitCastleDefender(g, "player", "archer");
  tryRecruitCastleDefender(g, "player", "mage");
  tryRecruitCastleDefender(g, "player", "archer");
  assert.equal(g.player.castleDefenders.length, 4);

  for (const d of g.player.castleDefenders) d.attackTimer = 0;

  const c = g.map.playerCastle;
  const range = effectiveRange(castleDefense.types.archer, g.map.width);
  const x = c.x + c.w + range * 0.9;
  const y = c.y + c.h / 2;
  g.units.push({
    id: "raid",
    defId: "footman",
    side: "ai",
    lane: 0,
    x,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  const expectedMuzzles = g.player.castleDefenders.map((d) =>
    castleTurretPos(g, "player", d.slot),
  );
  const uniqueMuzzles = new Set(expectedMuzzles.map((p) => `${p.x},${p.y}`));
  assert.equal(uniqueMuzzles.size, 4);

  const hpBefore = 5000;
  tick(g, 0.05);
  // Near turrets may already impact in the first tick; at least one bolt must exist
  // and all four aim points must be distinct corners.
  assert.ok(g.projectiles.length >= 1);
  assert.equal(g.units.find((u) => u.id === "raid").hp, hpBefore);

  for (let i = 0; i < 60 && g.projectiles.length; i++) {
    const raid = g.units.find((u) => u.id === "raid");
    if (raid) {
      raid.x = x;
      raid.y = y;
      raid.attackTimer = 99;
    }
    tick(g, 0.05);
  }
  const raid = g.units.find((u) => u.id === "raid");
  assert.ok(raid.hp < hpBefore - 40, "four defenders should hit harder than one shot");
});
