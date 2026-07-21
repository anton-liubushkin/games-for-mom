import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { damageAfterArmor } from "../js/engine/combat.js";
import { createGame, COMBAT_RANGE_SCALE, effectiveRange, tick, tryPlaceBuilding } from "../js/engine/game.js";
import { baseFrontX, laneYAt } from "../js/engine/map.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function sequenceRng(values) {
  let calls = 0;
  const rng = () => {
    const value = values[Math.min(calls, values.length - 1)] ?? 0.99;
    calls += 1;
    return value;
  };
  rng.calls = () => calls;
  return rng;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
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

function combatFixtureX(state, x) {
  if (
    x >= baseFrontX(state.map, "player") &&
    x <= baseFrontX(state.map, "ai")
  ) {
    return x;
  }
  return state.map.width / 2 + (x - 600);
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state.unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    x: combatFixtureX(state, x),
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

function stopMovement(state, ...defIds) {
  for (const id of defIds) {
    for (const side of ["player", "ai"]) {
      state[side].unitsById[id] = {
        ...state[side].unitsById[id],
        moveSpeed: 0,
      };
    }
  }
}

function weaponReach(state, defId, fromX, fraction = 0.85) {
  const range = effectiveRange(state.unitsById[defId], state.map.width);
  return combatFixtureX(state, fromX) + Math.max(33, range * fraction);
}

// Authored splash/cleave AoE fields are diameters — halve before scaling.
function scaledSplashOffset(radiusCf, fraction) {
  return (radiusCf / 2) * COMBAT_RANGE_SCALE * fraction;
}

function scaledReachFromCf(state, rangeCf, fromX, fraction = 0.85) {
  const range = effectiveRange({ range: rangeCf }, state.map.width);
  return combatFixtureX(state, fromX) + Math.max(33, range * fraction);
}

function runUntilProjectilesResolve(state, limit = 200, pinned = []) {
  for (let i = 0; i < limit && state.projectiles.length; i += 1) {
    for (const { unit, x, y } of pinned) {
      unit.x = x;
      unit.y = y;
    }
    tick(state, 0.05);
  }
  assert.equal(state.projectiles.length, 0, "projectile should resolve");
}

function fireAndResolve(state, pinned = []) {
  for (const { unit, x, y } of pinned) {
    unit.x = x;
    unit.y = y;
  }
  tick(state, 0.05);
  runUntilProjectilesResolve(state, 200, pinned);
}

function closeTo(actual, expected, message, epsilon = 1e-8) {
  assert.ok(
    Math.abs(actual - expected) < epsilon,
    `${message ?? "values differ"}: expected ${expected}, got ${actual}`,
  );
}

function expectedDamage(amount, attackType, targetDefinition) {
  return damageAfterArmor(
    amount,
    attackType,
    targetDefinition.armorType,
    combatTable,
    targetDefinition.armor,
  );
}

test("createGame injects the deterministic combat RNG", () => {
  const rng = sequenceRng([0.5]);
  const state = fresh(rng);
  assert.equal(state.rng, rng);
});

test("Bash rolls once on a resolved hit and applies bonus damage plus full stun duration", () => {
  const rng = sequenceRng([0]);
  const state = fresh(rng);
  stopMovement(state, "crusader", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "crusader", "player", 600, y);
  const victim = addUnit(state, "footman", "ai", 630, y);
  attacker.target = { type: "unit", id: victim.id };

  tick(state, 0.05);

  const dealt = 2000 - victim.hp;
  closeTo(
    dealt,
    expectedDamage(59.5 + 25, "hero", state.unitsById.footman),
    "bash hit damage",
  );
  assert.equal(victim.statuses.stun, 2);
  assert.equal(rng.calls(), 1);

  state.units = state.units.filter((unit) => unit.id !== attacker.id);
  for (let i = 0; i < 39; i += 1) tick(state, 0.05);
  closeTo(victim.statuses.stun, 0.05, "stun remaining before expiry");
  tick(state, 0.05);
  assert.equal(Object.hasOwn(victim.statuses, "stun"), false);
});

test("Bash miss deals normal damage without stun and rolls once", () => {
  const rng = sequenceRng([0.9]);
  const state = fresh(rng);
  stopMovement(state, "crusader", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "crusader", "player", 600, y);
  const victim = addUnit(state, "footman", "ai", 630, y);
  attacker.target = { type: "unit", id: victim.id };

  tick(state, 0.05);

  closeTo(
    2000 - victim.hp,
    expectedDamage(59.5, "hero", state.unitsById.footman),
    "ordinary hit damage",
  );
  assert.equal(Object.hasOwn(victim.statuses, "stun"), false);
  assert.equal(rng.calls(), 1);
});

test("projectile attacker procs do not roll when the target leaves the impact point", () => {
  const rng = sequenceRng([0, 0]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const victim = addUnit(
    state,
    "footman",
    "ai",
    weaponReach(state, "gryphon_rider", 600),
    y,
  );
  attacker.target = { type: "unit", id: victim.id };

  tick(state, 0.05);
  assert.equal(state.projectiles.length, 1);
  victim.x += 300;
  runUntilProjectilesResolve(state);

  assert.equal(victim.hp, 2000);
  assert.equal(rng.calls(), 0);
  assert.equal(Object.hasOwn(victim.statuses, "stun"), false);
});

test("launch snapshot resolves Bash and Chain Lightning once after the source dies", () => {
  const rng = sequenceRng([0, 0]);
  const state = fresh(rng);
  state.unitsById.gryphon_rider = {
    ...state.unitsById.gryphon_rider,
    abilities: state.unitsById.gryphon_rider.abilities.map((ability) =>
      ability.id === "bash" || ability.id === "chain_lightning"
        ? { ...ability, chance: 1 }
        : ability,
    ),
  };
  stopMovement(state, "gryphon_rider", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const primaryX = weaponReach(state, "gryphon_rider", 600);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const bounce = addUnit(state, "footman", "ai", primaryX + 15, y);
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);
  assert.equal(state.projectiles.length, 1);
  state.unitsById.gryphon_rider = {
    ...state.unitsById.gryphon_rider,
    damage: 1,
    abilities: state.unitsById.gryphon_rider.abilities.map((ability) => ({
      ...ability,
      chance: 0,
      firstTargetDamage: 1,
    })),
  };
  state.units = state.units.filter((unit) => unit.id !== attacker.id);
  runUntilProjectilesResolve(state);

  closeTo(
    2000 - primary.hp,
    expectedDamage(46 + 25, "magic", state.unitsById.footman) +
      expectedDamage(150, "spells", state.unitsById.footman),
    "dead-source Bash and first chain target",
  );
  closeTo(
    2000 - bounce.hp,
    expectedDamage(112.5, "spells", state.unitsById.footman),
    "dead-source chain bounce",
  );
  // Chain Lightning travels as a ballistic missile after Bash applies stun;
  // stun decays for every tick spent in flight (WC3-calibrated ~1800 wu/s).
  assert.ok(
    primary.statuses.stun > 1.5 && primary.statuses.stun < 2,
    `dead-source stun after chain travel time: got ${primary.statuses.stun}`,
  );
  assert.equal(
    state.fx.filter((fx) => fx.type === "chain-lightning").length,
    2,
  );
  assert.equal(rng.calls(), 2);
});

test("launch snapshot resolves Critical Strike and splash once after the source dies", () => {
  const rng = sequenceRng([0]);
  const state = fresh(rng);
  state.unitsById.heavy_gunner = {
    ...state.unitsById.heavy_gunner,
    abilities: state.unitsById.heavy_gunner.abilities.map((ability) =>
      ability.id === "critical_strike"
        ? { ...ability, chance: 1 }
        : ability,
    ),
  };
  stopMovement(state, "heavy_gunner", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "heavy_gunner", "player", 600, y);
  const primaryX = weaponReach(state, "heavy_gunner", 600, 0.98);
  const splash = scaledSplashOffset(180, 1);
  const halfX = primaryX + splash * 0.5;
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const halfRadius = addUnit(state, "footman", "ai", halfX, y);
  const pins = [
    { unit: primary, x: primaryX, y },
    { unit: halfRadius, x: halfX, y },
  ];
  for (const pin of pins) {
    pin.unit.x = pin.x;
    pin.unit.y = pin.y;
  }
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);
  assert.equal(state.projectiles.length, 1);
  state.unitsById.heavy_gunner = {
    ...state.unitsById.heavy_gunner,
    damage: 1,
    abilities: state.unitsById.heavy_gunner.abilities.map((ability) => ({
      ...ability,
      chance: 0,
      radius: 1,
    })),
  };
  state.units = state.units.filter((unit) => unit.id !== attacker.id);
  runUntilProjectilesResolve(state, 200, pins);

  closeTo(
    2000 - primary.hp,
    expectedDamage(79.5 * 2, "pierce", state.unitsById.footman),
    "dead-source critical",
  );
  const halfSplash = 2000 - halfRadius.hp;
  assert.ok(halfSplash > 0, "dead-source splash still damages nearby units");
  assert.ok(
    halfSplash <=
      expectedDamage(79.5 * 0.5, "pierce", state.unitsById.footman) + 1e-6,
    "splash falloff never exceeds the half-radius cap",
  );
  assert.equal(rng.calls(), 1);
});

test("Critical Strike uses one roll and multiplies only a successful attack", () => {
  for (const [roll, multiplier] of [[0, 1.5], [0.9, 1]]) {
    const rng = sequenceRng([roll]);
    const state = fresh(rng);
    stopMovement(state, "sniper", "footman");
    const y = state.map.laneYs[0];
    const attacker = addUnit(state, "sniper", "player", 600, y);
    const victim = addUnit(
      state,
      "footman",
      "ai",
      weaponReach(state, "sniper", 600),
      y,
    );
    attacker.target = { type: "unit", id: victim.id };

    fireAndResolve(state);

    closeTo(
      2000 - victim.hp,
      expectedDamage(33.5 * multiplier, "pierce", state.unitsById.footman),
      `critical roll ${roll}`,
    );
    assert.equal(rng.calls(), 1);
  }
});

test("Air Critical Strike multiplies air hits but never rolls for ground targets", () => {
  const airRng = sequenceRng([0]);
  const airState = fresh(airRng);
  stopMovement(airState, "marksman", "gryphon_rider");
  const y = airState.map.laneYs[0];
  const marksman = addUnit(airState, "marksman", "player", 600, y);
  const air = addUnit(
    airState,
    "gryphon_rider",
    "ai",
    weaponReach(airState, "marksman", 600),
    y,
  );
  marksman.target = { type: "unit", id: air.id };

  fireAndResolve(airState);

  closeTo(
    2000 - air.hp,
    expectedDamage(68.5 * 3, "pierce", airState.unitsById.gryphon_rider),
    "air critical damage",
  );
  assert.equal(airRng.calls(), 1);

  const groundRng = sequenceRng([0]);
  const groundState = fresh(groundRng);
  groundState.unitsById.marksman = {
    ...groundState.unitsById.marksman,
    canAttackGround: true,
  };
  stopMovement(groundState, "marksman", "footman");
  const groundMarksman = addUnit(groundState, "marksman", "player", 600, y);
  const ground = addUnit(
    groundState,
    "footman",
    "ai",
    weaponReach(groundState, "marksman", 600),
    y,
  );
  groundMarksman.target = { type: "unit", id: ground.id };

  fireAndResolve(groundState);

  closeTo(
    2000 - ground.hp,
    expectedDamage(68.5, "pierce", groundState.unitsById.footman),
    "ground non-critical damage",
  );
  assert.equal(groundRng.calls(), 0);
});

test("runtime uses the first valid data-driven attack profile only", () => {
  const rng = sequenceRng([0.9]);
  const state = fresh(rng);
  state.unitsById.marksman = {
    ...state.unitsById.marksman,
    attacks: state.unitsById.marksman.attacks.map((profile, index) =>
      index === 0
        ? { ...profile, target: "ground" }
        : {
            ...profile,
            damage: 28,
            averageDamage: 28,
            cooldown: 1,
          },
    ),
  };
  stopMovement(state, "marksman", "gryphon_rider");
  const y = state.map.laneYs[0];
  const marksman = addUnit(state, "marksman", "player", 600, y);
  const air = addUnit(
    state,
    "gryphon_rider",
    "ai",
    scaledReachFromCf(state, 500, 600),
    y,
  );
  marksman.target = { type: "unit", id: air.id };

  fireAndResolve(state);

  closeTo(
    2000 - air.hp,
    expectedDamage(28, "pierce", state.unitsById.gryphon_rider),
    "short-range fallback profile",
  );
  assert.equal(rng.calls(), 1);
});

test("frontal Cleaving Attack damages nearby ground enemies and excludes the primary", () => {
  const rng = sequenceRng([0.9]);
  const state = fresh(rng);
  stopMovement(state, "crusader", "footman", "gryphon_rider");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "crusader", "player", 600, y);
  const primary = addUnit(state, "footman", "ai", 614, y);
  const nearby = addUnit(state, "footman", "ai", 616, y + 3);
  const behind = addUnit(state, "footman", "ai", 560, y);
  const air = addUnit(state, "gryphon_rider", "ai", 615, y - 10);
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  closeTo(
    2000 - primary.hp,
    expectedDamage(59.5, "hero", state.unitsById.footman),
    "primary must not take cleave twice",
  );
  closeTo(
    2000 - nearby.hp,
    expectedDamage(59.5 * 0.25, "hero", state.unitsById.footman),
    "nearby cleave damage",
  );
  assert.equal(behind.hp, 2000);
  assert.equal(air.hp, 2000);
});

test("Holy Warrior nearby cleave uses its data percentage within its 225 AoE (CFDE A0AD aare)", () => {
  const rng = sequenceRng([0.9]);
  const state = fresh(rng);
  stopMovement(state, "holy_warrior", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "holy_warrior", "player", 600, y);
  const primary = addUnit(state, "footman", "ai", 630, y);
  const nearby = addUnit(state, "footman", "ai", 645, y);
  const outside = addUnit(
    state,
    "footman",
    "ai",
    630 + scaledSplashOffset(225, 1) + 10,
    y,
  );
  attacker.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  closeTo(
    2000 - nearby.hp,
    expectedDamage(134.5 * 0.4, "hero", state.unitsById.footman),
    "holy cleave damage",
  );
  assert.equal(outside.hp, 2000);
});

test("Chain Lightning follows nearest unique enemies, falls off, caps at five, and emits FX", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const enemies = [630, 650, 670, 690, 710, 730].map((x, index) =>
    addUnit(state, "footman", "ai", x, y + (index % 2), { id: `enemy_${index}` }),
  );
  const ally = addUnit(state, "footman", "player", 640, y, {
    id: "ally",
    attackTimer: 999,
  });
  attacker.target = { type: "unit", id: enemies[0].id };

  fireAndResolve(state);

  const normalHit = expectedDamage(46, "magic", state.unitsById.footman);
  const spellDamage = (amount) =>
    expectedDamage(amount, "spells", state.unitsById.footman);
  closeTo(2000 - enemies[0].hp, normalHit + spellDamage(150), "chain first target");
  for (let i = 1; i < 5; i += 1) {
    closeTo(
      2000 - enemies[i].hp,
      spellDamage(150 * 0.75 ** i),
      `chain bounce ${i}`,
    );
  }
  assert.equal(enemies[5].hp, 2000);
  assert.equal(ally.hp, 2000);
  assert.equal(
    state.fx.filter((fx) => fx.type === "chain-lightning").length,
    5,
  );
  assert.equal(rng.calls(), 2);
});

test("Chain Lightning uses full scaled bounce range across lanes", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman");
  // Near the player base bulge≈0 and there is no midforest, so a Y offset within
  // bounce range stays walkable (midfield lane gap exceeds bounceRange).
  const anchorX = 300;
  const top = laneYAt(state.map, 0, anchorX);
  const attacker = addUnit(state, "gryphon_rider", "player", anchorX, top);
  const primaryX = weaponReach(state, "gryphon_rider", anchorX);
  const bounceRange = 500 * COMBAT_RANGE_SCALE;
  const primary = addUnit(
    state,
    "footman",
    "ai",
    primaryX,
    laneYAt(state.map, 0, primaryX),
    { id: "primary" },
  );
  // Place relative to the primary's actual XY so lane curvature cannot push
  // the hop just outside the scaled bounce circle (200px).
  const crossLaneInside = addUnit(
    state,
    "footman",
    "ai",
    primaryX + bounceRange * 0.55,
    primary.y + bounceRange * 0.55,
    {
      id: "cross-lane-inside",
      lane: 1,
    },
  );
  const crossLaneOutside = addUnit(
    state,
    "footman",
    "ai",
    primaryX + bounceRange * 2.5,
    top + bounceRange * 2.2,
    {
      id: "cross-lane-outside",
      lane: 1,
    },
  );
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state);

  assert.ok(
    crossLaneInside.hp < 2000,
    "cross-lane enemy at the full scaled bounce range should chain",
  );
  assert.equal(
    crossLaneOutside.hp,
    2000,
    "cross-lane enemy beyond scaled bounce range from every prior hit must be excluded",
  );
  assert.equal(
    state.fx.filter((fx) => fx.type === "chain-lightning").length,
    2,
  );
});

test("Chain Lightning miss consumes one chance roll and creates no spell damage or FX", () => {
  const rng = sequenceRng([0.9, 0.9]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const primaryX = weaponReach(state, "gryphon_rider", 600);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const nearby = addUnit(state, "footman", "ai", primaryX + 15, y);
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state);

  closeTo(
    2000 - primary.hp,
    expectedDamage(46, "magic", state.unitsById.footman),
    "ordinary gryphon hit",
  );
  assert.equal(nearby.hp, 2000);
  assert.equal(state.fx.some((fx) => fx.type === "chain-lightning"), false);
  assert.equal(rng.calls(), 2);
});

test("Defender Evade proc negates a melee attack while a miss takes normal damage", () => {
  for (const [roll, evaded] of [[0, true], [0.9, false]]) {
    const rng = sequenceRng([roll]);
    const state = fresh(rng);
    stopMovement(state, "footman", "defender");
    const y = state.map.laneYs[0];
    const attacker = addUnit(state, "footman", "player", 600, y);
    const defender = addUnit(state, "defender", "ai", 630, y);
    attacker.target = { type: "unit", id: defender.id };

    tick(state, 0.05);

    const expected = evaded
      ? 0
      : expectedDamage(24, "normal", state.unitsById.defender);
    closeTo(2000 - defender.hp, expected, `evade roll ${roll}`);
    assert.equal(rng.calls(), 1);
  }
});

test("Defend reduces non-reflected ranged damage by 60 percent", () => {
  const rng = sequenceRng([0.9, 0.9]);
  const state = fresh(rng);
  state.unitsById.footman = {
    ...state.unitsById.footman,
    damage: 100,
    attackType: "pierce",
    range: 500,
    canAttackAir: true,
  };
  stopMovement(state, "footman", "defender");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "player", 600, y);
  const defender = addUnit(
    state,
    "defender",
    "ai",
    weaponReach(state, "footman", 600),
    y,
  );
  attacker.target = { type: "unit", id: defender.id };

  fireAndResolve(state);

  closeTo(
    2000 - defender.hp,
    expectedDamage(100, "pierce", state.unitsById.defender) * 0.4,
    "defend ranged reduction",
  );
  assert.equal(rng.calls(), 2);
});

test("Defend reflects Pierce projectiles to a living attacker and negates the hit", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  state.unitsById.footman = {
    ...state.unitsById.footman,
    damage: 100,
    attackType: "pierce",
    range: 500,
    canAttackAir: true,
  };
  stopMovement(state, "footman", "defender");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "player", 600, y);
  const defender = addUnit(
    state,
    "defender",
    "ai",
    weaponReach(state, "footman", 600),
    y,
  );
  attacker.target = { type: "unit", id: defender.id };

  fireAndResolve(state);

  assert.equal(defender.hp, 2000);
  closeTo(
    2000 - attacker.hp,
    expectedDamage(100, "pierce", state.unitsById.footman),
    "reflected damage",
  );
  assert.equal(rng.calls(), 2);
});

test("Defend blocks tower Pierce projectiles without damaging the building", () => {
  // WC3/CFDE native Defend (Adef): unit pierce reflects to source;
  // building pierce only deals no damage (patch 1.17 / DefendDeflection).
  const rng = sequenceRng([0, 0.9, 0]);
  const state = fresh(rng);
  stopMovement(state, "defender");
  const placed = tryPlaceBuilding(state, "player", "watch_tower", {
    col: 0,
    row: 0,
  });
  assert.equal(placed.ok, true);
  const tower = placed.building;
  tower.attackTimer = 0;
  const defender = addUnit(
    state,
    "defender",
    "ai",
    tower.x + state.map.cellSize,
    tower.y,
    { x: tower.x + state.map.cellSize },
  );
  const towerHp = tower.hp;
  state.unitIndex = null;

  tick(state, 0.05);
  runUntilProjectilesResolve(state);

  assert.equal(defender.hp, 2000, "reflected tower shot deals no damage to defender");
  assert.equal(tower.hp, towerHp, "towers do not take reflected Defend damage");
  assert.equal(rng.calls(), 3);
});

test("Defend reflects a dead source projectile without return damage", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  state.unitsById.footman = {
    ...state.unitsById.footman,
    damage: 100,
    attackType: "pierce",
    range: 500,
    canAttackAir: true,
  };
  stopMovement(state, "footman", "defender");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "player", 600, y);
  const defender = addUnit(
    state,
    "defender",
    "ai",
    weaponReach(state, "footman", 600, 0.98),
    y,
  );
  attacker.target = { type: "unit", id: defender.id };

  tick(state, 0.05);
  assert.equal(state.projectiles.length, 1);
  state.units = state.units.filter((unit) => unit.id !== attacker.id);
  runUntilProjectilesResolve(state);

  assert.equal(defender.hp, 2000);
  assert.equal(attacker.hp, 2000);
  assert.equal(rng.calls(), 2);
});

test("Defend does not reflect melee Pierce damage", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  state.unitsById.footman = {
    ...state.unitsById.footman,
    damage: 100,
    attackType: "pierce",
  };
  stopMovement(state, "footman", "defender");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "footman", "player", 600, y);
  const defender = addUnit(state, "defender", "ai", 630, y);
  attacker.target = { type: "unit", id: defender.id };

  tick(state, 0.05);

  closeTo(
    2000 - defender.hp,
    expectedDamage(100, "pierce", state.unitsById.defender),
    "melee pierce damage",
  );
  assert.equal(attacker.hp, 2000);
  assert.equal(rng.calls(), 1);
});

test("Defend spell reduction applies once to Chain Lightning and never reflects it", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman", "defender");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const primaryX = weaponReach(state, "gryphon_rider", 600);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const defender = addUnit(state, "defender", "ai", primaryX + 15, y);
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state);

  closeTo(
    2000 - defender.hp,
    expectedDamage(112.5, "spells", state.unitsById.defender) * 0.5,
    "defend spell reduction",
  );
  assert.equal(attacker.hp, 2000);
  assert.equal(rng.calls(), 2);
});

test("Holy Warrior legendary spell resistance reduces spell damage once by 70 percent", () => {
  const rng = sequenceRng([0.9, 0]);
  const state = fresh(rng);
  stopMovement(state, "gryphon_rider", "footman", "holy_warrior");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "gryphon_rider", "player", 600, y);
  const primaryX = weaponReach(state, "gryphon_rider", 600);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const holyWarrior = addUnit(state, "holy_warrior", "ai", primaryX + 15, y);
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state);

  closeTo(
    2000 - holyWarrior.hp,
    damageAfterArmor(
      112.5,
      "spells",
      state.unitsById.holy_warrior.armorType,
      combatTable,
      state.unitsById.holy_warrior.armor + 9,
    ) * 0.3,
    "legendary spell resistance",
  );
});

test("Heavy Gunner data splash uses WC3 half/quarter rings and excludes the primary", () => {
  const rng = sequenceRng([0.9]);
  const state = fresh(rng);
  stopMovement(state, "heavy_gunner", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "heavy_gunner", "player", 600, y);
  const primaryX = weaponReach(state, "heavy_gunner", 600);
  // h0A2: full 50 / half 120 / quarter 180
  const halfRing = scaledSplashOffset(120, 0.9);
  const quarterRing = scaledSplashOffset(180, 0.9);
  const outsideX = primaryX + scaledSplashOffset(180, 1.1);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const halfVictim = addUnit(state, "footman", "ai", primaryX + halfRing, y);
  const quarterVictim = addUnit(
    state,
    "footman",
    "ai",
    primaryX + quarterRing,
    y,
  );
  const outside = addUnit(state, "footman", "ai", outsideX, y);
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state, [
    { unit: primary, x: primaryX, y },
    { unit: halfVictim, x: primaryX + halfRing, y },
    { unit: quarterVictim, x: primaryX + quarterRing, y },
    { unit: outside, x: outsideX, y },
  ]);

  closeTo(
    2000 - primary.hp,
    expectedDamage(79.5, "pierce", state.unitsById.footman),
    "heavy gunner primary",
  );
  closeTo(
    2000 - halfVictim.hp,
    expectedDamage(79.5 * 0.5, "pierce", state.unitsById.footman),
    "heavy gunner medium ring",
  );
  closeTo(
    2000 - quarterVictim.hp,
    expectedDamage(79.5 * 0.25, "pierce", state.unitsById.footman),
    "heavy gunner outer ring",
  );
  assert.equal(outside.hp, 2000);
  assert.equal(rng.calls(), 1);
});

test("Mortar data splash uses WC3 rings while retaining siege damage rules", () => {
  const state = fresh();
  stopMovement(state, "mortar", "footman");
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "mortar", "player", 600, y);
  const primaryX = weaponReach(state, "mortar", 600);
  // hmtm: full 25 / half 130 / quarter 220
  const halfRing = scaledSplashOffset(130, 0.9);
  const outsideX = primaryX + scaledSplashOffset(220, 1.1);
  const primary = addUnit(state, "footman", "ai", primaryX, y);
  const halfVictim = addUnit(state, "footman", "ai", primaryX + halfRing, y);
  const outside = addUnit(state, "footman", "ai", outsideX, y);
  attacker.target = { type: "unit", id: primary.id };

  fireAndResolve(state, [
    { unit: primary, x: primaryX, y },
    { unit: halfVictim, x: primaryX + halfRing, y },
    { unit: outside, x: outsideX, y },
  ]);

  closeTo(
    2000 - primary.hp,
    expectedDamage(67, "siege", state.unitsById.footman),
    "mortar primary",
  );
  closeTo(
    2000 - halfVictim.hp,
    expectedDamage(67 * 0.5, "siege", state.unitsById.footman),
    "mortar medium ring",
  );
  assert.equal(outside.hp, 2000);
});
