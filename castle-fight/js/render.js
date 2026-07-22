import {
  allCells,
  baseFrontX,
  cellTopLeft,
  laneYAt,
} from "./engine/map.js";
import {
  BUILDING_FOOTPRINT_CELLS,
  buildingWorkProgress,
  castleTurretPositions,
  effectiveUnitStats,
  scaledAoeRadius,
  scaledAuraRadius,
} from "./engine/game.js";
import { drawIconCircle, drawIconSquare, getIconImage } from "./icons.js";
import { cameraTransform } from "./camera.js";
import {
  collectVisionSources,
  drawFogOverlay,
  isPointVisibleToPlayer,
} from "./fog.js";

/** Exact CFDE terrain underlay baked from war3map.w3e + doodads (see scripts/bake-cfde-terrain.py). */
const TERRAIN_BG_URL = "assets/map/cfde-terrain-exact.png";
/** @type {HTMLImageElement | null} */
let terrainBackground = null;
let terrainBackgroundFailed = false;

/**
 * Preload the static CFDE terrain background. When ready, {@link render}
 * stretches it to world size instead of redrawing procedural terrain.
 */
export function preloadTerrainBackground(url = TERRAIN_BG_URL) {
  if (terrainBackground || terrainBackgroundFailed) {
    return Promise.resolve(Boolean(terrainBackground));
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      terrainBackground = img;
      resolve(true);
    };
    img.onerror = () => {
      terrainBackgroundFailed = true;
      resolve(false);
    };
    img.src = url;
  });
}

export function terrainBackgroundReady() {
  return terrainBackground != null;
}

function drawTerrainBackground(ctx, map) {
  if (!terrainBackground) return false;
  ctx.drawImage(terrainBackground, 0, 0, map.width, map.height);
  return true;
}

/**
 * Per-building shade inside the faction palette.
 * Player = greens, AI = reds (same relative shade so types stay readable).
 */
const BUILDING_SHADE = {
  barracks: 0,
  stronghold: 0,
  sniper_nest: 1,
  gunners_hall: 1,
  marksmens_encampment: 1,
  weapon_lab: 2,
  gryphon_rock: 3,
  chapel: 4,
  church: 4,
  holy_altar: 4,
  hjordhejmen: 5,
  watch_tower: 6,
  heroic_shrine: 7,
  gjallarhorn: 8,
  artillery: 9,
  vessel_of_purity: 10,
  tiny_watch_tower: 6,
  tiny_multishot_tower: 6,
};

/** Visual size vs legacy compact-map icons (CFDE 1:1 world needs larger sprites). */
const UNIT_SCALE = 6;
/** Ability summons / revives / mines — ~1.5× smaller than building-trained units. */
const SUMMON_SCALE = UNIT_SCALE / 1.5;
/** Projectile / FX draw multiplier on top of authored missile radii. */
const PROJECTILE_DRAW_SCALE = 3.5;
/**
 * World markers that used fixed pixel sizes (corpses, bounty text, castle
 * turrets, floating miss, etc.) — same multiplier as unit icons.
 */
const WORLD_MARKER_SCALE = UNIT_SCALE;
/** Extra size for procedural forest crowns and grabable doodad trees. */
const TREE_DRAW_SCALE = 3;
/** HP / mana / cooldown strip heights for units and buildings. */
const STATUS_BAR_HP_H = 8;
const STATUS_BAR_SECONDARY_H = 8;
const STATUS_BAR_GAP = 2;
/** Extra lift so HP/mana/CD bars sit clearer above the icon. */
const STATUS_BAR_LIFT = 16;
/** Castle HP bar — keep modest; the keep footprint is already huge. */
const CASTLE_BAR_H = 10;
const CASTLE_BAR_OFFSET = 16;
const LEGACY_RENDER_CELL_SIZE = 40;

export function terrainRenderMetrics(map) {
  const cellSize = Math.max(
    1,
    Number(map?.cellSize) || LEGACY_RENDER_CELL_SIZE,
  );
  const scale = cellSize / LEGACY_RENDER_CELL_SIZE;
  return {
    grassTileSize: cellSize,
    roadSampleStep: 10 * scale,
    roadJitter: scale,
    roadEdgeWidth: 8 * scale,
    roadCenterWidth: 2 * scale,
    forestRowSpacing: 27 * scale,
    crownRadiusX: 14 * scale * TREE_DRAW_SCALE,
    crownRadiusY: 10 * scale * TREE_DRAW_SCALE,
  };
}

function unitDrawScale(unit, st) {
  if (
    unit?.isSummoned === true ||
    unit?.isSummon === true ||
    st?.isSummon === true
  ) {
    return SUMMON_SCALE;
  }
  return UNIT_SCALE;
}

export function manaBarRatio(entity) {
  const maxMana = Number(entity?.maxMana) || 0;
  if (maxMana <= 0) return null;
  return Math.max(0, Math.min(1, (Number(entity.mana) || 0) / maxMana));
}

/**
 * Progress bars for active abilities currently on cooldown.
 * Each entry is `{ id, progress }` where progress is 0..1 toward ready
 * (same fill direction as building work / spell bars).
 */
export function activeSpellCooldownBars(entity, definition) {
  const bars = [];
  for (const ability of definition?.abilities ?? []) {
    if (ability.type !== "active") continue;
    const maxCd = Number(ability.cooldown) || 0;
    if (maxCd <= 0) continue;
    const remaining = Number(entity?.spellCds?.[ability.id]) || 0;
    if (remaining <= 0) continue;
    bars.push({
      id: ability.id,
      progress: 1 - Math.min(1, remaining / maxCd),
    });
  }
  return bars;
}

export function stunIndicatorVisible(entity) {
  return (Number(entity?.statuses?.stun) || 0) > 0;
}

function statusIsActive(status) {
  if (typeof status === "number") return status > 0;
  if (!status || typeof status !== "object") return false;
  return !Object.hasOwn(status, "remaining") || Number(status.remaining) > 0;
}

export function unitStatusMarkers(unit) {
  const statuses = unit?.statuses ?? {};
  const markers = [];
  if (statusIsActive(statuses.slow)) markers.push("slow");
  if (statusIsActive(statuses.poison) || statusIsActive(statuses.infest)) {
    markers.push("poison");
  }
  if (statusIsActive(statuses.energy_shield)) markers.push("shield");
  if (statusIsActive(statuses.ethereal)) markers.push("ethereal");
  if (
    ["armor_shred", "howl", "sandcloud", "curse"].some((key) =>
      statusIsActive(statuses[key]),
    )
  ) {
    markers.push("debuff");
  }
  if (statusIsActive(statuses.taunt)) markers.push("taunt");
  return markers;
}

export function buildingStatusMarkers(building) {
  return statusIsActive(building?.statuses?.disabled) ? ["disabled"] : [];
}

export function unitAreaEffects(state, unit) {
  const definition =
    state?.[unit?.side]?.unitsById?.[unit?.defId] ??
    state?.unitsById?.[unit?.defId];
  const effects = [];
  for (const ability of definition?.abilities ?? []) {
    const radius = Number(ability.radius);
    if (!Number.isFinite(radius) || radius <= 0) continue;
    if (ability.id === "rot" || ability.id === "plague_cloud") {
      // Damage footprints are authored as diameters.
      effects.push({ kind: "plague-cloud", radius: scaledAoeRadius(radius) });
      continue;
    }
    if (ability.id === "immolation") {
      effects.push({ kind: "fire-aura", radius: scaledAoeRadius(radius) });
      continue;
    }
    if ((ability.kind ?? ability.type) !== "aura") continue;
    effects.push({
      kind:
        ability.target === "nearby_enemies" ||
        ability.recipient === "nearby_enemies"
          ? "debuff-aura"
          : "aura",
      // Tip/object aura aare is a true radius.
      radius: scaledAuraRadius(radius),
    });
  }
  return effects;
}

export function buildingAreaEffects(state, building) {
  const definition =
    state?.[building?.side]?.buildingsById?.[building?.defId] ??
    state?.buildingsById?.[building?.defId];
  const effects = [];
  for (const ability of definition?.abilities ?? []) {
    const radius = Number(ability.radius);
    if (!Number.isFinite(radius) || radius <= 0) continue;
    if (
      (ability.kind ?? ability.type) !== "aura" &&
      ability.id !== "power_buildings"
    ) {
      continue;
    }
    effects.push({
      kind:
        ability.target === "nearby_enemies" ||
        ability.recipient === "nearby_enemies"
          ? "debuff-aura"
          : "aura",
      radius: scaledAuraRadius(radius),
    });
  }
  return effects;
}

/** @param {"player"|"ai"} side @param {string} [defId] */
function factionColor(side, defId) {
  const shade = BUILDING_SHADE[defId] ?? 1;
  const t = shade / 10;
  if (side === "player") {
    // Cool→warm greens / yellow-greens for variety within "our" side.
    const h = 105 + t * 40;
    const s = 42 + (shade % 5) * 6;
    const l = 28 + (shade % 7) * 4;
    return `hsl(${h} ${s}% ${l}%)`;
  }
  // Reds / brick / rose for the enemy side.
  const h = 352 + t * 18;
  const s = 48 + (shade % 5) * 6;
  const l = 30 + (shade % 7) * 4;
  return `hsl(${h} ${s}% ${l}%)`;
}

function factionAccent(side, kind) {
  if (side === "player") {
    if (kind === "mage") return "hsl(145 35% 42%)";
    if (kind === "archer" || kind === "watch") return "hsl(95 50% 48%)";
    return "hsl(120 40% 55%)";
  }
  if (kind === "mage") return "hsl(350 55% 48%)";
  if (kind === "archer" || kind === "watch") return "hsl(20 55% 48%)";
  return "hsl(0 45% 52%)";
}

function factionOutline(side) {
  return side === "player" ? "hsl(100 55% 72%)" : "hsl(8 60% 72%)";
}

function drawBaseWalls(ctx, map) {
  const strokeWidth = terrainRenderMetrics(map).roadJitter;
  ctx.save();
  for (const wall of map.baseWalls ?? []) {
    const grad = ctx.createLinearGradient(wall.x, wall.y, wall.x + wall.w, wall.y);
    grad.addColorStop(0, "rgba(70, 62, 52, 0.95)");
    grad.addColorStop(0.5, "rgba(110, 98, 78, 0.95)");
    grad.addColorStop(1, "rgba(70, 62, 52, 0.95)");
    ctx.fillStyle = grad;
    ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
    ctx.strokeStyle = "rgba(30, 26, 20, 0.85)";
    ctx.lineWidth = strokeWidth;
    ctx.strokeRect(
      wall.x + strokeWidth / 2,
      wall.y + strokeWidth / 2,
      wall.w - strokeWidth,
      wall.h - strokeWidth,
    );
  }
  ctx.restore();
}

function terrainHash(x, y, seed = 0) {
  let value = Math.imul(x + 0x7ed55d16, 0x85ebca6b);
  value ^= Math.imul(y + seed + 0x165667b1, 0xc2b2ae35);
  value ^= value >>> 16;
  return value >>> 0;
}

function drawGrass(ctx, map) {
  ctx.fillStyle = "#3d5c2e";
  ctx.fillRect(0, 0, map.width, map.height);

  const metrics = terrainRenderMetrics(map);
  const tileSize = metrics.grassTileSize;
  const tileColors = [
    "rgba(74, 107, 56, 0.24)",
    "rgba(47, 74, 36, 0.24)",
    "rgba(65, 96, 47, 0.18)",
  ];
  for (let y = 0, row = 0; y < map.height; y += tileSize, row += 1) {
    for (let x = 0, col = 0; x < map.width; x += tileSize, col += 1) {
      const hash = terrainHash(col, row);
      ctx.fillStyle = tileColors[hash % tileColors.length];
      ctx.fillRect(
        x,
        y,
        Math.min(tileSize, map.width - x),
        Math.min(tileSize, map.height - y),
      );

      if ((hash & 3) === 0) {
        const bladeX =
          x + (3 + ((hash >>> 3) % 14)) * metrics.roadJitter;
        const bladeY =
          y + (4 + ((hash >>> 8) % 12)) * metrics.roadJitter;
        ctx.fillStyle = "rgba(92, 125, 67, 0.32)";
        ctx.fillRect(
          bladeX,
          bladeY,
          4 * metrics.roadJitter,
          metrics.roadJitter,
        );
      }
    }
  }

  // Deep keep (cliff 2) brighter; terrace (cliff 1) mid; midfield darker.
  const playerInner = baseFrontX(map, "player");
  const aiInner = baseFrontX(map, "ai");
  const playerOuter = map.baseOuterXs?.player ?? playerInner;
  const aiOuter = map.baseOuterXs?.ai ?? aiInner;
  ctx.fillStyle = "rgba(120, 150, 75, 0.20)";
  ctx.fillRect(0, 0, playerOuter, map.height);
  ctx.fillRect(aiOuter, 0, map.width - aiOuter, map.height);
  ctx.fillStyle = "rgba(110, 140, 70, 0.14)";
  ctx.fillRect(playerOuter, 0, playerInner - playerOuter, map.height);
  ctx.fillRect(aiInner, 0, aiOuter - aiInner, map.height);
  ctx.fillStyle = "rgba(20, 28, 16, 0.10)";
  ctx.fillRect(playerInner, 0, aiInner - playerInner, map.height);
}

/** WC3-style cliff lips at outer + inner city walls (visual only). */
function drawCliffLedges(ctx, map) {
  const playerInner = baseFrontX(map, "player");
  const aiInner = baseFrontX(map, "ai");
  const playerOuter = map.baseOuterXs?.player ?? playerInner;
  const aiOuter = map.baseOuterXs?.ai ?? aiInner;
  const scale = terrainRenderMetrics(map).roadJitter;
  const lips = [
    { x: playerOuter, dir: 1 },
    { x: playerInner, dir: 1 },
    { x: aiInner, dir: -1 },
    { x: aiOuter, dir: -1 },
  ];
  for (const lip of lips) {
    if (lip.dir > 0) {
      const grad = ctx.createLinearGradient(
        lip.x - 4 * scale,
        0,
        lip.x + 22 * scale,
        0,
      );
      grad.addColorStop(0, "rgba(24, 32, 18, 0)");
      grad.addColorStop(0.4, "rgba(16, 22, 12, 0.62)");
      grad.addColorStop(1, "rgba(10, 14, 8, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(lip.x - 4 * scale, 0, 26 * scale, map.height);
    } else {
      const grad = ctx.createLinearGradient(
        lip.x - 22 * scale,
        0,
        lip.x + 4 * scale,
        0,
      );
      grad.addColorStop(0, "rgba(10, 14, 8, 0)");
      grad.addColorStop(0.6, "rgba(16, 22, 12, 0.62)");
      grad.addColorStop(1, "rgba(24, 32, 18, 0)");
      ctx.fillStyle = grad;
      ctx.fillRect(lip.x - 22 * scale, 0, 26 * scale, map.height);
    }
    ctx.fillStyle = "rgba(52, 42, 28, 0.75)";
    ctx.fillRect(lip.x - 1.5 * scale, 0, 3 * scale, map.height);
  }
}

function traceRoad(ctx, map, lane, metrics) {
  const startX = LEGACY_RENDER_CELL_SIZE * metrics.roadJitter;
  const endX = map.width - startX;
  const step = metrics.roadSampleStep;
  let sample = 0;
  ctx.beginPath();
  for (let drawX = startX; drawX < endX; drawX += step, sample += 1) {
    const jitter =
      (((terrainHash(sample, lane, 41) % 201) - 100) / 100) *
      metrics.roadJitter;
    const y = laneYAt(map, lane, drawX) + jitter;
    if (sample === 0) ctx.moveTo(drawX, y);
    else ctx.lineTo(drawX, y);
  }
  const jitter =
    (((terrainHash(sample, lane, 41) % 201) - 100) / 100) *
    metrics.roadJitter;
  ctx.lineTo(endX, laneYAt(map, lane, endX) + jitter);
}

function drawDirtRoads(ctx, map) {
  const metrics = terrainRenderMetrics(map);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let lane = 0; lane < map.laneYs.length; lane += 1) {
    traceRoad(ctx, map, lane, metrics);
    ctx.strokeStyle = "#6e5a34";
    ctx.lineWidth = map.laneHalf * 2 + metrics.roadEdgeWidth;
    ctx.stroke();

    traceRoad(ctx, map, lane, metrics);
    ctx.strokeStyle = "#8a7344";
    ctx.lineWidth = map.laneHalf * 2;
    ctx.stroke();

    traceRoad(ctx, map, lane, metrics);
    ctx.strokeStyle = "rgba(86, 68, 37, 0.52)";
    ctx.lineWidth = metrics.roadCenterWidth;
    ctx.stroke();
  }
  ctx.restore();
}

function drawForest(ctx, map) {
  const metrics = terrainRenderMetrics(map);
  const scale = metrics.roadJitter;
  const crownColors = ["#1a3d18", "#245022", "#163014"];
  for (const [forestIndex, forest] of (map.forests ?? []).entries()) {
    if (forest.w <= 0 || forest.h <= 0) continue;

    // Clip crowns to the forest AABB so foliage does not spill onto roads.
    ctx.save();
    ctx.beginPath();
    ctx.rect(forest.x, forest.y, forest.w, forest.h);
    ctx.clip();

    ctx.fillStyle = "#163014";
    ctx.fillRect(forest.x, forest.y, forest.w, forest.h);

    const rows = Math.max(
      2,
      Math.ceil(forest.h / metrics.forestRowSpacing),
    );
    for (let row = 0; row < rows; row += 1) {
      const hash = terrainHash(forestIndex, row, 73);
      const xOffset = row % 2 === 0 ? 0.36 : 0.64;
      const crownX =
        forest.x +
        forest.w * xOffset +
        (((hash >>> 5) % 7) - 3) * scale;
      const crownY =
        forest.y +
        ((row + 0.5) / rows) * forest.h +
        (((hash >>> 9) % 5) - 2) * scale;
      const radiusX = metrics.crownRadiusX + (hash % 5) * scale;
      const radiusY =
        metrics.crownRadiusY + ((hash >>> 13) % 5) * scale;
      ctx.beginPath();
      ctx.ellipse(
        crownX,
        crownY,
        radiusX,
        radiusY,
        ((hash >>> 17) % 7 - 3) * 0.04,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = crownColors[hash % crownColors.length];
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawGrabTrees(ctx, map) {
  const s = TREE_DRAW_SCALE;
  for (const [index, tree] of (map.trees ?? []).entries()) {
    if (tree.alive === false) continue;
    const hash = terrainHash(index, Math.round(tree.x), 109);
    const crownX = tree.x + (((hash >>> 4) % 3) - 1) * s;
    const crownY = tree.y - 6 * s;

    ctx.fillStyle = "#4b321d";
    ctx.fillRect(tree.x - 2 * s, tree.y - 3 * s, 4 * s, 11 * s);

    ctx.beginPath();
    ctx.ellipse(crownX, crownY, 10 * s, 8 * s, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#163014";
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(crownX - 1 * s, crownY - 2 * s, 7 * s, 5 * s, -0.15, 0, Math.PI * 2);
    ctx.fillStyle = "#2b5724";
    ctx.fill();
  }
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} state
 * @param {{
 *   ghostCell?: {col:number,row:number}|null,
 *   ghostValid?: boolean,
 *   camera?: ReturnType<import("./camera.js").createCamera>,
 *   dpr?: number,
 *   fogOfWar?: boolean,
 * }} ui
 */
export function render(ctx, state, ui = {}) {
  const { map } = state;
  const dpr = ui.dpr ?? 1;
  const camera = ui.camera;
  const fogOn = ui.fogOfWar === true;
  const vision = fogOn ? collectVisionSources(state, "player") : null;
  const enemyVisible = (x, y) =>
    !fogOn || isPointVisibleToPlayer(state, x, y, vision);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = "#0d120e";
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  if (camera) {
    const { scale, tx, ty } = cameraTransform(camera);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * tx, dpr * ty);
  } else {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // Painted underlay keeps roads/forest/walls in place; fall back to procedural.
  // Cliff lips stay procedural-only — the baked CFDE plate already shows tiers.
  const usePainted =
    ui.paintedTerrain !== false && drawTerrainBackground(ctx, map);
  if (!usePainted) {
    drawGrass(ctx, map);
    drawDirtRoads(ctx, map);
    drawForest(ctx, map);
    drawGrabTrees(ctx, map);
    drawCliffLedges(ctx, map);
    drawBaseWalls(ctx, map);
  }

  drawCastle(ctx, state, map.playerCastle, state.player, "#5a8f6b");
  // Enemy keep is a map landmark; buildings/units still respect FoW.
  drawCastle(ctx, state, map.aiCastle, state.ai, "#a85a5a");
  // When using the painted map, walls are already in the art — skip redraw.

  if (state.selectedBuildingId) {
    drawGrid(ctx, state, "player", ui.ghostCell, ui.ghostValid);
  }

  for (const side of ["player", "ai"]) {
    for (const b of state[side].buildings) {
      if (side === "ai" && !enemyVisible(b.x, b.y)) continue;
      drawBuilding(ctx, state, b);
    }
  }

  for (const corpse of state.corpses ?? []) {
    if (corpse.side === "ai" && !enemyVisible(corpse.x, corpse.y)) continue;
    drawCorpse(ctx, corpse);
  }

  for (const mine of state.mines ?? []) {
    if (mine.side === "ai" && !enemyVisible(mine.x, mine.y)) continue;
    drawMine(ctx, mine);
  }

  const groundUnits = [];
  const airUnits = [];
  for (const u of state.units) {
    if (u.side === "ai" && !enemyVisible(u.x, u.y)) continue;
    const { st } = unitVisual(state, u);
    if (st?.isAir) airUnits.push(u);
    else groundUnits.push(u);
  }
  for (const u of groundUnits) drawUnit(ctx, state, u);
  for (const u of airUnits) {
    drawAirShadow(ctx, state, u);
    drawUnit(ctx, state, u);
  }

  for (const p of state.projectiles ?? []) {
    if (p.side === "ai" && !enemyVisible(p.x, p.y)) continue;
    drawProjectile(ctx, p);
  }

  for (const fx of state.fx ?? []) {
    if (fx.side === "ai" && !enemyVisible(fx.x ?? fx.ox, fx.y ?? fx.oy)) {
      continue;
    }
    drawFx(ctx, fx);
  }

  if (fogOn) {
    drawFogOverlay(ctx, state, "player", vision);
  }
}

function drawCastle(ctx, state, rect, sideState, color) {
  // Big fortified keep — same language as watch towers (block + corner discs).
  const s = WORLD_MARKER_SCALE;
  ctx.fillStyle = color;
  ctx.fillRect(rect.x, rect.y, rect.w, rect.h);
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  ctx.fillRect(rect.x + 6 * s, rect.y + 6 * s, rect.w - 12 * s, rect.h - 12 * s);
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 2.5 * s;
  ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.lineWidth = 1;

  const ratio = Math.max(0, sideState.castleHp / sideState.castleMaxHp);
  const barY = rect.y - CASTLE_BAR_OFFSET;
  ctx.fillStyle = "#222";
  ctx.fillRect(rect.x, barY, rect.w, CASTLE_BAR_H);
  ctx.fillStyle = ratio > 0.35 ? "#7dcea0" : "#e74c3c";
  ctx.fillRect(rect.x, barY, rect.w * ratio, CASTLE_BAR_H);

  drawCastleTurrets(ctx, state, rect, sideState);
}

function drawEmptyDisc(ctx, x, y, r) {
  const s = WORLD_MARKER_SCALE;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fill();
  ctx.strokeStyle = "rgba(240,230,200,0.45)";
  ctx.lineWidth = 1.5 * s;
  ctx.setLineDash([3 * s, 2 * s]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
}

function drawCastleTurrets(ctx, state, rect, sideState) {
  const max = state.castleDefense?.maxDefenders ?? 6;
  const slots = castleTurretPositions(rect, max);
  const bySlot = new Map((sideState.castleDefenders ?? []).map((d) => [d.slot ?? 0, d]));
  const side = sideState.side === "ai" ? "ai" : "player";
  const r = 9 * WORLD_MARKER_SCALE;
  const outlineWidth = 2 * WORLD_MARKER_SCALE;
  const selected =
    side === "player" && state.castlePanelOpen ? state.selectedCastleSlot : null;

  for (let i = 0; i < slots.length; i++) {
    const p = slots[i];
    const def = bySlot.get(i);
    if (def) {
      const typeDef = state.castleDefense?.types?.[def.typeId];
      const img = getIconImage(typeDef?.icon);
      drawIconCircle(ctx, img, p.x, p.y, r, factionAccent(side, "mage"), {
        outline: factionOutline(side),
        outlineWidth,
      });
    } else {
      drawEmptyDisc(ctx, p.x, p.y, r);
    }
    if (selected === i) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 4 * WORLD_MARKER_SCALE, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 220, 120, 0.95)";
      ctx.lineWidth = 2 * WORLD_MARKER_SCALE;
      ctx.stroke();
      ctx.lineWidth = 1;
    }
  }
}

function drawGrid(ctx, state, side, ghostCell, ghostValid) {
  const map = state.map;
  for (const cell of allCells(map, side)) {
    const tl = cellTopLeft(map, side, cell);
    if (!tl) continue;
    const key = `${cell.col},${cell.row}`;
    const occupied = state.occupied[side].has(key);
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.strokeRect(tl.x, tl.y, map.cellSize, map.cellSize);
    if (occupied) {
      ctx.fillStyle = "rgba(0,0,0,0.25)";
      ctx.fillRect(tl.x, tl.y, map.cellSize, map.cellSize);
    }
  }
  if (ghostCell) {
    const tl = cellTopLeft(map, side, ghostCell);
    if (!tl) return;
    const span = map.cellSize * BUILDING_FOOTPRINT_CELLS;
    ctx.fillStyle = ghostValid ? "rgba(120, 200, 120, 0.45)" : "rgba(220, 80, 80, 0.45)";
    ctx.fillRect(tl.x + 2, tl.y + 2, span - 4, span - 4);
  }
}

function drawBuilding(ctx, state, b) {
  const def =
    state[b.side]?.buildingsById?.[b.defId] ?? state.buildingsById[b.defId];
  if (!def) return;
  const color = factionColor(b.side, def.id);
  const footprint = Number(b.footprint) || BUILDING_FOOTPRINT_CELLS;
  const s = footprint * state.map.cellSize - 14;
  drawBuildingAreaEffects(ctx, state, b);
  const img = getIconImage(def.icon);
  // Default icon inset is 8% per side — on a 2×2 badge that reads as a fat
  // faction-colored mat around a small icon. Keep a thin pad only.
  drawIconSquare(ctx, img, b.x, b.y, s, color, {
    inset: Math.max(2, 0.02 * s),
    lineWidth: Math.max(1.5, 0.012 * s),
  });
  // Bright faction rim (player green / AI red) — keep thin vs badge size.
  ctx.strokeStyle = factionOutline(b.side);
  ctx.lineWidth = Math.max(2, 0.015 * s);
  ctx.strokeRect(b.x - s / 2 + 1, b.y - s / 2 + 1, s - 2, s - 2);
  ctx.lineWidth = 1;
  drawBuildingStatusMarkers(ctx, b, s);
  if (b.productionOn === false && def.spawnUnitId) {
    // ~1×1 cell (half of a 2×2 badge), centered on the icon.
    drawBuildingPausedOverlay(ctx, b.x, b.y, state.map.cellSize);
  }

  const ratio = Math.max(0, b.hp / b.maxHp);
  const barW = s;
  const hpY = b.y - s / 2 - 10 - STATUS_BAR_LIFT;
  ctx.fillStyle = "#222";
  ctx.fillRect(b.x - barW / 2, hpY, barW, STATUS_BAR_HP_H);
  ctx.fillStyle = ratio > 0.35 ? "#9fe870" : "#e74c3c";
  ctx.fillRect(b.x - barW / 2, hpY, barW * ratio, STATUS_BAR_HP_H);

  let nextBarY = hpY + STATUS_BAR_HP_H + STATUS_BAR_GAP;
  const mana = manaBarRatio(b);
  if (mana != null) {
    ctx.fillStyle = "rgba(20, 20, 20, 0.7)";
    ctx.fillRect(b.x - barW / 2, nextBarY, barW, STATUS_BAR_SECONDARY_H);
    ctx.fillStyle = "#4f8fe8";
    ctx.fillRect(b.x - barW / 2, nextBarY, barW * mana, STATUS_BAR_SECONDARY_H);
    nextBarY += STATUS_BAR_SECONDARY_H + STATUS_BAR_GAP;
  }

  const work = buildingWorkProgress(state, b);
  if (work != null) {
    ctx.fillStyle = "rgba(20, 20, 20, 0.55)";
    ctx.fillRect(b.x - barW / 2, nextBarY, barW, STATUS_BAR_SECONDARY_H);
    const paused = b.productionOn === false && def.spawnUnitId;
    ctx.fillStyle = paused
      ? "rgba(245, 183, 75, 0.9)"
      : "rgba(230, 230, 220, 0.75)";
    ctx.fillRect(
      b.x - barW / 2,
      nextBarY,
      barW * Math.max(0, Math.min(1, work)),
      STATUS_BAR_SECONDARY_H,
    );
  }
}

/** Large pause glyph over a stopped producer — ~one build cell, centered. */
function drawBuildingPausedOverlay(ctx, cx, cy, cellSize) {
  const size = cellSize;
  ctx.save();
  ctx.fillStyle = "rgba(10, 10, 12, 0.55)";
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
  ctx.fill();

  const barW = size * 0.16;
  const barH = size * 0.52;
  const gap = size * 0.14;
  ctx.fillStyle = "rgba(245, 183, 75, 0.96)";
  ctx.fillRect(cx - gap / 2 - barW, cy - barH / 2, barW, barH);
  ctx.fillRect(cx + gap / 2, cy - barH / 2, barW, barH);
  ctx.restore();
}

function unitVisual(state, u) {
  const tables = state[u.side] ?? state.player;
  const st = tables.unitsById[u.defId] ?? state.unitsById[u.defId];
  const parent =
    (u.buildingId && tables.buildingsById[u.buildingId]) ||
    [...(tables.roster?.buildings ?? []), ...(tables.roster?.upgrades ?? [])].find(
      (b) => b.spawnUnitId === u.defId,
    );
  const buildingId = u.buildingId || parent?.id;
  const color = factionColor(u.side, buildingId);
  const outline = factionOutline(u.side);
  return { st, color, outline };
}

function drawAirShadow(ctx, state, u) {
  const { st } = unitVisual(state, u);
  if (!st?.isAir) return;
  const scale = unitDrawScale(u, st);
  const bodyR = 8 * scale;
  const hover = 10 * scale;
  const sx = u.x;
  const sy = u.y + hover;
  const rx = bodyR * 1.35;
  const ry = bodyR * 0.55;
  // Soft stacked ellipses read as a blur without needing ctx.filter.
  const layers = [
    { scale: 1.55, alpha: 0.07 },
    { scale: 1.25, alpha: 0.12 },
    { scale: 1.0, alpha: 0.2 },
    { scale: 0.7, alpha: 0.28 },
  ];
  for (const layer of layers) {
    ctx.beginPath();
    ctx.ellipse(sx, sy, rx * layer.scale, ry * layer.scale, 0, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(0, 0, 0, ${layer.alpha})`;
    ctx.fill();
  }
}

function drawUnit(ctx, state, u) {
  const { st, color, outline } = unitVisual(state, u);
  if (!st) return;
  const scale = unitDrawScale(u, st);
  const r = (st.isAir ? 8 : st.attackType === "siege" ? 9 : 7) * scale;
  const img = getIconImage(st.icon);
  const hover = st.isAir ? 10 * scale : 0;
  const drawX = u.x;
  const drawY = u.y - hover;

  drawUnitAreaEffects(ctx, state, u, drawX, drawY);
  drawUnitBuffRings(ctx, state, u, r, drawX, drawY);
  // Faction rim must track UNIT_SCALE — a fixed 2.5px stroke vanishes on
  // ~40wu discs after the CFDE icon upsizing (turrets already use marker scale).
  drawIconCircle(ctx, img, drawX, drawY, r, color, {
    outline,
    outlineWidth: 2.5 * scale,
    lineWidth: 1.2 * scale,
    clipPad: Math.max(1, 1.25 * scale),
  });

  const ratio = u.hp / u.maxHp;
  const barW = 20 * scale;
  const hpY = drawY - r - 8 - STATUS_BAR_LIFT;
  ctx.fillStyle = "#222";
  ctx.fillRect(drawX - barW / 2, hpY, barW, STATUS_BAR_HP_H);
  ctx.fillStyle = "#9fe870";
  ctx.fillRect(drawX - barW / 2, hpY, barW * ratio, STATUS_BAR_HP_H);

  let nextBarY = hpY + STATUS_BAR_HP_H + STATUS_BAR_GAP;
  const mana = manaBarRatio(u);
  if (mana != null) {
    ctx.fillStyle = "#222";
    ctx.fillRect(drawX - barW / 2, nextBarY, barW, STATUS_BAR_SECONDARY_H);
    ctx.fillStyle = "#4f8fe8";
    ctx.fillRect(drawX - barW / 2, nextBarY, barW * mana, STATUS_BAR_SECONDARY_H);
    nextBarY += STATUS_BAR_SECONDARY_H + STATUS_BAR_GAP;
  }

  // Gray cooldown strips — same look as building work/spell bars.
  for (const bar of activeSpellCooldownBars(u, st)) {
    ctx.fillStyle = "rgba(20, 20, 20, 0.55)";
    ctx.fillRect(drawX - barW / 2, nextBarY, barW, STATUS_BAR_SECONDARY_H);
    ctx.fillStyle = "rgba(230, 230, 220, 0.75)";
    ctx.fillRect(
      drawX - barW / 2,
      nextBarY,
      barW * Math.max(0, Math.min(1, bar.progress)),
      STATUS_BAR_SECONDARY_H,
    );
    nextBarY += STATUS_BAR_SECONDARY_H + STATUS_BAR_GAP;
  }

  if (stunIndicatorVisible(u)) drawStunIndicator(ctx, drawX, drawY, r);
  drawUnitStatusMarkers(ctx, u, drawX, drawY, r);
}

function drawUnitAreaEffects(ctx, state, unit, x, y) {
  for (const effect of unitAreaEffects(state, unit)) {
    drawAreaEffect(ctx, effect, x, y);
  }
}

function drawBuildingAreaEffects(ctx, state, building) {
  for (const effect of buildingAreaEffects(state, building)) {
    drawAreaEffect(ctx, effect, building.x, building.y);
  }
}

function drawAreaEffect(ctx, effect, x, y) {
  ctx.beginPath();
  ctx.arc(x, y, effect.radius, 0, Math.PI * 2);
  if (effect.kind === "plague-cloud") {
    ctx.fillStyle = "rgba(110, 190, 75, 0.12)";
    ctx.fill();
    ctx.strokeStyle = "rgba(155, 225, 110, 0.5)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    return;
  }
  if (effect.kind === "fire-aura") {
    ctx.fillStyle = "rgba(235, 105, 55, 0.1)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 170, 75, 0.58)";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    return;
  }
  ctx.strokeStyle =
    effect.kind === "debuff-aura"
      ? "rgba(235, 105, 105, 0.42)"
      : "rgba(125, 190, 255, 0.36)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawUnitStatusMarkers(ctx, unit, x, y, bodyR) {
  const colors = {
    slow: "#8ed6ff",
    poison: "#8ecb53",
    shield: "#7be7ff",
    ethereal: "#d7a8ff",
    debuff: "#f08080",
    taunt: "#f5b74b",
  };
  const s = WORLD_MARKER_SCALE;
  const markers = unitStatusMarkers(unit);
  for (const [index, marker] of markers.entries()) {
    const markerX = x - ((markers.length - 1) * 4.5 * s) + index * 9 * s;
    const markerY = y - bodyR - 15 * s;
    ctx.beginPath();
    ctx.arc(markerX, markerY, 2.75 * s, 0, Math.PI * 2);
    ctx.fillStyle = colors[marker];
    ctx.fill();
    ctx.strokeStyle = "rgba(20, 25, 20, 0.8)";
    ctx.lineWidth = s;
    ctx.stroke();
  }
}

function drawBuildingStatusMarkers(ctx, building, size) {
  if (!buildingStatusMarkers(building).includes("disabled")) return;
  const half = size / 2 - 3;
  ctx.strokeStyle = "rgba(245, 120, 90, 0.95)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(building.x - half, building.y - half);
  ctx.lineTo(building.x + half, building.y + half);
  ctx.moveTo(building.x + half, building.y - half);
  ctx.lineTo(building.x - half, building.y + half);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawStunIndicator(ctx, x, y, bodyR) {
  const s = WORLD_MARKER_SCALE;
  const indicatorY = y - bodyR - 14 * s;
  ctx.strokeStyle = "#ffd84d";
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.arc(x, indicatorY, 7 * s, Math.PI * 0.15, Math.PI * 1.85);
  ctx.stroke();
  ctx.fillStyle = "#fff1a8";
  ctx.font = `bold ${9 * s}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("✦", x + 6 * s, indicatorY - 4 * s);
  ctx.textBaseline = "alphabetic";
  ctx.lineWidth = 1;
}

function drawUnitBuffRings(ctx, state, u, bodyR, x = u.x, y = u.y) {
  const base =
    state[u.side]?.unitsById?.[u.defId] ?? state.unitsById[u.defId];
  const effective = effectiveUnitStats(state, u);
  let ring = bodyR + 4;
  if (effective.armor > (base.armor ?? 0)) {
    strokeBuffRing(ctx, x, y, ring, "rgba(130, 180, 255, 0.9)", 2.2);
    ring += 3.5;
  }
  if (effective.attackSpeedMultiplier > 1) {
    strokeBuffRing(ctx, x, y, ring, "rgba(255, 200, 70, 0.9)", 2, true);
  }
}

function strokeBuffRing(ctx, x, y, r, color, width, dashed = false) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  if (dashed) ctx.setLineDash([4, 3]);
  ctx.stroke();
  if (dashed) ctx.setLineDash([]);
  ctx.lineWidth = 1;
}

function drawCorpse(ctx, corpse) {
  const s = WORLD_MARKER_SCALE;
  ctx.strokeStyle =
    corpse.side === "player"
      ? "rgba(150, 190, 135, 0.65)"
      : "rgba(195, 125, 115, 0.65)";
  ctx.lineWidth = 2 * s;
  ctx.beginPath();
  ctx.moveTo(corpse.x - 6 * s, corpse.y - 4 * s);
  ctx.lineTo(corpse.x + 6 * s, corpse.y + 4 * s);
  ctx.moveTo(corpse.x + 6 * s, corpse.y - 4 * s);
  ctx.lineTo(corpse.x - 6 * s, corpse.y + 4 * s);
  ctx.stroke();
  ctx.lineWidth = 1;
}

const LANDMINE_ICON = "assets/icons/btngoblinlandmine.webp";

/** Proximity mine left by Mech's Mine Layer — small ground disc + icon. */
function drawMine(ctx, mine) {
  // Same visual scale family as ability summons.
  const r = 7 * SUMMON_SCALE;
  const accent = mine.side === "player" ? "#6fae4a" : "#c45a3a";
  ctx.beginPath();
  ctx.arc(mine.x, mine.y, r + 1.5 * WORLD_MARKER_SCALE, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fill();
  const img = getIconImage(LANDMINE_ICON);
  drawIconCircle(ctx, img, mine.x, mine.y, r, accent, {
    outline: "#1a1a1a",
    outlineWidth: 1.75 * WORLD_MARKER_SCALE,
  });
  // Subtle arming ring so mines stay readable on the lane.
  ctx.beginPath();
  ctx.arc(mine.x, mine.y, r + 2.5 * WORLD_MARKER_SCALE, 0, Math.PI * 2);
  ctx.strokeStyle =
    mine.side === "player"
      ? "rgba(160, 220, 90, 0.55)"
      : "rgba(255, 140, 80, 0.55)";
  ctx.lineWidth = WORLD_MARKER_SCALE;
  ctx.setLineDash([2 * WORLD_MARKER_SCALE, 2 * WORLD_MARKER_SCALE]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
}

function shapeFxAlpha(fx) {
  const life = Number(fx.life);
  const maxLife = Number(fx.maxLife);
  if (!Number.isFinite(life) || !Number.isFinite(maxLife) || maxLife <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, life / maxLife));
}

function shapeFacing(fx) {
  const length = Math.hypot(fx.ux, fx.uy);
  if (length > 0) return { ux: fx.ux / length, uy: fx.uy / length };
  return fx.side === "ai" ? { ux: -1, uy: 0 } : { ux: 1, uy: 0 };
}

function shapeWidths(fx) {
  const explicitHalfWidth = Number(fx.halfWidth);
  const halfWidth = Number.isFinite(explicitHalfWidth)
    ? Math.max(0, explicitHalfWidth)
    : 0;
  const explicitStart = Number(fx.startHalfWidth);
  const explicitEnd = Number(fx.endHalfWidth);
  return {
    start: Number.isFinite(explicitStart)
      ? Math.max(0, explicitStart)
      : halfWidth,
    end: Number.isFinite(explicitEnd) ? Math.max(0, explicitEnd) : halfWidth,
  };
}

function drawTrapezoidPath(
  ctx,
  ox,
  oy,
  ux,
  uy,
  startDistance,
  endDistance,
  startHalfWidth,
  endHalfWidth,
) {
  const nx = -uy;
  const ny = ux;
  const startX = ox + ux * startDistance;
  const startY = oy + uy * startDistance;
  const endX = ox + ux * endDistance;
  const endY = oy + uy * endDistance;
  ctx.beginPath();
  ctx.moveTo(startX + nx * startHalfWidth, startY + ny * startHalfWidth);
  ctx.lineTo(startX - nx * startHalfWidth, startY - ny * startHalfWidth);
  ctx.lineTo(endX - nx * endHalfWidth, endY - ny * endHalfWidth);
  ctx.lineTo(endX + nx * endHalfWidth, endY + ny * endHalfWidth);
  ctx.closePath();
}

function drawCapsulePath(ctx, ox, oy, ux, uy, range, halfWidth) {
  const endX = ox + ux * range;
  const endY = oy + uy * range;
  if (range === 0) {
    ctx.beginPath();
    ctx.arc(ox, oy, halfWidth, 0, Math.PI * 2);
    ctx.closePath();
    return;
  }

  const nx = -uy;
  const ny = ux;
  const sideAngle = Math.atan2(ny, nx);
  ctx.beginPath();
  ctx.moveTo(ox + nx * halfWidth, oy + ny * halfWidth);
  ctx.lineTo(endX + nx * halfWidth, endY + ny * halfWidth);
  ctx.arc(endX, endY, halfWidth, sideAngle, sideAngle - Math.PI, true);
  ctx.lineTo(ox - nx * halfWidth, oy - ny * halfWidth);
  ctx.arc(ox, oy, halfWidth, sideAngle - Math.PI, sideAngle, true);
  ctx.closePath();
}

function paintShapePath(ctx, fillStyle, strokeStyle, lineWidth) {
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawShapeFx(ctx, fx) {
  const alpha = shapeFxAlpha(fx);
  const { ux, uy } = shapeFacing(fx);
  const ox = Number(fx.ox) || 0;
  const oy = Number(fx.oy) || 0;
  const range = Math.max(0, Number(fx.range) || 0);
  const [red, green, blue] =
    fx.side === "player" ? [150, 220, 90] : [255, 160, 70];
  const fill = (opacity) => `rgba(${red}, ${green}, ${blue}, ${opacity})`;
  const stroke = (opacity) => `rgba(${red}, ${green}, ${blue}, ${opacity})`;
  const paint = (fillOpacity, strokeOpacity, lineWidth = 1.25) =>
    paintShapePath(
      ctx,
      fill(alpha * fillOpacity),
      stroke(alpha * strokeOpacity),
      lineWidth,
    );

  if (fx.kind === "cone") {
    const halfAngle = Math.max(
      0,
      Math.min(Math.PI, Number(fx.halfAngle) || 0),
    );
    const facingAngle = Math.atan2(uy, ux);
    const startAngle = facingAngle - halfAngle;
    const endAngle = facingAngle + halfAngle;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(
      ox + Math.cos(startAngle) * range,
      oy + Math.sin(startAngle) * range,
    );
    ctx.arc(ox, oy, range, startAngle, endAngle);
    ctx.closePath();
    paint(0.22, 0.85, 1.75);
    return;
  }

  if (fx.kind === "expanding_cone") {
    const { start, end } = shapeWidths(fx);
    drawTrapezoidPath(ctx, ox, oy, ux, uy, 0, range, start, end);
    paint(0.2, 0.8, 1.75);
    return;
  }

  if (fx.kind === "capsule") {
    const { start: halfWidth } = shapeWidths(fx);
    drawCapsulePath(ctx, ox, oy, ux, uy, range, halfWidth);
    paint(0.18, 0.8, 1.75);
    return;
  }

  if (fx.kind !== "wave") return;

  const { start: startHalfWidth, end: endHalfWidth } = shapeWidths(fx);
  drawTrapezoidPath(
    ctx,
    ox,
    oy,
    ux,
    uy,
    0,
    range,
    startHalfWidth,
    endHalfWidth,
  );
  paint(0.06, 0.35, 1.25);

  const progress = Math.max(0, Math.min(1, Number(fx.progress) || 0));
  const slabLength = Math.min(range, Math.max(6, range * 0.1));
  const frontDistance = progress * range;
  const slabStart = Math.max(0, frontDistance - slabLength / 2);
  const slabEnd = Math.min(range, frontDistance + slabLength / 2);
  const startT = range > 0 ? slabStart / range : 0;
  const endT = range > 0 ? slabEnd / range : 0;
  const slabStartWidth =
    startHalfWidth + (endHalfWidth - startHalfWidth) * startT;
  const slabEndWidth = startHalfWidth + (endHalfWidth - startHalfWidth) * endT;
  drawTrapezoidPath(
    ctx,
    ox,
    oy,
    ux,
    uy,
    slabStart,
    slabEnd,
    slabStartWidth,
    slabEndWidth,
  );
  paint(0.28, 0.95, 1.75);
}

/**
 * Per-type hue plus stroke/fill alpha multipliers for cast/buff/resurrection
 * style FX. Distinct hues keep these from reading as identical purple rings;
 * holy-power/purify keep their original hues but pulse at a tighter alpha.
 */
const CAST_BUFF_FX_STYLE = {
  cast: { rgb: "255, 195, 90", stroke: 0.85, fill: 0.22 }, // gold/amber
  resurrection: { rgb: "255, 235, 180", stroke: 0.95, fill: 0.24 }, // white-gold
  buff: { rgb: "110, 220, 175", stroke: 0.8, fill: 0.2 }, // teal/green
  "holy-power": { rgb: "255, 210, 75", stroke: 0.75, fill: 0.15 },
  purify: { rgb: "210, 235, 255", stroke: 0.8, fill: 0.15 },
};

/**
 * Splash rings tint by the causing attack's family (siege/fire/frost/
 * magic/pierce) when known, falling back to the existing side tint.
 */
const SPLASH_FAMILY_RGB = {
  siege: "150, 110, 70",
  earth: "150, 110, 70",
  fire: "230, 120, 40",
  fireball: "230, 120, 40",
  chaos: "230, 120, 40",
  frost: "90, 190, 220",
  frost_orb: "90, 190, 220",
  magic: "150, 110, 255",
  spell_orb: "150, 110, 255",
  pierce: "210, 190, 120",
};

export function drawFx(ctx, fx) {
  if (fx.type === "shape") {
    drawShapeFx(ctx, fx);
    return;
  }
  if (fx.type === "miss") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    const s = WORLD_MARKER_SCALE;
    const rise = (1 - alpha) * 14 * s;
    ctx.save();
    ctx.globalAlpha = alpha * 0.95;
    ctx.fillStyle = "#f0e6d0";
    ctx.strokeStyle = "rgba(20, 16, 10, 0.55)";
    ctx.lineWidth = 2.5 * s;
    ctx.font = `bold ${12 * s}px Georgia, serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.strokeText("miss", fx.x, fx.y - rise);
    ctx.fillText("miss", fx.x, fx.y - rise);
    ctx.restore();
    return;
  }
  if (fx.type === "mine-drop") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, fx.r * (1.2 - alpha * 0.4), 0, Math.PI * 2);
    ctx.strokeStyle =
      fx.side === "player"
        ? `rgba(150, 220, 90, ${alpha * 0.9})`
        : `rgba(255, 160, 70, ${alpha * 0.9})`;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    return;
  }
  if (fx.type === "mine-blast") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    const t = 1 - alpha;
    const outer = fx.maxR * (0.35 + t * 0.65);
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, outer, 0, Math.PI * 2);
    ctx.fillStyle =
      fx.side === "player"
        ? `rgba(255, 200, 60, ${0.12 + alpha * 0.28})`
        : `rgba(255, 110, 40, ${0.12 + alpha * 0.28})`;
    ctx.fill();
    ctx.strokeStyle =
      fx.side === "player"
        ? `rgba(255, 230, 120, ${0.35 + alpha * 0.55})`
        : `rgba(255, 160, 80, ${0.35 + alpha * 0.55})`;
    ctx.lineWidth = 2.5 + alpha * 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, outer * 0.45, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 255, 220, ${alpha * 0.7})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.lineWidth = 1;
    return;
  }
  if (fx.type === "bounty") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    const amount = Number(fx.amount) || 0;
    const s = WORLD_MARKER_SCALE;
    ctx.font = `bold ${10 * s}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillStyle =
      fx.side === "player"
        ? `rgba(255, 220, 80, ${0.35 + alpha * 0.65})`
        : `rgba(255, 190, 120, ${0.35 + alpha * 0.65})`;
    ctx.fillText(`+${amount}`, fx.x, fx.y);
    return;
  }
  if (fx.type === "chain-lightning") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    const dx = fx.tx - fx.x;
    const dy = fx.ty - fx.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length;
    const ny = dx / length;
    const segments = 6;
    ctx.beginPath();
    ctx.moveTo(fx.x, fx.y);
    for (let index = 1; index < segments; index += 1) {
      const t = index / segments;
      const offset = (index % 2 === 0 ? -1 : 1) * 4;
      ctx.lineTo(
        fx.x + dx * t + nx * offset,
        fx.y + dy * t + ny * offset,
      );
    }
    ctx.lineTo(fx.tx, fx.ty);
    const rgb = fx.side === "player" ? "130, 210, 255" : "220, 150, 255";
    // Afterglow: a wider, dimmer pass along the same path reads as a glow
    // trailing the bolt, then the crisp core is stroked on top of it.
    ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.35).toFixed(3)})`;
    ctx.lineWidth = 5 + alpha * 3;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = 2 + alpha;
    ctx.stroke();
    ctx.lineWidth = 1;
    return;
  }
  if (
    fx.type === "cast" ||
    fx.type === "resurrection" ||
    fx.type === "buff" ||
    fx.type === "holy-power" ||
    fx.type === "purify"
  ) {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    // Each buff-family FX gets its own hue plus a soft fill pulse behind the
    // stroke ring, so cast/buff/resurrection no longer read as identical
    // purple rings. holy-power/purify keep their existing hues but pulse
    // with a tighter (lower) alpha.
    const style = CAST_BUFF_FX_STYLE[fx.type];
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, fx.r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${style.rgb}, ${(alpha * style.fill).toFixed(3)})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${style.rgb}, ${(alpha * style.stroke).toFixed(3)})`;
    ctx.lineWidth = 2 + alpha * 2;
    ctx.stroke();
    ctx.lineWidth = 1;
    return;
  }
  if (fx.type === "impact") {
    drawImpactFx(ctx, fx);
    return;
  }
  if (fx.type === "reveal-area") {
    const alpha = Math.max(0, fx.life / fx.maxLife);
    ctx.beginPath();
    ctx.arc(fx.x, fx.y, fx.maxR, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(150, 210, 255, ${0.15 + alpha * 0.3})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    return;
  }
  if (fx.type !== "splash") return;
  const alpha = Math.max(0, fx.life / fx.maxLife);
  const familyRgb = SPLASH_FAMILY_RGB[fx.family];
  const outerRgb =
    familyRgb ?? (fx.side === "player" ? "210, 190, 90" : "230, 120, 70");
  const innerRgb =
    familyRgb ?? (fx.side === "player" ? "255, 240, 160" : "255, 180, 120");
  ctx.beginPath();
  ctx.arc(fx.x, fx.y, fx.r, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${outerRgb}, ${(0.15 + alpha * 0.55).toFixed(3)})`;
  ctx.lineWidth = 2.5 + alpha * 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(fx.x, fx.y, fx.r * 0.55, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${innerRgb}, ${(alpha * 0.45).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineWidth = 1;
}

/**
 * Punchy hit feedback: a brief expanding ring plus radial spokes, tinted by
 * the projectile family so a fireball impact reads hot while a frost impact
 * reads cold. Fades out over `fx.life`.
 */
function drawImpactFx(ctx, fx) {
  const alpha = Math.max(0, fx.life / fx.maxLife);
  const color = familyTint(resolveProjectileFamily(fx), fx.side);
  const r = fx.r ?? 6;

  ctx.beginPath();
  ctx.arc(fx.x, fx.y, r, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${color}, ${(alpha * 0.85).toFixed(3)})`;
  ctx.lineWidth = 1.5 + alpha * 1.5;
  ctx.stroke();

  const spokeCount = 6;
  const innerR = r * 0.35;
  const spokeLen = r * 0.9;
  for (let i = 0; i < spokeCount; i += 1) {
    const ang = (i / spokeCount) * Math.PI * 2;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    ctx.beginPath();
    ctx.moveTo(fx.x + cosA * innerR, fx.y + sinA * innerR);
    ctx.lineTo(fx.x + cosA * (innerR + spokeLen), fx.y + sinA * (innerR + spokeLen));
    ctx.strokeStyle = `rgba(${color}, ${(alpha * 0.6).toFixed(3)})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}

/**
 * Arc-scale along the shot: small at muzzle / impact, full size at mid-flight
 * (fake perspective — projectile feels closer to the camera in the middle).
 */
export function projectileFlightScale(p) {
  const sx = p.sx ?? p.x;
  const sy = p.sy ?? p.y;
  const total = p.flightDist ?? Math.hypot((p.tx ?? sx) - sx, (p.ty ?? sy) - sy);
  if (total < 1) return 1;
  const traveled = Math.hypot(p.x - sx, p.y - sy);
  const t = Math.max(0, Math.min(1, traveled / total));
  const arch = 4 * t * (1 - t); // 0 at ends, 1 at midpoint
  return 0.4 + 0.6 * arch;
}

/**
 * Per-family core color (as an "r, g, b" triplet) used for trails and glow
 * falloff. Kept restrained: magic reads violet-blue, never fireball-orange.
 */
const FAMILY_TINT_RGB = {
  magic: "122, 92, 255",
  spell_orb: "122, 92, 255",
  fireball: "255, 120, 40",
  frost_orb: "74, 168, 216",
  lightning: "159, 217, 255",
  pierce: "232, 217, 168",
  siege: "139, 90, 43",
  normal: "255, 220, 150",
};

function resolveProjectileFamily(p) {
  const raw = p.visual || p.kind || p.payload?.stats?.attackType || "normal";
  if (raw === "mage" || raw === "spell_orb" || raw === "magic") return "magic";
  if (raw === "archer" || raw === "pierce") return "pierce";
  if (raw === "fireball") return "fireball";
  if (raw === "frost_orb") return "frost_orb";
  if (raw === "lightning") return "lightning";
  if (raw === "siege") return "siege";
  return "normal";
}

/** Slight per-side hue bias mixed into trail/glow colors — never dominant. */
function sideWarmth(side) {
  return side === "player" ? "205, 235, 150" : "255, 185, 150";
}

function mixRgb(coreTriplet, warmthTriplet, bias) {
  const core = coreTriplet.split(",").map(Number);
  const warmth = warmthTriplet.split(",").map(Number);
  return core
    .map((v, i) => Math.round(v * (1 - bias) + warmth[i] * bias))
    .join(", ");
}

function familyTint(family, side) {
  const core = FAMILY_TINT_RGB[family] ?? FAMILY_TINT_RGB.normal;
  return mixRgb(core, sideWarmth(side), 0.15);
}

/** Soft outer glow-falloff color for gradient bodies, tinted by side. */
function glowFalloffColor(family, side, alpha) {
  return `rgba(${familyTint(family, side)}, ${alpha})`;
}

/**
 * Polyline through `p.trail`, fading in and thickening toward the head.
 * Must be painted before the projectile body so the body reads on top.
 */
export function drawProjectileTrail(ctx, p) {
  const trail = p.trail;
  if (!Array.isArray(trail) || trail.length < 2) return;
  const color = familyTint(resolveProjectileFamily(p), p.side);
  const last = trail.length - 1;
  for (let i = 1; i <= last; i += 1) {
    const t = i / last;
    ctx.beginPath();
    ctx.moveTo(trail[i - 1].x, trail[i - 1].y);
    ctx.lineTo(trail[i].x, trail[i].y);
    ctx.strokeStyle = `rgba(${color}, ${(0.06 + 0.26 * t).toFixed(3)})`;
    ctx.lineWidth = (1.2 + 2 * t) * PROJECTILE_DRAW_SCALE;
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}

export function drawProjectile(ctx, p) {
  const ang = Math.atan2(p.ty - p.y, p.tx - p.x);
  const scale = projectileFlightScale(p) * PROJECTILE_DRAW_SCALE;
  const family = resolveProjectileFamily(p);

  drawProjectileTrail(ctx, p);

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(scale, scale);

  switch (family) {
    case "fireball":
      drawFireball(ctx, 0, 0, (p.radius ?? 5.5) * 1.2, p.side);
      break;
    case "lightning":
      drawLightningBolt(ctx, 0, 0, ang, p.side);
      break;
    case "frost_orb":
      drawFrostOrb(ctx, 0, 0, (p.radius ?? 5) * 1.1, p.side);
      break;
    case "magic":
      drawMagicOrb(ctx, 0, 0, (p.radius ?? 5.5) * 1.15, p.side);
      break;
    case "siege":
      drawRock(ctx, 0, 0, (p.radius ?? 8.5) * 1.1);
      break;
    case "pierce":
      drawArrow(ctx, 0, 0, ang, p.side === "player" ? "#f0e0a0" : "#f0c090");
      break;
    default:
      drawBolt(ctx, 0, 0, ang, p.side === "player" ? "#fff4a8" : "#ffb0a0");
  }

  ctx.restore();
}

function drawArrow(ctx, x, y, ang, color) {
  const len = 14;
  const hx = Math.cos(ang);
  const hy = Math.sin(ang);
  const px = -hy;
  const py = hx;
  const tipX = x + hx * (len * 0.45);
  const tipY = y + hy * (len * 0.45);
  const tailX = x - hx * (len * 0.55);
  const tailY = y - hy * (len * 0.55);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  // Arrowhead
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tipX - hx * 6 + px * 3.5, tipY - hy * 6 + py * 3.5);
  ctx.lineTo(tipX - hx * 6 - px * 3.5, tipY - hy * 6 - py * 3.5);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "#111";
  ctx.lineWidth = 1;
  ctx.stroke();
  // Fletching — small V nock marks near the tail
  ctx.strokeStyle = "#5a4a2a";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(tailX + hx * 3 + px * 2.6, tailY + hy * 3 + py * 2.6);
  ctx.lineTo(tailX, tailY);
  ctx.lineTo(tailX + hx * 3 - px * 2.6, tailY + hy * 3 - py * 2.6);
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawFireball(ctx, x, y, r, side) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 1.4);
  glow.addColorStop(0, "#ffe08a");
  glow.addColorStop(0.45, "#ff5a2e");
  glow.addColorStop(1, glowFalloffColor("fireball", side, 0.15));
  ctx.beginPath();
  ctx.arc(x, y, r * 1.35, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.85, 0, Math.PI * 2);
  ctx.fillStyle = "#e23b2e";
  ctx.fill();
  ctx.strokeStyle = "#5a1010";
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** Violet-blue magic orb — deliberately distinct from the fireball's oranges. */
function drawMagicOrb(ctx, x, y, r, side) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 1.4);
  glow.addColorStop(0, "#eae2ff");
  glow.addColorStop(0.45, "#7a5cff");
  glow.addColorStop(1, glowFalloffColor("magic", side, 0.14));
  ctx.beginPath();
  ctx.arc(x, y, r * 1.35, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
  ctx.fillStyle = "#c8b6ff";
  ctx.fill();
  ctx.strokeStyle = "#3d2b73";
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.lineWidth = 1;
}

const ROCK_FACET_JITTER = [0.85, 1.06, 0.9, 1.1, 0.86, 1.02];

/** Irregular chunk silhouette (not a perfect disc) + soft ground shadow. */
function drawRock(ctx, x, y, r) {
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.55, r * 0.9, r * 0.32, 0, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
  ctx.fill();

  const verts = ROCK_FACET_JITTER.length;
  ctx.beginPath();
  for (let i = 0; i < verts; i += 1) {
    const a = (i / verts) * Math.PI * 2;
    const rad = r * ROCK_FACET_JITTER[i];
    const vx = x + Math.cos(a) * rad;
    const vy = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
  ctx.fillStyle = "#8b5a2b";
  ctx.fill();
  ctx.strokeStyle = "#3d2410";
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x - r * 0.25, y - r * 0.2, r * 0.35, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(255,220,160,0.25)";
  ctx.fill();
  ctx.lineWidth = 1;
}

function drawBolt(ctx, x, y, ang, color) {
  const len = 11;
  const hx = Math.cos(ang);
  const hy = Math.sin(ang);
  const px = -hy;
  const py = hx;
  const tipX = x + hx * len * 0.55;
  const tipY = y + hy * len * 0.55;
  const tailX = x - hx * len * 0.45;
  const tailY = y - hy * len * 0.45;

  // Tapered spike body — a slim triangle rather than a flat line.
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(tailX + px * 1.8, tailY + py * 1.8);
  ctx.lineTo(tailX - px * 1.8, tailY - py * 1.8);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = "#3a2a1a";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Bright tip glow
  const glow = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, 4.5);
  glow.addColorStop(0, "rgba(255,255,255,0.85)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.beginPath();
  ctx.arc(tipX, tipY, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.lineWidth = 1;
}

function drawLightningBolt(ctx, x, y, ang, side) {
  const color = side === "player" ? "#a8e8ff" : "#7ad0ff";
  const len = 16;
  const hx = Math.cos(ang);
  const hy = Math.sin(ang);
  const px = -hy;
  const py = hx;
  const points = [
    [x - hx * len * 0.5, y - hy * len * 0.5],
    [x - hx * len * 0.15 + px * 3, y - hy * len * 0.15 + py * 3],
    [x + hx * len * 0.1 - px * 2.5, y + hy * len * 0.1 - py * 2.5],
    [x + hx * len * 0.5, y + hy * len * 0.5],
  ];

  const strokeZigzag = () => {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i][0], points[i][1]);
  };

  // Soft translucent corona underneath the crisp zigzag core.
  strokeZigzag();
  ctx.strokeStyle = `rgba(${FAMILY_TINT_RGB.lightning}, 0.35)`;
  ctx.lineWidth = 6;
  ctx.stroke();

  strokeZigzag();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function drawFrostOrb(ctx, x, y, r, side) {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 1.35);
  glow.addColorStop(0, "#f0fbff");
  glow.addColorStop(0.45, "#6ec8f0");
  glow.addColorStop(1, glowFalloffColor("frost_orb", side, 0.12));
  ctx.beginPath();
  ctx.arc(x, y, r * 1.3, 0, Math.PI * 2);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
  ctx.fillStyle = "#4aa8d8";
  ctx.fill();
  ctx.strokeStyle = "#1e4a6a";
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Crystal facets — a few short chords across the core, WC3-restrained.
  ctx.strokeStyle = "#e8f7ff";
  ctx.lineWidth = 0.9;
  const facets = [
    [-0.6, -0.2, 0.5, 0.3],
    [-0.2, 0.55, 0.3, -0.45],
    [0.55, -0.35, -0.15, 0.5],
  ];
  for (const [x1, y1, x2, y2] of facets) {
    ctx.beginPath();
    ctx.moveTo(x + x1 * r, y + y1 * r);
    ctx.lineTo(x + x2 * r, y + y2 * r);
    ctx.stroke();
  }
  ctx.lineWidth = 1;
}
