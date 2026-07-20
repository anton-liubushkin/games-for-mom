# Spell Missile Family Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Firebolt, Frost Bolt / Greater Frost Bolt, and Chain Lightning onto `createProjectile` + `spell_payload` via a shared `castSpellMissile` helper, with flight-time impact parity and unchanged numbers/targeting.

**Architecture:** Extend `projectiles.js` home guidance for buildings + optional `fireball` profile; add `castSpellMissile` in `game.js`; rewrite the four ability paths to spawn missiles whose payloads run today’s effect logic; update tests to drain `state.projectiles` where a single short tick is no longer enough.

**Tech Stack:** Existing castle-fight ES modules, canvas primitives in `render.js`, `node --test`.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-07-20-castle-fight-spell-missiles-design.md`
- Do **not** change Solar Strike, Light Beam, Discharge, Touch of Pain
- Firebolt target pool stays **units-only** (`enemyUnits`)
- Speeds: `profile.speedWu * COMBAT_RANGE_SCALE`
- AA stays point-target; only these spell paths gain home/pierce flight
- Prefer English comments/commits; answer the user in Russian when chatting
- Do not commit unless the user explicitly asks (ignore habitual commit steps if user forbids commits)

---

## File map

| File | Role |
|------|------|
| `castle-fight/js/engine/projectiles.js` | `fireball` profile; home retarget for `building` via `locateBuilding` |
| `castle-fight/js/engine/game.js` | `castSpellMissile`; rewrite Firebolt / Frost bolts / Chain Lightning; pass `locateBuilding` into tick |
| `castle-fight/js/render.js` | Draw `visual === "fireball"` (reuse/adapt `drawFireball`) |
| `castle-fight/tests/projectiles.test.mjs` | Home-on-building + fireball profile smoke |
| `castle-fight/tests/elf-abilities.test.mjs` | Drain projectiles for Firebolt (and Chain if needed) |
| `castle-fight/tests/northern-frost-bolt.test.mjs` | Drain projectiles after cast |
| `castle-fight/tests/combat-skills.test.mjs` | Confirm `fireAndResolve` still drains chain hops (likely already OK) |
| `docs/superpowers/shaped-aoe-audits/elf.md` / `northern.md` | One-line wiring notes (optional, fold into last task) |

---

### Task 1: Projectile home-for-buildings + `fireball` profile

**Files:**
- Modify: `castle-fight/js/engine/projectiles.js`
- Modify: `castle-fight/js/render.js` (`drawProjectile`)
- Modify: `castle-fight/tests/projectiles.test.mjs`
- Modify: `castle-fight/js/engine/game.js` (only the `tickProjectiles` wrapper that passes locate callbacks)

**Interfaces:**
- Consumes: existing `createProjectile`, `tickProjectiles(state, dt, resolveImpact, { locateUnit })`
- Produces:
  - `MISSILE_PROFILES.fireball = { speedWu, radius, life, visual: "fireball", kind: "fireball", guidance: "point", impact: "spell_payload" }`
  - `tickProjectiles(..., { locateUnit, locateBuilding })` retargets when `payload.intended.type === "building"`

- [ ] **Step 1: Extend failing tests in `projectiles.test.mjs`**

Add (adapt imports to match the file’s existing helpers):

```js
test("fireball profile exists with spell_payload impact", () => {
  const p = getMissileProfile("fireball");
  assert.equal(p.visual, "fireball");
  assert.equal(p.impact, "spell_payload");
  assert.ok(p.speedWu > 0);
});

test("home guidance retargets a living building", () => {
  // Minimal state: projectiles array + one building that moves between ticks
  const building = { id: "b1", x: 100, y: 50, hp: 100 };
  const state = {
    projectiles: [],
    // locateBuilding closure will read this mutable object
  };
  createProjectile(state, { x: 0, y: 50 }, { x: 100, y: 50 }, "player", {
    profileId: "fireball",
    speed: 1000,
    guidance: "home",
    impact: "spell_payload",
    payload: {
      intended: { type: "building", id: "b1" },
      onImpact: () => {},
    },
  });
  building.x = 140;
  tickProjectiles(state, 0.01, () => {}, {
    locateBuilding: (_s, id) => (id === "b1" && building.hp > 0 ? building : null),
  });
  assert.equal(state.projectiles[0].tx, 140);
});
```

- [ ] **Step 2: Run tests — expect FAIL**

Run: `cd castle-fight && node --test tests/projectiles.test.mjs`  
Expected: FAIL on missing `fireball` and/or building home retarget.

- [ ] **Step 3: Implement profile + home building in `projectiles.js`**

In `PROJECTILE_SPEED_WU` / `MISSILE_PROFILES`, add:

```js
fireball: {
  speedWu: PROJECTILE_SPEED_WU.magic, // or dedicated ~3500 if preferred; keep finite > 0
  radius: 5.5,
  life: 2.8,
  visual: "fireball",
  kind: "fireball",
  guidance: "point",
  impact: "spell_payload",
},
```

Update `tickProjectiles`:

```js
export function tickProjectiles(state, dt, resolveImpact, { locateUnit, locateBuilding } = {}) {
  // ...
  if (p.guidance === "home" && p.payload?.intended) {
    const { type, id } = p.payload.intended;
    let live = null;
    if (type === "unit" && locateUnit) live = locateUnit(state, id);
    if (type === "building" && locateBuilding) live = locateBuilding(state, id);
    if (live && live.hp > 0) {
      p.tx = live.x;
      p.ty = live.y;
    }
  }
  // ... rest unchanged
}
```

- [ ] **Step 4: Wire `locateBuilding` from `game.js` tick wrapper**

Find `function tickProjectiles(state, dt)` that calls `tickProjectilesCore`. Pass:

```js
locateBuilding: (game, id) => {
  for (const side of ["player", "ai"]) {
    const b = game[side]?.buildings?.find((x) => x.id === id && x.hp > 0);
    if (b) return b;
  }
  return null;
},
```

- [ ] **Step 5: Render `fireball` visual**

In `drawProjectile`, before the generic magic branch:

```js
if (visual === "fireball" || kind === "fireball") {
  drawFireball(ctx, 0, 0, (p.radius ?? 5.5) * 1.2);
}
```

- [ ] **Step 6: Re-run `tests/projectiles.test.mjs` — expect PASS**

---

### Task 2: `castSpellMissile` helper + Firebolt

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`tryFirebolt`, new helper near other spell missile helpers)
- Modify: `castle-fight/tests/elf-abilities.test.mjs`

**Interfaces:**
- Consumes: `createProjectile`, `getMissileProfile`, `COMBAT_RANGE_SCALE`, `indexedUnit`
- Produces:

```js
function castSpellMissile(state, {
  from,          // { x, y }
  target,        // entity with x,y,id (+ side for buildings)
  side,
  profileId,     // string
  guidance = "home",
  intendedType,  // "unit" | "building" — default "unit"
  onImpact,      // (state, projectile) => void
  overrides = {},
})
```

- [ ] **Step 1: Update Firebolt test to drain projectiles**

In `tests/elf-abilities.test.mjs`, change the Firebolt test body after spawn to:

```js
tick(state, 0.05);
for (let i = 0; i < 60 && state.projectiles?.length; i += 1) {
  tick(state, 0.05);
}
// then existing asserts on damage + burn
```

(If the test uses `advance(state, 2)`, either keep a long `advance` **or** replace with explicit drain; prefer drain so the test documents ballistic timing.)

- [ ] **Step 2: Run Firebolt test — may still PASS on instant path; if already failing on burn timing, note it**

Run: `cd castle-fight && node --test tests/elf-abilities.test.mjs --test-name-pattern="Firebolt"`

- [ ] **Step 3: Add `castSpellMissile` and rewrite `tryFirebolt`**

```js
function castSpellMissile(state, opts) {
  const {
    from,
    target,
    side,
    profileId,
    guidance = "home",
    intendedType = "unit",
    onImpact,
    overrides = {},
  } = opts;
  if (!from || !target || typeof onImpact !== "function") return null;
  const profile = getMissileProfile(profileId);
  const speed =
    overrides.speed ?? profile.speedWu * COMBAT_RANGE_SCALE;
  return createProjectile(
    state,
    from,
    { x: target.x, y: target.y },
    side,
    {
      profileId,
      speed,
      guidance,
      impact: "spell_payload",
      visual: overrides.visual ?? profile.visual,
      kind: overrides.kind ?? profile.kind,
      radius: overrides.radius ?? profile.radius,
      life: overrides.life,
      payload: {
        intended: { type: intendedType, id: target.id },
        onImpact,
      },
    },
  );
}

function tryFirebolt(state, caster, ability) {
  const target = pickRandomLiving(enemyUnits(state, caster.side), state.rng);
  if (!canCast(state, caster, ability, target != null)) return false;
  commitActiveAbilityCast(caster, ability);
  const damage = abilitySpellDamage(ability) || 75;
  const burnDuration =
    Number(ability.burnDuration) ||
    abilityNumericFromText(ability, [/burns?\s+for\s+(\d+(?:\.\d+)?)\s*sec/i]) ||
    4;
  const burnDps =
    Number(ability.burnDps) ||
    abilityNumericFromText(ability, [
      /(\d+(?:\.\d+)?)\s+additional\s+damage\s+per\s+second/i,
    ]) ||
    25;
  castSpellMissile(state, {
    from: caster,
    target,
    side: caster.side,
    profileId: "fireball",
    intendedType: "unit",
    onImpact: (game, projectile) => {
      const victim = indexedUnit(game, projectile.payload.intended.id);
      if (!victim || victim.hp <= 0) return;
      applySpellDamage(game, caster.side, damage, victim);
      if (!hasCcImmunity(unitStats(game, victim))) {
        victim.statuses ??= {};
        victim.statuses.burn = {
          remaining: Math.max(
            Number(victim.statuses.burn?.remaining) || 0,
            burnDuration,
          ),
          dps: burnDps,
          sourceSide: caster.side,
        };
      }
      emitSkillFx(game, "cast", caster, victim, 24);
    },
  });
  return true;
}
```

- [ ] **Step 4: Run Firebolt test — expect PASS**

Run: `cd castle-fight && node --test tests/elf-abilities.test.mjs --test-name-pattern="Firebolt"`

- [ ] **Step 5: Optionally refactor Lightning Wave / Frost Volley to call `castSpellMissile`** only if it shrinks code without behavior change; **not required** for this task’s green bar.

---

### Task 3: Frost Bolt / Greater Frost Bolt ballistic impact

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`tryFreezeStructure`)
- Modify: `castle-fight/tests/northern-frost-bolt.test.mjs`

**Interfaces:**
- Consumes: `castSpellMissile` (Task 2), `locateBuilding` (Task 1)
- Produces: same freeze/chaos/AoE semantics deferred to missile impact

- [ ] **Step 1: Update northern frost bolt tests to drain projectiles**

After each `tick(state, 0.1)` that expects damage, add:

```js
for (let i = 0; i < 80 && state.projectiles?.length; i += 1) {
  tick(state, 0.05);
}
```

Apply to both Frost Bolt and Greater Frost Bolt tests.

- [ ] **Step 2: Run northern frost tests — expect FAIL** (no damage after single cast tick once effects move to impact *or* PASS if drain is enough and code still instant — next step moves logic)

Run: `cd castle-fight && node --test tests/northern-frost-bolt.test.mjs`

- [ ] **Step 3: Rewrite `tryFreezeStructure` to spawn missile**

Keep candidate selection + `canCast` + `commitActiveAbilityCast` at cast time. Move energy-shield / freeze / AoE body into `onImpact`.

```js
function tryFreezeStructure(state, building, ability) {
  const enemySide = building.side === "player" ? "ai" : "player";
  const candidates = state[enemySide].buildings.filter((b) => b.hp > 0);
  const target = pickRandomLiving(candidates, state.rng);
  if (!canCast(state, building, ability, target != null)) return false;
  commitActiveAbilityCast(building, ability);

  const damage = Number(ability.damage) || abilitySpellDamage(ability) || 50;
  const freezeDuration = Number(ability.freezeDuration) || 10;
  const aoeRaw = Number(ability.radius) || 0;

  castSpellMissile(state, {
    from: building,
    target,
    side: building.side,
    profileId: "frost_orb",
    intendedType: "building",
    onImpact: (game) => {
      const live = game[enemySide].buildings.find(
        (b) => b.id === target.id && b.hp > 0,
      );
      if (!live) return;

      const freezeBuilding = (b) => {
        if (resolveEnergyShieldHit(game, b) === "blocked") return;
        b.statuses ??= {};
        b.statuses.disabled = Math.max(
          Number(b.statuses.disabled) || 0,
          freezeDuration,
        );
        applyDamageToTarget(
          game,
          building.side,
          { damage, attackType: "chaos" },
          { type: "building", id: b.id, side: b.side },
        );
      };

      if (resolveEnergyShieldHit(game, live) === "blocked") {
        emitSkillFx(game, "buff", building, live, 28);
        return;
      }
      freezeBuilding(live);

      if (aoeRaw > 0) {
        const radius = scaledSkillAoeRadius(
          game,
          aoeRaw,
          "castRange",
          building.side,
        );
        for (const b of game[enemySide].buildings) {
          if (b.id === live.id || b.hp <= 0) continue;
          if (dist2(live.x, live.y, b.x, b.y) > radius) continue;
          freezeBuilding(b);
        }
        for (const unit of nearbyUnits(game, live.x, live.y, radius)) {
          if (unit.side === building.side || unit.hp <= 0) continue;
          if (dist2(live.x, live.y, unit.x, unit.y) > radius) continue;
          if (resolveEnergyShieldHit(game, unit) === "blocked") continue;
          const landed = applySpellDamage(game, building.side, damage, unit);
          if (
            landed &&
            unit.hp > 0 &&
            !hasCcImmunity(unitStats(game, unit))
          ) {
            unit.statuses ??= {};
            unit.statuses.stun = Math.max(
              Number(unit.statuses.stun) || 0,
              freezeDuration,
            );
          }
        }
        emitSkillFx(game, "cast", building, live, radius);
      } else {
        emitSkillFx(game, "cast", building, live, 28);
      }
    },
  });
  return true;
}
```

Note: primary shield check is on impact (tooltip “on impact”). Do not double-call `resolveEnergyShieldHit` on primary inside `freezeBuilding` after an early blocked return — structure the code so primary is checked once.

- [ ] **Step 4: Run northern frost tests — expect PASS**

Run: `cd castle-fight && node --test tests/northern-frost-bolt.test.mjs`

---

### Task 4: Chain Lightning pierce missiles

**Files:**
- Modify: `castle-fight/js/engine/game.js` (`applyChainLightning`; reuse hop pattern from `spawnLightningPierceMissile`)
- Verify: `castle-fight/tests/combat-skills.test.mjs`, `castle-fight/tests/elf-abilities.test.mjs` (Sorceress chain), `castle-fight/tests/human-parity.test.mjs`

**Interfaces:**
- Consumes: `castSpellMissile` or existing `spawnLightningPierceMissile` pattern
- Produces: ballistic hops with `firstTargetDamage`, `damageReductionPerBounce`, `maxTargets`, `bounceRange * COMBAT_RANGE_SCALE`

- [ ] **Step 1: Run existing Chain Lightning suite (baseline)**

Run:

```bash
cd castle-fight && node --test tests/combat-skills.test.mjs --test-name-pattern="Chain Lightning"
```

Expected: PASS on current instant implementation.

- [ ] **Step 2: Rewrite `applyChainLightning` to spawn first hop**

Replace the instant for-loop with a hop spawner. Prefer generalizing `spawnLightningPierceMissile` to accept `{ damage, damageAfterHit }` or pass decreasing damage explicitly:

```js
function applyChainLightning(state, sourceSnapshot, primary, ability) {
  const maxTargets = Math.max(1, Number(ability.maxTargets) || 1);
  const bounceRange = Math.max(
    0,
    (Number(ability.bounceRange) || 0) * COMBAT_RANGE_SCALE,
  );
  const reduction = Math.max(
    0,
    Math.min(1, Number(ability.damageReductionPerBounce) || 0),
  );
  const firstDamage = Math.max(0, Number(ability.firstTargetDamage) || 0);
  if (!(firstDamage > 0) || !primary) return;

  const visited = new Set();
  const spawnHop = (from, target, damage, hopsRemaining) => {
    castSpellMissile(state, {
      from,
      target,
      side: sourceSnapshot.side,
      profileId: "lightning",
      intendedType: "unit",
      onImpact: (game, projectile) => {
        const victim = indexedUnit(game, projectile.payload.intended.id);
        if (!victim || victim.hp <= 0) return;
        spawnChainLightningFx(
          game,
          { x: projectile.sx, y: projectile.sy },
          victim,
          sourceSnapshot.side,
        );
        applySpellDamage(game, sourceSnapshot.side, damage, victim);
        visited.add(victim.id);
        const left = hopsRemaining - 1;
        if (left <= 0 || !(bounceRange > 0)) return;
        const nextAmount = damage * (1 - reduction);
        // Same candidate filter/sort as current applyChainLightning
        const candidates = nearbyUnits(game, victim.x, victim.y, bounceRange)
          .filter(
            (unit) =>
              unit.side !== sourceSnapshot.side &&
              unit.hp > 0 &&
              !visited.has(unit.id) &&
              unit.x >= 0 &&
              unit.x <= game.map.width &&
              unit.y >= 0 &&
              unit.y <= game.map.height,
          )
          .map((unit) => ({
            unit,
            distance: dist2(victim.x, victim.y, unit.x, unit.y),
          }));
        candidates.sort(
          (a, b) =>
            a.distance - b.distance ||
            String(a.unit.id).localeCompare(String(b.unit.id)),
        );
        const next = candidates[0]?.unit ?? null;
        if (!next) return;
        spawnHop(victim, next, nextAmount, left);
      },
    });
  };

  spawnHop(sourceSnapshot, primary, firstDamage, maxTargets);
}
```

Remove or thin-wrap `spawnLightningPierceMissile` used by Lightning Wave so both share one hop helper **if** signatures align; otherwise leave Lightning Wave as-is and only change `applyChainLightning` (YAGNI).

- [ ] **Step 3: Run Chain Lightning tests — expect PASS**

`fireAndResolve` already loops until `state.projectiles.length === 0`, so hops should resolve. If FX count asserts fail because hops spawn async across ticks, keep draining until empty (already does).

Run:

```bash
cd castle-fight && node --test \
  tests/combat-skills.test.mjs \
  tests/elf-abilities.test.mjs \
  tests/human-parity.test.mjs \
  --test-name-pattern="Chain Lightning|Firebolt|chain"
```

- [ ] **Step 4: Fix any bounce/FX ordering issues**

If same-tick for-of growth in `tickProjectiles` causes double-resolve quirks, prefer spawning continue hops that are processed on subsequent ticks (do not mutate iteration assumptions). Existing Lightning Wave pierce already relies on array growth during `for...of` — match that behavior for consistency.

---

### Task 5: Full suite + audit notes

**Files:**
- Modify (optional one-liners): `docs/superpowers/shaped-aoe-audits/elf.md`, `docs/superpowers/shaped-aoe-audits/northern.md`

- [ ] **Step 1: Full test suite**

Run: `cd castle-fight && node --test tests/*.mjs`  
Expected: all PASS (currently ~688+; count may grow by 1–2 projectile tests).

- [ ] **Step 2: Audit notes**

Elf: Firebolt + Chain Lightning → ballistic `castSpellMissile` / lightning hops.  
Northern: Frost Bolt / Greater Frost Bolt → `frost_orb` home-to-building.  
Explicitly: Solar Strike unchanged.

- [ ] **Step 3: Stop — offer commit only if user asks**

---

## Spec coverage checklist

| Spec requirement | Task |
|------------------|------|
| `castSpellMissile` helper | Task 2 |
| Firebolt home + burn on impact | Task 2 |
| Frost bolts home-to-building + freeze on impact | Tasks 1 + 3 |
| Greater Frost Bolt AoE at impact | Task 3 |
| Chain Lightning pierce hops | Task 4 |
| Home guidance for buildings | Task 1 |
| Firebolt units-only pool | Task 2 (unchanged `enemyUnits`) |
| `fireball` profile + render | Task 1 |
| Solar Strike excluded | (no task) |
| Tests drain projectiles | Tasks 2–4 |
| Full suite green | Task 5 |

## Placeholder / consistency self-review

- No TBD left; Energy Shield for frost bolts is explicitly on **impact**.
- `castSpellMissile` signature is stable across Tasks 2–4.
- Chain Lightning damage falloff uses the same `damage * (1 - reduction)` recurrence as the old loop (`amount *= 1 - reduction` after each hit).
