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

function fresh() {
  const state = createGame({
    human: northern,
    playerRace: northern,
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
    mana: overrides.mana ?? definition.mana ?? 0,
    maxMana: overrides.maxMana ?? definition.mana ?? 0,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Ice Queen's Frost Nova centers its splash on the picked enemy target, not on herself", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // Frost Attack passive never procs here (chance-based), so we can isolate
  // Frost Nova's own damage/status without interference.
  state.rng = () => 1;
  const caster = addUnit(state, "n014", "player", 500, y, { mana: 320, maxMana: 320 });
  // The sole enemy within Frost Nova's cast range becomes its target; a
  // second enemy sits right next to that target (splash range) but far
  // outside Frost Nova's own AoE radius measured from the CASTER — only
  // reachable if the splash is centered on the target, not on the caster.
  const primary = addUnit(state, "footman", "ai", 620, y, { id: "primary", hp: 10000, maxHp: 10000 });
  const nearPrimary = addUnit(state, "footman", "ai", 640, y, { id: "nearPrimary", hp: 10000, maxHp: 10000 });
  primary.target = { type: "unit", id: caster.id };

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(primary.hp < primary.maxHp, "primary target takes the full nova damage");
  assert.ok(
    nearPrimary.hp < nearPrimary.maxHp,
    "an enemy near the primary target (but ~140 units from the caster, beyond the ~60-unit AoE) should take splash damage — proves the nova is centered on the target",
  );
});

test("Frost Nova applies a chill (slow), not a stun, to everyone it hits", () => {
  const state = fresh();
  state.rng = () => 1;
  const y = state.map.laneYs[0];
  const caster = addUnit(state, "n014", "player", 500, y, { mana: 320, maxMana: 320 });
  const primary = addUnit(state, "footman", "ai", 600, y, { id: "primary", hp: 10000, maxHp: 10000 });
  primary.target = { type: "unit", id: caster.id };

  for (let i = 0; i < 5; i += 1) tick(state, 0.1);

  assert.ok(primary.statuses?.slow, "target should be chilled (slow status)");
  assert.equal(primary.statuses?.stun ?? 0, 0, "Frost Nova must not stun (only chill)");
  assert.ok(primary.statuses.slow.remaining > 0);
  assert.equal(primary.statuses.slow.moveSpeedFactor, 0.5);
});
