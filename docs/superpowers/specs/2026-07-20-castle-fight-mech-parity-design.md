# Castle Fight — Mech (Механизмы) Full Parity

## Goal

Bring the **Mech** race to full **mechanical and text** parity with CFDE (Beta 9.04 map extract + live API / changelog). Visual VFX are out of scope.

Every Mech building and unit must:

1. Match combat stats from map object data.
2. Have every tip ability backed by data **and** a working engine handler (or an explicit, documented approximation).
3. Show correct RU/EN numbers that match combat values used by the port.
4. Show a correct toolbar `role` (air only when the produced unit is actually flying).

## Decisions

| Topic | Choice |
|---|---|
| Scope | Full race parity (all buildings, units, abilities, toolbar, locales) |
| Delivery | Vertical slices by building line; shared engine primitives introduced in the first slice that needs them |
| Combat stats source | **Object data** (`cfde-map-extract.json` / `war3map.w3u`): `damage = base + dice×(sides+1)/2` |
| Tip vs object DPS mismatch | Prefer object for combat. UI shows the same combat numbers. Do **not** half tank damage to match CFDE tip quirks. Record tip discrepancies in `assumptions` / `notes` |
| Light Tank `damage: 32` | Treat as a tip-matching hack; restore to object average |
| Gobbo Machinist | Invulnerable (`Avul`) **and** timed life **60s** (changelog); `moveType: fly` → `isAir: true`; no collision (changelog); untargetable by enemy acquisition; periodic spawn from Spare Part Heap is intentional |
| Untargetable rule | Enemy `pickTarget` / special-building acquisition **skips all units with `invulnerable`** (WC3 `Avul` semantics). Do not invent a Gobbo-only exception unless a future non-Gobbo invul unit must remain targetable |
| Mine Layer | Core behavior already implemented; keep documented approximations for lay interval / mine cap unless map data provides exact values |
| Protection Center role | `isLegendary: true`, `role: "legendary"` (same pattern as Power Plant / Shield Generators) |
| Non-goals | VFX polish, online, CFDE lobby modes (`-um`, etc.), Gobbo rally UI unless a shared rally system already exists |
| Plan shape | One implementation plan with 10 sequential slices and a green test bar after each slice; not split into multiple PRs unless the plan later proves too large mid-flight |

## Sources of truth (priority)

1. Map extract: `castle-fight/_ref/extract/` + `data/cfde-map-extract.json` — combat, ability fields, move type, lifespan-related abilities.
2. CFDE changelog ([castlefight.cfd/changelog](https://castlefight.cfd/changelog)) — Gobbo lifespan 60s, fly, retarget, no collision, spawn cadence notes.
3. CFDE API tips — names, ability prose; numbers used in UI only when they match object combat, otherwise port combat numbers.
4. Prior audits: agent transcript [Castle Fight map sources](0ebc4065-fb31-43fa-905e-09c4b88b3558).

## Current state (baseline)

### Already close to OK

- Lunatic Goblin: Suicide + Detonate (wired + tests).
- Goblin Shredder: Inducted Rage + scaled Detonate + shredder attack (wired + tests).
- Flamegunner / Sergeant: line damage, astral grenade (wired + tests).
- Energy Tower: bouncing attack + Energy Burst (wired + tests).
- Mine Layer: drops mines while idle; ground enemies trigger; flyers ignore (wired + tests). Cadence/cap are approximations.
- AA Rockets on Rocket Tank: wired + tests (cadence approximation).
- Iron / Adamant Golem: CC immune + spell resist / pulverize / bash largely wired.
- Gobbo: invul + auto-repair + attach + one-repairer-per-target (wired + tests) — **incomplete** vs original (see gaps).

### P0 gaps

| Gap | Original | Port today |
|---|---|---|
| Toolbar `role` | Tank / Gun lines are ground producers | `inferRole` matches `\bair\b` inside “Can't attack Air” → UI shows «Воздух» |
| Gobbo lifetime | 60s lifespan, then expire (no immortal army) | No authored `lifetime`; units persist forever |
| Gobbo targeting | Invulnerable and should not be chosen as attack target | Damage negated, but enemies still `pickTarget` them |
| Gobbo movement | Flying (`moveType: fly`) | `isAir: false` |
| Tank armor | −12 / −18 / −24 flat, floor 5 | Ability stubs without `flatDamageReduction`; floor 5 missing in combat path |
| Power Plant | Aura: buildings +2 armor; towers +25% dmg; special +0.20 mana/s; creeps +150 HP, +4 armor, +20% dmg, 15% SR | Data mostly inert; render draws radius only |
| Goliath | Immune, Extreme SR 90%, Stinger Missiles (siege AA), Target Priority (air) | `abilities: []`; single hero weapon with CD 0.1 |

### P1 gaps

- Blue / Red Shield Generators: cast path exists; missing manaCost, consume-on-block, greater charges / heal / eraser fidelity.
- Roterothopter / Gyrocopter: second attack weapons from tips/object not modeled.
- Goblin Rocketeer: splash listed on building tip, missing on unit data.
- Protection Center: tip Legendary; data `isLegendary: false`, `role: melee`.
- Tank / Adamant / Energy Tower tip DPS vs object averages — resolve via object policy above.
- RU locales: some ability strings omit key numbers (`power_buildings`, `aa_rockets`).
- Spare Part Heap: first Gobbo should spawn instantly (changelog); port uses generic spawn delay factor.

## Architecture

### Data

- Primary file: `castle-fight/data/mech.json`.
- Prefer fixing `scripts/fetch-races.mjs` heuristics (`inferRole`, armor parsing, lifespan export) so regeneration does not re-break Mech; hand-curate only where the script cannot be correct yet.
- Locales: `castle-fight/data/locales/ru.json` — ability and entity strings with the same numbers as combat data.
- Document approximations with `approximation: { approx: true, reason, source }` on the ability (existing pattern).

### Engine primitives (introduce when a slice needs them)

| Primitive | Used by | Notes |
|---|---|---|
| Correct `inferRole` / building `role` | Toolbar, AI `isAirProducer` | Prefer produced unit `isAir`; never classify from “Can't attack Air” |
| `unit.lifetime` from definition | Gobbo (and future summons) | Engine already ticks `unit.lifetime` → HP 0 |
| Untargetable / skip invulnerable in `pickTarget` | Gobbo (all `invulnerable`) | Damage negation alone is not enough; acquisition must skip them |
| `flatDamageReduction` + `minDamageAfterFlat` (floor 5) | Tank armor | Engine already reads `flatDamageReduction`; add floor |
| Aura applying spawn bonuses (+maxHp, etc.) | Power Plant | May require extending aura application on unit spawn / building tick |
| Dual weapon / secondary AA attack | Goliath Stingers; possibly Gyro/Rotor | Prefer a small shared secondary-attack hook over one-off Goliath code |
| Shield consume / manaCost fidelity | Blue/Red generators | Extend existing `energy_shield` path |

### UI / texts

- Toolbar card `role` comes from building definition — must be fixed in data.
- Unit tooltips: “Летающий” from `unit.isAir` (already).
- Ability descriptions: RU mirrors EN combat numbers after parity fixes.

### Testing

- Extend `castle-fight/tests/mech-audit.test.mjs` as the race checklist.
- One focused test file per heavy new primitive if the audit file grows too large (e.g. tank-armor, power-plant, goliath).
- Every P0 gap gets at least one regression test before the slice is done.

## Implementation slices

Execute in order. Each slice: data → engine → locales → tests → manual smoke if needed.

### Slice 1 — Toolbar / roles

- Fix `inferRole` in `fetch-races.mjs`.
- Correct `role` on Tank Factory, Assault/Heavy/Rocket Tank factories, Gun Smith, Arsenal.
- Keep Aircraft Factory / Bomber Factory as `air`.
- Mark Protection Center `isLegendary: true`, `role: "legendary"`.

### Slice 2 — Spare Part Heap / Gobbo Machinist

- Data: `isAir: true`, `lifetime: 60` (definition field applied at spawn), keep `invulnerable` + `auto_repair`; collision radius 0 / no blocking if the port models unit collision.
- Engine: apply definition lifetime on spawn; `pickTarget` and special-building acquisition skip `invulnerable` units; verify attach / one-per-target / retarget when fully healed still work.
- Spawn policy: first Gobbo immediate (changelog “one gobbo spawned instantly”); subsequent spawns every 30s (`spawnInterval` / API buildTime).
- Repair rate: prefer object `A09K` fields over bare 5%/s if extract exposes a clear ratio; otherwise keep documented approximation.
- Tests: expires at 60s; enemies do not target; still repairs; `isAir: true` so ground mines do not treat Gobbo as a ground trigger victim incorrectly if applicable.

### Slice 3 — Tank line

- Author `flatDamageReduction` 12 / 18 / 24 on light / medium / heavy tank armor abilities; combat floor 5.
- Restore Light Tank (and any other tip-hacked) damage to object average.
- Re-verify Lay Mine numbers (250 / 125, radii 150 / 375 with `COMBAT_RANGE_SCALE`); keep interval/cap approximation documented.
- Re-verify AA Rockets (85 damage, range 850) against extract; keep cadence approximation if tip lacks rate.
- Tests: armor reduction + floor; mine detonation; AA rocket hit on air.

### Slice 4 — Aircraft

- Read second-weapon fields for Roterothopter / Gyrocopter from extract; implement dual-weapon if object data has a second attack. If object has only one attack but tip lists two DPS lines, implement the tip’s second attack as a documented approximation and note the source conflict.
- Confirm air-only targeting + Bash remain correct.

### Slice 5 — Demolition / Rocketeer

- Add Rocketeer splash if tip/object require it.
- Lunatic Goblin already OK — regression only.

### Slice 6 — Golems

- Resolve Adamant armor tip 16 vs object 15 → object **15**.
- Confirm Immune = CC immunity (not true invul); spell resist 30% / 90%.

### Slice 7 — Shredder → Goliath

- Shredder: regression on Inducted Rage stacks / Detonate table.
- Goliath: author all tip abilities; implement Stinger Missiles (siege, air-capable secondary), Target Priority (prefer air), Immune + Extreme SR 90%.
- Fix weapon model so DPS is not a single 0.1s hero swing unless object truly says so.

### Slice 8 — Power Plant + Shield Generators

- Power Plant: full aura per tip (building armor, tower damage, special mana regen, creep +150 HP / +4 armor / +20% dmg / 15% SR).
- Blue Energy Shield / Greater (Red): full tip/object fidelity — manaCost, prefer unshielded allies, consume-on-block; greater charges/heal/eraser.

### Slice 9 — Energy Tower polish

- Align bounce count, falloff, Energy Burst parameters with object/tip; document remaining approximations.

### Slice 10 — Locales + full audit

- RU strings for all updated abilities (include numbers).
- Roster checklist test: every unit/building has expected ability ids; no ground producer with `role: "air"`; Gobbo invariants; Goliath non-empty abilities; Power Plant aura fields present.

## Roster reference (IDs)

### Buildings (hotkey order Q W E R / A S / Y X / D F)

| ID | Name | Produces |
|---|---|---|
| h05J | Aircraft Factory | h06Q Roterothopter |
| h05X | Tank Factory | h06T Light Tank |
| h05M | Demolition Lab | n01V Lunatic Goblin |
| h05T | Gun Smith | z002 Flamegunner |
| h05V | Golem Factory | n01X Iron Golem |
| h05U | Lumber Mill | n01T goblinshredder |
| h05L | Energy Tower | — |
| h09T | Power Plant | — |
| h06J | Blue Shield Generator | — |
| h069 | Spare Part Heap | n01U Gobbo Machinist |
| + upgrades | Bomber, Assault/Heavy/Mine/Rocket Tank, Arsenal, Rocket Lab, Precious Golem, Protection Center, Red Shield | … |

### Units

h06Q, h06R, h06T, h099, h06S, h06U, h098, z002, z003, n01V, n02M, n01X, n024, n01T, n02J, n01U.

## Done criteria

- [ ] No Mech ground producer shows toolbar role «Воздух».
- [ ] Gobbos expire (~60s), stay invulnerable to damage, are not enemy attack targets, fly, repair per rules.
- [ ] Tank armor flat reduction + floor 5 active in combat.
- [ ] Power Plant aura affects buildings and spawned creeps as tipped.
- [ ] Goliath has working tip abilities (not empty array).
- [ ] Shield generators match tip/object economy and behavior (manaCost, consume, greater extras).
- [ ] `mech-audit` (and related) tests green.
- [ ] RU ability texts include the combat numbers we ship.

## Out of scope

- Particle effects, death animations, mine/rocket art beyond existing FX hooks.
- Perfect pixel/animation match to WC3.
- Rebalancing Mech away from CFDE.
- Other races (except shared primitives that happen to help them).
