import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  splashDamageFactor,
} from "../js/engine/game.js";
import { splashAbility } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));

test("CFDE/WC3 splash fields (ua1f/ua1h/ua1q) are stored as raw authored values", () => {
  const gunner = human.units.find((u) => u.id === "heavy_gunner");
  const splash = gunner.abilities.find((a) => a.id === "splash_damage");
  // war3map.w3u h0A2: ua1f=50, ua1h=120, ua1q=180
  assert.equal(splash.fullRadius, 50);
  assert.equal(splash.halfRadius, 120);
  assert.equal(splash.quarterRadius, 180);
  assert.equal(splash.radius, 180);
});

test("splashDamageFactor uses WC3 full/half/quarter rings", () => {
  const zones = {
    full: 50,
    half: 120,
    quarter: 180,
    mediumFactor: 0.5,
    smallFactor: 0.25,
  };
  assert.equal(splashDamageFactor(0, zones), 1);
  assert.equal(splashDamageFactor(50, zones), 1);
  assert.equal(splashDamageFactor(51, zones), 0.5);
  assert.equal(splashDamageFactor(120, zones), 0.5);
  assert.equal(splashDamageFactor(121, zones), 0.25);
  assert.equal(splashDamageFactor(180, zones), 0.25);
  assert.equal(splashDamageFactor(181, zones), 0);
});

test("splashAbility treats CF AoE fields as diameters and scales all three rings", () => {
  const mortar = human.units.find((u) => u.id === "mortar");
  const splash = splashAbility(mortar, COMBAT_RANGE_SCALE);
  assert.ok(splash);
  assert.equal(splash.radius, (220 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(splash.full, (25 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(splash.half, (130 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(splash.quarter, (220 / 2) * COMBAT_RANGE_SCALE);
});
