import assert from "node:assert/strict";
import test from "node:test";
import { drawFx } from "../js/render.js";

function createRecordingContext() {
  const calls = [];
  const styles = [];
  return {
    calls,
    styles,
    beginPath() {
      calls.push("beginPath");
    },
    moveTo() {
      calls.push("moveTo");
    },
    lineTo() {
      calls.push("lineTo");
    },
    arc() {
      calls.push("arc");
    },
    closePath() {
      calls.push("closePath");
    },
    fill() {
      calls.push("fill");
    },
    stroke() {
      calls.push("stroke");
    },
    set fillStyle(value) {
      styles.push(value);
    },
    set strokeStyle(value) {
      styles.push(value);
    },
    set lineWidth(_value) {},
  };
}

test("shaped AoE effects draw paths for every supported kind", () => {
  const ctx = createRecordingContext();
  const base = {
    type: "shape",
    ox: 10,
    oy: 20,
    ux: 1,
    uy: 0,
    range: 40,
    life: 0.5,
    maxLife: 1,
  };

  for (const fx of [
    { ...base, kind: "cone", halfAngle: Math.PI / 6, side: "player" },
    {
      ...base,
      kind: "expanding_cone",
      startHalfWidth: 3,
      endHalfWidth: 12,
      side: "ai",
    },
    { ...base, kind: "capsule", halfWidth: 5, side: "player" },
    { ...base, kind: "wave", halfWidth: 6, progress: 0.5, side: "ai" },
  ]) {
    drawFx(ctx, fx);
  }

  assert.equal(ctx.calls.filter((call) => call === "fill").length, 5);
  assert.equal(ctx.calls.filter((call) => call === "stroke").length, 5);
  assert.ok(ctx.calls.includes("arc"));
  assert.ok(ctx.calls.includes("lineTo"));
  assert.ok(ctx.styles.some((style) => style.includes("150, 220, 90")));
  assert.ok(ctx.styles.some((style) => style.includes("255, 160, 70")));
});
