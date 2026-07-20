import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const naga = JSON.parse(readFileSync(join(root, "data/naga.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: naga,
    playerRace: naga,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId];
  const unit = {
    id: overrides.id ?? `${side}_${defId}_${state.units.length}`,
    defId,
    side,
    lane: 0,
    buildingId: null,
    mark: "?",
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    attackTimer: overrides.attackTimer ?? 0,
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("Ancient Hydra, Hydra, and Lesser Hydra carry the documented Split chain", () => {
  const ancientHydra = naga.units.find((u) => u.id === "n01P");
  const split1 = ancientHydra.abilities.find((a) => a.id === "split");
  assert.ok(split1, "Ancient Hydra must carry a split-on-death ability");
  assert.equal(split1.splitInto, "n01Q");
  assert.equal(split1.splitCount, 2);

  const hydra = naga.units.find((u) => u.id === "n01Q");
  assert.ok(hydra, "Hydra (n01Q) split target must be defined in the roster");
  const split2 = hydra.abilities.find((a) => a.id === "split");
  assert.ok(split2, "Hydra must carry a split-on-death ability of its own");
  assert.equal(split2.splitInto, "n01R");
  assert.equal(split2.splitCount, 2);

  const lesserHydra = naga.units.find((u) => u.id === "n01R");
  assert.ok(
    lesserHydra,
    "Lesser Hydra (n01R) split target must be defined in the roster",
  );
  assert.ok(
    !lesserHydra.abilities.some((a) => a.id === "split"),
    "the chain must terminate at Lesser Hydra",
  );
});

test("killing an Ancient Hydra spawns 2 Hydras at its death location", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const hydra = addUnit(state, "n01P", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, { id: "killer" });
  killer.target = { type: "unit", id: hydra.id };

  tick(state, 0.05);

  assert.ok(hydra.hp <= 0, "Ancient Hydra must die from the attack");
  const spawned = state.units.filter(
    (u) => u.side === "player" && u.defId === "n01Q",
  );
  assert.equal(spawned.length, 2, "death must spawn exactly 2 Hydras");
});

test("killing a Hydra spawns 2 Lesser Hydras, and killing a Lesser Hydra does not chain further", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const hydra = addUnit(state, "n01Q", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, { id: "killer" });
  killer.target = { type: "unit", id: hydra.id };

  tick(state, 0.05);

  assert.ok(hydra.hp <= 0);
  const lesserHydras = state.units.filter(
    (u) => u.side === "player" && u.defId === "n01R",
  );
  assert.equal(lesserHydras.length, 2, "death must spawn exactly 2 Lesser Hydras");

  for (const lesser of lesserHydras) lesser.hp = 0;
  const countBefore = state.units.length;
  tick(state, 0.05);
  assert.ok(
    state.units.length <= countBefore,
    "Lesser Hydra death must not add any new units (corpses may still be pruned)",
  );
  assert.equal(
    state.units.filter((u) => u.hp > 0 && u.defId !== "footman").length,
    0,
    "no further split chain should exist after Lesser Hydra dies",
  );
});

test("Split spawning itself is not a kill and must not grant extra bounty beyond the Ancient Hydra's own", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const hydra = addUnit(state, "n01P", "player", 500, y, { hp: 1 });
  const killer = addUnit(state, "footman", "ai", 520, y, { id: "killer" });
  killer.target = { type: "unit", id: hydra.id };
  const goldBefore = state.ai.eco.gold;

  tick(state, 0.05);

  assert.equal(
    state.ai.eco.gold - goldBefore,
    ancientHydraBounty(),
    "killer should receive exactly the Ancient Hydra's own bounty, not bounty for the spawned Hydras",
  );
});

function ancientHydraBounty() {
  return Number(naga.units.find((u) => u.id === "n01P").bounty);
}
