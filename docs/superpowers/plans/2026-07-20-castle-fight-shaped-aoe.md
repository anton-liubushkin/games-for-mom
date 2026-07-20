# Shaped AoE Implementation Plan

> **For agentic workers:** Implement tasks below. Spec: `docs/superpowers/specs/2026-07-20-castle-fight-shaped-aoe-design.md`. Frozen contract: `ShapeDesc` + FX `{ type: "shape", ... }`.

**Goal:** Reusable cone/line/expanding-cone/wave hit geometry + matching FX; migrate Flamegunner, frontal cleaves, Carrion/Fire Breath, line spell damage.

**Architecture:** Pure `js/engine/shapes.js` → query/damage helpers in `game.js` → `emitShapeFx` → `render.js` `drawFx`.

**Tech stack:** Existing castle-fight JS modules, `node --test`.

---

## File map

| File | Role |
|------|------|
| `castle-fight/js/engine/shapes.js` | **Create** — pure geometry |
| `castle-fight/tests/shapes.test.mjs` | **Create** — geometry fixtures |
| `castle-fight/js/engine/game.js` | Wire damage + waves + emitShapeFx |
| `castle-fight/js/render.js` | Draw `type: "shape"` FX |
| `castle-fight/tests/shaped-aoe.test.mjs` | Integration (line/cone hits) |
| Race JSON | Only if adding explicit `shape` fields (prefer adapters first) |

---

## Task A — Geometry module (Agent Geometry)

### A1. Failing geometry tests

Create `castle-fight/tests/shapes.test.mjs` covering:

- Cone: point on axis inside; point outside angle; point beyond range
- Capsule: point on segment inside; point beside beyond halfWidth; behind origin outside
- Expanding cone: wide tip includes side point; narrow base excludes same lateral offset near origin

### A2. Implement `shapes.js`

Export: `facingFromTo`, `pointInShape`, `shapeSearchRadius`, and kind-specific helpers if useful.

### A3. Game helpers + migrate damage

In `game.js` (or small `shaped-aoe.js` imported by game):

- `buildFacing`, `shapeFromAbility`, `unitsInShape`, `applyShapeDamage`, `emitShapeFx`
- Rewrite `applyLineDamage` / `applyLineSpellDamage` to capsule
- Frontal cleave / Carrion / Fire Breath → cone or expanding_cone
- Flamegunner path uses shaped geometry
- `spawnTravelingWave` + `tickTravelingWaves` if one ability needs it; else minimal stub tested

### A4. Integration tests

`shaped-aoe.test.mjs`: line hits behind primary; off-axis miss; frontal miss behind attacker.

### A5. Verify

`node --test tests/shapes.test.mjs tests/shaped-aoe.test.mjs tests/mech-audit.test.mjs`

---

## Task B — Visuals (Agent Visual) — parallel with A after A1 contract

### B1. `drawFx` for `type: "shape"`

In `render.js`:

- cone / expanding_cone: filled wedge or trapezoid along `ux,uy`
- capsule: stadium / thick segment
- wave: slab at `progress` + faint corridor
- alpha from life; side colors like other FX

### B2. Optional debug

If easy: when `emitShapeFx` fires, payload must match spec fields exactly so Geometry agent’s emit works without render changes later.

### B3. Smoke

Ensure mech mine FX still work; add assert in shaped-aoe test that shape FX present after Flamegunner/cleave once Geometry wires emit.

---

## Coordination

1. Geometry lands `emitShapeFx` writing the frozen payload even if draw is a no-op temporarily.
2. Visual lands draw for that payload independently.
3. Parent merges/fixes conflicts in `game.js` / `render.js` if both touch FX emit vs draw only (Visual should only edit `render.js` + tests that import render if needed).

**Constraint for Visual agent:** Prefer **only** `castle-fight/js/render.js` (+ tiny test). Do not rewrite damage logic.

**Constraint for Geometry agent:** Do not implement elaborate canvas art; call `emitShapeFx` with the contract.

---

## Done when

- [ ] Geometry tests green
- [ ] Line/frontal integration tests green  
- [ ] Mech audit still green
- [ ] Shape FX visible for migrated abilities (manual or FX presence assert)
- [ ] Spec field names unchanged
