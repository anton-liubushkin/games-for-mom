import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// Bind FoW → combat vision before game helpers run.
import "../js/fog.js";
import { baseFrontX, cliffLevelAt } from "../js/engine/map.js";
import {
  createGame,
  effectiveUnitStats,
  fireAttackForTest,
  pickTarget,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { isWorldVisible } from "../js/fog.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 50_000,
    startLumber: 50_000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId] ?? state.unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function placeAiTowerNearFront(state) {
  const map = state.map;
  const x1 = baseFrontX(map, "ai");
  const y = map.laneYs[0];
  const building = {
    id: "ai_tower_stub",
    defId: "watch_tower",
    side: "ai",
    x: x1 + 40,
    y,
    hp: 1200,
    maxHp: 1200,
    col: 0,
    row: 0,
  };
  state.ai.buildings.push(building);
  return building;
}

test("midfield ranged unit does not acquire fogged plateau tower", () => {
  const state = fresh();
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = map.laneYs[0];

  const tower = placeAiTowerNearFront(state);
  assert.equal(cliffLevelAt(map, tower.x, tower.y), 1);
  assert.equal(
    isWorldVisible(state, tower.x, tower.y, "player"),
    false,
    "plateau tower starts fogged from midfield",
  );

  const sniper = addUnit(state, "sniper", "player", midX, midY, {
    id: "shooter",
  });
  // Pull the shooter close enough that acquire range alone would hit the tower.
  sniper.x = x1 - 30;
  const stats = effectiveUnitStats(state, sniper);
  const target = pickTarget(state, sniper, stats);
  assert.ok(
    !(target?.type === "building" && target.id === tower.id),
    "must not lock a fogged tower",
  );
});

test("attack reveal flash lets midfield unit acquire the plateau shooter", () => {
  const state = fresh(() => 0.99);
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = map.laneYs[0];

  const victim = addUnit(state, "footman", "player", midX, midY, {
    id: "victim",
    hp: 10_000,
    maxHp: 10_000,
  });
  // Sniper can attack ground (Marksman is air-only).
  const plateauArcher = addUnit(state, "sniper", "ai", x1 + 40, midY, {
    id: "plateau-archer",
  });
  const reply = addUnit(state, "sniper", "player", midX, midY, {
    id: "reply",
  });
  reply.x = x1 - 40;

  assert.equal(isWorldVisible(state, plateauArcher.x, plateauArcher.y, "player"), false);
  assert.equal(
    pickTarget(state, reply, effectiveUnitStats(state, reply)),
    null,
  );

  fireAttackForTest(state, plateauArcher, { type: "unit", id: victim.id });

  assert.equal(
    isWorldVisible(state, plateauArcher.x, plateauArcher.y, "player"),
    true,
    "flash must reveal the attacker",
  );
  const target = pickTarget(state, reply, effectiveUnitStats(state, reply));
  assert.equal(target?.type, "unit");
  assert.equal(target?.id, plateauArcher.id);
});

test("siege approach acquires enemy castle without attack-reveal FoW", () => {
  const state = fresh();
  const depth = state.map.castleZoneDepth;
  const keep = state.map.playerCastle;
  const aimX = keep.x + keep.w / 2;
  const aimY = keep.y + keep.h / 2;

  // AI footman already inside the player base strip — keep itself is still fogged.
  const sieger = addUnit(state, "footman", "ai", depth - 40, state.map.laneYs[0], {
    id: "sieger",
  });
  assert.ok(sieger.x <= depth, "fixture must sit in enemy castle approach");
  assert.equal(
    isWorldVisible(state, aimX, aimY, "ai"),
    false,
    "keep must stay fogged without a staff flash",
  );

  const target = pickTarget(state, sieger, effectiveUnitStats(state, sieger));
  assert.equal(target?.type, "castle");
  assert.equal(target?.side, "player");
});

test("outside siege approach, fogged keep is not acquired", () => {
  const state = fresh();
  const depth = state.map.castleZoneDepth;
  const keep = state.map.playerCastle;
  const aimX = keep.x + keep.w / 2;
  const aimY = keep.y + keep.h / 2;

  const raider = addUnit(
    state,
    "footman",
    "ai",
    depth + 200,
    state.map.laneYs[0],
    { id: "midfield-raider" },
  );
  assert.ok(raider.x > depth, "fixture must sit outside approach");
  assert.equal(isWorldVisible(state, aimX, aimY, "ai"), false);

  const target = pickTarget(state, raider, effectiveUnitStats(state, raider));
  assert.ok(
    !(target?.type === "castle" && target.side === "player"),
    "must not lock a fogged keep from midfield",
  );
});
