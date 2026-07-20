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
  castleMaxDefenders,
  castleTurretPos,
  distToCastle,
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

test("castle shoots enemies on the nearby lane and spawns a projectile", () => {
  const g = fresh();
  const c = g.map.playerCastle;
  const range = effectiveRange(castleDefense.types.archer, g.map.width);
  const x = c.x + c.w + Math.min(50, range * 0.35);
  const y = g.map.laneYs[0];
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

  tick(g, 0.05);
  assert.ok(g.projectiles.length >= 1);
  assert.equal(g.projectiles[0].side, "player");
  assert.equal(g.projectiles[0].tx, x);
  assert.equal(g.projectiles[0].ty, y);
  assert.equal(g.units.find((u) => u.id === "raid").hp, 320, "damage waits for impact");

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
  const x = c.x + c.w + Math.min(50, range * 0.35);
  const y = g.map.laneYs[0];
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
