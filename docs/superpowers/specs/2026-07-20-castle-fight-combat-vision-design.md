# Castle Fight — Combat Requires Vision (FoW Gate)

## Goal

Units, towers, and castle turrets may only acquire / keep attack targets that are **visible** to their side under the same FoW rules used for rendering (including cliff occlusion and WC3 attack-reveal flash).

## Rule

A candidate point is attackable only if `isWorldVisible(state, x, y, attackerSide)` is true **and** existing range / `canNotice` / acquire checks pass.

## Scope

- `pickTarget`, `targetStillValid`, tower fire target pick, castle defender fire
- Both player and AI
- Melee and ranged

## Exception

- `tower.randomBattlefield` (Artillery) may fire without FoW spotting — CFDE long-range siege shells the map blindly.

## Non-goals

- Changing miss chance, cliff geometry, or sight radii
- New shared-vision systems beyond existing FoW + reveal flash
