/**
 * Hover tooltips for buildings / upgrades / HUD resources.
 */
import { incomeTooltipModel } from "./engine/economy.js";
import { resolveIconUrl } from "./icons.js";
import {
  abilityText,
  abilityTypeName,
  armorTypeName,
  attackTypeName,
  damageTypeName,
  entityName,
  roleName,
  uiText,
} from "./i18n.js";

function esc(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function fmtNum(value, digits = 1) {
  // Number(null) === 0 — treat null/undefined as missing, not zero.
  if (value == null || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return "—";
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(digits).replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1");
}

/** @param {number} fraction 0..1 */
function fmtPct(fraction, digits = 0) {
  if (fraction == null || fraction === "") return "—";
  const n = Number(fraction);
  if (!Number.isFinite(n)) return "—";
  return `${fmtNum(n * 100, digits)}%`;
}

function finiteStat(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatDamage(stats) {
  const min = finiteStat(stats?.damageMin);
  const max = finiteStat(stats?.damageMax);
  if (min != null && max != null) {
    return min === max
      ? fmtNum(min, 0)
      : `${fmtNum(min, 0)}–${fmtNum(max, 0)}`;
  }
  const average =
    finiteStat(stats?.damage) ?? finiteStat(stats?.averageDamage);
  if (average != null) return fmtNum(average, 1);
  if (min != null) return fmtNum(min, 0);
  if (max != null) return fmtNum(max, 0);
  return "—";
}

function formatTargets(stats) {
  const air = stats.canAttackAir === true;
  const ground = stats.canAttackGround !== false;
  if (air && ground) return "воздух и земля";
  if (air) return "только воздух";
  if (ground) return "только земля";
  return "—";
}

/**
 * Turn a CFDE ability object into a compact Russian description.
 * @param {object} ability
 * @returns {string}
 */
export function describeAbility(ability) {
  if (!ability) return "";
  const bits = [];

  if (Number.isFinite(Number(ability.chance))) {
    bits.push(`${fmtPct(ability.chance)} шанс`);
  }

  if (ability.id === "evade" || ability.target === "incoming_attack") {
    if (!bits.some((b) => b.includes("уклон"))) bits.push("уклониться от атаки");
  }

  if (Number.isFinite(Number(ability.damageMultiplier))) {
    bits.push(`×${fmtNum(ability.damageMultiplier)} урона`);
  }
  if (Number.isFinite(Number(ability.stunDuration))) {
    bits.push(`стан ${fmtNum(ability.stunDuration)}с`);
  }
  if (Number.isFinite(Number(ability.bonusDamage))) {
    bits.push(`+${fmtNum(ability.bonusDamage, 0)} урона`);
  }

  if (Number.isFinite(Number(ability.rangedDamageReduction))) {
    bits.push(`−${fmtPct(ability.rangedDamageReduction)} дальн. урона`);
  }
  if (Number.isFinite(Number(ability.spellDamageReduction))) {
    bits.push(`−${fmtPct(ability.spellDamageReduction)} маг. урона`);
  }
  if (ability.projectileReflection) {
    const r = ability.projectileReflection;
    const negate = r.negatesDamage ? ", без урона себе" : "";
    const vsBuildings =
      r.reflectsToBuildings === false ? " (юниты; башни только блок)" : "";
    bits.push(
      `${fmtPct(r.chance)} отразить ${r.attackType ? attackTypeName(r.attackType) : "снаряд"}${negate}${vsBuildings}`,
    );
  }

  if (Number.isFinite(Number(ability.damageFraction))) {
    bits.push(`${fmtPct(ability.damageFraction)} урона по области`);
  }
  if (Number.isFinite(Number(ability.aoeDamage))) {
    bits.push(`${fmtNum(ability.aoeDamage, 0)} урона по области`);
  }
  const aoe = Number(ability.aoe ?? ability.quarterRadius ?? ability.radius);
  if (Number.isFinite(aoe) && aoe > 0) {
    // CFDE/WC3 Object Editor stores radii (ua1q), not diameters.
    bits.push(`радиус ${fmtNum(aoe, 0)}`);
  }
  if (
    Number.isFinite(Number(ability.fullRadius)) &&
    Number.isFinite(Number(ability.halfRadius))
  ) {
    bits.push(
      `кольца ${fmtNum(ability.fullRadius, 0)}/${fmtNum(ability.halfRadius, 0)}/${fmtNum(aoe, 0)}`,
    );
  } else if (ability.hasDistanceFalloff) {
    bits.push("с затуханием");
  }
  if (ability.area === "front") bits.push("перед атакующим");

  if (Number.isFinite(Number(ability.maxTargets))) {
    bits.push(`до ${fmtNum(ability.maxTargets, 0)} целей`);
  }
  if (Number.isFinite(Number(ability.bounceRange))) {
    bits.push(`отскок ${fmtNum(ability.bounceRange, 0)}`);
  }
  if (Number.isFinite(Number(ability.firstTargetDamage))) {
    bits.push(`${fmtNum(ability.firstTargetDamage, 0)} первой цели`);
  }
  if (Number.isFinite(Number(ability.damageReductionPerBounce))) {
    bits.push(`−${fmtPct(ability.damageReductionPerBounce)} за отскок`);
  }

  if (Number.isFinite(Number(ability.dps))) {
    bits.push(`${fmtNum(ability.dps, 0)} урона/с`);
  }
  if (Number.isFinite(Number(ability.slowAmount))) {
    bits.push(`−${fmtPct(ability.slowAmount)} скорости`);
  }
  if (Number.isFinite(Number(ability.chillDuration))) {
    bits.push(`охлаждение ${fmtNum(ability.chillDuration)}с`);
  }
  if (Number.isFinite(Number(ability.lifestealFraction))) {
    bits.push(
      `${fmtPct(ability.lifestealFraction)} похищения жизни${ability.meleeOnly ? " (ближний бой)" : ""}`,
    );
  }
  if (Number.isFinite(Number(ability.reflectFraction))) {
    bits.push(`отражает ${fmtPct(ability.reflectFraction)} урона`);
  }
  if (Number.isFinite(Number(ability.damageTakenMultiplier))) {
    bits.push(`получает ${fmtPct(ability.damageTakenMultiplier)} урона`);
  }
  if (Number.isFinite(Number(ability.buildingDamageMultiplier))) {
    bits.push(`×${fmtNum(ability.buildingDamageMultiplier)} урона по зданиям`);
  }
  if (Number.isFinite(Number(ability.manaRegenBonus))) {
    bits.push(`+${fmtNum(ability.manaRegenBonus)} маны/с`);
  }

  if (Number.isFinite(Number(ability.armorBonus))) {
    bits.push(`+${fmtNum(ability.armorBonus, 0)} брони`);
  }
  if (Number.isFinite(Number(ability.healthRegenPerSecond))) {
    bits.push(`+${fmtNum(ability.healthRegenPerSecond, 0)} здоровья/с`);
  }
  if (Number.isFinite(Number(ability.permanentHitPointBonus))) {
    bits.push(`+${fmtNum(ability.permanentHitPointBonus, 0)} макс. здоровья`);
  }
  if (Number.isFinite(Number(ability.heal))) {
    bits.push(`лечение ${fmtNum(ability.heal, 0)}`);
  }
  if (Number.isFinite(Number(ability.manaRestore))) {
    bits.push(`+${fmtNum(ability.manaRestore, 0)} маны`);
  }
  if (Number.isFinite(Number(ability.damageBonus))) {
    bits.push(`+${fmtPct(ability.damageBonus)} урона`);
  }
  if (Number.isFinite(Number(ability.duration))) {
    bits.push(`${fmtNum(ability.duration)}с`);
  }
  if (Number.isFinite(Number(ability.maxResurrections))) {
    bits.push(`воскрешает до ${fmtNum(ability.maxResurrections, 0)}`);
  }
  if (ability.resurrectsNonLegendary) bits.push("не-легендарных");

  const dmg = formatDamage(ability);
  if (dmg !== "—") {
    bits.push(
      `${dmg} урона${ability.damageType ? ` (${damageTypeName(ability.damageType)})` : ""}`,
    );
  } else if (Number.isFinite(Number(ability.damage))) {
    bits.push(
      `${fmtNum(ability.damage, 0)} урона${ability.damageType ? ` (${damageTypeName(ability.damageType)})` : ""}`,
    );
  }

  const castMetaBits = [];
  if (Number.isFinite(Number(ability.cooldown))) {
    const bit = `КД ${fmtNum(ability.cooldown)}с`;
    bits.push(bit);
    castMetaBits.push(bit);
  }
  if (Number.isFinite(Number(ability.manaCost))) {
    const bit = `${fmtNum(ability.manaCost, 0)} маны`;
    bits.push(bit);
    castMetaBits.push(bit);
  }
  if (ability.retreatsDuringCooldown) bits.push("отступает на КД");

  if (Number.isFinite(Number(ability.extraSpawnChance))) {
    bits.push(`${fmtPct(ability.extraSpawnChance)} доп. спавн`);
  }
  if (ability.excludesLegendary) bits.push("без легендарок");
  if (Number.isFinite(Number(ability.maxAdditionalStacks))) {
    bits.push(`до ${fmtNum(ability.maxAdditionalStacks, 0)} стака`);
  }

  if (Number.isFinite(Number(ability.attackSpeedBonus))) {
    bits.push(`+${fmtPct(ability.attackSpeedBonus)} скорости атаки`);
  }
  if (Number.isFinite(Number(ability.bonusPerAdditionalBuilding))) {
    bits.push(
      `+${fmtPct(ability.bonusPerAdditionalBuilding)} за доп. здание`,
    );
  }
  if (Number.isFinite(Number(ability.maxAttackSpeedBonus))) {
    bits.push(`макс. +${fmtPct(ability.maxAttackSpeedBonus)}`);
  }

  if (ability.revealsInvisible) {
    const dur = Number.isFinite(Number(ability.revealDuration))
      ? ` ${fmtNum(ability.revealDuration)}с`
      : "";
    bits.push(`раскрывает инвиз${dur}`);
  }
  if (Number.isFinite(Number(ability.projectiles)) && ability.projectiles > 1) {
    bits.push(`${fmtNum(ability.projectiles, 0)} снаряда`);
  }

  if (ability.type === "targeting") {
    if (ability.canAttackAir === false) bits.push("только земля");
    if (ability.canAttackGround === false) bits.push("только воздух");
  }
  if (ability.type === "movement" || ability.id === "flying") {
    bits.push("летающий юнит");
  }

  if (ability.target === "air" && ability.id === "air_critical_strike") {
    bits.push("по воздуху");
  }

  // Deduplicate while preserving order.
  const unique = [];
  for (const bit of bits) {
    if (bit && !unique.includes(bit)) unique.push(bit);
  }

  // Localized prose is the player-facing description and already carries
  // the owner-specific numbers from CFDE `rawDescription`. Do not append
  // generated stat bits on top — that re-introduces merged/duplicated ranges.
  // Cast meta (cooldown/mana cost) is not part of that prose, so it is
  // appended separately regardless of whether a translated description exists.
  const description = ability.id ? abilityText(ability).description : null;
  if (description) {
    return castMetaBits.length
      ? `${description} · ${castMetaBits.join(" · ")}`
      : description;
  }
  if (unique.length) return unique.join(" · ");

  return ability.type ? abilityTypeName(ability.type) : "—";
}

/**
 * Abilities already covered by basic unit/building stats are omitted.
 * @param {object} ability
 */
function isRedundantAbility(ability) {
  if (!ability) return true;
  if (ability.type === "targeting") return true;
  if (ability.type === "movement" || ability.id === "flying") return true;
  return false;
}

/**
 * @param {object} def unit or building
 * @param {string} [sectionLabel]
 */
export function abilityTooltipRows(def, sectionLabel = "Способности") {
  const list = (def?.abilities ?? []).filter((a) => !isRedundantAbility(a));
  if (!list.length) return [];
  const rows = [sectionRow(sectionLabel)];
  for (const ability of list) {
    const name = abilityText(ability).name;
    const kind = ability.type ? abilityTypeName(ability.type) : null;
    const label = kind ? `${name} · ${kind}` : name;
    // Full-width ability block (not a compact stat cell).
    rows.push({
      type: "ability",
      label,
      value: describeAbility(ability),
    });
  }
  return rows;
}

function titleRow(text) {
  return { type: "title", text };
}

function sectionRow(text) {
  return { type: "section", text };
}

function fieldRow(label, value) {
  return { type: "field", label, value };
}

function textRow(text) {
  return { type: "text", text };
}

function unitRow(unit, subtitle) {
  return {
    type: "unit",
    name: unit ? entityName(unit) : "—",
    icon: resolveIconUrl(unit?.icon) ?? null,
    subtitle: subtitle ?? null,
  };
}

/** @param {object} unit */
export function unitTooltipRows(unit) {
  if (!unit) return [];
  const rows = [
    fieldRow(
      "Здоровье · Броня",
      `${fmtNum(unit.hp, 0)} · ${fmtNum(unit.armor, 0)} (${unit.armorType ? armorTypeName(unit.armorType) : "—"})`,
    ),
  ];
  if (Number.isFinite(Number(unit.mana)) && unit.mana > 0) {
    rows.push(fieldRow("Мана", fmtNum(unit.mana, 0)));
  }
  rows.push(
    fieldRow(
      "Атака",
      `${unit.attackType ? attackTypeName(unit.attackType) : "—"} ${formatDamage(unit)} · КД ${fmtNum(unit.attackCooldown)}с · Дальн. ${fmtNum(unit.range, 0)}`,
    ),
    fieldRow(
      "Скорость",
      `${fmtNum(unit.moveSpeed, 0)}${unit.isAir ? " · Летающий" : ""}`,
    ),
    fieldRow("Цели", formatTargets(unit)),
  );
  rows.push(...abilityTooltipRows(unit));
  return rows;
}

/** Flat lines for tests / debug. */
export function unitTooltipLines(unit) {
  return flattenTooltipRows(unitTooltipRows(unit));
}

/** @param {object} tower */
function towerTooltipRows(tower) {
  const rows = [
    fieldRow(
      "Атака",
      `${tower.attackType ? attackTypeName(tower.attackType) : "—"} ${formatDamage(tower)} · КД ${fmtNum(tower.attackCooldown)}с · Дальн. ${fmtNum(tower.range, 0)}`,
    ),
    fieldRow("Цели", formatTargets(tower)),
  ];
  if (Number.isFinite(Number(tower.splash))) {
    rows.push(fieldRow("Сплэш", fmtNum(tower.splash, 0)));
  }
  if (Number.isFinite(Number(tower.projectiles)) && tower.projectiles > 1) {
    rows.push(fieldRow("Снарядов", fmtNum(tower.projectiles, 0)));
  }
  return rows;
}

/**
 * Structured rows for a building definition (or upgrade target).
 * @param {object} building
 * @param {Record<string, object>} unitsById
 * @param {{ asUpgrade?: boolean }} [opts]
 */
export function buildingTooltipRows(building, unitsById, opts = {}) {
  if (!building) return [];
  const rows = [];
  rows.push(
    titleRow(
      opts.asUpgrade
        ? `Улучшение → ${entityName(building)}`
        : entityName(building),
    ),
  );
  rows.push(
    fieldRow(
      "Стоимость",
      `${fmtNum(building.gold, 0)}з · ${fmtNum(building.lumber ?? 0, 0)}д`,
    ),
  );
  rows.push(
    fieldRow(
      "Здоровье здания · Броня",
      `${fmtNum(building.hp, 0)} · ${fmtNum(building.armor, 0)} (${building.armorType ? armorTypeName(building.armorType) : "—"})`,
    ),
  );

  const roleLabel = building.role ? roleName(building.role) : null;
  if (roleLabel) {
    rows.push(fieldRow("Тип", roleLabel));
  }

  for (const note of building.notes ?? []) {
    // Role field already covers "Легендарное здание".
    if (!note || note === roleLabel) continue;
    rows.push(textRow(note));
  }

  if (building.spawnUnitId) {
    const unit = unitsById?.[building.spawnUnitId];
    const interval = fmtNum(building.spawnInterval, 0);
    rows.push(
      unitRow(unit ?? { id: building.spawnUnitId }, `каждые ${interval}с`),
    );
    if (unit) {
      rows.push(sectionRow("Юнит"));
      rows.push(...unitTooltipRows(unit));
    }
    // Production buildings: unit abilities live on the unit section only.
    // Native building abilities (rare) are those not present on the spawned unit.
    const unitKeys = new Set(
      (unit?.abilities ?? []).flatMap((a) => [
        String(a.id ?? "").toLowerCase(),
        String(a.name ?? "").toLowerCase(),
      ]),
    );
    const native = {
      abilities: (building.abilities ?? []).filter((a) => {
        const id = String(a.id ?? "").toLowerCase();
        const name = String(a.name ?? "").toLowerCase();
        return !unitKeys.has(id) && !unitKeys.has(name);
      }),
    };
    rows.push(...abilityTooltipRows(native, "Способности здания"));
  } else if (building.tower) {
    rows.push(sectionRow("Башня"));
    rows.push(...towerTooltipRows(building.tower));
    rows.push(...abilityTooltipRows(building, "Способности здания"));
  } else {
    rows.push(textRow("Не производит юнитов"));
    const abilityRows = abilityTooltipRows(building, "Способности здания");
    if (abilityRows.length) {
      rows.push(...abilityRows);
    } else if (building.description) {
      rows.push(textRow(uiText("descriptionUnavailable")));
    }
  }

  return rows;
}

function flattenTooltipRows(rows) {
  return rows.flatMap((row) => {
    if (row.type === "title" || row.type === "section" || row.type === "text") {
      return [row.text];
    }
    if (row.type === "field" || row.type === "ability") {
      return [`${row.label}: ${row.value}`];
    }
    if (row.type === "unit") {
      const sub = row.subtitle ? ` ${row.subtitle}` : "";
      return [`Производит: ${row.name}${sub}`];
    }
    return [];
  });
}

/** Flat string lines for assertions / debug. */
export function buildingTooltipLines(building, unitsById, opts = {}) {
  return flattenTooltipRows(buildingTooltipRows(building, unitsById, opts));
}

/**
 * @param {Array<{type: string, text?: string, label?: string, value?: string, name?: string, icon?: string|null, subtitle?: string|null}>} rows
 * @returns {string}
 */
function fieldCellHtml(row) {
  return (
    `<div class="tip-field">` +
    `<div class="tip-label">${esc(row.label)}</div>` +
    `<div class="tip-value">${esc(row.value)}</div>` +
    `</div>`
  );
}

function abilityBlockHtml(row) {
  return (
    `<div class="tip-ability">` +
    `<div class="tip-label">${esc(row.label)}</div>` +
    `<div class="tip-value">${esc(row.value)}</div>` +
    `</div>`
  );
}

function unitBlockHtml(row) {
  const icon = row.icon
    ? `<img class="tip-unit-icon" src="${esc(row.icon)}" alt="" width="28" height="28" />`
    : `<span class="tip-unit-icon tip-unit-icon--empty" aria-hidden="true"></span>`;
  const sub = row.subtitle
    ? `<div class="tip-unit-sub">${esc(row.subtitle)}</div>`
    : "";
  return (
    `<div class="tip-unit">` +
    `<div class="tip-label">Производит</div>` +
    `<div class="tip-unit-body">${icon}` +
    `<div class="tip-unit-meta">` +
    `<div class="tip-value">${esc(row.name)}</div>${sub}` +
    `</div></div></div>`
  );
}

export function tooltipRowsToHtml(rows) {
  if (!rows.length) return "";
  const parts = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i];
    if (row.type === "field") {
      // Compact two-column grid for consecutive stat fields.
      const batch = [];
      while (i < rows.length && rows[i].type === "field") {
        batch.push(rows[i]);
        i += 1;
      }
      parts.push(
        `<div class="tip-stats">${batch.map(fieldCellHtml).join("")}</div>`,
      );
      continue;
    }
    if (row.type === "title") {
      parts.push(`<div class="tip-title">${esc(row.text)}</div>`);
    } else if (row.type === "section") {
      parts.push(`<div class="tip-section">${esc(row.text)}</div>`);
    } else if (row.type === "ability") {
      parts.push(abilityBlockHtml(row));
    } else if (row.type === "unit") {
      parts.push(unitBlockHtml(row));
    } else {
      parts.push(`<div class="tip-text">${esc(row.text)}</div>`);
    }
    i += 1;
  }
  return parts.join("");
}

/**
 * @param {string[]} lines
 * @returns {string}
 */
export function tooltipLinesToHtml(lines) {
  if (!lines.length) return "";
  const [title, ...rest] = lines;
  return tooltipRowsToHtml([
    titleRow(title),
    ...rest.map((line) => textRow(line)),
  ]);
}

/**
 * @param {object} building
 * @param {Record<string, object>} unitsById
 * @param {{ asUpgrade?: boolean }} [opts]
 */
export function buildingTooltipHtml(building, unitsById, opts = {}) {
  return tooltipRowsToHtml(buildingTooltipRows(building, unitsById, opts));
}

/**
 * @param {ReturnType<typeof incomeTooltipModel>} model
 * @param {"gold"|"lumber"} resource
 */
export function resourceTooltipRows(model, resource) {
  if (resource === "lumber") {
    return [
      titleRow("Дерево"),
      fieldRow("Пассивный доход", "нет"),
      textRow("При постройке здания без стоимости в дереве:"),
      textRow("возврат 100% золота стоимости (осада — 75%)."),
      textRow("Башни / особые с древесной стоимостью — без возврата."),
      textRow("Удорожания копий одного здания в исходных данных нет."),
    ];
  }
  return [
    titleRow("Золото"),
    fieldRow(
      "Доход за тик",
      `${fmtNum(model.taxed, 2)} (до налога: ${fmtNum(model.raw, 2)})`,
    ),
    fieldRow(
      "Интервал",
      `${fmtNum(model.interval, 0)}с · до тика ~${fmtNum(model.secondsToTick, 1)}с`,
    ),
    fieldRow(
      "Налог",
      `${uiText(`taxMode.${model.taxMode}`)} (шаг ${fmtNum(model.taxBracket, 1)})`,
    ),
    fieldRow("Зданий в доходе", fmtNum(model.buildingCount, 0)),
    textRow("Формула: % от стоимости зданий → прогрессивный налог."),
  ];
}

export function resourceTooltipLines(model, resource) {
  return flattenTooltipRows(resourceTooltipRows(model, resource));
}

/**
 * @param {object} state
 * @param {"gold"|"lumber"} resource
 * @param {"player"|"ai"} [side]
 */
export function resourceTooltipHtml(state, resource, side = "player") {
  const model = incomeTooltipModel(
    state[side].buildings,
    state.buildingsById,
    state.income,
    state[side].eco,
  );
  return tooltipRowsToHtml(resourceTooltipRows(model, resource));
}

/**
 * Floating tooltip host attached to document.body.
 * @returns {{
 *   show: (html: string, clientX: number, clientY: number) => void,
 *   hide: () => void,
 *   bind: (el: Element, getHtml: () => string) => void,
 *   el: HTMLElement
 * }}
 */
export function createTooltipHost() {
  const el = document.createElement("div");
  el.className = "game-tooltip";
  el.hidden = true;
  el.setAttribute("role", "tooltip");
  document.body.appendChild(el);

  function place(clientX, clientY) {
    const pad = 14;
    const tw = el.offsetWidth || 240;
    const th = el.offsetHeight || 80;
    let left = clientX + pad;
    let top = clientY + pad;
    if (left + tw > window.innerWidth - 8) left = clientX - tw - pad;
    if (top + th > window.innerHeight - 8) top = clientY - th - pad;
    el.style.left = `${Math.max(8, left)}px`;
    el.style.top = `${Math.max(8, top)}px`;
  }

  function show(html, clientX, clientY) {
    if (!html) {
      hide();
      return;
    }
    el.innerHTML = html;
    el.hidden = false;
    place(clientX, clientY);
  }

  function hide() {
    el.hidden = true;
    el.innerHTML = "";
  }

  /**
   * @param {Element} target
   * @param {() => string} getHtml
   */
  function bind(target, getHtml) {
    target.addEventListener("mouseenter", (ev) => {
      show(getHtml(), ev.clientX, ev.clientY);
    });
    target.addEventListener("mousemove", (ev) => {
      if (!el.hidden) place(ev.clientX, ev.clientY);
    });
    target.addEventListener("mouseleave", () => hide());
  }

  return { show, hide, bind, el };
}
