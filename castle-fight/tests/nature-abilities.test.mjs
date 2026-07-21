import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import {
  createSkillRuntime,
  demolishMultiplier,
  resolveIncomingDefense,
  resolveOnHitAbilities,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nature = JSON.parse(readFileSync(join(root, "data/nature.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

const unitsById = Object.fromEntries(nature.units.map((unit) => [unit.id, unit]));
const buildingsById = Object.fromEntries(
  nature.buildings.map((building) => [building.id, building]),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: nature,
    playerRace: nature,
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
    mana: overrides.mana ?? definition.mana,
    attackTimer: overrides.attackTimer ?? 0,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

// --- Split (Giant Spider -> 2 Forest Spiders, Brood Mother -> 1 Giant Spider) ---

test("Giant Spider's Split ability is authored with splitInto/splitCount matching the engine's death hook", () => {
  const giantSpider = unitsById.n01N;
  const split = giantSpider.abilities.find((a) => a.id === "split");
  assert.ok(split, "Giant Spider must carry a split ability");
  assert.equal(split.splitInto, "forest_spider");
  assert.equal(split.splitCount, 2);
  assert.ok(unitsById.forest_spider, "forest_spider must be a real roster entry");
});

test("Giant Spider spawns 2 Forest Spiders when it dies", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const spider = addUnit(state, "n01N", "player", 500, y, { hp: 1 });
  // Giant Spider's Web lasts up to 12s (tooltip); tick() clamps dt to 0.05 so
  // budget enough sim-time for the stun to expire before the killing blow.
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    hp: 10000,
    maxHp: 10000,
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: spider.id };

  for (let i = 0; i < 400 && spider.hp > 0; i += 1) tick(state, 0.1);

  assert.ok(spider.hp <= 0, "Giant Spider must have died");
  const spawned = state.units.filter((u) => u.defId === "forest_spider");
  assert.equal(spawned.length, 2);
});

test("Brood Mother spawns 1 Giant Spider when it dies", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const broodMother = addUnit(state, "n01W", "player", 500, y, { hp: 1 });
  // Brood Mother's Web lasts up to 10s (tooltip); see Giant Spider note above.
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    hp: 10000,
    maxHp: 10000,
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: broodMother.id };

  for (let i = 0; i < 400 && broodMother.hp > 0; i += 1) tick(state, 0.1);

  assert.ok(broodMother.hp <= 0, "Brood Mother must have died");
  const spawned = state.units.filter((u) => u.defId === "n01N");
  assert.equal(spawned.length, 1);
});

// --- Manaburn (Furbolg Elder Shaman) ---

test("Manaburn is wired: on a successful proc it burns the victim's mana and deals equal bonus damage", () => {
  const state = fresh(() => 0); // rng() < chance always succeeds
  const y = state.map.laneYs[0];
  addUnit(state, "n028", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    mana: 200,
    maxMana: 200,
  });

  for (let i = 0; i < 5 && victim.mana === 200; i += 1) {
    tick(state, 0.05);
  }

  assert.equal(victim.mana, 50, "victim should lose exactly manaBurnAmount (150) mana");
  const damageTaken = victim.maxHp - victim.hp;
  assert.ok(
    damageTaken >= 150,
    `victim should take at least the burned mana (150) as bonus damage, got ${damageTaken}`,
  );
});

test("Manaburn never drains more mana than the victim currently has", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  addUnit(state, "n028", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    mana: 40,
    maxMana: 40,
  });

  for (let i = 0; i < 5 && victim.mana === 40; i += 1) {
    tick(state, 0.05);
  }

  assert.equal(victim.mana, 0, "victim's mana should be fully drained, not go negative");
});

// --- Corrosive Breath (Emerald Dragon): permanent stacking armor reduction ---

test("Corrosive Breath stacks a permanent armor reduction on every hit, capped at maxArmorReduction", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  addUnit(state, "n02A", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 1000000,
    maxHp: 1000000,
    // Pin the victim so slower WC3-calibrated missiles keep landing.
    moveSpeed: 0,
  });
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };

  for (let i = 0; i < 400; i += 1) tick(state, 0.05);

  assert.ok(victim.statuses?.corrosive_breath, "victim must carry the corrosive_breath status");
  assert.equal(
    victim.statuses.corrosive_breath.armorBonus,
    -6,
    "armor reduction must cap at maxArmorReduction (6), even after many hits",
  );
});

// --- Bash (Ancient Protector, building) ---

test("Ancient Protector's Bash is a chance-gated stun + bonus damage proc matching the tooltip", () => {
  const protector = buildingsById.n02D;
  const bash = protector.abilities.find((a) => a.id === "bash");
  assert.ok(bash);
  assert.equal(bash.chance, 0.25);
  assert.equal(bash.bonusDamage, 45);
  assert.equal(bash.stunDuration, 2);

  const victimDefinition = { abilities: [] };
  const procsHit = resolveOnHitAbilities(protector, victimDefinition, () => 0);
  assert.equal(procsHit.bonusDamage, 45);
  assert.equal(procsHit.stunDuration, 2);

  const procsMiss = resolveOnHitAbilities(protector, victimDefinition, () => 0.99);
  assert.equal(procsMiss.bonusDamage, 0);
  assert.equal(procsMiss.stunDuration, 0);
});

// --- Hardened Skin / Resistant Skin (Mountain Giant) ---

test("Hardened Skin always shaves a flat 25 damage off incoming attacks", () => {
  const mountainGiant = unitsById.e00F;
  const defense = resolveIncomingDefense(mountainGiant, { kind: "attack" }, () => 0.99);
  assert.equal(defense.flatReduction, 25);
  assert.equal(defense.negated, false);
});

// --- Spell Immune / Incorporeal (Ancient Keeper) ---

test("Spell Immune fully negates incoming spell damage", () => {
  const ancientKeeper = unitsById.e00C;
  const defense = resolveIncomingDefense(ancientKeeper, { kind: "spell" }, () => 0.99);
  assert.equal(defense.negated, true);
  assert.equal(defense.damageMultiplier, 0);
});

test("Incorporeal grants a 25 percent chance to evade an incoming attack", () => {
  const ancientKeeper = unitsById.e00C;
  const evaded = resolveIncomingDefense(ancientKeeper, { kind: "attack" }, () => 0);
  assert.equal(evaded.negated, true);

  const notEvaded = resolveIncomingDefense(ancientKeeper, { kind: "attack" }, () => 0.99);
  assert.equal(notEvaded.negated, false);
});

// --- Destruct (Visioneer): triple damage vs buildings ---

test("Visioneer's Destruct triples damage dealt to buildings", () => {
  const visioneer = unitsById.e00G;
  const destruct = visioneer.abilities.find((a) => a.id === "destruct");
  assert.ok(destruct);
  assert.equal(destruct.buildingDamageMultiplier, 3);
  assert.equal(demolishMultiplier(visioneer), 3);
});

// --- Thorns (Summon Treant): reflects a fraction of incoming melee damage ---

test("Summon Treant's Thorns is authored with a 10 percent reflect fraction", () => {
  const treant = unitsById.summon_treant;
  const thorns = treant.abilities.find((a) => a.id === "thorns");
  assert.ok(thorns);
  assert.equal(thorns.reflectFraction, 0.1);
});

test("Treant roster stats match extract e00D (pierce / armor 5 / base 24)", () => {
  const treant = unitsById.summon_treant;
  assert.equal(treant.sourceId, "e00D");
  assert.equal(treant.hp, 400);
  assert.equal(treant.armor, 5);
  assert.equal(treant.attackType, "pierce");
  assert.equal(treant.damageBase, 24);
  assert.equal(treant.attackCooldown, 1.5);
});

test("Forest Spider roster stats match extract n00T", () => {
  const spider = unitsById.forest_spider;
  assert.equal(spider.sourceId, "n00T");
  assert.equal(spider.hp, 150);
  assert.equal(spider.damageBase, 10);
  assert.equal(spider.attackCooldown, 0.75);
  assert.equal(spider.armor, 0);
});

// --- Slow Poison ---

test("Black Spider Slow Poison applies DoT and move/attack slow on hit", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  addUnit(state, "n00U", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  for (let i = 0; i < 10 && !victim.statuses?.poison; i += 1) tick(state, 0.05);

  assert.ok(victim.statuses?.poison, "poison status must be applied");
  assert.equal(victim.statuses.poison.dps, 5);
  assert.ok(victim.statuses.slow, "slow status must be applied");
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.9);
});

// --- Web ---

test("Giant Spider Web immobilizes the nearest enemy without a hard stun", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01N", "player", 500, y, { mana: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  for (let i = 0; i < 40 && !victim.statuses?.grounded; i += 1) tick(state, 0.05);

  assert.ok(victim.statuses?.grounded, "web must immobilize via grounded");
  assert.equal(victim.statuses.grounded.moveSpeedFactor, 0);
  assert.equal(Number(victim.statuses?.stun) || 0, 0, "web is not a stun");
});

// --- Rejuvenation (HoT) ---

test("Furbolg Shaman Rejuvenation heals over time, not instantly", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n026", "player", 500, y);
  const ally = addUnit(state, "n00U", "player", 520, y, {
    id: "ally",
    hp: 50,
    maxHp: 250,
  });

  for (let i = 0; i < 20 && !ally.statuses?.rejuvenation; i += 1) tick(state, 0.05);

  assert.ok(ally.statuses?.rejuvenation, "rejuvenation HoT must be applied");
  assert.ok(ally.hp < 250, "must not fully heal instantly");
  const hpAfterCast = ally.hp;
  for (let i = 0; i < 40; i += 1) tick(state, 0.05);
  assert.ok(ally.hp > hpAfterCast, "HoT must restore HP over subsequent ticks");
});

// --- Nature's Touch ---

test("Dryad Nature's Touch heals and grants armor", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e006", "player", 500, y);
  const ally = addUnit(state, "n00U", "player", 520, y, {
    id: "ally",
    hp: 50,
    maxHp: 250,
  });

  for (let i = 0; i < 40 && ally.hp === 50; i += 1) tick(state, 0.05);

  assert.equal(ally.hp, 125, "heal 75");
  assert.ok(ally.statuses?.natures_touch, "armor buff status");
  assert.equal(ally.statuses.natures_touch.armorBonus, 2);
});

// --- Summon Treants / Treant Sprout ---

test("Keeper of the Grove Summon Treants spawns 2 Treants", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e009", "player", 500, y);

  for (let i = 0; i < 80; i += 1) tick(state, 0.05);

  const treants = state.units.filter((u) => u.defId === "summon_treant" && u.hp > 0);
  assert.ok(treants.length >= 2, `expected >=2 treants, got ${treants.length}`);
});

test("Ancient Keeper Treant Sprout spawns 5 Treants", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e00C", "player", 500, y);

  for (let i = 0; i < 100; i += 1) tick(state, 0.05);

  const treants = state.units.filter((u) => u.defId === "summon_treant" && u.hp > 0);
  assert.ok(treants.length >= 5, `expected >=5 treants, got ${treants.length}`);
});

// --- Nature's Aura ---

test("Ancient Keeper Nature's Aura grants ally HP regen in radius", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e00C", "player", 500, y);
  const ally = addUnit(state, "n00U", "player", 520, y, {
    id: "ally",
    hp: 100,
    maxHp: 250,
  });

  for (let i = 0; i < 40; i += 1) tick(state, 0.05);

  assert.ok(ally.hp > 100, `aura regen should raise HP, got ${ally.hp}`);
});

// --- Abolish Magic ---

test("Dryad Abolish Magic strips a positive buff on a successful proc", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  addUnit(state, "e006", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });
  victim.statuses = {
    blessing: { remaining: 20, armorBonus: 5, healthRegenPerSecond: 2 },
  };

  for (let i = 0; i < 20 && victim.statuses?.blessing; i += 1) tick(state, 0.05);

  assert.equal(victim.statuses?.blessing, undefined, "buff must be dispelled");
});

// --- Hibernation ---

test("Ancient Bear Hibernation converts a killing blow into sleep + regen", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const bear = addUnit(state, "n02B", "player", 500, y, { hp: 5 });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    hp: 10000,
    maxHp: 10000,
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: bear.id };

  for (let i = 0; i < 80 && !bear.statuses?.sleep; i += 1) tick(state, 0.05);

  assert.ok(bear.statuses?.sleep, "bear must enter sleep instead of dying");
  assert.ok(bear.hp > 0, "bear must still be alive");
  const hpDuringSleep = bear.hp;
  for (let i = 0; i < 40; i += 1) tick(state, 0.05);
  assert.ok(bear.hp > hpDuringSleep, "sleep regen must restore HP");
});

// --- Call of Nature ---

test("Ancient of Wonders Call of Nature summons wisps near a random enemy", () => {
  const state = fresh(() => 0.01);
  const y = state.map.laneYs[0];
  const building = {
    id: "wonders",
    defId: "h02D",
    side: "player",
    x: 200,
    y,
    hp: 1500,
    maxHp: 1500,
    cell: { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: 0,
    ...createSkillRuntime(buildingsById.h02D),
  };
  state.player.buildings.push(building);
  addUnit(state, "footman", "ai", 600, y, { id: "bait", hp: 500, maxHp: 500 });

  for (let i = 0; i < 40; i += 1) tick(state, 0.05);

  const wisps = state.units.filter((u) => u.defId === "nature_wisp");
  assert.equal(wisps.length, 10);
});

// --- Cyclone ---

test("Ancient of Gale Cyclone spawns a DPS+slow hazard", () => {
  const state = fresh(() => 0.01);
  const y = state.map.laneYs[0];
  const building = {
    id: "gale",
    defId: "h02A",
    side: "player",
    x: 200,
    y,
    hp: 900,
    maxHp: 900,
    cell: { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: 0,
    ...createSkillRuntime(buildingsById.h02A),
  };
  state.player.buildings.push(building);
  const victim = addUnit(state, "footman", "ai", 600, y, {
    id: "bait",
    hp: 100000,
    maxHp: 100000,
    moveSpeed: 0,
  });

  for (let i = 0; i < 40 && state.hazards.length === 0; i += 1) tick(state, 0.05);

  assert.ok(state.hazards.length > 0, "cyclone hazard must exist");
  assert.equal(state.hazards[0].kind, "cyclone");
  assert.equal(state.hazards[0].dps, 40);
  const spawnX = state.hazards[0].x;
  const spawnY = state.hazards[0].y;
  // Keep the bait under the funnel for a few ticks so DPS/slow can land.
  victim.x = spawnX;
  victim.y = spawnY;
  for (let i = 0; i < 8; i += 1) {
    victim.x = state.hazards[0]?.x ?? victim.x;
    victim.y = state.hazards[0]?.y ?? victim.y;
    tick(state, 0.05);
  }
  assert.ok(victim.hp < victim.maxHp, "cyclone must damage units");
  assert.ok(victim.statuses?.slow, "cyclone must slow");
  for (let i = 0; i < 24; i += 1) tick(state, 0.05);
  const cyclone = state.hazards.find((h) => h.kind === "cyclone");
  assert.ok(cyclone, "cyclone should still be active");
  assert.ok(
    Math.hypot(cyclone.x - spawnX, cyclone.y - spawnY) > 1,
    "wandering tornado must move from its spawn point",
  );
});

// --- Pulverize ---

test("Mountain Giant Pulverize deals flat AoE on a successful proc", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const giant = addUnit(state, "e00F", "player", 500, y, { attackTimer: 0 });
  // Ensure a tree is grab-able so the giant can fight; also place victims.
  if (state.map.trees?.[0]) {
    state.map.trees[0].x = giant.x;
    state.map.trees[0].y = giant.y;
    state.map.trees[0].alive = true;
  }
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
  });
  const splash = addUnit(state, "footman", "ai", 540, y, {
    id: "splash",
    hp: 100000,
    maxHp: 100000,
  });
  giant.target = { type: "unit", id: primary.id };

  for (let i = 0; i < 30; i += 1) tick(state, 0.05);

  assert.ok(splash.hp < splash.maxHp, "pulverize AoE must hit a nearby foe");
});

// --- Grab Tree ---

test("Mountain Giant Grab Tree arms siege/air stats from a nearby tree", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const giant = addUnit(state, "e00F", "player", 500, y);
  assert.ok(state.map.trees?.length > 0, "map must provide trees");
  state.map.trees[0].x = 500;
  state.map.trees[0].y = y;
  state.map.trees[0].alive = true;

  for (let i = 0; i < 10 && !giant.statuses?.grab_tree; i += 1) tick(state, 0.05);

  assert.ok(giant.statuses?.grab_tree, "must pick up a tree");
  assert.equal(giant.statuses.grab_tree.hitsRemaining, 10);
  assert.equal(giant.statuses.grab_tree.attackType, "siege");
  assert.equal(state.map.trees[0].alive, false);
});

// --- Thorns runtime ---

test("Treant Thorns reflects melee damage to the attacker", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const treant = addUnit(state, "summon_treant", "player", 500, y);
  const attacker = addUnit(state, "footman", "ai", 520, y, {
    id: "attacker",
    hp: 10000,
    maxHp: 10000,
    attackTimer: 0,
  });
  attacker.target = { type: "unit", id: treant.id };

  for (let i = 0; i < 40 && attacker.hp === 10000; i += 1) tick(state, 0.05);

  assert.ok(attacker.hp < 10000, "thorns must damage the melee attacker");
});
