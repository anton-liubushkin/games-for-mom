# Corrupted shaped AoE audit

**Race:** `corrupted` · **Data:** `castle-fight/data/corrupted.json` · **Sources:** CFDE `/api/meta/race/Corrupted`, `cfde-map-extract.json` (A0AD, A067, A0AE, A04W, A04X).

**Summary:** 4 abilities annotated (2 frontal cleaves, 1 Impale traveling corridor, 1 line capsule). All other AoE is splash, aura, detonate ring, or single-target.

---

## Annotated

| Unit | Ability | Shape | Evidence |
|------|---------|-------|----------|
| `n01H` corruptedent | `cleaving_attack` | `cone` + `area: "front"`, `radius: 175` | CFDE tip: *"175 range **in front of this unit**"*; extract `A067` (ACce) `aare=175`, `nca1=0.25` from tooltip |
| `n027` Corrupted Annihilator | `cleaving_attack` | `cone` + `area: "front"`, `radius: 225` | CFDE tip: *"225 range **in front of this unit**"*; extract `A0AD` (ACce) `aare=225`, `nca1=0.4` |
| `n027` Corrupted Annihilator | `fan_of_spikes` | `capsule` Impale corridor, `radius: 250`, `lineWidth: 125` | CFDE tip: *"Impales … **cone in front**"*; map `A0AE` (ACpa Impale). Runtime: traveling wave + stun/`groundOnly` (WC3 Impale corridor fidelity). |
| `n01E` Infernal Tank | `line_damage` | `capsule`, `lineWidth: 100` | CFDE tip: *"60 additional spell damage … to all enemies **in a line**"*; extract `A04W` `Iob2/3/4=100` (width). Spell effect `A04X` `Ucs3=700` may be pierce length. |

Default cleave half-angle (~60°) applies where no `halfAngle` / `coneAngle` is authored.

---

## Left as circle / splash

| Unit / building | Ability | Why |
|-----------------|---------|-----|
| `n01J` Corrupted Protector (tower) | `splash_damage` | Target-centered splash rings with distance falloff (225 AoE) — spec: do not force cone |
| `h04I` Incubus | `splash_damage` | Circular splash around impact (210 AoE) |
| `n01D` netherdrake / `n01B` Shadow Drake | `splash_attack` | Target-centered splash (250) with falloff |
| `n019` Void Walker / `n01A` Void Keeper | `incinerate` (death proc) | *"explodes dealing … in 150 AoE and half … in 200 AoE"* — concentric circles on corpse |
| `n01F` infernalmachine / `n01E` Infernal Tank | `detonate` | Radial on-death burst with falloff (225 / 275) |
| `n01G` Felhound | `haste_aura` | 900-range ally aura |
| `n019` / `n01A` | `corruption_aura` | Enemy armor debuff aura |
| `h04T` Eye of Corruption | `gaze_of_corruption` | Map-wide global aura — no spatial footprint |
| `h04K` Well of Pain | `touch_of_pain` | Single random target |
| `h04R` Forgotten One | `tentacle_prison` | Summon spawn around target — no damage shape |

---

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `fan_of_spikes` | **Wired:** `tryUnitImpaleWave` — `spawnTravelingWave` corridor + stun/`groundOnly`. Test asserts path hit + behind-caster miss + air skip. |
| `line_damage` (`n01E`) | **Wired:** authored `range: 700` (`A04X` Ucs3) + `lineWidth: 100` width; `applyLineSpellDamage` capsule from primary. |
| `cleaving_attack` (`n01H`, `n027`) | `applyCleave` frontal branch already reads `area: "front"` → `shapeFromAbility` cone. No extra wiring. |

---

## Annotated count

**4** — `cleaving_attack` ×2, `fan_of_spikes` ×1, `line_damage` ×1

## Wiring needs

**0 remaining** for authored shapes.
