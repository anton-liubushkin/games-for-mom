import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  tick,
  tryPlaceBuilding,
  effectiveRange,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

// Authored AoE footprints (Chamber, Prayer, Purify, Holy Power, splash rings,
// cleave) are diameters — halve the raw CF value before scaling to pixels.
function aoeRadius(raw) {
  return (raw / 2) * COMBAT_RANGE_SCALE;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    startGold: 100_000,
    startLumber: 100_000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state.unitsById[defId];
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

function assertAoeFx(state, type, expectedRadius, label) {
  const fx = state.fx.find((item) => item.type === type);
  assert.ok(fx, `${label}: missing FX type=${type}`);
  assert.ok(
    Math.abs(fx.maxR - expectedRadius) < 1e-6,
    `${label}: maxR=${fx.maxR} expected ${expectedRadius}`,
  );
  let grown = null;
  for (let i = 0; i < 12; i += 1) {
    tick(state, 0.05);
    grown = state.fx.find((item) => item.type === type);
    if (grown && grown.r >= expectedRadius * 0.85) break;
  }
  assert.ok(grown, `${label}: FX expired before expanding`);
  assert.ok(
    grown.r >= expectedRadius * 0.5,
    `${label}: drawn r=${grown.r} should approach ${expectedRadius}`,
  );
}

test("Chamber / Prayer / Purify / Holy Power emit AoE rings at scaled radius", () => {
  // Chamber
  {
    const state = fresh();
    const y = state.map.laneYs[0];
    addUnit(state, "warlock", "player", 500, y);
    addUnit(state, "footman", "ai", 530, y, { statuses: { stun: 99 } });
    tick(state, 0.05);
    assertAoeFx(state, "cast", aoeRadius(370), "Chamber");
  }

  // Prayer (needs a nearby resurrectable corpse to cast)
  {
    const state = fresh();
    const y = state.map.laneYs[0];
    addUnit(state, "holy_warrior", "player", 500, y);
    state.corpses.push({
      id: "c_prayer",
      x: 520,
      y,
      side: "player",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    });
    tick(state, 0.05);
    assertAoeFx(
      state,
      "cast",
      aoeRadius(400),
      "Prayer",
    );
  }

  // Purify
  {
    const state = fresh(() => 0);
    const y = state.map.laneYs[0];
    tryPlaceBuilding(state, "player", "vessel_of_purity", { col: 0, row: 0 });
    state.corpses.push({
      id: "c1",
      x: 500,
      y,
      side: "ai",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    });
    tick(state, 0.05);
    const purifyR = aoeRadius(300);
    assertAoeFx(state, "purify", purifyR, "Purify");
    const reveal = state.fx.find((fx) => fx.type === "reveal-area");
    assert.ok(reveal);
    assert.equal(reveal.maxR, purifyR);
  }

  // Holy Power (radius null → castRange 400)
  {
    const state = fresh();
    const horn = tryPlaceBuilding(state, "player", "gjallarhorn", {
      col: 0,
      row: 0,
    }).building;
    addUnit(state, "footman", "player", horn.x + 20, horn.y, {
      statuses: { stun: 99 },
    });
    tick(state, 0.05);
    assertAoeFx(
      state,
      "holy-power",
      aoeRadius(400),
      "Holy Power",
    );
  }
});

test("Mortar splash and Crusader cleave emit AoE rings at scaled radius", () => {
  // Mortar splash
  {
    const state = fresh();
    const y = state.map.laneYs[0];
    const mortar = addUnit(state, "mortar", "player", 600, y, {
      attackTimer: 0,
    });
    const range = effectiveRange(state.unitsById.mortar);
    const victim = addUnit(state, "footman", "ai", 600 + range * 0.5, y, {
      hp: 5000,
      maxHp: 5000,
      statuses: { stun: 99 },
    });
    mortar.target = { type: "unit", id: victim.id };
    tick(state, 0.05);
    assert.ok(state.projectiles.length >= 1);
    for (let i = 0; i < 80 && state.projectiles.length; i += 1) {
      tick(state, 0.05);
    }
    assertAoeFx(state, "splash", aoeRadius(220), "Mortar splash");
  }

  // Crusader frontal cleave — shaped cone FX (not splash rings)
  {
    const state = fresh();
    const y = state.map.laneYs[0];
    const crusader = addUnit(state, "crusader", "player", 600, y, {
      attackTimer: 0,
    });
    // Disable bash RNG procs for a clean hit.
    state.rng = () => 0.99;
    const primary = addUnit(state, "footman", "ai", 640, y, {
      hp: 5000,
      maxHp: 5000,
      statuses: { stun: 99 },
    });
    crusader.target = { type: "unit", id: primary.id };
    tick(state, 0.05);
    const shapeFx = state.fx.find(
      (item) => item.type === "shape" && item.kind === "cone",
    );
    assert.ok(shapeFx, "Cleave: missing FX type=shape kind=cone");
    assert.ok(
      Math.abs(shapeFx.range - aoeRadius(175)) < 1e-6,
      `Cleave: range=${shapeFx.range} expected ${aoeRadius(175)}`,
    );
  }
});
