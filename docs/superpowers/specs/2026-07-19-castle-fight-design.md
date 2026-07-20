# Castle Fight (Browser) — Design

## Goal

Browser mini-game inspired by Warcraft 3 custom map **Castle Fight**: indirect-control tug-of-war. Players build on their castle side; buildings spawn units that auto-march on lanes, fight, and try to destroy the enemy castle.

Lives in `castle-fight/` inside [games-for-mom](../../../README.md), static client, deployable like other games.

## Sources

- Live CFDE Human metadata: https://castlefight.cfd/api/meta/race/Human
- Live CFDE entry metadata: `https://castlefight.cfd/api/meta/unit/{id}`
- Frozen local snapshot: `castle-fight/data/human.json`, captured **2026-07-19**
- Official DE site and guides: https://castlefight.cfd/ and https://castlefight.cfd/help

## Decisions (approved)

| Topic | Choice |
|---|---|
| Mode | Solo vs AI, mirror race |
| Race | Human only (MVP) |
| Roster depth | Full Human roster and upgrade graph from the live CFDE metadata snapshot |
| Stats fidelity | Frozen API values in JSON; runtime approximations are named explicitly |
| Systems | Gold + lumber, mana, active/passive/building skills, corpses, upgrades, attack×armor table, legendaries; **no** items, perks, caging, sync |
| Map | 2 lanes, single round, destroy castle to win |
| Build UX | Select building → grid + snap ghost → LMB place; RMB / Esc / click outside build zone cancels |
| Tech | Vanilla JS + Canvas 2D, no bundler |
| Graphics | Simple shapes / role glyphs |

## Non-goals (MVP)

- Online / multiplayer
- Other races
- Items, perks, treasure, fog of war
- Builder pawn movement, repair, Rescue Strike
- Selling / relocating buildings
- Sound, WC3 art assets

## Architecture

```
castle-fight/
  index.html
  css/styles.css
  js/
    main.js
    render.js
    ui.js
    engine/
      game.js
      map.js
      economy.js
      combat.js
      ai.js
      skills.js
  data/
    human.json
    combat-table.json
    ai-personalities.json
    castle-defense.json
  tests/
  README.md
  package.json
```

- Logic modules are canvas-free and unit-testable in Node.
- The engine validates placement, production toggles, upgrades, spawning, combat,
  mana, casts, corpses, and building abilities. AI uses the same public actions.
- Render draws state snapshots; UI owns build-placement mode.

## Map & loop

- Horizontal map: player base (left) + AI base (right), two parallel lanes.
- Build grids on each half; no build on lanes or castle cells.
- Building binds to nearest lane by grid row; spawns onto that lane.
- Tick (~20–30 Hz logic, rAF render, clamped `dt`):
  1. Income / taxes
  2. Building cooldowns, production, towers, and automatic building casts
  3. Unit mana/status ticks and automatic casts
  4. Unit movement, retargeting, attacks, projectiles, and corpses
  5. Castle damage and win resolution
     Simultaneous zero: resolve player→AI castle damage first, then AI→player (deterministic).

## Economy

- Gold + lumber; building costs from snapshot.
- Passive income every 8 seconds; light gold tax by building count.
- Playable economy is data-driven: 400 starting gold, 300 starting lumber,
  36 gold and 40 lumber per income tick. This makes the exact-cost Human tower
  choice immediate and reaches the 380/500/800/1500-lumber specials in
  16/40/100/240 seconds before spending.
- Small gold bounty on kills.
- No coins / treasure / items.

## Combat

- Unit fields: HP, damage, attack speed, range, move speed, attack type, armor type, air flag, AA flag.
- Damage via `combat-table.json` (WC3/CF-style multipliers).
- Same-lane targeting with physically-near cross-lane encounters; air rules
  from unit flags.
- Spawner buildings do not attack unless snapshot marks them defensive/tower.
- Castles: high HP, fortified; damaged only in castle zone.

## Human data

- `data/human.json` preserves CFDE source IDs, costs, HP/mana, combat fields,
  production links, upgrade links, and ability parameters.
- Root menu: Barracks, Sniper Nest, Weapon Lab, Gryphon Rock, Chapel,
  Hjordhejmen, Watch Tower, Heroic Shrine, Gjallarhorn, Artillery, Vessel of
  Purity, and Tiny Watch Tower.
- Upgrades: Barracks → Stronghold; Chapel → Church → Holy Altar; Sniper Nest →
  Gunner's Hall or Marksmen's Encampment; Tiny Watch Tower → Tiny Multishot
  Tower.
- Units: Footman, Defender, Sniper, Heavy Gunner, Marksman, Mortar, Gryphon
  Rider, Crusader, Paladin, Holy Warrior, and Warlock.
- Runtime supports mana regeneration, per-ability cooldowns, deterministic cast
  priority, auras, attack/defense procs, splash/cleave/chain effects, corpses,
  Blessing, Resurrection, Prayer, Chamber, Holy Power, Purify, Call to Arms,
  and Artillery Fire.

The API omits several runtime values. The snapshot marks these as approximate:
mana regeneration uses `primaryManaCost / (primaryCooldown * 1.25)` per caster,
while Prayer/no-cost automatic casters explicitly use zero because mana does
not gate their casts; corpses last 45 seconds; Blessing lasts 30 seconds;
missing Blessing, Resurrection, and Holy Power ranges fall back to 400 CFDE
world units; Prayer uses the same 400-unit radius; automatic Chamber casts at
one valid target. Ability ranges use the common `0.4` combat-range scale.

The live Gryphon Rider API/tooltip omits Chain Lightning bounce range. Runtime
uses the original Warcraft III 500-unit area of effect as an explicit
approximation and scales it by `0.4`; bounces use the full resulting 200-pixel
radius regardless of lane. The live Marksman API exposes two air-only
attack rows. Warcraft III Attack Index priority selects the first valid row;
the second row is implemented as a data-driven fallback and never as a
simultaneous second shot.

Large-army hot paths use a per-tick spatial bucket index for acquisition,
collision, splash, chain bounces, and aura candidate lookup. Effective combat
stats are cached per unit for the tick.

Automatic unit cast priority is Resurrection/Prayer when a valid corpse exists,
then Blessing on an unbuffed ally, then Chamber when its target threshold is met.
Building casts use cooldowns and valid-target checks; corpses are consumed by
Resurrection, Prayer, or Purify as appropriate.

## AI personalities

Data-driven profiles in `ai-personalities.json`. Random pick at match start; HUD shows label.

| id | Intent |
|---|---|
| `balanced` | Counters + 50/50 lanes |
| `spammer` | Cheap spawners, little saving |
| `banker` | Save for expensive / legendary |
| `tunnel` | Heavy single-lane bias |
| `sky` | Air / AA focus |

Weights: `laneBias`, `cheapBias`, `saveForExpensive`, `airFocus`,
`counterWeight`, `expandAggressiveness`. A profile is selected randomly at match
start.

## UI

1. Start screen → Play  
2. Match: canvas + HUD (gold/lumber, castle HP, AI personality)  
3. End: Win/Lose + Rematch  

Build flow (original-like):

1. Click building in panel → placement mode, grid visible, ghost snaps to cell  
2. LMB on valid cell → place if affordable  
3. Cancel: RMB / Esc / click outside own build zone  
4. Invalid cell: red ghost, LMB no-op; stay in placement mode
5. Click an owned building → inspect HP/mana, toggle production, and select an
   available upgrade
6. Production buildings must be paused before upgrading; upgraded production
   remains paused until explicitly resumed

## Error / edge cases

- Insufficient resources / occupied cell: no spend, stay in placement  
- Upgrade with production enabled or insufficient gold/lumber: no spend
- Dead target: retarget on lane  
- AI with no free cell: skip build tick  
- Background tab: clamp `dt` (no spawn catch-up burst)

## Testing

Node tests cover the roster snapshot, gold/lumber economy, placement, production
toggle and upgrade chains, AI upgrades, mana/status runtime, active/passive and
building abilities, corpses, targeting, pathing, collision, castle defense, and
an integrated pause → upgrade → resume → upgraded caster spawn/cast flow.

## Success criteria

- Playable Human vs AI match end-to-end in browser
- Full Human build menu and upgrade graph from the frozen snapshot
- Gold/lumber HUD plus owned-building production and upgrade controls
- Human mana, casts, corpses, and building skills run through the game tick
- Build UX matches approved placement rules
- `npm test` green; static serve works for local play
