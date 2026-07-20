# Pandaren Empire shaped AoE audit

**Race:** `pandaren_empire` | **Source:** `castle-fight/data/pandaren_empire.json`, CFDE `https://castlefight.cfd/api/meta/race/Pandaren%20Empire`, `cfde-map-extract.json`  
**Scanned:** 29 abilities across 10 units + 4 buildings with abilities (2026-07-20)

## Summary

| Metric | Count |
|--------|------:|
| Abilities scanned | 29 |
| Shaped AoE annotated (cone / capsule / expanding_cone) | **0** |
| Geometry origin annotated (self-centered circle) | **1** |
| Left as circle / splash / non-shape | 8 damage AoE + 2 auras + 18 non-AoE |
| Engine wiring needed | **3** (see below) |

Pandaren Empire has **no** cone, line, frontal cleave, fire breath, or traveling-wave **damage** abilities in CFDE tooltips. Whirlwind is a proc spin around the attacker (160 radius), not a wedge in front.

## Annotated

- **n03J Ironpaw Guardian** — `whirlwind` — **circle** + `area: "self"` — CFDE / extract tip: *"On attack has 20% chance to trigger Whirlwind attack, dealing 150 damage to all nearby ground enemies within a 160 radius."* Map `A0HG` (`PAN: Whirlwind`). Explicit `radius: 160` already authored; `shape` omitted (default circle).

## Left as circle / splash

| Entity | Ability | Why circle (evidence) |
|--------|---------|----------------------|
| `o00H` Brewshock Catapult | `splash_damage` | "160 AoE around its target" with falloff — true splash per spec |
| `o00H` Brewshock Catapult | `brewshock_overcharge` | "300 bonus damage … in 300 AoE" at impact — radial proc, not line/cone |
| `h07P` Poof Tower | `splash_damage` | "250 range around its target" — tower splash ring |
| `h07V` Celestial Chi Tower | `splash_damage` | "400 AoE" with center falloff — splash ring |
| `n03I` Echofoot Mystic | `echo_step` | "150 damage in 300 AoE" on echo proximity — point-centered burst |
| `n03E` / `n03T` Sagepaw Monk / Soulkeeper | `heal_spray` | Parallel heal missiles (`A0GP`/`A0HI` ANhs): Ncs3 count, aare=175 splash, aran=500, amsp=600; cast gate `A0GN`. Not damage geometry. |
| `n03O` Drunken Brewmaster | `free_beer` | "Allies in 600 AoE" — buff aura |
| `n03M` Jade Elder | `zen_field` | "Enemies in 600 range" — debuff aura |
| `h07S` Cloud Ship | `multi_shot` | Up to 3 separate targets, not an AoE shape |
| `n03M` Jade Elder | `bouncing_glaive` | Chain bounce (≤4), not capsule/line |

### Non-AoE abilities reviewed (no shape fields)

Drunk / Wasted / Beyond Smashed (near-miss + flat reduction), spell resistance, flying, ground only, immune, withering_touch (single-target mana burn), call_of_thunder (melee-attack proc buff — no published strike radius), minimum_range / reveal (tower utility).

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `whirlwind` | Matched by `cleaveAbility()` regex; **must** use `applyCleave` non-frontal branch with `area: "self"` so the 160 radius centers on the Guardian, not the primary target. Ground-only filter already applies (not `fire_breath`). Optional: shape FX for spin proc instead of generic splash ring. |
| `echo_step` | Tooltip blink toward castle + delayed proximity echo; JSON notes already flag immediate 300 AoE on damage vs decoy timing — needs dedicated reactive/decoy entity, not static `ShapeDesc`. |
| `brewshock_overcharge` | Bonus uses generic on-attack path; 300 AoE for overcharge hit not separated from base 160 splash — needs per-cast splash radius override if parity matters. |

No `line_damage`, `expanding_cone`, or traveling-wave candidates in this race.

## Data changes

**`pandaren_empire.json`:** `whirlwind` on `n03J` — added `area: "self"` + shaped-AoE note.
