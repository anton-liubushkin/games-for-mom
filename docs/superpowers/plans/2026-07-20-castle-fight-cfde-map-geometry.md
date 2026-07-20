# Castle Fight CFDE Map Geometry (1:1 wu) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Load the real CFDE Beta 9.04 playable logistics into the browser game as a 1:1 WC3 world-unit map so combat ranges, auras, and casts no longer need a separate compact-map scale.

**Architecture:** Parse `_ref/extract/` (doo / w3d / w3b / lua numbers / w3e size) into committed `data/cfde-map-geometry.json`. `createMap()` builds walls, lanes, build pockets, castles, and forests from that file in browser coordinates (Y flipped). Unify `COMBAT_RANGE_SCALE` and transit scale to identity (`1`) on the geometry map. Keep procedural canvas art; keep existing camera fit/zoom/pan.

**Tech Stack:** Node ESM scripts, vanilla JS engine, Canvas 2D, `node:test`.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-20-castle-fight-cfde-map-geometry-design.md`
- Runtime world = **1:1 WC3 wu** (playable ≈ 12800×7168)
- Graphics stay procedural (no WC3 model/tile imports)
- Camera model unchanged (`castle-fight/js/camera.js`)
- AoE diameter-vs-radius rules stay (`scaledAoeRadius` vs `scaledAuraRadius`)
- Commits only when the user asks (skip plan “Commit” steps unless requested)
- Comments, commits, and PRs in English; user-facing chat in Russian
- Each phase leaves `cd castle-fight && node --test tests/*.mjs` green before the next

## File structure

| File | Role |
| --- | --- |
| `castle-fight/scripts/parse-war3map-doo.mjs` | Shared doodad binary parser (ver 8 + skinId) |
| `castle-fight/scripts/extract-cfde-map-geometry.mjs` | CLI → `data/cfde-map-geometry.json` |
| `castle-fight/data/cfde-map-geometry.json` | Committed geometry artifact |
| `castle-fight/js/engine/map-geometry.js` | Load JSON, WC3→browser transform, derive lanes/walls/pockets |
| `castle-fight/js/engine/map.js` | `createMap()` uses geometry loader; keep helpers (`baseFrontX`, `laneYAt`, …) |
| `castle-fight/js/engine/game.js` | `COMBAT_RANGE_SCALE = 1`, retune floors; `createGame` uses new map |
| `castle-fight/js/render.js` | Stroke widths / canopy density scaled for wu (visual only) |
| `castle-fight/tests/extract-cfde-map-geometry.test.mjs` | Parser + JSON invariants |
| `castle-fight/tests/map-geometry.test.mjs` | Loaded map size, fences, lanes, pockets |
| `castle-fight/tests/cross-lane-midfield.test.mjs` | Midfield ground cannot cross-lane with attack/aura/cast |
| `castle-fight/tests/map.test.mjs`, `pathing.test.mjs`, `targeting.test.mjs`, … | Update fixtures that hardcode compact-map pixels |

## Known CFDE anchors (use in tests)

From extract exploration (WC3 coords, Y up, origin near map center):

| Anchor | Approx value |
| --- | --- |
| Playable size | 12800 × 7168 wu |
| Camera-ish bounds | (−6144,−3584)…(6016,3584) |
| Starts | x ≈ ±4352, y ∈ {−128,0,128} |
| Lane markers `ZOfp` | y ≈ ±576 → separation ≈ 1152 wu |
| Vertical wall clusters | x ≈ ±2016 and ±3552 |
| Horizontal wall clusters | y ≈ ±2016 |
| Browser transform | `bx = x - minX`, `by = maxY - y` |

Exact numbers must come from the committed JSON after Task 1–3 (tests assert against JSON, with tolerance).

---

### Task 1: Doodad parser (`war3map.doo`)

**Files:**
- Create: `castle-fight/scripts/parse-war3map-doo.mjs`
- Create: `castle-fight/tests/extract-cfde-map-geometry.test.mjs`

**Interfaces:**
- Consumes: `_ref/extract/war3map.doo` (magic `W3do`, ver 8, sub 11, count @ offset 12 = 1780)
- Produces:
  - `export function parseWar3mapDoo(buf: Buffer): { version, subVersion, doodads: Doodad[] }`
  - `Doodad = { typeId: string, skinId: string|null, variation: number, x: number, y: number, z: number, angle: number, scaleX: number, scaleY: number, scaleZ: number }`

- [ ] **Step 1: Write failing tests**

```js
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseWar3mapDoo } from "../scripts/parse-war3map-doo.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const doo = readFileSync(join(root, "_ref/extract/war3map.doo"));

test("parseWar3mapDoo reads CFDE doodad count and wall typeIds", () => {
  const { version, doodads } = parseWar3mapDoo(doo);
  assert.equal(version, 8);
  assert.equal(doodads.length, 1780);
  const ids = new Set(doodads.map((d) => d.typeId));
  assert.ok(ids.has("D002") || ids.has("D000"), "wall doodads present");
  const zofp = doodads.filter((d) => d.typeId === "ZOfp");
  assert.ok(zofp.length >= 8, `lane markers ZOfp count ${zofp.length}`);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd castle-fight && node --test tests/extract-cfde-map-geometry.test.mjs`  
Expected: FAIL — cannot find module `parse-war3map-doo.mjs`

- [ ] **Step 3: Implement minimal parser**

`parse-war3map-doo.mjs` sketch (adjust field skips until count+bbox stable):

```js
export function parseWar3mapDoo(buf) {
  if (buf.toString("ascii", 0, 4) !== "W3do") throw new Error("not W3do");
  const version = buf.readInt32LE(4);
  const subVersion = buf.readInt32LE(8);
  const count = buf.readInt32LE(12);
  let off = 16;
  const doodads = [];
  for (let i = 0; i < count; i += 1) {
    const typeId = buf.toString("latin1", off, off + 4); off += 4;
    const variation = buf.readInt32LE(off); off += 4;
    const x = buf.readFloatLE(off); off += 4;
    const y = buf.readFloatLE(off); off += 4;
    const z = buf.readFloatLE(off); off += 4;
    const angle = buf.readFloatLE(off); off += 4;
    const scaleX = buf.readFloatLE(off); off += 4;
    const scaleY = buf.readFloatLE(off); off += 4;
    const scaleZ = buf.readFloatLE(off); off += 4;
    off += 1; // flags
    off += 1; // life
    // Reforged / v8+: item table pointer + count often 0, then skinId
    const itemTablePtr = buf.readInt32LE(off); off += 4;
    const itemSets = buf.readInt32LE(off); off += 4;
    for (let s = 0; s < itemSets; s += 1) {
      /* skip item set payloads if present — CFDE walls use 0 */
      const n = buf.readInt32LE(off); off += 4;
      off += n * 8;
    }
    const skinId = buf.toString("latin1", off, off + 4); off += 4;
    off += 4; // creation number
    doodads.push({
      typeId,
      skinId: skinId.replace(/\0/g, "") || null,
      variation,
      x, y, z, angle, scaleX, scaleY, scaleZ,
      itemTablePtr,
    });
  }
  return { version, subVersion, doodads };
}
```

If offsets drift, dump `off` after N doodads and compare remaining bytes / known wall X≈±2016.

- [ ] **Step 4: Run tests — PASS**

Run: `cd castle-fight && node --test tests/extract-cfde-map-geometry.test.mjs`  
Expected: PASS

- [ ] **Step 5: Commit** (only if user asked)

```bash
git add castle-fight/scripts/parse-war3map-doo.mjs castle-fight/tests/extract-cfde-map-geometry.test.mjs
git commit -m "Add war3map.doo parser for CFDE geometry extract."
```

---

### Task 2: Geometry extract CLI + committed JSON

**Files:**
- Create: `castle-fight/scripts/extract-cfde-map-geometry.mjs`
- Create: `castle-fight/data/cfde-map-geometry.json`
- Modify: `castle-fight/tests/extract-cfde-map-geometry.test.mjs`

**Interfaces:**
- Consumes: `parseWar3mapDoo`, `_ref/extract/war3map.w3d`, `war3map.w3b`, `war3map.lua`, `war3map.w3e` (size only)
- Produces JSON shape:

```js
{
  source: { map: "Castle Fight DE Beta 9.04", files: ["war3map.doo", ...] },
  playable: { minX, minY, maxX, maxY, width, height }, // WC3 Y-up
  starts: [{ x, y, index }],
  lanes: { markerTypeId: "ZOfp", ys: [number, number], separation: number },
  walls: {
    segments: [{ typeId, x, y, z, angle }], // raw doodads filtered to D000–D003 / B002–B003
    fenceXs: number[], // clustered vertical wall X
    fenceYs: number[], // clustered horizontal wall Y
  },
  buildRects: [{ xMin, yMin, xMax, yMax }], // from lua numeric Rect literals
  trees: [{ typeId, x, y }],
  castles: {
    // derived later in loader; extract may only store starts + note
    note: "no war3mapUnits.doo; place from starts + hcas"
  }
}
```

- [ ] **Step 1: Failing test for extract invariants**

```js
import { readFileSync } from "node:fs";
// after running extract in step 3, or import a pure buildGeometry(extractDir) function

test("cfde-map-geometry playable size and lane separation", () => {
  const g = JSON.parse(readFileSync(join(root, "data/cfde-map-geometry.json"), "utf8"));
  assert.ok(Math.abs(g.playable.width - 12800) < 400, g.playable.width);
  assert.ok(Math.abs(g.playable.height - 7168) < 400, g.playable.height);
  assert.equal(g.lanes.ys.length, 2);
  assert.ok(Math.abs(g.lanes.separation - 1152) < 64, g.lanes.separation);
  assert.ok(g.walls.fenceXs.length >= 2);
  assert.ok(g.buildRects.length >= 4);
  assert.ok(g.starts.some((s) => s.x < 0) && g.starts.some((s) => s.x > 0));
});
```

- [ ] **Step 2: Run — FAIL** (missing JSON or wrong shape)

- [ ] **Step 3: Implement `extract-cfde-map-geometry.mjs`**

Responsibilities:
1. Parse doo → filter walls / ZOfp / trees  
2. Cluster wall X/Y with tolerance ~32 wu  
3. Scrape lua with regexes (names lost under W3P):

```js
// starts
/DefineStartLocation\((\d+),\s*([-\d.]+),\s*([-\d.]+)\)/g
// bare Rect(x1,y1,x2,y2) if present after decrypt — else harvest float quads near build-pocket magnitudes
```

If `Rect(` never appears, harvest candidate axis-aligned quads from numeric literals matching pocket sizes (~1408×768) as documented in the spec exploration notes; document the heuristic in the script header.

4. Playable AABB = camera bounds from w3i/lua **or** doodad bbox padded to hive 12800×7168  
5. Write JSON sorted for stable diffs  

Run: `cd castle-fight && node scripts/extract-cfde-map-geometry.mjs`

- [ ] **Step 4: Tests PASS**

- [ ] **Step 5: Commit** (if asked)

```bash
git add castle-fight/scripts/extract-cfde-map-geometry.mjs castle-fight/data/cfde-map-geometry.json castle-fight/tests/extract-cfde-map-geometry.test.mjs
git commit -m "Extract CFDE playable map geometry into committed JSON."
```

---

### Task 3: Browser map loader (`map-geometry.js` + `createMap`)

**Files:**
- Create: `castle-fight/js/engine/map-geometry.js`
- Modify: `castle-fight/js/engine/map.js`
- Create: `castle-fight/tests/map-geometry.test.mjs`

**Interfaces:**
- Consumes: `data/cfde-map-geometry.json` (import assertion or `readFileSync` in tests; in browser bundle use static import / fetch — match how other JSON data is loaded in `createGame`)
- Produces:
  - `export function wc3ToBrowser(geometry, point): { x, y }`
  - `export function buildMapFromGeometry(geometry, opts?): Map` — same fields today’s `createMap` returns (`width`, `height`, `laneYs`, `laneHalf`, `pockets`, `playerCastle`, `aiCastle`, `baseWalls`, `forests`, `trees`, `castleZoneDepth`, `cellSize`, …)
  - `createMap()` calls `buildMapFromGeometry(defaultGeometry)` when geometry available

Transform:

```js
export function wc3ToBrowser(geometry, { x, y }) {
  const { minX, maxY } = geometry.playable;
  return { x: x - minX, y: maxY - y };
}
```

Derivation rules:
- `laneYs` = browser Y of the two `lanes.ys` (sorted top→bottom for lane 0,1)
- `laneHalf` ≈ 128–192 wu (tune so roads clear wall gates; start 160)
- `baseWalls` = merge wall doodads into AABBs with gate gaps at lane Y  
- `baseFrontX(side)` = inner fence X for that side (closest wall line toward midfield)
- Build pockets: map `buildRects` to browser; synthesize `cellSize` / cols / rows that tile each pocket (may differ left/right); keep API `cellToWorld` / `tryPlaceBuilding` working
- Castles: at start X for each side, vertically centered on map; size from current `hcas`-like footprint scaled to wu (e.g. w≈256, h≈512 — tune against gate clearance)
- Forests: segmented strip between `laneY ± laneHalf` from player front fence to AI front fence (reuse `buildMidfieldForests` pattern)
- `castleZoneDepth` = browser X of outer/inner base boundary (engage zone)

- [ ] **Step 1: Failing tests**

```js
import { buildMapFromGeometry } from "../js/engine/map-geometry.js";
import geometry from "../data/cfde-map-geometry.json" with { type: "json" };
// or readFileSync if import attributes unavailable in the test runner

test("buildMapFromGeometry uses playable wu size", () => {
  const map = buildMapFromGeometry(geometry);
  assert.ok(Math.abs(map.width - geometry.playable.width) < 1);
  assert.ok(Math.abs(map.height - geometry.playable.height) < 1);
  assert.ok(map.laneYs[1] - map.laneYs[0] > 1000);
  assert.ok(map.baseWalls.length >= 4);
  assert.ok(map.forests.length > 0);
  assert.ok(map.playerCastle.x < map.width / 2);
  assert.ok(map.aiCastle.x > map.width / 2);
});

test("createMap defaults to CFDE geometry world size", async () => {
  const { createMap } = await import("../js/engine/map.js");
  const map = createMap();
  assert.ok(map.width > 10000, map.width);
});
```

- [ ] **Step 2: Run — FAIL**

- [ ] **Step 3: Implement loader + switch `createMap`**

Keep `createMap(opts)` override for tiny unit tests only if needed (`opts.legacyCompact: true` **discouraged** — prefer fixing tests). Prefer updating tests to wu.

- [ ] **Step 4: Fix compile/runtime import of JSON** the same way `human.json` is loaded in `main.js` / tests.

- [ ] **Step 5: Run map-geometry tests — PASS**

- [ ] **Step 6: Commit** (if asked)

---

### Task 4: Pathing / placement / high-ground test migration

**Files:**
- Modify: `castle-fight/tests/map.test.mjs`
- Modify: `castle-fight/tests/pathing.test.mjs`
- Modify: `castle-fight/tests/forest-terrain.test.mjs` (if present)
- Modify: `castle-fight/tests/high-ground.test.mjs`
- Modify: `castle-fight/tests/playtest-fixes.test.mjs` (castle clearance)
- Modify: any test hardcoding `x: 700`, `laneYs` gaps of 220, map width 1592

**Interfaces:**
- Consumes: new `createMap()` sizes
- Produces: green suite for map/pathing/high-ground only

- [ ] **Step 1: Run focused suites and list failures**

```bash
cd castle-fight && node --test tests/map.test.mjs tests/pathing.test.mjs tests/high-ground.test.mjs tests/map-geometry.test.mjs 2>&1 | tail -80
```

- [ ] **Step 2: Replace compact fixtures**

Pattern:
- Midfield X → `(baseFrontX(player)+baseFrontX(ai))/2`
- Same-lane Y → `laneYAt(map, 0, x)` / `map.laneYs[0]`
- “Far” distances → multiples of `map.lanes separation` / fence deltas from geometry
- High ground: assert `cliffLevelAt` flips at new `baseFrontX`, not old 436

- [ ] **Step 3: Run focused suites — PASS**

- [ ] **Step 4: Commit** (if asked)

---

### Task 5: Unify combat scale to 1.0 + retune floors

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`COMBAT_RANGE_SCALE`, `worldScale`, `MIN_SIGHT`, `CROSS_LANE_ACQUIRE`, `effectiveRange` floor)
- Modify: `castle-fight/tests/aura-correctness.test.mjs`
- Modify: `castle-fight/tests/world-scale` / combat scale tests if any (`tests/*scale*`, `tests/playtest-fixes.test.mjs`)
- Modify: helpers that bake `* 0.4` expectations

**Interfaces:**
- Consumes: map width ≈ playable wu
- Produces:
  - `export const COMBAT_RANGE_SCALE = 1;`
  - `worldScale(mapWidth)` → `1` for geometry maps (or always 1 after migration)
  - `MIN_SIGHT` retuned in wu (e.g. ≥ pocket depth to road — derive from `laneHalf` + max pocket offset, not 220)
  - `CROSS_LANE_ACQUIRE` < lane separation (e.g. 400 if separation 1152) so midfield parallel armies still do not pull

- [ ] **Step 1: Failing tests for scale identity**

```js
import { COMBAT_RANGE_SCALE, scaledAuraRadius, effectiveRange, worldScale } from "../js/engine/game.js";
import { createMap } from "../js/engine/map.js";

test("combat distances are 1:1 with authored CF wu on geometry map", () => {
  assert.equal(COMBAT_RANGE_SCALE, 1);
  assert.equal(scaledAuraRadius(900), 900);
  const map = createMap();
  assert.equal(worldScale(map.width), 1);
  assert.equal(effectiveRange({ range: 500 }), Math.max(/* new floor */, 500));
});
```

- [ ] **Step 2: Run — FAIL** (still 0.4)

- [ ] **Step 3: Set scales to 1; retune floors**

Update comment block at `CF_REFERENCE_MAP_WIDTH` to state geometry map is 1:1 and reference width is documentation-only.

Missile/move speeds: use authored wu/s directly (no `worldScale` shrink). If matches become too fast/slow vs feel, adjust a single `TIME_SCALE` only with an explicit constant — do not reintroduce dual range scales.

- [ ] **Step 4: Fix aura/combat tests that expect `* 0.4`**

- [ ] **Step 5: Run** `node --test tests/aura-correctness.test.mjs tests/combat-skills.test.mjs tests/targeting.test.mjs` — iterate to green

- [ ] **Step 6: Commit** (if asked)

---

### Task 6: Midfield cross-lane isolation tests (success criteria)

**Files:**
- Create: `castle-fight/tests/cross-lane-midfield.test.mjs`
- Modify: `castle-fight/js/engine/game.js` only if a test reveals a remaining bug (prefer geometry+scale fix first)

**Interfaces:**
- Consumes: `createGame`, `pickTarget`, `canNoticeUnit`, `calculateAuraBonuses` / aura tick, Raise Dead range helper if exported (or exercise via `tick`)

- [ ] **Step 1: Write failing/passing tests that encode the product rule**

```js
test("midfield ground units on opposite lanes do not acquire each other", () => {
  const g = fresh(); // human vs orc, geometry map
  const midX = (baseFrontX(g.map, "player") + baseFrontX(g.map, "ai")) / 2;
  const a = addUnit(g, "sniper", "player", midX, g.map.laneYs[0]);
  const b = addUnit(g, "footman", "ai", midX, g.map.laneYs[1]);
  const d = Math.hypot(0, g.map.laneYs[1] - g.map.laneYs[0]);
  const sight = effectiveSight(g.unitsById.sniper, g.map.width);
  // With 1:1 ranges, sight may exceed lane gap — notice rules / forest must still block acquire
  assert.equal(pickTarget(g, a, g.unitsById.sniper), null);
});

test("base-pocket ground can still acquire diagonal tower on other lane", () => {
  // reuse targeting fixture pattern near player/ai base fences
});

test("vampiric aura in midfield does not buff ally on opposite lane", () => {
  // place aura source + ally on opposite midfield lanes; assert no aura bonus
});
```

If after scale=1 sniper sight still exceeds lane gap, restore midfield isolation via existing `canNoticeUnit` midfield cap (`CROSS_LANE_ACQUIRE` in wu) — **not** by shrinking all ranges again. Document the wu constant next to lane separation.

- [ ] **Step 2: Implement only what tests require**

- [ ] **Step 3: Full suite**

```bash
cd castle-fight && node --test tests/*.mjs
```

Expected: all PASS

- [ ] **Step 4: Commit** (if asked)

---

### Task 7: Render / camera smoke on large world

**Files:**
- Modify: `castle-fight/js/render.js` (stroke widths that assumed ~40 cellSize; forest canopy count)
- Modify: `castle-fight/js/main.js` only if camera resize assumptions break
- Optional: `castle-fight/tests/camera.test.mjs` if present

**Interfaces:**
- Consumes: map width/height in wu
- Produces: fit zoom still shows full map; units/buildings readable at zoom 2

- [ ] **Step 1: Manual smoke** — launch game, confirm zoom 1 fits playable, pan works, roads/walls/forest align with collision

- [ ] **Step 2: Fix obvious render constants** (e.g. road half-width draw = `laneHalf`, wall thickness from segment size)

- [ ] **Step 3: Add a tiny camera test if missing**

```js
test("fit scale shrinks large CFDE map into viewport", () => {
  const cam = createCamera();
  resizeCamera(cam, { viewW: 1280, viewH: 720, mapW: 12800, mapH: 7168 });
  assert.ok(cameraScale(cam) < 0.2);
});
```

- [ ] **Step 4: Full suite green**

- [ ] **Step 5: Commit** (if asked)

---

## Spec coverage checklist

| Spec requirement | Task |
| --- | --- |
| Extract doo/walls/lanes/rects/starts | 1–2 |
| Committed geometry JSON | 2 |
| `createMap` from geometry, Y flip | 3 |
| Castles from starts + hcas | 3 |
| Forests between roads outside bases | 3 |
| Pathing/placement migration | 4 |
| 1:1 scale, retire 0.4 combat scale | 5 |
| Midfield ground isolation success criteria | 6 |
| Camera fit on large world + procedural draw | 7 |
| No WC3 asset import | all (graphics stay procedural) |

## Out of scope (do not do in this plan)

- Authoring Raise Dead / missing `aran` from vanilla parents (follow-up)
- Full w3e heightmesh combat
- Decrypting all W3P lua region names
