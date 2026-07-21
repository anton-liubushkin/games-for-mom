import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  cameraScale,
  cameraTransform,
  clampCamera,
  createCamera,
  edgeScrollVelocity,
  panCameraByScreen,
  resizeCamera,
  screenToWorld,
  zoomCamera,
} from "../js/camera.js";

function setup(overrides = {}) {
  const camera = createCamera();
  resizeCamera(camera, {
    viewW: 800,
    viewH: 400,
    mapW: 1600,
    mapH: 800,
    ...overrides,
  });
  return camera;
}

describe("camera fit and zoom", () => {
  it("defaults to zoom 4 with room to zoom in to max 5", () => {
    const camera = setup();
    assert.equal(DEFAULT_ZOOM, 4);
    assert.equal(MAX_ZOOM, 5);
    assert.equal(camera.zoom, DEFAULT_ZOOM);
    assert.ok(DEFAULT_ZOOM < MAX_ZOOM);
  });

  it("zoom 1 fits the map (base scale)", () => {
    const camera = setup();
    zoomCamera(camera, MIN_ZOOM);
    assert.equal(camera.zoom, MIN_ZOOM);
    assert.equal(cameraScale(camera), 0.5);
    assert.equal(camera.cx, 800);
    assert.equal(camera.cy, 400);
  });

  it("fit scale shrinks the large CFDE map into the viewport", () => {
    const camera = createCamera();
    resizeCamera(camera, {
      viewW: 1280,
      viewH: 720,
      mapW: 12800,
      mapH: 7168,
    });
    zoomCamera(camera, MIN_ZOOM);
    assert.ok(cameraScale(camera) < 0.2);
    assert.equal(cameraScale(camera), 0.1);
  });

  it("clamps zoom to [1, 5]", () => {
    const camera = setup();
    zoomCamera(camera, 0.5);
    assert.equal(camera.zoom, MIN_ZOOM);
    zoomCamera(camera, 9);
    assert.equal(camera.zoom, MAX_ZOOM);
    assert.equal(cameraScale(camera), 2.5);
  });

  it("zooms toward an anchor point", () => {
    const camera = setup();
    zoomCamera(camera, MIN_ZOOM);
    const anchor = { x: 600, y: 100 };
    const before = screenToWorld(camera, anchor.x, anchor.y);
    zoomCamera(camera, 2, anchor.x, anchor.y);
    const after = screenToWorld(camera, anchor.x, anchor.y);
    assert.ok(Math.abs(after.x - before.x) < 1e-6);
    assert.ok(Math.abs(after.y - before.y) < 1e-6);
  });
});

describe("camera pan", () => {
  it("pans freely on both axes and clamps to map", () => {
    const camera = setup();
    zoomCamera(camera, 2);
    panCameraByScreen(camera, 1000, 1000);
    clampCamera(camera);
    const halfW = camera.viewW / (2 * cameraScale(camera));
    const halfH = camera.viewH / (2 * cameraScale(camera));
    assert.equal(camera.cx, camera.mapW - halfW);
    assert.equal(camera.cy, camera.mapH - halfH);
  });

  it("at zoom 1 cannot pan away from center when map is fitted", () => {
    const camera = setup();
    zoomCamera(camera, MIN_ZOOM);
    panCameraByScreen(camera, 400, 200);
    assert.equal(camera.cx, 800);
    assert.equal(camera.cy, 400);
  });

  it("screenToWorld round-trips through transform", () => {
    const camera = setup();
    zoomCamera(camera, 2, 400, 200);
    panCameraByScreen(camera, -40, 25);
    const { scale, tx, ty } = cameraTransform(camera);
    const world = { x: 220, y: 310 };
    const sx = world.x * scale + tx;
    const sy = world.y * scale + ty;
    const back = screenToWorld(camera, sx, sy);
    assert.ok(Math.abs(back.x - world.x) < 1e-6);
    assert.ok(Math.abs(back.y - world.y) < 1e-6);
  });

  it("edge scroll supports diagonal velocity", () => {
    const v = edgeScrollVelocity(0, 0, 800, 400, { margin: 40, speed: 100 });
    assert.ok(v.vx < 0);
    assert.ok(v.vy < 0);
    const mid = edgeScrollVelocity(400, 200, 800, 400, { margin: 40, speed: 100 });
    assert.equal(mid.vx, 0);
    assert.equal(mid.vy, 0);
  });

  it("chrome insets fit the safe band and allow top/bottom overscroll", () => {
    const camera = createCamera();
    resizeCamera(camera, {
      viewW: 800,
      viewH: 400,
      mapW: 1600,
      mapH: 800,
      insetTop: 40,
      insetBottom: 100,
    });
    zoomCamera(camera, MIN_ZOOM);
    // Usable height 260 → scale min(0.5, 260/800) = 0.325
    assert.equal(cameraScale(camera), 0.325);
    const { ty } = cameraTransform(camera);
    // Safe-view center is at y = 40 + 130 = 170.
    assert.ok(Math.abs(ty - (170 - 400 * 0.325)) < 1e-6);

    zoomCamera(camera, 2);
    const scale = cameraScale(camera);
    const usableH = 260;
    const half = usableH / (2 * scale);
    panCameraByScreen(camera, 0, 10_000);
    assert.ok(
      Math.abs(camera.cy - (800 - half + 100 / scale)) < 1e-6,
    );
    panCameraByScreen(camera, 0, -10_000);
    assert.ok(Math.abs(camera.cy - (half - 40 / scale)) < 1e-6);
  });
});
