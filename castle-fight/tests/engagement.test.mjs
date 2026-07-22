import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  engagementGoal,
  clearUnitEngagement,
  engagementRingRadius,
  engagementSlotCount,
  engagementSlotPoint,
  UNIT_SEPARATION_RADIUS,
  effectiveRange,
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

function pushUnit(g, id, side, x, y, extra = {}) {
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
    attackTimer: 99,
    target: null,
    pathPhase: "march",
    ...extra,
  });
  return g.units.find((u) => u.id === id);
}

test("unit separation radius matches ground icon size", () => {
  // render.js: ground icon r = 7 * UNIT_SCALE (6) = 42 wu
  assert.ok(
    UNIT_SEPARATION_RADIUS >= 42,
    `expected sep >= icon radius 42, got ${UNIT_SEPARATION_RADIUS}`,
  );
});

test("engagementRing slot count stays within 6..16", () => {
  const sep = UNIT_SEPARATION_RADIUS;
  const meleeR = engagementRingRadius(80, sep);
  const n = engagementSlotCount(meleeR, sep);
  assert.ok(n >= 6 && n <= 16);
  const longR = engagementRingRadius(900, sep);
  assert.equal(engagementSlotCount(longR, sep), 16);
});

test("engagementGoal assigns distinct free slots to different allies", () => {
  const g = fresh();
  const midX = g.map.width * 0.5;
  const midY = g.map.laneYs[0];
  const foe = pushUnit(g, "foe", "ai", midX, midY, { hp: 50_000, maxHp: 50_000 });
  const a = pushUnit(g, "a", "player", midX - 200, midY - 40, {
    target: { type: "unit", id: foe.id },
  });
  const b = pushUnit(g, "b", "player", midX - 200, midY + 40, {
    target: { type: "unit", id: foe.id },
  });
  const range = effectiveRange(g.unitsById.footman, g.map.width);
  const ga = engagementGoal(g, a, foe, range, UNIT_SEPARATION_RADIUS);
  const gb = engagementGoal(g, b, foe, range, UNIT_SEPARATION_RADIUS);
  assert.notEqual(a.engagementSlot, b.engagementSlot);
  assert.ok(Math.hypot(ga.x - gb.x, ga.y - gb.y) > UNIT_SEPARATION_RADIUS * 0.5);
});

test("engagementGoal keeps a free claimed slot stable across calls", () => {
  const g = fresh();
  const midX = g.map.width * 0.5;
  const midY = g.map.laneYs[0];
  const foe = pushUnit(g, "foe", "ai", midX, midY, { hp: 50_000, maxHp: 50_000 });
  const a = pushUnit(g, "a", "player", midX - 180, midY, {
    target: { type: "unit", id: foe.id },
  });
  const range = effectiveRange(g.unitsById.footman, g.map.width);
  engagementGoal(g, a, foe, range, UNIT_SEPARATION_RADIUS);
  const slot = a.engagementSlot;
  engagementGoal(g, a, foe, range, UNIT_SEPARATION_RADIUS);
  assert.equal(a.engagementSlot, slot);
});

test("clearUnitEngagement / target change resets slot cache", () => {
  const g = fresh();
  const midX = g.map.width * 0.5;
  const midY = g.map.laneYs[0];
  const foe = pushUnit(g, "foe", "ai", midX, midY, { hp: 50_000, maxHp: 50_000 });
  const a = pushUnit(g, "a", "player", midX - 180, midY, {
    target: { type: "unit", id: foe.id },
  });
  const range = effectiveRange(g.unitsById.footman, g.map.width);
  engagementGoal(g, a, foe, range, UNIT_SEPARATION_RADIUS);
  assert.ok(a.engagementSlot != null);
  clearUnitEngagement(a);
  assert.equal(a.engagementSlot, null);
  assert.equal(a.engagementTargetId, null);
});

test("occupied slot is not handed to a second ally", () => {
  const g = fresh();
  const midX = g.map.width * 0.5;
  const midY = g.map.laneYs[0];
  const foe = pushUnit(g, "foe", "ai", midX, midY, { hp: 50_000, maxHp: 50_000 });
  const range = effectiveRange(g.unitsById.footman, g.map.width);
  const R = engagementRingRadius(range, UNIT_SEPARATION_RADIUS);
  const N = engagementSlotCount(R, UNIT_SEPARATION_RADIUS);
  const slot0 = engagementSlotPoint(foe.x, foe.y, R, 0, N);

  const holder = pushUnit(g, "holder", "player", slot0.x, slot0.y, {
    target: { type: "unit", id: foe.id },
    engagementSlot: 0,
    engagementTargetId: foe.id,
    pathPhase: "attack",
    heldPosition: true,
  });
  const late = pushUnit(g, "late", "player", midX - 220, midY, {
    target: { type: "unit", id: foe.id },
  });
  engagementGoal(g, late, foe, range, UNIT_SEPARATION_RADIUS);
  assert.notEqual(late.engagementSlot, holder.engagementSlot);
});

test("open surround: rear melee fan out around a lone target", () => {
  const g = fresh();
  // Midfield open lane band — no buildings between pack and prey.
  const midX = (g.map.playerCastle.x + g.map.aiCastle.x) / 2;
  const midY = g.map.laneYs[0];
  const foe = pushUnit(g, "prey", "ai", midX + 40, midY, {
    hp: 200_000,
    maxHp: 200_000,
    attackTimer: 999,
  });
  for (let i = 0; i < 10; i += 1) {
    pushUnit(g, `atk_${i}`, "player", midX - 220 - (i % 5) * 18, midY + ((i % 5) - 2) * 16, {
      attackTimer: 99,
    });
  }

  for (let i = 0; i < 80; i += 1) tick(g, 0.05);

  const attackers = g.units.filter((u) => u.side === "player" && u.hp > 0);
  assert.ok(attackers.length >= 8, "attackers should still be alive");

  const angles = attackers.map((u) => Math.atan2(u.y - foe.y, u.x - foe.x));
  // Bucket into 60° sectors — expect at least 3 distinct buckets in use.
  const buckets = new Set(
    angles.map((a) => Math.floor((((a + Math.PI) / (Math.PI * 2)) * 6) % 6)),
  );
  assert.ok(
    buckets.size >= 3,
    `expected surround sectors >= 3, got ${buckets.size} (angles=${angles.map((a) => a.toFixed(2)).join(",")})`,
  );

  const failing = attackers.filter((u) => (u.navPath?.failWait ?? 0) > 0);
  assert.ok(
    failing.length <= 2,
    `rear ranks should not sit in failWait (${failing.length} stuck)`,
  );
});

test("choke with open flank: surplus keeps chasing instead of instant blacklist", () => {
  const g = fresh();
  const midX = g.map.width * 0.45;
  const midY = g.map.laneYs[0];

  // Vertical wall with a narrow gate on the lane; open flank above.
  const wallX = midX;
  // Dense line of held allied "posts" as hard bodies forming a choke, with a
  // free arc north of the target.
  const foe = pushUnit(g, "prey", "ai", midX + 160, midY, {
    hp: 200_000,
    maxHp: 200_000,
    attackTimer: 999,
  });

  // Anchored allies form a wall south of the approach with one gap on the lane.
  for (let i = 0; i < 8; i += 1) {
    if (i === 3) continue; // gate
    pushUnit(g, `post_${i}`, "player", wallX, midY - 90 + i * UNIT_SEPARATION_RADIUS * 0.85, {
      hp: 50_000,
      maxHp: 50_000,
      attackTimer: 999,
      heldPosition: true,
      pathPhase: "attack",
      target: { type: "unit", id: foe.id },
      engagementSlot: i,
      engagementTargetId: foe.id,
    });
  }

  const surplus = [];
  for (let i = 0; i < 6; i += 1) {
    surplus.push(
      pushUnit(g, `rear_${i}`, "player", wallX - 120 - i * 16, midY + (i - 2) * 12, {
        attackTimer: 99,
        target: { type: "unit", id: foe.id },
        pathPhase: "chase",
      }),
    );
  }

  for (let i = 0; i < 40; i += 1) tick(g, 0.05);

  const stillOnTarget = surplus.filter(
    (u) => u.hp > 0 && u.target?.type === "unit" && u.target.id === foe.id,
  ).length;
  const blacklisted = surplus.filter(
    (u) => u.targetBlacklist && u.targetBlacklist[foe.id] != null,
  ).length;

  // Most surplus should still want the prey (orbit / flank), not mass-blacklist
  // after the first A* failure.
  assert.ok(
    stillOnTarget >= 3,
    `expected >=3 still chasing, got ${stillOnTarget}; blacklisted=${blacklisted}`,
  );

  // At least one rear unit should have moved north of the wall centroid
  // (flank) or past the wall toward the foe.
  const flanked = surplus.some(
    (u) => u.hp > 0 && (u.y < midY - 100 || u.x > wallX + 40),
  );
  assert.ok(flanked, "expected at least one surplus unit to take a flank");
});
