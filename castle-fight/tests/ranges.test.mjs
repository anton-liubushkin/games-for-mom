import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { effectiveRange, effectiveSight, MIN_SIGHT } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function unitRange(id) {
  return human.units.find((u) => u.id === id).range;
}

function towerRange(id) {
  return human.buildings.find((b) => b.id === id).tower.range;
}

test("ranged attack distances preserve live CFDE Human values", () => {
  const artillery = towerRange("artillery");
  const mortar = unitRange("mortar");
  const watch = towerRange("watch_tower");
  const castleArcher = castleDefense.types.archer.range;
  const castleMage = castleDefense.types.mage.range;
  const marksman = unitRange("marksman");
  const sniper = unitRange("sniper");
  const gryphon = unitRange("gryphon_rider");
  const warlock = unitRange("warlock");
  const footman = unitRange("footman");

  assert.ok(artillery > mortar, "Artillery outranges Mortar");
  assert.ok(mortar > castleArcher, "Mortar outranges castle archer");
  assert.ok(castleArcher > watch, "castle archer reaches past Watch Tower into the keep");
  assert.ok(watch > castleMage, "Watch Tower outranges castle mage");
  assert.ok(castleMage > marksman, "castle mage outranges Marksman");
  assert.ok(marksman > sniper, "Marksman outranges Sniper");
  assert.ok(sniper > gryphon, "Sniper outranges Gryphon Rider");
  assert.ok(gryphon > warlock, "Gryphon Rider outranges Warlock");
  assert.ok(warlock > footman, "Warlock outranges Footman");
});

test("after scale, artillery still outranges castle garrison", () => {
  const arty = effectiveRange({ range: towerRange("artillery") });
  const garrison = effectiveRange(castleDefense.types.archer);
  assert.ok(arty > garrison);
});

test("vision is separate from and at least as wide as weapon range", () => {
  const foot = { range: unitRange("footman") };
  const marks = { range: unitRange("marksman") };
  assert.ok(effectiveSight(foot) >= MIN_SIGHT);
  assert.ok(effectiveSight(foot) > effectiveRange(foot));
  assert.ok(effectiveSight(marks) >= effectiveRange(marks));
});
