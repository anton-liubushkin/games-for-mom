# Naga shaped AoE audit

**Race:** Naga (`castle-fight/data/naga.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Naga`, local `cfde-map-extract.json`  
**Date:** 2026-07-20

**Summary:** 5 abilities annotated (4 frontal cleaves + 1 traveling wave). No expanding_cone or line_damage passives in this race.

## Annotated (5)

- **n00J** Murloc Champion — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"Each hit deals 25% … in 175 range in front of this unit"*. Extract `A060` aare=175. Authored `shape: "cone"`, existing `radius: 175`.
- **n00K** Murloc Assassin — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"30% … in 200 range in front"*. Extract `A02N` aare=200, nca1=0.3. Authored `shape: "cone"`, `radius: 200`.
- **n002** Naga Guardian — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"35% … in 230 range in front"*. Extract `A009` aare=230, nca1=0.35. Authored `shape: "cone"`, `radius: 230`.
- **n00X** Naga Royal Guard — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"35% … in 260 range in front"*. Extract `A02X` aare=260, nca1=0.35. Authored `shape: "cone"`, `radius: 260`.
- **h00N** Tidal Guardian — `tsunami` — **capsule** — CFDE tip: *"Spits a huge wave … hits all ground units in its way dealing 270 damage"*. Extract `h00N` ability `A09X` (parent `ACpa`, projectile `ipmu=nfbr`). Authored `shape: "capsule"`, `groundOnly: true`, kept `radius: 300` with approximation note (MVP length, not map travel distance).

## Left as circle / splash / chain

- **n01P** Ancient Hydra / **n01Q** Hydra — `splash_damage` — circular splash around target (250 AoE), not a wedge.
- **h00I** Ancient Pyramide — `earthquake` — radial burst *"in that region"* at random enemy anchor; circle via `tryRandomEnemyAreaSpell`.
- **h00G** Coral Statue — `restore_area` — ally aura circle (700 range).
- **n00H / n03U** Winged Serpent / Riptide — `bouncing_attack` — chain bounce targeting, not a geometric strip.
- **n00S** Naga Siren — `purge`, `summon_lobsters` — single-target dispel / summon.
- **h00M** Oracle of Sirens — `control_enemy` — single-target mind control.
- All `bash`, `critical_strike`, `evade`, `spell_resist`, `feedback`, `poison_attack`, `thornshell`, `flying`, `riptide_attack`, `split`, `legendary_spell_resistance`, `immune`, `hard_shell` — no AoE geometry.

## Needs engine wiring (integrator)

- **`cleaving_attack` (4 units)** — Runtime already routes frontal cleaves through `cleaveAbility` → `applyCleave` when `area: "front"`; explicit `shape: "cone"` aligns with `shapeFromAbility`. Default `halfAngle` (~60°) is not in CFDE tips — tune in playtests if wedges feel too wide/narrow.
- **`tsunami` (Tidal Guardian)** — **Wired:** traveling wave with A00P Tidal Wave stats (`lineWidth` 200, `waveSpeed` 1500 amsp, travel clamped to map edge).
- **`earthquake`** — Stays circle; chill/slow already handled in `tryRandomEnemyAreaSpell`. No shaped-AoE migration unless integrator wants matching wedge FX (not indicated by tip).
