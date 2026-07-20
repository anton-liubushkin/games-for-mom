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
  routeGoalThroughGates,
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

test("south-pocket spawn skirts own castle on the lane side", () => {
  // Lane 1 (south) from behind/inside the keep must not climb over the north face.
  const state = fresh();
  state.player.castleDefenders = [];
  const placed = tryPlaceBuilding(state, "player", "barracks", {
    col: 0,
    row: state.map.northRows,
  });
  assert.equal(placed.ok, true);
  assert.equal(placed.building.lane, 1);
  placed.building.spawnTimer = 0;
  tick(state, 0.05);
  const unit = state.units.find((u) => u.side === "player");
  assert.ok(unit);
  const castle = state.map.playerCastle;
  let wentAbove = false;
  for (let i = 0; i < 400 && unit.x < castle.x + castle.w + 40; i += 1) {
    tick(state, 0.05);
    if (unit.y < castle.y - 2) wentAbove = true;
  }
  assert.equal(wentAbove, false, "south-lane unit must not bypass above the keep");
  assert.ok(unit.y > castle.y + castle.h - 8, "must pass below the keep");
  assert.ok(unit.x > castle.x + castle.w, "must clear the keep");
});

test("north mid-pocket spawn skirts own castle above the keep", () => {
  const state = fresh();
  state.player.castleDefenders = [];
  const placed = tryPlaceBuilding(state, "player", "barracks", { col: 0, row: 6 });
  assert.equal(placed.ok, true);
  assert.equal(placed.building.lane, 0);
  placed.building.spawnTimer = 0;
  tick(state, 0.05);
  const unit = state.units.find((u) => u.side === "player");
  assert.ok(unit);
  const castle = state.map.playerCastle;
  let wentBelow = false;
  for (let i = 0; i < 400 && unit.x < castle.x + castle.w + 40; i += 1) {
    tick(state, 0.05);
    if (unit.y > castle.y + castle.h + 2) wentBelow = true;
  }
  assert.equal(wentBelow, false, "north-lane unit must not bypass below the keep");
  assert.ok(unit.y < castle.y + 8, "must pass above the keep");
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
