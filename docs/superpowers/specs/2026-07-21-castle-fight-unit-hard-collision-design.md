# Castle Fight — Unit–Unit Hard Collision (No Forward Shove)

## Goal

Living units (ally and enemy) act as hard pathing obstacles for ground movement, similar to buildings: a unit behind a stopped fighter **goes around**, and must not **push** the front unit forward along the march.

## Non-goals

- Full WC3 turn-rate / formation AI
- Removing all soft spacing (pixel stacking still prevented laterally)
- Air↔ground collision

## Behavior

1. **Steering:** nearby same-layer units are hard blockers for sidestep (stronger lateral than today’s 55/45 blend).
2. **Move resolve:** after a step, the mover may not remain inside another unit’s collision radius — slide laterally or reject the forward component (mover moves; blocker stays).
3. **`separateUnits`:** no along-march shove. Separation is lateral (perpendicular to side march) and/or only the rear unit is displaced. Ally and enemy treated the same.
4. **Dense crowds** may advance via lateral weave, not by bowling through the front rank.

## Tests

- Stopped front unit + rear marcher: front `x` barely changes; rear clears past or ends beside (not stuck dead-center behind).
- Same with an enemy as the front blocker.
- Existing crowd/spacing tests adjusted if they assumed forward shove.
