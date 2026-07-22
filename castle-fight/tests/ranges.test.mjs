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
  const castleStaff = castleDefense.types.blast_staff.range;
  const marksman = unitRange("marksman");
  const sniper = unitRange("sniper");
  const gryphon = unitRange("gryphon_rider");
  const warlock = unitRange("warlock");
  const footman = unitRange("footman");

  assert.ok(artillery > castleStaff, "Artillery outranges castle Blast Staff");
  assert.ok(castleStaff > watch, "Blast Staff reaches past Watch Tower into the keep");
  assert.ok(castleStaff > mortar, "fixed Blast Staff outranges Mortar (boosted vs worker item)");
  assert.ok(watch > marksman, "Watch Tower outranges Marksman");
  assert.ok(marksman > sniper, "Marksman outranges Sniper");
  assert.ok(sniper > gryphon, "Sniper outranges Gryphon Rider");
  assert.ok(gryphon > warlock, "Gryphon Rider outranges Warlock");
  assert.ok(warlock > footman, "Warlock outranges Footman");
});

test("after scale, artillery still outranges castle staff sockets", () => {
  const arty = effectiveRange({ range: towerRange("artillery") });
  const garrison = effectiveRange(castleDefense.types.blast_staff);
  assert.ok(arty > garrison);
});

test("vision is separate from and at least as wide as weapon range", () => {
  const foot = { range: unitRange("footman") };
  const marks = { range: unitRange("marksman") };
  assert.ok(effectiveSight(foot) >= MIN_SIGHT);
  assert.ok(effectiveSight(foot) > effectiveRange(foot));
  assert.ok(effectiveSight(marks) >= effectiveRange(marks));
});
