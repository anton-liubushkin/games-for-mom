# Elemental shaped AoE audit

**Race:** `elemental` | **Source:** `castle-fight/data/elemental.json`, CFDE `https://castlefight.cfd/api/meta/race/Elemental`, `cfde-map-extract.json`

## Annotated (1)

| Unit | Ability | Shape | Evidence |
|------|---------|-------|----------|
| `u00F` Greater Elemental Of Fire | `fire_breath` | `expanding_cone` + `area: "front"`, `range: 400` | CFDE tip: "all enemy units in a **cone in front of** the unit"; extract `A0CN` (parent `ACbc` Breath of Fire) `Ucs4=400`, `Ucs1=95` |

No explicit `startWidth`/`endWidth` in map data; runtime uses default half-angle to derive expanding-cone tip width.

## Left as circle / splash

| Entity | Ability | Why |
|--------|---------|-----|
| `h034` / `h03N` Earth Elemental | `stomp` | "ground targets **around this unit**" — radial self-centered AoE (`area: "self"`), extract `A0CO`/`A0CP` (War Stomp) |
| `h060` Obelisk of Elements | `blazing_weapon` | Attack splash in 250 range — true splash ring, not wedge |
| `o00E` Greater Elemental Of Wind | `vicious_winds` | AA hit splash around target — circular pierce splash |
| `h03P` / `h03R` Lightning Elemental | `lightning_attack` | Chain fork to N targets — bounce graph, not line/capsule |
| `o00D` / `o00E` Wind Elemental | `gale` | Circular debuff aura (700 range) |
| `h063` Linker | `link` | Death heal in 350 range — circle |
| `h062` Mana Generator | `power_transfer` | Building tether — no spatial AoE |
| `h076` Discharge Tower | `discharge` | Single random target |
| `h061` Elemental Guard Tower | `avalanche` | Single-target proc stun |
| `h05Z` / `h06F` Books of Conjuration | `elemental_rain` | Area Monsoon/Blizzard waves at point — circle + timed ticks, not instant wedge |
| `h05Z` / `h06E` Books of Conjuration | `meteor_shower` | Area meteor waves at point — circle bombardment |
| All other passives/actives | — | Single-target, buff, evasion, illusion, split, static shock, etc. |

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `fire_breath` | **Wired via data:** `cleaveAbility` + frontal `applyCleave` → `shapeFromAbility` (`expanding_cone`) + `emitShapeFx`. `startWidth`/`endWidth` absent — tune default angle if breath feels too narrow/wide. Legacy `spawnSplashFx` ring may still accompany the wedge. |
| `lightning_wave` (`h03V`) | **Wired:** `tryLightningWave` — real `lightning` projectiles (`projectiles.js`, home + pierce hops), scales with lightning/fire/wind production. |
| `frost_volley` (`h03V`) | **Wired:** `tryFrostVolley` — `frost_orb` projectiles with splash/slow on impact; scales with water/earth production. |
| `elemental_rain` | **Wired:** `tryElementalRain` — 50/50 Monsoon (`monsoon` DPS hazard, 15/s × 5s) or Blizzard (`wave_pulse` pulses: h05Z 5×50, h06F 7×30). Override via `rainMode`. |
| `meteor_shower` | **Wired:** `tryWavePulseAreaSpell`, air-only + burn DoT 15/s for 3s per wave hit. |
| `stomp` | Self-centered circle with 50% falloff at outer ring — correct as circle; optional `halfRadius` if map verifies War3 War Stomp radii (`A0CO` War2=100 / `A0CP` War2=200). |
| `lightning_attack` | Forked lightning chain (3/5 targets, 350–400 bounce range) — chain selection, not shaped AoE. |

## Summary

- **Annotated:** 1 (`expanding_cone` fire breath)
- **Explicit shapes skipped:** 0 lines / 0 angular cones / 0 capsules
- **Primary integrator actions:** Done — Master spell missiles on `projectiles.js`; Books Monsoon/Blizzard modes.
