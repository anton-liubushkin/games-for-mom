# Nightelf shaped AoE audit

**Race:** Nightelf (`castle-fight/data/nightelf.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Nightelf`, unit API (`/api/meta/unit/{sourceId}`), `cfde-map-extract.json`  
**Scanned:** 33 abilities across 11 units + 4 buildings with abilities (2026-07-20)

## Summary

| Metric | Count |
|--------|------:|
| Abilities scanned | 33 |
| Shaped AoE annotated | **0** |
| Left as circle / splash / chain / non-shape | 2 circular damage/heal AoE + 2 chain/multi-target + 29 non-AoE |
| Engine wiring needed | **0** (no shaped descriptors authored) |

Nightelf has **no** cone, line, frontal cleave, fire breath, or traveling-wave **damage** abilities in CFDE tooltips, unit API, or local JSON. Map extract unit `e005` (Ballista, *Line Damage*) is `raceGuess: night_elf` but is **not** in the live Nightelf race roster (Ballista belongs to Elf in CFDE); current Nightelf siege is `e002` Glaive Thrower with bounce only.

## Annotated

*(none)*

## Left as circle / splash / chain

| Unit / building | Ability | Why not shaped (evidence) |
|-----------------|---------|---------------------------|
| `h07I` Starfall Obelisk | `starfall` | *"damaging all enemies in its area"* around a random enemy — persistent circular patch (`radius: 300`, `persistentArea: true`). CFDE + extract `h07I` tooltip; no cone/line wording. |
| `h08P` Silver Glade | `moonshine_blessing` | *"a blessing is applied around them. All nearby friendly units"* — ally circle heal/buff on proc (`radius: 300`). |
| `e002` Glaive Thrower | `bouncing_attack` | *"hit up to 4 enemies, dealing 30% less damage on each bounce"* — chain bounce targeting, not a pierce corridor (contrast Elf Ballista *Line Damage* / Mech Flamegunner). |
| `e003` Ranger / `e004` Amazon | `multi_shot` | Shoots at 3 / 7 targets simultaneously — separate attack targets, not a wedge or line. |
| `e007` Druid / `e00J` Sage Druid | `entangle` / `mass_entangle` | Single / multi-target ground DoT roots; no area geometry in tip. |
| `h073` Elune's Lantern | `feedback` | Single-target mana burn on tower attack. |
| `h07H` Obelisk of Wilderness | `resistance_of_the_wilderness` | Single random ally buff. |
| `n01Z` / `n020` Assassin line | `backstab` | Stealth single-target bonus damage; *"backstab"* is positional mechanic, not behind-target line AoE. |
| `e00A` Spirit of Vengeance | `revenge` | On-death single-target chaos damage to killer. |
| All `evade`, `feedback`, `corrosive_attack`, `spell_reduction`, `heal_on_kill`, `flying`, `ground_only`, `immune`, `legendary_spell_resistance`, `heal` | — | No AoE damage geometry. |

### Map extract note (out of roster)

- `e005` Ballista (`objectsById.e005`): *"Line Damage — hit all units in 200.0 range behind its target"* — **capsule** candidate, but unit is **not** in `nightelf.json` or CFDE Nightelf race entries; annotated under Elf (`elf.json` / `elf.md`).

## Needs engine wiring (integrator)

*(none for shaped AoE — race has zero authored `shape` / `area: "front"` / `lineWidth` fields)*

### Optional follow-ups (not shaped-AoE scope)

- **`starfall`** — persistent ground DoT circle; existing `persistentArea` + radius semantics, not `spawnTravelingWave`.
- **`bouncing_attack` (Glaive Thrower)** — chain/bounce resolver, not `applyLineDamage` / capsule.
- **`multi_shot`** — multi-target attack fan-out, not `unitsInShape` wedge.
- **`moonshine_blessing`** — reactive ally circle on being attacked; heal/buff, not damage shape migration.

## Data changes

**`nightelf.json`:** no edits — no qualifying shaped abilities found.
