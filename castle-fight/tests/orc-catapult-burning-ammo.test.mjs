import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human: orc,
    playerRace: orc,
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

test("Catapult carries Burning Ammo with CFDE-verified numbers", () => {
  const catapult = orc.units.find((u) => u.id === "o001");
  const burn = catapult.abilities.find((a) => a.id === "burning_ammo");
  assert.ok(burn, "Catapult must carry burning_ammo");
  assert.equal(burn.radius, 225);
  assert.equal(burn.dps, 48);
  assert.equal(burn.duration, 2.5);
});

test("Catapult's Burning Ammo leaves a ground-fire zone that burns a nearby unit outside the splash radius", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const primary = addUnit(state, "footman", "ai", 700, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });
  // Outside splash_damage's ~32px scaled radius but inside burning_ammo's ~45px zone.
  const bystander = addUnit(state, "footman", "ai", 740, y, {
    id: "bystander",
    hp: 100000,
    maxHp: 100000,
    statuses: { stun: 99 },
  });
  addUnit(state, "o001", "player", 500, y, {
    attackTimer: 0,
    target: { type: "unit", id: primary.id },
  });

  let impacted = false;
  for (let i = 0; i < 100 && !impacted; i += 1) {
    tick(state, 0.05);
    impacted = primary.hp < primary.maxHp;
  }
  assert.ok(impacted, "Catapult must land its attack on the primary target");
  // The bystander sits outside splash_damage's ~32px scaled radius, so any damage
  // it takes at the moment of impact (and after) must come from the Burning Ammo
  // ground-fire zone left behind, not from a direct splash hit.
  assert.ok(
    bystander.hp < bystander.maxHp,
    "bystander outside the splash radius must already be burning from the fire zone",
  );

  const hpAfterImpact = bystander.hp;
  for (let i = 0; i < 20; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(
    bystander.hp < hpAfterImpact,
    "bystander inside the burn zone must keep taking Burning Ammo damage over time",
  );
});

test("Burning Ammo does not damage air units (ground-only)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const primary = addUnit(state, "footman", "ai", 700, y, {
    id: "primary",
    hp: 100000,
    maxHp: 100000,
  });
  const flyer = addUnit(state, "gryphon_rider", "ai", 740, y, {
    id: "flyer",
    hp: 100000,
    maxHp: 100000,
  });
  addUnit(state, "o001", "player", 500, y, {
    attackTimer: 0,
    target: { type: "unit", id: primary.id },
  });

  for (let i = 0; i < 120; i += 1) {
    tick(state, 0.05);
  }

  assert.equal(flyer.hp, flyer.maxHp, "flying units must be immune to the ground burn zone");
});
