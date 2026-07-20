import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  shapeFromAbility,
  scaledAoeRadius,
  COMBAT_RANGE_SCALE,
} from "../js/engine/game.js";
import { summarizeAbility } from "../scripts/extract-cfde-map.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const extract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
const elemental = JSON.parse(
  readFileSync(join(root, "data/elemental.json"), "utf8"),
);

function unitAbility(race, unitId, abilityId) {
  const unit = race.units.find((entry) => entry.id === unitId);
  assert.ok(unit, `missing unit ${unitId}`);
  const ability = unit.abilities.find((entry) => entry.id === abilityId);
  assert.ok(ability, `missing ability ${abilityId} on ${unitId}`);
  return ability;
}

const origin = { x: 0, y: 0 };
const facing = { ux: 1, uy: 0 };

test("summarizeAbility exposes aare / nca1 / Ucs distance+finalArea", () => {
  const carrion = summarizeAbility(extract.abilitiesById.A05M);
  assert.equal(carrion.areaOfEffect, 150);
  assert.equal(carrion.distance, 650);
  assert.equal(carrion.damage, 70);
  assert.equal(carrion.finalArea, null);

  const shredderCleave = summarizeAbility(extract.abilitiesById.A094);
  assert.equal(shredderCleave.areaOfEffect, 160);
  assert.equal(shredderCleave.cleaveDamageFraction, 1);

  const infernalWave = summarizeAbility(extract.abilitiesById.A04X);
  assert.equal(infernalWave.distance, 700);
  assert.equal(infernalWave.finalArea, 100);

  const fireBreath = summarizeAbility(extract.abilitiesById.A0CN);
  assert.equal(fireBreath.damage, 95);
  assert.equal(fireBreath.finalArea, 400);
  assert.equal(fireBreath.distance, null, "A0CN omits Ucs3 — do not invent distance");
});

test("extract shapedAbilityFieldsById mirrors summarizeAbility for wave/cleave ids", () => {
  assert.ok(extract.shapedAbilityFieldsById);
  assert.equal(extract.shapedAbilityFieldsById.A05M.areaOfEffect, 150);
  assert.equal(extract.shapedAbilityFieldsById.A04X.finalArea, 100);
  assert.equal(extract.shapedAbilityFieldsById.A0CN.finalArea, 400);
  assert.equal(extract.shapedAbilityFieldsById.A094.cleaveDamageFraction, 1);
});

test("Mighty Necromancer carrion_swarm lineWidth comes from A05M aare", () => {
  const ability = unitAbility(undead, "u009", "carrion_swarm");
  const summary = extract.shapedAbilityFieldsById.A05M;
  assert.equal(ability.lineWidth, summary.areaOfEffect);

  const shape = shapeFromAbility(ability, origin, facing);
  assert.equal(shape.kind, "capsule");
  assert.equal(shape.halfWidth, scaledAoeRadius(ability.lineWidth));
});

test("Infernal Tank line_damage lineWidth comes from A04X Ucs4 finalArea", () => {
  const ability = unitAbility(corrupted, "n01E", "line_damage");
  const summary = extract.shapedAbilityFieldsById.A04X;
  assert.equal(ability.lineWidth, summary.finalArea);
  assert.equal(ability.range, summary.distance);

  const shape = shapeFromAbility(ability, origin, facing);
  assert.equal(shape.kind, "capsule");
  assert.equal(shape.halfWidth, scaledAoeRadius(100));
  assert.equal(shape.range, 700 * COMBAT_RANGE_SCALE);
});

test("Fire Breath endWidth comes from A0CN Ucs4 finalArea", () => {
  const ability = unitAbility(elemental, "u00F", "fire_breath");
  const summary = extract.shapedAbilityFieldsById.A0CN;
  assert.equal(ability.endWidth, summary.finalArea);
  assert.equal(ability.halfAngle, undefined, "no cleave/breath angle in object data");

  const shape = shapeFromAbility(ability, origin, facing);
  assert.equal(shape.kind, "expanding_cone");
  assert.equal(shape.endHalfWidth, scaledAoeRadius(400));
  // Without authored endWidth, runtime would derive from default halfAngle — ensure map width wins.
  const defaultTip = shapeFromAbility(
    { ...ability, endWidth: undefined, endHalfWidth: undefined },
    origin,
    facing,
  );
  assert.notEqual(shape.endHalfWidth, defaultTip.endHalfWidth);
});
