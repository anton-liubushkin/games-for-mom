# Own-Building Pockets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop ground units from spawning into or staying trapped in closed pockets of friendly buildings; keep enemy walls carve-able via combat.

**Architecture:** Coarse clearance BFS (`isLaneReachable`) shared by spawn filtering and soft eject. Own non-production buildings stay solid; production stays walk-through for chase. Spawn/eject topology treats all buildings as blockers.

**Tech Stack:** Node test runner, existing `castle-fight/js/engine/game.js` pathing helpers.

**Spec:** `docs/superpowers/specs/2026-07-21-castle-fight-own-building-pockets-design.md`

## Global Constraints

- Pad = `PATH_CLEARANCE_PAD` for reachability.
- Fail closed for spawn when search budget exhausted.
- No permanent walk-through of own towers.
- Enemy-sealed pockets: no friendly eject.
- English comments / test names; `npm test` green.

## File map

- Modify: `castle-fight/js/engine/game.js` — reachability BFS, spawn filter, eject hook
- Test: `castle-fight/tests/building-footprint.test.mjs` (or new `own-building-pockets.test.mjs`)

---

### Task 1: Lane reachability helper + hollow-ring spawn test

**Files:**
- Modify: `castle-fight/js/engine/game.js`
- Test: `castle-fight/tests/own-building-pockets.test.mjs`

**Interfaces:**
- Produces: `export function isLaneReachable(state, x, y, options?)` → `boolean`
- Produces: solids helper for topology (all buildings + castles + walls + forests)

- [x] **Step 1:** Write failing tests: hollow own-tower ring — center not reachable; open roadside point reachable; `productionSpawnPos` must not land in courtyard.
- [x] **Step 2:** Run tests — expect fail.
- [x] **Step 3:** Implement BFS + wire into `productionSpawnPos`.
- [x] **Step 4:** Tests green; roadside spawn tests still pass.

### Task 2: Soft eject from own pockets

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`moveUnitToward` stall path or periodic resolve)
- Test: `castle-fight/tests/own-building-pockets.test.mjs`

**Interfaces:**
- Produces: `ejectUnitFromOwnPocket(state, unit)` or integrate into stall recovery
- Consumes: `isLaneReachable`, nearest reachable sample toward lane

- [x] **Step 1:** Failing test — unit in own courtyard becomes lane-reachable after movement ticks; enemy ring does not eject.
- [x] **Step 2:** Implement eject when not lane-reachable and seal is own-dominated.
- [x] **Step 3:** Full `npm test`.

---
