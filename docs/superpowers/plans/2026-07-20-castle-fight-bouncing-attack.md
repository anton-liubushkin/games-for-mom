# Bouncing Attack (mbounce) Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Sync bounce damage with hop missiles using CL-style targeting; numbers from `ua1f` / `udl1` / `utc1`.

**Architecture:** Extend map extract → author `bounceRange` on race abilities → rewrite `applyBounceAttack` to recurse like `applyChainLightning`.

**Tech stack:** Node tests, `game.js`, race JSON, `extract-cfde-map.mjs`.

---

### Task 1: Extract + race data

- Add `weaponType`, `bounceRange` (`ua1f`), `damageLossFactor` (`udl1`), `maxTargets` (`utc1`) to `summarizeObject`.
- Re-run extract; set `bounceRange` on all bouncing_* abilities; drop Energy Tower radius approximation note.

### Task 2: Runtime hop pipeline

- Rewrite `applyBounceAttack` / `spawnWeaponBounceHop` to pick next target on impact within `bounceRange * COMBAT_RANGE_SCALE`.
- Extend `bouncingAttackParams` to return `bounceRange`.

### Task 3: Tests

- Update bounce tests for ballistic hops + recursive range.
- Add/assert Bloodthirster uses `bounceRange: 450`.
- Full suite green.
