/**
 * Snapshot all CFDE races (except curated Human) + download icons.
 *
 * Usage:
 *   node scripts/fetch-races.mjs
 *   node scripts/fetch-races.mjs --only=Orc,Naga
 *   node scripts/fetch-races.mjs --skip-icons
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://castlefight.cfd";
const TODAY = new Date().toISOString().slice(0, 10);

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg
  ? new Set(onlyArg.slice(7).split(",").map((s) => s.trim()).filter(Boolean))
  : null;
const SKIP_ICONS = process.argv.includes("--skip-icons");

const ARMOR = {
  small: "light",
  light: "light",
  medium: "medium",
  large: "heavy",
  heavy: "heavy",
  fort: "fortified",
  fortified: "fortified",
  hero: "hero",
  divine: "divine",
  normal: "unarmored",
  unarmored: "unarmored",
  none: "none",
};

const mapExtract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
const bountyById = mapExtract.bountyById ?? {};
const objectsById = mapExtract.objectsById ?? {};

function raceIdFromName(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function iconLocal(iconPath) {
  if (!iconPath) return null;
  const file = String(iconPath).split("/").pop();
  return file ? `assets/icons/${file}` : null;
}

function iconUrl(iconPath) {
  if (!iconPath) return null;
  if (iconPath.startsWith("http")) return iconPath;
  return `${BASE}${iconPath.startsWith("/") ? "" : "/"}${iconPath}`;
}

function mapArmor(raw) {
  if (raw == null) return "fortified";
  const key = String(raw).toLowerCase();
  return ARMOR[key] ?? key;
}

function slugAbility(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 48);
}

/** Strip Warcraft III tooltip color/newline codes. */
export function stripWc3Tooltip(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\|n/gi, "\n")
    .replace(/\|c[0-9a-fA-F]{8}/gi, "")
    .replace(/\|r/gi, "")
    .replace(/\|/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cleanAbilityBody(raw) {
  return stripWc3Tooltip(raw)
    .replace(/^Ability:\s*/i, "")
    .replace(/\n*Cooldown:\s*[\d.]+(?:\s*s(?:ec(?:onds?)?)?)?/gi, "")
    .replace(/\n*Mana(?:\s*cost)?:\s*[\d.]+/gi, "")
    .replace(/\n*Turn off production to upgrade\.?/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Parse structured fields from full tooltip body (before stripping CD/mana lines). */
function structureAbilityFromRaw(name, rawBody) {
  const plain = stripWc3Tooltip(rawBody).replace(/^Ability:\s*/i, "").trim();
  const ability = structureAbility(name, plain);
  // Keep player-facing text free of trailing meta lines already stored as fields.
  ability.rawDescription = cleanAbilityBody(rawBody) || ability.name;
  return ability;
}

/**
 * Parse ability blocks from CFDE tooltips.
 * Supports:
 * - unit style `|cff80FF00Name|r • desc` (also green `|cff20c000`)
 * - building style `Ability: Name` + body (+ optional Cooldown line)
 */
function parseBulletAbilities(tooltip) {
  const text = String(tooltip ?? "");
  const byName = new Map();
  const bulletRe =
    /\|cff(?:80FF00|20c000)([^|]+)\|r\s*[•·:]\s*([^|]*(?:\|(?!cff(?:80FF00|20c000))[^|]*)*)/gi;
  let match;
  while ((match = bulletRe.exec(text))) {
    const name = match[1].replace(/\|r/gi, "").trim();
    if (!name || !String(match[2] ?? "").trim()) continue;
    byName.set(name.toLowerCase(), structureAbilityFromRaw(name, match[2]));
  }
  return byName;
}

function parseAbilityColonBlocks(tooltip) {
  const text = String(tooltip ?? "");
  const byName = new Map();
  const abilityBlockRe =
    /Ability:\s*(?:\|c[0-9a-fA-F]{8})?\s*([^|\n]+?)\s*(?:\|r)?(?:\|n|\n)+([\s\S]*?)(?=Ability:|$)/gi;
  let match;
  while ((match = abilityBlockRe.exec(text))) {
    const name = match[1]
      .replace(/\|c[0-9a-fA-F]{8}/gi, "")
      .replace(/\|r/gi, "")
      .trim();
    const block = match[2] ?? "";
    if (!name) continue;
    byName.set(name.toLowerCase(), structureAbilityFromRaw(name, block || name));
  }
  return byName;
}

export function parseAbilitiesFromTooltip(tooltip) {
  const byName = parseBulletAbilities(tooltip);
  for (const [key, ability] of parseAbilityColonBlocks(tooltip)) {
    byName.set(key, ability);
  }
  return [...byName.values()];
}

/**
 * Production building tooltips describe the unit with `|cff80FF00…|r •` bullets.
 * Only `Ability:` blocks belong to the building itself.
 */
export function parseBuildingOwnAbilities(tooltip, { hasProducedUnit = false } = {}) {
  if (hasProducedUnit) {
    return [...parseAbilityColonBlocks(tooltip).values()];
  }
  return parseAbilitiesFromTooltip(tooltip);
}

/**
 * Free-text blurb when there is no Ability: block (e.g. upgrade picker buildings).
 */
export function parseBuildingDescription(tooltip) {
  const abilities = parseAbilitiesFromTooltip(tooltip);
  const fromAbilities = buildingAbilityBlurb(abilities);
  if (fromAbilities) return fromAbilities;

  const plain = stripWc3Tooltip(tooltip)
    .replace(/^Legendary Building\s*/i, "")
    .replace(/^Utility\s*/i, "")
    .replace(/\n*Limited to[^\n]*/gi, "")
    .trim();
  if (!plain) return null;
  // Keep short; tooltips truncate visually via CSS if needed.
  return plain.replace(/\s+/g, " ").slice(0, 320);
}

/** Short notes for building tooltips (limits, legendary tag). */
export function parseBuildingNotes(tooltip) {
  const plain = stripWc3Tooltip(tooltip);
  const notes = [];
  if (/legendary building/i.test(plain)) notes.push("Легендарное здание");
  if (/limited to\s*1\s*per\s*type/i.test(plain)) {
    notes.push("Не больше 1 каждого типа на игрока");
  } else if (/limited to\s*1/i.test(plain)) {
    notes.push("Не больше 1 на игрока");
  }
  return notes;
}

/** One-line blurb from parsed abilities for non-production buildings. */
export function buildingAbilityBlurb(abilities) {
  if (!abilities?.length) return null;
  return abilities
    .map((a) => {
      const bits = [a.name];
      if (a.rawDescription) bits.push(a.rawDescription);
      if (Number.isFinite(Number(a.cooldown))) {
        bits.push(`КД ${a.cooldown}с`);
      }
      return bits.join(" — ");
    })
    .join(" ");
}

function structureAbility(name, body) {
  const id = slugAbility(name);
  const lower = body.toLowerCase();
  const ability = {
    id,
    name,
    type: "passive",
    target: "attack_target",
    recipient: "attack_target",
    radius: null,
    rawDescription: body,
  };

  const chance = body.match(/(\d+(?:\.\d+)?)\s*%\s*chance/i);
  if (chance) ability.chance = Number(chance[1]) / 100;

  const mult =
    body.match(
      /(\d+(?:\.\d+)?)\s*times?\s*(?:of\s+)?(?:the\s+)?normal\s+damage/i,
    ) ||
    body.match(/(\d+(?:\.\d+)?)\s*x\s+(?:normal\s+)?damage/i);
  if (mult) ability.damageMultiplier = Number(mult[1]);
  if (/\bdouble\s+damage\b/i.test(body)) ability.damageMultiplier = 2;
  if (/\btriple\s+damage\b/i.test(body)) ability.damageMultiplier = 3;

  const bonusDmg = body.match(
    /(?:deal|hit|for|deals)\s+(\d+(?:\.\d+)?)\s*(?:bonus|extra)\s+damage/i,
  ) || body.match(
    /(?:deal|deals)\s+(\d+(?:\.\d+)?)\s+extra\s+damage/i,
  );
  if (bonusDmg && !ability.damageMultiplier) {
    ability.bonusDamage = Number(bonusDmg[1]);
  }

  const radius = body.match(
    /(\d+(?:\.\d+)?)\s*(?:range|aoe|area|radius)/i,
  );
  if (radius) ability.radius = Number(radius[1]);

  // CFDE often writes "Cooldown: 45" without a trailing "s".
  const cd = body.match(
    /(?:cooldown|every)\s*[:=]?\s*(\d+(?:\.\d+)?)(?:\s*s(?:ec(?:onds?)?)?)?/i,
  );
  if (cd) {
    ability.cooldown = Number(cd[1]);
    ability.type = "active";
  }

  // Prefer explicit "Mana cost: N" (avoids matching "Cooldown: 45 Mana…").
  const manaCost = body.match(/Mana\s*cost:\s*(\d+(?:\.\d+)?)/i);
  if (manaCost) ability.manaCost = Number(manaCost[1]);

  // Aura numeric bonuses: "armor … by 4", "damage by 40%", "attackspeed by 30%".
  const reducesArmor = /(?:decreases?|reduces?)\s+(?:the\s+)?armor/i.test(
    body,
  );
  const armorAura = body.match(
    /armor(?:\s+of\s+allies)?[^.]{0,40}?\bby\s+(\d+(?:\.\d+)?)/i,
  );
  if (armorAura) {
    ability.armorBonus = Number(armorAura[1]) * (reducesArmor ? -1 : 1);
  }
  const reducesDamage = /(?:decreases?|reduces?)\s+(?:the\s+)?damage/i.test(
    body,
  );
  const dmgAura = body.match(
    /(?:increases?|decreases?|reduces?)?\s*(?:its\s+|their\s+|allies['’]?\s+|the\s+)?damage(?:\s+output|\s+of\s+[^.]{0,45})?[^.]{0,45}?\bby\s+(\d+(?:\.\d+)?)\s*%/i,
  );
  if (dmgAura) {
    ability.damageBonus =
      (Number(dmgAura[1]) / 100) * (reducesDamage ? -1 : 1);
  }
  const attackDamageAura = body.match(
    /(\d+(?:\.\d+)?)\s*%\s+(?:attack\s+)?damage/i,
  );
  if (attackDamageAura) {
    ability.damageBonus =
      (Number(attackDamageAura[1]) / 100) * (reducesDamage ? -1 : 1);
  }
  const reducesAttackSpeed =
    /(?:decreases?|reduces?)\s+(?:the\s+)?attack\s*speed/i.test(body) ||
    /(?:decreases?|reduces?)\s+(?:the\s+)?attackspeed/i.test(body);
  const asAura = body.match(
    /attack\s*speed\s+by\s+(\d+(?:\.\d+)?)\s*%|attackspeed[^.]{0,45}?\bby\s+(\d+(?:\.\d+)?)\s*%/i,
  );
  if (asAura) {
    ability.attackSpeedBonus =
      (Number(asAura[1] ?? asAura[2]) / 100) *
      (reducesAttackSpeed ? -1 : 1);
  }

  const spellRes =
    body.match(
      /spell\s+damage[^.]{0,40}?reduced\s+by\s+(\d+(?:\.\d+)?)\s*%/i,
    ) ||
    body.match(/(\d+(?:\.\d+)?)\s*%\s*spell\s+resistance/i) ||
    body.match(/(\d+(?:\.\d+)?)\s*%\s+less\s+damage\s+from\s+spells/i) ||
    body.match(/(\d+(?:\.\d+)?)\s*%\s+spell\s+damage\s+reduction/i);
  if (spellRes) ability.spellDamageReduction = Number(spellRes[1]) / 100;

  const hpRegen = body.match(
    /(?:regenerat\w*|restores?|heals?)\s+(?:.*?)\b(\d+(?:\.\d+)?)\s*(?:hit\s*)?points?\s*(?:per\s*second|\/\s*s)/i,
  ) ||
    body.match(/(\d+(?:\.\d+)?)\s*(?:hp|hitpoints?)\s*\/\s*s/i) ||
    body.match(
      /(?:grants?|adds?)\s+(\d+(?:\.\d+)?)\s*(?:hp|hitpoints?)\s+regeneration/i,
    );
  if (hpRegen) ability.healthRegenPerSecond = Number(hpRegen[1]);
  const manaRegen = body.match(
    /(?:adds?|grants?)\s+(\d+(?:\.\d+)?)\s+mana\s+per\s+second/i,
  );
  if (manaRegen) ability.manaRegenBonus = Number(manaRegen[1]);

  // Chain lightning: "hits up to 7 enemies, dealing 150 damage to the first"
  if (/chain\s*light/i.test(name + body)) {
    const maxT = body.match(/up\s+to\s+(\d+)\s+enem/i);
    if (maxT) ability.maxTargets = Number(maxT[1]);
    const first = body.match(
      /(?:dealing|deals)\s+(\d+(?:\.\d+)?)\s+damage\s+to\s+the\s+first/i,
    );
    if (first) ability.firstTargetDamage = Number(first[1]);
    const reduce = body.match(
      /(?:reduced|reducing)\s+by\s+(\d+(?:\.\d+)?)\s*%\s*(?:per|each|for)/i,
    );
    if (reduce) ability.damageReductionPerBounce = Number(reduce[1]) / 100;
    if (ability.bounceRange == null) ability.bounceRange = 500;
    ability.type = "passive";
    ability.target = "attack_target";
  }

  // Cleave / pulverize: "25% of … damage" or flat "for 130 damage" in AoE.
  if (/cleav|pulverize/i.test(name + body)) {
    const frac = body.match(
      /(\d+(?:\.\d+)?)\s*%\s*of\s+(?:the\s+)?(?:normal\s+|attack\s+|weapon\s+|melee\s+)?damage/i,
    );
    if (frac) ability.damageFraction = Number(frac[1]) / 100;
    const flatAoe = body.match(
      /(?:in\s+\d+\s+range\s+)?for\s+(\d+(?:\.\d+)?)\s+damage/i,
    );
    if (flatAoe && ability.bonusDamage == null) {
      ability.aoeDamage = Number(flatAoe[1]);
    }
    const dual = body.match(
      /in\s+(\d+)\s+range\s+for\s+(\d+(?:\.\d+)?)\s+damage.*?in\s+(\d+)\s+(?:range\s+)?for\s+half/i,
    );
    if (dual) {
      ability.radius = Number(dual[1]);
      ability.aoeDamage = Number(dual[2]);
      ability.halfRadius = Number(dual[3]);
    }
  }

  // Bash / headshot stun duration.
  const stun = body.match(/stun(?:s|ned)?\s+for\s+(\d+(?:\.\d+)?)\s*sec/i);
  if (stun) ability.stunDuration = Number(stun[1]);
  if (/headshot|bash/i.test(name) && ability.chance != null) {
    ability.type = "passive";
  }

  if (/aura/i.test(name) || /\baura\b/i.test(lower)) {
    ability.type = "aura";
    const affectsEnemies = /\b(?:enemy|enemies)\b/i.test(body);
    ability.target = affectsEnemies ? "nearby_enemies" : "nearby_allies";
    ability.recipient = ability.target;
  }
  const persistentAreaAura =
    ability.type !== "active" &&
    Number(ability.radius) > 0 &&
    /(?:allies|allied|friendly\s+units?|enemies)\s+in\s+\d+.*?(?:gain|receive|are\s+affected|reduces?|decreases?)/i.test(
      body,
    );
  if (persistentAreaAura) {
    ability.type = "aura";
    const affectsEnemies = /\b(?:enemy|enemies)\b/i.test(body);
    ability.target = affectsEnemies ? "nearby_enemies" : "nearby_allies";
    ability.recipient = ability.target;
  }
  if (/critical/i.test(name)) {
    ability.type = "passive";
    ability.target = "attack_target";
    ability.recipient = "attack_target";
  }
  const isEvasionAbility =
    /evade|Evasion/i.test(name) ||
    /\b(?:can\s+)?evade(?:s|d)?\s+attacks?\b/i.test(body);
  if (isEvasionAbility) {
    ability.type = "passive";
    ability.target = "incoming_attack";
    ability.recipient = "self";
    if (ability.chance == null) {
      const evadeChance = body.match(
        /evade(?:s|d)?(?:\s+attacks?)?[^0-9]{0,20}\(?(\d+(?:\.\d+)?)\s*%/i,
      );
      if (evadeChance) ability.chance = Number(evadeChance[1]) / 100;
    }
  }
  if (/spell\s*resist/i.test(name + body) && ability.spellDamageReduction != null) {
    ability.type = "passive";
    ability.target = "self";
    ability.recipient = "self";
    delete ability.cooldown;
    delete ability.manaCost;
  }
  // Splash / pulverize / cleave on-hit — never auto-cast, even if a mana line leaked in.
  if (/splash|pulverize|cleave|thunder clap|shockwave/i.test(name + body)) {
    const isNamedCast =
      ability.type === "active" &&
      /Ability:/i.test(body) &&
      Number(ability.manaCost) > 0 &&
      Number(ability.cooldown) > 0;
    if (!isNamedCast) {
      ability.type = "passive";
      delete ability.manaCost;
    }
    if (ability.radius == null) {
      const r = body.match(/(\d+)\s*(?:range|aoe)/i);
      if (r) ability.radius = Number(r[1]);
    }
  }
  if (/heal|rejuvenat|renew/i.test(name + body) && ability.type !== "aura") {
    ability.type = ability.cooldown ? "active" : "passive";
    ability.target = "allied_unit";
    ability.recipient = "allied_unit";
    const healAmt = body.match(
      /(?:heal(?:s|ing)?|restore[sd]?)\s+(?:.*?)\b(\d+(?:\.\d+)?)\s*(?:hit\s*)?(?:points?|hp|damage)?/i,
    );
    if (healAmt) ability.heal = Number(healAmt[1]);
  }

  // Demolish / siege bonus vs structures.
  if (/\bdemolish\b/i.test(name)) {
    ability.type = "passive";
    const pct = body.match(
      /(\d+(?:\.\d+)?)\s*%\s*damage\s+against\s+buildings/i,
    );
    ability.buildingDamageMultiplier = pct ? Number(pct[1]) / 100 : 1.5;
  }

  // Lifesteal family.
  if (
    /vampire\s*attack|steal_life|steal\s*life|life\s*steal|lifesteal/i.test(
      `${id} ${name} ${body}`,
    ) ||
    /regains?\s+(\d+(?:\.\d+)?)\s*%\s+of\s+(?:its\s+)?(?:attack\s+)?damage/i.test(
      body,
    )
  ) {
    if (ability.type !== "aura") ability.type = "passive";
    const pct =
      body.match(
        /regains?\s+(\d+(?:\.\d+)?)\s*%\s+of\s+(?:its\s+)?(?:attack\s+)?damage/i,
      ) ||
      body.match(/(\d+(?:\.\d+)?)\s*%\s+(?:of\s+)?(?:the\s+)?damage/i) ||
      body.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pct) ability.lifestealFraction = Number(pct[1]) / 100;
    if (/\ballied\s+melee\b/i.test(body)) ability.meleeOnly = true;
  }

  // Thornshell / damage reflect — match ability name (not "with Thorns ability").
  if (
    /thornshell|\bthorns\b/i.test(name) ||
    (/reflects?\s+\d/i.test(body) && /melee\s+damage|damage\s+dealt/i.test(body))
  ) {
    ability.type = "passive";
    const reflect = body.match(
      /(?:reflects?|returns?)\s+(\d+(?:\.\d+)?)\s*%/i,
    );
    if (reflect) ability.reflectFraction = Number(reflect[1]) / 100;
    const taken = body.match(
      /reduces?\s+all\s+damage\s+(?:dealt\s+)?to\s+(\d+(?:\.\d+)?)\s*%/i,
    );
    if (taken) ability.damageTakenMultiplier = Number(taken[1]) / 100;
  }

  // Carrion Swarm — chance cone / circle AoE on attack.
  if (/carrion\s*swarm/i.test(name)) {
    ability.type = "passive";
    const dmg = body.match(/deals?\s+(\d+(?:\.\d+)?)\s+damage/i);
    if (dmg) ability.aoeDamage = Number(dmg[1]);
    if (ability.radius == null) ability.radius = 350;
    ability.area = "front";
  }

  // Chilling / frost attacks.
  if (/chilling/i.test(name)) {
    ability.type = "passive";
    const dur = body.match(/for\s+(\d+(?:\.\d+)?)\s*sec/i);
    ability.chillDuration = dur ? Number(dur[1]) : 5;
    ability.slowAmount = 0.5;
  }

  // Poison / plague attack — status DoT / slow on hit.
  if (/(?:poison|plague)/i.test(name) && /attack/i.test(name)) {
    ability.type = "passive";
    if (ability.chance == null) {
      const ch = body.match(/(\d+(?:\.\d+)?)\s*%\s*chance/i);
      if (ch) ability.chance = Number(ch[1]) / 100;
    }
    const dps = body.match(
      /(\d+(?:\.\d+)?)\s*(?:spell\s+)?dps|(\d+(?:\.\d+)?)\s+damage\s+per\s+second/i,
    );
    if (dps) ability.dps = Number(dps[1] ?? dps[2]);
    const dur = body.match(
      /for\s+(\d+(?:\.\d+)?)\s*sec|lasts?\s+(\d+(?:\.\d+)?)\s*sec/i,
    );
    if (dur) ability.duration = Number(dur[1] ?? dur[2]);
    const slow = body.match(
      /movement\s+speed\s+(?:is\s+)?reduced\s+by\s+(\d+(?:\.\d+)?)\s*%/i,
    );
    if (slow) ability.slowAmount = Number(slow[1]) / 100;
  }

  // Assassin Backstab: mana-gated on-attack active (not auto-cast).
  if (/\bbackstab\b/i.test(name)) {
    ability.type = "active";
    ability.castMode = "on_attack";
    ability.target = "attack_target";
    const bonus =
      body.match(/\+(\d+(?:\.\d+)?)\s+bonus\s+damage/i) ||
      body.match(/deals?\s+\+(\d+(?:\.\d+)?)/i);
    if (bonus) ability.bonusDamage = Number(bonus[1]);
    if (!Number(ability.cooldown)) ability.cooldown = 10;
    if (!Number(ability.manaCost)) ability.manaCost = 50;
  }

  // Reactive "when damaged" is not an auto-cast active.
  if (/when\s+damaged|when\s+attacked|on\s+damage/i.test(lower)) {
    ability.type = "reactive";
    const sprayDmg = body.match(
      /dealing\s+(\d+(?:\.\d+)?)\s+damage\s+per\s+target/i,
    );
    if (sprayDmg) ability.aoeDamage = Number(sprayDmg[1]);
    // Reactive replies need a real CD for mana pacing; sub-2s without a
    // Cooldown: line is almost always a parse artifact.
    if (!/cooldown\s*:/i.test(body)) {
      if (!Number(ability.cooldown) || Number(ability.cooldown) < 2) {
        ability.cooldown = 8;
      }
    }
  }

  // Raise Dead family: active corpse summon even when tooltip omits cooldown line.
  if (/raise\b.*\bdead|raise_dead/i.test(`${name} ${id}`)) {
    ability.type = "active";
    ability.target = "corpse";
    ability.recipient = "summoned_skeleton";
    const count = body.match(/Raises?\s+(\d+)/i);
    ability.summonCount = count ? Number(count[1]) : 1;
    if (/ultimate/i.test(name)) ability.summonTier = "ultimate_skeleton";
    else if (/greater/i.test(name)) ability.summonTier = "greater_skeleton";
    else ability.summonTier = "skeleton";
  }

  return ability;
}

/** Human/CFDE approx: primaryManaCost / (primaryCooldown * 1.25). */
export function deriveManaRegen(abilities, manaPool) {
  const pool = Number(manaPool) || 0;
  if (pool <= 0) return 0;
  const primary = (abilities ?? []).find(
    (a) =>
      (a.type === "active" || a.type === "reactive") &&
      Number(a.manaCost) > 0 &&
      Number(a.cooldown) > 0,
  );
  if (!primary) return 0;
  return Number(primary.manaCost) / (Number(primary.cooldown) * 1.25);
}

function inferRole(entry, producedUnit) {
  const bt = String(entry.buildingType ?? "").toLowerCase();
  if (bt === "tower") return "tower";
  if (bt === "special") return "legendary";
  if (!producedUnit) return "support";
  const at = String(
    producedUnit.stats?.attackType ?? producedUnit.attackType ?? "",
  ).toLowerCase();
  const range = Number(producedUnit.stats?.range ?? producedUnit.range) || 0;
  // Only classify as "air" when the produced unit actually flies. A ground
  // unit whose tooltip merely reads "Can't attack Air" must not become an air
  // producer — the previous \bair\b blob match caused that false positive and
  // mislabelled every siege/tank/gun factory as an air building.
  const producesAir =
    typeof producedUnit.isAir === "boolean"
      ? producedUnit.isAir
      : unitIsAir(
          producedUnit,
          producedUnit.extendedTooltip ?? entry.extendedTooltip,
        );
  if (producesAir) return "air";
  if (at === "siege") return "siege";
  if (range > 200) return "ranged";
  if (at === "magic") return "support";
  return "melee";
}

function unitIsAir(unitEntry, tooltip) {
  // Prefer explicit CFDE "Flying" ability tag; do not treat "can't attack flying" as air.
  const abilities = parseAbilitiesFromTooltip(tooltip ?? unitEntry?.extendedTooltip);
  if (abilities.some((a) => /^flying$/i.test(a.name))) return true;
  const name = String(unitEntry?.name ?? "").toLowerCase();
  // "Dragon Turtle" (Naga) is an aquatic/ground unit despite the "dragon" name
  // and must not be caught by the flying-creature name heuristic below.
  if (/\bturtle\b/.test(name)) return false;
  return /\b(wyvern|gryphon|dragon|hippogryph|gargoyle|frost wyrm|chimaera)\b/.test(
    name,
  );
}

/**
 * WC3/CFDE weapon "Targets Allowed" is not exposed by the CFDE API, but it is
 * fully determined by (a) the unit's attack damage type and (b) whether the
 * unit itself flies — verified against the curated data/human.json roster
 * (11/11 units match) and the flying "breath" units (Frost Wyrm, Red Dragon,
 * Azure Drake, Harpies' Matriarch) that hit both despite Normal/Chaos/Hero
 * attack types:
 *   - Flying units always reach both ground and air by default.
 *   - Ground units default to ground-only for Normal/Hero/Chaos/Siege
 *     (melee, caster, and artillery damage types) and to both ground+air
 *     for Pierce/Magic (bow/gun/spell damage types).
 * CFDE tags an explicit "Ground Only" / "Air Only" ability whenever a unit's
 * targeting diverges from this default (e.g. a Pierce unit restricted to
 * ground, or a Siege unit — always ground-only anyway — just documenting it);
 * that tag always wins over the attack-type default below.
 */
const AIR_CAPABLE_ATTACK_TYPES = new Set(["pierce", "magic"]);

function defaultTargeting(attackType, isAir) {
  if (isAir) return { canAttackAir: true, canAttackGround: true };
  const canAttackAir = AIR_CAPABLE_ATTACK_TYPES.has(
    String(attackType ?? "").toLowerCase(),
  );
  return { canAttackAir, canAttackGround: true };
}

/** Same default, but for stationary defense towers (always ranged, so only
 * Siege attacks — artillery — stay ground-only by default). */
function defaultTowerTargeting(attackType) {
  const canAttackAir = String(attackType ?? "").toLowerCase() !== "siege";
  return { canAttackAir, canAttackGround: true };
}

function applyTargetingOverrides(targeting, abilities) {
  if (abilities.some((a) => /^ground only$/i.test(a.name))) {
    return { canAttackAir: false, canAttackGround: true };
  }
  if (abilities.some((a) => /^air only$/i.test(a.name))) {
    return { canAttackAir: true, canAttackGround: false };
  }
  // CFDE tags a handful of ground units (e.g. the Infernal) with an explicit
  // "Attack Air" ability that grants air targeting on top of the ground
  // default, without making the unit air-exclusive like "Air Only" does.
  if (abilities.some((a) => /^attack air$/i.test(a.name))) {
    return { canAttackAir: true, canAttackGround: targeting.canAttackGround };
  }
  return targeting;
}

function deriveCooldown(stats) {
  const cd = Number(stats?.cooldown);
  if (Number.isFinite(cd) && cd > 0) return cd;
  const dmg =
    ((Number(stats?.damageMin) || Number(stats?.damageBase) || 0) +
      (Number(stats?.damageMax) || Number(stats?.damageBase) || 0)) /
    2;
  // Fallback: leave 1.0 — DPS often only in tooltip.
  if (dmg > 0) return 1;
  return 1;
}

function averageDamage(stats) {
  const min = Number(stats?.damageMin);
  const max = Number(stats?.damageMax);
  const base = Number(stats?.damageBase);
  if (Number.isFinite(min) && Number.isFinite(max)) return (min + max) / 2;
  if (Number.isFinite(min)) return min;
  if (Number.isFinite(base)) return base;
  return 0;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function downloadIcon(iconPath, seen) {
  const local = iconLocal(iconPath);
  if (!local || SKIP_ICONS) return local;
  if (seen.has(local)) return local;
  seen.add(local);
  const abs = join(root, local);
  if (existsSync(abs)) return local;
  mkdirSync(dirname(abs), { recursive: true });
  const url = iconUrl(iconPath);
  const res = await fetch(url);
  if (!res.ok) {
    console.warn("icon fail", url, res.status);
    return local;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(abs, buf);
  return local;
}

async function enrichEntry(id, cache) {
  if (cache.has(id)) return cache.get(id);
  const detail = await fetchJson(`${BASE}/api/meta/unit/${encodeURIComponent(id)}`);
  cache.set(id, detail);
  return detail;
}

function bountyFor(sourceId) {
  const b = bountyById[sourceId];
  if (b == null) return null;
  if (typeof b === "number") return b;
  // Prefer deterministic CFDE payout (base + dice*((sides+1)/2)), not raw base.
  if (typeof b === "object" && Number.isFinite(b.gold)) return Math.round(b.gold);
  if (typeof b === "object" && Number.isFinite(b.average)) return Math.round(b.average);
  if (typeof b === "object" && Number.isFinite(b.base)) return Math.round(b.base);
  return null;
}

function buildUnit(entry, tooltip, icon) {
  const stats = entry.stats ?? {};
  const dmg = averageDamage(stats);
  const abilities = parseAbilitiesFromTooltip(tooltip ?? entry.extendedTooltip);
  const isAir = unitIsAir(entry, tooltip);
  const targeting = applyTargetingOverrides(
    defaultTargeting(stats.attackType, isAir),
    abilities,
  );
  const unit = {
    id: entry.id,
    sourceId: entry.id,
    name: entry.name,
    gold: Number(entry.goldCost) || 0,
    lumber: Number(entry.lumberCost) || 0,
    hp: Number(stats.hitPoints) || 1,
    mana: stats.mana == null ? null : Number(stats.mana) || 0,
    armor: Number(stats.defense) || 0,
    armorType: mapArmor(stats.armorType),
    sourceArmorType: stats.armorType ?? null,
    damage: dmg,
    damageBase: stats.damageBase ?? null,
    damageDice: stats.damageDice ?? null,
    damageSides: stats.damageSides ?? null,
    damageMin: stats.damageMin ?? null,
    damageMax: stats.damageMax ?? null,
    attackType: String(stats.attackType ?? "normal").toLowerCase(),
    attackCooldown: deriveCooldown(stats),
    range: Number(stats.range) || 90,
    moveSpeed: Number(stats.moveSpeed) || 270,
    buildTime: Number(stats.buildTime) || 20,
    isAir,
    canAttackAir: targeting.canAttackAir,
    canAttackGround: targeting.canAttackGround,
    upgradeFromId: entry.predecessorId ?? null,
    upgradeToIds: [],
    abilities,
    icon,
    bounty: bountyFor(entry.id) ?? 0,
  };
  unit.manaRegen = deriveManaRegen(abilities, unit.mana);
  return unit;
}

function producedSpawnInterval(producedUnit) {
  // Converted units use top-level buildTime; API produces stubs keep stats.buildTime.
  return (
    Number(producedUnit?.buildTime) ||
    Number(producedUnit?.stats?.buildTime) ||
    0
  );
}

function buildBuilding(entry, detail, producedUnit, icon, role) {
  const stats = entry.stats ?? detail?.entry?.stats ?? {};
  const spawnInterval = producedSpawnInterval(producedUnit);
  const upgradesTo = detail?.entry?.upgradesTo;
  const upgradeToIds = [];
  if (upgradesTo?.id) upgradeToIds.push(upgradesTo.id);
  // upgradeTree may list multiple branches
  const levels = detail?.entry?.upgradeTree?.levels ?? [];
  for (const level of levels) {
    for (const node of level ?? []) {
      if (node?.id && node.id !== entry.id && !upgradeToIds.includes(node.id)) {
        // only direct children: predecessor is this id
      }
    }
  }

  const tooltip = entry.extendedTooltip ?? detail?.entry?.extendedTooltip ?? "";
  const hasProducedUnit = Boolean(producedUnit?.id ?? entry.relatedId);
  const abilities = parseBuildingOwnAbilities(tooltip, { hasProducedUnit });
  const notes = parseBuildingNotes(tooltip);
  // Production buildings: description is the unit sheet — don't mirror it on the building.
  const description = hasProducedUnit
    ? buildingAbilityBlurb(abilities)
    : parseBuildingDescription(tooltip);

  const building = {
    id: entry.id,
    sourceId: entry.id,
    name: entry.name,
    hotkey: entry.predecessorId ? null : entry.tier ?? null,
    predecessorId: entry.predecessorId ?? null,
    gold: Number(entry.goldCost) || 0,
    lumber: Number(entry.lumberCost) || 0,
    role,
    spawnUnitId: producedUnit?.id ?? entry.relatedId ?? null,
    spawnInterval,
    isLegendary: role === "legendary" || String(entry.buildingType) === "special",
    hp: Number(stats.hitPoints) || 1000,
    mana: spawnInterval || (stats.mana == null ? null : Number(stats.mana)),
    manaRegen: 0,
    armor: Number(stats.defense) || 5,
    armorType: mapArmor(stats.armorType ?? "fort"),
    sourceArmorType: stats.armorType ?? "fort",
    attackType: String(stats.attackType ?? "normal").toLowerCase(),
    buildTime: Number(stats.buildTime) || 2,
    upgradeToIds,
    abilities,
    description,
    notes,
    icon,
    bounty: bountyFor(entry.id) ?? 0,
  };

  if (role === "tower" || entry.buildingType === "tower") {
    const towerAttackType = String(stats.attackType ?? "pierce").toLowerCase();
    const towerTargeting = applyTargetingOverrides(
      defaultTowerTargeting(towerAttackType),
      abilities,
    );
    building.tower = {
      damage: averageDamage(stats),
      damageBase: stats.damageBase ?? null,
      damageDice: stats.damageDice ?? null,
      damageSides: stats.damageSides ?? null,
      damageMin: stats.damageMin ?? null,
      damageMax: stats.damageMax ?? null,
      attackType: towerAttackType,
      attackCooldown: deriveCooldown(stats),
      range: Number(stats.range) || 800,
      canAttackAir: towerTargeting.canAttackAir,
      canAttackGround: towerTargeting.canAttackGround,
      hp: building.hp,
      armor: building.armor,
      armorType: building.armorType,
    };
    building.spawnUnitId = null;
    building.spawnInterval = 0;
  }

  return building;
}

async function convertRace(raceName, iconSeen) {
  const raceId = raceIdFromName(raceName);
  const list = await fetchJson(
    `${BASE}/api/meta/race/${encodeURIComponent(raceName)}`,
  );
  const entries = list.entries ?? [];
  const detailCache = new Map();

  const buildings = [];
  const upgrades = [];
  const units = [];
  const unitById = new Map();

  // First pass: units
  for (const entry of entries) {
    if (entry.kind !== "unit") continue;
    const icon = await downloadIcon(entry.iconPath, iconSeen);
    const unit = buildUnit(entry, entry.extendedTooltip, icon);
    unitById.set(unit.id, unit);
    units.push(unit);
  }

  // Second pass: buildings (enrich)
  for (const entry of entries) {
    if (entry.kind !== "building") continue;
    const detail = await enrichEntry(entry.id, detailCache);
    const produced =
      detail.entry?.produces ??
      (entry.relatedId && unitById.get(entry.relatedId)
        ? {
            id: entry.relatedId,
            name: entry.relatedName,
            stats: unitById.get(entry.relatedId),
          }
        : null);
    // Ensure produced unit exists
    if (produced?.id && !unitById.has(produced.id)) {
      const uref = produced;
      const uicon = await downloadIcon(uref.iconPath, iconSeen);
      const u = buildUnit(
        { ...uref, predecessorId: uref.predecessorId ?? null },
        detail.entry?.extendedTooltip,
        uicon,
      );
      unitById.set(u.id, u);
      units.push(u);
    }
    const producedUnit = produced?.id ? unitById.get(produced.id) : null;
    const role = inferRole(entry, producedUnit ?? produced);
    const icon = await downloadIcon(entry.iconPath, iconSeen);
    const building = buildBuilding(
      entry,
      detail,
      producedUnit ?? produced,
      icon,
      role,
    );

    // Direct upgrade targets from detail
    const up = detail.entry?.upgradesTo;
    if (up?.id) building.upgradeToIds = [up.id];
    // Multi-branch: scan upgradeTree for nodes with upgradesFrom == this
    const tree = detail.entry?.upgradeTree;
    if (tree?.levels) {
      const ids = new Set(building.upgradeToIds);
      for (const level of tree.levels) {
        for (const node of level ?? []) {
          if (node?.upgradesFrom?.id === entry.id && node.id) ids.add(node.id);
          // some trees mark current and siblings
        }
      }
      // Also: any building entry with predecessorId === this
      building.upgradeToIds = [...ids];
    }

    if (entry.predecessorId) upgrades.push(building);
    else buildings.push(building);
  }

  // Wire unit upgrade graph from predecessorId
  for (const unit of units) {
    if (!unit.upgradeFromId) continue;
    const parent = unitById.get(unit.upgradeFromId);
    if (parent && !parent.upgradeToIds.includes(unit.id)) {
      parent.upgradeToIds.push(unit.id);
    }
  }

  // Fill upgradeToIds from race list predecessors
  const allBuildings = [...buildings, ...upgrades];
  const byId = Object.fromEntries(allBuildings.map((b) => [b.id, b]));
  for (const b of allBuildings) {
    if (!b.predecessorId) continue;
    const parent = byId[b.predecessorId];
    if (parent && !parent.upgradeToIds.includes(b.id)) {
      parent.upgradeToIds.push(b.id);
    }
  }

  // Economy: mirror Human MVP defaults
  const humanEco = JSON.parse(
    readFileSync(join(root, "data/human.json"), "utf8"),
  ).economy;

  return {
    raceId,
    name: raceName,
    snapshotDate: TODAY,
    sourcePatch:
      "CFDE live API + Beta 9.04 map extract (bounty); abilities parsed from tooltips",
    sourceUrl: `${BASE}/api/meta/race/${encodeURIComponent(raceName)}`,
    unitSourceUrlTemplate: `${BASE}/api/meta/unit/{sourceId}`,
    notes:
      "Auto-generated by scripts/fetch-races.mjs. Ability fields may need runtime tuning from rawDescription.",
    assumptions: {
      manaRegen: {
        unit: "mana_per_second",
        formula: "primaryManaCost / (primaryCooldown * 1.25)",
        approx: true,
      },
      corpseLifetime: {
        value: 25,
        unit: "seconds",
        approx: false,
        source: "war3mapMisc.txt",
      },
      activeSkills: {
        castRange: 400,
        rangeUnit: "CFDE_world_units",
        approx: true,
      },
    },
    economy: humanEco,
    buildings,
    upgrades,
    units,
  };
}

async function main() {
  mkdirSync(join(root, "assets/icons"), { recursive: true });
  mkdirSync(join(root, "data"), { recursive: true });

  const catalog = await fetchJson(`${BASE}/api/meta/races`);
  const races = catalog.races ?? [];
  const iconSeen = new Set();
  const index = [];

  // Always keep Human pointer to curated file
  index.push({
    raceId: "human",
    name: "Human",
    file: "human.json",
    curated: true,
  });

  for (const race of races) {
    if (race.name === "Human") continue;
    if (ONLY && !ONLY.has(race.name) && !ONLY.has(raceIdFromName(race.name))) {
      continue;
    }
    console.log("fetching", race.name, "...");
    const data = await convertRace(race.name, iconSeen);
    // Match in-game toolbar order (Q W E R A S Y X D F …)
    const HOTKEY_ORDER = "QWERASYXDFZCV";
    const hotkeyRank = (b) => {
      const h = String(b.hotkey ?? "").toUpperCase();
      const i = HOTKEY_ORDER.indexOf(h);
      return i >= 0 ? i : HOTKEY_ORDER.length;
    };
    data.buildings.sort((a, b) => {
      const ra = hotkeyRank(a);
      const rb = hotkeyRank(b);
      if (ra !== rb) return ra - rb;
      return String(a.name).localeCompare(String(b.name));
    });
    const file = `${data.raceId}.json`;
    writeFileSync(join(root, "data", file), `${JSON.stringify(data, null, 2)}\n`);
    index.push({
      raceId: data.raceId,
      name: data.name,
      file,
      curated: false,
      buildings: data.buildings.length,
      upgrades: data.upgrades.length,
      units: data.units.length,
    });
    console.log(
      "  wrote",
      file,
      `buildings=${data.buildings.length}`,
      `upgrades=${data.upgrades.length}`,
      `units=${data.units.length}`,
    );
  }

  // Ensure Human icons still present (no overwrite of JSON)
  if (!ONLY) {
    const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
    for (const item of [
      ...human.buildings,
      ...(human.upgrades ?? []),
      ...human.units,
    ]) {
      if (item.icon?.includes("assets/icons/")) {
        const file = item.icon.split("/").pop();
        await downloadIcon(`/warcraft3_icons/${file}`, iconSeen);
      }
    }
  }

  writeFileSync(
    join(root, "data/races.json"),
    `${JSON.stringify(
      {
        snapshotDate: TODAY,
        source: BASE,
        races: index,
      },
      null,
      2,
    )}\n`,
  );
  console.log("wrote data/races.json", index.length, "races");
}

const isMain =
  process.argv[1] != null &&
  fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
