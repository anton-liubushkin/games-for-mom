# Elf shaped AoE audit

**Sources:** `castle-fight/data/elf.json`, CFDE `https://castlefight.cfd/api/meta/race/Elf`, `cfde-map-extract.json` object tooltips.

**Summary:** 1 ability annotated. Elf has one clear line/capsule case (Ballista). No cones, expanding cones, or traveling damage waves in this race.

## Annotated

- `e005` Ballista — `line_damage` — **capsule** — CFDE tip: *"This unit's attacks hit all units in 200.0 range behind its target"* (`objectsById.e005.extendedTooltip`, live API). Authored `shape: "capsule"`, `range: 200`, kept `radius: 200` for adapter compat. `halfWidth` omitted (not in tip; engine default 25% of range).

## Left as circle / splash / chain

- `n01Y` Dragonhawk Rider — `solar_strike` — **circle** — *"Strikes up to 4 air units in a 400 AoE"*; radius 400 + maxTargets filter, not a wedge/line.
- `h014` Arcane Tower — `multishot` — **multi-target** — up to 5 separate attack targets, not an AoE shape.
- `h00U` Bloodthirster — `bouncing_attack` — **chain bounce** — up to 3 targets with damage falloff, not a geometric strip.
- `h07B` / `h00W` sorceress / Wizard — `healing_wave` — **chain heal bounce** — name contains "wave" but behavior is ally chain, not traveling damage slab.
- `h07B` / `h00W` — `chain_lightning` — **chain bounce** — proc chain on attack, not shaped AoE.
- `h00W` — `firebolt` — **single target** + DoT burn.
- `h00Z` — `hex` — **single target** polymorph.
- `h005` — `light_beam` — **single target** beam + dispel.
- `h059` — `bright_aura_of_grace` — **aura** revive proc, no damage shape.
- All `headshot`, `evade`, `critical_strike`, `spell_resistance`, `feedback`, `faerie_fire`, `ground_only`, `flying`, `immune`, `legendary_spell_resistance` — no AoE geometry.

## Needs engine wiring (integrator)

- `line_damage` (Ballista) — **already wired** via `applyLineDamage` → `shapeFromAbility` → capsule. Explicit `shape`/`range` in data documents intent; no new runtime path required. Optional: tune `lineWidth`/`halfWidth` if map object data or playtest shows default 25%-of-range corridor is too wide/narrow (CFDE tip gives length only).
- `firebolt` / `chain_lightning` — **wired** via `castSpellMissile` (fireball home + burn on impact; chain lightning ballistic hops with pierce falloff).
- `solar_strike` — **target filter**, not shape: engine must enforce air-only + max 4 targets inside the 400 circle (existing fields `maxTargets`, radius); not a shaped-AoE integrator task; unchanged by spell-missile work.
- `healing_wave` — **chain heal** via ballistic `castSpellMissile` hops (ally nearest-from-last, falloff); not `spawnTravelingWave`. Map: cast `A0A7` aran=500, wave data `A0A8` Ocl1/2/3 + aran=900 bounce.
