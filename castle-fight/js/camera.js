/**
 * Match viewport camera: fit-scale zoom [1..5] + free 2D pan.
 * Zoom 1 = whole map fitted; default starts at 4 so players can zoom in/out.
 * Bottom (and optional top) chrome insets shrink the fit/safe view and allow
 * vertical overscroll by the bottom inset so the map can clear the dock.
 */

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
/** Load zoom — below max so players can still zoom in further. */
export const DEFAULT_ZOOM = 4;

export function createCamera() {
  return {
    viewW: 1,
    viewH: 1,
    mapW: 1,
    mapH: 1,
    zoom: DEFAULT_ZOOM,
    cx: 0.5,
    cy: 0.5,
    insetTop: 0,
    insetBottom: 0,
    ready: false,
  };
}

export function usableViewHeight(camera) {
  return Math.max(1, camera.viewH - camera.insetTop - camera.insetBottom);
}

export function viewCenter(camera) {
  return {
    x: camera.viewW / 2,
    y: camera.insetTop + usableViewHeight(camera) / 2,
  };
}

export function fitBaseScale(camera) {
  return Math.min(
    camera.viewW / camera.mapW,
    usableViewHeight(camera) / camera.mapH,
  );
}

export function cameraScale(camera) {
  return fitBaseScale(camera) * camera.zoom;
}

/**
 * @param {ReturnType<typeof createCamera>} camera
 * @param {{
 *   viewW: number,
 *   viewH: number,
 *   mapW: number,
 *   mapH: number,
 *   insetTop?: number,
 *   insetBottom?: number,
 * }} size
 */
export function resizeCamera(camera, {
  viewW,
  viewH,
  mapW,
  mapH,
  insetTop = camera.insetTop,
  insetBottom = camera.insetBottom,
}) {
  camera.viewW = Math.max(1, viewW);
  camera.viewH = Math.max(1, viewH);
  camera.mapW = Math.max(1, mapW);
  camera.mapH = Math.max(1, mapH);
  camera.insetTop = Math.max(0, insetTop);
  camera.insetBottom = Math.max(0, insetBottom);
  if (!camera.ready) {
    camera.cx = camera.mapW / 2;
    camera.cy = camera.mapH / 2;
    camera.ready = true;
  }
  clampCamera(camera);
}

export function clampCamera(camera) {
  const scale = cameraScale(camera);
  const usableH = usableViewHeight(camera);
  const viewWorldW = camera.viewW / scale;
  const viewWorldH = usableH / scale;
  const overscrollTop = camera.insetTop / scale;
  const overscrollBottom = camera.insetBottom / scale;

  if (viewWorldW >= camera.mapW) {
    camera.cx = camera.mapW / 2;
  } else {
    const half = viewWorldW / 2;
    camera.cx = Math.min(camera.mapW - half, Math.max(half, camera.cx));
  }

  if (viewWorldH >= camera.mapH) {
    // Fitted in the safe band; allow pan under top/bottom chrome by their insets.
    const mid = camera.mapH / 2;
    camera.cy = Math.min(
      mid + overscrollBottom,
      Math.max(mid - overscrollTop, camera.cy),
    );
  } else {
    const half = viewWorldH / 2;
    const minCy = half - overscrollTop;
    const maxCy = camera.mapH - half + overscrollBottom;
    camera.cy = Math.min(maxCy, Math.max(minCy, camera.cy));
  }
}

export function cameraTransform(camera) {
  const scale = cameraScale(camera);
  const center = viewCenter(camera);
  return {
    scale,
    tx: center.x - camera.cx * scale,
    ty: center.y - camera.cy * scale,
  };
}

export function screenToWorld(camera, sx, sy) {
  const { scale, tx, ty } = cameraTransform(camera);
  return {
    x: (sx - tx) / scale,
    y: (sy - ty) / scale,
  };
}

/** Pan by screen-pixel deltas (trackpad / edge / arrows). */
export function panCameraByScreen(camera, dxScreen, dyScreen) {
  const scale = cameraScale(camera);
  camera.cx += dxScreen / scale;
  camera.cy += dyScreen / scale;
  clampCamera(camera);
}

/**
 * @param {ReturnType<typeof createCamera>} camera
 * @param {number} nextZoom
 * @param {number} [anchorSx] screen X to keep stable (default: safe-view center)
 * @param {number} [anchorSy] screen Y to keep stable
 */
export function zoomCamera(camera, nextZoom, anchorSx, anchorSy) {
  const center = viewCenter(camera);
  const ax = anchorSx ?? center.x;
  const ay = anchorSy ?? center.y;
  const before = screenToWorld(camera, ax, ay);
  camera.zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
  clampCamera(camera);
  const after = screenToWorld(camera, ax, ay);
  camera.cx += before.x - after.x;
  camera.cy += before.y - after.y;
  clampCamera(camera);
}

export function zoomByFactor(camera, factor, anchorSx, anchorSy) {
  zoomCamera(camera, camera.zoom * factor, anchorSx, anchorSy);
}

/**
 * Edge-scroll velocity in screen px/s from pointer position in the viewport.
 * @returns {{ vx: number, vy: number }}
 */
export function edgeScrollVelocity(
  localX,
  localY,
  viewW,
  viewH,
  {
    margin = 36,
    speed = 720,
  } = {},
) {
  let vx = 0;
  let vy = 0;
  if (localX < margin) vx = -speed * (1 - localX / margin);
  else if (localX > viewW - margin) {
    vx = speed * (1 - (viewW - localX) / margin);
  }
  if (localY < margin) vy = -speed * (1 - localY / margin);
  else if (localY > viewH - margin) {
    vy = speed * (1 - (viewH - localY) / margin);
  }
  return { vx, vy };
}
