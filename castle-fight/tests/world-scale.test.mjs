import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CF_REFERENCE_MAP_WIDTH,
  COMBAT_RANGE_SCALE,
  CROSS_LANE_ACQUIRE,
  MIN_SIGHT,
  PROJECTILE_SPEED_WU,
  createGame,
  effectiveRange,
  moveSpeedScale,
  projectileProfile,
  scaledAuraRadius,
  worldScale,
} from "../js/engine/game.js";
import { createMap } from "../js/engine/map.js";
import { splashAbility } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

test("combat and transit distances are 1:1 with authored CF wu", () => {
  assert.equal(worldScale(CF_REFERENCE_MAP_WIDTH), 1);
  assert.equal(COMBAT_RANGE_SCALE, 1);
  assert.equal(scaledAuraRadius(900), 900);
  const map = createMap();
  assert.equal(worldScale(map.width), 1);
  assert.equal(moveSpeedScale(map.width), 1);
  assert.equal(effectiveRange({ range: 500 }), 500);
});

test("combat floors are expressed in CF world units", () => {
  const map = createMap();
  // ~7 cells: same-lane pocket vision without yanking across the 1152-wu lane gap.
  assert.equal(MIN_SIGHT, 900);
  assert.ok(MIN_SIGHT < map.laneYs[1] - map.laneYs[0]);
  assert.equal(CROSS_LANE_ACQUIRE, 400);
  assert.ok(CROSS_LANE_ACQUIRE < map.laneYs[1] - map.laneYs[0]);
  // Full-height pockets are deeper than acquisition — march AI covers the rest.
  const maxPocketDepth = Math.max(
    map.laneYs[0] - map.laneHalf - map.pockets[0].y0,
    map.pockets[1].y1 - (map.laneYs[1] + map.laneHalf),
  );
  assert.ok(maxPocketDepth > MIN_SIGHT);
  assert.equal(effectiveRange({ range: 0 }), 80);
});

test("tower vs melee CF ratio is preserved at 1:1 scale", () => {
  const tower = effectiveRange({ range: 900 });
  const melee = effectiveRange({ range: 90 });
  assert.equal(tower, 900);
  assert.equal(melee, 90);
  assert.ok(Math.abs(tower / melee - 10) < 1e-9);
});

test("castle archer uses its authored combat range", () => {
  const map = createMap();
  const frontDepth = map.frontCols * map.cellSize;
  const castleRange = effectiveRange({ range: castleDefense.types.archer.range });
  assert.equal(castleRange, castleDefense.types.archer.range);
  assert.ok(castleRange < frontDepth);
});

test("projectile speeds and splash use authored CF world units", () => {
  const map = createMap();
  const scale = worldScale(map.width);
  const pierce = projectileProfile({ attackType: "pierce" }, scale);
  assert.ok(Math.abs(pierce.speed - PROJECTILE_SPEED_WU.pierce * scale) < 1e-6);
  assert.equal(PROJECTILE_SPEED_WU.pierce, 1900);

  const mortar = human.units.find((u) => u.id === "mortar");
  const splash = splashAbility(mortar, COMBAT_RANGE_SCALE);
  // Mortar's authored 220 AoE is a diameter — halve before scaling.
  assert.equal(splash.radius, (220 / 2) * COMBAT_RANGE_SCALE);

  const state = createGame({ human, combatTable, castleDefense });
  assert.equal(320 * COMBAT_RANGE_SCALE, 320);
  assert.equal(state.buildingsById.artillery.tower.splash, 320);
});
