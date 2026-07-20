import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { damageAfterArmor } from "../js/engine/combat.js";
import { createGame, tick } from "../js/engine/game.js";
import {
  createSkillRuntime,
  demolishMultiplier,
  passiveDamageTakenMultiplier,
  reflectFraction,
  resolveOnHitAbilities,
} from "../js/engine/skills.js";
import { parseAbilitiesFromTooltip } from "../scripts/fetch-races.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function sequenceRng(values) {
  let calls = 0;
  return () => {
    const value = values[Math.min(calls, values.length - 1)] ?? 0.99;
    calls += 1;
    return value;
  };
}

function fresh(playerRace = human, rng = () => 0.99) {
  const state = createGame({
    human: playerRace,
    playerRace,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId] ?? state.unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    x,
    y,
    hp: overrides.hp ?? 2000,
    maxHp: overrides.hp ?? 2000,
    attackTimer: overrides.attackTimer ?? (side === "player" ? 0 : 999),
    target: overrides.target ?? null,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("parser extracts demolish, thornshell, lifesteal, carrion, backstab fields", () => {
  const demolish = parseAbilitiesFromTooltip(
    "|cff80FF00Demolish|r • This unit deals 150% damage against buildings",
  )[0];
  assert.equal(demolish.buildingDamageMultiplier, 1.5);

  const thorns = parseAbilitiesFromTooltip(
    "|cff80FF00Thornshell|r • Reflects 60% of the melee damage dealt to the Turtle back to the attacker. Also reduces all damage dealt to 80%",
  )[0];
  assert.equal(thorns.reflectFraction, 0.6);
  assert.equal(thorns.damageTakenMultiplier, 0.8);

  const vamp = parseAbilitiesFromTooltip(
    "|cff80FF00Vampire Attack|r • Regains 70% of its attack damage",
  )[0];
  assert.equal(vamp.lifestealFraction, 0.7);

  const carrion = parseAbilitiesFromTooltip(
    "|cff80FF00Carrion Swarm|r • Grants a 25% chance on each attack to release a carrion swarm that deals 70 damage to all enemies in a cone",
  )[0];
  assert.equal(carrion.chance, 0.25);
  assert.equal(carrion.aoeDamage, 70);
  assert.equal(carrion.area, "front");

  const backstab = parseAbilitiesFromTooltip(
    "|cff80FF00Backstab|r • A successful backstab deals +150 bonus damage. Mana cost: 50",
  )[0];
  assert.equal(backstab.type, "active");
  assert.equal(backstab.castMode, "on_attack");
  assert.equal(backstab.bonusDamage, 150);
  assert.equal(backstab.manaCost, 50);
  assert.equal(backstab.cooldown, 10);

  const spray = parseAbilitiesFromTooltip(
    "|cff80FF00Razorspray|r • When damaged, sprays razor fins in 400 range, dealing 45 damage per target. Mana cost: 40",
  )[0];
  assert.equal(spray.type, "reactive");
  assert.equal(spray.aoeDamage, 45);
  assert.equal(spray.cooldown, 8);
});

test("skill helpers expose demolish / reflect / taken multipliers", () => {
  const golem = undead.units.find((unit) => unit.id === "n00E");
  assert.equal(demolishMultiplier(golem), 1.5);
  const turtle = {
    abilities: [
      {
        id: "thornshell",
        name: "Thornshell",
        reflectFraction: 0.6,
        damageTakenMultiplier: 0.8,
      },
    ],
  };
  assert.equal(reflectFraction(turtle), 0.6);
  assert.equal(passiveDamageTakenMultiplier(turtle), 0.8);
});

function resolveProjectiles(state, limit = 200) {
  for (let i = 0; i < limit; i += 1) {
    if (!state.projectiles.length && !(state.travelingWaves?.length > 0)) break;
    tick(state, 0.05);
  }
}

test("Carrion Swarm travels from the caster and damages units along the corridor", () => {
  const rng = sequenceRng([0]);
  const state = fresh(undead, rng);
  for (const id of Object.keys(state.player.unitsById)) {
    state.player.unitsById[id] = {
      ...state.player.unitsById[id],
      moveSpeed: 0,
    };
  }
  for (const id of Object.keys(state.ai.unitsById)) {
    state.ai.unitsById[id] = { ...state.ai.unitsById[id], moveSpeed: 0 };
  }

  const y = state.map.laneYs[0];
  // Force carrion chance 100% via definition override before spawn.
  state.player.unitsById.u009 = {
    ...state.player.unitsById.u009,
    abilities: state.player.unitsById.u009.abilities.map((ability) =>
      ability.id === "carrion_swarm" ? { ...ability, chance: 1 } : ability,
    ),
    moveSpeed: 0,
  };
  const attacker = addUnit(state, "u009", "player", 600, y, {
    attackTimer: 0,
  });
  // Corridor along +x: primary + on-path ally hit; beyond authored Ucs3=650
  // misses, as does a target outside the aare=150 corridor width.
  const primary = addUnit(state, "footman", "ai", 700, y, { id: "primary" });
  const onPath = addUnit(state, "footman", "ai", 720, y, { id: "onPath" });
  const farFront = addUnit(state, "footman", "ai", 1400, y, { id: "far" });
  const offAxis = addUnit(state, "footman", "ai", 700, y + 80, { id: "offAxis" });
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);
  resolveProjectiles(state);

  assert.ok(primary.hp < 2000, "primary takes weapon + swarm");
  assert.ok(onPath.hp < 2000, "unit on the wave path takes swarm damage");
  assert.equal(farFront.hp, 2000, "beyond maxTravel stays untouched");
  assert.equal(offAxis.hp, 2000, "off-axis unit outside corridor width is missed");
});

test("Vampire Attack heals the attacker for a fraction of damage dealt", () => {
  const state = fresh(undead);
  for (const id of Object.keys(state.player.unitsById)) {
    state.player.unitsById[id] = {
      ...state.player.unitsById[id],
      moveSpeed: 0,
    };
  }
  for (const id of Object.keys(state.ai.unitsById)) {
    state.ai.unitsById[id] = { ...state.ai.unitsById[id], moveSpeed: 0 };
  }
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "h01U", "player", 600, y, {
    hp: 200,
    maxHp: 2000,
    attackTimer: 0,
  });
  // Vampire weapon range is short after COMBAT_RANGE_SCALE — stay in melee.
  const victim = addUnit(state, "footman", "ai", 630, y);
  attacker.target = { type: "unit", id: victim.id };

  const hpBefore = attacker.hp;
  tick(state, 0.05);
  resolveProjectiles(state);

  assert.ok(victim.hp < 2000);
  assert.ok(attacker.hp > hpBefore, "lifesteal healed attacker");
});

test("Vampiric Aura grants lifesteal to a nearby melee ally", () => {
  const state = fresh(undead);
  state.player.unitsById.footman = {
    ...human.units.find((unit) => unit.id === "footman"),
    moveSpeed: 0,
    abilities: [],
  };
  for (const id of Object.keys(state.ai.unitsById)) {
    state.ai.unitsById[id] = { ...state.ai.unitsById[id], moveSpeed: 0 };
  }
  const y = state.map.laneYs[0];
  const source = addUnit(state, "h01U", "player", 580, y, {
    attackTimer: 999,
  });
  const attacker = addUnit(state, "footman", "player", 600, y, {
    hp: 100,
    maxHp: 200,
    attackTimer: 0,
  });
  const victim = addUnit(state, "footman", "ai", 630, y);
  attacker.target = { type: "unit", id: victim.id };

  tick(state, 0.05);
  resolveProjectiles(state);

  assert.ok(source.hp > 0);
  assert.ok(victim.hp < 2000);
  assert.ok(attacker.hp > 100, "aura lifesteal healed the attacking ally");
});

test("Thornshell reduces taken damage and reflects melee hits", () => {
  const state = fresh(human);
  const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
  state.player.unitsById.n007 = {
    ...naga.units.find((unit) => unit.id === "n007"),
    moveSpeed: 0,
  };
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  const y = state.map.laneYs[0];
  const turtle = addUnit(state, "n007", "player", 630, y, {
    hp: 2000,
    attackTimer: 999,
  });
  const attacker = addUnit(state, "footman", "ai", 600, y, {
    attackTimer: 0,
  });
  // AI footman attacks turtle.
  attacker.side = "ai";
  attacker.target = { type: "unit", id: turtle.id };

  const attackerHp = attacker.hp;
  tick(state, 0.05);

  const expectedFull = damageAfterArmor(
    state.ai.unitsById.footman.damage,
    state.ai.unitsById.footman.attackType,
    state.player.unitsById.n007.armorType,
    combatTable,
    state.player.unitsById.n007.armor,
  );
  const taken = 2000 - turtle.hp;
  assert.ok(taken > 0);
  assert.ok(
    taken < expectedFull * 0.9,
    `thornshell should reduce damage (taken ${taken}, full ${expectedFull})`,
  );
  assert.ok(attacker.hp < attackerHp, "melee attacker takes reflect");
});

test("Banish makes a unit ethereal without hard stun", () => {
  const state = fresh(undead);
  const banish = {
    id: "banish",
    name: "Banish",
    type: "active",
    cooldown: 20,
    duration: 5,
    rawDescription: "Banishes for 5 seconds",
  };
  // Replace Death Pit kit so Sudden Death does not consume the cast.
  state.player.buildingsById.h00A = {
    ...state.player.buildingsById.h00A,
    abilities: [banish],
    spawnUnitId: null,
    spawnInterval: 0,
  };
  const y = state.map.laneYs[0];
  state.player.buildings.push({
    id: "banish_src",
    defId: "h00A",
    side: "player",
    x: 100,
    y,
    hp: 500,
    maxHp: 500,
    cell: { col: 0, row: 0 },
    lane: 0,
    spawnTimer: 999,
    ...createSkillRuntime({ abilities: [banish] }),
  });
  const foe = addUnit(state, "footman", "ai", 200, y, {
    id: "banish_target",
    attackTimer: 999,
  });
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };

  tick(state, 0.05);

  assert.ok(foe.statuses?.ethereal, "ethereal applied");
  assert.equal(Object.hasOwn(foe.statuses ?? {}, "stun"), false);
});

test("resolveOnHitAbilities returns chill and lifesteal metadata", () => {
  const procs = resolveOnHitAbilities(
    {
      abilities: [
        {
          id: "chilling_attack",
          name: "Chilling Attack",
          chillDuration: 5,
        },
        {
          id: "vampire_attack",
          name: "Vampire Attack",
          lifestealFraction: 0.7,
        },
      ],
    },
    {},
    () => 0,
  );
  assert.equal(procs.chillDuration, 5);
  assert.equal(procs.lifestealFraction, 0.7);
});

test("Plague Attack resolves as a poison status proc", () => {
  const procs = resolveOnHitAbilities(
    {
      abilities: [
        {
          id: "plague_attack",
          name: "Plague Attack",
          dps: 8,
          duration: 10,
          slowAmount: 0.15,
        },
      ],
    },
    {},
    () => 0,
  );

  assert.equal(procs.poison?.id, "plague_attack");
});

test("Plague Attack applies its parsed slow and poison values", () => {
  const state = fresh(undead);
  const y = state.map.laneYs[0];
  const zombie = addUnit(state, "n01K", "player", 500, y, {
    attackTimer: 0,
  });
  const victim = addUnit(state, "footman", "ai", 520, y);

  tick(state, 0.2);

  assert.equal(zombie.hp > 0, true);
  assert.equal(victim.statuses.poison?.dps, 8);
  assert.equal(victim.statuses.poison?.remaining, 10);
  assert.equal(victim.statuses.slow?.moveSpeedFactor, 0.85);
});

test("Quill Aura reflects melee damage for the protected unit", () => {
  const state = fresh(chaos);
  const y = state.map.laneYs[0];
  addUnit(state, "z000", "player", 500, y, { attackTimer: 999 });
  const attacker = addUnit(state, "footman", "ai", 520, y, {
    attackTimer: 0,
  });

  tick(state, 0.2);

  assert.ok(attacker.hp < attacker.maxHp, "Quill Aura reflects the melee hit");
});
