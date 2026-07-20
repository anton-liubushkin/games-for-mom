# Castle Fight WC3 Terrain Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a midfield impassable forest between curved WC3-like dirt roads, with procedural grass/trees and ground units that follow the curved lanes.

**Architecture:** Keep pocket/build layout on baseline `map.laneYs`. Add `laneYAt(map, lane, x)` with a sine bulge only between `baseFrontX`s. Build `map.forests` as a chain of vertical AABB segments following the curves; wire them into `groundSolidsFor`. Replace flat terrain fills in `render.js` with procedural grass, curved dirt roads, forest canopies, and Grab Tree doodads.

**Tech Stack:** Vanilla JS (ES modules), Canvas 2D, `node:test`.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-20-castle-fight-wc3-terrain-design.md`
- No WC3 tile/doo asset imports — canvas procedural only
- Forest only between roads in midfield (not north of lane 0 / south of lane 1, not inside build zones)
- No single tall min/max forest AABB (would overlap roads near bases when lanes bulge apart)
- Grab Tree `map.trees` stay separate pickups on roads (not forest solids)
- Air / projectiles ignore forest
- Commits only when the user asks (skip plan “Commit” steps unless requested)
- Comments, commits, and PRs in English; user-facing chat in Russian

## File structure

| File | Role |
| --- | --- |
| `castle-fight/js/engine/map.js` | `laneYAt`, bulge, `buildMidfieldForests`, curved `buildLaneTrees`, `isOnLaneCorridor(map, y, x)` |
| `castle-fight/js/engine/game.js` | Forest solids in `groundSolidsFor`; march/flow/gate use `laneYAt` |
| `castle-fight/js/render.js` | Procedural grass, curved dirt roads, forest, grab trees |
| `castle-fight/tests/map.test.mjs` | Bulge + corridor + forest bounds vs build zones |
| `castle-fight/tests/forest-terrain.test.mjs` | Forest collision ground vs air + march smoke |
| `castle-fight/tests/pathing.test.mjs` | Update lane Y expectations to `laneYAt` |

---

### Task 1: Curved `laneYAt` API

**Files:**
- Modify: `castle-fight/js/engine/map.js`
- Test: `castle-fight/tests/map.test.mjs`

**Interfaces:**
- Consumes: existing `createMap`, `baseFrontX`
- Produces:
  - `export function laneYAt(map, lane, x): number`
  - `export const DEFAULT_LANE_BULGE = 22` (px peak half-separation increase per lane)
  - `map.laneBulge` number (from opts, default `DEFAULT_LANE_BULGE`)
  - `map.laneYs` remains baseline Y at bases (unchanged pocket layout)

- [ ] **Step 1: Write failing tests**

Add to `castle-fight/tests/map.test.mjs`:

```js
import { createMap, baseFrontX, laneYAt, isOnLaneCorridor } from "../js/engine/map.js";

test("laneYAt matches baseline at base fronts and diverges at center", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;

  assert.equal(laneYAt(map, 0, x0), map.laneYs[0]);
  assert.equal(laneYAt(map, 1, x0), map.laneYs[1]);
  assert.equal(laneYAt(map, 0, x1), map.laneYs[0]);
  assert.equal(laneYAt(map, 1, x1), map.laneYs[1]);

  const gapBase = map.laneYs[1] - map.laneYs[0];
  const gapMid = laneYAt(map, 1, midX) - laneYAt(map, 0, midX);
  assert.ok(gapMid > gapBase + 20, `mid gap ${gapMid} vs base ${gapBase}`);
  assert.ok(laneYAt(map, 0, midX) < map.laneYs[0]);
  assert.ok(laneYAt(map, 1, midX) > map.laneYs[1]);
});

test("isOnLaneCorridor uses curved centerline when x is provided", () => {
  const map = createMap();
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const midX = (x0 + x1) / 2;
  const y0mid = laneYAt(map, 0, midX);
  assert.equal(isOnLaneCorridor(map, y0mid, midX), true);
  assert.equal(isOnLaneCorridor(map, map.laneYs[0], midX), false);
});
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `cd castle-fight && node --test tests/map.test.mjs`

Expected: FAIL — `laneYAt` not exported / wrong signature.

- [ ] **Step 3: Implement minimal API in `map.js`**

```js
export const DEFAULT_LANE_BULGE = 22;

/** Sine bulge 0..amp between base fronts; 0 elsewhere. */
export function laneBulgeAt(map, x) {
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const amp = Number(map.laneBulge) || 0;
  if (!(amp > 0) || x1 <= x0) return 0;
  if (x <= x0 || x >= x1) return 0;
  const t = (x - x0) / (x1 - x0);
  return Math.sin(t * Math.PI) * amp;
}

/** World Y of lane centerline at x (lane 0 bulges north, lane 1 south). */
export function laneYAt(map, lane, x) {
  const base = map.laneYs[lane];
  const bulge = laneBulgeAt(map, x);
  return lane === 0 ? base - bulge : base + bulge;
}
```

In `createMap`, set `laneBulge: opts.laneBulge ?? DEFAULT_LANE_BULGE` on the map object.

Update `isOnLaneCorridor`:

```js
export function isOnLaneCorridor(map, y, x = null) {
  if (x == null || !Number.isFinite(Number(x))) {
    return map.laneYs.some((ly) => Math.abs(y - ly) <= map.laneHalf);
  }
  return map.laneYs.some((_, lane) => Math.abs(y - laneYAt(map, lane, x)) <= map.laneHalf);
}
```

Keep pocket `y0`/`y1` on baseline `laneYs` (build grid unchanged).

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd castle-fight && node --test tests/map.test.mjs`

Expected: PASS (including existing pocket/corridor tests).

---

### Task 2: Midfield forest segments + collision

**Files:**
- Modify: `castle-fight/js/engine/map.js`
- Modify: `castle-fight/js/engine/game.js` (`groundSolidsFor`)
- Create: `castle-fight/tests/forest-terrain.test.mjs`

**Interfaces:**
- Consumes: `laneYAt`, `baseFrontX`, `laneHalf`
- Produces:
  - `map.forests: Array<{ x, y, w, h }>` world AABBs
  - `export function buildMidfieldForests(map): typeof map.forests`
  - Forest solids in `groundSolidsFor` with `isForest: true`

- [ ] **Step 1: Write failing tests**

Create `castle-fight/tests/forest-terrain.test.mjs`:

```js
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
  worldToCell,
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
```

- [ ] **Step 2: Run test — expect FAIL**

Run: `cd castle-fight && node --test tests/forest-terrain.test.mjs`

Expected: FAIL — `map.forests` missing.

- [ ] **Step 3: Implement `buildMidfieldForests` and wire solids**

In `map.js`:

```js
/** Vertical AABB chain between curved roads, midfield only. */
export function buildMidfieldForests(map) {
  const x0 = baseFrontX(map, "player");
  const x1 = baseFrontX(map, "ai");
  const step = map.cellSize; // 40
  const forests = [];
  for (let x = x0; x < x1; x += step) {
    const w = Math.min(step, x1 - x);
    const cx = x + w / 2;
    const y0 = laneYAt(map, 0, cx) + map.laneHalf;
    const y1 = laneYAt(map, 1, cx) - map.laneHalf;
    if (y1 - y0 < 8) continue;
    forests.push({ x, y: y0, w, h: y1 - y0 });
  }
  return forests;
}
```

In `createMap`, after `baseWalls`:

```js
map.forests = buildMidfieldForests(map);
```

In `game.js` `groundSolidsFor`, after walls:

```js
for (const forest of state.map.forests ?? []) {
  solids.push({
    cx: forest.x + forest.w / 2,
    cy: forest.y + forest.h / 2,
    hw: forest.w / 2,
    hh: forest.h / 2,
    isForest: true,
  });
}
```

`resolveUnitOutOfSolids` already pushes out of all solids; forest needs no special gate logic (unlike walls). Do not treat `isForest` like `isWall` for gate recentering.

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd castle-fight && node --test tests/forest-terrain.test.mjs tests/map.test.mjs tests/collision.test.mjs`

Expected: PASS.

---

### Task 3: March / flow follow curved lanes + Grab trees on curves

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`flowSteerGoal`, `ownCastleBypassGoal`, `wallGateFlowPull`, wall resolve nearest-lane, any `map.laneYs[unit.lane]` used for midfield steering)
- Modify: `castle-fight/js/engine/map.js` (`buildLaneTrees`, `spawnPoint`)
- Modify: `castle-fight/tests/pathing.test.mjs`
- Modify: `castle-fight/tests/forest-terrain.test.mjs` (march smoke)

**Interfaces:**
- Consumes: `laneYAt` from `map.js`
- Produces: ground march goals use `laneYAt(map, unit.lane, unit.x) + laneSlotOffset(...)`

- [ ] **Step 1: Write / update failing tests**

In `pathing.test.mjs`, import `laneYAt` and change drift assertions to compare against `laneYAt(g.map, lane, cur.x)` instead of `g.map.laneYs[lane]` where the unit is in midfield.

Add to `forest-terrain.test.mjs`:

```js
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
  const u = state.units.find((x) => x.id === "marcher");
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
```

Add map test that Grab Tree points sit on curved corridors:

```js
test("grab trees sit on curved lane corridors", () => {
  const map = createMap();
  for (const tree of map.trees) {
    assert.equal(isOnLaneCorridor(map, tree.y, tree.x), true);
  }
});
```

- [ ] **Step 2: Run — expect FAIL / drift failures**

Run: `cd castle-fight && node --test tests/pathing.test.mjs tests/forest-terrain.test.mjs tests/map.test.mjs`

- [ ] **Step 3: Wire `laneYAt` into movement + trees**

Import `laneYAt` in `game.js`.

Replace midfield lane Y reads for a unit at `(unit.x, …)` with `laneYAt(state.map, unit.lane, unit.x)` in:

- `flowSteerGoal` (lane pull Y)
- `ownCastleBypassGoal` (may keep baseline near castle — using `laneYAt` is fine because bulge≈0 there)
- `wallGateFlowPull` (`onGate` / snap Y): use `laneYAt(map, unit.lane, unit.x)` or gate X; at walls bulge≈0
- Wall resolve “nearest lane” loop in `resolveUnitOutOfSolids`: compare to `laneYAt(map, lane, unit.x)`
- Any other `map.laneYs[unit.lane]` used while marching in open field (grep and fix)

Update `buildLaneTrees` to place trees with `y: laneYAt`-equivalent — either pass map into builder after laneYs exist:

```js
function buildLaneTrees(map) {
  const trees = [];
  const x0 = map.playerCastle.x + map.playerCastle.w + 80;
  const x1 = map.aiCastle.x - 80;
  const step = 90;
  let id = 0;
  for (const lane of [0, 1]) {
    for (let x = x0; x <= x1; x += step) {
      trees.push({ id: `tree_${id++}`, x, y: laneYAt(map, lane, x), alive: true });
    }
  }
  return trees;
}
```

Call after map object has `laneYs` / `laneBulge` / castles. `spawnPoint` can keep `map.laneYs[lane]` (gates) or use `laneYAt` — equivalent at fronts.

- [ ] **Step 4: Run tests — expect PASS**

Run: `cd castle-fight && node --test tests/pathing.test.mjs tests/forest-terrain.test.mjs tests/map.test.mjs tests/collision.test.mjs`

Expected: PASS.

---

### Task 4: Procedural WC3-like terrain render

**Files:**
- Modify: `castle-fight/js/render.js`
- Optional helper in same file (no new asset files)

**Interfaces:**
- Consumes: `map.laneYs`, `laneYAt`, `map.laneHalf`, `map.forests`, `map.trees`, `baseFrontX`
- Produces: visual-only draw helpers; no gameplay API changes

- [ ] **Step 1: Replace flat gradient + straight roads**

In `render()` where the grass gradient and road rects are drawn (~lines 252–268), replace with:

1. `drawGrass(ctx, map)` — fill map with base green `#3d5c2e`, then a stable hash-noise tile pattern (e.g. 16–24px cells) varying toward `#4a6b38` / `#2f4a24`. No purple, no cream brochure look.
2. `drawDirtRoads(ctx, map)` — for each lane `0..1`, sample X from `~40` to `width-40` every 8–12px; build a polyline of `laneYAt(map, lane, x)`; stroke a wide dirt band (`lineWidth = laneHalf * 2`, `#8a7344` / `#6e5a34` edge pass) with `lineJoin = "round"`. Add a thinner center rut. Optional: ±1px deterministic jitter on edge samples for hand-drawn feel (collision stays smooth `laneYAt`).
3. `drawForest(ctx, map)` — for each forest segment (or denser canopy samples along mid X), draw dark undergrowth rect/ellipse then overlapping crown ellipses (`#1a3d18`, `#245022`, `#163014`). Dense enough to read as a tree wall.
4. `drawGrabTrees(ctx, map)` — for each `tree` with `alive !== false`, draw a simple trunk + crown at `(tree.x, tree.y)`; if dead, small stump or skip.

Keep draw order: grass → roads → forest → (castles/walls/buildings/units as today). Grab trees should sit above grass/roads but typically under units (or with units — prefer under units so armies read on top).

- [ ] **Step 2: Manual visual check**

Run the game locally (`castle-fight` usual start command from README), confirm:

- Roads gently bow apart at center
- Forest fills mid strip only
- Build zones remain clear grass/grid
- No asset 404s

- [ ] **Step 3: Run full related tests**

Run: `cd castle-fight && node --test tests/map.test.mjs tests/forest-terrain.test.mjs tests/pathing.test.mjs tests/collision.test.mjs tests/playtest-fixes.test.mjs`

Expected: PASS.

---

### Task 5: Regression sweep

**Files:** none new — fix any fallout from `laneYs` assumptions

- [ ] **Step 1: Grep leftover midfield assumptions**

```bash
cd castle-fight && rg "laneYs\\[.*\\]" js tests --glob '!**/cfde*'
```

For each hit: if it steers or tests midfield position, switch to `laneYAt(map, lane, x)`. Baseline `laneYs` OK for pockets, gates at `baseFrontX`, and build-cell tests without X midfield.

- [ ] **Step 2: Full package tests**

Run: `cd castle-fight && npm test`

Expected: all green.

---

## Spec coverage checklist

| Spec requirement | Task |
| --- | --- |
| Curved `laneY(lane,x)` bulge at center | Task 1 |
| `isOnLaneCorridor` with X | Task 1 |
| Segmented midfield forest, not one tall AABB | Task 2 |
| Forest outside build zones | Task 2 |
| Ground blocked, air free | Task 2 |
| March follows curve / no forest cut | Task 3 |
| Grab trees on curved roads | Task 3 |
| Procedural grass / dirt roads / forest / grab trees | Task 4 |
| No WC3 asset import | Task 4 (constraint) |
| Regression | Task 5 |
