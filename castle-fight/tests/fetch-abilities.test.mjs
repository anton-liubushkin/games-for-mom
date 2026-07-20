import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingAbilityBlurb,
  parseAbilitiesFromTooltip,
  parseBuildingDescription,
  parseBuildingNotes,
} from "../scripts/fetch-races.mjs";
import {
  buildingTooltipLines,
  describeAbility,
} from "../js/tooltips.js";
import { configureLocale } from "../js/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const locale = JSON.parse(
  readFileSync(join(root, "data/locales/ru.json"), "utf8"),
);
configureLocale(locale);

function raceAbility(raceId, abilityId) {
  const race = JSON.parse(
    readFileSync(join(root, "data", `${raceId}.json`), "utf8"),
  );
  const owners = [...race.buildings, ...race.upgrades, ...race.units];
  return owners.flatMap((owner) => owner.abilities ?? []).find(
    (ability) => ability.id === abilityId,
  );
}

test("parses CFDE building Ability: Sudden Death format", () => {
  const tip =
    "|cffFFFF80Ability:|cffFFFF00 Sudden Death|r|nKills a random enemy unit instantly.|n|n|cffFFFF80Cooldown:|cffFFFF00 15 |rseconds";
  const abilities = parseAbilitiesFromTooltip(tip);
  assert.equal(abilities.length, 1);
  assert.equal(abilities[0].name, "Sudden Death");
  assert.match(abilities[0].rawDescription, /Kills a random enemy unit/i);
  assert.equal(abilities[0].cooldown, 15);
  assert.equal(abilities[0].type, "active");
});

test("parses Raise Dead and limited-to-1 notes", () => {
  const tip =
    "|cffFFFF80Upgrades: |cffFFFF001|r|n|n|cffFFFF80Ability:|cffFFFF00 Raise Dead|r|nRaises a random type Skeleton from a random corpse.|n|n|cffFFFF80Cooldown:|cffFFFF00 12 |rseconds\n\n|n|n|cffff0000Limited to 1 per player!|r";
  const abilities = parseAbilitiesFromTooltip(tip);
  assert.equal(abilities[0].name, "Raise Dead");
  assert.match(abilities[0].rawDescription, /Skeleton/i);
  assert.equal(abilities[0].cooldown, 12);
  assert.deepEqual(parseBuildingNotes(tip), ["Не больше 1 на игрока"]);
  assert.match(buildingAbilityBlurb(abilities), /Raise Dead/);
});

test("still parses unit bullet ability format", () => {
  const tip =
    "|cff80FF00Critical Strike|r • 25% chance on each attack to hit for 2 times the normal damage";
  const abilities = parseAbilitiesFromTooltip(tip);
  assert.equal(abilities[0].name, "Critical Strike");
  assert.equal(abilities[0].chance, 0.25);
  assert.equal(abilities[0].damageMultiplier, 2);
});

test("parses alternate Ability: and green utility bullet formats", () => {
  const hell =
    "|cffff8204Legendary Building|r|n|nAbility:|cffffff00 Hell's Fist|r|nDisables random enemy building for 6 minutes.|n|nCooldown:|cffffff00 40 |rseconds";
  const hellAb = parseAbilitiesFromTooltip(hell);
  assert.equal(hellAb[0].name, "Hell's Fist");
  assert.match(hellAb[0].rawDescription, /Disables random enemy building/i);
  assert.equal(hellAb[0].cooldown, 40);

  const mana =
    "|cffffac00Utility|r|n|n|cff20c000Power Transfer|r • Create a tether to another mana-consuming building which reduces its cooldown by |cfffffc0115|r%.";
  const manaAb = parseAbilitiesFromTooltip(mana);
  assert.equal(manaAb[0].name, "Power Transfer");
  assert.match(manaAb[0].rawDescription, /tether/i);

  const totem =
    "|cffFF8204Legendary Building|r|n|nCan be upgraded to one of three totem types:\n- Stasis Totem (Global Stun)\n|n|n|cffff0000Limited to 1 per type!|r";
  assert.match(parseBuildingDescription(totem), /Stasis Totem/i);
  assert.ok(
    parseBuildingNotes(totem).some((n) => /каждого типа/i.test(n)),
  );
});

test("extracts aura, spell resist, chain lightning, headshot fields", () => {
  const aura = parseAbilitiesFromTooltip(
    "|cff80FF00Armor Aura|r • Increases the armor of allies in 900 range by 4",
  )[0];
  assert.equal(aura.type, "aura");
  assert.equal(aura.armorBonus, 4);
  assert.equal(aura.radius, 900);

  const resist = parseAbilitiesFromTooltip(
    "|cff80FF00Spell Resistance|r • Spell damage done to this unit is reduced by 70%",
  )[0];
  assert.equal(resist.spellDamageReduction, 0.7);
  assert.equal(resist.type, "passive");

  const chain = parseAbilitiesFromTooltip(
    "|cff80FF00Chain Lightning|r • Has a 25% chance on each attack to cast a chainlighting that hits up to 7 enemies, dealing 150 damage to the first one and reducing by 15% per bounce",
  )[0];
  assert.equal(chain.chance, 0.25);
  assert.equal(chain.maxTargets, 7);
  assert.equal(chain.firstTargetDamage, 150);
  assert.equal(chain.damageReductionPerBounce, 0.15);
  assert.equal(chain.bounceRange, 500);

  const headshot = parseAbilitiesFromTooltip(
    "|cff80FF00Headshot|r • 10% chance on each attack to stun for 0.5 seconds and deal 50 extra damage",
  )[0];
  assert.equal(headshot.chance, 0.1);
  assert.equal(headshot.stunDuration, 0.5);
  assert.equal(headshot.bonusDamage, 50);

  const pulverize = parseAbilitiesFromTooltip(
    "|cff80FF00Pulverize|r • Grants a 35% chance on each attack to hit all enemies in 200 range for 130 damage",
  )[0];
  assert.equal(pulverize.chance, 0.35);
  assert.equal(pulverize.radius, 200);
  assert.equal(pulverize.aoeDamage, 130);
  assert.equal(pulverize.type, "passive");

  const summon = parseAbilitiesFromTooltip(
    "|cff80FF00Summon Treants|r • Summons 2 Treants with Thorns ability (returns 10% from received melee damage) Cooldown: 25 seconds Mana cost: 100",
  )[0];
  assert.equal(summon.type, "active");
  assert.equal(summon.cooldown, 25);
  assert.equal(summon.manaCost, 100);
});

test("extracts non-Human passive and aura semantics without ally-buff inversion", () => {
  const cleave = parseAbilitiesFromTooltip(
    "|cff80FF00Cleaving Attack|r • Each hit deals 35% of the normal damage to all enemies in 200 range in front of this unit",
  )[0];
  assert.equal(cleave.damageFraction, 0.35);
  assert.equal(cleave.radius, 200);

  const haste = parseAbilitiesFromTooltip(
    "|cff80FF00Haste Aura|r • Increases attackspeed of allied units in 900 range by 18%",
  )[0];
  assert.equal(haste.type, "aura");
  assert.equal(haste.target, "nearby_allies");
  assert.equal(haste.attackSpeedBonus, 0.18);

  const corruption = parseAbilitiesFromTooltip(
    "|cff80FF00Corruption Aura|r • Decreases the armor of all enemies in 600 range by 4",
  )[0];
  assert.equal(corruption.type, "aura");
  assert.equal(corruption.target, "nearby_enemies");
  assert.equal(corruption.armorBonus, -4);

  const crystal = parseAbilitiesFromTooltip(
    "|cff80FF00Crystal Aura|r • Adds 0.5 mana per second to allies in 800 range",
  )[0];
  assert.equal(crystal.manaRegenBonus, 0.5);

  const vampiric = parseAbilitiesFromTooltip(
    "|cff80FF00Vampiric Aura|r • Allied melee units in 900 range gain 30% life steal",
  )[0];
  assert.equal(vampiric.lifestealFraction, 0.3);
  assert.equal(vampiric.meleeOnly, true);

  const resistant = parseAbilitiesFromTooltip(
    "|cff80FF00Spell Resistant|r • Has 20% spell resistance.",
  )[0];
  assert.equal(resistant.spellDamageReduction, 0.2);

  const agile = parseAbilitiesFromTooltip(
    "|cff80FF00Agile|r • Can evade attacks (10%)",
  )[0];
  assert.equal(agile.chance, 0.1);

  const tribal = parseAbilitiesFromTooltip(
    "|cff80FF00Tribal Blessing|r • Gives a random friendly unit Evasion (30%). Cooldown: 10 seconds",
  )[0];
  assert.equal(tribal.type, "active");
  assert.equal(tribal.target, "attack_target");

  const critical = parseAbilitiesFromTooltip(
    "|cff80FF00Critical Strike|r • 25% chance to deal 2x damage",
  )[0];
  assert.equal(critical.damageMultiplier, 2);

  const poison = parseAbilitiesFromTooltip(
    "|cff80FF00Poison Attack|r • Deals 12 damage per second and lasts 3 seconds",
  )[0];
  assert.equal(poison.dps, 12);
  assert.equal(poison.duration, 3);

  const plague = parseAbilitiesFromTooltip(
    "|cff80FF00Plague Attack|r • Units hit receive 8 damage per second for 10 seconds and have their movement speed reduced by 15%",
  )[0];
  assert.equal(plague.dps, 8);
  assert.equal(plague.duration, 10);
  assert.equal(plague.slowAmount, 0.15);

  const freeBeer = parseAbilitiesFromTooltip(
    "|cff80FF00Free Beer|r • Allies in 600 AoE gain 20% attack damage",
  )[0];
  assert.equal(freeBeer.type, "aura");
  assert.equal(freeBeer.target, "nearby_allies");
  assert.equal(freeBeer.damageBonus, 0.2);

  const zenField = parseAbilitiesFromTooltip(
    "|cff80FF00Zen Field|r • Enemies in 600 range around the Jade Elder are affected by tranquility. Reduces attackspeed by 20%",
  )[0];
  assert.equal(zenField.type, "aura");
  assert.equal(zenField.target, "nearby_enemies");
  assert.equal(zenField.attackSpeedBonus, -0.2);

  const thorns = parseAbilitiesFromTooltip(
    "|cff80FF00Thorns|r • Returns 10% from received melee damage",
  )[0];
  assert.equal(thorns.reflectFraction, 0.1);
});

test("non-Human snapshots retain parsed aura and passive semantics", () => {
  assert.equal(raceAbility("chaos", "cleaving_attack").damageFraction, 0.35);
  assert.equal(raceAbility("corrupted", "haste_aura").attackSpeedBonus, 0.18);

  const corruption = raceAbility("corrupted", "corruption_aura");
  assert.equal(corruption.target, "nearby_enemies");
  assert.equal(corruption.armorBonus, -4);

  const vampiric = raceAbility("undead", "vampiric_aura");
  assert.equal(vampiric.lifestealFraction, 0.3);
  assert.equal(vampiric.meleeOnly, true);

  assert.equal(raceAbility("northern", "crystal_aura").manaRegenBonus, 0.5);
});

test("non-spawning building tooltip shows ability text", () => {
  const building = {
    id: "h00A",
    name: "Death Pit",
    gold: 200,
    lumber: 400,
    hp: 1000,
    armor: 5,
    armorType: "fortified",
    role: "legendary",
    spawnUnitId: null,
    notes: ["Легендарное здание"],
    abilities: [
      {
        id: "sudden_death",
        name: "Sudden Death",
        type: "active",
        cooldown: 15,
        rawDescription: "Kills a random enemy unit instantly.",
      },
    ],
  };
  const lines = buildingTooltipLines(building, {});
  assert.equal(lines[0], "Яма смерти");
  assert.ok(lines.includes("Не производит юнитов"));
  assert.ok(lines.some((line) => /Укреплённая/.test(line)));
  assert.ok(lines.some((line) => /Тип:.*Легендарное/.test(line)));
  assert.ok(lines.some((line) => /Внезапная смерть.*КД 15с/.test(line)));
  assert.ok(lines.every((line) => !/Death Pit|Sudden Death|Kills a random/i.test(line)));
  assert.equal(
    describeAbility(building.abilities[0]),
    "Мгновенно убивает случайного вражеского юнита. · КД 15с",
  );
});
