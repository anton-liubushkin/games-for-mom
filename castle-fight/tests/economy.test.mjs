import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createEconomy,
  canAfford,
  spend,
  tickIncome,
  grantBounty,
  applyProgressiveTax,
  rawIncomeForDefinition,
  lumberRefundForDefinition,
  grantLumberRefund,
  incomeClassFor,
} from "../js/engine/economy.js";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

test("spend rejects when either resource is short", () => {
  const shortGold = createEconomy({ gold: 50, lumber: 100 });
  assert.equal(canAfford(shortGold, { gold: 100, lumber: 40 }), false);
  assert.equal(spend(shortGold, { gold: 100, lumber: 40 }), false);
  assert.deepEqual(shortGold, { gold: 50, lumber: 100, incomeTimer: 0 });

  const shortLumber = createEconomy({ gold: 100, lumber: 10 });
  assert.equal(canAfford(shortLumber, { gold: 50, lumber: 40 }), false);
  assert.equal(spend(shortLumber, { gold: 50, lumber: 40 }), false);
  assert.deepEqual(shortLumber, { gold: 100, lumber: 10, incomeTimer: 0 });
});

test("spend deducts both resources and accepts zero-lumber costs", () => {
  const eco = createEconomy({ gold: 200, lumber: 80 });
  assert.equal(spend(eco, { gold: 100, lumber: 30 }), true);
  assert.equal(eco.gold, 100);
  assert.equal(eco.lumber, 50);

  assert.equal(spend(eco, { gold: 25 }), true);
  assert.deepEqual({ gold: eco.gold, lumber: eco.lumber }, { gold: 75, lumber: 50 });
});

test("CFDE income rates: 100g normal = 2, 100g tower = 0.8", () => {
  assert.equal(incomeClassFor({ role: "melee", spawnUnitId: "footman" }), "normal");
  assert.equal(
    rawIncomeForDefinition({ id: "barracks", role: "melee", gold: 100 }),
    2,
  );
  assert.equal(
    rawIncomeForDefinition({ id: "watch_tower", role: "tower", gold: 100 }),
    0.8,
  );
  assert.ok(
    Math.abs(
      rawIncomeForDefinition({
        id: "weapon_lab",
        role: "siege",
        spawnUnitId: "mortar",
        gold: 100,
      }) - 1.8,
    ) < 1e-9,
  );
  assert.ok(
    Math.abs(
      rawIncomeForDefinition({ id: "artillery", role: "siege", gold: 100 }) -
        0.9,
    ) < 1e-9,
  );
});

test("progressive tax matches CFDE normal brackets for 100 raw", () => {
  // 25@100% + 25@90% + 25@80% + 25@70% = 25+22.5+20+17.5 = 85
  assert.equal(applyProgressiveTax(100, 25), 85);
  // Moderate tax example from guide: 100 raw → 80
  assert.equal(applyProgressiveTax(100, 20), 80);
});

test("lumber refund: pure-gold full, siege 75%, lumber-cost none", () => {
  assert.equal(
    lumberRefundForDefinition({ role: "melee", gold: 100, lumber: 0 }),
    100,
  );
  assert.equal(
    lumberRefundForDefinition({
      role: "siege",
      spawnUnitId: "mortar",
      gold: 200,
      lumber: 0,
    }),
    150,
  );
  assert.equal(
    lumberRefundForDefinition({ role: "tower", gold: 150, lumber: 300 }),
    0,
  );
});

test("income tick pays taxed gold only — no passive lumber", () => {
  const eco = createEconomy({ gold: 0, lumber: 50 });
  const paid = tickIncome(eco, 10, human.economy.income, 2);
  assert.equal(paid, true);
  assert.equal(eco.gold, 2);
  assert.equal(eco.lumber, 50);
});

test("bounty adds gold", () => {
  const eco = createEconomy({ gold: 5 });
  grantBounty(eco, 12);
  assert.equal(eco.gold, 17);
});

test("placing barracks refunds lumber and raises income", () => {
  const game = createGame({ human, combatTable, castleDefense });
  assert.deepEqual(
    { gold: game.player.eco.gold, lumber: game.player.eco.lumber },
    { gold: 400, lumber: 300 },
  );

  const placed = tryPlaceBuilding(game, "player", "barracks", {
    col: 2,
    row: 0,
  });
  assert.equal(placed.ok, true);
  // 400 - 100 gold + 100 lumber refund
  assert.equal(game.player.eco.gold, 300);
  assert.equal(game.player.eco.lumber, 400);

  for (let step = 0; step < 200; step += 1) tick(game, 0.05);
  // One income tick at 10s: raw 2 → taxed 2
  assert.equal(game.player.eco.gold, 302);
});

test("duplicate barracks keep the same gold price (no CFDE surcharge)", () => {
  const game = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
  });
  const a = tryPlaceBuilding(game, "player", "barracks", { col: 2, row: 0 });
  const b = tryPlaceBuilding(game, "player", "barracks", { col: 3, row: 0 });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.equal(game.buildingsById.barracks.gold, 100);
  // Spent 200g, refunded 200 lumber from gold costs
  assert.equal(10_000 - game.player.eco.gold, 200);
});

test("grantLumberRefund is idempotent helper used by placement", () => {
  const eco = createEconomy({ gold: 0, lumber: 0 });
  assert.equal(grantLumberRefund(eco, { gold: 140, lumber: 0, role: "ranged" }), 140);
  assert.equal(eco.lumber, 140);
});
