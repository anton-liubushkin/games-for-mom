const DEFAULT_CELL_SIZE = 128;
const DEFAULT_LANE_HALF = 160;
const DEFAULT_LANE_BULGE = 22;
const CASTLE_WIDTH = 256;
const CASTLE_HEIGHT = 512;
const WALL_THICKNESS = 64;
const WALL_SEGMENT_HALF = 128;
const GATE_CLEARANCE = 12;

export function wc3ToBrowser(geometry, { x, y }) {
  const { minX, maxY } = geometry.playable;
  return { x: x - minX, y: maxY - y };
}

function rectToBrowser(geometry, rect) {
  const topLeft = wc3ToBrowser(geometry, {
    x: rect.xMin,
    y: rect.yMax,
  });
  const bottomRight = wc3ToBrowser(geometry, {
    x: rect.xMax,
    y: rect.yMin,
  });
  return {
    x0: topLeft.x,
    y0: topLeft.y,
    x1: bottomRight.x,
    y1: bottomRight.y,
  };
}

function primaryFenceX(geometry, side) {
  const candidates = geometry.walls.fenceXs.filter((x) =>
    side === "player" ? x < 0 : x > 0,
  );
  return candidates.reduce((best, x) =>
    Math.abs(x) < Math.abs(best) ? x : best,
  );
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

function buildBaseWallsFromGeometry(geometry, laneYs, laneHalf, baseFrontXs) {
  const gates = laneYs.map((y) => ({
    y0: y - laneHalf - GATE_CLEARANCE,
    y1: y + laneHalf + GATE_CLEARANCE,
  }));
  const walls = [];

  for (const side of ["player", "ai"]) {
    const sourceX = primaryFenceX(geometry, side);
    const intervals = geometry.walls.segments
      .filter((segment) => Math.abs(segment.x - sourceX) <= 32)
      .map((segment) => {
        const point = wc3ToBrowser(geometry, segment);
        return {
          y0: Math.max(0, point.y - WALL_SEGMENT_HALF),
          y1: Math.min(geometry.playable.height, point.y + WALL_SEGMENT_HALF),
        };
      });
    const x =
      side === "player"
        ? baseFrontXs.player
        : baseFrontXs.ai - WALL_THICKNESS;

    for (const interval of mergeIntervals(intervals)) {
      for (const piece of subtractGates(interval, gates)) {
        if (piece.y1 - piece.y0 < 8) continue;
        walls.push({
          side,
          x,
          y: piece.y0,
          w: WALL_THICKNESS,
          h: piece.y1 - piece.y0,
        });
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

function sideRects(rects, side, width) {
  return rects
    .filter((rect) =>
      side === "player" ? rect.x1 < width / 2 : rect.x0 > width / 2,
    )
    .sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0);
}

function tiledRect(rect, lane, laneYs, laneHalf, cellSize) {
  const northLimit = laneYs[0] - laneHalf;
  const southLimit = laneYs[1] + laneHalf;
  const y0 = lane === 0 ? rect.y0 : Math.max(rect.y0, southLimit);
  const y1 = lane === 0 ? Math.min(rect.y1, northLimit) : rect.y1;
  const rows = Math.floor((y1 - y0) / cellSize);
  if (rows <= 0) return null;
  const originY = lane === 0 ? y1 - rows * cellSize : y0;
  return { lane, rows, originY, y0: originY, y1: originY + rows * cellSize };
}

/**
 * CFDE exposes deep back rectangles plus shallow gate-adjacent rectangles.
 * Horizontal rectangles become column groups; each keeps only its real rows.
 */
function buildGridLayout(geometry, laneYs, laneHalf, cellSize, castles) {
  const width = geometry.playable.width;
  const rects = geometry.buildRects.map((rect) => rectToBrowser(geometry, rect));
  const layouts = {};
  const allRegions = [];

  for (const side of ["player", "ai"]) {
    const groupsByX = new Map();
    for (const rect of sideRects(rects, side, width)) {
      const key = `${rect.x0}:${rect.x1}`;
      const group = groupsByX.get(key) ?? {
        x0: rect.x0,
        x1: rect.x1,
        rects: [],
      };
      group.rects.push(rect);
      groupsByX.set(key, group);
    }

    const castleCenter = castles[side].x + castles[side].w / 2;
    const groups = [...groupsByX.values()].sort((a, b) => a.x0 - b.x0);
    const columnXs = [];
    const regions = [];
    let colStart = 0;
    let backCols = 0;
    let frontCols = 0;

    for (const group of groups) {
      const cols = Math.floor((group.x1 - group.x0) / cellSize);
      const originX =
        group.x0 + ((group.x1 - group.x0) - cols * cellSize) / 2;
      const centerX = (group.x0 + group.x1) / 2;
      const isFront =
        side === "player" ? centerX > castleCenter : centerX < castleCenter;
      if (isFront) frontCols += cols;
      else backCols += cols;
      for (let col = 0; col < cols; col++) {
        columnXs.push(originX + col * cellSize);
      }

      for (const rect of group.rects) {
        const lane = (rect.y0 + rect.y1) / 2 < geometry.playable.height / 2 ? 0 : 1;
        const tiled = tiledRect(rect, lane, laneYs, laneHalf, cellSize);
        if (!tiled) continue;
        const region = { ...tiled, colStart, cols };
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
    ...allRegions.filter((region) => region.lane === 0).map((region) => region.rows),
  );
  const southRows = Math.max(
    ...allRegions.filter((region) => region.lane === 1).map((region) => region.rows),
  );
  for (const layout of Object.values(layouts)) {
    for (const region of layout.regions) {
      region.rowStart =
        region.lane === 0
          ? 0
          : northRows + (southRows - region.rows);
    }
  }

  const pocketForLane = (lane, id, rowStart, rows) => {
    const regions = allRegions.filter((region) => region.lane === lane);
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
      pocketForLane(0, "north", 0, northRows),
      pocketForLane(1, "south", northRows, southRows),
    ],
  };
}

function castleForSide(geometry, side, width, height, opts) {
  const starts = geometry.starts.filter((start) =>
    side === "player" ? start.x < 0 : start.x > 0,
  );
  const start = starts[Math.floor(starts.length / 2)];
  const center = wc3ToBrowser(geometry, start);
  const w = opts.castleW ?? CASTLE_WIDTH;
  const h = opts.castleH ?? CASTLE_HEIGHT;
  return {
    x: Math.max(0, Math.min(width - w, center.x - w / 2)),
    y: height / 2 - h / 2,
    w,
    h,
    side,
  };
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
  const playerCastle = castleForSide(
    geometry,
    "player",
    width,
    height,
    opts,
  );
  const aiCastle = castleForSide(geometry, "ai", width, height, opts);
  const grid = buildGridLayout(
    geometry,
    laneYs,
    laneHalf,
    cellSize,
    { player: playerCastle, ai: aiCastle },
  );
  const playerFenceX = primaryFenceX(geometry, "player");
  const aiFenceX = primaryFenceX(geometry, "ai");
  const baseFrontXs = {
    player: wc3ToBrowser(geometry, { x: playerFenceX, y: 0 }).x,
    ai: wc3ToBrowser(geometry, { x: aiFenceX, y: 0 }).x,
  };
  const map = {
    width,
    height,
    cols: grid.cols,
    rows: grid.northRows + grid.southRows,
    backCols: grid.backCols,
    frontCols: grid.frontCols,
    northRows: grid.northRows,
    midRows: 0,
    southRows: grid.southRows,
    cellSize,
    laneYs,
    laneHalf,
    laneBulge: opts.laneBulge ?? DEFAULT_LANE_BULGE,
    castleW: playerCastle.w,
    castleH: playerCastle.h,
    castlePad: opts.castlePad ?? 64,
    pockets: grid.pockets,
    buildRegions: grid.buildRegions,
    playerOriginX: grid.columnXs.player[0],
    aiOriginX: grid.columnXs.ai[0],
    columnXs: grid.columnXs,
    baseFrontXs,
    baseWallThickness: WALL_THICKNESS,
    playerCastle,
    aiCastle,
    castleZoneDepth: baseFrontXs.player,
    trees: geometry.trees.map((tree, index) => ({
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
    baseFrontXs,
  );
  map.forests = buildForests(map);
  return map;
}
