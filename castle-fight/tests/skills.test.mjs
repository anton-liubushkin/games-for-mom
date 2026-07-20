import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACTIVE_CAST_WINDUP_MAX,
  applyCombatModifiers,
  calculateAuraBonuses,
  canCastActiveAbility,
  commitActiveAbilityCast,
  createSkillRuntime,
  regenerateMana,
  tickCooldowns,
  tickSkillRuntime,
  tickStatuses,
} from "../js/engine/skills.js";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import {
  activeSpellCooldownBars,
  manaBarRatio,
  stunIndicatorVisible,
} from "../js/render.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const pandaren = JSON.parse(
  readFileSync(join(root, "data/pandaren_empire.json"), "utf8"),
);
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);
const unitsById = Object.fromEntries(human.units.map((unit) => [unit.id, unit]));
const pandarenUnitsById = Object.fromEntries(
  pandaren.units.map((unit) => [unit.id, unit]),
);
const chaosUnitsById = Object.fromEntries(
  chaos.units.map((unit) => [unit.id, unit]),
);

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
  });
}

test("skill runtime initializes mana, cooldowns, and statuses from data", () => {
  const runtime = createSkillRuntime(unitsById.paladin);

  assert.deepEqual(runtime, {
    mana: 300,
    maxMana: 300,
    manaRegen: 66 / (7 * 1.25),
    spellCds: {
      resurrection: 0,
      blessing: 0,
    },
    castWindups: {},
    statuses: {},
  });

  const sourceStatuses = { stun: 2 };
  const withStatus = createSkillRuntime({
    mana: null,
    statuses: sourceStatuses,
    abilities: [],
  });
  assert.deepEqual(withStatus.statuses, { stun: 2 });
  assert.notEqual(withStatus.statuses, sourceStatuses);

  const noRegen = createSkillRuntime(
    { mana: 10, abilities: [] },
    { defaultManaRegen: 99 },
  );
  assert.equal(noRegen.manaRegen, 0);
});

test("skill runtime applies initialManaFraction to starting mana", () => {
  const runtime = createSkillRuntime(unitsById.paladin, {
    initialManaFraction: 0.4,
  });
  assert.equal(runtime.maxMana, 300);
  assert.equal(runtime.mana, 120);
});

test("active cast windup delays the first ready cast by rng×0..5s", () => {
  const caster = {
    hp: 100,
    mana: 100,
    spellCds: {},
    statuses: {},
  };
  const ability = { id: "blessing", type: "active", manaCost: 10, cooldown: 5 };

  assert.equal(ACTIVE_CAST_WINDUP_MAX, 5);
  assert.equal(
    canCastActiveAbility(caster, ability, true, { rng: () => 0.5 }),
    false,
    "first ready frame only arms the windup",
  );
  assert.equal(caster.castWindups.blessing, 2.5);

  assert.equal(
    canCastActiveAbility(caster, ability, true, { rng: () => 0.5 }),
    false,
    "still winding up",
  );

  const ticked = tickSkillRuntime(
    {
      mana: caster.mana,
      maxMana: 100,
      manaRegen: 0,
      spellCds: caster.spellCds,
      castWindups: caster.castWindups,
      statuses: caster.statuses,
    },
    2.5,
  );
  caster.castWindups = ticked.castWindups;
  assert.equal(caster.castWindups.blessing, 0);

  assert.equal(canCastActiveAbility(caster, ability, true, { rng: () => 0.5 }), true);
  commitActiveAbilityCast(caster, ability);
  assert.equal(caster.castWindups.blessing, undefined);
  assert.equal(caster.mana, 90);
  assert.equal(caster.spellCds.blessing, 5);
});

test("zero windup roll allows cast on the arming frame", () => {
  const caster = { hp: 100, mana: 100, spellCds: {}, statuses: {} };
  const ability = { id: "blessing", type: "active", manaCost: 10, cooldown: 1 };
  assert.equal(
    canCastActiveAbility(caster, ability, true, { rng: () => 0, windupMax: 5 }),
    true,
  );
});

test("cast windup survives brief target loss without re-rolling", () => {
  const caster = {
    hp: 100,
    mana: 100,
    spellCds: {},
    statuses: {},
  };
  const ability = { id: "purge", type: "active", manaCost: 50, cooldown: 10 };

  assert.equal(
    canCastActiveAbility(caster, ability, true, { rng: () => 0.8, windupMax: 5 }),
    false,
  );
  assert.equal(caster.castWindups.purge, 4);

  // Combat flicker: target leaves range for a frame — must NOT wipe the think delay.
  assert.equal(
    canCastActiveAbility(caster, ability, false, { rng: () => 0.1, windupMax: 5 }),
    false,
  );
  assert.equal(caster.castWindups.purge, 4, "windup kept across brief invalid target");

  const ticked = tickSkillRuntime(
    {
      mana: caster.mana,
      maxMana: 100,
      manaRegen: 0,
      spellCds: caster.spellCds,
      castWindups: caster.castWindups,
      statuses: caster.statuses,
    },
    4,
  );
  caster.castWindups = ticked.castWindups;

  assert.equal(
    canCastActiveAbility(caster, ability, true, { rng: () => 0.1, windupMax: 5 }),
    true,
    "original windup completes; no fresh re-roll",
  );
});

test("mana regeneration clamps to max without mutating inputs", () => {
  assert.equal(regenerateMana(8, 10, 3, 1), 10);
  assert.equal(regenerateMana(2, 10, 3, 0.5), 3.5);
  assert.equal(regenerateMana(0, 0, 3, 1), 0);
});

test("spell cooldowns tick once and clamp at zero", () => {
  const cooldowns = { blessing: 1, resurrection: 0.25 };
  const next = tickCooldowns(cooldowns, 0.5);

  assert.deepEqual(next, { blessing: 0.5, resurrection: 0 });
  assert.deepEqual(cooldowns, { blessing: 1, resurrection: 0.25 });
});

test("active statuses expire and stun is removed at zero", () => {
  const statuses = {
    stun: 0.25,
    blessing: { remaining: 1, armorBonus: 6 },
  };
  const next = tickStatuses(statuses, 0.25);

  assert.deepEqual(next, {
    blessing: { remaining: 0.75, armorBonus: 6 },
  });
  assert.equal(statuses.stun, 0.25);
});

test("combined skill tick regenerates mana and advances timers once", () => {
  const runtime = {
    mana: 0,
    maxMana: 10,
    manaRegen: 2,
    spellCds: { spell: 2 },
    statuses: { stun: 1 },
  };
  const next = tickSkillRuntime(runtime, 0.5);

  assert.deepEqual(next, {
    mana: 1,
    maxMana: 10,
    manaRegen: 2,
    spellCds: { spell: 1.5 },
    castWindups: {},
    statuses: { stun: 0.5 },
  });
  assert.equal(runtime.mana, 0);
});

test("CFDE armor aura radius is scaled by combat range", () => {
  // Armor Aura tip/object aare 400 is a true radius (not a damage-AoE diameter).
  const auraRadius = 400 * COMBAT_RANGE_SCALE;
  const paladin = {
    id: "paladin",
    defId: "paladin",
    side: "player",
    x: 0,
    y: 0,
    hp: 850,
  };
  const inside = {
    id: "inside",
    defId: "footman",
    side: "player",
    x: auraRadius - 1,
    y: 0,
    hp: 250,
  };
  const outside = {
    id: "outside",
    defId: "footman",
    side: "player",
    x: auraRadius + 1,
    y: 0,
    hp: 250,
  };
  const sources = [paladin, inside, outside];
  const definitionFor = (entity) => unitsById[entity.defId];

  assert.equal(
    calculateAuraBonuses(inside, sources, definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    3,
  );
  assert.equal(
    calculateAuraBonuses(outside, sources, definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    0,
  );
});

test("same-side living auras use strongest bonus without stacking", () => {
  const target = { id: "target", defId: "footman", side: "player", x: 40, y: 0, hp: 250 };
  const enemy = { id: "enemy", defId: "footman", side: "ai", x: 40, y: 0, hp: 250 };
  const sources = [
    { id: "p", defId: "paladin", side: "player", x: 0, y: 0, hp: 850 },
    { id: "h", defId: "holy_warrior", side: "player", x: 10, y: 0, hp: 1400 },
    { id: "dead", defId: "holy_warrior", side: "ai", x: 10, y: 0, hp: 0 },
  ];
  const definitionFor = (entity) => unitsById[entity.defId];

  assert.equal(
    calculateAuraBonuses(target, sources, definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    9,
  );
  assert.equal(
    calculateAuraBonuses(enemy, sources, definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    0,
  );
});

test("auras apply enemy debuffs and ally regen, mana, and melee lifesteal", () => {
  const enemy = { id: "enemy", defId: "melee", side: "ai", x: 20, y: 0, hp: 100 };
  const meleeAlly = {
    id: "melee-ally",
    defId: "melee",
    side: "player",
    x: 20,
    y: 0,
    hp: 100,
  };
  const rangedAlly = {
    id: "ranged-ally",
    defId: "ranged",
    side: "player",
    x: 20,
    y: 0,
    hp: 100,
  };
  const sources = [
    { id: "corrupt", defId: "corrupt", side: "player", x: 0, y: 0, hp: 100 },
    { id: "vampire", defId: "vampire", side: "player", x: 0, y: 0, hp: 100 },
  ];
  const definitions = {
    melee: { range: 90 },
    ranged: { range: 500 },
    corrupt: {
      abilities: [
        {
          type: "aura",
          target: "nearby_enemies",
          radius: 100,
          armorBonus: -4,
          damageBonus: -0.15,
        },
      ],
    },
    vampire: {
      abilities: [
        {
          type: "aura",
          target: "nearby_allies",
          radius: 100,
          healthRegenPerSecond: 15,
          manaRegenBonus: 0.5,
          lifestealFraction: 0.3,
          meleeOnly: true,
        },
      ],
    },
  };
  const definitionFor = (entity) => definitions[entity.defId];

  assert.deepEqual(calculateAuraBonuses(enemy, sources, definitionFor), {
    armorBonus: -4,
    damageBonus: -0.15,
    attackSpeedBonus: 0,
    healthRegenPerSecond: 0,
    lifestealFraction: 0,
    manaRegenBonus: 0,
    reflectFraction: 0,
    moveSpeedFactor: 1,
    spellDamageTakenBonus: 0,
  });
  assert.deepEqual(calculateAuraBonuses(meleeAlly, sources, definitionFor), {
    armorBonus: 0,
    damageBonus: 0,
    attackSpeedBonus: 0,
    healthRegenPerSecond: 15,
    lifestealFraction: 0.3,
    manaRegenBonus: 0.5,
    reflectFraction: 0,
    moveSpeedFactor: 1,
    spellDamageTakenBonus: 0,
  });
  assert.equal(
    calculateAuraBonuses(rangedAlly, sources, definitionFor).lifestealFraction,
    0,
  );
});

test("a building aura affects nearby unit regeneration, lifesteal, and mana", () => {
  const game = fresh();
  game.player.unitsById.aura_target = {
    id: "aura_target",
    hp: 100,
    mana: 10,
    manaRegen: 0,
    armor: 2,
    damage: 20,
    range: 90,
    moveSpeed: 270,
    abilities: [],
  };
  game.player.buildingsById.aura_source = {
    id: "aura_source",
    hp: 100,
    abilities: [
      {
        type: "aura",
        target: "nearby_allies",
        radius: 100 / COMBAT_RANGE_SCALE,
        healthRegenPerSecond: 15,
        lifestealFraction: 0.3,
        manaRegenBonus: 0.5,
      },
    ],
  };
  game.maxAuraRange = 100;
  const target = {
    id: "target",
    defId: "aura_target",
    side: "player",
    lane: "north",
    x: 20,
    y: 20,
    hp: 100,
    maxHp: 100,
    mana: 0,
    maxMana: 10,
    manaRegen: 0,
    spellCds: {},
    statuses: {},
    attackTimer: 1,
    pathPhase: "march",
    target: null,
  };
  game.player.buildings.push({
    id: "aura-building",
    defId: "aura_source",
    side: "player",
    x: 0,
    y: 20,
    hp: 100,
    maxHp: 100,
    mana: 0,
    maxMana: 0,
    manaRegen: 0,
    spellCds: {},
    statuses: {},
  });
  game.units.push(target);

  const stats = effectiveUnitStats(game, target);
  assert.equal(stats.healthRegenPerSecond, 15);
  assert.equal(stats.lifestealFraction, 0.3);
  assert.equal(stats.manaRegenBonus, 0.5);

  target.hp = 90;
  tick(game, 0.05);
  assert.equal(target.mana, 0.025);
  assert.equal(target.hp, 90.75);
});

test("Free Beer and Zen Field apply ally buff and enemy slow auras", () => {
  const definitions = {
    ...unitsById,
    ...chaosUnitsById,
    ...pandarenUnitsById,
  };
  const definitionFor = (entity) => definitions[entity.defId];
  const brewmaster = {
    defId: "n03O",
    side: "player",
    x: 0,
    y: 0,
    hp: 1,
  };
  const jadeElder = {
    defId: "n03M",
    side: "player",
    x: 0,
    y: 0,
    hp: 1,
  };
  const quillDemon = {
    defId: "z000",
    side: "player",
    x: 0,
    y: 0,
    hp: 1,
  };
  const ally = { defId: "footman", side: "player", x: 100, y: 0, hp: 1 };
  const enemy = { defId: "footman", side: "ai", x: 100, y: 0, hp: 1 };

  assert.equal(
    calculateAuraBonuses(ally, [brewmaster], definitionFor, 1).damageBonus,
    0.2,
  );
  assert.equal(
    calculateAuraBonuses(enemy, [jadeElder], definitionFor, 1)
      .attackSpeedBonus,
    -0.2,
  );
  assert.equal(
    calculateAuraBonuses(ally, [quillDemon], definitionFor, 1).reflectFraction,
    0.35,
  );
});

test("combat modifiers include active statuses and aura armor", () => {
  const stats = applyCombatModifiers(
    { armor: 4, damage: 20 },
    {
      prayer: {
        remaining: 2,
        armorBonus: 3,
        damageBonus: 0.2,
        attackSpeedBonus: 0.4,
      },
    },
    { armorBonus: 9, attackSpeedBonus: 0 },
  );

  assert.equal(stats.armor, 16);
  assert.equal(stats.damage, 24);
  assert.equal(stats.attackSpeedMultiplier, 1.4);
});

test("created buildings and spawned units receive skill runtime", () => {
  const game = fresh();
  const placed = tryPlaceBuilding(game, "player", "chapel", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  assert.deepEqual(
    {
      mana: placed.building.mana,
      maxMana: placed.building.maxMana,
      manaRegen: placed.building.manaRegen,
      spellCds: placed.building.spellCds,
      statuses: placed.building.statuses,
    },
    {
      mana: 0,
      maxMana: 0,
      manaRegen: 0,
      spellCds: {},
      statuses: {},
    },
  );

  placed.building.spawnTimer = 0;
  tick(game, 0.05);
  const crusader = game.units.find((unit) => unit.defId === "crusader");
  assert.ok(crusader);
  assert.equal(crusader.maxMana, 200);
  assert.ok(
    crusader.mana >= 0 && crusader.mana <= 200,
    "spawned casters start with randomized mana in [0, max]",
  );
  assert.equal(crusader.manaRegen, 66 / (7 * 1.25));
  assert.deepEqual(crusader.spellCds, { blessing: 0 });
  assert.deepEqual(crusader.castWindups, {});
  assert.deepEqual(crusader.statuses, {});
});

test("stunned units cannot move, acquire, or attack until stun expires", () => {
  const game = fresh();
  game.player.castleDefenders = [];
  game.ai.castleDefenders = [];
  const y = game.map.laneYs[0];
  const attacker = {
    id: "attacker",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 600,
    y,
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    ...createSkillRuntime(unitsById.footman),
    statuses: { stun: 0.1 },
  };
  const victim = {
    id: "victim",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 630,
    y,
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    ...createSkillRuntime(unitsById.footman),
    statuses: { stun: 99 },
  };
  game.units.push(attacker, victim);

  tick(game, 0.05);
  assert.equal(attacker.x, 600);
  assert.equal(attacker.target, null);
  assert.equal(victim.hp, 250);
  assert.ok(attacker.statuses.stun > 0);

  tick(game, 0.05);
  assert.equal(Object.hasOwn(attacker.statuses, "stun"), false);
  assert.equal(attacker.target?.id, "victim");
  assert.ok(victim.hp < 250);
});

test("simulation tick uses explicit data mana regeneration exactly once", () => {
  const game = fresh();
  const placed = tryPlaceBuilding(game, "player", "chapel", { col: 0, row: 0 });
  placed.building.mana = 0;
  placed.building.spellCds = { test: 2 };

  tick(game, 0.05);

  assert.equal(placed.building.mana, 0);
  assert.ok(Math.abs(placed.building.spellCds.test - 1.95) < 1e-9);
});

test("mana bar ratio is clamped and hidden for entities without mana", () => {
  assert.equal(manaBarRatio({ mana: 50, maxMana: 100 }), 0.5);
  assert.equal(manaBarRatio({ mana: 120, maxMana: 100 }), 1);
  assert.equal(manaBarRatio({ mana: 0, maxMana: 0 }), null);
});

test("active spell cooldown bars show only abilities currently cooling down", () => {
  const definition = {
    abilities: [
      { id: "raise_dead", type: "active", cooldown: 45 },
      { id: "blessing", type: "active", cooldown: 7 },
      { id: "passive_aura", type: "aura", cooldown: 0 },
      { id: "ready_spell", type: "active", cooldown: 10 },
    ],
  };
  const bars = activeSpellCooldownBars(
    { spellCds: { raise_dead: 22.5, blessing: 7, ready_spell: 0 } },
    definition,
  );
  assert.deepEqual(bars, [
    { id: "raise_dead", progress: 0.5 },
    { id: "blessing", progress: 0 },
  ]);
  assert.deepEqual(
    activeSpellCooldownBars({ spellCds: {} }, definition),
    [],
  );
});

test("stun indicator is visible only while stun remains active", () => {
  assert.equal(stunIndicatorVisible({ statuses: { stun: 0.5 } }), true);
  assert.equal(stunIndicatorVisible({ statuses: { stun: 0 } }), false);
  assert.equal(stunIndicatorVisible({ statuses: {} }), false);
});
