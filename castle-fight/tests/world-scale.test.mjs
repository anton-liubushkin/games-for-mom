import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CF_REFERENCE_MAP_WIDTH,
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveRange,
  moveSpeedScale,
  projectileProfile,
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

test("CFDE playable width drives transit scale while combat keeps COMBAT_RANGE_SCALE", () => {
  assert.equal(worldScale(CF_REFERENCE_MAP_WIDTH), 1);
  assert.equal(COMBAT_RANGE_SCALE, 0.4);
  const map = createMap();
  assert.equal(worldScale(map.width), moveSpeedScale(map.width));
  assert.equal(worldScale(map.width), map.width / CF_REFERENCE_MAP_WIDTH);
  assert.ok(worldScale(map.width) > COMBAT_RANGE_SCALE);
});

test("tower vs melee CF ratio is preserved after combat scale", () => {
  const tower = effectiveRange({ range: 900 });
  const melee = effectiveRange({ range: 90 });
  assert.equal(tower, 360);
  assert.equal(melee, 36);
  assert.ok(Math.abs(tower / melee - 10) < 1e-9);
});

test("castle archer remains combat-scaled until the combat migration", () => {
  const map = createMap();
  const frontDepth = map.frontCols * map.cellSize;
  const castleRange = effectiveRange({ range: castleDefense.types.archer.range });
  assert.equal(
    castleRange,
    castleDefense.types.archer.range * COMBAT_RANGE_SCALE,
  );
  assert.ok(castleRange < frontDepth);
});

test("projectile speeds follow worldScale; splash uses COMBAT_RANGE_SCALE", () => {
  const map = createMap();
  const scale = worldScale(map.width);
  const pierce = projectileProfile({ attackType: "pierce" }, scale);
  assert.ok(Math.abs(pierce.speed - 5110 * scale) < 1e-6);

  const mortar = human.units.find((u) => u.id === "mortar");
  const splash = splashAbility(mortar, COMBAT_RANGE_SCALE);
  // Mortar's authored 220 AoE is a diameter — halve before scaling.
  assert.equal(splash.radius, (220 / 2) * COMBAT_RANGE_SCALE);

  const state = createGame({ human, combatTable, castleDefense });
  assert.equal(320 * COMBAT_RANGE_SCALE, 128);
  assert.equal(state.buildingsById.artillery.tower.splash, 320);
});
