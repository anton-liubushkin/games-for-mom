import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CF_REFERENCE_MAP_WIDTH,
  createGame,
  effectiveUnitStats,
  moveSpeedScale,
} from "../js/engine/game.js";
import { createMap } from "../js/engine/map.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

test("moveSpeedScale tracks map width vs CFDE full terrain width", () => {
  assert.equal(CF_REFERENCE_MAP_WIDTH, 133 * 128);
  assert.equal(moveSpeedScale(CF_REFERENCE_MAP_WIDTH), 1);
  const map = createMap();
  const scale = moveSpeedScale(map.width);
  assert.ok(scale > 0.05 && scale < 0.15, `scale=${scale}`);
  assert.ok(Math.abs(scale - map.width / CF_REFERENCE_MAP_WIDTH) < 1e-9);
});

test("effective move speed is scaled; API value stays on the definition", () => {
  const state = createGame({ human, combatTable, castleDefense });
  const unit = {
    id: "m1",
    defId: "footman",
    side: "player",
    lane: 0,
    x: 100,
    y: state.map.laneYs[0],
    hp: 250,
    maxHp: 250,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);
  const stats = effectiveUnitStats(state, unit);
  const scale = moveSpeedScale(state.map.width);
  assert.equal(state.unitsById.footman.moveSpeed, 270);
  assert.ok(Math.abs(stats.moveSpeed - 270 * scale) < 1e-6);
});
