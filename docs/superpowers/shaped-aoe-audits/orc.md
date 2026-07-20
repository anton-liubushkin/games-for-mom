# Orc shaped AoE audit

**Race:** Orc (`castle-fight/data/orc.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Orc`, unit API, `cfde-map-extract.json`  
**Scanned:** 29 abilities across 15 units + 7 buildings/upgrades with abilities (2026-07-20)

## Summary

| Metric | Count |
|--------|------:|
| Abilities scanned | 29 |
| Shaped AoE annotated | **0** |
| Left as circle / splash / non-shape | 5 damage AoE + 2 auras + 22 non-AoE |
| Engine wiring needed | **0** (no shaped descriptors authored) |

Orc has **no** cone, line, frontal cleave, fire breath, or traveling-wave **damage** abilities in CFDE tooltips or local JSON. All ground damage AoE uses explicit circular radius language (“in X range”, “X AoE around target”).

## Annotated

*(none)*

## Left as circle / splash

| Unit / building | Ability | Why circle (evidence) |
|-----------------|---------|---------------------|
| `o005` Axemaster | `pulverize` | “hit all enemies in **200 range** for 130 damage” — proc AoE at attack point; map object `A02P` parent `ACpv` (WC3 Pulverize area smash). No “in front” / cone wording. |
| `o001` Catapult | `splash_damage` | “160 **AoE around its target**”; falloff splash — keep `splash_damage` circle per spec. |
| `o001` Catapult | `burning_ammo` | “**225 AoE** burn for 2.5 seconds” at impact (`A02J` / `Abof` parent); ground DoT patch, not line/breath. |
| `h02N` Serpent Rock | `poison_area` | “Spits poison onto an **area near** a random enemy unit” — ground-target circle (`radius: 300`). |
| `o006` Defensive Kodo Rider | `armor_aura` | “allies in **900 range**” — buff aura; no damage geometry. |
| `o008` Melee Kodo Rider | `melee_damage_aura` | “allies in **900 range**” — buff aura. |
| `n02G` Forest Troll Trapper | `mass_ensnare` | Multi-target ensnare (≤5 air); CC not shaped damage. Cast range 600 (`A0FB`). |
| `n01O` Troll Trapper | `ensnare` | Single-target air CC (`A06I`); not AoE damage. |

### Non-AoE abilities reviewed (no shape fields)

All remaining abilities are single-target buffs/debuffs, passives (critical strike, berserk, spell steal/resist, flying, ground only, poison on hit), or global legendaries (`global_stasis`, `global_healing`, `global_endurance`, `tribal_blessing`). None mention cone / line / cleave / breath / wave damage patterns.

## Needs engine wiring (integrator)

*(none for shaped AoE — race has zero authored `shape` / `area: "front"` / `lineWidth` fields)*

### Optional follow-ups (not shaped-AoE scope)

- **`pulverize` proc timing** — on-attack proc may need separate combat hook from static cone/cleave; geometry remains circle if wired via `applyShapeDamage` with `shape: "circle"` or existing `nearbyUnits`.
- **`splash_damage` falloff** — distance-based damage reduction is splash semantics, not capsule/line migration.

## Data changes

**`orc.json`:** no edits — no qualifying shaped abilities found.
