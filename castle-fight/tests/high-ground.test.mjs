import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMap,
  baseFrontX,
  cliffLevelAt,
  HIGH_GROUND_MISS_CHANCE,
} from "../js/engine/map.js";
import {
  createGame,
  fireAttackForTest,
  HIGH_GROUND_MISS_CHANCE as GAME_MISS,
  usesProjectile,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { isWorldVisible, collectVisionSources } from "../js/fog.js";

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

test("cliffLevelAt is 1 on both base strips and 0 in midfield", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  assert.equal(cliffLevelAt(map, x0 - 10, map.height / 2), 1);
  assert.equal(cliffLevelAt(map, x0, map.height / 2), 1);
  assert.equal(cliffLevelAt(map, x1, map.height / 2), 1);
  assert.equal(cliffLevelAt(map, x1 + 10, map.height / 2), 1);
  assert.equal(cliffLevelAt(map, (x0 + x1) / 2, map.height / 2), 0);
  assert.equal(HIGH_GROUND_MISS_CHANCE, 0.25);
  assert.equal(GAME_MISS, 0.25);
});

test("ranged attacks uphill miss at high-ground chance; downhill does not", () => {
  assert.ok(typeof fireAttackForTest === "function");
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = map.laneYs[0];

  // Force miss: rng always 0 → any chance > 0 misses.
  const state = fresh(() => 0);
  const archer = addUnit(state, "marksman", "player", midX, midY, {
    id: "uphill",
  });
  const onPlateau = addUnit(state, "footman", "ai", x1 + 40, midY, {
    id: "plateau",
    hp: 10_000,
    maxHp: 10_000,
  });
  assert.ok(usesProjectile(state.unitsById.marksman));
  const beforeProjectiles = state.projectiles?.length ?? 0;
  fireAttackForTest(state, archer, { type: "unit", id: onPlateau.id });
  assert.equal(
    state.projectiles?.length ?? 0,
    beforeProjectiles,
    "rng=0 must cliff-miss uphill ranged (no projectile)",
  );

  // Downhill: AI marksman on plateau shooting into mid — fires a shot.
  const state2 = fresh(() => 0);
  const aiArcher = addUnit(state2, "marksman", "ai", x1 + 40, midY, {
    id: "down",
  });
  const midVictim = addUnit(state2, "footman", "player", midX, midY, {
    id: "midv",
    hp: 10_000,
    maxHp: 10_000,
  });
  fireAttackForTest(state2, aiArcher, { type: "unit", id: midVictim.id });
  assert.ok(
    (state2.projectiles?.length ?? 0) > 0,
    "downhill ranged must not cliff-miss",
  );
});

test("melee uphill does not cliff-miss", () => {
  const state = fresh(() => 0);
  const map = state.map;
  const x1 = baseFrontX(map, "ai");
  const midX = (baseFrontX(map, "player") + x1) / 2;
  const foot = addUnit(state, "footman", "player", midX, map.laneYs[0], {
    id: "melee",
  });
  const foe = addUnit(state, "footman", "ai", x1 + 40, map.laneYs[0], {
    id: "foe",
    hp: 10_000,
    maxHp: 10_000,
  });
  assert.equal(usesProjectile(state.unitsById.footman), false);
  const hp = foe.hp;
  fireAttackForTest(state, foot, { type: "unit", id: foe.id });
  assert.ok(foe.hp < hp, "melee ignores high-ground miss");
});

test("ground vision from midfield cannot see enemy plateau; own plateau always visible", () => {
  const state = fresh();
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = map.height / 2;
  const scout = addUnit(state, "footman", "player", midX, midY, {
    id: "scout",
  });
  // Huge sight so radius alone would cover the AI plateau.
  scout.inlineDefinition = {
    ...state.unitsById.footman,
    sight: 9999,
  };

  const enemyPlateauX = x1 + 80;
  const enemyPlateauY = midY;
  assert.equal(cliffLevelAt(map, enemyPlateauX, enemyPlateauY), 1);
  assert.equal(
    isWorldVisible(state, enemyPlateauX, enemyPlateauY, "player"),
    false,
    "midfield scout must not see over enemy ledge",
  );

  // Own base strip always visible.
  assert.equal(isWorldVisible(state, x0 - 40, midY, "player"), true);

  // Unit standing on enemy plateau reveals that point.
  addUnit(state, "footman", "player", enemyPlateauX, enemyPlateauY, {
    id: "infiltrator",
  });
  assert.equal(
    isWorldVisible(state, enemyPlateauX, enemyPlateauY, "player"),
    true,
  );

  // Warm collectVisionSources so the helper stays wired.
  assert.ok(collectVisionSources(state, "player").length >= 2);
});
