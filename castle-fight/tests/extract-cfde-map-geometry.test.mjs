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
