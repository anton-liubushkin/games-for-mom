import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = resolve(ROOT, "data");
const ENTITY_GROUPS = ["buildings", "upgrades", "units"];

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function compareText(left, right) {
  return left.localeCompare(right, "en");
}

function ownerKindFor(group) {
  return group === "units" ? "unit" : "building";
}

function createRegistryEntry(ability) {
  return {
    id: ability.id,
    name: ability.name,
    types: new Set(),
    rawDescriptions: new Set(),
    occurrences: [],
    objectData: [],
    mechanic: {
      status: "unverified",
      handlers: [],
      tests: [],
    },
    visual: {
      status: "unverified",
      effects: [],
      tests: [],
    },
  };
}

function evidenceWithOverlay(defaultEvidence, overlayEvidence, keys) {
  return {
    ...defaultEvidence,
    ...(overlayEvidence ?? {}),
    ...Object.fromEntries(
      keys.map((key) => [
        key,
        Array.isArray(overlayEvidence?.[key])
          ? [...overlayEvidence[key]]
          : defaultEvidence[key],
      ]),
    ),
  };
}

function serializeEntry(entry, verification) {
  const overlay = verification.abilities?.[entry.id] ?? {};
  return {
    id: entry.id,
    name: entry.name,
    types: [...entry.types].sort(compareText),
    rawDescriptions: [...entry.rawDescriptions].sort(compareText),
    occurrences: entry.occurrences.sort((left, right) =>
      [
        left.raceId,
        left.ownerKind,
        left.ownerId,
        left.name,
      ]
        .join("\u0000")
        .localeCompare(
          [right.raceId, right.ownerKind, right.ownerId, right.name].join(
            "\u0000",
          ),
          "en",
        ),
    ),
    objectData: entry.objectData.sort((left, right) =>
      left.id.localeCompare(right.id, "en"),
    ),
    mechanic: evidenceWithOverlay(entry.mechanic, overlay.mechanic, [
      "handlers",
      "tests",
    ]),
    visual: evidenceWithOverlay(entry.visual, overlay.visual, [
      "effects",
      "tests",
    ]),
  };
}

export function buildAbilityRegistry({
  dataDir = DATA_DIR,
  racesIndex = readJson(resolve(dataDir, "races.json")),
  mapExtract = readJson(resolve(dataDir, "cfde-map-extract.json")),
  verification = readJson(resolve(dataDir, "ability-verification.json")),
} = {}) {
  const entries = new Map();
  let occurrenceCount = 0;

  for (const raceSummary of racesIndex.races) {
    const race = readJson(resolve(dataDir, raceSummary.file));

    for (const group of ENTITY_GROUPS) {
      for (const owner of race[group] ?? []) {
        const attachedAbilityIds =
          mapExtract.objectsById[owner.sourceId]?.abilityIds ?? [];
        const ownerObjectData = attachedAbilityIds
          .map((id) => mapExtract.abilitiesById[id])
          .filter(Boolean);

        for (const ability of owner.abilities ?? []) {
          const entry =
            entries.get(ability.id) ?? createRegistryEntry(ability);
          entries.set(ability.id, entry);
          entry.types.add(ability.type ?? "unknown");
          if (ability.rawDescription) {
            entry.rawDescriptions.add(ability.rawDescription);
          }
          entry.occurrences.push({
            raceId: race.raceId,
            ownerKind: ownerKindFor(group),
            ownerId: owner.id,
            sourceId: owner.sourceId ?? null,
            name: owner.name,
          });
          occurrenceCount += 1;

          for (const objectData of ownerObjectData) {
            if (
              !entry.objectData.some(
                (existing) =>
                  existing.id === objectData.id &&
                  existing.ownerSourceId === owner.sourceId,
              )
            ) {
              entry.objectData.push({
                id: objectData.id,
                parentId: objectData.parentId,
                ownerSourceId: owner.sourceId,
                modifications: objectData.modifications,
              });
            }
          }
        }
      }
    }
  }

  const abilities = Object.fromEntries(
    [...entries.entries()]
      .sort(([left], [right]) => left.localeCompare(right, "en"))
      .map(([id, entry]) => [id, serializeEntry(entry, verification)]),
  );
  const objectDataLinks = Object.values(abilities).reduce(
    (sum, ability) => sum + ability.objectData.length,
    0,
  );
  const unverifiedMechanics = Object.values(abilities).filter(
    (ability) => ability.mechanic.status !== "verified",
  ).length;
  const unverifiedVisuals = Object.values(abilities).filter(
    (ability) => ability.visual.status !== "verified",
  ).length;

  return {
    schemaVersion: 1,
    source: {
      roster: "data/races.json",
      objectData: "data/cfde-map-extract.json",
      note: "W3A objects are linked by the owning unit/building's uabi list. A link proves ownership, not a one-to-one semantic mapping to a tooltip ability.",
    },
    counts: {
      uniqueAbilityIds: Object.keys(abilities).length,
      occurrences: occurrenceCount,
      ownerObjectDataLinks: objectDataLinks,
      unverifiedMechanics,
      unverifiedVisuals,
    },
    abilities,
  };
}

export function writeAbilityRegistry(outputPath = resolve(DATA_DIR, "ability-registry.json")) {
  const registry = buildAbilityRegistry();
  writeFileSync(outputPath, `${JSON.stringify(registry, null, 2)}\n`);
  return registry;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const registry = writeAbilityRegistry();
  console.log(
    `Wrote ${resolve(DATA_DIR, "ability-registry.json")} (${registry.counts.uniqueAbilityIds} unique abilities, ${registry.counts.occurrences} occurrences)`,
  );
}
