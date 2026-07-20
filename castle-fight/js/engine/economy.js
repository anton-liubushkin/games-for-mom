/**
 * Gold / lumber economy — Castle Fight DE rules
 * (https://castlefight.cfd/guides/income).
 *
 * - Passive gold income = Σ (building gold cost × type rate), then progressive tax.
 * - Lumber is NOT passive: pure-gold buildings refund a % of gold cost as lumber
 *   when constructed (100% normal / 75% siege). Buildings that cost lumber refund 0.
 * - Building gold prices do not escalate for duplicates (no CFDE anti-spam surcharge).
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
 * @param {{ gold?: number, lumber?: number }} cost
 */
export function canAfford(eco, cost) {
  return eco.gold >= (cost.gold ?? 0) && eco.lumber >= (cost.lumber ?? 0);
}

/**
 * @param {{ gold: number, lumber: number }} eco
 * @param {{ gold?: number, lumber?: number }} cost
 * @returns {boolean}
 */
export function spend(eco, cost) {
  if (!canAfford(eco, cost)) return false;
  eco.gold -= cost.gold ?? 0;
  eco.lumber -= cost.lumber ?? 0;
  return true;
}

/**
 * @param {{ gold: number }} eco
 * @param {number} amount
 */
export function grantBounty(eco, amount) {
  eco.gold += Math.max(0, amount);
}

/** @typedef {"normal"|"siege"|"spell"|"enemy_spell"|"tower"} IncomeClass */

/**
 * Map a building definition to a CFDE income class.
 * @param {object} def
 * @returns {IncomeClass}
 */
export function incomeClassFor(def) {
  if (!def) return "normal";
  if (def.role === "tower" || def.buildingType === "tower") return "tower";
  // Stationary enemy-base siege (Artillery), not the Mortar factory.
  if (def.id === "artillery") return "enemy_spell";
  if (def.role === "siege" && def.spawnUnitId) return "siege";
  if (
    def.role === "support" ||
    def.id === "heroic_shrine" ||
    def.id === "gjallarhorn" ||
    def.id === "vessel_of_purity"
  ) {
    return "spell";
  }
  return "normal";
}

/**
 * @param {IncomeClass} incomeClass
 * @param {object} rates
 */
export function incomeRateForClass(incomeClass, rates = {}) {
  const table = {
    normal: 0.02,
    siege: 0.018,
    spell: 0.012,
    enemy_spell: 0.009,
    tower: 0.008,
    ...rates,
  };
  return table[incomeClass] ?? table.normal;
}

/**
 * Untaxed passive gold income contributed by one building definition.
 * @param {object} def
 * @param {object} [rates]
 */
export function rawIncomeForDefinition(def, rates) {
  const gold = Math.max(0, Number(def?.gold) || 0);
  const rate = incomeRateForClass(incomeClassFor(def), rates);
  return gold * rate;
}

/**
 * Sum untaxed income across living buildings.
 * @param {object[]} buildings
 * @param {Record<string, object>} buildingsById
 * @param {object} [rates]
 */
export function rawIncomeForBuildings(buildings, buildingsById, rates) {
  let total = 0;
  for (const building of buildings ?? []) {
    if ((building.hp ?? 0) <= 0) continue;
    const def = buildingsById[building.defId];
    if (!def) continue;
    total += rawIncomeForDefinition(def, rates);
  }
  return total;
}

/**
 * Progressive tax on raw income. Bracket sizes: normal 25 / mt 20 / ht 12.5.
 * @param {number} raw
 * @param {number} bracket
 */
export function applyProgressiveTax(raw, bracket = 25) {
  const amount = Math.max(0, Number(raw) || 0);
  const step = Math.max(0.0001, Number(bracket) || 25);
  let remaining = amount;
  let effective = 0;
  for (let band = 0; band < 8; band += 1) {
    const slice = Math.min(step, remaining);
    if (slice <= 0) break;
    effective += slice * (1 - 0.1 * band);
    remaining -= slice;
  }
  if (remaining > 0) effective += remaining * 0.2; // 80% tax cap
  return effective;
}

/**
 * Pure-gold buildings refund lumber; anything that costs lumber does not.
 * @param {object} def
 */
export function grantsLumberRefund(def) {
  return (Number(def?.lumber) || 0) <= 0;
}

/**
 * Immediate lumber granted when a building is constructed / upgraded.
 * @param {object} def
 */
export function lumberRefundForDefinition(def) {
  if (!grantsLumberRefund(def)) return 0;
  const gold = Math.max(0, Number(def?.gold) || 0);
  const ratio = incomeClassFor(def) === "siege" ? 0.75 : 1;
  return gold * ratio;
}

/**
 * @param {{ lumber: number }} eco
 * @param {object} def
 * @returns {number} lumber granted
 */
export function grantLumberRefund(eco, def) {
  const amount = lumberRefundForDefinition(def);
  if (amount > 0) eco.lumber += amount;
  return amount;
}

/**
 * @typedef {{
 *   interval: number,
 *   taxBracket?: number,
 *   taxMode?: string,
 *   rates?: Record<string, number>
 * }} IncomeConfig
 */

/**
 * Pay one income tick of taxed gold (no passive lumber).
 * @param {{ gold: number, lumber: number, incomeTimer: number }} eco
 * @param {number} dt
 * @param {IncomeConfig} config
 * @param {number} rawIncome
 * @returns {boolean}
 */
export function tickIncome(eco, dt, config, rawIncome) {
  eco.incomeTimer += dt;
  const interval = Number(config.interval) || 10;
  if (eco.incomeTimer + 1e-9 < interval) return false;
  eco.incomeTimer = Math.max(0, eco.incomeTimer - interval);
  const bracket = Number(config.taxBracket) || 25;
  const payout = applyProgressiveTax(rawIncome, bracket);
  eco.gold += Math.max(0, payout);
  return true;
}

/**
 * Snapshot for HUD tooltips.
 * @param {object[]} buildings
 * @param {Record<string, object>} buildingsById
 * @param {IncomeConfig} config
 * @param {{ gold: number, lumber: number, incomeTimer: number }} eco
 */
export function incomeTooltipModel(buildings, buildingsById, config, eco) {
  const rates = config.rates ?? {};
  const raw = rawIncomeForBuildings(buildings, buildingsById, rates);
  const bracket = Number(config.taxBracket) || 25;
  const taxed = applyProgressiveTax(raw, bracket);
  const interval = Number(config.interval) || 10;
  const living = (buildings ?? []).filter((b) => (b.hp ?? 0) > 0).length;
  const timer = Math.max(0, interval - (Number(eco?.incomeTimer) || 0));
  return {
    raw,
    taxed,
    interval,
    taxMode: config.taxMode ?? "normal",
    taxBracket: bracket,
    buildingCount: living,
    secondsToTick: timer,
  };
}
