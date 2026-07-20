import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  tick,
  tryPlaceBuilding,
  tryUpgradeBuilding,
} from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addEnemy(state, id, tower, dx, dy = 0, defId = "footman") {
  const definition = state.unitsById[defId];
  const unit = {
    id,
    defId,
    side: "ai",
    lane: tower.lane,
    x: tower.x + dx,
    y: tower.y + dy,
    hp: 1000,
    maxHp: 1000,
    attackTimer: 999,
    target: null,
    mana: 0,
    maxMana: 0,
    manaRegen: 0,
    spellCds: {},
    statuses: { stun: 99 },
  };
  assert.ok(definition);
  state.units.push(unit);
  return unit;
}

function advanceProjectiles(state, ticks = 30) {
  for (let index = 0; index < ticks; index += 1) tick(state, 0.05);
}

test("Tiny tower per-projectile damage approximation is explicit and sourced", () => {
  const approximation = human.assumptions.tinyTowerProjectileDamage;
  assert.deepEqual(approximation, {
    value: 26.5,
    unit: "damage_per_projectile",
    formula: "53 average DPS * 0.5 second cooldown",
    sourceId: "h081",
    appliesToSourceIds: ["h081", "h082"],
    approx: true,
    reason:
      "The CFDE API omits raw damage for both Tiny towers and omits DPS for h082. Runtime reuses h081's documented 53 DPS and 0.5 second cooldown per projectile.",
  });

  for (const id of ["tiny_watch_tower", "tiny_multishot_tower"]) {
    const definition = human.upgrades.find((entry) => entry.id === id);
    assert.equal(definition.tower.damage, 26.5);
    assert.equal(
      definition.tower.damageApproximationId,
      "tinyTowerProjectileDamage",
    );
  }
});

test("Tiny Watch Tower fires nonzero projectile damage", () => {
  const state = fresh();
  const tower = tryPlaceBuilding(state, "player", "tiny_watch_tower", {
    col: 0,
    row: 0,
  }).building;
  const enemy = addEnemy(state, "base_target", tower, 330);
  tower.attackTimer = 0;

  tick(state, 0.05);

  advanceProjectiles(state);
  assert.ok(enemy.hp < 1000);
});

test("upgrading Tiny Watch Tower preserves a functional tower volley", () => {
  const state = fresh();
  const tower = tryPlaceBuilding(state, "player", "tiny_watch_tower", {
    col: 0,
    row: 0,
  }).building;

  assert.equal(
    tryUpgradeBuilding(
      state,
      "player",
      tower.id,
      "tiny_multishot_tower",
    ).ok,
    true,
  );
  tower.attackTimer = 0;
  const enemy = addEnemy(state, "upgrade_target", tower, 330);

  tick(state, 0.05);

  assert.equal(tower.defId, "tiny_multishot_tower");
  advanceProjectiles(state);
  assert.ok(enemy.hp < enemy.maxHp);
});

test("Tiny Multishot Tower fires at up to three distinct nearest targets", () => {
  const state = fresh();
  const tower = tryPlaceBuilding(state, "player", "tiny_watch_tower", {
    col: 0,
    row: 0,
  }).building;
  assert.equal(
    tryUpgradeBuilding(
      state,
      "player",
      tower.id,
      "tiny_multishot_tower",
    ).ok,
    true,
  );
  const targets = [
    addEnemy(state, "primary", tower, 320, -20),
    addEnemy(state, "extra_near", tower, 330, 0),
    addEnemy(state, "extra_second", tower, 340, 20),
    addEnemy(state, "too_far_for_volley", tower, 500, 0),
  ];
  tower.attackTimer = 0;

  tick(state, 0.05);

  advanceProjectiles(state);

  assert.ok(targets[0].hp < 1000);
  assert.ok(targets[1].hp < 1000);
  assert.ok(targets[2].hp < 1000);
  assert.equal(targets[3].hp, 1000);
});
