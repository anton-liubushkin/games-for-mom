import test from "node:test";
import assert from "node:assert/strict";
import {
  facingFromTo,
  pointInShape,
  shapeSearchRadius,
} from "../js/engine/shapes.js";

test("facingFromTo normalizes a direction and preserves its length", () => {
  assert.deepEqual(facingFromTo(2, 3, 5, 7), {
    ux: 0.6,
    uy: 0.8,
    len: 5,
  });
});

test("cone accepts points on its axis and rejects points outside its angle or range", () => {
  const cone = {
    kind: "cone",
    ox: 0,
    oy: 0,
    ux: 1,
    uy: 0,
    range: 10,
    halfAngle: Math.PI / 6,
  };

  assert.equal(pointInShape(8, 0, cone), true);
  assert.equal(pointInShape(8, 5, cone), false);
  assert.equal(pointInShape(11, 0, cone), false);
});

test("capsule includes its segment and excludes points beyond its width or end cap", () => {
  const capsule = {
    kind: "capsule",
    ox: 0,
    oy: 0,
    ux: 1,
    uy: 0,
    range: 10,
    halfWidth: 2,
  };

  assert.equal(pointInShape(5, 2, capsule), true);
  assert.equal(pointInShape(5, 2.01, capsule), false);
  assert.equal(pointInShape(-2.01, 0, capsule), false);
});

test("expanding cone grows from a narrow base to a wide tip", () => {
  const cone = {
    kind: "expanding_cone",
    ox: 0,
    oy: 0,
    ux: 1,
    uy: 0,
    range: 10,
    startHalfWidth: 1,
    endHalfWidth: 4,
  };

  assert.equal(pointInShape(1, 2, cone), false);
  assert.equal(pointInShape(9, 2, cone), true);
  assert.equal(pointInShape(11, 0, cone), false);
});

test("shape search radius contains the whole shape", () => {
  assert.equal(
    shapeSearchRadius({
      kind: "capsule",
      ox: 0,
      oy: 0,
      ux: 1,
      uy: 0,
      range: 10,
      halfWidth: 2,
    }),
    12,
  );
  assert.equal(
    shapeSearchRadius({
      kind: "expanding_cone",
      ox: 0,
      oy: 0,
      ux: 1,
      uy: 0,
      range: 10,
      startHalfWidth: 1,
      endHalfWidth: 4,
    }),
    Math.hypot(10, 4),
  );
});
