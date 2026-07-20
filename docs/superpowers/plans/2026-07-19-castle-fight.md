# Castle Fight Browser MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Playable browser Castle Fight: Human vs AI, 2 lanes, click-to-build, frozen Human snapshot, simple canvas graphics.

**Architecture:** Static `castle-fight/` folder; pure engine modules under `js/engine/`; Canvas render + UI; data in JSON; Node tests without DOM.

**Tech Stack:** Vanilla ES modules, Canvas 2D, Node test runner (`node --test` or plain assert scripts like mahjong).

## Global Constraints

- Client-only; no bundler; deployable as `heyanton.ru/games/castle-fight/`
- Russian UI copy
- No items/perks/caging/sync/online
- Build UX: select building → snap grid → LMB place; RMB/Esc/outside cancel
- AI personalities data-driven; ship `balanced` first, then enable random among implemented
- Human stats: frozen snapshot in `data/human.json` with `snapshotDate` / `sourcePatch`
- Deterministic castle tie-break: apply player→AI castle damage before AI→player in the same tick
- Clamp simulation `dt` (e.g. max 0.05s)

## File structure

```
castle-fight/
  index.html
  css/styles.css
  js/main.js
  js/render.js
  js/ui.js
  js/engine/game.js
  js/engine/map.js
  js/engine/economy.js
  js/engine/buildings.js
  js/engine/units.js
  js/engine/combat.js
  js/engine/ai.js
  data/human.json
  data/combat-table.json
  data/ai-personalities.json
  tests/combat.test.mjs
  tests/economy.test.mjs
  tests/units.test.mjs
  tests/ai.test.mjs
  tests/placement.test.mjs
  package.json
  README.md
```

Root `README.md`: add Castle Fight row.

---

### Task 1: Scaffold + combat table + Human snapshot

**Files:**
- Create: `castle-fight/package.json`, `castle-fight/README.md`, `castle-fight/data/combat-table.json`, `castle-fight/data/human.json`, `castle-fight/data/ai-personalities.json`
- Modify: `README.md` (games table)

**Interfaces:**
- Produces: JSON schemas consumed by later tasks

`combat-table.json`:
```json
{
  "attackTypes": ["normal", "pierce", "siege", "magic", "chaos", "spells", "hero"],
  "armorTypes": ["unarmored", "light", "medium", "heavy", "fortified", "hero"],
  "multiplier": {
    "normal": { "unarmored": 1.0, "light": 1.0, "medium": 1.5, "heavy": 1.0, "fortified": 0.7, "hero": 1.0 },
    "pierce": { "unarmored": 1.5, "light": 1.0, "medium": 0.75, "heavy": 1.5, "fortified": 0.35, "hero": 0.5 },
    "siege": { "unarmored": 1.0, "light": 1.0, "medium": 0.5, "heavy": 1.0, "fortified": 1.5, "hero": 0.5 },
    "magic": { "unarmored": 1.25, "light": 1.25, "medium": 1.0, "heavy": 0.75, "fortified": 0.4, "hero": 0.5 },
    "chaos": { "unarmored": 1.0, "light": 1.0, "medium": 1.0, "heavy": 1.0, "fortified": 1.0, "hero": 1.0 },
    "spells": { "unarmored": 1.0, "light": 1.0, "medium": 1.0, "heavy": 1.0, "fortified": 1.0, "hero": 0.7 },
    "hero": { "unarmored": 1.0, "light": 1.0, "medium": 1.0, "heavy": 1.0, "fortified": 0.5, "hero": 1.0 }
  }
}
```

`human.json` requirements:
- `snapshotDate`, `sourcePatch`, `sourceUrl`
- `buildings[]`: `id`, `name`, `hotkey`, `gold`, `lumber`, `role` (`melee|ranged|tank|air|aa|siege|support|tower|legendary`), `spawnUnitId` (nullable for pure support), `spawnInterval`, `isLegendary`, optional tower attack fields
- `units[]`: `id`, `name`, `hp`, `armor`, `armorType`, `damage`, `attackType`, `attackCooldown`, `range`, `moveSpeed`, `isAir`, `canAttackAir`, `canAttackGround`
- Cover near-full Human build menu (~12–16 buildings) from Compendium / public DE notes (Defender, Marksmen, Knight, Gryphon, Mortar, Artillery, Holy Warrior, Gjallarhorn, Energy Tower, Watch Tower, etc.). If live Compendium API unavailable, transcribe from public patch notes + Compendium UI and label honestly in README.

`ai-personalities.json`: include `balanced`, `spammer`, `banker`, `tunnel`, `sky` with weight fields from the spec; only `balanced` used until Task 6 enables random.

- [ ] **Step 1:** Create folder + `package.json` with `"type": "module"` and `"test": "node --test tests/*.test.mjs"`
- [ ] **Step 2:** Write the three data files + README documenting snapshot source
- [ ] **Step 3:** Update root README games table
- [ ] **Step 4:** Commit `docs` already written + scaffold data

```bash
git add castle-fight/data castle-fight/package.json castle-fight/README.md README.md
git commit -m "$(cat <<'EOF'
Add Castle Fight data scaffold and Human snapshot schema.

EOF
)"
```

---

### Task 2: Combat + economy engines (TDD)

**Files:**
- Create: `castle-fight/js/engine/combat.js`, `castle-fight/js/engine/economy.js`, `castle-fight/tests/combat.test.mjs`, `castle-fight/tests/economy.test.mjs`

**Interfaces:**
- Produces:
  - `damageAfterArmor(amount, attackType, armorType, table) -> number`
  - `createEconomy({ gold, lumber })`, `canAfford(eco, cost)`, `spend(eco, cost)`, `tickIncome(eco, buildingCount, dt, config)`, `grantBounty(eco, amount)`

- [ ] **Step 1:** Write failing combat tests (pierce vs fortified low; siege vs fortified high)
- [ ] **Step 2:** Implement `combat.js` until tests pass
- [ ] **Step 3:** Write failing economy tests (reject spend, income tick, tax grows with buildings)
- [ ] **Step 4:** Implement `economy.js` until tests pass
- [ ] **Step 5:** Commit

---

### Task 3: Map, buildings, units, game loop (TDD)

**Files:**
- Create: `castle-fight/js/engine/map.js`, `buildings.js`, `units.js`, `game.js`
- Create: `castle-fight/tests/units.test.mjs`, `castle-fight/tests/placement.test.mjs`

**Interfaces:**
- `createMap({ cols, rowsPerLane, laneGap })` → cells, lane Y positions, castle rects, player/ai build regions
- `isBuildable(map, side, cell)` 
- `laneForCell(map, cell)` → `0|1`
- `createGame(config)` → state with sides, buildings, units, economy, phase
- `selectBuilding(state, buildingId)`, `cancelPlacement(state)`, `tryPlace(state, side, cell)` 
- `tick(state, dt)` advances income, spawn, move, combat, castle HP, win

Placement rules from spec. Units move toward enemy castle on their lane; engage nearest valid enemy in range; damage castle in zone.

- [ ] **Step 1:** Failing tests: place building spends resources; cancel does not; spawn after interval; unit kills and damages castle; win condition
- [ ] **Step 2:** Implement map/buildings/units/game minimally to pass
- [ ] **Step 3:** Commit

---

### Task 4: AI `balanced` + personality hooks

**Files:**
- Create: `castle-fight/js/engine/ai.js`, `castle-fight/tests/ai.test.mjs`

**Interfaces:**
- `pickPersonality(list, rng) -> profile` (MVP may force `balanced`)
- `decideBuild(state, side, personality, humanData, rng) -> { buildingId, cell } | null`

`balanced`: prefer cheap early; counter enemy armor/air composition; ~50/50 lanes; skip if cannot afford or no cell.

- [ ] **Step 1:** Failing test: with gold and empty grid, returns valid building+cell
- [ ] **Step 2:** Implement ai.js
- [ ] **Step 3:** Commit

---

### Task 5: Canvas render + UI + shell

**Files:**
- Create: `castle-fight/index.html`, `css/styles.css`, `js/render.js`, `js/ui.js`, `js/main.js`

Wire start → match → end screens. HUD: gold/lumber, castle HP bars, AI personality label. Build panel from `human.json`. Placement ghost + grid. Input: LMB place, RMB/Esc/outside cancel.

- [ ] **Step 1:** HTML/CSS shell
- [ ] **Step 2:** `render.js` draws map/buildings/units/castles
- [ ] **Step 3:** `ui.js` + `main.js` game loop with clamped dt; AI tick ~1.5s
- [ ] **Step 4:** Manual smoke: `npm run serve`, play 1 match
- [ ] **Step 5:** Commit

---

### Task 6: Extra AI personalities + polish

**Files:**
- Modify: `js/engine/ai.js`, `js/main.js`, `data/ai-personalities.json`, tests

Enable random choice among implemented profiles (`balanced`, `spammer`, `banker`, `tunnel`, `sky`). Show label on HUD. Add README how-to-play.

- [ ] **Step 1:** Tests for `spammer` preferring cheap; `tunnel` same lane bias
- [ ] **Step 2:** Implement weight usage; random select at match start
- [ ] **Step 3:** README + root link polish
- [ ] **Step 4:** Full `npm test` + manual play
- [ ] **Step 5:** Commit

---

## Spec coverage check

| Spec item | Task |
|---|---|
| Solo vs AI Human mirror | 5–6 |
| Near-full Human snapshot | 1 |
| Gold/lumber income/taxes/bounty | 2–3 |
| Attack×armor | 2 |
| 2 lanes, one round, castle HP | 3 |
| Placement UX | 3, 5 |
| AI personalities hooks + balanced first | 4, 6 |
| Simple graphics | 5 |
| Node tests | 2–4, 6 |
| No items/perks/online | all |

## Execution note

User asked to implement immediately after the plan. Prefer **inline execution** in this session unless subagents are explicitly requested.
