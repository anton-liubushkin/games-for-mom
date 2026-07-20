import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function readJson(relativePath) {
  return JSON.parse(readFileSync(join(root, relativePath), "utf8"));
}

const races = readJson("data/races.json").races;
const raceData = new Map(races.map((race) => [race.raceId, readJson(`data/${race.file}`)]));

function unit(raceId, id) {
  const found = raceData.get(raceId).units.find((u) => u.id === id);
  assert.ok(found, `unit ${id} not found in ${raceId}`);
  return found;
}

function tower(raceId, id) {
  const building = raceData.get(raceId).buildings.find((b) => b.id === id);
  assert.ok(building?.tower, `tower ${id} not found in ${raceId}`);
  return building.tower;
}

// Regression tests: before the fix, buildUnit()/buildBuilding() in
// fetch-races.mjs hardcoded canAttackAir: true, canAttackGround: true for
// every unit and tower, so melee/siege/caster attackers could illegally hit
// flying units. These pin known ground-only and air-only units so a re-fetch
// (scripts/fetch-races.mjs) can't silently regress the targeting heuristic.

test("melee ground units default to ground-only targeting", () => {
  for (const [raceId, id] of [
    ["human", "footman"],
    ["orc", "o002"], // Grunt
    ["chaos", "n009"], // Chaos Warrior
    ["naga", "n00I"], // Murloc Warrior
  ]) {
    const u = unit(raceId, id);
    assert.equal(u.canAttackAir, false, `${raceId}:${id} (${u.name}) should not hit air`);
    assert.equal(u.canAttackGround, true, `${raceId}:${id} (${u.name}) should hit ground`);
  }
});

test("siege attackers (units and towers) default to ground-only targeting", () => {
  for (const [raceId, id] of [
    ["human", "mortar"],
    ["orc", "o001"], // Catapult
  ]) {
    const u = unit(raceId, id);
    assert.equal(u.attackType, "siege");
    assert.equal(u.canAttackAir, false, `${raceId}:${id} (${u.name}) siege must not hit air`);
    assert.equal(u.canAttackGround, true);
  }

  const artillery = tower("human", "artillery");
  assert.equal(artillery.canAttackAir, false, "Artillery siege tower must not hit air");
  assert.equal(artillery.canAttackGround, true);
});

test("Naga Dragon Turtle is a ground/aquatic siege unit, not a flyer (name heuristic false positive)", () => {
  const turtle = unit("naga", "n007");
  assert.equal(turtle.isAir, false, "the 'dragon' substring in its name must not trigger the flying heuristic");
  assert.equal(turtle.canAttackAir, false);
  assert.equal(turtle.canAttackGround, true);
});

test("air-only units cannot hit ground", () => {
  const marksman = unit("human", "marksman");
  assert.equal(marksman.canAttackAir, true);
  assert.equal(marksman.canAttackGround, false);

  // Rotorothopter carries explicit CFDE "Air Only". Gyrocopter dual-weapon
  // targeting is owned by the Mech parity effort and may diverge.
  const rotor = unit("mech", "h06Q");
  assert.equal(rotor.isAir, true);
  assert.equal(rotor.canAttackAir, true);
  assert.equal(rotor.canAttackGround, false, "h06Q (Roterothopter) is tagged Air Only");
});

test("flying units default to hitting both ground and air", () => {
  for (const [raceId, id] of [
    ["chaos", "n001"], // Red Dragon
    ["orc", "o009"], // Wyvern Rider
    ["human", "gryphon_rider"],
  ]) {
    const u = unit(raceId, id);
    assert.equal(u.isAir, true);
    assert.equal(u.canAttackAir, true);
    assert.equal(u.canAttackGround, true, `${raceId}:${id} (${u.name}) flying units hit both by default`);
  }
});

test("an explicit 'Attack Air' ability grants air targeting without making the unit air-exclusive", () => {
  const infernal = unit("chaos", "n000");
  assert.ok(
    infernal.abilities.some((a) => a.name === "Attack Air"),
    "fixture assumption: Infernal carries the CFDE 'Attack Air' ability tag",
  );
  assert.equal(infernal.isAir, false);
  assert.equal(infernal.canAttackAir, true);
  assert.equal(infernal.canAttackGround, true);
});

test("no unit or tower ends up unable to attack anything", () => {
  for (const [raceId, data] of raceData) {
    for (const u of data.units ?? []) {
      // Non-combat utility units (e.g. Mech Gobbo Machinist: invulnerable repair
      // drone with damage 0) intentionally have no attack targets.
      const abilityIds = (u.abilities ?? []).map((a) => a.id);
      const isNonCombatUtility =
        (Number(u.damage) || 0) <= 0 &&
        (abilityIds.includes("auto_repair") ||
          abilityIds.includes("invulnerable"));
      if (isNonCombatUtility) continue;
      assert.ok(
        u.canAttackAir || u.canAttackGround,
        `${raceId}:${u.id} (${u.name}) cannot attack air or ground`,
      );
    }
    for (const b of data.buildings ?? []) {
      if (!b.tower) continue;
      assert.ok(
        b.tower.canAttackAir || b.tower.canAttackGround,
        `${raceId}:${b.id} (${b.name}) tower cannot attack air or ground`,
      );
    }
  }
});

test("targeting is fully derived from attackType/isAir plus explicit ability overrides (no stray true/true defaults)", () => {
  const AIR_CAPABLE_ATTACK_TYPES = new Set(["pierce", "magic"]);
  for (const [raceId, data] of raceData) {
    for (const u of data.units ?? []) {
      // Summon-only creatures (e.g. Lesser Vampire) aren't CFDE roster
      // entries; their targeting is curated directly from war3map.w3u
      // "Targets Allowed" and may intentionally diverge from the
      // tooltip-based heuristic below (see scripts that populate them).
      if (u.isSummon) continue;
      // Non-combat utility (repair drones etc.) may fly without weapon targets.
      const abilityIds = (u.abilities ?? []).map((a) => a.id);
      if (
        (Number(u.damage) || 0) <= 0 &&
        (abilityIds.includes("auto_repair") || abilityIds.includes("invulnerable"))
      ) {
        continue;
      }
      const abilityNames = (u.abilities ?? []).map((a) => a.name);
      const hasGroundOnly = abilityNames.some((n) => /^ground only$/i.test(n));
      const hasAirOnly = abilityNames.some((n) => /^air only$/i.test(n));
      const hasAttackAir = abilityNames.some((n) => /^attack air$/i.test(n));

      let expectedAir;
      let expectedGround = true;
      if (hasGroundOnly) {
        expectedAir = false;
      } else if (hasAirOnly) {
        expectedAir = true;
        expectedGround = false;
      } else if (u.isAir || hasAttackAir) {
        expectedAir = true;
      } else {
        expectedAir = AIR_CAPABLE_ATTACK_TYPES.has(String(u.attackType).toLowerCase());
      }

      assert.equal(
        u.canAttackAir,
        expectedAir,
        `${raceId}:${u.id} (${u.name}) canAttackAir mismatch`,
      );
      assert.equal(
        u.canAttackGround,
        expectedGround,
        `${raceId}:${u.id} (${u.name}) canAttackGround mismatch`,
      );
    }
  }
});
