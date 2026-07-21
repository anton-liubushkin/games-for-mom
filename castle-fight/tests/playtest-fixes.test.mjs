import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  pickTowerFireTarget,
  resolveUnitOutOfSolids,
  scaledAoeRadius,
  tick,
  tryPlaceBuilding,
  tryUpgradeBuilding,
  moveUnitToward,
  routeGoalAroundSolids,
  routeGoalThroughGates,
  UNIT_RADIUS,
} from "../js/engine/game.js";
import { createSkillRuntime, towerSplashZones } from "../js/engine/skills.js";
import { buildingPanelViewModel } from "../js/ui.js";
import { baseFrontX, isOnLaneCorridor } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(extra = {}) {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
    ...extra,
  });
}

test("Warlock retreats to a fixed nearby point then holds until Chamber CD ends", () => {
  const state = fresh();
  const startX = state.map.width / 2;
  const y = state.map.laneYs[0];
  const warlock = {
    id: "w1",
    defId: "warlock",
    side: "player",
    lane: 0,
    x: startX,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.warlock),
  };
  const foe = {
    id: "f1",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: startX + 10,
    y,
    hp: 2000,
    maxHp: 2000,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
    statuses: { stun: 99 },
  };
  state.units.push(warlock, foe);
  state.unitIndex = null;

  tick(state, 0.05);
  assert.ok(warlock.statuses.chamber_retreat);
  assert.ok(Number.isFinite(warlock.statuses.chamber_retreat.tx));
  assert.ok(Number.isFinite(warlock.statuses.chamber_retreat.ty));
  const destX = warlock.statuses.chamber_retreat.tx;
  assert.ok(destX < startX, "retreat toward own base / away from foe");

  // Arrive near destination (move speed is map-scaled), then remain parked.
  for (let i = 0; i < 100; i += 1) tick(state, 0.05);
  const parkedX = warlock.x;
  const parkedY = warlock.y;
  for (let i = 0; i < 40; i += 1) tick(state, 0.05);
  assert.ok(Math.abs(warlock.x - parkedX) < 2, "must not keep fleeing to a corner");
  assert.ok(Math.abs(warlock.y - parkedY) < 2);
  assert.ok(warlock.x > 40, "must stay on the playable field");
  assert.ok(warlock.y > 40 && warlock.y < state.map.height - 40);
});

test("mana runtime belongs to caster units, not production buildings", () => {
  assert.equal(createSkillRuntime(human.buildings.find((b) => b.id === "barracks")).maxMana, 0);
  assert.equal(createSkillRuntime(human.buildings.find((b) => b.id === "chapel")).maxMana, 0);
  assert.equal(createSkillRuntime(human.buildings.find((b) => b.id === "artillery")).maxMana, 0);
  assert.equal(createSkillRuntime(human.units.find((u) => u.id === "warlock")).maxMana, 100);
  assert.equal(createSkillRuntime(human.units.find((u) => u.id === "paladin")).maxMana, 300);
  assert.equal(createSkillRuntime(human.units.find((u) => u.id === "footman")).maxMana, 0);
});

test("upgrade works while production is on and restarts production afterward", () => {
  const state = fresh();
  const placed = tryPlaceBuilding(state, "player", "barracks", { col: 2, row: 0 });
  assert.equal(placed.ok, true);
  assert.equal(placed.building.productionOn, true);

  const result = tryUpgradeBuilding(state, "player", placed.building.id, "stronghold");
  assert.equal(result.ok, true);
  assert.equal(placed.building.defId, "stronghold");
  assert.equal(placed.building.productionOn, true);
  assert.ok(placed.building.spawnTimer > 0);
});

test("building panel allows upgrade without stopping production when affordable", () => {
  const state = fresh();
  const placed = tryPlaceBuilding(state, "player", "chapel", { col: 0, row: 0 });
  selectPlaced(state, placed.building.id);
  const model = buildingPanelViewModel(state);
  assert.equal(model.production.on, true);
  assert.equal(model.upgrades[0].disabled, false);
  assert.equal(model.upgrades[0].reason, null);
});

function selectPlaced(state, id) {
  state.selectedPlacedBuildingId = id;
}

test("watch towers attack cross-lane enemies inside weapon range", () => {
  const state = fresh();
  const tower = tryPlaceBuilding(state, "player", "watch_tower", {
    col: 5,
    row: 0,
  }).building;
  const enemy = {
    id: "cross",
    defId: "footman",
    side: "ai",
    lane: 1,
    x: tower.x + 40,
    y: state.map.laneYs[1],
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
  };
  // Pull the foe into the tower's geometric range while keeping the other lane.
  enemy.y = tower.y + 20;
  state.units.push(enemy);
  state.unitIndex = null;

  const towerDef = state.buildingsById.watch_tower.tower;
  const picked = pickTowerFireTarget(state, tower, towerDef, () => 0);
  assert.ok(picked, "tower must shoot a nearby cross-lane unit");
  assert.equal(picked.target.id, "cross");
});

test("artillery splash matches the authored CFDE AoE 320", () => {
  const artillery = human.buildings.find((b) => b.id === "artillery");
  assert.equal(artillery.tower.splash, 320);
  assert.equal(scaledAoeRadius(320), 160);
  const zones = towerSplashZones(artillery.tower, COMBAT_RANGE_SCALE);
  assert.equal(zones.quarter, 160);
});

test("castle leaves walk clearance on all sides", () => {
  const state = fresh();
  const c = state.map.playerCastle;
  const pad = state.map.castlePad ?? 0;
  assert.ok(pad >= 20, "castle padding must create a walk ring");
  assert.ok(c.w < state.map.castleZoneDepth);
  assert.ok(c.h < state.map.height);

  // A ground unit beside the castle must not remain trapped in the solid.
  const unit = {
    id: "u",
    defId: "footman",
    side: "player",
    lane: 0,
    x: c.x + c.w / 2,
    y: c.y - 8,
    hp: 100,
    maxHp: 100,
    isAir: false,
  };
  state.units.push(unit);
  resolveUnitOutOfSolids(state, unit);
  assert.ok(
    unit.y <= c.y - 6 || unit.y >= c.y + c.h + 6 || unit.x <= c.x - 6 || unit.x >= c.x + c.w + 6,
    "unit must be pushed fully outside the castle footprint",
  );
});

test("ground units route to the lane gate instead of sticking to the wall", () => {
  const state = fresh();
  const wallX = baseFrontX(state.map, "player");
  const thickness = state.map.baseWalls.find((w) => w.side === "player").w;
  const pocketY = 36;
  assert.ok(!isOnLaneCorridor(state.map, pocketY));

  const unit = {
    id: "gater",
    defId: "footman",
    side: "player",
    lane: 0,
    x: wallX - 35,
    y: pocketY,
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);
  state.unitIndex = null;

  const routed = routeGoalThroughGates(
    state,
    unit,
    wallX + 200,
    pocketY,
  );
  assert.ok(
    Math.abs(routed.y - state.map.laneYs[0]) < state.map.laneHalf,
    "reroute must aim at the lane gate",
  );
  assert.ok(routed.x <= wallX, "approach the gate from inside the base first");

  let exitedOnRoad = false;
  for (let i = 0; i < 300; i += 1) {
    tick(state, 0.05);
    if (unit.x > wallX + thickness + 8) {
      exitedOnRoad =
        Math.abs(unit.y - state.map.laneYs[0]) <= state.map.laneHalf + 8;
      break;
    }
  }
  assert.ok(unit.x > wallX + thickness + 8, `unit must exit through the gate, x=${unit.x}`);
  assert.ok(exitedOnRoad, "exit happens on the road corridor");
});

test("base walls still block off-road phasing while air flies over", () => {
  const state = fresh();
  const wallX = baseFrontX(state.map, "player");
  const thickness = state.map.baseWalls[0].w;
  const midY = (state.map.laneYs[0] + state.map.laneYs[1]) / 2;

  const stuck = {
    id: "g",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: wallX + thickness / 2,
    y: midY,
    hp: 100,
    maxHp: 100,
  };
  resolveUnitOutOfSolids(state, stuck);
  assert.ok(
    stuck.x <= wallX + 1 || stuck.x >= wallX + thickness - 1,
    "ground unit cannot remain inside the wall solid",
  );

  const flyer = {
    id: "a",
    defId: "gryphon_rider",
    side: "ai",
    lane: 0,
    x: wallX + thickness + 20,
    y: midY,
    hp: 100,
    maxHp: 100,
  };
  for (let i = 0; i < 4; i++) {
    moveUnitToward(
      state,
      flyer,
      { moveSpeed: 200, isAir: true },
      wallX - 100,
      midY,
      0.25,
    );
  }
  assert.ok(flyer.x < wallX, "air units fly over the base wall");
});

test("south-pocket spawn joins the south road instead of hugging the keep", () => {
  // Lane 1 (south) from behind/inside the keep must not climb over the north face.
  const state = fresh();
  state.player.castleDefenders = [];
  const placed = tryPlaceBuilding(state, "player", "barracks", {
    col: 0,
    row: state.map.northRows + state.map.midRows,
  });
  assert.equal(placed.ok, true);
  assert.equal(placed.building.lane, 1);
  placed.building.spawnTimer = 0;
  tick(state, 0.05);
  const unit = state.units.find((u) => u.side === "player");
  assert.ok(unit);
  const castle = state.map.playerCastle;
  const laneY = state.map.laneYs[1];
  let wentAbove = false;
  let onRoadBeforeClear = false;
  for (let i = 0; i < 400 && unit.x < castle.x + castle.w + 40; i += 1) {
    tick(state, 0.05);
    if (unit.y < castle.y - 2) wentAbove = true;
    if (
      unit.x < castle.x + castle.w &&
      Math.abs(unit.y - laneY) <= state.map.laneHalf
    ) {
      onRoadBeforeClear = true;
    }
  }
  assert.equal(wentAbove, false, "south-lane unit must not bypass above the keep");
  assert.ok(onRoadBeforeClear, "must join the south road before clearing the keep");
  assert.ok(unit.y > castle.y + castle.h - 8, "must stay on the south side");
  assert.ok(unit.x > castle.x + castle.w, "must clear the keep");
});

test("north mid-pocket spawn joins the north road instead of hugging the keep", () => {
  const state = fresh();
  state.player.castleDefenders = [];
  const placed = tryPlaceBuilding(state, "player", "barracks", { col: 0, row: 10 });
  assert.equal(placed.ok, true);
  assert.equal(placed.building.lane, 0);
  placed.building.spawnTimer = 0;
  tick(state, 0.05);
  const unit = state.units.find((u) => u.side === "player");
  assert.ok(unit);
  const castle = state.map.playerCastle;
  const laneY = state.map.laneYs[0];
  let wentBelow = false;
  let huggedKeepFace = false;
  let onRoadBeforeClear = false;
  for (let i = 0; i < 400 && unit.x < castle.x + castle.w + 40; i += 1) {
    tick(state, 0.05);
    if (unit.y > castle.y + castle.h + 2) wentBelow = true;
    // Old bug: march along the keep's north lip (~castle.y) instead of the road.
    if (
      unit.x > castle.x &&
      unit.x < castle.x + castle.w &&
      Math.abs(unit.y - castle.y) < 24
    ) {
      huggedKeepFace = true;
    }
    if (
      unit.x < castle.x + castle.w &&
      Math.abs(unit.y - laneY) <= state.map.laneHalf
    ) {
      onRoadBeforeClear = true;
    }
  }
  assert.equal(wentBelow, false, "north-lane unit must not bypass below the keep");
  assert.equal(huggedKeepFace, false, "must not slide along the keep face");
  assert.ok(onRoadBeforeClear, "must join the north road before clearing the keep");
  assert.ok(unit.y < castle.y + 8, "must stay on the north side");
});

test("melee chase routes around a keep instead of ramming opposite faces", () => {
  const state = fresh();
  const c = state.map.playerCastle;
  const pad = UNIT_RADIUS + 10;
  // Player north of keep, AI south — classic opposite-face stalemate.
  const north = {
    id: "north",
    defId: "footman",
    side: "player",
    lane: 0,
    x: c.x + c.w / 2,
    y: c.y - pad,
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
  };
  const south = {
    id: "south",
    defId: "footman",
    side: "ai",
    lane: 1,
    x: c.x + c.w / 2,
    y: c.y + c.h + pad,
    hp: 250,
    maxHp: 250,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(north, south);
  state.unitIndex = null;

  const detour = routeGoalAroundSolids(state, north, south.x, south.y);
  assert.ok(
    detour.y < c.y || detour.x < c.x - 4 || detour.x > c.x + c.w + 4,
    `detour must leave the keep slab, got ${detour.x},${detour.y}`,
  );
  assert.ok(
    !(
      detour.x > c.x + 8 &&
      detour.x < c.x + c.w - 8 &&
      detour.y > c.y + 8 &&
      detour.y < c.y + c.h - 8
    ),
    "detour waypoint must not sit inside the keep",
  );

  for (let i = 0; i < 220; i += 1) {
    const statsN = state.unitsById.footman;
    const statsS = state.unitsById.footman;
    moveUnitToward(state, north, { ...statsN, moveSpeed: 270, isAir: false }, south.x, south.y, 0.05);
    moveUnitToward(state, south, { ...statsS, moveSpeed: 270, isAir: false }, north.x, north.y, 0.05);
  }
  const dist = Math.hypot(north.x - south.x, north.y - south.y);
  assert.ok(
    dist < c.h * 0.55,
    `opposite-face melee should close around the keep, dist=${dist.toFixed(1)}`,
  );
  assert.ok(
    north.y < c.y + 4 || north.x < c.x || north.x > c.x + c.w,
    "north unit must not remain pressed into the keep face",
  );
});

test("chase across midfield forest detours to a forest edge", () => {
  const state = fresh();
  const forest = state.map.forests[Math.floor(state.map.forests.length / 2)];
  assert.ok(forest);
  const unit = {
    id: "forester",
    defId: "footman",
    side: "player",
    lane: 0,
    x: forest.x + forest.w / 2,
    y: forest.y - 40,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);
  const goalX = forest.x + forest.w / 2;
  const goalY = forest.y + forest.h + 40;
  const detour = routeGoalAroundSolids(state, unit, goalX, goalY);
  assert.ok(
    Math.abs(detour.x - goalX) > forest.w * 0.2 ||
      detour.y < forest.y ||
      detour.y > forest.y + forest.h,
    `forest chase must not aim straight through trees (${detour.x},${detour.y})`,
  );
});

test("units do not remain pinned inside their own gate band", () => {
  const state = fresh();
  state.player.castleDefenders = [];
  const wallX = baseFrontX(state.map, "player");
  const thickness = state.map.baseWalls.find((w) => w.side === "player").w;
  const laneY = state.map.laneYs[0];
  const units = [];
  for (let i = 0; i < 8; i += 1) {
    const u = {
      id: `pin${i}`,
      defId: "footman",
      side: "player",
      lane: 0,
      x: wallX - 20 - i * 6,
      y: laneY + (i - 3.5) * 8,
      hp: 250,
      maxHp: 250,
      attackTimer: 0,
      target: null,
      pathPhase: "march",
      ...createSkillRuntime(state.unitsById.footman),
    };
    state.units.push(u);
    units.push(u);
  }
  state.unitIndex = null;
  for (let i = 0; i < 350; i += 1) tick(state, 0.05);
  for (const u of units) {
    assert.ok(
      u.x > wallX + thickness + 6,
      `unit ${u.id} stuck in gate at ${u.x.toFixed(1)},${u.y.toFixed(1)}`,
    );
  }
});

test("diagonal chase around a tower corner does not thrash along the wrong face", () => {
  const state = fresh();
  const half = state.map.cellSize - 4;
  // Mid-pocket (between base wall bands) so gate routing does not yank to the road.
  const bx = 3600;
  const by = 2400;
  state.player.buildings.push({
    id: "corner-tower",
    defId: "watch_tower",
    side: "player",
    footprint: 2,
    x: bx,
    y: by,
    hp: 500,
    maxHp: 500,
    cell: { col: 0, row: 0 },
    ...createSkillRuntime(state.player.buildingsById.watch_tower),
  });
  const unit = {
    id: "diag-chaser",
    defId: "footman",
    side: "player",
    lane: 0,
    x: bx + half + UNIT_RADIUS + 6,
    y: by + half + UNIT_RADIUS + 6,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);
  const goalX = bx - half - 40;
  const goalY = by - half - 40;
  const stats = { moveSpeed: 270, isAir: false };
  const startY = unit.y;
  let osc = 0;
  let maxY = unit.y;
  const hist = [];
  for (let i = 0; i < 120; i += 1) {
    moveUnitToward(state, unit, stats, goalX, goalY, 0.05);
    hist.push([unit.x, unit.y]);
    maxY = Math.max(maxY, unit.y);
    if (i >= 8) {
      const nearTower = Math.hypot(unit.x - bx, unit.y - by) < half + 90;
      if (!nearTower) continue;
      let path = 0;
      for (let j = i - 7; j <= i; j += 1) {
        path += Math.hypot(hist[j][0] - hist[j - 1][0], hist[j][1] - hist[j - 1][1]);
      }
      const net = Math.hypot(unit.x - hist[i - 8][0], unit.y - hist[i - 8][1]);
      if (path > 45 && net < 14) osc += 1;
    }
  }
  assert.ok(osc < 12, `corner thrash frames ${osc}/120`);
  // Must not run far the wrong way down the east/south faces before turning.
  assert.ok(
    maxY < startY + half * 0.85,
    `went the long wrong way south (maxY=${maxY.toFixed(0)}, start=${startY.toFixed(0)})`,
  );
  assert.ok(
    unit.x < bx - half * 0.25 || unit.y < by - half * 0.25,
    `must clear toward the NW goal (x=${unit.x.toFixed(0)}, y=${unit.y.toFixed(0)})`,
  );
});

test("chase past adjacent solid towers does not aim into the impassable gap", () => {
  const state = fresh();
  const row = 2;
  assert.equal(tryPlaceBuilding(state, "player", "watch_tower", { col: 26, row }).ok, true);
  assert.equal(tryPlaceBuilding(state, "player", "watch_tower", { col: 28, row }).ok, true);
  const [left, right] = state.player.buildings;
  const half = state.map.cellSize - 4;
  const gapL = left.x + half;
  const gapR = right.x - half;
  assert.ok(gapR - gapL < 2 * (UNIT_RADIUS + 1), "fixture gap must be narrower than clearance");

  const unit = {
    id: "gap-chaser",
    defId: "footman",
    side: "player",
    lane: 0,
    x: (left.x + right.x) / 2,
    y: left.y + half + UNIT_RADIUS + 20,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);

  const goalX = (left.x + right.x) / 2;
  const goalY = left.y - half - 40;
  const detour = routeGoalAroundSolids(state, unit, goalX, goalY);
  assert.ok(
    detour.x <= gapL - 2 || detour.x >= gapR + 2,
    `detour (${detour.x},${detour.y}) must not sit in the ${gapL}–${gapR} pinch`,
  );

  const stats = { moveSpeed: 270, isAir: false };
  let stuck = 0;
  const startX = unit.x;
  for (let i = 0; i < 120; i += 1) {
    const px = unit.x;
    const py = unit.y;
    moveUnitToward(state, unit, stats, goalX, goalY, 0.05);
    if (Math.hypot(unit.x - px, unit.y - py) < 0.8) stuck += 1;
  }
  assert.ok(stuck < 40, `unit stalled in pinch (${stuck}/120 frames)`);
  assert.ok(
    Math.abs(unit.x - startX) > half * 0.5 || unit.y < left.y - half,
    `unit must go around the towers, not sit in the gap (x=${unit.x}, y=${unit.y})`,
  );
});

test("diagonal chase near a tower and base wall does not pin inside the wall", () => {
  const state = fresh();
  assert.equal(
    tryPlaceBuilding(state, "player", "watch_tower", { col: state.map.cols - 2, row: 0 }).ok,
    true,
  );
  const tower = state.player.buildings[0];
  const half = state.map.cellSize - 4;
  const wallX = baseFrontX(state.map, "player");
  const unit = {
    id: "wall-pinch",
    defId: "footman",
    side: "player",
    lane: 0,
    x: tower.x + half + UNIT_RADIUS + 8,
    y: tower.y + 10,
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);

  const goalX = tower.x - 40;
  const goalY = tower.y - half - 50;
  const stats = { moveSpeed: 270, isAir: false };
  let pinned = 0;
  for (let i = 0; i < 100; i += 1) {
    moveUnitToward(state, unit, stats, goalX, goalY, 0.05);
    for (const wall of state.map.baseWalls.filter((w) => w.side === "player")) {
      const cx = wall.x + wall.w / 2;
      const cy = wall.y + wall.h / 2;
      const hw = wall.w / 2;
      const hh = wall.h / 2;
      const pad = UNIT_RADIUS + 1;
      if (
        unit.x > cx - hw - pad &&
        unit.x < cx + hw + pad &&
        unit.y > cy - hh - pad &&
        unit.y < cy + hh + pad
      ) {
        pinned += 1;
      }
    }
  }
  assert.ok(pinned < 15, `pinned inside wall pad for ${pinned} frames`);
  assert.ok(unit.x < wallX - 4, `unit must stay west of wall (x=${unit.x}, wall=${wallX})`);
});
