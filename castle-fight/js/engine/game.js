import {
  createMap,
  allCells,
  cellTopLeft,
  cellWorldPos,
  worldToCell,
  isEquidistantToLanes,
  nearestLaneForPoint,
  isInsideBuildZone,
  castleTargetX,
  laneYAt,
  cliffLevelAt,
  HIGH_GROUND_MISS_CHANCE,
} from "./map.js";
import {
  createEconomy,
  canAfford,
  spend,
  tickIncome,
  grantBounty,
  grantLumberRefund,
  rawIncomeForBuildings,
} from "./economy.js";
import {
  rollAttackDamage,
  canAttackTarget,
  selectAttackProfile,
} from "./combat.js";
import {
  facingFromTo,
  pointInShape,
  shapeSearchRadius,
} from "./shapes.js";
import {
  createProjectile,
  spawnProjectile,
  tickProjectiles as tickProjectilesCore,
  projectileProfile,
  profileFromAttackType,
  getMissileProfile,
  PROJECTILE_HIT_RADIUS,
  PROJECTILE_SPEED_WU,
  MISSILE_PROFILES,
} from "./projectiles.js";
import {
  aaRocketsAbility,
  prefersAirTargets,
  aftershockBonus,
  applyCombatModifiers,
  astralGrenadeAbility,
  attackCountSplitAbility,
  berserkAbility,
  berserkMissingHealthFlatDamage,
  bonusVsAirAbility,
  bouncingAttackAbility,
  bouncingAttackParams,
  burningAmmoAbility,
  awaitCastWindup,
  calculateAuraBonuses,
  canCastActiveAbility,
  clearCastWindup,
  ACTIVE_CAST_WINDUP_MAX,
  chillingAttackAbility,
  cleaveAbility,
  commitActiveAbilityCast,
  corrosiveAttackAbility,
  createSkillRuntime,
  stableUnitFraction,
  demolishMultiplier,
  detonateAbility,
  detonateDamageAt,
  detonateStatsForUnit,
  feedbackAbility,
  feralRageAbility,
  blocksCertainSpells,
  hasCcImmunity,
  healOnKillAbility,
  negativeSpellDurationFactor,
  illusionAbility,
  incinerateAbility,
  incinerateExplosionDamageAt,
  incinerateStackBonus,
  inductedRageAbility,
  instabilityAbility,
  isInvulnerable,
  layMineAbility,
  lightningAttackAbility,
  lineDamageAbility,
  lineSpellDamageAbility,
  registerInductedRageHit,
  manaburnAbility,
  multiShotAbility,
  passiveDamageTakenMultiplier,
  procSucceeds,
  reflectFraction,
  repairAbility,
  resolveIncomingDefense,
  resolveOnHitAbilities,
  revengeAbility,
  splashAbility,
  splitAbility,
  suicideAbility,
  suicideDamageAt,
  towerSplashZones,
  tickSkillRuntime,
} from "./skills.js";
import { createUnitSpatialIndex } from "./spatial.js";
import {
  findLocalPath,
  segmentBlocked,
  navPathSteerPoint,
  buildBodyIndex,
  navRepathJitter,
  NAV_REPATH_INTERVAL,
  NAV_FAIL_WAIT,
  NAV_BLACKLIST_TTL,
  NAV_DENSITY_COST,
} from "./local-path.js";
import {
  engagementGoal,
  clearUnitEngagement,
} from "./engagement.js";

export {
  engagementGoal,
  clearUnitEngagement,
  engagementRingRadius,
  engagementSlotCount,
  engagementSlotPoint,
} from "./engagement.js";

/** Max local A* searches per simulation tick (crowd throttle). */
const NAV_SEARCHES_PER_TICK = 8;
/** pathStall / idle ticks before a mover counts as a hard body obstacle. */
const NAV_JAM_STALL_TICKS = 6;
const NAV_JAM_IDLE_TICKS = 10;
/** Crowded unit-chase: stronger soft density so flanks beat spine grinding. */
const NAV_CROWD_DENSITY_COST = NAV_DENSITY_COST * 2;
const NAV_CROWD_DENSITY_RADIUS_MULT = 1.4;
/** Full A* fails before orbit gives up and blacklists a unit target. */
const NAV_ORBIT_MAX_TRIES = 3;
import { sideCanSeePoint } from "./vision-query.js";

export { HIGH_GROUND_MISS_CHANCE };

/** WC3 Fog Reveal Radius - Attacking Unit (world units before scale). */
export const ATTACK_REVEAL_RADIUS_WU = 200;
/** WC3 Decay Time - Fog of War Flash (seconds). */
export const ATTACK_REVEAL_DURATION = 3;

let nextId = 1;
function uid(prefix) {
  return `${prefix}_${nextId++}`;
}

// Authored data usually gives only `area: "front"` / `line_damage`. These
// geometry-only fallbacks keep those legacy abilities shaped without changing
// their CFDE numbers; explicit angle and width fields always take precedence.
const DEFAULT_CLEAVE_HALF_ANGLE = Math.PI / 3;
const DEFAULT_LINE_HALF_WIDTH_RATIO = 0.25;

/** Default HP for non-tower buildings from cost. */
export function buildingMaxHp(def) {
  if (def.tower?.hp) return def.tower.hp;
  if (typeof def.hp === "number") return def.hp;
  return Math.round(400 + def.gold * 1.2);
}

/**
 * @param {{
 *   human: object,
 *   combatTable: object,
 *   castleDefense: object,
 *   personality?: object,
 *   startGold?: number,
 *   startLumber?: number,
 *   castleHp?: number
 * }} config
 */
export function createGame(config) {
  nextId = 1;
  const map = createMap();
  const playerRace = config.playerRace ?? config.human;
  const aiRace = config.aiRace ?? config.human;
  const player = createSide("player", config, playerRace);
  const ai = createSide("ai", config, aiRace);
  const castleDefense = config.castleDefense;
  const maxAuraRange = Math.max(player.maxAuraRange, ai.maxAuraRange);

  return {
    phase: "playing",
    winner: null,
    map,
    human: playerRace,
    playerRace,
    aiRace,
    roster: aiRace,
    buildingsById: player.buildingsById,
    buildableBuildingIds: player.buildableBuildingIds,
    unitsById: player.unitsById,
    maxAuraRange,
    castleDefense,
    combatTable: config.combatTable,
    rng: config.rng ?? Math.random,
    // Default 0..5s think-delay. Under `node --test` default to 0 so ability
    // assertions stay focused; opt back in with `castWindupMax` explicitly.
    castWindupMax:
      config.castWindupMax ??
      (typeof process !== "undefined" && process.env.NODE_TEST_CONTEXT
        ? 0
        : ACTIVE_CAST_WINDUP_MAX),
    income: player.income,
    personality: config.personality ?? null,
    aiTunnelLane: null,
    selectedBuildingId: null,
    selectedPlacedBuildingId: null,
    castlePanelOpen: false,
    selectedCastleSlot: null,
    player,
    ai,
    units: [],
    unitIndex: createUnitSpatialIndex([]),
    effectiveStatsCache: new Map(),
    tickIndex: 0,
    _navCache: null,
    _navCacheTick: -1,
    corpses: [],
    pendingRevives: [],
    revealAreas: [],
    projectiles: [],
    mines: [],
    hazards: [],
    travelingWaves: [],
    fx: [],
    occupied: {
      player: new Set(),
      ai: new Set(),
    },
  };
}

function createSide(side, config, roster) {
  const allBuildingDefinitions = [
    ...(roster.buildings ?? []),
    ...(roster.upgrades ?? []),
  ];
  const buildingsById = Object.fromEntries(
    allBuildingDefinitions.map((building) => [building.id, building]),
  );
  const unitsById = Object.fromEntries(
    (roster.units ?? []).map((unit) => [unit.id, unit]),
  );
  const buildableBuildingIds = new Set(
    allBuildingDefinitions
      .filter((building) => building.predecessorId == null)
      .map((building) => building.id),
  );
  const maxAuraRange = [
    ...(roster.buildings ?? []),
    ...(roster.upgrades ?? []),
    ...(roster.units ?? []),
  ].reduce((maxRange, definition) => {
    const definitionMax = (definition.abilities ?? []).reduce(
      (maxAbilityRange, ability) =>
        (ability.kind ?? ability.type) === "aura" &&
        Number.isFinite(ability.radius)
          ? Math.max(maxAbilityRange, scaledAuraRadius(ability.radius))
          : maxAbilityRange,
      0,
    );
    return Math.max(maxRange, definitionMax);
  }, 0);
  return {
    side,
    roster,
    buildingsById,
    unitsById,
    buildableBuildingIds,
    income: { ...roster.economy.income },
    maxAuraRange,
    eco: createEconomy({
      gold: config.startGold ?? roster.economy.startGold,
      lumber: config.startLumber ?? roster.economy.startLumber,
    }),
    buildings: [],
    castleHp: config.castleHp ?? 4500,
    castleMaxHp: config.castleHp ?? 4500,
    // Castle item sockets start empty — buy Blast Staff (etc.) per slot.
    castleDefenders: [],
  };
}

export function buildingDefinition(state, building) {
  return state[building.side]?.buildingsById[building.defId];
}

export function unitDefinition(state, unit) {
  // Illusions carry their own snapshot definition (often cloned from the
  // *other* side's roster), so they can't be resolved via unitsById.
  // Fall back across both rosters: tests (and mirror-matchups) often place a
  // unit whose defId lives only on the opposite side's race data.
  return (
    unit.inlineDefinition ??
    state[unit.side]?.unitsById?.[unit.defId] ??
    state.unitsById?.[unit.defId] ??
    state.player?.unitsById?.[unit.defId] ??
    state.ai?.unitsById?.[unit.defId]
  );
}

function skillRuntimeFor(_state, definition, idForMana = null) {
  // Per-id mana fraction desyncs caster clocks without consuming state.rng
  // (Call to Arms / AI rolls must stay on their authored sequence).
  const initialManaFraction =
    idForMana != null ? stableUnitFraction(idForMana) : 1;
  return createSkillRuntime(definition, { initialManaFraction });
}

/**
 * Active casts: mana/CD/target ready, then a per-cast 0..castWindupMax think
 * delay for units. Buildings fire on the first ready frame (no windup).
 */
function canCast(state, caster, ability, targetValid) {
  const isBuilding = Boolean(buildingDefinition(state, caster));
  return canCastActiveAbility(caster, ability, targetValid, {
    rng: state.rng,
    windupMax: isBuilding
      ? 0
      : (state.castWindupMax ?? ACTIVE_CAST_WINDUP_MAX),
  });
}

export function castleMaxDefenders(state) {
  return state.castleDefense?.maxDefenders ?? 6;
}

export function hitTestCastle(state, side, x, y) {
  const c = side === "player" ? state.map.playerCastle : state.map.aiCastle;
  return x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h;
}

/**
 * Hit-test a castle item socket: each slot owns 1/6 of the keep (3×2 grid).
 * Returns slot index or null.
 */
export function hitTestCastleSlot(state, side, x, y) {
  const rect = castleRect(state, side);
  if (x < rect.x || y < rect.y || x > rect.x + rect.w || y > rect.y + rect.h) {
    return null;
  }
  const max = castleMaxDefenders(state);
  const cols = 3;
  const rows = Math.max(1, Math.ceil(max / cols));
  const localX = Math.min(Math.max(x - rect.x, 0), rect.w * (1 - Number.EPSILON));
  const localY = Math.min(Math.max(y - rect.y, 0), rect.h * (1 - Number.EPSILON));
  const col = Math.min(cols - 1, Math.floor((localX / rect.w) * cols));
  const row = Math.min(rows - 1, Math.floor((localY / rect.h) * rows));
  const slot = row * cols + col;
  return slot < max ? slot : null;
}

/**
 * Purchase cost for a castle socket item.
 * The first item on a keep is gold-only; further sockets pay the authored lumber.
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {string} typeId
 * @returns {{ gold: number, lumber: number } | null}
 */
export function castleItemCost(state, side, typeId) {
  const def = state.castleDefense?.types?.[typeId];
  if (!def) return null;
  const owned = state[side]?.castleDefenders?.length ?? 0;
  return {
    gold: Number(def.gold) || 0,
    lumber: owned === 0 ? 0 : Number(def.lumber) || 0,
  };
}

/**
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {string} typeId
 * @param {number|null} [slot] specific socket; null = first free
 */
export function tryRecruitCastleDefender(state, side, typeId, slot = null) {
  if (state.phase !== "playing") return { ok: false, reason: "ended" };
  const def = state.castleDefense?.types?.[typeId];
  if (!def) return { ok: false, reason: "unknown" };
  const team = state[side];
  const max = castleMaxDefenders(state);
  if (team.castleDefenders.length >= max) {
    return { ok: false, reason: "full" };
  }
  let chosen = slot;
  if (chosen != null) {
    if (!Number.isInteger(chosen) || chosen < 0 || chosen >= max) {
      return { ok: false, reason: "bad_slot" };
    }
    if (team.castleDefenders.some((d) => d.slot === chosen)) {
      return { ok: false, reason: "occupied" };
    }
  } else {
    chosen = nextCastleSlot(team, max);
    if (chosen == null) return { ok: false, reason: "full" };
  }
  const cost = castleItemCost(state, side, typeId);
  if (!cost || !canAfford(team.eco, cost)) return { ok: false, reason: "resources" };
  spend(team.eco, cost);
  // Stagger first shot so multiple sockets don't look like a single bolt.
  const attackTimer = (chosen * def.attackCooldown) / max;
  team.castleDefenders.push({ id: uid("cd"), typeId, slot: chosen, attackTimer });
  return { ok: true, slot: chosen };
}

function nextCastleSlot(team, max) {
  const used = new Set(team.castleDefenders.map((d) => d.slot));
  for (let i = 0; i < max; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

/**
 * Divide the keep into equal rectangles (3 columns × 2 rows for 6 sockets).
 * Slot order is left→right, top→bottom.
 */
export function castleSlotCells(rect, max = 6) {
  const cols = 3;
  const rows = Math.max(1, Math.ceil(max / cols));
  const cellW = rect.w / cols;
  const cellH = rect.h / rows;
  const cells = [];
  for (let i = 0; i < max; i += 1) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    cells.push({
      x: rect.x + col * cellW,
      y: rect.y + row * cellH,
      w: cellW,
      h: cellH,
    });
  }
  return cells;
}

/** Item socket muzzles / icons: center of each 3×2 keep cell. */
export function castleTurretPositions(rect, max = 6) {
  return castleSlotCells(rect, max).map((c) => ({
    x: c.x + c.w / 2,
    y: c.y + c.h / 2,
  }));
}

export function castleTurretPos(state, side, slot) {
  const rect = castleRect(state, side);
  const max = castleMaxDefenders(state);
  const positions = castleTurretPositions(rect, max);
  return positions[slot] ?? positions[0];
}

/**
 * Corner muzzles sit ~400–700 wu farther from a lane target than
 * {@link distToCastle} suggests. A bit above stock pierce/magic AA keeps
 * flight short enough that home guidance + {@link PROJECTILE_HIT_RADIUS}
 * still feel snappy.
 */
export const CASTLE_TURRET_MISSILE_SPEED_MULT = 1.35;

export function openCastlePanel(state, slot = null) {
  state.castlePanelOpen = true;
  if (slot != null && Number.isInteger(slot)) {
    state.selectedCastleSlot = slot;
  } else if (state.selectedCastleSlot == null) {
    state.selectedCastleSlot = 0;
  }
  state.selectedBuildingId = null;
  state.selectedPlacedBuildingId = null;
}

export function closeCastlePanel(state) {
  state.castlePanelOpen = false;
  state.selectedCastleSlot = null;
}

function cellKey(cell) {
  return `${cell.col},${cell.row}`;
}

/** Buildings occupy an N×N block of build cells (grid density unchanged). */
export const BUILDING_FOOTPRINT_CELLS = 2;

/** Anchor cell + the rest of the N×N footprint (row-major). */
export function buildingFootprintCells(anchor, size = BUILDING_FOOTPRINT_CELLS) {
  const n = Math.max(1, Number(size) || 1);
  const cells = [];
  for (let dr = 0; dr < n; dr += 1) {
    for (let dc = 0; dc < n; dc += 1) {
      cells.push({ col: anchor.col + dc, row: anchor.row + dr });
    }
  }
  return cells;
}

/** World-space half-extent of a placed building's solid / hit box. */
export function buildingFootprintHalf(map, size = BUILDING_FOOTPRINT_CELLS) {
  const n = Math.max(1, Number(size) || 1);
  return (n * map.cellSize) / 2;
}

/**
 * True when the N×N footprint is free and forms a contiguous world rectangle.
 * Rejects anchors that only have a valid top-left while other cells sit across
 * a road/wall gap (north pocket row + mid pocket row share col indices but not Y).
 *
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {{ col: number, row: number }} anchor top-left cell
 */
export function canPlaceBuildingFootprint(state, side, anchor) {
  const origin = cellTopLeft(state.map, side, anchor);
  if (!origin) return false;
  if (state.occupied[side].has(cellKey(anchor))) return false;

  const cs = state.map.cellSize;
  const n = BUILDING_FOOTPRINT_CELLS;
  for (let dr = 0; dr < n; dr += 1) {
    for (let dc = 0; dc < n; dc += 1) {
      if (dr === 0 && dc === 0) continue;
      const cell = { col: anchor.col + dc, row: anchor.row + dr };
      if (
        cell.col < 0 ||
        cell.row < 0 ||
        cell.col >= state.map.cols ||
        cell.row >= state.map.rows
      ) {
        return false;
      }
      if (state.occupied[side].has(cellKey(cell))) return false;
      const tl = cellTopLeft(state.map, side, cell);
      if (!tl) return false;
      if (
        Math.abs(tl.x - (origin.x + dc * cs)) > 0.5 ||
        Math.abs(tl.y - (origin.y + dr * cs)) > 0.5
      ) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Map a world cursor (footprint center aim) to a top-left placement anchor.
 *
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {number} x
 * @param {number} y
 */
export function placementAnchorFromWorld(state, side, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const cs = state.map.cellSize;
  const half = buildingFootprintHalf(state.map);
  // Cursor is the desired footprint center → snap the implied top-left cell.
  const tlProbe = worldToCell(
    state.map,
    side,
    x - half + cs / 2,
    y - half + cs / 2,
  );
  if (tlProbe && canPlaceBuildingFootprint(state, side, tlProbe)) return tlProbe;

  // Soft fallback: any valid 2×2 whose center is nearest the cursor.
  let best = null;
  for (const cell of allCells(state.map)) {
    if (!canPlaceBuildingFootprint(state, side, cell)) continue;
    const center = buildingWorldCenter(state.map, side, cell);
    const dist = Math.hypot(center.x - x, center.y - y);
    if (!best || dist < best.dist) best = { anchor: cell, dist };
  }
  return best && best.dist <= half + cs * 0.75 ? best.anchor : null;
}

/**
 * Legacy cell-hover helper: treat the hovered cell center as the aim point.
 *
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {{ col: number, row: number } | null} hoverCell
 */
export function placementAnchorForHover(state, side, hoverCell) {
  if (!hoverCell) return null;
  const pos = cellWorldPos(state.map, side, hoverCell);
  return placementAnchorFromWorld(state, side, pos.x, pos.y);
}

function occupyBuildingFootprint(state, side, anchor) {
  for (const cell of buildingFootprintCells(anchor)) {
    state.occupied[side].add(cellKey(cell));
  }
}

function freeBuildingFootprint(state, side, anchor) {
  for (const cell of buildingFootprintCells(anchor)) {
    state.occupied[side].delete(cellKey(cell));
  }
}

function buildingWorldCenter(map, side, anchor) {
  const tl = cellTopLeft(map, side, anchor);
  if (!tl) return cellWorldPos(map, side, anchor);
  const half = buildingFootprintHalf(map);
  return { x: tl.x + half, y: tl.y + half };
}

export function selectBuilding(state, buildingId) {
  if (!state.buildableBuildingIds.has(buildingId)) return false;
  state.selectedBuildingId = buildingId;
  state.selectedPlacedBuildingId = null;
  state.castlePanelOpen = false;
  return true;
}

export function cancelPlacement(state) {
  state.selectedBuildingId = null;
}

export function closeBuildingPanel(state) {
  state.selectedPlacedBuildingId = null;
}

export function selectPlacedBuilding(state, side, buildingId) {
  const found = findBuildingOwner(state, buildingId);
  if (!found || found.side !== side || found.building.hp <= 0) return false;
  state.selectedPlacedBuildingId = buildingId;
  state.selectedBuildingId = null;
  state.castlePanelOpen = false;
  return true;
}

export function hitTestBuilding(state, side, x, y) {
  const half = buildingFootprintHalf(state.map);
  return (
    state[side].buildings.find(
      (building) =>
        building.hp > 0 &&
        x >= building.x - half &&
        x <= building.x + half &&
        y >= building.y - half &&
        y <= building.y + half,
    ) ?? null
  );
}

/**
 * @param {ReturnType<typeof createGame>} state
 * @param {{ col: number, row: number }} cell
 */
export function tryPlace(state, cell) {
  return tryPlaceBuilding(state, "player", state.selectedBuildingId, cell);
}

/**
 * @param {ReturnType<typeof createGame>} state
 * @param {"player"|"ai"} side
 * @param {string} buildingId
 * @param {{ col: number, row: number }} cell
 */
export function tryPlaceBuilding(state, side, buildingId, cell) {
  if (state.phase !== "playing") return { ok: false, reason: "ended" };
  const team = state[side];
  const def = team.buildingsById[buildingId];
  if (!def) return { ok: false, reason: "unknown" };
  if (!team.buildableBuildingIds.has(buildingId)) {
    return { ok: false, reason: "not-buildable" };
  }
  if (!canPlaceBuildingFootprint(state, side, cell)) {
    return { ok: false, reason: state.occupied[side].has(cellKey(cell)) ? "occupied" : "oob" };
  }

  const cost = { gold: def.gold, lumber: def.lumber ?? 0 };
  if (!canAfford(team.eco, cost)) return { ok: false, reason: "resources" };
  spend(team.eco, cost);
  grantLumberRefund(team.eco, def);
  occupyBuildingFootprint(state, side, cell);

  const pos = buildingWorldCenter(state.map, side, cell);
  const laneFlexible = isEquidistantToLanes(state.map, pos.x, pos.y);
  const lane = laneFlexible ? null : nearestLaneForPoint(state.map, pos.x, pos.y);
  const maxHp = buildingMaxHp(def);
  const id = uid("b");
  const building = {
    id,
    defId: def.id,
    side,
    cell: { ...cell },
    footprint: BUILDING_FOOTPRINT_CELLS,
    lane,
    laneFlexible,
    ...(laneFlexible ? { spawnLaneFlip: 0 } : {}),
    x: pos.x,
    y: pos.y,
    spawnTimer:
      def.spawnInterval > 0
        ? def.spawnImmediate
          ? 0
          : def.spawnInterval * 0.35
        : 0,
    // Towers/artillery start on cooldown so the work bar fills before the first shot.
    attackTimer: def.tower?.attackCooldown ?? 0,
    hp: maxHp,
    maxHp,
    ...skillRuntimeFor(state, def, id),
    ...(isProductionDefinition(def) ? { productionOn: true } : {}),
  };
  team.buildings.push(building);
  return { ok: true, building };
}

function isProductionDefinition(definition) {
  return !!(
    definition?.spawnUnitId &&
    Number(definition.spawnInterval) > 0
  );
}

/** Unit ids actually created on a production tick (supports multi-unit spawns). */
function productionSpawnUnitIds(definition) {
  if (Array.isArray(definition?.spawnUnitIds) && definition.spawnUnitIds.length) {
    return definition.spawnUnitIds.filter(Boolean);
  }
  return definition?.spawnUnitId ? [definition.spawnUnitId] : [];
}

function findBuildingOwner(state, buildingId) {
  for (const side of ["player", "ai"]) {
    const building = state[side].buildings.find(
      (candidate) => candidate.id === buildingId,
    );
    if (building) return { side, building };
  }
  return null;
}

export function toggleBuildingProduction(state, side, buildingId) {
  const reason = buildingProductionToggleReason(state, side, buildingId);
  if (reason) return { ok: false, reason };
  const found = findBuildingOwner(state, buildingId);
  found.building.productionOn = found.building.productionOn !== true;
  return { ok: true, productionOn: found.building.productionOn };
}

export function buildingProductionToggleReason(state, side, buildingId) {
  if (state.phase !== "playing") return "ended";
  const found = findBuildingOwner(state, buildingId);
  if (!found) return "not-found";
  if (found.side !== side) return "ownership";
  if (found.building.hp <= 0) return "destroyed";
  const definition = buildingDefinition(state, found.building);
  if (!isProductionDefinition(definition)) return "not-production";
  return null;
}

export function buildingUpgradeReason(state, side, buildingId, targetDefId) {
  if (state.phase !== "playing") return "ended";
  const found = findBuildingOwner(state, buildingId);
  if (!found) return "not-found";
  if (found.side !== side) return "ownership";
  const building = found.building;
  if (building.hp <= 0) return "destroyed";
  const source = buildingDefinition(state, building);
  const target = state[side].buildingsById[targetDefId];
  if (
    !source ||
    !target ||
    target.predecessorId !== source.id ||
    !(source.upgradeToIds ?? []).includes(target.id)
  ) {
    return "invalid-target";
  }
  const cost = {
    gold: Number(target.gold) || 0,
    lumber: Number(target.lumber) || 0,
  };
  const team = state[side];
  if (!canAfford(team.eco, cost)) return "resources";
  return null;
}

export function tryUpgradeBuilding(state, side, buildingId, targetDefId) {
  const reason = buildingUpgradeReason(state, side, buildingId, targetDefId);
  if (reason) return { ok: false, reason };

  const building = findBuildingOwner(state, buildingId).building;
  const target = state[side].buildingsById[targetDefId];
  const cost = {
    gold: Number(target.gold) || 0,
    lumber: Number(target.lumber) || 0,
  };
  const team = state[side];

  const healthRatio =
    building.maxHp > 0
      ? Math.max(0, Math.min(1, building.hp / building.maxHp))
      : 1;
  const maxHp = buildingMaxHp(target);
  const runtime = skillRuntimeFor(state, target, building.id);
  spend(team.eco, cost);
  grantLumberRefund(team.eco, target);

  building.defId = target.id;
  building.maxHp = maxHp;
  building.hp = maxHp * healthRatio;
  building.spawnTimer =
    Number(target.spawnInterval) > 0
      ? target.spawnImmediate
        ? 0
        : target.spawnInterval * 0.35
      : 0;
  building.attackTimer = target.tower?.attackCooldown ?? 0;
  building.mana = runtime.mana;
  building.maxMana = runtime.maxMana;
  building.manaRegen = runtime.manaRegen;
  building.spellCds = runtime.spellCds;
  building.statuses = runtime.statuses;
  // Auto-restart production after upgrade — no manual pause required.
  if (isProductionDefinition(target)) building.productionOn = true;
  else delete building.productionOn;

  return { ok: true, building };
}

export function freeCells(state, side) {
  return allCells(state.map, side).filter(
    (cell) => !state.occupied[side].has(cellKey(cell)),
  );
}

/** Anchor cells where a full building footprint can still be placed. */
export function freeBuildingAnchors(state, side) {
  return allCells(state.map, side).filter((cell) =>
    canPlaceBuildingFootprint(state, side, cell),
  );
}

function createUnitAt(state, unitTypeId, side, lane, x, y, visual = {}) {
  // Illusions clone an arbitrary (often enemy-side) unit's stats, so callers
  // may pass the full definition directly instead of a same-side roster id.
  const unitDef = visual.definitionOverride ?? state[side].unitsById[unitTypeId];
  if (!unitDef) return;
  const parent =
    visual.buildingId
      ? state[side].buildingsById[visual.buildingId]
      : [
          ...(state[side].roster.buildings ?? []),
          ...(state[side].roster.upgrades ?? []),
        ].find(
          (building) => building.spawnUnitId === unitTypeId,
        );
  const id = uid("u");
  const unit = {
    id,
    defId: unitDef.id,
    inlineDefinition: visual.definitionOverride ?? null,
    side,
    lane,
    // Match parent building for color + letter glyph in the renderer.
    buildingId: visual.buildingId ?? parent?.id ?? null,
    mark: visual.mark ?? parent?.hotkey ?? "?",
    x,
    y,
    hp: unitDef.hp,
    maxHp: unitDef.hp,
    attackTimer: 0,
    target: null,
    // Flow march from spawn — no shared road-join choke point.
    pathPhase: "march",
    ...skillRuntimeFor(state, unitDef, id),
  };
  if (Number.isFinite(Number(unitDef.lifetime))) {
    unit.lifetime = Number(unitDef.lifetime);
  }
  // Building-trained units keep full icon size; ability summons / revives /
  // illusions / splits draw ~1.5× smaller so they read as thralls.
  unit.isSummoned = visual.trained !== true;
  state.units.push(unit);
  state.unitIndex = null;
  state.effectiveStatsCache?.clear();
  return unit;
}

/**
 * Solids that block ground spawn (all buildings, castles, walls, forests).
 * Unlike pathing, own producers also block — trainees must appear beside them.
 */
function spawnBlockingSolids(state) {
  return topologySolidsFor(state);
}

/**
 * Solids for spawn / pocket reachability. Unlike chase pathing, own producers
 * count as blockers so courtyards sealed by barracks+towers stay sealed.
 * @param {ReturnType<typeof createGame>} state
 * @param {{ ignoreOwnBuildings?: boolean, side?: "player"|"ai" }} [options]
 */
function topologySolidsFor(state, options = {}) {
  const solids = [];
  const ignoreOwn = options.ignoreOwnBuildings === true;
  const ownSide = options.side;
  for (const side of ["player", "ai"]) {
    for (const b of state[side].buildings) {
      if (b.hp <= 0) continue;
      if (ignoreOwn && ownSide && side === ownSide) continue;
      const half = buildingFootprintHalf(state.map, b.footprint) - 4;
      solids.push({ cx: b.x, cy: b.y, hw: half, hh: half });
    }
  }
  for (const side of ["player", "ai"]) {
    const c = side === "player" ? state.map.playerCastle : state.map.aiCastle;
    solids.push({
      cx: c.x + c.w / 2,
      cy: c.y + c.h / 2,
      hw: c.w / 2,
      hh: c.h / 2,
    });
  }
  for (const wall of state.map.baseWalls ?? []) {
    solids.push({
      cx: wall.x + wall.w / 2,
      cy: wall.y + wall.h / 2,
      hw: wall.w / 2,
      hh: wall.h / 2,
    });
  }
  for (const forest of state.map.forests ?? []) {
    solids.push({
      cx: forest.x + forest.w / 2,
      cy: forest.y + forest.h / 2,
      hw: forest.w / 2,
      hh: forest.h / 2,
    });
  }
  return solids;
}

function pointBlockedBySolids(x, y, solids, pad) {
  for (const s of solids) {
    if (
      x > s.cx - s.hw - pad &&
      x < s.cx + s.hw + pad &&
      y > s.cy - s.hh - pad &&
      y < s.cy + s.hh + pad
    ) {
      return true;
    }
  }
  return false;
}

function pointOnLaneBand(map, x, y) {
  const band = map.laneHalf * 0.9;
  for (const lane of [0, 1]) {
    if (Math.abs(y - laneYAt(map, lane, x)) <= band) return true;
  }
  return false;
}

/**
 * Flood free space from both lane bands outward (one pass for many queries).
 * Optional `origin` + `maxRadius` limit the flood to a local neighborhood (spawn).
 * @param {ReturnType<typeof createGame>} state
 * @param {{ ignoreOwnBuildings?: boolean, side?: "player"|"ai", solids?: object[], origin?: { x: number, y: number }, maxRadius?: number }} [options]
 */
function buildLaneReachabilitySet(state, options = {}) {
  const map = state.map;
  const solids = options.solids ?? topologySolidsFor(state, options);
  const pad = PATH_CLEARANCE_PAD;
  const step = Math.max(16, Math.floor(map.cellSize / 4));
  const toGrid = (v) => Math.round(v / step) * step;
  const key = (gx, gy) => `${gx},${gy}`;
  const dirs = [
    [step, 0],
    [-step, 0],
    [0, step],
    [0, -step],
    [step, step],
    [step, -step],
    [-step, step],
    [-step, -step],
  ];
  const origin = options.origin;
  const maxRadius = Number.isFinite(options.maxRadius) ? options.maxRadius : Infinity;
  const inBounds = (nx, ny) => {
    if (nx < pad || ny < pad || nx > map.width - pad || ny > map.height - pad) {
      return false;
    }
    if (!origin || maxRadius === Infinity) return true;
    return Math.hypot(nx - origin.x, ny - origin.y) <= maxRadius;
  };
  /** @type {[number, number][]} */
  const queue = [];
  const seen = new Set();
  const x0 = origin ? Math.max(pad, origin.x - maxRadius) : pad;
  const x1 = origin ? Math.min(map.width - pad, origin.x + maxRadius) : map.width - pad;
  for (const lane of [0, 1]) {
    for (let x = x0; x <= x1; x += step) {
      const px = toGrid(x);
      const py = toGrid(laneYAt(map, lane, px));
      const k = key(px, py);
      if (seen.has(k)) continue;
      if (!inBounds(px, py)) continue;
      if (pointBlockedBySolids(px, py, solids, pad)) continue;
      seen.add(k);
      queue.push([px, py]);
    }
  }
  const maxNodes = origin ? 4_000 : 12_000;
  let nodes = 0;
  let head = 0;
  while (head < queue.length && nodes < maxNodes) {
    const [cx, cy] = queue[head++];
    nodes += 1;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      if (!inBounds(nx, ny)) continue;
      if (pointBlockedBySolids(nx, ny, solids, pad)) continue;
      seen.add(k);
      queue.push([nx, ny]);
    }
  }
  return { seen, step, toGrid, key, solids, pad, exhausted: nodes >= maxNodes };
}

/**
 * True when a ground point can reach a lane corridor through clearance pads
 * (all buildings, castles, walls, forests). Fail-closed on search budget.
 * Prefer passing `reachSet` from {@link buildLaneReachabilitySet} when checking
 * many points (spawn). Single queries use a short point BFS.
 * @param {ReturnType<typeof createGame>} state
 * @param {number} x
 * @param {number} y
 * @param {{ ignoreOwnBuildings?: boolean, side?: "player"|"ai", solids?: object[], reachSet?: ReturnType<typeof buildLaneReachabilitySet> }} [options]
 */
export function isLaneReachable(state, x, y, options = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const map = state.map;
  const solids = options.solids ?? topologySolidsFor(state, options);
  const pad = PATH_CLEARANCE_PAD;
  if (pointBlockedBySolids(x, y, solids, pad)) return false;
  if (pointOnLaneBand(map, x, y)) return true;

  if (options.reachSet) {
    const reach = options.reachSet;
    const gx = reach.toGrid(x);
    const gy = reach.toGrid(y);
    if (reach.seen.has(reach.key(gx, gy))) return true;
    if (!reach.exhausted) return false;
  }

  const step = Math.max(16, Math.floor(map.cellSize / 4));
  const toGrid = (v) => Math.round(v / step) * step;
  const sx = toGrid(x);
  const sy = toGrid(y);
  const key = (gx, gy) => `${gx},${gy}`;
  /** @type {[number, number][]} */
  const queue = [[sx, sy]];
  const seen = new Set([key(sx, sy)]);
  const dirs = [
    [step, 0],
    [-step, 0],
    [0, step],
    [0, -step],
    [step, step],
    [step, -step],
    [-step, step],
    [-step, -step],
  ];
  const maxNodes = 2800;
  let nodes = 0;
  let head = 0;
  while (head < queue.length && nodes < maxNodes) {
    const [cx, cy] = queue[head++];
    nodes += 1;
    if (pointOnLaneBand(map, cx, cy)) return true;
    for (const [dx, dy] of dirs) {
      const nx = cx + dx;
      const ny = cy + dy;
      const k = key(nx, ny);
      if (seen.has(k)) continue;
      if (nx < pad || ny < pad || nx > map.width - pad || ny > map.height - pad) {
        continue;
      }
      if (pointBlockedBySolids(nx, ny, solids, pad)) continue;
      seen.add(k);
      queue.push([nx, ny]);
    }
  }
  return false;
}

/** Own buildings seal the unit from the lane, but ghosting them opens a path. */
function isTrappedInOwnBuildingPocket(state, unit) {
  if (isAirUnit(state, unit)) return false;
  // Only free courtyards — units overlapping a footprint are handled by resolve.
  const solids = topologySolidsFor(state);
  if (pointBlockedBySolids(unit.x, unit.y, solids, PATH_CLEARANCE_PAD)) {
    return false;
  }
  if (isLaneReachable(state, unit.x, unit.y, { solids })) return false;
  return isLaneReachable(state, unit.x, unit.y, {
    ignoreOwnBuildings: true,
    side: unit.side,
  });
}

/** Nearest free lane-band sample (steer target for speed-capped pocket exit). */
function findOwnPocketEjectPoint(state, unit) {
  const solids = topologySolidsFor(state);
  const pad = PATH_CLEARANCE_PAD;
  const step = Math.max(16, Math.floor(state.map.cellSize / 4));
  let best = null;
  let bestDist = Infinity;
  const lanes = [unit.lane === 1 ? 1 : 0, 0, 1];
  for (const lane of lanes) {
    for (let i = -24; i <= 24; i += 1) {
      const px = unit.x + i * step;
      const py = laneYAt(state.map, lane, px);
      if (pointBlockedBySolids(px, py, solids, pad)) continue;
      if (!pointOnLaneBand(state.map, px, py)) continue;
      if (!isLaneReachable(state, px, py)) continue;
      const dist = Math.hypot(px - unit.x, py - unit.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x: px, y: py };
      }
    }
  }
  return best;
}

/**
 * True when a world point has WC3-style clearance vs all ground solids.
 * @param {ReturnType<typeof createGame>} state
 * @param {object} unit
 * @param {number} x
 * @param {number} y
 * @param {number} [pad]
 */
export function pointHasPathClearance(state, unit, x, y, pad = PATH_CLEARANCE_PAD) {
  return !pointBlockedBySolids(x, y, groundSolidsFor(state, unit), pad);
}

/**
 * True when the open segment has clearance against every solid.
 * @param {ReturnType<typeof createGame>} state
 * @param {object} unit
 * @param {number} ax
 * @param {number} ay
 * @param {number} bx
 * @param {number} by
 * @param {number} [pad]
 */
function segmentHasPathClearance(state, unit, ax, ay, bx, by, pad = PATH_CLEARANCE_PAD) {
  for (const solid of groundSolidsFor(state, unit)) {
    if (segmentHitsSolid(ax, ay, bx, by, solid, pad)) return false;
  }
  return true;
}

/** Distance from point to an expanded solid AABB (0 if inside). */
function distToSolidAabb(x, y, solid, pad) {
  const L = solid.cx - solid.hw - pad;
  const R = solid.cx + solid.hw + pad;
  const T = solid.cy - solid.hh - pad;
  const B = solid.cy + solid.hh + pad;
  const dx = x < L ? L - x : x > R ? x - R : 0;
  const dy = y < T ? T - y : y > B ? y - B : 0;
  if (dx === 0 && dy === 0) return 0;
  return Math.hypot(dx, dy);
}

/**
 * True when a waypoint sits in a pinch / squeeze next to some other solid
 * (classic dual-tower gap: corner is "outside" both pads but unusable).
 */
function pointInSolidPinch(state, unit, x, y, exceptSolid, pad = PATH_CLEARANCE_PAD) {
  // Margin > pad: SE/SW rim / dual-tower gap mouths often sit just outside the
  // neighbor pad yet remain an impassable squeeze.
  const near = pad * 3;
  for (const solid of groundSolidsFor(state, unit)) {
    if (solid === exceptSolid) continue;
    // Same identity when solids are rebuilt each call — match by center.
    if (
      exceptSolid &&
      Math.abs(solid.cx - exceptSolid.cx) < 0.5 &&
      Math.abs(solid.cy - exceptSolid.cy) < 0.5
    ) {
      continue;
    }
    if (distToSolidAabb(x, y, solid, pad) < near) return true;
  }
  return false;
}

/**
 * World point just outside a building's footprint on walkable ground.
 * Samples free space (roads included) — not the build-cell grid, so a house
 * beside the road does not spawn trainees into the pocket across the lane.
 */
/**
 * Resolve march lane for the next unit from this building.
 * Equidistant mid buildings alternate 0/1 on every unit; others stay fixed.
 * @param {{ lane?: number|null, laneFlexible?: boolean, spawnLaneFlip?: number }} building
 * @returns {0|1}
 */
export function nextProductionLane(building) {
  if (building?.laneFlexible) {
    const lane = building.spawnLaneFlip === 1 ? 1 : 0;
    building.spawnLaneFlip = 1 - lane;
    return lane;
  }
  return Number.isFinite(building?.lane) ? /** @type {0|1} */ (building.lane) : 0;
}

export function productionSpawnPos(state, building, slot = 0, laneOverride = null) {
  const half = buildingFootprintHalf(state.map, building.footprint);
  const fieldDir = building.side === "player" ? 1 : -1;
  const pad = UNIT_RADIUS + 2;
  const lane =
    laneOverride === 0 || laneOverride === 1
      ? laneOverride
      : Number.isFinite(building.lane)
        ? building.lane
        : 0;
  const laneY = laneYAt(state.map, lane, building.x);
  const solids = spawnBlockingSolids(state);
  const reachSet = buildLaneReachabilitySet(state, {
    solids,
    origin: { x: building.x, y: building.y },
    maxRadius: state.map.cellSize * 14,
  });
  const margin = pad + 4;

  /** @type {{ x: number, y: number, score: number }[]} */
  const candidates = [];
  const consider = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (
      x < margin ||
      y < margin ||
      x > state.map.width - margin ||
      y > state.map.height - margin
    ) {
      return;
    }
    if (pointBlockedBySolids(x, y, solids, pad)) return;
    // Reject sealed courtyards (own-building pockets with no path to a road).
    if (!isLaneReachable(state, x, y, { solids, reachSet })) return;
    const dx = x - building.x;
    const dy = y - building.y;
    const dist = Math.hypot(dx, dy);
    // Prefer the near rim, field-facing side, and the unit's march lane (road).
    const fieldPenalty = dx * fieldDir >= -12 ? 0 : 90;
    const lanePenalty = Math.abs(y - laneY) * 0.45;
    candidates.push({ x, y, score: dist + fieldPenalty + lanePenalty });
  };

  const ringStep = Math.max(20, state.map.cellSize * 0.18);
  for (let ring = 0; ring < 10; ring += 1) {
    const dist = half + pad + 6 + ring * ringStep;
    const spokes = 16;
    for (let k = 0; k < spokes; k += 1) {
      const ang = ((k + (ring % 2) * 0.5) / spokes) * Math.PI * 2;
      consider(building.x + Math.cos(ang) * dist, building.y + Math.sin(ang) * dist);
    }
    // Cardinal / lane-biased samples — road is walkable even without build cells.
    consider(building.x + fieldDir * dist, building.y);
    consider(building.x - fieldDir * dist, building.y);
    consider(building.x, building.y - dist);
    consider(building.x, building.y + dist);
    const toLane = laneY - building.y;
    if (Math.abs(toLane) > 4) {
      const sign = Math.sign(toLane);
      consider(building.x, building.y + sign * dist);
      consider(building.x + fieldDir * dist * 0.7, building.y + sign * dist * 0.7);
      // Point on the lane centerline at field-facing offset when in range.
      if (dist >= Math.abs(toLane)) {
        const remain = Math.sqrt(dist * dist - toLane * toLane);
        consider(building.x + fieldDir * remain, laneY);
        consider(building.x, laneY);
      }
    }
  }

  if (!candidates.length) {
    // Prefer a reachable lane mouth over dumping into a sealed courtyard.
    const laneFallback = {
      x: building.x + fieldDir * (half + pad + 8),
      y: laneY,
    };
    if (isLaneReachable(state, laneFallback.x, laneFallback.y, { solids, reachSet })) {
      return laneFallback;
    }
    return {
      x: building.x + fieldDir * (half + pad + 8),
      y: building.y,
    };
  }

  candidates.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
  /** @type {{ x: number, y: number, score: number }[]} */
  const unique = [];
  for (const c of candidates) {
    if (unique.some((u) => Math.hypot(u.x - c.x, u.y - c.y) < 14)) continue;
    unique.push(c);
    if (unique.length >= 12) break;
  }
  // Spread multi-unit / Call-to-Arms spawns along the shortlist.
  const pick = unique[Math.abs(slot) % Math.min(4, unique.length)];
  return { x: pick.x, y: pick.y };
}

function spawnUnit(state, building, def) {
  const spawnIds = productionSpawnUnitIds(def);
  if (!spawnIds.length) return;

  const visual = { buildingId: def.id, mark: def.hotkey ?? "?", trained: true };
  let trainedAny = false;
  let spawnSlot = 0;
  for (const unitTypeId of spawnIds) {
    const lane = nextProductionLane(building);
    const pos = productionSpawnPos(state, building, spawnSlot++, lane);
    const unit = createUnitAt(
      state,
      unitTypeId,
      building.side,
      lane,
      pos.x,
      pos.y,
      visual,
    );
    if (unit) {
      applyPoweredCreepBonus(state, building, unit);
      trainedAny = true;
    }
  }
  if (!trainedAny) return;

  // Call to Arms keys off the building's catalog spawn id (tooltip unit).
  const spawnedUnitDefinition = state[building.side].unitsById[def.spawnUnitId];
  const shrineAbilities = state[building.side].buildings
    .filter((candidate) => candidate.hp > 0)
    .map((candidate) =>
      (buildingDefinition(state, candidate)?.abilities ?? []).find(
        (ability) => ability.id === "call_to_arms",
      ),
    )
    .filter(Boolean);
  if (
    shrineAbilities.length === 0 ||
    (spawnedUnitDefinition?.isLegendary === true &&
      shrineAbilities.some((ability) => ability.excludesLegendary === true))
  ) {
    return;
  }

  const stackLimit =
    1 + Math.max(0, Number(shrineAbilities[0].maxAdditionalStacks) || 0);
  for (const ability of shrineAbilities.slice(0, stackLimit)) {
    if (state.rng() >= (Number(ability.extraSpawnChance) || 0)) continue;
    for (const unitTypeId of spawnIds) {
      const lane = nextProductionLane(building);
      const pos = productionSpawnPos(state, building, spawnSlot++, lane);
      createUnitAt(
        state,
        unitTypeId,
        building.side,
        lane,
        pos.x,
        pos.y,
        visual,
      );
    }
  }
}

/**
 * Pathing / solid pad radius (walls, forests, buildings). Kept modest so
 * adjacent forest tiles do not form an inescapable padded seam.
 */
export const UNIT_RADIUS = 11;
/**
 * Soft body vs other units — centers stay ≥ 2× this apart.
 * Matches ground icon radius in render.js (`7 * UNIT_SCALE` = 42 wu) so
 * portraits do not heavily overlap while collision still allows.
 */
export const UNIT_SEPARATION_RADIUS = 42;
/** WC3-style clearance: corridors narrower than this are not pathable. */
export const PATH_CLEARANCE_PAD = UNIT_RADIUS + 1;
/** Chase/march stall window before forcing a gate/lane repath. */
const PATH_STALL_TICKS = 18;
const PATH_STALL_MOVE_EPS = 1.25;

function steerSide(id) {
  let h = 0;
  const s = String(id);
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h & 1 ? 1 : -1;
}

/** Spread units across the lane corridor so they do not share one Y pixel. */
export function laneSlotOffset(unit, laneHalf = 30) {
  let h = 0;
  const s = String(unit.id);
  for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) | 0;
  const t = ((h >>> 0) % 1000) / 999;
  const raw = (t - 0.5) * laneHalf * 1.35;
  // Keep bodies inside the walkable gate (road half-width minus unit radius).
  const max = Math.max(4, laneHalf - UNIT_RADIUS - 2);
  return Math.max(-max, Math.min(max, raw));
}

/**
 * Soft flow field: advance toward the enemy castle along the curved lane.
 * Aim at the lane centerline at a look-ahead X so units track road bulge.
 * Slot offsets are not applied here — a forest-side offset can overpower a
 * gentle curve and steer armies into midforest; lateral spread stays via
 * separateUnits. Near base walls, ground units prioritize the gate first.
 */
export function flowSteerGoal(state, unit) {
  const dir = unit.side === "player" ? 1 : -1;
  // Legacy compact map used 70 wu at cellSize 40; scale with CFDE cell width.
  const look = (70 / 40) * state.map.cellSize;
  const laneCenterY = laneYAt(state.map, unit.lane, unit.x);
  const aheadX = unit.x + dir * look;
  const aheadLaneY = laneYAt(state.map, unit.lane, aheadX);
  const stats = unitStats(state, unit);

  if (!stats?.isAir) {
    const castlePull = ownCastleBypassGoal(state, unit);
    if (castlePull) return castlePull;
    const gatePull = wallGateFlowPull(state, unit, laneCenterY, dir);
    if (gatePull) return gatePull;
  }

  return { x: aheadX, y: aheadLaneY };
}

/**
 * Ground units still west/east of their own keep face.
 * Roads clear the keep in Y, so join the lane centerline (including behind the
 * castle) and march forward — do not hug the keep's outer walls. Only eject
 * along the lane-side face when the body is actually overlapping the keep.
 */
export function ownCastleBypassGoal(state, unit) {
  const map = state.map;
  const castle = unit.side === "player" ? map.playerCastle : map.aiCastle;
  const pad = UNIT_RADIUS + 6;
  const laneY = laneYAt(map, unit.lane, unit.x);
  const dir = unit.side === "player" ? 1 : -1;
  const clearX =
    unit.side === "player" ? castle.x + castle.w + pad : castle.x - pad;
  const stillBehind =
    unit.side === "player" ? unit.x < clearX : unit.x > clearX;
  if (!stillBehind) return null;

  const inCastleY =
    unit.y > castle.y - pad && unit.y < castle.y + castle.h + pad;
  const inCastleX =
    unit.x >= castle.x - pad && unit.x <= castle.x + castle.w + pad;
  const look = (70 / 40) * map.cellSize;
  const slotY = laneY + laneSlotOffset(unit, map.laneHalf);

  // Body stuck on the keep — slide out to the lane-side face, then to the road.
  if (inCastleX && inCastleY) {
    const castleMidY = castle.y + castle.h / 2;
    const faceY =
      laneY <= castleMidY ? castle.y - pad : castle.y + castle.h + pad;
    if (Math.abs(unit.y - faceY) > 8) {
      return { x: unit.x, y: faceY };
    }
  }

  // Free space behind/beside the keep: pull onto the road and advance along it.
  return { x: unit.x + dir * look, y: slotY };
}

/** When near a wall that still blocks the path, snap onto the road gate first. */
function wallGateFlowPull(state, unit, laneY, dir) {
  const map = state.map;
  const bands = [];
  for (const wall of map.baseWalls ?? []) {
    if (!bands.some((b) => b.side === wall.side && Math.abs(b.x - wall.x) < 0.5)) {
      bands.push({ side: wall.side, x: wall.x, w: wall.w });
    }
  }
  const gateHalf = map.laneHalf;
  const gateSteerDist = (120 / 40) * map.cellSize;
  const castleX = castleTargetX(map, unit.side);
  for (const band of bands) {
    const left = band.x;
    const right = band.x + band.w;
    const stillBeyond =
      (dir > 0 && castleX > right && unit.x < right + 12) ||
      (dir < 0 && castleX < left && unit.x > left - 12);
    if (!stillBeyond) continue;
    const distToBand =
      dir > 0 ? left - unit.x : unit.x - right;
    // Engage gate steering from ~120 compact-map wu before the wall through the band.
    if (distToBand > gateSteerDist) continue;
    const onGate = Math.abs(unit.y - laneY) <= gateHalf;
    if (!onGate) {
      return { x: unit.x + dir * 4, y: laneY };
    }
  }
  return null;
}

function marchWithFlow(state, unit, stats, dt) {
  const goal = flowSteerGoal(state, unit);
  moveUnitToward(state, unit, stats, goal.x, goal.y, dt);
}

/**
 * Ids of active abilities whose target is "the nearest living ally" (buffs,
 * heals). Casters with only these abilities have nothing to do while alone,
 * so pacing them to a straggling ally keeps that ally reachable instead of
 * letting a faster caster (e.g. Paladin 340 vs Footman 270) permanently
 * outrun the only unit its skill could ever affect — mana/cooldown stay
 * healthy but no valid target is ever in range again.
 */
const ALLY_SUPPORT_ABILITY_IDS =
  /^(blessing|prayer|heal|healing_wave|natures_touch|rejuvenation|heal_spray|replenishment|shaman_buff|frost_armor)$/;

function isAllySupportAbility(ability) {
  return (
    ability?.type === "active" &&
    ALLY_SUPPORT_ABILITY_IDS.test(String(ability.id ?? ""))
  );
}

function hasAllySupportAbility(definition) {
  return (definition?.abilities ?? []).some((ability) =>
    isAllySupportAbility(ability),
  );
}

/** Generous leash — must comfortably exceed any support ability's cast range. */
const ESCORT_LEASH_RANGE = 500;

/**
 * When marching with no attack target, a support caster should not pull
 * ahead of a slower same-side ally trailing behind it — otherwise it can
 * never re-enter that ally's buff/heal range again. Returns stats capped to
 * the slowest lagging ally's speed, or `null` when no escort is needed.
 */
function escortSlowdownStats(state, unit, stats) {
  if (!hasAllySupportAbility(unitStats(state, unit))) return null;
  const dir = unit.side === "player" ? 1 : -1;
  const ownSpeed = Number(stats.moveSpeed) || 0;
  let slowestAllySpeed = null;
  for (const ally of nearbyUnits(state, unit.x, unit.y, ESCORT_LEASH_RANGE)) {
    if (
      ally.id === unit.id ||
      ally.side !== unit.side ||
      ally.hp <= 0 ||
      !sameMotionLayer(state, unit, ally)
    ) {
      continue;
    }
    // Only pace to allies that are behind us on the march toward the enemy castle.
    if ((unit.x - ally.x) * dir <= 0) continue;
    // Compare against the ally's own effective (world-scaled) speed — `stats`
    // here is already the caller's effectiveUnitStats, so units must match.
    const allySpeed = Number(effectiveUnitStats(state, ally).moveSpeed) || 0;
    if (allySpeed <= 0 || allySpeed >= ownSpeed) continue;
    if (slowestAllySpeed == null || allySpeed < slowestAllySpeed) {
      slowestAllySpeed = allySpeed;
    }
  }
  return slowestAllySpeed == null ? null : { ...stats, moveSpeed: slowestAllySpeed };
}

export function isAirUnit(state, unit) {
  // Ensnare / Mass Ensnare: grounded air units become valid melee targets.
  const grounded = unit?.statuses?.grounded;
  if (grounded && (Number(grounded.remaining) || 0) > 0) return false;
  return !!unitStats(state, unit)?.isAir;
}

/** Definition stats with runtime isAir (respects grounded). */
function combatTargetStats(state, unit) {
  const base = unitStats(state, unit);
  if (!base) return base;
  return { ...base, isAir: isAirUnit(state, unit) };
}

/** Air ↔ air and ground ↔ ground only. Air flies over ground units and buildings. */
function sameMotionLayer(state, a, b) {
  return isAirUnit(state, a) === isAirUnit(state, b);
}

/** True when the open segment (ax,ay)→(bx,by) clips an expanded solid AABB. */
function segmentHitsSolid(ax, ay, bx, by, solid, pad) {
  const L = solid.cx - solid.hw - pad;
  const R = solid.cx + solid.hw + pad;
  const T = solid.cy - solid.hh - pad;
  const B = solid.cy + solid.hh + pad;
  const inside = (x, y) => x > L && x < R && y > T && y < B;
  if (inside(ax, ay) || inside(bx, by)) return true;
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
    return true;
  };
  return (
    clip(-dx, ax - L) &&
    clip(dx, R - ax) &&
    clip(-dy, ay - T) &&
    clip(dy, B - ay) &&
    t0 < t1
  );
}

/**
 * Corner / gate waypoint around a solid that blocks the straight chase line.
 * Prefers the unit's lane face for keeps; walls redirect to the road gate.
 * Corners without WC3-style clearance (pinch between solids) are rejected.
 */
function bypassWaypointForSolid(state, unit, solid, goalX, goalY) {
  const pad = UNIT_RADIUS + 8;
  const bevel = 28;
  const L = solid.cx - solid.hw - pad;
  const R = solid.cx + solid.hw + pad;
  const T = solid.cy - solid.hh - pad;
  const B = solid.cy + solid.hh + pad;
  const laneY = laneYAt(state.map, unit.lane, unit.x);

  if (solid.isWall) {
    if (Math.abs(unit.y - laneY) > state.map.laneHalf * 0.85) {
      const mouthX = unit.x <= solid.cx ? L : R;
      return { x: mouthX, y: laneY };
    }
  }

  const solidKey = `${solid.cx.toFixed(0)},${solid.cy.toFixed(0)}`;

  // Beveled outer corners first (clear of both faces), then face slides / lane.
  // Same-Y slides along a face often clip the pad and force the long wrong way.
  const candidates = [
    { x: L - bevel, y: T - bevel },
    { x: R + bevel, y: T - bevel },
    { x: L - bevel, y: B + bevel },
    { x: R + bevel, y: B + bevel },
    { x: unit.x, y: T - bevel },
    { x: unit.x, y: B + bevel },
    { x: L - bevel, y: unit.y },
    { x: R + bevel, y: unit.y },
    { x: L - bevel, y: laneY },
    { x: R + bevel, y: laneY },
    { x: L, y: T },
    { x: R, y: T },
    { x: L, y: B },
    { x: R, y: B },
  ];
  const preferTop = laneY < solid.cy;
  const curGoalDist = Math.hypot(goalX - unit.x, goalY - unit.y);
  let best = null;
  let bestScore = Infinity;
  for (const corner of candidates) {
    const hop = Math.hypot(corner.x - unit.x, corner.y - unit.y);
    // Already standing on this slide — pick the next corner toward the goal.
    if (hop < UNIT_RADIUS * 2) continue;
    // Inflated obstacles: skip points inside another solid's pad (pinch).
    if (!pointHasPathClearance(state, unit, corner.x, corner.y, PATH_CLEARANCE_PAD)) {
      continue;
    }
    // Also reject "outside but squeezed" corners between two solids.
    if (pointInSolidPinch(state, unit, corner.x, corner.y, solid, PATH_CLEARANCE_PAD)) {
      continue;
    }
    // Reachable without clipping any solid (including this one).
    if (
      !segmentHasPathClearance(
        state,
        unit,
        unit.x,
        unit.y,
        corner.x,
        corner.y,
        PATH_CLEARANCE_PAD,
      )
    ) {
      continue;
    }
    const viaGoal = Math.hypot(goalX - corner.x, goalY - corner.y);
    let score = hop + viaGoal;
    // Prefer true outer / beveled exits over rim corners.
    if (Math.abs(corner.x - solid.cx) > solid.hw + pad + 8) score -= 100;
    if (Math.abs(corner.y - solid.cy) > solid.hh + pad + 8) score -= 80;
    // Demand progress toward the chase goal so side-slides don't become sticky.
    if (viaGoal >= curGoalDist - 8) score += 220;
    // Soft bias toward the lane-facing keep face, but not if the goal is
    // clearly on the opposite vertical side (chase around the short way).
    if (solid.isCastle || solid.isForest) {
      if (preferTop && corner.y > solid.cy) score += 64;
      if (!preferTop && corner.y < solid.cy) score += 64;
    }
    // Strong wrong-side penalties — weak ones let SE units skate south forever.
    // (Do not hard-reject all regressions: dual-tower pinches need a side hop.)
    const wrongY =
      (goalY < solid.cy && corner.y > solid.cy) ||
      (goalY > solid.cy && corner.y < solid.cy);
    const wrongX =
      (goalX < solid.cx && corner.x > solid.cx) ||
      (goalX > solid.cx && corner.x < solid.cx);
    if (wrongY) score += 320;
    if (wrongX) score += 320;
    if (wrongX && wrongY) score += 200;
    if (score < bestScore) {
      bestScore = score;
      best = corner;
    }
  }
  if (best) {
    // Commit only beveled exits — face slides must be free to retarget (pinches).
    const beveled =
      (best.x <= L - 8 || best.x >= R + 8) &&
      (best.y <= T - 8 || best.y >= B + 8);
    if (beveled) {
      unit.pathBypass = { key: solidKey, x: best.x, y: best.y, ttl: 28 };
    }
    return best;
  }

  // No clear corner — pull onto the lane / gate band (WC3: go around, don't squeeze).
  const march = unit.side === "player" ? 1 : -1;
  const along = solid.cx + march * (solid.hw + pad + 8);
  if (pointHasPathClearance(state, unit, along, laneY)) {
    return { x: along, y: laneY };
  }
  const sideX = unit.x < solid.cx ? L - bevel : R + bevel;
  const sideY = goalY < solid.cy ? T - bevel : B + bevel;
  if (pointHasPathClearance(state, unit, sideX, sideY)) {
    unit.pathBypass = { key: solidKey, x: sideX, y: sideY, ttl: 28 };
    return { x: sideX, y: sideY };
  }
  if (pointHasPathClearance(state, unit, sideX, unit.y)) {
    return { x: sideX, y: unit.y };
  }
  if (pointHasPathClearance(state, unit, sideX, laneY)) {
    return { x: sideX, y: laneY };
  }
  return { x: sideX, y: laneY };
}

/**
 * Detour chase/march goals around keeps, forests, and wall slabs that the
 * straight line would ram into (opposite sides of a castle, mid-wall, etc.).
 */
export function routeGoalAroundSolids(state, unit, goalX, goalY) {
  let gx = goalX;
  let gy = goalY;
  const pad = UNIT_RADIUS + 6;
  const solids = groundSolidsFor(state, unit);
  const directBlocked = () => {
    for (const solid of solids) {
      if (
        solid.isWall &&
        Math.abs(unit.y - laneYAt(state.map, unit.lane, unit.x)) <=
          state.map.laneHalf
      ) {
        continue;
      }
      if (segmentHitsSolid(unit.x, unit.y, goalX, goalY, solid, pad)) return true;
    }
    return false;
  };

  // Stick to one bypass waypoint across blocker swaps (dual-tower thrash).
  const commit = unit.pathBypass;
  if (
    commit &&
    (commit.ttl ?? 0) > 0 &&
    Number.isFinite(commit.x) &&
    Number.isFinite(commit.y) &&
    directBlocked()
  ) {
    commit.ttl -= 1;
    const hop = Math.hypot(commit.x - unit.x, commit.y - unit.y);
    if (commit.prevHop != null && hop > commit.prevHop + 10) {
      unit.pathBypass = null;
    } else if (hop >= UNIT_RADIUS * 1.5) {
      commit.prevHop = hop;
      return { x: commit.x, y: commit.y };
    }
  }

  for (let iter = 0; iter < 4; iter += 1) {
    let blocker = null;
    let blockerDist = Infinity;
    for (const solid of solids) {
      // Gate band crossings are handled by routeGoalThroughGates; still detour
      // when the line clips a wall slab off the road (mid-pocket wall, etc.).
      if (
        solid.isWall &&
        Math.abs(unit.y - laneYAt(state.map, unit.lane, unit.x)) <=
          state.map.laneHalf
      ) {
        continue;
      }
      if (!segmentHitsSolid(unit.x, unit.y, gx, gy, solid, pad)) continue;
      const d = Math.hypot(solid.cx - unit.x, solid.cy - unit.y);
      if (d < blockerDist) {
        blockerDist = d;
        blocker = solid;
      }
    }
    if (!blocker) break;
    const waypoint = bypassWaypointForSolid(state, unit, blocker, gx, gy);
    if (!waypoint) break;
    if (
      Math.hypot(waypoint.x - gx, waypoint.y - gy) < 4 &&
      Math.hypot(waypoint.x - unit.x, waypoint.y - unit.y) < 4
    ) {
      break;
    }
    gx = waypoint.x;
    gy = waypoint.y;
  }
  return { x: gx, y: gy };
}

/**
 * Ground units must cross base walls only through lane-corridor gates.
 * Redirect the goal to the nearest gate mouth, then through the opening.
 */
export function routeGoalThroughGates(state, unit, goalX, goalY) {
  const map = state.map;
  const walls = map.baseWalls ?? [];
  if (!walls.length) return { x: goalX, y: goalY };

  // Aim at the lane center while threading the gate — slot offsets jam the lips.
  const gateY = laneYAt(map, unit.lane, unit.x);
  const gateHalf = map.laneHalf;

  // Unique wall bands (one x-span per side).
  const bands = [];
  for (const wall of walls) {
    const existing = bands.find(
      (band) => band.side === wall.side && Math.abs(band.x - wall.x) < 0.5,
    );
    if (!existing) {
      bands.push({ side: wall.side, x: wall.x, w: wall.w });
    }
  }

  for (const band of bands) {
    const left = band.x;
    const right = band.x + band.w;
    const unitLeft = unit.x < left;
    const unitRight = unit.x > right;
    const unitInside = !unitLeft && !unitRight;
    const goalLeft = goalX < left;
    const goalRight = goalX > right;
    const mustCross =
      unitInside ||
      (unitLeft && (goalRight || goalX >= left)) ||
      (unitRight && (goalLeft || goalX <= right));
    if (!mustCross) continue;

    const onGate = Math.abs(unit.y - gateY) <= gateHalf;
    if (!onGate) {
      // Walk to the gate mouth on the unit's current side of the wall.
      const mouthX = unitRight ? right + 22 : left - 22;
      return { x: unitInside ? unit.x : mouthX, y: gateY };
    }

    // On the road — push through the opening toward the goal side.
    if (unitInside || (unitLeft && !goalLeft) || (unitRight && !goalRight)) {
      const throughX = goalX >= (left + right) / 2 ? right + 28 : left - 28;
      const past =
        (unitLeft && unit.x > right + 8) || (unitRight && unit.x < left - 8);
      if (!past) return { x: throughX, y: gateY };
    }
  }

  return { x: goalX, y: goalY };
}

/** Standing, jammed, or failed-nav bodies that hard-block local A*. */
function isPathBodyObstacle(state, u) {
  if (isSeparationLocked(state, u)) return true;
  if ((u.pathStall ?? 0) >= NAV_JAM_STALL_TICKS) return true;
  if ((u.navPath?.failWait ?? 0) > 0) return true;
  if ((u.navIdleTicks ?? 0) >= NAV_JAM_IDLE_TICKS) return true;
  return false;
}

/**
 * Once per tick: solids + hard/soft body lists + spatial indexes.
 * Avoids O(units²) rebuilds when dozens of skeletons repath together.
 */
function ensureNavObstacleCache(state) {
  if (state._navCacheTick === state.tickIndex) return state._navCache;
  const hard = [];
  const soft = [];
  for (const u of state.units) {
    if (u.hp <= 0) continue;
    if (isAirUnit(state, u)) {
      soft.push({ x: u.x, y: u.y, id: u.id, air: true });
      continue;
    }
    const body = { x: u.x, y: u.y, id: u.id, air: false };
    if (isPathBodyObstacle(state, u)) hard.push(body);
    else soft.push(body);
  }
  const step = Math.max(16, Math.floor(state.map.cellSize / 4));
  const indexCell = Math.max(step, UNIT_SEPARATION_RADIUS * 2);
  const softGround = soft.filter((b) => !b.air);
  const allyPlayer = [];
  const allyAi = [];
  const sideOf = (id) => indexedUnit(state, id)?.side;
  for (const b of hard) {
    const side = sideOf(b.id);
    if (side === "player") allyPlayer.push(b);
    else if (side === "ai") allyAi.push(b);
  }
  for (const b of softGround) {
    const side = sideOf(b.id);
    if (side === "player") allyPlayer.push(b);
    else if (side === "ai") allyAi.push(b);
  }
  const cache = {
    solidsPlayer: groundSolidsFor(state, { side: "player", id: "_nav" }),
    solidsAi: groundSolidsFor(state, { side: "ai", id: "_nav" }),
    hard,
    softGround,
    hardIndex: buildBodyIndex(hard, indexCell),
    softIndex: buildBodyIndex(softGround, indexCell),
    allyPlayer,
    allyAi,
    // hard ∪ allies for unit-chase LOS / A* (enemy movers stay soft-only)
    chaseStandingPlayer: (() => {
      const seen = new Set(hard.map((b) => String(b.id)));
      const list = hard.slice();
      for (const b of allyPlayer) {
        if (seen.has(String(b.id))) continue;
        list.push(b);
        seen.add(String(b.id));
      }
      return list;
    })(),
    chaseStandingAi: (() => {
      const seen = new Set(hard.map((b) => String(b.id)));
      const list = hard.slice();
      for (const b of allyAi) {
        if (seen.has(String(b.id))) continue;
        list.push(b);
        seen.add(String(b.id));
      }
      return list;
    })(),
    searchesLeft: NAV_SEARCHES_PER_TICK,
  };
  cache.chaseStandingPlayerIndex = buildBodyIndex(
    cache.chaseStandingPlayer,
    indexCell,
  );
  cache.chaseStandingAiIndex = buildBodyIndex(cache.chaseStandingAi, indexCell);
  state._navCache = cache;
  state._navCacheTick = state.tickIndex;
  return cache;
}

function navSolidsFor(state, unit) {
  const cache = ensureNavObstacleCache(state);
  return unit.side === "ai" ? cache.solidsAi : cache.solidsPlayer;
}

function chaseIgnoreStandingIds(unit) {
  const ignore = new Set([String(unit.id)]);
  if (unit.target?.type === "unit" && unit.target.id != null) {
    ignore.add(String(unit.target.id));
  }
  return ignore;
}

/** Standing set for chase A* / LOS: hard world bodies + all allies when hunting a unit. */
function chaseStandingBodies(state, unit) {
  const cache = ensureNavObstacleCache(state);
  if (unit.target?.type !== "unit") {
    return { standing: cache.hard, bodyIndex: cache.hardIndex };
  }
  if (unit.side === "ai") {
    return {
      standing: cache.chaseStandingAi,
      bodyIndex: cache.chaseStandingAiIndex,
    };
  }
  return {
    standing: cache.chaseStandingPlayer,
    bodyIndex: cache.chaseStandingPlayerIndex,
  };
}

function chaseLineBlocked(state, unit, goalX, goalY) {
  const { standing, bodyIndex } = chaseStandingBodies(state, unit);
  return segmentBlocked(unit.x, unit.y, goalX, goalY, {
    solids: navSolidsFor(state, unit),
    pad: PATH_CLEARANCE_PAD,
    standing,
    // Slight pad so flanks clear icon rims, not just body centers.
    standingRadius: UNIT_SEPARATION_RADIUS * 1.08,
    ignoreStandingIds: chaseIgnoreStandingIds(unit),
    bodyIndex,
  });
}

function freshNavRepathIn(unitId) {
  // Desync crowd repaths: 0.55s … 1.05s around the nominal interval.
  return NAV_REPATH_INTERVAL * (0.7 + navRepathJitter(unitId) * 0.6);
}

/** Higher = spend A* budget earlier this tick (stalled / orbiting chasers). */
function navUrgency(unit) {
  let u = 0;
  if (unit.navPath?.orbit) u += 100;
  if ((unit.navOrbitTries ?? 0) > 0) u += 50;
  u += Math.min(40, unit.pathStall ?? 0) * 2;
  u += Math.min(40, unit.navIdleTicks ?? 0) * 2;
  if (unit.pathPhase === "chase") u += 5;
  return u;
}

function compareNavUrgency(a, b) {
  const d = navUrgency(b) - navUrgency(a);
  if (d !== 0) return d;
  // Stable vs push order so same-tick acquisition (mover then hunter) is preserved.
  return (a._navOrder ?? 0) - (b._navOrder ?? 0);
}

/** Lateral orbit waypoint so failed A* keeps circling instead of freezing. */
function makeOrbitWaypoint(unit, goalX, goalY) {
  const dx = goalX - unit.x;
  const dy = goalY - unit.y;
  const len = Math.hypot(dx, dy) || 1;
  const side = navRepathJitter(unit.id) < 0.5 ? 1 : -1;
  const px = -dy / len;
  const py = dx / len;
  const dist = UNIT_SEPARATION_RADIUS * (2.2 + navRepathJitter(unit.id) * 1.2);
  return {
    x: unit.x + px * side * dist + (dx / len) * dist * 0.35,
    y: unit.y + py * side * dist + (dy / len) * dist * 0.35,
  };
}

/**
 * Maintain / refresh local A* navPath for blocked chase. Mutates unit.
 * @returns {{ steerX: number, steerY: number } | null} waypoint to follow, or null
 */
function updateChaseNavPath(state, unit, goalX, goalY, dt) {
  const goalKey = `${goalX.toFixed(0)},${goalY.toFixed(0)}`;
  const cache = ensureNavObstacleCache(state);
  const ignore = chaseIgnoreStandingIds(unit);
  const unitChase = unit.target?.type === "unit";

  const runSearch = () => {
    // Per-tick budget only while the main movement pass is running.
    if (state._navBudgetActive) {
      if ((cache.searchesLeft ?? 0) <= 0) return false;
      cache.searchesLeft -= 1;
    }
    const { standing, bodyIndex } = chaseStandingBodies(state, unit);
    // Unit chase: allies are hard obstacles (with pad). Remaining soft bodies
    // are mostly enemy movers — keep a light density nudge only.
    const densityBodies = unitChase
      ? cache.softGround.filter((b) => {
          const u = indexedUnit(state, b.id);
          return u && u.side !== unit.side;
        })
      : cache.softGround;
    const found = findLocalPath({
      startX: unit.x,
      startY: unit.y,
      goalX,
      goalY,
      mapWidth: state.map.width,
      mapHeight: state.map.height,
      cellSize: state.map.cellSize,
      solids: navSolidsFor(state, unit),
      pad: PATH_CLEARANCE_PAD,
      standing,
      standingRadius: unitChase
        ? UNIT_SEPARATION_RADIUS * 1.08
        : UNIT_SEPARATION_RADIUS,
      ignoreStandingIds: ignore,
      bodyIndex,
      densityBodies,
      densityRadius: unitChase
        ? UNIT_SEPARATION_RADIUS * NAV_CROWD_DENSITY_RADIUS_MULT
        : UNIT_SEPARATION_RADIUS * 1.15,
      densityCost: unitChase ? NAV_CROWD_DENSITY_COST : NAV_DENSITY_COST,
    });
    if (found?.points?.length) {
      unit.navOrbitTries = 0;
      unit.navPath = {
        points: found.points,
        goalKey,
        nextIndex: 0,
        repathIn: freshNavRepathIn(unit.id),
        failWait: 0,
        orbit: false,
      };
      return true;
    }
    return false;
  };

  const steerFromNav = () => {
    const nav = unit.navPath;
    if (!nav?.points?.length) return null;
    const steer = navPathSteerPoint(nav, unit.x, unit.y, UNIT_RADIUS * 2);
    if (!steer) {
      unit.navPath = null;
      return null;
    }
    return { steerX: steer.x, steerY: steer.y };
  };

  const blacklistAndClear = () => {
    const tid = unit.target?.type === "unit" ? unit.target.id : null;
    if (tid != null) {
      if (!unit.targetBlacklist) unit.targetBlacklist = {};
      unit.targetBlacklist[String(tid)] = NAV_BLACKLIST_TTL;
      unit.target = null;
      unit.pathPhase = "march";
      clearUnitEngagement(unit);
    }
    // Never drop a castle/building focus just because local A* timed out —
    // gate/flow steering still applies.
    unit.navPath = null;
    unit.navOrbitTries = 0;
  };

  const commitOrbit = () => {
    const orbit = makeOrbitWaypoint(unit, goalX, goalY);
    unit.navPath = {
      points: [orbit, { x: goalX, y: goalY }],
      goalKey,
      nextIndex: 0,
      repathIn: freshNavRepathIn(unit.id) * 0.5,
      failWait: 0,
      orbit: true,
    };
    return steerFromNav();
  };

  if (!chaseLineBlocked(state, unit, goalX, goalY)) {
    unit.navPath = null;
    unit.navOrbitTries = 0;
    return null;
  }

  let nav = unit.navPath;

  // Waiting after a full-radius search failure (sealed pocket, post-orbit).
  if (nav && nav.goalKey === goalKey && (nav.failWait ?? 0) > 0) {
    nav.failWait -= dt;
    if (runSearch()) return steerFromNav();
    if (nav.failWait <= 0) {
      blacklistAndClear();
      return null;
    }
    return null;
  }

  const edgeBlocked = () => {
    const n = unit.navPath;
    if (!n?.points?.length) return true;
    const next = n.points[n.nextIndex];
    if (!next) return true;
    const { standing, bodyIndex } = chaseStandingBodies(state, unit);
    return segmentBlocked(unit.x, unit.y, next.x, next.y, {
      solids: navSolidsFor(state, unit),
      pad: PATH_CLEARANCE_PAD,
      standing,
      standingRadius: unitChase
        ? UNIT_SEPARATION_RADIUS * 1.08
        : UNIT_SEPARATION_RADIUS,
      ignoreStandingIds: ignore,
      bodyIndex,
    });
  };

  const needRepath =
    !nav ||
    nav.goalKey !== goalKey ||
    !nav.points?.length ||
    (nav.repathIn ?? 0) <= 0 ||
    edgeBlocked();

  if (!needRepath) {
    nav.repathIn = (nav.repathIn ?? NAV_REPATH_INTERVAL) - dt;
    return steerFromNav();
  }

  if (runSearch()) return steerFromNav();

  // Budget exhausted: keep prior path if still usable; else defer.
  if (state._navBudgetActive && (cache.searchesLeft ?? 0) <= 0) {
    if (nav?.points?.length && nav.goalKey === goalKey && !edgeBlocked()) {
      nav.repathIn = 0.05 + navRepathJitter(unit.id) * 0.1;
      return steerFromNav();
    }
    unit.navPath = {
      points: nav?.points ?? [],
      goalKey,
      nextIndex: nav?.nextIndex ?? 0,
      repathIn: 0.05,
      failWait: 0,
      orbit: nav?.orbit ?? false,
    };
    return steerFromNav();
  }

  // Unit chase: orbit around the crowd before blacklisting the target.
  if (unitChase) {
    unit.navOrbitTries = (unit.navOrbitTries ?? 0) + 1;
    if (unit.navOrbitTries <= NAV_ORBIT_MAX_TRIES) {
      return commitOrbit();
    }
  }

  unit.navPath = {
    points: [],
    goalKey,
    nextIndex: 0,
    repathIn: 0,
    failWait: NAV_FAIL_WAIT,
    orbit: false,
  };
  return null;
}

/**
 * Move toward a goal with local sidestep when another unit blocks the way.
 * Avoidance is layer-aware (air ignores ground and vice versa).
 */
export function moveUnitToward(state, unit, stats, goalX, goalY, dt) {
  let skipSolidDetour = false;
  let usingNavPath = false;
  if (!stats.isAir) {
    // Own-building courtyard: steer toward the lane mouth (no teleport).
    // Skip while already on a road band — armies marching there never need this.
    if (!pointOnLaneBand(state.map, unit.x, unit.y)) {
      const pocketCd = unit.pocketEjectCd ?? 0;
      if (pocketCd <= 0) {
        unit.pocketEjectCd = 8;
        unit._pocketTrapped = isTrappedInOwnBuildingPocket(state, unit);
      } else {
        unit.pocketEjectCd = pocketCd - 1;
      }
      if (unit._pocketTrapped) {
        const eject = findOwnPocketEjectPoint(state, unit);
        if (eject) {
          goalX = eject.x;
          goalY = eject.y;
          unit.pathStall = 0;
          skipSolidDetour = true;
        }
      }
    } else {
      unit._pocketTrapped = false;
    }
    // Stall recovery: slide laterally to clear space, don't re-enter the pinch.
    if ((unit.pathStall ?? 0) >= PATH_STALL_TICKS) {
      const laneY = laneYAt(state.map, unit.lane, unit.x);
      const march = unit.side === "player" ? 1 : -1;
      const cs = state.map.cellSize;
      const escapes = [
        { x: unit.x - cs * 2, y: unit.y },
        { x: unit.x + cs * 2, y: unit.y },
        { x: unit.x - cs * 2, y: laneY },
        { x: unit.x + cs * 2, y: laneY },
        { x: unit.x + march * cs * 1.5, y: laneY },
      ];
      const escape =
        escapes.find((p) =>
          pointHasPathClearance(state, unit, p.x, p.y, PATH_CLEARANCE_PAD),
        ) ?? escapes[escapes.length - 1];
      goalX = escape.x;
      goalY = escape.y;
      unit.pathStall = 0;
      skipSolidDetour = true;
    }
    // Chase A* must see the real focus point. Keep/gate shortcuts would
    // otherwise "clear" the line past a jammed crowd and skip nav entirely.
    const useNav =
      !skipSolidDetour &&
      unit.target &&
      (unit.pathPhase === "chase" || unit.pathPhase === "attack");
    const navGoalX = goalX;
    const navGoalY = goalY;
    if (useNav) {
      const steered = updateChaseNavPath(state, unit, navGoalX, navGoalY, dt);
      if (steered) {
        goalX = steered.steerX;
        goalY = steered.steerY;
        usingNavPath = true;
        skipSolidDetour = true;
        unit.pathBypass = null;
      } else if (unit.navPath && (unit.navPath.failWait ?? 0) > 0) {
        // Sealed unit-pocket: hold. Structure/castle chase must keep marching
        // through gates — freezing here made armies stutter backward when many
        // units failed A* on the same tick.
        if (unit.target?.type === "unit") {
          state.unitIndex?.update(unit);
          return;
        }
        unit.navPath = null;
      }
    }
    if (!usingNavPath) {
      const around = ownCastleBypassGoal(state, unit);
      if (around) {
        const castle =
          unit.side === "player" ? state.map.playerCastle : state.map.aiCastle;
        const clearX =
          unit.side === "player"
            ? castle.x + castle.w + UNIT_RADIUS
            : castle.x - UNIT_RADIUS;
        const goalPastKeep =
          unit.side === "player" ? goalX >= clearX : goalX <= clearX;
        const pad = UNIT_RADIUS + 6;
        const keepSolid = {
          cx: castle.x + castle.w / 2,
          cy: castle.y + castle.h / 2,
          hw: castle.w / 2,
          hh: castle.h / 2,
        };
        const chaseHitsKeep = segmentHitsSolid(
          unit.x,
          unit.y,
          goalX,
          goalY,
          keepSolid,
          pad,
        );
        if (goalPastKeep || chaseHitsKeep) {
          goalX = around.x;
          goalY = around.y;
        }
      }
      const gated = routeGoalThroughGates(state, unit, goalX, goalY);
      goalX = gated.x;
      goalY = gated.y;
    }
    if (!skipSolidDetour) {
      const detoured = routeGoalAroundSolids(state, unit, goalX, goalY);
      goalX = detoured.x;
      goalY = detoured.y;
    }
  }
  // Body ahead: commit a side/forward waypoint so rear ranks slip past instead
  // of grinding into the spine (same pathBypass slot as solid detours).
  // Skip when following an A* nav path — that already chose the flank.
  // Only when nearly overlapping — light bumps must not snap a far flank goal.
  if (!stats.isAir && !usingNavPath) {
    const bodyLook = UNIT_SEPARATION_RADIUS * 2.25;
    let bodyBlock = null;
    let bestAhead = -Infinity;
    const chaseX = goalX;
    const chaseY = goalY;
    const gdx = chaseX - unit.x;
    const gdy = chaseY - unit.y;
    const gLen = Math.hypot(gdx, gdy) || 1;
    const gvx = gdx / gLen;
    const gvy = gdy / gLen;
    for (const other of nearbyUnits(state, unit.x, unit.y, bodyLook)) {
      if (other.id === unit.id || other.hp <= 0) continue;
      if (!sameMotionLayer(state, unit, other)) continue;
      // March: soft sidestep / escort only. Chase: bypass fellow marchers too
      // so rear ranks skirt ally backs instead of twitching into them.
      if (
        other.side === unit.side &&
        !isSeparationLocked(state, other) &&
        unit.pathPhase !== "chase"
      ) {
        continue;
      }
      const ox = other.x - unit.x;
      const oy = other.y - unit.y;
      const od = Math.hypot(ox, oy);
      if (od > bodyLook || od < 0.05) continue;
      // Require real contact / deep overlap before committing a bypass hop.
      if (od > UNIT_SEPARATION_RADIUS * 2.05) continue;
      const ahead = ox * gvx + oy * gvy;
      if (ahead < UNIT_RADIUS * 0.2) continue;
      const sideDist = Math.abs(ox * -gvy + oy * gvx);
      if (sideDist > UNIT_SEPARATION_RADIUS * 1.15) continue;
      // Front-most body in the chase cone (anchored fighters win ties).
      const rank = ahead + (isSeparationLocked(state, other) ? 8 : 0);
      if (rank > bestAhead) {
        bestAhead = rank;
        bodyBlock = other;
      }
    }
    if (bodyBlock) {
      const commit = unit.pathBypass;
      const bodyKey = `u:${bodyBlock.id}`;
      const hopTo = (c) => Math.hypot(c.x - unit.x, c.y - unit.y);
      if (
        commit &&
        commit.key === bodyKey &&
        (commit.ttl ?? 0) > 0 &&
        hopTo(commit) >= UNIT_RADIUS * 1.5
      ) {
        commit.ttl -= 1;
        if (commit.prevHop != null && hopTo(commit) > commit.prevHop + 8) {
          // Not closing — drop and pick a fresh side (mirror).
          unit.pathBypass = null;
        } else {
          commit.prevHop = hopTo(commit);
          goalX = commit.x;
          goalY = commit.y;
        }
      }
      if (!unit.pathBypass || unit.pathBypass.key !== bodyKey) {
        const wp = bypassWaypointForUnit(state, unit, bodyBlock, chaseX, chaseY);
        if (wp) {
          unit.pathBypass = {
            key: bodyKey,
            x: wp.x,
            y: wp.y,
            ttl: 26,
            prevHop: hopTo(wp),
          };
          goalX = wp.x;
          goalY = wp.y;
        }
      }
    }
  }

  let dx = goalX - unit.x;
  let dy = goalY - unit.y;
  let dist = Math.hypot(dx, dy);
  if (dist < 0.5) return;
  let vx = dx / dist;
  let vy = dy / dist;

  const look = UNIT_RADIUS * 3.2;
  let block = null;
  let blockDist = Infinity;
  let blockIsSolid = false;
  for (const other of nearbyUnits(state, unit.x, unit.y, look)) {
    if (other.id === unit.id || other.hp <= 0) continue;
    if (!sameMotionLayer(state, unit, other)) continue;
    const ox = other.x - unit.x;
    const oy = other.y - unit.y;
    const od = Math.hypot(ox, oy);
    if (od > look || od < 0.05) continue;
    const ahead = ox * vx + oy * vy;
    if (ahead < UNIT_RADIUS * 0.25) continue;
    const sideDist = Math.abs(ox * -vy + oy * vx);
    if (sideDist > UNIT_RADIUS * 1.8) continue;
    if (od < blockDist) {
      blockDist = od;
      block = other;
      blockIsSolid = false;
    }
  }

  // Ground units sidestep buildings / castles only when we do not already have
  // a solid-detour waypoint — stacking sidestep on bypass causes corner chatter.
  if (!stats.isAir && !unit.pathBypass) {
    for (const solid of groundSolidsFor(state, unit)) {
      // Walls: gate routing. Forests: resolveUnitOutOfSolids only — "sidestepping"
      // a long midforest strip pushes lane-0 units south (into the trees) and
      // lane-1 units north for the same reason.
      if (solid.isWall || solid.isForest) continue;
      const ox = solid.cx - unit.x;
      const oy = solid.cy - unit.y;
      const od = Math.hypot(ox, oy);
      const blockR = Math.max(solid.hw, solid.hh) + UNIT_RADIUS;
      if (od > look + blockR || od < 0.05) continue;
      const ahead = ox * vx + oy * vy;
      if (ahead < 0) continue;
      if (od < blockDist) {
        blockDist = od;
        block = solid;
        blockIsSolid = true;
      }
    }
  }

  // Local A* already chose the corridor — do not layer spine sidestep on top.
  if (block && !usingNavPath) {
    const blockY = blockIsSolid ? block.cy : block.y;
    const blockX = blockIsSolid ? block.cx : block.x;
    let side;
    const hardBody =
      !blockIsSolid &&
      (isSeparationLocked(state, block) || block.side !== unit.side);
    if (blockIsSolid && blockX != null && blockY != null) {
      // Slide on the outside of the AABB: pick the perpendicular that increases
      // separation from the solid center (goal/lane signs used to push INTO the
      // face, causing corner chatter).
      const awayX = unit.x - blockX;
      const awayY = unit.y - blockY;
      const awayDot = -vy * awayX + vx * awayY;
      side = awayDot >= 0 ? 1 : -1;
    } else if (hardBody && blockX != null && blockY != null) {
      // Anchored/enemy: open away from the body, and away from nearby buildings.
      const awayX = unit.x - blockX;
      const awayY = unit.y - blockY;
      const awayDot = -vy * awayX + vx * awayY;
      side = awayDot >= 0 ? 1 : -1;
      const probeDist = (s) => {
        const nx = unit.x + (-vy * s) * look;
        const ny = unit.y + (vx * s) * look;
        let nearest = Infinity;
        for (const solid of groundSolidsFor(state, unit)) {
          if (solid.isWall || solid.isForest) continue;
          nearest = Math.min(nearest, distToSolidAabb(nx, ny, solid, 0));
        }
        return nearest;
      };
      if (probeDist(side) + 12 < probeDist(-side)) side = -side;
    } else if (blockY != null) {
      const laneY = laneYAt(state.map, unit.lane, unit.x);
      side = laneY < blockY ? -1 : 1;
    } else {
      side = steerSide(unit.id);
    }
    // Anchored/enemy bodies: almost pure lateral. Fellow marchers keep column
    // forward so support casters do not skate past their escort.
    const fwd = blockIsSolid ? 0.55 : hardBody ? 0.14 : 0.28;
    const sideW = 1 - fwd;
    const probe = (s) => {
      const px = -vy * s;
      const py = vx * s;
      const nx = unit.x + (vx * fwd + px * sideW) * look;
      const ny = unit.y + (vy * fwd + py * sideW) * look;
      if (!stats.isAir && !pointHasPathClearance(state, unit, nx, ny, PATH_CLEARANCE_PAD)) {
        return false;
      }
      return !unitOverlapsOthersAt(state, unit, nx, ny);
    };
    if (!probe(side) && probe(-side)) side = -side;
    else if (!probe(side) && !probe(-side)) {
      // Both laterals blocked. If we already committed a body/solid bypass,
      // keep walking to it; otherwise wait behind anchored/enemy bodies
      // (do not grind into the spine). Soft-stack with fellow marchers.
      side = 0;
      if (
        !blockIsSolid &&
        !unit.pathBypass &&
        (isSeparationLocked(state, block) || block.side !== unit.side)
      ) {
        unit.pathStall = (unit.pathStall ?? 0) + 2;
        state.unitIndex?.update(unit);
        return;
      }
    }
    if (side !== 0) {
      const px = -vy * side;
      const py = vx * side;
      vx = vx * fwd + px * sideW;
      vy = vy * fwd + py * sideW;
      const vl = Math.hypot(vx, vy) || 1;
      vx /= vl;
      vy /= vl;
    }
  }

  const prevX = unit.x;
  const prevY = unit.y;
  const step = Math.max(0, stats.moveSpeed * dt);
  const solidsNow = !stats.isAir ? groundSolidsFor(state, unit) : null;
  const prevClear =
    !solidsNow ||
    !pointBlockedBySolids(prevX, prevY, solidsNow, PATH_CLEARANCE_PAD);
  unit.x += vx * step;
  unit.y += vy * step;
  if (!stats.isAir) {
    resolveUnitOutOfSolids(state, unit, step);
    // Do not tunnel into / through AABBs: if we left free space and still
    // overlap after resolve, try axis slides then stay put.
    if (prevClear) {
      const stillBlocked = () =>
        pointBlockedBySolids(
          unit.x,
          unit.y,
          groundSolidsFor(state, unit),
          PATH_CLEARANCE_PAD,
        );
      if (stillBlocked()) {
        unit.x = prevX + vx * step;
        unit.y = prevY;
        resolveUnitOutOfSolids(state, unit, step);
        if (stillBlocked()) {
          unit.x = prevX;
          unit.y = prevY + vy * step;
          resolveUnitOutOfSolids(state, unit, step);
          if (stillBlocked()) {
            unit.x = prevX;
            unit.y = prevY;
          }
        }
      }
    }
  }
  // Living units are hard obstacles: only the mover yields (WC3-style body).
  // Cap per-frame push to moveSpeed*dt so yields never look like teleports.
  resolveUnitOutOfUnits(state, unit, step);
  // Hard cap: intentional step + any eject/yield cannot exceed moveSpeed*dt.
  if (step > 0) {
    const moved = Math.hypot(unit.x - prevX, unit.y - prevY);
    if (moved > step + 1e-6) {
      const s = step / moved;
      unit.x = prevX + (unit.x - prevX) * s;
      unit.y = prevY + (unit.y - prevY) * s;
    }
  }
  if (!stats.isAir) {
    const moved = Math.hypot(unit.x - prevX, unit.y - prevY);
    if (moved < PATH_STALL_MOVE_EPS && dist > step * 2) {
      unit.pathStall = (unit.pathStall ?? 0) + 1;
    } else {
      unit.pathStall = 0;
    }
    // Idle while trying to advance → eventually a hard nav obstacle for others.
    if (moved < PATH_STALL_MOVE_EPS * 1.5 && dist > step) {
      unit.navIdleTicks = (unit.navIdleTicks ?? 0) + 1;
    } else {
      unit.navIdleTicks = 0;
    }
  }
  state.unitIndex?.update(unit);
}

/** Collision radius between two ground/air bodies (soft-separation diameter). */
function unitBodyRadius() {
  return UNIT_SEPARATION_RADIUS;
}

function unitOverlapsOthersAt(state, unit, x, y) {
  const minDist = unitBodyRadius() * 2;
  for (const other of nearbyUnits(state, x, y, minDist)) {
    if (other.id === unit.id || other.hp <= 0) continue;
    if (!sameMotionLayer(state, unit, other)) continue;
    if (Math.hypot(other.x - x, other.y - y) < minDist - 0.5) return true;
  }
  return false;
}

/**
 * Push `unit` out of overlapping same-layer bodies. Never moves the others —
 * the stepper yields so a stopped fighter is not bowled down the lane.
 * @param {number} [maxPush] cap displacement this call (≈ moveSpeed*dt)
 */
export function resolveUnitOutOfUnits(state, unit, maxPush = Infinity) {
  if (unit.hp <= 0) return;
  // Rooted / zero-speed fixtures stay pinned (splash & bounce tests).
  if (isSeparationLocked(state, unit)) return;
  const minDist = unitBodyRadius() * 2;
  let budget = Number.isFinite(maxPush) ? Math.max(0, maxPush) : Infinity;
  for (let n = 0; n < 3; n += 1) {
    if (budget <= 0) break;
    let moved = false;
    for (const other of nearbyUnits(state, unit.x, unit.y, minDist)) {
      if (budget <= 0) break;
      if (other.id === unit.id || other.hp <= 0) continue;
      if (!sameMotionLayer(state, unit, other)) continue;
      let dx = unit.x - other.x;
      let dy = unit.y - other.y;
      let d = Math.hypot(dx, dy);
      if (d >= minDist) continue;
      if (d < 0.05) {
        dx = steerSide(unit.id);
        dy = 1;
        d = Math.hypot(dx, dy);
      }
      let push = minDist - d;
      if (Number.isFinite(budget)) {
        push = Math.min(push, budget);
        budget -= push;
      }
      const ux = dx / d;
      const uy = dy / d;
      if (isSeparationLocked(state, other) && !unit.navPath) {
        // Anchored body (no A* path): soft lateral yield. With navPath the
        // unit already steers around — keep yield radial and speed-capped.
        let lx = -uy;
        let ly = ux;
        const commit = unit.pathBypass;
        if (commit && Number.isFinite(commit.x)) {
          const bx = commit.x - unit.x;
          const by = commit.y - unit.y;
          if (lx * bx + ly * by < 0) {
            lx = -lx;
            ly = -ly;
          }
        } else if (ly * dy + lx * dx < 0) {
          lx = -lx;
          ly = -ly;
        }
        unit.x += ux * push * 0.22 + lx * push * 0.78;
        unit.y += uy * push * 0.22 + ly * push * 0.78;
      } else {
        unit.x += ux * push;
        unit.y += uy * push;
      }
      moved = true;
    }
    if (!moved) break;
  }
  state.unitIndex?.update(unit);
}


/**
 * Pathing solids for a unit:
 * - enemy buildings (full 2×2 footprint)
 * - own non-production buildings (towers, supports, …) — also full 2×2
 * - both castles (walls)
 *
 * Own producers stay walk-through so trainees can leave a crowded keep; they
 * already spawn beside the footprint ({@link productionSpawnPos}).
 */
function groundSolidsFor(state, unit) {
  const solids = [];
  for (const side of ["player", "ai"]) {
    for (const b of state[side].buildings) {
      if (b.hp <= 0) continue;
      if (side === unit.side) {
        const def = state[side].buildingsById?.[b.defId];
        if (isProductionDefinition(def)) continue;
      }
      // Match the drawn icon box (footprint×cell − inset), not a 1-cell stub.
      const half = buildingFootprintHalf(state.map, b.footprint) - 4;
      solids.push({
        cx: b.x,
        cy: b.y,
        hw: half,
        hh: half,
        isBuilding: true,
      });
    }
  }
  for (const side of ["player", "ai"]) {
    const c = side === "player" ? state.map.playerCastle : state.map.aiCastle;
    solids.push({
      cx: c.x + c.w / 2,
      cy: c.y + c.h / 2,
      hw: c.w / 2,
      hh: c.h / 2,
      isCastle: true,
    });
  }
  // Indestructible base walls — ground only; flying units and projectiles ignore them.
  for (const wall of state.map.baseWalls ?? []) {
    solids.push({
      cx: wall.x + wall.w / 2,
      cy: wall.y + wall.h / 2,
      hw: wall.w / 2,
      hh: wall.h / 2,
      isWall: true,
    });
  }
  for (const forest of state.map.forests ?? []) {
    solids.push({
      cx: forest.x + forest.w / 2,
      cy: forest.y + forest.h / 2,
      hw: forest.w / 2,
      hh: forest.h / 2,
      isForest: true,
    });
  }
  return solids;
}

/**
 * Push a ground unit outside enemy-building / castle AABBs.
 * @param {number} [maxPush] max displacement this call (≈ moveSpeed*dt)
 */
export function resolveUnitOutOfSolids(state, unit, maxPush = Infinity) {
  if (isAirUnit(state, unit)) return;
  let budget = Number.isFinite(maxPush) ? Math.max(0, maxPush) : Infinity;
  if (budget <= 0) return;
  const solids = groundSolidsFor(state, unit);
  const applyToward = (tx, ty) => {
    const dx = tx - unit.x;
    const dy = ty - unit.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1e-6) return false;
    if (!Number.isFinite(budget)) {
      unit.x = tx;
      unit.y = ty;
      return true;
    }
    const use = Math.min(budget, dist);
    unit.x += (dx / dist) * use;
    unit.y += (dy / dist) * use;
    budget -= use;
    return use > 0;
  };
  for (let n = 0; n < 4; n++) {
    if (budget <= 0) break;
    let moved = false;
    for (const s of solids) {
      if (budget <= 0) break;
      const hPad = UNIT_RADIUS + 1;
      const vPad = s.isForest ? 0 : hPad;
      const left = s.cx - s.hw - hPad;
      const right = s.cx + s.hw + hPad;
      const top = s.cy - s.hh - vPad;
      const bottom = s.cy + s.hh + vPad;
      if (unit.x <= left || unit.x >= right || unit.y <= top || unit.y >= bottom) continue;
      const dl = unit.x - left;
      const dr = right - unit.x;
      const dTop = unit.y - top;
      const dBot = bottom - unit.y;
      const pad = hPad;
      // Walls: near a gate, recenter onto the road instead of bouncing out of the opening.
      if (s.isWall) {
        let nearestLane = laneYAt(state.map, 0, unit.x);
        let nearestDist = Math.abs(unit.y - nearestLane);
        for (let lane = 1; lane < state.map.laneYs.length; lane += 1) {
          const ly = laneYAt(state.map, lane, unit.x);
          const d = Math.abs(unit.y - ly);
          if (d < nearestDist) {
            nearestDist = d;
            nearestLane = ly;
          }
        }
        const gateInner = state.map.laneHalf - 2;
        if (nearestDist <= state.map.laneHalf + pad) {
          let ty = unit.y;
          if (nearestDist > gateInner) {
            ty =
              nearestLane + Math.sign(unit.y - nearestLane || 1) * gateInner;
          }
          // Nudge out of the wall slab along march direction so crowds don't pin in X.
          const march = unit.side === "player" ? 1 : -1;
          let tx = dl < dr ? left : right;
          if (march > 0 && tx < s.cx) tx = right;
          if (march < 0 && tx > s.cx) tx = left;
          if (applyToward(tx, ty)) moved = true;
          continue;
        }
        if (applyToward(dl < dr ? left : right, unit.y)) moved = true;
        continue;
      }
      // Own/enemy keep: prefer the lane-facing face when it lands in free space.
      if (s.isCastle) {
        const laneY = laneYAt(state.map, unit.lane, unit.x);
        const preferTop = laneY < s.cy;
        const yDist = preferTop ? dTop : dBot;
        const xDist = Math.min(dl, dr);
        if (yDist <= xDist + 8) {
          const ny = preferTop ? top : bottom;
          if (!pointBlockedBySolids(unit.x, ny, solids, hPad)) {
            if (applyToward(unit.x, ny)) moved = true;
            continue;
          }
        }
      }
      // Prefer nearest same-side face/corner. Never eject across the solid
      // center (that tunnels through dual-tower pinches onto the far side).
      // Soft-penalize landings that still overlap a neighbor — better than
      // popping out of a sealed courtyard.
      const xDist = Math.min(dl, dr);
      const yDist = Math.min(dTop, dBot);
      const inCorner = xDist < pad * 1.35 && yDist < pad * 1.35;
      const sideX = unit.x - s.cx;
      const sideY = unit.y - s.cy;
      const candidates = [
        { x: left, y: unit.y },
        { x: right, y: unit.y },
        { x: unit.x, y: top },
        { x: unit.x, y: bottom },
        { x: left, y: top },
        { x: right, y: top },
        { x: left, y: bottom },
        { x: right, y: bottom },
      ];
      let best = null;
      let bestScore = Infinity;
      for (const c of candidates) {
        const manh = Math.abs(c.x - unit.x) + Math.abs(c.y - unit.y);
        if (manh < 1e-6) continue;
        let score = manh;
        if (c.x !== unit.x && sideX * (c.x - s.cx) < 0) score += 1e7;
        if (c.y !== unit.y && sideY * (c.y - s.cy) < 0) score += 1e7;
        if (pointBlockedBySolids(c.x, c.y, solids, hPad)) score += 200;
        const diag = c.x !== unit.x && c.y !== unit.y;
        if (diag) {
          // Same-side diagonal at a true corner kills AABB X/Y chatter.
          score += inCorner && score < 1e7 ? -8 : 2;
        }
        if (score < bestScore) {
          bestScore = score;
          best = c;
        }
      }
      if (best && applyToward(best.x, best.y)) moved = true;
    }
    if (!moved) break;
  }
  state.unitIndex?.update(unit);
}

/** True when a unit should not be shoved by soft body separation. */
function isSeparationLocked(state, unit) {
  if (isStunned(unit)) return true;
  // Holding weapon range / explicit anchor — crowds must go around, not bowl.
  if (unit.heldPosition) return true;
  if (unit.target && unit.pathPhase === "attack") return true;
  // Explicit 0 (tests / rooted fixtures). Status slows use moveSpeedFactor instead.
  if (unit.moveSpeed != null && Number(unit.moveSpeed) === 0) return true;
  if (unit.moveSpeed == null && Number(unitStats(state, unit)?.moveSpeed) === 0) {
    return true;
  }
  return false;
}

/**
 * Local waypoint around a blocking unit body (ally or enemy). Samples narrow
 * laterals (building↔forest corridors) and longer forward slips past the body.
 */
function bypassWaypointForUnit(state, unit, blocker, goalX, goalY) {
  const dx = goalX - unit.x;
  const dy = goalY - unit.y;
  const len = Math.hypot(dx, dy) || 1;
  const fx = dx / len;
  const fy = dy / len;
  const px = -fy;
  const py = fx;
  // Near waypoints only — far flank hops read as teleports even when walked.
  const forward = UNIT_SEPARATION_RADIUS * 1.35;
  const laterals = [
    UNIT_SEPARATION_RADIUS * 0.55,
    UNIT_SEPARATION_RADIUS * 0.95,
    UNIT_SEPARATION_RADIUS * 1.25,
  ];
  const candidates = [
    { x: blocker.x + fx * forward, y: blocker.y + fy * forward },
  ];
  for (const lat of laterals) {
    for (const side of [1, -1]) {
      for (const along of [0.2, 0.7, 1.15]) {
        candidates.push({
          x: blocker.x + fx * forward * along + px * lat * side,
          y: blocker.y + fy * forward * along + py * lat * side,
        });
      }
    }
  }
  const curGoalDist = Math.hypot(goalX - unit.x, goalY - unit.y);
  const maxHop = UNIT_SEPARATION_RADIUS * 2.4;
  let best = null;
  let bestScore = Infinity;
  for (const c of candidates) {
    const hop = Math.hypot(c.x - unit.x, c.y - unit.y);
    if (hop < UNIT_RADIUS * 2 || hop > maxHop) continue;
    if (!pointHasPathClearance(state, unit, c.x, c.y, PATH_CLEARANCE_PAD)) continue;
    if (unitOverlapsOthersAt(state, unit, c.x, c.y)) continue;
    const via = Math.hypot(goalX - c.x, goalY - c.y);
    let score = hop * 0.65 + via;
    if (via >= curGoalDist - 4) score += 90;
    // Prefer progress past the blocker along the chase axis.
    const past = (c.x - blocker.x) * fx + (c.y - blocker.y) * fy;
    if (past < UNIT_SEPARATION_RADIUS * 0.5) score += 70;
    else score -= Math.min(40, past * 0.25);
    if (score < bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/**
 * De-overlap same-layer units without bowling the front rank down the lane.
 * Lateral (Y) split is shared; along-march (X) displacement hits only the rear body.
 * Per-unit displacement this call is capped to moveSpeed*dt.
 */
export function separateUnits(state, dt = 0.05) {
  const units = state.units.filter((u) => u.hp > 0);
  const minDist = UNIT_SEPARATION_RADIUS * 2 + 3;
  const budget = new Map();
  for (const u of units) {
    const sp = Number(effectiveUnitStats(state, u).moveSpeed) || 0;
    budget.set(u.id, Math.max(0, sp * dt));
  }
  for (let iter = 0; iter < 3; iter++) {
    const index = createUnitSpatialIndex(units);
    for (const a of units) {
      for (const b of index.queryRadius(a.x, a.y, minDist)) {
        if (String(a.id) >= String(b.id)) continue;
        if (!sameMotionLayer(state, a, b)) continue;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 0.05) {
          dx = steerSide(a.id);
          dy = steerSide(b.id) || 1;
          d = Math.hypot(dx, dy);
        }
        const aLocked = isSeparationLocked(state, a);
        const bLocked = isSeparationLocked(state, b);
        if (aLocked && bLocked) continue;
        const uy = Math.abs(dy) > 0.05 ? dy / d : steerSide(a.id);
        const overlap = minDist - d;
        const pushA = aLocked ? 0 : bLocked ? 1 : 0.5;
        const pushB = bLocked ? 0 : aLocked ? 1 : 0.5;
        // Lateral only — along-lane shove is forbidden (hard bodies). Movers
        // yield in resolveUnitOutOfUnits instead of bowling the front rank.
        const dirY = Math.abs(uy) > 0.05 ? uy : steerSide(a.id);
        let ySep = dirY * overlap;
        const aBudget = budget.get(a.id) ?? 0;
        const bBudget = budget.get(b.id) ?? 0;
        const wantA = Math.abs(ySep * pushA);
        const wantB = Math.abs(ySep * pushB);
        const useA = Math.min(wantA, aBudget);
        const useB = Math.min(wantB, bBudget);
        if (wantA > 1e-6) a.y -= Math.sign(ySep * pushA || dirY) * useA;
        if (wantB > 1e-6) b.y += Math.sign(ySep * pushB || dirY) * useB;
        budget.set(a.id, aBudget - useA);
        budget.set(b.id, bBudget - useB);
        index.update(a);
        index.update(b);
      }
    }
    for (const u of units) {
      if (!isStunned(u)) {
        const left = budget.get(u.id) ?? 0;
        if (left > 0) {
          const beforeX = u.x;
          const beforeY = u.y;
          resolveUnitOutOfSolids(state, u, left);
          const used = Math.hypot(u.x - beforeX, u.y - beforeY);
          budget.set(u.id, Math.max(0, left - used));
        }
      }
      index.update(u);
    }
  }
  const pad = 12;
  for (const u of units) {
    u.x = Math.max(pad, Math.min(state.map.width - pad, u.x));
    u.y = Math.max(pad, Math.min(state.map.height - pad, u.y));
  }
  rebuildUnitIndex(state);
}

export function unitStats(state, unit) {
  return unitDefinition(state, unit);
}

function rebuildUnitIndex(state) {
  state.unitIndex = createUnitSpatialIndex(state.units);
  return state.unitIndex;
}

function indexedUnit(state, id) {
  if (state.unitIndex?.sourceLength !== state.units.length) {
    rebuildUnitIndex(state);
  }
  const indexed = state.unitIndex?.byId.get(id);
  if (indexed?.hp > 0) return indexed;
  return (
    state.units.find((unit) => unit.id === id && unit.hp > 0) ?? null
  );
}

function nearbyUnits(state, x, y, radius) {
  if (state.unitIndex?.sourceLength !== state.units.length) {
    rebuildUnitIndex(state);
  }
  if (state.unitIndex) return state.unitIndex.queryRadius(x, y, radius);
  const radiusSquared = radius * radius;
  return state.units.filter((unit) => {
    if (unit.hp <= 0) return false;
    const dx = unit.x - x;
    const dy = unit.y - y;
    return dx * dx + dy * dy <= radiusSquared;
  });
}

export function buildFacing(_state, source, primary = null) {
  if (primary) {
    const facing = facingFromTo(source.x, source.y, primary.x, primary.y);
    if (facing.len > 0) return facing;
  }
  const storedFacing = source?.marchFacing ?? source?.facing;
  if (storedFacing) {
    const facing = facingFromTo(0, 0, storedFacing.ux, storedFacing.uy);
    if (facing.len > 0) return facing;
  }
  return { ux: source?.side === "ai" ? -1 : 1, uy: 0, len: 1 };
}

function abilityShapeRange(ability) {
  if (Number.isFinite(Number(ability?.range)) && Number(ability.range) > 0) {
    return Number(ability.range) * COMBAT_RANGE_SCALE;
  }
  return scaledAoeRadius(ability?.radius);
}

function abilityHalfWidth(ability, range) {
  if (Number.isFinite(Number(ability?.halfWidth))) {
    return Math.max(0, Number(ability.halfWidth) * COMBAT_RANGE_SCALE);
  }
  if (Number.isFinite(Number(ability?.lineWidth))) {
    return scaledAoeRadius(ability.lineWidth);
  }
  return range * DEFAULT_LINE_HALF_WIDTH_RATIO;
}

function abilityHalfAngle(ability) {
  if (Number.isFinite(Number(ability?.halfAngle))) {
    return Math.max(0, Number(ability.halfAngle));
  }
  if (Number.isFinite(Number(ability?.coneAngle))) {
    return Math.max(0, (Number(ability.coneAngle) * Math.PI) / 360);
  }
  return DEFAULT_CLEAVE_HALF_ANGLE;
}

export function shapeFromAbility(ability, origin, facing) {
  const range = abilityShapeRange(ability);
  let kind =
    ability?.shape ??
    (ability?.id === "line_damage" || ability?.lineWidth != null
      ? "capsule"
      : ability?.area === "front" ||
          ability?.target === "area_in_front_of_attacker"
        ? "cone"
        : "circle");
  // Authored "wave" is a traveling capsule corridor (static descriptor = capsule).
  if (kind === "wave") kind = "capsule";
  const base = {
    kind,
    ox: origin.x,
    oy: origin.y,
    ux: facing.ux,
    uy: facing.uy,
    range,
  };

  if (kind === "circle") {
    return { ...base, radius: range };
  }
  if (kind === "capsule") {
    return { ...base, halfWidth: abilityHalfWidth(ability, range) };
  }
  if (kind === "expanding_cone") {
    const startHalfWidth = Number.isFinite(Number(ability?.startHalfWidth))
      ? Math.max(0, Number(ability.startHalfWidth) * COMBAT_RANGE_SCALE)
      : Number.isFinite(Number(ability?.startWidth))
        ? scaledAoeRadius(ability.startWidth)
        : 0;
    const endHalfWidth = Number.isFinite(Number(ability?.endHalfWidth))
      ? Math.max(0, Number(ability.endHalfWidth) * COMBAT_RANGE_SCALE)
      : Number.isFinite(Number(ability?.endWidth))
        ? scaledAoeRadius(ability.endWidth)
        : range * Math.tan(abilityHalfAngle(ability));
    return { ...base, startHalfWidth, endHalfWidth };
  }
  return { ...base, kind: "cone", halfAngle: abilityHalfAngle(ability) };
}

export function unitsInShape(
  state,
  desc,
  { side = null, excludeId = null, groundOnly = false } = {},
) {
  const radius = shapeSearchRadius(desc);
  const candidates = Number.isFinite(radius)
    ? nearbyUnits(state, desc.ox, desc.oy, radius)
    : state.units;
  return candidates.filter((unit) => {
    if (
      unit.hp <= 0 ||
      (side != null && unit.side !== side) ||
      (excludeId != null && unit.id === excludeId)
    ) {
      return false;
    }
    if (groundOnly && unitStats(state, unit).isAir) return false;
    return pointInShape(unit.x, unit.y, desc);
  });
}

export function applyShapeDamage(
  state,
  sourceSide,
  desc,
  {
    damage,
    attackType = "normal",
    spell = false,
    excludeId = null,
    skipReactive = false,
    groundOnly = false,
  } = {},
) {
  const targetSide = sourceSide === "player" ? "ai" : "player";
  const victims = unitsInShape(state, desc, {
    side: targetSide,
    excludeId,
    groundOnly,
  });
  for (const victim of victims) {
    if (spell) {
      applySpellDamage(state, sourceSide, damage, victim);
    } else {
      applyRawDamageToUnit(
        state,
        sourceSide,
        { damage, attackType },
        victim,
        { skipReactive },
      );
    }
  }
  return victims;
}

export function emitShapeFx(
  state,
  desc,
  { side, life = 0.35, maxLife = life, waveProgress, progress } = {},
) {
  if (
    !["cone", "capsule", "expanding_cone", "wave"].includes(desc?.kind)
  ) {
    return null;
  }
  const progressValue = waveProgress ?? progress;
  const fx = {
    type: "shape",
    kind: desc.kind,
    ox: desc.ox,
    oy: desc.oy,
    ux: desc.ux,
    uy: desc.uy,
    range: desc.range,
    life,
    maxLife,
    side,
    ...(desc.halfAngle != null ? { halfAngle: desc.halfAngle } : {}),
    ...(desc.halfWidth != null ? { halfWidth: desc.halfWidth } : {}),
    ...(desc.startHalfWidth != null
      ? { startHalfWidth: desc.startHalfWidth }
      : {}),
    ...(desc.endHalfWidth != null ? { endHalfWidth: desc.endHalfWidth } : {}),
    ...(progressValue != null
      ? { progress: Math.max(0, Math.min(1, progressValue)) }
      : {}),
  };
  state.fx.push(fx);
  return fx;
}

/**
 * Spawn a traveling damage wave (WC3 Carrion Swarm / Naga Tsunami style).
 * Each unit is damaged at most once when the front slab sweeps over it.
 */
export function spawnTravelingWave(state, opts = {}) {
  const maxTravel = Number(opts.maxTravel) || 0;
  const halfWidth = Number(opts.halfWidth) || 0;
  const damage = Number(opts.damage) || 0;
  const ux = Number(opts.ux);
  const uy = Number(opts.uy);
  const facingLen = Math.hypot(ux, uy);
  if (!(maxTravel > 0) || !(damage > 0) || !(facingLen > 0)) return null;
  const speed =
    Number(opts.speed) > 0
      ? Number(opts.speed)
      : abilityWaveSpeed({ waveSpeed: opts.waveSpeed });
  const wave = {
    id: uid("w"),
    ox: Number(opts.ox) || 0,
    oy: Number(opts.oy) || 0,
    ux: ux / facingLen,
    uy: uy / facingLen,
    maxTravel,
    halfWidth: Math.max(0, halfWidth),
    speed,
    traveled: 0,
    damage,
    spell: opts.spell !== false,
    attackType: opts.attackType || "normal",
    side: opts.side,
    groundOnly: opts.groundOnly === true,
    stunDuration: Math.max(0, Number(opts.stunDuration) || 0),
    sourceId: opts.sourceId ?? null,
    hitIds: new Set(),
  };
  state.travelingWaves.push(wave);
  emitShapeFx(
    state,
    {
      kind: "wave",
      ox: wave.ox,
      oy: wave.oy,
      ux: wave.ux,
      uy: wave.uy,
      range: wave.maxTravel,
      halfWidth: wave.halfWidth,
      startHalfWidth: wave.halfWidth,
      endHalfWidth: wave.halfWidth,
    },
    { side: wave.side, life: 0.2, waveProgress: 0 },
  );
  return wave;
}

function tickTravelingWaves(state, dt) {
  if (!state.travelingWaves?.length) return;
  const next = [];
  for (const wave of state.travelingWaves) {
    const prev = Number(wave.traveled) || 0;
    const step = Math.max(0, Number(wave.speed) || DEFAULT_WAVE_SPEED) * dt;
    wave.traveled = Math.min(Number(wave.maxTravel) || 0, prev + step);
    const slabLength = Math.max(wave.traveled - prev, 1e-3);
    const shape = {
      kind: "capsule",
      ox: wave.ox + wave.ux * prev,
      oy: wave.oy + wave.uy * prev,
      ux: wave.ux,
      uy: wave.uy,
      range: slabLength,
      halfWidth: wave.halfWidth,
    };
    const targetSide = wave.side === "player" ? "ai" : "player";
    // Capsule end-caps are full disks; drop anything behind the slab start so the
    // wave never damages units rear of the caster / previous front (WC3 corridor).
    const victims = unitsInShape(state, shape, {
      side: targetSide,
      groundOnly: wave.groundOnly === true,
    }).filter((unit) => {
      const along =
        (unit.x - wave.ox) * wave.ux + (unit.y - wave.oy) * wave.uy;
      return along >= prev - 1e-6;
    });
    for (const victim of victims) {
      if (wave.hitIds.has(victim.id)) continue;
      wave.hitIds.add(victim.id);
      if (wave.spell) {
        applySpellDamage(state, wave.side, wave.damage, victim);
      } else {
        applyRawDamageToUnit(
          state,
          wave.side,
          { damage: wave.damage, attackType: wave.attackType },
          victim,
          { skipReactive: true },
        );
      }
      const stun = Number(wave.stunDuration) || 0;
      if (stun > 0 && victim.hp > 0 && !hasCcImmunity(unitStats(state, victim))) {
        victim.statuses ??= {};
        victim.statuses.stun = Math.max(Number(victim.statuses.stun) || 0, stun);
      }
    }
    emitShapeFx(
      state,
      {
        kind: "wave",
        ox: wave.ox,
        oy: wave.oy,
        ux: wave.ux,
        uy: wave.uy,
        range: wave.maxTravel,
        halfWidth: wave.halfWidth,
        startHalfWidth: wave.halfWidth,
        endHalfWidth: wave.halfWidth,
      },
      {
        side: wave.side,
        life: 0.12,
        waveProgress:
          wave.maxTravel > 0 ? wave.traveled / wave.maxTravel : 1,
      },
    );
    if (wave.traveled < wave.maxTravel - 1e-6) next.push(wave);
  }
  state.travelingWaves = next;
}

function attackStatsForTarget(state, unit, stats, target) {
  if (target?.type !== "unit" || !Array.isArray(stats.attacks)) return stats;
  const victim = indexedUnit(state, target.id);
  if (!victim) return stats;
  const profile = selectAttackProfile(stats, combatTargetStats(state, victim));
  if (!profile) return stats;
  const baseDamage = Number(unitStats(state, unit).damage) || 0;
  const damageMultiplier = baseDamage > 0 ? stats.damage / baseDamage : 1;
  return {
    ...stats,
    damage:
      (Number(profile.damage ?? profile.averageDamage) || stats.damage) *
      damageMultiplier,
    attackType: profile.attackType ?? stats.attackType,
    attackCooldown: Number(profile.cooldown) || stats.attackCooldown,
    range: Number(profile.range) || stats.range,
  };
}

export function effectiveUnitStats(state, unit) {
  const cached = state.effectiveStatsCache?.get(unit.id);
  if (cached) return cached;
  const baseStats = unitStats(state, unit);
  const unitAuraSources =
    state.maxAuraRange > 0
      ? nearbyUnits(
          state,
          unit.x,
          unit.y,
          state.maxAuraRange,
        )
      : [];
  const buildingAuraSources =
    state.maxAuraRange > 0
      ? ["player", "ai"].flatMap((side) =>
          state[side].buildings.filter(
            (building) =>
              building.hp > 0 &&
              Math.hypot(building.x - unit.x, building.y - unit.y) <=
                state.maxAuraRange,
          ),
        )
      : [];
  // Map-wide auras (e.g. Corrupted's Eye of Corruption "Gaze of Corruption") are
  // authored with `global: true` instead of a radius, so they bypass distance
  // checks entirely rather than forcing every other aura's proximity search to
  // scan a map-spanning radius every tick.
  const globalAuraSources = ["player", "ai"].flatMap((side) =>
    state[side].buildings.filter(
      (building) =>
        building.hp > 0 &&
        (buildingDefinition(state, building)?.abilities ?? []).some(
          (ability) => (ability.kind ?? ability.type) === "aura" && ability.global === true,
        ),
    ),
  );
  const auraBonuses = calculateAuraBonuses(
    unit,
    [...unitAuraSources, ...buildingAuraSources, ...globalAuraSources],
    (source) =>
      unitDefinition(state, source) ?? buildingDefinition(state, source),
    COMBAT_RANGE_SCALE,
  );
  const effective = applyCombatModifiers(
    baseStats,
    unit.statuses,
    auraBonuses,
  );
  // Forest Troll Trapper Berserk rider: +flat damage while missing ≥25% HP
  // (CFDE tooltip numbers on ability.missingHealth*).
  const berserk = berserkAbility(unitDefinition(state, unit) ?? baseStats);
  const missingHpFlat = berserkMissingHealthFlatDamage(unit, berserk);
  const withBerserkRider =
    missingHpFlat > 0
      ? {
          ...effective,
          damage: (Number(effective.damage) || 0) + missingHpFlat,
        }
      : effective;
  const moveScale = worldScale(state.map?.width);
  const scaled = {
    ...withBerserkRider,
    moveSpeed: (Number(withBerserkRider.moveSpeed) || 0) * moveScale,
  };
  state.effectiveStatsCache?.set(unit.id, scaled);
  return scaled;
}

/**
 * The extracted CFDE geometry and gameplay distances share one 1:1 world-unit
 * coordinate space. The full 133-tile terrain width remains documentation-only;
 * the playable geometry map is 12800 wu wide.
 */
export const WC3_TILE_WORLD_UNITS = 128;
/** Full CFDE terrain width from war3map.w3e (133 tiles). */
export const CF_REFERENCE_MAP_WIDTH = 133 * WC3_TILE_WORLD_UNITS; // 17024

/** Authored CF combat distances are used directly as browser world units. */
export const COMBAT_RANGE_SCALE = 1;

/**
 * Default WC3 `amsp` (world-units/sec) for traveling waves when data omits
 * `waveSpeed`. Converted via {@link abilityWaveSpeed} into combat space.
 */
export const DEFAULT_WAVE_SPEED = 900;

/** Authored `waveSpeed` / amsp in CF world units per second. */
export function abilityWaveSpeed(ability) {
  const raw = Number(ability?.waveSpeed);
  const wu = Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_WAVE_SPEED;
  return wu * COMBAT_RANGE_SCALE;
}

/** Distance from (ox,oy) along facing until the point leaves the map. */
export function distanceToMapEdge(state, ox, oy, ux, uy) {
  const w = Number(state?.map?.width) || 0;
  const h = Number(state?.map?.height) || 0;
  if (!(w > 0) || !(h > 0)) return 0;
  const len = Math.hypot(ux, uy);
  if (!(len > 0)) return 0;
  const nx = ux / len;
  const ny = uy / len;
  const candidates = [];
  if (nx > 1e-9) candidates.push((w - ox) / nx);
  if (nx < -1e-9) candidates.push((0 - ox) / nx);
  if (ny > 1e-9) candidates.push((h - oy) / ny);
  if (ny < -1e-9) candidates.push((0 - oy) / ny);
  const positive = candidates.filter((d) => Number.isFinite(d) && d > 1e-6);
  return positive.length ? Math.min(...positive) : 0;
}

/** Geometry maps use authored CF world units directly. */
export function worldScale(_mapWidth = CF_REFERENCE_MAP_WIDTH) {
  return 1;
}

/** @param {number} [mapWidth] */
export function moveSpeedScale(mapWidth = CF_REFERENCE_MAP_WIDTH) {
  return worldScale(mapWidth);
}

/** Combat distance scale for a map (currently constant; API mirrors worldScale). */
export function combatRangeScale(_mapWidth) {
  return COMBAT_RANGE_SCALE;
}

/**
 * Minimum acquisition / vision radius on the unit's own lane.
 *
 * ~7 cells (900): enough to spot foes on the same road / near-gate pocket,
 * but below the 1152-wu lane gap so base cross-lane aggro (where
 * {@link canNoticeUnit} allows full sight) does not constantly yank units
 * between the two roads. Do NOT bump this toward map-edge pocket depth
 * (~2736 / former 2896) — that made every unit aggro across a quarter map.
 */
export const MIN_SIGHT = 900;

/** Extra vision beyond weapon range so units chase into attack distance. */
export const SIGHT_BEYOND_RANGE = 48;

/**
 * Nearby enemies on another lane (or shoved into the ditch between roads) are
 * still fightable in midfield. Must stay below the 1152-wu lane-to-lane gap so
 * parallel armies do not constantly pull across the roads. Inside either base
 * zone, {@link canNoticeUnit} uses full sight instead.
 */
export const CROSS_LANE_ACQUIRE = 400;

/** How far a unit may keep a lock after leaving pure sight (anti-flicker leash). */
const SIGHT_LEASH = 1.25;

/** Weapon / attack range — authored edge reach (before body radii). */
export function effectiveRange(stats, _mapWidth) {
  return Math.max(80, (stats.range ?? 90) * COMBAT_RANGE_SCALE);
}

/**
 * Center-to-center distance at which a weapon can hit.
 * Unit targets: add half a body radius so authored melee still lands near
 * icon contact without standing a full sep apart. Buildings/castles already
 * use nearest-edge distance → no body pad.
 */
export function weaponReach(attackRange, targetType = "unit") {
  if (targetType === "unit") {
    return attackRange + UNIT_SEPARATION_RADIUS * 0.5;
  }
  return attackRange;
}

/**
 * Authored damage AoE footprints (splash, cleave, Rot/Plague Cloud/Immolation,
 * self-centered blast spells) are DIAMETERS, not radii — unlike weapon/cast
 * range above. Halve before applying COMBAT_RANGE_SCALE so e.g. Zombie Rot 250
 * becomes a 125-wu radius.
 *
 * Persistent buff/debuff auras use {@link scaledAuraRadius} instead: tip
 * "in N range" / object `aare` are true WC3 radii.
 */
export function scaledAoeRadius(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return (n / 2) * COMBAT_RANGE_SCALE;
}

/**
 * Persistent aura reach (Devotion/Command-style, Free Beer, Weaken Soul, …).
 * Authored tip range / object `aare` is already a radius.
 */
export function scaledAuraRadius(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n * COMBAT_RANGE_SCALE;
}

/**
 * Vision / acquisition range — notice enemies and path toward them.
 * Always ≥ weapon range; never used to apply damage by itself.
 * Authored `stats.sight` (e.g. castle garrison) raises the floor above
 * {@link MIN_SIGHT} without changing every unit's acquisition.
 */
export function effectiveSight(stats, mapWidth) {
  const authored = Number(stats?.sight);
  const floor =
    Number.isFinite(authored) && authored > 0 ? authored : MIN_SIGHT;
  return Math.max(
    effectiveRange(stats, mapWidth) + SIGHT_BEYOND_RANGE,
    floor,
  );
}

/** True when x sits inside either team's base (pockets + castle approach). */
function inEitherBaseZone(state, x) {
  const depth = state.map.castleZoneDepth;
  return x <= depth || x >= state.map.width - depth;
}

/**
 * Can this attacker notice that enemy unit for chase/attack?
 * Same lane: full sight.
 * Other lane midfield: only if physically close (off-road scuffles) so parallel
 * armies do not constantly pull across the roads.
 * Other lane in either base: full sight — home defense and sieges must notice
 * enemies on the opposite road even when the lane gap exceeds CROSS_LANE_ACQUIRE.
 */
export function canNoticeUnit(attacker, foe, sight, state = null) {
  const d = dist2(attacker.x, attacker.y, foe.x, foe.y);
  if (d > sight) return false;
  if (attacker.lane === foe.lane) return true;
  if (
    state &&
    (inEitherBaseZone(state, attacker.x) || inEitherBaseZone(state, foe.x))
  ) {
    return true;
  }
  return d <= CROSS_LANE_ACQUIRE;
}

function inEnemyCastleApproach(state, unit) {
  const depth = state.map.castleZoneDepth;
  if (unit.side === "player") return unit.x >= state.map.width - depth;
  return unit.x <= depth;
}

function dist2(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function castlePoint(state, side) {
  const c = side === "player" ? state.map.playerCastle : state.map.aiCastle;
  return { x: c.x + c.w / 2, y: c.y + c.h / 2 };
}

function resolveTargetPos(state, target, fromUnit) {
  if (!target) return null;
  if (target.type === "unit") {
    const u = indexedUnit(state, target.id);
    return u ? { x: u.x, y: u.y } : null;
  }
  if (target.type === "building") {
    const b = state[target.side].buildings.find((x) => x.id === target.id && x.hp > 0);
    if (!b) return null;
    // Aim at the nearest wall point — melee must hit from outside the solid footprint.
    const half = buildingFootprintHalf(state.map, b.footprint) * 0.84;
    return {
      x: Math.max(b.x - half, Math.min(b.x + half, fromUnit.x)),
      y: Math.max(b.y - half, Math.min(b.y + half, fromUnit.y)),
    };
  }
  if (target.type === "castle") {
    // Walk/aim at the nearest wall point so lane units can reach the castle.
    return nearestPointOnCastle(state, target.side, fromUnit.x, fromUnit.y);
  }
  return null;
}

function distanceToTarget(state, unit, target, pos) {
  if (target.type === "castle") {
    return distToCastle(state, target.side, unit.x, unit.y);
  }
  return dist2(unit.x, unit.y, pos.x, pos.y);
}

function targetStillValid(state, attacker, attackerStats, target) {
  if (!target) return false;
  const sight = effectiveSight(attackerStats, state.map.width);
  const leash = sight * SIGHT_LEASH;
  if (target.type === "unit") {
    const u = indexedUnit(state, target.id);
    if (!u) return false;
    if (!canAttackTarget(attackerStats, combatTargetStats(state, u))) return false;
    if (!sideCanSeePoint(state, attacker.side, u.x, u.y)) return false;
    // Leash uses the same notice rules with a slightly larger radius.
    return canNoticeUnit(attacker, u, leash, state);
  }
  if (target.type === "building") {
    if (!attackerStats.canAttackGround) return false;
    const b = state[target.side].buildings.find((x) => x.id === target.id && x.hp > 0);
    if (!b) return false;
    if (!sideCanSeePoint(state, attacker.side, b.x, b.y)) return false;
    // Lane assignment is only for spawn/march defaults — keep a building lock
    // while it remains inside the (leashed) structure acquire radius.
    return (
      dist2(attacker.x, attacker.y, b.x, b.y) <=
      structureAcquireRange(state, attacker, attackerStats, b) * SIGHT_LEASH
    );
  }
  if (target.type === "castle") {
    if (!attackerStats.canAttackGround) return false;
    if (state[target.side].castleHp <= 0) return false;
    // Siege approach: keep the keep locked without depending on attack-reveal
    // flashes (those used to drop + re-acquire the castle in sync with staff fire).
    if (inEnemyCastleApproach(state, attacker)) {
      return true;
    }
    const aim = nearestPointOnCastle(state, target.side, attacker.x, attacker.y);
    if (!sideCanSeePoint(state, attacker.side, aim.x, aim.y)) return false;
    return distToCastle(state, target.side, attacker.x, attacker.y) <= Math.max(leash, 120);
  }
  return false;
}

/** True if any attackable enemy unit is currently in sight. */
function enemyUnitInSight(state, unit, stats) {
  const sight = effectiveSight(stats, state.map.width);
  for (const u of nearbyUnits(state, unit.x, unit.y, sight)) {
    if (u.side === unit.side || u.hp <= 0) continue;
    if (!canAttackTarget(stats, combatTargetStats(state, u))) continue;
    if (!sideCanSeePoint(state, unit.side, u.x, u.y)) continue;
    if (canNoticeUnit(unit, u, sight, state)) return true;
  }
  return false;
}

/**
 * Keep unit lock, but drop lower-priority focus when something better appears.
 * Priority: enemy units > towers/buildings > castle.
 * While chasing/fighting a unit, periodically re-pick the nearest enemy in sight
 * (useful while sidestepping around a crowd).
 */
function needsRetarget(state, unit, stats, target) {
  if (!targetStillValid(state, unit, stats, target)) return true;
  if (target && target.type !== "unit" && enemyUnitInSight(state, unit, stats)) {
    return true;
  }
  if (target?.type === "castle" && threateningBuildingInRange(state, unit, stats)) {
    return true;
  }
  if (target?.type === "unit" && enemyUnitInSight(state, unit, stats)) {
    return true;
  }
  return false;
}

/** How far a unit may notice a structure (same sight model as units). */
function structureAcquireRange(state, unit, stats, building) {
  const sight = effectiveSight(stats, state.map.width);
  const def = buildingDefinition(state, building);
  // Pocket towers sit off the lane — small floor so passers-by notice them.
  // Never inherit the tower's gun range (artillery would aggro the whole map).
  if (def?.tower) {
    return Math.max(sight, 240);
  }
  return sight;
}

function threateningBuildingInRange(state, unit, stats) {
  if (!stats.canAttackGround) return false;
  const enemySide = unit.side === "player" ? "ai" : "player";
  for (const b of state[enemySide].buildings) {
    if (b.hp <= 0) continue;
    const def = buildingDefinition(state, b);
    if (!def?.tower && def?.role !== "tower") continue;
    if (!sideCanSeePoint(state, unit.side, b.x, b.y)) continue;
    if (dist2(unit.x, unit.y, b.x, b.y) <= structureAcquireRange(state, unit, stats, b)) {
      return true;
    }
  }
  return false;
}

export {
  projectileProfile,
  profileFromAttackType,
  getMissileProfile,
  createProjectile,
  spawnProjectile,
  PROJECTILE_HIT_RADIUS,
  PROJECTILE_SPEED_WU,
  MISSILE_PROFILES,
};

/** Melee stays instant; ranged shots use travel-time damage (CF range, not scaled). */
export function usesProjectile(stats) {
  return (Number(stats.range) || 90) > 120;
}

/**
 * Pick a chase/attack target using vision (effectiveSight), not weapon range.
 * Priority: enemy units → towers/buildings → castle.
 * Road marching is handled separately when this returns null.
 */
function isUnitTargetBlacklisted(unit, targetId) {
  const remaining = unit.targetBlacklist?.[String(targetId)];
  return Number(remaining) > 0;
}

function tickTargetBlacklist(unit, dt) {
  const bl = unit.targetBlacklist;
  if (!bl) return;
  for (const id of Object.keys(bl)) {
    bl[id] -= dt;
    if (bl[id] <= 0) delete bl[id];
  }
}

export function pickTarget(state, unit, stats) {
  const taunt = unit.statuses?.taunt;
  if (taunt && (Number(taunt.remaining) || 0) > 0 && taunt.targetId) {
    const forced = state.units.find(
      (candidate) => candidate.id === taunt.targetId && candidate.hp > 0,
    );
    if (forced && canAttackTarget(stats, combatTargetStats(state, forced))) {
      return { type: "unit", id: forced.id };
    }
  }

  const sight = effectiveSight(stats, state.map.width);
  const unitCandidates = [];
  for (const u of nearbyUnits(state, unit.x, unit.y, sight)) {
    if (u.side === unit.side || u.hp <= 0) continue;
    if (isUnitTargetBlacklisted(unit, u.id)) continue;
    const candidateStats = combatTargetStats(state, u);
    // WC3 Avul: invulnerable units are not valid attack targets.
    if (isInvulnerable(candidateStats)) continue;
    if (!canAttackTarget(stats, candidateStats)) continue;
    if (!sideCanSeePoint(state, unit.side, u.x, u.y)) continue;
    if (!canNoticeUnit(unit, u, sight, state)) continue;
    const d = dist2(unit.x, unit.y, u.x, u.y);
    unitCandidates.push({ type: "unit", id: u.id, dist: d });
  }
  if (unitCandidates.length) {
    const airFirst = prefersAirTargets(stats);
    unitCandidates.sort((a, b) => {
      if (airFirst) {
        const aUnit = indexedUnit(state, a.id);
        const bUnit = indexedUnit(state, b.id);
        const aAir = aUnit && isAirUnit(state, aUnit) ? 0 : 1;
        const bAir = bUnit && isAirUnit(state, bUnit) ? 0 : 1;
        if (aAir !== bAir) return aAir - bAir;
      }
      return a.dist - b.dist;
    });
    return { type: "unit", id: unitCandidates[0].id };
  }

  if (!stats.canAttackGround) return null;

  const structureCandidates = [];
  const enemySide = unit.side === "player" ? "ai" : "player";
  for (const b of state[enemySide].buildings) {
    if (b.hp <= 0) continue;
    if (!sideCanSeePoint(state, unit.side, b.x, b.y)) continue;
    const d = dist2(unit.x, unit.y, b.x, b.y);
    const acquire = structureAcquireRange(state, unit, stats, b);
    // Buildings use sight/acquire distance only — not the unit's march lane.
    // Mid-pocket towers nearer the other lane must still pull passers-by.
    if (d <= acquire) {
      const def = buildingDefinition(state, b);
      const isTower = !!(def?.tower || def?.role === "tower");
      // Towers outrank barracks/castle so lane pushers clear defenses.
      structureCandidates.push({
        type: "building",
        id: b.id,
        side: enemySide,
        dist: d,
        rank: isTower ? 0 : 1,
      });
    }
  }
  if (state[enemySide].castleHp > 0) {
    const cd = distToCastle(state, enemySide, unit.x, unit.y);
    const castleAim = nearestPointOnCastle(state, enemySide, unit.x, unit.y);
    // Inside the enemy base strip, the keep is always a valid siege objective —
    // do not wait for a FoW attack-reveal flash from castle staff. That flash
    // made every unit on both lanes acquire the castle on the same tick and
    // briefly bounce backward in the resulting pile-up.
    const inApproach = inEnemyCastleApproach(state, unit);
    const seeKeep =
      inApproach || sideCanSeePoint(state, unit.side, castleAim.x, castleAim.y);
    if ((cd <= sight || inApproach) && seeKeep) {
      structureCandidates.push({ type: "castle", side: enemySide, dist: cd, rank: 2 });
    }
  }
  if (!structureCandidates.length) return null;
  structureCandidates.sort((a, b) => a.rank - b.rank || a.dist - b.dist);
  const best = structureCandidates[0];
  if (best.type === "building") return { type: "building", id: best.id, side: best.side };
  return { type: "castle", side: best.side };
}

/**
 * Building-only aura armor (e.g. Naga Coral Statue's Restore Area). Distinct
 * from calculateAuraBonuses (skills.js), which only resolves bonuses for
 * live units — buildings have no equivalent generic aura pass, and this
 * specific bonus only ever targets buildings, never units. Multiple sources
 * do not stack — takes the strongest, matching the CFDE tooltip.
 */
function buildingAuraArmorBonus(state, building) {
  if (!(state.maxAuraRange > 0)) return 0;
  let bonus = 0;
  const sources = [
    ...nearbyUnits(state, building.x, building.y, state.maxAuraRange).filter(
      (unit) => unit.side === building.side,
    ),
    ...state[building.side].buildings.filter(
      (other) =>
        other.hp > 0 &&
        Math.hypot(other.x - building.x, other.y - building.y) <=
          state.maxAuraRange,
    ),
  ];
  for (const source of sources) {
    const definition =
      unitDefinition(state, source) ?? buildingDefinition(state, source);
    for (const ability of definition?.abilities ?? []) {
      if ((ability.kind ?? ability.type) !== "aura") continue;
      if (ability.armorBonusRecipient !== "buildings") continue;
      if (!Number.isFinite(ability.radius)) continue;
      const radius = scaledAuraRadius(ability.radius);
      if (Math.hypot(source.x - building.x, source.y - building.y) > radius) {
        continue;
      }
      bonus = Math.max(bonus, Number(ability.armorBonus) || 0);
    }
  }
  return bonus;
}

/** Mech Power Plant (and similar): aura fields beyond flat building armor. */
function powerBuildingsAuraFor(state, building) {
  if (!building || building.hp <= 0) return null;
  let best = null;
  for (const source of state[building.side].buildings) {
    if (source.hp <= 0) continue;
    const definition = buildingDefinition(state, source);
    for (const ability of definition?.abilities ?? []) {
      if (ability.id !== "power_buildings") continue;
      if ((ability.kind ?? ability.type) !== "aura") continue;
      if (!Number.isFinite(ability.radius)) continue;
      const radius = scaledAuraRadius(ability.radius);
      if (Math.hypot(source.x - building.x, source.y - building.y) > radius) {
        continue;
      }
      best = ability;
    }
  }
  return best;
}

/**
 * Elemental Mana Generator (h062 / A0EK Mana Transfusion): permanent tether to
 * one allied mana-pool building. Map object data has no aran; h062 acquisition
 * is 20000 ⇒ scan all ally buildings. One generator per target.
 */
function powerTransferAbility(definition) {
  return (
    (definition?.abilities ?? []).find(
      (ability) =>
        ability.id === "power_transfer" || ability.id === "mana_transfusion",
    ) ?? null
  );
}

function armManaPoolForTransfusion(state, building) {
  if (!building || building.hp <= 0 || building.defId === "h062") return false;
  if (Number(building.maxMana) > 0) return true;
  const definition = buildingDefinition(state, building);
  if (!definition || definition.spawnUnitId) return false;
  const pool = Number(definition.mana) || 0;
  if (!(pool > 0)) return false;
  // Elemental casters omit manaCost in tip data; still expose a pool so Mana
  // Transfusion has a legal target without widening createSkillRuntime.
  building.maxMana = pool;
  if (!Number.isFinite(Number(building.mana))) building.mana = pool;
  building.manaRegen = Number(building.manaRegen) || 0;
  return true;
}

function isManaConsumingBuilding(state, building) {
  return armManaPoolForTransfusion(state, building);
}

function ensureManaTransfusionTether(state, generator) {
  if (!generator || generator.hp <= 0) return null;
  const ability = powerTransferAbility(buildingDefinition(state, generator));
  if (!ability) return null;

  const sideBuildings = state[generator.side]?.buildings ?? [];
  const claimed = new Set();
  for (const other of sideBuildings) {
    if (other.id === generator.id || other.hp <= 0) continue;
    if (other.manaTetherTargetId) claimed.add(other.manaTetherTargetId);
  }

  const currentId = generator.manaTetherTargetId;
  if (currentId) {
    const current = sideBuildings.find((b) => b.id === currentId);
    if (isManaConsumingBuilding(state, current) && !claimed.has(currentId)) {
      return current;
    }
  }

  let best = null;
  let bestDist = Infinity;
  for (const candidate of sideBuildings) {
    if (!isManaConsumingBuilding(state, candidate)) continue;
    if (candidate.id === generator.id) continue;
    if (claimed.has(candidate.id)) continue;
    const d = Math.hypot(candidate.x - generator.x, candidate.y - generator.y);
    if (d < bestDist || (d === bestDist && candidate.id < (best?.id ?? ""))) {
      best = candidate;
      bestDist = d;
    }
  }
  generator.manaTetherTargetId = best?.id ?? null;
  return best;
}

function manaTransfusionBonusFor(state, building) {
  if (!building || building.hp <= 0 || !(Number(building.maxMana) > 0)) {
    return 0;
  }
  const sideBuildings = state[building.side]?.buildings ?? [];
  let bonus = 0;
  for (const generator of sideBuildings) {
    if (generator.hp <= 0) continue;
    const ability = powerTransferAbility(buildingDefinition(state, generator));
    if (!ability) continue;
    const target = ensureManaTransfusionTether(state, generator);
    if (!target || target.id !== building.id) continue;
    const elementalRate = Number(ability.manaRegenBonus) || 0.3;
    const otherRate =
      Number(ability.nonelementalManaRegenBonus) || elementalRate * 0.5;
    const raceId = state[building.side]?.roster?.raceId;
    bonus += raceId === "elemental" ? elementalRate : otherRate;
  }
  return bonus;
}

function applyPoweredCreepBonus(state, building, unit) {
  const aura = powerBuildingsAuraFor(state, building);
  const bonus = aura?.creepBonus;
  if (!bonus || !unit) return;
  const extraHp = Number(bonus.hp) || 0;
  if (extraHp > 0) {
    unit.maxHp = (Number(unit.maxHp) || 0) + extraHp;
    unit.hp = (Number(unit.hp) || 0) + extraHp;
  }
  unit.statuses ??= {};
  unit.statuses.power_buildings = {
    armorBonus: Number(bonus.armor) || 0,
    damageBonus: Number(bonus.damageBonus) || 0,
    spellDamageReduction: Number(bonus.spellDamageReduction) || 0,
  };
}

/**
 * Lightning Attack vs structures: tooltip "50 spell damage, reduced by 50% on
 * buildings". Applied alongside the weapon hit when the attacker carries the
 * ability (unit-vs-unit already chains via resolveOnHitAbilities).
 */
function applyLightningAttackToStructure(
  state,
  attackerSide,
  stats,
  armorType,
  armor,
) {
  const ability = lightningAttackAbility(stats);
  if (!ability) return 0;
  const base = Number(ability.firstTargetDamage) || 0;
  if (!(base > 0)) return 0;
  const reduction = Math.max(
    0,
    Math.min(1, Number(ability.buildingDamageReduction) || 0),
  );
  const amount = base * (1 - reduction);
  return rollAttackDamage(
    { damage: amount, attackType: "spells" },
    { armorType, armor },
    state.combatTable,
  );
}

function applyDamageToTarget(state, attackerSide, stats, target) {
  if (target.type === "unit") {
    const victim = indexedUnit(state, target.id);
    if (!victim) return false;
    applyRawDamageToUnit(state, attackerSide, stats, victim);
    return true;
  }
  const structureMult = demolishMultiplier(stats);
  if (target.type === "building") {
    const b = state[target.side].buildings.find((x) => x.id === target.id && x.hp > 0);
    if (!b) return false;
    const def = buildingDefinition(state, b);
    const armorType = def.tower?.armorType ?? "fortified";
    const buildingStats = applyCombatModifiers(
      { armor: def.tower?.armor ?? def.armor ?? 5 },
      b.statuses,
    );
    const armor = buildingStats.armor + buildingAuraArmorBonus(state, b);
    const hitStats =
      structureMult === 1
        ? stats
        : { ...stats, damage: (Number(stats.damage) || 0) * structureMult };
    b.hp -= rollAttackDamage(hitStats, { armorType, armor }, state.combatTable);
    b.hp -= applyLightningAttackToStructure(
      state,
      attackerSide,
      stats,
      armorType,
      armor,
    );
    if (b.hp <= 0) destroyBuilding(state, b, attackerSide);
    return true;
  }
  if (target.type === "castle") {
    if (state[target.side].castleHp <= 0) return false;
    const hitStats =
      structureMult === 1
        ? stats
        : { ...stats, damage: (Number(stats.damage) || 0) * structureMult };
    state[target.side].castleHp -= rollAttackDamage(
      hitStats,
      { armorType: "fortified", armor: 8 },
      state.combatTable,
    );
    state[target.side].castleHp -= applyLightningAttackToStructure(
      state,
      attackerSide,
      stats,
      "fortified",
      8,
    );
    return true;
  }
  return false;
}

function incomingDamageMultiplier(state, victim) {
  let mult = 1;
  // Generic over any status carrying these fields (ethereal, snowfall,
  // illusion, ...) instead of hardcoding each status name.
  for (const status of Object.values(victim.statuses ?? {})) {
    if (!status || typeof status !== "object") continue;
    if (Object.hasOwn(status, "remaining") && (Number(status.remaining) || 0) <= 0) {
      continue;
    }
    if (Number(status.damageTakenBonus)) {
      mult *= 1 + Number(status.damageTakenBonus);
    }
    if (Number(status.damageTakenReduction)) {
      mult *= 1 - Number(status.damageTakenReduction);
    }
  }
  const definition = unitStats(state, victim);
  mult *= passiveDamageTakenMultiplier(definition);
  return Math.max(0, mult);
}

function applyRawDamageToUnit(state, attackerSide, stats, victim, options = {}) {
  if (!victim || victim.hp <= 0) return 0;
  if (isInvulnerable(unitStats(state, victim))) return 0;
  const vst = effectiveUnitStats(state, victim);
  let damage = rollAttackDamage(
    stats,
    { armorType: vst.armorType, armor: vst.armor },
    state.combatTable,
  );
  damage *= incomingDamageMultiplier(state, victim);

  // Resistance of the Wilderness (Nightelf Obelisk of Wilderness): permanent
  // spell damage reduction, plus a chance to shave a flat amount off any
  // incoming normal attack.
  const wildernessResist = victim.statuses?.wilderness_resist;
  if (wildernessResist) {
    if (stats.attackType === "spells") {
      damage *= 1 - (Number(wildernessResist.spellDamageReduction) || 0);
    } else if (procSucceeds(wildernessResist.chance, state.rng)) {
      damage = Math.max(0, damage - (Number(wildernessResist.flatReduction) || 0));
    }
  }

  victim.hp -= damage;

  // Moonshine Blessing (Nightelf Silver Glade): consumes the armed trigger
  // the first time any ally takes a normal (non-spell) hit.
  if (damage > 0 && stats.attackType !== "spells") {
    const pending = state[victim.side]?.pendingMoonshineBlessing;
    if (pending) {
      triggerMoonshineBlessing(state, victim, pending);
      state[victim.side].pendingMoonshineBlessing = null;
    }
  }

  if (damage > 0) {
    tryOnDamagedPassives(state, victim, damage);
  }

  // Hibernation / Slumber (Nature bears): lethal damage puts the bear into a
  // regenerative sleep instead of dying ("extremely low" / "low" HP). No
  // invented % threshold — only the kill edge is in the tooltip.
  if (victim.hp <= 0 && tryEnterHibernationSleep(state, victim)) {
    // Sleep saved the unit; no bounty.
  } else if (victim.hp <= 0) {
    grantKillBounty(state, attackerSide, victim);
  } else if (!options.skipReactive && damage > 0) {
    tryReactiveOnDamaged(state, victim);
  }
  return damage;
}

/**
 * Nature Bear Hibernation / Slumber: convert a killing blow into sleep at 1 HP
 * with the ability's authored healthRegenPerSecond. Wake bonus is armed for
 * the next attack after regen restores the unit to full HP.
 */
function tryEnterHibernationSleep(state, unit) {
  if (!unit || (Number(unit.statuses?.sleep?.remaining) || 0) > 0) return false;
  const definition = unitDefinition(state, unit);
  const ability = (definition?.abilities ?? []).find((entry) =>
    /^(hibernation|slumber)$/.test(String(entry.id ?? "")),
  );
  if (!ability) return false;
  const regen = Number(ability.healthRegenPerSecond) || 0;
  if (!(regen > 0)) return false;
  unit.hp = 1;
  unit.statuses ??= {};
  unit.statuses.sleep = {
    // Persist until full HP; remaining is a large sentinel ticked down only
    // as a "still sleeping" flag (cleared explicitly on wake).
    remaining: 1e9,
    healthRegenPerSecond: regen,
    wakeDamageBonus: Number(ability.damageBonus) || 0,
    sourceId: unit.id,
  };
  state.effectiveStatsCache?.delete(unit.id);
  return true;
}

/** Enemy kill gold + tiny floating "+N" above the corpse. */
function grantKillBounty(state, attackerSide, victim) {
  if (!attackerSide || attackerSide === victim.side) return;
  if (victim.isIllusion) return;
  const eco = state[attackerSide]?.eco;
  if (!eco) return;
  const bounty = Number(unitStats(state, victim)?.bounty);
  if (!(bounty > 0)) return;
  grantBounty(eco, bounty);
  spawnBountyFx(state, victim.x, victim.y - 10, bounty, attackerSide);
}

function spawnBountyFx(state, x, y, amount, side) {
  // Only the human player sees floating "+N"; AI still receives gold.
  if (side !== "player") return;
  state.fx.push({
    type: "bounty",
    x,
    y,
    amount: Math.round(amount),
    life: 0.85,
    maxLife: 0.85,
    side,
  });
}

function liveProjectileSourceFor(state, sourceId) {
  if (!sourceId) return null;
  const unit = indexedUnit(state, sourceId);
  if (unit) return { type: "unit", entity: unit };

  for (const side of ["player", "ai"]) {
    const building = state[side].buildings.find(
      (candidate) => candidate.id === sourceId && candidate.hp > 0,
    );
    if (building) return { type: "building", entity: building, side };
  }
  return null;
}

function applyReflectedProjectileDamage(state, reflectorSide, stats, source) {
  // Native WC3/CFDE Defend (Adef + DefendDeflection): only unit attackers take
  // return damage. Building/tower pierce is blocked (0 damage) but not reflected.
  if (!source || source.type !== "unit") return;
  applyRawDamageToUnit(state, reflectorSide, stats, source.entity);
}

/**
 * Inducted Rage (Mech Shredder): while a special-building active is resolving,
 * each hit against the Shredder stacks AS/Detonate and may fully block the
 * effect (tooltip 60% / ability.chance). Returns true when the caller must
 * skip applying the special to this victim.
 *
 * Idempotent per victim within a single cast — damage + follow-up debuffs
 * share one stack/roll so AoE helpers don't double-count.
 */
function consumeInductedRageBlock(state, victim) {
  const ctx = state.buildingAbilityContext;
  if (!ctx?.building || !victim || victim.hp <= 0) return false;
  if (ctx.building.side === victim.side) return false;
  const rage = inductedRageAbility(unitStats(state, victim));
  if (!rage) return false;
  ctx.inductedRageResolved ??= new Set();
  if (ctx.inductedRageResolved.has(victim.id)) {
    return ctx.inductedRageBlocked?.has(victim.id) === true;
  }
  ctx.inductedRageResolved.add(victim.id);
  const blocked = registerInductedRageHit(victim, rage, state.rng);
  if (blocked) {
    ctx.inductedRageBlocked ??= new Set();
    ctx.inductedRageBlocked.add(victim.id);
  }
  return blocked;
}

function applySpellDamage(state, sourceSide, amount, victim) {
  if (!victim || victim.hp <= 0) return false;
  if (consumeInductedRageBlock(state, victim)) return false;
  const defense = resolveIncomingDefense(
    unitStats(state, victim),
    {
      kind: "spell",
      attackType: "spells",
      isRanged: true,
      directProjectile: false,
    },
    state.rng,
  );
  if (defense.negated) return false;
  // Gaze of Corruption (Corrupted's Eye of Corruption): global aura that raises
  // spell damage taken — resolved via effectiveUnitStats since it comes from
  // calculateAuraBonuses, not the victim's own static ability list.
  const spellVulnerability =
    1 + (Number(effectiveUnitStats(state, victim).spellDamageTakenBonus) || 0);
  const statusSpellResist =
    Number(victim.statuses?.power_buildings?.spellDamageReduction) || 0;
  applyRawDamageToUnit(
    state,
    sourceSide,
    {
      damage:
        amount *
        defense.damageMultiplier *
        spellVulnerability *
        (1 - Math.max(0, Math.min(1, statusSpellResist))),
      attackType: "spells",
    },
    victim,
  );
  return true;
}

function activeSkillSettings(state, side = "player") {
  return state[side]?.roster?.assumptions?.activeSkills ??
    state.human?.assumptions?.activeSkills ??
    {};
}

function scaledSkillRange(state, value, fallbackKey, side) {
  const raw = Number.isFinite(value)
    ? value
    : Number(activeSkillSettings(state, side)[fallbackKey]) || 0;
  return Math.max(0, raw * COMBAT_RANGE_SCALE);
}

/**
 * Like `scaledSkillRange`, but for active/building abilities whose radius
 * defines a self-centered (or point-centered) AoE footprint affecting every
 * matching unit inside it — Chamber, Prayer, Holy Power, Purify, Frost Nova,
 * Taunt, Roar, Howl, Sandcloud, etc. Those authored values are diameters.
 */
function scaledSkillAoeRadius(state, value, fallbackKey, side) {
  const raw = Number.isFinite(value)
    ? value
    : Number(activeSkillSettings(state, side)[fallbackKey]) || 0;
  return scaledAoeRadius(raw);
}

function byDistanceThenId(origin) {
  return (a, b) =>
    dist2(origin.x, origin.y, a.x, a.y) -
      dist2(origin.x, origin.y, b.x, b.y) ||
    String(a.id).localeCompare(String(b.id));
}

function emitSkillFx(state, type, caster, target = caster, radius = 24) {
  state.fx.push({
    type,
    x: target.x,
    y: target.y,
    r: 4,
    maxR: Math.max(12, radius),
    life: 0.55,
    maxLife: 0.55,
    side: caster.side,
  });
}

function corpseCanBeResurrected(state, corpse, side) {
  const definition = state[corpse.side]?.unitsById[corpse.unitTypeId];
  return (
    corpse.side === side &&
    corpse.legendary !== true &&
    definition &&
    definition.isLegendary !== true
  );
}

function closestLane(state, y) {
  let best = 0;
  for (let index = 1; index < state.map.laneYs.length; index += 1) {
    if (
      Math.abs(state.map.laneYs[index] - y) <
      Math.abs(state.map.laneYs[best] - y)
    ) {
      best = index;
    }
  }
  return best;
}

function resurrectCorpse(state, corpse) {
  const index = state.corpses.findIndex((candidate) => candidate.id === corpse.id);
  if (index < 0) return null;
  state.corpses.splice(index, 1);
  const revived = createUnitAt(
    state,
    corpse.unitTypeId,
    corpse.side,
    closestLane(state, corpse.y),
    corpse.x,
    corpse.y,
  );
  if (revived) revived.justRevived = true;
  return revived;
}

function tryResurrection(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const corpses = state.corpses
    .filter(
      (corpse) =>
        corpseCanBeResurrected(state, corpse, caster.side) &&
        dist2(caster.x, caster.y, corpse.x, corpse.y) <= range,
    )
    .sort(byDistanceThenId(caster));
  const corpse = corpses[0] ?? null;
  if (!canCast(state, caster, ability, corpse != null)) return false;

  commitActiveAbilityCast(caster, ability);
  const revived = resurrectCorpse(state, corpse);
  emitSkillFx(state, "resurrection", caster, revived ?? corpse, 30);
  return true;
}

function hasEqualBlessing(target, ability) {
  const blessing = target.statuses?.blessing;
  return (
    blessing &&
    (Number(blessing.remaining) || 0) > 0 &&
    (Number(blessing.armorBonus) || 0) >= (Number(ability.armorBonus) || 0) &&
    (Number(blessing.healthRegenPerSecond) || 0) >=
      (Number(ability.healthRegenPerSecond) || 0)
  );
}

function tryBlessing(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const allies = nearbyUnits(state, caster.x, caster.y, range)
    .filter(
      (unit) =>
        unit.id !== caster.id &&
        unit.side === caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= range &&
        !hasEqualBlessing(unit, ability),
    )
    .sort(byDistanceThenId(caster));
  const target = allies[0] ?? null;
  if (!canCast(state, caster, ability, target != null)) return false;

  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    Number(activeSkillSettings(state, caster.side).blessingDuration) ||
    30;
  target.statuses ??= {};
  target.statuses.blessing = {
    remaining: duration,
    armorBonus: Number(ability.armorBonus) || 0,
    healthRegenPerSecond: Number(ability.healthRegenPerSecond) || 0,
    sourceId: caster.id,
  };

  const permanentHp = Math.max(
    0,
    Number(ability.permanentHitPointBonus) || 0,
  );
  const permanentKey = `${ability.id}:max-hp`;
  target.permanentEffects ??= {};
  if (permanentHp > 0 && !target.permanentEffects[permanentKey]) {
    target.permanentEffects[permanentKey] = true;
    target.maxHp += permanentHp;
    target.hp = Math.min(target.maxHp, target.hp + permanentHp);
  }
  emitSkillFx(state, "buff", caster, target, 24);
  return true;
}

function tryPrayer(state, caster, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius,
    "prayerRadius",
    caster.side,
  );
  const corpses = state.corpses
    .filter(
      (corpse) =>
        corpseCanBeResurrected(state, corpse, caster.side) &&
        dist2(caster.x, caster.y, corpse.x, corpse.y) <= radius,
    )
    .sort(byDistanceThenId(caster));
  if (!canCast(state, caster, ability, corpses.length > 0)) return false;

  commitActiveAbilityCast(caster, ability);
  const duration = Math.max(0, Number(ability.duration) || 0);
  for (const ally of nearbyUnits(state, caster.x, caster.y, radius)) {
    if (
      ally.side !== caster.side ||
      ally.hp <= 0 ||
      dist2(caster.x, caster.y, ally.x, ally.y) > radius
    ) {
      continue;
    }
    ally.hp = Math.min(ally.maxHp, ally.hp + (Number(ability.heal) || 0));
    ally.mana = Math.min(
      ally.maxMana,
      ally.mana + (Number(ability.manaRestore) || 0),
    );
    ally.statuses ??= {};
    ally.statuses.prayer = {
      remaining: duration,
      damageBonus: Number(ability.damageBonus) || 0,
      armorBonus: Number(ability.armorBonus) || 0,
    };
    emitSkillFx(state, "buff", caster, ally, 24);
  }

  const limit = Math.max(0, Number(ability.maxResurrections) || 0);
  for (const corpse of corpses.slice(0, limit)) {
    const revived = resurrectCorpse(state, corpse);
    emitSkillFx(state, "resurrection", caster, revived ?? corpse, 30);
  }
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

function tryChamber(state, caster, ability) {
  const radius = scaledSkillAoeRadius(state, ability.radius, "castRange", caster.side);
  const enemies = nearbyUnits(state, caster.x, caster.y, radius)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
    )
    .sort(byDistanceThenId(caster));
  const minTargets = Math.max(
    1,
    Number(activeSkillSettings(state).chamberMinTargets) || 1,
  );
  if (!canCast(state, caster, ability, enemies.length >= minTargets)) {
    return false;
  }

  commitActiveAbilityCast(caster, ability);
  for (const enemy of enemies) {
    applySpellDamage(state, caster.side, Number(ability.damage) || 0, enemy);
  }
  // Short fixed retreat toward own base on the current lane — never diagonal into corners.
  const home = castlePoint(state, caster.side);
  const dir =
    Math.sign(home.x - caster.x) || (caster.side === "player" ? -1 : 1);
  const retreatDist = 110;
  caster.statuses.chamber_retreat = {
    remaining: Math.max(0, Number(ability.cooldown) || 0),
    tx: caster.x + dir * retreatDist,
    ty: caster.y,
  };
  caster.target = null;
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

function hasEqualHolyPower(target, attackSpeedBonus) {
  const active = target.statuses?.holy_power;
  return (
    active &&
    (Number(active.remaining) || 0) > 0 &&
    (Number(active.attackSpeedBonus) || 0) >= attackSpeedBonus
  );
}

function tryHolyPower(state, building, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius,
    "castRange",
    building.side,
  );
  const livingHorns = state[building.side].buildings.filter(
    (candidate) => candidate.hp > 0 && candidate.defId === building.defId,
  ).length;
  const attackSpeedBonus = Math.min(
    Number(ability.maxAttackSpeedBonus) || 0,
    (Number(ability.attackSpeedBonus) || 0) +
      Math.max(0, livingHorns - 1) *
        (Number(ability.bonusPerAdditionalBuilding) || 0),
  );
  const allies = nearbyUnits(
    state,
    building.x,
    building.y,
    radius,
  ).filter(
    (unit) =>
      unit.side === building.side &&
      unit.hp > 0 &&
      dist2(building.x, building.y, unit.x, unit.y) <= radius &&
      !hasEqualHolyPower(unit, attackSpeedBonus),
  );
  if (!canCast(state, building, ability, allies.length > 0)) return false;

  commitActiveAbilityCast(building, ability);
  const duration = Math.max(0, Number(ability.duration) || 0);
  for (const ally of allies) {
    ally.statuses ??= {};
    ally.statuses.holy_power = {
      remaining: duration,
      attackSpeedBonus,
      sourceId: building.id,
    };
  }
  emitSkillFx(state, "holy-power", building, building, radius);
  return true;
}

function tryPurify(state, building, ability) {
  const corpses = state.corpses.filter((corpse) => corpse.life > 0);
  if (!canCast(state, building, ability, corpses.length > 0)) return false;

  const roll = state.rng();
  const index = Math.min(
    corpses.length - 1,
    Math.floor(Math.max(0, roll) * corpses.length),
  );
  const corpse = corpses[index];
  const corpseIndex = state.corpses.findIndex(
    (candidate) => candidate.id === corpse.id,
  );
  if (corpseIndex < 0) return false;

  commitActiveAbilityCast(building, ability);
  state.corpses.splice(corpseIndex, 1);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius,
    "castRange",
    building.side,
  );
  for (const enemy of nearbyUnits(
    state,
    corpse.x,
    corpse.y,
    radius,
  )) {
    if (
      enemy.side === building.side ||
      enemy.hp <= 0 ||
      dist2(corpse.x, corpse.y, enemy.x, enemy.y) > radius
    ) {
      continue;
    }
    applySpellDamage(state, building.side, Number(ability.damage) || 0, enemy);
  }

  const revealDuration = Math.max(0, Number(ability.revealDuration) || 0);
  state.revealAreas.push({
    x: corpse.x,
    y: corpse.y,
    radius,
    side: building.side,
    remaining: revealDuration,
  });
  emitSkillFx(state, "purify", building, corpse, radius);
  state.fx.push({
    type: "reveal-area",
    x: corpse.x,
    y: corpse.y,
    r: radius,
    maxR: radius,
    life: revealDuration,
    maxLife: revealDuration,
    side: building.side,
  });
  return true;
}

function isRaiseDeadAbility(ability) {
  if (!ability || ability.type !== "active") return false;
  const key = `${ability.id ?? ""} ${ability.name ?? ""}`.toLowerCase();
  return /raise.*dead/.test(key);
}

function summonPoolFor(state, side, ability) {
  const summons =
    state[side]?.roster?.assumptions?.summons ??
    state.human?.assumptions?.summons ??
    {};
  if (Array.isArray(ability.summonPool) && ability.summonPool.length) {
    return ability.summonPool.filter((id) => state[side]?.unitsById?.[id]);
  }
  const key = `${ability.id ?? ""} ${ability.name ?? ""}`.toLowerCase();
  let tier = ability.summonTier;
  if (!tier) {
    if (/treant/.test(key)) tier = "treant";
    else if (/lobster/.test(key)) tier = "lobster";
    else if (/spider|infest/.test(key)) tier = "spider";
    else if (/ultimate/.test(key)) tier = "ultimate_skeleton";
    else if (/greater/.test(key)) tier = "greater_skeleton";
    else tier = "skeleton";
  }
  const pool = summons[tier] ?? summons.skeleton ?? [];
  return pool.filter((id) => state[side]?.unitsById?.[id]);
}

/** Unit Raise Dead range (buildings use global / Infinity). */
function raiseDeadUnitRange(state, caster, ability) {
  const rawRange =
    ability.radius != null && Number.isFinite(Number(ability.radius))
      ? Number(ability.radius)
      : 900;
  return scaledSkillRange(state, rawRange, "castRange", caster.side);
}

/**
 * True when a living allied unit can spend Raise Dead on this corpse right
 * now (mana + CD). Buildings skip those corpses so necromancers still raise
 * during fights instead of losing every body to Skull Pile's global vacuum.
 */
function corpseReservedByReadyUnitRaiser(state, corpse, side) {
  for (const unit of state.units) {
    if (unit.side !== side || unit.hp <= 0) continue;
    const definition = unitStats(state, unit);
    const ability = (definition?.abilities ?? []).find(isRaiseDeadAbility);
    if (!ability) continue;
    if ((Number(unit.spellCds?.[ability.id]) || 0) > 0) continue;
    if ((Number(unit.mana) || 0) < (Number(ability.manaCost) || 0)) continue;
    if ((Number(unit.statuses?.stun) || 0) > 0) continue;
    const range = raiseDeadUnitRange(state, unit, ability);
    if (dist2(unit.x, unit.y, corpse.x, corpse.y) <= range) return true;
  }
  return false;
}

function tryRaiseDead(state, caster, ability) {
  // Buildings (Skull Pile / Skull Shrine): any corpse on the map.
  // Units (Necromancer): corpse in cast range (default CF ~900).
  const asBuilding = Boolean(buildingDefinition(state, caster));
  const range = asBuilding ? Infinity : raiseDeadUnitRange(state, caster, ability);
  let corpses = state.corpses.filter(
    (corpse) =>
      corpse.life > 0 &&
      dist2(caster.x, caster.y, corpse.x, corpse.y) <= range,
  );
  if (asBuilding) {
    corpses = corpses.filter(
      (corpse) => !corpseReservedByReadyUnitRaiser(state, corpse, caster.side),
    );
  } else {
    corpses = [...corpses].sort(byDistanceThenId(caster));
  }
  const pool = summonPoolFor(state, caster.side, ability);
  const count = Math.max(1, Number(ability.summonCount) || 1);
  if (!pool.length || corpses.length === 0) {
    return false;
  }
  if (!canCast(state, caster, ability, true)) return false;

  commitActiveAbilityCast(caster, ability);
  const toRaise = Math.min(count, corpses.length);
  for (let i = 0; i < toRaise; i += 1) {
    // Buildings pick a random remaining corpse; units take nearest first.
    const pickIndex = asBuilding
      ? Math.floor(state.rng() * corpses.length)
      : 0;
    const corpse = corpses.splice(pickIndex, 1)[0];
    if (!corpse) continue;
    const corpseIndex = state.corpses.findIndex((c) => c.id === corpse.id);
    if (corpseIndex < 0) continue;
    state.corpses.splice(corpseIndex, 1);
    const unitTypeId = pool[Math.floor(state.rng() * pool.length)] ?? pool[0];
    const summoned = createUnitAt(
      state,
      unitTypeId,
      caster.side,
      closestLane(state, corpse.y),
      corpse.x,
      corpse.y,
    );
    if (summoned) {
      summoned.justRevived = true;
      const bonusArmor = Number(ability.bonusArmor) || 0;
      const bonusDamage = Number(ability.bonusDamage) || 0;
      if (bonusArmor > 0 || bonusDamage > 0) {
        summoned.statuses ??= {};
        summoned.statuses[`${ability.id}:bonus`] = {
          remaining: 9999,
          armorBonus: bonusArmor,
          flatDamage: bonusDamage,
        };
      }
    }
    emitSkillFx(state, "resurrection", caster, summoned ?? corpse, 30);
  }
  return true;
}

function isVampireRaiseAbility(ability) {
  if (!ability) return false;
  const key = `${ability.id ?? ""} ${ability.name ?? ""}`.toLowerCase();
  return /raise_(lesser_)?vampire|raise\s+(lesser\s+)?vampire/.test(key);
}

function vampireRaiseSpawnId(state, killerSide, ability) {
  const key = `${ability.id ?? ""} ${ability.name ?? ""}`.toLowerCase();
  const summons =
    state[killerSide]?.roster?.assumptions?.summons ??
    state.human?.assumptions?.summons ??
    {};
  if (/lesser/.test(key)) {
    const pool = summons.lesser_vampire ?? ["summon_lesser_vampire"];
    return pool.find((id) => state[killerSide]?.unitsById?.[id]) ?? null;
  }
  const pool = summons.vampire ?? ["h01U"];
  return (
    pool.find((id) => state[killerSide]?.unitsById?.[id]) ??
    (state[killerSide]?.unitsById?.h01U ? "h01U" : null)
  );
}

/** Vampire / Vampire Lord: spawn from a living-unit kill (consumes the corpse). */
function tryVampireRaiseOnKill(state, killer, victim) {
  if (!killer || !victim || killer.side === victim.side) return false;
  if (victim.corpseCreated) return false;
  const definition = unitStats(state, killer);
  const ability = (definition?.abilities ?? []).find(isVampireRaiseAbility);
  if (!ability) return false;
  // Summons / already-raised thralls do not chain-raise.
  if (definition?.isSummon === true) return false;
  const spawnId = vampireRaiseSpawnId(state, killer.side, ability);
  if (!spawnId) return false;
  victim.corpseCreated = true;
  const summoned = createUnitAt(
    state,
    spawnId,
    killer.side,
    closestLane(state, victim.y),
    victim.x,
    victim.y,
  );
  if (summoned) {
    summoned.justRevived = true;
    emitSkillFx(state, "resurrection", killer, summoned, 28);
  }
  return Boolean(summoned);
}

function trySuddenDeath(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  target.hp = 0;
  emitSkillFx(state, "cast", building, target, 36);
  return true;
}

function tryTribalBlessing(state, building, ability) {
  const target = pickRandomLiving(allyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const dmg =
    Number(ability.bonusDamage) ||
    abilityNumericFromText(ability, [/\+(\d+)\s+damage/i]) ||
    20;
  const armor =
    Number(ability.armorBonus) ||
    abilityNumericFromText(ability, [/(\d+)\s+armor/i]) ||
    3;
  const asBonus =
    Number(ability.attackSpeedBonus) ||
    abilityNumericFromText(ability, [/(\d+(?:\.\d+)?)\s*%\s*attack/i]) / 100 ||
    0.2;
  const hpBonus =
    abilityNumericFromText(ability, [/(\d+)\s+hitpoints/i]) || 200;
  target.permanentEffects ??= {};
  const key = `${ability.id}:${building.id}`;
  if (!target.permanentEffects[key]) {
    target.permanentEffects[key] = true;
    target.maxHp += hpBonus;
    target.hp = Math.min(target.maxHp, target.hp + hpBonus);
  }
  target.statuses ??= {};
  target.statuses.tribal_blessing = {
    remaining: 9999,
    armorBonus: armor,
    attackSpeedBonus: asBonus,
    flatDamage: dmg,
    sourceId: building.id,
  };
  emitSkillFx(state, "buff", building, target, 28);
  return true;
}

function tryGlobalAllyBuff(state, building, ability) {
  const allies = allyUnits(state, building.side);
  if (!canCast(state, building, ability, allies.length > 0)) return false;
  commitActiveAbilityCast(building, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*seconds/i]) ||
    7.5;
  const asBonus =
    Number(ability.attackSpeedBonus) ||
    abilityNumericFromText(ability, [/(\d+(?:\.\d+)?)\s*%/i]) / 100 ||
    0.3;
  const healPerSec =
    Number(ability.healthRegenPerSecond) ||
    abilityNumericFromText(ability, [/(\d+(?:\.\d+)?)\s*hp\/s/i]) ||
    0;
  for (const ally of allies) {
    ally.statuses ??= {};
    if (healPerSec > 0) {
      ally.statuses.global_healing = {
        remaining: duration,
        healthRegenPerSecond: healPerSec,
        sourceId: building.id,
      };
    } else {
      ally.statuses.global_endurance = {
        remaining: duration,
        attackSpeedBonus: asBonus,
        sourceId: building.id,
      };
    }
    emitSkillFx(state, "buff", building, ally, 20);
  }
  return true;
}

function tryGlobalEnemyStun(state, building, ability) {
  const foes = enemyUnits(state, building.side);
  if (!canCast(state, building, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(building, ability);
  const duration =
    Number(ability.stunDuration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*seconds/i]) ||
    4;
  for (const foe of foes) {
    if (consumeInductedRageBlock(state, foe)) continue;
    if (hasCcImmunity(unitStats(state, foe))) continue;
    foe.statuses ??= {};
    foe.statuses.stun = Math.max(Number(foe.statuses.stun) || 0, duration);
  }
  emitSkillFx(state, "cast", building, building, 48);
  return true;
}

/**
 * Withering Touch (Pandaren's Withering Hall): burns up to `manaBurnCap`
 * mana from a target enemy and deals `manaBurnDamageMultiplier`× that amount
 * as spell damage, preferring targets above `priorityManaThreshold` mana.
 * Map-wide targeting (no range field authored), matching sibling special-
 * tower spells like `trySingleTargetSpell`/`tryHexUnit`.
 */
function tryWitheringTouch(state, building, ability) {
  const enemies = enemyUnits(state, building.side);
  const priority = enemies.filter(
    (unit) => (Number(unit.mana) || 0) > (Number(ability.priorityManaThreshold) || 100),
  );
  const target = pickRandomLiving(
    priority.length > 0 ? priority : enemies,
    state.rng,
  );
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  if (consumeInductedRageBlock(state, target)) {
    emitSkillFx(state, "cast", building, target, 28);
    return true;
  }
  const burn = Math.min(
    Number(ability.manaBurnCap) || 200,
    Math.max(0, Number(target.mana) || 0),
  );
  target.mana = Math.max(0, (Number(target.mana) || 0) - burn);
  const damage = burn * (Number(ability.manaBurnDamageMultiplier) || 2);
  if (damage > 0) applySpellDamage(state, building.side, damage, target);
  emitSkillFx(state, "cast", building, target, 28);
  return true;
}

/**
 * Call of Thunder (Pandaren's Thunderpaw Spire): arms a one-shot, side-wide
 * charge consumed by the next allied melee unit that lands a regular attack
 * (not a spell). No AoE radius is authored ("dealt around the target" has no
 * numeric footprint), so the bonus lands on the same target as bonus spell
 * damage rather than an invented-radius nova.
 */
function tryCallOfThunder(state, building, ability) {
  if (!canCast(state, building, ability, true)) return false;
  commitActiveAbilityCast(building, ability);
  state[building.side].pendingCallOfThunder = {
    minDamage: Number(ability.minDamage) || 75,
    maxDamage: Number(ability.maxDamage) || 300,
    airDamageFactor: Number.isFinite(Number(ability.airDamageFactor))
      ? Number(ability.airDamageFactor)
      : 0.5,
  };
  emitSkillFx(state, "cast", building, building, 32);
  return true;
}

/**
 * Consumes a pending Call of Thunder charge (if any) on the attacking side
 * when a unit's melee attack connects. Returns bonus spell damage already
 * applied to `victim`, or 0 if no charge was pending/eligible.
 */
function tryConsumeCallOfThunder(state, attackerSide, attackerEntity, stats, victim) {
  const charge = state[attackerSide]?.pendingCallOfThunder;
  if (!charge || !attackerEntity || usesProjectile(stats)) return 0;
  state[attackerSide].pendingCallOfThunder = null;
  const span = Math.max(0, charge.maxDamage - charge.minDamage);
  let bonus = charge.minDamage + state.rng() * span;
  if (unitStats(state, victim).isAir) bonus *= charge.airDamageFactor;
  if (bonus <= 0) return 0;
  applySpellDamage(state, attackerSide, bonus, victim);
  emitSkillFx(state, "cast", attackerEntity, victim, 30);
  return bonus;
}

/**
 * Static Shock (Elemental's Lightning line): whenever the victim takes
 * damage from a melee attacker, it has a chance to zap that specific
 * attacker with spell damage and a stun.
 */
function tryStaticShock(state, victim, attackerEntity, attackerStats) {
  if (effectiveRange(attackerStats, state.map?.width) > 128) return;
  const ability = (unitStats(state, victim)?.abilities ?? []).find(
    (a) => a.id === "static_shock",
  );
  if (!ability || !procSucceeds(ability.chance, state.rng)) return;
  const amount = Number(ability.damage) || 25;
  applySpellDamage(state, victim.side, amount, attackerEntity);
  const stun = Number(ability.stunDuration) || 0;
  if (
    stun > 0 &&
    attackerEntity.hp > 0 &&
    !hasCcImmunity(unitStats(state, attackerEntity))
  ) {
    attackerEntity.statuses ??= {};
    attackerEntity.statuses.stun = Math.max(
      Number(attackerEntity.statuses.stun) || 0,
      stun,
    );
  }
  emitSkillFx(state, "cast", victim, attackerEntity, 24);
}

/**
 * Poison Area (Orc Serpent Rock): AoE DoT around a random enemy — armor shred,
 * attack/move slow, and tick damage. Distinct from the instant-damage
 * earthquake/starfall family that shares the random-enemy area dispatcher.
 */
function tryPoisonArea(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*(?:range|aoe|area)/i]) ||
      300,
    "castRange",
    building.side,
  );
  for (const enemy of nearbyUnits(state, target.x, target.y, radius)) {
    if (
      enemy.side === building.side ||
      enemy.hp <= 0 ||
      dist2(target.x, target.y, enemy.x, enemy.y) > radius
    ) {
      continue;
    }
    if (
      (ability.groundOnly === true || /poison_area/i.test(ability.id)) &&
      unitStats(state, enemy)?.isAir
    ) {
      continue;
    }
    applyPoisonStatus(enemy, ability, building.side);
  }
  emitSkillFx(state, "cast", building, target, radius);
  return true;
}

/**
 * Onset of Winter (Northern World Freezer): tip names three frost orbs that
 * each strike a random enemy for 60 spell damage, chill nearby units (−30%
 * move/attack in 750 range), stun a random air unit, and freeze a random
 * ground unit. Stun/freeze durations are not published in object data — use
 * the same authored chillDuration (5s) already used for the chill component.
 */
function tryOnsetOfWinter(state, building, ability) {
  const enemies = enemyUnits(state, building.side).filter((unit) => unit.hp > 0);
  if (!canCast(state, building, ability, enemies.length > 0)) return false;
  commitActiveAbilityCast(building, ability);

  const orbCount = Math.max(1, Number(ability.orbCount) || 3);
  const damage = abilitySpellDamage(ability) || Number(ability.damage) || 60;
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius || 750,
    "castRange",
    building.side,
  );
  const chillDuration = Number(ability.chillDuration) || 5;
  const slowAmount = Number(ability.slowAmount) || 0.3;
  const ccDuration = Number(ability.ccDuration) || chillDuration;

  const pickUnique = (pool, count) => {
    const remaining = [...pool];
    const picked = [];
    while (remaining.length > 0 && picked.length < count) {
      const idx = Math.floor(state.rng() * remaining.length) % remaining.length;
      picked.push(remaining.splice(idx, 1)[0]);
    }
    return picked;
  };

  const orbTargets = pickUnique(enemies, orbCount);
  for (const target of orbTargets) {
    applySpellDamage(state, building.side, damage, target);
    for (const enemy of nearbyUnits(state, target.x, target.y, radius)) {
      if (
        enemy.side === building.side ||
        enemy.hp <= 0 ||
        dist2(target.x, target.y, enemy.x, enemy.y) > radius
      ) {
        continue;
      }
      if (hasCcImmunity(unitStats(state, enemy))) continue;
      enemy.statuses ??= {};
      enemy.statuses.slow = {
        remaining: Math.max(Number(enemy.statuses.slow?.remaining) || 0, chillDuration),
        moveSpeedFactor: 1 - slowAmount,
        attackSpeedFactor: 1 - slowAmount,
        sourceId: building.id,
      };
    }
    emitSkillFx(state, "cast", building, target, radius);
  }

  const airPool = enemies.filter((unit) => unitStats(state, unit)?.isAir);
  const groundPool = enemies.filter((unit) => !unitStats(state, unit)?.isAir);
  for (const air of pickUnique(airPool, orbCount)) {
    if (hasCcImmunity(unitStats(state, air))) continue;
    air.statuses ??= {};
    air.statuses.stun = Math.max(Number(air.statuses.stun) || 0, ccDuration);
  }
  for (const ground of pickUnique(groundPool, orbCount)) {
    if (hasCcImmunity(unitStats(state, ground))) continue;
    ground.statuses ??= {};
    ground.statuses.stun = Math.max(Number(ground.statuses.stun) || 0, ccDuration);
    ground.statuses.frozen = {
      remaining: Math.max(Number(ground.statuses.frozen?.remaining) || 0, ccDuration),
      dps: 0,
      sourceSide: building.side,
    };
  }
  return true;
}

/**
 * Building wave / corridor spells (e.g. Naga Tsunami): traveling capsule
 * from the building toward a random enemy (not a circle on that enemy).
 */
function tryShapedEnemyWaveSpell(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const facing = buildFacing(state, building, target);
  const shape = shapeFromAbility(ability, building, facing);
  if (!(shape.range > 0)) {
    shape.range = scaledSkillAoeRadius(
      state,
      ability.radius || 300,
      "castRange",
      building.side,
    );
  }
  let damage = abilitySpellDamage(ability);
  if (!(damage > 0)) damage = 120;
  const halfWidth =
    Number(shape.halfWidth) > 0
      ? Number(shape.halfWidth)
      : abilityHalfWidth(ability, shape.range);
  // Long WC3 travel (e.g. Tidal Wave Ucs3=12000) is clamped to the map edge
  // along facing so the corridor crosses the field toward the target.
  const toEdge = distanceToMapEdge(
    state,
    building.x,
    building.y,
    facing.ux,
    facing.uy,
  );
  let maxTravel = shape.range;
  if (ability.travelToMapEdge === true || Number(ability.range) >= 2000) {
    maxTravel = toEdge > 0 ? toEdge : shape.range;
  } else if (toEdge > 0) {
    maxTravel = Math.min(shape.range, toEdge);
  }
  spawnTravelingWave(state, {
    ox: building.x,
    oy: building.y,
    ux: facing.ux,
    uy: facing.uy,
    maxTravel,
    halfWidth,
    speed: abilityWaveSpeed(ability),
    damage,
    spell: true,
    side: building.side,
    groundOnly: ability.groundOnly === true,
    sourceId: building.id,
  });
  return true;
}

/**
 * Discrete pulse waves at a random enemy anchor (Elemental Rain / Meteor Shower).
 * Each wave deals `damage` in the circle; optional burn DoT on hit (meteor).
 */
function tryWavePulseAreaSpell(state, building, ability) {
  const airOnly = ability.airOnly === true;
  const groundOnly = ability.groundOnly === true;
  const pool = enemyUnits(state, building.side).filter((unit) => {
    const air = unitStats(state, unit)?.isAir === true;
    if (airOnly && !air) return false;
    if (groundOnly && air) return false;
    return true;
  });
  const target = pickRandomLiving(pool, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const waves = Math.max(1, Math.floor(Number(ability.waves) || 1));
  const duration = Math.max(0.05, Number(ability.duration) || 5);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius || 300,
    "castRange",
    building.side,
  );
  const pulseDamage = abilitySpellDamage(ability) || 30;
  state.hazards.push({
    kind: "wave_pulse",
    x: target.x,
    y: target.y,
    radius,
    side: building.side,
    remaining: duration,
    wavesLeft: waves,
    waveInterval: duration / waves,
    waveTimer: 0,
    pulseDamage,
    groundOnly,
    airOnly,
    burnDps: Number(ability.dotDps) || 0,
    burnDuration: Number(ability.dotDuration) || 0,
    dps: 0,
  });
  emitSkillFx(state, "cast", building, target, radius);
  return true;
}

/**
 * Elemental Rain: Monsoon (continuous ground DPS) or Blizzard (wave pulses).
 * Mode: ability.rainMode ("monsoon"|"blizzard") or 50/50 via rng (>=0.5 → monsoon).
 */
function tryElementalRain(state, building, ability) {
  const forced = String(ability.rainMode || "").toLowerCase();
  const useMonsoon =
    forced === "monsoon" || (forced !== "blizzard" && state.rng() >= 0.5);
  if (!useMonsoon) return tryWavePulseAreaSpell(state, building, ability);

  const pool = enemyUnits(state, building.side).filter(
    (unit) => unitStats(state, unit)?.isAir !== true,
  );
  const target = pickRandomLiving(pool, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const duration = Math.max(0.05, Number(ability.duration) || 5);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius || 300,
    "castRange",
    building.side,
  );
  const monsoonDps = Number(ability.monsoonDps) || 15;
  state.hazards.push({
    kind: "monsoon",
    x: target.x,
    y: target.y,
    radius,
    side: building.side,
    remaining: duration,
    groundOnly: true,
    airOnly: false,
    dps: monsoonDps,
  });
  emitSkillFx(state, "cast", building, target, radius);
  return true;
}

function tryRandomEnemyAreaSpell(state, building, ability) {
  // Authored corridor / wave shapes beat the legacy circular burst.
  if (
    ability.shape === "capsule" ||
    ability.shape === "wave" ||
    ability.shape === "expanding_cone" ||
    (ability.shape === "cone" && ability.area === "front")
  ) {
    return tryShapedEnemyWaveSpell(state, building, ability);
  }
  if (String(ability.id) === "elemental_rain") {
    return tryElementalRain(state, building, ability);
  }
  if (Number(ability.waves) > 0) {
    return tryWavePulseAreaSpell(state, building, ability);
  }
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*(?:range|aoe|area)/i]) ||
      300,
    "castRange",
    building.side,
  );
  const dps =
    Number(ability.dps) ||
    abilityNumericFromText(ability, [/(\d+(?:\.\d+)?)\s*dps/i]) ||
    0;
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*seconds/i]) ||
    0;
  let buildingFactor = Number(ability.buildingDamageFactor);
  if (!Number.isFinite(buildingFactor)) {
    const pct = abilityNumericFromText(ability, [
      /buildings?\s+receive\s+only\s+(\d+(?:\.\d+)?)\s*%/i,
      /deals?\s+only\s+(\d+(?:\.\d+)?)\s*%\s+damage\s+to\s+buildings/i,
    ]);
    buildingFactor = pct > 0 ? pct / 100 : NaN;
  }
  // Persistent zone spells (Starfall / Eruption): tick DPS over the duration
  // instead of front-loading dps×duration as one burst.
  if (
    dps > 0 &&
    duration > 0 &&
    (ability.persistentArea === true || /starfall|eruption/i.test(ability.id))
  ) {
    state.hazards.push({
      x: target.x,
      y: target.y,
      radius,
      dps,
      remaining: duration,
      side: building.side,
      groundOnly: ability.groundOnly === true,
      buildingDamageFactor: Number.isFinite(buildingFactor) ? buildingFactor : null,
      maxTargets: Number(ability.maxTargets) || 0,
    });
    emitSkillFx(state, "cast", building, target, radius);
    return true;
  }
  let damage = abilitySpellDamage(ability);
  if (!(damage > 0)) {
    // DPS × duration fallback for non-persistent area bursts.
    damage = dps > 0 && duration > 0 ? dps * duration : 120;
  }
  for (const enemy of nearbyUnits(state, target.x, target.y, radius)) {
    if (
      enemy.side === building.side ||
      enemy.hp <= 0 ||
      dist2(target.x, target.y, enemy.x, enemy.y) > radius
    ) {
      continue;
    }
    if (
      /earthquake|tsunami|elemental_rain/i.test(ability.id) &&
      unitStats(state, enemy)?.isAir
    ) {
      continue;
    }
    if (/meteor_shower/i.test(ability.id) && !unitStats(state, enemy)?.isAir) {
      continue;
    }
    const landed = applySpellDamage(state, building.side, damage, enemy);
    // Chill (e.g. Northern's World Freezer/Onset of Winter): explicit
    // chillDuration/slowAmount fields take priority over the legacy
    // regex-only heuristic below, so newly authored abilities aren't stuck
    // with its hardcoded 3s/50% guesses. Skipped when Inducted Rage (or
    // spell immunity) blocked the hit.
    if (
      landed &&
      (Number(ability.chillDuration) > 0 ||
        /earthquake|poison|slow|chill/i.test(
          `${ability.id} ${ability.rawDescription}`,
        ))
    ) {
      enemy.statuses ??= {};
      enemy.statuses.slow = {
        remaining: Number(ability.chillDuration) || 3,
        moveSpeedFactor: 1 - (Number(ability.slowAmount) || 0.5),
        attackSpeedFactor: 1 - (Number(ability.slowAmount) || 0),
        sourceId: building.id,
      };
    }
  }
  emitSkillFx(state, "cast", building, target, radius);
  return true;
}

function trySingleTargetSpell(state, building, ability) {
  const enemies = enemyUnits(state, building.side);
  // Touch of Pain: "prioritizes wounded units" — prefer the (random) pool of
  // damaged enemies over the full living roster; fall back to anyone if none
  // are wounded.
  const pool =
    ability.prioritizeWounded === true
      ? enemies.filter((u) => u.hp < (Number(u.maxHp) || u.hp))
      : [];
  const target = pickRandomLiving(pool.length > 0 ? pool : enemies, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const damage = abilitySpellDamage(ability) || 180;
  const landed = applySpellDamage(state, building.side, damage, target);
  // Light Beam (Elf Obelisk of Light): also strips every status effect (buffs
  // and debuffs alike) from the target, on top of the spell damage — an
  // explicit `dispel` flag keeps this from leaking into sibling abilities
  // (touch_of_pain/frost_bolt/discharge) that share this same generic caster.
  if (landed && ability.dispel === true && target?.hp > 0) {
    target.statuses = {};
  }
  // Touch of Pain: kill-triggered Ghost of Sorrow spawn (spawnOnKill unit id).
  if (landed && ability.spawnOnKill && target?.hp <= 0) {
    createUnitAt(
      state,
      ability.spawnOnKill,
      building.side,
      closestLane(state, target.y),
      target.x,
      target.y,
    );
  }
  emitSkillFx(state, "cast", building, target, 28);
  return true;
}

/**
 * Forgotten One — Tentacle Prison: summon N Raised Tentacles in a ring around
 * a random enemy. Combat stats come from war3map.w3u n01C (not CFDE API).
 */
function tryTentaclePrison(state, building, ability) {
  const unitTypeId = ability.summonUnitId ?? ability.summonPool?.[0];
  const count = Math.max(1, Number(ability.summonCount) || 6);
  if (!unitTypeId || !state[building.side]?.unitsById?.[unitTypeId]) {
    return false;
  }
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);

  // Presentation ring only — CFDE/object data do not publish a spawn radius.
  // Match tryUnitSummon's 18wu lateral spacing so six tentacles sit around the
  // anchor without stacking on one pixel.
  const ring = 18 * (count / (2 * Math.PI));
  const lane = closestLane(state, target.y);
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count;
    const summoned = createUnitAt(
      state,
      unitTypeId,
      building.side,
      lane,
      target.x + Math.cos(angle) * ring,
      target.y + Math.sin(angle) * ring,
      { buildingId: building.defId, mark: buildingDefinition(state, building)?.hotkey ?? "?" },
    );
    if (summoned) summoned.justRevived = true;
  }
  emitSkillFx(state, "resurrection", building, target, 32);
  return true;
}

/**
 * Freezing Blast (Northern's Chilling Mushroom): unlike every other
 * building-active in the `tryRandomEnemyAreaSpell` family, this is a
 * single-target bolt restricted to AIR units only ("Freezes an air unit"),
 * with a stun (not a chill/slow) and no AoE at all.
 */
function tryFreezeAirUnit(state, building, ability) {
  const candidates = enemyUnits(state, building.side).filter(
    (unit) => unit.hp > 0 && unitStats(state, unit)?.isAir,
  );
  const target = pickRandomLiving(candidates, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const damage = abilitySpellDamage(ability) || 150;
  const stunDuration =
    Number(ability.stunDuration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    2.5;
  const landed = applySpellDamage(state, building.side, damage, target);
  if (landed && target.hp > 0 && !hasCcImmunity(unitStats(state, target))) {
    target.statuses ??= {};
    target.statuses.stun = Math.max(Number(target.statuses.stun) || 0, stunDuration);
  }
  emitSkillFx(state, "cast", building, target, 24);
  return true;
}

function tryHexUnit(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  if (consumeInductedRageBlock(state, target)) {
    emitSkillFx(state, "cast", building, target, 32);
    return true;
  }
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*seconds/i]) ||
    45;
  const targetStats = unitStats(state, target);
  // Spell Reduction / Resistant Skin: immune to Hex (and similar "certain spells").
  if (!hasCcImmunity(targetStats) && !blocksCertainSpells(targetStats)) {
    target.statuses ??= {};
    target.statuses.stun = Math.max(Number(target.statuses.stun) || 0, duration);
  }
  emitSkillFx(state, "cast", building, target, 32);
  return true;
}

function hasActiveEnergyShield(entity) {
  const shield = entity?.statuses?.energy_shield;
  return !!(
    shield &&
    (Number(shield.remaining) || 0) > 0 &&
    shield.blocksBuildingAbility !== false
  );
}

/** @deprecated alias — prefer hasActiveEnergyShield / resolveEnergyShieldHit */
function hasBlockingEnergyShield(entity) {
  return hasActiveEnergyShield(entity);
}

/**
 * Mech Energy / Greater Energy Shield vs a negative building ability.
 * Returns "blocked" (effect cancelled, charge spent, maybe heal),
 * "pierced" (eraser: shield removed without heal; caller still applies effect),
 * or false (no shield).
 */
function resolveEnergyShieldHit(state, entity, options = {}) {
  if (!hasActiveEnergyShield(entity)) return false;
  const shield = entity.statuses.energy_shield;
  const eraser = options.eraser === true;

  if (eraser) {
    delete entity.statuses.energy_shield;
    emitSkillFx(state, "purify", entity, entity, 28);
    return "pierced";
  }

  const charges = Math.max(1, Number(shield.charges) || 1);
  const maxCharges = Math.max(charges, Number(shield.maxCharges) || charges);
  const isFirstBlock = charges >= maxCharges;
  if (shield.healOnFirstBlock && isFirstBlock && Number(entity.maxHp) > 0) {
    const pct = Number(shield.healPercent) || 0.25;
    entity.hp = Math.min(
      entity.maxHp,
      entity.hp + entity.maxHp * pct,
    );
  }

  if (charges <= 1) {
    delete entity.statuses.energy_shield;
  } else {
    shield.charges = charges - 1;
  }
  emitSkillFx(state, "buff", entity, entity, 28);
  return "blocked";
}

function tryControlEnemy(state, building, ability) {
  const candidates = enemyUnits(state, building.side).filter(
    (unit) =>
      unit.hp > 0 &&
      unitStats(state, unit)?.isLegendary !== true &&
      !blocksCertainSpells(unitStats(state, unit)),
  );
  const target = pickRandomLiving(candidates, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  if (resolveEnergyShieldHit(state, target) === "blocked") {
    emitSkillFx(state, "buff", building, target, 32);
    return true;
  }
  if (consumeInductedRageBlock(state, target)) {
    emitSkillFx(state, "buff", building, target, 32);
    return true;
  }
  target.side = building.side;
  target.pathPhase = "march";
  target.target = null;
  emitSkillFx(state, "buff", building, target, 32);
  return true;
}

function tryDisableEnemyBuilding(state, building, ability) {
  const enemySide = building.side === "player" ? "ai" : "player";
  const candidates = state[enemySide].buildings.filter((b) => b.hp > 0);
  if (!canCast(state, building, ability, candidates.length > 0)) {
    return false;
  }
  commitActiveAbilityCast(building, ability);
  const target = pickRandomLiving(candidates, state.rng);
  if (resolveEnergyShieldHit(state, target) === "blocked") {
    emitSkillFx(state, "buff", building, target, 40);
    return true;
  }
  // Hell's Fist: tooltip minutes; fall back to a long disable for MVP.
  const minutes = abilityNumericFromText(ability, [/(\d+)\s+minutes/i]);
  const duration = minutes > 0 ? minutes * 60 : 360;
  const damage = abilitySpellDamage(ability) || 400;
  target.statuses ??= {};
  target.statuses.disabled = Math.max(
    Number(target.statuses.disabled) || 0,
    duration,
  );
  target.hp = Math.max(1, target.hp - damage);
  emitSkillFx(state, "cast", building, target, 40);
  return true;
}

/**
 * Frost Bolt / Greater Frost Bolt (Northern's Frost Launcher / Greater
 * Frost Launcher): unlike every other building-active spell, these
 * explicitly target a random enemy STRUCTURE ("Launches a frost bolt at a
 * random enemy structure"), not a unit. Both deal chaos damage and disable
 * ("freezes") the structure — reusing the generic `disabled` building
 * status from `tryDisableEnemyBuilding` (blocks casts/production/attacks).
 * Greater Frost Bolt additionally has an AoE ("freezes everything in 200
 * range") that also disables/damages any enemy UNITS caught in it.
 *
 * "Unable to target buildings under power plant effect" refers to a
 * cross-race Mech mechanic not implemented anywhere in this engine —
 * intentionally left out of scope rather than invented.
 */
function tryFreezeStructure(state, building, ability) {
  const enemySide = building.side === "player" ? "ai" : "player";
  const candidates = state[enemySide].buildings.filter((b) => b.hp > 0);
  const target = pickRandomLiving(candidates, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);

  const damage = Number(ability.damage) || abilitySpellDamage(ability) || 50;
  const freezeDuration = Number(ability.freezeDuration) || 10;
  const aoeRaw = Number(ability.radius) || 0;

  castSpellMissile(state, {
    from: building,
    target,
    side: building.side,
    profileId: "frost_orb",
    intendedType: "building",
    onImpact: (game, projectile) => {
      const live = game[enemySide].buildings.find(
        (b) => b.id === target.id && b.hp > 0,
      );
      const ix = live?.x ?? projectile.tx;
      const iy = live?.y ?? projectile.ty;

      const freezeBuilding = (b) => {
        b.statuses ??= {};
        b.statuses.disabled = Math.max(
          Number(b.statuses.disabled) || 0,
          freezeDuration,
        );
        applyDamageToTarget(
          game,
          building.side,
          { damage, attackType: "chaos" },
          { type: "building", id: b.id, side: b.side },
        );
      };

      if (live) {
        if (resolveEnergyShieldHit(game, live) === "blocked") {
          emitSkillFx(game, "buff", building, live, 28);
          return;
        }
        freezeBuilding(live);
      } else if (!(aoeRaw > 0)) {
        return;
      }

      if (aoeRaw > 0) {
        const radius = scaledSkillAoeRadius(
          game,
          aoeRaw,
          "castRange",
          building.side,
        );
        for (const b of game[enemySide].buildings) {
          if (b.id === live?.id || b.hp <= 0) continue;
          if (dist2(ix, iy, b.x, b.y) > radius) continue;
          if (resolveEnergyShieldHit(game, b) === "blocked") continue;
          freezeBuilding(b);
        }
        for (const unit of nearbyUnits(game, ix, iy, radius)) {
          if (unit.side === building.side || unit.hp <= 0) continue;
          if (dist2(ix, iy, unit.x, unit.y) > radius) continue;
          if (resolveEnergyShieldHit(game, unit) === "blocked") continue;
          const landed = applySpellDamage(game, building.side, damage, unit);
          if (
            landed &&
            unit.hp > 0 &&
            !hasCcImmunity(unitStats(game, unit))
          ) {
            unit.statuses ??= {};
            unit.statuses.stun = Math.max(
              Number(unit.statuses.stun) || 0,
              freezeDuration,
            );
          }
        }
        emitSkillFx(game, "cast", building, live ?? { x: ix, y: iy }, radius);
      } else {
        emitSkillFx(game, "cast", building, live, 28);
      }
    },
  });
  return true;
}

function tryEraseUnitType(state, building, ability) {
  const seed = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, seed != null)) return false;
  commitActiveAbilityCast(building, ability);
  const defId = seed.defId;
  for (const unit of [...state.units]) {
    if (unit.side === seed.side && unit.defId === defId && unit.hp > 0) {
      // Eraser pierces Energy Shield: removes it without the Greater heal, then kills.
      resolveEnergyShieldHit(state, unit, { eraser: true });
      if (consumeInductedRageBlock(state, unit)) continue;
      unit.hp = 0;
    }
  }
  emitSkillFx(state, "cast", building, seed, 48);
  return true;
}

/**
 * Resistance of the Wilderness (Nightelf Obelisk of Wilderness): permanently
 * blesses one random ally with spell damage reduction plus a chance to shave
 * a flat amount off incoming attack damage. Prefers allies that don't
 * already carry the buff ("extra chance to target units that don't have the
 * buff yet") before falling back to any living ally.
 */
function tryResistanceOfTheWilderness(state, building, ability) {
  const allies = allyUnits(state, building.side);
  const unbuffed = allies.filter((unit) => !unit.statuses?.wilderness_resist);
  const target = pickRandomLiving(unbuffed.length ? unbuffed : allies, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const spellRes = Number(ability.spellDamageReduction) || 0.5;
  const chance =
    Number(ability.chance) ||
    abilityNumericFromText(ability, [/(\d+(?:\.\d+)?)\s*%\s*chance/i]) / 100 ||
    0.4;
  const flatReduction =
    Number(ability.flatReduction) ||
    abilityNumericFromText(ability, [
      /reduce\s+incoming\s+attack\s+damage\s+by\s+(\d+(?:\.\d+)?)/i,
    ]) ||
    40;
  target.statuses ??= {};
  target.statuses.wilderness_resist = {
    remaining: 9999,
    spellDamageReduction: spellRes,
    chance,
    flatReduction,
    sourceId: building.id,
  };
  emitSkillFx(state, "buff", building, target, 28);
  return true;
}

/**
 * Moonshine Blessing (Nightelf Silver Glade): arms a side-wide trigger — the
 * next ally hit by a normal attack (not a spell) radiates a burst that heals
 * HP/mana and grants armor to nearby allies. `triggerMoonshineBlessing`
 * (called from `applyRawDamageToUnit`) consumes the armed trigger.
 */
function tryArmMoonshineBlessing(state, building, ability) {
  const hasAllies = allyUnits(state, building.side).length > 0;
  if (!canCast(state, building, ability, hasAllies)) return false;
  commitActiveAbilityCast(building, ability);
  state[building.side].pendingMoonshineBlessing = {
    heal: Number(ability.heal) || 175,
    manaRestore: Number(ability.manaRestore) || 50,
    armorBonus: Number(ability.armorBonus) || 6,
    duration: Number(ability.buffDuration) || 6,
    radius: Number(ability.radius) || 300,
    sourceId: building.id,
  };
  emitSkillFx(state, "cast", building, building, 24);
  return true;
}

function triggerMoonshineBlessing(state, center, blessing) {
  const radius = scaledAoeRadius(blessing.radius);
  for (const ally of nearbyUnits(state, center.x, center.y, radius)) {
    if (
      ally.side !== center.side ||
      ally.hp <= 0 ||
      dist2(center.x, center.y, ally.x, ally.y) > radius
    ) {
      continue;
    }
    ally.hp = Math.min(ally.maxHp, ally.hp + blessing.heal);
    if (typeof ally.maxMana === "number") {
      ally.mana = Math.min(ally.maxMana, (Number(ally.mana) || 0) + blessing.manaRestore);
    }
    ally.statuses ??= {};
    ally.statuses.moonshine_blessing = {
      remaining: blessing.duration,
      armorBonus: blessing.armorBonus,
      sourceId: blessing.sourceId,
    };
  }
  emitSkillFx(state, "buff", center, center, radius);
}

function tryEnergyShield(state, building, ability) {
  // Prefer friendly units without a shield ("extra chance"), then any ally unit,
  // then buildings.
  const units = allyUnits(state, building.side).filter((u) => u.hp > 0);
  const unshielded = units.filter((u) => !hasActiveEnergyShield(u));
  const unitPool = unshielded.length ? unshielded : units;
  const targets = unitPool.length
    ? unitPool
    : state[building.side].buildings.filter((b) => b.hp > 0);
  const target = pickRandomLiving(targets, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const isGreater = ability.id === "greater_energy_shield";
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*seconds/i]) ||
    12;
  const armor =
    Number(ability.armorBonus) ||
    abilityNumericFromText(ability, [/\+(\d+)\s+armor/i]) ||
    (isGreater ? 4 : 2);
  const charges =
    Number(ability.blockCharges) || (isGreater ? 2 : 1);
  target.statuses ??= {};
  target.statuses.energy_shield = {
    remaining: duration,
    armorBonus: armor,
    charges,
    maxCharges: charges,
    healOnFirstBlock:
      ability.healOnFirstBlock === true || isGreater,
    // Tip does not publish heal amount — 25% max HP is a documented approx.
    healPercent: Number(ability.healPercent) || 0.25,
    blocksBuildingAbility: true,
    sourceId: building.id,
  };
  emitSkillFx(state, "buff", building, target, 40);
  return true;
}

function tryBanish(state, building, ability) {
  const candidates = enemyUnits(state, building.side).filter(
    (unit) => unit.hp > 0,
  );
  const target = pickRandomLiving(candidates, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  if (resolveEnergyShieldHit(state, target) === "blocked") {
    emitSkillFx(state, "buff", building, target, 32);
    return true;
  }
  if (consumeInductedRageBlock(state, target)) {
    emitSkillFx(state, "cast", building, target, 32);
    return true;
  }
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    10;
  target.statuses ??= {};
  // Ethereal: cannot attack, may still cast; takes amplified damage.
  target.statuses.ethereal = {
    remaining: duration,
    damageTakenBonus: 0.66,
    sourceId: building.id,
  };
  emitSkillFx(state, "cast", building, target, 32);
  return true;
}

function tryReplenishAlly(state, building, ability) {
  const allies = allyUnits(state, building.side).filter(
    (u) => u.hp < u.maxHp || (u.maxMana > 0 && u.mana < u.maxMana),
  );
  allies.sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp);
  const target = allies[0] ?? null;
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const heal =
    abilityNumericFromText(ability, [/(\d+)\s+hitpoints/i]) || 175;
  const mana =
    abilityNumericFromText(ability, [/(\d+)\s+manapoints/i]) || 40;
  target.hp = Math.min(target.maxHp, target.hp + heal);
  if (target.maxMana > 0) {
    target.mana = Math.min(target.maxMana, (Number(target.mana) || 0) + mana);
  }
  emitSkillFx(state, "buff", building, target, 28);
  return true;
}

/**
 * Enchantment (Elemental's Obelisk of Elements): grants one of four fixed
 * buffs — Blazing Weapon (splash true damage), Lightning Speed (attack +
 * move speed), Rock Shield (armor), Soothing Mist (one-time heal) — to a
 * random ally that doesn't already carry any of them. Sub-effect numbers
 * live as separate sibling abilities on the same building definition.
 */
function tryEnchantment(state, building, ability) {
  const definition = buildingDefinition(state, building);
  const subAbilities = definition?.abilities ?? [];
  const findSub = (id) => subAbilities.find((a) => a.id === id) ?? null;

  const unenchanted = (unit) =>
    !unit.statuses?.enchantment_effect && !unit.statuses?.blazing_weapon;
  const allies = allyUnits(state, building.side);
  const candidates = allies.filter(unenchanted);
  const target = pickRandomLiving(
    candidates.length ? candidates : allies,
    state.rng,
  );
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);

  const effects = ["blazing_weapon", "lightning_speed", "rock_shield", "soothing_mist"];
  const chosen = effects[Math.floor(state.rng() * effects.length)];
  target.statuses ??= {};

  if (chosen === "blazing_weapon") {
    const sub = findSub("blazing_weapon");
    target.statuses.blazing_weapon = {
      remaining: 9999,
      radius: Number(sub?.radius) || 250,
      damageFraction: Number(sub?.damageFraction) || 0.5,
      sourceId: building.id,
    };
  } else if (chosen === "lightning_speed") {
    const sub = findSub("lightning_speed");
    target.statuses.enchantment_effect = {
      remaining: 9999,
      attackSpeedBonus: Number(sub?.attackSpeedBonus) || 0.7,
      moveSpeedFactor: 1 + (Number(sub?.moveSpeedBonus) || 0.15),
      sourceId: building.id,
    };
  } else if (chosen === "rock_shield") {
    const sub = findSub("rock_shield");
    target.statuses.enchantment_effect = {
      remaining: 9999,
      armorBonus: Number(sub?.armorBonus) || 15,
      sourceId: building.id,
    };
  } else {
    const sub = findSub("soothing_mist");
    const minMissing = Number(sub?.minMissingHp) || 350;
    if (target.maxHp - target.hp >= minMissing) {
      target.hp = Math.min(target.maxHp, target.hp + (Number(sub?.heal) || 450));
    }
    target.statuses.enchantment_effect = { remaining: 9999, sourceId: building.id };
  }

  emitSkillFx(state, "buff", building, target, 28);
  return true;
}

function trySnowfall(state, building, ability) {
  const anchor = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, anchor != null)) return false;
  commitActiveAbilityCast(building, ability);
  const radius = scaledSkillAoeRadius(state, 300, "castRange", building.side);
  const duration =
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) || 8;
  for (const ally of nearbyUnits(state, anchor.x, anchor.y, radius)) {
    if (
      ally.side !== building.side ||
      ally.hp <= 0 ||
      dist2(anchor.x, anchor.y, ally.x, ally.y) > radius
    ) {
      continue;
    }
    ally.statuses ??= {};
    ally.statuses.snowfall = {
      remaining: duration,
      damageTakenReduction: 0.2,
      sourceId: building.id,
    };
  }
  emitSkillFx(state, "cast", building, anchor, radius);
  return true;
}

/**
 * Temple of Storm's Global Sandstorm: a map-wide (non-targeted) debuff on
 * every ground enemy — CFDE map data excludes "air" from this ability's
 * target filter, so flying units are untouched.
 */
function tryGlobalSandstorm(state, building, ability) {
  const foes = enemyUnits(state, building.side).filter(
    (unit) => !unitStats(state, unit)?.isAir,
  );
  if (!canCast(state, building, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(building, ability);
  const duration = Number(ability.duration) || 6;
  const dps = Number(ability.dps) || 20;
  const slowFactor = 1 - (Number(ability.moveSpeedReduction) || 0.3);
  const asFactor = 1 - (Number(ability.attackSpeedReduction) || 0.3);
  const missChance = Number(ability.missChance) || 0.65;
  for (const foe of foes) {
    if (consumeInductedRageBlock(state, foe)) continue;
    foe.statuses ??= {};
    foe.statuses.poison = {
      remaining: Math.max(Number(foe.statuses.poison?.remaining) || 0, duration),
      dps,
      sourceSide: building.side,
    };
    foe.statuses.slow = {
      remaining: Math.max(Number(foe.statuses.slow?.remaining) || 0, duration),
      moveSpeedFactor: slowFactor,
      attackSpeedFactor: asFactor,
      sourceId: building.id,
    };
    foe.statuses.sandcloud = {
      remaining: Math.max(Number(foe.statuses.sandcloud?.remaining) || 0, duration),
      missChance,
      sourceId: building.id,
    };
  }
  emitSkillFx(state, "cast", building, building, 64);
  return true;
}

/**
 * Sacred Peyote's Hallucinogenic: spawns an ally-side illusion cloned from a
 * random living enemy's stats. Illusions deal 125% damage, take 75% damage,
 * grant no bounty when killed, and expire after `duration` seconds.
 */
function tryHallucinogenic(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  const sourceDef = unitDefinition(state, target);
  if (!sourceDef) return false;
  commitActiveAbilityCast(building, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/last(?:s)?\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    60;
  const illusion = createUnitAt(
    state,
    sourceDef.id,
    building.side,
    closestLane(state, building.y),
    building.x,
    building.y,
    { definitionOverride: sourceDef, mark: "I" },
  );
  if (illusion) {
    illusion.isIllusion = true;
    illusion.statuses ??= {};
    illusion.statuses.illusion = {
      remaining: duration,
      damageBonus: Number(ability.outgoingDamageBonus) || 0.25,
      damageTakenReduction: Number(ability.damageTakenReduction) || 0.25,
    };
  }
  emitSkillFx(state, "cast", building, illusion ?? building, 32);
  return true;
}

/**
 * Call of Nature (Ancient of Wonders): summons forest-spirit wisps
 * (Force of Nature A0DU → h06B / nature_wisp). Count/duration from map;
 * death explosion + stun chance from the building tooltip.
 */
function tryCallOfNature(state, building, ability) {
  const unitTypeId = ability.summonUnitId ?? "nature_wisp";
  if (!state[building.side]?.unitsById?.[unitTypeId]) return false;
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const count = Math.max(1, Number(ability.summonCount) || 10);
  const lifetime =
    Number(ability.summonDuration) ||
    abilityNumericFromText(ability, [/last(?:s)?\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    20;
  const lane = closestLane(state, target.y);
  const ring = 18 * (count / (2 * Math.PI));
  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count;
    const summoned = createUnitAt(
      state,
      unitTypeId,
      building.side,
      lane,
      target.x + Math.cos(angle) * ring,
      target.y + Math.sin(angle) * ring,
      {
        buildingId: building.defId,
        mark: buildingDefinition(state, building)?.hotkey ?? "?",
      },
    );
    if (summoned) {
      summoned.justRevived = true;
      summoned.lifetime = lifetime;
      summoned.isSummon = true;
    }
  }
  emitSkillFx(state, "resurrection", building, target, 32);
  return true;
}

/**
 * Cyclone (Ancient of Gale): wandering tornado hazard — DPS + slow in AoE
 * for a fixed duration. Buildings take a reduced fraction of the DPS.
 */
function tryCyclone(state, building, ability) {
  const target = pickRandomLiving(enemyUnits(state, building.side), state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius || 250,
    "castRange",
    building.side,
  );
  const duration = Number(ability.duration) || 7;
  const dps = Number(ability.dps) || 40;
  const slowAmount = Number(ability.slowAmount) || 0.25;
  const buildingFactor = Number(ability.buildingDamageFactor) || 0.5;
  state.hazards.push({
    x: target.x,
    y: target.y,
    radius,
    dps,
    remaining: duration,
    side: building.side,
    groundOnly: false,
    slowAmount,
    buildingDamageFactor: buildingFactor,
    kind: "cyclone",
    // Wander speed in combat space (authored CF wu/s × COMBAT_RANGE_SCALE).
    moveSpeed:
      (Number(ability.moveSpeed) > 0 ? Number(ability.moveSpeed) : 220) *
      COMBAT_RANGE_SCALE,
    wanderAngle: state.rng() * Math.PI * 2,
    wanderTimer: 0,
  });
  // Immediate slow pulse so the first tick isn't empty.
  for (const enemy of nearbyUnits(state, target.x, target.y, radius)) {
    if (
      enemy.side === building.side ||
      enemy.hp <= 0 ||
      dist2(target.x, target.y, enemy.x, enemy.y) > radius
    ) {
      continue;
    }
    if (hasCcImmunity(unitStats(state, enemy))) continue;
    enemy.statuses ??= {};
    enemy.statuses.slow = {
      remaining: Math.max(Number(enemy.statuses.slow?.remaining) || 0, duration),
      moveSpeedFactor: 1 - slowAmount,
      attackSpeedFactor: 1 - slowAmount,
      sourceId: building.id,
    };
  }
  emitSkillFx(state, "cast", building, target, radius);
  return true;
}

function dispatchBuildingAbility(state, building, ability) {
  const id = String(ability.id ?? "");
  // Human Artillery shots are driven by tower attack, not this active.
  if (id === "artillery_fire" && buildingDefinition(state, building)?.tower) {
    return false;
  }
  if (ability.id === "holy_power") return tryHolyPower(state, building, ability);
  if (ability.id === "purify") return tryPurify(state, building, ability);
  if (isRaiseDeadAbility(ability)) return tryRaiseDead(state, building, ability);
  if (id === "sudden_death") return trySuddenDeath(state, building, ability);
  if (id === "tribal_blessing") return tryTribalBlessing(state, building, ability);
  if (id === "global_endurance" || id === "global_healing") {
    return tryGlobalAllyBuff(state, building, ability);
  }
  if (id === "global_stasis") return tryGlobalEnemyStun(state, building, ability);
  if (id === "enchantment") return tryEnchantment(state, building, ability);
  if (id === "global_sandstorm") return tryGlobalSandstorm(state, building, ability);
  if (id === "hallucinogenic") return tryHallucinogenic(state, building, ability);
  if (id === "withering_touch") return tryWitheringTouch(state, building, ability);
  if (id === "call_of_thunder") return tryCallOfThunder(state, building, ability);
  if (id === "poison_area") return tryPoisonArea(state, building, ability);
  if (id === "call_of_nature") return tryCallOfNature(state, building, ability);
  if (id === "cyclone") return tryCyclone(state, building, ability);
  if (id === "onset_of_winter") return tryOnsetOfWinter(state, building, ability);
  if (
    /earthquake|tsunami|starfall|eruption|elemental_rain|meteor_shower|present_of_chaos/.test(
      id,
    )
  ) {
    return tryRandomEnemyAreaSpell(state, building, ability);
  }
  if (id === "tentacle_prison") return tryTentaclePrison(state, building, ability);
  if (id === "freezing_blast") return tryFreezeAirUnit(state, building, ability);
  if (
    id === "light_beam" ||
    id === "touch_of_pain" ||
    id === "discharge"
  ) {
    return trySingleTargetSpell(state, building, ability);
  }
  if (id === "frost_bolt" || id === "greater_frost_bolt") {
    return tryFreezeStructure(state, building, ability);
  }
  if (id === "hex") return tryHexUnit(state, building, ability);
  if (id === "control_enemy") return tryControlEnemy(state, building, ability);
  if (id === "hell_s_fist") return tryDisableEnemyBuilding(state, building, ability);
  if (id === "erase") return tryEraseUnitType(state, building, ability);
  if (id === "resistance_of_the_wilderness") {
    return tryResistanceOfTheWilderness(state, building, ability);
  }
  if (id === "moonshine_blessing") {
    return tryArmMoonshineBlessing(state, building, ability);
  }
  if (/energy_shield/.test(id)) return tryEnergyShield(state, building, ability);
  if (id === "banish") return tryBanish(state, building, ability);
  if (id === "replenishment") return tryReplenishAlly(state, building, ability);
  if (id === "snowfall") return trySnowfall(state, building, ability);
  return false;
}

function tryAutomaticBuildingCast(state, building) {
  if (isBuildingDisabled(building)) return false;
  const definition = buildingDefinition(state, building);
  for (const ability of definition?.abilities ?? []) {
    if (ability.type !== "active") continue;
    const previousContext = state.buildingAbilityContext;
    state.buildingAbilityContext = { building, ability };
    try {
      if (dispatchBuildingAbility(state, building, ability)) return true;
    } finally {
      state.buildingAbilityContext = previousContext;
    }
  }
  return false;
}

function isHealingWaveAbility(ability) {
  const id = String(ability?.id ?? "");
  if (id === "healing_wave") return true;
  // Map-authored chain heal: first-target amount + per-bounce falloff.
  return (
    Number(ability?.firstTargetHeal) > 0 &&
    Number(ability?.maxTargets) > 1 &&
    Number.isFinite(Number(ability?.healReductionPerBounce))
  );
}

function tryUnitHeal(state, caster, ability) {
  const range = scaledSkillRange(
    state,
    Number.isFinite(Number(ability.castRange))
      ? Number(ability.castRange)
      : ability.radius,
    "castRange",
    caster.side,
  );
  const allies = nearbyUnits(state, caster.x, caster.y, range)
    .filter(
      (unit) =>
        unit.id !== caster.id &&
        unit.side === caster.side &&
        unit.hp > 0 &&
        unit.hp < unit.maxHp &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= range,
    )
    .sort(byDistanceThenId(caster));
  const target = allies[0] ?? null;
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);

  // Rejuvenation (Nature Furbolgs): heal over time, not an instant burst.
  if (/^rejuvenation$/.test(String(ability.id ?? ""))) {
    const duration =
      Number(ability.duration) ||
      abilityNumericFromText(ability, [/over\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
      10;
    const total =
      Number(ability.heal) ||
      abilityNumericFromText(ability, [/Heals?\s+(\d+)/i]) ||
      200;
    const perSec =
      Number(ability.healthRegenPerSecond) ||
      (duration > 0 ? total / duration : total);
    target.statuses ??= {};
    target.statuses.rejuvenation = {
      remaining: duration,
      healthRegenPerSecond: perSec,
      sourceId: caster.id,
    };
    emitSkillFx(state, "buff", caster, target, 22);
    return true;
  }

  // Elf Sorceress/Wizard Healing Wave: ballistic ally hops (same pipeline as
  // Chain Lightning — heal on impact, then nearest wounded ally in bounceRange).
  if (isHealingWaveAbility(ability)) {
    applyHealingWave(state, caster, ability, target);
    return true;
  }

  // Flat heal / Nature's Touch (Heal Spray has its own ballistic path).
  const heal =
    Number(ability.heal) ||
    abilityNumericFromText(ability, [
      /(?:heal(?:s|ing)?|restore[sd]?)\s+(\d+(?:\.\d+)?)/i,
      /(\d+(?:\.\d+)?)\s*(?:hit\s*)?points?/i,
    ]) ||
    100;
  const armorBonus = Number(ability.armorBonus) || 0;
  const armorDuration = Number(ability.duration) || 30;
  target.hp = Math.min(target.maxHp, target.hp + heal);
  if (armorBonus > 0) {
    target.statuses ??= {};
    target.statuses.natures_touch = {
      remaining: Math.max(
        Number(target.statuses.natures_touch?.remaining) || 0,
        armorDuration,
      ),
      armorBonus,
      sourceId: caster.id,
    };
  }
  emitSkillFx(state, "buff", caster, target, 22);
  return true;
}

/**
 * Heal Spray (war3map A0GP/A0HI parent ANhs): Ncs3 parallel missiles, aare
 * splash heal, amsp missile speed. Cast gate A0GN supplies cooldown/mana.
 */
function tryHealSpray(state, caster, ability) {
  const castRange = scaledSkillRange(
    state,
    Number.isFinite(Number(ability.castRange))
      ? Number(ability.castRange)
      : ability.radius,
    "castRange",
    caster.side,
  );
  const allies = nearbyUnits(state, caster.x, caster.y, castRange)
    .filter(
      (unit) =>
        unit.id !== caster.id &&
        unit.side === caster.side &&
        unit.hp > 0 &&
        unit.hp < unit.maxHp &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= castRange,
    )
    .sort(byDistanceThenId(caster));
  const missileCount = Math.max(1, Number(ability.maxTargets) || 1);
  const aims = allies.slice(0, missileCount);
  if (!canCast(state, caster, ability, aims.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);

  const heal =
    Number(ability.heal) ||
    abilityNumericFromText(ability, [
      /heal(?:s|ing)?\s+allies\s+by\s+(\d+)/i,
      /(?:heal(?:s|ing)?|restore[sd]?)\s+(\d+(?:\.\d+)?)/i,
    ]) ||
    40;
  const aoe = Math.max(0, (Number(ability.radius) || 0) * COMBAT_RANGE_SCALE);
  const speed =
    (Number(ability.missileSpeed) || 600) * COMBAT_RANGE_SCALE;
  const healed = new Set();
  const side = caster.side;

  for (const aim of aims) {
    castSpellMissile(state, {
      from: caster,
      target: aim,
      side,
      profileId: "spell_orb",
      intendedType: "unit",
      overrides: { speed },
      onImpact: (game, projectile) => {
        const intended = indexedUnit(game, projectile.payload.intended.id);
        const cx = intended?.x ?? projectile.tx;
        const cy = intended?.y ?? projectile.ty;
        const splash = nearbyUnits(game, cx, cy, aoe || 1)
          .filter(
            (unit) =>
              unit.side === side &&
              unit.hp > 0 &&
              unit.hp < unit.maxHp &&
              (aoe <= 0 || dist2(cx, cy, unit.x, unit.y) <= aoe),
          )
          .sort(byDistanceThenId({ x: cx, y: cy }));
        if (intended && intended.hp > 0 && intended.hp < intended.maxHp) {
          if (!splash.some((unit) => unit.id === intended.id)) {
            splash.unshift(intended);
          }
        }
        for (const ally of splash) {
          if (healed.has(ally.id)) continue;
          healed.add(ally.id);
          ally.hp = Math.min(ally.maxHp, ally.hp + heal);
          emitSkillFx(game, "buff", { x: cx, y: cy }, ally, 22);
        }
      },
    });
  }
  return true;
}

/**
 * Healing Wave (war3map A0A8/A00Y data on AChv): Ocl1 heal, Ocl2 max targets,
 * Ocl3 falloff, aran bounce search. Cast gate uses Ahea dummy aran as castRange.
 */
function applyHealingWave(state, caster, ability, primary) {
  const maxTargets = Math.max(1, Number(ability.maxTargets) || 1);
  const reduction = Math.max(
    0,
    Math.min(1, Number(ability.healReductionPerBounce) || 0),
  );
  const firstHeal =
    Number(ability.firstTargetHeal) ||
    Number(ability.heal) ||
    0;
  const bounceRange = Math.max(
    0,
    (Number(ability.bounceRange) ||
      Number(ability.castRange) ||
      0) * COMBAT_RANGE_SCALE,
  );
  if (!(firstHeal > 0) || !primary || !(bounceRange > 0)) return;

  const visited = new Set();
  const side = caster.side;

  const spawnHop = (from, target, heal, hopsLeft) => {
    castSpellMissile(state, {
      from,
      target,
      side,
      profileId: "spell_orb",
      intendedType: "unit",
      onImpact: (game, projectile) => {
        const victim = indexedUnit(game, projectile.payload.intended.id);
        if (!victim || victim.hp <= 0) return;
        victim.hp = Math.min(victim.maxHp, victim.hp + heal);
        emitSkillFx(
          game,
          "buff",
          { x: projectile.sx, y: projectile.sy },
          victim,
          22,
        );
        visited.add(victim.id);
        const left = hopsLeft - 1;
        if (left <= 0 || !(bounceRange > 0)) return;
        const next = nextChainHealTarget(
          game,
          side,
          victim,
          bounceRange,
          visited,
        );
        if (!next) return;
        spawnHop(victim, next, heal * (1 - reduction), left);
      },
    });
  };

  spawnHop(caster, primary, firstHeal, maxTargets);
}

function nextChainHealTarget(state, side, from, bounceRange, visited) {
  const candidates = nearbyUnits(state, from.x, from.y, bounceRange)
    .filter(
      (unit) =>
        unit.side === side &&
        unit.hp > 0 &&
        unit.hp < unit.maxHp &&
        !visited.has(unit.id) &&
        unit.x >= 0 &&
        unit.x <= state.map.width &&
        unit.y >= 0 &&
        unit.y <= state.map.height,
    )
    .map((unit) => ({
      unit,
      distance: dist2(from.x, from.y, unit.x, unit.y),
    }));
  candidates.sort(
    (a, b) =>
      a.distance - b.distance ||
      String(a.unit.id).localeCompare(String(b.unit.id)),
  );
  return candidates[0]?.unit ?? null;
}

function tryUnitBuffAlly(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const allies = nearbyUnits(state, caster.x, caster.y, range)
    .filter(
      (unit) =>
        unit.id !== caster.id &&
        unit.side === caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= range,
    )
    .sort(byDistanceThenId(caster));
  const target = allies[0] ?? null;
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    20;
  const armor =
    Number(ability.armorBonus) ||
    abilityNumericFromText(ability, [/armor\s+by\s+(\d+)/i]) ||
    5;
  const dmgBonus =
    Number(ability.damageBonus) ||
    abilityNumericFromText(ability, [/damage\s+by\s+(\d+(?:\.\d+)?)\s*%/i]) /
      100 ||
    0.4;
  target.statuses ??= {};
  target.statuses[ability.id || "unit_buff"] = {
    remaining: duration,
    armorBonus: armor,
    damageBonus: dmgBonus,
    healthRegenPerSecond: Number(ability.healthRegenPerSecond) || 0,
    // Frost Armor (Northern's Ice Troll priests): melee attackers who hit
    // this ally get chilled themselves; see the retaliation check in
    // resolveAttackAgainstUnit. Zero/absent for every other buff ability
    // that shares this generic handler (Shaman Buff, Faerie Fire).
    meleeChillDuration: Number(ability.meleeChillDuration) || 0,
    sourceId: caster.id,
  };
  emitSkillFx(state, "buff", caster, target, 24);
  return true;
}

function tryUnitDisableEnemy(state, caster, ability) {
  const range = scaledSkillRange(
    state,
    Number.isFinite(Number(ability.castRange))
      ? Number(ability.castRange)
      : ability.radius,
    "castRange",
    caster.side,
  );
  const ensnare = /ensnare/i.test(ability.id);
  const foes = nearbyUnits(state, caster.x, caster.y, range)
    .filter((unit) => {
      if (unit.side === caster.side || unit.hp <= 0) return false;
      if (dist2(caster.x, caster.y, unit.x, unit.y) > range) return false;
      // Ensnare / Mass Ensnare (and authored airOnly disables) only bind flyers.
      if (
        (ability.airOnly === true || ensnare) &&
        !unitStats(state, unit).isAir
      ) {
        return false;
      }
      return true;
    })
    .sort(byDistanceThenId(caster));
  const mass = /mass_/i.test(ability.id);
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    Number(ability.stunDuration) ||
    abilityNumericFromText(ability, [
      /for\s+(\d+(?:\.\d+)?)\s*sec/i,
      /lasts\s+(\d+(?:\.\d+)?)\s*sec/i,
    ]) ||
    5;
  const limit = mass
    ? Math.max(
        1,
        Number(ability.maxTargets) ||
          abilityNumericFromText(ability, [/up to\s+(\d+)/i]) ||
          4,
      )
    : 1;
  for (const foe of foes.slice(0, limit)) {
    foe.statuses ??= {};
    if (/curse/i.test(ability.id)) {
      const missChance =
        Number(ability.missChance) ||
        abilityNumericFromText(ability, [/miss\s+(\d+(?:\.\d+)?)\s*%/i]) /
          100 ||
        0.35;
      foe.statuses.curse = {
        remaining: duration,
        missChance,
        sourceId: caster.id,
      };
    } else if (/faerie/i.test(ability.id)) {
      foe.statuses.armor_shred = {
        remaining: duration,
        armorBonus: Number(ability.armorBonus) || -5,
        sourceId: caster.id,
      };
    } else if (/purge/i.test(ability.id)) {
      // Purge (Naga Siren): strip buffs, slow, and burn mana. Distinct from
      // Faerie Fire's armor shred, which previously shared this branch.
      if (ability.dispel === true) {
        const buffKeys = [
          "blessing",
          "prayer",
          "holy_power",
          "shaman_buff",
          "frost_armor",
          "tribal_blessing",
          "global_endurance",
          "global_healing",
          "roar",
          "wilderness_resist",
          "howl",
        ];
        for (const key of buffKeys) {
          if (foe.statuses[key]) delete foe.statuses[key];
        }
      }
      const slowAmount = Math.max(
        0,
        Math.min(1, Number(ability.slowAmount) || 0.5),
      );
      if (!hasCcImmunity(unitStats(state, foe))) {
        foe.statuses.slow = {
          remaining: Math.max(Number(foe.statuses.slow?.remaining) || 0, duration),
          moveSpeedFactor: 1 - slowAmount,
          attackSpeedFactor: 1 - slowAmount,
          sourceId: caster.id,
        };
      }
      const manaBurn = Math.min(
        Number(ability.manaBurn) ||
          abilityNumericFromText(ability, [/burning\s+(\d+)\s*mana/i]) ||
          0,
        Number(foe.mana) || 0,
      );
      if (manaBurn > 0) {
        foe.mana = Math.max(0, (Number(foe.mana) || 0) - manaBurn);
      }
      state.effectiveStatsCache?.delete(foe.id);
    } else if (/astral_chains/i.test(ability.id)) {
      // Banshee Astral Chains: movement + attack speed slow (not a hard stun).
      const slowAmount = Math.max(
        0,
        Math.min(
          1,
          Number(ability.slowAmount) ||
            abilityNumericFromText(ability, [
              /by\s+(\d+(?:\.\d+)?)\s*%/i,
            ]) /
              100 ||
            0.3,
        ),
      );
      if (!hasCcImmunity(unitStats(state, foe))) {
        foe.statuses.slow = {
          remaining: Math.max(
            Number(foe.statuses.slow?.remaining) || 0,
            duration,
          ),
          moveSpeedFactor: 1 - slowAmount,
          attackSpeedFactor: 1 - slowAmount,
          sourceId: caster.id,
        };
        state.effectiveStatsCache?.delete(foe.id);
      }
    } else if (ensnare) {
      // Bind flyer to the ground (melee-attackable) and immobilize — not a stun.
      if (!hasCcImmunity(unitStats(state, foe))) {
        foe.statuses.grounded = {
          remaining: Math.max(
            Number(foe.statuses.grounded?.remaining) || 0,
            duration,
          ),
          moveSpeedFactor: 0,
          sourceId: caster.id,
        };
        state.effectiveStatsCache?.delete(foe.id);
      }
    } else if (
      ability.immobilize === true ||
      /^web$/.test(String(ability.id ?? ""))
    ) {
      // Web (Nature spiders): immobilize without a full stun.
      if (!hasCcImmunity(unitStats(state, foe))) {
        foe.statuses.grounded = {
          remaining: Math.max(
            Number(foe.statuses.grounded?.remaining) || 0,
            duration,
          ),
          moveSpeedFactor: 0,
          sourceId: caster.id,
        };
        state.effectiveStatsCache?.delete(foe.id);
      }
    } else if (!hasCcImmunity(unitStats(state, foe))) {
      foe.statuses.stun = Math.max(Number(foe.statuses.stun) || 0, duration);
    }
    // Entangle / Mass Entangle (Nightelf Druid/Sage Druid) also drain HP
    // over the root's duration — reuse the generic poison DoT bucket.
    if (/entangle/i.test(ability.id)) {
      const dps =
        Number(ability.dps) ||
        abilityNumericFromText(ability, [
          /dealing\s+(\d+(?:\.\d+)?)\s+damage\s+per\s+second/i,
        ]) ||
        0;
      if (dps > 0) {
        foe.statuses.poison = {
          remaining: Math.max(Number(foe.statuses.poison?.remaining) || 0, duration),
          dps,
          sourceSide: caster.side,
        };
      }
    }
    emitSkillFx(state, "cast", caster, foe, 22);
  }
  return true;
}

/**
 * Count living production buildings whose spawn unit name matches an element
 * tag (Master Of Elements tip: "+X per lightning/fire/…").
 */
function countElementalProductionTags(state, side) {
  const tags = { lightning: 0, fire: 0, wind: 0, water: 0, earth: 0 };
  const sideState = state[side];
  if (!sideState) return tags;
  for (const building of sideState.buildings) {
    if (building.hp <= 0) continue;
    const def = buildingDefinition(state, building);
    if (!isProductionDefinition(def)) continue;
    const spawnId = productionSpawnUnitIds(def)[0];
    const spawnName = String(sideState.unitsById?.[spawnId]?.name ?? "").toLowerCase();
    if (/lightning|st\.?\s*elmo/.test(spawnName)) tags.lightning += 1;
    if (/\bfire\b|blaze/.test(spawnName)) tags.fire += 1;
    if (/\bwind\b|gale|zephyr/.test(spawnName)) tags.wind += 1;
    if (/\bwater\b|fountain|spring/.test(spawnName)) tags.water += 1;
    if (/\bearth\b|fissure|rock\s*pile/.test(spawnName)) tags.earth += 1;
  }
  return tags;
}

function rollAbilityDamageRange(ability, rng, { minKey, maxKey, flatKey } = {}) {
  const flat = Number(ability?.[flatKey || "damage"]);
  if (Number.isFinite(flat) && flat > 0 && !Number.isFinite(Number(ability?.[minKey]))) {
    return flat;
  }
  const min = Number(ability?.[minKey || "damageMin"]);
  const max = Number(ability?.[maxKey || "damageMax"]);
  if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
    return min + (max - min) * (typeof rng === "function" ? rng() : 0);
  }
  return abilitySpellDamage(ability) || 0;
}

function castSpellMissile(state, opts) {
  const {
    from,
    target,
    side,
    profileId,
    guidance = "home",
    intendedType = "unit",
    onImpact,
    overrides = {},
  } = opts;
  if (!from || !target || typeof onImpact !== "function") return null;
  const profile = getMissileProfile(profileId);
  const speed =
    overrides.speed ?? profile.speedWu * COMBAT_RANGE_SCALE;
  return createProjectile(
    state,
    from,
    { x: target.x, y: target.y },
    side,
    {
      profileId,
      speed,
      guidance,
      impact: "spell_payload",
      visual: overrides.visual ?? profile.visual,
      kind: overrides.kind ?? profile.kind,
      radius: overrides.radius ?? profile.radius,
      life: overrides.life,
      payload: {
        intended: { type: intendedType, id: target.id },
        onImpact,
      },
    },
  );
}

function spawnLightningPierceMissile(
  state,
  {
    from,
    target,
    side,
    damage,
    pierceLeft,
    bounceRange,
    visited,
    casterId,
  },
) {
  const profile = getMissileProfile("lightning");
  const speed = profile.speedWu * COMBAT_RANGE_SCALE;
  createProjectile(state, from, { x: target.x, y: target.y }, side, {
    profileId: "lightning",
    speed,
    guidance: "home",
    impact: "spell_payload",
    payload: {
      intended: { type: "unit", id: target.id },
      onImpact: (game, projectile) => {
        const victim = indexedUnit(game, projectile.payload.intended.id);
        if (!victim || victim.hp <= 0) return;
        spawnChainLightningFx(
          game,
          { x: projectile.sx, y: projectile.sy },
          victim,
          side,
        );
        applySpellDamage(game, side, damage, victim);
        visited.add(victim.id);
        const hopsLeft = pierceLeft - 1;
        if (hopsLeft <= 0 || !(bounceRange > 0)) return;
        const next = nearbyUnits(game, victim.x, victim.y, bounceRange)
          .filter(
            (unit) =>
              unit.side !== side &&
              unit.hp > 0 &&
              !visited.has(unit.id) &&
              dist2(victim.x, victim.y, unit.x, unit.y) <= bounceRange,
          )
          .sort(byDistanceThenId(victim))[0];
        if (!next) return;
        spawnLightningPierceMissile(game, {
          from: victim,
          target: next,
          side,
          damage,
          pierceLeft: hopsLeft,
          bounceRange,
          visited,
          casterId,
        });
      },
    },
  });
}

/**
 * Lightning Wave (Master Of Elements): N pierce missiles that fly then hop.
 */
function tryLightningWave(state, caster, ability) {
  const castRange = scaledSkillRange(
    state,
    ability.castRange || 500,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, castRange)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= castRange,
    )
    .sort(byDistanceThenId(caster));
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);

  const tags = countElementalProductionTags(state, caster.side);
  const missiles = Math.max(
    1,
    Math.round(
      (Number(ability.missiles) || 2) +
        (Number(ability.missilesPerLightning) || 0) * tags.lightning,
    ),
  );
  const pierce = Math.max(
    1,
    Math.round(
      (Number(ability.pierceTargets) || 2) +
        (Number(ability.piercePerWind) || 0) * tags.wind,
    ),
  );
  const bounceRange = Math.max(
    0,
    (Number(ability.bounceRange) || 350) * COMBAT_RANGE_SCALE,
  );
  const usedPrimaries = new Set();

  for (let m = 0; m < missiles; m += 1) {
    const primary =
      foes.find((unit) => !usedPrimaries.has(unit.id) && unit.hp > 0) ??
      foes.find((unit) => unit.hp > 0);
    if (!primary) break;
    usedPrimaries.add(primary.id);
    const damage =
      rollAbilityDamageRange(ability, state.rng) +
      (Number(ability.damagePerFire) || 0) * tags.fire;
    if (!(damage > 0)) continue;
    spawnLightningPierceMissile(state, {
      from: caster,
      target: primary,
      side: caster.side,
      damage,
      pierceLeft: pierce,
      bounceRange,
      visited: new Set(),
      casterId: caster.id,
    });
  }
  return true;
}

/**
 * Frost Volley (Master Of Elements): multi frost-orb missiles + splash/slow.
 */
function tryFrostVolley(state, caster, ability) {
  const castRange = scaledSkillRange(
    state,
    ability.castRange || 500,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, castRange)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= castRange,
    )
    .sort(byDistanceThenId(caster));
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);

  const tags = countElementalProductionTags(state, caster.side);
  const missiles = Math.max(
    1,
    Math.round(
      (Number(ability.missiles) || 5) +
        (Number(ability.missilesPerWater) || 0) * tags.water,
    ),
  );
  const splashDamage = Number(ability.splashDamage) || 75;
  const splashRadius = scaledAoeRadius(Number(ability.splashRadius) || 200);
  const chillDuration = Number(ability.chillDuration) || 6;
  const slowAmount = Number(ability.slowAmount) || 0.3;
  const used = new Set();
  const profile = getMissileProfile("frost_orb");
  const speed = profile.speedWu * COMBAT_RANGE_SCALE;

  for (let m = 0; m < missiles; m += 1) {
    const primary =
      foes.find((unit) => !used.has(unit.id) && unit.hp > 0) ??
      foes.find((unit) => unit.hp > 0);
    if (!primary) break;
    used.add(primary.id);
    const damage =
      rollAbilityDamageRange(ability, state.rng) +
      (Number(ability.damagePerEarth) || 0) * tags.earth;
    createProjectile(
      state,
      caster,
      { x: primary.x, y: primary.y },
      caster.side,
      {
        profileId: "frost_orb",
        speed,
        guidance: "home",
        impact: "spell_payload",
        payload: {
          intended: { type: "unit", id: primary.id },
          onImpact: (game, projectile) => {
            const victim = indexedUnit(game, projectile.payload.intended.id);
            if (!victim || victim.hp <= 0) return;
            if (damage > 0) applySpellDamage(game, caster.side, damage, victim);
            if (!hasCcImmunity(unitStats(game, victim))) {
              victim.statuses ??= {};
              victim.statuses.slow = {
                remaining: Math.max(
                  Number(victim.statuses.slow?.remaining) || 0,
                  chillDuration,
                ),
                moveSpeedFactor: 1 - slowAmount,
                attackSpeedFactor: 1 - slowAmount,
                sourceId: caster.id,
              };
            }
            emitSkillFx(game, "cast", caster, victim, splashRadius);
            if (!(splashDamage > 0) || !(splashRadius > 0)) return;
            for (const foe of nearbyUnits(
              game,
              victim.x,
              victim.y,
              splashRadius,
            )) {
              if (
                foe.id === victim.id ||
                foe.side === caster.side ||
                foe.hp <= 0 ||
                dist2(victim.x, victim.y, foe.x, foe.y) > splashRadius
              ) {
                continue;
              }
              applySpellDamage(game, caster.side, splashDamage, foe);
              if (hasCcImmunity(unitStats(game, foe))) continue;
              foe.statuses ??= {};
              foe.statuses.slow = {
                remaining: Math.max(
                  Number(foe.statuses.slow?.remaining) || 0,
                  chillDuration,
                ),
                moveSpeedFactor: 1 - slowAmount,
                attackSpeedFactor: 1 - slowAmount,
                sourceId: caster.id,
              };
            }
          },
        },
      },
    );
  }
  return true;
}

function tryUnitNova(state, caster, ability) {
  const range = scaledSkillAoeRadius(
    state,
    ability.radius || 250,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, range).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= range &&
      (!ability.groundOnly || !unitStats(state, unit).isAir),
  );
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const damage = abilitySpellDamage(ability) || 80;
  const stunDuration =
    Number(ability.stunDuration) || (/frost|stomp|nova/i.test(ability.id) ? 1 : 0);
  const chillDuration = Number(ability.chillDuration) || 0;
  const slowAmount = Number(ability.slowAmount) || 0;
  for (const foe of foes) {
    applySpellDamage(state, caster.side, damage, foe);
    if (hasCcImmunity(unitStats(state, foe))) continue;
    foe.statuses ??= {};
    if (chillDuration > 0 && slowAmount > 0) {
      foe.statuses.slow = {
        remaining: Math.max(Number(foe.statuses.slow?.remaining) || 0, chillDuration),
        moveSpeedFactor: 1 - slowAmount,
        attackSpeedFactor: 1 - slowAmount,
        sourceId: caster.id,
      };
    } else if (stunDuration > 0) {
      foe.statuses.stun = Math.max(Number(foe.statuses.stun) || 0, stunDuration);
    }
  }
  emitSkillFx(state, "cast", caster, caster, range);
  return true;
}

/**
 * Frontal cone/capsule unit actives: aim toward the current attack target or
 * march facing, then damage/stun units in shape.
 */
function tryUnitFrontalShapeSpell(state, caster, ability) {
  const search = scaledSkillAoeRadius(
    state,
    ability.radius || ability.range || 250,
    "castRange",
    caster.side,
  );
  // Prefer the current attack target for aim; otherwise keep march/side facing
  // so a rear bystander cannot flip the cone backward.
  let aim = null;
  if (caster.target?.type === "unit") {
    const locked = indexedUnit(state, caster.target.id);
    if (locked && locked.side !== caster.side && locked.hp > 0) aim = locked;
  }
  const facing = buildFacing(state, caster, aim);
  const shape = shapeFromAbility(ability, caster, facing);
  if (!(shape.range > 0)) shape.range = search;
  const targetSide = caster.side === "player" ? "ai" : "player";
  const foes = unitsInShape(state, shape, {
    side: targetSide,
    groundOnly: ability.groundOnly === true,
  });
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const damage = abilitySpellDamage(ability) || 80;
  const stunDuration = Number(ability.stunDuration) || 0;
  for (const foe of foes) {
    applySpellDamage(state, caster.side, damage, foe);
    if (stunDuration > 0 && !hasCcImmunity(unitStats(state, foe))) {
      foe.statuses ??= {};
      foe.statuses.stun = Math.max(Number(foe.statuses.stun) || 0, stunDuration);
    }
  }
  emitShapeFx(state, shape, { side: caster.side });
  return true;
}

/**
 * Fan of Spikes / Impale: traveling ground-only corridor from caster facing,
 * with stun on first contact (not an instant cone).
 */
function tryUnitImpaleWave(state, caster, ability) {
  const maxTravel = scaledSkillAoeRadius(
    state,
    ability.radius || ability.range || 250,
    "castRange",
    caster.side,
  );
  if (!(maxTravel > 0)) return false;
  const searchFoes = nearbyUnits(state, caster.x, caster.y, maxTravel).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      (!ability.groundOnly || !unitStats(state, unit).isAir) &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= maxTravel,
  );
  if (!canCast(state, caster, ability, searchFoes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);

  // Prefer locked attack target for aim; otherwise march/side facing so a
  // rear bystander cannot flip the Impale corridor backward.
  let aim = null;
  if (caster.target?.type === "unit") {
    const locked = indexedUnit(state, caster.target.id);
    if (locked && locked.side !== caster.side && locked.hp > 0) aim = locked;
  }
  const facing = buildFacing(state, caster, aim);
  const damage = abilitySpellDamage(ability) || 250;
  const halfWidth = abilityHalfWidth(
    {
      lineWidth: ability.lineWidth ?? ability.finalWidth ?? 125,
      halfWidth: ability.halfWidth,
    },
    maxTravel,
  );
  spawnTravelingWave(state, {
    ox: caster.x,
    oy: caster.y,
    ux: facing.ux,
    uy: facing.uy,
    maxTravel,
    halfWidth,
    speed: abilityWaveSpeed(ability),
    damage,
    spell: true,
    side: caster.side,
    groundOnly: ability.groundOnly === true,
    stunDuration: Number(ability.stunDuration) || 0,
    sourceId: caster.id,
  });
  return true;
}

/**
 * Frost Nova (Northern's Ice Queen): unlike the self-centered nova family
 * above, this is "cast onto an enemy" — it picks the nearest enemy in cast
 * range, deals full damage + chill (not stun) to it, then splashes reduced
 * damage + chill to other enemies in an AoE centered on that enemy.
 */
function tryFrostNova(state, caster, ability) {
  const castRange = scaledSkillRange(state, ability.castRange, "castRange", caster.side);
  const target = nearbyUnits(state, caster.x, caster.y, castRange)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= castRange,
    )
    .sort(byDistanceThenId(caster))[0];
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const primaryDamage = Number(ability.damage) || abilitySpellDamage(ability) || 150;
  const splashDamage = Number(ability.splashDamage) || 75;
  const chillDuration = Number(ability.chillDuration) || 6;
  const aoeRadius = scaledSkillAoeRadius(state, ability.radius || 300, "castRange", caster.side);
  const chill = (foe) => {
    if (hasCcImmunity(unitStats(state, foe))) return;
    foe.statuses ??= {};
    foe.statuses.slow = {
      remaining: Math.max(Number(foe.statuses.slow?.remaining) || 0, chillDuration),
      moveSpeedFactor: 0.5,
      attackSpeedFactor: 0.75,
      sourceId: caster.id,
    };
  };
  applySpellDamage(state, caster.side, primaryDamage, target);
  chill(target);
  for (const foe of nearbyUnits(state, target.x, target.y, aoeRadius)) {
    if (foe.id === target.id || foe.side === caster.side || foe.hp <= 0) continue;
    if (dist2(target.x, target.y, foe.x, foe.y) > aoeRadius) continue;
    applySpellDamage(state, caster.side, splashDamage, foe);
    chill(foe);
  }
  emitSkillFx(state, "cast", caster, target, aoeRadius);
  return true;
}

/**
 * Solar Strike (Elf Dragonhawk Rider): unlike the generic nova above, this
 * only affects up to `maxTargets` AIR units within the radius and applies
 * an explicit stun (tooltip: "up to 4 air units ... stunning for 4 seconds").
 */
function trySolarStrike(state, caster, ability) {
  const radius = scaledSkillAoeRadius(state, ability.radius || 400, "castRange", caster.side);
  const foes = nearbyUnits(state, caster.x, caster.y, radius)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        unitStats(state, unit).isAir === true &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
    )
    .sort(byDistanceThenId(caster));
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const damage = abilitySpellDamage(ability) || 80;
  const stunDuration =
    Number(ability.stunDuration) ||
    abilityNumericFromText(ability, [/stunning\s+for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    4;
  const limit = Math.max(1, Number(ability.maxTargets) || 4);
  for (const foe of foes.slice(0, limit)) {
    applySpellDamage(state, caster.side, damage, foe);
    if (!hasCcImmunity(unitStats(state, foe))) {
      foe.statuses ??= {};
      foe.statuses.stun = Math.max(Number(foe.statuses.stun) || 0, stunDuration);
    }
  }
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

/**
 * Firebolt (Elf Wizard): a single random-enemy-unit nuke plus a damage-over-
 * time burn — distinct from the AoE nova above (tooltip is explicit it hits
 * one target "every 3 seconds", not everything nearby).
 */
function tryFirebolt(state, caster, ability) {
  const target = pickRandomLiving(enemyUnits(state, caster.side), state.rng);
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const damage = abilitySpellDamage(ability) || 75;
  const burnDuration =
    Number(ability.burnDuration) ||
    abilityNumericFromText(ability, [/burns?\s+for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    4;
  const burnDps =
    Number(ability.burnDps) ||
    abilityNumericFromText(ability, [
      /(\d+(?:\.\d+)?)\s+additional\s+damage\s+per\s+second/i,
    ]) ||
    25;
  castSpellMissile(state, {
    from: caster,
    target,
    side: caster.side,
    profileId: "fireball",
    intendedType: "unit",
    onImpact: (game, projectile) => {
      const victim = indexedUnit(game, projectile.payload.intended.id);
      if (!victim || victim.hp <= 0) return;
      applySpellDamage(game, caster.side, damage, victim);
      if (!hasCcImmunity(unitStats(game, victim))) {
        victim.statuses ??= {};
        victim.statuses.burn = {
          remaining: Math.max(
            Number(victim.statuses.burn?.remaining) || 0,
            burnDuration,
          ),
          dps: burnDps,
          sourceSide: caster.side,
        };
      }
      emitSkillFx(game, "cast", caster, victim, 24);
    },
  });
  return true;
}

function tryUnitSummon(state, caster, ability) {
  const pool = summonPoolFor(state, caster.side, ability);
  const count =
    Number(ability.summonCount) ||
    abilityNumericFromText(ability, [/Summons?\s+(\d+)/i]) ||
    1;
  if (!pool.length) return false;
  if (!canCast(state, caster, ability, true)) return false;
  commitActiveAbilityCast(caster, ability);
  const lifetime =
    Number(ability.summonDuration) ||
    abilityNumericFromText(ability, [/last(?:s)?\s+for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    null;
  for (let i = 0; i < count; i += 1) {
    const unitTypeId = pool[Math.floor(state.rng() * pool.length)] ?? pool[0];
    const ox = (i - (count - 1) / 2) * 18;
    const summoned = createUnitAt(
      state,
      unitTypeId,
      caster.side,
      closestLane(state, caster.y),
      caster.x + ox,
      caster.y,
    );
    if (summoned) {
      summoned.justRevived = true;
      if (lifetime != null) summoned.lifetime = lifetime;
    }
    emitSkillFx(state, "resurrection", caster, summoned ?? caster, 26);
  }
  return true;
}

function trySpellSteal(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const foes = nearbyUnits(state, caster.x, caster.y, range).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= range,
  );
  const allies = nearbyUnits(state, caster.x, caster.y, range).filter(
    (unit) =>
      unit.side === caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= range,
  );
  const positiveKeys = [
    "blessing",
    "prayer",
    "holy_power",
    "shaman_buff",
    "frost_armor",
    "tribal_blessing",
    "global_endurance",
    "roar",
    "wilderness_resist",
  ];
  let stolen = null;
  let from = null;
  for (const foe of foes) {
    for (const key of positiveKeys) {
      if (foe.statuses?.[key] && (Number(foe.statuses[key].remaining) || 0) > 0) {
        stolen = { key, value: { ...foe.statuses[key] } };
        from = foe;
        break;
      }
    }
    if (stolen) break;
  }
  const ally = allies.find((a) => a.id !== caster.id) ?? allies[0] ?? null;
  if (!canCast(state, caster, ability, stolen != null && ally != null)) {
    return false;
  }
  commitActiveAbilityCast(caster, ability);
  delete from.statuses[stolen.key];
  ally.statuses ??= {};
  ally.statuses[stolen.key] = {
    ...stolen.value,
    remaining: Math.max(Number(stolen.value.remaining) || 0, 8),
    sourceId: caster.id,
  };
  emitSkillFx(state, "buff", caster, ally, 24);
  return true;
}

function tryUnitTaunt(state, caster, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*(?:AoE|range|area)/i]) ||
      350,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, radius).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
  );
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    8;
  for (const foe of foes) {
    foe.statuses ??= {};
    foe.statuses.taunt = {
      remaining: duration,
      targetId: caster.id,
      sourceId: caster.id,
    };
    foe.target = { type: "unit", id: caster.id };
  }
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

function tryUnitRoar(state, caster, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*range/i]) ||
      525,
    "castRange",
    caster.side,
  );
  const allies = nearbyUnits(state, caster.x, caster.y, radius).filter(
    (unit) =>
      unit.side === caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
  );
  if (!canCast(state, caster, ability, allies.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/Lasts\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    20;
  const dmgBonus =
    Number(ability.damageBonus) ||
    abilityNumericFromText(ability, [/by\s+(\d+(?:\.\d+)?)\s*%/i]) / 100 ||
    0.25;
  for (const ally of allies) {
    ally.statuses ??= {};
    ally.statuses.roar = {
      remaining: duration,
      damageBonus: dmgBonus,
      sourceId: caster.id,
    };
    emitSkillFx(state, "buff", caster, ally, 20);
  }
  return true;
}

function tryUnitHowl(state, caster, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*range/i]) ||
      850,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, radius).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
  );
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    10;
  const armor =
    Number(ability.armorBonus) ||
    -Math.abs(
      abilityNumericFromText(ability, [/armor.*?by\s+(\d+)/i]) || 4,
    );
  const dmgBonus =
    Number(ability.damageBonus) ||
    -(
      abilityNumericFromText(ability, [/damage\s+by\s+(\d+(?:\.\d+)?)\s*%/i]) /
        100 || 0.3
    );
  for (const foe of foes) {
    foe.statuses ??= {};
    foe.statuses.howl = {
      remaining: duration,
      armorBonus: armor,
      damageBonus: dmgBonus,
      sourceId: caster.id,
    };
  }
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

function tryUnitSandcloud(state, caster, ability) {
  const radius = scaledSkillAoeRadius(
    state,
    ability.radius ||
      abilityNumericFromText(ability, [/(\d+)\s*area/i]) ||
      250,
    "castRange",
    caster.side,
  );
  const foes = nearbyUnits(state, caster.x, caster.y, radius).filter(
    (unit) =>
      unit.side !== caster.side &&
      unit.hp > 0 &&
      dist2(caster.x, caster.y, unit.x, unit.y) <= radius,
  );
  if (!canCast(state, caster, ability, foes.length > 0)) return false;
  commitActiveAbilityCast(caster, ability);
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [/for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    8;
  const miss =
    abilityNumericFromText(ability, [/miss\s+(\d+(?:\.\d+)?)\s*%/i]) / 100 ||
    0.25;
  for (const foe of foes) {
    foe.statuses ??= {};
    foe.statuses.sandcloud = {
      remaining: duration,
      missChance: miss,
      sourceId: caster.id,
    };
  }
  emitSkillFx(state, "cast", caster, caster, radius);
  return true;
}

function tryUnitInfest(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const foes = nearbyUnits(state, caster.x, caster.y, range)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= range,
    )
    .sort(byDistanceThenId(caster));
  const target = foes[0] ?? null;
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const initial =
    abilitySpellDamage(ability) ||
    abilityNumericFromText(ability, [/Deals\s+(\d+)/i]) ||
    100;
  const dps =
    abilityNumericFromText(ability, [/(\d+)\s*dmg\/sec/i]) || 20;
  const duration =
    abilityNumericFromText(ability, [/during\s+(\d+)\s*sec/i]) || 10;
  applySpellDamage(state, caster.side, initial, target);
  target.statuses ??= {};
  target.statuses.infest = {
    remaining: duration,
    dps,
    sourceSide: caster.side,
    sourceId: caster.id,
  };
  emitSkillFx(state, "cast", caster, target, 28);
  return true;
}

/**
 * Steal Life's periodic drain half (Desert Harpy Witch): damages the
 * nearest living enemy and heals the caster for the same amount. Distinct
 * from the on-hit lifesteal fraction on the same ability, which is handled
 * generically via resolveOnHitAbilities.
 */
function tryUnitDrainLife(state, caster, ability) {
  const range = scaledSkillRange(state, ability.radius, "castRange", caster.side);
  const foes = nearbyUnits(state, caster.x, caster.y, range)
    .filter(
      (unit) =>
        unit.side !== caster.side &&
        unit.hp > 0 &&
        dist2(caster.x, caster.y, unit.x, unit.y) <= range,
    )
    .sort(byDistanceThenId(caster));
  const target = foes[0] ?? null;
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const amount =
    Number(ability.healAmount) ||
    abilityNumericFromText(ability, [/steals?\s+(\d+)\s+hp/i]) ||
    75;
  applySpellDamage(state, caster.side, amount, target);
  if (caster.hp > 0 && typeof caster.maxHp === "number") {
    caster.hp = Math.min(caster.maxHp, caster.hp + amount);
  }
  emitSkillFx(state, "cast", caster, target, 24);
  return true;
}

function dispatchUnitAbility(state, caster, ability) {
  const id = String(ability.id ?? "");
  if (id === "resurrection") return tryResurrection(state, caster, ability);
  if (id === "steal_life") return tryUnitDrainLife(state, caster, ability);
  if (id === "prayer") return tryPrayer(state, caster, ability);
  if (id === "blessing") return tryBlessing(state, caster, ability);
  if (id === "chamber") return tryChamber(state, caster, ability);
  if (isRaiseDeadAbility(ability)) return tryRaiseDead(state, caster, ability);
  if (id === "heal_spray") return tryHealSpray(state, caster, ability);
  if (
    /^(heal|healing_wave|natures_touch|rejuvenation|replenishment)$/.test(id)
  ) {
    return tryUnitHeal(state, caster, ability);
  }
  if (/^(shaman_buff|frost_armor)$/.test(id)) {
    return tryUnitBuffAlly(state, caster, ability);
  }
  if (
    /^(purge|ensnare|mass_ensnare|entangle|mass_entangle|astral_chains|web|curse|faerie_fire)$/.test(
      id,
    )
  ) {
    return tryUnitDisableEnemy(state, caster, ability);
  }
  if (id === "fan_of_spikes") {
    return tryUnitImpaleWave(state, caster, ability);
  }
  if (id === "lightning_wave") return tryLightningWave(state, caster, ability);
  if (id === "frost_volley") return tryFrostVolley(state, caster, ability);
  if (/^(stomp|harpy_swarm|thunder_clap)$/.test(id)) {
    return tryUnitNova(state, caster, ability);
  }
  if (id === "frost_nova") return tryFrostNova(state, caster, ability);
  if (id === "solar_strike") return trySolarStrike(state, caster, ability);
  if (id === "firebolt") return tryFirebolt(state, caster, ability);
  if (
    /^(summon_treants|summon_lobsters|treant_sprout)$/.test(id)
  ) {
    return tryUnitSummon(state, caster, ability);
  }
  if (id === "spell_steal") return trySpellSteal(state, caster, ability);
  if (id === "taunt") return tryUnitTaunt(state, caster, ability);
  if (id === "roar") return tryUnitRoar(state, caster, ability);
  if (id === "howl") return tryUnitHowl(state, caster, ability);
  if (id === "sandcloud") return tryUnitSandcloud(state, caster, ability);
  if (id === "infest") return tryUnitInfest(state, caster, ability);
  return false;
}

/**
 * Club Mastery "sequence of fast blows" (Desert Ogrelord A0GR / Absk):
 * auto self-buff while enemies live — +AS/+MS, tiny damage-taken penalty.
 */
function tryClubMasteryRage(state, caster, ability) {
  const rageCooldown = Number(ability.rageCooldown);
  if (!(rageCooldown > 0)) return false;
  if (enemyUnits(state, caster.side).length === 0) return false;
  const castAbility = {
    id: "club_mastery_rage",
    type: "active",
    cooldown: rageCooldown,
    manaCost: 0,
  };
  if (!canCast(state, caster, castAbility, true)) return false;
  commitActiveAbilityCast(caster, castAbility);
  caster.statuses ??= {};
  const duration = Number(ability.rageDuration) || 6;
  caster.statuses.berserk = {
    remaining: Math.max(
      Number(caster.statuses.berserk?.remaining) || 0,
      duration,
    ),
    attackSpeedBonus: Number(ability.rageAttackSpeedBonus) || 1.4,
    moveSpeedFactor: 1 + (Number(ability.rageMoveSpeedBonus) || 0.15),
    damageTakenBonus: Number(ability.rageDamageTakenBonus) || 0.01,
  };
  emitSkillFx(state, "buff", caster, caster, 28);
  return true;
}

function tryAutomaticUnitCast(state, caster) {
  if (isStunned(caster)) return false;
  const definition = unitStats(state, caster);
  if (!definition) return false;
  const clubMastery = (definition.abilities ?? []).find(
    (ability) =>
      ability.id === "club_mastery" && Number(ability.rageCooldown) > 0,
  );
  if (clubMastery && tryClubMasteryRage(state, caster, clubMastery)) {
    return true;
  }

  // Keep authored ability order (e.g. Paladin Resurrection before Blessing).
  // When a support heal/buff casts — or has an armed cast windup because
  // mana/CD/target are ready — suppress the same-tick auto-attack so healers
  // actually deliver support instead of weaving pointless swings.
  for (const ability of definition.abilities ?? []) {
    if (ability.type !== "active") continue;
    if (ability.castMode === "on_attack") continue;
    if (dispatchUnitAbility(state, caster, ability)) {
      if (isAllySupportAbility(ability)) caster.skipAutoAttack = true;
      return true;
    }
  }
  for (const ability of definition.abilities ?? []) {
    if (!isAllySupportAbility(ability)) continue;
    if ((Number(caster.castWindups?.[ability.id]) || 0) > 0) {
      caster.skipAutoAttack = true;
      return true;
    }
  }
  return false;
}

function spawnChainLightningFx(state, from, to, side) {
  state.fx.push({
    type: "chain-lightning",
    x: from.x,
    y: from.y,
    tx: to.x,
    ty: to.y,
    life: 0.35,
    maxLife: 0.35,
    side,
  });
}

function nextChainLightningTarget(state, side, from, bounceRange, visited) {
  const candidates = nearbyUnits(state, from.x, from.y, bounceRange)
    .filter(
      (unit) =>
        unit.side !== side &&
        unit.hp > 0 &&
        !visited.has(unit.id) &&
        unit.x >= 0 &&
        unit.x <= state.map.width &&
        unit.y >= 0 &&
        unit.y <= state.map.height,
    )
    .map((unit) => ({
      unit,
      distance: dist2(from.x, from.y, unit.x, unit.y),
    }));
  candidates.sort(
    (a, b) =>
      a.distance - b.distance ||
      String(a.unit.id).localeCompare(String(b.unit.id)),
  );
  return candidates[0]?.unit ?? null;
}

function applyChainLightning(state, sourceSnapshot, primary, ability) {
  const maxTargets = Math.max(1, Number(ability.maxTargets) || 1);
  const bounceRange = Math.max(
    0,
    (Number(ability.bounceRange) || 0) * COMBAT_RANGE_SCALE,
  );
  const reduction = Math.max(
    0,
    Math.min(1, Number(ability.damageReductionPerBounce) || 0),
  );
  const firstDamage = Math.max(0, Number(ability.firstTargetDamage) || 0);
  if (!(firstDamage > 0) || !primary) return;

  const visited = new Set();
  const side = sourceSnapshot.side;

  const spawnHop = (from, target, damage, hopsRemaining) => {
    castSpellMissile(state, {
      from,
      target,
      side,
      profileId: "lightning",
      intendedType: "unit",
      onImpact: (game, projectile) => {
        const victim = indexedUnit(game, projectile.payload.intended.id);
        if (!victim || victim.hp <= 0) return;
        spawnChainLightningFx(
          game,
          { x: projectile.sx, y: projectile.sy },
          victim,
          side,
        );
        applySpellDamage(game, side, damage, victim);
        visited.add(victim.id);
        const hopsLeft = hopsRemaining - 1;
        if (hopsLeft <= 0 || !(bounceRange > 0)) return;
        const next = nextChainLightningTarget(
          game,
          side,
          victim,
          bounceRange,
          visited,
        );
        if (!next) return;
        spawnHop(victim, next, damage * (1 - reduction), hopsLeft);
      },
    });
  };

  spawnHop(sourceSnapshot, primary, firstDamage, maxTargets);
}

function applyCleave(state, sourceSnapshot, primary, stats, weaponDamage) {
  const ability = cleaveAbility(sourceSnapshot.definition);
  if (!ability) return;
  if (
    Number(ability.chance) > 0 &&
    !procSucceeds(ability.chance, state.rng)
  ) {
    return;
  }

  const isFrontal =
    ability.area === "front" || ability.target === "area_in_front_of_attacker";
  // Self-centered AoE (e.g. Elemental's Stomp): damage radiates from the
  // attacker itself in every direction, rather than from the impact point.
  const center = ability.area === "self" ? sourceSnapshot : primary;
  const inner = Number.isFinite(ability.radius)
    ? scaledAoeRadius(ability.radius)
    : effectiveRange(stats, state.map?.width);
  const outer = Number.isFinite(Number(ability.halfRadius))
    ? Math.max(inner, scaledAoeRadius(ability.halfRadius))
    : inner;
  const fraction = Number(ability.damageFraction) || 0;
  const flat = Number(ability.aoeDamage) || 0;
  const cleaveDamage =
    fraction > 0 ? weaponDamage * fraction : flat > 0 ? flat : 0;
  if (!(cleaveDamage > 0)) return;

  if (isFrontal) {
    const frontalAbility =
      Number.isFinite(Number(ability.halfRadius)) &&
      scaledAoeRadius(ability.halfRadius) > inner
        ? { ...ability, radius: ability.halfRadius }
        : ability;
    const shape = shapeFromAbility(
      frontalAbility,
      sourceSnapshot,
      buildFacing(state, sourceSnapshot, primary),
    );
    if (!(shape.range > 0)) {
      shape.range = effectiveRange(stats, state.map?.width);
    }
    const isFireBreath = ability.id === "fire_breath";
    applyShapeDamage(state, sourceSnapshot.side, shape, {
      damage: cleaveDamage,
      attackType: stats.attackType,
      spell: isFireBreath,
      excludeId: isFireBreath ? null : primary.id,
      skipReactive: true,
      groundOnly: !isFireBreath,
    });
    emitShapeFx(state, shape, { side: sourceSnapshot.side });
    spawnSplashFx(
      state,
      sourceSnapshot.x,
      sourceSnapshot.y,
      shape.range,
      sourceSnapshot.side,
    );
    return;
  }

  for (const victim of nearbyUnits(state, center.x, center.y, outer)) {
    if (
      victim.id === primary.id ||
      victim.side === sourceSnapshot.side ||
      victim.hp <= 0 ||
      unitStats(state, victim).isAir
    ) {
      continue;
    }
    const d = dist2(center.x, center.y, victim.x, victim.y);
    if (d > outer) continue;
    const amount = d <= inner ? cleaveDamage : cleaveDamage * 0.5;
    applyRawDamageToUnit(
      state,
      sourceSnapshot.side,
      { ...stats, damage: amount },
      victim,
    );
  }
  spawnSplashFx(state, center.x, center.y, outer, sourceSnapshot.side);
}

function resolveAttackAgainstUnit(
  state,
  sourceSnapshot,
  liveSource,
  attackerSide,
  stats,
  victim,
  context,
) {
  const defense = resolveIncomingDefense(
    unitStats(state, victim),
    {
      kind: "attack",
      attackType: stats.attackType,
      isRanged: context.isRanged,
      directProjectile: context.directProjectile,
    },
    state.rng,
  );

  if (defense.reflected) {
    applyReflectedProjectileDamage(state, victim.side, stats, liveSource);
    return false;
  }
  if (defense.negated) return false;

  const attackerDefinition = sourceSnapshot?.definition ?? null;
  const procs =
    attackerDefinition && context.triggerOnHit !== false
      ? resolveOnHitAbilities(
          attackerDefinition,
          unitStats(state, victim),
          state.rng,
        )
      : {
          damageMultiplier: 1,
          bonusDamage: 0,
          stunDuration: 0,
          chainLightning: null,
          carrionSwarm: null,
          bounceAttack: null,
          chillDuration: 0,
          poison: null,
          lifestealFraction: 0,
        };

  const attackerEntity = liveSource?.entity ?? liveSource ?? null;
  const attackerIsBuilding = liveSource?.type === "building";

  // Hibernation wake: next attack after sleep deals +100% (authored damageBonus).
  if (
    attackerEntity &&
    !attackerIsBuilding &&
    Number(attackerEntity.pendingWakeDamageBonus) > 0
  ) {
    stats = {
      ...stats,
      damage:
        (Number(stats.damage) || 0) *
        (1 + Number(attackerEntity.pendingWakeDamageBonus)),
    };
    delete attackerEntity.pendingWakeDamageBonus;
  }

  // Grab Tree: each successful swing consumes one hit charge.
  if (
    attackerEntity &&
    !attackerIsBuilding &&
    (Number(attackerEntity.statuses?.grab_tree?.hitsRemaining) || 0) > 0
  ) {
    attackerEntity.statuses.grab_tree.hitsRemaining -= 1;
    if (attackerEntity.statuses.grab_tree.hitsRemaining <= 0) {
      delete attackerEntity.statuses.grab_tree;
      state.effectiveStatsCache?.delete(attackerEntity.id);
    }
  }

  let onAttackBonus = 0;
  if (
    attackerEntity &&
    !attackerIsBuilding &&
    attackerDefinition &&
    context.triggerOnHit !== false
  ) {
    onAttackBonus = tryConsumeOnAttackAbility(
      state,
      attackerEntity,
      attackerDefinition,
    );
  }

  // Feedback (e.g. Nightelf Assassin/faeriedragon/Elune's Lantern): burns up
  // to N mana from the victim's current pool, dealing a multiple of the
  // burned amount as bonus damage on this same hit.
  const feedback = attackerDefinition ? feedbackAbility(attackerDefinition) : null;
  let feedbackBonus = 0;
  if (feedback) {
    const manaBurn = Math.min(
      Math.max(0, Number(victim.mana) || 0),
      Number(feedback.manaBurn) || 0,
    );
    if (manaBurn > 0) {
      feedbackBonus = manaBurn * (Number(feedback.manaBurnMultiplier) || 1);
      victim.mana = Math.max(0, (Number(victim.mana) || 0) - manaBurn);
    }
  }

  // Manaburn (Nature's Furbolg Elder Shaman): same mana-burn-as-damage
  // pattern as Feedback above, but chance-gated instead of always-on.
  const manaburn = attackerDefinition ? manaburnAbility(attackerDefinition) : null;
  let manaburnBonus = 0;
  if (manaburn && procSucceeds(manaburn.chance, state.rng)) {
    const burned = Math.min(
      Math.max(0, Number(victim.mana) || 0),
      Number(manaburn.manaBurnAmount) || 0,
    );
    if (burned > 0) {
      manaburnBonus = burned;
      victim.mana = Math.max(0, (Number(victim.mana) || 0) - burned);
    }
  }

  // Incinerate (e.g. Corrupted's Void Keeper/Void Walker): consecutive hits
  // on the same target deal growing bonus damage; switching targets resets
  // the streak.
  const incinerate = attackerDefinition ? incinerateAbility(attackerDefinition) : null;
  let incinerateBonus = 0;
  if (incinerate && attackerEntity && !attackerIsBuilding) {
    if (attackerEntity.incinerateTargetId !== victim.id) {
      attackerEntity.incinerateTargetId = victim.id;
      attackerEntity.incinerateStacks = 0;
    }
    incinerateBonus = incinerateStackBonus(
      incinerate,
      attackerEntity.incinerateStacks,
    );
    attackerEntity.incinerateStacks =
      (Number(attackerEntity.incinerateStacks) || 0) + 1;
  }

  // Riptide Attack (Naga's Winged Riptide Serpent): flat % extra damage vs
  // flying victims, on top of the base weapon roll.
  const bonusVsAir = attackerDefinition ? bonusVsAirAbility(attackerDefinition) : null;
  const bonusVsAirDamage =
    bonusVsAir && isAirUnit(state, victim)
      ? stats.damage * (Number(bonusVsAir.bonusVsAirFraction) || 0)
      : 0;

  const weaponDamage = stats.damage * procs.damageMultiplier;
  const mitigated =
    (weaponDamage +
      procs.bonusDamage +
      onAttackBonus +
      feedbackBonus +
      manaburnBonus +
      incinerateBonus +
      bonusVsAirDamage) *
      defense.damageMultiplier -
    (Number(defense.flatReduction) || 0);
  const damageFloor = Number.isFinite(Number(defense.minDamageAfterFlat))
    ? Number(defense.minDamageAfterFlat)
    : 0;
  const hitStats = {
    ...stats,
    damage: Math.max(damageFloor, mitigated),
  };
  const damage = applyRawDamageToUnit(state, attackerSide, hitStats, victim);
  if (damage <= 0) return false;

  // Direct (non-projectile) building hits — projectile impacts reveal in
  // resolveProjectileImpact so splash/drift still counts once.
  if (!context.directProjectile) {
    tryBuildingRevealOnHit(
      state,
      liveSource?.entity ?? liveSource,
      victim.x,
      victim.y,
    );
  }

  if (attackerEntity && !attackerIsBuilding) {
    tryConsumeCallOfThunder(state, attackerSide, attackerEntity, stats, victim);
  }
  if (attackerEntity && !attackerIsBuilding && victim.hp > 0) {
    tryStaticShock(state, victim, attackerEntity, stats);
  }

  if (victim.hp <= 0) {
    if (incinerate) {
      triggerIncinerateExplosion(state, attackerSide, incinerate, victim.x, victim.y, victim.side);
    }
    if (attackerEntity && !attackerIsBuilding) {
      tryVampireRaiseOnKill(state, attackerEntity, victim);
      // Berserk (e.g. Orc Troll Berserker/Trapper): rampage on kill —
      // attack/move speed up, takes more damage, for a fixed duration.
      const berserk = berserkAbility(attackerDefinition);
      if (berserk && attackerEntity.hp > 0) {
        applyBerserkOnKill(attackerEntity, berserk);
      }
      // Heal on Kill (e.g. Nightelf Avenging Spirit/Avatar of Vengeance).
      const healOnKill = healOnKillAbility(attackerDefinition);
      if (
        healOnKill &&
        attackerEntity.hp > 0 &&
        typeof attackerEntity.maxHp === "number"
      ) {
        const fraction = Number(healOnKill.healFraction) || 0;
        if (fraction > 0) {
          attackerEntity.hp = Math.min(
            attackerEntity.maxHp,
            attackerEntity.hp + attackerEntity.maxHp * fraction,
          );
        }
      }
    }
    // Revenge (e.g. Nightelf Avatar of Vengeance): retaliates against the
    // killing unit only — tooltip is explicit that buildings take none.
    const revenge = revengeAbility(unitStats(state, victim));
    if (revenge && attackerEntity && !attackerIsBuilding) {
      const revengeDamage = Number(revenge.damage) || 0;
      if (revengeDamage > 0) {
        applyRawDamageToUnit(
          state,
          victim.side,
          { damage: revengeDamage, attackType: revenge.attackType || "chaos" },
          attackerEntity,
        );
      }
    }
  }

  const victimCcImmune = hasCcImmunity(unitStats(state, victim));
  if (procs.stunDuration > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    victim.statuses.stun = Math.max(
      Number(victim.statuses.stun) || 0,
      procs.stunDuration,
    );
  }
  if (procs.chillDuration > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    victim.statuses.slow = {
      remaining: Math.max(
        Number(victim.statuses.slow?.remaining) || 0,
        procs.chillDuration,
      ),
      moveSpeedFactor: 0.5,
      attackSpeedFactor: 0.75,
      sourceId: sourceSnapshot?.id,
    };
  }
  if (procs.slowDuration > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    const existingSlow = victim.statuses.slow;
    victim.statuses.slow = {
      remaining: Math.max(Number(existingSlow?.remaining) || 0, procs.slowDuration),
      moveSpeedFactor: Math.min(
        Number.isFinite(existingSlow?.moveSpeedFactor) ? existingSlow.moveSpeedFactor : 1,
        procs.slowMoveSpeedFactor,
      ),
      attackSpeedFactor: Number.isFinite(existingSlow?.attackSpeedFactor)
        ? existingSlow.attackSpeedFactor
        : 1,
      sourceId: sourceSnapshot?.id,
    };
  }
  // Frost Attack (Northern): roots the victim in ice (treated as a stun —
  // "freezes the target to the ground") and burns it for a flat DPS while
  // frozen. Reuses the generic `stun` status plus a dedicated DoT status
  // (ticked alongside poison/infest) since stun alone carries no damage.
  if (procs.freeze && victim.hp > 0 && !victimCcImmune) {
    const duration =
      Number(procs.freeze.freezeDuration) ||
      Number(
        String(procs.freeze.rawDescription ?? "").match(
          /for\s+(\d+(?:\.\d+)?)\s*sec/i,
        )?.[1],
      ) ||
      7;
    const dps =
      Number(procs.freeze.freezeDps) ||
      Number(
        String(procs.freeze.rawDescription ?? "").match(
          /(\d+(?:\.\d+)?)\s*damage\s+per\s+second/i,
        )?.[1],
      ) ||
      15;
    victim.statuses ??= {};
    victim.statuses.stun = Math.max(Number(victim.statuses.stun) || 0, duration);
    victim.statuses.frozen = {
      remaining: Math.max(Number(victim.statuses.frozen?.remaining) || 0, duration),
      dps,
      sourceSide: attackerSide,
    };
  }
  // Frost Armor (Northern's Ice Troll Shadow Priest/Witch Doctor): melee
  // attackers who connect against an armored ally get chilled themselves,
  // as retaliation — direction is reversed from every other proc above
  // (victim's buff punishes the attacker, not the other way around).
  const frostArmor = victim.statuses?.frost_armor;
  if (
    frostArmor &&
    (Number(frostArmor.remaining) || 0) > 0 &&
    Number(frostArmor.meleeChillDuration) > 0 &&
    !context.isRanged &&
    attackerEntity &&
    !attackerIsBuilding &&
    attackerEntity.hp > 0 &&
    !hasCcImmunity(unitStats(state, attackerEntity))
  ) {
    attackerEntity.statuses ??= {};
    attackerEntity.statuses.slow = {
      remaining: Math.max(
        Number(attackerEntity.statuses.slow?.remaining) || 0,
        Number(frostArmor.meleeChillDuration),
      ),
      moveSpeedFactor: 0.5,
      attackSpeedFactor: 0.75,
      sourceId: victim.id,
    };
  }
  // Corrosive Attack (e.g. Nightelf Avenging Spirit/Avatar of Vengeance):
  // temporary armor reduction, refreshed (not stacked) per hit.
  const corrosive = attackerDefinition
    ? corrosiveAttackAbility(attackerDefinition)
    : null;
  if (corrosive && victim.hp > 0 && !victimCcImmune && Number(corrosive.armorBonus) < 0) {
    victim.statuses ??= {};
    victim.statuses.corrosive_attack = {
      remaining: Math.max(
        Number(victim.statuses.corrosive_attack?.remaining) || 0,
        Number(corrosive.duration) || 1.5,
      ),
      armorBonus: Number(corrosive.armorBonus),
    };
  }
  // Corrosive Breath (Nature's Emerald Dragon): unlike Corrosive Attack above,
  // this stacks permanently (no remaining/expiry) up to a per-target cap.
  if (procs.armorShredMax > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    const current = Number(victim.statuses.corrosive_breath?.armorBonus) || 0;
    victim.statuses.corrosive_breath = {
      armorBonus: Math.max(-procs.armorShredMax, current - procs.armorShredPerHit),
    };
  }
  if (procs.poison && victim.hp > 0) {
    applyPoisonStatus(victim, procs.poison, attackerSide);
    // Salamander's Poison spits an AoE cloud ("130 area") rather than only
    // affecting the direct victim — spread the same status to other nearby
    // enemies. Gated on an explicit radius so other races' single-target
    // on-hit poisons (no radius set) are unaffected.
    if (Number.isFinite(procs.poison.radius) && procs.poison.radius > 0) {
      const splashRadius = scaledAoeRadius(procs.poison.radius);
      for (const nearby of nearbyUnits(state, victim.x, victim.y, splashRadius)) {
        if (
          nearby.id === victim.id ||
          nearby.side === attackerSide ||
          nearby.hp <= 0 ||
          dist2(victim.x, victim.y, nearby.x, nearby.y) > splashRadius
        ) {
          continue;
        }
        applyPoisonStatus(nearby, procs.poison, attackerSide);
      }
    }
  }
  // Abolish Magic (Nature): strip positive buffs from the hit target, or from
  // every enemy in an authored AoE (Ancient Keeper's 100-range variant).
  if (procs.abolishMagic && victim.hp > 0) {
    const abolish = procs.abolishMagic;
    const aoe = Number.isFinite(Number(abolish.radius))
      ? scaledAoeRadius(Number(abolish.radius))
      : 0;
    const targets =
      aoe > 0
        ? nearbyUnits(state, victim.x, victim.y, aoe).filter(
            (unit) =>
              unit.side !== attackerSide &&
              unit.hp > 0 &&
              dist2(victim.x, victim.y, unit.x, unit.y) <= aoe,
          )
        : [victim];
    const buffKeys = [
      "blessing",
      "prayer",
      "holy_power",
      "shaman_buff",
      "frost_armor",
      "tribal_blessing",
      "global_endurance",
      "global_healing",
      "roar",
      "wilderness_resist",
      "howl",
      "natures_touch",
      "rejuvenation",
      "feral_rage",
    ];
    for (const foe of targets) {
      foe.statuses ??= {};
      for (const key of buffKeys) {
        if (foe.statuses[key]) delete foe.statuses[key];
      }
      state.effectiveStatsCache?.delete(foe.id);
    }
  }
  // Soul Steal: finishes off a target that survived the weapon hit. Lich
  // King's Decaying Attack additionally heals the caster (healFraction 0.5,
  // carried through from the ability data via soulStealHealFraction); the
  // Turret of Souls' plain Soul Steal has no heal (healFraction 0).
  // Gated by CC-immunity like other execute/debuff procs above.
  if (procs.soulSteal && victim.hp > 0 && !victimCcImmune) {
    victim.hp = 0;
    grantKillBounty(state, attackerSide, victim);
    if (
      procs.soulStealHealFraction > 0 &&
      attackerEntity &&
      attackerEntity.hp > 0 &&
      typeof attackerEntity.maxHp === "number"
    ) {
      attackerEntity.hp = Math.min(
        attackerEntity.maxHp,
        attackerEntity.hp + attackerEntity.maxHp * procs.soulStealHealFraction,
      );
    }
  }
  // Death and Decay (Lich King's Decaying Attack sibling roll): ground zone
  // that drains a fraction of each enemy's max HP per second.
  if (procs.deathAndDecay && sourceSnapshot) {
    spawnDeathAndDecayHazard(
      state,
      attackerSide,
      victim.x,
      victim.y,
      procs.deathAndDecay,
    );
  }
  // Blind (Desert Harpy Witch): the victim itself starts missing most of its
  // own attacks — reuses the sandcloud miss-chance status, same effect.
  if (procs.blindDuration > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    victim.statuses.sandcloud = {
      remaining: Math.max(
        Number(victim.statuses.sandcloud?.remaining) || 0,
        procs.blindDuration,
      ),
      missChance: Math.max(
        Number(victim.statuses.sandcloud?.missChance) || 0,
        procs.blindMissChance,
      ),
      sourceId: sourceSnapshot?.id,
    };
  }
  // Fowlhunter / Elite Fowlhunter / Searing Arrows (Desert Gnoll line):
  // "when damaged by a flying unit, it focuses the unit" — reuses the taunt
  // status/pickTarget wiring so the Gnoll retaliates against its attacker.
  if (victim.hp > 0 && attackerEntity && attackerDefinition?.isAir) {
    const focusAbility = (unitStats(state, victim)?.abilities ?? []).find(
      (ability) => /focuses?\s+the\s+unit/i.test(ability.rawDescription ?? ""),
    );
    if (focusAbility) {
      victim.statuses ??= {};
      victim.statuses.taunt = {
        remaining: 8,
        targetId: attackerEntity.id,
        sourceId: attackerEntity.id,
      };
    }
  }
  if (procs.weakenDuration > 0 && victim.hp > 0 && !victimCcImmune) {
    victim.statuses ??= {};
    victim.statuses.weakened = {
      remaining: Math.max(
        Number(victim.statuses.weakened?.remaining) || 0,
        procs.weakenDuration,
      ),
      damageBonus: Math.min(
        Number(victim.statuses.weakened?.damageBonus) || 0,
        procs.weakenAmount,
      ),
    };
  }
  // Overtake (Corrupted's Incubus): mind control, same exclusions as the
  // building-cast control_enemy active (never legendary, blocked by Energy
  // Shield, and — since it counts as a negative effect — CC immunity).
  if (
    procs.overtake &&
    victim.hp > 0 &&
    !victimCcImmune &&
    unitStats(state, victim)?.isLegendary !== true
  ) {
    if (resolveEnergyShieldHit(state, victim) !== "blocked") {
      victim.side = attackerSide;
      victim.target = null;
      victim.pathPhase = "march";
    }
  }
  const lifestealFraction = Math.max(
    Number(procs.lifestealFraction) || 0,
    Number(stats.lifestealFraction) || 0,
  );
  if (
    lifestealFraction > 0 &&
    attackerEntity &&
    attackerEntity.hp > 0 &&
    typeof attackerEntity.maxHp === "number"
  ) {
    attackerEntity.hp = Math.min(
      attackerEntity.maxHp,
      attackerEntity.hp + damage * lifestealFraction,
    );
  }
  // Thornshell / thorns: reflect melee damage only.
  if (!context.isRanged && !attackerIsBuilding && attackerEntity?.hp > 0) {
    const reflect = Math.max(
      reflectFraction(unitStats(state, victim)),
      Number(effectiveUnitStats(state, victim).reflectFraction) || 0,
    );
    if (reflect > 0) {
      applyRawDamageToUnit(
        state,
        victim.side,
        { ...stats, damage: damage * reflect },
        attackerEntity,
        { skipReactive: true },
      );
    }
  }
  if (sourceSnapshot && context.triggerOnHit !== false) {
    applyCleave(state, sourceSnapshot, victim, stats, weaponDamage);
    if (procs.carrionSwarm) {
      applyCarrionSwarm(state, sourceSnapshot, victim, procs.carrionSwarm);
    }
    if (procs.bounceAttack) {
      applyBounceAttack(state, sourceSnapshot, victim, stats, weaponDamage, procs.bounceAttack);
    }
    if (procs.chainLightning) {
      applyChainLightning(state, sourceSnapshot, victim, procs.chainLightning);
    }
    if (procs.clubSwipe) {
      applyClubSwipe(state, sourceSnapshot, procs.clubSwipe, victim);
    }
    applyLineDamage(state, sourceSnapshot, victim, stats, weaponDamage);
    applyAstralGrenade(state, sourceSnapshot, victim);
    applyLineSpellDamage(state, sourceSnapshot, victim);
    if (attackerEntity && !attackerIsBuilding && attackerEntity.hp > 0) {
      trySpawnOnHitIllusion(state, attackerEntity, attackerDefinition);
      tryAttackCountSplit(state, attackerEntity, attackerDefinition);
    }
  }
  return true;
}

/**
 * Line Damage (e.g. Elf Ballista): the weapon hit also strikes every enemy
 * within `radius` behind the primary target, along the attacker→target
 * line, at full weapon damage — no falloff, unlike cleave/bounce.
 */
function applyLineDamage(state, sourceSnapshot, primary, stats, weaponDamage) {
  const ability = lineDamageAbility(sourceSnapshot.definition);
  if (!ability) return;
  const shape = shapeFromAbility(
    ability,
    primary,
    buildFacing(state, sourceSnapshot, primary),
  );
  if (!(shape.range > 0)) return;
  applyShapeDamage(state, sourceSnapshot.side, shape, {
    damage: weaponDamage,
    attackType: stats.attackType,
    excludeId: primary.id,
    skipReactive: true,
  });
  emitShapeFx(state, shape, { side: sourceSnapshot.side });
}

/**
 * Line Damage's flat-spell-bonus variant (Corrupted's Infernal Tank/Machine):
 * every attack deals a fixed spell-damage bonus to the primary target and to
 * any other enemies standing behind it along the same forward line (same
 * geometry as applyLineDamage above, just spell damage instead of weapon
 * damage, and a fixed amount instead of the falling-off weapon hit).
 */
function applyLineSpellDamage(state, sourceSnapshot, primary) {
  const ability = lineSpellDamageAbility(sourceSnapshot.definition);
  if (!ability) return;
  const bonus = Number(ability.damage) || abilitySpellDamage(ability);
  if (!(bonus > 0)) return;
  applySpellDamage(state, sourceSnapshot.side, bonus, primary);

  const shape = shapeFromAbility(
    { ...ability, range: ability.range ?? ability.lineWidth },
    primary,
    buildFacing(state, sourceSnapshot, primary),
  );
  if (!(shape.range > 0)) return;
  applyShapeDamage(state, sourceSnapshot.side, shape, {
    damage: bonus,
    spell: true,
    excludeId: primary.id,
  });
  emitShapeFx(state, shape, { side: sourceSnapshot.side });
}

/**
 * Astral Grenade (Mech's Flamegunner Sergeant): every hit also burns up to
 * `manaBurn` mana from the target (dealing that amount as bonus spell
 * damage) and deals a flat AoE slow/damage burst around the target.
 */
function applyAstralGrenade(state, sourceSnapshot, primary) {
  const ability = astralGrenadeAbility(sourceSnapshot.definition);
  if (!ability || !primary || primary.hp <= 0) return;

  const manaBurn = Math.min(
    Number(ability.manaBurn) || 0,
    Number(primary.mana) || 0,
  );
  if (manaBurn > 0) {
    primary.mana = Math.max(0, (Number(primary.mana) || 0) - manaBurn);
    applySpellDamage(state, sourceSnapshot.side, manaBurn, primary);
  }

  const flatDamage = Number(ability.aoeDamage) || 0;
  const radius = scaledAoeRadius(Number(ability.radius) || 0);
  if (!(flatDamage > 0) || !(radius > 0)) return;
  const slowFactor = 1 - Math.max(0, Math.min(1, Number(ability.slowAmount) || 0.5));
  const slowDuration = Number(ability.slowDuration) || 3;

  for (const victim of nearbyUnits(state, primary.x, primary.y, radius)) {
    if (
      victim.side === sourceSnapshot.side ||
      victim.hp <= 0 ||
      dist2(primary.x, primary.y, victim.x, victim.y) > radius
    ) {
      continue;
    }
    applySpellDamage(state, sourceSnapshot.side, flatDamage, victim);
    if (victim.hp > 0 && !hasCcImmunity(unitStats(state, victim))) {
      victim.statuses ??= {};
      victim.statuses.slow = {
        remaining: Math.max(Number(victim.statuses.slow?.remaining) || 0, slowDuration),
        moveSpeedFactor: Math.min(slowFactor, Number(victim.statuses.slow?.moveSpeedFactor) ?? 1),
        sourceId: sourceSnapshot.id,
      };
    }
  }
  emitSkillFx(state, "cast", sourceSnapshot, primary, radius);
}

function tryConsumeOnAttackAbility(state, attacker, definition) {
  if (!attacker || !definition) return 0;
  for (const ability of definition.abilities ?? []) {
    if (ability.castMode !== "on_attack" && ability.id !== "backstab") {
      continue;
    }
    if (ability.type !== "active") continue;
    if (!canCast(state, attacker, ability, true)) continue;
    commitActiveAbilityCast(attacker, ability);
    return (
      Number(ability.bonusDamage) ||
      abilityNumericFromText(ability, [/\+(\d+(?:\.\d+)?)\s+bonus\s+damage/i]) ||
      150
    );
  }
  return 0;
}

function applyPoisonStatus(victim, ability, sourceSide) {
  victim.statuses ??= {};
  const duration =
    Number(ability.duration) ||
    abilityNumericFromText(ability, [
      /for\s+(\d+(?:\.\d+)?)\s*sec/i,
      /during\s+(\d+(?:\.\d+)?)\s*seconds?/i,
    ]) ||
    5;
  const dps =
    Number(ability.dps) ||
    abilityNumericFromText(ability, [
      /(\d+(?:\.\d+)?)\s*(?:spell\s+)?dps/i,
      /(\d+(?:\.\d+)?)\s*dmg\/sec/i,
    ]) ||
    8;
  // Salamander's Poison also carries a flat armor shred — folded into the
  // generic activeStatusBonuses() armorBonus summation, so no other engine
  // change is needed to make it count against incoming damage.
  const armorBonus = -Math.max(0, Number(ability.armorReduction) || 0);
  victim.statuses.poison = {
    remaining: Math.max(Number(victim.statuses.poison?.remaining) || 0, duration),
    dps,
    sourceSide,
    ...(armorBonus < 0 ? { armorBonus } : {}),
  };
  const slowAmount = Math.max(
    0,
    Math.min(
      1,
      Number(ability.slowAmount) ||
        Number(
          String(ability.rawDescription ?? "").match(
            /movement\s+speed\s+(?:is\s+)?reduced\s+by\s+(\d+(?:\.\d+)?)\s*%/i,
          )?.[1],
        ) / 100 ||
        0.25,
    ),
  );
  // Attack-speed component of the slow is only honored when the parsed data
  // explicitly carries it (attackSpeedBonus) — tooltip phrasing for "attack
  // and movement speed" varies too much across races to regex-parse reliably.
  const attackSlowAmount = Math.max(
    0,
    Math.min(1, Number(ability.attackSpeedBonus) || 0),
  );
  victim.statuses.slow = {
    remaining: Math.max(Number(victim.statuses.slow?.remaining) || 0, duration),
    moveSpeedFactor: 1 - slowAmount,
    sourceId: sourceSide,
    ...(attackSlowAmount > 0 ? { attackSpeedFactor: 1 - attackSlowAmount } : {}),
  };
}

/** Berserk: on-kill self-buff (attack/move speed up, damage taken up) for a fixed duration. */
function applyBerserkOnKill(attacker, ability) {
  attacker.statuses ??= {};
  const duration = Number(ability.duration) || 6;
  attacker.statuses.berserk = {
    remaining: Math.max(Number(attacker.statuses.berserk?.remaining) || 0, duration),
    attackSpeedBonus: Number(ability.attackSpeedBonus) || 2,
    moveSpeedFactor: 1 + (Number(ability.moveSpeedBonus) || 0.25),
    damageTakenBonus: Number(ability.damageTakenBonus) || 0.1,
  };
}

function applyCarrionSwarm(state, sourceSnapshot, primary, ability) {
  const amount =
    Number(ability.aoeDamage) ||
    abilityNumericFromText(ability, [/deals?\s+(\d+(?:\.\d+)?)\s+damage/i]) ||
    70;
  if (!(amount > 0)) return;
  // WC3 AUcs / A05M: traveling wave from caster along caster→target.
  // Ucs3=650 travel, aare=150 corridor width, Ucs1=70 damage.
  const facing = buildFacing(state, sourceSnapshot, primary);
  const maxTravel = Number.isFinite(Number(ability.range)) && Number(ability.range) > 0
    ? Number(ability.range) * COMBAT_RANGE_SCALE
    : scaledAoeRadius(Number(ability.radius) || 650);
  if (!(maxTravel > 0)) return;
  const halfWidth = abilityHalfWidth(
    {
      lineWidth: ability.lineWidth ?? ability.finalWidth ?? 150,
      halfWidth: ability.halfWidth,
    },
    maxTravel,
  );
  spawnTravelingWave(state, {
    ox: sourceSnapshot.x,
    oy: sourceSnapshot.y,
    ux: facing.ux,
    uy: facing.uy,
    maxTravel,
    halfWidth,
    speed: abilityWaveSpeed(ability),
    damage: amount,
    spell: true,
    side: sourceSnapshot.side,
    sourceId: sourceSnapshot.id,
  });
}

/**
 * Heavy Club / Club Mastery (Desert Ogre / Ogre Lord) swipe half: a second,
 * independent chance roll (separate from the on-hit stun proc) deals frontal
 * cone damage from the attacker toward the primary target.
 */
function applyClubSwipe(state, sourceSnapshot, ability, primary = null) {
  const amount = Number(ability.swipeDamage) || 0;
  if (!(amount > 0)) return;
  const facing = buildFacing(state, sourceSnapshot, primary);
  const shape = shapeFromAbility(
    {
      ...ability,
      shape: ability.shape || "cone",
      area: ability.area || "front",
      range: ability.range || ability.swipeRadius || 100,
    },
    sourceSnapshot,
    facing,
  );
  applyShapeDamage(state, sourceSnapshot.side, shape, {
    damage: amount,
    spell: true,
  });
  emitShapeFx(state, shape, { side: sourceSnapshot.side });
}

/**
 * Bouncing Attack (war3map.w3u ua1w=mbounce): after the primary weapon hit,
 * hop like Chain Lightning — nearest unvisited enemy within ua1f bounce
 * range from the current victim; damage and missile land together.
 * Falloff is udl1 (damageReductionPerBounce); max hops from utc1.
 */
function applyBounceAttack(state, sourceSnapshot, primary, stats, weaponDamage, ability) {
  const {
    maxTargets,
    damageReductionPerBounce: reduction,
    bounceRange: bounceRangeWu,
  } = bouncingAttackParams(ability);
  const bounceRange = Math.max(0, bounceRangeWu * COMBAT_RANGE_SCALE);
  if (
    !(weaponDamage > 0) ||
    !primary ||
    maxTargets <= 1 ||
    !(bounceRange > 0)
  ) {
    return;
  }

  const visited = new Set([primary.id]);
  const side = sourceSnapshot.side;
  const hopsRemaining = maxTargets - 1;

  const spawnHop = (from, damage, hopsLeft) => {
    if (hopsLeft <= 0 || !(bounceRange > 0)) return;
    const next = nextChainLightningTarget(
      state,
      side,
      from,
      bounceRange,
      visited,
    );
    if (!next) return;
    const def = sourceSnapshot?.definition ?? stats;
    const profile = projectileProfile(def, worldScale(state.map?.width));
    createProjectile(
      state,
      { x: from.x, y: from.y },
      { x: next.x, y: next.y },
      side,
      {
        profileId: profile.profileId,
        speed: profile.speed,
        kind: profile.kind ?? def.attackType,
        visual: profile.visual,
        guidance: "home",
        impact: "spell_payload",
        payload: {
          intended: { type: "unit", id: next.id },
          onImpact: (game, projectile) => {
            const victim = indexedUnit(game, projectile.payload.intended.id);
            if (!victim || victim.hp <= 0) return;
            applyRawDamageToUnit(
              game,
              side,
              { ...stats, damage },
              victim,
              { skipReactive: true },
            );
            visited.add(victim.id);
            const left = hopsLeft - 1;
            if (left <= 0) return;
            spawnHop(victim, damage * (1 - reduction), left);
          },
        },
      },
    );
  };

  spawnHop(primary, weaponDamage * (1 - reduction), hopsRemaining);
}

function tryReactiveOnDamaged(state, victim) {
  const definition = unitStats(state, victim);
  for (const ability of definition?.abilities ?? []) {
    if (ability.type !== "reactive") continue;
    if (!canCast(state, victim, ability, true)) continue;
    commitActiveAbilityCast(victim, ability);
    const radius = scaledAoeRadius(Number(ability.radius) || 400);
    const amount =
      Number(ability.aoeDamage) ||
      abilitySpellDamage(ability) ||
      abilityNumericFromText(ability, [
        /dealing\s+(\d+(?:\.\d+)?)\s+damage/i,
        /(\d+(?:\.\d+)?)\s+damage\s+per\s+target/i,
      ]) ||
      45;
    for (const foe of nearbyUnits(state, victim.x, victim.y, radius)) {
      if (
        foe.side === victim.side ||
        foe.hp <= 0 ||
        dist2(victim.x, victim.y, foe.x, foe.y) > radius
      ) {
        continue;
      }
      applySpellDamage(state, victim.side, amount, foe);
    }
    emitSkillFx(state, "cast", victim, victim, radius);
    return true;
  }
  return false;
}

function destroyBuilding(state, building, attackerSide = null) {
  if (
    attackerSide &&
    attackerSide !== building.side &&
    state[attackerSide]?.eco
  ) {
    const def = buildingDefinition(state, building);
    const bounty = Number(def?.bounty);
    if (bounty > 0) {
      grantBounty(state[attackerSide].eco, bounty);
      spawnBountyFx(state, building.x, building.y - 14, bounty, attackerSide);
    }
  }
  freeBuildingFootprint(state, building.side, building.cell);
  state[building.side].buildings = state[building.side].buildings.filter(
    (b) => b.id !== building.id,
  );
  for (const u of state.units) {
    if (u.target?.type === "building" && u.target.id === building.id) u.target = null;
  }
}

/**
 * Fire at a frozen aim point. Damage is applied on impact (except true melee).
 * Attack-speed auras only shorten cooldown — they must not multiply damage.
 */
function cloneCombatData(value) {
  if (Array.isArray(value)) return value.map(cloneCombatData);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, cloneCombatData(entry)]),
  );
}

function createAttackSourceSnapshot(from, side, stats) {
  if (!from?.defId) return null;
  return {
    id: from.id,
    side,
    x: from.x,
    y: from.y,
    definition: {
      ...stats,
      abilities: cloneCombatData(stats.abilities ?? []),
    },
  };
}

function highestMissChance(statuses = {}) {
  let best = 0;
  for (const status of Object.values(statuses)) {
    const chance = Number(status?.missChance) || 0;
    if (chance > best) best = chance;
  }
  return best;
}

/**
 * WC3 high-ground miss: ranged shots from a lower cliff at a higher cliff
 * roll `HIGH_GROUND_MISS_CHANCE`. Air attackers/targets ignore cliffs.
 */
export function shouldMissHighGround(state, from, stats, aim, target) {
  if (!usesProjectile(stats)) return false;
  if (isAirUnit(state, from)) return false;
  if (target?.type === "unit") {
    const victim = indexedUnit(state, target.id);
    if (victim && isAirUnit(state, victim)) return false;
  }
  if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.y)) return false;
  const fromLevel = cliffLevelAt(state.map, from.x, from.y);
  const toLevel = cliffLevelAt(state.map, aim.x, aim.y);
  return fromLevel < toLevel;
}

/**
 * Optional fire tweaks (castle garrison): longer corner→target paths need a
 * modest speed bump plus home guidance so the shared 128-wu hit window still
 * connects while the raider is marching.
 *
 * @param {object} [opts]
 * @param {number} [opts.speed]
 * @param {string} [opts.guidance]
 */
function fireAttack(state, from, side, stats, target, aim, opts = {}) {
  const victimSide = victimSideFromTarget(state, target);
  if (victimSide) pushAttackReveal(state, from, side, victimSide);

  const missChance = highestMissChance(from.statuses);
  if (missChance > 0 && state.rng() < missChance) {
    emitSkillFx(state, "cast", from, from, 16);
    return;
  }
  if (
    shouldMissHighGround(state, from, stats, aim, target) &&
    state.rng() < HIGH_GROUND_MISS_CHANCE
  ) {
    emitSkillFx(state, "cast", from, from, 16);
    state.fx.push({
      type: "miss",
      x: from.x,
      y: from.y - 18,
      life: 0.7,
      maxLife: 0.7,
      side,
    });
    return;
  }
  const atk = {
    damage: stats.damage,
    attackType: stats.attackType,
    canAttackAir: stats.canAttackAir,
    canAttackGround: stats.canAttackGround,
    lifestealFraction: stats.lifestealFraction,
    abilities: stats.abilities,
    // Needed so radius-less cleave-style abilities (e.g. Elemental's Stomp,
    // Fire Breath) can fall back to the attacker's own weapon range via
    // effectiveRange() instead of a hardcoded default.
    range: stats.range,
  };
  const sourceSnapshot = createAttackSourceSnapshot(from, side, stats);
  if (!usesProjectile(stats)) {
    if (target.type === "unit") {
      const victim = indexedUnit(state, target.id);
      if (victim) {
        resolveAttackAgainstUnit(state, sourceSnapshot, from, side, atk, victim, {
          isRanged: false,
          directProjectile: false,
          triggerOnHit: true,
        });
      }
    } else {
      applyDamageToTarget(state, side, atk, target);
    }
    return;
  }
  const profile = projectileProfile(stats, worldScale(state.map?.width));
  // Unit data ability, or pre-scaled tower zones attached on the stats object.
  const dataSplash =
    splashAbility(stats, COMBAT_RANGE_SCALE) ?? stats.splashZones ?? null;
  // Bouncing Attack (e.g. Nightelf Glaive Thrower) is an explicit chain-to-N-
  // enemies mechanic, distinct from and not stacking with the generic siege
  // attack-type's default zone splash below.
  const hasBounceInstead = bouncingAttackAbility(stats) != null;
  const splashZones =
    dataSplash ??
    (!hasBounceInstead && profile.splash > 0
      ? {
          radius: profile.splash,
          full: 0,
          half: profile.splash,
          quarter: profile.splash,
          mediumFactor: 1,
          smallFactor: 1,
          hasDistanceFalloff: false,
        }
      : null);
  const speed =
    Number.isFinite(Number(opts.speed)) && Number(opts.speed) > 0
      ? Number(opts.speed)
      : profile.speed;
  createProjectile(state, from, aim, side, {
    ...profile,
    speed,
    profileId: profile.profileId,
    kind: profile.kind ?? stats.attackType,
    visual: profile.visual,
    guidance: opts.guidance ?? profile.guidance,
    impact: profile.impact,
    payload: {
      stats: atk,
      intended: { ...target },
      sourceId: from?.defId ? from.id : null,
      sourceSnapshot,
      splash: splashZones?.radius ?? 0,
      splashZones,
    },
  });
}

function tickProjectiles(state, dt) {
  tickProjectilesCore(state, dt, resolveProjectileImpact, {
    locateUnit: indexedUnit,
    locateBuilding: (game, id) => {
      for (const side of ["player", "ai"]) {
        const b = game[side]?.buildings?.find((x) => x.id === id && x.hp > 0);
        if (b) return b;
      }
      return null;
    },
  });
}

/**
 * Point-target impact at frozen (tx, ty), unless guidance retargeted in tick.
 * unit_if_near: hit intended only if still near the aim point.
 * ground_blast / splash zones: detonate at impact even if target drifted/died.
 * spell_payload: custom onImpact on the payload.
 */
function resolveProjectileImpact(state, p) {
  const payload = p.payload;
  if (!payload) return;
  emitImpactFx(state, p);

  if (p.impact === "spell_payload" && typeof payload.onImpact === "function") {
    payload.onImpact(state, p);
    return;
  }

  const {
    stats,
    intended,
    sourceId = null,
    sourceSnapshot = null,
    splash = 0,
    splashZones = null,
  } = payload;
  if (!stats) return;
  const liveSource = liveProjectileSourceFor(state, sourceId);
  // Tower reveal-on-hit: fire at impact even when the primary unit drifted
  // outside the direct-hit window (splash still damages them).
  if (liveSource?.type === "building" && intended?.type === "unit") {
    tryBuildingRevealOnHit(
      state,
      liveSource.entity ?? liveSource,
      p.tx,
      p.ty,
    );
  }
  const burningAmmo = sourceSnapshot ? burningAmmoAbility(sourceSnapshot.definition) : null;
  if (burningAmmo) {
    spawnBurnHazard(state, p.side, p.tx, p.ty, burningAmmo);
  }
  const zones =
    splashZones ??
    (splash > 0
      ? {
          radius: splash,
          full: 0,
          half: splash,
          quarter: splash,
          mediumFactor: 1,
          smallFactor: 1,
        }
      : null);

  if (zones && zones.radius > 0) {
    spawnSplashFx(state, p.tx, p.ty, zones.radius, p.side, p.visual || stats.attackType);
    const directHit = resolveSplashPrimary(
      state,
      sourceSnapshot,
      liveSource,
      p.side,
      stats,
      intended,
      p.tx,
      p.ty,
    );
    applyAttackSplash(state, p.side, stats, p.tx, p.ty, zones, directHit);
    return;
  }

  if (intended?.type === "unit") {
    const victim = indexedUnit(state, intended.id);
    if (
      victim &&
      dist2(victim.x, victim.y, p.tx, p.ty) <= PROJECTILE_HIT_RADIUS
    ) {
      resolveAttackAgainstUnit(
        state,
        sourceSnapshot,
        liveSource,
        p.side,
        stats,
        victim,
        {
          isRanged: true,
          directProjectile: true,
          triggerOnHit: true,
        },
      );
    }
    return;
  }

  if (intended?.type === "building" || intended?.type === "castle") {
    applyDamageToTarget(state, p.side, stats, intended);
  }
}

function resolveSplashPrimary(
  state,
  sourceSnapshot,
  liveSource,
  side,
  stats,
  intended,
  x,
  y,
) {
  if (intended?.type === "unit") {
    const victim = indexedUnit(state, intended.id);
    if (victim && dist2(victim.x, victim.y, x, y) > PROJECTILE_HIT_RADIUS) {
      return null;
    }
    if (!victim) return null;
    resolveAttackAgainstUnit(
      state,
      sourceSnapshot,
      liveSource,
      side,
      stats,
      victim,
      {
        isRanged: true,
        directProjectile: true,
        triggerOnHit: true,
      },
    );
    return { type: "unit", id: victim.id };
  }
  if (intended?.type === "building" || intended?.type === "castle") {
    if (applyDamageToTarget(state, side, stats, intended)) {
      return { ...intended };
    }
  }
  return null;
}

/**
 * WC3 splash rings: full / medium / small. `zones` is already the scaled,
 * halved-to-radius output of `splashAbility`/`towerSplashZones` (authored
 * Object Editor AoE fields are diameters), so this just compares distances
 * in that same effective-radius space.
 *
 * @param {number} distance
 * @param {{ full: number, half: number, quarter: number, mediumFactor?: number, smallFactor?: number, radius?: number }} zones
 */
export function splashDamageFactor(distance, zones) {
  if (!zones) return 0;
  const d = Math.max(0, Number(distance) || 0);
  const full = Math.max(0, Number(zones.full) || 0);
  const half = Math.max(full, Number(zones.half) || 0);
  const quarter = Math.max(
    half,
    Number(zones.quarter ?? zones.radius) || 0,
  );
  if (d > quarter) return 0;
  if (d <= full) return 1;
  if (d <= half) {
    return Number.isFinite(Number(zones.mediumFactor))
      ? Number(zones.mediumFactor)
      : 0.5;
  }
  return Number.isFinite(Number(zones.smallFactor))
    ? Number(zones.smallFactor)
    : 0.25;
}

/** Area attack damage at an impact point — units, buildings, and castle walls. */
function applyAttackSplash(state, side, stats, x, y, zones, excludedTarget) {
  if (!stats.canAttackGround || !zones) return;
  const radius = Math.max(0, Number(zones.quarter ?? zones.radius) || 0);
  if (radius <= 0) return;
  // Chilling Attack (Northern's Azure Drake, Undead's Frost Wyrm): the only
  // on-hit ability paired with Splash Damage in this dataset that is
  // unconditional ("ALL units hit get chilled" — no chance roll), so it's
  // safe to apply directly to every splash victim without re-running the
  // full (chance-gated) on-hit proc pipeline, which stays disabled below
  // for splash targets to avoid re-rolling crit/lifesteal/etc. per victim.
  const chillingAttack = chillingAttackAbility(stats);
  for (const u of nearbyUnits(state, x, y, radius)) {
    if (u.side === side || u.hp <= 0) continue;
    if (!canAttackTarget(stats, combatTargetStats(state, u))) continue;
    if (excludedTarget?.type === "unit" && excludedTarget.id === u.id) continue;
    const distance = dist2(u.x, u.y, x, y);
    const factor = splashDamageFactor(distance, zones);
    if (factor <= 0) continue;
    if (chillingAttack && u.hp > 0 && !hasCcImmunity(unitStats(state, u))) {
      const chillDuration =
        Number(chillingAttack.chillDuration) ||
        Number(
          String(chillingAttack.rawDescription ?? "").match(
            /for\s+(\d+(?:\.\d+)?)\s*sec/i,
          )?.[1],
        ) ||
        5;
      u.statuses ??= {};
      u.statuses.slow = {
        remaining: Math.max(Number(u.statuses.slow?.remaining) || 0, chillDuration),
        moveSpeedFactor: Number(chillingAttack.slowAmount) || 0.5,
        attackSpeedFactor: 0.75,
        sourceId: side,
      };
    }
    resolveAttackAgainstUnit(
      state,
      null,
      null,
      side,
      {
        ...stats,
        damage: stats.damage * factor,
      },
      u,
      {
        isRanged: true,
        directProjectile: false,
        triggerOnHit: false,
      },
    );
  }
  const enemySide = side === "player" ? "ai" : "player";
  for (const b of [...state[enemySide].buildings]) {
    if (b.hp <= 0) continue;
    if (excludedTarget?.type === "building" && excludedTarget.id === b.id) continue;
    const distance = dist2(b.x, b.y, x, y);
    const factor = splashDamageFactor(distance, zones);
    if (factor <= 0) continue;
    applyDamageToTarget(
      state,
      side,
      {
        ...stats,
        damage: stats.damage * factor,
      },
      {
        type: "building",
        id: b.id,
        side: enemySide,
      },
    );
  }
  if (
    excludedTarget?.type !== "castle" &&
    state[enemySide].castleHp > 0
  ) {
    const distance = distToCastle(state, enemySide, x, y);
    const factor = splashDamageFactor(distance, zones);
    if (factor > 0) {
      applyDamageToTarget(
        state,
        side,
        {
          ...stats,
          damage: stats.damage * factor,
        },
        { type: "castle", side: enemySide },
      );
    }
  }
}

function spawnSplashFx(state, x, y, radius, side, family) {
  state.fx.push({
    type: "splash",
    x,
    y,
    r: 4,
    maxR: Math.max(12, radius),
    life: 0.55,
    maxLife: 0.55,
    side,
    family,
  });
}

/**
 * Short punch feedback at any resolved projectile impact (AA + spell
 * payloads). Emitted once at the top of resolveProjectileImpact so it fires
 * even on misses/no-ops — the visual cue matters more than the outcome.
 */
function emitImpactFx(state, p) {
  const maxR = Math.max(6, (p.radius ?? 4) * 2.2);
  state.fx.push({
    type: "impact",
    x: p.tx ?? p.x,
    y: p.ty ?? p.y,
    visual: p.visual || p.kind || "normal",
    side: p.side,
    r: maxR,
    maxR,
    life: 0.22,
    maxLife: 0.22,
  });
}

/**
 * CFDE does not publish an exact repair rate for Gobbo Machinist — this is a
 * conservative approximation (documented here and in data/mech.json), not a
 * verified CFDE value.
 */
const GOBBO_REPAIR_HEAL_FRACTION_PER_SECOND = 0.05;

/** Melee-range interaction distance for repairing (same scale as other short-range unit abilities). */
const GOBBO_REPAIR_RANGE = 60;

/** Finds a living ally building or unit by id, regardless of which collection it lives in. */
function findAllyEntityById(state, side, id) {
  if (!id) return null;
  const building = state[side].buildings.find((b) => b.id === id && b.hp > 0);
  if (building) return building;
  const unit = indexedUnit(state, id);
  return unit && unit.side === side ? unit : null;
}

/** One-repairer-per-target: is another (living) Gobbo already repairing this target? */
function isRepairClaimedByOther(state, target, gobbo) {
  for (const other of allyUnits(state, gobbo.side)) {
    if (other.id === gobbo.id) continue;
    if (!repairAbility(unitStats(state, other))) continue;
    if (other.repairTargetId === target.id) return true;
  }
  return false;
}

/** Nearest unclaimed damaged ally building, or damaged ally mechanical unit, to repair. */
function pickRepairTarget(state, gobbo) {
  const side = gobbo.side;
  const damagedBuildings = state[side].buildings.filter(
    (b) => b.hp > 0 && b.hp < b.maxHp && !isRepairClaimedByOther(state, b, gobbo),
  );
  const damagedMechUnits = allyUnits(state, side).filter(
    (u) =>
      u.id !== gobbo.id &&
      u.hp < u.maxHp &&
      unitDefinition(state, u)?.isMechanical === true &&
      !isRepairClaimedByOther(state, u, gobbo),
  );
  const candidates = [...damagedBuildings, ...damagedMechUnits];
  if (!candidates.length) return null;
  candidates.sort(
    (a, b) => dist2(gobbo.x, gobbo.y, a.x, a.y) - dist2(gobbo.x, gobbo.y, b.x, b.y),
  );
  return candidates[0];
}

/**
 * Gobbo Machinist (Mech): repairs the nearest damaged ally building or
 * mechanical unit instead of attacking (it never attacks — damage is 0).
 * Permanently attaches to a mechanical unit once it starts repairing it
 * (`repairAttached`), but keeps re-evaluating targets for buildings/units it
 * hasn't attached to yet, so it moves on once fully healed.
 */
function tickGobboRepair(state, gobbo, ability, dt) {
  const side = gobbo.side;
  let target = gobbo.repairTargetId
    ? findAllyEntityById(state, side, gobbo.repairTargetId)
    : null;

  if (target && target.hp <= 0) target = null;
  if (target && !gobbo.repairAttached && target.hp >= target.maxHp) target = null;
  if (!target) {
    gobbo.repairTargetId = null;
    gobbo.repairAttached = false;
    target = pickRepairTarget(state, gobbo);
    if (target) gobbo.repairTargetId = target.id;
  }
  if (!target) return;

  const distance = dist2(gobbo.x, gobbo.y, target.x, target.y);
  if (distance > GOBBO_REPAIR_RANGE) {
    moveUnitToward(state, gobbo, effectiveUnitStats(state, gobbo), target.x, target.y, dt);
    return;
  }

  const healFraction =
    Number(ability.healPercentPerSecond) || GOBBO_REPAIR_HEAL_FRACTION_PER_SECOND;
  target.hp = Math.min(target.maxHp, target.hp + target.maxHp * healFraction * dt);

  const isMechUnit =
    state.units.includes(target) && unitDefinition(state, target)?.isMechanical === true;
  if (isMechUnit) gobbo.repairAttached = true;
}

/**
 * AA Rockets (Mech's Rocket Tank): a ground-only attacker's secondary
 * anti-air barrage — fires independently of (and in addition to) its normal
 * ground attack. CFDE doesn't publish a volley cadence, so this fires at
 * most once per the unit's own attack-cooldown interval (documented
 * approximation; see data/mech.json's `aa_rockets.approximation`).
 */
function tickAaRockets(state, unit, ability, dt) {
  unit.aaRocketTimer = Math.max(0, (Number(unit.aaRocketTimer) || 0) - dt);
  if (unit.aaRocketTimer > 0) return;

  const radius = Math.max(0, Number(ability.radius) || 0) * COMBAT_RANGE_SCALE;
  if (!(radius > 0)) return;
  const flyers = nearbyUnits(state, unit.x, unit.y, radius).filter(
    (u) =>
      u.side !== unit.side &&
      u.hp > 0 &&
      !isInvulnerable(unitStats(state, u)) &&
      unitStats(state, u).isAir === true &&
      dist2(unit.x, unit.y, u.x, u.y) <= radius,
  );
  if (!flyers.length) return;

  const missiles = Math.max(1, Math.floor(Number(ability.missiles) || 1));
  const damage = Number(ability.damagePerRocket) || 0;
  const attackType = ability.attackType || "normal";
  for (let i = 0; i < missiles; i++) {
    if (!flyers.length) break;
    const idx = Math.floor(state.rng() * flyers.length);
    const target = flyers[idx];
    // Prefer distinct targets when multiple missiles and multiple flyers.
    if (flyers.length > 1) flyers.splice(idx, 1);
    if (damage > 0) {
      applyRawDamageToUnit(
        state,
        unit.side,
        { damage, attackType },
        target,
      );
      emitSkillFx(state, "cast", unit, target, 16);
    }
  }
  const cooldown =
    Number(ability.cooldown) ||
    Number(unitStats(state, unit)?.attackCooldown) ||
    1;
  unit.aaRocketTimer = cooldown;
}

/**
 * Lay Mine (Mech's Mine Layer): drops a proximity mine at the tank's current
 * feet while it marches — mana-gated, not a "cast under the enemy" active.
 *
 * CFDE (changelog + object A095/A098): manaCost 25, pool 50, regen 2.3/s;
 * max mine spawn distance 260 (spacing so mines trail along the path instead
 * of stacking). Object acdn=0 → cadence is mana regen + spacing, not a long
 * cast cooldown. Lays regardless of whether the unit has an attack target.
 */
function tickLayMine(state, unit, ability, dt) {
  unit.mineTimer = Math.max(0, (Number(unit.mineTimer) || 0) - dt);
  if (unit.mineTimer > 0) return;

  const manaCost = Math.max(0, Number(ability.manaCost) || 0);
  const mana = Number(unit.mana) || 0;
  if (manaCost > 0 && mana < manaCost) {
    clearCastWindup(unit, ability.id);
    return;
  }

  const minSpawnDistance =
    Math.max(0, Number(ability.minSpawnDistance) || 0) * COMBAT_RANGE_SCALE;
  if (minSpawnDistance > 0) {
    const tooClose = state.mines.some(
      (mine) =>
        mine.ownerId === unit.id &&
        dist2(unit.x, unit.y, mine.x, mine.y) < minSpawnDistance,
    );
    if (tooClose) {
      clearCastWindup(unit, ability.id);
      return;
    }
  }

  // Same 0..5s unit think-delay as other actives so mine trails desync.
  if (
    !awaitCastWindup(unit, ability.id, {
      rng: state.rng,
      windupMax: state.castWindupMax ?? ACTIVE_CAST_WINDUP_MAX,
    })
  ) {
    return;
  }

  state.mines.push({
    id: uid("mine"),
    ownerId: unit.id,
    side: unit.side,
    x: unit.x,
    y: unit.y,
    radius: scaledAoeRadius(Number(ability.radius) || 0),
    damage: Number(ability.damage) || 0,
    secondaryRadius: scaledAoeRadius(Number(ability.secondaryRadius) || 0),
    secondaryDamage: Number(ability.secondaryDamage) || 0,
  });
  if (manaCost > 0) {
    unit.mana = Math.max(0, mana - manaCost);
  }
  clearCastWindup(unit, ability.id);
  state.fx.push({
    type: "mine-drop",
    x: unit.x,
    y: unit.y,
    r: 9,
    life: 0.35,
    maxLife: 0.35,
    side: unit.side,
  });
  // Tiny settle so we don't drop two mines in the same tick if spacing is 0.
  unit.mineTimer = Number(ability.cooldown) || 0.05;
}

/** Detonates any mine touched by a living ground enemy this tick. */
function tickMines(state) {
  if (!state.mines.length) return;
  const remaining = [];
  for (const mine of state.mines) {
    const maxRadius = Math.max(mine.radius, mine.secondaryRadius);
    const trigger = nearbyUnits(state, mine.x, mine.y, maxRadius).find(
      (u) => u.side !== mine.side && u.hp > 0 && !isAirUnit(state, u),
    );
    if (!trigger) {
      remaining.push(mine);
      continue;
    }
    for (const target of nearbyUnits(state, mine.x, mine.y, maxRadius)) {
      if (target.side === mine.side || target.hp <= 0 || isAirUnit(state, target)) {
        continue;
      }
      const distance = dist2(mine.x, mine.y, target.x, target.y);
      const amount = suicideDamageAt(
        distance,
        mine.radius,
        mine.damage,
        mine.secondaryRadius,
        mine.secondaryDamage,
      );
      if (amount > 0) applySpellDamage(state, mine.side, amount, target);
    }
    state.fx.push({
      type: "mine-blast",
      x: mine.x,
      y: mine.y,
      r: Math.max(12, maxRadius * 0.35),
      maxR: Math.max(18, maxRadius),
      life: 0.55,
      maxLife: 0.55,
      side: mine.side,
    });
  }
  state.mines = remaining;
}

/**
 * Burning Ammo (Orc Catapult): every attack leaves a timed ground-fire zone
 * at the impact point that damages anyone standing in it, independent of who
 * (if anyone) the attack directly hit — unlike a unit-attached DoT status.
 */
function spawnBurnHazard(state, side, x, y, ability) {
  const radius = scaledAoeRadius(Number(ability.radius) || 0);
  const dps = Number(ability.dps) || 0;
  const duration = Number(ability.duration) || 0;
  if (!(radius > 0) || !(dps > 0) || !(duration > 0)) return;
  state.hazards.push({
    x,
    y,
    radius,
    dps,
    remaining: duration,
    side,
    groundOnly: ability.groundOnly !== false,
  });
}

function pulseWaveHazard(state, hazard) {
  const damage = Number(hazard.pulseDamage) || 0;
  if (!(damage > 0) || !(hazard.radius > 0)) return;
  for (const target of nearbyUnits(state, hazard.x, hazard.y, hazard.radius)) {
    if (
      target.side === hazard.side ||
      target.hp <= 0 ||
      dist2(hazard.x, hazard.y, target.x, target.y) > hazard.radius
    ) {
      continue;
    }
    const air = isAirUnit(state, target);
    if (hazard.groundOnly && air) continue;
    if (hazard.airOnly && !air) continue;
    applySpellDamage(state, hazard.side, damage, target);
    if (
      Number(hazard.burnDps) > 0 &&
      Number(hazard.burnDuration) > 0 &&
      !hasCcImmunity(unitStats(state, target))
    ) {
      target.statuses ??= {};
      target.statuses.burn = {
        remaining: Math.max(
          Number(target.statuses.burn?.remaining) || 0,
          Number(hazard.burnDuration),
        ),
        dps: Number(hazard.burnDps),
        sourceSide: hazard.side,
      };
    }
  }
  emitSkillFx(
    state,
    "cast",
    { x: hazard.x, y: hazard.y, side: hazard.side },
    { x: hazard.x, y: hazard.y },
    hazard.radius,
  );
}

function tickCycloneWander(state, hazard, dt) {
  const speed = Number(hazard.moveSpeed) || 0;
  if (!(speed > 0)) return;
  hazard.wanderTimer = Number(hazard.wanderTimer) - dt;
  if (!(Number(hazard.wanderTimer) > 0)) {
    hazard.wanderAngle = state.rng() * Math.PI * 2;
    hazard.wanderTimer = 0.4 + state.rng() * 0.7;
  }
  const angle = Number(hazard.wanderAngle) || 0;
  hazard.x += Math.cos(angle) * speed * dt;
  hazard.y += Math.sin(angle) * speed * dt;
  const pad = Number(hazard.radius) || 0;
  const w = Number(state.map?.width) || 0;
  const h = Number(state.map?.height) || 0;
  hazard.x = Math.max(pad, Math.min(w - pad, hazard.x));
  hazard.y = Math.max(pad, Math.min(h - pad, hazard.y));
}

function tickHazards(state, dt) {
  if (!state.hazards.length) return;
  const remaining = [];
  for (const hazard of state.hazards) {
    if (hazard.kind === "wave_pulse") {
      hazard.remaining -= dt;
      hazard.waveTimer = Number(hazard.waveTimer) - dt;
      while (
        Number(hazard.waveTimer) <= 0 &&
        Number(hazard.wavesLeft) > 0
      ) {
        pulseWaveHazard(state, hazard);
        hazard.wavesLeft = Number(hazard.wavesLeft) - 1;
        hazard.waveTimer += Number(hazard.waveInterval) || 1;
      }
      if (Number(hazard.wavesLeft) > 0 || Number(hazard.remaining) > 0) {
        // Keep until all waves fired; remaining is a soft timeout.
        if (Number(hazard.wavesLeft) > 0) remaining.push(hazard);
      }
      continue;
    }
    if (hazard.kind === "cyclone") {
      tickCycloneWander(state, hazard, dt);
    }
    hazard.remaining -= dt;
    let hitCount = 0;
    const maxTargets = Number(hazard.maxTargets) || 0;
    for (const target of nearbyUnits(state, hazard.x, hazard.y, hazard.radius)) {
      if (
        target.side === hazard.side ||
        target.hp <= 0 ||
        (hazard.groundOnly && isAirUnit(state, target)) ||
        (hazard.airOnly && !isAirUnit(state, target)) ||
        dist2(hazard.x, hazard.y, target.x, target.y) > hazard.radius
      ) {
        continue;
      }
      if (maxTargets > 0 && hitCount >= maxTargets) break;
      if (Number(hazard.maxHpDrainPerSecond) > 0) {
        const amount =
          (Number(target.maxHp) || 0) * Number(hazard.maxHpDrainPerSecond) * dt;
        if (amount > 0) applySpellDamage(state, hazard.side, amount, target);
      } else {
        applySpellDamage(state, hazard.side, hazard.dps * dt, target);
      }
      // Cyclone (Nature Ancient of Gale): keep the move/attack slow refreshed
      // for as long as the tornado hazard overlaps the unit.
      if (
        hazard.kind === "cyclone" &&
        Number(hazard.slowAmount) > 0 &&
        !hasCcImmunity(unitStats(state, target))
      ) {
        target.statuses ??= {};
        target.statuses.slow = {
          remaining: Math.max(
            Number(target.statuses.slow?.remaining) || 0,
            hazard.remaining,
          ),
          moveSpeedFactor: 1 - Number(hazard.slowAmount),
          attackSpeedFactor: 1 - Number(hazard.slowAmount),
          sourceId: "cyclone",
        };
      }
      hitCount += 1;
    }
    if (Number.isFinite(Number(hazard.buildingDamageFactor))) {
      const enemySide = hazard.side === "player" ? "ai" : "player";
      const factor = Number(hazard.buildingDamageFactor);
      const amount = (Number(hazard.dps) || 0) * dt * factor;
      if (amount > 0) {
        for (const b of state[enemySide].buildings) {
          if (b.hp <= 0) continue;
          if (dist2(hazard.x, hazard.y, b.x, b.y) > hazard.radius) continue;
          b.hp -= amount;
          if (b.hp <= 0) destroyBuilding(state, b, hazard.side);
        }
        if (state[enemySide].castleHp > 0) {
          const distance = distToCastle(state, enemySide, hazard.x, hazard.y);
          if (distance <= hazard.radius) {
            state[enemySide].castleHp -= amount;
          }
        }
      }
    }
    if (hazard.remaining > 0) remaining.push(hazard);
  }
  state.hazards = remaining;
}

/**
 * Death and Decay: a ground zone that drains a fraction of each enemy's max
 * HP per second (Lich King's Decaying Attack sibling roll).
 */
function spawnDeathAndDecayHazard(state, side, x, y, ability) {
  const radius = scaledAoeRadius(
    Number(ability.radius) ||
      Number(
        String(ability.rawDescription ?? "").match(
          /(\d+(?:\.\d+)?)\s*AoE/i,
        )?.[1],
      ) ||
      300,
  );
  const duration =
    Number(ability.duration) ||
    Number(
      String(ability.rawDescription ?? "").match(
        /lasts\s+(\d+(?:\.\d+)?)\s*seconds/i,
      )?.[1],
    ) ||
    5;
  const maxHpDrainPerSecond =
    Number(ability.maxHpDrainPerSecond) ||
    (Number(
      String(ability.rawDescription ?? "").match(
        /draining\s+(\d+(?:\.\d+)?)%/i,
      )?.[1],
    ) || 8) / 100;
  if (!(radius > 0) || !(duration > 0) || !(maxHpDrainPerSecond > 0)) return;
  state.hazards.push({
    x,
    y,
    radius,
    remaining: duration,
    side,
    groundOnly: false,
    maxHpDrainPerSecond,
  });
  spawnSplashFx(state, x, y, radius, side);
}

/**
 * Illusion (Elemental Water): on-hit chance to spawn an imperfect copy of the
 * attacker. Multipliers come from ability fields (defaults match the CFDE
 * tooltip: +100% damage taken, −40% attack).
 */
function trySpawnOnHitIllusion(state, attacker, definition) {
  const ability = illusionAbility(definition);
  if (!ability || !procSucceeds(ability.chance, state.rng)) return;
  const sourceDef = unitDefinition(state, attacker) ?? definition;
  if (!sourceDef) return;
  const illusion = createUnitAt(
    state,
    sourceDef.id,
    attacker.side,
    closestLane(state, attacker.y),
    attacker.x + 14,
    attacker.y,
    { definitionOverride: sourceDef, mark: "I" },
  );
  if (!illusion) return;
  illusion.isIllusion = true;
  illusion.statuses ??= {};
  const damageBonus = Number.isFinite(Number(ability.outgoingDamageBonus))
    ? Number(ability.outgoingDamageBonus)
    : Number.isFinite(Number(ability.damageBonus))
      ? Number(ability.damageBonus)
      : -0.4;
  const damageTakenBonus = Number.isFinite(Number(ability.damageTakenBonus))
    ? Number(ability.damageTakenBonus)
    : 1;
  illusion.statuses.illusion = {
    damageBonus,
    damageTakenBonus,
  };
  emitSkillFx(state, "cast", attacker, illusion, 28);
}

/**
 * Attack-count Split (Elemental Fire): after N successful attacks the unit is
 * replaced by two identical copies (no bounty — self-mitosis, not a kill).
 */
function tryAttackCountSplit(state, attacker, definition) {
  const ability = attackCountSplitAbility(definition);
  if (!ability || attacker.hp <= 0) return;
  const afterAttacks =
    Number(ability.afterAttacks) ||
    Number(
      String(ability.rawDescription ?? "").match(
        /after\s+(\d+)\s+attacks/i,
      )?.[1],
    ) ||
    0;
  if (!(afterAttacks > 0)) return;
  attacker.attackCount = (Number(attacker.attackCount) || 0) + 1;
  if (attacker.attackCount < afterAttacks) return;
  const lane = closestLane(state, attacker.y);
  const unitId = attacker.defId;
  // Remove the original without granting bounty, then spawn two fresh copies.
  attacker.hp = 0;
  state.units = state.units.filter((unit) => unit.id !== attacker.id);
  state.unitIndex = null;
  state.effectiveStatsCache?.clear();
  for (let i = 0; i < 2; i += 1) {
    createUnitAt(
      state,
      unitId,
      attacker.side,
      lane,
      attacker.x + (i === 0 ? -12 : 12),
      attacker.y,
    );
  }
  emitSkillFx(state, "cast", attacker, attacker, 36);
}

/**
 * Passive reactions to taking damage that are not the generic reactive-nova
 * path: Feral Rage self-buff and Instability damage-bank explosion.
 */
function tryOnDamagedPassives(state, victim, damage) {
  if (!(damage > 0)) return;
  const definition = unitStats(state, victim);

  const feral = feralRageAbility(definition);
  if (feral && victim.hp > 0 && procSucceeds(feral.chance, state.rng)) {
    victim.statuses ??= {};
    victim.statuses.feral_rage = {
      remaining: Number(feral.duration) || 10,
      damageBonus: Number(feral.damageBonus) || 0.3,
      attackSpeedBonus: Number(feral.attackSpeedBonus) || 0,
    };
  }

  const instability = instabilityAbility(definition);
  if (!instability) return;
  const threshold = Number(instability.threshold) || 680;
  const explodeDamage = Number(instability.damage) || 375;
  victim.instabilityBank = (Number(victim.instabilityBank) || 0) + damage;
  if (victim.instabilityBank < threshold || victim.hp <= 0) return;
  victim.instabilityBank -= threshold;
  const searchRadius = scaledAoeRadius(900);
  const target =
    nearbyUnits(state, victim.x, victim.y, searchRadius)
      .filter(
        (unit) =>
          unit.side !== victim.side &&
          unit.hp > 0 &&
          dist2(victim.x, victim.y, unit.x, unit.y) <= searchRadius,
      )
      .sort(
        (a, b) =>
          dist2(victim.x, victim.y, a.x, a.y) -
            dist2(victim.x, victim.y, b.x, b.y) ||
          String(a.id).localeCompare(String(b.id)),
      )[0] ?? null;
  if (target) {
    applySpellDamage(state, victim.side, explodeDamage, target);
    emitSkillFx(state, "cast", victim, target, 40);
  }
}

/**
 * Suicide (e.g. Mech's Lunatic Goblin): zero-damage caster that walks into
 * melee range and self-destructs instead of auto-attacking. The underlying
 * CFDE ability data restricts targeting to ground/structures (no "air" in
 * its `atar` target list), so ground-only applies to both damage bands.
 */
function triggerSuicide(state, unit, ability) {
  const side = unit.side;
  const enemySide = side === "player" ? "ai" : "player";
  const radius = scaledAoeRadius(ability.radius);
  const secondaryRadius = scaledAoeRadius(ability.secondaryRadius ?? ability.radius);
  const buildingFactor = Number.isFinite(Number(ability.buildingDamageFactor))
    ? Number(ability.buildingDamageFactor)
    : 1;
  const maxRadius = Math.max(radius, secondaryRadius);
  const { x, y } = unit;

  for (const target of nearbyUnits(state, x, y, maxRadius)) {
    if (target.side === side || target.hp <= 0 || isAirUnit(state, target)) continue;
    const distance = dist2(target.x, target.y, x, y);
    const amount = suicideDamageAt(
      distance,
      radius,
      ability.damage,
      secondaryRadius,
      ability.secondaryDamage,
    );
    if (amount > 0) applySpellDamage(state, side, amount, target);
  }

  for (const b of [...state[enemySide].buildings]) {
    if (b.hp <= 0) continue;
    const distance = dist2(b.x, b.y, x, y);
    const amount = suicideDamageAt(
      distance,
      radius,
      ability.damage,
      secondaryRadius,
      ability.secondaryDamage,
    );
    if (amount <= 0) continue;
    b.hp -= amount * buildingFactor;
    if (b.hp <= 0) destroyBuilding(state, b, side);
  }

  if (state[enemySide].castleHp > 0) {
    const distance = distToCastle(state, enemySide, x, y);
    const amount = suicideDamageAt(
      distance,
      radius,
      ability.damage,
      secondaryRadius,
      ability.secondaryDamage,
    );
    if (amount > 0) state[enemySide].castleHp -= amount * buildingFactor;
  }

  spawnSplashFx(state, x, y, maxRadius, side);
  unit.target = null;
  unit.hp = 0;
}

/**
 * Detonate: on-death AoE with linear falloff, triggered regardless of the
 * killing cause (combat, spells, suicide, lifetime expiry). Ground-only, same
 * rationale as Suicide above.
 */
function triggerDetonate(state, unit, ability) {
  const side = unit.side;
  const enemySide = side === "player" ? "ai" : "player";
  // Inducted Rage (Shredder): A09B level tables scale damage/radius by hit count.
  const scaled = detonateStatsForUnit(ability, unit, unitDefinition(state, unit));
  const radius = scaledAoeRadius(scaled.radius);
  const maxDamage = scaled.damage || abilitySpellDamage(ability);
  if (radius <= 0 || maxDamage <= 0) return;
  // CFDE's underlying "Cluster Rockets" template (shared by every Detonate
  // instance we've verified) deals only 75% damage to structures by default.
  const buildingFactor = Number.isFinite(Number(ability.buildingDamageFactor))
    ? Number(ability.buildingDamageFactor)
    : 0.75;
  const { x, y } = unit;

  for (const target of nearbyUnits(state, x, y, radius)) {
    if (target.side === side || target.hp <= 0 || isAirUnit(state, target)) continue;
    const distance = dist2(target.x, target.y, x, y);
    const amount = detonateDamageAt(distance, radius, maxDamage);
    if (amount > 0) applySpellDamage(state, side, amount, target);
  }

  for (const b of [...state[enemySide].buildings]) {
    if (b.hp <= 0) continue;
    const distance = dist2(b.x, b.y, x, y);
    const amount = detonateDamageAt(distance, radius, maxDamage);
    if (amount <= 0) continue;
    b.hp -= amount * buildingFactor;
    if (b.hp <= 0) destroyBuilding(state, b, side);
  }

  if (state[enemySide].castleHp > 0) {
    const distance = distToCastle(state, enemySide, x, y);
    const amount = detonateDamageAt(distance, radius, maxDamage);
    if (amount > 0) state[enemySide].castleHp -= amount * buildingFactor;
  }

  spawnSplashFx(state, x, y, radius, side);
}

/**
 * Split (Naga Ancient Hydra -> Hydra -> Lesser Hydra chain): on death, the
 * unit spawns copies of a smaller follow-up unit at its death location.
 * Self-inflicted, so it must never grant the enemy a kill bounty.
 */
/**
 * Wisp Explosion (Call of Nature): on death, deal authored spell damage in AoE.
 */
function triggerDeathExplosion(state, unit) {
  const definition = unitDefinition(state, unit);
  const ability = (definition?.abilities ?? []).find(
    (entry) =>
      entry.id === "wisp_explosion" ||
      Number(entry.deathDamage) > 0,
  );
  if (!ability) return;
  const damage =
    Number(ability.deathDamage) ||
    abilityNumericFromText(ability, [/dealing\s+(\d+)/i]) ||
    0;
  const radius = scaledAoeRadius(
    Number(ability.deathRadius ?? ability.radius) ||
      abilityNumericFromText(ability, [/in\s+(\d+)\s*range/i]) ||
      0,
  );
  if (!(damage > 0) || !(radius > 0)) return;
  for (const foe of nearbyUnits(state, unit.x, unit.y, radius)) {
    if (
      foe.side === unit.side ||
      foe.hp <= 0 ||
      dist2(unit.x, unit.y, foe.x, foe.y) > radius
    ) {
      continue;
    }
    applySpellDamage(state, unit.side, damage, foe);
  }
  spawnSplashFx(state, unit.x, unit.y, radius, unit.side);
}

/**
 * Grab Tree (Nature Mountain Giant): consume a living map tree within
 * pickupRange and arm siege/air stats for hitCount attacks.
 */
function tryGrabNearbyTree(state, unit) {
  if (!unit || unit.hp <= 0) return;
  if ((Number(unit.statuses?.grab_tree?.hitsRemaining) || 0) > 0) return;
  const definition = unitDefinition(state, unit);
  const ability = (definition?.abilities ?? []).find(
    (entry) => entry.id === "grab_tree",
  );
  if (!ability) return;
  const range = scaledSkillRange(
    state,
    Number(ability.pickupRange) || 800,
    "castRange",
    unit.side,
  );
  const trees = state.map?.trees ?? [];
  let best = null;
  let bestDist = Infinity;
  for (const tree of trees) {
    if (!tree.alive) continue;
    const d = dist2(unit.x, unit.y, tree.x, tree.y);
    if (d <= range && d < bestDist) {
      best = tree;
      bestDist = d;
    }
  }
  if (!best) return;
  best.alive = false;
  unit.statuses ??= {};
  unit.statuses.grab_tree = {
    hitsRemaining: Math.max(1, Number(ability.hitCount) || 10),
    damageMultiplier: Number(ability.damageMultiplier) || 1.5,
    attackType: ability.attackType || "siege",
    canAttackAir: ability.canAttackAir !== false,
  };
  state.effectiveStatsCache?.delete(unit.id);
}

function triggerSplit(state, unit, ability) {
  const into = ability.splitInto;
  if (!into || !state[unit.side]?.unitsById?.[into]) return;
  const count = Math.max(0, Number(ability.splitCount) || 2);
  const lane = closestLane(state, unit.y);
  for (let i = 0; i < count; i += 1) {
    createUnitAt(
      state,
      into,
      unit.side,
      lane,
      unit.x + (i === 0 ? -12 : 12),
      unit.y,
    );
  }
}

/**
 * Incinerate's on-kill explosion (Void Keeper/Void Walker): two flat damage
 * tiers, not a linear falloff — see incinerateExplosionDamageAt. Unlike
 * Suicide/Detonate's "Amnx" family, the base WC3 "ANic" ability data carries
 * no ground-only atar restriction, so this hits air and ground alike.
 */
function triggerIncinerateExplosion(state, attackerSide, ability, x, y, victimSide) {
  const innerRadius = scaledAoeRadius(ability.radius ?? 150);
  const outerRadius = scaledAoeRadius(ability.secondaryRadius ?? 200);
  const damage = Number(ability.damage) || abilitySpellDamage(ability);
  if (!(damage > 0) || innerRadius <= 0) return;
  const maxRadius = Math.max(innerRadius, outerRadius);

  for (const target of nearbyUnits(state, x, y, maxRadius)) {
    if (target.side !== victimSide || target.hp <= 0) continue;
    const distance = dist2(target.x, target.y, x, y);
    const amount = incinerateExplosionDamageAt(
      distance,
      innerRadius,
      damage,
      outerRadius,
    );
    if (amount > 0) applySpellDamage(state, attackerSide, amount, target);
  }

  spawnSplashFx(state, x, y, maxRadius, attackerSide);
}

function tickFx(state, dt) {
  const next = [];
  for (const fx of state.fx) {
    fx.life -= dt;
    if (fx.life <= 0) continue;
    if (fx.type === "bounty") {
      // Keep pace with WORLD_MARKER_SCALE bounty text (~6× legacy).
      fx.y -= 132 * dt;
      next.push(fx);
      continue;
    }
    // Cast/purify/splash store the true AoE in maxR; grow the drawn ring to it.
    // (Vessel also keeps a separate reveal-area at full radius for several seconds.)
    if (
      Number.isFinite(fx.maxR) &&
      fx.maxR > 0 &&
      (fx.type === "splash" ||
        fx.type === "impact" ||
        fx.type === "cast" ||
        fx.type === "purify" ||
        fx.type === "holy-power" ||
        fx.type === "resurrection" ||
        fx.type === "buff")
    ) {
      const t = 1 - fx.life / fx.maxLife;
      const expand = Math.min(1, t / 0.35);
      fx.r = 4 + (fx.maxR - 4) * expand;
    }
    next.push(fx);
  }
  state.fx = next;
}

function tickEntitySkills(entity, dt, manaRegenBonus = 0, options = {}) {
  const next = tickSkillRuntime(
    {
      ...entity,
      manaRegen: (Number(entity.manaRegen) || 0) + manaRegenBonus,
    },
    dt,
    options,
  );
  entity.mana = next.mana;
  entity.spellCds = next.spellCds;
  entity.castWindups = next.castWindups;
  entity.statuses = next.statuses;
}

function negativeStatusTickOptions(definition) {
  const factor = negativeSpellDurationFactor(definition);
  if (!(factor > 0) || factor >= 1) return {};
  return { negativeDurationTickMultiplier: 1 / factor };
}

function passiveAreaDamagePerSecond(ability) {
  const configured = Number(ability?.dps);
  if (configured > 0) return configured;
  const match = String(ability?.rawDescription ?? "").match(
    /(\d+(?:\.\d+)?)\s+(?:damage|dmg)\s+per\s+second/i,
  );
  return match ? Number(match[1]) : 0;
}

function applyPassiveAreaDamage(state, source, dt) {
  const definition = unitDefinition(state, source);
  for (const ability of definition?.abilities ?? []) {
    if (
      ability.id !== "rot" &&
      ability.id !== "plague_cloud" &&
      ability.id !== "immolation" &&
      ability.id !== "smile_and_cry"
    ) {
      continue;
    }
    const dps = passiveAreaDamagePerSecond(ability);
    const radius = scaledAoeRadius(ability.radius);
    if (dps <= 0 || radius <= 0) continue;
    for (const target of state.units) {
      if (
        target.hp <= 0 ||
        target.side === source.side ||
        unitDefinition(state, target)?.isMechanical === true ||
        Math.hypot(source.x - target.x, source.y - target.y) > radius
      ) {
        continue;
      }
      applySpellDamage(state, source.side, dps * dt, target);
    }
  }
}

/**
 * City of Decay: global 10 DPS to all non-mechanical enemies. Does not stack
 * across multiple buildings on the same side (tooltip: "don't build twice").
 */
function applyDecayDamage(state, dt) {
  for (const side of ["player", "ai"]) {
    let dps = 0;
    for (const building of state[side]?.buildings ?? []) {
      if (building.hp <= 0 || isBuildingDisabled(building)) continue;
      const definition = buildingDefinition(state, building);
      for (const ability of definition?.abilities ?? []) {
        if (ability.id !== "decay") continue;
        dps = Math.max(dps, passiveAreaDamagePerSecond(ability) || 10);
      }
    }
    if (dps <= 0) continue;
    for (const target of state.units) {
      if (
        target.hp <= 0 ||
        target.side === side ||
        unitDefinition(state, target)?.isMechanical === true
      ) {
        continue;
      }
      applySpellDamage(state, side, dps * dt, target);
    }
  }
}

function isStunned(entity) {
  return (
    (Number(entity.statuses?.stun) || 0) > 0 ||
    (Number(entity.statuses?.sleep?.remaining) || 0) > 0
  );
}

function isEthereal(entity) {
  const ethereal = entity?.statuses?.ethereal;
  return ethereal && (Number(ethereal.remaining) || 0) > 0;
}

function isBuildingDisabled(building) {
  return (Number(building.statuses?.disabled) || 0) > 0;
}

function abilityNumericFromText(ability, patterns) {
  const raw = String(ability?.rawDescription ?? "");
  for (const pattern of patterns) {
    const match = raw.match(pattern);
    if (match) return Number(match[1]);
  }
  return 0;
}

function abilitySpellDamage(ability) {
  return (
    Number(ability.damage) ||
    Number(ability.aoeDamage) ||
    abilityNumericFromText(ability, [
      /(\d+(?:\.\d+)?)\s+spell\s+damage/i,
      /(?:dealing|deals)\s+(\d+(?:\.\d+)?)\s*(?:spell\s+)?damage/i,
      /(\d+(?:\.\d+)?)\s+dps/i,
    ]) ||
    0
  );
}

function pickRandomLiving(units, rng) {
  const living = units.filter((u) => u && u.hp > 0);
  if (!living.length) return null;
  return living[Math.min(living.length - 1, Math.floor(rng() * living.length))];
}

function enemyUnits(state, side) {
  return state.units.filter((u) => u.side !== side && u.hp > 0);
}

function allyUnits(state, side) {
  return state.units.filter((u) => u.side === side && u.hp > 0);
}

/**
 * Elf Golden Shrine of Justice's Bright Aura of Grace: a map-wide (radius:
 * null) passive that isn't a stat buff, so `calculateAuraBonuses` skips it —
 * it's resolved here instead, directly against any live building on the
 * side. "This aura stacks once" ⇒ take the first source, don't sum chances.
 */
function graceAuraFor(state, side) {
  for (const building of state[side]?.buildings ?? []) {
    if (building.hp <= 0) continue;
    const ability = (buildingDefinition(state, building)?.abilities ?? []).find(
      (candidate) => candidate.id === "bright_aura_of_grace",
    );
    if (ability) return ability;
  }
  return null;
}

function tickPendingRevives(state, dt) {
  const remaining = [];
  for (const pending of state.pendingRevives) {
    pending.remaining -= dt;
    if (pending.remaining > 0) {
      remaining.push(pending);
      continue;
    }
    const revived = createUnitAt(
      state,
      pending.defId,
      pending.side,
      closestLane(state, pending.y),
      pending.x,
      pending.y,
    );
    if (revived) {
      revived.justRevived = true;
      emitSkillFx(state, "resurrection", revived, revived, 26);
    }
  }
  state.pendingRevives = remaining;
}

/**
 * Elemental Linker (h063 / A0ET): when an elemental-side unit dies and the
 * side owns a living Linker, heal nearby allies for
 * min(heal × production buildings, maxHeal). Radius + formula from h063 utub.
 */
function triggerElementalLink(state, deadUnit) {
  const sideState = state[deadUnit.side];
  if (!sideState || sideState.roster?.raceId !== "elemental") return;
  const hasLinker = sideState.buildings.some(
    (building) => building.hp > 0 && building.defId === "h063",
  );
  if (!hasLinker) return;

  const link =
    sideState.buildingsById.h063?.abilities?.find(
      (ability) => ability.id === "link",
    ) ?? null;
  const healPer = Number(link?.heal);
  const maxHeal = Number(link?.maxHeal);
  const radius = scaledAoeRadius(Number(link?.radius));
  if (!(healPer > 0) || !(maxHeal > 0) || !(radius > 0)) return;

  let productionCount = 0;
  for (const building of sideState.buildings) {
    if (building.hp <= 0) continue;
    if (isProductionDefinition(buildingDefinition(state, building))) {
      productionCount += 1;
    }
  }
  if (productionCount <= 0) return;

  const heal = Math.min(healPer * productionCount, maxHeal);
  const otherRaceFraction = Number(link?.otherRaceHealFraction);
  const otherMult =
    Number.isFinite(otherRaceFraction) && otherRaceFraction > 0
      ? otherRaceFraction
      : 0.3;

  for (const ally of nearbyUnits(state, deadUnit.x, deadUnit.y, radius)) {
    if (ally.hp <= 0 || ally.side !== deadUnit.side || ally.id === deadUnit.id) {
      continue;
    }
    if (dist2(deadUnit.x, deadUnit.y, ally.x, ally.y) > radius) continue;
    const allyRace = state[ally.side]?.roster?.raceId;
    const amount = allyRace === "elemental" ? heal : heal * otherMult;
    if (!(amount > 0) || typeof ally.maxHp !== "number") continue;
    ally.hp = Math.min(ally.maxHp, ally.hp + amount);
  }
}

function tickCorpses(state, dt) {
  const next = [];
  for (const corpse of state.corpses) {
    corpse.life -= dt;
    if (corpse.life > 0) next.push(corpse);
  }
  state.corpses = next;

  for (const unit of state.units) {
    if (unit.hp > 0 || unit.corpseCreated) continue;
    unit.corpseCreated = true;
    triggerElementalLink(state, unit);
    const detonate = detonateAbility(unitDefinition(state, unit));
    if (detonate) triggerDetonate(state, unit, detonate);
    triggerDeathExplosion(state, unit);
    const split = splitAbility(unitDefinition(state, unit));
    if (split) triggerSplit(state, unit, split);
    const unitDef = unitDefinition(state, unit);
    if (unitDef?.isLegendary !== true && unitDef?.isSummon !== true) {
      const grace = graceAuraFor(state, unit.side);
      if (grace && procSucceeds(grace.chance, state.rng)) {
        state.pendingRevives.push({
          side: unit.side,
          defId: unit.defId,
          x: unit.x,
          y: unit.y,
          remaining: Math.max(0, Number(grace.reviveDelay) || 2),
        });
      }
    }
    const infest = unit.statuses?.infest;
    if (infest?.sourceSide && state[infest.sourceSide]?.unitsById) {
      const pool = summonPoolFor(
        state,
        infest.sourceSide,
        { id: "infest", summonTier: "spider" },
      );
      for (let i = 0; i < 2 && pool.length; i += 1) {
        createUnitAt(
          state,
          pool[i % pool.length],
          infest.sourceSide,
          closestLane(state, unit.y),
          unit.x + (i === 0 ? -12 : 12),
          unit.y,
        );
      }
    }
    const lifetime = Math.max(
      0,
      Number(
        state[unit.side]?.roster?.assumptions?.corpseLifetime?.value ??
          state.human?.assumptions?.corpseLifetime?.value,
      ) || 25,
    );
    state.corpses.push({
      id: `corpse_${unit.id}`,
      x: unit.x,
      y: unit.y,
      side: unit.side,
      unitTypeId: unit.defId,
      legendary: unitStats(state, unit).isLegendary === true,
      life: Math.max(0, lifetime - dt),
    });
  }
}

function tickRevealAreas(state, dt) {
  state.revealAreas = state.revealAreas
    .map((area) => ({
      ...area,
      remaining: (Number(area.remaining) || 0) - dt,
    }))
    .filter((area) => area.remaining > 0);
}

function attackRevealSourceKey(attacker, attackerSide) {
  if (attacker?.id != null) return `${attackerSide}:${attacker.id}`;
  const x = Math.round(Number(attacker?.x) || 0);
  const y = Math.round(Number(attacker?.y) || 0);
  return `${attackerSide}:pos:${x}:${y}`;
}

function victimSideFromTarget(state, target) {
  if (!target) return null;
  if (target.type === "unit") {
    return indexedUnit(state, target.id)?.side ?? null;
  }
  if (target.type === "building" || target.type === "castle") {
    return target.side ?? null;
  }
  return null;
}

/**
 * WC3 fog flash around an attacker for the victim's side.
 * Upserts by sourceKey so the same attacker refreshes one circle.
 */
export function pushAttackReveal(state, attacker, attackerSide, victimSide) {
  if (!attacker || !victimSide || victimSide === attackerSide) return;
  if (!Number.isFinite(attacker.x) || !Number.isFinite(attacker.y)) return;
  const radius = ATTACK_REVEAL_RADIUS_WU * COMBAT_RANGE_SCALE;
  const sourceKey = attackRevealSourceKey(attacker, attackerSide);
  const existing = state.revealAreas.find(
    (area) => area.sourceKey === sourceKey && area.side === victimSide,
  );
  if (existing) {
    existing.x = attacker.x;
    existing.y = attacker.y;
    existing.radius = radius;
    existing.remaining = ATTACK_REVEAL_DURATION;
    return;
  }
  state.revealAreas.push({
    x: attacker.x,
    y: attacker.y,
    radius,
    side: victimSide,
    remaining: ATTACK_REVEAL_DURATION,
    sourceKey,
  });
}

/**
 * Tower reveal-on-hit (Pandaren Celestial Chi Tower): after damaging a unit,
 * reveal the impact area. Radius/duration come from ability fields — never
 * invent; no-ops unless revealDuration is authored on the building.
 */
function tryBuildingRevealOnHit(state, building, x, y) {
  if (!building?.defId || !building.side) return;
  // Units also carry defId — only real buildings have a roster building entry.
  const definition = buildingDefinition(state, building);
  if (!definition) return;
  const ability = (definition.abilities ?? []).find(
    (entry) => Number(entry.revealDuration) > 0,
  );
  if (!ability) return;
  const duration = Number(ability.revealDuration);
  // Prefer revealRadius; do not fall back to minimum_range's radius (1000).
  const radius = scaledAoeRadius(Number(ability.revealRadius) || 0);
  if (!(duration > 0) || !(radius > 0)) return;
  state.revealAreas.push({
    x,
    y,
    radius,
    side: building.side,
    remaining: duration,
  });
  state.fx.push({
    type: "reveal-area",
    x,
    y,
    r: radius,
    maxR: radius,
    life: duration,
    maxLife: duration,
    side: building.side,
  });
}

/**
 * @param {ReturnType<typeof createGame>} state
 * @param {number} dt
 */
export function tick(state, dt) {
  if (state.phase !== "playing") return;
  const clamped = Math.min(dt, 0.05);
  state.tickIndex = (state.tickIndex ?? 0) + 1;
  rebuildUnitIndex(state);
  state.effectiveStatsCache = new Map();
  tickRevealAreas(state, clamped);

  for (const side of ["player", "ai"]) {
    const raw = rawIncomeForBuildings(
      state[side].buildings,
      state[side].buildingsById,
      state[side].income.rates,
    );
    tickIncome(state[side].eco, clamped, state[side].income, raw);
  }

  for (const side of ["player", "ai"]) {
    for (const b of [...state[side].buildings]) {
      if (b.hp <= 0) continue;
      const powerAura = powerBuildingsAuraFor(state, b);
      const specialMana =
        buildingDefinition(state, b)?.isLegendary &&
        Number(powerAura?.specialManaRegen) > 0
          ? Number(powerAura.specialManaRegen)
          : 0;
      const transfusionMana = manaTransfusionBonusFor(state, b);
      tickEntitySkills(b, clamped, specialMana + transfusionMana);
      if (isBuildingDisabled(b)) continue;
      const def = state[side].buildingsById[b.defId];
      if (
        def.spawnUnitId &&
        def.spawnInterval > 0 &&
        b.productionOn !== false
      ) {
        b.spawnTimer -= clamped;
        if (b.spawnTimer <= 0) {
          spawnUnit(state, b, def);
          b.spawnTimer += def.spawnInterval;
        }
      }
      if (def.tower) {
        tickTower(state, b, def, clamped);
      }
    }
    tickCastleDefenders(state, side, clamped);
  }

  rebuildUnitIndex(state);
  state.effectiveStatsCache.clear();
  for (const unit of state.units) {
    if (unit.hp <= 0) continue;
    if (Number.isFinite(Number(unit.lifetime))) {
      unit.lifetime -= clamped;
      if (unit.lifetime <= 0) {
        unit.hp = 0;
        continue;
      }
    }
    const effective = effectiveUnitStats(state, unit);
    tickEntitySkills(
      unit,
      clamped,
      Number(effective.manaRegenBonus) || 0,
      negativeStatusTickOptions(unitStats(state, unit)),
    );
    const regen = effective.healthRegenPerSecond;
    if (regen > 0) {
      unit.hp = Math.min(unit.maxHp, unit.hp + regen * clamped);
    }
    // Hibernation / Slumber: wake at full HP and arm the next-attack damage bonus.
    const sleep = unit.statuses?.sleep;
    if (sleep && (Number(sleep.remaining) || 0) > 0 && unit.hp >= unit.maxHp) {
      const wakeBonus = Number(sleep.wakeDamageBonus) || 0;
      delete unit.statuses.sleep;
      if (wakeBonus > 0) unit.pendingWakeDamageBonus = wakeBonus;
      state.effectiveStatsCache?.delete(unit.id);
    }
    // Grab Tree (Mountain Giant): pick up a nearby map tree when unarmed.
    tryGrabNearbyTree(state, unit);
    applyPassiveAreaDamage(state, unit, clamped);
    const infest = unit.statuses?.infest;
    if (infest && (Number(infest.remaining) || 0) > 0 && Number(infest.dps) > 0) {
      applySpellDamage(
        state,
        infest.sourceSide ?? null,
        Number(infest.dps) * clamped,
        unit,
      );
    }
    const poison = unit.statuses?.poison;
    if (poison && (Number(poison.remaining) || 0) > 0 && Number(poison.dps) > 0) {
      applySpellDamage(
        state,
        poison.sourceSide ?? null,
        Number(poison.dps) * clamped,
        unit,
      );
    }
    // Firebolt-style burn (Elf Wizard): DoT ticks alongside poison/infest.
    const burn = unit.statuses?.burn;
    if (burn && (Number(burn.remaining) || 0) > 0 && Number(burn.dps) > 0) {
      applySpellDamage(
        state,
        burn.sourceSide ?? null,
        Number(burn.dps) * clamped,
        unit,
      );
    }
    // Frost Attack (Northern): DoT while frozen — ticks alongside poison/infest.
    const frozen = unit.statuses?.frozen;
    if (frozen && (Number(frozen.remaining) || 0) > 0 && Number(frozen.dps) > 0) {
      applySpellDamage(
        state,
        frozen.sourceSide ?? null,
        Number(frozen.dps) * clamped,
        unit,
      );
    }
  }
  applyDecayDamage(state, clamped);

  for (const side of ["player", "ai"]) {
    for (const building of state[side].buildings) {
      if (building.hp > 0) tryAutomaticBuildingCast(state, building);
    }
  }

  for (const unit of [...state.units]) {
    if (unit.hp <= 0) continue;
    tryAutomaticUnitCast(state, unit);
  }

  rebuildUnitIndex(state);
  state.effectiveStatsCache.clear();
  // Warm shared nav obstacle cache once; throttle A* only during this pass.
  // Stalled / orbiting chasers run first so they claim the search budget.
  state._navBudgetActive = true;
  ensureNavObstacleCache(state);
  const movers = state.units
    .map((u, i) => {
      u._navOrder = i;
      return u;
    })
    .filter((u) => u.hp > 0)
    .sort(compareNavUrgency);
  for (const unit of movers) {
    if (unit.hp <= 0) continue;
    if (unit.justRevived) {
      delete unit.justRevived;
      continue;
    }
    const stats = effectiveUnitStats(state, unit);
    unit.attackTimer = Math.max(0, unit.attackTimer - clamped);
    tickTargetBlacklist(unit, clamped);
    unit.heldPosition = false;
    if (isStunned(unit)) {
      unit.heldPosition = true;
      continue;
    }
    const retreat = unit.statuses?.chamber_retreat;
    if (retreat && retreat.remaining > 0) {
      unit.target = null;
      const tx = Number(retreat.tx);
      const ty = Number(retreat.ty);
      if (Number.isFinite(tx) && Number.isFinite(ty)) {
        const dist = Math.hypot(tx - unit.x, ty - unit.y);
        if (dist > 8) {
          moveUnitToward(state, unit, stats, tx, ty, clamped);
        }
        // Else hold position until the Chamber cooldown expires.
      }
      continue;
    }

    const repair = repairAbility(stats);
    if (repair) {
      tickGobboRepair(state, unit, repair, clamped);
      continue;
    }

    const aaRockets = aaRocketsAbility(stats);
    if (aaRockets) tickAaRockets(state, unit, aaRockets, clamped);

    const layMine = layMineAbility(stats);
    if (layMine) tickLayMine(state, unit, layMine, clamped);

    let target = unit.target;
    if (needsRetarget(state, unit, stats, target)) {
      target = pickTarget(state, unit, stats);
      unit.target = target;
    }
    if (!target) {
      clearUnitEngagement(unit);
    } else if (
      target.type !== "unit" ||
      unit.engagementTargetId !== target.id
    ) {
      // Drop stale ring claim when focus leaves the unit ring.
      if (target.type !== "unit") clearUnitEngagement(unit);
    }

    // Support cast (or armed support windup) this think → skip AA so healers
    // actually deliver heals/buffs instead of weaving pointless swings.
    if (unit.skipAutoAttack) {
      delete unit.skipAutoAttack;
      if (!target) {
        const paced = escortSlowdownStats(state, unit, stats);
        marchWithFlow(state, unit, paced ?? stats, clamped);
      }
      continue;
    }

    let attackStats = attackStatsForTarget(state, unit, stats, target);
    const aftershock = aftershockBonus(stats, unit);
    if (aftershock > 0) {
      attackStats = { ...attackStats, damage: attackStats.damage + aftershock };
    }
    const aspMul = attackStats.attackSpeedMultiplier;
    // Weapon range only — vision/acquisition already decided `target` via effectiveSight.
    const attackRange = effectiveRange(attackStats, state.map.width);

    if (target) {
      // Seen target → leave the road flow and close distance.
      const pos = resolveTargetPos(state, target, unit);
      if (!pos) {
        unit.target = null;
        clearUnitEngagement(unit);
        continue;
      }
      const d = distanceToTarget(state, unit, target, pos);
      const reach = weaponReach(attackRange, target.type);
      // Hysteresis: once swinging, keep the lock a bit past the edge so
      // separation / icon padding cannot twitch chase↔attack every frame.
      const holdReach =
        unit.pathPhase === "attack"
          ? reach + UNIT_SEPARATION_RADIUS * 0.2
          : reach;
      if (d <= holdReach) {
        // Anchored while swinging / holding range — separation must not shove us.
        unit.heldPosition = true;
        unit.pathPhase = "attack";
        unit.navPath = null;
        unit.pathBypass = null;
        unit.navOrbitTries = 0;
        if (unit.attackTimer <= 0 && d <= reach) {
          const suicide = suicideAbility(stats);
          if (suicide) {
            triggerSuicide(state, unit, suicide);
            continue;
          }
          // Ethereal: can move/cast, cannot auto-attack.
          if (!isEthereal(unit)) {
            fireAttack(state, unit, unit.side, attackStats, target, pos);
            for (const extra of unitMultiShotTargets(
              state,
              unit,
              attackStats,
              target,
              pos,
              reach,
            )) {
              fireAttack(state, unit, unit.side, attackStats, extra.target, extra.aim);
            }
          }
          unit.attackTimer = attackStats.attackCooldown / aspMul;
          // Retarget happens at the start of the next tick (nearest unit / tower).
        }
      } else {
        // In sight but out of weapon range → walk toward engagement slot
        // (unit targets) or the structure aim point.
        unit.pathPhase = "chase";
        let moveX = pos.x;
        let moveY = pos.y;
        if (target.type === "unit") {
          const foe = indexedUnit(state, target.id);
          if (foe) {
            const slot = engagementGoal(
              state,
              unit,
              foe,
              reach,
              UNIT_SEPARATION_RADIUS,
              {
                lineClear: (x, y) => !chaseLineBlocked(state, unit, x, y),
              },
            );
            moveX = slot.x;
            moveY = slot.y;
          }
        } else {
          clearUnitEngagement(unit);
        }
        moveUnitToward(state, unit, stats, moveX, moveY, clamped);
      }
    } else {
      // No target → castle-forward flow with soft lane attraction.
      // Support casters pace to a straggling ally instead of outrunning it.
      const paced = escortSlowdownStats(state, unit, stats);
      marchWithFlow(state, unit, paced ?? stats, clamped);
    }
  }
  state._navBudgetActive = false;

  separateUnits(state, clamped);
  tickProjectiles(state, clamped);
  tickFx(state, clamped);
  tickCorpses(state, clamped);
  tickPendingRevives(state, clamped);
  tickMines(state);
  tickHazards(state, clamped);
  tickTravelingWaves(state, clamped);

  if (state.ai.castleHp <= 0) {
    state.ai.castleHp = 0;
    state.phase = "ended";
    state.winner = "player";
  } else if (state.player.castleHp <= 0) {
    state.player.castleHp = 0;
    state.phase = "ended";
    state.winner = "ai";
  }

  state.units = state.units.filter((u) => u.hp > 0);
  rebuildUnitIndex(state);
  state.effectiveStatsCache.clear();
}

function castleRect(state, side) {
  return side === "player" ? state.map.playerCastle : state.map.aiCastle;
}

/** Nearest point on castle AABB — range from the walls, not the deep center. */
export function nearestPointOnCastle(state, side, x, y) {
  const r = castleRect(state, side);
  return {
    x: Math.max(r.x, Math.min(r.x + r.w, x)),
    y: Math.max(r.y, Math.min(r.y + r.h, y)),
  };
}

export function distToCastle(state, side, x, y) {
  const p = nearestPointOnCastle(state, side, x, y);
  return dist2(p.x, p.y, x, y);
}

function tickCastleDefenders(state, side, dt) {
  const team = state[side];
  for (const defender of team.castleDefenders) {
    const def = state.castleDefense.types[defender.typeId];
    if (!def) continue;
    if (defender.slot == null) defender.slot = 0;
    defender.attackTimer = Math.max(0, defender.attackTimer - dt);
    if (defender.attackTimer > 0) continue;

    const range = effectiveRange(def, state.map.width);
    // Each socket aims like its own tower: range + priority from the muzzle.
    const muzzle = castleTurretPos(state, side, defender.slot);
    const foes = nearbyUnits(state, muzzle.x, muzzle.y, range).filter((u) => {
      if (u.side === side || u.hp <= 0) return false;
      if (isInvulnerable(unitStats(state, u))) return false;
      if (!sideCanSeePoint(state, side, u.x, u.y)) return false;
      const air = isAirUnit(state, u);
      if (air && !def.canAttackAir) return false;
      if (!air && !def.canAttackGround) return false;
      return Math.hypot(u.x - muzzle.x, u.y - muzzle.y) <= range;
    });
    if (!foes.length) continue;
    foes.sort(
      (a, b) =>
        Math.hypot(a.x - muzzle.x, a.y - muzzle.y) -
        Math.hypot(b.x - muzzle.x, b.y - muzzle.y),
    );
    const targetUnit = foes[0];
    const aim = { x: targetUnit.x, y: targetUnit.y };
    const target = { type: "unit", id: targetUnit.id };
    const profile = projectileProfile(def, worldScale(state.map?.width));
    fireAttack(state, muzzle, side, def, target, aim, {
      // Track the living target: frozen point-aim from a corner muzzle drifts
      // past PROJECTILE_HIT_RADIUS before impact even at stock pierce speeds.
      guidance: "home",
      speed: profile.speed * CASTLE_TURRET_MISSILE_SPEED_MULT,
    });
    defender.attackTimer = def.attackCooldown;
  }
}

function tickTower(state, building, def, dt) {
  const tower = def.tower;
  building.attackTimer = Math.max(0, (building.attackTimer ?? 0) - dt);
  if (building.attackTimer > 0) return;

  const picked = pickTowerFireTarget(state, building, tower, state.rng);
  if (!picked) return;
  const towerSplash = towerSplashZones(tower, COMBAT_RANGE_SCALE);
  const powerAura = powerBuildingsAuraFor(state, building);
  const towerDamageMult = 1 + (Number(powerAura?.towerDamageBonus) || 0);
  const towerStats = applyCombatModifiers(
    {
      damage: rollTowerDamage(tower, state.rng) * towerDamageMult,
      attackType: tower.attackType ?? "pierce",
      range: tower.range,
      splash: towerSplash?.radius,
      splashZones: towerSplash,
      canAttackAir: tower.canAttackAir,
      canAttackGround: tower.canAttackGround,
      abilities: tower.abilities ?? def.abilities,
    },
    building.statuses,
  );
  for (const target of towerVolleyTargets(state, building, tower, picked)) {
    fireAttack(
      state,
      building,
      building.side,
      towerStats,
      target.target,
      target.aim,
    );
  }
  building.attackTimer = tower.attackCooldown / towerStats.attackSpeedMultiplier;
}

/**
 * Multi Shot (e.g. Nightelf Amazon/Ranger): a single attack simultaneously
 * hits N distinct nearby enemies at full weapon damage each — mirrors
 * `towerVolleyTargets`'s "distinct nearest targets" volley below.
 */
function unitMultiShotTargets(state, unit, attackStats, target, pos, range) {
  if (target?.type !== "unit") return [];
  const ability = multiShotAbility(attackStats);
  if (!ability) return [];
  const maxTargets = Math.max(1, Math.floor(Number(ability.maxTargets) || 1));
  if (maxTargets <= 1) return [];

  const enemySide = unit.side === "player" ? "ai" : "player";
  return nearbyUnits(state, unit.x, unit.y, range)
    .filter((candidate) => {
      if (
        candidate.id === target.id ||
        candidate.side !== enemySide ||
        candidate.hp <= 0
      ) {
        return false;
      }
      const air = isAirUnit(state, candidate);
      if (air && !attackStats.canAttackAir) return false;
      if (!air && !attackStats.canAttackGround) return false;
      return Math.hypot(candidate.x - unit.x, candidate.y - unit.y) <= range;
    })
    .sort(
      (a, b) =>
        Math.hypot(a.x - pos.x, a.y - pos.y) -
          Math.hypot(b.x - pos.x, b.y - pos.y) ||
        String(a.id).localeCompare(String(b.id)),
    )
    .slice(0, maxTargets - 1)
    .map((candidate) => ({
      target: { type: "unit", id: candidate.id },
      aim: { x: candidate.x, y: candidate.y },
    }));
}

function towerVolleyTargets(state, building, tower, primary) {
  const projectileCount = Math.max(
    1,
    Math.floor(Number(tower.projectiles) || 1),
  );
  if (projectileCount === 1 || primary.target.type !== "unit") {
    return [primary];
  }

  const range = effectiveRange({ range: tower.range }, state.map.width);
  const enemySide = building.side === "player" ? "ai" : "player";
  const extras = nearbyUnits(state, building.x, building.y, range)
    .filter((unit) => {
      if (
        unit.id === primary.target.id ||
        unit.side !== enemySide ||
        unit.hp <= 0
      ) {
        return false;
      }
      const air = isAirUnit(state, unit);
      if (air && !tower.canAttackAir) return false;
      if (!air && !tower.canAttackGround) return false;
      return (
        Math.hypot(unit.x - building.x, unit.y - building.y) <= range
      );
    })
    .sort(
      (a, b) =>
        Math.hypot(a.x - primary.aim.x, a.y - primary.aim.y) -
          Math.hypot(b.x - primary.aim.x, b.y - primary.aim.y) ||
        String(a.id).localeCompare(String(b.id)),
    )
    .slice(0, projectileCount - 1)
    .map((unit) => ({
      target: { type: "unit", id: unit.id },
      aim: { x: unit.x, y: unit.y },
    }));
  return [primary, ...extras];
}

export function rollTowerDamage(tower, rng) {
  const dice = Math.max(0, Math.floor(Number(tower.damageDice) || 0));
  const sides = Math.max(0, Math.floor(Number(tower.damageSides) || 0));
  let damage = Number(tower.damageBase ?? tower.damage) || 0;
  if (dice === 0 || sides === 0) {
    const min =
      typeof tower.damageMin === "number" ? tower.damageMin : Number.NaN;
    const max =
      typeof tower.damageMax === "number" ? tower.damageMax : Number.NaN;
    if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) {
      return damage;
    }
    const roll = Math.max(0, Math.min(0.999_999_999, Number(rng()) || 0));
    return min + Math.floor(roll * (max - min + 1));
  }
  for (let index = 0; index < dice; index += 1) {
    const roll = Math.max(0, Math.min(0.999_999_999, Number(rng()) || 0));
    damage += 1 + Math.floor(roll * sides);
  }
  return damage;
}

/**
 * Standard towers: nearest enemy unit in weapon range (any lane).
 * Artillery (randomBattlefield): equal odds among available categories
 * (units / buildings / castle), then a random pick inside the category.
 */
export function pickTowerFireTarget(
  state,
  building,
  tower,
  rng = state.rng,
) {
  const tr = effectiveRange({ range: tower.range }, state.map.width);
  // Minimum-range towers (e.g. Pandaren's Celestial Chi Tower) cannot fire on
  // anything closer than this — unlike weapon/cast range, no 80-wu floor
  // applies here since a small authored minRange should still scale near 0.
  const minR = Math.max(0, Number(tower.minRange) || 0) * COMBAT_RANGE_SCALE;
  const enemySide = building.side === "player" ? "ai" : "player";

  // randomBattlefield (Artillery): shells the map without FoW spotting —
  // CFDE long-range siege does not require a visible target.
  if (tower.randomBattlefield && tower.canAttackGround) {
    const buildings = [];
    const units = [];
    const castles = [];
    for (const b of state[enemySide].buildings) {
      if (b.hp <= 0) continue;
      const d = Math.hypot(b.x - building.x, b.y - building.y);
      if (d <= tr && d >= minR) {
        buildings.push({
          target: { type: "building", id: b.id, side: enemySide },
          aim: { x: b.x, y: b.y },
        });
      }
    }
    if (state[enemySide].castleHp > 0) {
      const cd = distToCastle(state, enemySide, building.x, building.y);
      if (cd <= tr && cd >= minR) {
        castles.push({
          target: { type: "castle", side: enemySide },
          aim: nearestPointOnCastle(state, enemySide, building.x, building.y),
        });
      }
    }
    for (const u of state.units) {
      if (u.side !== enemySide || u.hp <= 0) continue;
      if (isInvulnerable(unitStats(state, u))) continue;
      const air = isAirUnit(state, u);
      if (air && !tower.canAttackAir) continue;
      if (!air && !tower.canAttackGround) continue;
      const d = Math.hypot(u.x - building.x, u.y - building.y);
      if (d <= tr && d >= minR) {
        units.push({
          target: { type: "unit", id: u.id },
          aim: { x: u.x, y: u.y },
        });
      }
    }

    const buckets = [];
    if (units.length) buckets.push(units);
    if (buildings.length) buckets.push(buildings);
    if (castles.length) buckets.push(castles);
    if (!buckets.length) return null;
    const bucket = buckets[Math.min(buckets.length - 1, Math.floor(rng() * buckets.length))];
    const idx = Math.min(bucket.length - 1, Math.floor(rng() * bucket.length));
    return bucket[idx];
  }

  const foes = nearbyUnits(state, building.x, building.y, tr).filter((u) => {
    if (u.side === building.side || u.hp <= 0) return false;
    if (isInvulnerable(unitStats(state, u))) return false;
    if (!sideCanSeePoint(state, building.side, u.x, u.y)) return false;
    const air = isAirUnit(state, u);
    if (air && !tower.canAttackAir) return false;
    if (!air && !tower.canAttackGround) return false;
    const d = Math.hypot(u.x - building.x, u.y - building.y);
    return d <= tr && d >= minR;
  });
  if (!foes.length) return null;
  foes.sort(
    (a, b) =>
      Math.hypot(a.x - building.x, a.y - building.y) -
      Math.hypot(b.x - building.x, b.y - building.y),
  );
  const targetUnit = foes[0];
  return {
    target: { type: "unit", id: targetUnit.id },
    aim: { x: targetUnit.x, y: targetUnit.y },
  };
}

/** 0..1 progress toward the building's next spawn / shot. Null if idle forever. */
export function buildingWorkProgress(state, building) {
  const def = buildingDefinition(state, building);
  if (!def) return null;
  if (def.spawnUnitId && def.spawnInterval > 0) {
    const t = Math.max(0, building.spawnTimer ?? 0);
    return 1 - Math.min(1, t / def.spawnInterval);
  }
  if (def.tower?.attackCooldown > 0) {
    const cd = def.tower.attackCooldown;
    const t = Math.max(0, building.attackTimer ?? 0);
    return 1 - Math.min(1, t / cd);
  }
  const active = (def.abilities ?? []).find(
    (ability) => ability.type === "active" && Number(ability.cooldown) > 0,
  );
  if (active) {
    const cd = Number(active.cooldown);
    const t = Math.max(0, Number(building.spellCds?.[active.id]) || 0);
    return 1 - Math.min(1, t / cd);
  }
  return null;
}

export function pointerInBuildZone(state, side, x, y) {
  return isInsideBuildZone(state.map, side, x, y);
}

export function snapCell(state, side, x, y) {
  return worldToCell(state.map, side, x, y);
}

/** Test helper: resolve aim and fire one attack from an attacker entity. */
export function fireAttackForTest(state, attacker, target) {
  const stats = effectiveUnitStats(state, attacker);
  const aim = resolveTargetPos(state, target, attacker);
  if (!aim) return;
  fireAttack(state, attacker, attacker.side, stats, target, aim);
}
