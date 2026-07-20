import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  scaledAuraRadius,
  tick,
} from "../js/engine/game.js";
import {
  calculateAuraBonuses,
  createSkillRuntime,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const corrupted = JSON.parse(
  readFileSync(join(root, "data/corrupted.json"), "utf8"),
);
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));
const nature = JSON.parse(readFileSync(join(root, "data/nature.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace, aiRace = human) {
  const state = createGame({
    human: playerRace,
    playerRace,
    aiRace,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng: () => 0.5,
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
    attackTimer: overrides.attackTimer ?? 999,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function addBuilding(state, defId, side, x, y) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: `${side}_${defId}_${state[side].buildings.length}`,
    defId,
    side,
    x,
    y,
    hp: definition.hp ?? definition.tower?.hp ?? 500,
    maxHp: definition.hp ?? definition.tower?.hp ?? 500,
    cell: { col: 0, row: 0 },
    lane: 0,
    spawnTimer: 999,
    ...createSkillRuntime(definition),
  };
  state[side].buildings.push(building);
  return building;
}

test("scaledAuraRadius uses tip/object aare as a true radius (not a diameter)", () => {
  // WC3/CFDE aura Area (aare) and tip "in N range" are radii.
  // Damage AoE footprints still use scaledAoeRadius (diameter → radius).
  assert.equal(scaledAuraRadius(900), 900 * COMBAT_RANGE_SCALE);
  assert.equal(scaledAuraRadius(400), 400 * COMBAT_RANGE_SCALE);
  assert.notEqual(scaledAuraRadius(900), (900 / 2) * COMBAT_RANGE_SCALE);
});

test("calculateAuraBonuses reaches tip range × COMBAT_RANGE_SCALE without halving", () => {
  const auraRadius = 400 * COMBAT_RANGE_SCALE;
  const paladin = {
    id: "paladin",
    defId: "paladin",
    side: "player",
    x: 0,
    y: 0,
    hp: 850,
  };
  const inside = {
    id: "inside",
    defId: "footman",
    side: "player",
    x: auraRadius - 1,
    y: 0,
    hp: 250,
  };
  const outside = {
    id: "outside",
    defId: "footman",
    side: "player",
    x: auraRadius + 1,
    y: 0,
    hp: 250,
  };
  const unitsById = Object.fromEntries(human.units.map((u) => [u.id, u]));
  const definitionFor = (entity) => unitsById[entity.defId];

  assert.equal(
    calculateAuraBonuses(inside, [paladin], definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    3,
  );
  assert.equal(
    calculateAuraBonuses(outside, [paladin], definitionFor, COMBAT_RANGE_SCALE)
      .armorBonus,
    0,
  );
});

test("Orc Armor Aura (+4) applies to allies inside tip 900 range after combat scale", () => {
  const state = fresh(orc);
  const y = state.map.laneYs[0];
  addUnit(state, "o006", "player", 500, y);
  // Past the old (halved) reach of 180px, still inside true 360px aura.
  const ally = addUnit(state, "o002", "player", 500 + 200, y);
  const base = state.player.unitsById.o002.armor;
  assert.equal(effectiveUnitStats(state, ally).armor, base + 4);
});

test("Corrupted Haste Aura (+18% AS) reaches tip 900 range after combat scale", () => {
  const state = fresh(corrupted);
  const y = state.map.laneYs[0];
  addUnit(state, "n01G", "player", 500, y);
  const ally = addUnit(state, "n019", "player", 500 + 200, y);
  assert.equal(effectiveUnitStats(state, ally).attackSpeedMultiplier, 1.18);
});

test("Undead Fear Aura (−15% damage) debuffs enemies and ignores allies", () => {
  const state = fresh(undead);
  const y = state.map.laneYs[0];
  addUnit(state, "u001", "player", 500, y);
  const enemy = addUnit(state, "footman", "ai", 520, y);
  const ally = addUnit(state, "n00B", "player", 520, y);
  const enemyBase = state.ai.unitsById.footman.damage;
  const allyBase = state.player.unitsById.n00B.damage;
  assert.equal(effectiveUnitStats(state, enemy).damage, enemyBase * 0.85);
  assert.equal(effectiveUnitStats(state, ally).damage, allyBase);
});

test("Chaos Quill Aura grants ally melee reflectFraction in combat", () => {
  const state = fresh(chaos);
  const y = state.map.laneYs[0];
  addUnit(state, "z000", "player", 500, y, { attackTimer: 999 });
  const ally = addUnit(state, "footman", "player", 520, y, {
    hp: 2000,
    maxHp: 2000,
    attackTimer: 999,
  });
  state.player.unitsById.footman = {
    ...human.units.find((unit) => unit.id === "footman"),
    moveSpeed: 0,
    abilities: [],
  };
  assert.equal(effectiveUnitStats(state, ally).reflectFraction, 0.35);

  const attacker = addUnit(state, "footman", "ai", 540, y, { attackTimer: 0 });
  attacker.target = { type: "unit", id: ally.id };
  const hpBefore = attacker.hp;
  tick(state, 0.05);
  assert.ok(attacker.hp < hpBefore, "reflected melee damage must hurt the attacker");
});

test("Nature's Aura stacks strongest-only regen and Turret Weaken Soul debuffs from buildings", () => {
  const natureState = fresh(nature);
  const y = natureState.map.laneYs[0];
  addUnit(natureState, "e00C", "player", 500, y);
  addUnit(natureState, "e00C", "player", 510, y);
  const ally = addUnit(natureState, "n029", "player", 520, y);
  assert.equal(
    effectiveUnitStats(natureState, ally).healthRegenPerSecond,
    15,
    "two Nature's Aura sources must not stack regen",
  );

  const undeadState = fresh(undead);
  const uy = undeadState.map.laneYs[0];
  addBuilding(undeadState, "h01O", "player", 500, uy);
  const enemy = addUnit(undeadState, "footman", "ai", 520, uy);
  const baseArmor = undeadState.ai.unitsById.footman.armor;
  assert.equal(effectiveUnitStats(undeadState, enemy).armor, baseArmor - 3);
});

test("Human Protection Aura recipient allied_units_in_area still buffs same-side units", () => {
  const state = fresh(human);
  const y = state.map.laneYs[0];
  addUnit(state, "holy_warrior", "player", 500, y);
  const ally = addUnit(state, "footman", "player", 520, y);
  const base = state.player.unitsById.footman.armor;
  assert.equal(effectiveUnitStats(state, ally).armor, base + 9);
});
