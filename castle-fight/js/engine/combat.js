/**
 * Attack × armor damage helpers.
 */

/**
 * @param {number} amount
 * @param {string} attackType
 * @param {string} armorType
 * @param {{ multiplier: Record<string, Record<string, number>> }} table
 * @returns {number}
 */
export function damageAfterArmor(amount, attackType, armorType, table) {
  const row = table?.multiplier?.[attackType];
  const mult = row?.[armorType] ?? 1;
  return Math.max(0, amount * mult);
}

/**
 * @param {{ damage: number, attackType: string }} attacker
 * @param {{ armorType: string }} defender
 * @param {{ multiplier: Record<string, Record<string, number>> }} table
 */
export function rollAttackDamage(attacker, defender, table) {
  return damageAfterArmor(attacker.damage, attacker.attackType, defender.armorType, table);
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
