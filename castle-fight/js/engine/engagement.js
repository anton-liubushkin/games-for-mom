/**
 * Engagement ring slots for unit chase — attackers walk to free points on a
 * ring around the foe instead of stacking on the target center.
 */

export const ENGAGEMENT_SLOT_MIN = 6;
export const ENGAGEMENT_SLOT_MAX = 16;
export const ENGAGEMENT_RING_SEP_MULT = 1.1;

/**
 * Stand-off ring measured in center distance. `attackRange` should already be
 * the center-to-center weapon reach (authored range + 0.5 body radius).
 */
export function engagementRingRadius(attackRange, sep) {
  return Math.max(sep * ENGAGEMENT_RING_SEP_MULT, attackRange * 0.96);
}

export function engagementSlotCount(radius, sep) {
  const n = Math.ceil((2 * Math.PI * radius) / (2 * sep));
  return Math.max(ENGAGEMENT_SLOT_MIN, Math.min(ENGAGEMENT_SLOT_MAX, n));
}

export function engagementSlotPoint(tx, ty, radius, slotIndex, slotCount) {
  const a = (slotIndex / slotCount) * Math.PI * 2;
  return {
    x: tx + Math.cos(a) * radius,
    y: ty + Math.sin(a) * radius,
  };
}

function clearEngagement(unit) {
  unit.engagementSlot = null;
  unit.engagementTargetId = null;
}

/**
 * Pick / refresh a free ring slot for `unit` chasing `targetUnit`.
 * Mutates `unit.engagementSlot` and `unit.engagementTargetId`.
 *
 * @param {(x: number, y: number) => boolean} [opts.lineClear]
 *   When provided, slots with a clear approach from the unit are strongly
 *   preferred over nearer slots buried behind an ally spine.
 * @returns {{ x: number, y: number }}
 */
export function engagementGoal(state, unit, targetUnit, attackRange, sep, opts = {}) {
  if (!targetUnit || targetUnit.hp <= 0) {
    clearEngagement(unit);
    return { x: unit.x, y: unit.y };
  }

  const tid = targetUnit.id;
  if (unit.engagementTargetId !== tid) {
    unit.engagementSlot = null;
    unit.engagementTargetId = tid;
  }

  const R = engagementRingRadius(attackRange, sep);
  const N = engagementSlotCount(R, sep);
  const tx = targetUnit.x;
  const ty = targetUnit.y;
  const lineClear = typeof opts.lineClear === "function" ? opts.lineClear : null;

  /** Slot indices claimed by other allies on the same target. */
  const claimed = new Set();
  for (const ally of state.units) {
    if (ally.hp <= 0 || ally.side !== unit.side || ally.id === unit.id) continue;
    if (ally.target?.type !== "unit" || ally.target.id !== tid) continue;
    if (
      ally.engagementTargetId === tid &&
      ally.engagementSlot != null &&
      ally.engagementSlot >= 0 &&
      ally.engagementSlot < N
    ) {
      claimed.add(ally.engagementSlot);
    }
  }

  const physicallyOccupied = (si) => {
    const p = engagementSlotPoint(tx, ty, R, si, N);
    for (const ally of state.units) {
      if (ally.hp <= 0 || ally.side !== unit.side || ally.id === unit.id) continue;
      if (Math.hypot(ally.x - p.x, ally.y - p.y) < sep) return true;
    }
    return false;
  };

  const blockedForSelf = (si) => {
    if (unit.engagementSlot === si) {
      // Keep own claim unless another body is already sitting on it.
      return physicallyOccupied(si);
    }
    if (claimed.has(si)) return true;
    return physicallyOccupied(si);
  };

  const slotScore = (si) => {
    const p = engagementSlotPoint(tx, ty, R, si, N);
    let score = Math.hypot(p.x - unit.x, p.y - unit.y);
    if (lineClear && !lineClear(p.x, p.y)) score += 480;
    return score;
  };

  if (
    unit.engagementSlot != null &&
    unit.engagementSlot >= 0 &&
    unit.engagementSlot < N &&
    !blockedForSelf(unit.engagementSlot)
  ) {
    // Keep claim unless a clear flank slot is much closer in score (repath).
    const cur = slotScore(unit.engagementSlot);
    let better = null;
    let bestScore = cur - 120;
    for (let si = 0; si < N; si += 1) {
      if (si === unit.engagementSlot || blockedForSelf(si)) continue;
      const s = slotScore(si);
      if (s < bestScore) {
        better = si;
        bestScore = s;
      }
    }
    if (better == null) {
      return engagementSlotPoint(tx, ty, R, unit.engagementSlot, N);
    }
    unit.engagementSlot = better;
    return engagementSlotPoint(tx, ty, R, unit.engagementSlot, N);
  }

  let best = null;
  let bestScore = Infinity;
  let bestId = "";
  for (let si = 0; si < N; si += 1) {
    if (blockedForSelf(si)) continue;
    const s = slotScore(si);
    const id = String(unit.id);
    if (s < bestScore - 1e-6 || (Math.abs(s - bestScore) <= 1e-6 && id < bestId)) {
      best = si;
      bestScore = s;
      bestId = id;
    }
  }

  // Overflow: every slot claimed — still pick best score so rear ranks flank.
  if (best == null) {
    bestScore = Infinity;
    for (let si = 0; si < N; si += 1) {
      const s = slotScore(si);
      if (s < bestScore) {
        best = si;
        bestScore = s;
      }
    }
  }

  unit.engagementSlot = best ?? 0;
  return engagementSlotPoint(tx, ty, R, unit.engagementSlot, N);
}

export function clearUnitEngagement(unit) {
  clearEngagement(unit);
}
