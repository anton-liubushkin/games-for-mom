# Bouncing Attack — mbounce parity design

## Goal

Weapon bounce attacks (Bloodthirster, Glaive Thrower, etc.) use the same
**recursive hop + damage-on-impact** pipeline as Chain Lightning. Visual and
damage type stay weapon-based. Numbers come from CFDE `war3map.w3u`, not
guessed defaults.

## Source of truth (`war3map.w3u`)

Units with Bouncing Attack use weapon type **`ua1w = mbounce`**:

| Field | Meaning |
|-------|---------|
| `ua1f` | Bounce search radius (Area of Effect — Full Damage) |
| `udl1` | Damage loss factor per bounce |
| `utc1` | Maximum targets including the primary |
| `umis` | Missile speed (optional; keep existing projectile profile unless wired later) |

Examples: Bloodthirster `ua1f=450`, `udl1=0.3`, `utc1=3`.

## Runtime

1. Primary target takes normal weapon damage on the usual AA impact.
2. Remaining hops (`utc1 - 1`): from the current victim, pick nearest unvisited
   enemy within `ua1f * COMBAT_RANGE_SCALE`, spawn a homing weapon missile,
   apply `weaponDamage * (1 - udl1)^k` on impact, continue.
3. Visual: attacker weapon projectile profile (not lightning FX).
4. Damage: `applyRawDamageToUnit` with weapon attack type (`skipReactive`).

## Data

Race JSON abilities carry `bounceRange` (= `ua1f`), `maxTargets` (= `utc1`),
`damageReductionPerBounce` (= `udl1`). Map extract summarizes these weapon
fields for audits.

## Out of scope

- Changing Chain Lightning `bounceRange` approximations.
- Wiring Greater Skeletal Mage bounce into Undead roster (object has mbounce;
  summon currently has empty abilities — separate task if needed).
