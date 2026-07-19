/**
 * Gold / lumber economy.
 */

/**
 * @param {{ gold?: number, lumber?: number }} start
 */
export function createEconomy(start = {}) {
  return {
    gold: start.gold ?? 0,
    lumber: start.lumber ?? 0,
    incomeTimer: 0,
  };
}

/**
 * @param {{ gold: number, lumber: number }} eco
 * @param {{ gold: number, lumber: number }} cost
 */
export function canAfford(eco, cost) {
  return eco.gold >= cost.gold && eco.lumber >= cost.lumber;
}

/**
 * @param {{ gold: number, lumber: number }} eco
 * @param {{ gold: number, lumber: number }} cost
 * @returns {boolean}
 */
export function spend(eco, cost) {
  if (!canAfford(eco, cost)) return false;
  eco.gold -= cost.gold;
  eco.lumber -= cost.lumber;
  return true;
}

/**
 * @param {{ gold: number }} eco
 * @param {number} amount
 */
export function grantBounty(eco, amount) {
  eco.gold += Math.max(0, amount);
}

/**
 * @typedef {{
 *   interval: number,
 *   baseGold: number,
 *   baseLumber: number,
 *   taxPerBuilding: number
 * }} IncomeConfig
 */

/**
 * @param {{ gold: number, lumber: number, incomeTimer: number }} eco
 * @param {number} buildingCount
 * @param {number} dt
 * @param {IncomeConfig} config
 * @returns {boolean} true if income paid this tick
 */
export function tickIncome(eco, buildingCount, dt, config) {
  eco.incomeTimer += dt;
  if (eco.incomeTimer < config.interval) return false;
  eco.incomeTimer -= config.interval;
  const tax = Math.max(0, buildingCount) * config.taxPerBuilding;
  eco.gold += Math.max(0, config.baseGold - tax);
  eco.lumber += config.baseLumber;
  return true;
}

export const DEFAULT_INCOME = {
  interval: 8,
  baseGold: 28,
  baseLumber: 12,
  taxPerBuilding: 1,
};
