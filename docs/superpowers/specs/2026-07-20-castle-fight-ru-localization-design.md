# Castle Fight: Russian UI localization

## Goal

Display all player-facing Castle Fight text in Russian. This includes interface chrome, race, building, upgrade, unit, and ability names, plus ability descriptions in tooltips.

## Non-goals

- Changing CFDE mechanics or source values.
- Translating internal IDs, asset names, source IDs, or parser input.
- Adding runtime language switching in this iteration.

## Data model

Add `castle-fight/data/locales/ru.json`, keyed by stable identifiers:

- `ui`: static interface strings.
- `races`: race ID to display name.
- `entities`: building, upgrade, and unit ID to display name.
- `abilities`: ability ID to display name and optional full Russian description.

The original race JSON files remain the authoritative English CFDE snapshots. They retain English `name` and `rawDescription`, so data extraction, parser tests, and map provenance remain stable.

## Localization boundary

Add a small `js/i18n.js` lookup module. It returns localized display strings with a deterministic fallback:

1. A Russian translation in the locale catalog.
2. A generated Russian semantic description for ability numeric fields.
3. A visible Russian placeholder for a missing translation, never the original English prose.

UI components must use localized presentation values rather than direct `definition.name`, `ability.name`, or `rawDescription`.

## Tooltip behavior

`js/tooltips.js` will use the locale lookup for entity and ability names. It will retain its current structured Russian stat descriptions. When a special ability requires free text, it will use the Russian description from the catalog. An untranslated `rawDescription` must not be rendered.

## Coverage and validation

Tests will verify:

- all available race/entity/ability IDs have Russian display names;
- abilities whose structured fields do not fully describe their behavior have a Russian description;
- tooltip output contains no fallback English CFDE prose;
- existing gameplay data and parser behavior remain unchanged.

## Visual-audit continuation

Localization is isolated from the game engine and renderer. Once it is complete, visual-audit work resumes with localized labels in tooltips and panels, beginning with transient effects for active and reactive abilities.
