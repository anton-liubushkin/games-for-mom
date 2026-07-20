# Castle Fight — Fog of War

## Goal

Optional hard fog of war for the human player: hide enemy units/buildings outside vision; darken unseen terrain. Toggle in the top HUD (default **off**).

## Visibility (player)

Always visible:

1. Entire player build zone (all build cells) and the player castle footprint.
2. Circles around living player units and castle defenders — radius = `effectiveSight` (same as combat acquisition).
3. Circles around living player buildings:
   - Ordinary buildings: **300px**.
   - Gun towers (`tower.range` finite and &lt; 5000 wu): `(range × COMBAT_RANGE_SCALE) + 50px`.
   - Map-wide artillery ranges fall back to the ordinary 300px.

## Hidden when FoW on

- Enemy units, buildings, and projectiles whose world position is outside the vision mask.
- Tooltips / hover for those entities.

## Non-goals

- Explored-memory fog (gray once-seen).
- Affecting AI logic or combat simulation.
- True Sight / detection as a separate system.
