import { freeCells, tryPlaceBuilding } from "./game.js";
import { canAfford } from "./economy.js";
import { laneForCell } from "./map.js";

/**
 * @param {{ personalities: object[] }} data
 * @param {() => number} rng
 * @param {{ forceId?: string }} [opts]
 */
export function pickPersonality(data, rng = Math.random, opts = {}) {
  const list = data.personalities ?? [];
  if (!list.length) return null;
  if (opts.forceId) {
    return list.find((p) => p.id === opts.forceId) ?? list[0];
  }
  const i = Math.floor(rng() * list.length);
  return list[i];
}

/**
 * @param {object} state game state
 * @param {"ai"} side
 * @param {object} personality
 * @param {() => number} rng
 * @returns {{ buildingId: string, cell: { col: number, row: number } } | null}
 */
export function decideBuild(state, side, personality, rng = Math.random) {
  const team = state[side];
  const cells = freeCells(state, side);
  if (!cells.length) return null;

  const enemyArmor = summarizeEnemy(state, side);
  const buildings = state.human.buildings.filter((b) =>
    canAfford(team.eco, { gold: b.gold, lumber: b.lumber }),
  );
  if (!buildings.length) {
    // banker may intentionally wait
    if ((personality?.saveForExpensive ?? 0) > 0.6) return null;
    return null;
  }

  const preferredLane = preferredLaneFor(state, personality, enemyArmor, rng);
  const scored = buildings.map((b) => ({
    b,
    score: scoreBuilding(b, personality, enemyArmor, team, rng),
  }));
  scored.sort((a, c) => c.score - a.score);
  const pick = scored[0]?.b;
  if (!pick) return null;

  // banker: if best is cheap and we can almost afford legendary, sometimes wait
  if ((personality?.saveForExpensive ?? 0) > 0.7) {
    const legend = state.human.buildings.find((b) => b.isLegendary);
    if (
      legend &&
      !canAfford(team.eco, { gold: legend.gold, lumber: legend.lumber }) &&
      pick.gold + pick.lumber < 250 &&
      rng() < personality.saveForExpensive
    ) {
      return null;
    }
  }

  const laneCells = cells.filter((c) => laneForCell(state.map, c) === preferredLane);
  const pool = laneCells.length && rng() > (personality?.laneBias ?? 0.5) ? laneCells : cells;
  // tunnel: low laneBias means stick to preferred lane more
  const tunnelPool =
    (personality?.laneBias ?? 0.5) < 0.3 && laneCells.length ? laneCells : pool;
  const cell = tunnelPool[Math.floor(rng() * tunnelPool.length)];
  return { buildingId: pick.id, cell };
}

/**
 * Apply AI decision to state.
 */
export function aiTryBuild(state, personality, rng = Math.random) {
  const decision = decideBuild(state, "ai", personality, rng);
  if (!decision) return null;
  const result = tryPlaceBuilding(state, "ai", decision.buildingId, decision.cell);
  return result.ok ? decision : null;
}

function preferredLaneFor(state, personality, enemyArmor, rng) {
  if ((personality?.laneBias ?? 0.5) < 0.3) {
    if (state.aiTunnelLane == null) state.aiTunnelLane = rng() < 0.5 ? 0 : 1;
    return state.aiTunnelLane;
  }
  if (enemyArmor.pressure[0] === enemyArmor.pressure[1]) return rng() < 0.5 ? 0 : 1;
  return enemyArmor.pressure[0] >= enemyArmor.pressure[1] ? 0 : 1;
}

function summarizeEnemy(state, side) {
  const foes = state.units.filter((u) => u.side !== side && u.hp > 0);
  const pressure = [0, 0];
  let air = 0;
  let heavy = 0;
  let light = 0;
  for (const u of foes) {
    const st = state.unitsById[u.defId];
    pressure[u.lane] += st.hp;
    if (st.isAir) air += 1;
    if (st.armorType === "heavy" || st.armorType === "fortified") heavy += 1;
    if (st.armorType === "light" || st.armorType === "unarmored") light += 1;
  }
  return { air, heavy, light, pressure };
}

function scoreBuilding(b, personality, enemy, team, rng) {
  let score = 10 + rng();
  const cost = b.gold + b.lumber * 0.8;
  const cheapBias = personality?.cheapBias ?? 0.5;
  const airFocus = personality?.airFocus ?? 0.1;
  const counter = personality?.counterWeight ?? 0.5;

  score += (1 - Math.min(cost / 600, 1)) * cheapBias * 12;
  if (b.isLegendary) score += (personality?.saveForExpensive ?? 0) * 8;

  if (b.role === "air") score += airFocus * 14;
  if (b.role === "aa") score += enemy.air * counter * 6 + airFocus * 4;
  if (b.role === "siege") score += 3 + counter * 2;
  if (b.role === "tank" || b.role === "melee") {
    score += enemy.light * counter * 2;
    if (team.buildings.length < 3) score += 8;
  }
  if (b.role === "tower" && team.buildings.length < 2) score -= 6;
  if (b.role === "support") score += 2;

  score += (personality?.expandAggressiveness ?? 0.5) * (team.buildings.length < 6 ? 4 : 0);
  return score;
}
