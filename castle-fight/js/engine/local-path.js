/**
 * Local expanding-radius grid A* for blocked chase detours.
 * Obstacles: solid AABBs + standing unit circles (movers ignored).
 */

export const NAV_CELL_RADII = [2, 4, 8, 16, 32];
export const NAV_REPATH_INTERVAL = 0.75;
export const NAV_FAIL_WAIT = 0.75;
export const NAV_BLACKLIST_TTL = 2.5;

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
 * True when the open segment is blocked by a solid or a standing body.
 * @param {object} opts
 * @param {object[]} opts.solids
 * @param {number} opts.pad
 * @param {{ x: number, y: number, id?: string }[]} [opts.standing]
 * @param {number} [opts.standingRadius]
 * @param {Set<string>|string[]} [opts.ignoreStandingIds]
 */
export function segmentBlocked(ax, ay, bx, by, opts) {
  const solids = opts.solids ?? [];
  const pad = opts.pad ?? 0;
  for (const s of solids) {
    if (segmentHitsAabb(ax, ay, bx, by, s, pad)) return true;
  }
  const standing = opts.standing ?? [];
  const r = opts.standingRadius ?? 0;
  if (r > 0 && standing.length) {
    const ignore = opts.ignoreStandingIds
      ? opts.ignoreStandingIds instanceof Set
        ? opts.ignoreStandingIds
        : new Set(opts.ignoreStandingIds)
      : null;
    for (const u of standing) {
      if (ignore && ignore.has(String(u.id))) continue;
      if (distSegmentPoint(ax, ay, bx, by, u.x, u.y) < r) return true;
    }
  }
  return false;
}

function pointHitsStanding(x, y, standing, radius, ignore) {
  if (!(radius > 0) || !standing.length) return false;
  for (const u of standing) {
    if (ignore && ignore.has(String(u.id))) continue;
    if (Math.hypot(u.x - x, u.y - y) < radius) return true;
  }
  return false;
}

function heuristic(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

/**
 * Expanding-radius local A* (map-cell radii 2→4→8→16→32).
 * @returns {{ points: { x: number, y: number }[] } | null}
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
  } = opts;
  const step = Math.max(16, Math.floor(cellSize / 4));
  const ignore =
    ignoreStandingIds instanceof Set
      ? ignoreStandingIds
      : ignoreStandingIds
        ? new Set(ignoreStandingIds)
        : new Set();

  const isBlocked = (x, y) => {
    if (x < pad || y < pad || x > mapWidth - pad || y > mapHeight - pad) {
      return true;
    }
    if (pointHitsSolid(x, y, solids, pad)) return true;
    if (pointHitsStanding(x, y, standing, standingRadius, ignore)) return true;
    return false;
  };

  // Goal may sit on the chase target — allow that cell even if standing there.
  const goalWalkable = (x, y) => {
    if (x < pad || y < pad || x > mapWidth - pad || y > mapHeight - pad) {
      return false;
    }
    if (pointHitsSolid(x, y, solids, pad)) return false;
    // Standing blockers except ignored (chase target).
    if (pointHitsStanding(x, y, standing, standingRadius, ignore)) return false;
    return true;
  };

  const snap = (x, y) => ({
    x: Math.round(x / step) * step,
    y: Math.round(y / step) * step,
  });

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
      // Nudge to nearest free neighbor inside the box.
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
      return { points: [{ x: goal.x, y: goal.y }] };
    }

    const open = [{ x: start.x, y: start.y, g: 0, f: heuristic(start.x, start.y, goal.x, goal.y) }];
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
    const guardMax = 12_000;
    while (open.length && guard < guardMax) {
      guard += 1;
      let bestI = 0;
      for (let i = 1; i < open.length; i += 1) {
        if (open[i].f < open[bestI].f) bestI = i;
      }
      const cur = open.splice(bestI, 1)[0];
      const ck = key(cur.x, cur.y);
      if (closed.has(ck)) continue;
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
        // Drop the start node if it is basically under the unit.
        if (
          points.length > 1 &&
          Math.hypot(points[0].x - startX, points[0].y - startY) < step * 0.6
        ) {
          points.shift();
        }
        return { points };
      }

      for (const [dx, dy, costMul] of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        if (!inBox(nx, ny)) continue;
        // Diagonals: both axial neighbors must be free (no corner cut).
        if (dx !== 0 && dy !== 0) {
          if (isBlocked(cur.x + dx, cur.y) || isBlocked(cur.x, cur.y + dy)) {
            continue;
          }
        }
        const towardGoal =
          Math.hypot(nx - goal.x, ny - goal.y) < step * 0.75;
        if (towardGoal ? !goalWalkable(nx, ny) : isBlocked(nx, ny)) continue;
        const nk = key(nx, ny);
        if (closed.has(nk)) continue;
        const tentative = (gScore.get(ck) ?? Infinity) + step * costMul;
        if (tentative >= (gScore.get(nk) ?? Infinity)) continue;
        came.set(nk, ck);
        gScore.set(nk, tentative);
        const f = tentative + heuristic(nx, ny, goal.x, goal.y);
        open.push({ x: nx, y: ny, g: tentative, f });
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
