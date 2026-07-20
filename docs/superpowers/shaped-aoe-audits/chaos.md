# Chaos shaped AoE audit

**Race:** `chaos` | **Source:** `castle-fight/data/chaos.json`, CFDE `https://castlefight.cfd/api/meta/race/Chaos`, `cfde-map-extract.json`

## Annotated (3)

| Unit | Ability | Shape | Evidence |
|------|---------|-------|----------|
| `n009` Chaos Warrior | `cleaving_attack` | `cone` + `area: "front"` | CFDE tip: "175 range **in front of this unit**"; extract `A05W` (parent `ACce`) `aare=175`, `nca1=0.25` |
| `n00Z` Chaos Champion | `cleaving_attack` | `cone` + `area: "front"` | CFDE tip: "200 range **in front of this unit**"; extract ACce child `aare=200`, `nca1=0.35` |
| `n02K` Twin Weeper | `cleaving_attack` | `cone` + `area: "front"` | CFDE/e00E tip: cleave **in front**; object `A0FQ` `aare=350`, `nca1=0.5` (JSON already had frontal target) |

All three use existing `radius` as cone `range` (authored CF diameter convention). Default half-angle (~60°) applies unless integrator sets `halfAngle` / `coneAngle`.

## Left as circle / splash

| Entity | Ability | Why |
|--------|---------|-----|
| `n000` infernal | `immolation` | "all enemies in 300 range" — radial aura around caster |
| `n001` Red Dragon | `splash_damage` | True splash around impact target; spec says do not force cone |
| `n00Z` Chaos Champion | `roar` | Ally damage buff in 525 range — circular buff aura |
| `z000` Quill Demon | `quill_aura` | Ally reflect shield in 350 range — circular aura |
| `n02K` Twin Weeper | `smile_and_cry` | Poison DPS in 600 range (`A0FR` `aare=600`) — radial aura, not directional |
| `n02L` Twin Smiley | `thunder_clap` | Classic WC3 ground stomp in 600 range (`A0FS` `aare=600`) — circle |
| `h01F` Volcano | `eruption` | "area around a random enemy unit" — point-centered AoE |
| `z000` Quill Demon | `bouncing_attack` | Chain bounce to second target, not a line/capsule geometry |
| All other abilities | — | Single-target, buff, proc, or non-area (Curse, Bash, Critical Strike, Present of Chaos, Erase, Hell's Fist, etc.) |

## Needs engine wiring (integrator)

| Ability | Why data alone is not enough |
|---------|------------------------------|
| `cleaving_attack` (`n009`, `n00Z`) | **Was** hitting via non-frontal circle cleave path until `area: "front"` added; integrator should confirm `applyCleave` → `shapeFromAbility` cone path after data merge (runtime already supports this). |
| `eruption` | Duration-based DPS (2.75s), random target pick, 6-unit concurrent cap, 40% building modifier — not a static `ShapeDesc`. |
| `present_of_chaos` | Random single-target proc table (explode / kill / mutate / hex / etc.) — no area geometry. |
| `erase` | Global type-wide kill across enemy roster — not spatial AoE. |
| `hell_s_fist` | Random building disable + chaos damage + rare legendary/castle targeting + DoT — building-centric, not unit shape. |
| `smile_and_cry` | Tick aura already wired in skills; circle geometry only — no shaped-AoE migration needed. |
| `bouncing_attack` | Requires bounce target selection logic, not `capsule`/`cone` hit test. |

No traveling-wave, line-damage, fire-breath, or expanding-cone candidates found in Chaos roster.

## Summary

- **Annotated:** 3 frontal cleaves (`cone` + `area: "front"`)
- **Explicit shapes skipped:** 0 lines / 0 expanding cones / 0 waves
- **Primary integrator action:** Verify Chaos Warrior and Chaos Champion cleaves use frontal cone damage after annotation (Twin Weeper cleave was already frontal-targeted)
