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
  castleSlotCells,
  castleTurretPos,
  castleTurretPositions,
  hitTestCastleSlot,
  openCastlePanel,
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
    startGold: 5000,
    startLumber: 5000,
    ...extra,
  });
}

test("castle starts with empty item sockets", () => {
  const g = fresh();
  assert.equal(g.player.castleDefenders.length, 0);
  assert.equal(castleMaxDefenders(g), 6);
});

test("blast staff range and sight cover the keep approach", () => {
  const g = fresh();
  const staff = castleDefense.types.blast_staff;
  const range = effectiveRange(staff, g.map.width);
  const sight = effectiveSight(staff, g.map.width);
  assert.equal(range, 1500);
  assert.equal(sight, 1700);
  assert.ok(sight >= range);
  const toOuter =
    g.map.baseOuterXs.player - (g.map.playerCastle.x + g.map.playerCastle.w);
  assert.ok(range > toOuter * 0.5, "range reaches past halfway to the outer wall");
});

test("first blast staff is gold-only; later sockets also cost lumber", () => {
  const g = fresh();
  const gold0 = g.player.eco.gold;
  const lumber0 = g.player.eco.lumber;
  const first = tryRecruitCastleDefender(g, "player", "blast_staff", 2);
  assert.equal(first.ok, true);
  assert.equal(first.slot, 2);
  assert.equal(g.player.castleDefenders[0].typeId, "blast_staff");
  assert.equal(g.player.eco.gold, gold0 - 150);
  assert.equal(g.player.eco.lumber, lumber0, "first staff skips lumber");

  const second = tryRecruitCastleDefender(g, "player", "blast_staff", 4);
  assert.equal(second.ok, true);
  assert.equal(g.player.eco.gold, gold0 - 300);
  assert.equal(g.player.eco.lumber, lumber0 - 150);
  assert.equal(
    tryRecruitCastleDefender(g, "player", "blast_staff", 2).reason,
    "occupied",
  );
});

test("six castle sockets sit at centers of a 3x2 keep grid", () => {
  const g = fresh();
  const rect = g.map.playerCastle;
  const cells = castleSlotCells(rect, 6);
  const slots = castleTurretPositions(rect, 6);
  assert.equal(cells.length, 6);
  assert.equal(slots.length, 6);
  for (const c of cells) {
    assert.ok(Math.abs(c.w - rect.w / 3) < 1e-6);
    assert.ok(Math.abs(c.h - rect.h / 2) < 1e-6);
  }
  const area = cells.reduce((s, c) => s + c.w * c.h, 0);
  assert.ok(Math.abs(area - rect.w * rect.h) < 1e-3);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(slots[i].x, cells[i].x + cells[i].w / 2);
    assert.equal(slots[i].y, cells[i].y + cells[i].h / 2);
  }
  const keys = new Set(slots.map((p) => `${p.x},${p.y}`));
  assert.equal(keys.size, 6);
});

test("hitTestCastleSlot uses the full 1/6 keep rectangle", () => {
  const g = fresh();
  const rect = g.map.playerCastle;
  const cells = castleSlotCells(rect, 6);
  // Near a cell corner (far from the disc center) still selects that slot.
  const corner = cells[1];
  assert.equal(
    hitTestCastleSlot(g, "player", corner.x + 2, corner.y + 2),
    1,
  );
  assert.equal(hitTestCastleSlot(g, "player", cells[4].x + cells[4].w / 2, cells[4].y + cells[4].h / 2), 4);
  assert.equal(hitTestCastleSlot(g, "player", rect.x - 1, rect.y + rect.h / 2), null);
  assert.equal(hitTestCastleSlot(g, "player", rect.x + rect.w + 1, rect.y + rect.h / 2), null);
});

test("openCastlePanel remembers the clicked socket", () => {
  const g = fresh();
  openCastlePanel(g, 4);
  assert.equal(g.castlePanelOpen, true);
  assert.equal(g.selectedCastleSlot, 4);
});

test("blast staff shoots enemies on the nearby lane", () => {
  const g = fresh();
  assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", 1).ok, true);
  const muzzle = castleTurretPos(g, "player", 1);
  const range = effectiveRange(castleDefense.types.blast_staff, g.map.width);
  const x = muzzle.x + range * 0.7;
  const y = muzzle.y;
  assert.ok(Math.hypot(x - muzzle.x, y - muzzle.y) <= range);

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

  const raid0 = g.units.find((u) => u.id === "raid");
  raid0.attackTimer = 99;
  raid0.pathPhase = "hold";
  for (const d of g.player.castleDefenders) d.attackTimer = 0;
  tick(g, 0.05);
  assert.ok(g.projectiles.length >= 1);
  const bolt = g.projectiles[0];
  const raid = g.units.find((u) => u.id === "raid");
  assert.equal(bolt.side, "player");
  assert.equal(bolt.tx, raid.x);
  assert.equal(bolt.ty, raid.y);
  assert.equal(bolt.guidance, "home");
  assert.ok(
    bolt.speed >= PROJECTILE_SPEED_WU.magic * CASTLE_TURRET_MISSILE_SPEED_MULT - 1,
    "staff bolts fly faster than stock magic AA",
  );
  assert.equal(PROJECTILE_HIT_RADIUS, 128);
  assert.equal(raid.hp, 320, "damage waits for impact");

  for (let i = 0; i < 40 && g.projectiles.length; i++) {
    const r = g.units.find((u) => u.id === "raid");
    if (r) {
      r.x = x;
      r.y = y;
      r.attackTimer = 99;
    }
    tick(g, 0.05);
  }
  assert.ok(g.units.find((u) => u.id === "raid").hp < 320);
});

test("castle staff cannot reach a target parked beyond staff range", () => {
  const g = fresh();
  assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", 1).ok, true);
  const muzzle = castleTurretPos(g, "player", 1);
  const castleRange = effectiveRange(castleDefense.types.blast_staff, g.map.width);

  let x = muzzle.x + castleRange + 80;
  const y = muzzle.y;
  while (Math.hypot(x - muzzle.x, y - muzzle.y) <= castleRange) x += 20;

  g.units.push({
    id: "raider",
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

  for (let i = 0; i < 60; i++) {
    tick(g, 0.05);
    const u = g.units.find((u) => u.id === "raider");
    if (!u) break;
    u.x = x;
    u.y = y;
  }
  assert.equal(g.units.find((u) => u.id === "raider").hp, 320);
});

test("recruit up to max 6 staff sockets", () => {
  const g = fresh();
  assert.equal(castleMaxDefenders(g), 6);
  for (let i = 0; i < 6; i += 1) {
    assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", i).ok, true);
  }
  assert.equal(g.player.castleDefenders.length, 6);
  const slots = new Set(g.player.castleDefenders.map((d) => d.slot));
  assert.equal(slots.size, 6);
  assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff").reason, "full");
});

test("each staff socket prioritizes the nearest enemy to its own muzzle", () => {
  const g = fresh();
  assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", 1).ok, true);
  assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", 4).ok, true);
  for (const d of g.player.castleDefenders) d.attackTimer = 0;

  const c = g.map.playerCastle;
  const range = effectiveRange(castleDefense.types.blast_staff, g.map.width);
  const x = c.x + c.w + Math.min(400, range * 0.4);
  const topY = g.map.laneYs[0];
  const botY = g.map.laneYs[1];
  // Same X on both lanes → similar dist-to-castle, but top/bottom muzzles differ.
  assert.ok(
    Math.abs(distToCastle(g, "player", x, topY) - distToCastle(g, "player", x, botY)) < 80,
  );

  g.units.push(
    {
      id: "top",
      defId: "footman",
      side: "ai",
      lane: 0,
      x,
      y: topY,
      hp: 5000,
      maxHp: 5000,
      attackTimer: 99,
      target: null,
      pathPhase: "hold",
    },
    {
      id: "bot",
      defId: "footman",
      side: "ai",
      lane: 1,
      x,
      y: botY,
      hp: 5000,
      maxHp: 5000,
      attackTimer: 99,
      target: null,
      pathPhase: "hold",
    },
  );

  const topMuzzle = castleTurretPos(g, "player", 1);
  const botMuzzle = castleTurretPos(g, "player", 4);
  assert.ok(
    Math.hypot(x - topMuzzle.x, topY - topMuzzle.y) <
      Math.hypot(x - topMuzzle.x, botY - topMuzzle.y),
    "top muzzle is closer to the top-lane raider",
  );
  assert.ok(
    Math.hypot(x - botMuzzle.x, botY - botMuzzle.y) <
      Math.hypot(x - botMuzzle.x, topY - botMuzzle.y),
    "bottom muzzle is closer to the bottom-lane raider",
  );

  tick(g, 0.05);
  assert.equal(g.projectiles.length, 2);
  // Match spawn muzzle (sx/sy): bolts already advance within the same tick.
  const byOrigin = new Map(
    g.projectiles.map((p) => [`${p.sx},${p.sy}`, p.payload?.intended?.id]),
  );
  assert.equal(byOrigin.get(`${topMuzzle.x},${topMuzzle.y}`), "top");
  assert.equal(byOrigin.get(`${botMuzzle.x},${botMuzzle.y}`), "bot");
});

test("multiple staff sockets fire from distinct muzzles", () => {
  const g = fresh();
  for (let i = 0; i < 4; i += 1) {
    assert.equal(tryRecruitCastleDefender(g, "player", "blast_staff", i).ok, true);
  }
  for (const d of g.player.castleDefenders) d.attackTimer = 0;

  const muzzle = castleTurretPos(g, "player", 1);
  const range = effectiveRange(castleDefense.types.blast_staff, g.map.width);
  const x = muzzle.x + range * 0.55;
  const y = muzzle.y;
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
  assert.ok(raid.hp < hpBefore - 40, "multiple staffs should hit harder than one shot");
});
