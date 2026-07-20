/**
 * Re-parse unit abilities + manaRegen from CFDE race list tooltips.
 *
 * Usage: node scripts/reparse-unit-abilities.mjs
 *        node scripts/reparse-unit-abilities.mjs --only=Undead
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveManaRegen,
  parseAbilitiesFromTooltip,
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

    console.log("reparse units", race.name, "...");
    const list = await fetchJson(
      `${BASE}/api/meta/race/${encodeURIComponent(race.name)}`,
    );
    const tipById = new Map();
    for (const entry of list.entries ?? []) {
      if (entry.kind !== "unit") continue;
      tipById.set(entry.id, entry.extendedTooltip ?? "");
    }

    const file = join(root, "data", race.file);
    const data = JSON.parse(readFileSync(file, "utf8"));
    let updated = 0;
    for (const unit of data.units ?? []) {
      const tip = tipById.get(unit.sourceId ?? unit.id);
      if (tip == null) continue;
      const abilities = parseAbilitiesFromTooltip(tip);
      const manaRegen = deriveManaRegen(abilities, unit.mana);
      const before = JSON.stringify({
        abilities: unit.abilities,
        manaRegen: unit.manaRegen,
      });
      unit.abilities = abilities;
      unit.manaRegen = manaRegen;
      const after = JSON.stringify({
        abilities: unit.abilities,
        manaRegen: unit.manaRegen,
      });
      if (before !== after) updated += 1;
    }
    writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(" ", race.file, "updated", updated, "units");
    await sleep(400);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
