import test from "node:test";
import assert from "node:assert/strict";
import { buildAbilityRegistry } from "../scripts/build-ability-registry.mjs";
import { auditAbilityRegistry } from "../scripts/audit-abilities.mjs";

test("strict audit reports every unverified mechanic and visual contract", () => {
  const registry = buildAbilityRegistry();
  const result = auditAbilityRegistry(registry, { strict: true });

  assert.equal(result.checked, 235);
  assert.equal(result.ok, false);
  assert.equal(result.violations.length, 460);
  assert.ok(
    result.violations.every(
      (violation) =>
        violation.kind === "mechanic" || violation.kind === "visual",
    ),
  );
});

test("strict audit accepts verified entries with real implementation evidence", () => {
  const registry = {
    counts: { uniqueAbilityIds: 1 },
    abilities: {
      raise_dead: {
        id: "raise_dead",
        occurrences: [{ ownerId: "hfoo" }],
        objectData: [],
        mechanic: {
          status: "verified",
          handlers: ["tryRaiseDead"],
          tests: ["tests/raise-dead.test.mjs"],
        },
        visual: {
          status: "verified",
          effects: ["fx:resurrection"],
          tests: ["tests/raise-dead.test.mjs"],
        },
      },
    },
  };

  assert.deepEqual(auditAbilityRegistry(registry, {
    strict: true,
    expectedAbilityIds: ["raise_dead"],
  }), {
    checked: 1,
    ok: true,
    violations: [],
  });
});

test("strict audit rejects a verified claim without implementation evidence", () => {
  const registry = {
    counts: { uniqueAbilityIds: 1 },
    abilities: {
      test_ability: {
        id: "test_ability",
        occurrences: [{ ownerId: "hfoo" }],
        objectData: [],
        mechanic: { status: "verified", handlers: [], tests: [] },
        visual: { status: "verified", effects: [], tests: [] },
      },
    },
  };

  const result = auditAbilityRegistry(registry, { strict: true });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.violations.map((violation) => violation.kind),
    ["mechanic", "visual"],
  );
});

test("strict audit rejects missing inventory abilities", () => {
  const registry = {
    counts: { uniqueAbilityIds: 1 },
    abilities: {
      raise_dead: {
        id: "raise_dead",
        occurrences: [{ ownerId: "hfoo" }],
        mechanic: {
          status: "verified",
          handlers: ["tryRaiseDead"],
          tests: ["tests/raise-dead.test.mjs"],
        },
        visual: {
          status: "verified",
          effects: ["fx:resurrection"],
          tests: ["tests/raise-dead.test.mjs"],
        },
      },
    },
  };

  const result = auditAbilityRegistry(registry, {
    strict: true,
    expectedAbilityIds: ["raise_dead", "raise_ultimate_dead"],
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.violations.map((violation) => violation.kind),
    ["inventory"],
  );
});

test("strict audit rejects fictional verification evidence", () => {
  const registry = {
    counts: { uniqueAbilityIds: 1 },
    abilities: {
      raise_dead: {
        id: "raise_dead",
        occurrences: [{ ownerId: "hfoo" }],
        mechanic: {
          status: "verified",
          handlers: ["notARealHandler"],
          tests: ["tests/not-a-real-test.mjs"],
        },
        visual: {
          status: "verified",
          effects: ["fx:not-real"],
          tests: ["tests/not-a-real-test.mjs"],
        },
      },
    },
  };

  const result = auditAbilityRegistry(registry, {
    strict: true,
    expectedAbilityIds: ["raise_dead"],
  });

  assert.equal(result.ok, false);
  assert.deepEqual(
    result.violations.map((violation) => violation.kind),
    ["mechanic", "visual"],
  );
});
