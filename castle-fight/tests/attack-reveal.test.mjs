import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMap,
  baseFrontX,
  cliffLevelAt,
} from "../js/engine/map.js";
import {
  createGame,
  fireAttackForTest,
  COMBAT_RANGE_SCALE,
  ATTACK_REVEAL_RADIUS_WU,
  ATTACK_REVEAL_DURATION,
  pushAttackReveal,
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

function fresh(rng = () => 0.5) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 50_000,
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

test("attack reveal constants use authored WC3 world units", () => {
  assert.equal(ATTACK_REVEAL_RADIUS_WU, 200);
  assert.equal(ATTACK_REVEAL_DURATION, 3);
  assert.equal(ATTACK_REVEAL_RADIUS_WU * COMBAT_RANGE_SCALE, 200);
});

test("idle enemy plateau stays fogged from midfield", () => {
  const state = fresh();
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = map.height / 2;
  addUnit(state, "footman", "player", midX, midY, { id: "scout" });
  const enemyPlateauX = x1 + 80;
  assert.equal(cliffLevelAt(map, enemyPlateauX, midY), 1);
  assert.equal(isWorldVisible(state, enemyPlateauX, midY, "player"), false);
});

test("attack from plateau opens reveal flash that ignores cliff occlusion", () => {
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
  const attacker = addUnit(state, "marksman", "ai", x1 + 40, midY, {
    id: "plateau-archer",
  });

  assert.equal(isWorldVisible(state, attacker.x, attacker.y, "player"), false);

  fireAttackForTest(state, attacker, { type: "unit", id: victim.id });

  const flash = state.revealAreas.find(
    (a) => a.side === "player" && a.sourceKey === `ai:${attacker.id}`,
  );
  assert.ok(flash, "victim side must get an attack reveal");
  assert.equal(flash.radius, ATTACK_REVEAL_RADIUS_WU * COMBAT_RANGE_SCALE);
  assert.ok(flash.remaining > 2.5 && flash.remaining <= 3);
  assert.equal(
    isWorldVisible(state, attacker.x, attacker.y, "player"),
    true,
    "flash must reveal attacker through the ledge",
  );
});

test("second shot from same attacker refreshes one flash", () => {
  const state = fresh(() => 0.99);
  const map = createMap();
  const x1 = baseFrontX(map, "ai");
  const midX = (baseFrontX(map, "player") + x1) / 2;
  const midY = map.laneYs[0];
  const victim = addUnit(state, "footman", "player", midX, midY, {
    id: "v",
    hp: 10_000,
    maxHp: 10_000,
  });
  const attacker = addUnit(state, "marksman", "ai", x1 + 40, midY, {
    id: "a",
  });

  pushAttackReveal(state, attacker, "ai", "player");
  state.revealAreas[0].remaining = 0.4;
  pushAttackReveal(state, attacker, "ai", "player");

  const flashes = state.revealAreas.filter(
    (a) => a.sourceKey === `ai:${attacker.id}`,
  );
  assert.equal(flashes.length, 1);
  assert.equal(flashes[0].remaining, ATTACK_REVEAL_DURATION);
});
