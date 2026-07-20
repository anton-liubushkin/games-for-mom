# Castle Fight — WC3-like Terrain & Midfield Forest

## Goal

Make the browser map read more like Warcraft III Castle Fight:

1. **Impassable forest** between the two roads in midfield (outside build zones).
2. **Procedural WC3-like** grass, dirt roads, and trees (canvas only, no external tile/doo assets).
3. **Gently curved roads** that bulge apart near map center; ground units follow those curves.

## Non-goals

- Importing WC3 / CFDE `.w3e` / `.doo` / tile bitmaps
- Forest north of lane 0 or south of lane 1
- Changing combat balance, fog rules, or base-wall thickness (gates stay at base entrance Y)
- Replacing Grab Tree gameplay with destructible forest solids

## Decisions

| Topic | Choice |
| --- | --- |
| Forest collision | Segmented midfield strip between curved roads (not per-tree circles, not one tall AABB) |
| Visual style | Pure canvas procedural (Lordaeron Summer–ish palette) |
| Road shape | Soft bulge (sine / quadratic) vs X; hand-drawn edge jitter in render only |
| Grab Tree | Keep `map.trees` as lane pickups; start drawing them as individual trees |

## Map geometry

### Curved lanes

Replace constant `laneYs[lane]` with a function of world X:

```text
laneY(lane, x) = baseLaneY[lane] + sideSign[lane] * bulge(x)
```

- `bulge(x)` ≈ 0 near each `baseFrontX`, peaks near map center
- Lanes diverge in the middle (larger gap between roads at center)
- Amplitude small — recognizable two-lane CF layout, not a serpentine

Call sites that today use `map.laneYs[lane]` for movement / corridor checks / spawn / Grab Tree placement must use `laneY(lane, x)` (or sample along the path). Gate openings in `baseWalls` stay at entrance Y where bulge ≈ 0.

### Midfield forest solid

`map.forests` — a solid strip between the curved roads, only between bases:

- **X:** `baseFrontX(player)` … `baseFrontX(ai)` (no build-zone overlap)
- **Y at each X:** from `laneY(0, x) + laneHalf` to `laneY(1, x) - laneHalf`

Do **not** use a single min/max AABB over the whole span: with roads that bulge apart at center, that box would overlap the lane corridors near the bases. Use a short chain of vertical segments (or equivalent) that follow the curves and fully block midfield shortcuts.

Wire into `groundSolidsFor` as `isForest: true`:

- Ground units: blocked / pushed out (same resolve path as walls/castles)
- Air units and projectiles: ignore
- Own/enemy buildings unchanged

`map.trees` (Grab Tree) remain separate points on the **roads**; they are not forest solids.

## Rendering (`render.js`)

Draw terrain under entities:

1. **Grass** — tiled green procedural pattern (subtle cell noise / shade variation), not a flat gradient fill.
2. **Roads** — dirt/sand bands along each curved centerline ± `laneHalf`; warmer browns, darker soft edges, faint center rut; silhouette slightly irregular (hand-drawn jitter on edges only — collision stays smooth curve + `laneHalf`).
3. **Forest** — over the forest region: dark undergrowth + overlapping procedural canopies (simple WC3-like crowns), dense enough to read as a wall of trees between lanes.
4. **Grab trees** — draw living `map.trees` as single trunks/crowns on the roads; dead trees as stump or omitted.

Palette target: Lordaeron Summer — green grass, beige-brown dirt road, dark green canopy.

## Movement

No new pathfinder. Existing soft lane pull + solid resolution must:

- Attract ground march toward `laneY(unit.lane, unit.x)` (not a fixed Y)
- Prevent midfield shortcuts via forest solids
- Leave air pathing unchanged

## Tests

- Ground unit placed in midforest cannot remain there / cannot cross between lanes through the forest; air can
- Forest region does not cover build-zone cells
- `laneY(0, midX)` and `laneY(1, midX)` are farther apart than at `baseFrontX`
- Grab Tree points lie on the curved road corridors
- Smoke: ground unit marches its lane to the enemy castle without cutting through forest

## Success criteria

- Midfield between roads looks like dense forest and blocks ground movement outside bases
- Grass / roads / trees read as WC3-inspired from a glance (still procedural)
- Roads and march paths gently curve and diverge at center
- Existing Grab Tree and base-wall gate behavior still work
