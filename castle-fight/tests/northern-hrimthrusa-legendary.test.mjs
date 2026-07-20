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

test("Angry Hrimthrusa carries Legendary Spell Resistance and Triple Shot (CFDE ground truth)", () => {
  const def = northern.units.find((u) => u.id === "n02I");
  const resistance = def.abilities.find((a) => a.id === "spell_resistance");
  assert.ok(resistance, "must carry a 70% spell resistance ability");
  assert.equal(resistance.spellDamageReduction, 0.7);
  const tripleShot = def.abilities.find((a) => a.id === "multi_shot");
  assert.ok(tripleShot, "must carry Triple Shot (multi_shot, maxTargets 3)");
  assert.equal(tripleShot.maxTargets, 3);
});

test("Angry Hrimthrusa's Triple Shot hits up to 3 distinct enemies in one attack", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const attacker = addUnit(state, "n02I", "player", 500, y);
  const v1 = addUnit(state, "footman", "ai", 540, y, { id: "v1", hp: 10000, maxHp: 10000 });
  const v2 = addUnit(state, "footman", "ai", 560, y, { id: "v2", hp: 10000, maxHp: 10000 });
  const v3 = addUnit(state, "footman", "ai", 580, y, { id: "v3", hp: 10000, maxHp: 10000 });
  const v4 = addUnit(state, "footman", "ai", 900, y, { id: "v4", hp: 10000, maxHp: 10000 });
  attacker.target = { type: "unit", id: v1.id };

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  assert.ok(v1.hp < v1.maxHp, "primary target should be hit");
  assert.ok(v2.hp < v2.maxHp, "second nearby target should also be hit");
  assert.ok(v3.hp < v3.maxHp, "third nearby target should also be hit");
  assert.equal(v4.hp, v4.maxHp, "a fourth, farther unit should not be hit (max 3 targets)");
});

test("Legendary Spell Resistance cuts incoming spell damage by 70%", () => {
  // Mirror match so both Northern units (Ice Queen caster + Angry
  // Hrimthrusa victim) are available on both sides' unitsById.
  function mirrorFresh() {
    const state = createGame({
      human: northern,
      playerRace: northern,
      aiRace: northern,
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

  const state = mirrorFresh();
  const y = state.map.laneYs[0];
  const victim = addUnit(state, "n02I", "player", 500, y, { hp: 100000, maxHp: 100000 });
  const hpBefore = victim.hp;
  addUnit(state, "n014", "ai", 520, y, { id: "caster", mana: 1000, maxMana: 1000 });

  for (let i = 0; i < 20; i += 1) tick(state, 0.1);

  const damageTaken = hpBefore - victim.hp;
  assert.ok(damageTaken > 0, "victim should take some damage from Ice Queen's Frost Nova");

  const baseline = mirrorFresh();
  const baselineVictim = addUnit(baseline, "n011", "player", 500, y, {
    hp: 100000,
    maxHp: 100000,
  });
  addUnit(baseline, "n014", "ai", 520, y, { id: "caster", mana: 1000, maxMana: 1000 });
  for (let i = 0; i < 20; i += 1) tick(baseline, 0.1);
  const baselineDamage = baselineVictim.maxHp - baselineVictim.hp;

  assert.ok(
    damageTaken < baselineDamage,
    `Angry Hrimthrusa (${damageTaken}) should take noticeably less spell damage than plain Hrimthrusa (${baselineDamage})`,
  );
});
