import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createGame,
  effectiveUnitStats,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import {
  deriveManaRegen,
  parseAbilitiesFromTooltip,
} from "../scripts/fetch-races.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function freshUndead() {
  const state = createGame({
    human: undead,
    playerRace: undead,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng: () => 0.1,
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

test("parses necromancer Raise Dead cooldown and mana cost", () => {
  const tip =
    "|cff80FF00Raise Dead|r • Raises a skeleton|n|cff8080FFCooldown: |r45|n|cff8080FFMana cost: |r75";
  const [ability] = parseAbilitiesFromTooltip(tip);
  assert.equal(ability.type, "active");
  assert.equal(ability.cooldown, 45);
  assert.equal(ability.manaCost, 75);
  assert.equal(deriveManaRegen([ability], 150), 75 / (45 * 1.25));
});

test("necromancer Raise Dead spends mana and summons a skeleton from a corpse", () => {
  const state = freshUndead();
  const y = state.map.laneYs[0];
  const necro = addUnit(state, "u005", "player", 500, y);
  assert.equal(necro.mana, 150);
  assert.ok(necro.manaRegen > 0);

  // Create a corpse without going through death (direct).
  state.corpses.push({
    id: "corpse_test",
    x: 520,
    y,
    side: "ai",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(necro.mana, 150 - 75);
  assert.equal(necro.spellCds.raise_dead, 45);
  assert.equal(state.corpses.length, 0);
  const summoned = state.units.find((u) => u.id !== necro.id);
  assert.ok(summoned, "skeleton summoned");
  assert.equal(summoned.side, "player");
  assert.match(summoned.defId, /skeleton/);
});

test("Skull Pile Raise Dead uses a far corpse anywhere on the map", () => {
  const state = freshUndead();
  const placed = tryPlaceBuilding(state, "player", "h01P", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  const pile = placed.building;
  const y = state.map.laneYs[0];
  // Far from the base — must still be raisable (global building range).
  state.corpses.push({
    id: "far_corpse",
    x: state.map.width - 80,
    y,
    side: "ai",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(pile.spellCds.raise_dead, 12);
  assert.equal(state.corpses.length, 0);
  const skeleton = state.units.find((u) => /skeleton/.test(u.defId));
  assert.ok(skeleton, "skeleton raised from distant corpse");
  assert.equal(skeleton.side, "player");
});

test("Vampire kill spawns a Lesser Vampire and consumes the corpse", () => {
  const state = freshUndead();
  for (const id of Object.keys(state.player.unitsById)) {
    state.player.unitsById[id] = {
      ...state.player.unitsById[id],
      moveSpeed: 0,
    };
  }
  for (const id of Object.keys(state.ai.unitsById)) {
    state.ai.unitsById[id] = { ...state.ai.unitsById[id], moveSpeed: 0 };
  }
  const y = state.map.laneYs[0];
  const vampire = addUnit(state, "h01U", "player", 600, y, {
    attackTimer: 0,
    hp: 2000,
  });
  const victim = addUnit(state, "footman", "ai", 630, y, {
    hp: 20,
    maxHp: 20,
    attackTimer: 999,
  });
  vampire.target = { type: "unit", id: victim.id };

  tick(state, 0.05);

  assert.ok(
    !state.units.some((u) => u.id === victim.id),
    "victim removed after kill",
  );
  const lesser = state.units.find((u) => u.defId === "summon_lesser_vampire");
  assert.ok(lesser, "lesser vampire spawned on kill");
  assert.equal(lesser.side, "player");
  assert.equal(
    state.corpses.some((c) => c.unitTypeId === "footman"),
    false,
    "kill corpse consumed by raise",
  );
});

test("Lich King Raise Ultimate Dead summons 2 greater skeletons with bonus armor and damage", () => {
  const state = freshUndead();
  const y = state.map.laneYs[0];
  const lichKing = addUnit(state, "u00D", "player", 500, y);
  assert.equal(lichKing.mana, 400);

  for (let i = 0; i < 3; i += 1) {
    state.corpses.push({
      id: `corpse_${i}`,
      x: 520 + i * 10,
      y,
      side: "ai",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    });
  }

  tick(state, 0.05);

  assert.equal(lichKing.mana, 400 - 100);
  assert.equal(lichKing.spellCds.raise_ultimate_dead, 25);
  const raised = state.units.filter((u) => u.id !== lichKing.id);
  assert.equal(raised.length, 2);
  for (const skeleton of raised) {
    assert.match(skeleton.defId, /greater_skeleton|greater_skeletal/);
    const base = state.player.unitsById[skeleton.defId];
    const effective = effectiveUnitStats(state, skeleton);
    assert.equal(effective.armor, base.armor + 3);
    assert.ok(effective.damage >= base.damage + 12 - 1e-9);
  }
});

test("Mighty Necromancer Raise Greater Dead draws from the base and greater skeleton pool", () => {
  const state = freshUndead();
  const y = state.map.laneYs[0];
  const necro = addUnit(state, "u009", "player", 500, y);
  state.corpses.push({
    id: "corpse_greater",
    x: 520,
    y,
    side: "ai",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(necro.mana, 250 - 75);
  assert.equal(necro.spellCds.raise_greater_dead, 30);
  const summoned = state.units.find((u) => u.id !== necro.id);
  assert.ok(summoned, "skeleton summoned");
  assert.match(summoned.defId, /skeleton|skeletal/);
});

test("ready necromancer claims a nearby corpse before Skull Pile", () => {
  const state = freshUndead();
  const placed = tryPlaceBuilding(state, "player", "h01P", { col: 0, row: 0 });
  assert.equal(placed.ok, true);
  const pile = placed.building;
  const y = state.map.laneYs[0];
  const necro = addUnit(state, "u005", "player", 700, y);
  state.corpses.push({
    id: "corpse_near_necro",
    x: 720,
    y,
    side: "ai",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(necro.spellCds.raise_dead, 45, "necromancer should raise");
  assert.equal(
    pile.spellCds.raise_dead ?? 0,
    0,
    "Skull Pile should leave contested nearby corpses to the necromancer",
  );
  assert.equal(state.corpses.length, 0);
});
