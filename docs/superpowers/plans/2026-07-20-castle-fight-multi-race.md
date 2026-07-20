# Multi-Race Implementation Plan

> **For agentic workers:** Implement task-by-task. Use dual-roster + fetch script first, then skills coverage.

**Goal:** All 14 CFDE races selectable; AI random race; icons + stats; full skill runtime.

**Architecture:** Snapshot script → `data/<race>.json` + icons; `createGame` per-side rosters; race picker UI; skill catalog closure.

**Tech Stack:** Vanilla JS, node scripts, CFDE HTTP API, canvas game.

## Global Constraints

- AI race may equal player race.
- Do not overwrite curated `data/human.json`.
- Comments/commits in English; user-facing UI in Russian.
- Full ability runtime required (no permanent stubs).

---

### Task 1: Fetch script + race snapshots + icons

**Files:**
- Create: `scripts/fetch-races.mjs`
- Create: `data/races.json`, `data/orc.json`, … (all except human overwrite)
- Create/update: `assets/icons/*.webp`

- [ ] Fetch `/api/meta/races` and each race
- [ ] Convert entries → buildings/upgrades/units schema
- [ ] Merge bounty from `cfde-map-extract.json`
- [ ] Download icons
- [ ] Write `data/races.json` index

### Task 2: Dual-roster engine

**Files:**
- Modify: `js/engine/game.js`, `js/engine/ai.js`, `js/engine/economy.js`, callers
- Test: adapt `createGame({ playerRace, aiRace })`

### Task 3: Race select UI + boot

**Files:**
- Modify: `index.html`, `css/styles.css`, `js/main.js`, `js/ui.js`

### Task 4: Skill inventory + runtime coverage

**Files:**
- Modify: `js/engine/skills.js`, `js/engine/game.js`
- Create: ability parser in fetch script; tests for new mechanics

### Task 5: Verification

- [ ] `npm test`
- [ ] Manual: pick race, AI other/same, buildings spawn, icons load
