import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMBAT_RANGE_SCALE } from "../js/engine/game.js";
import {
  buildingAreaEffects,
  buildingStatusMarkers,
  terrainRenderMetrics,
  unitAreaEffects,
  unitStatusMarkers,
} from "../js/render.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));
const chaos = JSON.parse(readFileSync(join(root, "data/chaos.json"), "utf8"));

test("terrain render metrics scale from legacy cells to CF world units", () => {
  const metrics = terrainRenderMetrics({ cellSize: 128 });
  assert.equal(metrics.grassTileSize, 128);
  const expected = {
    roadSampleStep: 32,
    roadJitter: 3.2,
    roadEdgeWidth: 25.6,
    roadCenterWidth: 6.4,
    forestRowSpacing: 86.4,
    crownRadiusX: 134.4,
    crownRadiusY: 96,
  };
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Math.abs(metrics[key] - value) < 1e-9, key);
  }
});

test("Zombie Rot exposes a persistent plague cloud at its damage radius", () => {
  const zombieDefinition = undead.units.find((unit) => unit.id === "n00B");
  const state = {
    player: {
      unitsById: { n00B: zombieDefinition },
    },
  };
  const zombie = { id: "zombie", defId: "n00B", side: "player" };

  // Zombie Rot's authored 250 AoE is a diameter — halve before scaling
  // Authored 250-wu diameter becomes a 125-wu radius.
  assert.deepEqual(unitAreaEffects(state, zombie), [
    {
      kind: "plague-cloud",
      radius: (250 / 2) * COMBAT_RANGE_SCALE,
    },
  ]);
});

test("persistent damage and aura fields expose themed radius indicators", () => {
  const infernalDefinition = chaos.units.find((unit) =>
    unit.abilities.some((ability) => ability.id === "immolation"),
  );
  const auraDefinition = {
    id: "aura_carrier",
    abilities: [
      {
        id: "corruption_aura",
        type: "aura",
        target: "nearby_enemies",
        radius: 600,
      },
      {
        id: "zen_field",
        type: "aura",
        target: "nearby_enemies",
        radius: 600,
      },
    ],
  };
  const state = {
    player: {
      unitsById: {
        [infernalDefinition.id]: infernalDefinition,
        aura_carrier: auraDefinition,
      },
    },
  };

  assert.deepEqual(
    unitAreaEffects(state, {
      id: "infernal",
      defId: infernalDefinition.id,
      side: "player",
    }),
    [{ kind: "fire-aura", radius: (300 / 2) * COMBAT_RANGE_SCALE }],
  );
  assert.deepEqual(
    unitAreaEffects(state, {
      id: "aura",
      defId: "aura_carrier",
      side: "player",
    }),
    [
      { kind: "debuff-aura", radius: 600 * COMBAT_RANGE_SCALE },
      { kind: "debuff-aura", radius: 600 * COMBAT_RANGE_SCALE },
    ],
  );
});

test("buildings expose nearby aura coverage before units enter it", () => {
  const state = {
    player: {
      buildingsById: {
        power_plant: {
          abilities: [
            {
              id: "power_buildings",
              type: "passive",
              radius: 180,
            },
          ],
        },
      },
    },
  };

  assert.deepEqual(
    buildingAreaEffects(state, {
      id: "power-plant",
      defId: "power_plant",
      side: "player",
    }),
    [{ kind: "aura", radius: 180 * COMBAT_RANGE_SCALE }],
  );
});

test("persistent unit and building markers describe active combat states", () => {
  assert.deepEqual(
    unitStatusMarkers({
      statuses: {
        slow: { remaining: 3 },
        poison: { remaining: 3 },
        energy_shield: { remaining: 3 },
        armor_shred: { remaining: 3 },
        taunt: { remaining: 3 },
      },
    }),
    ["slow", "poison", "shield", "debuff", "taunt"],
  );
  assert.deepEqual(
    buildingStatusMarkers({ statuses: { disabled: 4 } }),
    ["disabled"],
  );
});
