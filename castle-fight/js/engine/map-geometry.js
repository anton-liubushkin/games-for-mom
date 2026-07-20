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

function largeBuildRects(geometry) {
  return geometry.buildRects
    .filter(
      (rect) =>
        rect.xMax - rect.xMin >= 2000 &&
        rect.yMax - rect.yMin >= 1000,
    )
    .map((rect) => rectToBrowser(geometry, rect));
}

function sideRects(rects, side, width) {
  return rects
    .filter((rect) =>
      side === "player" ? rect.x1 < width / 2 : rect.x0 > width / 2,
    )
    .sort((a, b) => a.y0 - b.y0);
}

function buildPockets(rects, laneYs, laneHalf, cellSize) {
  const northLimit = laneYs[0] - laneHalf;
  const southLimit = laneYs[1] + laneHalf;
  const northRect = rects[0];
  const southRect = rects[rects.length - 1];
  const northRows = Math.floor(
    (Math.min(northRect.y1, northLimit) - northRect.y0) / cellSize,
  );
  const southRows = Math.floor(
    (southRect.y1 - Math.max(southRect.y0, southLimit)) / cellSize,
  );
  const northOrigin = Math.min(northRect.y1, northLimit) - northRows * cellSize;
  const southOrigin = Math.max(southRect.y0, southLimit);

  return {
    northRows,
    southRows,
    pockets: [
      {
        id: "north",
        lane: 0,
        rowStart: 0,
        rows: northRows,
        y0: northOrigin,
        y1: northOrigin + northRows * cellSize,
        originY: northOrigin,
      },
      {
        id: "south",
        lane: 1,
        rowStart: northRows,
        rows: southRows,
        y0: southOrigin,
        y1: southOrigin + southRows * cellSize,
        originY: southOrigin,
      },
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
  const buildRects = largeBuildRects(geometry);
  const playerRects = sideRects(buildRects, "player", width);
  const aiRects = sideRects(buildRects, "ai", width);
  const playerCastle = castleForSide(
    geometry,
    "player",
    width,
    height,
    opts,
  );
  const aiCastle = castleForSide(geometry, "ai", width, height, opts);
  const pocketLayout = buildPockets(playerRects, laneYs, laneHalf, cellSize);
  const buildWidth = Math.min(
    ...playerRects.map((rect) => rect.x1 - rect.x0),
    ...aiRects.map((rect) => rect.x1 - rect.x0),
  );
  const cols = Math.floor(buildWidth / cellSize);
  const playerX0 =
    playerRects[0].x0 + ((playerRects[0].x1 - playerRects[0].x0) - cols * cellSize) / 2;
  const aiX0 =
    aiRects[0].x0 + ((aiRects[0].x1 - aiRects[0].x0) - cols * cellSize) / 2;
  const columnXs = {
    player: Array.from({ length: cols }, (_, col) => playerX0 + col * cellSize),
    ai: Array.from({ length: cols }, (_, col) => aiX0 + col * cellSize),
  };
  const playerFenceX = primaryFenceX(geometry, "player");
  const aiFenceX = primaryFenceX(geometry, "ai");
  const baseFrontXs = {
    player: wc3ToBrowser(geometry, { x: playerFenceX, y: 0 }).x,
    ai: wc3ToBrowser(geometry, { x: aiFenceX, y: 0 }).x,
  };
  const frontCols = Math.max(
    1,
    columnXs.player.filter((x) => x >= playerCastle.x + playerCastle.w / 2)
      .length,
  );
  const map = {
    width,
    height,
    cols,
    rows: pocketLayout.northRows + pocketLayout.southRows,
    backCols: cols - frontCols,
    frontCols,
    northRows: pocketLayout.northRows,
    midRows: 0,
    southRows: pocketLayout.southRows,
    cellSize,
    laneYs,
    laneHalf,
    laneBulge: opts.laneBulge ?? DEFAULT_LANE_BULGE,
    castleW: playerCastle.w,
    castleH: playerCastle.h,
    castlePad: opts.castlePad ?? 64,
    pockets: pocketLayout.pockets,
    playerOriginX: playerX0,
    aiOriginX: aiX0,
    columnXs,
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
