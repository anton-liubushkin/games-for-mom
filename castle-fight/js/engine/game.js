import {
  createMap,
  cellWorldPos,
  worldToCell,
  laneForCell,
  isInsideBuildZone,
  spawnPoint,
  castleTargetX,
} from "./map.js";
import {
  createEconomy,
  canAfford,
  spend,
  tickIncome,
  grantBounty,
  DEFAULT_INCOME,
} from "./economy.js";
import { rollAttackDamage, canAttackTarget } from "./combat.js";

let nextId = 1;
function uid(prefix) {
  return `${prefix}_${nextId++}`;
}

/**
 * @param {{
 *   human: object,
 *   combatTable: object,
 *   personality?: object,
 *   startGold?: number,
 *   startLumber?: number,
 *   castleHp?: number
 * }} config
 */
export function createGame(config) {
  nextId = 1;
  const map = createMap();
  const human = config.human;
  const buildingsById = Object.fromEntries(human.buildings.map((b) => [b.id, b]));
  const unitsById = Object.fromEntries(human.units.map((u) => [u.id, u]));

  return {
    phase: "playing",
    winner: null,
    map,
    human,
    buildingsById,
    unitsById,
    combatTable: config.combatTable,
    income: { ...DEFAULT_INCOME },
    personality: config.personality ?? null,
    aiTunnelLane: null,
    selectedBuildingId: null,
    player: createSide("player", config),
    ai: createSide("ai", config),
    units: [],
    occupied: {
      player: new Set(),
      ai: new Set(),
    },
  };
}

function createSide(side, config) {
  return {
    side,
    eco: createEconomy({
      gold: config.startGold ?? 320,
      lumber: config.startLumber ?? 220,
    }),
    buildings: [],
    castleHp: config.castleHp ?? 4000,
    castleMaxHp: config.castleHp ?? 4000,
  };
}

function cellKey(cell) {
  return `${cell.col},${cell.row}`;
}

export function selectBuilding(state, buildingId) {
  if (!state.buildingsById[buildingId]) return false;
  state.selectedBuildingId = buildingId;
  return true;
}

export function cancelPlacement(state) {
  state.selectedBuildingId = null;
}

/**
 * Player placement using currently selected building.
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
  const def = state.buildingsById[buildingId];
  if (!def) return { ok: false, reason: "unknown" };
  if (
    cell.col < 0 ||
    cell.row < 0 ||
    cell.col >= state.map.cols ||
    cell.row >= state.map.rows
  ) {
    return { ok: false, reason: "oob" };
  }
  const key = cellKey(cell);
  if (state.occupied[side].has(key)) return { ok: false, reason: "occupied" };

  const team = state[side];
  const cost = { gold: def.gold, lumber: def.lumber };
  if (!canAfford(team.eco, cost)) return { ok: false, reason: "resources" };
  spend(team.eco, cost);
  state.occupied[side].add(key);

  const lane = laneForCell(state.map, cell);
  const pos = cellWorldPos(state.map, side, cell);
  const building = {
    id: uid("b"),
    defId: def.id,
    side,
    cell: { ...cell },
    lane,
    x: pos.x,
    y: pos.y,
    spawnTimer: def.spawnInterval > 0 ? def.spawnInterval * 0.35 : 0,
    attackTimer: 0,
    hp: def.tower?.hp ?? 0,
    maxHp: def.tower?.hp ?? 0,
  };
  team.buildings.push(building);
  return { ok: true, building };
}

export function freeCells(state, side) {
  const cells = [];
  for (let row = 0; row < state.map.rows; row++) {
    for (let col = 0; col < state.map.cols; col++) {
      const cell = { col, row };
      if (!state.occupied[side].has(cellKey(cell))) cells.push(cell);
    }
  }
  return cells;
}

function spawnUnit(state, building, def) {
  if (!def.spawnUnitId) return;
  const unitDef = state.unitsById[def.spawnUnitId];
  if (!unitDef) return;
  const point = spawnPoint(state.map, building.lane, building.side);
  state.units.push({
    id: uid("u"),
    defId: unitDef.id,
    side: building.side,
    lane: building.lane,
    x: point.x,
    y: point.y,
    hp: unitDef.hp,
    maxHp: unitDef.hp,
    attackTimer: 0,
    targetId: null,
  });
}

function unitStats(state, unit) {
  return state.unitsById[unit.defId];
}

function enemiesOnLane(state, side, lane) {
  return state.units.filter((u) => u.side !== side && u.lane === lane && u.hp > 0);
}

function pickTarget(state, unit, stats) {
  const foes = enemiesOnLane(state, unit.side, unit.lane).filter((t) =>
    canAttackTarget(stats, unitStats(state, t)),
  );
  if (!foes.length) return null;
  foes.sort((a, b) => Math.abs(a.x - unit.x) - Math.abs(b.x - unit.x));
  return foes[0];
}

function inCastleZone(state, unit) {
  const map = state.map;
  if (unit.side === "player") {
    return unit.x >= map.width - map.castleZoneDepth;
  }
  return unit.x <= map.castleZoneDepth;
}

function applyPassives(state, unit, stats) {
  if (!stats.passive) return;
  const allies = state.units.filter(
    (u) => u.side === unit.side && u.lane === unit.lane && u.hp > 0 && u.id !== unit.id,
  );
  if (stats.passive === "heal_nearby") {
    for (const a of allies) {
      if (Math.hypot(a.x - unit.x, a.y - unit.y) < 160) {
        a.hp = Math.min(a.maxHp, a.hp + 4 * (1 / 30));
      }
    }
  }
}

/**
 * @param {ReturnType<typeof createGame>} state
 * @param {number} dt
 */
export function tick(state, dt) {
  if (state.phase !== "playing") return;
  const clamped = Math.min(dt, 0.05);

  for (const side of ["player", "ai"]) {
    tickIncome(state[side].eco, state[side].buildings.length, clamped, state.income);
  }

  for (const side of ["player", "ai"]) {
    for (const b of state[side].buildings) {
      const def = state.buildingsById[b.defId];
      if (def.spawnUnitId && def.spawnInterval > 0) {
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
  }

  // Passives
  for (const unit of state.units) {
    if (unit.hp <= 0) continue;
    applyPassives(state, unit, unitStats(state, unit));
  }

  // Move / combat
  for (const unit of state.units) {
    if (unit.hp <= 0) continue;
    const stats = unitStats(state, unit);
    let target = unit.targetId
      ? state.units.find((u) => u.id === unit.targetId && u.hp > 0)
      : null;
    if (!target || !canAttackTarget(stats, unitStats(state, target))) {
      target = pickTarget(state, unit, stats);
      unit.targetId = target?.id ?? null;
    }

    const aspMul = allyAttackSpeedMul(state, unit);
    unit.attackTimer = Math.max(0, unit.attackTimer - clamped);

    if (target) {
      const dist = Math.abs(target.x - unit.x);
      if (dist <= stats.range) {
        if (unit.attackTimer <= 0) {
          const dmg = rollAttackDamage(stats, unitStats(state, target), state.combatTable);
          target.hp -= dmg * aspMul;
          unit.attackTimer = stats.attackCooldown / aspMul;
          if (target.hp <= 0) {
            const killerSide = state[unit.side];
            grantBounty(killerSide.eco, unitStats(state, target).bounty ?? 8);
            unit.targetId = null;
          }
        }
      } else {
        const dir = target.x > unit.x ? 1 : -1;
        unit.x += dir * stats.moveSpeed * clamped;
      }
    } else if (inCastleZone(state, unit)) {
      if (unit.attackTimer <= 0 && stats.canAttackGround) {
        const castleSide = unit.side === "player" ? "ai" : "player";
        const dmg = rollAttackDamage(
          stats,
          { armorType: "fortified" },
          state.combatTable,
        );
        state[castleSide].castleHp -= dmg * aspMul;
        unit.attackTimer = stats.attackCooldown / aspMul;
      }
    } else {
      const goal = castleTargetX(state.map, unit.side);
      const dir = goal > unit.x ? 1 : -1;
      unit.x += dir * stats.moveSpeed * clamped;
      // keep on lane y with slight lerp
      unit.y += (state.map.laneYs[unit.lane] - unit.y) * Math.min(1, clamped * 4);
    }
  }

  // Deterministic castle resolution: player damage already applied when their units hit;
  // check player win first, then AI.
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
}

function allyAttackSpeedMul(state, unit) {
  let mul = 1;
  for (const other of state.units) {
    if (other.side !== unit.side || other.hp <= 0 || other.lane !== unit.lane) continue;
    const st = unitStats(state, other);
    if (st.passive === "attack_speed_aura" && Math.hypot(other.x - unit.x, other.y - unit.y) < 200) {
      mul = Math.max(mul, 1.4);
    }
  }
  // holy warrior armor aura approximated as damage reduction on self via tiny heal skip —
  // keep AS aura only here for simplicity
  return mul;
}

function tickTower(state, building, def, dt) {
  const tower = def.tower;
  building.attackTimer = Math.max(0, (building.attackTimer ?? 0) - dt);
  if (building.attackTimer > 0) return;
  const foes = state.units.filter((u) => {
    if (u.side === building.side || u.hp <= 0) return false;
    const st = unitStats(state, u);
    if (st.isAir && !tower.canAttackAir) return false;
    if (!st.isAir && !tower.canAttackGround) return false;
    return Math.hypot(u.x - building.x, u.y - building.y) <= tower.range;
  });
  if (!foes.length) return;
  foes.sort(
    (a, b) =>
      Math.hypot(a.x - building.x, a.y - building.y) -
      Math.hypot(b.x - building.x, b.y - building.y),
  );
  const target = foes[0];
  const dmg = rollAttackDamage(
    { damage: tower.damage, attackType: tower.attackType },
    unitStats(state, target),
    state.combatTable,
  );
  target.hp -= dmg;
  building.attackTimer = tower.attackCooldown;
  if (target.hp <= 0) {
    grantBounty(state[building.side].eco, unitStats(state, target).bounty ?? 8);
  }
}

export function pointerInBuildZone(state, side, x, y) {
  return isInsideBuildZone(state.map, side, x, y);
}

export function snapCell(state, side, x, y) {
  return worldToCell(state.map, side, x, y);
}
