/**
 * Sync race JSON `bounty` fields from cfde-map-extract bountyById.gold.
 *
 * Usage:
 *   node scripts/extract-cfde-map.mjs   # refresh extract (incl. parent inheritance)
 *   node scripts/sync-bounties.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mapExtract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
const bountyById = mapExtract.bountyById ?? {};

function bountyGold(sourceId) {
  const b = bountyById[sourceId];
  if (b == null) return null;
  if (typeof b === "number") return Math.round(b);
  if (Number.isFinite(b.gold)) return Math.round(b.gold);
  return null;
}

function syncEntity(entity) {
  const sourceId = entity.sourceId ?? entity.id;
  const gold = bountyGold(sourceId);
  if (gold == null) return false;
  if (entity.bounty === gold) return false;
  entity.bounty = gold;
  return true;
}

const raceFiles = readdirSync(join(root, "data")).filter(
  (name) =>
    name.endsWith(".json") &&
    ![
      "cfde-map-extract.json",
      "wc3-parent-bounty.json",
      "combat-table.json",
      "castle-defense.json",
      "races.json",
      "ai-personalities.json",
      "ability-inventory.json",
      "ability-registry.json",
      "ability-verification.json",
    ].includes(name),
);

let filesTouched = 0;
let fieldsUpdated = 0;

for (const file of raceFiles) {
  const path = join(root, "data", file);
  const race = JSON.parse(readFileSync(path, "utf8"));
  if (!race.units && !race.buildings && !race.upgrades) continue;
  let changed = 0;
  for (const list of [race.units, race.buildings, race.upgrades]) {
    for (const entity of list ?? []) {
      if (syncEntity(entity)) changed += 1;
    }
  }
  if (changed > 0) {
    writeFileSync(path, `${JSON.stringify(race, null, 2)}\n`);
    filesTouched += 1;
    fieldsUpdated += changed;
    console.log(`${file}: updated ${changed} bounty fields`);
  }
}

console.log(
  `Done. ${fieldsUpdated} bounty fields across ${filesTouched} race files.`,
);
