/**
 * Local expanding-radius grid A* for blocked chase detours.
 *
 * Hard obstacles: solid AABBs + body circles (standing / jammed).
 * Soft cost: nearby moving bodies (Continuum Crowds–style density discomfort)
 * so paths prefer open flanks without hard-blocking every walker.
 *
 * Perf: binary-heap open set, spatial body index, per-radius expansion caps,
 * optional shared search budget from the caller.
 */

export const NAV_CELL_RADII = [2, 4, 8, 16, 32];
export const NAV_REPATH_INTERVAL = 0.75;
export const NAV_FAIL_WAIT = 0.75;
export const NAV_BLACKLIST_TTL = 2.5;
/** Max A* node expansions per map-cell radius tier. */
export const NAV_EXPANSIONS_BY_RADIUS = {
  2: 800,
  4: 1600,
  8: 3200,
  16: 5000,
  32: 7000,
};
/** Soft density penalty per nearby body (added to edge cost). */
export const NAV_DENSITY_COST = 18;

export function pointHitsSolid(x, y, solids, pad) {
  for (const s of solids) {
    if (
      x > s.cx - s.hw - pad &&
      x < s.cx + s.hw + pad &&
      y > s.cy - s.hh - pad &&
      y < s.cy + s.hh + pad
    ) {
      return true;
    }
  }
  return false;
}

export function segmentHitsAabb(ax, ay, bx, by, solid, pad) {
  const L = solid.cx - solid.hw - pad;
  const R = solid.cx + solid.hw + pad;
  const T = solid.cy - solid.hh - pad;
  const B = solid.cy + solid.hh + pad;
  const inside = (x, y) => x > L && x < R && y > T && y < B;
  if (inside(ax, ay) || inside(bx, by)) return true;
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, ax - L) &&
    clip(dx, R - ax) &&
    clip(-dy, ay - T) &&
    clip(dy, B - ay) &&
    t0 < t1
  );
}

/** Min distance from segment AB to point C. */
export function distSegmentPoint(ax, ay, bx, by, cx, cy) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-8) return Math.hypot(cx - ax, cy - ay);
  let t = ((cx - ax) * dx + (cy - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(cx - (ax + dx * t), cy - (ay + dy * t));
}

/**
 * Spatial hash for body circles — O(1) neighborhood vs O(n) scans in A*.
 * @param {{ x: number, y: number, id?: string }[]} bodies
 * @param {number} cellSize
 */
export function buildBodyIndex(bodies, cellSize = 64) {
  const cs = Math.max(16, cellSize);
  const buckets = new Map();
  for (const b of bodies ?? []) {
    if (!b) continue;
    const key = `${Math.floor(b.x / cs)},${Math.floor(b.y / cs)}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(b);
    else buckets.set(key, [b]);
  }
  return {
    cellSize: cs,
    buckets,
    countNear(x, y, radius, ignore) {
      if (!(radius > 0)) return 0;
      const r2 = radius * radius;
      const minC = Math.floor((x - radius) / cs);
      const maxC = Math.floor((x + radius) / cs);
      const minR = Math.floor((y - radius) / cs);
      const maxR = Math.floor((y + radius) / cs);
      let n = 0;
      for (let row = minR; row <= maxR; row += 1) {
        for (let col = minC; col <= maxC; col += 1) {
          const bucket = buckets.get(`${col},${row}`);
          if (!bucket) continue;
          for (const u of bucket) {
            if (ignore && ignore.has(String(u.id))) continue;
            const dx = u.x - x;
            const dy = u.y - y;
            if (dx * dx + dy * dy < r2) n += 1;
          }
        }
      }
      return n;
    },
    hits(x, y, radius, ignore) {
      return this.countNear(x, y, radius, ignore) > 0;
    },
    hitsSegment(ax, ay, bx, by, radius, ignore) {
      if (!(radius > 0)) return false;
      const minX = Math.min(ax, bx) - radius;
      const maxX = Math.max(ax, bx) + radius;
      const minY = Math.min(ay, by) - radius;
      const maxY = Math.max(ay, by) + radius;
      const minC = Math.floor(minX / cs);
      const maxC = Math.floor(maxX / cs);
      const minR = Math.floor(minY / cs);
      const maxR = Math.floor(maxY / cs);
      for (let row = minR; row <= maxR; row += 1) {
        for (let col = minC; col <= maxC; col += 1) {
          const bucket = buckets.get(`${col},${row}`);
          if (!bucket) continue;
          for (const u of bucket) {
            if (ignore && ignore.has(String(u.id))) continue;
            if (distSegmentPoint(ax, ay, bx, by, u.x, u.y) < radius) return true;
          }
        }
      }
      return false;
    },
  };
}

/**
 * True when the open segment is blocked by a solid or a body circle.
 * @param {object} opts
 * @param {object[]} opts.solids
 * @param {number} opts.pad
 * @param {{ x: number, y: number, id?: string }[]} [opts.standing]
 * @param {number} [opts.standingRadius]
 * @param {Set<string>|string[]} [opts.ignoreStandingIds]
 * @param {ReturnType<typeof buildBodyIndex>} [opts.bodyIndex]
 */
export function segmentBlocked(ax, ay, bx, by, opts) {
  const solids = opts.solids ?? [];
  const pad = opts.pad ?? 0;
  for (const s of solids) {
    if (segmentHitsAabb(ax, ay, bx, by, s, pad)) return true;
  }
  const r = opts.standingRadius ?? 0;
  if (!(r > 0)) return false;
  const ignore = opts.ignoreStandingIds
    ? opts.ignoreStandingIds instanceof Set
      ? opts.ignoreStandingIds
      : new Set(opts.ignoreStandingIds)
    : null;
  if (opts.bodyIndex) {
    return opts.bodyIndex.hitsSegment(ax, ay, bx, by, r, ignore);
  }
  const standing = opts.standing ?? [];
  for (const u of standing) {
    if (ignore && ignore.has(String(u.id))) continue;
    if (distSegmentPoint(ax, ay, bx, by, u.x, u.y) < r) return true;
  }
  return false;
}

function heuristic(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

/** Binary min-heap on `.f` for A* open set. */
function heapPush(heap, node) {
  heap.push(node);
  let i = heap.length - 1;
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (heap[p].f <= heap[i].f) break;
    const tmp = heap[p];
    heap[p] = heap[i];
    heap[i] = tmp;
    i = p;
  }
}

function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (heap.length && last) {
    heap[0] = last;
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let smallest = i;
      if (l < heap.length && heap[l].f < heap[smallest].f) smallest = l;
      if (r < heap.length && heap[r].f < heap[smallest].f) smallest = r;
      if (smallest === i) break;
      const tmp = heap[i];
      heap[i] = heap[smallest];
      heap[smallest] = tmp;
      i = smallest;
    }
  }
  return top;
}

/**
 * Expanding-radius local A* (map-cell radii 2→4→8→16→32).
 * @returns {{ points: { x: number, y: number }[], expansions?: number } | null}
 */
export function findLocalPath(opts) {
  const {
    startX,
    startY,
    goalX,
    goalY,
    mapWidth,
    mapHeight,
    cellSize,
    solids = [],
    pad = 0,
    standing = [],
    standingRadius = 0,
    ignoreStandingIds = null,
    radii = NAV_CELL_RADII,
    densityBodies = null,
    densityRadius = 0,
    densityCost = NAV_DENSITY_COST,
    expansionsByRadius = NAV_EXPANSIONS_BY_RADIUS,
  } = opts;
  const step = Math.max(16, Math.floor(cellSize / 4));
  const ignore =
    ignoreStandingIds instanceof Set
      ? ignoreStandingIds
      : ignoreStandingIds
        ? new Set(ignoreStandingIds)
        : new Set();

  const hardIndex =
    opts.bodyIndex ??
    (standing.length ? buildBodyIndex(standing, Math.max(step, standingRadius * 2)) : null);
  const softIndex =
    densityBodies?.length && densityRadius > 0
      ? buildBodyIndex(densityBodies, Math.max(step, densityRadius * 2))
      : null;

  const isBlocked = (x, y) => {
    if (x < pad || y < pad || x > mapWidth - pad || y > mapHeight - pad) {
      return true;
    }
    if (pointHitsSolid(x, y, solids, pad)) return true;
    if (hardIndex && standingRadius > 0 && hardIndex.hits(x, y, standingRadius, ignore)) {
      return true;
    }
    return false;
  };

  const goalWalkable = (x, y) => {
    if (x < pad || y < pad || x > mapWidth - pad || y > mapHeight - pad) {
      return false;
    }
    if (pointHitsSolid(x, y, solids, pad)) return false;
    if (hardIndex && standingRadius > 0 && hardIndex.hits(x, y, standingRadius, ignore)) {
      return false;
    }
    return true;
  };

  const softPenalty = (x, y) => {
    if (!softIndex || !(densityRadius > 0) || !(densityCost > 0)) return 0;
    const n = softIndex.countNear(x, y, densityRadius, ignore);
    return n * densityCost;
  };

  const snap = (x, y) => ({
    x: Math.round(x / step) * step,
    y: Math.round(y / step) * step,
  });

  let totalExpansions = 0;

  for (const cellRadius of radii) {
    const worldR = cellRadius * cellSize;
    const midX = (startX + goalX) * 0.5;
    const midY = (startY + goalY) * 0.5;
    const minX = Math.max(pad, midX - worldR);
    const maxX = Math.min(mapWidth - pad, midX + worldR);
    const minY = Math.max(pad, midY - worldR);
    const maxY = Math.min(mapHeight - pad, midY + worldR);

    const inBox = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;

    let start = snap(startX, startY);
    if (isBlocked(start.x, start.y) || !inBox(start.x, start.y)) {
      let found = null;
      let best = Infinity;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = start.x + dx * step;
          const ny = start.y + dy * step;
          if (!inBox(nx, ny) || isBlocked(nx, ny)) continue;
          const d = Math.hypot(nx - startX, ny - startY);
          if (d < best) {
            best = d;
            found = { x: nx, y: ny };
          }
        }
      }
      if (!found) continue;
      start = found;
    }

    let goal = snap(goalX, goalY);
    if (!goalWalkable(goal.x, goal.y) || !inBox(goal.x, goal.y)) {
      let found = null;
      let best = Infinity;
      for (let dy = -3; dy <= 3; dy += 1) {
        for (let dx = -3; dx <= 3; dx += 1) {
          const nx = goal.x + dx * step;
          const ny = goal.y + dy * step;
          if (!inBox(nx, ny) || !goalWalkable(nx, ny)) continue;
          const d = Math.hypot(nx - goalX, ny - goalY);
          if (d < best) {
            best = d;
            found = { x: nx, y: ny };
          }
        }
      }
      if (!found) continue;
      goal = found;
    }

    const key = (x, y) => `${x},${y}`;
    const startKey = key(start.x, start.y);
    const goalKey = key(goal.x, goal.y);
    if (startKey === goalKey) {
      return { points: [{ x: goal.x, y: goal.y }], expansions: totalExpansions };
    }

    const open = [];
    heapPush(open, {
      x: start.x,
      y: start.y,
      g: 0,
      f: heuristic(start.x, start.y, goal.x, goal.y),
    });
    const came = new Map();
    const gScore = new Map([[startKey, 0]]);
    const closed = new Set();
    const dirs = [
      [step, 0, 1],
      [-step, 0, 1],
      [0, step, 1],
      [0, -step, 1],
      [step, step, Math.SQRT2],
      [step, -step, Math.SQRT2],
      [-step, step, Math.SQRT2],
      [-step, -step, Math.SQRT2],
    ];

    let guard = 0;
    const guardMax = expansionsByRadius[cellRadius] ?? 4000;
    while (open.length && guard < guardMax) {
      guard += 1;
      totalExpansions += 1;
      const cur = heapPop(open);
      const ck = key(cur.x, cur.y);
      if (closed.has(ck)) continue;
      // Stale heap entry (worse g already recorded).
      if (cur.g > (gScore.get(ck) ?? Infinity) + 1e-6) continue;
      closed.add(ck);
      if (ck === goalKey) {
        const points = [];
        let k = goalKey;
        while (k) {
          const [xs, ys] = k.split(",");
          points.push({ x: Number(xs), y: Number(ys) });
          k = came.get(k);
        }
        points.reverse();
        if (
          points.length > 1 &&
          Math.hypot(points[0].x - startX, points[0].y - startY) < step * 0.6
        ) {
          points.shift();
        }
        return { points, expansions: totalExpansions };
      }

      for (const [dx, dy, costMul] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!inBox(nx, ny)) continue;
        if (dx !== 0 && dy !== 0) {
          if (isBlocked(cur.x + dx, cur.y) || isBlocked(cur.x, cur.y + dy)) {
            continue;
          }
        }
        const towardGoal = Math.hypot(nx - goal.x, ny - goal.y) < step * 0.75;
        if (towardGoal ? !goalWalkable(nx, ny) : isBlocked(nx, ny)) continue;
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const edge = step * costMul + softPenalty(nx, ny);
        const tentative = (gScore.get(ck) ?? Infinity) + edge;
        if (tentative >= (gScore.get(nk) ?? Infinity)) continue;
        came.set(nk, ck);
        gScore.set(nk, tentative);
        const f = tentative + heuristic(nx, ny, goal.x, goal.y);
        heapPush(open, { x: nx, y: ny, g: tentative, f });
      }
    }
  }
  return null;
}

/**
 * Advance waypoint index; returns current steer point or null if path done.
 */
export function navPathSteerPoint(navPath, unitX, unitY, arriveR) {
  if (!navPath?.points?.length) return null;
  const r = arriveR ?? 22;
  while (navPath.nextIndex < navPath.points.length) {
    const p = navPath.points[navPath.nextIndex];
    if (Math.hypot(p.x - unitX, p.y - unitY) <= r) {
      navPath.nextIndex += 1;
      continue;
    }
    return p;
  }
  return null;
}

/** Deterministic jitter in [0, 1) from unit id — desync repaths in a crowd. */
export function navRepathJitter(unitId) {
  const s = String(unitId ?? "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}
