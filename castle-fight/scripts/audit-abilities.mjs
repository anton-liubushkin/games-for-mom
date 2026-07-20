/**
 * Report ability transfer gaps: actives without runtime handlers,
 * mana pools with cost but no regen, production buildings with unit abilities.
 *
 * Usage:
 *   node scripts/audit-abilities.mjs
 *   node scripts/audit-abilities.mjs --strict
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_EVIDENCE_FILES = [
  "js/engine/game.js",
  "js/engine/skills.js",
];
const KNOWN_VISUAL_EFFECTS = new Set([
  "fx:bounty",
  "fx:buff",
  "fx:cast",
  "fx:chain-lightning",
  "fx:holy-power",
  "fx:purify",
  "fx:reveal-area",
  "fx:resurrection",
  "fx:splash",
  "ring:armor",
  "ring:attack-speed",
  "status:stun",
]);

const runtimeHandlerNames = new Set(
  RUNTIME_EVIDENCE_FILES.flatMap((path) => {
    const source = readFileSync(join(root, path), "utf8");
    return [...source.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(
      (match) => match[1],
    );
  }),
);

const UNIT_HANDLERS = new Set([
  "resurrection",
  "prayer",
  "blessing",
  "chamber",
  "heal",
  "healing_wave",
  "natures_touch",
  "rejuvenation",
  "heal_spray",
  "replenishment",
  "shaman_buff",
  "frost_armor",
  "faerie_fire",
  "purge",
  "ensnare",
  "mass_ensnare",
  "entangle",
  "mass_entangle",
  "astral_chains",
  "web",
  "frost_nova",
  "solar_strike",
  "firebolt",
  "fan_of_spikes",
  "stomp",
  "thunder_clap",
  "lightning_wave",
  "frost_volley",
  "curse",
  "harpy_swarm",
  "summon_treants",
  "summon_lobsters",
  "treant_sprout",
  "spell_steal",
  "taunt",
  "roar",
  "howl",
  "sandcloud",
  "infest",
  "backstab",
  "steal_life",
]);

const BUILDING_HANDLERS = new Set([
  "holy_power",
  "purify",
  "sudden_death",
  "tribal_blessing",
  "global_endurance",
  "global_healing",
  "global_stasis",
  "poison_area",
  "earthquake",
  "tsunami",
  "starfall",
  "eruption",
  "elemental_rain",
  "meteor_shower",
  "global_sandstorm",
  "onset_of_winter",
  "call_of_nature",
  "present_of_chaos",
  "light_beam",
  "touch_of_pain",
  "frost_bolt",
  "greater_frost_bolt",
  "hex",
  "control_enemy",
  "hell_s_fist",
  "erase",
  "resistance_of_the_wilderness",
  "moonshine_blessing",
  "energy_shield",
  "greater_energy_shield",
  "banish",
  "cyclone",
  "snowfall",
  "replenishment",
  "tentacle_prison",
  "hallucinogenic",
  "discharge",
  "enchantment",
  "call_of_thunder",
  "withering_touch",
  "freezing_blast",
  "artillery_fire",
]);

function isRaiseDead(id = "") {
  return /raise.*dead/.test(id);
}

function invalidHandlers(handlers) {
  if (!Array.isArray(handlers) || handlers.length === 0) {
    return ["missing handler evidence"];
  }
  return handlers.filter(
    (handler) =>
      typeof handler !== "string" || !runtimeHandlerNames.has(handler),
  );
}

function invalidTests(tests, abilityId) {
  if (!Array.isArray(tests) || tests.length === 0) {
    return ["missing test evidence"];
  }
  return tests.filter((testPath) => {
    if (typeof testPath !== "string" || !testPath.startsWith("tests/")) {
      return true;
    }
    const absolutePath = join(root, testPath);
    return (
      !existsSync(absolutePath) ||
      !readFileSync(absolutePath, "utf8").includes(abilityId)
    );
  });
}

function invalidEffects(effects) {
  if (!Array.isArray(effects) || effects.length === 0) {
    return ["missing visual effect evidence"];
  }
  return effects.filter(
    (effect) =>
      typeof effect !== "string" || !KNOWN_VISUAL_EFFECTS.has(effect),
  );
}

function auditInventory(abilityIds, expectedAbilityIds) {
  if (!Array.isArray(expectedAbilityIds)) return [];
  const expected = new Set(expectedAbilityIds);
  const actual = new Set(abilityIds);
  const missing = [...expected].filter((id) => !actual.has(id));
  const unexpected = [...actual].filter((id) => !expected.has(id));
  const violations = [];

  if (expected.size !== expectedAbilityIds.length) {
    violations.push({
      kind: "inventory",
      abilityId: null,
      message: "ability inventory contains duplicate IDs",
    });
  }
  if (missing.length > 0 || unexpected.length > 0) {
    const details = [
      missing.length > 0 ? `missing: ${missing.join(", ")}` : null,
      unexpected.length > 0 ? `unexpected: ${unexpected.join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("; ");
    violations.push({
      kind: "inventory",
      abilityId: null,
      message: `registry does not match the required ability inventory (${details})`,
    });
  }
  return violations;
}

export function auditAbilityRegistry(
  registry,
  { strict = false, expectedAbilityIds } = {},
) {
  const abilities = registry?.abilities ?? {};
  const abilityEntries = Object.entries(abilities);
  const violations = [];
  violations.push(
    ...auditInventory(
      abilityEntries.map(([abilityId]) => abilityId),
      expectedAbilityIds,
    ),
  );

  if (
    Number.isInteger(registry?.counts?.uniqueAbilityIds) &&
    registry.counts.uniqueAbilityIds !== abilityEntries.length
  ) {
    violations.push({
      kind: "registry",
      abilityId: null,
      message: `counts.uniqueAbilityIds is ${registry.counts.uniqueAbilityIds}, but the registry contains ${abilityEntries.length} entries`,
    });
  }

  for (const [abilityId, ability] of abilityEntries) {
    if (!Array.isArray(ability.occurrences) || ability.occurrences.length === 0) {
      violations.push({
        kind: "registry",
        abilityId,
        message: "has no roster occurrence",
      });
    }
    if (!strict) continue;
    const mechanic = ability.mechanic ?? {};
    const visual = ability.visual ?? {};
    if (mechanic.status !== "verified") {
      violations.push({
        kind: "mechanic",
        abilityId,
        message: `mechanic verification is ${mechanic.status ?? "missing"}`,
      });
    } else {
      const invalidEvidence = [
        ...invalidHandlers(mechanic.handlers),
        ...invalidTests(mechanic.tests, abilityId),
      ];
      if (invalidEvidence.length > 0) {
        violations.push({
          kind: "mechanic",
          abilityId,
          message: `verified mechanic has invalid evidence: ${invalidEvidence.join(", ")}`,
        });
      }
    }
    if (visual.status !== "verified") {
      violations.push({
        kind: "visual",
        abilityId,
        message: `visual contract is ${visual.status ?? "missing"}`,
      });
    } else {
      const invalidEvidence = [
        ...invalidEffects(visual.effects),
        ...invalidTests(visual.tests, abilityId),
      ];
      if (invalidEvidence.length > 0) {
        violations.push({
          kind: "visual",
          abilityId,
          message: `verified visual contract has invalid evidence: ${invalidEvidence.join(", ")}`,
        });
      }
    }
  }

  return {
    checked: abilityEntries.length,
    ok: violations.length === 0,
    violations,
  };
}

function reportRegistryAudit(registry, { strict, expectedAbilityIds }) {
  const result = auditAbilityRegistry(registry, { strict, expectedAbilityIds });
  console.log(`Registry abilities checked: ${result.checked}`);
  console.log(`Registry audit violations: ${result.violations.length}`);
  for (const violation of result.violations.slice(0, 40)) {
    const prefix = violation.abilityId ? `${violation.abilityId}: ` : "";
    console.log(`  ${prefix}${violation.message}`);
  }
  if (result.violations.length > 40) {
    console.log(`  … +${result.violations.length - 40} more`);
  }
  return result;
}

function runLegacyHandlerAudit() {
  const index = JSON.parse(readFileSync(join(root, "data/races.json"), "utf8"));
  const unwired = [];
  const manaGaps = [];
  const productionDupes = [];

  for (const race of index.races ?? []) {
    const data = JSON.parse(readFileSync(join(root, "data", race.file), "utf8"));
    for (const unit of data.units ?? []) {
      for (const ability of unit.abilities ?? []) {
        if (ability.type !== "active") continue;
        // On-attack actives are consumed in resolveAttackAgainstUnit, not auto-cast.
        if (ability.castMode === "on_attack") continue;
        const id = ability.id ?? "";
        if (!UNIT_HANDLERS.has(id) && !isRaiseDead(id)) {
          unwired.push(`${race.raceId} unit ${unit.id}.${id}`);
        }
      }
      const hasManaCostActive = (unit.abilities ?? []).some(
        (a) =>
          a.type === "active" &&
          Number(a.manaCost) > 0 &&
          Number(a.cooldown) > 0,
      );
      if (
        Number(unit.mana) > 0 &&
        hasManaCostActive &&
        !(Number(unit.manaRegen) > 0)
      ) {
        manaGaps.push(`${race.raceId} ${unit.id}`);
      }
    }
    for (const building of [...(data.buildings ?? []), ...(data.upgrades ?? [])]) {
      for (const ability of building.abilities ?? []) {
        if (ability.type !== "active") continue;
        const id = ability.id ?? "";
        if (!BUILDING_HANDLERS.has(id) && !isRaiseDead(id)) {
          unwired.push(`${race.raceId} building ${building.id}.${id}`);
        }
      }
      if (!building.spawnUnitId || !(building.abilities ?? []).length) continue;
      const unit = (data.units ?? []).find((u) => u.id === building.spawnUnitId);
      if (!unit) continue;
      const unitKeys = new Set(
        (unit.abilities ?? []).flatMap((a) => [
          a.id,
          String(a.name ?? "").toLowerCase(),
        ]),
      );
      for (const ability of building.abilities) {
        if (
          unitKeys.has(ability.id) ||
          unitKeys.has(String(ability.name ?? "").toLowerCase())
        ) {
          productionDupes.push(
            `${race.raceId} ${building.id} duplicates ${ability.id}`,
          );
        }
      }
    }
  }

  console.log("Unwired actives:", unwired.length);
  for (const line of unwired.slice(0, 40)) console.log(" ", line);
  if (unwired.length > 40) console.log(`  … +${unwired.length - 40} more`);

  console.log("Mana regen gaps:", manaGaps.length);
  for (const line of manaGaps) console.log(" ", line);

  console.log("Production ability dupes:", productionDupes.length);
  for (const line of productionDupes) console.log(" ", line);
}

function main() {
  const strict = process.argv.includes("--strict");
  const registry = JSON.parse(
    readFileSync(join(root, "data/ability-registry.json"), "utf8"),
  );
  const inventory = JSON.parse(
    readFileSync(join(root, "data/ability-inventory.json"), "utf8"),
  );
  const result = reportRegistryAudit(registry, {
    strict,
    expectedAbilityIds: inventory.abilityIds,
  });

  if (strict) {
    if (!result.ok) process.exitCode = 1;
    return;
  }
  runLegacyHandlerAudit();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
