/**
 * Two-lane horizontal map with build grids on each side.
 */

/**
 * @typedef {{ col: number, row: number }} Cell
 */

/**
 * @param {{
 *   width?: number,
 *   height?: number,
 *   cols?: number,
 *   rows?: number,
 *   cellSize?: number
 * }} [opts]
 */
export function createMap(opts = {}) {
  const width = opts.width ?? 1200;
  const height = opts.height ?? 640;
  const cols = opts.cols ?? 5;
  const rows = opts.rows ?? 6;
  const cellSize = opts.cellSize ?? 52;
  const marginY = 48;
  const laneYs = [height * 0.33, height * 0.67];

  const playerOrigin = { x: 70, y: marginY };
  const aiOrigin = {
    x: width - 70 - cols * cellSize,
    y: marginY,
  };

  const playerCastle = {
    x: 8,
    y: height / 2 - 70,
    w: 54,
    h: 140,
    side: "player",
  };
  const aiCastle = {
    x: width - 62,
    y: height / 2 - 70,
    w: 54,
    h: 140,
    side: "ai",
  };

  return {
    width,
    height,
    cols,
    rows,
    cellSize,
    laneYs,
    playerOrigin,
    aiOrigin,
    playerCastle,
    aiCastle,
    castleZoneDepth: 90,
  };
}

export function sideOrigin(map, side) {
  return side === "player" ? map.playerOrigin : map.aiOrigin;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {Cell} cell
 */
export function cellWorldPos(map, side, cell) {
  const o = sideOrigin(map, side);
  return {
    x: o.x + cell.col * map.cellSize + map.cellSize / 2,
    y: o.y + cell.row * map.cellSize + map.cellSize / 2,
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
  const o = sideOrigin(map, side);
  const col = Math.floor((x - o.x) / map.cellSize);
  const row = Math.floor((y - o.y) / map.cellSize);
  if (col < 0 || row < 0 || col >= map.cols || row >= map.rows) return null;
  return { col, row };
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {Cell} cell
 * @returns {0|1}
 */
export function laneForCell(map, cell) {
  return cell.row < map.rows / 2 ? 0 : 1;
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 * @param {number} x
 * @param {number} y
 */
export function isInsideBuildZone(map, side, x, y) {
  const o = sideOrigin(map, side);
  return (
    x >= o.x &&
    y >= o.y &&
    x < o.x + map.cols * map.cellSize &&
    y < o.y + map.rows * map.cellSize
  );
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {0|1} lane
 * @param {"player"|"ai"} side
 */
export function spawnPoint(map, lane, side) {
  const y = map.laneYs[lane];
  if (side === "player") {
    return { x: map.playerOrigin.x + map.cols * map.cellSize + 10, y };
  }
  return { x: map.aiOrigin.x - 10, y };
}

/**
 * @param {ReturnType<typeof createMap>} map
 * @param {"player"|"ai"} side
 */
export function castleTargetX(map, side) {
  return side === "player" ? map.aiCastle.x : map.playerCastle.x + map.playerCastle.w;
}
