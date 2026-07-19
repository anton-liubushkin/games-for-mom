# Castle Fight (Browser) — Design

## Goal

Browser mini-game inspired by Warcraft 3 custom map **Castle Fight**: indirect-control tug-of-war. Players build on their castle side; buildings spawn units that auto-march on lanes, fight, and try to destroy the enemy castle.

Lives in `castle-fight/` inside [games-for-mom](../../../README.md), static client, deployable like other games.

## Sources

- Official DE site: https://castlefight.cfd/
- Compendium: https://castlefight.cfd/compendium
- Guides: https://castlefight.cfd/help
- Map downloads: W3Champions / Hive Workshop

## Decisions (approved)

| Topic | Choice |
|---|---|
| Mode | Solo vs AI, mirror race |
| Race | Human only (MVP) |
| Roster depth | Near-full Human from DE Compendium |
| Stats fidelity | Frozen snapshot in JSON (date noted in data file) |
| Systems | Gold + lumber, simplified income/taxes, attack×armor table, legendaries; **no** items, perks, caging, sync |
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
      buildings.js
      units.js
      combat.js
      ai.js
  data/
    human.json
    combat-table.json
    ai-personalities.json
  tests/
  README.md
  package.json
```

- Logic modules are canvas-free and unit-testable in Node.
- AI only proposes `{ buildingId, cell }` actions; engine validates and applies.
- Render draws state snapshots; UI owns build-placement mode.

## Map & loop

- Horizontal map: player base (left) + AI base (right), two parallel lanes.
- Build grids on each half; no build on lanes or castle cells.
- Building binds to nearest lane by grid row; spawns onto that lane.
- Tick (~20–30 Hz logic, rAF render, clamped `dt`):
  1. Income / taxes
  2. Building spawn timers
  3. Unit move / retarget / combat
  4. Castle damage
  5. Win if castle HP ≤ 0  
     Simultaneous zero: resolve player→AI castle damage first, then AI→player (deterministic).

## Economy

- Gold + lumber; building costs from snapshot.
- Passive income every N seconds; light tax by building count.
- Small gold bounty on kills.
- No coins / treasure / items.

## Combat

- Unit fields: HP, damage, attack speed, range, move speed, attack type, armor type, air flag, AA flag.
- Damage via `combat-table.json` (WC3/CF-style multipliers).
- Same-lane targeting; air rules from unit flags.
- Spawner buildings do not attack unless snapshot marks them defensive/tower.
- Castles: high HP, fortified; damaged only in castle zone.

## Human data

- `data/human.json`: buildings (cost, spawn unit, spawn interval, hotkey, role, legendary flag) + units (combat stats).
- Snapshot source: Castle Fight DE Compendium; `snapshotDate` + `sourcePatch` fields required.
- Abilities beyond basic combat (auras, resurrect, etc.): implement only if expressible as simple passive modifiers in MVP; otherwise document as deferred while keeping the building in the build menu with base spawn stats.

## AI personalities

Data-driven profiles in `ai-personalities.json`. Random pick at match start; HUD shows label.

| id | Intent |
|---|---|
| `balanced` | **MVP first** — counters + 50/50 lanes |
| `spammer` | Cheap spawners, little saving |
| `banker` | Save for expensive / legendary |
| `tunnel` | Heavy single-lane bias |
| `sky` | Air / AA focus |

Weights: `laneBias`, `cheapBias`, `saveForExpensive`, `airFocus`, `counterWeight`, `expandAggressiveness`.  
After `balanced` works, enable random choice among implemented profiles.

## UI

1. Start screen → Play  
2. Match: canvas + HUD (gold/lumber, castle HP, AI personality)  
3. End: Win/Lose + Rematch  

Build flow (original-like):

1. Click building in panel → placement mode, grid visible, ghost snaps to cell  
2. LMB on valid cell → place if affordable  
3. Cancel: RMB / Esc / click outside own build zone  
4. Invalid cell: red ghost, LMB no-op; stay in placement mode  

## Error / edge cases

- Insufficient resources / occupied cell: no spend, stay in placement  
- Dead target: retarget on lane  
- AI with no free cell: skip build tick  
- Background tab: clamp `dt` (no spawn catch-up burst)

## Testing

Node tests (no canvas): combat table, lane move/fight/castle damage, economy buy/income/reject, AI `balanced` valid action, placement validity + cancel spends nothing.

## Success criteria

- Playable Human vs AI match end-to-end in browser  
- Near-full Human build menu from frozen snapshot  
- Build UX matches approved placement rules  
- At least `balanced` AI; personality hooks ready for more  
- `npm test` green; static serve works for local play
