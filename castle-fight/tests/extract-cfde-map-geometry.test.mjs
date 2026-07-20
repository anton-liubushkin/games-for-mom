import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWar3mapDoo } from "../scripts/parse-war3map-doo.mjs";
import { buildCfdeMapGeometry } from "../scripts/extract-cfde-map-geometry.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const doo = readFileSync(join(root, "_ref/extract/war3map.doo"));
const committed = JSON.parse(
  readFileSync(join(root, "data/cfde-map-geometry.json"), "utf8"),
);

function hasCoordNear(values, target, tolerance = 32) {
  return values.some((v) => Math.abs(v - target) <= tolerance);
}

function assertGeometryInvariants(g, label = "geometry") {
  assert.ok(Math.abs(g.playable.width - 12800) < 400, `${label} width ${g.playable.width}`);
  assert.ok(Math.abs(g.playable.height - 7168) < 400, `${label} height ${g.playable.height}`);
  assert.equal(g.lanes.ys.length, 2);
  assert.ok(Math.abs(g.lanes.separation - 1152) < 64, `${label} separation ${g.lanes.separation}`);
  assert.equal(g.starts.length, 6, `${label} start count`);
  assert.ok(g.starts.every((s) => Math.abs(Math.abs(s.x) - 4352) < 64), `${label} start x`);
  assert.ok(hasCoordNear(g.walls.fenceXs, -2016), `${label} fenceX -2016`);
  assert.ok(hasCoordNear(g.walls.fenceXs, 2016), `${label} fenceX 2016`);
  assert.ok(hasCoordNear(g.walls.fenceXs, -3552), `${label} fenceX -3552`);
  assert.ok(hasCoordNear(g.walls.fenceXs, 3552), `${label} fenceX 3552`);
  assert.ok(g.buildRects.length >= 4);
}

test("parseWar3mapDoo reads CFDE doodad count and wall typeIds", () => {
  const { version, doodads } = parseWar3mapDoo(doo);
  assert.equal(version, 8);
  assert.equal(doodads.length, 1780);
  const ids = new Set(doodads.map((d) => d.typeId));
  assert.ok(ids.has("D002") || ids.has("D000"), "wall doodads present");
  const zofp = doodads.filter((d) => d.typeId === "ZOfp");
  assert.ok(zofp.length >= 8, `lane markers ZOfp count ${zofp.length}`);
});

test("parseWar3mapDoo rejects truncated buffers", () => {
  assert.throws(() => parseWar3mapDoo(Buffer.alloc(8)), /truncated|not W3do/);
  const short = Buffer.from(doo.subarray(0, 32));
  assert.throws(() => parseWar3mapDoo(short), /truncated/);
});

test("buildCfdeMapGeometry matches committed JSON key fields", () => {
  const built = buildCfdeMapGeometry({
    extractDir: join(root, "_ref/extract"),
  });
  assertGeometryInvariants(built, "buildCfdeMapGeometry");
  assert.equal(built.playable.width, committed.playable.width);
  assert.equal(built.playable.height, committed.playable.height);
  assert.equal(built.lanes.separation, committed.lanes.separation);
  assert.equal(built.starts.length, committed.starts.length);
  assert.equal(built.trees.length, committed.trees.length);
});

test("cfde-map-geometry playable size and lane separation", () => {
  assertGeometryInvariants(committed, "committed JSON");
  assert.ok(committed.starts.some((s) => s.x < 0) && committed.starts.some((s) => s.x > 0));
});
