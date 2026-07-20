import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWar3mapDoo } from "../scripts/parse-war3map-doo.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const doo = readFileSync(join(root, "_ref/extract/war3map.doo"));

test("parseWar3mapDoo reads CFDE doodad count and wall typeIds", () => {
  const { version, doodads } = parseWar3mapDoo(doo);
  assert.equal(version, 8);
  assert.equal(doodads.length, 1780);
  const ids = new Set(doodads.map((d) => d.typeId));
  assert.ok(ids.has("D002") || ids.has("D000"), "wall doodads present");
  const zofp = doodads.filter((d) => d.typeId === "ZOfp");
  assert.ok(zofp.length >= 8, `lane markers ZOfp count ${zofp.length}`);
});

test("cfde-map-geometry playable size and lane separation", () => {
  const g = JSON.parse(
    readFileSync(join(root, "data/cfde-map-geometry.json"), "utf8"),
  );
  assert.ok(Math.abs(g.playable.width - 12800) < 400, g.playable.width);
  assert.ok(Math.abs(g.playable.height - 7168) < 400, g.playable.height);
  assert.equal(g.lanes.ys.length, 2);
  assert.ok(Math.abs(g.lanes.separation - 1152) < 64, g.lanes.separation);
  assert.ok(g.walls.fenceXs.length >= 2);
  assert.ok(g.buildRects.length >= 4);
  assert.ok(g.starts.some((s) => s.x < 0) && g.starts.some((s) => s.x > 0));
});
