import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.5) {
  const state = createGame({
    human: naga,
    playerRace: naga,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = overrides.inlineDefinition ?? state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    buildingId: null,
    mark: "?",
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: overrides.attackTimer ?? 0,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Winged Riptide Serpent carries a wired Riptide Attack bonus vs. air units", () => {
  const serpent = naga.units.find((u) => u.id === "n03U");
  const riptide = serpent.abilities.find((a) => a.id === "riptide_attack");
  assert.ok(riptide, "Winged Riptide Serpent must carry Riptide Attack");
  assert.equal(riptide.bonusVsAirFraction, 0.45);
});

test("Riptide Attack deals more damage to a flying victim than an identical grounded one", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const groundDef = { ...state.ai.unitsById.footman, isAir: false };
  const airDef = { ...state.ai.unitsById.footman, isAir: true };

  const groundSerpent = addUnit(state, "n03U", "player", 500, y, { id: "gs" });
  const groundVictim = addUnit(state, "footman", "ai", 520, y, {
    id: "gv",
    hp: 100000,
    maxHp: 100000,
    inlineDefinition: groundDef,
  });
  groundSerpent.target = { type: "unit", id: groundVictim.id };

  const airSerpent = addUnit(state, "n03U", "player", 1500, y, { id: "as" });
  const airVictim = addUnit(state, "footman", "ai", 1520, y, {
    id: "av",
    hp: 100000,
    maxHp: 100000,
    inlineDefinition: airDef,
  });
  airSerpent.target = { type: "unit", id: airVictim.id };

  // Riptide Attack's magic ranged hit travels as a projectile — advance
  // enough ticks for it to land rather than relying on a single instant tick.
  for (let i = 0; i < 20; i += 1) tick(state, 0.05);

  const groundDamage = groundVictim.maxHp - groundVictim.hp;
  const airDamage = airVictim.maxHp - airVictim.hp;
  assert.ok(groundDamage > 0, "sanity: serpent must land a hit on the ground victim");
  assert.ok(
    airDamage > groundDamage,
    `Riptide Attack should deal extra damage vs. air (ground=${groundDamage}, air=${airDamage})`,
  );
});
