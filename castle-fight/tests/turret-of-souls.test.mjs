import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, effectiveUnitStats, tick, tryPlaceBuilding } from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng) {
  const state = createGame({
    human: undead,
    playerRace: undead,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

test("Turret of Souls' Weaken Soul aura reduces nearby enemy armor by 3", () => {
  const state = fresh(() => 0.99);
  const turret = tryPlaceBuilding(state, "player", "h01O", {
    col: 0,
    row: 0,
  }).building;
  const baseArmor = state.ai.unitsById.footman.armor;
  const farVictim = {
    id: "far",
    defId: "footman",
    side: "ai",
    x: turret.x + 10000,
    y: turret.y,
    hp: 1000,
    maxHp: 1000,
  };
  const nearVictim = {
    id: "near",
    defId: "footman",
    side: "ai",
    x: turret.x + 20,
    y: turret.y,
    hp: 1000,
    maxHp: 1000,
  };
  state.units.push(farVictim, nearVictim);

  assert.equal(effectiveUnitStats(state, farVictim).armor, baseArmor);
  assert.equal(effectiveUnitStats(state, nearVictim).armor, baseArmor - 3);
});

test("Turret of Souls' Soul Steal executes an attacked unit on proc, without healing the tower", () => {
  // rng() < 0.05 makes the 5% Soul Steal chance succeed on the first check.
  const state = fresh(() => 0.01);
  const turret = tryPlaceBuilding(state, "player", "h01O", {
    col: 0,
    row: 0,
  }).building;
  turret.hp = 1000;
  const victim = {
    id: "victim",
    defId: "footman",
    side: "ai",
    x: turret.x + 20,
    y: turret.y,
    hp: 100000,
    maxHp: 100000,
  };
  state.units.push(victim);

  // A freshly-built tower starts on cooldown, then fires a travelling
  // projectile (range 800 > 120) — tick past both before checking the proc.
  for (let i = 0; i < 80 && state.units.some((u) => u.id === victim.id && u.hp > 0); i += 1) {
    tick(state, 0.05);
  }

  assert.ok(
    !state.units.some((u) => u.id === victim.id && u.hp > 0),
    "victim is executed by the tower's Soul Steal proc",
  );
  assert.equal(turret.hp, 1000, "Turret of Souls' Soul Steal does not heal the tower");
});
