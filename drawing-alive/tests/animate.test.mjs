import assert from "node:assert/strict";
import { frameTransform, separateInk, DEFAULT_OPTIONS } from "../js/animate.js";

if (typeof globalThis.ImageData === "undefined") {
  globalThis.ImageData = class ImageData {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  };
}

function makePaperWithInkLine() {
  const w = 32;
  const h = 32;
  const image = new ImageData(w, h);
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = 255;
    image.data[i + 1] = 254;
    image.data[i + 2] = 248;
    image.data[i + 3] = 255;
  }
  // Dark horizontal stroke.
  for (let x = 4; x < 28; x += 1) {
    const i = (16 * w + x) * 4;
    image.data[i] = 30;
    image.data[i + 1] = 30;
    image.data[i + 2] = 30;
  }
  return image;
}

{
  const t0 = frameTransform(0, 16);
  const tN = frameTransform(16, 16);
  assert.ok(Math.abs(t0.dx - tN.dx) < 1e-9, "loop dx must match at period");
  assert.ok(Math.abs(t0.dy - tN.dy) < 1e-9, "loop dy must match at period");
  assert.ok(Math.abs(t0.rotate - tN.rotate) < 1e-9, "loop rotate must match at period");
}

{
  const mid = frameTransform(4, 16);
  assert.ok(Math.abs(mid.dy) > 0.1, "mid-loop float should move ink");
}

{
  const { inkPixelCount, ink } = separateInk(makePaperWithInkLine());
  assert.ok(inkPixelCount >= 20, "should detect ink stroke");
  let opaque = 0;
  for (let i = 3; i < ink.data.length; i += 4) {
    if (ink.data[i] > 0) opaque += 1;
  }
  assert.equal(opaque, inkPixelCount);
}

{
  assert.equal(DEFAULT_OPTIONS.frameCount, 16);
}

console.log("animate.test.mjs: ok");
