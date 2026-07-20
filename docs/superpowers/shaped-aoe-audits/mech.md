# Mech shaped AoE audit

**Race:** Mech (`castle-fight/data/mech.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Mech`, local `cfde-map-extract.json`  
**Date:** 2026-07-20

## Annotated (3)

- **z002 Flamegunner** — `line_damage` — **capsule** — CFDE tip: "This unit's attacks hit all units in 150.0 range behind its target". Authored `shape: "capsule"`, `radius: 150`.
- **z003 Flamegunner Sergeant** — `line_damage` — **capsule** — Same Line Damage tip as base Flamegunner; `radius: 150`.
- **n01T goblinshredder** — `shredder_attack` — **cone** + `area: "front"` — CFDE tip: "Each hit deals full damage to all enemies in 160 range in front of this unit". Authored `shape: "cone"`, `radius: 160`, existing `area: "front"`.

## Left as circle / splash

- **h099 Assault Tank** — `splash_damage` — circular splash around target (150 AoE), not a line or wedge.
- **n02M Goblin Rocketeer** — `splash_damage` — same circular mortar-style splash.
- **n024 Adamant Golem / n01X Iron Golem** — `pulverize` — proc cleave with inner 150 / outer 250 **radial** rings; not frontal.
- **z003 Flamegunner Sergeant** — `astral_grenade` — circular AoE 300 on proc.
- **n01V Lunatic Goblin** — `suicide`, `detonate` — radial death/suicide bursts.
- **n01T goblinshredder** — `detonate` — radial on-death explosion (stacking radii).
- **n02M Goblin Rocketeer** — `detonate` — radial on-death explosion.
- **h06U Mine Layer** — `lay_mine` — radial mine trigger bands (150 / 375).
- **h05L Energy Tower** — `bouncing_attack`, `chain_lightning` — chain/bounce targeting, not shaped AoE geometry.

## Explicitly excluded (not geometry)

- **h099 / h06T / h06S / h098 / h06U** — `medium_tank_armor`, `light_tank_armor`, `heavy_tank_armor` — flat damage reduction passives; no AoE shape.

## Needs engine wiring (integrator)

- **`line_damage` (Flamegunner line)** — Runtime already routes via `lineDamageAbility` → `applyLineDamage` → `shapeFromAbility`; explicit `shape: "capsule"` matches the legacy adapter. **Capsule origin is the primary target**, extending 150 along attacker→target facing (not from the Flamegunner body). Confirm this matches WC3 pierce semantics in playtests.
- **`line_damage` halfWidth** — CFDE tip publishes length only; no `lineWidth` in object data. Engine falls back to `DEFAULT_LINE_HALF_WIDTH_RATIO` (25% of range). Add `lineWidth` if map extract surfaces one.
- **`shredder_attack`** — Already handled by `cleaveAbility` + frontal branch in `applyCleave` when `area: "front"`; explicit `shape: "cone"` aligns with adapter. Default `halfAngle` (~60°) is invented — tune if Shredder wedge feels too wide/narrow.
- **`astral_grenade`** — Stays circle splash; no shaped-AoE migration unless integrator wants matching FX for the 300-radius proc (optional, lower priority).
- **No traveling-wave abilities** in Mech — nothing to wire to `spawnTravelingWave`.
