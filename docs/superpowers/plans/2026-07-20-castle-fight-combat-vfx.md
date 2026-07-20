# Combat VFX Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Polish canvas combat visuals — distinct projectile silhouettes with short trails, family-tinted impacts/splash, and differentiated cast/buff/chain/shape FX — in a restrained WC3-like tone without a particle engine.

**Architecture:** Sample up to 5 trail points in `tickProjectiles`; emit short `impact` FX from `resolveProjectileImpact`; redraw projectile families and FX styles in `render.js`. Keep O(1) work per projectile.

**Tech Stack:** Existing castle-fight ES modules, Canvas 2D recording tests (`node --test`).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-20-castle-fight-combat-vfx-design.md`
- Tone: restrained WC3-like (warm metal / natural magic; no neon cyberpunk)
- No particle pool, sprites, screen shake, or audio
- Trail cap: **5** samples per projectile
- Magic orb must **not** reuse fireball art
- Do not change combat numbers / ability targeting — visuals and FX emits only
- Do not commit unless the user explicitly asks

---

## File map

| File | Role |
|------|------|
| `castle-fight/js/engine/projectiles.js` | Trail sampling in `tickProjectiles` / `createProjectile` init |
| `castle-fight/js/engine/game.js` | `emitImpactFx` + call from `resolveProjectileImpact`; optional `family` on splash |
| `castle-fight/js/render.js` | Trails, redraw projectile drawers, richer `drawFx` |
| `castle-fight/tests/projectiles.test.mjs` | Trail cap / sampling |
| `castle-fight/tests/combat-vfx.test.mjs` | **Create** — impact emit + canvas smoke for families |
| Existing FX tests | Stay green (`shape-fx-render`, `active-skills`, `building-abilities`) |

---

### Task 1: Trail buffer on projectiles

**Files:**
- Modify: `castle-fight/js/engine/projectiles.js`
- Modify: `castle-fight/tests/projectiles.test.mjs`

**Interfaces:**
- Consumes: existing `tickProjectiles` / `createProjectile`
- Produces: `p.trail` as `Array<{x:number,y:number}>` length ≤ 5; samples pushed after a move step

- [ ] **Step 1: Failing trail test**

Add to `tests/projectiles.test.mjs`:

```js
test("tickProjectiles samples a trail capped at 5 points", () => {
  const state = { projectiles: [] };
  createProjectile(state, { x: 0, y: 0 }, { x: 1000, y: 0 }, "player", {
    profileId: "bolt",
    speed: 200,
    guidance: "point",
    impact: "unit_if_near",
    payload: { intended: { type: "unit", id: "none" }, stats: { damage: 1 } },
  });
  for (let i = 0; i < 12; i += 1) {
    tickProjectiles(state, 0.05, () => {}, {});
  }
  const p = state.projectiles[0];
  assert.ok(p, "projectile still in flight");
  assert.ok(Array.isArray(p.trail), "trail exists");
  assert.ok(p.trail.length <= 5, "trail capped at 5");
  assert.ok(p.trail.length >= 2, "trail accumulated samples");
});
```

- [ ] **Step 2: Run — expect FAIL**

`cd castle-fight && node --test tests/projectiles.test.mjs`

- [ ] **Step 3: Implement sampling**

In `createProjectile`, init `trail: []` (or omit until first sample).

In `tickProjectiles`, after updating `p.x`/`p.y` (move branch only):

```js
p.trail ??= [];
p.trail.push({ x: p.x, y: p.y });
if (p.trail.length > 5) p.trail.splice(0, p.trail.length - 5);
```

Also sample once at spawn (optional): push `{x: from.x, y: from.y}` in `createProjectile`.

Update JSDoc to mention trail + `locateBuilding`.

- [ ] **Step 4: Run projectiles tests — expect PASS**

---

### Task 2: Distinct projectile silhouettes + trail draw

**Files:**
- Modify: `castle-fight/js/render.js` (`drawProjectile` and drawers)
- Create/Modify: `castle-fight/tests/combat-vfx.test.mjs`

**Interfaces:**
- Consumes: `p.trail`, `p.visual` / `p.kind`, `p.side`
- Produces: `drawProjectileTrail(ctx, p)` + updated drawers; export `drawProjectile` **or** keep private and test via recording if already exported — prefer testing through a small exported helper `projectileVisualFamily(p) => string` if needed for asserts without exporting drawers

- [ ] **Step 1: Recording test — magic ≠ fireball styles**

```js
// combat-vfx.test.mjs — mock ctx like shape-fx-render.test.mjs
import { drawFx } from "../js/render.js";
// If drawProjectile is not exported, export it for tests OR export
// resolveProjectileVisual(p) used by drawProjectile.

test("magic and fireball projectiles use different fill styles", () => {
  // Draw both via exported drawProjectile (export it from render.js)
  // Assert recorded fillStyle/strokeStyle strings differ and magic is not orange-fire dominant
});
```

Export `drawProjectile` from `render.js` for tests (named export).

- [ ] **Step 2: Run — expect FAIL** (magic currently uses `drawFireball`)

- [ ] **Step 3: Implement drawers + trail**

1. `drawProjectileTrail(ctx, p)` — polyline through `p.trail`, alpha by index, color by family/side.
2. Replace magic branch with `drawMagicOrb` (violet-blue gradient, not `#ff5a2e`).
3. Improve:
   - `drawArrow` — fletching marks
   - `drawBolt` — tapered spike + tip glow
   - `drawFireball` — keep fire palette; ember-ish trail color
   - `drawFrostOrb` — slight crystal facets (2–3 stroke lines)
   - `drawLightningBolt` — soft corona (wider translucent stroke under zigzag)
   - `drawRock` — irregular polygon (5–6 verts) instead of perfect circle; soft elliptical shadow under rock
4. Side tint helpers: `sideWarmth(side)` slight bias in trail/glow colors.
5. Call trail **before** body in `drawProjectile`.

Palette anchors (restrained):

| family | core | glow |
|--------|------|------|
| magic | `#7a5cff` / `#c8b6ff` | soft violet |
| fireball | keep current oranges | |
| frost | `#4aa8d8` / `#e8f7ff` | |
| lightning | `#9fd9ff` | |
| pierce | beige `#e8d9a8` | |
| siege | `#8b5a2b` | |

- [ ] **Step 4: Run combat-vfx + projectiles tests — PASS**

---

### Task 3: Impact FX emit + draw

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`resolveProjectileImpact`, helper near `spawnSplashFx`)
- Modify: `castle-fight/js/render.js` (`drawFx` branch `impact`)
- Modify: `castle-fight/tests/combat-vfx.test.mjs`
- Modify: `castle-fight/tests/projectiles.test.mjs` or combat-skills (emit assert)

**Interfaces:**
- Produces:

```js
function emitImpactFx(state, p) {
  state.fx.push({
    type: "impact",
    x: p.tx ?? p.x,
    y: p.ty ?? p.y,
    visual: p.visual || p.kind || "normal",
    side: p.side,
    r: Math.max(6, (p.radius ?? 4) * 2.2),
    life: 0.22,
    maxLife: 0.22,
  });
}
```

- Call at start of successful impact resolution:
  - After `spell_payload` `onImpact` returns (always emit — visual feedback even on miss/no-op is OK; **prefer emit once at the top of `resolveProjectileImpact` before early returns that skip payload**, or after payload for spell, and before return for AA paths). Spec: emit when projectile resolves. Simplest: call `emitImpactFx(state, p)` once at the **beginning** of `resolveProjectileImpact` for any projectile with a payload (covers AA + spells). Melee never goes through this.

- [ ] **Step 1: Test emit**

```js
test("resolveProjectileImpact emits an impact FX with projectile visual", async () => {
  // Use createGame + createProjectile + tick until resolve, or call resolve via fireAttack
  // Assert state.fx some type==="impact" with visual fireball/pierce/etc
});
```

Use existing game imports from projectiles tests / combat-skills helpers.

- [ ] **Step 2: FAIL then implement emit + `drawFx` impact**

`drawImpactFx`: short expanding ring + 4–6 radial spokes/shards colored by `fx.visual` (fire embers / ice / stone / spark / arcane). Life fade via `fx.life/fx.maxLife`.

Ensure `tickFx` grows/fades impact if needed (either fixed `r` with alpha-only, or grow like splash using `maxR`). Prefer alpha-only + slight `r` grow: set `maxR` and include `"impact"` in the grow list in `tickFx` beside splash.

- [ ] **Step 3: Tests PASS; full suite smoke `node --test tests/combat-vfx.test.mjs tests/projectiles.test.mjs`**

---

### Task 4: Splash / cast / buff / chain / shape polish

**Files:**
- Modify: `castle-fight/js/render.js` (`drawFx`, optionally `drawShapeFx`)
- Modify: `castle-fight/js/engine/game.js` (`spawnSplashFx` optional `family` arg)
- Modify: `castle-fight/tests/combat-vfx.test.mjs`, keep `shape-fx-render.test.mjs` green

**Interfaces:**
- `spawnSplashFx(state, x, y, radius, side, family?)` — `family` from `stats.attackType` or projectile visual when known
- Cast/buff/resurrection: distinct stroke **and** soft fill pulse (not identical purple rings)
  - cast: gold/amber
  - buff: teal/green
  - resurrection: white-gold
  - keep holy-power / purify hues; tighter alpha

- [ ] **Step 1: Tests that styles differ**

```js
test("cast and buff FX record different stroke colors", () => {
  const ctx = createRecordingContext();
  drawFx(ctx, { type: "cast", x: 0, y: 0, r: 20, life: 0.5, maxLife: 1, side: "player" });
  const castStyles = [...ctx.styles];
  ctx.styles.length = 0;
  drawFx(ctx, { type: "buff", x: 0, y: 0, r: 20, life: 0.5, maxLife: 1, side: "player" });
  assert.notDeepEqual(castStyles, ctx.styles);
});

test("splash family frost uses cooler stroke than default", () => { ... });
```

- [ ] **Step 2: Implement splash family colors + cast/buff differentiation + chain afterglow (second wider translucent stroke) + shape edge stroke slightly stronger**

Map splash family:

| family | rgba bias |
|--------|-----------|
| siege / earth | brown |
| fire / fireball / chaos | orange |
| frost / frost_orb | cyan |
| magic / spell_orb | violet |
| pierce | warm grey-gold |
| default | current side tint |

Pass family from `resolveProjectileImpact` when calling `spawnSplashFx` (from `p.visual` or `stats.attackType`).

- [ ] **Step 3: Run FX-related tests + full suite**

```bash
cd castle-fight && node --test tests/combat-vfx.test.mjs tests/shape-fx-render.test.mjs tests/active-skills.test.mjs tests/building-abilities.test.mjs tests/projectiles.test.mjs
cd castle-fight && node --test tests/*.mjs
```

Expected: all PASS.

---

### Task 5: Visual pass checklist + docs note

**Files:**
- Optional one-liner in `castle-fight/README.md` or skip if nothing to document
- Self-check against spec table (manual)

- [ ] **Step 1: Checklist against spec**

Confirm in code:

- [ ] magic ≠ fireball drawer
- [ ] trail ≤ 5
- [ ] impact FX type drawn
- [ ] cast ≠ buff colors
- [ ] splash families wired for AA siege/magic/pierce at least
- [ ] shape FX still path-based (not collapsed to circles)

- [ ] **Step 2: Full suite green**

`node --test tests/*.mjs` — record pass count in report.

- [ ] **Step 3: Stop; offer commit only if user asks**

---

## Spec coverage

| Spec item | Task |
|-----------|------|
| Trail buffer ≤5 | Task 1 |
| Distinct flight silhouettes + magic≠fire | Task 2 |
| Side tint | Task 2 |
| Impact FX emit + draw | Task 3 |
| Splash family / cast-buff-chain-shape polish | Task 4 |
| Full suite / non-goals | Task 5 |

## Self-review notes

- No TBD; splash `family` is optional with default side tint.
- `emitImpactFx` at resolve start may double-flash with splash for siege — acceptable (impact spark + splash ring) or skip impact when splash zones exist; **prefer both** for readability unless noisy — if noisy, skip impact when `zones.radius > 0`.
- Plan preference: emit impact always for unit_if_near hits; for ground_blast with splash, emit impact **and** splash (small spark at center).
