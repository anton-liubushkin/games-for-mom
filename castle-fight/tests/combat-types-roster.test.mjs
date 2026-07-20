/**
 * Every Human roster entry must use CFDE w3u attack/armor types so the
 * DamageBonus matrix in combat-table.json is applied correctly.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const w3u = readFileSync(join(root, "_ref/extract/war3map.w3u"));

const SOURCE_TO_ARMOR = {
  small: "light",
  medium: "medium",
  large: "heavy",
  fort: "fortified",
  fortified: "fortified",
  normal: "unarmored",
  unarmored: "unarmored",
  hero: "hero",
  divine: "divine",
  none: "none",
};

const TIP_ATK = {
  Normal: "normal",
  Pierce: "pierce",
  Siege: "siege",
  Magic: "magic",
  Chaos: "chaos",
  Hero: "hero",
  Spells: "spells",
};

const TIP_ARM = {
  Light: "light",
  Medium: "medium",
  Heavy: "heavy",
  Fortified: "fortified",
  Unarmored: "unarmored",
  Hero: "hero",
  Divine: "divine",
  None: "none",
};

function readValue(buf, typ, off) {
  if (typ === 0) return [buf.readInt32LE(off), off + 4];
  if (typ === 1 || typ === 2) return [buf.readFloatLE(off), off + 4];
  if (typ === 3) {
    const end = buf.indexOf(0, off);
    return [buf.toString("utf8", off, end), end + 1];
  }
  throw new Error(`unknown mod type ${typ}`);
}

function readMod(buf, off) {
  const id = buf.toString("latin1", off, off + 4);
  off += 4;
  const typ = buf.readInt32LE(off);
  off += 4;
  const [val, next] = readValue(buf, typ, off);
  return [{ id, value: val }, next + 4];
}

function readTable(buf, off) {
  const count = buf.readInt32LE(off);
  off += 4;
  const objs = [];
  for (let i = 0; i < count; i += 1) {
    const originalId = buf.toString("latin1", off, off + 4);
    off += 4;
    const modifiedRaw = buf.subarray(off, off + 4);
    off += 4;
    const modifiedId = modifiedRaw.equals(Buffer.alloc(4))
      ? null
      : modifiedRaw.toString("latin1").replace(/\0+$/, "") || null;
    const setsCount = buf.readInt32LE(off);
    off += 4;
    const mods = {};
    for (let s = 0; s < setsCount; s += 1) {
      off += 4;
      const nmod = buf.readInt32LE(off);
      off += 4;
      for (let m = 0; m < nmod; m += 1) {
        const [mod, next] = readMod(buf, off);
        mods[mod.id] = mod.value;
        off = next;
      }
    }
    objs.push({
      id: modifiedId || originalId,
      parentId: originalId,
      mods,
    });
  }
  return [objs, off];
}

function loadObjectsById() {
  let off = 4;
  let original;
  let custom;
  [original, off] = readTable(w3u, off);
  [custom, off] = readTable(w3u, off);
  return Object.fromEntries(
    [...original, ...custom].map((obj) => [obj.id, obj]),
  );
}

function resolvedMod(byId, id, key, seen = new Set()) {
  if (!id || seen.has(id)) return undefined;
  seen.add(id);
  const obj = byId[id];
  if (!obj) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj.mods, key)) return obj.mods[key];
  if (obj.parentId && obj.parentId !== id) {
    return resolvedMod(byId, obj.parentId, key, seen);
  }
  return undefined;
}

function stripColors(text) {
  return String(text)
    .replace(/\|c[0-9a-fA-F]{8}/g, "")
    .replace(/\|r/g, "")
    .replace(/\|n/g, "\n");
}

function tooltipCombat(tip) {
  if (!tip) return {};
  const text = stripColors(tip);
  const attack = text.match(/Attack(?:\s*[12])?:\s*(\w+)/i);
  const armor = text.match(/Armor:\s*(\w+)/i);
  return {
    attackType: attack ? TIP_ATK[attack[1]] ?? attack[1].toLowerCase() : null,
    armorType: armor ? TIP_ARM[armor[1]] ?? armor[1].toLowerCase() : null,
  };
}

function expectedUnitCombat(byId, sourceId) {
  const attackType =
    resolvedMod(byId, sourceId, "ua1t") ??
    tooltipCombat(resolvedMod(byId, sourceId, "utub")).attackType;
  const sourceArmorType = resolvedMod(byId, sourceId, "udty");
  const armorType = sourceArmorType
    ? SOURCE_TO_ARMOR[sourceArmorType]
    : tooltipCombat(resolvedMod(byId, sourceId, "utub")).armorType;
  const armor = resolvedMod(byId, sourceId, "udef");
  const hp = resolvedMod(byId, sourceId, "uhpm");
  return { attackType, armorType, sourceArmorType, armor, hp };
}

function expectedBuildingCombat(byId, sourceId) {
  const attackType = resolvedMod(byId, sourceId, "ua1t");
  const sourceArmorType = resolvedMod(byId, sourceId, "udty");
  const armorType = sourceArmorType
    ? SOURCE_TO_ARMOR[sourceArmorType]
    : "fortified";
  const armor = resolvedMod(byId, sourceId, "udef");
  const hp = resolvedMod(byId, sourceId, "uhpm");
  return { attackType, armorType, sourceArmorType, armor, hp };
}

const byId = loadObjectsById();

test("every combat-table armor/attack type is usable", () => {
  for (const attackType of combatTable.attackTypes) {
    assert.ok(combatTable.multiplier[attackType], attackType);
    for (const armorType of combatTable.armorTypes) {
      assert.equal(
        typeof combatTable.multiplier[attackType][armorType],
        "number",
        `${attackType}×${armorType}`,
      );
    }
  }
});

test("all Human units match CFDE w3u attack/armor types", () => {
  for (const unit of human.units) {
    const expected = expectedUnitCombat(byId, unit.sourceId);
    assert.ok(byId[unit.sourceId], `missing w3u object ${unit.sourceId}`);
    if (expected.attackType) {
      assert.equal(
        unit.attackType,
        expected.attackType,
        `${unit.id}.attackType`,
      );
    }
    if (expected.armorType) {
      assert.equal(unit.armorType, expected.armorType, `${unit.id}.armorType`);
    }
    if (expected.sourceArmorType) {
      assert.equal(
        unit.sourceArmorType,
        expected.sourceArmorType,
        `${unit.id}.sourceArmorType`,
      );
    }
    if (expected.armor != null) {
      assert.equal(unit.armor, expected.armor, `${unit.id}.armor`);
    }
    if (expected.hp != null) {
      assert.equal(unit.hp, expected.hp, `${unit.id}.hp`);
    }
    assert.equal(
      typeof combatTable.multiplier[unit.attackType]?.[unit.armorType],
      "number",
      `${unit.id} matrix cell ${unit.attackType}×${unit.armorType}`,
    );
  }
});

test("all Human buildings/upgrades use fortified armor and map attack types", () => {
  for (const building of [...human.buildings, ...human.upgrades]) {
    const expected = expectedBuildingCombat(byId, building.sourceId);
    assert.ok(byId[building.sourceId], `missing w3u object ${building.sourceId}`);
    const ourArmorType = building.tower?.armorType ?? building.armorType;
    const ourAttackType = building.tower?.attackType ?? building.attackType;
    const ourArmor = building.tower?.armor ?? building.armor;
    const ourHp = building.hp;

    assert.equal(
      ourArmorType,
      expected.armorType,
      `${building.id}.armorType`,
    );
    if (expected.sourceArmorType) {
      const src = building.sourceArmorType;
      const ok =
        src === expected.sourceArmorType ||
        (expected.sourceArmorType === "fort" && src === "fortified");
      assert.ok(ok, `${building.id}.sourceArmorType (${src})`);
    }
    if (expected.attackType) {
      assert.equal(
        ourAttackType,
        expected.attackType,
        `${building.id}.attackType`,
      );
    }
    if (expected.armor != null) {
      assert.equal(ourArmor, expected.armor, `${building.id}.armor`);
    }
    if (expected.hp != null) {
      assert.equal(ourHp, expected.hp, `${building.id}.hp`);
    }
    assert.equal(
      typeof combatTable.multiplier.chaos?.[ourArmorType],
      "number",
      `${building.id} matrix cell vs ${ourArmorType}`,
    );
  }
});

test("Warlock uses CFDE armor type none (not tooltip Unarmored)", () => {
  const warlock = human.units.find((unit) => unit.id === "warlock");
  assert.equal(resolvedMod(byId, "n005", "udty"), "none");
  assert.equal(warlock.armorType, "none");
  assert.equal(warlock.sourceArmorType, "none");
  assert.equal(warlock.attackType, "chaos");
});
