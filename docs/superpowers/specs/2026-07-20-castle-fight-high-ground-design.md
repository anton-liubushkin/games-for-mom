# Castle Fight — High Ground (WC3 Cliffs)

## Goal

Give each base a discrete cliff level above midfield, matching Warcraft III high-ground rules:

1. **25% miss** when a ranged (projectile) attacker on lower cliff shoots a target on higher cliff.
2. **Vision occlusion**: vision sources on lower cliff do not reveal enemy high ground beyond the ledge.
3. **No attack-range bonus** from elevation.
4. **Visual ledge** at each base entrance so the plateau reads clearly.

## Non-goals

- Continuous heightmaps / smooth slopes as combat geometry
- Bonus range when shooting downhill
- Importing CFDE `w3e` cliff data
- Melee high-ground miss

## Cliff geometry

| Level | Region |
| --- | --- |
| `1` | Own/enemy base strip: map edge through `baseFrontX` (build zones, castle, pockets, fence) |
| `0` | Midfield between `baseFrontX(player)` and `baseFrontX(ai)` |

- `cliffLevelAt(map, x, y)` → `0 | 1` from X only (Y unused for level; reserved for future).
- Gates/ramps: crossing `baseFrontX` changes level; no intermediate levels.
- Air units: ignore cliff for miss and for vision occlusion (treat as always able to see/attack without uphill miss).

## Combat

- Constant `HIGH_GROUND_MISS_CHANCE = 0.25` (WC3 `ChanceToMiss`).
- On ranged `fireAttack` (and equivalent projectile spawn): if attacker cliff < target cliff, and neither side is air → roll miss before damage/projectile.
- Independent of status miss (`sandcloud` etc.): status miss rolls first (existing); high-ground miss is an additional check when applicable.
- Same level or downhill: no cliff miss.
- Show a small floating "Miss" / reuse existing miss FX if present.

## Vision

- When testing visibility of point P for side S:
  - Own base strip remains fully visible (`isInsideBaseVision`) as today.
  - A ground vision source on cliff 0 cannot reveal a point on cliff 1 that belongs to the **enemy** base strip (beyond that side’s `baseFrontX`).
  - A source already on cliff 1 (or air) can reveal within its radius normally, including midfield.
  - Looking down (source cliff 1 → point cliff 0): allowed within radius.

## Visual

- At each `baseFrontX`: draw a ledge band (darker lip + soft shadow toward midfield).
- Base plateau: slightly lighter grass tint; midfield unchanged or slightly darker.
- Optional 2–6px vertical draw offset for entities on cliff 1 (render-only; gameplay XY unchanged).

## Tests

- `cliffLevelAt` is 1 inside each base strip, 0 in midfield.
- Ranged uphill attacks miss at ~25% over many rolls; melee does not.
- Downhill / same-level ranged does not use cliff miss.
- Air attacker or air target skips cliff miss.
- Ground vision from midfield does not reveal a point behind the enemy fence; a unit on the enemy plateau does.
- Ledge helpers exist / smoke render does not throw.

## Success criteria

- Bases feel elevated; attacking up into a base is unreliable for ranged.
- Fog respects the ledge against the enemy plateau.
- No range changes from elevation.
