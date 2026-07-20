import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const dataDir = new URL("../data/", import.meta.url);
const jsDir = new URL("../js/", import.meta.url);

async function readJson(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, dataDir), "utf8"));
}

/**
 * Extracts `data-i18n="key">text<` markup bindings from a raw HTML source.
 * Every matched element is a leaf node (plain text only), so a lazy
 * "up to the next tag" capture is sufficient without a full HTML parser.
 * @returns {{ key: string, text: string }[]}
 */
function extractDataI18nBindings(html) {
  const bindings = [];
  const pattern = /<[a-zA-Z][^>]*\bdata-i18n="([\w.]+)"[^>]*>([^<]*)</g;
  let match;
  while ((match = pattern.exec(html))) {
    bindings.push({ key: match[1], text: match[2].replace(/\s+/g, " ").trim() });
  }
  return bindings;
}

/**
 * Extracts static `uiText("key")` / `uiText('key')` call-site keys from JS
 * source. Dynamic lookups (template-literal keys such as
 * `` uiText(`taxMode.${mode}`) ``) are intentionally excluded since their
 * catalog coverage is verified by construction elsewhere.
 * @returns {string[]}
 */
function extractUiTextKeys(source) {
  const keys = [];
  const pattern = /\buiText\(\s*["']([\w.]+)["']\s*\)/g;
  let match;
  while ((match = pattern.exec(source))) {
    keys.push(match[1]);
  }
  return keys;
}

test("ru.json catalog covers every race/entity/ability ID", async () => {
  const racesFile = await readJson("races.json");
  const locale = await readJson("locales/ru.json");

  assert.equal(locale.races.human, "Люди");
  assert.equal(locale.entities.footman, "Пехотинец");
  assert.equal(locale.abilities.raise_dead.name, "Поднять мёртвых");

  const races = racesFile.races;
  for (const race of races) {
    assert.ok(locale.races[race.raceId], `race ${race.raceId}`);
    const raceData = await readJson(race.file);
    for (const group of ["buildings", "upgrades", "units"]) {
      for (const entity of raceData[group] ?? []) {
        assert.ok(locale.entities[entity.id], `entity ${entity.id}`);
        for (const ability of entity.abilities ?? []) {
          assert.ok(locale.abilities[ability.id]?.name, `ability ${ability.id}`);
        }
      }
    }
  }
});

test("every ability rawDescription has a non-empty Russian translation", async () => {
  const racesFile = await readJson("races.json");
  const locale = await readJson("locales/ru.json");
  const missing = [];

  for (const race of racesFile.races) {
    const raceData = await readJson(race.file);
    for (const group of ["buildings", "upgrades", "units"]) {
      for (const entity of raceData[group] ?? []) {
        for (const ability of entity.abilities ?? []) {
          const raw = String(ability.rawDescription || "").trim();
          if (!raw) continue;
          const description = locale.abilityDescriptions?.[raw];
          if (typeof description !== "string" || description.trim().length === 0) {
            missing.push(`${entity.id}:${ability.id}`);
          }
        }
      }
    }
  }

  assert.deepEqual(
    missing,
    [],
    `abilities missing a per-rawDescription Russian translation: ${missing.join(", ")}`,
  );
});

test("i18n lookup resolves player-facing values without English fallbacks", async () => {
  const locale = await readJson("locales/ru.json");
  const {
    configureLocale,
    uiText,
    raceName,
    entityName,
    abilityText,
    roleName,
    attackTypeName,
    armorTypeName,
    abilityTypeName,
    damageTypeName,
  } = await import("../js/i18n.js");

  assert.equal(typeof roleName, "function");
  assert.equal(typeof attackTypeName, "function");
  assert.equal(typeof armorTypeName, "function");
  assert.equal(typeof abilityTypeName, "function");
  assert.equal(typeof damageTypeName, "function");

  assert.doesNotThrow(() => {
    assert.equal(uiText("title"), "«Нет перевода: title»");
    assert.equal(
      raceName({ raceId: "human", name: "Human" }),
      "«Нет перевода: human»",
    );
    assert.equal(
      entityName({ id: "footman", name: "Footman" }),
      "«Нет перевода: footman»",
    );
    assert.deepEqual(abilityText({ id: "raise_dead", name: "Raise Dead" }), {
      name: "«Нет перевода: raise_dead»",
      description: null,
    });
    assert.equal(roleName("aa"), "«Нет перевода: aa»");
    assert.equal(attackTypeName("pierce"), "«Нет перевода: pierce»");
    assert.equal(armorTypeName("fortified"), "«Нет перевода: fortified»");
    assert.equal(abilityTypeName("reactive"), "«Нет перевода: reactive»");
    assert.equal(damageTypeName("spells"), "«Нет перевода: spells»");
  });

  configureLocale(locale);
  assert.equal(uiText("title"), "Битва замков");
  assert.equal(raceName({ raceId: "human", name: "Human" }), "Люди");
  assert.equal(raceName({ id: "human", name: "Human" }), "Люди");
  assert.equal(entityName({ id: "footman", name: "Footman" }), "Пехотинец");
  assert.deepEqual(
    abilityText({
      id: "raise_dead",
      rawDescription: "Raises a random type Skeleton from a random corpse.",
    }),
    {
      name: "Поднять мёртвых",
      description: "Поднимает скелета случайного типа из случайного трупа.",
    },
  );
  assert.deepEqual(
    abilityText({
      id: "rot",
      rawDescription:
        "Damages organic enemies in 250 range, dealing 8 damage per second",
    }),
    {
      name: "Гниение",
      description:
        "Наносит органическим врагам 8 урона в секунду в радиусе 250.",
    },
  );
  assert.deepEqual(
    abilityText({
      id: "rot",
      rawDescription:
        "Damages organic enemies in 290 range, dealing 12 damage per second",
    }),
    {
      name: "Гниение",
      description:
        "Наносит органическим врагам 12 урона в секунду в радиусе 290.",
    },
  );
  assert.deepEqual(abilityText({ id: "missing", name: "English" }), {
    name: "«Нет перевода: missing»",
    description: null,
  });
  assert.equal(
    entityName({ name: "Footman", rawDescription: "An English description." }),
    "«Нет перевода: ?»",
  );
  assert.deepEqual(
    abilityText({
      name: "Raise Dead",
      rawDescription: "Raises a skeleton from a corpse.",
    }),
    {
      name: "«Нет перевода: ?»",
      description: null,
    },
  );
  assert.equal(roleName("aa"), "ПВО");
  assert.equal(attackTypeName("pierce"), "Колющий");
  assert.equal(armorTypeName("fortified"), "Укреплённая");
  assert.equal(abilityTypeName("reactive"), "ответная");
  assert.equal(damageTypeName("spells"), "Заклинания");
  assert.equal(roleName("missing"), "«Нет перевода: missing»");
});

test("static HTML shell has no player-facing English labels", async () => {
  const html = await readFile(
    new URL("../index.html", import.meta.url),
    "utf8",
  );

  assert.match(html, /<title[^>]*>Битва замков<\/title>/);
  assert.match(html, /<h1 class="hero-title"[^>]*>Битва замков<\/h1>/);
  assert.match(html, /Туман войны/);
  assert.doesNotMatch(html, /Castle Fight/);
  assert.doesNotMatch(html, />\s*AI:/);
  assert.doesNotMatch(html, />\s*HP:/);
  assert.doesNotMatch(html, /\d+g</);
});

test("index.html data-i18n bindings resolve to catalog entries and match initial markup exactly", async () => {
  const html = await readFile(
    new URL("../index.html", import.meta.url),
    "utf8",
  );
  const locale = await readJson("locales/ru.json");

  const bindings = extractDataI18nBindings(html);
  const foundKeys = new Set(bindings.map((b) => b.key));

  // Lock down the markup keys this fix wires up, so a future edit that
  // silently drops a binding (or a catalog key it depends on) fails loudly.
  const expectedKeys = [
    "title",
    "tagline",
    "play",
    "hudGold",
    "hudLumber",
    "hudPlayerCastle",
    "hudEnemyCastle",
    "hudAi",
    "hudYou",
    "hudFogOfWar",
    "panelBuildingName",
    "panelHp",
    "panelMana",
    "close",
    "productionOn",
    "panelNoUpgrades",
    "panelCastleDefenders",
    "panelCastleHint",
    "rematch",
  ];
  for (const key of expectedKeys) {
    assert.ok(foundKeys.has(key), `index.html must bind data-i18n="${key}"`);
  }

  assert.ok(bindings.length > 0, "index.html must contain data-i18n bindings");
  for (const { key, text } of bindings) {
    assert.ok(
      typeof locale.ui[key] === "string" && locale.ui[key].length > 0,
      `data-i18n="${key}" in index.html has no matching locale.ui entry`,
    );
    // The initially-rendered Russian text must already equal the catalog
    // value: applying uiText() after boot must never visibly change it
    // (no flash), and any drift between markup and catalog fails here.
    assert.equal(
      text,
      locale.ui[key],
      `index.html data-i18n="${key}" text drifted from locale.ui.${key}`,
    );
  }
});

test("runtime uiText() call sites use keys present in the catalog", async () => {
  const locale = await readJson("locales/ru.json");
  const [uiSource, tooltipsSource, mainSource] = await Promise.all([
    readFile(new URL("ui.js", jsDir), "utf8"),
    readFile(new URL("tooltips.js", jsDir), "utf8"),
    readFile(new URL("main.js", jsDir), "utf8"),
  ]);

  const keys = [
    ...extractUiTextKeys(uiSource),
    ...extractUiTextKeys(tooltipsSource),
    ...extractUiTextKeys(mainSource),
  ];

  // Lock down the runtime call sites this fix wires up to existing catalog
  // literals, so renaming/removing a catalog key breaks this test instead
  // of silently falling back to "«Нет перевода»" in production.
  const expectedKeys = [
    "hudAi",
    "descriptionUnavailable",
    "victory",
    "defeat",
    "productionOn",
    "productionOff",
  ];
  const foundKeys = new Set(keys);
  for (const key of expectedKeys) {
    assert.ok(foundKeys.has(key), `expected a uiText("${key}") call site`);
  }

  assert.ok(keys.length > 0, "expected at least one static uiText() call site");
  for (const key of keys) {
    assert.ok(
      typeof locale.ui[key] === "string" && locale.ui[key].length > 0,
      `uiText("${key}") has no matching locale.ui entry`,
    );
  }
});

test("ui.js exposes applyStaticI18n to apply the catalog to data-i18n nodes", async () => {
  const uiSource = await readFile(new URL("ui.js", jsDir), "utf8");
  assert.match(uiSource, /export function applyStaticI18n\(/);
  assert.match(uiSource, /querySelectorAll\(\s*["']\[data-i18n\]["']\s*\)/);
});

test("main.js boot loads the Russian locale and configures it before rendering race cards", async () => {
  const mainSource = await readFile(
    new URL("../js/main.js", import.meta.url),
    "utf8",
  );

  assert.match(
    mainSource,
    /loadJson\(\s*["']\.\/data\/locales\/ru\.json["']\s*\)/,
  );
  assert.match(mainSource, /\bconfigureLocale\(/);
  assert.match(mainSource, /\braceName\(/);
  assert.match(mainSource, /\bapplyStaticI18n\(/);

  const configureIndex = mainSource.indexOf("configureLocale(");
  const applyIndex = mainSource.indexOf("applyStaticI18n(");
  const renderIndex = mainSource.indexOf("renderRaceGrid(");
  assert.ok(configureIndex >= 0, "boot must call configureLocale");
  assert.ok(applyIndex >= 0, "boot must call applyStaticI18n");
  assert.ok(renderIndex >= 0, "boot must call ui.renderRaceGrid");
  assert.ok(
    configureIndex < renderIndex,
    "configureLocale must run before renderRaceGrid",
  );
  assert.ok(
    configureIndex < applyIndex,
    "applyStaticI18n must run after configureLocale",
  );
  assert.ok(
    applyIndex < renderIndex,
    "applyStaticI18n must run before the UI is rendered",
  );
});
