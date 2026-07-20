import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));

const byId = (items, id) => items.find((item) => item.id === id);
const ability = (owner, id) => owner.abilities.find((item) => item.id === id);

test("root roster exactly matches the live CFDE Human build menu", () => {
  assert.deepEqual(
    human.buildings.map((building) => building.id),
    [
      "barracks",
      "sniper_nest",
      "weapon_lab",
      "gryphon_rock",
      "chapel",
      "hjordhejmen",
      "watch_tower",
      "heroic_shrine",
      "gjallarhorn",
      "artillery",
      "vessel_of_purity",
    ],
  );
  assert.deepEqual(
    human.buildings.map((building) => building.sourceId),
    ["h000", "h003", "h004", "h015", "h037", "h00K", "h006", "h05G", "h010", "h001", "h07U"],
  );
});

test("upgrade graph includes all CFDE Human branches and the Tiny tower chain", () => {
  const upgrades = Object.fromEntries(human.upgrades.map((item) => [item.id, item]));

  assert.deepEqual(byId(human.buildings, "barracks").upgradeToIds, ["stronghold"]);
  assert.equal(upgrades.stronghold.predecessorId, "barracks");
  assert.deepEqual(byId(human.buildings, "sniper_nest").upgradeToIds, [
    "gunners_hall",
    "marksmens_encampment",
  ]);
  assert.equal(upgrades.gunners_hall.predecessorId, "sniper_nest");
  assert.equal(upgrades.marksmens_encampment.predecessorId, "sniper_nest");
  assert.deepEqual(byId(human.buildings, "chapel").upgradeToIds, ["church"]);
  assert.deepEqual(upgrades.church.upgradeToIds, ["holy_altar"]);
  assert.equal(upgrades.holy_altar.predecessorId, "church");
  assert.deepEqual(upgrades.tiny_watch_tower.upgradeToIds, ["tiny_multishot_tower"]);
  assert.equal(upgrades.tiny_multishot_tower.predecessorId, "tiny_watch_tower");
});

test("building costs and Artillery fields match live CFDE values", () => {
  const expectedCosts = {
    barracks: [100, 0],
    sniper_nest: [140, 0],
    weapon_lab: [210, 0],
    gryphon_rock: [250, 0],
    chapel: [265, 0],
    hjordhejmen: [300, 0],
    watch_tower: [150, 300],
    heroic_shrine: [550, 1500],
    gjallarhorn: [250, 800],
    artillery: [200, 380],
    vessel_of_purity: [200, 500],
  };

  for (const [id, [gold, lumber]] of Object.entries(expectedCosts)) {
    const building = byId(human.buildings, id);
    assert.deepEqual([building.gold, building.lumber], [gold, lumber], id);
  }

  const expectedUpgradeCosts = {
    stronghold: [175, 0],
    church: [260, 0],
    holy_altar: [200, 500],
    gunners_hall: [180, 0],
    marksmens_encampment: [180, 0],
    tiny_watch_tower: [0, 300],
    tiny_multishot_tower: [100, 200],
  };
  for (const [id, [gold, lumber]] of Object.entries(expectedUpgradeCosts)) {
    const upgrade = byId(human.upgrades, id);
    assert.deepEqual([upgrade.gold, upgrade.lumber], [gold, lumber], id);
  }

  const artillery = byId(human.buildings, "artillery");
  assert.equal(artillery.tower.attackCooldown, 15);
  assert.deepEqual(
    [artillery.tower.damageMin, artillery.tower.damageMax, artillery.tower.splash],
    [299, 400, 320],
  );
  assert.deepEqual(ability(artillery, "artillery_fire"), {
    id: "artillery_fire",
    name: "Artillery Fire",
    type: "active",
    target: "enemy_base",
    recipient: "enemies_in_impact_area",
    radius: 320,
    fullRadius: 60,
    halfRadius: 150,
    quarterRadius: 320,
    mediumDamageFactor: 0.5,
    smallDamageFactor: 0.25,
    damageMin: 299,
    damageMax: 400,
    damageType: "siege",
    aoe: 320,
    cooldown: 15,
    notes: "war3map.w3u h001 ua1f/ua1h/ua1q — WC3 radii, not diameters",
    rawDescription:
      "Fires artillery grenades at the enemy base. Deals 300-400 siege damage on impact. Not very accurate, but devastating if it hits. Deals major splash damage.",
  });
  assert.deepEqual(
    [
      artillery.tower.fullRadius,
      artillery.tower.halfRadius,
      artillery.tower.quarterRadius,
    ],
    [60, 150, 320],
  );
});

test("legacy non-CFDE ids are absent", () => {
  const allIds = new Set([
    ...human.buildings.map((item) => item.id),
    ...human.upgrades.map((item) => item.id),
    ...human.units.map((item) => item.id),
  ]);
  for (const id of [
    "knight",
    "flying_machine",
    "horn_bearer",
    "siege_engine",
    "defenders_hall",
    "footmen_barracks",
    "artillery_foundry",
  ]) {
    assert.equal(allIds.has(id), false, id);
  }
});

test("Marksman is air-only and ability values remain data-driven", () => {
  const marksman = byId(human.units, "marksman");
  assert.equal(marksman.canAttackAir, true);
  assert.equal(marksman.canAttackGround, false);
  assert.deepEqual(marksman.attacks, [
    {
      id: "long_range_air",
      priority: 1,
      target: "air",
      attackType: "pierce",
      range: 800,
      damageMin: 42,
      damageMax: 95,
      averageDamage: 68.5,
      dps: 69,
      cooldown: 1,
    },
    {
      id: "short_range_air",
      priority: 2,
      target: "air",
      attackType: "pierce",
      range: 500,
      damage: 28,
      damageMin: 28,
      damageMax: 28,
      averageDamage: 28,
      dps: 28,
      cooldown: 1,
      approximationId: "marksmanAttackProfiles",
    },
  ]);
  assert.deepEqual(ability(marksman, "air_critical_strike"), {
    id: "air_critical_strike",
    name: "Air Critical Strike",
    type: "passive",
    target: "air",
    recipient: "air_attack_target",
    radius: null,
    chance: 0.4,
    damageMultiplier: 3,
    rawDescription:
      "40% chance on each attack to hit air units for 3 times of the normal damage",
  });

  assert.deepEqual(ability(byId(human.units, "warlock"), "chamber"), {
    id: "chamber",
    name: "Chamber",
    type: "active",
    target: "area_around_caster",
    recipient: "enemy_units_in_area",
    radius: 370,
    damage: 270,
    damageType: "spells",
    aoe: 370,
    cooldown: 12,
    manaCost: 35,
    retreatsDuringCooldown: true,
    rawDescription:
      "Deals 270 spell damage to enemies in a 370 AoE around the caster. After casting the warlock will retreat for the duration of the cooldown.",
  });

  assert.deepEqual(ability(byId(human.buildings, "heroic_shrine"), "call_to_arms"), {
    id: "call_to_arms",
    name: "Call to Arms",
    type: "aura",
    trigger: "allied_structure_trains_unit",
    target: "allied_production_structures",
    recipient: "shrine_owner",
    radius: null,
    extraSpawnChance: 0.16,
    excludesLegendary: true,
    maxAdditionalStacks: 1,
    rawDescription:
      "Whenever an allied structure trains a unit, there is a 16% chance that an additional unit of this type will be instantly trained, fighting for the Shrine owner. Cannot train legendary units. This aura stacks once.",
    approximation:
      "Spawn-trigger aura (not a combat stat buff) — handled on train completion, not via calculateAuraBonuses. Stacks once = maxAdditionalStacks.",
  });
});

test("every roster entry uses array upgrade links with exact source ids", () => {
  const allEntries = [...human.buildings, ...human.upgrades, ...human.units];
  for (const entry of allEntries) {
    assert.ok(Array.isArray(entry.upgradeToIds), `${entry.id}.upgradeToIds`);
    assert.match(entry.sourceId, /^[A-Za-z0-9]+$/, `${entry.id}.sourceId`);
  }

  assert.deepEqual(
    Object.fromEntries(human.upgrades.map(({ id, sourceId }) => [id, sourceId])),
    {
      stronghold: "h039",
      church: "h038",
      holy_altar: "h072",
      gunners_hall: "h05D",
      marksmens_encampment: "h0A1",
      tiny_watch_tower: "h081",
      tiny_multishot_tower: "h082",
    },
  );
  assert.deepEqual(
    Object.fromEntries(human.units.map(({ id, sourceId, upgradeToIds }) => [
      id,
      { sourceId, upgradeToIds },
    ])),
    {
      footman: { sourceId: "hfoo", upgradeToIds: ["defender"] },
      defender: { sourceId: "h03A", upgradeToIds: [] },
      sniper: { sourceId: "hrif", upgradeToIds: ["heavy_gunner", "marksman"] },
      heavy_gunner: { sourceId: "h0A2", upgradeToIds: [] },
      marksman: { sourceId: "h05C", upgradeToIds: [] },
      mortar: { sourceId: "hmtm", upgradeToIds: [] },
      gryphon_rider: { sourceId: "h016", upgradeToIds: [] },
      crusader: { sourceId: "h03B", upgradeToIds: ["paladin"] },
      paladin: { sourceId: "h03C", upgradeToIds: ["holy_warrior"] },
      holy_warrior: { sourceId: "h074", upgradeToIds: [] },
      warlock: { sourceId: "n005", upgradeToIds: [] },
    },
  );
});

test("support abilities expose tooltip target, recipient, and radius semantics", () => {
  const crusaderBlessing = ability(byId(human.units, "crusader"), "blessing");
  assert.deepEqual(
    {
      target: crusaderBlessing.target,
      recipient: crusaderBlessing.recipient,
      radius: crusaderBlessing.radius,
    },
    {
      target: "single_allied_unit",
      recipient: "target",
      radius: null,
    },
  );

  const paladinBlessing = ability(byId(human.units, "paladin"), "blessing");
  assert.deepEqual(
    {
      target: paladinBlessing.target,
      recipient: paladinBlessing.recipient,
      radius: paladinBlessing.radius,
    },
    {
      target: "single_allied_unit",
      recipient: "target",
      radius: null,
    },
  );

  const prayer = ability(byId(human.units, "holy_warrior"), "prayer");
  assert.deepEqual(
    {
      target: prayer.target,
      recipient: prayer.recipient,
      radius: prayer.radius,
      resurrectionTarget: prayer.resurrectionTarget,
    },
    {
      target: "area_around_caster",
      recipient: "caster_and_nearby_allied_units",
      radius: null,
      resurrectionTarget: "nearby_allied_non_legendary_units",
    },
  );

  const armorAura = ability(byId(human.units, "paladin"), "armor_aura");
  assert.deepEqual(
    {
      target: armorAura.target,
      recipient: armorAura.recipient,
      radius: armorAura.radius,
    },
    {
      target: "area_around_caster",
      recipient: "allied_units_in_area",
      radius: 400,
    },
  );

  const holyPower = ability(byId(human.buildings, "gjallarhorn"), "holy_power");
  assert.deepEqual(
    {
      target: holyPower.target,
      recipient: holyPower.recipient,
      radius: holyPower.radius,
    },
    {
      target: "area_around_building",
      recipient: "friendly_units_in_area",
      radius: null,
    },
  );
});

test("Blessing duration and Holy Warrior Cleave radius match CFDE map-extract data omitted from tooltips", () => {
  // cfde-map-extract.json abilitiesById A03M (Crusader) / A03I (Paladin) —
  // both Inner-Fire-based Blessing buffs carry adur=10; the CFDE tooltip
  // only documents the +100 permanent HP on Paladin's version, not the
  // temporary armor/regen buff's duration.
  const crusaderBlessing = ability(byId(human.units, "crusader"), "blessing");
  const paladinBlessing = ability(byId(human.units, "paladin"), "blessing");
  assert.equal(crusaderBlessing.duration, 10);
  assert.equal(paladinBlessing.duration, 10);

  // cfde-map-extract.json abilitiesById A0AD (Holy Warrior's ACce Cleave)
  // carries aare=225 and nca1=0.4, matching the already-modeled 40% damage
  // fraction; the CFDE tooltip omits the AoE radius entirely.
  const holyWarriorCleave = ability(
    byId(human.units, "holy_warrior"),
    "cleaving_attack",
  );
  assert.equal(holyWarriorCleave.radius, 225);
  assert.equal(holyWarriorCleave.damageFraction, 0.4);
});

test("every ability explicitly declares target, recipient, and radius semantics", () => {
  const owners = [...human.buildings, ...human.upgrades, ...human.units];
  for (const owner of owners) {
    for (const item of owner.abilities) {
      for (const field of ["target", "recipient", "radius"]) {
        assert.ok(
          Object.hasOwn(item, field),
          `${owner.id}.${item.id}.${field}`,
        );
      }
    }
  }
});

test("unit HP, mana, and combat fields preserve known API values", () => {
  const footman = byId(human.units, "footman");
  assert.deepEqual(
    {
      sourceId: footman.sourceId,
      hp: footman.hp,
      mana: footman.mana,
      armor: footman.armor,
      sourceArmorType: footman.sourceArmorType,
      damageBase: footman.damageBase,
      damageMin: footman.damageMin,
      range: footman.range,
      moveSpeed: footman.moveSpeed,
    },
    {
      sourceId: "hfoo",
      hp: 250,
      mana: null,
      armor: 4,
      sourceArmorType: "large",
      damageBase: 24,
      damageMin: 24,
      range: 90,
      moveSpeed: 270,
    },
  );

  const holyWarrior = byId(human.units, "holy_warrior");
  assert.deepEqual(
    [
      holyWarrior.hp,
      holyWarrior.mana,
      holyWarrior.armor,
      holyWarrior.damageMin,
      holyWarrior.damageMax,
      holyWarrior.attackCooldown,
    ],
    [1400, 200, 12, 119, 150, 1.55],
  );
});

test("uncertain runtime values are explicit assumptions", () => {
  assert.deepEqual(human.assumptions.manaRegen, {
    unit: "mana_per_second",
    formula: "primaryManaCost / (primaryCooldown * 1.25)",
    noCostRule: "0 mana/second when automatic casts have no mana cost",
    approx: true,
    reason: "The CFDE metadata API exposes mana pools, spell costs, and cooldowns, but not mana regeneration.",
  });
  assert.equal(human.economy.startGold, 250);
  assert.equal(human.economy.startLumber, 125);
  assert.equal(human.economy.income.interval, 10);
  assert.equal(human.economy.income.taxBracket, 25);
  assert.equal(human.economy.income.rates.normal, 0.02);
  assert.equal(human.economy.income.rates.tower, 0.008);
  assert.equal(
    human.economy.income.sourceUrl,
    "https://castlefight.cfd/guides/income",
  );
  assert.equal(human.economy.approximation.approx, false);
  assert.equal(human.assumptions.corpseLifetime.value, 25);
  assert.equal(human.assumptions.corpseLifetime.unit, "seconds");
  assert.equal(human.assumptions.corpseLifetime.approx, false);
  assert.equal(human.assumptions.activeSkills.blessingDuration, 30);
  assert.equal(human.assumptions.activeSkills.prayerRadius, 400);
  assert.deepEqual(
    Object.keys(human.assumptions).sort(),
    [
      "activeSkills",
      "chainLightningBounceRange",
      "corpseLifetime",
      "derivedAttackCooldown",
      "derivedDamageFromDps",
      "manaRegen",
      "marksmanAttackProfiles",
      "tinyTowerProjectileDamage",
    ],
  );
  for (const [name, metadata] of Object.entries(human.assumptions)) {
    if (name === "corpseLifetime" || name === "chainLightningBounceRange") {
      assert.equal(metadata.approx, false, name);
      continue;
    }
    assert.equal(metadata.approx, true, name);
  }

  for (const unit of human.units) {
    for (const field of ["attackCooldownApproximationId", "damageApproximationId"]) {
      if (unit[field] == null) continue;
      assert.ok(human.assumptions[unit[field]], `${unit.id}.${field}`);
    }
  }
});

test("every mana-bearing definition has explicit per-entry regeneration", () => {
  const manaBearing = [
    ...human.buildings,
    ...human.upgrades,
    ...human.units,
  ].filter((entry) => Number(entry.mana) > 0);

  for (const entry of manaBearing) {
    assert.equal(
      Number.isFinite(entry.manaRegen),
      true,
      `${entry.id}.manaRegen must be explicit`,
    );
  }

  const expected = {
    crusader: 66 / (7 * 1.25),
    paladin: 66 / (7 * 1.25),
    holy_warrior: 0,
    warlock: 35 / (12 * 1.25),
  };
  for (const [id, value] of Object.entries(expected)) {
    assert.equal(byId(human.units, id).manaRegen, value, id);
  }
});
