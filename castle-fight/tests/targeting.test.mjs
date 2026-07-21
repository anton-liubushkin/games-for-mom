import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tryPlaceBuilding,
  tick,
  pickTarget,
  effectiveRange,
  effectiveSight,
  effectiveUnitStats,
  buildingWorkProgress,
  pickTowerFireTarget,
} from "../js/engine/game.js";
import { baseFrontX, cellColLeft, laneYAt } from "../js/engine/map.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(readFileSync(join(root, "data/castle-defense.json"), "utf8"));

function fresh() {
  return createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
  });
}

function midfieldX(map) {
  return (baseFrontX(map, "player") + baseFrontX(map, "ai")) / 2;
}

function nearestColumn(map, side, targetX) {
  let nearest = 0;
  for (let col = 1; col < map.cols; col++) {
    const current = cellColLeft(map, side, col) + map.cellSize / 2;
    const best = cellColLeft(map, side, nearest) + map.cellSize / 2;
    if (Math.abs(current - targetX) < Math.abs(best - targetX)) nearest = col;
  }
  return nearest;
}

test("spawn buildings have positive HP", () => {
  const g = fresh();
  const res = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  assert.equal(res.ok, true);
  assert.ok(res.building.hp > 0);
});

test("artillery is a stationary siege gun, not a unit spawner", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "player", "artillery", { col: 7, row: 4 });
  assert.equal(placed.ok, true);
  const arty = placed.building;
  assert.equal(g.buildingsById.artillery.spawnUnitId, null);
  assert.ok(g.buildingsById.artillery.tower?.randomBattlefield);

  // Same-lane enemy barracks on the far pocket — within long artillery reach.
  const foe = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  assert.equal(foe.ok, true);
  const hpBefore = foe.building.hp;
  const castleBefore = g.ai.castleHp;
  arty.attackTimer = 0;
  // Siege missiles use worldScale transit (~CF travel time across the map).
  for (let i = 0; i < 280; i++) tick(g, 0.05);
  assert.equal(g.units.filter((u) => u.side === "player").length, 0, "must not spawn units");
  const damagedBuilding = foe.building.hp < hpBefore;
  const damagedCastle = g.ai.castleHp < castleBefore;
  assert.ok(
    damagedBuilding || damagedCastle,
    "artillery should shell enemy structures from the home base",
  );
});

test("enemy units at their base do not map-aggro player artillery", () => {
  const g = fresh();
  const arty = tryPlaceBuilding(g, "player", "artillery", { col: 7, row: 4 }).building;
  const y = g.map.laneYs[arty.lane];
  const scout = {
    id: "scout",
    defId: "footman",
    side: "ai",
    lane: arty.lane,
    x: baseFrontX(g.map, "ai") - 20,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  };
  g.units.push(scout);
  const picked = pickTarget(g, scout, g.unitsById.footman);
  assert.ok(
    !(picked?.type === "building" && picked.id === arty.id),
    `scout should not lock artillery across the map, got ${JSON.stringify(picked)}`,
  );
});

test("artillery picks randomly among battlefield targets, not nearest focus-fire", () => {
  const g = fresh();
  const arty = tryPlaceBuilding(g, "player", "artillery", { col: 7, row: 4 }).building;
  const tower = g.buildingsById.artillery.tower;
  tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  tryPlaceBuilding(g, "ai", "sniper_nest", { col: 2, row: 0 });
  const y = g.map.laneYs[0];
  // Many units — old flat pool would almost never pick buildings.
  for (let i = 0; i < 12; i++) {
    g.units.push({
      id: `u${i}`,
      defId: "footman",
      side: "ai",
      lane: 0,
      x: baseFrontX(g.map, "ai") - 40,
      y: y + (i % 5) * 3,
      hp: 320,
      maxHp: 320,
      attackTimer: 99,
      target: null,
      pathPhase: "march",
    });
  }

  let buildingShots = 0;
  let unitShots = 0;
  let castleShots = 0;
  let i = 0;
  const rng = () => {
    i += 1;
    return (i * 0.37) % 1;
  };
  for (let n = 0; n < 60; n++) {
    const pick = pickTowerFireTarget(g, arty, tower, rng);
    assert.ok(pick, "artillery should find a target");
    if (pick.target.type === "unit") unitShots += 1;
    else if (pick.target.type === "castle") castleShots += 1;
    else buildingShots += 1;
  }
  assert.ok(buildingShots >= 8, `buildings starved: ${buildingShots}`);
  assert.ok(unitShots >= 8, `units starved: ${unitShots}`);
  assert.ok(castleShots >= 8, `castle starved: ${castleShots}`);
});

test("artillery from the back pocket can still reach the enemy castle", () => {
  const g = fresh();
  const arty = tryPlaceBuilding(g, "player", "artillery", { col: 0, row: 4 }).building;
  const tower = g.buildingsById.artillery.tower;
  const pick = pickTowerFireTarget(g, arty, tower, () => 0.99);
  // With only the castle in the structure buckets, some rng paths still hit it.
  let sawCastle = false;
  for (let n = 0; n < 30; n++) {
    const p = pickTowerFireTarget(g, arty, tower, Math.random);
    if (p?.target?.type === "castle") sawCastle = true;
  }
  assert.ok(sawCastle, "enemy castle must be in artillery range from back cells");
  assert.ok(arty.attackTimer > 0, "artillery should start on cooldown when placed");
  assert.equal(tower.attackCooldown, 15, "CFDE Artillery (h001) cooldown is 15s");
});

test("building work progress fills toward next spawn or shot", () => {
  const g = fresh();
  const barracks = tryPlaceBuilding(g, "player", "barracks", { col: 0, row: 0 }).building;
  barracks.spawnTimer = g.buildingsById.barracks.spawnInterval;
  assert.ok(buildingWorkProgress(g, barracks) < 0.05);
  barracks.spawnTimer = 0;
  assert.ok(buildingWorkProgress(g, barracks) > 0.95);

  const tower = tryPlaceBuilding(g, "player", "watch_tower", { col: 2, row: 0 }).building;
  tower.attackTimer = g.buildingsById.watch_tower.tower.attackCooldown;
  assert.ok(buildingWorkProgress(g, tower) < 0.05);
  tower.attackTimer = 0;
  assert.ok(buildingWorkProgress(g, tower) > 0.95);
});

test("units prefer enemy units over buildings in range", () => {
  const g = fresh();
  tryPlaceBuilding(g, "ai", "barracks", { col: 1, row: 0 });
  const building = g.ai.buildings[0];
  const buildingHp = building.hp;
  const lane = building.lane;
  const y = g.map.laneYs[lane];

  g.units.push({
    id: "attacker",
    defId: "sniper",
    side: "player",
    lane,
    x: building.x - 50,
    y,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
  });
  g.units.push({
    id: "victim",
    defId: "footman",
    side: "ai",
    lane,
    x: building.x - 25,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
  });

  for (let i = 0; i < 40; i++) tick(g, 0.05);
  assert.ok(g.units.find((u) => u.id === "victim").hp < 320);
  assert.equal(building.hp, buildingHp);
});

test("units on distant opposite lanes do not pull across the midfield", () => {
  const g = fresh();
  const x = midfieldX(g.map);
  const attacker = {
    id: "a",
    defId: "sniper",
    side: "player",
    lane: 0,
    x,
    y: laneYAt(g.map, 0, x),
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
  };
  g.units.push(attacker);
  g.units.push({
    id: "b",
    defId: "footman",
    side: "ai",
    lane: 1,
    x,
    y: laneYAt(g.map, 1, x),
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
  });
  const stats = g.unitsById.sniper;
  assert.equal(pickTarget(g, attacker, stats), null);
});

test("fresh upper-lane spawn acquires a nearby cross-lane base raider", () => {
  const g = fresh();
  const castle = g.map.playerCastle;
  const cx = castle.x + castle.w / 2;
  const upperY = g.map.laneYs[0];
  const sight = effectiveSight(g.unitsById.sniper, g.map.width);
  // Cross-lane but inside MIN_SIGHT (900) — full opposite-road gap (1152) is
  // intentionally out of acquisition so armies stop yanking between lanes.
  const raiderY = upperY + 700;

  // Raiders already in the home base, chewing the keep from the south side.
  g.units.push({
    id: "raider",
    defId: "footman",
    side: "ai",
    lane: 1,
    x: cx + 40,
    y: raiderY,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: { type: "castle", side: "player" },
    pathPhase: "march",
  });

  // Spawn on the upper road beside the keep — in base, same X band as the raider.
  const defender = {
    id: "spawn",
    defId: "sniper",
    side: "player",
    lane: 0,
    x: cx,
    y: upperY,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  };
  g.units.push(defender);

  const d = Math.hypot(defender.x - (cx + 40), defender.y - raiderY);
  assert.ok(d <= sight, `fixture must be in sight (d=${d}, sight=${sight})`);
  assert.ok(d > 150, `fixture must be beyond midfield cross-lane cap (d=${d})`);
  assert.ok(defender.x <= g.map.castleZoneDepth, "spawn must sit in the home base zone");

  const picked = pickTarget(g, defender, g.unitsById.sniper);
  assert.equal(picked?.type, "unit");
  assert.equal(picked?.id, "raider");

  const xBefore = defender.x;
  const hpBefore = g.units.find((u) => u.id === "raider").hp;
  for (let i = 0; i < 60; i++) tick(g, 0.05);
  const raider = g.units.find((u) => u.id === "raider");
  assert.ok(raider && raider.hp < hpBefore, "upper-lane spawn must fight base raiders");
  // Stay engaged near the keep instead of ignoring the raid and marching out.
  assert.ok(
    defender.x < g.map.baseFrontXs.player,
    `spawn marched out of the base (x ${defender.x})`,
  );
  assert.ok(defender.x < xBefore + 400, `spawn drifted too far (x ${defender.x})`);
});

test("crusader on the road engages an enemy shoved just off the road", () => {
  const g = fresh();
  const x = midfieldX(g.map);
  const y = laneYAt(g.map, 0, x);
  const crusader = {
    id: "k",
    defId: "crusader",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 720,
    maxHp: 720,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  };
  // Other-lane unit sitting in the ditch beside the road (classic separation shove).
  g.units.push(crusader);
  g.units.push({
    id: "offroad",
    defId: "footman",
    side: "ai",
    lane: 1,
    x: x + 15,
    y: y + 70,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  assert.ok(Math.hypot(15, 70) < 150, "fixture must be inside cross-lane acquire");
  assert.equal(pickTarget(g, crusader, g.unitsById.crusader)?.id, "offroad");

  const xBefore = crusader.x;
  for (let i = 0; i < 30; i++) tick(g, 0.05);
  const foe = g.units.find((u) => u.id === "offroad");
  assert.ok(foe.hp < 320, "crusader must leave the road march and fight the off-road foe");
  // Should not simply sprint past toward the enemy castle.
  assert.ok(
    crusader.x < xBefore + 80,
    `crusader ran past instead of engaging (x ${crusader.x})`,
  );
});

test("sight is wider than attack range: acquire and chase, damage only in range", () => {
  const g = fresh();
  const stats = g.unitsById.footman;
  const attackR = effectiveRange(stats);
  const sightR = effectiveSight(stats);
  assert.ok(sightR > attackR, "sight must exceed weapon range");

  const x = midfieldX(g.map);
  const y = laneYAt(g.map, 0, x);
  // Place foe between attack range and sight — visible, but not hittable yet.
  const gap = (attackR + sightR) / 2;
  assert.ok(gap > attackR && gap < sightR);

  g.units.push({
    id: "hunter",
    defId: "footman",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });
  g.units.push({
    id: "prey",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: x + gap,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });

  const hunter = g.units.find((u) => u.id === "hunter");
  assert.equal(pickTarget(g, hunter, stats)?.id, "prey");

  tick(g, 0.05);
  const prey = g.units.find((u) => u.id === "prey");
  assert.equal(prey.hp, 320, "must not attack outside weapon range");
  assert.ok(hunter.x > x, "must walk toward a seen target");
  assert.equal(hunter.target?.id, "prey");

  for (let i = 0; i < 80; i++) tick(g, 0.05);
  assert.ok(prey.hp < 320, "must attack after closing to weapon range");
});

test("later hunter acquires a unit that moved into sight this tick", () => {
  const g = fresh();
  const hunterX = midfieldX(g.map);
  const y = laneYAt(g.map, 0, hunterX);
  const sight = effectiveSight(g.unitsById.footman);
  // Start just outside sight; the mover's one step this tick must bring it in
  // before the later-processed hunter picks a target (acquisition is pre-move).
  const step =
    effectiveUnitStats(g, {
      id: "probe",
      defId: "footman",
      side: "ai",
      lane: 0,
      x: hunterX,
      y,
      hp: 1,
      maxHp: 1,
    }).moveSpeed * 0.05;
  const moverX = hunterX + sight + step * 0.5;
  assert.ok(moverX - hunterX > sight, "mover must start outside sight");

  const mover = {
    id: "mover",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: moverX,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 999,
    target: null,
    pathPhase: "march",
  };
  const hunter = {
    id: "later-hunter",
    defId: "footman",
    side: "player",
    lane: 0,
    x: hunterX,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 999,
    target: null,
    pathPhase: "march",
  };
  g.units.push(mover, hunter);

  tick(g, 0.05);

  assert.ok(mover.x - hunter.x <= sight, "mover must enter sight");
  assert.equal(hunter.target?.id, mover.id);
});

test("melee in a lane-edge build pocket acquires an enemy on the road", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "player", "barracks", {
    col: 0,
    row: g.map.northRows - 2,
  });
  assert.equal(placed.ok, true);
  const b = placed.building;
  const laneY = g.map.laneYs[b.lane];
  const roadY = laneY - 4;
  assert.ok(Math.abs(b.y - roadY) <= effectiveSight(g.unitsById.footman));

  const attacker = {
    id: "exiting",
    defId: "footman",
    side: "player",
    lane: b.lane,
    x: b.x,
    y: b.y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "exit",
  };
  g.units.push(attacker);
  g.units.push({
    id: "on_road",
    defId: "footman",
    side: "ai",
    lane: b.lane,
    x: b.x,
    y: roadY,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });

  const target = pickTarget(g, attacker, g.unitsById.footman);
  assert.equal(target?.type, "unit");
  assert.equal(target?.id, "on_road");
});

test("with no units in sight, attacker damages and can destroy a same-lane building", () => {
  const g = fresh();
  const row = g.map.rows - 2;
  const placed = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row });
  assert.equal(placed.ok, true);
  const building = placed.building;
  building.hp = 40;
  building.maxHp = 40;

  g.units.push({
    id: "sieger",
    defId: "mortar",
    side: "player",
    lane: building.lane,
    x: building.x - 30,
    y: building.y,
    hp: 280,
    maxHp: 280,
    attackTimer: 0,
    target: null,
  });

  for (let i = 0; i < 80; i++) tick(g, 0.05);
  assert.equal(g.ai.buildings.length, 0);
});

test("attack spawns a projectile tracer", () => {
  const g = fresh();
  const x = midfieldX(g.map);
  const y = laneYAt(g.map, 0, x);
  g.units.push({
    id: "a",
    defId: "sniper",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
  });
  g.units.push({
    id: "b",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: x + effectiveRange(g.unitsById.sniper, g.map.width) * 0.98,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
  });
  tick(g, 0.05);
  assert.ok(g.projectiles.length >= 1);
  assert.ok(g.projectiles[0].payload, "ranged shot carries damage payload");
  assert.equal(g.units.find((u) => u.id === "b").hp, 320);
});

test("ranged damage applies only when the projectile arrives", () => {
  const g = fresh();
  const x = midfieldX(g.map);
  const y = laneYAt(g.map, 0, x);
  const range = effectiveRange(g.unitsById.sniper);
  g.units.push({
    id: "a",
    defId: "sniper",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });
  g.units.push({
    id: "b",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: x + range * 0.98,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  tick(g, 0.05);
  assert.equal(g.units.find((u) => u.id === "b").hp, 320);
  for (let i = 0; i < 40 && g.projectiles.length; i++) {
    const b = g.units.find((u) => u.id === "b");
    if (b) {
      b.x = x + range * 0.98;
      b.y = y;
      b.attackTimer = 99;
    }
    tick(g, 0.05);
  }
  assert.ok(g.units.find((u) => u.id === "b").hp < 320);
});

test("unit locked on castle switches to nearby enemy unit", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const castle = g.map.aiCastle;
  g.units.push({
    id: "attacker",
    defId: "footman",
    side: "player",
    lane: 0,
    x: castle.x - 10,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: { type: "castle", side: "ai" },
    pathPhase: "march",
  });
  g.units.push({
    id: "foe",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: castle.x - 40,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });

  tick(g, 0.05);
  const attacker = g.units.find((u) => u.id === "attacker");
  assert.equal(attacker.target?.type, "unit");
  assert.equal(attacker.target?.id, "foe");
});

test("lane units acquire and attack watch towers instead of walking past", () => {
  const g = fresh();
  const row = 0;
  tryPlaceBuilding(g, "player", "watch_tower", { col: 3, row });
  const tower = g.player.buildings[0];
  assert.ok(tower);
  const lane = tower.lane;
  const y = g.map.laneYs[lane];

  g.units.push({
    id: "raider",
    defId: "footman",
    side: "ai",
    lane,
    // Already in scaled melee reach of the tower (map-scaled walks are slow).
    x: tower.x + 24,
    y: tower.y,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });

  const picked = pickTarget(g, g.units[0], g.unitsById.footman);
  assert.equal(picked?.type, "building");
  assert.equal(picked?.id, tower.id);

  const hpBefore = tower.hp;
  for (let i = 0; i < 80; i++) tick(g, 0.05);
  assert.ok(tower.hp < hpBefore, "tower should take damage from lane units");
});

test("upper-lane melee acquires a nearby tower despite its lane assignment", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "ai", "watch_tower", {
    col: g.map.frontCols,
    row: g.map.northRows - 2,
  });
  assert.equal(placed.ok, true);
  const tower = placed.building;
  tower.lane = 1;
  assert.equal(tower.lane, 1);

  const upperY = laneYAt(g.map, 0, tower.x) - 4;
  const dist = Math.hypot(0, tower.y - upperY);
  const sight = effectiveSight(g.unitsById.footman, g.map.width);
  assert.ok(dist <= sight, `fixture must be in sight (d=${dist}, sight=${sight})`);

  const raider = {
    id: "raider",
    defId: "footman",
    side: "player",
    lane: 0,
    x: tower.x,
    y: upperY,
    hp: 320,
    maxHp: 320,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  };
  g.units.push(raider);

  const picked = pickTarget(g, raider, g.unitsById.footman);
  assert.equal(picked?.type, "building");
  assert.equal(picked?.id, tower.id);

  const hpBefore = tower.hp;
  for (let i = 0; i < 100; i++) tick(g, 0.05);
  assert.ok(tower.hp < hpBefore, "melee must leave the upper lane and hit the off-lane tower");
});

test("upper-lane ranged acquires a nearby tower despite its lane assignment", () => {
  const g = fresh();
  const placed = tryPlaceBuilding(g, "ai", "watch_tower", {
    col: g.map.frontCols,
    row: g.map.northRows - 2,
  });
  assert.equal(placed.ok, true);
  const tower = placed.building;
  tower.lane = 1;
  assert.equal(tower.lane, 1);

  const upperY = laneYAt(g.map, 0, tower.x);
  const sniper = {
    id: "gunner",
    defId: "sniper",
    side: "player",
    lane: 0,
    x: tower.x,
    y: upperY,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  };
  g.units.push(sniper);

  const picked = pickTarget(g, sniper, g.unitsById.sniper);
  assert.equal(picked?.type, "building");
  assert.equal(picked?.id, tower.id);

  const hpBefore = tower.hp;
  for (let i = 0; i < 80; i++) tick(g, 0.05);
  assert.ok(tower.hp < hpBefore, "ranged must shoot the visible off-lane tower");
});

test("siege splash damages buildings near the impact even if the unit fled", () => {
  const g = fresh();
  const y = g.map.laneYs[0];
  const barracks = tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 }).building;
  assert.ok(barracks);
  const hpBefore = barracks.hp;

  // Shot aimed at a unit that already left — impact still lands on the building.
  g.projectiles.push({
    id: "shell",
    x: barracks.x - 10,
    y: barracks.y,
    sx: barracks.x - 80,
    sy: barracks.y,
    tx: barracks.x,
    ty: barracks.y,
    flightDist: 80,
    speed: 500,
    side: "player",
    life: 2,
    kind: "siege",
    radius: 8,
    payload: {
      stats: {
        damage: 50,
        attackType: "siege",
        canAttackAir: false,
        canAttackGround: true,
      },
      intended: { type: "unit", id: "gone" },
      splash: 60,
    },
  });

  for (let i = 0; i < 30; i++) tick(g, 0.05);
  assert.ok(barracks.hp < hpBefore, "splash must damage buildings at the impact point");
});

test("pierce misses if intended unit left the impact point", () => {
  const g = fresh();
  const x = midfieldX(g.map);
  const y = laneYAt(g.map, 0, x);
  const range = effectiveRange(g.unitsById.sniper);
  g.units.push({
    id: "a",
    defId: "sniper",
    side: "player",
    lane: 0,
    x,
    y,
    hp: 260,
    maxHp: 260,
    attackTimer: 0,
    target: null,
    pathPhase: "march",
  });
  g.units.push({
    id: "b",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: x + range * 0.98,
    y,
    hp: 320,
    maxHp: 320,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  tick(g, 0.05);
  assert.ok(g.projectiles.length >= 1);
  // Leave the frozen aim point, but stay far from both castles so defenders
  // do not open a second shot (map clamps would pull x=-1000 into the keep).
  const b = g.units.find((u) => u.id === "b");
  b.x = g.map.width * 0.5;
  b.y = g.map.height - 24;
  b.attackTimer = 999;
  const sniper = g.units.find((u) => u.id === "a");
  sniper.attackTimer = 999;
  for (let i = 0; i < 50 && g.projectiles.length; i++) tick(g, 0.05);
  assert.equal(g.units.find((u) => u.id === "b").hp, 320, "pierce should miss empty air");
});
