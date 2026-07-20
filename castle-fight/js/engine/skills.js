function cloneStatus(value) {
  return value && typeof value === "object" ? { ...value } : value;
}

function cloneStatuses(statuses = {}) {
  return Object.fromEntries(
    Object.entries(statuses).map(([id, value]) => [id, cloneStatus(value)]),
  );
}

/** Max random think-delay (seconds) before an active cast fires once ready. */
export const ACTIVE_CAST_WINDUP_MAX = 5;

/**
 * @param {object} [definition]
 * @param {{ initialManaFraction?: number }} [options]
 *   `initialManaFraction` in [0,1] sets starting mana (default full). Prefer a
 *   stable per-unit fraction over `state.rng()` so spawn does not steal combat
 *   / AI rolls from the shared RNG stream.
 */
export function createSkillRuntime(definition = {}, options = {}) {
  // CFDE building stats.mana is spawn interval for production buildings — not a pool.
  // Caster buildings (no spawnUnitId) with manaCost actives use mana as a real pool.
  const isUnitDefinition =
    definition.moveSpeed != null || definition.isAir != null;
  const isProductionBuilding = Boolean(definition.spawnUnitId);
  const hasManaCostAbility = (definition.abilities ?? []).some(
    (ability) =>
      (ability.type === "active" || ability.type === "reactive") &&
      Number(ability.manaCost) > 0,
  );
  const usesManaPool =
    isUnitDefinition || (hasManaCostAbility && !isProductionBuilding);
  const maxMana = usesManaPool ? Math.max(0, Number(definition.mana) || 0) : 0;
  const manaRegen =
    maxMana > 0 ? Math.max(0, Number(definition.manaRegen) || 0) : 0;
  const spellCds = {};
  for (const ability of definition.abilities ?? []) {
    if (Number(ability.cooldown) > 0) spellCds[ability.id] = 0;
  }

  const fraction = Number.isFinite(Number(options.initialManaFraction))
    ? Math.max(0, Math.min(1, Number(options.initialManaFraction)))
    : 1;

  return {
    mana: maxMana * fraction,
    maxMana,
    manaRegen,
    spellCds,
    castWindups: {},
    statuses: cloneStatuses(definition.statuses),
  };
}

/** Stable 0..1 fraction from an id — desyncs mana clocks without consuming RNG. */
export function stableUnitFraction(id) {
  const s = String(id ?? "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

export function clearCastWindup(caster, abilityId) {
  if (!caster?.castWindups || abilityId == null) return;
  delete caster.castWindups[abilityId];
}

/**
 * Arms a per-ability 0..windupMax think delay the first time a cast is ready.
 * Returns true only after that delay has elapsed (0 means cast this frame).
 */
export function awaitCastWindup(caster, abilityId, options = {}) {
  if (!caster || abilityId == null) return false;
  const windupMax = Number.isFinite(Number(options.windupMax))
    ? Math.max(0, Number(options.windupMax))
    : ACTIVE_CAST_WINDUP_MAX;
  if (windupMax <= 0) return true;
  const rng = typeof options.rng === "function" ? options.rng : Math.random;
  caster.castWindups ??= {};
  if (caster.castWindups[abilityId] == null) {
    const roll = Math.max(0, Math.min(1, Number(rng()) || 0));
    caster.castWindups[abilityId] = roll * windupMax;
    if (caster.castWindups[abilityId] > 0) return false;
  }
  return (Number(caster.castWindups[abilityId]) || 0) <= 0;
}

export function regenerateMana(mana, maxMana, manaRegen, dt) {
  const cap = Math.max(0, Number(maxMana) || 0);
  if (cap === 0) return 0;
  const current = Math.max(0, Number(mana) || 0);
  const regen = Math.max(0, Number(manaRegen) || 0);
  return Math.min(cap, current + regen * Math.max(0, Number(dt) || 0));
}

export function tickCooldowns(cooldowns = {}, dt) {
  const elapsed = Math.max(0, Number(dt) || 0);
  return Object.fromEntries(
    Object.entries(cooldowns).map(([id, remaining]) => [
      id,
      Math.max(0, (Number(remaining) || 0) - elapsed),
    ]),
  );
}

/** Timed debuffs whose clocks are shortened by Spell Reduction / Resistant Skin. */
const NEGATIVE_TIMED_STATUSES = new Set([
  "slow",
  "poison",
  "grounded",
  "curse",
  "armor_shred",
  "burn",
  "frozen",
  "corrosive_attack",
  "weakened",
  "sandcloud",
  "faerie_fire",
  "hex",
  "banish",
  "infest",
  "ethereal",
]);

/**
 * @param {object} [statuses]
 * @param {number} [dt]
 * @param {{ negativeDurationTickMultiplier?: number }} [options]
 *   When > 1, negative timed statuses (stun/slow/poison/…) decay faster —
 *   the Spell Reduction / Resistant Skin "shorter negative spell duration" effect.
 */
export function tickStatuses(statuses = {}, dt, options = {}) {
  const baseElapsed = Math.max(0, Number(dt) || 0);
  const negMult = Math.max(0, Number(options.negativeDurationTickMultiplier) || 1);
  const next = {};

  for (const [id, status] of Object.entries(statuses)) {
    if (typeof status === "number") {
      // Numeric timers (stun) are always treated as negative spell durations.
      const remaining = status - baseElapsed * negMult;
      if (remaining > 0) next[id] = remaining;
      continue;
    }
    if (!status || typeof status !== "object") continue;
    if (!Object.hasOwn(status, "remaining")) {
      next[id] = { ...status };
      continue;
    }
    const elapsed = NEGATIVE_TIMED_STATUSES.has(id)
      ? baseElapsed * negMult
      : baseElapsed;
    const remaining = (Number(status.remaining) || 0) - elapsed;
    if (remaining > 0) next[id] = { ...status, remaining };
  }

  return next;
}

export function tickSkillRuntime(runtime, dt, options = {}) {
  return {
    ...runtime,
    mana: regenerateMana(
      runtime.mana,
      runtime.maxMana,
      runtime.manaRegen,
      dt,
    ),
    spellCds: tickCooldowns(runtime.spellCds, dt),
    castWindups: tickCooldowns(runtime.castWindups ?? {}, dt),
    statuses: tickStatuses(runtime.statuses, dt, options),
  };
}

/**
 * Spell Reduction / Resistant Skin: multiply authored negative-spell durations.
 * Default 0.5 when the ability is present but does not publish a factor.
 */
export function negativeSpellDurationFactor(definition) {
  for (const ability of definition?.abilities ?? []) {
    if (
      ability.id === "spell_reduction" ||
      ability.id === "resistant_skin" ||
      ability.blocksCertainSpells === true
    ) {
      const factor = Number(ability.durationFactor);
      return Number.isFinite(factor) && factor > 0 ? factor : 0.5;
    }
  }
  return 1;
}

/**
 * Spell Reduction / Resistant Skin: blocks Hex, mind-control, and similar
 * "certain spells" while still allowing ordinary roots/slows at reduced duration.
 */
export function blocksCertainSpells(definition) {
  return (definition?.abilities ?? []).some(
    (ability) =>
      ability.id === "spell_reduction" ||
      ability.id === "resistant_skin" ||
      ability.blocksCertainSpells === true,
  );
}

/**
 * @param {object} caster
 * @param {object} ability
 * @param {boolean} targetValid
 * @param {{ rng?: () => number, windupMax?: number } | (() => number)} [rngOrOptions]
 *   Random think-delay 0..windupMax once mana/CD/target are ready (default max 5s).
 */
export function canCastActiveAbility(
  caster,
  ability,
  targetValid,
  rngOrOptions = Math.random,
) {
  const kind = ability?.type;
  const options =
    typeof rngOrOptions === "function"
      ? { rng: rngOrOptions }
      : rngOrOptions && typeof rngOrOptions === "object"
        ? rngOrOptions
        : {};

  const basicsReady =
    Boolean(caster) &&
    caster.hp > 0 &&
    Boolean(ability) &&
    (kind === "active" || kind === "reactive") &&
    (Number(caster.statuses?.stun) || 0) <= 0 &&
    (Number(caster.spellCds?.[ability.id]) || 0) <= 0 &&
    (Number(caster.mana) || 0) >= (Number(ability.manaCost) || 0) &&
    targetValid === true;

  // Keep an armed think-delay across brief readiness gaps (target leaves
  // cast range for a frame, stun flicker, etc.). Clearing here re-rolled a
  // fresh 0..windupMax wait and made combat casting unreliable. Windup is
  // still cleared on a successful commitActiveAbilityCast.
  if (!basicsReady) return false;

  return awaitCastWindup(caster, ability.id, options);
}

export function commitActiveAbilityCast(caster, ability) {
  const manaCost = Math.max(0, Number(ability.manaCost) || 0);
  caster.mana = Math.max(0, (Number(caster.mana) || 0) - manaCost);
  caster.spellCds ??= {};
  caster.spellCds[ability.id] = Math.max(0, Number(ability.cooldown) || 0);
  clearCastWindup(caster, ability?.id);
}

function activeStatusBonuses(statuses = {}) {
  const bonuses = {
    armorBonus: 0,
    damageBonus: 0,
    flatDamage: 0,
    attackSpeedBonus: 0,
    healthRegenPerSecond: 0,
    spellDamageReduction: 0,
    moveSpeedFactor: 1,
  };

  for (const status of Object.values(statuses)) {
    if (!status || typeof status !== "object") continue;
    if (Object.hasOwn(status, "remaining") && status.remaining <= 0) continue;
    bonuses.armorBonus += Number(status.armorBonus) || 0;
    bonuses.damageBonus += Number(status.damageBonus) || 0;
    bonuses.flatDamage += Number(status.flatDamage) || 0;
    bonuses.attackSpeedBonus += Number(status.attackSpeedBonus) || 0;
    bonuses.healthRegenPerSecond += Number(status.healthRegenPerSecond) || 0;
    bonuses.spellDamageReduction = Math.max(
      bonuses.spellDamageReduction,
      Number(status.spellDamageReduction) || 0,
    );
    if (Number.isFinite(Number(status.moveSpeedFactor))) {
      bonuses.moveSpeedFactor *= Number(status.moveSpeedFactor);
    }
    if (Number.isFinite(Number(status.attackSpeedFactor))) {
      bonuses.attackSpeedBonus += Number(status.attackSpeedFactor) - 1;
    }
  }
  return bonuses;
}

export function calculateAuraBonuses(
  target,
  sources,
  definitionFor,
  rangeScale = 1,
) {
  const strongest = {
    armorBonus: 0,
    damageBonus: 0,
    attackSpeedBonus: 0,
    healthRegenPerSecond: 0,
    lifestealFraction: 0,
    manaRegenBonus: 0,
    reflectFraction: 0,
  };
  const strongestDebuff = {
    armorBonus: 0,
    damageBonus: 0,
    attackSpeedBonus: 0,
    moveSpeedFactor: 1,
    // Gaze of Corruption (Corrupted's Eye of Corruption): enemies take more
    // spell damage — always a positive % increase, so "strongest" is the max.
    spellDamageTakenBonus: 0,
  };
  const emptyBonuses = {
    armorBonus: 0,
    damageBonus: 0,
    attackSpeedBonus: 0,
    healthRegenPerSecond: 0,
    lifestealFraction: 0,
    manaRegenBonus: 0,
    reflectFraction: 0,
    moveSpeedFactor: 1,
    spellDamageTakenBonus: 0,
  };
  if (!target || target.hp <= 0) return emptyBonuses;

  const scale = Math.max(0, Number(rangeScale) || 0);
  const targetDefinition = definitionFor(target);
  for (const source of sources ?? []) {
    if (!source || source.hp <= 0) continue;
    const definition = definitionFor(source);
    for (const ability of definition?.abilities ?? []) {
      if ((ability.kind ?? ability.type) !== "aura") continue;
      if (ability.global !== true && !Number.isFinite(ability.radius)) continue;
      // Ally vs enemy: prefer explicit nearby_* tags; also honor Human-style
      // recipient strings ("allied_units_in_area") and any "enemies" token.
      const focus = `${ability.target ?? ""} ${ability.recipient ?? ""}`.toLowerCase();
      const affectsEnemies =
        focus.includes("nearby_enemies") ||
        (/\benemies\b/.test(focus) && !/\ball(?:y|ies|ied)\b/.test(focus));
      if (affectsEnemies ? source.side === target.side : source.side !== target.side) {
        continue;
      }
      if (
        ability.meleeOnly === true &&
        Number(targetDefinition?.range) > 128
      ) {
        continue;
      }
      // Gale-style debuffs (Elemental's Wind line) only ever affect flying units.
      if (ability.airOnly === true && !targetDefinition?.isAir) {
        continue;
      }
      if (ability.global !== true) {
        // Tip/object aura Area (aare) and "in N range" are true radii — unlike
        // damage AoE footprints (splash/Rot/Immolation), which are diameters.
        const radius = Math.max(0, Number(ability.radius) * scale);
        if (Math.hypot(source.x - target.x, source.y - target.y) > radius) continue;
      }

      if (Number.isFinite(Number(ability.moveSpeedFactor))) {
        strongestDebuff.moveSpeedFactor = Math.min(
          strongestDebuff.moveSpeedFactor,
          Number(ability.moveSpeedFactor),
        );
      }

      for (const key of ["armorBonus", "damageBonus", "attackSpeedBonus"]) {
        // Some auras (e.g. Coral Statue's Restore Area) grant armor to
        // nearby buildings only — units resolve that bonus separately via
        // buildingAuraArmorBonus() in game.js, not this unit-facing helper.
        if (key === "armorBonus" && ability.armorBonusRecipient === "buildings") {
          continue;
        }
        const value = Number(ability[key]) || 0;
        if (value >= 0) strongest[key] = Math.max(strongest[key], value);
        else strongestDebuff[key] = Math.min(strongestDebuff[key], value);
      }
      {
        // Coral Statue Restore Area explicitly stacks unit heal between
        // multiple statues; other auras keep the historical strongest-only merge.
        const regen = Number(ability.healthRegenPerSecond) || 0;
        if (regen > 0) {
          if (ability.healthRegenStacks === true) {
            strongest.healthRegenPerSecond += regen;
          } else {
            strongest.healthRegenPerSecond = Math.max(
              strongest.healthRegenPerSecond,
              regen,
            );
          }
        }
      }
      strongest.lifestealFraction = Math.max(
        strongest.lifestealFraction,
        Number(ability.lifestealFraction) || 0,
      );
      strongest.manaRegenBonus = Math.max(
        strongest.manaRegenBonus,
        Number(ability.manaRegenBonus) || 0,
      );
      strongest.reflectFraction = Math.max(
        strongest.reflectFraction,
        Number(ability.reflectFraction) || 0,
      );
      strongestDebuff.spellDamageTakenBonus = Math.max(
        strongestDebuff.spellDamageTakenBonus,
        Number(ability.spellDamageTakenBonus) || 0,
      );
    }
  }
  return {
    ...strongest,
    armorBonus: strongest.armorBonus + strongestDebuff.armorBonus,
    damageBonus: strongest.damageBonus + strongestDebuff.damageBonus,
    attackSpeedBonus:
      strongest.attackSpeedBonus + strongestDebuff.attackSpeedBonus,
    moveSpeedFactor: strongestDebuff.moveSpeedFactor,
    spellDamageTakenBonus: strongestDebuff.spellDamageTakenBonus,
  };
}

/**
 * Always-on self regen from passive abilities (Troll Regeneration, Extra
 * Regeneration). Excludes conditional sleep abilities (Hibernation/Slumber)
 * that only regenerate while the sleep state is active.
 */
export function passiveHealthRegenPerSecond(definition) {
  let total = 0;
  for (const ability of definition?.abilities ?? []) {
    if ((ability.type ?? ability.kind) !== "passive") continue;
    if (/hibernation|slumber/i.test(String(ability.id ?? ""))) continue;
    const amount = Number(ability.healthRegenPerSecond) || 0;
    if (amount > 0) total += amount;
  }
  return total;
}

export function applyCombatModifiers(baseStats = {}, statuses = {}, auraBonuses = {}) {
  const status = activeStatusBonuses(statuses);
  const armorBonus =
    status.armorBonus + (Number(auraBonuses.armorBonus) || 0);
  const damageBonus =
    status.damageBonus + (Number(auraBonuses.damageBonus) || 0);
  const attackSpeedBonus =
    status.attackSpeedBonus + (Number(auraBonuses.attackSpeedBonus) || 0);

  // Blazing Weapon (Elemental's Obelisk of Elements "Enchantment" buff):
  // grants a persistent splash-on-attack passive that isn't part of the
  // unit's own definition, so it's injected here as a synthetic ability
  // whenever the status is active — cleaveAbility() then finds it normally.
  const blazingWeapon = statuses?.blazing_weapon;
  const abilities =
    blazingWeapon && (Number(blazingWeapon.remaining) || 0) > 0
      ? [
          ...(baseStats.abilities ?? []),
          {
            id: "blazing_weapon",
            type: "passive",
            radius: Number(blazingWeapon.radius) || 250,
            damageFraction: Number(blazingWeapon.damageFraction) || 0.5,
            trueDamage: true,
          },
        ]
      : baseStats.abilities;

  // Grab Tree (Nature Mountain Giant): while holding a tree, weapon becomes
  // siege, can hit air, and damage is multiplied (gra2 from map extract).
  const grabTree = statuses?.grab_tree;
  const holdingTree = grabTree && (Number(grabTree.hitsRemaining) || 0) > 0;
  const grabMult = holdingTree
    ? Number(grabTree.damageMultiplier) || 1
    : 1;

  return {
    ...baseStats,
    abilities,
    armor: (Number(baseStats.armor) || 0) + armorBonus,
    attackType: holdingTree
      ? grabTree.attackType || "siege"
      : baseStats.attackType,
    canAttackAir: holdingTree
      ? grabTree.canAttackAir !== false
      : baseStats.canAttackAir,
    damage:
      ((Number(baseStats.damage) || 0) * (1 + damageBonus) +
        (Number(status.flatDamage) || 0)) *
      grabMult,
    attackSpeedMultiplier: Math.max(0, 1 + attackSpeedBonus),
    moveSpeed:
      (Number(baseStats.moveSpeed) || 0) *
      Math.max(
        0,
        Number.isFinite(Number(status.moveSpeedFactor))
          ? Number(status.moveSpeedFactor)
          : 1,
      ) *
      Math.max(
        0,
        Number.isFinite(Number(auraBonuses.moveSpeedFactor))
          ? Number(auraBonuses.moveSpeedFactor)
          : 1,
      ),
    healthRegenPerSecond:
      (Number(baseStats.healthRegenPerSecond) || 0) +
      passiveHealthRegenPerSecond(baseStats) +
      status.healthRegenPerSecond +
      (Number(auraBonuses.healthRegenPerSecond) || 0),
    lifestealFraction: Math.max(
      Number(baseStats.lifestealFraction) || 0,
      Number(auraBonuses.lifestealFraction) || 0,
    ),
    manaRegenBonus: Number(auraBonuses.manaRegenBonus) || 0,
    reflectFraction: Math.max(
      Number(baseStats.reflectFraction) || 0,
      Number(auraBonuses.reflectFraction) || 0,
    ),
    spellDamageReduction: Math.max(
      Number(baseStats.spellDamageReduction) || 0,
      Number(status.spellDamageReduction) || 0,
    ),
    spellDamageTakenBonus: Number(auraBonuses.spellDamageTakenBonus) || 0,
  };
}

export function procSucceeds(chance, rng) {
  return rng() < Math.max(0, Math.min(1, Number(chance) || 0));
}

function abilityKey(ability) {
  return `${ability?.id ?? ""} ${(ability?.name ?? "").toLowerCase()}`;
}

export function resolveOnHitAbilities(
  attackerDefinition,
  targetDefinition,
  rng,
) {
  const result = {
    damageMultiplier: 1,
    bonusDamage: 0,
    stunDuration: 0,
    chainLightning: null,
    carrionSwarm: null,
    bounceAttack: null,
    deathAndDecay: null,
    chillDuration: 0,
    poison: null,
    lifestealFraction: 0,
    weakenDuration: 0,
    weakenAmount: 0,
    blindDuration: 0,
    blindMissChance: 0,
    overtake: false,
    clubSwipe: null,
    freeze: null,
    soulSteal: false,
    soulStealHealFraction: 0,
    slowDuration: 0,
    slowMoveSpeedFactor: 1,
    armorShredPerHit: 0,
    armorShredMax: 0,
    abolishMagic: null,
  };

  for (const ability of attackerDefinition?.abilities ?? []) {
    const key = abilityKey(ability);

    if (/critical strike|air_critical|air critical|vicious_winds|vicious winds/.test(key)) {
      if (
        /air critical|air_critical|vicious_winds|vicious winds/.test(key) &&
        !targetDefinition?.isAir
      ) {
        continue;
      }
      if (procSucceeds(ability.chance ?? 1, rng)) {
        result.damageMultiplier *= Number(ability.damageMultiplier) || 1;
      }
      continue;
    }

    // Splash Attack (e.g. Corrupted's netherdrake/Shadow Drake): flat "adds N
    // damage" on every hit, on top of the splash radius handled separately
    // via splashAbility(). Always-on, unlike the generic chance-gated branch
    // below (and unlike plain "Splash Damage", which has no flat bonus).
    if (/splash_attack|splash attack/.test(key)) {
      result.bonusDamage += Number(ability.bonusDamage) || 0;
      continue;
    }

    // Corrosive Breath (Nature's Emerald Dragon): every hit permanently
    // stacks an armor reduction on the victim up to a cap — always triggers,
    // no proc chance mentioned in the tooltip.
    if (/corrosive_breath|corrosive breath/.test(key)) {
      result.armorShredPerHit = Math.max(
        result.armorShredPerHit,
        Number(ability.armorBonus) || 0,
      );
      result.armorShredMax = Math.max(
        result.armorShredMax,
        Number(ability.maxArmorReduction) || 0,
      );
      continue;
    }

    // Weakening Attack (Corrupted Ent/Treant/Annihilator): every hit reduces
    // the victim's own outgoing damage for a duration — always triggers, no
    // proc chance mentioned in the tooltip.
    if (/weakening_attack|weakening attack/.test(key)) {
      const amount = Number(ability.damageBonus) || 0;
      if (amount < 0) {
        const duration =
          Number(ability.duration) ||
          Number(
            String(ability.rawDescription ?? "").match(
              /for\s+(\d+(?:\.\d+)?)\s*sec/i,
            )?.[1],
          ) ||
          20;
        result.weakenDuration = Math.max(result.weakenDuration, duration);
        result.weakenAmount = Math.min(result.weakenAmount, amount);
      }
      continue;
    }

    if (/\bbash\b|\bheadshot\b|\bavalanche\b/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.bonusDamage += Number(ability.bonusDamage) || 0;
        const stun =
          Number(ability.stunDuration) ||
          Number(
            String(ability.rawDescription ?? "").match(
              /(\d+(?:\.\d+)?)\s*sec/i,
            )?.[1],
          ) ||
          0;
        result.stunDuration = Math.max(result.stunDuration, stun);
      }
      continue;
    }

    // Heavy Club / Club Mastery (Desert Ogre / Ogre Lord): two independent
    // proc chances on the same ability — a stun+bonus-damage half (like
    // bash) and a separate AoE "swipe" half applied by the caller, since it
    // needs the attacker's position.
    if (/heavy_club|club_mastery/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.bonusDamage += Number(ability.bonusDamage) || 0;
        result.stunDuration = Math.max(
          result.stunDuration,
          Number(ability.stunDuration) || 1,
        );
      }
      if (procSucceeds(ability.swipeChance ?? 0, rng)) {
        result.clubSwipe = ability;
      }
      continue;
    }

    // Bash (Nature's Ancient Protector): chance on hit to stun and deal
    // bonus damage — same shape as Heavy Club's stun half, no swipe.
    if (/\bbash\b/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.bonusDamage += Number(ability.bonusDamage) || 0;
        result.stunDuration = Math.max(
          result.stunDuration,
          Number(ability.stunDuration) || 1,
        );
      }
      continue;
    }

    if (/chain lightning|lightning_attack/.test(key)) {
      if (procSucceeds(ability.chance ?? 1, rng)) {
        result.chainLightning = ability;
      }
      continue;
    }

    if (/carrion\s*swarm/.test(key)) {
      if (procSucceeds(ability.chance ?? 0.25, rng)) {
        result.carrionSwarm = ability;
      }
      continue;
    }

    // Bouncing Attack (e.g. Chaos's Quill Demon, Pandaren's Bouncing Glaive):
    // every hit also strikes additional nearby enemies for reduced weapon
    // damage — always-on, no proc chance mentioned in the tooltip.
    if (/bouncing_attack|bouncing attack|bouncing_glaive|bouncing glaive/.test(key)) {
      result.bounceAttack = ability;
      continue;
    }

    // Overtake (Corrupted's Incubus): chance on hit to take control of the
    // attacked unit (mind control), rather than a damage effect.
    if (/\bovertake\b/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.overtake = true;
      }
      continue;
    }

    // Decaying Attack (Undead's Lich King): exclusive roll — either Soul Steal
    // (instant kill + heal) or Death and Decay (ground-zone %max-HP drain).
    // Soul Steal (Undead's Turret of Souls): same instant-kill proc, but the
    // tower's version has no heal ("healFraction" stays 0 via ability data)
    // and no secondary Death and Decay chance.
    if (/decaying_attack|decaying attack|soul_steal|soul steal/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.soulSteal = true;
        result.soulStealHealFraction = Math.max(
          result.soulStealHealFraction,
          Number(ability.healFraction) || 0,
        );
      } else if (
        Number(ability.secondaryChance) > 0 &&
        procSucceeds(ability.secondaryChance, rng)
      ) {
        result.deathAndDecay = ability;
      }
      continue;
    }

    if (/chilling/.test(key)) {
      result.chillDuration = Math.max(
        result.chillDuration,
        Number(ability.chillDuration) ||
          Number(
            String(ability.rawDescription ?? "").match(
              /for\s+(\d+(?:\.\d+)?)\s*sec/i,
            )?.[1],
          ) ||
          5,
      );
      continue;
    }

    // Heavy Bolt (Desert Gnoll line): always-on move-speed-only slow on every
    // hit — distinct from "Chilling", which also cuts attack speed by a
    // fixed amount.
    if (/heavy_bolt|heavy bolt/.test(key)) {
      result.slowDuration = Math.max(
        result.slowDuration,
        Number(ability.duration) ||
          Number(
            String(ability.rawDescription ?? "").match(
              /for\s+(\d+(?:\.\d+)?)\s*sec/i,
            )?.[1],
          ) ||
          2,
      );
      result.slowMoveSpeedFactor = Math.min(
        result.slowMoveSpeedFactor,
        1 -
          (Number(ability.slowFraction) ||
            Number(
              String(ability.rawDescription ?? "").match(
                /by\s+(\d+(?:\.\d+)?)\s*%/i,
              )?.[1],
            ) / 100 ||
            0.2),
      );
      continue;
    }

    // Frost Attack (Northern: Hrimthrusa/Ice Queen/Ice Troll priests): chance
    // on hit vs a ground unit to root it in ice (like a stun) and burn it
    // with a damage-per-second effect for the freeze's duration. Applied by
    // the caller since it needs to write a DoT status onto the victim.
    if (/frost_attack|frost attack/.test(key)) {
      if (!targetDefinition?.isAir && procSucceeds(ability.chance, rng)) {
        result.freeze = ability;
      }
      continue;
    }

    if (/(?:poison|plague)/.test(key) && /attack|arrows/.test(key)) {
      if (procSucceeds(ability.chance ?? 1, rng)) {
        result.poison = ability;
      }
      continue;
    }

    // Salamander's Poison (Desert): on-hit poison spit — doesn't fit the
    // "*_attack"/"*_arrows" naming above, so it needs its own explicit match.
    if (/salamander_s_poison|salamander's poison/.test(key)) {
      if (procSucceeds(ability.chance ?? 1, rng)) {
        result.poison = ability;
      }
      continue;
    }

    // Slow Poison (Nature spiders): always-on on-hit poison + attack/move slow.
    if (/slow_poison|slow poison/.test(key)) {
      if (procSucceeds(ability.chance ?? 1, rng)) {
        result.poison = ability;
      }
      continue;
    }

    // Abolish Magic (Nature Dryad / Keeper / Ancient Keeper): chance on hit to
    // strip positive buffs from the target (AoE when radius is authored).
    if (/abolish_magic|abolish magic/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.abolishMagic = ability;
      }
      continue;
    }

    // Fowlhunter / Elite Fowlhunter (Desert Gnoll line): always-on bonus
    // damage vs flying targets only — no proc chance in the source data.
    if (/fowlhunter/.test(key)) {
      if (targetDefinition?.isAir) {
        result.damageMultiplier *= Number(ability.damageMultiplier) || 1;
      }
      continue;
    }

    // Blind (Desert Harpy Witch): chance on hit to force the victim to miss
    // most of its own attacks for a short duration.
    if (/\bblind\b/.test(key)) {
      if (procSucceeds(ability.chance, rng)) {
        result.blindDuration = Math.max(
          result.blindDuration,
          Number(ability.blindDuration) ||
            Number(
              String(ability.rawDescription ?? "").match(
                /for\s+(\d+(?:\.\d+)?)\s*s/i,
              )?.[1],
            ) ||
            4,
        );
        result.blindMissChance = Math.max(
          result.blindMissChance,
          Number(ability.blindMissChance) ||
            Number(
              String(ability.rawDescription ?? "").match(
                /miss\s+(\d+(?:\.\d+)?)\s*%/i,
              )?.[1],
            ) / 100 ||
            0.9,
        );
      }
      continue;
    }

    if (
      Number(ability.lifestealFraction) > 0 ||
      /vampire\s*attack|steal_life|steal\s*life|lifesteal/.test(key)
    ) {
      const fraction =
        Number(ability.lifestealFraction) ||
        Number(
          String(ability.rawDescription ?? "").match(
            /(\d+(?:\.\d+)?)\s*%/,
          )?.[1],
        ) / 100 ||
        0;
      result.lifestealFraction = Math.max(result.lifestealFraction, fraction);
      continue;
    }

    // Generic chance × multiplier / bonus from tooltip-parsed fields.
    if (
      Number(ability.chance) > 0 &&
      (Number(ability.damageMultiplier) > 1 || Number(ability.bonusDamage) > 0) &&
      !/pulverize|splash|cleav|line damage|carrion/.test(key)
    ) {
      if (procSucceeds(ability.chance, rng)) {
        if (Number(ability.damageMultiplier) > 1) {
          result.damageMultiplier *= Number(ability.damageMultiplier);
        }
        if (Number(ability.bonusDamage) > 0) {
          result.bonusDamage += Number(ability.bonusDamage);
        }
      }
    }
  }

  return result;
}

export function demolishMultiplier(definition) {
  for (const ability of definition?.abilities ?? []) {
    if (!/\bdemolish\b|\bdestruct\b/.test(abilityKey(ability))) continue;
    return Number(ability.buildingDamageMultiplier) || 1.5;
  }
  return 1;
}

export function reflectFraction(definition) {
  let best = 0;
  for (const ability of definition?.abilities ?? []) {
    // Prefer an explicit authored fraction (e.g. Quills/Bristleback) over
    // name-matching, which only covers the historical thornshell/thorns wording.
    const explicit = Number(ability.reflectFraction);
    if (explicit > 0) {
      best = Math.max(best, explicit);
      continue;
    }
    if (!/thornshell|thorns|reflect/.test(abilityKey(ability))) continue;
    const fraction =
      Number(
        String(ability.rawDescription ?? "").match(
          /reflects?\s+(\d+(?:\.\d+)?)\s*%/i,
        )?.[1],
      ) / 100 ||
      0;
    best = Math.max(best, fraction);
  }
  return best;
}

export function passiveDamageTakenMultiplier(definition) {
  let mult = 1;
  for (const ability of definition?.abilities ?? []) {
    if (Number(ability.damageTakenMultiplier) > 0) {
      mult *= Number(ability.damageTakenMultiplier);
    } else if (/thornshell/i.test(abilityKey(ability))) {
      const taken =
        Number(
          String(ability.rawDescription ?? "").match(
            /reduces?\s+all\s+damage\s+(?:dealt\s+)?to\s+(\d+(?:\.\d+)?)\s*%/i,
          )?.[1],
        ) / 100;
      if (taken > 0) mult *= taken;
    }
  }
  return mult;
}

export function resolveIncomingDefense(
  defenderDefinition,
  context,
  rng,
) {
  let damageMultiplier = 1;
  let flatReduction = 0;
  let minDamageAfterFlat = null;

  for (const ability of defenderDefinition?.abilities ?? []) {
    const key = abilityKey(ability);
    if (
      /\bevade\b|\bevasion\b|\bagile\b|liquid_body|liquid body/.test(key) &&
      context.kind === "attack"
    ) {
      if (procSucceeds(ability.chance, rng)) {
        return {
          negated: true,
          reflected: false,
          damageMultiplier: 0,
          flatReduction: 0,
          minDamageAfterFlat: null,
        };
      }
      continue;
    }

    // Hard Shell (and similar): chance to shave a flat amount off an incoming
    // attack's raw weapon damage — distinct from a % multiplier.
    if (/hard[_\s]?shell/.test(key) && context.kind === "attack") {
      const amount = Number(ability.reduceAmount) || 0;
      if (amount > 0 && procSucceeds(ability.chance, rng)) {
        flatReduction = Math.max(flatReduction, amount);
      }
      continue;
    }

    // Hardened Skin (Nature's Mountain Giant): always-on flat reduction on
    // every incoming attack, no proc chance mentioned in the tooltip.
    if (/hardened_skin/.test(key) && context.kind === "attack") {
      flatReduction = Math.max(flatReduction, Number(ability.reduceAmount) || 0);
      continue;
    }

    // Spell Immune (Nature's Ancient Keeper/Ancient Protector): fully
    // negates incoming spell damage.
    if (/spell_immune|spell immune/.test(key) && context.kind === "spell") {
      return {
        negated: true,
        reflected: false,
        damageMultiplier: 0,
        flatReduction: 0,
        minDamageAfterFlat: null,
      };
    }

    // Incorporeal (Nature's Ancient Keeper): chance to evade an incoming
    // attack entirely, same resolution as Evasion.
    if (/incorporeal/.test(key) && context.kind === "attack") {
      if (procSucceeds(ability.chance, rng)) {
        return {
          negated: true,
          reflected: false,
          damageMultiplier: 0,
          flatReduction: 0,
          minDamageAfterFlat: null,
        };
      }
      continue;
    }

    // Field-driven intoxication-style defense (Pandaren's Drunk/Wasted/Beyond
    // Smashed): independent evade roll, then a separate "near miss" roll that
    // lets the hit through at a small fraction, plus an always-on flat
    // reduction — three explicit numeric fields so they combine without
    // relying on name-matching.
    // Tank Armor (Mech): flatDamageReduction + minDamageAfterFlat floor (Assk).
    if (context.kind === "attack") {
      if (Number(ability.evadeChance) > 0 && procSucceeds(ability.evadeChance, rng)) {
        return {
          negated: true,
          reflected: false,
          damageMultiplier: 0,
          flatReduction: 0,
          minDamageAfterFlat: null,
        };
      }
      if (Number(ability.nearMissChance) > 0 && procSucceeds(ability.nearMissChance, rng)) {
        damageMultiplier *= Number.isFinite(Number(ability.nearMissDamageFraction))
          ? Number(ability.nearMissDamageFraction)
          : 0.1;
      }
      if (Number(ability.flatDamageReduction) > 0) {
        flatReduction += Number(ability.flatDamageReduction);
        if (Number.isFinite(Number(ability.minDamageAfterFlat))) {
          const floor = Number(ability.minDamageAfterFlat);
          minDamageAfterFlat =
            minDamageAfterFlat == null
              ? floor
              : Math.max(minDamageAfterFlat, floor);
        }
      }
    }

    if (ability.id === "defend" || /\bdefend\b/.test(key)) {
      const reflection = ability.projectileReflection;
      if (
        context.directProjectile &&
        context.attackType === reflection?.attackType &&
        procSucceeds(reflection.chance, rng)
      ) {
        return {
          negated: reflection.negatesDamage !== false,
          reflected: true,
          damageMultiplier: reflection.negatesDamage === false ? damageMultiplier : 0,
          flatReduction: 0,
        };
      }
      if (context.kind === "attack" && context.isRanged) {
        damageMultiplier *= 1 - (Number(ability.rangedDamageReduction) || 0);
      }
      if (context.kind === "spell") {
        damageMultiplier *= 1 - (Number(ability.spellDamageReduction) || 0);
      }
      continue;
    }

    if (context.kind === "spell" && Number(ability.spellDamageReduction) > 0) {
      damageMultiplier *= 1 - Number(ability.spellDamageReduction);
    }
  }

  return {
    negated: false,
    reflected: false,
    damageMultiplier: Math.max(0, damageMultiplier),
    flatReduction,
    minDamageAfterFlat,
  };
}

export function cleaveAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) =>
      /cleaving_attack|cleaving attack|pulverize|cleave|shredder_attack|\bstomp\b|fire_breath|fire breath|\bwhirlwind\b|blazing_weapon|blazing weapon/.test(
        abilityKey(ability),
      ),
    ) ?? null
  );
}

/**
 * WC3/CFDE missile splash uses three concentric AoE fields (Object Editor):
 * ua1f full, ua1h medium/half, ua1q small/quarter. Per project decision these
 * authored AoE footprints are treated as DIAMETERS (like other area effects,
 * e.g. Rot/Plague Cloud/Immolation) — halve each before scaling to pixels.
 */
export function splashAbility(definition, rangeScale = 1) {
  // Pulverize is chance-gated cleave, not every-attack missile splash.
  const ability = (definition?.abilities ?? []).find((candidate) =>
    /splash_damage|splash damage|splash attack|\bsplash\b/.test(
      abilityKey(candidate),
    ),
  );
  if (!ability) return null;
  const scale = Math.max(0, Number(rangeScale) || 0);
  const quarter = Number(ability.quarterRadius ?? ability.radius);
  if (!Number.isFinite(quarter)) return null;
  const half = Number.isFinite(Number(ability.halfRadius))
    ? Number(ability.halfRadius)
    : quarter;
  const full = Number.isFinite(Number(ability.fullRadius))
    ? Number(ability.fullRadius)
    : 0;
  return {
    radius: Math.max(0, (quarter / 2) * scale),
    full: Math.max(0, (full / 2) * scale),
    half: Math.max(0, (half / 2) * scale),
    quarter: Math.max(0, (quarter / 2) * scale),
    mediumFactor: Number.isFinite(Number(ability.mediumDamageFactor))
      ? Number(ability.mediumDamageFactor)
      : 0.5,
    smallFactor: Number.isFinite(Number(ability.smallDamageFactor))
      ? Number(ability.smallDamageFactor)
      : 0.25,
    hasDistanceFalloff: ability.hasDistanceFalloff === true,
  };
}

/**
 * Suicide: a zero-damage caster (attack damage 0) that walks to the nearest
 * ground target and self-destructs instead of auto-attacking. CFDE tooltip
 * gives two exclusive damage bands (e.g. "275 damage ... in 150 range and 125
 * damage ... in 300 range") — WC3 Cluster Rockets-style: inner band wins,
 * outer band applies only beyond the inner radius, nothing beyond the outer.
 */
export function suicideAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "suicide",
    ) ?? null
  );
}

/** Burning Ammo (Orc Catapult): every attack leaves a timed ground-fire zone at the impact point. */
export function burningAmmoAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "burning_ammo") ??
    null
  );
}

/** Berserk: self-buff on kill — attack/move speed up, but takes more damage for its duration. */
export function berserkAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "berserk") ??
    null
  );
}

/**
 * Berserk rider (Forest Troll Trapper CFDE tooltip): while the unit has lost at
 * least `missingHealthThreshold` of max HP, grant `missingHealthFlatDamage`.
 * Returns 0 when the ability omits those fields or the HP condition is unmet.
 */
export function berserkMissingHealthFlatDamage(unit, ability) {
  const threshold = Number(ability?.missingHealthThreshold);
  const flat = Number(ability?.missingHealthFlatDamage);
  if (!(threshold > 0) || !(flat > 0)) return 0;
  const maxHp = Number(unit?.maxHp) || 0;
  if (!(maxHp > 0)) return 0;
  const missingFraction = 1 - (Number(unit.hp) || 0) / maxHp;
  return missingFraction >= threshold ? flat : 0;
}

/**
 * Split (e.g. Naga Ancient Hydra chain: on death, spawn N copies of a
 * follow-up unit; Elemental's Fire line: after N landed attacks, spawns an
 * identical copy of the attacker). Callers distinguish behavior via context.
 */
export function splitAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "split") ??
    null
  );
}

/**
 * Bonus vs. air (e.g. Naga's Riptide Attack): flat % extra damage on every
 * attack against flying victims. Keyed on the `bonusVsAirFraction` field
 * rather than a specific ability id, so any race's tooltip can reuse it.
 */
export function bonusVsAirAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => Number(ability.bonusVsAirFraction) > 0,
    ) ?? null
  );
}

/** Detonate: on-death AoE with linear falloff ("up to N damage ... farther away take less"). */
export function detonateAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "detonate",
    ) ?? null
  );
}

/**
 * Inducted Rage (Mech goblinshredder n01T): each hit from an enemy special
 * building permanently stacks attack speed and escalates on-death Detonate.
 * Object data: A00J (Aspb spellbook) + A09C (AIs2 attack-speed) + A09B (Amnx).
 */
export function inductedRageAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "inducted_rage",
    ) ?? null
  );
}

/** A09B Dda2 / Dda3 by hit count 0..4 (ability levels 1..5). */
export const INDUCTED_RAGE_DETONATE_DAMAGE = [50, 100, 200, 400, 800];
export const INDUCTED_RAGE_DETONATE_RADIUS = [300, 350, 400, 450, 500];
/** A09C Isx1 attack-speed bonus by hit count 0..4. */
export const INDUCTED_RAGE_ATTACK_SPEED = [0, 0.5, 1, 1.5, 2];
export const INDUCTED_RAGE_MAX_HITS = 4;

export function inductedRageHitCount(unit) {
  return Math.max(
    0,
    Math.min(INDUCTED_RAGE_MAX_HITS, Math.floor(Number(unit?.inductedRageHits) || 0)),
  );
}

/**
 * Detonate damage/radius for a dying unit. Shredder (has Inducted Rage) uses
 * the A09B level table; every other Detonate carrier keeps its authored values.
 */
export function detonateStatsForUnit(ability, unit, definition) {
  const baseDamage = Number(ability?.damage) || 0;
  const baseRadius = Number(ability?.radius) || 0;
  if (!inductedRageAbility(definition)) {
    return { damage: baseDamage, radius: baseRadius };
  }
  const hits = inductedRageHitCount(unit);
  return {
    damage: INDUCTED_RAGE_DETONATE_DAMAGE[hits] ?? baseDamage,
    radius: INDUCTED_RAGE_DETONATE_RADIUS[hits] ?? baseRadius,
  };
}

/**
 * Record one Inducted Rage hit and return whether the special's effect is blocked.
 * Stacking always applies (capped at 4); the 60% block is a separate roll.
 */
export function registerInductedRageHit(unit, ability, rng = Math.random) {
  if (!unit || !ability) return false;
  const prev = inductedRageHitCount(unit);
  const next = Math.min(INDUCTED_RAGE_MAX_HITS, prev + 1);
  unit.inductedRageHits = next;
  unit.statuses ??= {};
  unit.statuses.inducted_rage = {
    attackSpeedBonus: INDUCTED_RAGE_ATTACK_SPEED[next] ?? next * 0.5,
  };
  const chance = Number.isFinite(Number(ability.chance))
    ? Number(ability.chance)
    : 0.6;
  return rng() < chance;
}

/** Linear falloff: full damage at the center, 0 at (and beyond) the radius. */
export function detonateDamageAt(distance, radius, maxDamage) {
  const r = Math.max(0, Number(radius) || 0);
  const max = Math.max(0, Number(maxDamage) || 0);
  if (r <= 0 || max <= 0) return 0;
  const d = Math.max(0, Number(distance) || 0);
  if (d >= r) return 0;
  return max * (1 - d / r);
}

/** Exclusive-band damage: inner radius wins, otherwise outer radius, otherwise 0. */
export function suicideDamageAt(distance, radius, damage, secondaryRadius, secondaryDamage) {
  const d = Math.max(0, Number(distance) || 0);
  const r1 = Math.max(0, Number(radius) || 0);
  const r2 = Math.max(0, Number(secondaryRadius) || 0);
  if (r1 > 0 && d <= r1) return Math.max(0, Number(damage) || 0);
  if (r2 > 0 && d <= r2) return Math.max(0, Number(secondaryDamage) || 0);
  return 0;
}

/**
 * Incinerate (e.g. Corrupted's Void Keeper/Void Walker): each attack on the
 * same target deals a growing bonus (base WC3 "ANic" ability — Nic1 = bonus
 * per consecutive hit). Resets whenever the attacker switches targets.
 */
export function incinerateAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "incinerate",
    ) ?? null
  );
}

/** Bonus damage from N consecutive Incinerate hits on the same target. */
export function incinerateStackBonus(ability, stacks) {
  const step = Number(ability?.stackDamage) || 7;
  return Math.max(0, Number(stacks) || 0) * step;
}

/**
 * Incinerate's on-kill explosion: two flat tiers (CFDE tooltip's "up to N ...
 * and half of the damage" — full within the inner radius, half within the
 * outer, nothing beyond), not a linear falloff like Detonate.
 */
export function incinerateExplosionDamageAt(distance, innerRadius, damage, outerRadius) {
  const full = Math.max(0, Number(damage) || 0);
  if (full <= 0) return 0;
  const d = Math.max(0, Number(distance) || 0);
  const inner = Math.max(0, Number(innerRadius) || 0);
  if (inner > 0 && d <= inner) return full;
  const outer = Math.max(0, Number(outerRadius) || 0);
  if (outer > 0 && d <= outer) return full / 2;
  return 0;
}

/**
 * True invulnerability (e.g. Mech's Gobbo Machinist): negates all incoming
 * damage at the source, before any armor/defense math runs. Distinct from
 * `hasCcImmunity` below, which only blocks debuffs, not damage.
 */
export function isInvulnerable(definition) {
  return (definition?.abilities ?? []).some(
    (ability) => ability.id === "invulnerable",
  );
}

/**
 * CC immunity ("immune to certain negative effects", e.g. Mech's Adamant
 * Golem / Iron Golem "Immune"): blocks stun/slow-type debuffs from landing,
 * but does not reduce damage taken. Distinct from Spell Reduction / Resistant
 * Skin (`blocksCertainSpells`), which only blocks a subset of spells and
 * otherwise shortens negative durations.
 */
export function hasCcImmunity(definition) {
  return (definition?.abilities ?? []).some((ability) => ability.id === "immune");
}

/** Auto Repair (e.g. Mech's Gobbo Machinist): heals damaged allies over time instead of attacking. */
export function repairAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "auto_repair") ??
    null
  );
}

/** Astral Grenade (Mech's Flamegunner Sergeant): mana burn + AoE slow on every hit. */
export function astralGrenadeAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "astral_grenade") ??
    null
  );
}

/**
 * Secondary anti-air missiles: Rocket Tank AA Rockets or Goliath Stinger Missiles.
 * Shared tick path in game.js (`tickAaRockets`).
 */
export function aaRocketsAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) =>
        ability.id === "aa_rockets" || ability.id === "stinger_missiles",
    ) ?? null
  );
}

/** Target Priority (Mech's Goliath): prefer air units when acquiring targets. */
export function prefersAirTargets(definition) {
  return (definition?.abilities ?? []).some(
    (ability) =>
      ability.id === "target_priority" || ability.preferAir === true,
  );
}

/** Lay Mine (Mech's Mine Layer): periodically drops a proximity mine that detonates on enemy contact. */
export function layMineAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "lay_mine") ?? null
  );
}

/** Build splash zones from a tower definition (same diameter semantics as splashAbility). */
export function towerSplashZones(tower, rangeScale = 1) {
  if (!tower || !Number.isFinite(Number(tower.splash))) return null;
  const scale = Math.max(0, Number(rangeScale) || 0);
  const quarter = Number(tower.quarterRadius ?? tower.splash);
  const half = Number.isFinite(Number(tower.halfRadius))
    ? Number(tower.halfRadius)
    : quarter;
  const full = Number.isFinite(Number(tower.fullRadius))
    ? Number(tower.fullRadius)
    : 0;
  return {
    radius: Math.max(0, (quarter / 2) * scale),
    full: Math.max(0, (full / 2) * scale),
    half: Math.max(0, (half / 2) * scale),
    quarter: Math.max(0, (quarter / 2) * scale),
    mediumFactor: Number.isFinite(Number(tower.mediumDamageFactor))
      ? Number(tower.mediumDamageFactor)
      : 0.5,
    smallFactor: Number.isFinite(Number(tower.smallDamageFactor))
      ? Number(tower.smallDamageFactor)
      : 0.25,
    hasDistanceFalloff: true,
  };
}

/** Feedback (e.g. Nightelf Assassin/faeriedragon/Elune's Lantern): on-hit mana burn dealt as bonus damage. */
export function feedbackAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "feedback") ??
    null
  );
}

/** Manaburn (e.g. Nature's Furbolg Elder Shaman): chance to burn the victim's
 * mana and deal damage equal to the amount burned, capped by manaBurnAmount. */
export function manaburnAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "manaburn") ??
    null
  );
}

/** Corrosive Attack (e.g. Nightelf Avenging Spirit): on-hit temporary armor reduction. */
export function corrosiveAttackAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "corrosive_attack",
    ) ?? null
  );
}

/**
 * Chilling Attack (e.g. Northern's Azure Drake, Undead's Frost Wyrm):
 * unconditional (no chance roll) — "All units hit get chilled" — unlike the
 * `chance`-gated Frost Attack. Exposed as a pure lookup so splash-damage
 * callers can chill every splash victim directly, since the generic on-hit
 * proc pipeline (`resolveOnHitAbilities`) is deliberately skipped for splash
 * targets to avoid re-rolling chance-based procs (crit, lifesteal, ...) once
 * per victim.
 */
export function chillingAttackAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => /chilling/.test(ability.id)) ??
    null
  );
}

/** Heal on Kill (e.g. Nightelf Avenging Spirit): heals the attacker by a fraction of max HP on a killing blow. */
export function healOnKillAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "heal_on_kill",
    ) ?? null
  );
}

/** Revenge (e.g. Nightelf Avatar of Vengeance): on death, deals damage back to the killing unit (not buildings). */
export function revengeAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "revenge") ??
    null
  );
}

/** Multi Shot (e.g. Nightelf Amazon/Ranger): a single attack simultaneously hits N nearby enemies at full damage. */
export function multiShotAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) =>
        ability.id === "multi_shot" || ability.id === "multishot",
    ) ?? null
  );
}

/** Bouncing Attack (e.g. Nightelf Glaive Thrower): each attack chains to additional nearby enemies at reduced damage. */
export function bouncingAttackAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "bouncing_attack",
    ) ?? null
  );
}

/**
 * Aftershock (Elemental's Earth line): flat bonus siege damage on every hit,
 * scaled by the attacker's *missing* HP fraction ("reduced proportionally to
 * the elemental's current HP" — full current HP ⇒ no bonus, near death ⇒
 * full `maxBonusDamage`). Needs the live attacker entity, not just its
 * static definition, so it can't live in resolveOnHitAbilities.
 */
export function aftershockBonus(definition, attacker) {
  const ability = (definition?.abilities ?? []).find(
    (a) => a.id === "aftershock",
  );
  const maxBonus = Number(ability?.maxBonusDamage) || 0;
  const maxHp = Number(attacker?.maxHp) || 0;
  if (!ability || maxBonus <= 0 || maxHp <= 0) return 0;
  const hpFraction = Math.max(0, Math.min(1, (Number(attacker.hp) || 0) / maxHp));
  return maxBonus * (1 - hpFraction);
}

/** Static Shock (Elemental's Lightning line): melee-only reactive retaliation targeting the attacker. */
export function staticShockAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "static_shock") ??
    null
  );
}

/** Lightning Attack (Elemental's Lightning line): regular attack replaced by a multi-target spell hit. */
export function lightningAttackAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "lightning_attack",
    ) ?? null
  );
}

/** Illusion (Elemental's Water line): chance on hit to spawn a weaker/frailer copy of the attacker. */
export function illusionAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "illusion") ??
    null
  );
}

/**
 * Attack-count Split (Elemental's Greater Fire): after N attacks the unit
 * becomes two identical copies. Distinct from death-Split (Naga Hydra), which
 * carries `splitInto` and is handled by `splitAbility`/`triggerSplit`.
 */
export function attackCountSplitAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => {
      if (ability.id !== "split") return false;
      if (ability.splitInto) return false;
      if (Number(ability.afterAttacks) > 0) return true;
      return /after\s+\d+\s+attacks/i.test(String(ability.rawDescription ?? ""));
    }) ?? null
  );
}

/** Feral Rage (Nature's Bear line): on being hit, chance to self-buff damage. */
export function feralRageAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "feral_rage") ??
    null
  );
}

/**
 * Instability (Elemental's Wind line): damage taken fills a bank; at threshold
 * the unit deals spell damage to the nearest valid enemy.
 */
export function instabilityAbility(definition) {
  return (
    (definition?.abilities ?? []).find((ability) => ability.id === "instability") ??
    null
  );
}

/**
 * Parse Bouncing Attack target count / per-bounce reduction from authored
 * fields or the CFDE tooltip text ("up to N enemies, dealing X% less...").
 */
export function bouncingAttackParams(ability) {
  if (!ability) {
    return { maxTargets: 2, damageReductionPerBounce: 0, bounceRange: 0 };
  }
  const text = String(ability.rawDescription ?? "");
  const maxFromText = Number(text.match(/up to\s+(\d+)\s+enemies/i)?.[1]);
  const pctFromText = Number(text.match(/(\d+(?:\.\d+)?)%\s+less/i)?.[1]);
  const maxTargets = Math.max(
    1,
    Number(ability.maxTargets) ||
      (Number.isFinite(maxFromText) ? maxFromText : 0) ||
      2,
  );
  const reduction = Number.isFinite(Number(ability.damageReductionPerBounce))
    ? Number(ability.damageReductionPerBounce)
    : Number.isFinite(pctFromText)
      ? pctFromText / 100
      : 0;
  // Prefer war3map.w3u ua1f (authored as bounceRange). Legacy `radius` on
  // Energy Tower was the same value before the field was renamed.
  const bounceRange = Number.isFinite(Number(ability.bounceRange))
    ? Number(ability.bounceRange)
    : Number.isFinite(Number(ability.radius))
      ? Number(ability.radius)
      : 0;
  return {
    maxTargets,
    damageReductionPerBounce: Math.max(0, Math.min(1, reduction)),
    bounceRange: Math.max(0, bounceRange),
  };
}

/**
 * Line Damage (e.g. Elf Ballista, Desert Ballista Tower, Mech Flamegunner):
 * a piercing attack that also hits everything within `radius` behind the
 * primary target, at full weapon damage. Requires a numeric `radius` field —
 * a sibling race (Corrupted's Infernal Tank) reuses this ability id for a
 * flat bonus-spell-damage variant with no radius (see
 * `lineSpellDamageAbility` below), which this deliberately does not match.
 */
export function lineDamageAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) =>
        ability.id === "line_damage" && Number.isFinite(Number(ability.radius)),
    ) ?? null
  );
}

/**
 * Line Damage's flat-spell-bonus variant (Corrupted's Infernal Tank/Machine):
 * "Deals N additional spell damage on each attack to all enemies in a line".
 * No AoE radius is given in the tooltip; CFDE's raw ability data (A04W's
 * `Iob2/3/4` = 100 across levels) is used as the line width.
 */
export function lineSpellDamageAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) => ability.id === "line_damage" && ability.radius == null,
    ) ?? null
  );
}
