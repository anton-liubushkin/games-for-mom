import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: chaos,
    playerRace: chaos,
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

test("Quill Demon's Curse gives the target a chance to miss attacks for 45 seconds", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const succubus = addUnit(state, "n008", "player", 500, y, {
    attackTimer: 0,
  });
  const foe = addUnit(state, "footman", "ai", 520, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(succubus.spellCds.curse > 0, "Curse went on cooldown");
  assert.equal(foe.statuses.curse?.missChance, 0.35);
  assert.ok(
    foe.statuses.curse?.remaining > 40,
    "Curse lasts about 45 seconds",
  );
});

test("Cursed units actually miss their attacks", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const foe = addUnit(state, "footman", "ai", 520, y, {
    attackTimer: 0,
    statuses: { curse: { remaining: 10, missChance: 1 } },
  });
  const victim = addUnit(state, "n009", "player", 500, y, {
    attackTimer: 999,
  });

  const hpBefore = victim.hp;
  tick(state, 0.05);

  assert.equal(victim.hp, hpBefore, "100% miss chance means no damage lands");
});

test("Quill Demon's Bouncing Attack also hits a second nearby enemy for reduced damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "z000", "player", 500, y, {
    attackTimer: 0,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, { id: "primary" });
  const second = addUnit(state, "footman", "ai", 540, y, { id: "second" });
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  const primaryTaken = primary.maxHp - primary.hp;
  const secondTaken = second.maxHp - second.hp;
  assert.ok(primaryTaken > 0, "primary target takes full weapon damage");
  assert.ok(secondTaken > 0, "bounce target also takes damage");
  assert.ok(
    secondTaken < primaryTaken,
    "bounce hit deals less damage than the primary hit",
  );
});

test("Infernal can attack air units (Attack Air ability wired to canAttackAir)", () => {
  const infernal = chaos.units.find((unit) => unit.id === "n000");
  assert.equal(infernal.canAttackAir, true);
});

test("Eraser cooldown decreases 12.5s per upgrade level", () => {
  const level1 = chaos.buildings.find((b) => b.id === "h01M");
  const level2 = chaos.upgrades.find((b) => b.id === "h01W");
  const level3 = chaos.upgrades.find((b) => b.id === "h01X");
  assert.equal(level1.abilities.find((a) => a.id === "erase").cooldown, 50);
  assert.equal(level2.abilities.find((a) => a.id === "erase").cooldown, 37.5);
  assert.equal(level3.abilities.find((a) => a.id === "erase").cooldown, 25);
});

test("Twins catalog marker is flying (moveType=fly) and keeps its defensive kit", () => {
  const twins = chaos.units.find((unit) => unit.id === "e00E");
  assert.equal(twins.isAir, true, "objectsById e00E moveType=fly");
  assert.ok(twins.damage > 0, "Twins should actually fight, not stand idle");
  const abilityIds = twins.abilities.map((a) => a.id);
  assert.ok(abilityIds.includes("flying"));
  assert.ok(abilityIds.includes("bash"));
  assert.ok(abilityIds.includes("evade"));
  assert.ok(abilityIds.includes("extreme_spell_resistance"));
});

test("Satyr and Quill Demon can attack air per objectsById attackTargets", () => {
  assert.equal(chaos.units.find((unit) => unit.id === "n00A").canAttackAir, true);
  assert.equal(chaos.units.find((unit) => unit.id === "z000").canAttackAir, true);
});

test("Twin Weeper Smile and Cry deals A0FR Eim1 dps inside aare radius", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  addUnit(state, "n02K", "player", 500, y, { attackTimer: 999 });
  // scaledAoeRadius(600) = (600/2)*0.4 = 120 world units
  const nearby = addUnit(state, "footman", "ai", 560, y, { id: "nearby" });
  const outside = addUnit(state, "footman", "ai", 700, y, { id: "outside" });

  const hpBefore = nearby.hp;
  tick(state, 1);

  assert.ok(nearby.hp < hpBefore, "enemy inside Smile and Cry takes damage");
  assert.equal(outside.hp, outside.maxHp, "enemy outside aura is unharmed");
  // Footman armor reduces spell damage; just assert a positive tick at 25 dps.
  assert.ok(hpBefore - nearby.hp > 1, "aura deals measurable damage over 1s");
});

test("Serenity dual-spawns Twin Smiley and Twin Weeper from map object data", () => {
  const serenity = chaos.upgrades.find((building) => building.id === "h06O");
  assert.deepEqual(serenity.spawnUnitIds, ["n02L", "n02K"]);
  assert.equal(serenity.spawnUnitId, "e00E");

  const smiley = chaos.units.find((unit) => unit.id === "n02L");
  const weeper = chaos.units.find((unit) => unit.id === "n02K");
  assert.equal(smiley.hp, 450);
  assert.equal(weeper.hp, 450);
  assert.equal(smiley.armor, 15);
  assert.equal(weeper.armor, 15);
  assert.equal(smiley.damage, 100);
  assert.equal(weeper.damage, 100);
  assert.equal(smiley.range, 500);
  assert.equal(weeper.canAttackAir, false);
  assert.equal(smiley.canAttackAir, true);
  assert.equal(
    smiley.abilities.find((ability) => ability.id === "critical_strike")?.chance,
    0.3,
  );
  assert.equal(
    smiley.abilities.find((ability) => ability.id === "critical_strike")
      ?.damageMultiplier,
    4,
  );
  assert.equal(
    weeper.abilities.find((ability) => ability.id === "cleaving_attack")
      ?.damageFraction,
    0.5,
  );
  assert.equal(
    weeper.abilities.find((ability) => ability.id === "cleaving_attack")
      ?.radius,
    350,
  );
  const thunderClap = smiley.abilities.find(
    (ability) => ability.id === "thunder_clap",
  );
  assert.equal(thunderClap?.damage, 20, "A0FS Htc1");
  assert.equal(thunderClap?.radius, 600, "A0FS aare");
  assert.equal(thunderClap?.chillDuration, 5, "A0FS ahdu");
  assert.equal(thunderClap?.slowAmount, 0.5, "tooltip Bslo 50%");
  assert.equal(thunderClap?.cooldown, 6, "parent AHtc default cooldown");
  const smileAndCry = weeper.abilities.find(
    (ability) => ability.id === "smile_and_cry",
  );
  assert.equal(smileAndCry?.dps, 25, "A0FR Eim1 wins over tip conflicts");
  assert.equal(smileAndCry?.radius, 600, "A0FR aare");

  const state = fresh(() => 0.99);
  const definition = state.player.buildingsById.h06O;
  const building = {
    id: "serenity_1",
    defId: "h06O",
    side: "player",
    lane: 0,
    x: 120,
    y: state.map.laneYs[0],
    hp: definition.hp,
    maxHp: definition.hp,
    mana: definition.mana ?? 0,
    spawnTimer: 0,
    productionOn: true,
    ...createSkillRuntime(definition),
  };
  state.player.buildings.push(building);

  tick(state, 0.05);

  const spawned = state.units.filter((unit) => unit.side === "player");
  assert.equal(spawned.filter((unit) => unit.defId === "n02L").length, 1);
  assert.equal(spawned.filter((unit) => unit.defId === "n02K").length, 1);
  assert.equal(
    spawned.filter((unit) => unit.defId === "e00E").length,
    0,
    "TypeTwins marker e00E must not appear as a combat unit",
  );
});
