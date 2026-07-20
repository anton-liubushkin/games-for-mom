# Castle Fight Russian UI Localization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Render all player-facing Castle Fight labels, entity names, ability names, and free-text ability descriptions in Russian while keeping CFDE source data unchanged.

**Architecture:** A Russian catalog is loaded once during boot and configured in a small presentation-only `i18n` module. UI and tooltip code resolve display text through that module; the engine, parser, IDs, and original English CFDE snapshots continue to consume their existing fields. Missing catalog entries produce a Russian diagnostic placeholder rather than English CFDE prose.

**Tech Stack:** Browser ES modules, JSON locale catalog, Node.js built-in test runner.

## Global Constraints

- Preserve original `name` and `rawDescription` fields in all CFDE race JSON snapshots.
- Do not alter mechanics, parser input, IDs, source IDs, asset paths, or icon names.
- Display no English fallback prose in player-facing UI.
- Use Russian for new UI copy, tests, and documentation that describes this feature.
- No runtime language switcher in this iteration.

---

### Task 1: Add a complete Russian locale catalog

**Files:**
- Create: `castle-fight/data/locales/ru.json`
- Create: `castle-fight/tests/i18n.test.mjs`

**Interfaces:**
- Produces catalog shape:
  ```js
  {
    ui: Record<string, string>,
    races: Record<string, string>,
    entities: Record<string, string>,
    abilities: Record<string, { name: string, description?: string }>
  }
  ```
- `races` uses `raceId`; `entities` uses building, upgrade, and unit `id`; `abilities` uses ability `id`.

- [ ] **Step 1: Write the failing catalog-coverage test**

  Create `castle-fight/tests/i18n.test.mjs` that loads `data/races.json`, every listed race file, and `data/locales/ru.json`. Assert:
  ```js
  assert.equal(locale.races.human, "Люди");
  assert.equal(locale.entities.footman, "Пехотинец");
  assert.equal(locale.abilities.raise_dead.name, "Поднять мёртвых");

  for (const race of races) {
    assert.ok(locale.races[race.raceId], `race ${race.raceId}`);
    for (const group of ["buildings", "upgrades", "units"]) {
      for (const entity of raceData[group] ?? []) {
        assert.ok(locale.entities[entity.id], `entity ${entity.id}`);
        for (const ability of entity.abilities ?? []) {
          assert.ok(locale.abilities[ability.id]?.name, `ability ${ability.id}`);
        }
      }
    }
  }
  ```

- [ ] **Step 2: Run the test to verify it fails**

  Run: `node --test tests/i18n.test.mjs`

  Expected: failure because `data/locales/ru.json` does not exist.

- [ ] **Step 3: Create the catalog**

  Add all static UI copy under `ui`, including `title: "Битва замков"`, panel labels, action buttons, HUD labels, production states, and error messages. Add Russian display names for every ID found by the test. Add `description` for abilities whose structured numeric fields do not fully express their behavior, including `raise_dead`, `plague_cloud`, `rot`, `immolation`, `free_beer`, `zen_field`, `quill_aura`, summon abilities, and active building abilities.

  Keep the catalog pure data: no HTML and no functions.

- [ ] **Step 4: Run the catalog-coverage test**

  Run: `node --test tests/i18n.test.mjs`

  Expected: PASS.

### Task 2: Implement locale lookup without English presentation fallbacks

**Files:**
- Create: `castle-fight/js/i18n.js`
- Modify: `castle-fight/tests/i18n.test.mjs`

**Interfaces:**
- Produces:
  ```js
  configureLocale(catalog: object): void
  uiText(key: string): string
  raceName(race: { raceId?: string, id?: string, name?: string }): string
  entityName(entity: { id?: string, name?: string }): string
  abilityText(ability: { id?: string, name?: string, rawDescription?: string }): {
    name: string,
    description: string | null,
  }
  ```
- `entityName` and `abilityText().name` return `«Нет перевода: <id>»` for a missing entry.
- `abilityText().description` returns `null` for an omitted description, allowing a semantic Russian tooltip description to be used.

- [ ] **Step 1: Extend the test with lookup behavior**

  Add:
  ```js
  configureLocale(locale);
  assert.equal(entityName({ id: "footman", name: "Footman" }), "Пехотинец");
  assert.equal(abilityText({ id: "raise_dead" }).name, "Поднять мёртвых");
  assert.equal(abilityText({ id: "missing", name: "English" }).name, "«Нет перевода: missing»");
  ```

- [ ] **Step 2: Run the test to verify it fails**

  Run: `node --test tests/i18n.test.mjs`

  Expected: failure because `js/i18n.js` does not exist.

- [ ] **Step 3: Implement `js/i18n.js`**

  Store the configured catalog in module scope. Resolve catalog keys by ID only. Do not return `entity.name`, `ability.name`, or `ability.rawDescription` from any presentation function.

- [ ] **Step 4: Run the lookup test**

  Run: `node --test tests/i18n.test.mjs`

  Expected: PASS.

### Task 3: Localize tooltips and panels

**Files:**
- Modify: `castle-fight/js/tooltips.js`
- Modify: `castle-fight/js/ui.js`
- Modify: `castle-fight/tests/tooltips.test.mjs`
- Modify: `castle-fight/tests/building-panel.test.mjs`

**Interfaces:**
- `abilityTooltipRows`, `unitTooltipRows`, and `buildingTooltipRows` display names through `i18n.js`.
- `buildingPanelViewModel` returns localized `name` values.
- Existing engine definitions remain English source objects.

- [ ] **Step 1: Update tooltip assertions**

  Configure the Russian catalog in tooltip tests. Replace assertions such as:
  ```js
  assert.equal(lines[0], "Barracks");
  assert.ok(lines.some((line) => line.includes("Производит: Footman")));
  ```
  with:
  ```js
  assert.equal(lines[0], "Казармы");
  assert.ok(lines.some((line) => line.includes("Производит: Пехотинец")));
  assert.ok(lines.some((line) => line.includes("Поднять мёртвых")));
  assert.ok(lines.every((line) => !line.includes("Raises a skeleton")));
  ```

- [ ] **Step 2: Run the focused tooltip and panel tests to verify failure**

  Run: `node --test tests/tooltips.test.mjs tests/building-panel.test.mjs`

  Expected: failure because tooltip and panel code still read English `name` fields.

- [ ] **Step 3: Localize tooltip presentation**

  In `js/tooltips.js`, import `entityName` and `abilityText`. Use them for:
  - ability block labels;
  - unit cards produced by buildings;
  - building and upgrade titles;
  - fallback text descriptions.

  In `describeAbility`, prefer `abilityText(ability).description` only when the catalog provides it. Otherwise keep the existing generated Russian semantic text. Never append `rawDescription`.

- [ ] **Step 4: Localize UI presentation**

  In `js/ui.js`, use `entityName` for build buttons, upgrade buttons, and building panel view models. Use `raceName` for race cards and HUD race labels. Retain IDs for sorting, placement, and callbacks.

- [ ] **Step 5: Run focused tests**

  Run: `node --test tests/tooltips.test.mjs tests/building-panel.test.mjs tests/i18n.test.mjs`

  Expected: PASS.

### Task 4: Load the catalog and localize static HTML/main flow

**Files:**
- Modify: `castle-fight/index.html`
- Modify: `castle-fight/js/main.js`
- Modify: `castle-fight/js/ui.js`
- Modify: `castle-fight/tests/i18n.test.mjs`

**Interfaces:**
- `main.boot()` loads `./data/locales/ru.json` before `ui.renderRaceGrid`.
- `configureLocale(locale)` runs exactly once during boot.
- Static UI labels come from `ui` catalog keys or are written directly in Russian when they never change.

- [ ] **Step 1: Add a failing boot/static-copy test**

  Read `index.html` and assert it contains:
  ```js
  assert.match(html, /<title>Битва замков<\/title>/);
  assert.match(html, /Туман войны/);
  assert.doesNotMatch(html, />AI:/);
  ```
  Stub `fetch` in a `main`-loading test or export a small `loadLocale` helper from `main.js` and assert it requests `./data/locales/ru.json`.

- [ ] **Step 2: Run the test to verify it fails**

  Run: `node --test tests/i18n.test.mjs`

  Expected: failure because the page title and boot loader are not localized.

- [ ] **Step 3: Implement boot and static localization**

  Add locale loading to the existing `Promise.all` in `boot()`, call `configureLocale(locale)`, and form race cards with `raceName`. Replace remaining English static labels such as `AI` and `HP` with Russian equivalents. Keep universally recognized resource abbreviations only when their expanded Russian label is adjacent.

- [ ] **Step 4: Run the localization test**

  Run: `node --test tests/i18n.test.mjs`

  Expected: PASS.

### Task 5: Prove full regression safety

**Files:**
- Modify: `castle-fight/README.md`

**Interfaces:**
- Documents that `data/locales/ru.json` owns player-facing Russian strings while CFDE snapshots retain English source data.

- [ ] **Step 1: Document the locale boundary**

  Add a short Russian section explaining:
  ```md
  Интерфейс использует `data/locales/ru.json`.
  Исходные поля `name` и `rawDescription` в race JSON сохраняются на английском для парсинга и сверки с CFDE.
  ```

- [ ] **Step 2: Run the complete suite**

  Run: `npm test`

  Expected: all tests pass.

- [ ] **Step 3: Run diagnostics**

  Run: inspect linter diagnostics for `castle-fight/js/i18n.js`, `castle-fight/js/tooltips.js`, `castle-fight/js/ui.js`, and the updated tests.

  Expected: no new diagnostics.

## Follow-up: visual radius audit

Treat this as a separate implementation plan after localization. Current evidence uses the same `COMBAT_RANGE_SCALE` (`0.4`) for weapon ranges and visual/logic ability radii: Zombie Rot 250 becomes 100 pixels, while a 600–800 tower becomes 240–320 pixels. The Object Editor data and existing engine documentation define AoE values as radii, not diameters. The follow-up must reproduce the observed mismatch in a deterministic renderer test or browser screenshot before changing scaling.
