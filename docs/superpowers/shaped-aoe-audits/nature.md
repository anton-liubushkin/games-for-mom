# Nature shaped AoE audit

**Race:** Nature (`castle-fight/data/nature.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Nature`, `cfde-map-extract.json`  
**Date:** 2026-07-20

## Summary

| Metric | Count |
|--------|------:|
| Abilities scanned | 50 |
| Shaped AoE annotated | **2** |
| Left as circle / splash / non-shape | 8 damage AoE + 1 aura + 39 non-AoE |
| Engine wiring needed | **2** follow-ups (see below) |

Nature has no line/capsule, expanding-cone breath, or traveling **damage** waves. The only clear wedge cases are Bear-line **Cleave** passives.

## Annotated

- `n02B` Ancient Bear — `cleave` — **cone** + `area: "front"` — CFDE tip: *"Each hit deals 35% of the normal damage to all enemies in 175 range in front of this unit"*; extract `A0BZ` (`aare=175`, `nca1=0.35`).
- `n029` Bear — `cleave` — **cone** + `area: "front"` — CFDE tip: *"30% … in 150 range in front of this unit"*; extract `A0BY` (`nca1=0.30`, parent `ACce` cleave).

## Left as circle / splash

| Unit / building | Ability | Why circle (evidence) |
|-----------------|---------|---------------------|
| `e00F` Mountain Giant | `pulverize` | *"30% chance to deal 200 damage in 175 AoE"* — proc smash at attack point; extract `A0BH` (`War3=175`, `War4=0` → no outer half ring). No "in front" / cone wording. |
| `n02A` Emerald Dragon | `splash` | *"Deals splash damage in 150 AoE"* — missile splash rings, not wedge. |
| `e00C` Ancient Keeper | `abolish_magic` | *"dispell … in 100 AoE on hit"* — radial proc on hit. |
| `e00C` Ancient Keeper | `natures_aura` | Ally regen aura in 350 — buff, not damage geometry. |
| `e00F` Mountain Giant | `taunt` | *"nearby enemies in 350 AoE"* — control, circular. |
| `h02A` Ancient of Gale | `cyclone` | *"40 dps in 250 AoE for 7 seconds"* — circular hazard footprint. |
| `h02D` Ancient of Wonders | `call_of_nature` | Wisp death *"150 spell damage in 350 range"* — radial on-death burst. |
| `nature_wisp` | `wisp_explosion` | Same 350-range death explosion. |
| `n02D` Ancient Protector | (siege attack) | Tooltip *Splash Damage* — built-in siege projectile splash, not a separate ability shape. |

### Explicitly excluded (not geometry)

- `n02A` **Corrosive Breath** — name suggests breath but tip is per-hit armor shred (−2, max −6), not an AoE wedge.
- Single-target actives (`web`, `infest`, `natures_touch`, `rejuvenation`, `banish`, `treant_sprout`, `summon_treants`, etc.) and passives (`bash`, `critical_strike`, `slow_poison`, `thorns`, …) — no shaped damage footprint.

## Needs engine wiring (integrator)

- **`cleave` (Bear / Ancient Bear)** — Runtime already routes via `cleaveAbility` → frontal `applyCleave` → `shapeFromAbility` when `area: "front"`. Explicit `shape: "cone"` documents intent. Default `halfAngle` (~60°) is used when not authored — tune if wedge feels too wide/narrow vs WC3 cleave.
- **`cyclone`** — **Wired:** hazard wanders (re-aim ~0.4–1.1s, `moveSpeed` 220 CF wu/s). Still a circle footprint, not a wedge.
- **`pulverize`** — Already handled by `cleaveAbility` non-frontal branch (circle at primary). No `shape` field needed; confirm proc uses `applyShapeDamage` circle path when geometry agent migrates pulverize FX.

## Data changes

**`nature.json`:** added `shape: "cone"` on `n029`/`n02B` `cleave` only.
