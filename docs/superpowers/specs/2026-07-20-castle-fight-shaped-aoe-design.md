# Castle Fight — Shaped AoE (cone / line / wave) Design

**Date:** 2026-07-20  
**Status:** Approved for implementation (user: plan + parallel geometry/visual agents, reusable API for units & buildings)

## Problem

Most AoE damage is implemented as **circles** (`nearbyUnits`) with an optional forward half-plane. Tooltips and data often describe **cones**, **lines**, **frontal cleaves**, and **traveling waves**, but:

- Hit selection does not match those shapes.
- FX are expanding rings, so visuals also lie.

Examples: Flamegunner line, Shredder frontal cleave, Carrion Swarm / Fire Breath / Fan of Spikes “cones”, Infernal Tank line spell, some tower patterns.

## Goals

1. **Reusable geometry + damage API** usable by unit attacks, unit actives, building actives, and towers.
2. **Matching FX** drawn from the same shape descriptor (one source of truth).
3. **Migrate** the worst offenders first; keep circle splash rings for true splash.

## Non-goals (v1)

- Pixel-perfect WC3 collision meshes.
- Full particle systems / sprite sheets.
- Rewriting every race ability in one pass (migrate high-traffic paths; leave a clear adapter for the rest).

## Shape model

All shapes are axis-free 2D primitives in world space. Distances use existing `COMBAT_RANGE_SCALE` / `scaledAoeRadius` conventions (authored diameters → radii where that convention already applies).

### Shared descriptor (`ShapeDesc`)

```ts
type ShapeKind = "circle" | "cone" | "capsule" | "expanding_cone";

type ShapeDesc = {
  kind: ShapeKind;
  ox: number; // origin x
  oy: number; // origin y
  ux: number; // unit facing x (length 1)
  uy: number; // unit facing y
  range: number; // forward length
  // circle:
  radius?: number;
  // cone (angular wedge):
  halfAngle?: number; // radians
  // capsule / line strip:
  halfWidth?: number;
  // expanding_cone (flamethrower / breath): width at origin and at range tip
  startHalfWidth?: number;
  endHalfWidth?: number;
};
```

**Facing** is always derived from:

1. Attacker → primary target, else
2. Attacker march / castle-forward vector, else
3. Side default (+x player / −x AI).

### Geometry rules

| Kind | Point is inside when… |
|------|------------------------|
| `circle` | distance to origin ≤ radius |
| `cone` | forward distance ∈ [0, range] **and** angle to facing ≤ halfAngle |
| `capsule` | distance to segment origin→origin+facing×range ≤ halfWidth |
| `expanding_cone` | forward distance t ∈ [0, range], lateral |offset| ≤ lerp(startHalfWidth, endHalfWidth, t/range) |

Broad-phase: `shapeSearchRadius(desc)` returns a circle radius large enough to contain the shape; callers still use `nearbyUnits` then filter with `pointInShape`.

### Traveling wave (runtime, not a static ShapeDesc)

A **wave** is a short-lived world entity:

```ts
{
  id, side, sourceId,
  shape: ShapeDesc, // usually expanding_cone or capsule with short range “slab”
  speed,            // world units / sec along facing
  traveled,         // how far the front has moved
  maxTravel,
  damage, damageKind, // weapon | spell
  hitIds: Set,      // each unit damaged at most once
  life,             // for FX
}
```

Each tick: advance `traveled` by `speed * dt`; build a thin slab (capsule or expanding slice) at the front; damage new victims; emit/update FX with `progress = traveled / maxTravel`.

Static frontal cones (Flamegunner-style “burn in front of me”) are **instant** `expanding_cone` / `cone` — no travel entity.

## Engine API (`js/engine/shapes.js`)

Pure functions (no game state):

- `facingFromTo(ox, oy, tx, ty) → { ux, uy, len }`
- `pointInShape(px, py, desc) → boolean`
- `shapeSearchRadius(desc) → number`
- `lerp`, helpers as needed

Game integration (`game.js` or thin `shaped-aoe.js`):

- `buildFacing(state, source, primary?) → { ux, uy }`
- `shapeFromAbility(ability, origin, facing) → ShapeDesc`  
  Reads authored fields: `shape`, `halfAngle` / `coneAngle`, `lineWidth`, `startWidth`/`endWidth`, `radius`/`range`, `area: "front"`.
- `unitsInShape(state, desc, { side, excludeId, groundOnly }) → Unit[]`
- `applyShapeDamage(state, sourceSide, desc, { damage, attackType?, spell?, excludeId, skipReactive })`
- `emitShapeFx(state, desc, { side, life, waveProgress? })`
- `spawnTravelingWave(state, …)` + `tickTravelingWaves(state, dt)`

### Data conventions (additive, backward compatible)

Prefer explicit:

```json
{
  "shape": "expanding_cone",
  "range": 150,
  "startWidth": 40,
  "endWidth": 160
}
```

Adapters map legacy fields:

| Legacy | Maps to |
|--------|---------|
| `line_damage` + `radius` | `capsule` from attacker through/behind primary, length≈radius, halfWidth from tip or default |
| `line_damage` + `lineWidth` | `capsule`, halfWidth = scaled(lineWidth) |
| `area: "front"` cleave | `cone` or `expanding_cone` with halfAngle default (~60°) or widths from radius |
| Carrion / Fire Breath front | `expanding_cone` or angular `cone` |
| Fan of Spikes (nova text vs cone tip) | keep **circle** unless tip clearly says cone; document choice |
| True `splash_damage` rings | **unchanged** circles |

Defaults when angle/widths missing: document in code (`DEFAULT_CLEAVE_HALF_ANGLE`, etc.); do not invent CFDE numbers when object data exists.

## Visual API (`render.js`)

FX payload (same descriptor fields + presentation):

```ts
{
  type: "shape",
  kind: "cone" | "capsule" | "expanding_cone" | "wave",
  ox, oy, ux, uy, range,
  halfAngle?, halfWidth?, startHalfWidth?, endHalfWidth?,
  progress?: number, // 0..1 wave front
  life, maxLife, side
}
```

`drawFx`:

- Fill + stroke wedge / capsule / trapezoid in facing direction.
- Alpha from `life/maxLife`.
- Side tint (player green / AI red), no heavy glow.

Wave: draw the advancing slab + faint trail of the full corridor.

## Migration priority (v1)

1. Pure `shapes.js` + unit tests (geometry only).
2. Wire `applyLineDamage` / `applyLineSpellDamage` → capsule.
3. Wire frontal `applyCleave` / Shredder / Fire Breath / Carrion → cone or expanding_cone.
4. Flamegunner `line_damage` → expanding_cone or capsule (match tip: line in front).
5. FX for `type: "shape"`; replace ring FX for those paths.
6. Traveling wave entity for 1–2 clear wave abilities (e.g. Lightning Wave / Carrion if data fits); else stub + one test ability.

Buildings/towers: same `applyShapeDamage` / `emitShapeFx` entry points when their abilities declare `shape`.

## Testing

- Geometry: point-in-shape fixtures (in/out/edge) for cone, capsule, expanding_cone.
- Integration: Flamegunner hits unit behind primary on line, not a side unit off-axis; frontal cleave misses unit behind attacker.
- Wave: unit hit once while wave passes.
- FX: smoke test that `state.fx` contains `type: "shape"` with expected kind after those attacks.

## Parallel work split

| Agent | Owns | Depends on |
|-------|------|------------|
| **Geometry** | `shapes.js`, tests, damage wiring, wave tick | Frozen `ShapeDesc` + FX emit helper signature |
| **Visual** | `drawFx` for `type: "shape"`, optional debug outline | Same FX payload schema; can land before/with wiring |

Contract freeze is this document’s ShapeDesc + FX payload. No inventing alternate field names in either agent.
