import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick } from "../js/engine/game.js";
import { createSkillRuntime } from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const elf = JSON.parse(readFileSync(join(root, "data/elf.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const pandaren = JSON.parse(
  readFileSync(join(root, "data/pandaren_empire.json"), "utf8"),
);
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(playerRace, options = {}) {
  const state = createGame({
    human: playerRace,
    playerRace,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng: options.rng ?? (() => 0.01),
    castWindupMax: options.castWindupMax ?? 0,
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

function projectileProfiles(state) {
  return (state.projectiles ?? []).map(
    (projectile) => projectile.profileId ?? projectile.type,
  );
}

test("Sorceress with a wounded ally in range casts Healing Wave instead of auto-attacking", () => {
  const state = fresh(elf);
  const y = state.map.laneYs[0];
  const sorceress = addUnit(state, "h07B", "player", 500, y, {
    id: "sorc",
    attackTimer: 0,
  });
  const ally = addUnit(state, "n006", "player", 520, y, {
    id: "ally",
    hp: 2000,
    maxHp: 2000,
  });
  const foe = addUnit(state, "footman", "ai", 560, y, {
    id: "foe",
    hp: 100_000,
    maxHp: 100_000,
  });

  // Warm spatial index / combat lock, then make support ready with AA ready.
  for (let i = 0; i < 10; i += 1) tick(state, 0.05);
  ally.hp = 1;
  sorceress.mana = 140;
  sorceress.spellCds.healing_wave = 0;
  sorceress.attackTimer = 0;
  foe.hp = 100_000;
  state.projectiles = [];

  tick(state, 0.05);

  assert.equal(sorceress.spellCds.healing_wave, 8, "Healing Wave must cast");
  assert.equal(sorceress.mana, 90, "Healing Wave mana cost spent");
  assert.ok(
    !projectileProfiles(state).includes("magic_orb"),
    "must not fire an auto-attack orb while a support cast is available",
  );
  assert.equal(
    sorceress.attackTimer,
    0,
    "AA swing must not start on the support-cast frame",
  );
  assert.equal(foe.hp, 100_000, "enemy must not take AA damage this frame");
});

test("Sorceress without a wounded ally still marches and auto-attacks normally", () => {
  const state = fresh(elf);
  const y = state.map.laneYs[0];
  const sorceress = addUnit(state, "h07B", "player", 500, y, {
    id: "sorc_solo",
    attackTimer: 0,
  });
  const foe = addUnit(state, "footman", "ai", 560, y, {
    id: "foe_solo",
    hp: 100_000,
    maxHp: 100_000,
  });

  tick(state, 0.05);

  assert.equal(sorceress.spellCds.healing_wave, 0, "no heal target → no cast");
  assert.equal(sorceress.mana, 140);
  assert.ok(
    projectileProfiles(state).includes("magic_orb") || sorceress.attackTimer > 0,
    "without a support target the Sorceress must still fight",
  );
});

test("Sagepaw with a wounded ally in range casts Heal Spray instead of only auto-attacking", () => {
  const state = fresh(pandaren);
  const y = state.map.laneYs[0];
  const sagepaw = addUnit(state, "n03E", "player", 400, y, {
    id: "sage",
    attackTimer: 0,
  });
  const ally = addUnit(state, "n03G", "player", 520, y, {
    id: "ally",
    hp: 1,
    maxHp: 100,
  });
  addUnit(state, "footman", "ai", 560, y, {
    id: "foe",
    hp: 100_000,
    maxHp: 100_000,
  });

  for (let i = 0; i < 4; i += 1) tick(state, 0.05);
  sagepaw.mana = 80;
  sagepaw.spellCds.heal_spray = 0;
  sagepaw.attackTimer = 0;
  state.projectiles = [];

  tick(state, 0.05);

  assert.equal(sagepaw.spellCds.heal_spray, 11, "Heal Spray must cast");
  assert.equal(sagepaw.mana, 50);
  assert.ok(
    (state.projectiles?.length ?? 0) > 0,
    "Heal Spray ballistic volley must launch",
  );
  assert.equal(
    sagepaw.attackTimer,
    0,
    "AA swing must not start on the support-cast frame",
  );
  assert.equal(ally.hp, 1, "heal remains ballistic until missile impact");
});

test("support caster holds auto-attack while a heal cast windup is armed", () => {
  const state = fresh(elf, { castWindupMax: 5, rng: () => 0.4 });
  const y = state.map.laneYs[0];
  const sorceress = addUnit(state, "h07B", "player", 500, y, {
    id: "sorc_windup",
    attackTimer: 0,
  });
  const ally = addUnit(state, "n006", "player", 520, y, {
    id: "ally_windup",
    hp: 1,
    maxHp: 2000,
  });
  addUnit(state, "footman", "ai", 560, y, {
    id: "foe_windup",
    hp: 100_000,
    maxHp: 100_000,
  });

  // First ready frame only arms windup (0.4 × 5s = 2s).
  tick(state, 0.05);

  assert.equal(sorceress.spellCds.healing_wave, 0, "still winding up");
  assert.ok(
    (Number(sorceress.castWindups?.healing_wave) || 0) > 0,
    "heal windup must be armed",
  );
  assert.ok(
    !projectileProfiles(state).includes("magic_orb"),
    "must not AA while waiting to deliver a ready support cast",
  );
  assert.equal(sorceress.attackTimer, 0);
});
