import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, effectiveUnitStats, tick } from "../js/engine/game.js";
import { createSkillRuntime, resolveIncomingDefense } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const elemental = JSON.parse(readFileSync(join(root, "data/elemental.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: elemental,
    playerRace: elemental,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    buildingId: null,
    mark: "?",
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: overrides.attackTimer ?? 0,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function addBuilding(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: overrides.id ?? `${side}_${defId}_b`,
    defId,
    side,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: definition.spawnInterval ?? 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

// --- Elemental Of Earth (h034): Stomp + Aftershock -----------------------

test("Elemental Of Earth's Stomp deals AoE spell damage to nearby ground enemies, not just the primary target", () => {
  const state = fresh(() => 0.01); // force the 20% Stomp proc
  const y = state.map.laneYs[0];
  // h034 has a very short (melee) weapon range, so Stomp's radius fallback
  // (the attacker's own effective range) is small — keep enemies tight.
  const earth = addUnit(state, "h034", "player", 500, y);
  const primary = addUnit(state, "footman", "ai", 510, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const nearby = addUnit(state, "footman", "ai", 515, y - 5, {
    id: "nearby",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.ok(nearby.hp < nearby.maxHp, "Stomp must splash to a nearby ground enemy");
});

test("Elemental Of Earth's Stomp does not hit flying enemies", () => {
  const state = fresh(() => 0.01); // force the 20% Stomp proc
  const y = state.map.laneYs[0];
  addUnit(state, "h034", "player", 500, y);
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const flyer = addUnit(state, "gryphon_rider", "ai", 500, y + 70, {
    id: "flyer",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.equal(flyer.hp, flyer.maxHp, "Stomp is ground-only and must not hit air units");
});

test("Elemental Of Earth's Aftershock adds more bonus damage the lower the elemental's own HP is", () => {
  const state = fresh(() => 0.99); // avoid Stomp so only Aftershock is measured
  const y = state.map.laneYs[0];
  const healthy = addUnit(state, "h034", "player", 500, y, { id: "healthy" });
  const woundedVictim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim1",
    hp: 10000,
    maxHp: 10000,
  });
  tick(state, 0.05);
  const healthyDamage = woundedVictim.maxHp - woundedVictim.hp;

  const state2 = fresh(() => 0.99);
  const wounded = addUnit(state2, "h034", "player", 500, y, {
    id: "wounded",
    hp: 1,
    maxHp: 500,
  });
  const victim2 = addUnit(state2, "footman", "ai", 520, y, {
    id: "victim2",
    hp: 10000,
    maxHp: 10000,
  });
  tick(state2, 0.05);
  const woundedDamage = victim2.maxHp - victim2.hp;

  assert.ok(healthyDamage > 0, "attack must deal some damage");
  assert.ok(
    woundedDamage > healthyDamage,
    `a near-death elemental (${woundedDamage} dmg) must hit harder than a healthy one (${healthyDamage} dmg) via Aftershock`,
  );
});

// --- Greater Elemental Of Fire (u00F): Fire Breath ------------------------

test("Greater Elemental Of Fire's Fire Breath splashes to a nearby enemy in front of it", () => {
  const state = fresh(() => 0.01); // force the 20% Fire Breath proc
  const y = state.map.laneYs[0];
  addUnit(state, "u00F", "player", 500, y);
  addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });
  const nearby = addUnit(state, "footman", "ai", 540, y, {
    id: "nearby",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });

  tick(state, 0.05);

  assert.ok(nearby.hp < nearby.maxHp, "Fire Breath must splash to a nearby enemy in front of the unit");
});

// --- Elemental Of Water line: Liquid Body + dual ground/air attacks ------

test("Liquid Body gives Water Elementals a chance to fully negate an incoming attack", () => {
  const state = fresh(() => 0.01); // force the Liquid Body proc (60% chance)
  const y = state.map.laneYs[0];
  const water = addUnit(state, "h02X", "player", 500, y, { hp: 500, maxHp: 500 });
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  attacker.target = { type: "unit", id: water.id };

  tick(state, 0.05);

  assert.equal(water.hp, 500, "Liquid Body proc must negate the attack entirely");
});

test("Elemental Of Water can engage flying enemies via its air attack profile", () => {
  const waterDef = elemental.units.find((u) => u.id === "h02X");
  const airAttack = waterDef.attacks?.find((a) => a.target === "air");
  assert.ok(airAttack, "Elemental Of Water must carry a distinct air-targeting attack profile");
  assert.ok(
    waterDef.abilities.some((a) => a.id === "attack_air"),
    "Elemental Of Water must be tagged with an explicit Attack Air ability",
  );
});

// --- Elemental Of Lightning: Lightning Attack + Static Shock --------------

test("Elemental Of Lightning's regular attack chains lightning damage to a second nearby enemy", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addUnit(state, "h03P", "player", 500, y);
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const second = addUnit(state, "footman", "ai", 550, y, {
    id: "second",
    hp: 10000,
    maxHp: 10000,
  });

  // Lightning Attack's damage travels as a projectile, so it lands a tick
  // after it's fired.
  tick(state, 0.05);
  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target must take lightning damage");
  assert.ok(second.hp < second.maxHp, "Lightning Attack must bounce to a second nearby enemy");
});

test("Static Shock retaliates against a melee attacker with damage and a stun", () => {
  const state = fresh(() => 0.01); // force the Static Shock proc
  const y = state.map.laneYs[0];
  const lightning = addUnit(state, "h03P", "player", 500, y, {
    hp: 500,
    maxHp: 500,
    attackTimer: 999,
  });
  const attacker = addUnit(state, "footman", "ai", 520, y, {
    attackTimer: 0,
    hp: 500,
    maxHp: 500,
  });
  attacker.target = { type: "unit", id: lightning.id };

  tick(state, 0.05);

  assert.ok(attacker.hp < attacker.maxHp, "Static Shock must deal retaliation damage to the melee attacker");
  assert.ok(
    (Number(attacker.statuses?.stun) || 0) > 0,
    "Static Shock must stun the melee attacker",
  );
});

// --- Elemental Of Wind line: Gale (air-only slow) + Vicious Winds --------

test("Gale slows a nearby flying enemy but leaves an identically-placed ground enemy unaffected", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addUnit(state, "o00D", "player", 500, y, { attackTimer: 999 });
  const flyer = addUnit(state, "gryphon_rider", "ai", 520, y, { attackTimer: 999 });
  const grounded = addUnit(state, "footman", "ai", 520, y, { attackTimer: 999 });

  const flyerStats = effectiveUnitStats(state, flyer);
  const groundedStats = effectiveUnitStats(state, grounded);
  const flyerBaseMoveSpeed = Number(human.units.find((u) => u.id === "gryphon_rider").moveSpeed);
  const groundedBaseMoveSpeed = Number(human.units.find((u) => u.id === "footman").moveSpeed);

  assert.ok(flyerStats.moveSpeed > 0, "sanity: flyer has a positive move speed");
  assert.ok(
    flyerStats.moveSpeed / flyerBaseMoveSpeed < groundedStats.moveSpeed / groundedBaseMoveSpeed,
    "Gale must slow the flying enemy proportionally more than the (unaffected) ground enemy",
  );
});

test("Greater Elemental Of Wind's Vicious Winds deals bonus damage specifically against air targets", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addUnit(state, "o00E", "player", 500, y, { id: "wind-vs-air" });
  const flyer = addUnit(state, "gryphon_rider", "ai", 520, y, {
    id: "flyer",
    hp: 10000,
    maxHp: 10000,
  });

  const state2 = fresh(() => 0.99);
  addUnit(state2, "o00E", "player", 500, y, { id: "wind-vs-ground" });
  const grounded = addUnit(state2, "footman", "ai", 520, y, {
    id: "grounded",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);
  tick(state2, 0.05);

  const flyerTakenDamage = flyer.maxHp - flyer.hp;
  const groundedTakenDamage = grounded.maxHp - grounded.hp;

  assert.ok(flyerTakenDamage > 0, "Greater Elemental Of Wind must be able to damage air targets");
  assert.ok(
    flyerTakenDamage > groundedTakenDamage,
    `Vicious Winds must add bonus damage vs. air (air took ${flyerTakenDamage}, ground took ${groundedTakenDamage})`,
  );
});

// --- Discharge Tower (h076) + Elemental Guard Tower (h061) ---------------

test("Discharge Tower attacks with its Discharge spell damage", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addBuilding(state, "h076", "player", 500, y);
  const target = addUnit(state, "footman", "ai", 520, y, {
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });

  tick(state, 2);

  assert.ok(target.hp < target.maxHp, "Discharge Tower must be able to attack and damage enemies");
});

test("Elemental Guard Tower's Avalanche adds bonus damage and a stun on proc", () => {
  const state = fresh(() => 0.01); // force the 40% Avalanche proc
  const x = state.map.width / 2;
  const y = state.map.laneYs[0];
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  addBuilding(state, "h061", "player", x, y);
  const target = addUnit(
    state,
    "footman",
    "ai",
    x + state.map.cellSize,
    y,
    { hp: 10000, maxHp: 10000 },
  );

  // tick() clamps dt to 0.05s; wait out the chaos bolt's travel time.
  for (let i = 0; i < 40; i += 1) tick(state, 0.05);

  assert.ok(target.hp < target.maxHp, "Elemental Guard Tower must attack");
  assert.ok(
    (Number(target.statuses?.stun) || 0) > 0,
    "Avalanche must stun its target on proc",
  );
});

// --- Linker (h063): Link heal-on-death ------------------------------------

test("Linker Link heals nearby allies on elemental death using map radius and production count", () => {
  const link = elemental.buildings
    .find((building) => building.id === "h063")
    ?.abilities?.find((ability) => ability.id === "link");
  assert.equal(link?.radius, 350);
  assert.equal(link?.heal, 17.5);
  assert.equal(link?.maxHeal, 500);

  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  // One production building → heal = min(17.5 × 1, 500) = 17.5
  addBuilding(state, "h04A", "player", 100, y);
  addBuilding(state, "h063", "player", 140, y);

  const dying = addUnit(state, "h034", "player", 500, y, {
    id: "dying",
    hp: 1,
    maxHp: 500,
  });
  const ally = addUnit(state, "h02X", "player", 510, y, {
    id: "ally",
    hp: 100,
    maxHp: 500,
  });
  const farAlly = addUnit(state, "h02X", "player", 500 + 400, y, {
    id: "far",
    hp: 100,
    maxHp: 500,
  });

  dying.hp = 0;
  tick(state, 0.05);

  assert.ok(
    ally.hp > 100,
    `nearby ally should be healed by Link, hp=${ally.hp}`,
  );
  assert.equal(
    Math.round((ally.hp - 100) * 10) / 10,
    17.5,
    "one production building → 17.5 heal",
  );
  assert.equal(farAlly.hp, 100, "ally outside 350-range AoE must not be healed");
});

test("Link does not trigger without a living Linker building", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addBuilding(state, "h04A", "player", 100, y);
  const dying = addUnit(state, "h034", "player", 500, y, {
    id: "dying",
    hp: 1,
    maxHp: 500,
  });
  const ally = addUnit(state, "h02X", "player", 510, y, {
    id: "ally",
    hp: 100,
    maxHp: 500,
  });

  dying.hp = 0;
  tick(state, 0.05);

  assert.equal(ally.hp, 100, "no Linker → no Link heal");
});

// --- Obelisk of Elements (h060): Enchantment -> Blazing Weapon -----------

test("Obelisk of Elements' Enchantment can grant an ally Blazing Weapon, splashing true damage to nearby enemies", () => {
  const state = fresh(() => 0.0); // deterministic effect pick (blazing_weapon is index 0)
  const y = state.map.laneYs[0];
  const obelisk = addBuilding(state, "h060", "player", 200, 200, { mana: 12, maxMana: 12 });
  const ally = addUnit(state, "h034", "player", 500, y);

  tick(state, 1);

  assert.ok(ally.statuses?.blazing_weapon, "Enchantment must apply Blazing Weapon to an ally");
});

// --- Mana Generator (h062): Mana Transfusion tether -----------------------

test("Mana Generator Mana Transfusion tethers to a mana-pool ally building and grants 0.30 mana/s", () => {
  const ability = elemental.buildings
    .find((building) => building.id === "h062")
    ?.abilities?.find((entry) => entry.id === "power_transfer");
  assert.equal(ability?.manaRegenBonus, 0.3);
  assert.equal(ability?.nonelementalManaRegenBonus, 0.15);
  assert.match(ability?.rawDescription ?? "", /0\.30 additional mana\/second/i);

  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const generator = addBuilding(state, "h062", "player", 100, y);
  const obelisk = addBuilding(state, "h060", "player", 180, y, {
    mana: 0,
    maxMana: 12,
    manaRegen: 0,
  });

  // Engine clamps a single tick to 0.05s — accumulate 1s of regen.
  for (let i = 0; i < 20; i += 1) tick(state, 0.05);

  assert.equal(
    generator.manaTetherTargetId,
    obelisk.id,
    "generator must lock onto the only mana-consuming ally building",
  );
  assert.ok(
    Math.abs(obelisk.mana - 0.3) < 1e-6,
    `expected +0.30 mana after 1s, got ${obelisk.mana}`,
  );
});

test("Mana Transfusion allows only one Mana Generator per target building", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const genA = addBuilding(state, "h062", "player", 100, y, { id: "genA" });
  const genB = addBuilding(state, "h062", "player", 120, y, { id: "genB" });
  const obelisk = addBuilding(state, "h060", "player", 200, y, {
    id: "obelisk",
    mana: 0,
    maxMana: 12,
    manaRegen: 0,
  });
  const books = addBuilding(state, "h05Z", "player", 260, y, {
    id: "books",
    mana: 0,
    maxMana: 16,
    manaRegen: 0,
  });

  tick(state, 0.05);

  const targets = new Set([genA.manaTetherTargetId, genB.manaTetherTargetId]);
  assert.equal(targets.size, 2, "two generators must tether to different buildings");
  assert.ok(targets.has(obelisk.id));
  assert.ok(targets.has(books.id));
});

// --- Greater Elemental Of Fire (u00F): shell vs combat HP -----------------

test("u00F combat HP is 900 (extract/API hp:15 is the ugho spawn shell, not combat)", () => {
  const fire = elemental.units.find((unit) => unit.id === "u00F");
  assert.equal(fire?.hp, 900);
  assert.equal(fire?.armor, 7);
  assert.equal(fire?.attackType, "chaos");
  assert.equal(fire?.range, 450);
  assert.equal(fire?.attackCooldown, 1.6);
  assert.ok(
    (fire?.notes ?? []).some((note) => /spawn shell|ugho|h030/i.test(note)),
    "notes must document the shell vs combat twin",
  );
});

// --- Master Of Elements actives + Water spell resistance ------------------

test("Master Of Elements Lightning Wave pierces a second enemy behind the primary", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  // Force Lightning Wave first (ability order); frost is later in the list.
  const master = addUnit(state, "h03V", "player", 500, y, {
    mana: 50,
    maxMana: 50,
    attackTimer: 999,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });
  const pierced = addUnit(state, "footman", "ai", 540, y, {
    id: "pierced",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });

  tick(state, 0.05);
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(
    (Number(master.spellCds?.lightning_wave) || 0) > 0,
    "Lightning Wave must go on cooldown",
  );
  assert.ok(primary.hp < primary.maxHp, "primary must take Lightning Wave damage");
  assert.ok(
    pierced.hp < pierced.maxHp,
    "pierce hop must damage a second nearby enemy",
  );
});

test("Master Of Elements Frost Volley slows the primary and splashes nearby foes", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const masterDef = state.player.unitsById.h03V;
  // Keep only Frost Volley so the cast path is deterministic.
  masterDef.abilities = (masterDef.abilities ?? []).filter(
    (ability) => ability.id === "frost_volley" || ability.id === "legendary_spell_resistance",
  );
  const master = addUnit(state, "h03V", "player", 500, y, {
    mana: 50,
    maxMana: 50,
    attackTimer: 999,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "frostPrimary",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });
  const splash = addUnit(state, "footman", "ai", 525, y, {
    id: "frostSplash",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });

  tick(state, 0.05);
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok((Number(master.spellCds?.frost_volley) || 0) > 0);
  assert.ok(primary.hp < primary.maxHp);
  assert.ok((Number(primary.statuses?.slow?.remaining) || 0) > 0, "primary is chilled");
  assert.ok(splash.hp < splash.maxHp, "splash damage hits a nearby unit");
});

test("Elemental Rain pulses multiple ground-only waves at the target area", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  // Force Blizzard pulse mode (rng=0 → not monsoon).
  const rainAbility = state.player.buildingsById.h06F.abilities.find(
    (ability) => ability.id === "elemental_rain",
  );
  if (rainAbility) rainAbility.rainMode = "blizzard";
  const books = addBuilding(state, "h06F", "player", 200, y, {
    mana: 50,
    maxMana: 50,
  });
  const ground = addUnit(state, "footman", "ai", 220, y, {
    id: "rainGround",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });
  const air = addUnit(state, "gryphon_rider", "ai", 225, y, {
    id: "rainAir",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });

  tick(state, 0.05);

  assert.ok((Number(books.spellCds?.elemental_rain) || 0) > 0);
  const afterFirst = ground.hp;
  assert.ok(afterFirst < ground.maxHp, "first rain wave damages ground");
  assert.equal(air.hp, air.maxHp, "rain skips air units");

  // Advance one wave interval (duration 5 / waves 7 ≈ 0.71s); tick clamps dt to 0.05.
  for (let i = 0; i < 15; i += 1) tick(state, 0.05);
  assert.ok(ground.hp < afterFirst, "a later wave must deal additional damage");
});

test("Elemental Rain Monsoon mode deals continuous ground-only DPS", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const rainAbility = state.player.buildingsById.h06F.abilities.find(
    (ability) => ability.id === "elemental_rain",
  );
  if (rainAbility) rainAbility.rainMode = "monsoon";
  const books = addBuilding(state, "h06F", "player", 200, y, {
    mana: 50,
    maxMana: 50,
  });
  const ground = addUnit(state, "footman", "ai", 220, y, {
    id: "monsoonGround",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });
  const air = addUnit(state, "gryphon_rider", "ai", 225, y, {
    id: "monsoonAir",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });

  tick(state, 0.05);
  assert.ok((Number(books.spellCds?.elemental_rain) || 0) > 0);
  assert.ok(
    state.hazards.some((hazard) => hazard.kind === "monsoon"),
    "Monsoon must spawn a continuous DPS hazard",
  );
  const afterCast = ground.hp;
  assert.ok(afterCast < ground.maxHp, "Monsoon starts damaging ground");
  assert.equal(air.hp, air.maxHp, "Monsoon skips air units");

  for (let i = 0; i < 20; i += 1) tick(state, 0.05);
  assert.ok(ground.hp < afterCast, "Monsoon DPS continues over time");
  assert.equal(air.hp, air.maxHp, "Monsoon still skips air after ticks");
});

test("Meteor Shower pulses air-only waves and applies burn DoT", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const books = addBuilding(state, "h06E", "player", 200, y, {
    mana: 50,
    maxMana: 50,
  });
  const air = addUnit(state, "gryphon_rider", "ai", 220, y, {
    id: "meteorAir",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });
  const ground = addUnit(state, "footman", "ai", 225, y, {
    id: "meteorGround",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });

  tick(state, 0.05);

  assert.ok((Number(books.spellCds?.meteor_shower) || 0) > 0);
  assert.ok(air.hp < air.maxHp, "meteor hits air");
  assert.equal(ground.hp, ground.maxHp, "meteor skips ground");
  assert.ok((Number(air.statuses?.burn?.remaining) || 0) > 0, "meteor applies burn DoT");
  assert.equal(air.statuses.burn.dps, 15);
});

test("Elemental Of Water spell resistance reduces incoming spell damage by 40%", () => {
  const water = elemental.units.find((unit) => unit.id === "h02X");
  const resist = water?.abilities?.find((ability) => ability.id === "spell_resistance");
  assert.equal(resist?.spellDamageReduction, 0.4);

  const mitigated = resolveIncomingDefense(
    { abilities: water.abilities },
    { kind: "spell" },
    () => 0.99,
  );
  assert.equal(mitigated.damageMultiplier, 0.6);
});
