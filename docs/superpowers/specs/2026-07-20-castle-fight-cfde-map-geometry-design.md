# Castle Fight — CFDE Map Geometry Port (1:1 World Units)

## Goal

Replace the hand-authored compact browser map with the **real Castle Fight DE Beta 9.04 logistics**, expressed in **1:1 Warcraft III world units (wu)**.

Graphics stay our simplified procedural canvas style. Placement and distances must match the original: roads, fences/gates, build pockets, midfield forest corridor, base depth, and elevations at the walls.

This removes the dual-scale kludge (`worldScale` ≈ 0.09 for movement vs `COMBAT_RANGE_SCALE = 0.4` for combat) that makes authored CF ranges feel oversized on a shrunk lane gap — e.g. ground units casting / shooting / auring across the midfield forest.

Existing camera fit + zoom (`1…2`) + pan already supports a large world; zoom `1` shows the whole playable map.

## Decisions

| Topic | Choice |
| --- | --- |
| World coordinates | **1:1 WC3 wu** in runtime (not a displayFit shrink to ~1600×900) |
| Playable extent | Prefer hive/camera playable ≈ **12800×7168** wu (full terrain 17024×8320 stays reference only) |
| Y axis | Browser top-left origin, Y down: convert from WC3 (`bx = x - minX`, `by = maxY - y`) once at load |
| Geometry source | Parse `_ref/extract/` binaries + numeric lua literals → `data/cfde-map-geometry.json` |
| Visual style | Keep procedural grass / dirt / canopies; doo positions drive layout/collision, not WC3 models |
| Combat / move scale | **One** scale: distances and speeds use authored CF wu directly in world space (identity, or a single named constant `WORLD_UNIT = 1`). Retire separate `COMBAT_RANGE_SCALE = 0.4` for range math once the map is 1:1 |
| Camera | Unchanged model: `scale = fit(map) * zoom`; works for any map size |
| Castles | No `war3mapUnits.doo` in the archive → place by start locations + `hcas` size/HP from `w3u` |
| Cross-lane midfield | Emergent from real geometry + 1:1 ranges; no new midfield-only spell blacklist required for success. Keep base diagonal acquire (towers / pocket fights) as today |

## Relation to prior specs

This **overrides** non-goals in:

- `2026-07-20-castle-fight-wc3-terrain-design.md` — “no import of w3e/doo”
- `2026-07-20-castle-fight-high-ground-design.md` — “no import of CFDE w3e cliff data” for *layout derivation* (runtime may still use discrete cliff levels derived from fence X / height jumps rather than a full mesh)

Procedural rendering intent from the terrain spec **stays**. High-ground combat rules stay discrete unless a later spec expands them.

## Recoverable sources (evidence)

| Layer | Source | Notes |
| --- | --- | --- |
| Map size | `war3map.w3e` / `cfde-map-extract.json` | full 133×65 tiles × 128 wu; playable ~100×56 |
| Walls / gates | `war3map.doo` + `w3d`/`w3b` | `D000–D003`, `B002`/`B003`; clusters near x≈±2016, ±3552; y≈±2016 horizontals |
| Lane markers | doodads `ZOfp` | ≈ y ±576 → lane separation ~1152 wu |
| Build pockets | numeric `Rect` literals in `war3map.lua` (W3P) | Names obfuscated; coordinates usable |
| Starts | `DefineStartLocation` in lua / w3i | x≈±4352 |
| Forest | tree doodads (`YTab`, `ATtr`, …) | Collision as segmented strip between roads, not per-tree circles |
| Height | `war3map.w3e` tilepoints | Optional visual ledge; combat cliffs from fence/height jump |
| Pathing | `war3map.wpm` | Calibrate flags; use to validate walk corridors |
| Unit object data | `war3map.w3u` / existing extract | Stats only — no placement file |

## Coordinate & scale model

```text
CFDE playable (WC3): origin near center, Y up
        ↓ extract + flip Y
Browser world: (0,0) top-left of playable AABB, Y down, units = wu
        ↓ camera.js fit × zoom
Screen pixels
```

- Weapon range, aura `aare`, cast `aran`, splash, missile speed, move speed: apply in **wu** (same numbers as map object data / tips already store).
- `effectiveRange(stats) = max(floor, stats.range)` with floor retuned for wu (today’s `32` px floor was for the compact map).
- `MIN_SIGHT` / `CROSS_LANE_ACQUIRE` must be rewritten in wu from geometry (e.g. cross-lane midfield acquire stays below lane gap; base zone full-sight rules can remain).
- AoE diameter-vs-radius rules (`scaledAoeRadius` vs `scaledAuraRadius`) **unchanged in meaning** — only the pixel multiplier goes away when world = wu.

## Map runtime shape (`createMap`)

`createMap` (or a loader) builds from `cfde-map-geometry.json`:

1. **bounds** — playable width/height in wu  
2. **lanes** — two centerlines (constant Y or light curve if markers imply it); `laneHalf` from road width / pathing  
3. **baseWalls** — AABBs from wall doodad clusters with gate gaps  
4. **buildPockets** — from lua rects; cell grid derived to fit those rects (may change cell size/counts vs today’s 40px × 8×14)  
5. **castles** — from starts + `hcas` footprint  
6. **forests** — midfield strip between lanes outside base fronts (seeded/validated by tree doodads)  
7. **cliffLevelAt(x)** — high ground inside outer/inner fence lines as derived from geometry  

Placement API (`tryPlaceBuilding`, pocket rows) must use the new pocket rects, not the old north/mid/south constants alone.

## Extraction pipeline

Extend `scripts/extract-cfde-map.mjs` (or sibling script) to emit `data/cfde-map-geometry.json`:

- Parse `war3map.doo` (v8 + skinId)  
- Attach names from `w3d`/`w3b`  
- Scrape lua numeric rects + start locations + camera bounds  
- Optional: downsample w3e height; summarize wpm corridors  
- Deterministic sort; commit the JSON like `cfde-map-extract.json`  

Tests assert wall fence X, lane Y separation, pocket containment, and playable size against known CFDE numbers.

## Phased delivery

1. **Geometry extract** — JSON + unit tests on parsed constants (no gameplay change)  
2. **Map load** — `createMap` from JSON; camera/fit smoke; placement + pathing tests updated  
3. **Unify scales** — remove combat `0.4` multiplier; retune floors (`MIN_SIGHT`, melee floor); full combat test pass  
4. **Polish** — procedural draw scaled to wu; Grab Tree points on real roads; fog/camera edge cases  

Each phase should leave `node --test tests/*.mjs` green before the next.

## Success criteria

- Playable world size matches CFDE playable (within extract tolerance)  
- Lane gap, fence lines, and build pocket rects match extracted geometry  
- Ground unit in midfield cannot hit the opposite lane with attack, aura, or typical cast (verified by tests using real wu ranges)  
- Ground unit / siege **in the base approach** can still engage a visible diagonal tower (existing targeting intent)  
- Air can traverse / engage across the forest strip  
- Zoom `1` fits the whole playable map; zoom `2` + pan remain usable  
- No separate `COMBAT_RANGE_SCALE = 0.4` in range formulas after phase 3  

## Non-goals

- Importing WC3 textured tilesets or Reforged wall/tree models  
- Full continuous heightmesh combat (slopes as walkable 3D)  
- Decrypting all W3P lua strings for region names (coordinates suffice)  
- Perfect recreation of every doodad prop (only logistics-critical sets)  
- Changing race/economy/spell **effect** numbers except where they were invented fallbacks (e.g. Raise Dead default 900 when map omits fields — author from parent ability defaults separately)  

## Risks

| Risk | Mitigation |
| --- | --- |
| No unit placement file for castles | Starts + `hcas`; visual tune against screenshot/play |
| Pathing flag semantics unclear | Validate against wall gaps and lane markers |
| Huge test churn (positions in px) | Centralize fixture helpers in wu; update in phase 2 |
| Melee/sight floors feel wrong at 1:1 | Retune from laneHalf / pocket depth, not old 220 px constants |
| Performance (pathing/fog on large map) | Profile after map load; spatial indexes already used for units |

## Open follow-ups (out of this spec)

- Author missing ability ranges from vanilla parent defaults (Raise Dead `Arai`, etc.) once world is 1:1  
- Optional later: richer cliff from w3e for visuals only  
