import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  tick,
} from "../js/engine/game.js";
import { createSkillRuntime, incinerateExplosionDamageAt } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function aoeRadius(raw) {
  return (raw / 2) * COMBAT_RANGE_SCALE;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: corrupted,
    playerRace: corrupted,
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

// Mirror match (Corrupted vs Corrupted) so a Corrupted unit can be placed on either side —
// needed to test Corrupted-vs-Corrupted interactions like Annihilator's Immune.
function freshMirror(rng = () => 0.99) {
  const state = createGame({
    human: corrupted,
    playerRace: corrupted,
    aiRace: corrupted,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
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

test("Weakening Attack (Corrupted Ent) reduces the victim's own outgoing damage for 20 seconds", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const ent = addUnit(state, "n01I", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 10000,
    maxHp: 10000,
  });
  victim.target = { type: "unit", id: ent.id };

  tick(state, 0.05);

  assert.ok(victim.statuses.weakened, "victim must carry the weakened debuff");
  assert.equal(victim.statuses.weakened.damageBonus, -0.27);
  assert.ok(victim.statuses.weakened.remaining > 19);
});

test("Weakening Attack is blocked by Immune (Corrupted Annihilator's CC immunity)", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  addUnit(state, "n01H", "player", 500, y, { attackTimer: 0 });
  const annihilator = addUnit(state, "n027", "ai", 520, y, {
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  assert.equal(annihilator.statuses?.weakened, undefined);
});

test("Overtake (Incubus) has a wired 10 percent mind-control chance on hit", () => {
  const incubus = corrupted.units.find((u) => u.id === "h04I");
  const overtake = incubus.abilities.find((a) => a.id === "overtake");
  assert.ok(overtake);
  assert.equal(overtake.chance, 0.1);
});

test("Overtake converts the attacked unit to the Incubus's side when the roll succeeds", () => {
  const state = fresh(() => 0); // rng() < chance always succeeds
  const y = state.map.laneYs[0];
  addUnit(state, "h04I", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.equal(victim.side, "player", "victim must be mind-controlled to the attacker's side");
});

test("Overtake never fires when the roll fails", () => {
  const state = fresh(() => 0.99); // rng() < chance never succeeds
  const y = state.map.laneYs[0];
  addUnit(state, "h04I", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.equal(victim.side, "ai");
});

test("Splash Attack (netherdrake) adds its flat bonus damage to the direct hit", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01D", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 500, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  const dealt = victim.maxHp - victim.hp;
  // Base weapon damage alone (44-50) could never reach the +15 splash bonus threshold.
  assert.ok(dealt >= 44 + 15, `expected base damage + 15 splash bonus, got ${dealt}`);
});

test("Line Damage (Infernal Tank) adds a flat 60 spell-damage bonus to the primary target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01E", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 600, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });

  // Infernal Tank is a ranged siege unit; its shot travels as a projectile.
  for (let i = 0; i < 40; i++) {
    tick(state, 0.05);
    if (victim.hp < victim.maxHp) break;
  }

  const dealt = victim.maxHp - victim.hp;
  // Weapon damage alone (69-90, armor-mitigated) could never reach this high;
  // the flat 60 spell-damage bonus (mitigated separately as spell damage) must
  // have landed on top of it.
  assert.ok(dealt > 90, `expected base damage + line-damage bonus to exceed max weapon roll, got ${dealt}`);
});

// Void Walker is ranged (its bolt travels as a projectile), so each hit needs several
// ticks to land; run until HP changes, then reset the attack cooldown to force the next shot.
function tickUntilDamaged(state, victim, maxTicks = 40) {
  const before = victim.hp;
  for (let i = 0; i < maxTicks; i++) {
    tick(state, 0.05);
    if (victim.hp !== before) return true;
  }
  return false;
}

test("Incinerate (Void Walker) deals growing bonus damage on consecutive hits against the same target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const walker = addUnit(state, "n019", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 600, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });
  walker.target = { type: "unit", id: victim.id };

  assert.ok(tickUntilDamaged(state, victim), "first hit must land");
  const afterFirst = victim.maxHp - victim.hp;
  walker.attackTimer = 0;
  assert.ok(tickUntilDamaged(state, victim), "second hit must land");
  const afterSecond = victim.maxHp - victim.hp - afterFirst;

  assert.ok(
    afterSecond > afterFirst,
    `second hit (${afterSecond}) should exceed the first (${afterFirst}) by the +7 stack bonus`,
  );
});

test("Incinerate resets its stack when the attacker switches targets", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const walker = addUnit(state, "n019", "player", 500, y, { attackTimer: 0 });
  const first = addUnit(state, "footman", "ai", 600, y, {
    id: "first",
    hp: 100000,
    maxHp: 100000,
  });

  assert.ok(tickUntilDamaged(state, first));
  assert.equal(walker.incinerateStacks, 1);

  // Remove the first target so the walker is forced to retarget naturally onto the second.
  state.units.splice(state.units.indexOf(first), 1);
  walker.target = null;
  walker.attackTimer = 0;
  const second = addUnit(state, "footman", "ai", 620, y, {
    id: "second",
    hp: 100000,
    maxHp: 100000,
  });
  assert.ok(tickUntilDamaged(state, second));

  assert.equal(walker.incinerateStacks, 1, "stacks must reset when the target changes");
});

test("incinerateExplosionDamageAt: full damage inside the inner radius, half inside the outer, none beyond", () => {
  assert.equal(incinerateExplosionDamageAt(0, 30, 80, 40), 80);
  assert.equal(incinerateExplosionDamageAt(29, 30, 80, 40), 80);
  assert.equal(incinerateExplosionDamageAt(35, 30, 80, 40), 40);
  assert.equal(incinerateExplosionDamageAt(45, 30, 80, 40), 0);
});

test("Incinerate explodes on kill, dealing AoE damage to a nearby bystander enemy", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const walker = addUnit(state, "n019", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 560, y, { id: "victim", hp: 1 });
  // Close enough to fall inside the explosion's outer ring even after the
  // victim's small pre-death approach shuffle.
  const bystander = addUnit(state, "footman", "ai", 560 + aoeRadius(60), y, {
    id: "bystander",
    hp: 100000,
    maxHp: 100000,
  });
  walker.target = { type: "unit", id: victim.id };

  let died = false;
  for (let i = 0; i < 40; i++) {
    tick(state, 0.05);
    if (!state.units.some((u) => u.id === "victim")) {
      died = true;
      break;
    }
  }

  assert.ok(died, "victim must die to the attack");
  assert.ok(
    bystander.hp < bystander.maxHp,
    "nearby enemy must take Incinerate explosion damage",
  );
});

test("Fan of Spikes (Corrupted Annihilator) Impale corridor hits front ground units and stuns", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  // Freeze auto-attacks so only Fan of Spikes can damage the probes.
  const annihilator = addUnit(state, "n027", "player", 500, y, {
    attackTimer: 999,
  });
  const groundFoe = addUnit(state, "footman", "ai", 500 + aoeRadius(150), y, {
    id: "ground",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });
  const behindFoe = addUnit(state, "footman", "ai", 500 - aoeRadius(150), y, {
    id: "behind",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });
  const flyingFoe = addUnit(state, "gryphon_rider", "ai", 500 + aoeRadius(150), y + 5, {
    id: "flying",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
    moveSpeed: 0,
  });

  tick(state, 0.05);
  for (let i = 0; i < 40 && state.travelingWaves?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(annihilator.spellCds.fan_of_spikes > 0, "Fan of Spikes must go on cooldown");
  assert.ok(
    groundFoe.hp < groundFoe.maxHp,
    "ground enemy on the Impale path must take Fan of Spikes damage",
  );
  assert.ok(groundFoe.statuses.stun > 0, "ground enemy must be stunned");
  assert.equal(
    behindFoe.hp,
    behindFoe.maxHp,
    "enemy behind the caster must miss the Impale corridor",
  );
  assert.equal(
    flyingFoe.hp,
    flyingFoe.maxHp,
    "flying enemy must be untouched (Fan of Spikes only impales ground units)",
  );
});

test("Gaze of Corruption (Eye of Corruption) globally lowers enemy armor by 6, regardless of distance", () => {
  const state = fresh();
  // Placed far from the victim to prove the aura is map-wide, not a local footprint.
  addBuilding(state, "h04T", "player", 200, 200);
  const victim = addUnit(state, "footman", "ai", 5000, 5000);
  const baselineArmor = state.ai.unitsById.footman.armor;

  const stats = effectiveUnitStats(state, victim);

  assert.equal(stats.armor, baselineArmor - 6);
  assert.equal(stats.spellDamageTakenBonus, 0.12);
});

test("Gaze of Corruption does not affect the Corrupted's own units", () => {
  const state = fresh();
  addBuilding(state, "h04T", "player", 200, 200);
  const ally = addUnit(state, "n01H", "player", 5000, 5000);
  const baselineArmor = state.player.unitsById.n01H.armor;

  const stats = effectiveUnitStats(state, ally);

  assert.equal(stats.armor, baselineArmor);
  assert.equal(stats.spellDamageTakenBonus, 0);
});

test("Gaze of Corruption's +12% spell-damage-taken bonus increases actual spell damage dealt", () => {
  const state = fresh();
  addBuilding(state, "h04T", "player", 200, 200);
  const y = state.map.laneYs[0];
  const walker = addUnit(state, "n019", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 600, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  for (let i = 0; i < 40; i++) {
    tick(state, 0.05);
    if (victim.hp < victim.maxHp) break;
  }

  const dealtWithAura = victim.maxHp - victim.hp;

  const control = fresh();
  const controlWalker = addUnit(control, "n019", "player", 500, y, { attackTimer: 0 });
  const controlVictim = addUnit(control, "footman", "ai", 600, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });
  for (let i = 0; i < 40; i++) {
    tick(control, 0.05);
    if (controlVictim.hp < controlVictim.maxHp) break;
  }
  const dealtWithoutAura = controlVictim.maxHp - controlVictim.hp;

  assert.ok(
    dealtWithAura > dealtWithoutAura,
    `Gaze of Corruption should increase spell damage taken (with=${dealtWithAura}, without=${dealtWithoutAura})`,
  );
});
