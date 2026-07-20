import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE, createGame, tick } from "../js/engine/game.js";
import {
  createSkillRuntime,
  resolveOnHitAbilities,
  resolveIncomingDefense,
  calculateAuraBonuses,
  reflectFraction,
  splashAbility,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const desert = JSON.parse(readFileSync(join(root, "data/desert.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

const unitById = (id) => desert.units.find((u) => u.id === id);

// Desert vs. Desert mirror — every fixture unit/building lives in one file.
function fresh(rng = () => 0.99) {
  const state = createGame({
    human: desert,
    playerRace: desert,
    aiRace: desert,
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

// --- Fowlhunter / Elite Fowlhunter (Gnoll line vs. flying targets) ------

test("Fowlhunter / Elite Fowlhunter always deal bonus damage to flying targets, never to ground", () => {
  const fireGnoll = unitById("n02T");
  const gnoll = unitById("n02S");
  const air = { isAir: true };
  const ground = { isAir: false };
  // Fixed high rng — these are always-on modifiers with no proc chance.
  const rng = () => 0.99;

  assert.equal(resolveOnHitAbilities(fireGnoll, air, rng).damageMultiplier, 3);
  assert.equal(resolveOnHitAbilities(fireGnoll, ground, rng).damageMultiplier, 1);
  assert.equal(resolveOnHitAbilities(gnoll, air, rng).damageMultiplier, 2);
  assert.equal(resolveOnHitAbilities(gnoll, ground, rng).damageMultiplier, 1);
});

// --- Heavy Bolt (Gnoll line move-speed slow on every hit) ---------------

test("Heavy Bolt slows on every hit — move speed only, no attack-speed cut, no proc chance", () => {
  const gnoll = unitById("n02S");
  const procs = resolveOnHitAbilities(gnoll, {}, () => 0.99);
  assert.equal(procs.slowDuration, 2);
  assert.equal(procs.slowMoveSpeedFactor, 0.8);
});

test("Heavy Bolt's slow status lands on the victim and only reduces move speed", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gnoll = addUnit(state, "n02S", "player", 500, y);
  const victim = addUnit(state, "n02U", "ai", 520, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(victim.statuses?.slow, "Heavy Bolt must apply a slow status");
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.8);
  assert.equal(victim.statuses.slow.attackSpeedFactor, 1);
  assert.ok(victim.statuses.slow.remaining > 0);
});

// --- Blind (Harpy Witch on-hit proc) -------------------------------------

test("Blind has a chance-gated on-hit proc with a 4s / 90%-miss payload", () => {
  const witch = unitById("n032");
  const success = resolveOnHitAbilities(witch, {}, () => 0.01);
  assert.equal(success.blindDuration, 4);
  assert.equal(success.blindMissChance, 0.9);

  const failure = resolveOnHitAbilities(witch, {}, () => 0.99);
  assert.equal(failure.blindDuration, 0);
});

test("Blind applies a sandcloud-style miss-chance status to the victim on proc", () => {
  const state = fresh(() => 0.01); // force every chance roll to succeed
  const y = state.map.laneYs[0];
  const witch = addUnit(state, "n032", "player", 500, y);
  const victim = addUnit(state, "n02S", "ai", 520, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(victim.statuses?.sandcloud, "Blind should reuse the sandcloud miss-chance status");
  assert.equal(victim.statuses.sandcloud.missChance, 0.9);
  assert.ok(victim.statuses.sandcloud.remaining > 0);
});

// --- Heavy Club / Club Mastery (Ogre / Ogrelord dual on-hit proc) -------

test("Heavy Club (Ogre) rolls stun+bonus damage and the AoE swipe independently", () => {
  const ogre = unitById("n02X");

  const bothProc = resolveOnHitAbilities(ogre, {}, () => 0.01);
  assert.equal(bothProc.bonusDamage, 60);
  assert.equal(bothProc.stunDuration, 1);
  assert.ok(bothProc.clubSwipe, "swipe proc should also fire");
  assert.equal(bothProc.clubSwipe.swipeDamage, 60);
  assert.equal(bothProc.clubSwipe.swipeRadius, 100);

  const neitherProc = resolveOnHitAbilities(ogre, {}, () => 0.99);
  assert.equal(neitherProc.bonusDamage, 0);
  assert.equal(neitherProc.stunDuration, 0);
  assert.equal(neitherProc.clubSwipe, null);
});

test("Club Mastery (Ogrelord) uses its own higher stun/swipe values", () => {
  const ogrelord = unitById("n02Y");
  const procs = resolveOnHitAbilities(ogrelord, {}, () => 0.01);
  assert.equal(procs.bonusDamage, 80);
  assert.ok(procs.clubSwipe);
  assert.equal(procs.clubSwipe.swipeDamage, 150);
  assert.equal(procs.clubSwipe.swipeRadius, 150);
});

test("Club Mastery sequence of fast blows is A0GR rage self-buff on cooldown", () => {
  const mastery = unitById("n02Y").abilities.find((a) => a.id === "club_mastery");
  assert.equal(mastery.rageAttackSpeedBonus, 1.4);
  assert.equal(mastery.rageMoveSpeedBonus, 0.15);
  assert.equal(mastery.rageDamageTakenBonus, 0.01);
  assert.equal(mastery.rageDuration, 6);
  assert.equal(mastery.rageCooldown, 12);

  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  const lord = addUnit(state, "n02Y", "player", 500, y, { attackTimer: 999 });
  addUnit(state, "n02S", "ai", 800, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(lord.statuses?.berserk, "Ogrelord must enter rage (sequence of fast blows)");
  assert.equal(lord.statuses.berserk.attackSpeedBonus, 1.4);
  assert.equal(lord.statuses.berserk.moveSpeedFactor, 1.15);
  assert.equal(lord.statuses.berserk.damageTakenBonus, 0.01);
  assert.ok(lord.spellCds.club_mastery_rage > 0);
});

test("Matriarch and Salamander splash radii come from war3map.w3u ua1f/h/q", () => {
  const matriarch = unitById("n034");
  const salamander = unitById("n02Z");
  const mSplash = matriarch.abilities.find((a) => a.id === "splash_damage");
  const sSplash = salamander.abilities.find((a) => a.id === "splash_damage");

  assert.equal(mSplash.fullRadius, 50);
  assert.equal(mSplash.halfRadius, 75);
  assert.equal(mSplash.quarterRadius, 100);
  assert.equal(mSplash.radius, 100);

  assert.equal(sSplash.fullRadius, 0);
  assert.equal(sSplash.halfRadius, 65);
  assert.equal(sSplash.quarterRadius, 100);
  assert.equal(sSplash.radius, 100);

  const scaledM = splashAbility(matriarch, COMBAT_RANGE_SCALE);
  assert.ok(scaledM);
  assert.equal(scaledM.radius, (100 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(scaledM.full, (50 / 2) * COMBAT_RANGE_SCALE);
  assert.equal(scaledM.half, (75 / 2) * COMBAT_RANGE_SCALE);
});

test("Club swipe deals AoE damage centered on the attacker when it procs", () => {
  const state = fresh(() => 0.01);
  const y = state.map.laneYs[0];
  // Ogre's swipe radius (100 raw) scales down to 20 world units — the
  // bystander must sit within that band of the *attacker*, not the primary
  // target, since applyClubSwipe centers on the caster's position.
  const ogre = addUnit(state, "n02X", "player", 500, y);
  // Nearest enemy is auto-picked as the direct-attack target.
  const primary = addUnit(state, "n02U", "ai", 505, y, {
    attackTimer: 999,
    hp: 100000,
    maxHp: 100000,
  });
  const bystander = addUnit(state, "n02U", "ai", 515, y, {
    attackTimer: 999,
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target takes the normal attack");
  assert.ok(
    bystander.hp < bystander.maxHp,
    "a nearby enemy outside the primary attack must also take swipe damage",
  );
});

// --- Quills / Bristleback (Quillboar / Razormane melee reflect) ---------

test("Quills and Bristleback reflect melee damage via an explicit reflectFraction field", () => {
  assert.equal(reflectFraction(unitById("n02V")), 0.35);
  assert.equal(reflectFraction(unitById("n02U")), 0.7);
});

// --- Agile (Harpy evade) --------------------------------------------------

test("Agile (Harpy) grants a 15% chance to fully evade an incoming attack", () => {
  const harpy = unitById("n02W");
  const evaded = resolveIncomingDefense(harpy, { kind: "attack" }, () => 0.01);
  assert.equal(evaded.negated, true);
  const hit = resolveIncomingDefense(harpy, { kind: "attack" }, () => 0.99);
  assert.equal(hit.negated, false);
});

// --- Sandshield (Monstrous Sandkin attack-speed debuff aura) -------------

test("Sandshield is an aura that reduces nearby enemies' attack speed by 35%", () => {
  const sandkin = { id: "sandkin", defId: "n035", side: "player", x: 0, y: 0, hp: 500 };
  const enemy = { id: "enemy", defId: "victim", side: "ai", x: 10, y: 0, hp: 100 };
  const far = { id: "far", defId: "victim", side: "ai", x: 500, y: 0, hp: 100 };
  const definitions = { n035: unitById("n035"), victim: { range: 90 } };
  const definitionFor = (entity) => definitions[entity.defId];

  const near = calculateAuraBonuses(enemy, [sandkin], definitionFor, 1);
  assert.equal(near.attackSpeedBonus, -0.35);

  const outOfRange = calculateAuraBonuses(far, [sandkin], definitionFor, 1);
  assert.equal(outOfRange.attackSpeedBonus, 0);
});

// --- Searing Arrows (Fire Gnoll on-attack bonus damage + mana drain) -----

test("Searing Arrows adds bonus fire damage on every attack and drains 10 mana", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gnoll = addUnit(state, "n02T", "player", 500, y);
  const victim = addUnit(state, "n02S", "ai", 520, y, {
    attackTimer: 999,
    hp: 100000,
    maxHp: 100000,
  });
  const manaBefore = gnoll.mana;
  const hpBefore = victim.hp;

  tick(state, 0.05);

  assert.equal(manaBefore - gnoll.mana, 10, "Searing Arrows must drain exactly 10 mana per attack");
  assert.ok(victim.hp < hpBefore, "the attack (base + bonus fire damage) must land");
});

test("Searing Arrows stops firing once the Fire Gnoll runs out of mana", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gnoll = addUnit(state, "n02T", "player", 500, y, { mana: 5 });
  addUnit(state, "n02S", "ai", 520, y, { attackTimer: 999, hp: 100000, maxHp: 100000 });

  tick(state, 0.05);

  // Below the 10-mana cost, the on-attack bonus must not fire — mana should
  // only drift up slightly from passive regen, never drop or go negative.
  assert.ok(
    gnoll.mana >= 5,
    "insufficient mana must block the on-attack bonus instead of going negative",
  );
});

// --- Hallucinogenic (Sacred Peyote illusion) -----------------------------

test("Hallucinogenic spawns a bounty-free illusion cloned from a random living enemy", () => {
  const state = fresh(() => 0.01);
  addBuilding(state, "h07A", "player", 0, 0);
  const y = state.map.laneYs[0];
  addUnit(state, "n02X", "ai", 300, y);
  const unitCountBefore = state.units.length;

  tick(state, 0.05);

  assert.equal(state.units.length, unitCountBefore + 1, "an illusion unit must be spawned");
  const illusion = state.units.find((u) => u.isIllusion);
  assert.ok(illusion, "spawned unit must be flagged as an illusion");
  assert.equal(illusion.side, "player");
  assert.equal(illusion.defId, "n02X");
  assert.ok(illusion.statuses?.illusion, "illusion status must carry the damage modifiers");
  assert.equal(illusion.statuses.illusion.damageBonus, 0.25);
  assert.equal(illusion.statuses.illusion.damageTakenReduction, 0.25);
});

test("Illusions grant no bounty when killed", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  // Illusion attacks last (high attackTimer) so only the attacker's hit
  // resolves this tick — isolates the death/bounty check from the illusion's
  // own retaliation.
  const illusion = addUnit(state, "n02U", "player", 500, y, {
    hp: 1,
    inlineDefinition: unitById("n02U"),
    isIllusion: true,
    attackTimer: 999,
  });
  addUnit(state, "n02U", "ai", 520, y, { attackTimer: 0 });
  const goldBefore = state.ai.eco.gold;

  tick(state, 0.05);

  assert.ok(illusion.hp <= 0, "illusion must die to the attack");
  assert.equal(state.ai.eco.gold, goldBefore, "killing an illusion must not grant bounty");
});

// --- Global Sandstorm (Temple of Storm map-wide ground debuff) ----------

test("Global Sandstorm debuffs every ground enemy with poison/slow/miss-chance but skips flyers", () => {
  const state = fresh(() => 0.01);
  addBuilding(state, "n03A", "player", 0, 0);
  const y = state.map.laneYs[0];
  const groundFoe = addUnit(state, "n02S", "ai", 300, y);
  const airFoe = addUnit(state, "n02W", "ai", 300, y + 40);
  assert.equal(unitById("n02W").isAir, true, "n02W (Harpy) must be an air unit for this check");

  tick(state, 0.05);

  assert.ok(groundFoe.statuses?.poison, "ground enemies take sandstorm poison damage");
  assert.ok(groundFoe.statuses?.slow, "ground enemies are slowed");
  assert.ok(groundFoe.statuses?.sandcloud, "ground enemies suffer the sandstorm miss chance");
  assert.equal(groundFoe.statuses.slow.moveSpeedFactor, 0.7);
  assert.equal(groundFoe.statuses.slow.attackSpeedFactor, 0.7);
  assert.equal(groundFoe.statuses.sandcloud.missChance, 0.65);
  assert.equal(airFoe.statuses?.poison, undefined, "flying enemies must be untouched");
});

// --- Salamander's Poison (on-hit AoE poison/armor-shred/slow) -----------

test("Salamander's Poison procs on hit despite not matching the generic *_attack/*_arrows naming", () => {
  const salamander = unitById("n02Z");
  const proc = resolveOnHitAbilities(salamander, {}, () => 0.01);
  assert.ok(proc.poison, "Salamander's Poison must be recognized as an on-hit poison proc");
  assert.equal(proc.poison.id, "salamander_s_poison");
});

test("Salamander's Poison applies dps + armor shred + slow to the target and spreads to nearby enemies", () => {
  const state = fresh(() => 0.01);
  const y = state.map.laneYs[0];
  const salamander = addUnit(state, "n02Z", "player", 500, y);
  const primary = addUnit(state, "n02S", "ai", 520, y, { attackTimer: 999 });
  const nearby = addUnit(state, "n02S", "ai", 530, y, { attackTimer: 999 });
  const farAway = addUnit(state, "n02S", "ai", 900, y, { attackTimer: 999 });

  tick(state, 0.05);

  assert.ok(primary.statuses?.poison, "direct victim takes the poison DoT");
  assert.equal(primary.statuses.poison.dps, 20);
  assert.equal(primary.statuses.poison.armorBonus, -4);
  assert.equal(primary.statuses.slow.moveSpeedFactor, 0.7);
  assert.ok(nearby.statuses?.poison, "the 130-area splash must also poison a nearby enemy");
  assert.equal(farAway.statuses?.poison, undefined, "enemies outside the splash radius are untouched");
});

// --- Steal Life (Harpy Witch periodic drain half) ------------------------

test("Harpy Witch manaRegen follows Steal Life cost/(cooldown*1.25)", () => {
  const witch = unitById("n032");
  const steal = witch.abilities.find((ability) => ability.id === "steal_life");
  assert.equal(steal.manaCost, 24);
  assert.equal(steal.cooldown, 14);
  assert.equal(steal.healAmount, 75);
  assert.equal(steal.lifestealFraction, 0.2);
  assert.ok(Math.abs(witch.manaRegen - 24 / (14 * 1.25)) < 1e-9);
});

test("Steal Life periodically drains HP from a nearby enemy and heals the caster", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const witch = addUnit(state, "n032", "player", 500, y, {
    hp: 500,
    maxHp: 1000,
    attackTimer: 999,
  });
  const foe = addUnit(state, "n02S", "ai", 520, y, {
    attackTimer: 999,
    hp: 100000,
    maxHp: 100000,
  });
  const witchHpBefore = witch.hp;
  const foeHpBefore = foe.hp;

  tick(state, 0.05);

  // The drain is a flat 75 hp cast (applySpellDamage goes through armor
  // mitigation on the victim side), but the caster's self-heal is a direct
  // hp restore for the same flat amount, unaffected by armor.
  assert.ok(foe.hp < foeHpBefore, "Steal Life must damage the nearby enemy");
  assert.equal(witch.hp - witchHpBefore, 75, "the caster heals for a flat 75 hp");
  assert.ok(witch.spellCds.steal_life > 0, "the 14s cooldown must be applied");
});

test("Steal Life on-hit converts 20% of dealt damage into HP", () => {
  const witch = unitById("n032");
  const procs = resolveOnHitAbilities(witch, { isAir: false }, () => 0);
  assert.equal(procs.lifestealFraction, 0.2);
});

// --- Ballista Tower: Line Damage through primary target -----------------

test("Ballista Tower Line Damage pierces through its primary target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addBuilding(state, "h07E", "player", 400, y, { attackTimer: 0 });
  const primary = addUnit(state, "n02S", "ai", 500, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });
  const behind = addUnit(state, "n02S", "ai", 530, y, {
    id: "behind",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });
  const beside = addUnit(state, "n02S", "ai", 500, y + 60, {
    id: "beside",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 999,
  });

  for (let i = 0; i < 80; i += 1) tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target must take tower damage");
  assert.ok(
    behind.hp < behind.maxHp,
    "unit behind the target must take Line Damage from the tower",
  );
  assert.equal(
    beside.hp,
    beside.maxHp,
    "unit beside the target must be unaffected",
  );
});
