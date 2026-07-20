import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE, createGame, tick } from "../js/engine/game.js";
import { damageAfterArmor } from "../js/engine/combat.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mech = JSON.parse(readFileSync(join(root, "data/mech.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function aoeRadius(raw) {
  return (raw / 2) * COMBAT_RANGE_SCALE;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: mech,
    playerRace: mech,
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

test("Lunatic Goblin (Mech sapper) has zero attack damage and a wired Suicide ability", () => {
  const goblin = mech.units.find((u) => u.id === "n01V");
  assert.equal(goblin.name, "Lunatic Goblin");
  assert.equal(goblin.damage, 0);
  const suicide = goblin.abilities.find((a) => a.id === "suicide");
  assert.ok(suicide, "Lunatic Goblin must carry a suicide ability");
  assert.equal(suicide.radius, 150);
  assert.equal(suicide.damage, 275);
  assert.equal(suicide.secondaryRadius, 300);
  assert.equal(suicide.secondaryDamage, 125);
  const detonate = goblin.abilities.find((a) => a.id === "detonate");
  assert.ok(detonate, "Lunatic Goblin must carry a detonate-on-death ability");
  assert.equal(detonate.radius, 280);
  assert.equal(detonate.damage, 150);
});

test("Lunatic Goblin self-destructs on contact instead of standing still with 0 damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const goblin = addUnit(state, "n01V", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.equal(goblin.hp, 0, "goblin must die when it detonates");
  assert.ok(
    victim.hp < victim.maxHp,
    "nearby enemy must take Suicide explosion damage",
  );
});

test("Suicide deals exclusive-band damage (inner radius wins over outer) and stacks with Detonate", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const goblin = addUnit(state, "n01V", "player", 500, y);
  // Inner band (<=150 raw / 30 scaled px): full 275 Suicide damage + Detonate falloff.
  const inner = addUnit(state, "footman", "ai", 500 + aoeRadius(150) - 5, y, {
    hp: 100000,
    maxHp: 100000,
    id: "inner",
  });
  // Outer band (>150, <=300 raw): reduced 125 Suicide damage only (out of Detonate's 280 range too, so no stacking here).
  const outer = addUnit(state, "footman", "ai", 500 + aoeRadius(280) + 2, y, {
    hp: 100000,
    maxHp: 100000,
    id: "outer",
  });

  tick(state, 0.05);

  assert.equal(goblin.hp, 0);
  const innerDamage = inner.maxHp - inner.hp;
  const outerDamage = outer.maxHp - outer.hp;
  const innerSuicideOnly = damageAfterArmor(
    275,
    "spells",
    state.ai.unitsById.footman.armorType,
    combatTable,
    state.ai.unitsById.footman.armor,
  );
  assert.ok(
    innerDamage > innerSuicideOnly,
    `inner target should take mitigated Suicide plus Detonate falloff, got ${innerDamage}`,
  );
  assert.ok(
    outerDamage > 0 && outerDamage < innerDamage,
    `outer target should take only reduced Suicide damage, got ${outerDamage}`,
  );
});

test("Suicide does not grant enemy bounty (self-inflicted death, not a kill)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "n01V", "player", 500, y);
  addUnit(state, "footman", "ai", 520, y, { hp: 10000, maxHp: 10000 });
  const goldBefore = state.ai.eco.gold;

  tick(state, 0.05);

  assert.equal(state.ai.eco.gold, goldBefore);
});

test("Detonate fires on death from ordinary combat damage, not just Suicide", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // Goblin Rocketeer (n02M, mech) carries a plain Detonate (no Suicide) — kill it in melee.
  const rocketeer = addUnit(state, "n02M", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, {
    id: "killer",
    attackTimer: 0,
  });
  const bystander = addUnit(state, "footman", "ai", 500 + aoeRadius(80), y, {
    id: "bystander",
    hp: 10000,
    maxHp: 10000,
  });
  killer.target = { type: "unit", id: rocketeer.id };

  tick(state, 0.05);

  assert.ok(rocketeer.hp <= 0);
  assert.ok(
    bystander.hp < bystander.maxHp,
    "a nearby unit must take Detonate falloff damage when the Rocketeer dies",
  );
});
