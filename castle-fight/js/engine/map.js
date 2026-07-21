import defaultGeometry from "../../data/cfde-map-geometry.json" with { type: "json" };
import { buildMapFromGeometry } from "./map-geometry.js";

/**
 * @typedef {{ col: number, row: number }} Cell
 */

/**
 * @param {{ geometry?: object } & Record<string, unknown>} [opts]
 */
export function createMap(opts = {}) {
  return buildMapFromGeometry(opts.geometry ?? defaultGeometry, opts);
}

/** Legacy fallback for maps without extracted wall thickness. */
export const BASE_WALL_THICKNESS = 14;

/** Sine bulge 0..amp between base fronts; 0 elsewhere. */
export function laneBulgeAt(map, x) {
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const amp = Number(map.laneBulge) || 0;
  if (!(amp > 0) || x1 <= x0) return 0;
  if (x <= x0 || x >= x1) return 0;
  const t = (x - x0) / (x1 - x0);
  return Math.sin(t * Math.PI) * amp;
}

/** World Y of lane centerline at x (lane 0 bulges north, lane 1 south). */
export function laneYAt(map, lane, x) {
  const base = map.laneYs[lane];
  const bulge = laneBulgeAt(map, x);
  return lane === 0 ? base - bulge : base + bulge;
}

export function sideOriginX(map, side) {
  return side === "player" ? map.playerOriginX : map.aiOriginX;
}

/**
 * World X of the left edge of a cell column for a side.
 * Deep columns are continuous to the outer wall; the mid-band castle hole is
 * keep-out (see {@link cellOverlapsCastleKeepout}), not missing column Xs.
 * AI: front (terrace) cols first, then deep cols toward the map edge.
 */
export function cellColLeft(map, side, col) {
  const geometryColumn = map.columnXs?.[side]?.[col];
  if (Number.isFinite(geometryColumn)) return geometryColumn;

  const ox = sideOriginX(map, side);
  const castleSpan = (map.castlePad ?? 0) * 2 + map.castleW;
  if (side === "player") {
    if (col < map.backCols) return ox + col * map.cellSize;
    return (
      ox +
      map.backCols * map.cellSize +
      castleSpan +
      (col - map.backCols) * map.cellSize
    );
  }
  // AI: col 0 is nearest to midfield (front), last cols are behind castle.
  if (col < map.frontCols) return ox + col * map.cellSize;
  return (
    ox +
    map.frontCols * map.cellSize +
    castleSpan +
    (col - map.frontCols) * map.cellSize
  );
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {number} row
 */
export function pocketForRow(map, row) {
  return map.pockets.find(
    (p) => row >= p.rowStart && row < p.rowStart + p.rows,
  );
}

function buildRegionForCell(map, side, cell) {
  const regions = map.buildRegions?.[side];
  if (!regions) return null;
  return regions.find(
    (region) =>
      cell.col >= region.colStart &&
      cell.col < region.colStart + region.cols &&
      cell.row >= region.rowStart &&
      cell.row < region.rowStart + region.rows,
  );
}

/**
 * Keep footprint + 1-cell keep-out ring (matches reserved gaps beside the castle).
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {{ x: number, y: number }} topLeft
 */
export function cellOverlapsCastleKeepout(map, side, topLeft) {
  const castle = side === "player" ? map.playerCastle : map.aiCastle;
  if (!castle || !topLeft) return false;
  const pad = map.castlePad ?? map.cellSize;
  const x0 = topLeft.x;
  const y0 = topLeft.y;
  const x1 = x0 + map.cellSize;
  const y1 = y0 + map.cellSize;
  return (
    x0 < castle.x + castle.w + pad &&
    x1 > castle.x - pad &&
    y0 < castle.y + castle.h + pad &&
    y1 > castle.y - pad
  );
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {Cell} cell
 */
export function cellTopLeft(map, side, cell) {
  if (
    cell.col < 0 ||
    cell.row < 0 ||
    cell.col >= map.cols ||
    cell.row >= map.rows
  ) {
    return null;
  }
  const region = buildRegionForCell(map, side, cell);
  if (map.buildRegions?.[side] && !region) return null;
  let topLeft = null;
  if (region) {
    topLeft = {
      x: cellColLeft(map, side, cell.col),
      y: region.originY + (cell.row - region.rowStart) * map.cellSize,
    };
  } else {
    const pocket = pocketForRow(map, cell.row);
    if (!pocket) return null;
    const localRow = cell.row - pocket.rowStart;
    topLeft = {
      x: cellColLeft(map, side, cell.col),
      y: pocket.originY + localRow * map.cellSize,
    };
  }
  if (cellOverlapsCastleKeepout(map, side, topLeft)) return null;
  return topLeft;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {Cell} cell
 */
export function cellWorldPos(map, side, cell) {
  const tl = cellTopLeft(map, side, cell);
  if (!tl) return { x: 0, y: 0 };
  return {
    x: tl.x + map.cellSize / 2,
    y: tl.y + map.cellSize / 2,
  };
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {number} x
 * @param {number} y
 * @returns {Cell|null}
 */
export function worldToCell(map, side, x, y) {
  const regions = map.buildRegions?.[side];
  if (regions) {
    for (const region of regions) {
      const localRow = Math.floor((y - region.originY) / map.cellSize);
      if (localRow < 0 || localRow >= region.rows) continue;
      for (
        let col = region.colStart;
        col < region.colStart + region.cols;
        col++
      ) {
        const left = cellColLeft(map, side, col);
        if (x >= left && x < left + map.cellSize) {
          const cell = { col, row: region.rowStart + localRow };
          if (cellTopLeft(map, side, cell)) return cell;
          return null;
        }
      }
    }
    return null;
  }

  for (let col = 0; col < map.cols; col++) {
    const left = cellColLeft(map, side, col);
    if (x < left || x >= left + map.cellSize) continue;
    for (const pocket of map.pockets) {
      const localRow = Math.floor((y - pocket.originY) / map.cellSize);
      if (localRow < 0 || localRow >= pocket.rows) continue;
      const top = pocket.originY + localRow * map.cellSize;
      if (y < top || y >= top + map.cellSize) continue;
      const cell = { col, row: pocket.rowStart + localRow };
      if (cellTopLeft(map, side, cell)) return cell;
      return null;
    }
  }
  return null;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {Cell} cell
 * @returns {0|1}
 */
export function laneForCell(map, cell) {
  const pocket = pocketForRow(map, cell.row);
  if (!pocket) return 0;
  if (pocket.lane === 0 || pocket.lane === 1) return pocket.lane;
  const local = cell.row - pocket.rowStart;
  return local < pocket.rows / 2 ? 0 : 1;
}

/**
 * True when a world point sits equally far from both march roads.
 * @param {ReturnType<typeof createMap>} map
 * @param {number} x
 * @param {number} y
 * @param {number} [epsilon]
 */
export function isEquidistantToLanes(map, x, y, epsilon = 1) {
  const d0 = Math.abs(y - laneYAt(map, 0, x));
  const d1 = Math.abs(y - laneYAt(map, 1, x));
  return Math.abs(d0 - d1) <= epsilon;
}

/**
 * Nearer march road for a world point (ties → lane 0).
 * @param {ReturnType<typeof createMap>} map
 * @param {number} x
 * @param {number} y
 * @returns {0|1}
 */
export function nearestLaneForPoint(map, x, y) {
  const d0 = Math.abs(y - laneYAt(map, 0, x));
  const d1 = Math.abs(y - laneYAt(map, 1, x));
  return d0 <= d1 ? 0 : 1;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {number} x
 * @param {number} y
 */
export function isInsideBuildZone(map, side, x, y) {
  return worldToCell(map, side, x, y) != null;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {number} y
 * @param {number|null} [x]
 */
export function isOnLaneCorridor(map, y, x = null) {
  if (x == null || !Number.isFinite(Number(x))) {
    return map.laneYs.some((ly) => Math.abs(y - ly) <= map.laneHalf);
  }
  return map.laneYs.some((_, lane) => Math.abs(y - laneYAt(map, lane, x)) <= map.laneHalf);
}

/**
 * Front edge of a side's base (where units enter the lane).
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 */
export function baseFrontX(map, side) {
  const geometryFront = map.baseFrontXs?.[side];
  if (Number.isFinite(geometryFront)) return geometryFront;

  if (side === "player") {
    return cellColLeft(map, "player", map.cols - 1) + map.cellSize;
  }
  return cellColLeft(map, "ai", 0);
}

/** WC3 Gameplay Constant: Combat - Chance to Miss (moving or high ground). */
export const HIGH_GROUND_MISS_CHANCE = 0.25;

/**
 * Discrete cliff level (WC3-style).
 * - 2: deep keep behind the outer city wall
 * - 1: terrace between outer and inner walls
 * - 0: midfield inside the inner field gates
 *
 * @param {ReturnType<typeof createMap>} map
 * @param {number} x
 * @param {number} [_y]
 * @returns {0|1|2}
 */
export function cliffLevelAt(map, x, _y = 0) {
  const playerInner = baseFrontX(map, "player");
  const aiInner = baseFrontX(map, "ai");
  const playerOuter = map.baseOuterXs?.player ?? playerInner;
  const aiOuter = map.baseOuterXs?.ai ?? aiInner;
  if (x <= playerOuter || x >= aiOuter) return 2;
  if (x <= playerInner || x >= aiInner) return 1;
  return 0;
}

/**
 * Full own-base strip always revealed under fog of war: map edge behind the
 * castle through the entrance fence (inclusive), full map height.
 *
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @returns {{ x: number, y: number, w: number, h: number }}
 */
export function baseVisionRect(map, side) {
  const wall = map.baseWallThickness ?? BASE_WALL_THICKNESS;
  if (side === "player") {
    const right = baseFrontX(map, "player") + wall;
    return { x: 0, y: 0, w: right, h: map.height };
  }
  const left = baseFrontX(map, "ai") - wall;
  return { x: left, y: 0, w: map.width - left, h: map.height };
}

export function isInsideBaseVision(map, side, x, y) {
  const r = baseVisionRect(map, side);
  return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {0|1} lane
 * @param {"player"|"ai"} side
 */
export function spawnPoint(map, lane, side) {
  const y = map.laneYs[lane];
  if (side === "player") {
    return { x: baseFrontX(map, "player") + 14, y };
  }
  return { x: baseFrontX(map, "ai") - 14, y };
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 */
export function castleTargetX(map, side) {
  return side === "player" ? map.aiCastle.x : map.playerCastle.x + map.playerCastle.w;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} [side]
 * @returns {Cell[]}
 */
export function allCells(map, side = "player") {
  const regions = map.buildRegions?.[side];
  if (regions) {
    const cells = [];
    for (const region of regions) {
      for (
        let row = region.rowStart;
        row < region.rowStart + region.rows;
        row++
      ) {
        for (
          let col = region.colStart;
          col < region.colStart + region.cols;
          col++
        ) {
          const cell = { col, row };
          // Drop mid-band keep footprint / flush ring (north/south stay solid).
          if (cellTopLeft(map, side, cell)) cells.push(cell);
        }
      }
    }
    return cells;
  }

  const cells = [];
  for (let row = 0; row < map.rows; row++) {
    for (let col = 0; col < map.cols; col++) {
      const cell = { col, row };
      if (cellTopLeft(map, side, cell)) cells.push(cell);
    }
  }
  return cells;
}
