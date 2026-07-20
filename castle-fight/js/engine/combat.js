/**
 * Attack × armor damage helpers.
 *
 * Final hit damage:
 *   baseDamage × attackTypeTable[armorType] × (1 − armorDamageReduction(armor))
 *
 * Type table is CFDE Beta 9.04 Gameplay Constants (see data/combat-table.json),
 * not the classic melee WC3 matrix. Flat armor uses the WC3 positive-armor curve.
 */

/**
 * WC3 positive-armor damage reduction fraction.
 * armor 0 → 0%, armor 2 ≈ 10.7%, armor 5 ≈ 23.1%, armor 7 ≈ 29.6%.
 * @param {number} armor
 */
export function armorDamageReduction(armor) {
  const a = Number(armor) || 0;
  if (a >= 0) return (a * 0.06) / (1 + 0.06 * a);
  return 2 - 0.94 ** -a;
}

/**
 * @param {number} amount
 * @param {string} attackType
 * @param {string} armorType
 * @param {{ multiplier: Record<string, Record<string, number>> }} table
 * @param {number} [armor=0]
 * @returns {number}
 */
export function damageAfterArmor(amount, attackType, armorType, table, armor = 0) {
  const row = table?.multiplier?.[attackType];
  const typeMult = row?.[armorType] ?? 1;
  const afterType = amount * typeMult;
  const a = Number(armor) || 0;
  // armorDamageReduction() returns a *subtractive* fraction for armor >= 0
  // (e.g. 0.1071 → 10.71% less damage) but the full *multiplier* itself for
  // armor < 0 (e.g. 1.1164 → 11.64% more damage) — it must be applied
  // differently depending on sign, or negative-armor debuffs (auras/statuses
  // pushing effective armor below the unit's own base) wrongly zero out
  // all incoming damage instead of increasing it.
  const multiplier = a >= 0 ? 1 - armorDamageReduction(a) : armorDamageReduction(a);
  return Math.max(0, afterType * multiplier);
}

/**
 * @param {{ damage: number, attackType: string }} attacker
 * @param {{ armorType: string, armor?: number }} defender
 * @param {{ multiplier: Record<string, Record<string, number>> }} table
 */
export function rollAttackDamage(attacker, defender, table) {
  return damageAfterArmor(
    attacker.damage,
    attacker.attackType,
    defender.armorType,
    table,
    defender.armor ?? 0,
  );
}

/**
 * @param {object} attacker unit-like
 * @param {object} target unit-like
 */
export function canAttackTarget(attacker, target) {
  if (!attacker || !target) return false;
  if (target.isAir && !attacker.canAttackAir) return false;
  if (!target.isAir && !attacker.canAttackGround) return false;
  return true;
}

export function selectAttackProfile(attacker, target) {
  const targetType = target?.isAir ? "air" : "ground";
  return (
    (attacker?.attacks ?? []).find(
      (profile) =>
        profile.target === targetType ||
        profile.target === "all" ||
        (Array.isArray(profile.targets) &&
          profile.targets.includes(targetType)),
    ) ?? null
  );
}
