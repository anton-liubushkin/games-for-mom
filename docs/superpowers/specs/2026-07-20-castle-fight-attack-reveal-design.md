# Castle Fight — Attack Reveal Flash (WC3 Fog Flash)

## Goal

Match Warcraft III **Fog Reveal on Attack**: when an enemy attacks (or spell-targets) a friendly unit from fog / across a cliff ledge, briefly reveal a circle around the attacker so the defender can see and return fire (uphill shots still roll the 25% high-ground miss).

This closes the gap left by high-ground vision occlusion: a tower on the enemy plateau can shoot midfield units while remaining invisible until someone crosses the ledge or a flash opens.

## Non-goals

- Permanent low→high vision through the ledge for ranged / siege
- Changing high-ground miss chance or attack ranges
- Gating `pickTarget` / combat AI on fog of war
- Replacing existing ability-authored reveals (Purify, Celestial Chi Tower, etc.)

## WC3 constants (defaults)

| Constant | WC3 value | Castle Fight |
| --- | --- | --- |
| Fog Reveal Radius - Attacking Unit | `200` | `200 * COMBAT_RANGE_SCALE` → **80 px** |
| Decay Time - Fog of War Flash | `3.00` s | **3 s** |

Flash vision **ignores occluders** (cliffs / trees), same as WC3 fog modifiers.

## Trigger

Push or refresh an attack-reveal area for the **victim's side** when:

1. An attacker (unit, building/tower, or castle turret) commits an attack via `fireAttack` (or the shared path that launches that attack), **or**
2. A spell ability selects / damages an enemy unit in a way that already counts as “targeted” for combat (reuse the same helper at those call sites if already centralized; otherwise start with `fireAttack` only and extend if a clear shared hook exists).

Rules:

- Reveal **around the attacker** (position at commit time).
- Duration **3 s**; the same attacker source refreshes one flash (update `remaining` / center), does not stack many circles.
- Fires even if the shot cliff-misses or status-misses after the attack is committed (the attack attempt happened).
- Side owning the flash = side of the damaged/targeted victim (and allies via that side’s FoW).
- Do not flash for friendly fire / same-side.

## Visibility integration

Reuse `state.revealAreas` (already ticked in the sim).

Each attack flash entry:

```text
{ x, y, radius, side, remaining, sourceKey }
```

- `sourceKey`: stable id for the attacker (`unit:<id>`, `building:<side>:<id>`, `turret:<side>:<slot>`, …) so refreshes replace prior flash from that source.
- Wire into `isWorldVisible` / `punchVisionMask`: if a point lies inside any active `revealAreas` for that side, it is visible **and cliff occlusion does not apply**.
- Existing ability reveals without `sourceKey` keep working (duration/radius as authored).

Air vision and own-base strip rules unchanged.

## Combat / AI

- Leave acquisition (`pickTarget`, structure acquire) independent of FoW — Castle Fight auto-march behavior stays.
- High-ground miss continues to apply when shooting up once the target is engaged.
- Player FoW + flash is what makes the cross-lane plateau tower readable when it opens fire.

## Visual

Optional light reuse of existing `reveal-area` FX when a flash is created/refreshed (keep subtle; no new VFX system required). If noisy, skip FX and rely on fog hole alone.

## Tests

- Midfield ground scout still cannot see idle enemy plateau (no flash).
- Enemy tower (or ranged unit) on plateau fires at midfield unit → within flash radius, plateau attacker point becomes visible to victim side for ~3 s.
- Flash ignores cliff occlusion (visibility true even when source cliff is 0).
- Second shot from same attacker refreshes duration (still one area for that `sourceKey`).
- Uphill ranged after reveal still subject to `HIGH_GROUND_MISS_CHANCE`.
- Radius scales as `200 * COMBAT_RANGE_SCALE`.

## Success criteria

- Being shelled from an unseen high-ground tower briefly reveals that tower so return fire (with miss) is possible.
- Idle enemy plateau stays fogged from midfield.
- No permanent “siege sees through ledge” shortcut.
