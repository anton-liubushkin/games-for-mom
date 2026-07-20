/**
 * Extract CFDE playable map geometry into data/cfde-map-geometry.json.
 *
 * Sources: war3map.doo (walls, lane markers, trees), war3map.lua (starts,
 * build pockets, camera bounds), war3map.w3i (camera fallback), war3map.w3e
 * (terrain tile size only).
 *
 * Build pockets: war3map.lua is W3P-obfuscated — no `Rect(` literals. We
 * harvest axis-aligned quads from WC3-style float tuples like `1920.,(-2048.),…`
 * and keep rects whose width/height match pocket magnitudes (~1408–2496 ×
 * ~448–1408 wu), excluding playable/camera-sized bounds.
 *
 * Usage:
 *   node scripts/extract-cfde-map-geometry.mjs
 *   node scripts/extract-cfde-map-geometry.mjs --extract-dir=_ref/extract --out=data/cfde-map-geometry.json
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWar3mapDoo } from "./parse-war3map-doo.mjs";

/** war3map.w3e header — tile counts only (size metadata for source block). */
function parseW3eTileSize(buf) {
  let off = 8;
  off += 1;
  off += 4;
  const ng = buf.readInt32LE(off);
  off += 4 + 4 * ng;
  const nc = buf.readInt32LE(off);
  off += 4 + 4 * nc;
  return {
    widthTiles: buf.readInt32LE(off),
    heightTiles: buf.readInt32LE(off + 4),
  };
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const HIVE_PLAYABLE_WU = [12800, 7168];
const TILE_WU = 128;
const WALL_TYPE = /^D00[0-3]$|^B00[23]$/;
const LANE_MARKER = "ZOfp";

/** WC3 destructible tree IDs (YTab, ATtr, ATtc, …) — not shrubs, rocks, or props. */
function isTreeTypeId(typeId) {
  if (typeId === "YTab" || typeId === "LTlt") return true;
  if (typeId.endsWith("tc") || typeId.endsWith("tw")) return true;
  return typeId.endsWith("tr") && typeId[1] === "T";
}

function argValue(flag, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : fallback;
}

function clusterValues(values, tolerance = 32) {
  const sorted = [...values].sort((a, b) => a - b);
  const clusters = [];
  for (const v of sorted) {
    const last = clusters[clusters.length - 1];
    if (!last || Math.abs(v - last.center) > tolerance) {
      clusters.push({ sum: v, count: 1, center: v });
    } else {
      last.sum += v;
      last.count += 1;
      last.center = last.sum / last.count;
    }
  }
  return clusters.map((c) => c.center);
}

function roundCoord(n) {
  return Math.round(n * 1000) / 1000;
}

function parseW3iCameraBounds(buf) {
  for (let i = 0; i <= buf.length - 16; i += 4) {
    const left = buf.readFloatLE(i);
    const bottom = buf.readFloatLE(i + 4);
    const right = buf.readFloatLE(i + 8);
    const top = buf.readFloatLE(i + 12);
    const w = right - left;
    const h = top - bottom;
    if (
      left < -5000 &&
      right > 5000 &&
      bottom < -2500 &&
      top > 2500 &&
      w > 10000 &&
      h > 6000
    ) {
      return { minX: left, minY: bottom, maxX: right, maxY: top, width: w, height: h };
    }
  }
  return null;
}

/** WC3 float tuples: 1920.,(-2048.),6144.,2048. */
function parseLuaFloatQuads(luaText) {
  const re =
    /(?:\(\s*)?(-?\d+\.)(?:\s*\))?\s*,\s*(?:\(\s*)?(-?\d+\.)(?:\s*\))?\s*,\s*(?:\(\s*)?(-?\d+\.)(?:\s*\))?\s*,\s*(?:\(\s*)?(-?\d+\.)(?:\s*\))?/g;
  const rects = [];
  for (const m of luaText.matchAll(re)) {
    const nums = m.slice(1, 5).map((s) => parseFloat(s));
    const xMin = Math.min(nums[0], nums[2]);
    const xMax = Math.max(nums[0], nums[2]);
    const yMin = Math.min(nums[1], nums[3]);
    const yMax = Math.max(nums[1], nums[3]);
    rects.push({
      xMin: roundCoord(xMin),
      yMin: roundCoord(yMin),
      xMax: roundCoord(xMax),
      yMax: roundCoord(yMax),
      width: roundCoord(xMax - xMin),
      height: roundCoord(yMax - yMin),
    });
  }
  return rects;
}

function dedupeRects(rects) {
  const out = new Map();
  for (const r of rects) {
    const k = [r.xMin, r.yMin, r.xMax, r.yMax].join(",");
    if (!out.has(k)) out.set(k, r);
  }
  return [...out.values()];
}

function isBuildPocketRect(r) {
  if (r.width < 1200 || r.width > 3500) return false;
  if (r.height < 400 || r.height > 1600) return false;
  if (r.xMin < 0 && r.xMax > 0) return false;
  return true;
}

function parseStarts(luaText) {
  const re =
    /DefineStartLocation\(\s*(\d+)\s*,\s*\(?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*,\s*\(?\s*(-?\d+(?:\.\d+)?)\s*\)?\s*\)/g;
  const starts = [];
  for (const m of luaText.matchAll(re)) {
    starts.push({
      index: Number(m[1]),
      x: roundCoord(Number(m[2])),
      y: roundCoord(Number(m[3])),
    });
  }
  return starts.sort((a, b) => a.index - b.index);
}

function resolvePlayable({ luaQuads, w3iBounds }) {
  const cameraCandidates = dedupeRects(luaQuads).filter(
    (r) => r.width > 10000 && r.height > 6000,
  );
  cameraCandidates.sort((a, b) => b.width * b.height - a.width * a.height);
  const fromLua = cameraCandidates[0];
  const fromW3i = w3iBounds
    ? {
        minX: roundCoord(w3iBounds.minX),
        minY: roundCoord(w3iBounds.minY),
        maxX: roundCoord(w3iBounds.maxX),
        maxY: roundCoord(w3iBounds.maxY),
        width: roundCoord(w3iBounds.width),
        height: roundCoord(w3iBounds.height),
      }
    : null;

  const pick =
    fromLua &&
    Math.abs(fromLua.width - HIVE_PLAYABLE_WU[0]) < 400 &&
    Math.abs(fromLua.height - HIVE_PLAYABLE_WU[1]) < 400
      ? {
          minX: fromLua.xMin,
          minY: fromLua.yMin,
          maxX: fromLua.xMax,
          maxY: fromLua.yMax,
          width: fromLua.width,
          height: fromLua.height,
        }
      : fromW3i &&
          Math.abs(fromW3i.width - HIVE_PLAYABLE_WU[0]) < 400 &&
          Math.abs(fromW3i.height - HIVE_PLAYABLE_WU[1]) < 400
        ? fromW3i
        : null;

  if (pick) return pick;

  const [w, h] = HIVE_PLAYABLE_WU;
  return {
    minX: roundCoord(-w / 2),
    minY: roundCoord(-h / 2),
    maxX: roundCoord(w / 2),
    maxY: roundCoord(h / 2),
    width: w,
    height: h,
  };
}

function laneYsFromMarkers(markers) {
  const ys = clusterValues(
    markers.map((d) => d.y),
    48,
  );
  const negatives = ys.filter((y) => y < 0).sort((a, b) => b - a);
  const positives = ys.filter((y) => y > 0).sort((a, b) => a - b);
  const north = negatives[0] ?? -576;
  const south = positives[0] ?? 576;
  return [roundCoord(north), roundCoord(south)].sort((a, b) => a - b);
}

function sortWallSegments(segments) {
  return [...segments].sort(
    (a, b) =>
      a.typeId.localeCompare(b.typeId) ||
      a.x - b.x ||
      a.y - b.y ||
      a.angle - b.angle,
  );
}

function sortTrees(trees) {
  return [...trees].sort(
    (a, b) => a.typeId.localeCompare(b.typeId) || a.x - b.x || a.y - b.y,
  );
}

function sortBuildRects(rects) {
  return [...rects].sort(
    (a, b) => a.xMin - b.xMin || a.yMin - b.yMin || a.xMax - b.xMax,
  );
}

/**
 * @param {{ extractDir?: string, outputPath?: string }} [opts]
 */
export function buildCfdeMapGeometry({
  extractDir = join(root, "_ref/extract"),
} = {}) {
  const sourceDir = resolve(extractDir);
  const dooBuf = readFileSync(join(sourceDir, "war3map.doo"));
  const luaText = readFileSync(join(sourceDir, "war3map.lua"), "utf8");
  const w3eBuf = readFileSync(join(sourceDir, "war3map.w3e"));
  const w3iBuf = readFileSync(join(sourceDir, "war3map.w3i"));

  const { doodads } = parseWar3mapDoo(dooBuf);
  const luaQuads = parseLuaFloatQuads(luaText);
  const w3iBounds = parseW3iCameraBounds(w3iBuf);
  const terrain = parseW3eTileSize(w3eBuf);

  const wallDoodads = doodads.filter((d) => WALL_TYPE.test(d.typeId));
  const laneMarkers = doodads.filter((d) => d.typeId === LANE_MARKER);
  const treeDoodads = doodads.filter((d) => isTreeTypeId(d.typeId));

  const laneYs = laneYsFromMarkers(laneMarkers);
  const buildRects = sortBuildRects(
    dedupeRects(luaQuads)
      .filter(isBuildPocketRect)
      .map(({ xMin, yMin, xMax, yMax }) => ({ xMin, yMin, xMax, yMax })),
  );

  const fenceXs = clusterValues(wallDoodads.map((d) => d.x)).map(roundCoord);
  const fenceYs = clusterValues(wallDoodads.map((d) => d.y)).map(roundCoord);

  const walls = {
    segments: sortWallSegments(
      wallDoodads.map(({ typeId, x, y, z, angle }) => ({
        typeId,
        x: roundCoord(x),
        y: roundCoord(y),
        z: roundCoord(z),
        angle: roundCoord(angle),
      })),
    ),
    fenceXs,
    fenceYs,
  };

  return {
    source: {
      map: "Castle Fight DE Beta 9.04",
      files: ["war3map.doo", "war3map.lua", "war3map.w3e", "war3map.w3i"],
      terrainTiles: [terrain.widthTiles, terrain.heightTiles],
      tileWorldUnits: TILE_WU,
      buildRectHeuristic:
        "lua WC3 float quads; pocket-sized rects only (no Rect() literals in W3P)",
    },
    playable: resolvePlayable({ luaQuads, w3iBounds }),
    starts: parseStarts(luaText),
    lanes: {
      markerTypeId: LANE_MARKER,
      ys: laneYs,
      separation: roundCoord(Math.abs(laneYs[1] - laneYs[0])),
    },
    walls,
    buildRects,
    trees: sortTrees(
      treeDoodads.map(({ typeId, x, y }) => ({
        typeId,
        x: roundCoord(x),
        y: roundCoord(y),
      })),
    ),
    castles: {
      note: "no war3mapUnits.doo; place from starts + hcas",
    },
  };
}

export function extractCfdeMapGeometry({
  extractDir = resolve(root, argValue("--extract-dir", "_ref/extract")),
  outputPath = resolve(root, argValue("--out", "data/cfde-map-geometry.json")),
} = {}) {
  const geometry = buildCfdeMapGeometry({ extractDir });
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(geometry, null, 2)}\n`);
  return { outputPath, geometry };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { outputPath, geometry } = extractCfdeMapGeometry();
  console.log(
    `Wrote ${outputPath} (playable ${geometry.playable.width}×${geometry.playable.height} wu, ` +
      `${geometry.buildRects.length} build rects, ${geometry.walls.segments.length} wall segments, ` +
      `${geometry.trees.length} trees)`,
  );
}
