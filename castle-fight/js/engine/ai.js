import {
  freeBuildingAnchors,
  tryPlaceBuilding,
  tryRecruitCastleDefender,
  castleItemCost,
  castleMaxDefenders,
  tryUpgradeBuilding,
} from "./game.js";
import { canAfford } from "./economy.js";
import { laneForCell } from "./map.js";

/**
 * @param {{ personalities: object[] }} data
 * @param {() => number} rng
 * @param {{ forceId?: string }} [opts]
 */
export function pickPersonality(data, rng, opts = {}) {
  const list = data.personalities ?? [];
  if (!list.length) return null;
  if (opts.forceId) {
    return list.find((p) => p.id === opts.forceId) ?? list[0];
  }
  const i = Math.floor(rng() * list.length);
  return list[i];
}

function isProducer(definition) {
  return Boolean(definition?.spawnUnitId);
}

function isTower(definition) {
  return Boolean(definition?.tower) || definition?.role === "tower";
}

/** Active race roster — Human today, any race snapshot later. */
function activeRoster(state) {
  return state.ai?.roster ?? state.roster ?? state.human;
}

/**
 * Air producer for any race: explicit role, or a building that spawns an air unit.
 * Strategies must not hardcode race-specific ids (e.g. Gryphon Rock).
 */
export function isAirProducer(state, definition, side = "ai") {
  if (!definition) return false;
  if (definition.role === "air") return true;
  const unitId = definition.spawnUnitId;
  if (!unitId) return false;
  return Boolean(state[side]?.unitsById[unitId]?.isAir);
}

function ownsAirProducer(state, side) {
  return state[side].buildings.some((building) => {
    if (!(building.hp > 0)) return false;
    return isAirProducer(
      state,
      state[side].buildingsById[building.defId],
      side,
    );
  });
}

/** True when the cell sits in the forward (field-facing) build pocket. */
function isFrontCell(map, side, cell) {
  if (side === "ai") return cell.col < map.frontCols;
  return cell.col >= map.backCols;
}

/**
 * How close a cell is to the castle wall inside the front pocket (0..1).
 * AI front cols grow toward the castle; player front cols grow away from it.
 */
function wallProximity(map, side, cell) {
  if (!isFrontCell(map, side, cell)) return 0;
  if (side === "ai") {
    // col 0 = midfield tip, col frontCols-1 = against the wall
    return map.frontCols <= 1 ? 1 : cell.col / (map.frontCols - 1);
  }
  // player: first front col is against the wall
  const frontIndex = cell.col - map.backCols;
  return map.frontCols <= 1 ? 1 : 1 - frontIndex / (map.frontCols - 1);
}

/** 0 at vertical map center, 1 at the extreme north/south edge. */
function verticalEdgeFactor(map, row) {
  const mid = (map.rows - 1) / 2;
  if (mid <= 0) return 0;
  return Math.min(1, Math.abs(row - mid) / mid);
}

/**
 * 0 at the terrace/deep seam, 1 at the deepest rear cells (behind the castle /
 * map edge). Front-pocket cells return 0.
 *
 * On the expanded CFDE grid, backCols alone is not enough — without this,
 * every deep cell tied and sort-by-row parked producers on the shallow north
 * strip beside the roads instead of the rear corners.
 */
function keepDepthFactor(map, side, cell) {
  if (isFrontCell(map, side, cell)) return 0;
  if (map.backCols <= 1) return 1;
  if (side === "ai") {
    const i = cell.col - map.frontCols;
    return Math.min(1, Math.max(0, i / (map.backCols - 1)));
  }
  return Math.min(1, Math.max(0, 1 - cell.col / (map.backCols - 1)));
}

/**
 * Score a free cell for a building type.
 * Towers: front wall + vertical center. Producers/expensive: back corners.
 *
 * @param {object} state
 * @param {"player"|"ai"} side
 * @param {object} definition
 * @param {{ col: number, row: number }} cell
 */
export function scorePlacementCell(state, side, definition, cell) {
  const map = state.map;
  const front = isFrontCell(map, side, cell);
  const wall = wallProximity(map, side, cell);
  const edge = verticalEdgeFactor(map, cell.row);
  const depth = keepDepthFactor(map, side, cell);
  const cost = (Number(definition.gold) || 0) + (Number(definition.lumber) || 0);
  const hideDeep =
    isProducer(definition) ||
    definition.isLegendary ||
    definition.role === "support" ||
    cost >= 350;

  if (isTower(definition)) {
    let score = 0;
    if (front) {
      score += 24 + wall * 16;
      score += (1 - edge) * 14;
    } else {
      score -= 30;
      score -= edge * 8;
      score -= depth * 6;
    }
    return score;
  }

  // Producers, supports, legendaries — tuck behind the castle toward corners.
  let score = 0;
  if (front) {
    score -= 20 + wall * 6;
    score -= (1 - edge) * 4;
  } else {
    score += 22;
    score += edge * 14;
    score += depth * 20;
  }
  if (hideDeep && !front) score += 6 + edge * 4 + depth * 8;
  if (hideDeep && front) score -= 8;
  return score;
}

/**
 * Pick a free cell for the chosen building (lane bias + placement score).
 */
export function pickPlacementCell(
  state,
  side,
  definition,
  cells,
  preferredLane,
  personality,
  rng,
) {
  if (!cells.length) return null;
  const roll = typeof rng === "function" ? rng : () => 0;
  const laneBias = personality?.laneBias ?? 0.5;
  const scored = cells.map((cell) => {
    let score = scorePlacementCell(state, side, definition, cell);
    const lane = laneForCell(state.map, cell);
    if (lane === preferredLane) score += laneBias < 0.3 ? 10 : 4;
    score += roll() * 3;
    return { cell, score, jitter: roll() };
  });
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      // Sticky jitter — sorted row/col always collapsed onto the north pocket
      // on the tall CFDE grid when many rear corners tied.
      a.jitter - b.jitter,
  );
  // Widen the jitter pool: depth+edge create a larger band of near-best rear
  // corners (N and S) than the old top-4 north-only slice.
  const best = scored[0].score;
  const nearBest = scored.filter((entry) => entry.score >= best - 4);
  const pool = nearBest.length
    ? nearBest
    : scored.slice(0, Math.min(8, scored.length));
  return pool[Math.floor(roll() * pool.length)].cell;
}

/** Living unit-producing structures on a side. */
export function producerCount(state, side) {
  return state[side].buildings.filter((building) => {
    if (building.hp <= 0) return false;
    return isProducer(state[side].buildingsById[building.defId]);
  }).length;
}

function cheapestProducerGold(state) {
  let min = Infinity;
  const roster = activeRoster(state);
  for (const definition of [
    ...(roster.buildings ?? []),
    ...(roster.upgrades ?? []),
  ]) {
    if (!isProducer(definition)) continue;
    if (definition.predecessorId != null) continue;
    const gold = Number(definition.gold) || 0;
    if (gold > 0 && gold < min) min = gold;
  }
  return Number.isFinite(min) ? min : 100;
}

function cheapestAirProducerGold(state) {
  let min = Infinity;
  const roster = activeRoster(state);
  for (const definition of [
    ...(roster.buildings ?? []),
    ...(roster.upgrades ?? []),
  ]) {
    if (!isAirProducer(state, definition)) continue;
    if (definition.predecessorId != null) continue;
    const gold = Number(definition.gold) || 0;
    if (gold > 0 && gold < min) min = gold;
  }
  return Number.isFinite(min) ? min : null;
}

/**
 * Early game must expand producers for income. Upgrading the first barracks into
 * Stronghold then buying a 0-gold tower left the AI broke for minutes.
 */
export function aiShouldUpgradeNow(state, personality, side = "ai") {
  const producers = producerCount(state, side);
  const expand = personality?.expandAggressiveness ?? 0.5;
  const save = personality?.saveForExpensive ?? 0.25;
  const minProducers =
    save >= 0.55 ? 2 : expand >= 0.85 ? 4 : expand >= 0.45 ? 3 : 2;
  if (producers < minProducers) return false;

  const reserve = cheapestProducerGold(state);
  // Savers start banking sooner; expanders keep a larger cash cushion.
  const reserveMul =
    save >= 0.55 ? 0.55 + expand * 0.25 : 1.1 + expand * 0.4;
  if (state[side].eco.gold < reserve * reserveMul) return false;
  return true;
}

/**
 * @param {object} state game state
 * @param {"ai"} side
 * @param {object} personality
 * @param {() => number} rng
 * @returns {{ buildingId: string, cell: { col: number, row: number } } | null}
 */
export function decideBuild(state, side, personality, rng = state.rng) {
  const team = state[side];
  const cells = freeBuildingAnchors(state, side);
  if (!cells.length) return null;

  const enemyArmor = summarizeEnemy(state, side);
  const roster = activeRoster(state);
  const buildableDefinitions = [
    ...(roster.buildings ?? []),
    ...(roster.upgrades ?? []).filter(
      (building) => building.predecessorId == null,
    ),
  ];
  const affordable = buildableDefinitions.filter((b) =>
    canAfford(team.eco, { gold: b.gold, lumber: b.lumber }),
  );
  if (!affordable.length) {
    return null;
  }

  const preferredLane = preferredLaneFor(state, personality, enemyArmor, rng);
  const producers = producerCount(state, side);
  // Early: wait for gold rather than dumping lumber into 0-income towers.
  let buildings = affordable;
  if (producers < 2) {
    const nonTowers = affordable.filter((b) => !isTower(b));
    if (!nonTowers.length) return null;
    buildings = nonTowers;
  } else if (producers < 3) {
    const withoutZeroGoldTowers = affordable.filter(
      (b) => !(isTower(b) && (Number(b.gold) || 0) <= 0),
    );
    if (withoutZeroGoldTowers.length) buildings = withoutZeroGoldTowers;
  }

  // Tunnel/banker: never dump lumber into free tiny towers — upgrade instead.
  if ((personality?.saveForExpensive ?? 0) >= 0.45) {
    buildings = buildings.filter(
      (b) => !(isTower(b) && (Number(b.gold) || 0) <= 0),
    );
    if (!buildings.length) return null;
  }

  // Sky: one cheap ground income opener, then bank for the race's air producer.
  if ((personality?.airFocus ?? 0) > 0.7) {
    const airOwned = ownsAirProducer(state, side);
    const airAffordable = buildings.filter((b) => isAirProducer(state, b));
    const cheapCap = cheapestProducerGold(state) * 1.5;
    if (!airOwned) {
      if (airAffordable.length) {
        buildings = airAffordable;
      } else if (producers < 1) {
        const cheap = buildings.filter(
          (b) =>
            isProducer(b) &&
            !isAirProducer(state, b) &&
            (Number(b.gold) || 0) <= cheapCap,
        );
        if (!cheap.length) return null;
        buildings = cheap;
      } else {
        // Hold gold for the first air producer — no second ground spam.
        return null;
      }
    } else {
      const airGold = cheapestAirProducerGold(state) ?? 200;
      const preferred = buildings.filter(
        (b) =>
          isAirProducer(state, b) ||
          b.role === "support" ||
          b.role === "legendary" ||
          (isProducer(b) && (Number(b.gold) || 0) >= airGold * 0.8),
      );
      if (preferred.length) {
        buildings = preferred;
      } else {
        buildings = buildings.filter(
          (b) => !(isTower(b) && (Number(b.gold) || 0) <= 0),
        );
        if (!buildings.length) return null;
      }
    }
  }

  const scored = buildings.map((b) => ({
    b,
    score: scoreBuilding(
      b,
      personality,
      enemyArmor,
      team,
      rng,
      producers,
      state,
    ),
  }));
  scored.sort(
    (a, c) => c.score - a.score || a.b.id.localeCompare(c.b.id),
  );
  const pick = scored[0]?.b;
  if (!pick) return null;

  // banker: if best is cheap and we can almost afford legendary, sometimes wait
  if ((personality?.saveForExpensive ?? 0) > 0.7) {
    const legend = buildableDefinitions
      .filter((b) => b.isLegendary)
      .sort((a, b) => b.gold - a.gold)[0];
    if (
      legend &&
      !canAfford(team.eco, { gold: legend.gold, lumber: legend.lumber }) &&
      pick.gold < legend.gold * 0.7 &&
      producers >= 2 &&
      rng() < personality.saveForExpensive
    ) {
      return null;
    }
  }

  const laneCells = cells.filter((c) => laneForCell(state.map, c) === preferredLane);
  // Tunnel sticks to one lane; everyone else scores the whole free set so
  // towers go to the wall and producers tuck behind the castle.
  const tunnel = (personality?.laneBias ?? 0.5) < 0.3 && laneCells.length > 0;
  const pool = tunnel ? laneCells : cells;
  const cell = pickPlacementCell(
    state,
    side,
    pick,
    pool,
    preferredLane,
    personality,
    rng,
  );
  if (!cell) return null;
  return { buildingId: pick.id, cell };
}

/**
 * Apply AI decision to state.
 */
export function aiTryBuild(state, personality, rng = state.rng) {
  if (aiShouldUpgradeNow(state, personality)) {
    const upgrade = aiTryUpgrade(state, personality, rng);
    if (upgrade?.action === "upgraded") return upgrade;
    // While banking for an upgrade, do not dump gold into another T1 barracks.
    // Spammer (save≈0) still expands through "waiting"/null/backoff results.
    if (
      (personality?.saveForExpensive ?? 0) >= 0.2 &&
      (upgrade?.action === "waiting" ||
        upgrade?.action === "backoff" ||
        state.ai.upgradePlan)
    ) {
      return upgrade ?? { action: "waiting" };
    }
  } else if (state.ai.upgradePlan) {
    // Drop a stale save-for-upgrade plan while we are still expanding.
    state.ai.upgradePlan = null;
  }

  // Sky: do not drain the air-producer bank into castle garrison.
  const airFocus = personality?.airFocus ?? 0;
  if (!(airFocus > 0.7 && !ownsAirProducer(state, "ai"))) {
    aiTryCastleRecruit(state, rng);
  }

  const decision = decideBuild(state, "ai", personality, rng);
  if (!decision) return null;
  const result = tryPlaceBuilding(state, "ai", decision.buildingId, decision.cell);
  return result.ok ? decision : null;
}

const MAX_UNAFFORDABLE_UPGRADE_ATTEMPTS = 2;
const UPGRADE_RETRY_BACKOFF_DECISIONS = 3;

function upgradePairKey(buildingId, targetDefId) {
  return `${buildingId}:${targetDefId}`;
}

function activeUpgradeBackoffs(state, side) {
  const team = state[side];
  const backoffs = team.upgradeBackoffs ?? {};
  const active = new Set();

  for (const [key, backoff] of Object.entries(backoffs)) {
    const building = team.buildings.find(
      (candidate) => candidate.id === backoff.buildingId,
    );
    const source = building && state[side].buildingsById[building.defId];
    const target = state[side].buildingsById[backoff.targetDefId];
    const stillLinked =
      building?.hp > 0 &&
      source &&
      target &&
      (source.upgradeToIds ?? []).includes(target.id) &&
      target.predecessorId === source.id;
    if (
      !stillLinked ||
      canAfford(team.eco, {
        gold: Number(target?.gold) || 0,
        lumber: Number(target?.lumber) || 0,
      })
    ) {
      delete backoffs[key];
      continue;
    }
    if (backoff.remainingDecisions <= 0) {
      delete backoffs[key];
      continue;
    }
    active.add(key);
    backoff.remainingDecisions -= 1;
  }

  team.upgradeBackoffs = backoffs;
  return active;
}

function chooseUpgradeTarget(state, definition, personality, rng, side) {
  const targets = (definition.upgradeToIds ?? [])
    .map((id) => state[side].buildingsById[id])
    .filter(Boolean);
  if (!targets.length) return null;
  if (targets.length === 1) return targets[0];

  const airFocus = personality?.airFocus ?? 0;
  const scored = targets.map((target) => {
    let score = rng();
    // Sky wants air producers; AA is a counter to enemy air, not an air plan.
    if (isAirProducer(state, target, side)) score += airFocus * 10;
    if (target.role === "aa") score += Math.max(0, 0.45 - airFocus) * 8;
    if (target.role === "ranged") score += (1 - airFocus) * 4;
    return { target, score };
  });
  scored.sort(
    (a, b) =>
      b.score - a.score || a.target.id.localeCompare(b.target.id),
  );
  return scored[0].target;
}

function upgradeCandidates(state, side, personality, rng, blockedPairs) {
  return state[side].buildings
    .filter((building) => building.hp > 0)
    .map((building) => {
      const definition = state[side].buildingsById[building.defId];
      return {
        building,
        target: chooseUpgradeTarget(state, definition, personality, rng, side),
      };
    })
    .filter(
      (candidate) =>
        candidate.target &&
        !blockedPairs.has(
          upgradePairKey(candidate.building.id, candidate.target.id),
        ),
    )
    .sort((a, b) => String(a.building.id).localeCompare(String(b.building.id)));
}

/**
 * Evaluate one existing AI building per decision and upgrade in-place when
 * affordable. Production no longer needs to be paused first.
 */
export function aiTryUpgrade(state, personality, rng = state.rng, side = "ai") {
  const team = state[side];
  const blockedPairs = activeUpgradeBackoffs(state, side);
  let plan = team.upgradePlan ?? null;

  if (!plan) {
    const candidate = upgradeCandidates(
      state,
      side,
      personality,
      rng,
      blockedPairs,
    )[0];
    if (!candidate) return null;
    const cost = {
      gold: Number(candidate.target.gold) || 0,
      lumber: Number(candidate.target.lumber) || 0,
    };
    const affordable = canAfford(team.eco, cost);
    // Spammer (≈0) never banks for upgrades; tunnel/sky/banker can wait.
    const maySave = (personality?.saveForExpensive ?? 0) >= 0.2;
    if (!affordable && !maySave) return null;

    plan = {
      buildingId: candidate.building.id,
      targetDefId: candidate.target.id,
      unaffordableAttempts: 0,
    };
    team.upgradePlan = plan;
  }

  const result = tryUpgradeBuilding(
    state,
    side,
    plan.buildingId,
    plan.targetDefId,
  );
  if (result.ok) {
    team.upgradePlan = null;
    delete team.upgradeBackoffs?.[
      upgradePairKey(plan.buildingId, plan.targetDefId)
    ];
    return {
      action: "upgraded",
      buildingId: plan.buildingId,
      targetDefId: plan.targetDefId,
    };
  }

  if (result.reason === "resources") {
    plan.unaffordableAttempts += 1;
    const keepWaiting =
      plan.unaffordableAttempts < MAX_UNAFFORDABLE_UPGRADE_ATTEMPTS ||
      (personality?.saveForExpensive ?? 0) >= 0.2;
    if (keepWaiting) {
      return {
        action: "waiting",
        buildingId: plan.buildingId,
        targetDefId: plan.targetDefId,
      };
    }
    team.upgradePlan = null;
    team.upgradeBackoffs ??= {};
    team.upgradeBackoffs[upgradePairKey(plan.buildingId, plan.targetDefId)] = {
      buildingId: plan.buildingId,
      targetDefId: plan.targetDefId,
      remainingDecisions: UPGRADE_RETRY_BACKOFF_DECISIONS,
    };
    return {
      action: "backoff",
      buildingId: plan.buildingId,
      targetDefId: plan.targetDefId,
    };
  }

  team.upgradePlan = null;
  return null;
}

/** Buy castle socket items when pressured or when the economy can spare them. */
export function aiTryCastleRecruit(state, rng = state.rng) {
  const team = state.ai;
  const max = castleMaxDefenders(state);
  if (team.castleDefenders.length >= max) return null;

  const producers = producerCount(state, "ai");
  // Blast Staff costs gold+lumber — never drain the opening bank before a line exists.
  if (producers < 2) return null;

  const castle = state.map.aiCastle;
  const cx = castle.x + castle.w / 2;
  const cy = castle.y + castle.h / 2;
  const enemiesNear = state.units.some(
    (u) =>
      u.side === "player" &&
      u.hp > 0 &&
      Math.hypot(u.x - cx, u.y - cy) < 280,
  );

  const staff = state.castleDefense.types.blast_staff;
  if (!staff) return null;
  const cost = castleItemCost(state, "ai", "blast_staff");
  if (!cost) return null;
  const reserve = cheapestProducerGold(state);
  // Keep upgrade/producer headroom; lumber shops must not starve the tech line.
  if (!enemiesNear && team.eco.gold < reserve + cost.gold * 2) return null;
  if (!enemiesNear && cost.lumber > 0 && team.eco.lumber < cost.lumber + reserve) {
    return null;
  }
  if (!canAfford(team.eco, cost)) return null;

  const earlyCap = producers < 3 ? 1 : producers < 4 ? 2 : max;
  const underCap = team.castleDefenders.length < earlyCap;
  if (!(underCap || enemiesNear || rng() < 0.12)) return null;

  const res = tryRecruitCastleDefender(state, "ai", "blast_staff");
  return res.ok ? "blast_staff" : null;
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
    const st = state[u.side].unitsById[u.defId];
    pressure[u.lane] += st.hp;
    if (st.isAir) air += 1;
    if (st.armorType === "heavy" || st.armorType === "fortified") heavy += 1;
    if (
      st.armorType === "light" ||
      st.armorType === "unarmored" ||
      st.armorType === "none"
    ) {
      light += 1;
    }
  }
  return { air, heavy, light, pressure };
}

function scoreBuilding(b, personality, enemy, team, rng, producers, state) {
  let score = 10 + rng() * 4;
  const cost = Number(b.gold) || 0;
  const cheapBias = personality?.cheapBias ?? 0.5;
  const airFocus = personality?.airFocus ?? 0.1;
  const counter = personality?.counterWeight ?? 0.5;
  const expand = personality?.expandAggressiveness ?? 0.5;
  const save = personality?.saveForExpensive ?? 0.25;
  const air = state ? isAirProducer(state, b) : b.role === "air";
  const cheapCap = state ? cheapestProducerGold(state) * 1.5 : 150;

  score += (1 - Math.min(cost / 600, 1)) * cheapBias * 10;
  if (b.isLegendary) score += save * 10;

  if (isProducer(b)) {
    // Open with unit income buildings; keep expanding until the economy breathes.
    score += (4 - Math.min(producers, 4)) * (6 + expand * 10);
    if (air) {
      score += airFocus * 18;
      // Sky still opens with cheap ground income before the first air producer.
      if (producers === 0 && cost > cheapCap) score -= 12;
      else if (producers >= 1) score += airFocus * 14;
    }
    if (b.role === "melee" || b.role === "tank") {
      score += (1 - airFocus) * 6;
      if (producers === 0 && cost <= cheapCap) score += 8;
      score += enemy.light * counter * 2;
    }
    if (b.role === "ranged") score += (1 - airFocus) * 5 + counter * 2;
    if (b.role === "siege") score += (2 + counter * 3) * (1 - airFocus * 0.85);
    if (b.role === "support") score += 1 + (1 - cheapBias) * 3;
    if (b.isLegendary) {
      score += save * 6;
      if (producers === 0) score -= 14;
    }
    if (airFocus > 0.7 && producers >= 1 && !air) {
      score -= airFocus * 16;
    }
  } else if (isTower(b)) {
    // Towers after a stable producer base — never first when broke.
    if (producers < 2) score -= 18;
    else if (producers < 3) score -= 6;
    else score += 3 + (1 - expand) * 4;
    // 0-gold towers give no income; avoid until several producers exist.
    if (cost <= 0 && producers < 3) score -= 12;
    // Tunnel/banker should upgrade the line instead of dumping lumber into tinies.
    if (cost <= 0 && save >= 0.45) score -= 14;
    if (cost <= 0 && cheapBias < 0.5) score -= 8;
    if (b.role === "aa" || b.role === "tower") {
      score += enemy.air * counter * 5 + airFocus * 3;
    }
    if (airFocus > 0.7) score -= 10;
  } else {
    if (b.role === "support") score += 2 + save * 3;
    if (b.role === "siege") score += 2 + counter * 2;
    if (producers < 2) score -= 10;
  }

  score += expand * (team.buildings.length < 8 ? 5 : 0);
  return score;
}
