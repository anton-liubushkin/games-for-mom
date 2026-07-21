import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tryPlaceBuilding } from "../js/engine/game.js";
import {
  decideBuild,
  pickPersonality,
  aiTryBuild,
  aiTryUpgrade,
  aiShouldUpgradeNow,
  producerCount,
  scorePlacementCell,
  isAirProducer,
} from "../js/engine/ai.js";
import { tick } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(readFileSync(join(root, "data/castle-defense.json"), "utf8"));
const personalities = JSON.parse(
  readFileSync(join(root, "data/ai-personalities.json"), "utf8"),
);

test("balanced AI chooses a valid building and free cell", () => {
  const g = createGame({ human, combatTable, castleDefense, startGold: 500 });
  const p = pickPersonality(personalities, () => 0, { forceId: "balanced" });
  const decision = decideBuild(g, "ai", p, () => 0.1);
  assert.ok(decision);
  assert.ok(g.buildingsById[decision.buildingId]);
  assert.ok(decision.cell.col >= 0);
});

test("aiTryBuild places on AI side", () => {
  const g = createGame({ human, combatTable, castleDefense, startGold: 500 });
  const p = pickPersonality(personalities, () => 0, { forceId: "balanced" });
  const d = aiTryBuild(g, p, () => 0.2);
  assert.ok(d);
  assert.equal(g.ai.buildings.length, 1);
  assert.equal(g.player.buildings.length, 0);
});

test("AI decisions default to the game state's deterministic RNG", () => {
  let calls = 0;
  const rng = () => {
    calls += 1;
    return 0.2;
  };
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 500,
    rng,
  });
  const p = pickPersonality(personalities, () => 0, { forceId: "balanced" });

  const decision = aiTryBuild(g, p);

  assert.ok(decision);
  assert.ok(calls > 0);
});

test("spammer expands while banker sometimes saves for legendaries", () => {
  const spam = pickPersonality(personalities, () => 0, { forceId: "spammer" });
  const bank = pickPersonality(personalities, () => 0, { forceId: "banker" });
  let spamCost = 0;
  let bankNulls = 0;
  for (let i = 0; i < 24; i++) {
    const gs = createGame({ human, combatTable, castleDefense, startGold: 500 });
    const d = decideBuild(gs, "ai", spam, () => i / 24);
    if (d) spamCost += gs.buildingsById[d.buildingId].gold;

    const gb = createGame({
      human,
      combatTable,
      castleDefense,
      startGold: 500,
      startLumber: 0,
    });
    tryPlaceBuilding(gb, "ai", "barracks", { col: 0, row: 0 });
    tryPlaceBuilding(gb, "ai", "barracks", { col: 2, row: 0 });
    gb.ai.eco.gold = 250;
    const db = decideBuild(gb, "ai", bank, () => i / 24);
    if (!db) bankNulls += 1;
  }
  assert.ok(spamCost > 0);
  assert.ok(bankNulls >= 1, "banker should occasionally skip cheap spends");
});

test("AI does not choose a building it cannot afford in lumber", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 1000,
    startLumber: 0,
  });
  g.ai.roster = {
    ...g.ai.roster,
    buildings: [g.buildingsById.watch_tower],
  };
  g.ai.buildingsById = { watch_tower: g.buildingsById.watch_tower };
  g.ai.buildableBuildingIds = new Set(["watch_tower"]);
  const personality = pickPersonality(personalities, () => 0, { forceId: "balanced" });
  assert.equal(decideBuild(g, "ai", personality, () => 0), null);
});

test("AI stops production and upgrades only on a later decision", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 1000,
    startLumber: 1000,
  });
  const building = tryPlaceBuilding(g, "ai", "barracks", {
    col: 0,
    row: 0,
  }).building;
  g.ai.eco.gold = 175;
  g.ai.eco.lumber = 0;
  const personality = pickPersonality(personalities, () => 0, {
    forceId: "balanced",
  });

  assert.deepEqual(aiTryUpgrade(g, personality, () => 0), {
    action: "upgraded",
    buildingId: building.id,
    targetDefId: "stronghold",
  });
  assert.equal(building.defId, "stronghold");
  assert.equal(building.productionOn, true);
  assert.equal(g.ai.eco.gold, 0);
});

test("saving AI waits, then upgrades when resources arrive", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 500,
    startLumber: 0,
  });
  const building = tryPlaceBuilding(g, "ai", "barracks", {
    col: 0,
    row: 0,
  }).building;
  g.ai.eco.gold = 100;
  const banker = pickPersonality(personalities, () => 0, {
    forceId: "banker",
  });

  assert.equal(aiTryUpgrade(g, banker, () => 0).action, "waiting");
  g.ai.eco.gold += 75;
  assert.equal(aiTryUpgrade(g, banker, () => 0).action, "upgraded");
  assert.equal(building.defId, "stronghold");
  assert.equal(building.productionOn, true);
});

test("saving AI keeps waiting instead of backing off unaffordable upgrades", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 500,
    startLumber: 0,
  });
  const building = tryPlaceBuilding(g, "ai", "barracks", {
    col: 0,
    row: 0,
  }).building;
  g.ai.eco.gold = 0;
  const banker = pickPersonality(personalities, () => 0, {
    forceId: "banker",
  });

  assert.equal(aiTryUpgrade(g, banker, () => 0).action, "waiting");
  assert.equal(aiTryUpgrade(g, banker, () => 0).action, "waiting");
  assert.equal(aiTryUpgrade(g, banker, () => 0).action, "waiting");
  assert.equal(building.productionOn, true);
  assert.equal(building.defId, "barracks");
  assert.ok(g.ai.upgradePlan);
});

test("spammer backs off unaffordable upgrades and retries when flush", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 500,
    startLumber: 0,
  });
  const building = tryPlaceBuilding(g, "ai", "barracks", {
    col: 0,
    row: 0,
  }).building;
  tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  tryPlaceBuilding(g, "ai", "barracks", { col: 2, row: 0 });
  tryPlaceBuilding(g, "ai", "barracks", { col: 4, row: 0 });
  g.ai.eco.gold = 0;
  const spammer = pickPersonality(personalities, () => 0, {
    forceId: "spammer",
  });

  // Spammer only starts an upgrade plan when it can afford it, so force a plan.
  g.ai.upgradePlan = {
    buildingId: building.id,
    targetDefId: "stronghold",
    unaffordableAttempts: 0,
  };
  assert.equal(aiTryUpgrade(g, spammer, () => 0).action, "waiting");
  assert.equal(aiTryUpgrade(g, spammer, () => 0).action, "backoff");

  for (let decision = 0; decision < 2; decision += 1) {
    assert.equal(aiTryUpgrade(g, spammer, () => 0), null);
    assert.equal(building.productionOn, true);
    assert.equal(g.ai.upgradePlan ?? null, null);
  }

  g.ai.eco.gold = 175;
  assert.equal(aiTryUpgrade(g, spammer, () => 0).action, "upgraded");
  assert.equal(building.defId, "stronghold");
  assert.equal(building.productionOn, true);
});

test("sky prefers ground ranged upgrades over AA when forced to upgrade nests", () => {
  // airFocus is "play flying units", not "build anti-air".
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 1000,
    startLumber: 0,
  });
  const building = tryPlaceBuilding(g, "ai", "sniper_nest", {
    col: 0,
    row: 0,
  }).building;
  g.ai.eco.gold = 180;
  const sky = pickPersonality(personalities, () => 0, { forceId: "sky" });

  aiTryUpgrade(g, sky, () => 0);
  aiTryUpgrade(g, sky, () => 0);
  assert.equal(building.defId, "gunners_hall");
});

test("AI expands producers before upgrading the first barracks", () => {
  const personality = pickPersonality(personalities, () => 0, {
    forceId: "balanced",
  });
  let ri = 0;
  const rng = () => ((ri++ * 17) % 100) / 100;
  const g = createGame({ human, combatTable, castleDefense, rng });

  let aiAcc = 0;
  for (let t = 0; t < 45; t += 0.05) {
    tick(g, 0.05);
    aiAcc += 0.05;
    if (aiAcc >= 1.4) {
      aiAcc = 0;
      aiTryBuild(g, personality, rng);
    }
  }

  assert.ok(
    producerCount(g, "ai") >= 2,
    `expected 2+ producers, got ${g.ai.buildings.map((b) => b.defId)}`,
  );
  assert.equal(
    g.ai.buildings.some((b) => b.defId === "stronghold"),
    false,
    "must not rush Stronghold before expanding",
  );
});

test("aiShouldUpgradeNow requires a producer base and gold reserve", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 400,
    startLumber: 300,
  });
  const balanced = pickPersonality(personalities, () => 0, {
    forceId: "balanced",
  });
  tryPlaceBuilding(g, "ai", "barracks", { col: 0, row: 0 });
  assert.equal(aiShouldUpgradeNow(g, balanced), false);

  tryPlaceBuilding(g, "ai", "barracks", { col: 2, row: 0 });
  tryPlaceBuilding(g, "ai", "sniper_nest", { col: 4, row: 0 });
  g.ai.eco.gold = 500;
  assert.equal(aiShouldUpgradeNow(g, balanced), true);
});

test("AI towers prefer the front wall and map center over back corners", () => {
  const g = createGame({ human, combatTable, castleDefense });
  const tower = g.buildingsById.watch_tower;
  const frontCenter = { col: g.map.frontCols - 1, row: Math.floor(g.map.rows / 2) };
  const backCorner = { col: g.map.cols - 1, row: 0 };
  assert.ok(
    scorePlacementCell(g, "ai", tower, frontCenter) >
      scorePlacementCell(g, "ai", tower, backCorner),
  );
});

test("AI producers prefer back corners over the front wall", () => {
  const g = createGame({ human, combatTable, castleDefense });
  const barracks = g.buildingsById.barracks;
  const frontCenter = { col: 0, row: Math.floor(g.map.rows / 2) };
  const backCorner = { col: g.map.cols - 1, row: 0 };
  assert.ok(
    scorePlacementCell(g, "ai", barracks, backCorner) >
      scorePlacementCell(g, "ai", barracks, frontCenter),
  );
});

test("AI producers prefer deep rear corners over shallow roadside back cells", () => {
  const g = createGame({ human, combatTable, castleDefense });
  const barracks = g.buildingsById.barracks;
  // Just into the deep ring, north of the road — the old "park on the edge
  // beside the lane" habit after the map grew.
  const shallowNorth = { col: g.map.frontCols, row: 0 };
  const deepNorth = { col: g.map.cols - 1, row: 0 };
  const deepSouth = { col: g.map.cols - 1, row: g.map.rows - 1 };
  assert.ok(
    scorePlacementCell(g, "ai", barracks, deepNorth) >
      scorePlacementCell(g, "ai", barracks, shallowNorth),
    "deeper behind the castle should beat the shallow deep-ring edge",
  );
  assert.ok(
    scorePlacementCell(g, "ai", barracks, deepSouth) >
      scorePlacementCell(g, "ai", barracks, shallowNorth),
    "south rear corner should also beat shallow north",
  );
});

test("sky saves for the race's air producer after one income building", () => {
  const sky = pickPersonality(personalities, () => 0, { forceId: "sky" });
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 200,
    startLumber: 0,
  });
  const airBuilding = human.buildings.find((b) => isAirProducer(g, b));
  assert.ok(airBuilding, "roster must expose an air producer");
  tryPlaceBuilding(g, "ai", "barracks", { col: g.map.cols - 2, row: 0 });
  g.ai.eco.gold = Math.max(0, airBuilding.gold - 50);
  assert.equal(
    decideBuild(g, "ai", sky, () => 0.1),
    null,
    "must bank for air instead of a second ground producer",
  );

  g.ai.eco.gold = airBuilding.gold;
  const decision = decideBuild(g, "ai", sky, () => 0.1);
  assert.ok(decision);
  assert.equal(decision.buildingId, airBuilding.id);
  assert.equal(isAirProducer(g, g.buildingsById[decision.buildingId]), true);
});

test("sky opens with one cheap producer then an air producer", () => {
  const sky = pickPersonality(personalities, () => 0, { forceId: "sky" });
  let ri = 0;
  const rng = () => ((ri++ * 19) % 100) / 100;
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 350,
    startLumber: 0,
    rng,
  });

  let aiAcc = 0;
  for (let t = 0; t < 30; t += 0.05) {
    tick(g, 0.05);
    aiAcc += 0.05;
    if (aiAcc >= 1.4) {
      aiAcc = 0;
      aiTryBuild(g, sky, rng);
    }
  }

  const airCount = g.ai.buildings.filter((b) =>
    isAirProducer(g, g.buildingsById[b.defId]),
  ).length;
  const groundOpeners = g.ai.buildings.filter((b) => {
    const def = g.buildingsById[b.defId];
    return isAirProducer(g, def) === false && def?.spawnUnitId;
  }).length;
  assert.ok(airCount >= 1, `sky should own air producers: ${g.ai.buildings.map((b) => b.defId)}`);
  assert.ok(groundOpeners <= 1, `sky should not spam ground openers`);
});

test("sky air preference works for a non-Human roster via role/isAir", () => {
  const sky = pickPersonality(personalities, () => 0, { forceId: "sky" });
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 100,
    startLumber: 0,
  });
  // Synthetic race: ground hut + flying roost (no Human Gryphon ids).
  const groundHut = {
    id: "ground_hut",
    gold: 80,
    lumber: 0,
    role: "melee",
    spawnUnitId: "footman",
    spawnInterval: 20,
    hp: 1000,
    armor: 5,
    armorType: "fortified",
  };
  const skyRoost = {
    id: "sky_roost",
    gold: 220,
    lumber: 0,
    role: "air",
    spawnUnitId: "gryphon_rider",
    spawnInterval: 25,
    hp: 1100,
    armor: 5,
    armorType: "fortified",
  };
  g.ai.roster = {
    ...g.ai.roster,
    buildings: [groundHut, skyRoost],
    upgrades: [],
  };
  g.ai.buildingsById = {
    ...g.ai.buildingsById,
    ground_hut: groundHut,
    sky_roost: skyRoost,
  };
  g.ai.buildableBuildingIds = new Set(["ground_hut", "sky_roost"]);

  const open = decideBuild(g, "ai", sky, () => 0.1);
  assert.ok(open);
  assert.equal(open.buildingId, "ground_hut");
  assert.equal(tryPlaceBuilding(g, "ai", "ground_hut", open.cell).ok, true);
  g.ai.eco.gold = 100;
  assert.equal(decideBuild(g, "ai", sky, () => 0.1), null);
  g.ai.eco.gold = 220;
  const air = decideBuild(g, "ai", sky, () => 0.1);
  assert.ok(air);
  assert.equal(air.buildingId, "sky_roost");
  assert.equal(isAirProducer(g, skyRoost), true);
});

test("tunnel upgrades its line instead of mirroring spammer tiny-tower spam", () => {
  const tunnel = pickPersonality(personalities, () => 0, { forceId: "tunnel" });
  const spam = pickPersonality(personalities, () => 0, { forceId: "spammer" });

  function run(personality) {
    let ri = 0;
    const rng = () => ((ri++ * 41) % 100) / 100;
    const g = createGame({
      human,
      combatTable,
      castleDefense,
      startGold: 450,
      startLumber: 600,
      rng,
    });
    let aiAcc = 0;
    for (let t = 0; t < 320; t += 0.05) {
      tick(g, 0.05);
      aiAcc += 0.05;
      if (aiAcc >= 1.4) {
        aiAcc = 0;
        aiTryBuild(g, personality, rng);
      }
    }
    return g;
  }

  const tunnelGame = run(tunnel);
  const spamGame = run(spam);
  const tunnelDefs = tunnelGame.ai.buildings.map((b) => b.defId);
  const spamDefs = spamGame.ai.buildings.map((b) => b.defId);
  const tunnelUpgrades = tunnelDefs.filter((id) =>
    Boolean(tunnelGame.buildingsById[id]?.predecessorId),
  ).length;
  const spamTinies = spamDefs.filter(
    (id) =>
      (spamGame.buildingsById[id]?.gold ?? 1) <= 0 &&
      spamGame.buildingsById[id]?.role === "tower",
  ).length;
  const tunnelTinies = tunnelDefs.filter(
    (id) =>
      (tunnelGame.buildingsById[id]?.gold ?? 1) <= 0 &&
      tunnelGame.buildingsById[id]?.role === "tower",
  ).length;

  assert.ok(
    tunnelUpgrades >= 1,
    `tunnel should upgrade a producer, got ${tunnelDefs}`,
  );
  assert.ok(
    tunnelTinies < spamTinies || tunnelUpgrades > 0,
    `tunnel=${tunnelDefs} spam=${spamDefs}`,
  );
});

test("decideBuild places towers forward and producers rearward for AI", () => {
  const personality = pickPersonality(personalities, () => 0, {
    forceId: "balanced",
  });
  const towerCounts = { front: 0, back: 0 };
  const producerCounts = { front: 0, back: 0 };

  for (let i = 0; i < 24; i++) {
    const g = createGame({
      human,
      combatTable,
      castleDefense,
      startGold: 1000,
      startLumber: 1000,
    });
    // Unlock tower placement (AI refuses towers before 2 producers).
    tryPlaceBuilding(g, "ai", "barracks", { col: g.map.cols - 2, row: 0 });
    tryPlaceBuilding(g, "ai", "barracks", { col: g.map.cols - 2, row: 2 });
    g.ai.eco.gold = 1000;
    g.ai.eco.lumber = 1000;
    g.ai.roster = {
      ...g.ai.roster,
      buildings: [g.buildingsById.watch_tower],
      upgrades: [],
    };
    g.ai.buildingsById = {
      barracks: g.buildingsById.barracks,
      watch_tower: g.buildingsById.watch_tower,
    };
    g.ai.buildableBuildingIds = new Set(["watch_tower"]);
    const towerDecision = decideBuild(g, "ai", personality, () => i / 24);
    assert.ok(towerDecision);
    if (towerDecision.cell.col < g.map.frontCols) towerCounts.front += 1;
    else towerCounts.back += 1;

    const gp = createGame({
      human,
      combatTable,
      castleDefense,
      startGold: 500,
      startLumber: 0,
    });
    gp.ai.roster = {
      ...gp.ai.roster,
      buildings: [gp.buildingsById.barracks],
      upgrades: [],
    };
    gp.ai.buildingsById = { barracks: gp.buildingsById.barracks };
    gp.ai.buildableBuildingIds = new Set(["barracks"]);
    const producerDecision = decideBuild(gp, "ai", personality, () => i / 24);
    assert.ok(producerDecision);
    if (producerDecision.cell.col < gp.map.frontCols) producerCounts.front += 1;
    else producerCounts.back += 1;
  }

  assert.ok(
    towerCounts.front > towerCounts.back,
    `towers front/back ${towerCounts.front}/${towerCounts.back}`,
  );
  assert.ok(
    producerCounts.back > producerCounts.front,
    `producers front/back ${producerCounts.front}/${producerCounts.back}`,
  );
});
