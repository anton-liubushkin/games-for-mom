# Castle Fight — Combat VFX Polish Design

**Date:** 2026-07-20  
**Status:** Approved for implementation planning (user: scope 3 flight+impacts, tone WC3-like, approach A)

## Problem

Combat feedback is functional but visually flat:

- Many projectile kinds reuse near-identical blobs (magic drawn as fireball).
- Trails are absent; flight scale alone does not sell motion.
- Cast / splash / buff FX share generic rings, so spell families are hard to tell apart at a glance.

Sprites and WC3 model arts remain out of scope; polish must stay in canvas primitives.

## Goals

1. Make every missile **visual** family readable in flight (silhouette + short trail + restrained glow).
2. Differentiate **impact / cast / splash / shape / chain** FX by family without neon overload.
3. Keep mass-battle performance: no particle engine; O(1) trail samples per projectile.

## Non-goals

- WC3 sprite sheets / 3D models
- Full particle pool / GPU post-process bloom / screen shake
- Audio
- Rewriting ability logic (visuals only; optional emit of a small impact FX record)

## Tone

**Restrained WC3-like:** warm metal / natural magic, moderate glow, no cyberpunk neon. Player side slightly warmer; AI side slightly cooler — still the same silhouette family.

## Approach A — Enhance `render.js` + short trail buffer

### Flight (priority 1)

| `visual` / kind | Silhouette | Trail |
|-----------------|------------|-------|
| `pierce` / arrow | Shaft + fletching + head | Thin dust streak (beige/grey) |
| `normal` / bolt | Short glowing spike | Very short warm streak |
| `magic` / `spell_orb` | Soft violet-blue orb (not fire) | Short arcane wisps |
| `fireball` | Orange core + ember rim | Short ember trail |
| `frost_orb` | Faceted ice / cold orb + pale halo | Short icy streak |
| `lightning` | Zigzag bolt + soft cyan corona | Brief electric afterimage |
| `siege` | Angular rock + soft ground shadow | Minimal dust puffs (2–3 dots) |

**Trail buffer:** each projectile may hold `trail: [{x,y}, …]` capped at **5** samples.  
`tickProjectiles` pushes current position when the projectile moves; renderer fades older samples by index. No separate particle system.

**Motion:** keep existing `projectileFlightScale` arch; optionally slight trail width scale with speed (not required).

### Impact / cast FX (priority 2)

| FX / event | Look |
|------------|------|
| Projectile resolve | Emit `type: "impact"` with `visual` copied from projectile (or attackType). Short flash: ring + 3–6 radial spokes or shards matching family (fire embers / ice shards / stone chips / spark). Life ~0.18–0.28s |
| `splash` | Family-tinted expanding rings (earth brown / fire orange / frost cyan / arcane violet / default warm grey). Prefer payload hint or radius-only default if no family |
| `chain-lightning` | Brighter core segment + soft afterglow; keep jagged path |
| `shape` (cone / capsule / expanding_cone / wave) | Slightly denser fill; wave slab already uses `waveProgress` — reinforce edge stroke |
| `cast` | Brief warm flash at caster (gold/amber) |
| `buff` | Cool green/teal pulse on target |
| `resurrection` | Soft white-gold rising ring |
| `holy-power` / `purify` / `reveal-area` | Keep distinct hues; tighten alpha falloff so they don’t linger as mud |

Do **not** replace shape FX with circles. Do **not** make every cast the same yellow ring.

### Side tint

- Player: slightly warmer / higher saturation (+small bias toward gold/amber).
- AI: slightly cooler (+small bias toward steel/blue).
- Same geometry for both sides.

## Data flow

```mermaid
flowchart LR
  tickProjectiles -->|"sample trail"| projectile
  resolveImpact -->|"optional emit impact FX"| stateFx
  renderLoop --> drawProjectile
  drawProjectile --> drawTrail
  renderLoop --> drawFx
  drawFx --> impactSplashCastShape
```

## Files

| File | Change |
|------|--------|
| `castle-fight/js/engine/projectiles.js` | Append trail samples on move (cap 5) |
| `castle-fight/js/engine/game.js` | On projectile impact resolve, emit short `impact` FX when appropriate (weapon + spell_payload that hit) |
| `castle-fight/js/render.js` | Redraw projectile families; trail; richer `drawFx` for impact/splash/cast/buff/chain/shape |
| Tests | Focused renderer or FX emission asserts if cheap; full suite must stay green |

## Success criteria

- Magic orbs no longer look identical to fireballs.
- Arrows/siege/lightning/frost are distinguishable at a glance during flight.
- Impacts leave a brief family-colored flash.
- Cast vs buff vs splash are not one shared ring style.
- `node --test tests/*.mjs` remains green; no new heavy dependencies.

## Out of pass follow-ups (optional later)

- Per-ability custom impact art beyond family buckets
- Persistent status VFX upgrades (poison cloud, etc.)
- Sound hooks on the same emit points
