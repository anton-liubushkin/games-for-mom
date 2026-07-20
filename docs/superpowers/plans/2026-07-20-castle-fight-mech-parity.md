# Mech (Механизмы) Full Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Full mechanical + text parity for the Mech race with CFDE (object data for combat, tip prose for abilities, changelog for Gobbo lifespan/fly).

**Architecture:** Vertical slices over `data/mech.json` + engine hooks in `js/engine/{game,skills}.js`. Shared primitives (untargetable invul, lifetime-from-def, tank armor floor, dual AA, power aura) land in the first slice that needs them. Regression bar: `tests/mech-audit.test.mjs` (+ focused files when large).

**Tech Stack:** Node test runner, vanilla JS engine, JSON race data, RU locales.

**Spec:** `docs/superpowers/specs/2026-07-20-castle-fight-mech-parity-design.md`

## Global Constraints

- Combat stats = object data (`base + dice×(sides+1)/2`); UI shows the same numbers (do not half tank DPS to match CFDE tip quirks).
- Light Tank tip-hack `damage: 32` must be restored to object average (64 if dice/sides absent and base is 64).
- Gobbo: invulnerable + lifetime 60s + `isAir: true` + skipped by enemy acquisition; periodic Spare Part Heap spawn is intentional; first spawn instant.
- Enemy acquisition skips all units with ability id `invulnerable`.
- Approximations must set `approximation` on the ability JSON with reason/source.
- VFX out of scope. Commits only when the user explicitly asks (do not auto-commit).
- After each task: `node --test castle-fight/tests/mech-audit.test.mjs` (plus any new focused file) must pass.

## File map

| File | Responsibility |
|---|---|
| `castle-fight/data/mech.json` | Roster stats, roles, abilities |
| `castle-fight/data/locales/ru.json` | RU names/ability texts with numbers |
| `castle-fight/scripts/fetch-races.mjs` | `inferRole` already fixed — keep it; add armor/lifespan export if regenerating |
| `castle-fight/js/engine/game.js` | `pickTarget`, spawn/`createUnitAt` lifetime, mines, AA, Gobbo repair, Power Plant aura, Goliath AA, shields |
| `castle-fight/js/engine/skills.js` | `isInvulnerable`, flat armor floor, aura helpers |
| `castle-fight/js/engine/ai.js` | `isAirProducer` uses `role === "air"` — fixed by data |
| `castle-fight/tests/mech-audit.test.mjs` | Race checklist |
| `castle-fight/tests/mech-tank-armor.test.mjs` | Optional focused armor tests |
| `castle-fight/tests/mech-goliath.test.mjs` | Optional Goliath tests |
| `castle-fight/tests/mech-power-plant.test.mjs` | Optional Power Plant tests |

---

### Task 1: Toolbar roles + Protection Center legendary

**Files:**
- Modify: `castle-fight/data/mech.json` (building `role` / `isLegendary`)
- Modify: `castle-fight/tests/mech-audit.test.mjs`
- Verify: `castle-fight/scripts/fetch-races.mjs` `inferRole` already prefers produced `isAir` (do not regress)

**Interfaces:**
- Consumes: `building.role`, `building.spawnUnitId`, `unit.isAir`
- Produces: ground producers never have `role: "air"`; Protection Center `isLegendary: true`, `role: "legendary"`

- [x] **Step 1: Write failing roster role test**

```js
test("Mech ground producers are not labelled role air", () => {
  const airOk = new Set(["h05J", "h09L"]); // Aircraft / Bomber
  for (const b of [...mech.buildings, ...(mech.upgrades ?? [])]) {
    if (!b.spawnUnitId) continue;
    const u = mech.units.find((x) => x.id === b.spawnUnitId);
    if (!u?.isAir) {
      assert.notEqual(b.role, "air", `${b.id} ${b.name} must not be air`);
    } else {
      assert.equal(b.role, "air", `${b.id} must be air`);
      assert.ok(airOk.has(b.id) || u.isAir);
    }
  }
  const prot = [...mech.buildings, ...(mech.upgrades ?? [])].find((b) => b.id === "h06Z");
  assert.equal(prot.isLegendary, true);
  assert.equal(prot.role, "legendary");
});
```

- [ ] **Step 2: Run test — expect FAIL** on Tank Factory / Gun Smith / etc.

Run: `node --test castle-fight/tests/mech-audit.test.mjs`

- [ ] **Step 3: Fix roles in mech.json**

Set `role: "melee"` (or `ranged` if range heuristic desired — prefer melee for tanks/flamegunners matching current non-air peers) on: `h05X`, `h05T`, `h09P`, `h09I`, `h09B`, `h09H`. Set `h06Z`: `isLegendary: true`, `role: "legendary"`. Keep `h05J`/`h09L` as `air`.

- [ ] **Step 4: Re-run tests — PASS**

- [ ] **Step 5: Commit only if user asks**

---

### Task 2: Gobbo Machinist parity (lifetime, fly, untargetable, instant first spawn)

**Files:**
- Modify: `castle-fight/data/mech.json` (`n01U`, optionally `h069`)
- Modify: `castle-fight/js/engine/game.js` (`createUnitAt`, `pickTarget`, building initial `spawnTimer` for Spare Part Heap)
- Modify: `castle-fight/js/engine/skills.js` if helper `isUntargetable` added
- Modify: `castle-fight/data/locales/ru.json` Gobbo/Heap strings if needed
- Modify: `castle-fight/tests/mech-audit.test.mjs`

**Interfaces:**
- Consumes: `definition.lifetime` (seconds), `isInvulnerable(definition)`
- Produces: spawned units copy `lifetime` onto `unit.lifetime`; `pickTarget` skips invulnerable enemies

- [ ] **Step 1: Failing tests**

```js
test("Gobbo data: air + lifetime 60 + invulnerable", () => {
  const g = mech.units.find((u) => u.id === "n01U");
  assert.equal(g.isAir, true);
  assert.equal(g.lifetime, 60);
  assert.ok(isInvulnerable(g));
});

test("Gobbo expires after lifetime", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 400, y, { lifetime: 60 });
  tick(state, 59.9);
  assert.ok(gobbo.hp > 0);
  tick(state, 0.2);
  assert.equal(gobbo.hp, 0);
});

test("enemies do not pickTarget invulnerable Gobbo", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y);
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  // import pickTarget from game.js
  const t = pickTarget(state, attacker, /* footman stats */);
  assert.notEqual(t?.id, gobbo.id);
});

test("Spare Part Heap first spawn is immediate", () => {
  // place h069 with spawnTimer 0; after small tick a Gobbo exists
});
```

- [ ] **Step 2: Run — FAIL**

- [ ] **Step 3: Data**

On `n01U`: `"isAir": true`, `"lifetime": 60`. Keep repair approximation; optionally note Rep2=0.45 in approximation text. Add flying ability stub if other air units list `flying` for tooltip consistency.

- [ ] **Step 4: Engine**

In `createUnitAt` after building unit object:

```js
if (Number.isFinite(Number(unitDef.lifetime))) {
  unit.lifetime = Number(unitDef.lifetime);
}
```

In `pickTarget` unit loop:

```js
if (isInvulnerable(combatTargetStats(state, u))) continue;
```

(Ensure `combatTargetStats` / definition lookup exposes abilities for invul check — use `unitStats`/`unitDefinition` consistently with `isInvulnerable`.)

For Spare Part Heap instant first spawn: when creating building `h069` (or any building with `spawnImmediate: true`), set `spawnTimer: 0`. Add `"spawnImmediate": true` on `h069` in JSON and honor it where `spawnTimer: def.spawnInterval * 0.35` is assigned (~line 385 and upgrade path ~491).

- [ ] **Step 5: Tests PASS**

- [ ] **Step 6: Commit only if user asks**

---

### Task 3: Tank armor + Light Tank object damage

**Files:**
- Modify: `castle-fight/data/mech.json` (tank armor abilities + `h06T.damage`)
- Modify: `castle-fight/js/engine/game.js` ~4264 (apply floor after flatReduction)
- Modify: `castle-fight/js/engine/skills.js` optional `minDamageAfterFlat` on ability
- Test: `castle-fight/tests/mech-tank-armor.test.mjs` (create) or extend audit

**Interfaces:**
- Consumes: `ability.flatDamageReduction`, `ability.minDamageAfterFlat` (default 5 for tank armor)
- Produces: post-mitigation attack damage `max(minDamageAfterFlat, damage - flat)` when min set; else `max(0, …)`

Object: A0A0/A09Y/A09Z — Ssk2=5 floor; Ssk3=18/24 for medium/heavy; light −12 from tip (A0A0 may inherit — author 12/18/24 explicitly).

- [ ] **Step 1: Failing test** — hit Light Tank for 20 raw → expect 8 (20−12); hit for 10 → expect 5 (floor).

- [ ] **Step 2: Author data**

```json
"flatDamageReduction": 12,
"minDamageAfterFlat": 5
```

Same for medium 18 / heavy 24 on Assault / Heavy / Rocket / Mine Layer armor abilities.

Restore `h06T.damage` to object average (`damageBase` 64 → `damage: 64` if no dice).

- [ ] **Step 3: Combat path** — when applying `defense.flatReduction`, if defender abilities define `minDamageAfterFlat`, use that floor (take max among abilities, default none → 0).

- [ ] **Step 4: Tests PASS** (existing mine/AA tests still green)

---

### Task 4: Aircraft dual attack

**Files:** `mech.json` (`h06Q`, `h06R`), `game.js` secondary attack tick (reuse AA rockets pattern or dual-weapon), tests

- [ ] Read extract second-attack fields for h06Q/h06R; if present, author `secondaryAttack` `{ damage, attackType, range, cooldown, canAttackGround, canAttackAir }`.
- [ ] If object has one weapon only but tip lists two DPS lines, implement tip second attack with `approximation`.
- [ ] Test: Gyro can damage ground via secondary if tip says Siege ground; primary remains air-only pierce.

---

### Task 5: Rocketeer splash + Demolition regression

**Files:** `mech.json` `n02M`, splash handler (existing splash path), tests, `suicide-detonate` regression

- [ ] If building/unit tip requires splash, add splash ability fields matching port splash schema (see Assault Tank).
- [ ] Re-run lunatic + rocketeer detonate tests.

---

### Task 6: Golem tip/stat cleanup

**Files:** `mech.json` `n024` armor stays **15** (object); locales if needed; audit asserts Immune ≠ invulnerable

- [ ] Assert Adamant has `immune` / extreme SR 90%, not `invulnerable`.
- [ ] No combat damage change unless object disagrees.

---

### Task 7: Goliath full abilities

**Files:** `mech.json` `n02J`, `game.js` / `skills.js`, `tests/mech-goliath.test.mjs`, `ru.json`

Tip abilities: Immune, Extreme Spell Resistance 90%, Stinger Missiles (2 SAM, Siege, 700 range, ~275 dps/missile), Target Priority (air).

Object ability ids: `A06V`, `A07H`, `A070`, `A0AI` — map fields from extract when implementing.

Weapon model: primary hero melee DPS ~225 (not a literal 0.1s swing unless object cooldown is truly the missile clock — reconcile object `attackCooldown: 0.1` + tip 225 dps: prefer tip-derived primary cooldown `damage/225` or dual-clock missiles; document choice in ability `approximation` if object is ambiguous).

- [ ] Data: non-empty abilities; `canAttackAir: true` if stingers hit air while melee stays ground.
- [ ] Engine: secondary missile volley toward air priority targets.
- [ ] Tests: prefers air when both in range; spell damage ×0.1; CC immune; missiles damage air.

---

### Task 8: Power Plant + Shield Generators

**Files:** `mech.json` `h09T`/`h06J`/`h05R`, aura application in `game.js`, shield cast path, tests, `ru.json`

Power Buildings tip:
- buildings +2 armor in 180
- towers +25% damage
- special +0.20 mana/s
- creep producers: +150 HP, +4 armor, +20% damage, 15% spell resist on trained creeps

- [ ] Restructure `power_buildings` as aura (follow existing aura schema used by other races) with explicit fields: `armorBonus`, `armorBonusRecipient: "buildings"`, `towerDamageBonus`, `specialManaRegen`, `creepBonus: { hp, armor, damageBonus, spellDamageReduction }`.
- [ ] On `spawnUnit`, if producer in powered aura, apply creep bonuses to the new unit’s hp/maxHp and status/flags.
- [ ] Shields: `manaCost: 7`, prefer unshielded, consume on negative building ability; Greater extras per tip.

---

### Task 9: Energy Tower polish

**Files:** `mech.json` `h05L`, existing bounce/burst handlers, tests

- [ ] Align bounce count (−30%), burst 15%/8 targets/50→−20% with object A09U.
- [ ] Document remaining radius approximations.

---

### Task 10: Locales + full roster audit

**Files:** `ru.json`, `mech-audit.test.mjs`

- [ ] RU strings include numbers for `power_buildings`, `aa_rockets`, tank armor, Goliath abilities, Gobbo lifetime mention if tipped.
- [ ] Checklist: every unit/building expected ability ids; no false air roles; Gobbo invariants; Goliath non-empty; Power Plant aura fields present.
- [ ] Run full mech-related suite:

```bash
node --test castle-fight/tests/mech-audit.test.mjs \
  castle-fight/tests/inducted-rage.test.mjs \
  castle-fight/tests/suicide-detonate.test.mjs \
  castle-fight/tests/mech-*.test.mjs
```

---

## Spec coverage checklist

| Spec item | Task |
|---|---|
| Toolbar roles | 1 |
| Protection Center legendary | 1 |
| Gobbo lifetime/fly/untargetable/instant spawn | 2 |
| Tank armor + object DPS | 3 |
| Lay Mine / AA verify | 3 (regression) |
| Aircraft dual | 4 |
| Rocketeer splash | 5 |
| Golems | 6 |
| Goliath | 7 |
| Power Plant + Shields | 8 |
| Energy Tower | 9 |
| Locales + audit | 10 |
| Object-data DPS policy | 3 (+ notes elsewhere) |

## Self-review notes

- `inferRole` in `fetch-races.mjs` is already fixed; Task 1 is data + regression so regen does not require re-fixing the heuristic.
- Repair rate Rep2=0.45 is WC3 repair-time ratio, not directly `% max HP/s` — keep documented approximation unless a calibrated conversion is added in Task 2.
- Goliath weapon clocks are the highest ambiguity; Task 7 must document the chosen mapping in JSON.
