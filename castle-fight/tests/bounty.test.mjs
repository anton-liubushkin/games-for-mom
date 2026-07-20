import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { CF_REFERENCE_MAP_WIDTH, WC3_TILE_WORLD_UNITS } from "../js/engine/game.js";
import { drawFx } from "../js/render.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);
const mapExtract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);

/** Expected kill gold: map override, else WC3 parent inheritance (nzom → 5). */
function expectedBountyGold(sourceId) {
  const fromMap = mapExtract.bountyById[sourceId];
  if (fromMap && Number.isFinite(Number(fromMap.gold))) {
    return Math.round(Number(fromMap.gold));
  }
  const obj = mapExtract.objectsById[sourceId];
  const parentId = obj?.parentId;
  const parent = parentId ? mapExtract.bountyById[parentId] : null;
  if (parent && Number.isFinite(Number(parent.gold))) {
    return Math.round(Number(parent.gold));
  }
  // WC3 UnitBalance defaults for parents absent from the map file.
  const wc3Parent = {
    nzom: 5,
    nsty: 5,
    nenc: 5,
    npfl: 9,
    ncg1: 0,
    edry: 39,
    nspb: 5,
    nitp: 7,
  };
  if (parentId && parentId in wc3Parent) return wc3Parent[parentId];
  return null;
}

test("CF reference map width matches extracted full tile grid", () => {
  const [tilesX] = mapExtract.map.fullTiles;
  assert.equal(tilesX, 133);
  assert.equal(WC3_TILE_WORLD_UNITS, 128);
  assert.equal(CF_REFERENCE_MAP_WIDTH, 133 * 128);
});

test("human roster bounties match CFDE w3u extract by sourceId", () => {
  for (const unit of human.units) {
    const fromMap = mapExtract.bountyById[unit.sourceId];
    assert.ok(fromMap, `missing map bounty for ${unit.id}`);
    assert.equal(unit.bounty, fromMap.gold, unit.id);
  }
  for (const building of [...human.buildings, ...human.upgrades]) {
    const fromMap = mapExtract.bountyById[building.sourceId];
    assert.ok(fromMap, `missing map bounty for ${building.id}`);
    assert.equal(building.bounty, fromMap.gold, building.id);
  }
});

test("undead roster bounties use map gold (not base) and WC3 parent fallback", () => {
  for (const unit of undead.units) {
    const expected = expectedBountyGold(unit.sourceId);
    assert.ok(expected != null, `missing bounty source for ${unit.id}`);
    assert.equal(unit.bounty, expected, unit.id);
  }
  for (const building of [...undead.buildings, ...undead.upgrades]) {
    const expected = expectedBountyGold(building.sourceId);
    assert.ok(expected != null, `missing bounty source for ${building.id}`);
    assert.equal(building.bounty, expected, building.id);
  }
});

test("basic undead zombie inherits WC3 parent bounty and pays on kill", () => {
  const zombieDef = undead.units.find((u) => u.id === "n00B");
  assert.ok(zombieDef, "zombie unit");
  assert.equal(zombieDef.bounty, 5, "nzom parent average bounty");

  const g = createGame({
    human,
    playerRace: human,
    aiRace: undead,
    combatTable,
    castleDefense,
    startGold: 0,
    startLumber: 0,
  });
  const y = g.map.laneYs[0];
  g.units.push({
    id: "killer",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 500,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: { type: "unit", id: "zombie" },
    pathPhase: "march",
  });
  g.units.push({
    id: "zombie",
    defId: "n00B",
    side: "ai",
    lane: 0,
    x: 520,
    y,
    hp: 1,
    maxHp: 265,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  const before = g.player.eco.gold;
  for (let i = 0; i < 40; i++) {
    tick(g, 0.05);
    if (!g.units.some((u) => u.id === "zombie")) break;
  }
  assert.equal(g.units.some((u) => u.id === "zombie"), false);
  assert.equal(g.player.eco.gold, before + 5);
  const bountyFx = g.fx.find((fx) => fx.type === "bounty");
  assert.ok(bountyFx, "expected floating +gold on zombie kill");
  assert.equal(bountyFx.amount, 5);
});

test("killing an enemy unit grants its CFDE bounty gold", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 0,
    startLumber: 0,
  });
  const y = g.map.laneYs[0];
  g.units.push({
    id: "killer",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 500,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: { type: "unit", id: "victim" },
    pathPhase: "march",
  });
  g.units.push({
    id: "victim",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 520,
    y,
    hp: 1,
    maxHp: 250,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  const before = g.player.eco.gold;
  const expected = human.units.find((u) => u.id === "footman").bounty;
  for (let i = 0; i < 40; i++) {
    tick(g, 0.05);
    if (!g.units.some((u) => u.id === "victim")) break;
  }
  assert.equal(g.units.some((u) => u.id === "victim"), false);
  assert.equal(g.player.eco.gold, before + expected);
  const bountyFx = g.fx.find((fx) => fx.type === "bounty");
  assert.ok(bountyFx, "expected floating bounty FX on unit kill");
  assert.equal(bountyFx.amount, expected);
  assert.equal(bountyFx.side, "player");
});

test("enemy kill of our unit grants AI gold but no floating bounty FX", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 0,
    startLumber: 0,
  });
  const y = g.map.laneYs[0];
  g.units.push({
    id: "killer",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 500,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: { type: "unit", id: "victim" },
    pathPhase: "march",
  });
  g.units.push({
    id: "victim",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 520,
    y,
    hp: 1,
    maxHp: 250,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  const beforeAi = g.ai.eco.gold;
  const expected = human.units.find((u) => u.id === "footman").bounty;
  for (let i = 0; i < 40; i++) {
    tick(g, 0.05);
    if (!g.units.some((u) => u.id === "victim")) break;
  }
  assert.equal(g.units.some((u) => u.id === "victim"), false);
  assert.equal(g.ai.eco.gold, beforeAi + expected);
  assert.equal(
    g.fx.some((fx) => fx.type === "bounty"),
    false,
    "floating +gold is only for player kills",
  );
});

test("splash kill grants bounty and floating +gold FX", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 0,
    startLumber: 0,
  });
  const y = g.map.laneYs[0];
  const mortar = human.units.find((u) => u.id === "mortar");
  assert.ok(mortar, "mortar unit required for splash bounty test");
  g.units.push({
    id: "gunner",
    defId: "mortar",
    side: "player",
    lane: 0,
    x: 400,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: { type: "unit", id: "primary" },
    pathPhase: "march",
  });
  g.units.push({
    id: "primary",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 520,
    y,
    hp: 1,
    maxHp: 250,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  g.units.push({
    id: "splash-victim",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: 535,
    y,
    hp: 1,
    maxHp: 250,
    attackTimer: 99,
    target: null,
    pathPhase: "march",
  });
  const before = g.player.eco.gold;
  const footBounty = human.units.find((u) => u.id === "footman").bounty;
  for (let i = 0; i < 80; i++) {
    tick(g, 0.05);
    if (
      !g.units.some((u) => u.id === "primary") &&
      !g.units.some((u) => u.id === "splash-victim")
    ) {
      break;
    }
  }
  assert.equal(g.units.some((u) => u.id === "primary"), false);
  assert.equal(g.units.some((u) => u.id === "splash-victim"), false);
  assert.equal(g.player.eco.gold, before + footBounty * 2);
  const bountyFx = g.fx.filter((fx) => fx.type === "bounty");
  assert.ok(bountyFx.length >= 2, "expected bounty FX for each splash kill");
});

test("destroying an enemy building grants its CFDE bounty gold", () => {
  const g = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
  });
  const placed = tryPlaceBuilding(g, "ai", "barracks", { col: 2, row: 0 });
  assert.equal(placed.ok, true);
  const building = placed.building;
  building.hp = 1;
  const y = building.y;
  g.units.push({
    id: "sieger",
    defId: "footman",
    side: "player",
    lane: building.lane,
    x: building.x - 30,
    y,
    hp: 5000,
    maxHp: 5000,
    attackTimer: 0,
    target: { type: "building", id: building.id, side: "ai" },
    pathPhase: "march",
  });
  const before = g.player.eco.gold;
  const expected = human.buildings.find((b) => b.id === "barracks").bounty;
  const bx = building.x;
  const by = building.y;
  for (let i = 0; i < 40; i++) {
    tick(g, 0.05);
    if (!g.ai.buildings.some((b) => b.id === building.id)) break;
  }
  assert.equal(g.ai.buildings.some((b) => b.id === building.id), false);
  assert.equal(g.player.eco.gold, before + expected);
  const bountyFx = g.fx.find((fx) => fx.type === "bounty");
  assert.ok(bountyFx, "expected floating bounty FX on building destroy");
  assert.equal(bountyFx.amount, expected);
  assert.ok(Math.abs(bountyFx.x - bx) < 1);
  assert.ok(Math.abs(bountyFx.y - by) < 24);
});

test("bounty FX draws a small +gold label", () => {
  const texts = [];
  const ctx = {
    beginPath() {},
    fillText(text, x, y) {
      texts.push({ text, x, y });
    },
    set fillStyle(_value) {},
    set font(_value) {},
    set textAlign(_value) {},
    set globalAlpha(_value) {},
  };
  drawFx(ctx, {
    type: "bounty",
    x: 100,
    y: 200,
    amount: 5,
    life: 0.6,
    maxLife: 0.8,
    side: "player",
  });
  assert.equal(texts.length, 1);
  assert.equal(texts[0].text, "+5");
  assert.equal(texts[0].x, 100);
});
