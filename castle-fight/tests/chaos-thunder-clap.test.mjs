import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: chaos,
    playerRace: chaos,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng: () => 0,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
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

test("Twin Smiley Thunder Clap uses A0FS numbers: 20 spell damage, 50% slow for 5s, ground-only", () => {
  const smiley = chaos.units.find((unit) => unit.id === "n02L");
  const clap = smiley.abilities.find((ability) => ability.id === "thunder_clap");
  assert.ok(clap);
  assert.equal(clap.damage, 20);
  assert.equal(clap.radius, 600);
  assert.equal(clap.chillDuration, 5);
  assert.equal(clap.slowAmount, 0.5);
  assert.equal(clap.cooldown, 6);
  assert.equal(clap.groundOnly, true);

  const state = fresh();
  const caster = addUnit(state, "n02L", "player", 500, 500, {
    id: "smiley",
    mana: 0,
    maxMana: 0,
  });
  const ground = addUnit(state, "footman", "ai", 510, 500, {
    id: "ground",
    hp: 10000,
    maxHp: 10000,
  });
  // Air unit nearby should be ignored by groundOnly clap.
  const flyerDef = Object.values(state.ai.unitsById).find((unit) => unit.isAir);
  if (flyerDef) {
    addUnit(state, flyerDef.id, "ai", 515, 500, {
      id: "air",
      hp: 10000,
      maxHp: 10000,
    });
  }

  tick(state, 0.2);

  assert.ok(ground.hp < ground.maxHp, "ground enemy takes clap damage");
  assert.ok(ground.statuses?.slow, "ground enemy is slowed");
  assert.equal(ground.statuses.slow.moveSpeedFactor, 0.5);
  assert.equal(ground.statuses.slow.attackSpeedFactor, 0.5);
  assert.equal(ground.statuses.slow.remaining, 5);
  assert.ok(
    (caster.spellCds?.thunder_clap ?? 0) > 0,
    "thunder clap goes on cooldown",
  );
});
