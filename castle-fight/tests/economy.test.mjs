import test from "node:test";
import assert from "node:assert/strict";
import {
  createEconomy,
  canAfford,
  spend,
  tickIncome,
  grantBounty,
  DEFAULT_INCOME,
} from "../js/engine/economy.js";

test("spend rejects when short on lumber", () => {
  const eco = createEconomy({ gold: 200, lumber: 10 });
  assert.equal(canAfford(eco, { gold: 100, lumber: 40 }), false);
  assert.equal(spend(eco, { gold: 100, lumber: 40 }), false);
  assert.equal(eco.gold, 200);
});

test("spend deducts both resources", () => {
  const eco = createEconomy({ gold: 200, lumber: 80 });
  assert.equal(spend(eco, { gold: 100, lumber: 40 }), true);
  assert.equal(eco.gold, 100);
  assert.equal(eco.lumber, 40);
});

test("income ticks and tax scales with buildings", () => {
  const eco = createEconomy({ gold: 0, lumber: 0 });
  const paid0 = tickIncome(eco, 0, 8, DEFAULT_INCOME);
  assert.equal(paid0, true);
  assert.equal(eco.gold, 28);
  assert.equal(eco.lumber, 12);

  const eco2 = createEconomy({ gold: 0, lumber: 0 });
  tickIncome(eco2, 10, 8, DEFAULT_INCOME);
  assert.equal(eco2.gold, 18);
});

test("bounty adds gold", () => {
  const eco = createEconomy({ gold: 5, lumber: 0 });
  grantBounty(eco, 12);
  assert.equal(eco.gold, 17);
});
