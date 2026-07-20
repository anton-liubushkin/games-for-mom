import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAbilityObjectData,
  summarizeAbility,
  summarizeObject,
} from "../scripts/extract-cfde-map.mjs";

function int(value) {
  const out = Buffer.alloc(4);
  out.writeInt32LE(value);
  return out;
}

function float(value) {
  const out = Buffer.alloc(4);
  out.writeFloatLE(value);
  return out;
}

function id(value) {
  return Buffer.from(value.padEnd(4, "\0"), "latin1");
}

function text(value) {
  return Buffer.from(`${value}\0`, "utf8");
}

function abilityModification(field, type, value, level = 1, dataIndex = 0) {
  const encoded =
    type === 0 ? int(value) : type === 2 ? float(value) : text(value);
  return Buffer.concat([
    id(field),
    int(type),
    int(level),
    int(dataIndex),
    encoded,
    int(0),
  ]);
}

function customAbility(originalId, modifiedId, modifications) {
  return Buffer.concat([
    id(originalId),
    id(modifiedId),
    int(1), // variation set count
    int(0), // variation set id
    int(modifications.length),
    ...modifications,
  ]);
}

test("parses raw level/data fields from war3map.w3a", () => {
  const object = customAbility("AUls", "A0GM", [
    abilityModification("Ulsu", 3, "u00G"),
    abilityModification("Uls1", 0, 7),
    abilityModification("Uls2", 2, 0.15),
    abilityModification("acdn", 2, 15),
  ]);
  const w3a = Buffer.concat([
    int(2),
    int(0), // original objects
    int(1), // custom objects
    object,
  ]);

  const [harpySwarm] = parseAbilityObjectData(w3a);

  assert.equal(harpySwarm.id, "A0GM");
  assert.equal(harpySwarm.parentId, "AUls");
  assert.deepEqual(harpySwarm.modifications.slice(0, 2), [
    {
      id: "Ulsu",
      type: 3,
      value: "u00G",
      level: 1,
      dataIndex: 0,
      source: "object-data",
    },
    {
      id: "Uls1",
      type: 0,
      value: 7,
      level: 1,
      dataIndex: 0,
      source: "object-data",
    },
  ]);
  assert.equal(harpySwarm.modifications[2].id, "Uls2");
  assert.ok(
    Math.abs(harpySwarm.modifications[2].value - 0.15) < 1e-6,
    "float object field preserves its source precision",
  );
  assert.deepEqual(harpySwarm.modifications[3], {
    id: "acdn",
    type: 2,
    value: 15,
    level: 1,
    dataIndex: 0,
    source: "object-data",
  });
});

test("preserves unit ability object IDs for roster-to-W3A provenance", () => {
  const object = summarizeObject({
    id: "n034",
    parentId: "nhrw",
    isCustom: true,
    mods: { uabi: "A0GM,A057," },
  });

  assert.deepEqual(object.abilityIds, ["A0GM", "A057"]);
});

test("summarizeObject keeps weapon/combat fields used by summon audits", () => {
  const tentacle = summarizeObject({
    id: "n01C",
    parentId: "nfgt",
    isCustom: true,
    mods: {
      unam: "Raised Tentacle",
      utub: "Corrupted raised tentacle.",
      uhpm: 225,
      ua1b: 14,
      ua1s: 13,
      ua1c: 1,
      ua1r: 120,
      ua1t: "hero",
      ua1g: "ground,structure,item,debris,ward",
      udty: "none",
      uacq: 800,
      uabi: "A08H,A07G,A050",
    },
  });

  assert.equal(tentacle.attackBase, 14);
  assert.equal(tentacle.attackSides, 13);
  assert.equal(tentacle.attackCooldown, 1);
  assert.equal(tentacle.attackRange, 120);
  assert.equal(tentacle.attackType, "hero");
  assert.equal(tentacle.armorType, "none");
  assert.equal(tentacle.acquisitionRange, 800);
  assert.equal(tentacle.extendedTooltip, "Corrupted raised tentacle.");
  assert.equal(tentacle.attackDice, null);
  assert.equal(tentacle.moveSpeed, null);
});

test("summarizeObject exposes mbounce weapon fields (ua1f/udl1/utc1)", () => {
  const bloodthirster = summarizeObject({
    id: "h00U",
    parentId: "hspt",
    isCustom: true,
    mods: {
      unam: "Bloodthirster",
      ua1w: "mbounce",
      ua1f: 450,
      udl1: 0.3,
      utc1: 3,
      umis: 175,
      ua1r: 390,
    },
  });

  assert.equal(bloodthirster.weaponType, "mbounce");
  assert.equal(bloodthirster.bounceRange, 450);
  assert.equal(bloodthirster.damageLossFactor, 0.3);
  assert.equal(bloodthirster.maxBounceTargets, 3);
  assert.equal(bloodthirster.missileSpeed, 175);
});

test("summarizeAbility exposes aare / nca1 / Ucs distance and finalArea", () => {
  const object = customAbility("AUcs", "A05M", [
    abilityModification("aare", 2, 150),
    abilityModification("Ucs1", 2, 70, 1, 1),
    abilityModification("Ucs3", 2, 650, 1, 3),
    abilityModification("nca1", 2, 0.35),
  ]);
  const w3a = Buffer.concat([int(2), int(0), int(1), object]);
  const [carrion] = parseAbilityObjectData(w3a);
  const summary = summarizeAbility(carrion);

  assert.equal(summary.id, "A05M");
  assert.equal(summary.parentId, "AUcs");
  assert.equal(summary.areaOfEffect, 150);
  assert.equal(summary.damage, 70);
  assert.equal(summary.distance, 650);
  assert.ok(
    Math.abs(summary.cleaveDamageFraction - 0.35) < 1e-6,
    "nca1 cleave fraction preserves float precision",
  );
  assert.equal(summary.finalArea, null);
});
