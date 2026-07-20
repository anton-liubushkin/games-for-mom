/** @type {{ ui?: Record<string, string>, races?: Record<string, string>, entities?: Record<string, string>, abilities?: Record<string, { name: string, description?: string }>, abilityDescriptions?: Record<string, string> } | null} */
let catalog = null;

function missingTranslation(id) {
  return `«Нет перевода: ${id}»`;
}

export function configureLocale(nextCatalog) {
  catalog = nextCatalog;
}

export function uiText(key) {
  const value = catalog?.ui?.[key];
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  return missingTranslation(key);
}

function catalogUiText(prefix, value) {
  if (typeof value !== "string" || value.length === 0) {
    return missingTranslation("?");
  }
  const translation = catalog?.ui?.[`${prefix}.${value}`];
  if (typeof translation === "string" && translation.length > 0) {
    return translation;
  }
  return missingTranslation(value);
}

export function roleName(role) {
  return catalogUiText("role", role);
}

export function attackTypeName(attackType) {
  return catalogUiText("attackType", attackType);
}

export function armorTypeName(armorType) {
  return catalogUiText("armorType", armorType);
}

export function abilityTypeName(abilityType) {
  return catalogUiText("abilityType", abilityType);
}

export function damageTypeName(damageType) {
  return catalogUiText("damageType", damageType);
}

export function raceName(race) {
  const id = race?.raceId ?? race?.id;
  if (!id) {
    return missingTranslation("?");
  }
  const value = catalog?.races?.[id];
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  return missingTranslation(id);
}

export function entityName(entity) {
  const id = entity?.id;
  if (!id) {
    return missingTranslation("?");
  }
  const value = catalog?.entities?.[id];
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  return missingTranslation(id);
}

export function abilityText(ability) {
  const id = ability?.id;
  if (!id) {
    return { name: missingTranslation("?"), description: null };
  }

  // Prefer the exact CFDE rawDescription translation so shared ability ids
  // (e.g. rot on Zombie vs Suffocated Zombie) keep their own numbers.
  const raw =
    typeof ability?.rawDescription === "string"
      ? ability.rawDescription.trim()
      : "";
  const fromRaw =
    raw && typeof catalog?.abilityDescriptions?.[raw] === "string"
      ? catalog.abilityDescriptions[raw]
      : null;

  const entry = catalog?.abilities?.[id];
  const fromId =
    typeof entry?.description === "string" ? entry.description : null;
  const description = fromRaw || fromId || null;

  if (typeof entry?.name === "string" && entry.name.length > 0) {
    return { name: entry.name, description };
  }
  return { name: missingTranslation(id), description };
}
