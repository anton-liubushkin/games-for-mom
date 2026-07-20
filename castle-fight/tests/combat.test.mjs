import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  damageAfterArmor,
  armorDamageReduction,
  canAttackTarget,
  rollAttackDamage,
  selectAttackProfile,
} from "../js/engine/combat.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const table = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const mapExtract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);

function unit(id) {
  return human.units.find((u) => u.id === id);
}

/** Misc order: SMALL(light), MEDIUM, LARGE(heavy), FORT, NORMAL(unarmored), HERO, DIVINE, NONE */
function parseDamageBonusRow(row) {
  const [
    light,
    medium,
    heavy,
    fortified,
    unarmored,
    hero,
    divine,
    none,
  ] = String(row)
    .split(",")
    .map((value) => Number(value.trim()));
  return { light, medium, heavy, fortified, unarmored, hero, divine, none };
}

test("combat table matches CFDE war3mapMisc DamageBonus rows", () => {
  const misc = mapExtract.misc;
  const mapping = {
    normal: misc.DamageBonusNormal,
    pierce: misc.DamageBonusPierce,
    siege: misc.DamageBonusSiege,
    magic: misc.DamageBonusMagic,
    spells: misc.DamageBonusSpells,
    hero: misc.DamageBonusHero,
  };
  for (const [attackType, row] of Object.entries(mapping)) {
    const expected = parseDamageBonusRow(row);
    for (const [armorType, mult] of Object.entries(expected)) {
      assert.equal(
        table.multiplier[attackType][armorType],
        mult,
        `${attackType} vs ${armorType}`,
      );
    }
  }
});

test("CFDE pierce vs fortified is 45%", () => {
  assert.equal(damageAfterArmor(100, "pierce", "fortified", table, 0), 45);
});

test("CFDE siege vs fortified is 160%", () => {
  assert.equal(damageAfterArmor(100, "siege", "fortified", table, 0), 160);
});

test("CFDE pierce vs light is 175%", () => {
  assert.equal(damageAfterArmor(100, "pierce", "light", table, 0), 175);
});

test("CFDE magic vs heavy is 175%", () => {
  assert.equal(damageAfterArmor(100, "magic", "heavy", table, 0), 175);
});

test("CFDE pierce vs medium is 100%", () => {
  assert.equal(damageAfterArmor(100, "pierce", "medium", table, 0), 100);
});

test("CFDE magic vs fortified is 40%", () => {
  assert.equal(damageAfterArmor(100, "magic", "fortified", table, 0), 40);
});

test("flat armor reduces incoming damage (WC3 curve)", () => {
  assert.ok(Math.abs(armorDamageReduction(0) - 0) < 1e-9);
  assert.ok(Math.abs(armorDamageReduction(5) - 0.230769) < 1e-3);
  const raw = damageAfterArmor(100, "normal", "heavy", table, 0);
  const armored = damageAfterArmor(100, "normal", "heavy", table, 7);
  assert.ok(armored < raw * 0.75);
});

test("formula path: damage = base × typeMult × (1 − armorReduction)", () => {
  const base = 30;
  const typeMult = table.multiplier.pierce.light;
  const armor = 2;
  const expected = base * typeMult * (1 - armorDamageReduction(armor));
  const actual = damageAfterArmor(base, "pierce", "light", table, armor);
  assert.ok(Math.abs(actual - expected) < 1e-9);
});

test("Gryphon vs Footman uses magic×heavy and WC3 armor curve", () => {
  const gryphon = unit("gryphon_rider");
  const foot = unit("footman");
  const hit = rollAttackDamage(
    { damage: gryphon.damage, attackType: gryphon.attackType },
    { armorType: foot.armorType, armor: foot.armor },
    table,
  );
  const expected =
    gryphon.damage *
    table.multiplier.magic.heavy *
    (1 - armorDamageReduction(foot.armor));
  assert.ok(Math.abs(hit - expected) < 1e-9);
  // CFDE: ~65 dmg/hit → 4 hits to kill 250 HP Footman (magic is strong vs heavy).
  assert.equal(Math.ceil(foot.hp / hit), 4);
});

test("Gryphon vs Barracks is slow: magic is weak vs fortified", () => {
  const gryphon = unit("gryphon_rider");
  const barracks = human.buildings.find((b) => b.id === "barracks");
  const hit = rollAttackDamage(
    { damage: gryphon.damage, attackType: gryphon.attackType },
    { armorType: barracks.armorType, armor: barracks.armor },
    table,
  );
  const expected =
    gryphon.damage *
    table.multiplier.magic.fortified *
    (1 - armorDamageReduction(barracks.armor));
  assert.ok(Math.abs(hit - expected) < 1e-9);
  // One Gryphon needs dozens of hits (~85) — not a building melter.
  assert.ok(Math.ceil(barracks.hp / hit) >= 80);
});

test("CFDE Marksman targets air but not ground", () => {
  const marksman = unit("marksman");
  const gryphon = unit("gryphon_rider");
  const foot = unit("footman");
  assert.equal(canAttackTarget(marksman, gryphon), true);
  assert.equal(canAttackTarget(marksman, foot), false);
});

test("Marksman attack profiles follow Warcraft III attack-index priority", () => {
  const marksman = unit("marksman");
  const air = unit("gryphon_rider");
  const ground = unit("footman");

  assert.equal(selectAttackProfile(marksman, air)?.id, "long_range_air");
  assert.equal(selectAttackProfile(marksman, ground), null);

  const splitTargets = {
    ...marksman,
    attacks: [
      { ...marksman.attacks[0], target: "ground" },
      marksman.attacks[1],
    ],
  };
  assert.equal(selectAttackProfile(splitTargets, ground)?.id, "long_range_air");
  assert.equal(selectAttackProfile(splitTargets, air)?.id, "short_range_air");
});

test("ground without AA cannot attack air", () => {
  assert.equal(
    canAttackTarget(
      { canAttackAir: false, canAttackGround: true },
      { isAir: true },
    ),
    false,
  );
});

test("AA can attack air", () => {
  assert.equal(
    canAttackTarget(
      { canAttackAir: true, canAttackGround: true },
      { isAir: true },
    ),
    true,
  );
});
