# Castle Fight — Own-Building Pockets (Spawn Reachability + Eject)

## Goal

Prevent ground units from being trapped in closed pockets formed by **friendly** buildings (e.g. a 3×3 ring of towers with an empty center cell). Units must reach a lane corridor; spawns must not appear in unreachable courtyards.

Enemy building walls stay solid: units may attack them and carve a path (existing combat).

## Non-goals

- Making all own buildings permanently walk-through (production buildings already are)
- Full grid A* pathfinding for every march tick
- Changing enemy-building collision or aggro
- Air units (they ignore ground solids)

## Current behavior (problem)

- `productionSpawnPos` accepts any free point near the producer (not inside a solid pad).
- Own **production** buildings are walk-through; own **towers / supports** are full pathing solids.
- A free courtyard enclosed by own solids is a valid spawn and a soft lock: no path to the road, and own buildings are not attack targets.

## Design

### 1. Reachability predicate

A ground point `(x, y)` is **lane-reachable** for side `S` when a clearance-aware flood (BFS / Dijkstra on a coarse grid) can reach any point on either lane corridor centerline (`laneYAt` ± small band) without entering expanded solid AABBs.

Solids for this check (same spirit as spawn blocking, not production walk-through):

- All buildings (both sides), including own producers for spawn/eject topology
- Both castles, base walls, forests

Pad = `PATH_CLEARANCE_PAD` (unit radius + 1), matching chase clearance.

Grid step: on the order of `cellSize / 4` (or similar) — coarse enough to be cheap, fine enough that a unit-width gap remains open and a sub-clearance pinch stays closed.

Search budget: capped radius / node count around the query point (spawn ring / eject neighborhood). If the budget is exhausted without hitting a lane, treat as **unreachable** (fail closed for spawn).

### 2. Spawn filter

In `productionSpawnPos`, after a candidate passes `pointBlockedBySolids`, also require `isLaneReachable(state, x, y, building.side)`.

Prefer candidates that are reachable; if the shortlist would be empty, fall back to the best reachable point found by expanding search (wider rings / lane-directed samples). Only if nothing is reachable should we keep today’s hard fallback (field-facing offset) — that case is pathological (fully walled base); eject (below) will still help living units.

Call to Arms / multi-spawn slots use the same filtered list.

### 3. Soft eject for trapped units

If a ground unit’s position is not lane-reachable through the solid set above **and** the enclosing blockers are predominantly own-side buildings (no useful enemy wall to attack through), once per stall / periodic check:

- Pick the nearest lane-reachable free point (prefer building’s march lane, then either lane).
- Nudge or teleport the unit there (prefer smooth multi-frame push along the eject vector; one-shot snap is acceptable if the pocket is fully sealed).

Do **not** eject when the unit is merely pathing around solids with an open detour — only when reachability fails.

Enemy-only or mixed seals: no eject; unit keeps chasing / attacking enemy structures.

### 4. Own collision unchanged

Keep `groundSolidsFor`: own non-production buildings remain solid. Production stays walk-through. No permanent ghosting through towers.

## Tests

1. **Hollow 3×3 (or 2×2 ring) of own watch towers** — center cell free but enclosed: `productionSpawnPos` from a producer in/near the ring must not place a unit in the courtyard; spawn lands outside with lane reachability.
2. **Open roadside spawn** — existing roadside / pocket→road tests still pass.
3. **Unit placed in enclosed own courtyard** — after eject path runs, unit is lane-reachable (on or beside a road) and not still inside the pocket.
4. **Enemy tower ring** — unit inside may remain / attack; no friendly eject that deletes the siege situation.

## Acceptance

- Building a friendly closed pocket does not soft-lock trainees in the middle.
- Towers still block movement and shape the battlefield for allies.
- Enemy walls remain carve-able via combat.
- Full `npm test` green.
