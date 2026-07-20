import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Zombie Rot continuously damages only enemies inside its cloud", () => {
  const state = createGame({
    human: undead,
    playerRace: undead,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  const y = state.map.laneYs[0];
  const zombie = addUnit(state, "n00B", "player", 500, y);
  const nearby = addUnit(state, "footman", "ai", 520, y, { id: "nearby" });
  const outside = addUnit(state, "footman", "ai", 900, y, { id: "outside" });

  tick(state, 0.05);

  assert.ok(zombie.hp > 0);
  assert.ok(nearby.hp < nearby.maxHp, "nearby enemy takes Rot damage");
  assert.equal(outside.hp, outside.maxHp, "enemy outside Rot radius is unharmed");
});

test("Infernal Immolation continuously damages enemies inside its fire aura", () => {
  const infernal = chaos.units.find((unit) =>
    unit.abilities.some((ability) => ability.id === "immolation"),
  );
  const state = createGame({
    human: chaos,
    playerRace: chaos,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  const y = state.map.laneYs[0];
  addUnit(state, infernal.id, "player", 500, y);
  const nearby = addUnit(state, "footman", "ai", 520, y, { id: "nearby" });

  tick(state, 0.05);

  assert.ok(nearby.hp < nearby.maxHp, "nearby enemy takes Immolation damage");
});
