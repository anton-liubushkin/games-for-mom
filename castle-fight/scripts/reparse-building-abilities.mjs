/**
 * Re-parse building abilities/descriptions from CFDE race list tooltips
 * without a full race refetch (avoids per-unit enrich 429s).
 *
 * Usage: node scripts/reparse-building-abilities.mjs
 *        node scripts/reparse-building-abilities.mjs --only=Undead,Orc
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingAbilityBlurb,
  parseBuildingDescription,
  parseBuildingNotes,
  parseBuildingOwnAbilities,
} from "./fetch-races.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASE = "https://castlefight.cfd";

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const ONLY = onlyArg
  ? new Set(onlyArg.slice(7).split(",").map((s) => s.trim()).filter(Boolean))
  : null;

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const index = JSON.parse(readFileSync(join(root, "data/races.json"), "utf8"));
  for (const race of index.races ?? []) {
    if (race.curated || race.raceId === "human") continue;
    if (ONLY && !ONLY.has(race.name) && !ONLY.has(race.raceId)) continue;

    console.log("reparse", race.name, "...");
    const list = await fetchJson(
      `${BASE}/api/meta/race/${encodeURIComponent(race.name)}`,
    );
    const tipById = new Map();
    for (const entry of list.entries ?? []) {
      if (entry.kind !== "building") continue;
      tipById.set(entry.id, entry.extendedTooltip ?? "");
    }

    const file = join(root, "data", race.file);
    const data = JSON.parse(readFileSync(file, "utf8"));
    let updated = 0;
    for (const building of [...data.buildings, ...data.upgrades]) {
      const tip = tipById.get(building.sourceId ?? building.id);
      if (tip == null) continue;
      const hasProducedUnit = Boolean(building.spawnUnitId);
      const abilities = parseBuildingOwnAbilities(tip, { hasProducedUnit });
      const notes = parseBuildingNotes(tip);
      const description = hasProducedUnit
        ? buildingAbilityBlurb(abilities)
        : parseBuildingDescription(tip);
      const before = JSON.stringify({
        abilities: building.abilities,
        notes: building.notes,
        description: building.description,
      });
      building.abilities = abilities;
      building.notes = notes;
      building.description = description;
      const after = JSON.stringify({
        abilities: building.abilities,
        notes: building.notes,
        description: building.description,
      });
      if (before !== after) updated += 1;
    }
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(" ", race.file, "updated", updated, "buildings");
    await sleep(400);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
