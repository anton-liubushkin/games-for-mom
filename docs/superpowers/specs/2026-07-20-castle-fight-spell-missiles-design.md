# Castle Fight — Spell Missile Family Design

**Date:** 2026-07-20  
**Status:** Approved for implementation planning (user: scope 3 minus Solar Strike; approach B)

## Problem

After the projectile ballistics layer (`js/engine/projectiles.js`), weapon AA and Elemental Master missiles (Lightning Wave / Frost Volley) use real flight. Several other “launches a bolt / chain lightning” abilities still resolve **instantly** on cast or on-hit, so travel time, miss-on-death timing, and visuals diverge from CF/WC3 expectation.

## Goals

1. Move the **spell missile family** onto `createProjectile` + `spell_payload` (same patterns as Lightning Wave / Frost Volley).
2. Keep damage / CC / bounce **numbers and targeting rules** identical; only timing becomes flight-based.
3. Add a small shared helper so unit actives, building actives, and on-hit procs do not each re-copy spawn boilerplate.

## Non-goals

- Solar Strike (radial air burst — not a bolt; stays instant AoE).
- Light Beam, Discharge, Touch of Pain, and other instant single-target building nukes (not authored as flying bolts).
- Homing auto-attacks.
- WC3 model/sprite missile arts (canvas primitives only; extend `visual` if needed).
- Rewriting every race active onto projectiles in one pass.

## In scope

| Ability | Owners (examples) | Current path | Target path |
|---------|-------------------|--------------|-------------|
| `firebolt` | Elf Wizard (`h00W`) | `tryFirebolt` instant | home missile → dmg + burn |
| `frost_bolt` | Northern Ice Crown Obelisk | `tryFreezeStructure` instant | home missile → building freeze + chaos dmg |
| `greater_frost_bolt` | Greater Frost Launcher | same | home missile → impact AoE freeze + chaos dmg |
| `chain_lightning` | Gryphon / Elf Wizard / Mech (on-hit passive) | `applyChainLightning` instant hops | pierce-hop missiles (like Lightning Wave) |

## Architecture (approach B)

### Shared helper in `game.js`

```js
castSpellMissile(state, {
  from,                 // { x, y } caster / building / last hop
  target,               // unit or building entity (+ intended type)
  side,
  profileId,            // "fireball" | "frost_orb" | "lightning" | "spell_orb"
  guidance,             // "home" | "point" (default home for living/building targets)
  speedScale,           // default COMBAT_RANGE_SCALE
  onImpact(state, p),   // payload callback
  overrides?,           // radius / visual / life
})
```

- Internally: `getMissileProfile` + `createProjectile` with `impact: "spell_payload"`.
- Intended target recorded as `{ type: "unit"|"building", id }`.
- **Home guidance extension:** today `tickProjectiles` only retargets `intended.type === "unit"`. This pass adds optional `locateBuilding(state, id)` (or a unified `locateTarget`) so frost bolts track living structures the same way units are tracked. Point-aim at cast position is acceptable fallback only if the building dies (then payload no-ops).
- Speeds: authored profile `speedWu * COMBAT_RANGE_SCALE` (same as spell missiles already shipped).
- **Firebolt targeting:** tooltip mentions “unit or building”; current runtime uses `enemyUnits` only. This pass **keeps units-only** (no silent pool expansion).

### Profiles / visuals

| profileId | Use | Notes |
|-----------|-----|--------|
| `fireball` | Firebolt | Add to `MISSILE_PROFILES` if missing; `visual: "fireball"` in `render.js` |
| `frost_orb` | Frost bolts | Already exists |
| `lightning` | Chain Lightning hops | Already exists (Lightning Wave) |
| `spell_orb` | fallback | Already exists |

### Per-ability payloads

**Firebolt**

- Target: `pickRandomLiving(enemyUnits)` (units only — see above).
- On impact: same as today — `applySpellDamage` + burn status (`burnDuration` / `burnDps`).
- If target dead before impact: no damage / no burn (home guidance; payload checks live entity).

**Frost Bolt / Greater Frost Bolt**

- Keep `tryFreezeStructure` selection rules (random enemy structure, power-plant exclusion, etc.).
- Spawn missile from building toward structure aim point; `home` on building position if the structure still exists.
- On impact: existing freeze + chaos damage; Greater adds `radius` AoE freeze (current behavior, deferred to impact).
- If structure destroyed mid-flight: Frost Bolt — no effect; Greater Frost Bolt — AoE freeze/damage still applies at impact point (user override).

**Chain Lightning**

- Replace instant loop in `applyChainLightning` with first hop missile from attacker → primary, then on impact spawn continue hop (same as `spawnLightningPierceMissile` / Lightning Wave).
- Preserve: `maxTargets`, `firstTargetDamage`, `damageReductionPerBounce`, `bounceRange * COMBAT_RANGE_SCALE`, visit set, FX via `spawnChainLightningFx` at each hop impact (or segment start→end).
- Proc still gates on AA hit (`procs.chainLightning`); only resolution becomes ballistic.

## Data flow

```mermaid
flowchart LR
  castOrProc --> castSpellMissile
  castSpellMissile --> createProjectile
  createProjectile --> tickProjectiles
  tickProjectiles --> spell_payload
  spell_payload -->|chain hop left| castSpellMissile
```

## Testing

- Extend / add tests so damage and status assert **after** projectiles drain (`for … && state.projectiles?.length`).
- Firebolt: impact burn + damage timing.
- Frost bolts: structure freeze after flight; Greater AoE freeze still applies at impact point.
- Chain Lightning: second (and later) bounce damaged only after hop missiles resolve; reduction still applies.
- Existing AA / Lightning Wave / Frost Volley tests remain green.
- Full `node --test tests/*.mjs` green.

## Files touched (expected)

- `castle-fight/js/engine/projectiles.js` — `fireball` profile if needed
- `castle-fight/js/engine/game.js` — `castSpellMissile`, rewrite try/apply paths
- `castle-fight/js/render.js` — `fireball` draw style if new
- `castle-fight/tests/elf-abilities.test.mjs` (and northern / combat-skills as needed)
- Optional audit note in race docs (elf / northern) — one-line wiring status

## Success criteria

- All four ability IDs deal effects only on projectile impact (or hop impact).
- Numbers and targeting filters unchanged vs pre-change tests (aside from intentional tick delay).
- No Solar Strike / Light Beam changes.
- Suite green.
