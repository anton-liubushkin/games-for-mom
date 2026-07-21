/**
 * Export a building-free terrain schematic (grass, roads, forest, walls, trees)
 * as SVG + PNG for AI restyling / static map backgrounds.
 *
 * Usage:
 *   node scripts/export-map-schematic.mjs
 *   node scripts/export-map-schematic.mjs --width 2048
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createMap, laneYAt } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "assets", "map");
const widthArg = Number(
  process.argv.find((a, i, arr) => arr[i - 1] === "--width") ?? 2048,
);

const map = createMap();
const scale = widthArg / map.width;
const outW = Math.round(map.width * scale);
const outH = Math.round(map.height * scale);

function sx(x) {
  return (x * scale).toFixed(2);
}
function sy(y) {
  return (y * scale).toFixed(2);
}

const parts = [];
parts.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="0 0 ${outW} ${outH}">`,
);
parts.push(`<rect width="100%" height="100%" fill="#3d5c2e"/>`);

// Cliff / elevation bands (deep keep, terrace, midfield).
const pOuter = map.baseOuterXs.player;
const pInner = map.baseFrontXs.player;
const aInner = map.baseFrontXs.ai;
const aOuter = map.baseOuterXs.ai;
parts.push(
  `<rect x="0" y="0" width="${sx(pOuter)}" height="${outH}" fill="#4a6e35" opacity="0.55"/>`,
);
parts.push(
  `<rect x="${sx(pOuter)}" y="0" width="${sx(pInner - pOuter)}" height="${outH}" fill="#456632" opacity="0.4"/>`,
);
parts.push(
  `<rect x="${sx(aInner)}" y="0" width="${sx(aOuter - aInner)}" height="${outH}" fill="#456632" opacity="0.4"/>`,
);
parts.push(
  `<rect x="${sx(aOuter)}" y="0" width="${sx(map.width - aOuter)}" height="${outH}" fill="#4a6e35" opacity="0.55"/>`,
);

// Roads (sample along x so bulge is visible).
for (const lane of [0, 1]) {
  const pts = [];
  const step = Math.max(32, map.cellSize / 2);
  for (let x = 0; x <= map.width; x += step) {
    const y = laneYAt(map, lane, x);
    pts.push(`${sx(x)},${sy(y)}`);
  }
  const stroke = Math.max(4, map.laneHalf * 2 * scale);
  parts.push(
    `<polyline points="${pts.join(" ")}" fill="none" stroke="#6b5340" stroke-width="${stroke.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`,
  );
  parts.push(
    `<polyline points="${pts.join(" ")}" fill="none" stroke="#8a7355" stroke-width="${(stroke * 0.55).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>`,
  );
}

// Midfield forest bands.
for (const forest of map.forests ?? []) {
  parts.push(
    `<rect x="${sx(forest.x)}" y="${sy(forest.y)}" width="${sx(forest.w)}" height="${(forest.h * scale).toFixed(2)}" fill="#163014" opacity="0.92"/>`,
  );
}

// City walls.
for (const wall of map.baseWalls ?? []) {
  parts.push(
    `<rect x="${sx(wall.x)}" y="${sy(wall.y)}" width="${sx(wall.w)}" height="${(wall.h * scale).toFixed(2)}" fill="#6a5c48" stroke="#2a241c" stroke-width="${Math.max(0.5, scale).toFixed(2)}"/>`,
  );
}

// Cliff lips (thin dark lines at fence X).
for (const x of [pOuter, pInner, aInner, aOuter]) {
  parts.push(
    `<line x1="${sx(x)}" y1="0" x2="${sx(x)}" y2="${outH}" stroke="#2a2218" stroke-width="${Math.max(1.5, 2.5 * scale).toFixed(2)}" opacity="0.75"/>`,
  );
}

// Grab trees as simple crowns (no castles / buildings).
const crownR = Math.max(2.2, 10 * scale * 0.55);
for (const tree of map.trees ?? []) {
  if (tree.alive === false) continue;
  parts.push(
    `<circle cx="${sx(tree.x)}" cy="${sy(tree.y)}" r="${crownR.toFixed(2)}" fill="#1f401c"/>`,
  );
  parts.push(
    `<circle cx="${sx(tree.x)}" cy="${sy(tree.y - 4)}" r="${(crownR * 0.65).toFixed(2)}" fill="#2b5724" opacity="0.9"/>`,
  );
}

parts.push(`</svg>`);

mkdirSync(outDir, { recursive: true });
const svgPath = join(outDir, "terrain-schematic.svg");
const pngPath = join(outDir, "terrain-schematic.png");
writeFileSync(svgPath, parts.join("\n"), "utf8");

execFileSync(
  "magick",
  [svgPath, "-background", "#3d5c2e", "-alpha", "remove", pngPath],
  { stdio: "inherit" },
);

console.log(
  JSON.stringify(
    {
      mapSize: { w: map.width, h: map.height },
      exportSize: { w: outW, h: outH },
      scale,
      walls: map.baseWalls.length,
      forests: map.forests.length,
      trees: map.trees.length,
      svgPath,
      pngPath,
    },
    null,
    2,
  ),
);
