import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE, createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime, splashAbility } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pandaren = JSON.parse(
  readFileSync(join(root, "data/pandaren_empire.json"), "utf8"),
);
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: pandaren,
    playerRace: pandaren,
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

// Ranged/siege attacks (range > 120 CF-units) travel as projectiles rather
// than hitting instantly, so tests against them need several ticks for the
// projectile to reach its target and resolve (mirrors nightelf-roster-skills.test.mjs).
function tickMany(state, count, dt = 0.1) {
  for (let i = 0; i < count; i += 1) tick(state, dt);
}

/** Sum of hp lost across ticks, split into individual per-hit deltas (in order). */
function trackHits(state, victim, count, dt = 0.1) {
  const hits = [];
  let lastHp = victim.hp;
  for (let i = 0; i < count; i += 1) {
    tick(state, dt);
    if (victim.hp < lastHp) {
      hits.push(lastHp - victim.hp);
      lastHp = victim.hp;
    }
  }
  return hits;
}

// --- Cloud Ship: unit-level Multi Shot -----------------------------------

test("Cloud Ship (h07S) hits exactly 3 distinct enemies simultaneously via Multi Shot", () => {
  const state = fresh();
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  const y = state.map.laneYs[0];
  const ship = addUnit(state, "h07S", "player", 500, y, { attackTimer: 0 });
  const targets = [
    addUnit(state, "footman", "ai", 520, y, { id: "a", hp: 10000, maxHp: 10000 }),
    addUnit(state, "footman", "ai", 520, y + 10, { id: "b", hp: 10000, maxHp: 10000 }),
    addUnit(state, "footman", "ai", 520, y - 10, { id: "c", hp: 10000, maxHp: 10000 }),
    addUnit(state, "footman", "ai", 520, y + 20, { id: "d", hp: 10000, maxHp: 10000 }),
  ];
  ship.target = { type: "unit", id: "a" };

  tickMany(state, 20);

  const hit = targets.filter((t) => t.hp < t.maxHp);
  assert.equal(hit.length, 3, "Multi Shot must hit exactly 3 targets, not all 4");
});

// --- Brewshock Catapult: full-mana Overcharge ----------------------------

test("Brewshock Catapult (o00H) overcharges its first attack (full mana), then never again", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const catapult = addUnit(state, "o00H", "player", 500, y, { attackTimer: 0 });
  assert.equal(catapult.mana, 60, "unit must spawn at full mana");
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  catapult.target = { type: "unit", id: victim.id };

  const hits = trackHits(state, victim, 150);

  assert.ok(hits.length >= 2, `expected at least 2 landed attacks, got ${hits.length}`);
  assert.equal(catapult.mana, 0, "Overcharge must consume all mana on the first hit");
  assert.ok(
    hits[0] > hits[1] * 1.5,
    `first (overcharged) hit (${hits[0]}) must be substantially bigger than a normal hit (${hits[1]})`,
  );
});

// --- Withering Hall: Withering Touch mana burn ---------------------------

test("Withering Hall (h07T) burns enemy mana and deals bonus damage proportional to it", () => {
  const state = fresh();
  addBuilding(state, "h07T", "player", 500, 500);
  const enemy = addUnit(state, "footman", "ai", 520, 520, {
    hp: 1_000_000,
    maxHp: 1_000_000,
    mana: 300,
    maxMana: 300,
  });

  tickMany(state, 20);

  assert.ok(enemy.mana < 300, "target must have mana burned");
  const burned = 300 - enemy.mana;
  assert.ok(burned <= 200 + 1e-6, `burn must be capped at manaBurnCap (200), got ${burned}`);
  const damage = enemy.maxHp - enemy.hp;
  assert.ok(damage > 0, "mana burn must deal bonus spell damage");
});

test("Withering Hall (h07T) prioritizes a high-mana target over a low-mana one", () => {
  const state = fresh(() => 0.5);
  addBuilding(state, "h07T", "player", 500, 500);
  const lowMana = addUnit(state, "footman", "ai", 520, 520, {
    id: "low",
    hp: 1_000_000,
    maxHp: 1_000_000,
    mana: 20,
    maxMana: 150,
  });
  const highMana = addUnit(state, "footman", "ai", 540, 540, {
    id: "high",
    hp: 1_000_000,
    maxHp: 1_000_000,
    mana: 150,
    maxMana: 150,
  });

  tickMany(state, 20);

  assert.equal(
    lowMana.mana,
    20,
    "low-mana ally must be untouched while a >100-mana target exists",
  );
  assert.ok(highMana.mana < 150, "high-mana target must be burned first");
});

// --- Thunderpaw Spire: Call of Thunder next-melee-attack buff ------------

test("Thunderpaw Spire (h07R) amplifies the next allied melee hit, then reverts to normal", () => {
  const state = fresh();
  addBuilding(state, "h07R", "player", 500, 500);
  const y = state.map.laneYs[0];
  const ally = addUnit(state, "n03G", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  ally.target = { type: "unit", id: victim.id };

  const hits = trackHits(state, victim, 40);

  assert.ok(hits.length >= 2, `expected at least 2 landed melee hits, got ${hits.length}`);
  assert.ok(
    hits[0] > hits[1] * 1.5,
    `first (charged) melee hit (${hits[0]}) must be substantially bigger than a normal hit (${hits[1]})`,
  );
  assert.equal(
    state.player.pendingCallOfThunder,
    null,
    "charge must be consumed after landing on the first melee hit",
  );
});

// --- Celestial Chi Tower: minimum range ----------------------------------

test("Celestial Chi Tower (h07V) refuses to fire on targets closer than its minimum range", () => {
  const state = fresh();
  addBuilding(state, "h07V", "player", 0, 0);
  const tooClose = addUnit(state, "footman", "ai", 50, 0, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });

  tickMany(state, 30);

  assert.equal(
    tooClose.hp,
    tooClose.maxHp,
    "a target well inside minRange must never be fired upon",
  );
});

test("Celestial Chi Tower (h07V) fires on targets beyond its minimum range", () => {
  const state = fresh();
  addBuilding(state, "h07V", "player", 0, 0);
  // The authored minimum range is 1000 wu.
  const farEnough = addUnit(state, "footman", "ai", 1100, 0, {
    hp: 1_000_000,
    maxHp: 1_000_000,
    // Pin: tick() clamps to 0.05s and chaos bolts are ~1500 wu/s, so a
    // marching footman used to walk out of the hit radius before impact.
    moveSpeed: 0,
  });
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };

  tickMany(state, 80);

  assert.ok(
    farEnough.hp < farEnough.maxHp,
    "a target beyond minRange must be a valid fire target",
  );
});

// --- Sagepaw Monk / Soulkeeper: multi-target Heal Spray -------------------

test("Sagepaw Monk (n03E) Heal Spray fires ballistic missiles and heals 40 in aare splash", () => {
  const state = fresh();
  state.player.unitsById.n03G = {
    ...state.player.unitsById.n03G,
    moveSpeed: 0,
  };
  const y = state.map.laneYs[0];
  addUnit(state, "n03E", "player", 400, y, { attackTimer: 0 });
  // Three clustered wounded allies (within aare 175); one beyond castRange.
  const near = [
    addUnit(state, "n03G", "player", 560, y, { id: "a1", hp: 1, maxHp: 100 }),
    addUnit(state, "n03G", "player", 570, y + 10, { id: "a2", hp: 1, maxHp: 100 }),
    addUnit(state, "n03G", "player", 580, y - 10, { id: "a3", hp: 1, maxHp: 100 }),
  ];
  const far = addUnit(state, "n03G", "player", 1200, y, {
    id: "a4",
    hp: 1,
    maxHp: 100,
  });

  let sawMissiles = false;
  let pendingWhileFlying = false;
  for (let i = 0; i < 60; i += 1) {
    tick(state, 0.05);
    if ((state.projectiles?.length ?? 0) > 0) {
      sawMissiles = true;
      if (near.every((a) => a.hp === 1)) pendingWhileFlying = true;
    }
    if (near.every((a) => a.hp > 1) && !(state.projectiles?.length > 0)) break;
  }
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(sawMissiles, "Heal Spray must launch ballistic missiles");
  assert.ok(
    pendingWhileFlying,
    "allies stay wounded until a spray missile impacts",
  );
  for (const a of near) {
    assert.equal(a.hp, 41, "each ally in splash heals once for 40");
  }
  assert.equal(far.hp, 1, "ally outside castRange is untouched");
});

test("Sagepaw Soulkeeper Heal Spray uses A0HI heal 85 and 4 missiles", () => {
  const ability = pandaren.units
    .find((u) => u.id === "n03T")
    .abilities.find((a) => a.id === "heal_spray");
  assert.equal(ability.heal, 85);
  assert.equal(ability.maxTargets, 4);
  assert.equal(ability.castRange, 500);
  assert.equal(ability.radius, 175);
  assert.equal(ability.missileSpeed, 600);
});

// --- Drunk/Wasted/Beyond Smashed near-miss & evade mechanics -------------

test("Drunken Brewmaster's Beyond Smashed near-miss + flat reduction crushes an incoming hit", () => {
  const state = fresh(() => 0.0); // always proc chance-gated effects (near-miss has no evadeChance to compete with)
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "ai", 500, y, { attackTimer: 0 });
  const brewmaster = addUnit(state, "n03O", "player", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  attacker.target = { type: "unit", id: brewmaster.id };

  // Unbuffed baseline: same attacker vs. a plain footman, no defensive ability.
  const baseline = fresh(() => 0.99);
  const plainAttacker = addUnit(baseline, "footman", "ai", 500, y, { attackTimer: 0 });
  const plainVictim = addUnit(baseline, "n03G", "player", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  plainAttacker.target = { type: "unit", id: plainVictim.id };
  const baselineHits = trackHits(baseline, plainVictim, 5);

  const hits = trackHits(state, brewmaster, 5);
  const damage = hits[0] ?? 0;
  // 10% weapon damage minus a flat 50 reduction can legitimately floor to 0
  // against a weak attacker — the mechanic must at least crush the hit far
  // below the unbuffed baseline (near-miss alone, ignoring the flat
  // reduction, would already cut it to ~10%).
  assert.ok(
    damage < baselineHits[0] * 0.15,
    `near-miss + flat reduction must crush the hit well below baseline (${baselineHits[0]}), got ${damage}`,
  );
});

test("Ironpaw Guardian's Wasted can fully evade an attack", () => {
  const state = fresh(() => 0.0); // evadeChance is checked first and always procs
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "ai", 500, y, { attackTimer: 0 });
  const guardian = addUnit(state, "n03J", "player", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  attacker.target = { type: "unit", id: guardian.id };

  tickMany(state, 5);

  assert.equal(guardian.hp, guardian.maxHp, "a fully evaded attack must deal zero damage");
});

// --- Echofoot Mystic: Echo Step reactive AoE explosion -------------------

test("Echofoot Mystic (n03I) explodes for AoE damage when it takes damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const mystic = addUnit(state, "n03I", "player", 500, y, { hp: 100 });
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  const bystander = addUnit(state, "footman", "ai", 500, y, {
    id: "bystander",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  attacker.target = { type: "unit", id: mystic.id };

  tickMany(state, 5);

  assert.ok(
    bystander.hp < bystander.maxHp,
    "a nearby enemy must take Echo Step's reactive AoE explosion damage",
  );
});

// --- Free Beer / Zen Field auras (owned fix regression guard) ------------

test("Free Beer (n03O) buffs nearby allied outgoing damage in actual combat", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n03O", "player", 500, y, { attackTimer: 999 });
  const buffed = addUnit(state, "n03G", "player", 520, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 540, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  buffed.target = { type: "unit", id: victim.id };

  const hits = trackHits(state, victim, 10);
  assert.ok(hits.length >= 1, "buffed ally must land a hit");

  // Unbuffed baseline: same militia unit, no aura caster nearby.
  const baseline = fresh();
  const plainAttacker = addUnit(baseline, "n03G", "player", 500, y, { attackTimer: 0 });
  const plainVictim = addUnit(baseline, "footman", "ai", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  plainAttacker.target = { type: "unit", id: plainVictim.id };
  const baselineHits = trackHits(baseline, plainVictim, 10);

  assert.ok(
    hits[0] > baselineHits[0],
    `Free Beer's +20% damage aura must push the hit above the unbuffed baseline (${baselineHits[0]}), got ${hits[0]}`,
  );
});

test("Zen Field (n03M) slows nearby enemy attack speed", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // Caster on the player side debuffs its "nearby_enemies" — the ai-side footman.
  addUnit(state, "n03M", "player", 500, y, { attackTimer: 999 });
  const slowed = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  const victim = addUnit(state, "n03G", "player", 540, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  slowed.target = { type: "unit", id: victim.id };

  const cooldown = state.ai.unitsById.footman.attackCooldown;
  tick(state, 0.05);

  // Zen Field is -20% attack speed -> attackTimer resets to cooldown / 0.8 (longer than base).
  assert.ok(
    slowed.attackTimer > cooldown,
    `Zen Field must lengthen the attack cycle beyond the unslowed cooldown (${cooldown}), got ${slowed.attackTimer}`,
  );
});

// --- Drunk / Bouncing Glaive / Splash Damage -----------------------------

test("Ironpaw Militia's Drunk can fully evade an attack", () => {
  const state = fresh(() => 0.0); // evadeChance checked first, always procs
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "ai", 500, y, { attackTimer: 0 });
  const militia = addUnit(state, "n03G", "player", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  attacker.target = { type: "unit", id: militia.id };

  tickMany(state, 5);

  assert.equal(militia.hp, militia.maxHp, "Drunk evade must negate the hit entirely");
});

test("Jade Elder's Bouncing Glaive hits 4 enemies with 15% falloff per bounce", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // Freeze movement so bounce distance order stays stable across the volley.
  state.player.unitsById.n03M = { ...state.player.unitsById.n03M, moveSpeed: 0 };
  state.ai.unitsById.footman = { ...state.ai.unitsById.footman, moveSpeed: 0 };
  const elder = addUnit(state, "n03M", "player", 500, y, {
    attackTimer: 0,
    moveSpeed: 0,
  });
  const targets = [
    addUnit(state, "footman", "ai", 520, y, { id: "b0", hp: 1_000_000, maxHp: 1_000_000, moveSpeed: 0 }),
    addUnit(state, "footman", "ai", 530, y, { id: "b1", hp: 1_000_000, maxHp: 1_000_000, moveSpeed: 0 }),
    addUnit(state, "footman", "ai", 540, y, { id: "b2", hp: 1_000_000, maxHp: 1_000_000, moveSpeed: 0 }),
    addUnit(state, "footman", "ai", 550, y, { id: "b3", hp: 1_000_000, maxHp: 1_000_000, moveSpeed: 0 }),
    addUnit(state, "footman", "ai", 560, y, { id: "b4", hp: 1_000_000, maxHp: 1_000_000, moveSpeed: 0 }),
  ];
  elder.target = { type: "unit", id: "b0" };

  // Wait for primary impact, then drain bounce missiles so falloff is measured
  // from a single volley (not multiple AA cycles).
  let landed = false;
  for (let i = 0; i < 40 && !landed; i += 1) {
    const before = targets.map((t) => t.hp);
    tick(state, 0.05);
    landed = targets.some((t, idx) => t.hp < before[idx]);
  }
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(landed, "expected a bouncing volley to land");
  assert.ok(targets[0].hp < targets[0].maxHp, "primary must be hit");
  assert.ok(targets[1].hp < targets[1].maxHp, "bounce 1 must land");
  assert.ok(targets[2].hp < targets[2].maxHp, "bounce 2 must land");
  assert.ok(targets[3].hp < targets[3].maxHp, "bounce 3 must land");
  assert.equal(targets[4].hp, targets[4].maxHp, "5th enemy must not be hit");
  const losses = targets.slice(0, 4).map((t) => t.maxHp - t.hp);
  assert.ok(
    Math.abs(losses[1] / losses[0] - 0.85) < 0.08,
    `first bounce should be ~85% of primary (${losses[0]}), got ${losses[1]}`,
  );
  assert.ok(
    Math.abs(losses[2] / losses[1] - 0.85) < 0.08,
    `second bounce should be ~85% of first bounce (${losses[1]}), got ${losses[2]}`,
  );
});

test("Brewshock Catapult splash_damage hits a nearby bystander around the primary", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const catapult = addUnit(state, "o00H", "player", 400, y, {
    attackTimer: 0,
    mana: 0, // skip overcharge so splash is the only bonus effect
  });
  const primary = addUnit(state, "footman", "ai", 500, y, {
    id: "primary",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  // The authored 160-wu diameter becomes an 80-wu radius.
  const bystander = addUnit(state, "footman", "ai", 500, y + 20, {
    id: "splash_bystander",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  catapult.target = { type: "unit", id: primary.id };

  tickMany(state, 80);

  assert.ok(primary.hp < primary.maxHp, "primary must be hit");
  assert.ok(
    bystander.hp < bystander.maxHp,
    "bystander inside splash radius must take splash_damage",
  );
});

test("Pandaren roster inventory covers the required ability ids", () => {
  const required = [
    "splash_damage",
    "brewshock_overcharge",
    "beyond_smashed",
    "free_beer",
    "echo_step",
    "wasted",
    "drunk",
    "bouncing_glaive",
    "zen_field",
    "heal_spray",
  ];
  const found = new Set();
  for (const entity of [
    ...pandaren.buildings,
    ...pandaren.upgrades,
    ...pandaren.units,
  ]) {
    for (const ability of entity.abilities ?? []) found.add(ability.id);
  }
  for (const id of required) {
    assert.ok(found.has(id), `roster must include ability ${id}`);
  }
});

test("Sagepaw healers use assumption manaRegen (cost / (cd * 1.25))", () => {
  const monk = pandaren.units.find((u) => u.id === "n03E");
  const soul = pandaren.units.find((u) => u.id === "n03T");
  const expected = 30 / (11 * 1.25);
  assert.ok(Math.abs(monk.manaRegen - expected) < 1e-9);
  assert.ok(Math.abs(soul.manaRegen - expected) < 1e-9);
});

test("Poof Tower / Chi Tower / Brewshock splash radii scale as (raw/2)*COMBAT_RANGE_SCALE", () => {
  const poof = pandaren.buildings.find((b) => b.id === "h07P");
  const chi = pandaren.buildings.find((b) => b.id === "h07V");
  const catapult = pandaren.units.find((u) => u.id === "o00H");
  assert.equal(splashAbility(poof, COMBAT_RANGE_SCALE).radius, (250 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(splashAbility(chi, COMBAT_RANGE_SCALE).radius, (400 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(
    splashAbility(catapult, COMBAT_RANGE_SCALE).radius,
    (160 / 2) * COMBAT_RANGE_SCALE,
  );
});
