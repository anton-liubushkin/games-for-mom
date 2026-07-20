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

test("Hrimthrusa carries a wired Frost Attack ability with explicit freeze fields", () => {
  const def = northern.units.find((u) => u.id === "n011");
  const frostAttack = def.abilities.find((a) => a.id === "frost_attack");
  assert.ok(frostAttack, "Hrimthrusa must carry frost_attack");
  assert.equal(frostAttack.chance, 0.05);
  assert.equal(frostAttack.freezeDuration, 7);
  assert.equal(frostAttack.freezeDps, 15);
});

test("Frost Attack roots and burns a ground victim on proc", () => {
  const state = fresh(() => 0); // rng=0 always procs chance-gated abilities
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "n011", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 500 + 100, y, {
    hp: 10000,
    maxHp: 10000,
  });
  attacker.target = { type: "unit", id: victim.id };

  // n011 is ranged (380 range); give the projectile time to travel and land.
  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(victim.statuses.stun > 0, "victim should be frozen (stunned) to the ground");
  assert.ok(victim.statuses.frozen, "victim should carry a frozen DoT status");
  assert.equal(victim.statuses.frozen.dps, 15);
  assert.ok(victim.hp < victim.maxHp, "victim should have taken the initial hit");

  const hpAfterHit = victim.hp;
  tick(state, 1);
  assert.ok(
    victim.hp < hpAfterHit,
    "frozen victim should keep taking Frost Attack DoT damage over time",
  );
});

test("Frost Attack does not affect air units", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "n011", "player", 500, y);
  const victim = addUnit(state, "gryphon_rider", "ai", 500 + 100, y, {
    hp: 10000,
    maxHp: 10000,
  });
  attacker.target = { type: "unit", id: victim.id };

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(victim.hp < victim.maxHp, "attack should still land and deal damage");
  assert.equal(victim.statuses.stun ?? 0, 0, "air units must not be frozen to the ground");
  assert.equal(victim.statuses.frozen, undefined);
});

test("Ice Queen's Frost Attack has the S-tier numbers (20%, 12.5s, 30 dps)", () => {
  const def = northern.units.find((u) => u.id === "n014");
  const frostAttack = def.abilities.find((a) => a.id === "frost_attack");
  assert.equal(frostAttack.chance, 0.2);
  assert.equal(frostAttack.freezeDuration, 12.5);
  assert.equal(frostAttack.freezeDps, 30);
});
