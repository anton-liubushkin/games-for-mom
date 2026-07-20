import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: naga,
    playerRace: naga,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng: () => 0.5,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function attackBuilding(state, targetBuilding) {
  const attacker = {
    id: "attacker",
    defId: "footman",
    side: "ai",
    lane: 0,
    x: targetBuilding.x + 20,
    y: targetBuilding.y,
    hp: 2000,
    maxHp: 2000,
    attackTimer: 0,
    target: { type: "building", id: targetBuilding.id, side: "player" },
  };
  state.units.push(attacker);
  tick(state, 0.05);
  return targetBuilding;
}

test("Coral Statue's Restore Area grants nearby buildings +8 armor (does not stack)", () => {
  const baseline = fresh();
  const target1 = tryPlaceBuilding(baseline, "player", "h020", {
    col: 0,
    row: 0,
  }).building;
  const hpBefore1 = target1.hp;
  attackBuilding(baseline, target1);
  const baselineDamage = hpBefore1 - target1.hp;
  assert.ok(baselineDamage > 0, "attack deals damage without the aura");

  const buffed = fresh();
  const target2 = tryPlaceBuilding(buffed, "player", "h020", {
    col: 0,
    row: 0,
  }).building;
  tryPlaceBuilding(buffed, "player", "h00G", { col: 1, row: 0 });
  const hpBefore2 = target2.hp;
  attackBuilding(buffed, target2);
  const buffedDamage = hpBefore2 - target2.hp;

  assert.ok(
    buffedDamage < baselineDamage,
    `Coral Statue armor aura should reduce incoming damage (baseline ${baselineDamage}, buffed ${buffedDamage})`,
  );

  const twoStatues = fresh();
  const target3 = tryPlaceBuilding(twoStatues, "player", "h020", {
    col: 0,
    row: 0,
  }).building;
  tryPlaceBuilding(twoStatues, "player", "h00G", { col: 1, row: 0 });
  tryPlaceBuilding(twoStatues, "player", "h00G", { col: 0, row: 1 });
  const hpBefore3 = target3.hp;
  attackBuilding(twoStatues, target3);
  const twoStatueDamage = hpBefore3 - target3.hp;

  assert.equal(
    twoStatueDamage,
    buffedDamage,
    "armor aura does not stack from a second Coral Statue",
  );
});
