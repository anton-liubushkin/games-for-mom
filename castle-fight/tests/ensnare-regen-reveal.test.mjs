import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, effectiveUnitStats, tick } from "../js/engine/game.js";
import { canAttackTarget } from "../js/engine/combat.js";
import {
  createSkillRuntime,
  passiveHealthRegenPerSecond,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const elemental = JSON.parse(
  readFileSync(join(root, "data/elemental.json"), "utf8"),
);
const pandaren = JSON.parse(
  readFileSync(join(root, "data/pandaren_empire.json"), "utf8"),
);
const nature = JSON.parse(readFileSync(join(root, "data/nature.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace, rng = () => 0.99) {
  const state = createGame({
    human: playerRace,
    playerRace,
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
  assert.ok(definition, `missing unit ${defId}`);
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
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  state.unitIndex = null;
  state.effectiveStatsCache?.clear();
  return unit;
}

function addBuilding(state, defId, side, x, y) {
  const definition = state[side].buildingsById[defId];
  assert.ok(definition, `missing building ${defId}`);
  const building = {
    id: `${side}_${defId}_${state[side].buildings.length}`,
    defId,
    side,
    lane: 0,
    cell: { col: 0, row: 0 },
    x,
    y,
    hp: definition.hp ?? definition.tower?.hp ?? 1000,
    maxHp: definition.hp ?? definition.tower?.hp ?? 1000,
    attackTimer: 0,
    ...createSkillRuntime(definition),
  };
  state[side].buildings.push(building);
  return building;
}

test("passiveHealthRegenPerSecond reads always-on regen, skips Hibernation", () => {
  const trapper = orc.units.find((u) => u.id === "n02G");
  assert.equal(passiveHealthRegenPerSecond(trapper), 5);
  const visioneer = nature.units.find((u) => u.id === "e00G");
  assert.equal(passiveHealthRegenPerSecond(visioneer), 5);
  const bear = nature.units.find((u) => u.id === "n02B");
  assert.equal(
    passiveHealthRegenPerSecond(bear),
    0,
    "Hibernation must not grant always-on regen",
  );
});

test("Forest Troll Trapper regenerates 5 hp/sec from troll_regeneration", () => {
  const state = fresh(orc);
  const trapper = addUnit(state, "n02G", "player", 200, 200, {
    hp: 1000,
    maxHp: 1600,
  });
  tick(state, 1);
  assert.ok(trapper.hp > 1000, `expected regen, hp=${trapper.hp}`);
  assert.ok(trapper.hp <= 1005.1, `regen should be ~5/s, hp=${trapper.hp}`);
});

test("Mass Ensnare grounds air units (duration 16, max 5) for melee targeting", () => {
  const state = fresh(orc, () => 0.01);
  const y = state.map.laneYs[0];
  const trapper = addUnit(state, "n02G", "player", 400, y);
  trapper.spellCds.mass_ensnare = 0;

  const airTargets = [];
  for (let i = 0; i < 6; i += 1) {
    airTargets.push(
      addUnit(state, "gryphon_rider", "ai", 420 + i * 10, y, {
        id: `air_${i}`,
        hp: 400,
        maxHp: 400,
      }),
    );
  }

  for (let i = 0; i < 60 && !airTargets.some((u) => u.statuses?.grounded); i += 1) {
    tick(state, 0.25);
  }

  const grounded = airTargets.filter(
    (u) => (Number(u.statuses?.grounded?.remaining) || 0) > 0,
  );
  assert.ok(grounded.length >= 1, "at least one flyer must be ensnared");
  assert.ok(grounded.length <= 5, `mass ensnare caps at 5, got ${grounded.length}`);
  assert.ok(
    grounded[0].statuses.grounded.remaining > 15,
    `duration should be ~16s, got ${grounded[0].statuses.grounded.remaining}`,
  );

  const groundedStats = effectiveUnitStats(state, grounded[0]);
  assert.equal(groundedStats.moveSpeed, 0, "ensnare immobilizes");
  assert.equal(groundedStats.isAir, true, "definition stays air");

  // Melee grunt cannot attack air — but canAttackTarget with grounded isAir=false works.
  const gruntDef = orc.units.find((u) => u.id === "o002");
  assert.equal(gruntDef.canAttackAir, false);
  assert.equal(
    canAttackTarget(gruntDef, { isAir: true }),
    false,
    "melee cannot attack free flyers",
  );
  assert.equal(
    canAttackTarget(gruntDef, { isAir: false }),
    true,
    "melee can attack grounded (treated as ground)",
  );
});

test("Celestial Chi Tower reveal-on-hit pushes a 4s reveal area", () => {
  const state = fresh(pandaren, () => 0.5);
  const y = state.map.laneYs[0];
  const tower = addBuilding(state, "h07V", "player", 100, y);
  tower.attackTimer = 0;
  // Authored minRange is 1000 wu; place the foe beyond that.
  addUnit(state, "footman", "ai", 1200, y, {
    hp: 20000,
    maxHp: 20000,
  });

  // Attack-fog flash (3s, victim side) may appear on fire; wait for the
  // authored on-hit reveal (~4s, tower side) after the projectile lands.
  const isAbilityReveal = (entry) =>
    entry.side === "player" &&
    entry.sourceKey == null &&
    (Number(entry.remaining) || 0) > 3.5;
  for (let i = 0; i < 100 && !state.revealAreas.some(isAbilityReveal); i += 1) {
    tick(state, 0.1);
  }
  const area = state.revealAreas.find(isAbilityReveal);
  assert.ok(area, "tower hit must open a reveal area");
  assert.ok(area.remaining > 3.5, `reveal ~4s, got ${area.remaining}`);
  assert.ok(area.radius > 0, "reveal radius must be positive");
});

test("Lightning Attack data carries 50% buildingDamageReduction and damages buildings", () => {
  const ability = elemental.units
    .find((u) => u.id === "h03P")
    .abilities.find((a) => a.id === "lightning_attack");
  assert.equal(ability.firstTargetDamage, 50);
  assert.equal(ability.buildingDamageReduction, 0.5);

  const state = fresh(elemental, () => 0.99);
  const y = state.map.laneYs[0];
  const lightning = addUnit(state, "h03P", "player", 200, y, {
    attackTimer: 0,
  });
  const building = addBuilding(state, "barracks", "ai", 280, y);
  const before = building.hp;
  lightning.target = { type: "building", id: building.id, side: "ai" };

  for (let i = 0; i < 60 && building.hp >= before; i += 1) {
    tick(state, 0.05);
  }
  assert.ok(building.hp < before, "lightning unit must damage the enemy building");
});
