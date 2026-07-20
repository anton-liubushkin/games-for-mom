import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const northern = JSON.parse(readFileSync(join(root, "data/northern.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0) {
  const state = createGame({
    human: northern,
    playerRace: northern,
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

function addBuilding(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: overrides.id ?? `${side}_${defId}_b`,
    defId,
    side,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: definition.spawnInterval ?? 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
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

test("Onset of Winter data declares three orbs and chill fields from the tip", () => {
  const freezer = northern.buildings.find((building) => building.id === "h03O");
  const onset = freezer.abilities.find((ability) => ability.id === "onset_of_winter");
  assert.equal(onset.orbCount, 3);
  assert.equal(onset.damage, 60);
  assert.equal(onset.radius, 750);
  assert.equal(onset.slowAmount, 0.3);
  assert.equal(onset.chillDuration, 5);
  assert.equal(onset.ccDuration, 5);
});

test("World Freezer's Onset of Winter strikes multiple orbs, chills, stuns air, freezes ground", () => {
  let i = 0;
  const state = fresh(() => {
    i += 1;
    return (i % 10) / 10;
  });
  addBuilding(state, "h03O", "player", 500, 500, { mana: 38, maxMana: 38 });

  const groundA = addUnit(state, "footman", "ai", 900, 500, {
    id: "groundA",
    hp: 10000,
    maxHp: 10000,
  });
  const groundB = addUnit(state, "footman", "ai", 920, 500, {
    id: "groundB",
    hp: 10000,
    maxHp: 10000,
  });
  const groundC = addUnit(state, "footman", "ai", 940, 500, {
    id: "groundC",
    hp: 10000,
    maxHp: 10000,
  });

  // Prefer a real northern air unit if present; otherwise skip air assertion.
  const airDef = Object.values(state.ai.unitsById).find((unit) => unit.isAir)
    ?? Object.values(state.player.unitsById).find((unit) => unit.isAir);
  let air = null;
  if (airDef) {
    air = addUnit(state, airDef.id, "ai", 960, 500, {
      id: "air",
      hp: 10000,
      maxHp: 10000,
    });
  }

  tick(state, 0.1);

  const damaged = [groundA, groundB, groundC].filter((unit) => unit.hp < unit.maxHp);
  assert.ok(damaged.length >= 2, "at least two orb targets should take damage");

  const chilled = [groundA, groundB, groundC].some((unit) => unit.statuses?.slow);
  assert.ok(chilled, "nearby ground units should be chilled");

  const frozen = [groundA, groundB, groundC].some((unit) => unit.statuses?.frozen);
  assert.ok(frozen, "a random ground unit should be frozen");

  if (air) {
    assert.ok(
      (Number(air.statuses?.stun) || 0) > 0,
      "a random air unit should be stunned",
    );
  }
});
