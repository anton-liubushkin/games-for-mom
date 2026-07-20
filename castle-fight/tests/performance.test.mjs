import test from "node:test";
import assert from "node:assert/strict";
import { createUnitSpatialIndex } from "../js/engine/spatial.js";

test("spatial index returns living nearby units exactly once", () => {
  const units = [
    { id: "center", x: 100, y: 100, hp: 10 },
    { id: "near", x: 130, y: 140, hp: 10 },
    { id: "edge", x: 200, y: 100, hp: 10 },
    { id: "far", x: 201, y: 100, hp: 10 },
    { id: "dead", x: 110, y: 100, hp: 0 },
  ];
  const index = createUnitSpatialIndex(units, 64);

  assert.deepEqual(
    index
      .queryRadius(100, 100, 100)
      .map((unit) => unit.id)
      .sort(),
    ["center", "edge", "near"],
  );
  assert.equal(index.byId.get("near"), units[1]);
  assert.equal(index.byId.has("dead"), false);

  units[1].x = 400;
  index.update(units[1]);
  assert.equal(
    index.queryRadius(100, 100, 100).some((unit) => unit.id === "near"),
    false,
  );
  assert.equal(
    index.queryRadius(400, 140, 1).some((unit) => unit.id === "near"),
    true,
  );
});

test("spatial query candidate count stays local for a 1000-unit army", () => {
  const units = Array.from({ length: 1000 }, (_, index) => ({
    id: `u${index}`,
    x: (index % 50) * 32,
    y: Math.floor(index / 50) * 32,
    hp: 10,
  }));
  const index = createUnitSpatialIndex(units, 64);
  const candidates = index.queryRadius(800, 320, 150);

  assert.ok(candidates.length > 0);
  assert.ok(
    candidates.length < 100,
    `local query returned ${candidates.length} of ${units.length}`,
  );
  const stats = index.getLastQueryStats();
  assert.ok(
    stats.visitedBuckets <= 36,
    `query visited ${stats.visitedBuckets} bucket cells`,
  );
  assert.ok(
    stats.scannedUnits < units.length / 5,
    `query scanned ${stats.scannedUnits} of ${units.length} units`,
  );
});
