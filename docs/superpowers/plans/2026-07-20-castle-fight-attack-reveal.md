# Attack Reveal Flash Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an enemy commits an attack, briefly reveal a WC3-sized fog circle around the attacker for the victim’s side (ignores cliff occlusion).

**Architecture:** Add `pushAttackReveal` in `game.js` that upserts into `state.revealAreas` with `sourceKey`; call it from `fireAttack` after an attack is committed. Teach `fog.js` `isWorldVisible` / `punchVisionMask` to treat active reveal areas as occluder-ignoring vision.

**Tech Stack:** Node test runner, existing Castle Fight engine (`game.js`, `fog.js`).

## Global Constraints

- Radius `200 * COMBAT_RANGE_SCALE` (80 px); duration `3` s
- Flash ignores cliff occlusion
- Same attacker refreshes one flash via `sourceKey`
- Combat `pickTarget` stays independent of FoW
- No commit unless user asks

---

### Task 1: Reveal helper + fog wiring + tests

**Files:**
- Modify: `castle-fight/js/engine/game.js`
- Modify: `castle-fight/js/fog.js`
- Create/Modify: `castle-fight/tests/attack-reveal.test.mjs` (or extend `high-ground.test.mjs`)

**Interfaces:**
- Produces: `ATTACK_REVEAL_RADIUS_WU = 200`, `ATTACK_REVEAL_DURATION = 3`, `pushAttackReveal(state, attacker, victimSide)`, fog uses `state.revealAreas`

- [ ] **Step 1:** Failing tests for radius, flash visibility over ledge, refresh, no flash when idle
- [ ] **Step 2:** Implement `pushAttackReveal` + call from `fireAttack`
- [ ] **Step 3:** Wire reveal areas into `isWorldVisible` / `punchVisionMask`
- [ ] **Step 4:** Run `node --test tests/attack-reveal.test.mjs tests/high-ground.test.mjs`

---
