import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const races = JSON.parse(
  readFileSync(join(root, "data/races.json"), "utf8"),
).races;

// Mech is being reworked in a dedicated effort; its roles are excluded here to
// avoid stepping on that work.
const OWNED_ELSEWHERE = new Set(["mech"]);

for (const race of races) {
  if (OWNED_ELSEWHERE.has(race.raceId)) continue;

  test(`${race.raceId}: no building is tagged role "air" unless it spawns a flying unit`, () => {
    const data = JSON.parse(readFileSync(join(root, "data", race.file), "utf8"));
    const unitsById = new Map((data.units ?? []).map((u) => [u.id, u]));
    const producers = [...(data.buildings ?? []), ...(data.upgrades ?? [])];

    for (const building of producers) {
      if (building.role !== "air") continue;
      const spawned = unitsById.get(building.spawnUnitId);
      // A building without a resolvable spawn unit can't be validated here.
      if (!spawned) continue;
      assert.equal(
        spawned.isAir,
        true,
        `${race.raceId}/${building.id} (${building.name}) has role "air" but spawns ground unit ${spawned.id} (${spawned.name}); "Can't attack Air" in a tooltip must not make a producer an air building`,
      );
    }
  });
}
