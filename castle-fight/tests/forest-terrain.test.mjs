import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMap,
  baseFrontX,
  laneYAt,
  isInsideBuildZone,
} from "../js/engine/map.js";
import {
  createGame,
  resolveUnitOutOfSolids,
  tick,
} from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const castleDefense = JSON.parse(readFileSync(join(root, "data/castle-defense.json"), "utf8"));

function freshGame() {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 50_000,
    rng: () => 0.5,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

test("midfield forests exist between roads and miss build zones", () => {
  const map = createMap();
  assert.ok((map.forests?.length ?? 0) > 3);
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  for (const f of map.forests) {
    assert.ok(f.x >= x0 - 0.5);
    assert.ok(f.x + f.w <= x1 + 0.5);
    const cx = f.x + f.w / 2;
    const topRoad = laneYAt(map, 0, cx) + map.laneHalf;
    const botRoad = laneYAt(map, 1, cx) - map.laneHalf;
    assert.ok(f.y >= topRoad - 1, "forest must start below north road");
    assert.ok(f.y + f.h <= botRoad + 1, "forest must end above south road");
    assert.equal(isInsideBuildZone(map, "player", cx, f.y + f.h / 2), false);
    assert.equal(isInsideBuildZone(map, "ai", cx, f.y + f.h / 2), false);
  }
});

test("ground unit is pushed out of midforest; air is not", () => {
  const state = freshGame();
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const midY = (laneYAt(map, 0, midX) + laneYAt(map, 1, midX)) / 2;
  const ground = {
    id: "g",
    defId: "footman",
    side: "player",
    lane: 0,
    x: midX,
    y: midY,
    hp: 100,
    maxHp: 100,
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(ground);
  resolveUnitOutOfSolids(state, ground);
  assert.ok(
    Math.abs(ground.y - midY) > 8 || Math.abs(ground.x - midX) > 8,
    "ground must leave forest interior",
  );

  const air = {
    id: "a",
    defId: "gryphon_rider",
    side: "player",
    lane: 0,
    x: midX,
    y: midY,
    hp: 100,
    maxHp: 100,
    ...createSkillRuntime(state.unitsById.gryphon_rider),
  };
  state.units.push(air);
  const ay = air.y;
  resolveUnitOutOfSolids(state, air);
  assert.equal(air.y, ay);
  assert.equal(air.x, midX);
});

test("ground march stays out of forest while advancing on its lane", () => {
  const state = freshGame();
  const map = state.map;
  const x0 = baseFrontX(map, "player");
  const unit = {
    id: "marcher",
    defId: "footman",
    side: "player",
    lane: 0,
    x: x0 + 20,
    y: laneYAt(map, 0, x0 + 20),
    hp: 320,
    maxHp: 320,
    attackTimer: 999,
    target: null,
    pathPhase: "march",
    ...createSkillRuntime(state.unitsById.footman),
  };
  state.units.push(unit);
  for (let i = 0; i < 200; i++) tick(state, 0.05);
  const u = state.units.find((candidate) => candidate.id === "marcher");
  assert.ok(u && u.hp > 0);
  assert.ok(u.x > x0 + 200, "must advance into midfield");
  const forestTop = laneYAt(map, 0, u.x) + map.laneHalf;
  const forestBot = laneYAt(map, 1, u.x) - map.laneHalf;
  assert.ok(
    u.y <= forestTop + 2 || u.y >= forestBot - 2,
    "must not sit inside forest strip",
  );
  assert.ok(
    Math.abs(u.y - laneYAt(map, 0, u.x)) <= map.laneHalf + 6,
    "must stay near curved lane 0",
  );
});

test("ai and player both lanes follow curves without entering midforest", () => {
  const forestInset = 12;
  const probe = createMap();
  const x0 = baseFrontX(probe, "player");
  const x1 = baseFrontX(probe, "ai");

  for (const side of ["player", "ai"]) {
    for (const lane of [0, 1]) {
      const state = freshGame();
      const map = state.map;
      const startX =
        side === "player" ? baseFrontX(map, "player") + 30 : baseFrontX(map, "ai") - 30;
      const unit = {
        // Stable ids — avoid laneSlotOffset hashes that bias hard into forest.
        id: `march_${side}_${lane}`,
        defId: "footman",
        side,
        lane,
        x: startX,
        y: laneYAt(map, lane, startX),
        hp: 320,
        maxHp: 320,
        attackTimer: 999,
        target: null,
        pathPhase: "march",
        ...createSkillRuntime(state.unitsById.footman),
      };
      state.units.push(unit);

      for (let i = 0; i < 160; i++) {
        tick(state, 0.05);
        const live = state.units.find((candidate) => candidate.id === unit.id);
        assert.ok(live, `${unit.id} must remain alive`);
        const top = laneYAt(map, 0, live.x) + map.laneHalf + forestInset;
        const bot = laneYAt(map, 1, live.x) - map.laneHalf - forestInset;
        const inMid = live.x > x0 + 8 && live.x < x1 - 8;
        if (inMid) {
          assert.ok(
            !(live.y > top && live.y < bot),
            `${unit.id} entered forest at t=${i} x=${live.x.toFixed(1)} y=${live.y.toFixed(1)} laneY=${laneYAt(map, lane, live.x).toFixed(1)}`,
          );
        }
      }

      const live = state.units.find((candidate) => candidate.id === unit.id);
      const advanced =
        side === "player" ? live.x > startX + 180 : live.x < startX - 180;
      assert.ok(advanced, `${unit.id} must advance along the lane`);
      assert.ok(
        Math.abs(live.y - laneYAt(map, lane, live.x)) <= map.laneHalf,
        `${unit.id} must stay inside its curved corridor`,
      );
    }
  }
});
