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

test("Northern critical_strike data matches extract (whitewolf / Magnataur / polarbear)", () => {
  const wolf = northern.units.find((u) => u.id === "n017");
  const magnataur = northern.units.find((u) => u.id === "n016");
  const bear = northern.units.find((u) => u.id === "n018");
  assert.deepEqual(
    wolf.abilities.find((a) => a.id === "critical_strike"),
    {
      id: "critical_strike",
      name: "Critical Strike",
      type: "passive",
      target: "attack_target",
      recipient: "attack_target",
      radius: null,
      chance: 0.1,
      damageMultiplier: 1.5,
      rawDescription:
        "10% chance on each attack to hit for 1.5 times of the normal damage",
    },
  );
  assert.equal(
    magnataur.abilities.find((a) => a.id === "critical_strike")?.chance,
    0.15,
  );
  assert.equal(
    magnataur.abilities.find((a) => a.id === "critical_strike")
      ?.damageMultiplier,
    3,
  );
  assert.equal(
    bear.abilities.find((a) => a.id === "critical_strike")?.chance,
    0.1,
  );
  assert.equal(
    bear.abilities.find((a) => a.id === "critical_strike")?.damageMultiplier,
    2,
  );
});

test("Frost Wolf critical strike multiplies damage on proc (rng=0)", () => {
  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const wolf = addUnit(state, "n017", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 10000,
    maxHp: 10000,
  });
  wolf.target = { type: "unit", id: victim.id };

  tick(state, 0.05);

  const loss = victim.maxHp - victim.hp;
  assert.ok(loss > 0, "attack should land");
  // With 1.5x crit the hit must exceed a non-crit baseline (~29.5 after armor).
  assert.ok(loss > 35, `crit damage should exceed non-crit (~loss=${loss})`);
});

test("Polar Bear cleaving_attack damages a frontal neighbor", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  // Freeze bodies so soft separation does not shove the cleave victim out of the cone.
  const bear = addUnit(state, "n018", "player", 500, y, { moveSpeed: 0 });
  const primary = addUnit(state, "footman", "ai", 540, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  const nearby = addUnit(state, "footman", "ai", 570, y + 3, {
    id: "nearby",
    hp: 10000,
    maxHp: 10000,
    moveSpeed: 0,
  });
  bear.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary takes weapon damage");
  assert.ok(nearby.hp < nearby.maxHp, "frontal neighbor takes cleave");
  const cleave = northern.units
    .find((u) => u.id === "n018")
    .abilities.find((a) => a.id === "cleaving_attack");
  assert.equal(cleave.damageFraction, 0.27);
  assert.equal(cleave.radius, 200);
});

test("Magnataur cleaving_attack uses 40% / 250 range from extract A04D", () => {
  const magnataur = northern.units.find((u) => u.id === "n016");
  const cleave = magnataur.abilities.find((a) => a.id === "cleaving_attack");
  assert.equal(cleave.damageFraction, 0.4);
  assert.equal(cleave.radius, 250);
});
