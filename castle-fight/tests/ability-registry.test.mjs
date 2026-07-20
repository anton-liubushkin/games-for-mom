import test from "node:test";
import assert from "node:assert/strict";
import { buildAbilityRegistry } from "../scripts/build-ability-registry.mjs";

test("registry inventories every race ability and links its owner's W3A objects", () => {
  const registry = buildAbilityRegistry();

  assert.equal(registry.counts.uniqueAbilityIds, 235);
  assert.equal(Object.keys(registry.abilities).length, 235);

  const tentacle = registry.abilities.tentacle_prison;
  assert.ok(tentacle);
  assert.deepEqual(tentacle.mechanic, {
    status: "verified",
    handlers: ["tryTentaclePrison"],
    tests: ["tests/tentacle-prison.test.mjs"],
  });
  assert.deepEqual(tentacle.visual, {
    status: "verified",
    effects: ["fx:resurrection"],
    tests: ["tests/tentacle-prison.test.mjs"],
  });
  assert.ok(
    tentacle.occurrences.some(
      (entry) =>
        entry.raceId === "corrupted" &&
        entry.ownerId === "h04R" &&
        entry.ownerKind === "building",
    ),
  );
  assert.ok(
    tentacle.objectData.some((entry) => entry.id === "A04U"),
    "preserves the W3A object attached to the same owner",
  );
  assert.ok(
    tentacle.objectData
      .flatMap((entry) => entry.modifications)
      .every((modification) => modification.source === "object-data"),
  );
});

test("registry retains reviewed evidence from the verification overlay", () => {
  const registry = buildAbilityRegistry({
    verification: {
      abilities: {
        tentacle_prison: {
          mechanic: {
            status: "verified",
            handlers: ["tryTentaclePrison"],
            tests: ["tests/tentacle-prison.test.mjs"],
          },
          visual: {
            status: "verified",
            effects: ["fx:resurrection"],
            tests: ["tests/tentacle-prison.test.mjs"],
          },
        },
      },
    },
  });

  assert.deepEqual(registry.abilities.tentacle_prison.mechanic, {
    status: "verified",
    handlers: ["tryTentaclePrison"],
    tests: ["tests/tentacle-prison.test.mjs"],
  });
  assert.deepEqual(registry.abilities.tentacle_prison.visual, {
    status: "verified",
    effects: ["fx:resurrection"],
    tests: ["tests/tentacle-prison.test.mjs"],
  });
  assert.equal(registry.counts.unverifiedMechanics, 234);
  assert.equal(registry.counts.unverifiedVisuals, 234);
});
