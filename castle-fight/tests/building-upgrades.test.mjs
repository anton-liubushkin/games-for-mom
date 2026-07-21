import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildingWorkProgress,
  createGame,
  tick,
  toggleBuildingProduction,
  tryPlaceBuilding,
  tryUpgradeBuilding,
} from "../js/engine/game.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(overrides = {}) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 10_000,
    startLumber: 10_000,
    ...overrides,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function place(state, side, defId, slot = 0) {
  const col = slot * 2;
  const result = tryPlaceBuilding(state, side, defId, { col, row: 0 });
  assert.equal(result.ok, true);
  return result.building;
}

test("production toggles only living owned production buildings", () => {
  const state = fresh();
  const barracks = place(state, "player", "barracks");
  const tower = place(state, "player", "watch_tower", 1);
  const enemy = place(state, "ai", "barracks");

  assert.equal(barracks.productionOn, true);
  assert.deepEqual(toggleBuildingProduction(state, "player", barracks.id), {
    ok: true,
    productionOn: false,
  });
  assert.deepEqual(toggleBuildingProduction(state, "player", barracks.id), {
    ok: true,
    productionOn: true,
  });
  assert.deepEqual(toggleBuildingProduction(state, "player", tower.id), {
    ok: false,
    reason: "not-production",
  });
  assert.deepEqual(toggleBuildingProduction(state, "player", enemy.id), {
    ok: false,
    reason: "ownership",
  });
  barracks.hp = 0;
  assert.deepEqual(toggleBuildingProduction(state, "player", barracks.id), {
    ok: false,
    reason: "destroyed",
  });
  assert.deepEqual(toggleBuildingProduction(state, "player", "missing"), {
    ok: false,
    reason: "not-found",
  });
});

test("disabled production pauses and resumes the remaining spawn timer", () => {
  const state = fresh();
  const barracks = place(state, "player", "barracks");
  barracks.spawnTimer = 0.08;

  toggleBuildingProduction(state, "player", barracks.id);
  const pausedProgress = buildingWorkProgress(state, barracks);
  tick(state, 0.05);
  assert.equal(barracks.spawnTimer, 0.08);
  assert.equal(state.units.length, 0);
  assert.equal(buildingWorkProgress(state, barracks), pausedProgress);

  toggleBuildingProduction(state, "player", barracks.id);
  tick(state, 0.05);
  tick(state, 0.05);
  assert.equal(state.units.length, 1);
});

test("every configured chain upgrades in place and branches are irreversible", () => {
  const cases = [
    ["barracks", ["stronghold"]],
    ["chapel", ["church", "holy_altar"]],
    ["sniper_nest", ["gunners_hall"]],
    ["sniper_nest", ["marksmens_encampment"]],
    ["tiny_watch_tower", ["tiny_multishot_tower"]],
  ];

  for (const [sourceId, targets] of cases) {
    const state = fresh();
    const building = place(state, "player", sourceId);
    const identity = {
      id: building.id,
      side: building.side,
      cell: { ...building.cell },
      lane: building.lane,
      x: building.x,
      y: building.y,
    };
    for (const targetId of targets) {
      assert.deepEqual(tryUpgradeBuilding(state, "player", building.id, targetId), {
        ok: true,
        building,
      });
      assert.equal(building.defId, targetId);
      assert.deepEqual(
        {
          id: building.id,
          side: building.side,
          cell: building.cell,
          lane: building.lane,
          x: building.x,
          y: building.y,
        },
        identity,
      );
      assert.equal(state.player.buildings.length, 1);
      assert.equal(state.occupied.player.size, 4);
    }
    assert.deepEqual(
      tryUpgradeBuilding(state, "player", building.id, targets[0]),
      { ok: false, reason: "invalid-target" },
    );
  }
});

test("upgrade spends the exact target gold and lumber cost atomically", () => {
  const state = fresh({ startGold: 300, startLumber: 500 });
  const church = place(state, "player", "chapel");
  church.defId = "church";
  church.productionOn = true;
  state.player.eco.gold = 200;
  state.player.eco.lumber = 499;

  assert.deepEqual(
    tryUpgradeBuilding(state, "player", church.id, "holy_altar"),
    { ok: false, reason: "resources" },
  );
  assert.deepEqual(
    { gold: state.player.eco.gold, lumber: state.player.eco.lumber },
    { gold: 200, lumber: 499 },
  );
  assert.equal(church.defId, "church");

  state.player.eco.lumber = 500;
  assert.equal(
    tryUpgradeBuilding(state, "player", church.id, "holy_altar").ok,
    true,
  );
  assert.deepEqual(
    { gold: state.player.eco.gold, lumber: state.player.eco.lumber },
    { gold: 0, lumber: 0 },
  );
});

test("upgrade validates ownership, life, and target link", () => {
  const state = fresh();
  const own = place(state, "player", "barracks");
  const enemy = place(state, "ai", "barracks");

  assert.deepEqual(
    tryUpgradeBuilding(state, "player", enemy.id, "stronghold"),
    { ok: false, reason: "ownership" },
  );
  assert.deepEqual(
    tryUpgradeBuilding(state, "player", "missing", "stronghold"),
    { ok: false, reason: "not-found" },
  );
  assert.deepEqual(
    tryUpgradeBuilding(state, "player", own.id, "church"),
    { ok: false, reason: "invalid-target" },
  );
  own.hp = 0;
  assert.deepEqual(
    tryUpgradeBuilding(state, "player", own.id, "stronghold"),
    { ok: false, reason: "destroyed" },
  );
});

test("upgrade preserves health ratio and reinitializes target runtime state", () => {
  const state = fresh();
  const chapel = place(state, "player", "chapel");
  chapel.hp = chapel.maxHp / 2;
  chapel.mana = 3;
  chapel.spellCds = { obsolete: 9 };
  chapel.statuses = { stun: 4, obsolete: { remaining: 7 } };
  chapel.spawnTimer = 7;

  assert.equal(
    tryUpgradeBuilding(state, "player", chapel.id, "church").ok,
    true,
  );
  assert.equal(chapel.maxHp, 1600);
  assert.equal(chapel.hp, 800);
  assert.equal(chapel.maxMana, 0);
  assert.equal(chapel.mana, 0);
  assert.deepEqual(chapel.spellCds, {});
  assert.deepEqual(chapel.statuses, {});
  assert.equal(chapel.spawnTimer, 41 * 0.35);
  assert.equal(chapel.productionOn, true);
});

test("root upgrade restarts production and spawns a fully initialized caster", () => {
  const state = fresh();
  const chapel = place(state, "player", "chapel");
  chapel.spawnTimer = 0;

  assert.equal(
    tryUpgradeBuilding(state, "player", chapel.id, "church").ok,
    true,
  );
  assert.equal(chapel.defId, "church");
  assert.equal(chapel.productionOn, true);

  chapel.spawnTimer = 0;
  tick(state, 0.05);

  const paladin = state.units.find((unit) => unit.defId === "paladin");
  assert.ok(paladin);
  assert.equal(paladin.maxMana, 300);
  assert.ok(
    paladin.mana >= 0 && paladin.mana <= 300,
    "spawned casters start with per-id mana fraction in [0, max]",
  );
  assert.notEqual(paladin.mana, 300, "starting mana is desynced from full pool");
  assert.equal(paladin.manaRegen, 66 / (7 * 1.25));
  assert.deepEqual(paladin.spellCds, { resurrection: 0, blessing: 0 });
  assert.deepEqual(paladin.castWindups, {});
  assert.deepEqual(paladin.statuses, {});
  assert.deepEqual(
    state.unitsById.paladin.abilities.map((ability) => ability.id),
    [
      "cleaving_attack",
      "bash",
      "resurrection",
      "blessing",
      "armor_aura",
    ],
  );

  state.corpses.push({
    id: "corpse_integration",
    x: paladin.x + 10,
    y: paladin.y,
    side: "player",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });
  // Pin mana so the cast assertion is independent of spawn mana desync.
  paladin.mana = 300;
  tick(state, 0.05);

  assert.equal(paladin.mana, 197);
  assert.equal(paladin.spellCds.resurrection, 40);
  assert.equal(state.corpses.length, 0);
  assert.ok(
    state.units.some(
      (unit) => unit !== paladin && unit.defId === "footman",
    ),
  );
});
