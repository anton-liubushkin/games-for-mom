/**
 * Fog-of-war: base strip + building/unit vision circles + reveal flashes.
 * Combat targeting uses the same visibility via `vision-query` binding.
 */
import {
  baseVisionRect,
  isInsideBaseVision,
  cliffLevelAt,
} from "./engine/map.js";
import {
  COMBAT_RANGE_SCALE,
  castleTurretPositions,
  effectiveSight,
  effectiveUnitStats,
  isAirUnit,
} from "./engine/game.js";
import { bindVisionQuery } from "./engine/vision-query.js";

/** Ordinary buildings — vision radius in world pixels. */
export const NORMAL_BUILDING_SIGHT_PX = 300;

/** Extra vision beyond scaled tower attack range (pixels). */
export const TOWER_SIGHT_BONUS_PX = 50;

/**
 * Ignore absurd “map-wide” tower ranges (e.g. Artillery 99999) for FoW.
 * Those fall back to the ordinary building radius.
 */
const MAX_TOWER_SIGHT_RANGE_WU = 5000;

/** Soft edge of the fog mask (canvas blur when compositing). */
export const FOG_EDGE_BLUR_PX = 28;

export function buildingSightRadius(definition) {
  const tower = definition?.tower;
  const rangeWu = Number(tower?.range);
  if (
    tower &&
    Number.isFinite(rangeWu) &&
    rangeWu > 0 &&
    rangeWu < MAX_TOWER_SIGHT_RANGE_WU
  ) {
    return Math.max(
      32,
      rangeWu * COMBAT_RANGE_SCALE + TOWER_SIGHT_BONUS_PX,
    );
  }
  return NORMAL_BUILDING_SIGHT_PX;
}

/**
 * @param {object} state
 * @param {"player"|"ai"} [side]
 * @returns {{ x: number, y: number, r: number }[]}
 */
export function collectVisionSources(state, side = "player") {
  const sources = [];
  const mapW = state.map.width;

  for (const building of state[side].buildings) {
    if (building.hp <= 0) continue;
    const def = state[side].buildingsById[building.defId];
    if (!def) continue;
    sources.push({
      x: building.x,
      y: building.y,
      r: buildingSightRadius(def),
      cliff: cliffLevelAt(state.map, building.x, building.y),
      air: false,
    });
  }

  for (const unit of state.units) {
    if (unit.side !== side || unit.hp <= 0) continue;
    const stats = effectiveUnitStats(state, unit);
    sources.push({
      x: unit.x,
      y: unit.y,
      r: effectiveSight(stats, mapW),
      cliff: cliffLevelAt(state.map, unit.x, unit.y),
      air: isAirUnit(state, unit),
    });
  }

  const castle =
    side === "player" ? state.map.playerCastle : state.map.aiCastle;
  const slots = castleTurretPositions(castle, state.castleDefense.maxDefenders);
  for (const defender of state[side].castleDefenders ?? []) {
    const typeDef = state.castleDefense.types[defender.typeId];
    if (!typeDef) continue;
    const slot = slots[defender.slot ?? 0] ?? slots[0];
    if (!slot) continue;
    sources.push({
      x: slot.x,
      y: slot.y,
      r: effectiveSight(typeDef, mapW),
      cliff: cliffLevelAt(state.map, slot.x, slot.y),
      air: Boolean(typeDef.isAir),
    });
  }

  return sources;
}

/** Enemy elevated base strip — blocked from low-ground vision (WC3 ledge). */
function isEnemyHighGroundPoint(map, side, x, y) {
  if (cliffLevelAt(map, x, y) !== 1) return false;
  const enemy = side === "player" ? "ai" : "player";
  return isInsideBaseVision(map, enemy, x, y);
}

function sourceCanSeePoint(map, side, source, x, y) {
  if (Math.hypot(x - source.x, y - source.y) > source.r) return false;
  // Air and high-ground sources look over ledges; low-ground cannot peek onto
  // the enemy plateau.
  if (
    !source.air &&
    (Number(source.cliff) || 0) === 0 &&
    isEnemyHighGroundPoint(map, side, x, y)
  ) {
    return false;
  }
  return true;
}

/**
 * @param {object} state
 * @param {number} x
 * @param {number} y
 * @param {"player"|"ai"} [side]
 * @param {{ x: number, y: number, r: number }[]} [sources]
 */
/** WC3 attack/ability fog flash — ignores cliff occluders. */
function revealAreaCovers(state, side, x, y) {
  for (const area of state.revealAreas ?? []) {
    if (area.side !== side) continue;
    const r = Number(area.radius) || 0;
    if (r <= 0) continue;
    if (Math.hypot(x - area.x, y - area.y) <= r) return true;
  }
  return false;
}

export function isWorldVisible(state, x, y, side = "player", sources) {
  // Full base strip (edge → fence), not only build-grid cells.
  if (isInsideBaseVision(state.map, side, x, y)) return true;
  // Attack reveal / ability reveal flash (ignores ledges).
  if (revealAreaCovers(state, side, x, y)) return true;
  const list = sources ?? collectVisionSources(state, side);
  for (const source of list) {
    if (sourceCanSeePoint(state.map, side, source, x, y)) return true;
  }
  return false;
}

/** Enemy (or neutral) entity at a point — visible under FoW rules. */
export function isPointVisibleToPlayer(state, x, y, sources) {
  return isWorldVisible(state, x, y, "player", sources);
}

function punchSoftCircle(ctx, x, y, r) {
  const soft = Math.min(FOG_EDGE_BLUR_PX * 1.25, r * 0.55);
  const inner = Math.max(0, r - soft);
  const gradient = ctx.createRadialGradient(x, y, inner, x, y, r);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Soft-punch the always-visible base strip. Only the fence-facing edge is
 * feathered — outer map edges stay hard against the void.
 */
function punchSoftBaseRect(ctx, base, side) {
  const soft = FOG_EDGE_BLUR_PX * 1.6;
  ctx.fillStyle = "#fff";
  if (side === "player") {
    const coreW = Math.max(0, base.w - soft);
    ctx.fillRect(base.x, base.y, coreW, base.h);
    const x0 = base.x + coreW;
    const x1 = base.x + base.w + soft * 0.35;
    const gradient = ctx.createLinearGradient(x0, 0, x1, 0);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(x0, base.y, Math.max(1, x1 - x0), base.h);
    return;
  }
  const coreX = base.x + soft;
  const coreW = Math.max(0, base.w - soft);
  const x0 = base.x - soft * 0.35;
  const x1 = base.x + soft;
  const gradient = ctx.createLinearGradient(x0, 0, x1, 0);
  gradient.addColorStop(0, "rgba(255,255,255,0)");
  gradient.addColorStop(1, "rgba(255,255,255,1)");
  ctx.fillStyle = gradient;
  ctx.fillRect(x0, base.y, Math.max(1, x1 - x0), base.h);
  ctx.fillStyle = "#fff";
  ctx.fillRect(coreX, base.y, coreW, base.h);
}

/**
 * Punch vision holes into a full-map fog fill (call after fill, with
 * globalCompositeOperation = "destination-out").
 */
export function punchVisionMask(ctx, state, side = "player", sources) {
  const map = state.map;
  const pad = FOG_EDGE_BLUR_PX * 0.35;
  punchSoftBaseRect(ctx, baseVisionRect(map, side), side);

  const list = sources ?? collectVisionSources(state, side);
  const enemy = side === "player" ? "ai" : "player";
  const enemyBase = baseVisionRect(map, enemy);

  for (const source of list) {
    const seesOverLedge = source.air || (Number(source.cliff) || 0) >= 1;
    if (seesOverLedge) {
      punchSoftCircle(ctx, source.x, source.y, source.r + pad);
      continue;
    }
    // Low-ground vision cannot clear fog on the enemy plateau.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, map.width, map.height);
    ctx.rect(enemyBase.x, enemyBase.y, enemyBase.w, enemyBase.h);
    ctx.clip("evenodd");
    punchSoftCircle(ctx, source.x, source.y, source.r + pad);
    ctx.restore();
  }

  // Reveal flashes punch through ledges (WC3 fog modifiers).
  for (const area of state.revealAreas ?? []) {
    if (area.side !== side) continue;
    const r = Number(area.radius) || 0;
    if (r <= 0) continue;
    punchSoftCircle(ctx, area.x, area.y, r + pad);
  }
}

/** Fog + blurred copy — destination-out must never touch the game canvas. */
let fogLayer = null;
let fogBlurLayer = null;

function ensureCanvasLayer(existing, width, height) {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if (!existing || existing.width !== w || existing.height !== h) {
    if (typeof OffscreenCanvas !== "undefined") {
      return new OffscreenCanvas(w, h);
    }
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  return existing;
}

/**
 * Dark overlay with vision cutouts. Assumes ctx is already in world space.
 *
 * Blur is applied on a world-pixel layer (not under the camera transform),
 * otherwise scale crushes the feather and the base fence looks knife-sharp.
 */
export function drawFogOverlay(ctx, state, side = "player", sources) {
  const map = state.map;
  const list = sources ?? collectVisionSources(state, side);
  fogLayer = ensureCanvasLayer(fogLayer, map.width, map.height);
  fogBlurLayer = ensureCanvasLayer(fogBlurLayer, map.width, map.height);

  const layerCtx = fogLayer.getContext("2d");
  layerCtx.setTransform(1, 0, 0, 1, 0, 0);
  layerCtx.filter = "none";
  layerCtx.globalCompositeOperation = "source-over";
  layerCtx.clearRect(0, 0, fogLayer.width, fogLayer.height);
  layerCtx.fillStyle = "rgba(4, 8, 6, 0.78)";
  layerCtx.fillRect(0, 0, map.width, map.height);
  layerCtx.globalCompositeOperation = "destination-out";
  punchVisionMask(layerCtx, state, side, list);
  layerCtx.globalCompositeOperation = "source-over";

  const blurCtx = fogBlurLayer.getContext("2d");
  blurCtx.setTransform(1, 0, 0, 1, 0, 0);
  blurCtx.globalCompositeOperation = "source-over";
  blurCtx.clearRect(0, 0, fogBlurLayer.width, fogBlurLayer.height);
  blurCtx.filter = `blur(${FOG_EDGE_BLUR_PX}px)`;
  blurCtx.drawImage(fogLayer, 0, 0);
  blurCtx.filter = "none";

  ctx.drawImage(fogBlurLayer, 0, 0);
}

// Combat targeting in game.js reads visibility through this binding.
bindVisionQuery((state, side, x, y) => isWorldVisible(state, x, y, side));
