# Desert shaped AoE audit

**Race:** desert (`castle-fight/data/desert.json`)  
**Sources:** CFDE `https://castlefight.cfd/api/meta/race/Desert`, `cfde-map-extract.json` (A0J6, A0J7, A0GU, A0GR)

## Annotated (3)

- **h07E** (Ballista Tower) — **line_damage** — `capsule` — CFDE tip: "hits all units in 200 range **behind** its target"; `radius: 200`. Runtime already routes tower/unit line_damage through `applyLineDamage` → `shapeFromAbility`.
- **n02X** (Ogre) — **heavy_club** (swipe proc) — `cone` + `area: "front"` + `range: 100` — CFDE tip: "make **swipe** with club … nearby enemies"; map extract A0J6 `War4=100` matches existing `swipeRadius`.
- **n02Y** (ogrelord) — **club_mastery** (swipe proc) — `cone` + `area: "front"` + `range: 150` — CFDE tip: "make **swipe** with club … nearby enemies"; map extract A0J7 `War4=150` matches existing `swipeRadius`.

## Left as circle / splash

- **n034** — **splash_damage** — true msplash rings (ua1f/h/q); do not force cone.
- **n02Z** — **splash_damage** — siege splash rings; unchanged.
- **n02Z** — **salamander_s_poison** — "spit … in 130 **area**" (no directional language); keep circle splash on proc.
- **n030 / n035** — **sandcloud** — vision/miss debuff in authored radius; circle aura.
- **n035** — **sandshield** — nearby-enemy attack-speed aura; circle.
- **n02U** — **razorspray** — "sprays razor fins in 400 range" reads as radial reactive burst centered on victim (A0JD parent ANab); no cone/line evidence.
- **n03A** — **global_sandstorm** — map-wide debuff, not a local shape primitive.
- **n034** — **harpy_swarm** — single-target summon, not AoE geometry.
- **n032** — **steal_life** — single nearby enemy pick, not shaped damage.

## Needs engine wiring (integrator)

- **heavy_club / club_mastery swipe** — **Wired:** `applyClubSwipe` uses `shapeFromAbility` + frontal cone toward the primary hit; stun half stays single-target on the separate proc branch.
- **Ballista Tower line_damage** — data tagged; confirm tower volley path passes building `abilities` into hit resolution (currently `towerStats.abilities ?? def.abilities`) so `applyLineDamage` sees `line_damage` on first wiring pass.
