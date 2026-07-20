# Shaped AoE — per-race swarm brief

**Goal:** For every race, annotate abilities that are cones / lines / frontal cleaves / expanding breaths / waves with the shaped-AoE fields, using CFDE + local extract as sources. Runtime already understands `shape` via `shapeFromAbility`.

## Spec / API (frozen)

See `docs/superpowers/specs/2026-07-20-castle-fight-shaped-aoe-design.md`.

Ability fields to set when evidence supports them:

| Field | Values |
|-------|--------|
| `shape` | `cone` \| `capsule` \| `expanding_cone` \| `circle` (omit if default circle OK) |
| `area` | `"front"` for frontal cleaves/breaths (also triggers cone adapter) |
| `halfAngle` | radians (optional; default ~π/3) |
| `coneAngle` | full degrees (optional alternative) |
| `lineWidth` / `halfWidth` | CF units for capsule |
| `startWidth` / `endWidth` | CF diameters for expanding_cone |
| `radius` / `range` | existing conventions (radius often authored as diameter) |

Also add a short `notes` / keep `approximation` when inventing widths from tip text only.

## Sources (in order)

1. Local race JSON: `castle-fight/data/<race>.json`
2. Local extract: `castle-fight/data/cfde-map-extract.json` (`abilitiesById`, `objectsById`)
3. CFDE HTTP API (prefer curl):
   - `https://castlefight.cfd/api/meta/race/{RaceName}` — RaceName capitalised as on site (`Human`, `Mech`, `Pandaren Empire`, …)
   - `https://castlefight.cfd/api/meta/unit/{sourceId}`
   - Unit/building pages under `https://castlefight.cfd/` if needed
4. Tip text keywords: `cone`, `in front`, `line`, `wave`, `breath`, `cleave`, `swipe`, `fan`, `behind`, `corridor`

## Heuristics

| Tip / ability pattern | shape |
|----------------------|-------|
| cleave / in front / frontal AoE | `cone` + `area: "front"` |
| line damage / pierce line / behind target | `capsule` (+ `lineWidth` if known) |
| fire breath / flamethrower / expanding blast | `expanding_cone` |
| splash rings / mortar / catapult | leave `splash_damage` circles — **do not** force cone |
| nova / around caster / all nearby | circle (omit shape or `shape: "circle"`) |
| traveling wave with duration | note in audit; set `shape: "expanding_cone"` or `capsule` if instant; flag wave for integrator |

## Constraints per race agent

- **ONLY edit** `castle-fight/data/<your-race>.json` and write audit to `docs/superpowers/shaped-aoe-audits/<raceId>.md`
- Do **NOT** edit `game.js` / `render.js` / other races
- Do **NOT** invent combat numbers; only geometry tags
- Prefer minimal diffs: add fields on existing ability objects
- English notes in JSON; audit markdown can be English
- No git commit

## Audit file format

```markdown
# <Race> shaped AoE audit

## Annotated
- unit/building id — ability id — shape — evidence (CFDE tip / extract)

## Left as circle / splash
- …

## Needs engine wiring (integrator)
- ability id — why data alone is not enough
```

## Done when

- Race JSON updated for clear cone/line/front cases
- Audit markdown written
- `node --check` not required; parent runs tests
