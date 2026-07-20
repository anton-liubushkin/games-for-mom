# Northern shaped AoE audit

**Sources:** `castle-fight/data/northern.json`, CFDE `https://castlefight.cfd/api/meta/race/Northern`, `cfde-map-extract.json` object tooltips.

**Summary:** 2 abilities annotated. Northern has two clear frontal cleaves (Polar Bear line, Magnataur). No line/capsule, expanding_cone, or instant breath abilities in this race. Pulverize and tower/drake splash stay circular.

## Annotated

- `n016` Magnataur — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"Each hit deals 40% of the normal damage to all enemies in 250 range in front of this unit"* (`n016.extendedTooltip`, live API). Authored `shape: "cone"`, `radius`/`aoe: 250`.
- `n018` polarbear — `cleaving_attack` — **cone** + `area: "front"` — CFDE tip: *"Each hit deals 27% of the normal damage to all enemies in 200 range in front of this unit"* (`n018.extendedTooltip`, live API). Authored `shape: "cone"`, `radius`/`aoe: 200`.

## Left as circle / splash / chain

- `n012` Wandigoo / `n013` Ancient Wandigoo — `pulverize` — **circle** (proc) — *"hit all enemies in 150 range … all units in 250 for half of the damage"*; self-centered dual-ring proc, not frontal wedge. `cleaveAbility()` handles via non-frontal branch.
- `n010` Azure Drake / `h03Q` Icy Tower — `splash_damage` — **splash rings** — missile splash with distance falloff (ua1f/ua1h/ua1q); do not force cone.
- `n014` Ice Queen — `frost_nova` — **circle** — *"75 damage to all enemies in a 300 AoE around the target"*; target-centered nova via `tryFrostNova`.
- `n016` Magnataur — `stomp` — **circle** — *"Stuns all ground units in 250 range"*; caster-centered nova via `tryUnitNova`, not a frontal shape.
- `n013` Ancient Wandigoo — `howl` — **circle debuff** — *"all enemies in 850 range"*; aura/debuff radius.
- `n014` — `crystal_aura` — **aura** — ally mana regen in 800 range.
- `h03L` Greater Frost Launcher — `greater_frost_bolt` — **circle** — *"freezes everything in 200 range"* on bolt impact.
- `h03O` World Freezer — `onset_of_winter` — **circle per orb** — chill/CC in 750 range around each orb's victim; random orb flight is not a geometric wedge/line.
- `h048`/`h047`/`h07W` legendaries — single-target bolt / air freeze / ground snow tile; no shaped damage geometry.
- All `frost_attack`, `frost_armor`, `chilling_attack`, `critical_strike`, `multi_shot`, `spell_resistance`, `immune`, `flying` — no AoE damage shape.

## Needs engine wiring (integrator)

- `cleaving_attack` (Magnataur, Polar Bear) — **already wired** via `applyCleave` → `shapeFromAbility` when `area: "front"`. Explicit `shape`/`area` documents intent; no new runtime path. Optional: tune `halfAngle`/`coneAngle` if playtest shows default ~60° wedge is too wide/narrow (CFDE tips give reach only).
- `pulverize` (Wandigoo line) — **already wired** as chance-gated circular cleave (inner 150 / outer 250 half damage). Do not add `area: "front"`; not a cone migration target.
- `onset_of_winter` — **custom handler** (`tryOnsetOfWinter`): random orb picks + 750-radius chill circles + separate random stun/freeze pools. Not a `spawnTravelingWave` candidate despite "fly into a random direction" flavor text; orb travel FX/damage path is bespoke.
- `snowfall` / Wrath of Winter synergy — **ground tile system**, not shaped AoE; integrator owns snow consumption separately.
- `stomp` — **nova path** (`tryUnitNova`), not cleave cone; circle FX is correct unless integrator wants explicit `shape: "circle"` on data (omitted — default).
- `frost_bolt` / `greater_frost_bolt` — **wired** via `castSpellMissile` (`frost_orb` profile, building home-to-structure; freeze + chaos on impact; Greater AoE circle at impact even if primary dies mid-flight).
