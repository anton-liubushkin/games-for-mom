# Human shaped AoE audit

**Race:** `human` | **Source:** `castle-fight/data/human.json`, CFDE `https://castlefight.cfd/api/meta/race/Human`, `cfde-map-extract.json`  
**Scanned:** 32 abilities across 12 units + 4 buildings/upgrades with abilities (2026-07-20)

## Summary

| Metric | Count |
|--------|------:|
| Abilities scanned | 32 |
| Shaped AoE annotated | **2** |
| Left as circle / splash / non-shape | 6 damage AoE + 3 auras + 21 non-AoE |
| Ambiguous cleave (not annotated) | **1** |
| Engine wiring needed | **2** items below |

Human has **no** line/capsule, fire breath, expanding cone, or traveling-wave damage abilities. The only clear shaped-AoE candidates are frontal **Cleaving Attack** on Crusader and Paladin.

## Annotated (2)

| Unit | Ability | Shape | Evidence |
|------|---------|-------|----------|
| `crusader` (h03B) | `cleaving_attack` | `cone` + `area: "front"` | CFDE tip: "175 range **in front of this unit**"; extract `A01F` (parent `ACce`) `aare=175`, default `nca1=0.25` |
| `paladin` (h03C) | `cleaving_attack` | `cone` + `area: "front"` | Same ability object as Crusader (`A01F`, shared cleave row) |

Both use existing `radius: 175` as cone range (CF diameter convention). Default half-angle (~60°) applies unless integrator sets `halfAngle` / `coneAngle`.

## Left as circle / splash

| Entity | Ability | Why |
|--------|---------|-----|
| `heavy_gunner` | `splash_damage` | "180 **AoE around its target**" with falloff — true splash per spec |
| `mortar` | `splash_damage` | "220 **AoE around its target**" with falloff |
| `artillery` | `artillery_fire` | Siege splash rings (`fullRadius` / `halfRadius` / `quarterRadius`) |
| `vessel_of_purity` | `purify` | "150 damage in a **300 AoE**" around corpse |
| `warlock` | `chamber` | "270 spell damage … **370 AoE around the caster**" |
| `gjallarhorn` | `holy_power` | Buff to nearby allies — circular, non-damage |
| `paladin` | `armor_aura` | Allies in 400 range — circular buff aura |
| `holy_warrior` | `protection_aura` | Allies in 400 range — circular buff aura |
| `holy_warrior` | `prayer` | Caster-centered heal/buff/res — circular support |
| `gryphon_rider` | `chain_lightning` | Chain bounce proc, not line/capsule geometry |
| All other abilities | — | Single-target, proc, targeting flags, or non-area (Bash, Critical Strike, Evade, Defend, Call to Arms, Multishot, etc.) |

### Ambiguous cleave (not annotated)

| Unit | Ability | Notes |
|------|---------|-------|
| `holy_warrior` (h074) | `cleaving_attack` | Extract `A0AD` (parent `ACce`) `aare=225`, `nca1=0.4`. CFDE tip: "40% … to **all enemies**" — **no** "in front" / radius. JSON uses `target: area_around_attack_target` (target-centered circle path in runtime). Not annotated with `shape` until tip or gameplay confirms frontal wedge vs radial cleave. |

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `cleaving_attack` (`crusader`, `paladin`) | Explicit `shape: "cone"` added; `area: "front"` was already present. Integrator should confirm `applyCleave` → `shapeFromAbility` frontal cone path and `emitShapeFx` after data merge (runtime supports this; same pattern as Chaos Warrior). |
| `cleaving_attack` (`holy_warrior`) | Ambiguous geometry: ACce parent suggests cleave wedge, but CFDE omits "in front" and authored `target` is target-centered. Decide circle vs cone (and origin: attacker vs primary target) before adding `shape` / `area: "front"`. |

No traveling-wave, line-damage, fire-breath, or expanding-cone candidates found in Human roster.

## Data changes

**`human.json`:** added `shape: "cone"` + extract notes on Crusader and Paladin `cleaving_attack` only.
