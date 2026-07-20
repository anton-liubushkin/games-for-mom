# Castle Fight Ability Transfer Audit & Runtime Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Make auto-fetched race abilities trustworthy: correct parse → correct tooltips → working runtime, race by race, starting with the highest-impact gaps found in the 2026-07-20 audit.

**Architecture:** CFDE tooltips → `scripts/fetch-races.mjs` structured abilities → race JSON → `js/engine/skills.js` (passives/on-hit/auras) + `js/engine/game.js` (auto-cast). Human curated actives remain the reference whitelist; other races must gain handlers or explicit “data-only” flags.

**Tech Stack:** Node tests (`node --test`), vanilla JS engine, CFDE live API for spot-checks.

---

## Findings summary (parallel review)

Auditors: Undead/Orc · Naga/Nightelf/Elf · Chaos/Corrupted/Desert/Elemental/Mech/Nature/Northern/Pandaren.

### Already fixed in this session
- Necromancer `Raise Dead`: CD/mana parse, auto-cast, summons, manaRegen.
- Production building tooltips no longer show unit skills as «Способности здания».
- Fetch/reparse: production buildings keep only native `Ability:` blocks (not unit `|cff80FF00` bullets).

### Systemic root causes
1. **Auto-cast whitelist is Human-centric** — units: `resurrection|prayer|blessing|chamber` (+ `raise_*dead`); buildings: `holy_power|purify` (+ raise dead). Everything else is tooltip-only.
2. **Parser often stores free text but misses structured fields** — aura bonuses, `spellDamageReduction`, cleave `damageFraction`, chain lightning damage/targets, bash `extra damage`, etc. → handlers run but deal 0 / noop.
3. **Misclassification** — reactive «when damaged» marked `active`; heal without CD as `passive` → `manaRegen=0`; orphan `Cooldown:` lines create false actives.
4. **Building mana** — `createSkillRuntime` zeros building mana pools; CD-only casts work (Human); mana-cost legendaries need a building-mana model before wiring.

---

## File map

| File | Role |
|------|------|
| `castle-fight/scripts/fetch-races.mjs` | Parse, manaRegen, building-own abilities |
| `castle-fight/scripts/reparse-*-abilities.mjs` | Refresh JSON without full refetch |
| `castle-fight/js/engine/skills.js` | On-hit, defense, auras, mana runtime |
| `castle-fight/js/engine/game.js` | Auto-cast loops, Raise Dead, combat tick |
| `castle-fight/js/tooltips.js` | Building vs unit ability display |
| `castle-fight/data/*.json` | Race rosters |
| `castle-fight/tests/*.test.mjs` | Regression |

---

### Task 1: Tooltip + production ability ownership (done / verify)

**Done:** `tooltips.js` filters unit-duplicate abilities; `parseBuildingOwnAbilities`; reparse all races.

**Verify:**
```bash
cd castle-fight && node --test tests/tooltips.test.mjs tests/fetch-abilities.test.mjs
```
Temple of Bone must show Raise Dead once under «Способности», never under «Способности здания».

---

### Task 2: Parser field extraction (unblock many “noop” skills)

**Files:** `scripts/fetch-races.mjs` (`structureAbility`), tests in `tests/fetch-abilities.test.mjs`

Extract from tooltip body when present:
- aura: `armor by N`, `damage by N%`, `attack speed by N%`
- `spell damage … reduced by N%` → `spellDamageReduction`
- cleave/pulverize: damage fraction + radii
- chain lightning: first target damage, max targets, bounce (default 500 if omitted)
- bash/headshot: `N extra damage` → `bonusDamage`
- strip `Turn off production to upgrade`

Then `node scripts/reparse-unit-abilities.mjs` (+ building reparse if needed).

**Test:** Kodo `armor_aura` gets `armorBonus`; Wizard chain gets `firstTargetDamage`; Defender-style spell resist gets reduction.

---

### Task 3: Building auto-cast pack A (race identity)

**Files:** `js/engine/game.js`, new tests `tests/building-race-skills.test.mjs`

Wire CD-only (no mana) legendaries first:
1. Undead `sudden_death` (Death Pit)
2. Orc `tribal_blessing`, `poison_area` (+ later global totems)
3. Naga `earthquake`, `tsunami`, `control_enemy`
4. Nightelf `starfall`, `resistance_of_the_wilderness`, `moonshine_blessing`
5. Elf `hex`, `light_beam`
6. Chaos `hell_s_fist`, `erase` (careful — erase is powerful)
7. Desert `global_sandstorm`, Northern `onset_of_winter`
8. Elemental `elemental_rain` / `meteor_shower`
9. Nature `call_of_nature`
10. Mech `energy_shield`

Pattern: `tryX` + register in `tryAutomaticBuildingCast`. Prefer shared helpers (global buff, random enemy kill, AoE spell) over one-off spaghetti.

**Test:** one building per helper family casts, sets CD, spends no unit mana.

---

### Task 4: Unit auto-cast pack A (support / control)

**Files:** `js/engine/game.js`, `tests/unit-race-skills.test.mjs`

Wire by mechanic family:
- **Buff ally:** `shaman_buff`, `frost_armor`, Nature `natures_touch` / `rejuvenation` / `heal` / `healing_wave`
- **Disable / purge:** `purge`, `ensnare` / `mass_ensnare`, `entangle` / `mass_entangle`, `astral_chains`, `faerie_fire`
- **Nuke / nova:** `frost_nova`, `solar_strike`, `firebolt`, `fan_of_spikes`, `stomp`
- **Summon:** `summon_lobsters`, `summon_treants` (need summon unit defs like skeletons)

Extend `tryAutomaticUnitCast` via id/name matchers or `ability.kind` set at parse time (`cast_buff`, `cast_disable`, …).

**Test:** caster with full mana + valid target spends mana and applies effect/CD.

---

### Task 5: On-hit / defense parity

**Files:** `js/engine/skills.js`, combat tests

Priority fixes:
1. Pulverize chance-AoE (don’t require `damageFraction` only)
2. Carrion Swarm cone (or temporary circle AoE)
3. Spell resistance fields → `resolveIncomingDefense`
4. Headshot → bash-like bonus
5. Demolish vs buildings
6. Lifesteal / poison / chill — second wave

---

### Task 6: Data classification cleanup

**Files:** `fetch-races.mjs` heuristics + targeted JSON fixes

- «When damaged» / reactive → `type: "reactive"` (not auto-cast, not manaRegen driver)
- Assassin `backstab` + Mana cost → active/special + regen
- Elder Blademaster orphan Cooldown on spell resist → passive
- Corrupted `splash_attack` manaCost on passive → drop cost or mark active
- Desert `razorspray` CD=1 misparse

---

### Task 7: Building mana model (before mana-cost legendaries)

**Files:** `skills.js` `createSkillRuntime`, building place/upgrade

If building has active with `manaCost>0` OR explicit caster role:
- use definition.mana as pool (not spawn interval)
- `manaRegen` via same formula as units

Keep production `stats.mana` as spawn interval only when `spawnUnitId` set.

---

### Task 8: Continuous audit harness

**Files:** `scripts/audit-abilities.mjs`, `tests/ability-audit.test.mjs`

Script output:
- actives with CD not in runtime registry
- mana pool + manaCost active + manaRegen=0
- production buildings with non-empty abilities overlapping unit ability ids
- aura missing numeric bonuses

Fail CI (or warn) when new gaps appear after fetch.

---

## Suggested execution order

1. Task 2 (parser) — multiplies value of existing handlers  
2. Task 8 (audit script) — measurable progress  
3. Task 3 then 4 — player-visible race identity  
4. Task 5 — combat feel  
5. Task 6–7 — correctness / edge cases  

## Out of scope for first pass
- Perfect CFDE parity for every exotic passive
- Full erase/control mind-control edge cases (implement simplified first)
- Re-curating Human JSON (already gold standard)

## Verification
```bash
cd castle-fight && npm test
# spot: play Undead (Death Pit + Necro), Orc (Shaman), Naga (Siren), Nature (Keeper)
```
