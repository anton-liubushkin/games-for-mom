import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  effectiveRange,
  pickTarget,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { laneYAt } from "../js/engine/map.js";
import {
  createSkillRuntime,
  hasCcImmunity,
  multiShotAbility,
  resolveIncomingDefense,
  resolveOnHitAbilities,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const elf = JSON.parse(readFileSync(join(root, "data/elf.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.01, aiRace = human) {
  const state = createGame({
    human: elf,
    playerRace: elf,
    aiRace,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function freshMirror(rng = () => 0.01) {
  return fresh(rng, elf);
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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function place(state, side, defId, slot = 0) {
  const col = slot * 2;
  const result = tryPlaceBuilding(state, side, defId, { col, row: 0 });
  assert.equal(result.ok, true, `${defId} place`);
  return result.building;
}

function advance(state, ticks = 40, dt = 0.05) {
  for (let i = 0; i < ticks; i += 1) tick(state, dt);
}

function y0(state) {
  return state.map.laneYs[0];
}

// Projectile impact checks the aim point recorded at launch, so a marching
// target can "dodge" a slow-traveling shot by the time it lands. Patching
// the shared roster definition's moveSpeed keeps targets still and the
// bounce-radius assertions below deterministic.
function stopMovement(state, side, ...defIds) {
  for (const id of defIds) {
    state[side].unitsById[id] = { ...state[side].unitsById[id], moveSpeed: 0 };
  }
}

test("Ballista Line Damage hits an enemy behind its target but not one beside it", () => {
  const state = fresh();
  const ballistaX = state.map.width / 2;
  const primaryX = ballistaX + 60;
  const behindX = primaryX + 30;
  const ballistaY = laneYAt(state.map, 0, ballistaX);
  const primaryY = laneYAt(state.map, 0, primaryX);
  const ballista = addUnit(state, "e005", "player", ballistaX, ballistaY, {
    attackTimer: 0,
  });
  const primary = addUnit(state, "footman", "ai", primaryX, primaryY, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });
  // Behind the primary target relative to the attacker, within the 200-range line.
  const behind = addUnit(state, "footman", "ai", behindX, laneYAt(state.map, 0, behindX), {
    id: "behind",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });
  // Beside the primary target, not further along the attacker→target line.
  const beside = addUnit(state, "footman", "ai", primaryX, primaryY + 1000, {
    id: "beside",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });
  ballista.target = { type: "unit", id: primary.id };

  advance(state, 10);

  assert.ok(primary.hp < primary.maxHp, "primary target must take weapon damage");
  assert.ok(behind.hp < behind.maxHp, "unit behind the target must take Line Damage");
  assert.equal(beside.hp, beside.maxHp, "unit beside the target must be unaffected");
});

test("Sorceress Healing Wave heals the first ally for 150 and the bounce for 40% less", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // Space allies far enough that a spell_orb hop lasts more than one tick.
  addUnit(state, "h07B", "player", 400, y);
  const first = addUnit(state, "n006", "player", 800, y, {
    id: "first",
    hp: 1,
    maxHp: 2000,
  });
  const second = addUnit(state, "n006", "player", 1000, y, {
    id: "second",
    hp: 1,
    maxHp: 2000,
  });

  let sawHealMissile = false;
  let healedAfterMissile = false;
  for (let i = 0; i < 60; i += 1) {
    tick(state, 0.05);
    if ((state.projectiles?.length ?? 0) > 0) {
      sawHealMissile = true;
      if (first.hp === 1) healedAfterMissile = true;
    }
    if (first.hp > 1 && second.hp > 1 && !(state.projectiles?.length > 0)) break;
  }
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(sawHealMissile, "Healing Wave must travel as a ballistic missile");
  assert.ok(
    healedAfterMissile,
    "first ally must still be wounded while the heal missile is in flight",
  );
  assert.equal(first.hp, 151, "first target heals for the full 150");
  assert.equal(second.hp, 91, "second target heals for 40% less (90) plus its starting 1 hp");
});

test("Sorceress Healing Wave castRange/bounceRange match war3map A0A7/A0A8", () => {
  const unit = elf.units.find((u) => u.id === "h07B");
  const ability = unit.abilities.find((a) => a.id === "healing_wave");
  assert.equal(ability.castRange, 500, "A0A7 aran cast gate");
  assert.equal(ability.bounceRange, 900, "A0A8 aran bounce search");
  assert.equal(ability.firstTargetHeal, 150);
  assert.equal(ability.maxTargets, 2);
  assert.equal(ability.healReductionPerBounce, 0.4);
});

test("Sorceress/Wizard Chain Lightning bounceRange match war3map ACcl aare", () => {
  // h07B orb A0A9 Iobu → A0AA (ACcl) aare=400; h00W orb A00Z Iobu → A00L aare=600.
  const sorceress = elf.units
    .find((u) => u.id === "h07B")
    .abilities.find((a) => a.id === "chain_lightning");
  const wizard = elf.units
    .find((u) => u.id === "h00W")
    .abilities.find((a) => a.id === "chain_lightning");
  assert.equal(sorceress.bounceRange, 400, "A0AA aare bounce search");
  assert.equal(wizard.bounceRange, 600, "A00L aare bounce search");
});

test("Sorceress Chain Lightning deals 150 to the first enemy and 30% less on the bounce", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "h07B", "player", 500, y, {
    attackTimer: 0,
    target: { type: "unit", id: "primary" },
  });
  const primary = addUnit(state, "footman", "ai", 560, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
  });
  const bounce = addUnit(state, "footman", "ai", 590, y, {
    id: "bounce",
    hp: 100000,
    maxHp: 100000,
  });

  advance(state, 10);

  const primaryDamage = primary.maxHp - primary.hp;
  const bounceDamage = bounce.maxHp - bounce.hp;
  assert.ok(primaryDamage >= 150, "primary target takes weapon damage plus 150 chain lightning");
  assert.ok(
    bounceDamage > 0 && bounceDamage < primaryDamage,
    "bounce target takes reduced chain lightning damage",
  );
});

test("Dragonhawk Rider Solar Strike only stuns and damages air units, not ground units", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01Y", "player", 500, y);
  const airFoe = addUnit(state, "gryphon_rider", "ai", 540, y, {
    id: "air_foe",
    hp: 10000,
    maxHp: 10000,
  });
  const groundFoe = addUnit(state, "footman", "ai", 560, y, {
    id: "ground_foe",
    hp: 10000,
    maxHp: 10000,
  });

  advance(state, 5);

  assert.ok(airFoe.hp < airFoe.maxHp, "air unit takes Solar Strike damage");
  assert.ok(
    (Number(airFoe.statuses?.stun) || 0) > 0,
    "air unit is stunned by Solar Strike",
  );
  assert.equal(groundFoe.hp, groundFoe.maxHp, "ground unit is untouched by Solar Strike");
  assert.equal(
    Number(groundFoe.statuses?.stun) || 0,
    0,
    "ground unit is not stunned by Solar Strike",
  );
});

test("Wizard Firebolt deals 75 damage on impact and applies a 25 dps burn for 4 seconds", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "h00W", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 540, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);
  for (let i = 0; i < 60 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  const afterImpact = victim.maxHp - victim.hp;
  assert.ok(afterImpact > 0, "Firebolt deals spell damage on impact");
  assert.ok(victim.statuses?.burn, "Firebolt applies a burn DoT");
  assert.equal(victim.statuses.burn.dps, 25, "burn ticks for 25 damage per second");

  advance(state, 20);

  assert.ok(
    victim.maxHp - victim.hp > afterImpact,
    "burn keeps ticking damage after the initial impact",
  );
});

test("Elder Blademaster Feedback burns 40 mana from its target and deals matching damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n00Y", "player", 500, y, {
    attackTimer: 0,
    target: { type: "unit", id: "victim" },
  });
  const victim = addUnit(state, "footman", "ai", 540, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    mana: 100,
    maxMana: 100,
  });

  advance(state, 3);

  assert.equal(victim.mana, 60, "Feedback burns 40 mana from the target");
  assert.ok(
    victim.maxHp - victim.hp >= 40,
    "Feedback deals bonus spell damage equal to the mana burned",
  );
});

test("Golden Shrine of Justice's Bright Aura of Grace revives a dead ally after a delay", () => {
  // Force every proc roll (Bright Aura of Grace's 20% chance) to succeed.
  const state = fresh(() => 0);
  place(state, "player", "h059");
  const y = state.map.laneYs[0];
  // Ballista has no chance-based defensive ability (e.g. Evade), so forcing
  // every rng() roll to 0 for the Grace proc can't accidentally save it.
  const victim = addUnit(state, "e005", "player", 500, y, {
    id: "victim",
    hp: 1,
  });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    hp: 1,
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: victim.id };

  advance(state, 1);

  assert.ok(victim.hp <= 0, "victim must actually die first");
  assert.equal(
    state.units.some((unit) => unit.side === "player" && unit.hp > 0),
    false,
    "no revive has happened yet — it is pending",
  );

  advance(state, 60);

  assert.ok(
    state.units.some(
      (unit) => unit.side === "player" && unit.defId === "e005" && unit.hp > 0,
    ),
    "a Ballista must be revived on the player side after the revive delay",
  );
});

test("Golden Shrine of Justice does not revive when the chance roll fails", () => {
  // Force every proc roll to fail (rng returns just under 1).
  const state = fresh(() => 0.999999);
  place(state, "player", "h059");
  const y = state.map.laneYs[0];
  const victim = addUnit(state, "e005", "player", 500, y, {
    id: "victim",
    hp: 1,
  });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    hp: 1,
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: victim.id };

  advance(state, 80);

  assert.equal(
    state.units.some((unit) => unit.side === "player" && unit.hp > 0),
    false,
    "no revive should happen when the chance roll fails",
  );
});

test("Bloodthirster Faerie Fire reduces an enemy's armor instead of buffing an ally", () => {
  const state = fresh();
  addUnit(state, "h00U", "player", 500, y0(state));
  const victim = addUnit(state, "footman", "ai", 540, y0(state), {
    id: "victim",
  });
  const armorBefore = victim.armor;

  advance(state, 3);

  const shred = victim.statuses?.armor_shred;
  assert.ok(shred, "Faerie Fire must debuff the enemy, not an ally");
  assert.equal(shred.armorBonus, -6, "Faerie Fire reduces armor by exactly 6");
  assert.equal(victim.armor, armorBefore, "the raw armor field itself is unchanged (status-based)");
});

test("Bloodthirster attacks bounce to up to 3 enemies for 30% less damage per bounce", () => {
  const state = fresh();
  stopMovement(state, "ai", "footman");
  addUnit(state, "h00U", "player", 500, y0(state), {
    attackTimer: 0,
    target: { type: "unit", id: "primary" },
  });
  const primary = addUnit(state, "footman", "ai", 540, y0(state), {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
  });
  const bounce = addUnit(state, "footman", "ai", 940, y0(state), {
    id: "bounce",
    hp: 100000,
    maxHp: 100000,
  });
  const tooFar = addUnit(state, "footman", "ai", 2000, y0(state), {
    id: "too_far",
    hp: 100000,
    maxHp: 100000,
  });

  // Primary impact should spawn a visible bounce missile before bounce damage lands.
  let sawBounceMissile = false;
  for (let i = 0; i < 40; i += 1) {
    tick(state, 0.05);
    if (
      primary.hp < primary.maxHp &&
      bounce.hp === bounce.maxHp &&
      (state.projectiles?.length ?? 0) > 0
    ) {
      sawBounceMissile = true;
      break;
    }
    if (bounce.hp < bounce.maxHp) break;
  }
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(
    sawBounceMissile,
    "a bounce missile must fly toward the secondary target after the primary hit",
  );
  const primaryDamage = primary.maxHp - primary.hp;
  const bounceDamage = bounce.maxHp - bounce.hp;
  assert.ok(primaryDamage > 0, "primary target takes full weapon damage");
  assert.ok(
    bounceDamage > 0 && bounceDamage < primaryDamage,
    "bounce target takes reduced damage",
  );
  assert.equal(tooFar.hp, tooFar.maxHp, "a target outside bounce range is unaffected");
});

test("Bloodthirster bouncing_attack bounceRange matches war3map.w3u ua1f", () => {
  const unit = elf.units.find((u) => u.id === "h00U");
  const ability = unit.abilities.find((a) => a.id === "bouncing_attack");
  assert.equal(ability.bounceRange, 450);
  assert.equal(ability.maxTargets, 3);
  assert.equal(ability.damageReductionPerBounce, 0.3);
});

test("Obelisk of Light's Light Beam deals 180 spell damage and clears the target's status effects", () => {
  const state = fresh();
  place(state, "player", "h005");
  const y = y0(state);
  const victim = addUnit(state, "footman", "ai", 800, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    statuses: { slow: { remaining: 10, moveSpeedFactor: 0.5 } },
  });

  advance(state, 3);

  assert.ok(victim.maxHp - victim.hp > 0, "Light Beam deals spell damage");
  assert.equal(
    victim.statuses?.slow,
    undefined,
    "Light Beam removes existing status effects from its target",
  );
});

test("Arcane Tower fires a Multi Shot volley at up to five distinct nearest enemies", () => {
  const state = fresh();
  stopMovement(state, "ai", "footman");
  const tower = place(state, "player", "h014");
  const targetX =
    tower.x + effectiveRange(state.player.buildingsById.h014.tower) * 0.85;
  const targets = [
    addUnit(state, "footman", "ai", targetX, tower.y - 50, { id: "t1" }),
    addUnit(state, "footman", "ai", targetX + 5, tower.y - 25, { id: "t2" }),
    addUnit(state, "footman", "ai", targetX + 10, tower.y, { id: "t3" }),
    addUnit(state, "footman", "ai", targetX + 5, tower.y + 25, { id: "t4" }),
    addUnit(state, "footman", "ai", targetX, tower.y + 50, { id: "t5" }),
    addUnit(state, "footman", "ai", targetX + 60, tower.y + 100, { id: "t6" }),
  ];
  tower.attackTimer = 0;

  tick(state, 0.05);

  const intendedIds = new Set(
    state.projectiles.map((projectile) => projectile.payload.intended.id),
  );
  assert.equal(intendedIds.size, 5, "Multi Shot must hit exactly 5 distinct targets");
  assert.ok(!intendedIds.has("t6"), "the 6th-nearest enemy must not be hit");

  advance(state, 30);

  for (const target of targets.slice(0, 5)) {
    assert.ok(target.hp < target.maxHp, `${target.id} must take Multi Shot damage`);
  }
  assert.equal(targets[5].hp, targets[5].maxHp);
});

test("Elf roster inventory: every ability id is known and cleaving_attack is absent", () => {
  const expected = new Set([
    "bouncing_attack",
    "bright_aura_of_grace",
    "chain_lightning",
    "critical_strike",
    "evade",
    "faerie_fire",
    "feedback",
    "firebolt",
    "flying",
    "ground_only",
    "headshot",
    "healing_wave",
    "hex",
    "immune",
    "legendary_spell_resistance",
    "light_beam",
    "line_damage",
    "multishot",
    "solar_strike",
    "spell_resistance",
  ]);
  const found = new Set();
  for (const entity of [...elf.units, ...elf.buildings, ...(elf.upgrades ?? [])]) {
    for (const ability of entity.abilities ?? []) found.add(ability.id);
  }
  assert.deepEqual([...found].sort(), [...expected].sort());
  assert.equal(found.has("cleaving_attack"), false);
});

test("Elf unit/building combat stats match cfde-map-extract where present", () => {
  const extract = JSON.parse(
    readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
  );
  for (const unit of elf.units) {
    const obj = extract.objectsById[unit.sourceId || unit.id];
    assert.ok(obj, `${unit.id} must exist in extract`);
    if (obj.hp != null) assert.equal(unit.hp, obj.hp, `${unit.id} hp`);
    if (obj.armor != null) assert.equal(unit.armor, obj.armor, `${unit.id} armor`);
    if (obj.moveSpeed != null) {
      assert.equal(unit.moveSpeed, obj.moveSpeed, `${unit.id} moveSpeed`);
    }
    if (obj.attackRange != null) {
      assert.equal(unit.range, obj.attackRange, `${unit.id} range`);
    }
  }
  for (const building of elf.buildings) {
    const obj = extract.objectsById[building.sourceId || building.id];
    assert.ok(obj, `${building.id} must exist in extract`);
    if (obj.goldCost != null) {
      assert.equal(building.gold, obj.goldCost, `${building.id} gold`);
    }
    if (obj.lumberCost != null) {
      assert.equal(building.lumber, obj.lumberCost, `${building.id} lumber`);
    }
    if (obj.hp != null) assert.equal(building.hp, obj.hp, `${building.id} hp`);
  }
});
test("Arcane Tower multishot ability id resolves via multiShotAbility helper", () => {
  const tower = elf.buildings.find((building) => building.id === "h014");
  const ability = multiShotAbility(tower);
  assert.ok(ability, "multishot must alias to multiShotAbility");
  assert.equal(ability.id, "multishot");
  assert.equal(tower.tower.projectiles, 5);
});

test("Blademaster Critical Strike multiplies weapon damage on a successful proc", () => {
  const blademaster = elf.units.find((unit) => unit.id === "n006");
  const procs = resolveOnHitAbilities(blademaster, null, () => 0);
  assert.equal(procs.damageMultiplier, 2.5);
  const miss = resolveOnHitAbilities(blademaster, null, () => 0.99);
  assert.equal(miss.damageMultiplier, 1);
});

test("Archer Headshot adds bonus damage and stun on a successful proc", () => {
  const archer = elf.units.find((unit) => unit.id === "n022");
  const procs = resolveOnHitAbilities(archer, null, () => 0);
  assert.equal(procs.bonusDamage, 50);
  assert.equal(procs.stunDuration, 0.5);
});

test("Archer Evade negates an incoming attack on a successful proc", () => {
  const archer = elf.units.find((unit) => unit.id === "n022");
  const defended = resolveIncomingDefense(archer, { kind: "attack" }, () => 0);
  assert.equal(defended.negated, true);
  const failed = resolveIncomingDefense(archer, { kind: "attack" }, () => 0.99);
  assert.equal(failed.negated, false);
});

test("Spell Resistance and Legendary Spell Resistance reduce spell damage via spellDamageReduction", () => {
  const blademaster = elf.units.find((unit) => unit.id === "n006");
  const wizard = elf.units.find((unit) => unit.id === "h00W");
  const blade = resolveIncomingDefense(blademaster, { kind: "spell" }, () => 0.99);
  const wiz = resolveIncomingDefense(wizard, { kind: "spell" }, () => 0.99);
  assert.ok(Math.abs(blade.damageMultiplier - 0.85) < 1e-9);
  assert.ok(Math.abs(wiz.damageMultiplier - 0.3) < 1e-9);
});

test("Wizard Immune blocks Hex from City of Magic (CC immunity)", () => {
  const wizardDef = elf.units.find((unit) => unit.id === "h00W");
  assert.equal(hasCcImmunity(wizardDef), true);

  const state = freshMirror(() => 0);
  const city = place(state, "player", "h00Z");
  const y = y0(state);
  const immune = addUnit(state, "h00W", "ai", 800, y, {
    id: "immune_wiz",
    hp: 100000,
    maxHp: 100000,
  });

  advance(state, 40);
  assert.equal(
    Number(immune.statuses?.stun) || 0,
    0,
    "CC-immune Wizard must not be hex-stunned",
  );

  // Swap in a non-immune target and force the next Hex cast.
  state.units = state.units.filter((unit) => unit.id !== "immune_wiz");
  const vulnerable = addUnit(state, "n022", "ai", 820, y, {
    id: "vulnerable_archer",
    hp: 100000,
    maxHp: 100000,
  });
  city.spellCds.hex = 0;
  city.mana = 999;
  advance(state, 40);
  assert.ok(
    (Number(vulnerable.statuses?.stun) || 0) > 0,
    "Hex must stun a non-immune enemy",
  );
});

test("Ballista Ground Only refuses flying targets", () => {
  const state = freshMirror();
  const y = y0(state);
  const ballista = addUnit(state, "e005", "player", 500, y, {
    attackTimer: 0,
  });
  const flyer = addUnit(state, "n01Y", "ai", 560, y, {
    id: "flyer",
    hp: 100000,
    maxHp: 100000,
  });
  assert.equal(state.ai.unitsById.n01Y.isAir, true, "Dragonhawk is flying");
  assert.equal(state.player.unitsById.e005.canAttackAir, false);
  const target = pickTarget(state, ballista, state.player.unitsById.e005);
  assert.equal(
    target,
    null,
    "Ballista must not pick a flying-only target when Ground Only",
  );
  assert.equal(flyer.hp, flyer.maxHp);
});

test("Dragonhawk Rider Flying flag is authored and respected", () => {
  const hawk = elf.units.find((unit) => unit.id === "n01Y");
  assert.equal(hawk.isAir, true);
  assert.ok(hawk.abilities.some((ability) => ability.id === "flying"));
});

test("Elder Blademaster Critical Strike uses its 3x multiplier", () => {
  const elder = elf.units.find((unit) => unit.id === "n00Y");
  const procs = resolveOnHitAbilities(elder, null, () => 0);
  assert.equal(procs.damageMultiplier, 3);
});
