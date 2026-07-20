# Castle Fight — Multi-Race + Full Skill Runtime

## Goal

All **14 CFDE races** playable. Player picks a race at start; AI picks a **random** race (may match). Full combat stats, icons, and **working** ability runtime (not tooltip-only stubs).

## Decisions

| Topic | Choice |
|---|---|
| Race set | Chaos, Corrupted, Desert, Elemental, Elf, Human, Mech, Naga, Nature, Nightelf, Northern, Orc, Pandaren Empire, Undead |
| AI race | Uniform random over all 14; may equal player |
| Data source | CFDE race/unit API + `cfde-map-extract.json` bounty/HP overrides |
| Icons | Download from `https://castlefight.cfd/warcraft3_icons/*.webp` → `assets/icons/` |
| Human | Keep curated `data/human.json` as regression golden; regenerate others via script |
| Engine | Per-side roster (`playerRace` / `aiRace`) with separate `buildingsById` / `unitsById` |
| Skills | Full runtime: inventory every ability from snapshots; implement by mechanic category until coverage is 100% |

## Architecture

1. `scripts/fetch-races.mjs` — snapshot races (except overwrite Human), download icons, write `data/races.json` index.
2. Start screen — race grid → `startMatch(playerRaceId)`; AI = `rng` pick.
3. `createGame({ playerRace, aiRace, ... })` — side-local definition tables; shared combat table / map / castle defense.
4. Skill pipeline — parse structured abilities (Human-quality) for generated races from tooltips + unit API; extend `skills.js` / combat hooks for each mechanic family.

## Non-goals

- Online multiplayer, race bans, builder pawn, items/perks.
