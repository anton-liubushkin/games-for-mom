const DEFAULT_CELL_SIZE = 128;
const DEFAULT_LANE_HALF = 160;
const DEFAULT_LANE_BULGE = 22;
/** Keep footprint in build cells (4×4). */
const CASTLE_CELLS = 4;
/**
 * Cells from map edge to the castle's outer face (4 rear build + 1 keep-out gap).
 * Mid-band buildability still punches a keep-out hole around the 4×4 castle;
 * north/south deep columns stay continuous (no phantom gap above/below the keep).
 */
const CASTLE_BEHIND_CELLS = 5;
const WALL_THICKNESS = 64;
const WALL_SEGMENT_HALF = 128;
const GATE_CLEARANCE = 12;
/** Major CFDE city walls (inner toward field, outer toward keep) have dense doodads. */
const MAJOR_FENCE_MIN_SEGMENTS = 8;
/**
 * North/south build bands stop this many cells short of the map edge so
 * construction stays inside the painted city walls (~WC3 y = ±2016).
 */
const BUILD_EDGE_CELLS = 13;
/**
 * Drop this many terrace columns from each side of the front ring so the
 * deep keep ↔ terrace gap widens without shifting the remaining cells.
 */
const TERRACE_EDGE_TRIM_COLS = 1;

export function wc3ToBrowser(geometry, { x, y }) {
  const { minX, maxY } = geometry.playable;
  return { x: x - minX, y: maxY - y };
}

/**
 * Two primary vertical wall lines per side from doodad density.
 * `inner` = closer to midfield (field gate); `outer` = deeper keep wall.
 */
export function dualFenceXs(geometry, side) {
  const counts = new Map();
  for (const segment of geometry.walls.segments ?? []) {
    const x = Math.round(Number(segment.x) / 32) * 32;
    if (side === "player" ? !(x < 0) : !(x > 0)) continue;
    counts.set(x, (counts.get(x) || 0) + 1);
  }
  const majors = [...counts.entries()]
    .filter(([, count]) => count >= MAJOR_FENCE_MIN_SEGMENTS)
    .sort((a, b) => Math.abs(a[0]) - Math.abs(b[0]));
  if (majors.length < 2) {
    const fallback = (geometry.walls.fenceXs ?? []).filter((x) =>
      side === "player" ? x < 0 : x > 0,
    );
    const inner = fallback.reduce((best, x) =>
      Math.abs(x) < Math.abs(best) ? x : best,
    );
    const outer = fallback.reduce((best, x) =>
      Math.abs(x) > Math.abs(best) ? x : best,
    );
    return { inner, outer };
  }
  return { inner: majors[0][0], outer: majors[1][0] };
}

function mergeIntervals(intervals) {
  const sorted = [...intervals].sort((a, b) => a.y0 - b.y0);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (!last || interval.y0 > last.y1 + 16) {
      merged.push({ ...interval });
    } else {
      last.y1 = Math.max(last.y1, interval.y1);
    }
  }
  return merged;
}

function subtractGates(interval, gates) {
  let pieces = [interval];
  for (const gate of gates) {
    const next = [];
    for (const piece of pieces) {
      if (gate.y1 <= piece.y0 || gate.y0 >= piece.y1) {
        next.push(piece);
        continue;
      }
      if (gate.y0 > piece.y0) next.push({ y0: piece.y0, y1: gate.y0 });
      if (gate.y1 < piece.y1) next.push({ y0: gate.y1, y1: piece.y1 });
    }
    pieces = next;
  }
  return pieces;
}

function wallSegmentsNear(geometry, sourceX) {
  return (geometry.walls.segments ?? [])
    .filter((segment) => Math.abs(segment.x - sourceX) <= 32)
    .map((segment) => {
      const point = wc3ToBrowser(geometry, segment);
      return {
        y0: Math.max(0, point.y - WALL_SEGMENT_HALF),
        y1: Math.min(geometry.playable.height, point.y + WALL_SEGMENT_HALF),
      };
    });
}

function buildWallLine(geometry, laneYs, laneHalf, sourceX, browserX) {
  const gates = laneYs.map((y) => ({
    y0: y - laneHalf - GATE_CLEARANCE,
    y1: y + laneHalf + GATE_CLEARANCE,
  }));
  const segments = wallSegmentsNear(geometry, sourceX);
  if (!segments.length) return [];
  // Doodads only mark north/south arcs — span the full fence so the mid
  // wall between the two road gates is present (classic Castle Fight).
  const span = {
    y0: Math.min(...segments.map((segment) => segment.y0)),
    y1: Math.max(...segments.map((segment) => segment.y1)),
  };
  const walls = [];
  for (const piece of subtractGates(span, gates)) {
    if (piece.y1 - piece.y0 < 8) continue;
    walls.push({
      x: browserX,
      y: piece.y0,
      w: WALL_THICKNESS,
      h: piece.y1 - piece.y0,
    });
  }
  return walls;
}

function buildBaseWallsFromGeometry(geometry, laneYs, laneHalf, fenceBrowser) {
  const walls = [];
  for (const side of ["player", "ai"]) {
    const fences = dualFenceXs(geometry, side);
    const lines = [
      {
        sourceX: fences.inner,
        browserX:
          side === "player"
            ? fenceBrowser.inner[side]
            : fenceBrowser.inner[side] - WALL_THICKNESS,
      },
      {
        sourceX: fences.outer,
        browserX:
          side === "player"
            ? fenceBrowser.outer[side]
            : fenceBrowser.outer[side] - WALL_THICKNESS,
      },
    ];
    for (const line of lines) {
      for (const wall of buildWallLine(
        geometry,
        laneYs,
        laneHalf,
        line.sourceX,
        line.browserX,
      )) {
        walls.push({ ...wall, side });
      }
    }
  }
  return walls;
}

function laneYAt(map, lane, x) {
  const { player: x0, ai: x1 } = map.baseFrontXs;
  if (x <= x0 || x >= x1 || !(map.laneBulge > 0)) return map.laneYs[lane];
  const bulge = Math.sin(((x - x0) / (x1 - x0)) * Math.PI) * map.laneBulge;
  return lane === 0 ? map.laneYs[0] - bulge : map.laneYs[1] + bulge;
}

function buildForests(map) {
  // Forest only in midfield between the *inner* city walls.
  const forests = [];
  const x0 = map.baseFrontXs.player;
  const x1 = map.baseFrontXs.ai;
  const inset = 12;
  for (let x = x0; x < x1; x += map.cellSize) {
    const w = Math.min(map.cellSize, x1 - x);
    const centerX = x + w / 2;
    const y0 = laneYAt(map, 0, centerX) + map.laneHalf + inset;
    const y1 = laneYAt(map, 1, centerX) - map.laneHalf - inset;
    if (y1 - y0 >= 8) forests.push({ x, y: y0, w, h: y1 - y0 });
  }
  return forests;
}

/**
 * Full CFDE-style pockets: deep keep (cliff 2) + terrace between walls (cliff 1),
 * each with north / mid-between-roads / south bands (roads themselves excluded).
 */
function synthesizeBuildBands(height, laneYs, laneHalf, cellSize = DEFAULT_CELL_SIZE) {
  const northY1 = laneYs[0] - laneHalf;
  const midY0 = laneYs[0] + laneHalf;
  const midY1 = laneYs[1] - laneHalf;
  const southY0 = laneYs[1] + laneHalf;
  const yPad = BUILD_EDGE_CELLS * cellSize;
  return [
    { band: "north", lane: 0, y0: yPad, y1: northY1 },
    { band: "mid", lane: null, y0: midY0, y1: midY1 },
    { band: "south", lane: 1, y0: southY0, y1: height - yPad },
  ].filter((band) => band.y1 - band.y0 >= cellSize);
}

function tileBand(band, cellSize) {
  const rows = Math.floor((band.y1 - band.y0) / cellSize);
  if (rows <= 0) return null;
  const used = rows * cellSize;
  const originY = band.y0 + ((band.y1 - band.y0) - used) / 2;
  return {
    lane: band.lane,
    band: band.band,
    rows,
    originY,
    y0: originY,
    y1: originY + used,
  };
}

/**
 * Deep-keep columns from the map edge to the outer city wall (continuous).
 * The mid pocket's castle footprint is removed later via keep-out in
 * {@link cellTopLeft}; north/south bands keep every column.
 * AI mirror from the right edge.
 */
function deepKeepColumnXs(side, width, outerWallX, cellSize) {
  if (side === "player") {
    const cols = [];
    let x = 0;
    while (x + cellSize <= outerWallX) {
      cols.push(x);
      x += cellSize;
    }
    return cols;
  }
  // AI: mirror player column left-edges.
  return deepKeepColumnXs("player", width, width - outerWallX, cellSize)
    .map((x) => width - x - cellSize)
    .sort((a, b) => a - b);
}

function terraceColumnXs(x0, x1, cellSize) {
  const rawCols = Math.floor((x1 - x0) / cellSize);
  let originX = x0 + ((x1 - x0) - rawCols * cellSize) / 2;
  let cols = rawCols;
  if (TERRACE_EDGE_TRIM_COLS > 0 && rawCols > TERRACE_EDGE_TRIM_COLS * 2) {
    cols = rawCols - TERRACE_EDGE_TRIM_COLS * 2;
    originX += TERRACE_EDGE_TRIM_COLS * cellSize;
  }
  const xs = [];
  for (let col = 0; col < cols; col += 1) xs.push(originX + col * cellSize);
  return xs;
}

function castleRectForSide(side, width, height, cellSize) {
  const w = CASTLE_CELLS * cellSize;
  const h = CASTLE_CELLS * cellSize;
  const x =
    side === "player"
      ? CASTLE_BEHIND_CELLS * cellSize
      : width - CASTLE_BEHIND_CELLS * cellSize - w;
  return {
    x,
    y: height / 2 - h / 2,
    w,
    h,
    side,
  };
}

function buildGridLayout(geometry, laneYs, laneHalf, cellSize, fenceBrowser) {
  const width = geometry.playable.width;
  const height = geometry.playable.height;
  const bands = synthesizeBuildBands(height, laneYs, laneHalf, cellSize);
  const layouts = {};
  const allRegions = [];

  for (const side of ["player", "ai"]) {
    const deepXs = deepKeepColumnXs(
      side,
      width,
      side === "player" ? fenceBrowser.outer.player : fenceBrowser.outer.ai,
      cellSize,
    );
    const terraceXs = terraceColumnXs(
      side === "player"
        ? fenceBrowser.outer.player
        : fenceBrowser.inner.ai,
      side === "player"
        ? fenceBrowser.inner.player
        : fenceBrowser.outer.ai,
      cellSize,
    );

    // Player: deep then terrace. AI: terrace then deep (col 0 toward midfield).
    const rings =
      side === "player"
        ? [
            { ring: "deep", xs: deepXs },
            { ring: "terrace", xs: terraceXs },
          ]
        : [
            { ring: "terrace", xs: terraceXs },
            { ring: "deep", xs: deepXs },
          ];

    const columnXs = [];
    const regions = [];
    let colStart = 0;
    let backCols = 0;
    let frontCols = 0;

    for (const group of rings) {
      const cols = group.xs.length;
      if (cols <= 0) continue;
      if (group.ring === "deep") backCols += cols;
      else frontCols += cols;
      for (const x of group.xs) columnXs.push(x);
      for (const band of bands) {
        const tiled = tileBand(band, cellSize);
        if (!tiled) continue;
        const region = { ...tiled, colStart, cols, ring: group.ring };
        regions.push(region);
        allRegions.push(region);
      }
      colStart += cols;
    }

    layouts[side] = {
      cols: colStart,
      backCols,
      frontCols,
      columnXs,
      regions,
    };
  }

  const northRows = Math.max(
    0,
    ...allRegions.filter((r) => r.band === "north").map((r) => r.rows),
  );
  const midRows = Math.max(
    0,
    ...allRegions.filter((r) => r.band === "mid").map((r) => r.rows),
  );
  const southRows = Math.max(
    0,
    ...allRegions.filter((r) => r.band === "south").map((r) => r.rows),
  );

  for (const layout of Object.values(layouts)) {
    for (const region of layout.regions) {
      if (region.band === "north") region.rowStart = 0;
      else if (region.band === "mid") region.rowStart = northRows;
      else region.rowStart = northRows + midRows;
    }
  }

  const pocketFromBand = (band, id, lane, rowStart, rows) => {
    const regions = allRegions.filter((region) => region.band === band);
    return {
      id,
      lane,
      rowStart,
      rows,
      y0: Math.min(...regions.map((region) => region.y0)),
      y1: Math.max(...regions.map((region) => region.y1)),
      originY: Math.min(...regions.map((region) => region.originY)),
    };
  };

  return {
    cols: layouts.player.cols,
    backCols: layouts.player.backCols,
    frontCols: layouts.player.frontCols,
    northRows,
    midRows,
    southRows,
    columnXs: {
      player: layouts.player.columnXs,
      ai: layouts.ai.columnXs,
    },
    buildRegions: {
      player: layouts.player.regions,
      ai: layouts.ai.regions,
    },
    pockets: [
      pocketFromBand("north", "north", 0, 0, northRows),
      pocketFromBand("mid", "mid", null, northRows, midRows),
      pocketFromBand("south", "south", 1, northRows + midRows, southRows),
    ].filter((pocket) => pocket.rows > 0),
  };
}

function treeNearWall(geometry, tree, fenceXs, threshold = 96) {
  const x = Number(tree.x);
  return fenceXs.some((fenceX) => Math.abs(x - fenceX) <= threshold);
}

/**
 * Build the browser map model from extracted Warcraft III world geometry.
 */
export function buildMapFromGeometry(geometry, opts = {}) {
  const width = geometry.playable.width;
  const height = geometry.playable.height;
  const cellSize = opts.cellSize ?? DEFAULT_CELL_SIZE;
  const laneHalf = opts.laneHalf ?? DEFAULT_LANE_HALF;
  const laneYs = geometry.lanes.ys
    .map((y) => wc3ToBrowser(geometry, { x: 0, y }).y)
    .sort((a, b) => a - b);

  const playerFences = dualFenceXs(geometry, "player");
  const aiFences = dualFenceXs(geometry, "ai");
  const fenceBrowser = {
    inner: {
      player: wc3ToBrowser(geometry, { x: playerFences.inner, y: 0 }).x,
      ai: wc3ToBrowser(geometry, { x: aiFences.inner, y: 0 }).x,
    },
    outer: {
      player: wc3ToBrowser(geometry, { x: playerFences.outer, y: 0 }).x,
      ai: wc3ToBrowser(geometry, { x: aiFences.outer, y: 0 }).x,
    },
  };

  const playerCastle = castleRectForSide("player", width, height, cellSize);
  const aiCastle = castleRectForSide("ai", width, height, cellSize);
  const grid = buildGridLayout(
    geometry,
    laneYs,
    laneHalf,
    cellSize,
    fenceBrowser,
  );

  // Field entrance = inner wall (toward midfield).
  const baseFrontXs = { ...fenceBrowser.inner };
  const majorFenceWc3 = [
    playerFences.inner,
    playerFences.outer,
    aiFences.inner,
    aiFences.outer,
  ];
  // 1-cell keep-out matches the reserved gaps beside the 4×4 keep.
  const castlePad = opts.castlePad ?? cellSize;

  const map = {
    width,
    height,
    cols: grid.cols,
    rows: grid.northRows + grid.midRows + grid.southRows,
    backCols: grid.backCols,
    frontCols: grid.frontCols,
    northRows: grid.northRows,
    midRows: grid.midRows,
    southRows: grid.southRows,
    cellSize,
    laneYs,
    laneHalf,
    laneBulge: opts.laneBulge ?? DEFAULT_LANE_BULGE,
    castleW: playerCastle.w,
    castleH: playerCastle.h,
    castlePad,
    pockets: grid.pockets,
    buildRegions: grid.buildRegions,
    playerOriginX: grid.columnXs.player[0],
    aiOriginX: grid.columnXs.ai[0],
    columnXs: grid.columnXs,
    baseFrontXs,
    baseOuterXs: { ...fenceBrowser.outer },
    baseWallThickness: WALL_THICKNESS,
    playerCastle,
    aiCastle,
    castleZoneDepth: baseFrontXs.player,
    trees: geometry.trees
      .filter((tree) => !treeNearWall(geometry, tree, majorFenceWc3))
      .map((tree, index) => ({
        id: `tree_${index}`,
        typeId: tree.typeId,
        ...wc3ToBrowser(geometry, tree),
        alive: true,
      })),
  };
  map.baseWalls = buildBaseWallsFromGeometry(
    geometry,
    laneYs,
    laneHalf,
    fenceBrowser,
  );
  map.forests = buildForests(map);
  return map;
}
