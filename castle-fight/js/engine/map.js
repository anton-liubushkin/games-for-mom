/**
 * Large two-lane map.
 *
 * Rows: north 5 / mid 4 / south 5 (never on roads).
 * Cols: 2 behind the castle + N toward the field, with a castle gap between.
 */

/**
 * @typedef {{ col: number, row: number }} Cell
 */

/**
 * @param {{
 *   width?: number,
 *   height?: number,
 *   backCols?: number,
 *   frontCols?: number,
 *   northRows?: number,
 *   midRows?: number,
 *   southRows?: number,
 *   cellSize?: number,
 *   laneHalf?: number,
 *   castleW?: number
 * }} [opts]
 */
export function createMap(opts = {}) {
  const cellSize = opts.cellSize ?? 40;
  const laneHalf = opts.laneHalf ?? 30;
  const backCols = opts.backCols ?? 2;
  const frontCols = opts.frontCols ?? 6;
  const northRows = opts.northRows ?? 5;
  const midRows = opts.midRows ?? 4;
  const southRows = opts.southRows ?? 5;
  // Compact keep + pad so ground units can walk around even when pockets are full.
  const castleW = opts.castleW ?? 48;
  const castleH = opts.castleH ?? 108;
  const castlePad = opts.castlePad ?? 28;
  const cols = backCols + frontCols;
  const rows = northRows + midRows + southRows;

  const topPad = 18;
  const bottomPad = 18;
  const northH = northRows * cellSize;
  const midH = midRows * cellSize;
  const southH = southRows * cellSize;

  const lane0 = topPad + northH + laneHalf;
  const lane1 = lane0 + laneHalf + midH + laneHalf;
  const height = opts.height ?? Math.ceil(lane1 + laneHalf + southH + bottomPad);
  const laneYs = [lane0, lane1];

  const sideMargin = 12;
  const castleSpan = castlePad + castleW + castlePad;
  const baseInner = backCols * cellSize + castleSpan + frontCols * cellSize;
  // Long middle stretch between bases (CF-like elongated map).
  const midStretch = opts.midStretch ?? 720;
  const width = opts.width ?? sideMargin * 2 + baseInner * 2 + midStretch;

  const pockets = [
    {
      id: "north",
      lane: 0,
      rowStart: 0,
      rows: northRows,
      y0: topPad,
      y1: laneYs[0] - laneHalf,
    },
    {
      id: "mid",
      lane: null,
      rowStart: northRows,
      rows: midRows,
      y0: laneYs[0] + laneHalf,
      y1: laneYs[1] - laneHalf,
    },
    {
      id: "south",
      lane: 1,
      rowStart: northRows + midRows,
      rows: southRows,
      y0: laneYs[1] + laneHalf,
      y1: height - bottomPad,
    },
  ];

  for (const p of pockets) {
    const avail = Math.max(p.y1 - p.y0, cellSize * p.rows);
    const blockH = cellSize * p.rows;
    p.originY = p.y0 + Math.max(0, (avail - blockH) / 2);
  }

  const playerOriginX = sideMargin;
  const aiOriginX = width - sideMargin - baseInner;

  const playerCastle = {
    x: playerOriginX + backCols * cellSize + castlePad,
    y: height / 2 - castleH / 2,
    w: castleW,
    h: castleH,
    side: "player",
  };
  const aiCastle = {
    x: aiOriginX + frontCols * cellSize + castlePad,
    y: height / 2 - castleH / 2,
    w: castleW,
    h: castleH,
    side: "ai",
  };

  const map = {
    width,
    height,
    cols,
    rows,
    backCols,
    frontCols,
    northRows,
    midRows,
    southRows,
    cellSize,
    laneYs,
    laneHalf,
    laneBulge: opts.laneBulge ?? DEFAULT_LANE_BULGE,
    castleW,
    castleH,
    castlePad,
    pockets,
    playerOriginX,
    aiOriginX,
    playerCastle,
    aiCastle,
    // Depth from map edge where units may engage the castle.
    castleZoneDepth: sideMargin + baseInner + 40,
    // Midfield trees for Nature Mountain Giant Grab Tree (Agra). Sparse
    // lane-side stumps — not a full war3map.doo import.
    trees: [],
  };
  map.trees = buildLaneTrees(map);
  map.baseWalls = buildBaseWalls(map);
  map.forests = buildMidfieldForests(map);
  return map;
}

/** Vertical AABB chain between curved roads, midfield only. */
export function buildMidfieldForests(map) {
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const step = map.cellSize; // 40
  const forests = [];
  const forestInset = 12; // UNIT_RADIUS + 1 — keep padding out of walkable roads
  for (let x = x0; x < x1; x += step) {
    const w = Math.min(step, x1 - x);
    const cx = x + w / 2;
    const y0 = laneYAt(map, 0, cx) + map.laneHalf + forestInset;
    const y1 = laneYAt(map, 1, cx) - map.laneHalf - forestInset;
    if (y1 - y0 < 8) continue;
    forests.push({ x, y: y0, w, h: y1 - y0 });
  }
  return forests;
}

/**
 * Grab-able trees sit just inside the midforest beside each road — not on the
 * walkable corridor (roads stay clear).
 */
function buildLaneTrees(map) {
  const trees = [];
  const x0 = baseFrontX(map, "player") + map.cellSize;
  const x1 = baseFrontX(map, "ai") - map.cellSize;
  const step = 90;
  const inward = map.laneHalf + 20;
  let id = 0;
  for (const lane of [0, 1]) {
    for (let x = x0; x <= x1; x += step) {
      const center = laneYAt(map, lane, x);
      trees.push({
        id: `tree_${id++}`,
        x,
        y: lane === 0 ? center + inward : center - inward,
        alive: true,
      });
    }
  }
  return trees;
}

/** Thickness of the indestructible fence drawn by `buildBaseWalls`. */
export const BASE_WALL_THICKNESS = 14;

export const DEFAULT_LANE_BULGE = 22;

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

/**
 * Indestructible base walls at each build-zone entrance.
 * Gaps at lane corridors let ground armies enter/exit on the roads only.
 */
export function buildBaseWalls(map) {
  const thickness = BASE_WALL_THICKNESS;
  // Extra opening beyond the painted road so unit bodies (radius ~11) clear the lips.
  const gateClearance = 12;
  const walls = [];
  for (const side of ["player", "ai"]) {
    const front = baseFrontX(map, side);
    const x = side === "player" ? front : front - thickness;
    const gaps = map.laneYs
      .map((ly) => ({
        y0: ly - map.laneHalf - gateClearance,
        y1: ly + map.laneHalf + gateClearance,
      }))
      .sort((a, b) => a.y0 - b.y0);
    let y = 8;
    const bottom = map.height - 8;
    for (const gap of gaps) {
      if (gap.y0 > y + 2) {
        walls.push({ side, x, y, w: thickness, h: gap.y0 - y });
      }
      y = Math.max(y, gap.y1);
    }
    if (bottom > y + 2) {
      walls.push({ side, x, y, w: thickness, h: bottom - y });
    }
  }
  return walls;
}

export function sideOriginX(map, side) {
  return side === "player" ? map.playerOriginX : map.aiOriginX;
}

/**
 * World X of the left edge of a cell column for a side.
 * Player: cols 0..back-1 behind castle, then castle gap, then front cols.
 * AI: front cols first (toward mid), then castle gap, then back cols (behind).
 */
export function cellColLeft(map, side, col) {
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

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {Cell} cell
 */
export function cellTopLeft(map, side, cell) {
  const pocket = pocketForRow(map, cell.row);
  if (!pocket) return null;
  const localRow = cell.row - pocket.rowStart;
  return {
    x: cellColLeft(map, side, cell.col),
    y: pocket.originY + localRow * map.cellSize,
  };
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
  for (let col = 0; col < map.cols; col++) {
    const left = cellColLeft(map, side, col);
    if (x < left || x >= left + map.cellSize) continue;
    for (const pocket of map.pockets) {
      const localRow = Math.floor((y - pocket.originY) / map.cellSize);
      if (localRow < 0 || localRow >= pocket.rows) continue;
      const top = pocket.originY + localRow * map.cellSize;
      if (y < top || y >= top + map.cellSize) continue;
      return { col, row: pocket.rowStart + localRow };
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
  if (side === "player") {
    return cellColLeft(map, "player", map.cols - 1) + map.cellSize;
  }
  return cellColLeft(map, "ai", 0);
}

/** WC3 Gameplay Constant: Combat - Chance to Miss (moving or high ground). */
export const HIGH_GROUND_MISS_CHANCE = 0.25;

/**
 * Discrete cliff level (WC3-style). Base strips are elevated plateaus;
 * midfield between the fences is low ground.
 *
 * @param {ReturnType<typeof createMap>} map
 * @param {number} x
 * @param {number} [_y]
 * @returns {0|1}
 */
export function cliffLevelAt(map, x, _y = 0) {
  const playerFront = baseFrontX(map, "player");
  const aiFront = baseFrontX(map, "ai");
  if (x <= playerFront || x >= aiFront) return 1;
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
  const wall = BASE_WALL_THICKNESS;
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
 * @returns {Cell[]}
 */
export function allCells(map) {
  const cells = [];
  for (let row = 0; row < map.rows; row++) {
    for (let col = 0; col < map.cols; col++) {
      cells.push({ col, row });
    }
  }
  return cells;
}
