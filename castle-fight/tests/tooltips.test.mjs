import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingTooltipHtml,
  buildingTooltipLines,
  describeAbility,
  resourceTooltipLines,
  unitTooltipLines,
} from "../js/tooltips.js";
import { configureLocale } from "../js/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const unitsById = Object.fromEntries(human.units.map((u) => [u.id, u]));
const buildingsById = Object.fromEntries(
  [...human.buildings, ...human.upgrades].map((b) => [b.id, b]),
);
const locale = JSON.parse(
  readFileSync(join(root, "data/locales/ru.json"), "utf8"),
);
configureLocale(locale);

test("production building tooltip lists spawned unit stats", () => {
  const lines = buildingTooltipLines(buildingsById.barracks, unitsById);
  assert.equal(lines[0], "Казармы");
  assert.ok(lines.some((line) => line.includes("Стоимость: 100з · 0д")));
  assert.ok(lines.some((line) => line.includes("Производит: Пехотинец")));
  assert.ok(lines.some((line) => line.includes("250")));
  assert.ok(lines.some((line) => /Атака:.*Обычная/.test(line)));
  assert.ok(lines.some((line) => /Здоровье · Броня:.*Тяжёлая/.test(line)));
  assert.ok(lines.every((line) => !/\bnormal\b|\bheavy\b/.test(line)));
});

test("production building tooltip does not repeat unit abilities as building abilities", () => {
  const undead = JSON.parse(
    readFileSync(join(root, "data/undead.json"), "utf8"),
  );
  const units = Object.fromEntries(undead.units.map((u) => [u.id, u]));
  const bone = undead.buildings.find((b) => b.name === "Temple of Bone");
  // Simulate legacy bad data: unit ability copied onto the building.
  const tainted = {
    ...bone,
    abilities: [
      {
        id: "raise_dead",
        name: "Raise Dead",
        type: "passive",
        rawDescription: "Raises a skeleton",
      },
    ],
  };
  const lines = buildingTooltipLines(tainted, units);
  assert.ok(lines.some((line) => line === "Способности"));
  assert.ok(lines.some((line) => /Поднять мёртвых/.test(line)));
  assert.ok(lines.every((line) => !line.includes("Raises a skeleton")));
  assert.equal(
    lines.filter((line) => line === "Способности здания").length,
    0,
  );
});

test("upgrade tooltip describes the target building unit", () => {
  const lines = buildingTooltipLines(buildingsById.stronghold, unitsById, {
    asUpgrade: true,
  });
  assert.equal(lines[0], "Улучшение → Крепость");
  assert.ok(lines.some((line) => line.includes("Производит: Защитник")));
  assert.ok(lines.some((line) => line.includes("575")));
});

test("tower tooltip shows attack profile instead of a unit", () => {
  const lines = buildingTooltipLines(buildingsById.watch_tower, unitsById);
  assert.ok(lines.some((line) => line === "Башня"));
  assert.ok(lines.some((line) => /Колющий/.test(line)));
  assert.ok(lines.some((line) => /Укреплённая/.test(line)));
  assert.ok(lines.every((line) => !/\bpierce\b|\bfortified\b/.test(line)));
  assert.ok(lines.some((line) => line.includes("950")));
});

test("undead special buildings expose ability text in tooltips", () => {
  const undead = JSON.parse(
    readFileSync(join(root, "data/undead.json"), "utf8"),
  );
  const byId = Object.fromEntries(
    [...undead.buildings, ...undead.upgrades].map((b) => [b.id, b]),
  );
  const death = Object.values(byId).find((b) => b.name === "Death Pit");
  const skull = Object.values(byId).find((b) => b.name === "Skull Pile");
  assert.ok(death?.abilities?.length, "Death Pit abilities");
  assert.ok(skull?.abilities?.length, "Skull Pile abilities");
  const deathLines = buildingTooltipLines(death, {});
  assert.ok(deathLines.includes("Не производит юнитов"));
  assert.ok(deathLines.some((line) => /Внезапная смерть/.test(line)));
  assert.ok(
    deathLines.every((line) => !line.includes("Kills a random enemy unit")),
  );
  const skullLines = buildingTooltipLines(skull, {});
  assert.ok(skullLines.some((line) => /Поднять мёртвых/.test(line)));
  assert.ok(skullLines.some((line) => /скелета/i.test(line)));
  assert.ok(
    skullLines.every(
      (line) => !line.includes("Raises a random type Skeleton"),
    ),
  );
});

test("formatDamage ignores null min/max so Gryphon is not magic 0", () => {
  const gryphon = unitTooltipLines(unitsById.gryphon_rider);
  const attack = gryphon.find((line) => line.startsWith("Атака:"));
  assert.match(attack, /Магическая 46/);
  assert.doesNotMatch(attack, /Магическая 0\b/);

  const footman = unitTooltipLines(unitsById.footman);
  assert.match(
    footman.find((line) => line.startsWith("Атака:")),
    /Обычная 24 ·/,
  );
  assert.doesNotMatch(
    footman.find((line) => line.startsWith("Атака:")),
    /24–0/,
  );

  const mortar = unitTooltipLines(unitsById.mortar);
  assert.match(
    mortar.find((line) => line.startsWith("Атака:")),
    /Осадная 67 ·/,
  );

  const tiny = buildingTooltipLines(buildingsById.tiny_watch_tower, unitsById);
  assert.match(
    tiny.find((line) => line.startsWith("Атака:")),
    /Колющий 26\.5 ·/,
  );
});

test("all unit and tower attack tooltips show positive damage when data has damage", () => {
  for (const unit of human.units) {
    if (!(Number(unit.damage) > 0)) continue;
    const attack = unitTooltipLines(unit).find((line) =>
      line.startsWith("Атака:"),
    );
    assert.ok(attack, unit.id);
    assert.doesNotMatch(attack, /нет перевода.* 0\b/i, unit.id);
    assert.doesNotMatch(attack, /–0\b/, unit.id);
  }
  for (const building of [...human.buildings, ...human.upgrades]) {
    const tower = building.tower;
    if (!(Number(tower?.damage) > 0)) continue;
    const attack = buildingTooltipLines(building, unitsById).find((line) =>
      line.startsWith("Атака:"),
    );
    assert.ok(attack, building.id);
    assert.doesNotMatch(attack, /нет перевода.* 0\b/i, building.id);
  }
});

test("unit abilities include chance, reductions, and other API stats", () => {
  const lines = unitTooltipLines(unitsById.defender);
  assert.ok(lines.some((line) => /Уклонение.*:.*15%/.test(line)));
  assert.ok(
    lines.some((line) =>
      /Защита.*:.*60%.*50%.*колющий/.test(line),
    ),
  );

  const crit = describeAbility(
    unitsById.sniper.abilities.find((a) => a.id === "critical_strike"),
  );
  assert.match(crit, /10%/);
  assert.match(crit, /150%/);

  const splash = describeAbility(
    unitsById.heavy_gunner.abilities.find((a) => a.id === "splash_damage"),
  );
  assert.match(splash, /180/);
  assert.match(splash, /меньше урона/);

  const chain = describeAbility(
    unitsById.gryphon_rider.abilities.find((a) => a.id === "chain_lightning"),
  );
  assert.match(chain, /до 5/);
  assert.match(chain, /150/);
  assert.match(chain, /25%/);

  const artillery = describeAbility(
    buildingsById.artillery.abilities.find((a) => a.id === "artillery_fire"),
  );
  assert.match(artillery, /300–400/);
  assert.match(artillery, /КД 15с/);
});

test("tooltip presentation localizes combat and reactive ability types", () => {
  const reflection = describeAbility({
    type: "passive",
    projectileReflection: {
      attackType: "pierce",
      chance: 0.5,
    },
  });
  assert.match(reflection, /Колющий/);
  assert.doesNotMatch(reflection, /\bpierce\b/);

  const spellDamage = describeAbility({
    type: "active",
    damage: 12,
    damageType: "spells",
  });
  assert.match(spellDamage, /Заклинания/);
  assert.doesNotMatch(spellDamage, /\bspells\b/);

  const reactive = describeAbility({ type: "reactive" });
  assert.equal(reactive, "ответная");
  assert.doesNotMatch(reactive, /\breactive\b/);
});

test("building tooltips never render English source descriptions", () => {
  const lines = buildingTooltipLines(
    {
      id: "missing_building",
      name: "English source building",
      gold: 100,
      lumber: 0,
      hp: 500,
      armor: 0,
      armorType: "none",
      description: "English source description from CFDE.",
    },
    {},
  );

  assert.ok(lines.includes("Описание недоступно"));
  assert.ok(
    lines.every(
      (line) =>
        !line.includes("English source building") &&
        !line.includes("English source description"),
    ),
  );
});

test("tooltip HTML escapes content and keeps structure", () => {
  const html = buildingTooltipHtml(buildingsById.barracks, unitsById);
  assert.match(html, /class="tip-title"/);
  assert.match(html, /class="tip-stats"/);
  assert.match(html, /class="tip-field"/);
  assert.match(html, /class="tip-label"/);
  assert.match(html, /class="tip-value"/);
  assert.match(html, /Пехотинец/);
  assert.match(html, /class="tip-unit-icon"/);
  assert.match(html, /btnfootman\.webp/);
  assert.equal(html.includes("<script>"), false);

  // Ability text is full-width (not a tip-stats cell).
  const undead = JSON.parse(
    readFileSync(join(root, "data/undead.json"), "utf8"),
  );
  const skull = [...undead.buildings, ...undead.upgrades].find(
    (b) => b.name === "Skull Pile",
  );
  const skullHtml = buildingTooltipHtml(skull, {});
  assert.match(skullHtml, /class="tip-stats"/);
  assert.match(skullHtml, /class="tip-ability"/);
  assert.match(skullHtml, /Поднять мёртвых/);
});

test("Rot, Plague Attack, Carrion Swarm and Vampiric Aura tooltips explain the mechanic, not just numbers", () => {
  const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
  const allEntities = [...undead.units, ...undead.buildings, ...undead.upgrades];
  const findAbility = (id) =>
    allEntities.flatMap((e) => e.abilities ?? []).find((a) => a.id === id);

  // Rot must keep owner-specific CFDE numbers — never a merged "8–12 / 250–290".
  const zombie = undead.units.find((u) => u.id === "n00B");
  const suffocated = undead.units.find((u) => u.id === "n01K");
  const rotZombie = describeAbility(
    zombie.abilities.find((a) => a.id === "rot"),
  );
  const rotSuffocated = describeAbility(
    suffocated.abilities.find((a) => a.id === "rot"),
  );
  assert.equal(
    rotZombie,
    "Наносит органическим врагам 8 урона в секунду в радиусе 250.",
  );
  assert.equal(
    rotSuffocated,
    "Наносит органическим врагам 12 урона в секунду в радиусе 290.",
  );
  assert.doesNotMatch(rotZombie, /8–12|250–290|испарен/i);
  assert.doesNotMatch(rotSuffocated, /8–12|250–290|испарен/i);
  const rot = rotZombie;

  const plagueAttack = describeAbility(findAbility("plague_attack"));
  assert.match(plagueAttack, /Чумоносцем|Зомби/i);
  assert.match(plagueAttack, /урона в секунду/);
  assert.match(plagueAttack, /скорости передвижения/);

  const carrionSwarm = describeAbility(findAbility("carrion_swarm"));
  assert.match(carrionSwarm, /25%/);
  assert.match(carrionSwarm, /70/);
  assert.match(carrionSwarm, /гнилой плоти/);
  assert.match(carrionSwarm, /конусе/);

  const vampiricAura = describeAbility(findAbility("vampiric_aura"));
  assert.equal(
    vampiricAura,
    "Союзные юниты ближнего боя в радиусе 900 получают 30% похищения жизни.",
  );

  // Plague Cloud ("Infects organic enemies in 350 range with a plague,
  // dealing 20 damage per second") is the sibling of Rot that dropped the
  // exact same "organic" fact; guard it too.
  const plagueCloud = describeAbility(findAbility("plague_cloud"));
  assert.match(plagueCloud, /органич/i);
  assert.match(plagueCloud, /секунд/);
  assert.match(plagueCloud, /радиус/);

  // None of these should ever regress to a bare "радиус N" / "КД Nс" line.
  for (const text of [rot, plagueAttack, carrionSwarm, vampiricAura, plagueCloud]) {
    assert.ok(text.length > 40, text);
    assert.doesNotMatch(text, /^радиус \d/);
    assert.doesNotMatch(text, /^КД \d/);
  }
});

test("resource tooltip describes CFDE gold income and lumber refunds", () => {
  const gold = resourceTooltipLines(
    {
      raw: 2,
      taxed: 2,
      interval: 10,
      taxMode: "normal",
      taxBracket: 25,
      buildingCount: 1,
      secondsToTick: 4,
    },
    "gold",
  );
  assert.ok(gold.some((line) => line.includes("Доход за тик: 2")));
  assert.ok(gold.some((line) => line.includes("Интервал: 10с")));

  const lumber = resourceTooltipLines({}, "lumber");
  assert.ok(lumber.some((line) => /Пассивный доход:\s*нет/i.test(line)));
  assert.ok(lumber.some((line) => line.includes("Удорожания копий")));
});
