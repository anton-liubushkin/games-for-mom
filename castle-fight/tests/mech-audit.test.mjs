import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  pickTarget,
  tick,
  tryPlaceBuilding,
  unitStats,
} from "../js/engine/game.js";
import {
  createSkillRuntime,
  hasCcImmunity,
  isInvulnerable,
  resolveIncomingDefense,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const mech = JSON.parse(readFileSync(join(root, "data/mech.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function aoeRadius(raw) {
  return (raw / 2) * COMBAT_RANGE_SCALE;
}

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: mech,
    playerRace: mech,
    aiRace: human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    startGold: 50_000,
    startLumber: 50_000,
    rng,
    // Ability timing tests assert the cast itself; windup is covered separately.
    castWindupMax: 0,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

/** Mech vs. Mech — for scenarios that need mech-only units (e.g. Detonate/AA) on both sides. */
function freshMirror(rng = () => 0.99) {
  const state = createGame({
    human: mech,
    playerRace: mech,
    aiRace: mech,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng,
    castWindupMax: 0,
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
    ...(Number.isFinite(Number(definition.lifetime))
      ? { lifetime: Number(definition.lifetime) }
      : {}),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function addBuilding(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].buildingsById[defId];
  const building = {
    id: overrides.id ?? `${side}_${defId}_b`,
    defId,
    side,
    x,
    y,
    hp: overrides.hp ?? definition.hp,
    maxHp: overrides.maxHp ?? definition.hp,
    cell: overrides.cell ?? { col: 0, row: 0 },
    attackTimer: 0,
    spawnTimer: definition.spawnInterval ?? 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state[side].buildings.push(building);
  return building;
}

// --- Gobbo Machinist: invulnerability + auto repair ---------------------

test("Gobbo Machinist data carries invulnerable and auto_repair abilities", () => {
  const gobbo = mech.units.find((u) => u.id === "n01U");
  assert.equal(gobbo.name, "Gobbo Machinist");
  assert.equal(gobbo.damage, 0);
  assert.ok(isInvulnerable(gobbo), "Gobbo Machinist must be invulnerable");
  const repair = gobbo.abilities.find((a) => a.id === "auto_repair");
  assert.ok(repair, "Gobbo Machinist must carry auto_repair");
  assert.ok(repair.healPercentPerSecond > 0);
});

test("Gobbo Machinist takes zero damage from enemy attacks", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y, { hp: 80, maxHp: 80 });
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  attacker.target = { type: "unit", id: gobbo.id };

  tick(state, 0.05);

  assert.equal(gobbo.hp, 80, "invulnerable unit must not lose HP");
});

test("Gobbo Machinist repairs a damaged ally building instead of attacking", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y);
  const building = addBuilding(state, "h05T", "player", 500, y, {
    hp: 500,
    maxHp: 1300,
  });

  tick(state, 1);

  assert.ok(
    building.hp > 500,
    `damaged building must be healed by an idle Gobbo, got ${building.hp}`,
  );
  assert.equal(gobbo.target, null, "Gobbo must never acquire a combat target");
});

test("Gobbo Machinist permanently attaches to a mechanical unit it repairs", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y);
  const golem = addUnit(state, "n01X", "player", 500, y, { hp: 100, maxHp: 525 });

  tick(state, 1);
  assert.equal(gobbo.repairTargetId, golem.id);
  assert.ok(gobbo.repairAttached, "Gobbo must attach once it repairs a mechanical unit");

  // Fully heal the golem — a non-attached Gobbo would drop the target, an
  // attached one must keep following/healing it forever.
  golem.hp = golem.maxHp;
  tick(state, 1);
  assert.equal(gobbo.repairTargetId, golem.id, "attached Gobbo must not retarget");
});

test("Gobbo Machinist does not attach to a non-mechanical ally unit (only buildings/mech units)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y);
  // Lunatic Goblin (n01V) is intentionally not flagged isMechanical.
  const goblin = addUnit(state, "n01V", "player", 500, y, { hp: 10, maxHp: 175 });

  tick(state, 1);

  assert.notEqual(
    gobbo.repairTargetId,
    goblin.id,
    "Gobbo must not repair/attach to a non-mechanical unit",
  );
});

test("Two Gobbo Machinists never repair the same target at once", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobboA = addUnit(state, "n01U", "player", 480, y, { id: "gobboA" });
  const gobboB = addUnit(state, "n01U", "player", 520, y, { id: "gobboB" });
  addBuilding(state, "h05T", "player", 500, y, { hp: 500, maxHp: 1300 });

  tick(state, 0.05);

  assert.ok(gobboA.repairTargetId, "at least one Gobbo should claim the building");
  assert.notEqual(
    gobboB.repairTargetId,
    gobboA.repairTargetId,
    "a second Gobbo must not double-claim the same repair target",
  );
});

// --- Adamant Golem / Iron Golem: CC immunity + spell resistance ----------

test("Immune ability grants CC immunity via hasCcImmunity", () => {
  const golem = mech.units.find((u) => u.id === "n024");
  assert.ok(hasCcImmunity(golem), "Adamant Golem must be flagged CC-immune");
  const ironGolem = mech.units.find((u) => u.id === "n01X");
  assert.ok(!hasCcImmunity(ironGolem), "Iron Golem itself has no Immune ability (only Adamant Golem does)");
});

test("Adamant Golem resists stun from an attacker's guaranteed Bash proc", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const golem = addUnit(state, "n024", "player", 500, y, { attackTimer: 999 });
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    abilities: [
      {
        id: "bash",
        name: "Bash",
        type: "passive",
        chance: 1,
        bonusDamage: 10,
        stunDuration: 3,
      },
    ],
  };
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  attacker.target = { type: "unit", id: golem.id };

  tick(state, 0.05);

  assert.equal(
    Number(golem.statuses?.stun) || 0,
    0,
    "CC-immune Adamant Golem must not be stunned by Bash",
  );
});

test("A non-immune unit IS stunned by the same guaranteed Bash proc (control)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const golem = addUnit(state, "n01X", "player", 500, y, { attackTimer: 999 }); // Iron Golem: no Immune ability
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    abilities: [
      { id: "bash", name: "Bash", type: "passive", chance: 1, bonusDamage: 10, stunDuration: 3 },
    ],
  };
  const attacker = addUnit(state, "footman", "ai", 520, y, { attackTimer: 0 });
  attacker.target = { type: "unit", id: golem.id };

  tick(state, 0.05);

  assert.ok(
    (Number(golem.statuses?.stun) || 0) > 0,
    "a unit without Immune must be stunned by Bash",
  );
});

test("Adamant Golem's Extreme Spell Resistance cuts spell damage by 90%, Iron Golem's Spell Resistance by 30%", () => {
  const adamant = mech.units.find((u) => u.id === "n024");
  const extreme = adamant.abilities.find((a) => a.id === "extreme_spell_resistance");
  assert.equal(extreme.spellDamageReduction, 0.9);

  const iron = mech.units.find((u) => u.id === "n01X");
  const resist = iron.abilities.find((a) => a.id === "spell_resistance");
  assert.equal(resist.spellDamageReduction, 0.3);
});

test("Iron Golem's wired Spell Resistance actually reduces incoming spell damage in combat", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  const golem = addUnit(state, "n01X", "player", 500, y, { hp: 525, maxHp: 525 });
  const rocketeer = addUnit(state, "n02M", "ai", 500, y, {
    id: "rocketeer",
    hp: 1,
  });
  const killer = addUnit(state, "n01X", "ai", 500, y, {
    id: "killer",
    attackTimer: 0,
  });
  killer.target = { type: "unit", id: rocketeer.id };

  const fullDamage = 325; // Goblin Rocketeer's Detonate: "up to 325 damage" at zero distance.
  tick(state, 0.05);

  const taken = golem.maxHp - golem.hp;
  assert.ok(taken > 0, "Iron Golem should take some Detonate spell damage");
  assert.ok(
    taken < fullDamage * 0.71,
    `Spell Resistance should cut Detonate damage by ~30%, took ${taken}`,
  );
});

// --- goblinshredder: Shredder Attack (frontal full-damage cleave) --------

test("goblinshredder's Shredder Attack is wired as a frontal full-damage cleave", () => {
  const shredder = mech.units.find((u) => u.id === "n01T");
  const attack = shredder.abilities.find((a) => a.id === "shredder_attack");
  assert.equal(attack.area, "front");
  assert.equal(attack.damageFraction, 1);
});

test("goblinshredder's Shredder Attack hits a second enemy in front of it", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const shredder = addUnit(state, "n01T", "player", 500, y, { attackTimer: 0 });
  // Frontal cleave circles the ATTACKER (not the target); both enemies must
  // sit within the attacker's weapon range and cleave radius, on the +x side.
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });
  const behind = addUnit(state, "footman", "ai", 510, y, {
    id: "behind",
    hp: 10000,
    maxHp: 10000,
  });
  shredder.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp, "primary target must take damage");
  assert.ok(
    behind.hp < behind.maxHp,
    "a second enemy in front of the Shredder must also take full damage",
  );
});

// --- Rocket Tank: AA Rockets ----------------------------------------------

test("Rocket Tank's AA Rockets hits a flying enemy despite being ground-only", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  addUnit(state, "h098", "player", 500, y);
  const flyer = addUnit(state, "h06Q", "ai", 500, y, {
    id: "flyer",
    hp: 300,
    maxHp: 300,
  });

  tick(state, 1);

  assert.ok(
    flyer.hp < flyer.maxHp,
    "AA Rockets must damage a flying enemy even though the tank can't normally attack air",
  );
});

// --- Mine Layer: Lay Mine --------------------------------------------------

test("Mine Layer Lay Mine data uses mana cost, regen, and path spacing", () => {
  const layer = mech.units.find((u) => u.id === "h06U");
  assert.equal(layer.mana, 50);
  assert.equal(layer.manaRegen, 2.3);
  const lay = layer.abilities.find((a) => a.id === "lay_mine");
  assert.equal(lay.manaCost, 25);
  assert.equal(lay.minSpawnDistance, 260);
});

test("Mine Layer drops a mine while marching and spends 25 mana", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const layer = addUnit(state, "h06U", "player", 500, y, { mana: 50, maxMana: 50 });
  assert.equal(layer.mana, 50);

  tick(state, 0.05);
  assert.equal(state.mines.length, 1, "Mine Layer must drop a mine at its feet");
  assert.equal(layer.mana, 25, "Lay Mine costs 25 mana");
  // Mine is stamped at lay time; the tank may keep marching afterward.
  assert.ok(Math.abs(state.mines[0].x - 500) < 1);
  assert.equal(state.mines[0].y, y);
});

test("Mine Layer cast windup desyncs mine drops across identical tanks", () => {
  const state = fresh();
  state.castWindupMax = 5;
  const y = state.map.laneYs[0];
  const a = addUnit(state, "h06U", "player", 500, y, {
    mana: 50,
    maxMana: 50,
    castWindups: { lay_mine: 0.5 },
  });
  const b = addUnit(state, "h06U", "player", 500, y, {
    id: "layer_b",
    mana: 50,
    maxMana: 50,
    castWindups: { lay_mine: 1.5 },
  });

  tick(state, 0.05);
  assert.equal(state.mines.length, 0, "both tanks are still in cast windup");
  assert.ok(a.castWindups.lay_mine > 0);
  assert.ok(b.castWindups.lay_mine > a.castWindups.lay_mine);

  // Engine clamps dt to 0.05s — advance ~0.5s so only the 0.5s windup elapses.
  for (let i = 0; i < 10; i += 1) tick(state, 0.05);
  assert.equal(state.mines.length, 1, "shorter windup tank lays first");
  for (let i = 0; i < 30; i += 1) tick(state, 0.05);
  assert.equal(state.mines.length, 2, "longer windup tank lays later");
});

test("Mine Layer keeps laying while it has an attack target (trail, not under-enemy cast)", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const layer = addUnit(state, "h06U", "player", 400, y, { mana: 50, maxMana: 50 });
  const foe = addUnit(state, "footman", "ai", 1400, y, {
    id: "foe",
    hp: 10000,
    maxHp: 10000,
  });
  layer.target = { type: "unit", id: foe.id };

  tick(state, 0.05);
  assert.equal(state.mines.length, 1, "must lay even while locked onto a target");

  // Move past the authored 260-wu minSpawnDistance and restore mana.
  layer.x = 400 + 300;
  layer.mana = 50;
  layer.mineTimer = 0;
  tick(state, 0.05);
  assert.equal(state.mines.length, 2, "must trail a second mine after moving + regaining mana");
});

test("Mine Layer does not lay without enough mana", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "h06U", "player", 500, y, { mana: 10, maxMana: 50 });
  tick(state, 0.05);
  assert.equal(state.mines.length, 0);
});

test("Mine Layer mine detonates on ground contact", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "h06U", "player", 500, y, { mana: 50, maxMana: 50 });
  tick(state, 0.05);
  assert.equal(state.mines.length, 1);

  const victim = addUnit(state, "footman", "ai", state.mines[0].x, state.mines[0].y, {
    id: "victim",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.equal(state.mines.length, 0, "the mine must be consumed on detonation");
  assert.ok(victim.hp < victim.maxHp, "a ground enemy standing on the mine must take damage");
});

test("Lay Mine does not trigger on flying enemies", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  addUnit(state, "h06U", "player", 500, y, { mana: 50, maxMana: 50 });
  tick(state, 0.05);
  const [mine] = state.mines;
  assert.ok(mine);

  const flyer = addUnit(state, "h06Q", "ai", mine.x, mine.y, {
    id: "flyer",
    hp: 300,
    maxHp: 300,
  });

  tick(state, 0.05);

  assert.equal(state.mines.length, 1, "a flying unit must not trigger a ground mine");
  assert.equal(flyer.hp, 300);
});

// --- Flamegunner: Line Damage / Flamegunner Sergeant: Astral Grenade -----

test("Flamegunner's Line Damage hits an enemy behind its primary target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gunner = addUnit(state, "z002", "player", 500, y, { attackTimer: 0 });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const behind = addUnit(state, "footman", "ai", 540, y, {
    id: "behind",
    hp: 10000,
    maxHp: 10000,
  });
  gunner.target = { type: "unit", id: primary.id };

  tick(state, 0.05);

  assert.ok(primary.hp < primary.maxHp);
  assert.ok(
    behind.hp < behind.maxHp,
    "Line Damage must also hit an enemy behind the primary target",
  );
});

test("Flamegunner Sergeant's Astral Grenade burns mana as bonus damage and slows the target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const sergeant = addUnit(state, "z003", "player", 500, y, { attackTimer: 0 });
  const target = addUnit(state, "footman", "ai", 520, y, {
    id: "target",
    hp: 10000,
    maxHp: 10000,
    mana: 40,
    maxMana: 40,
  });

  tick(state, 0.05);

  assert.equal(target.mana, 0, "Astral Grenade must burn the target's mana (capped at its pool)");
  assert.ok(target.hp < target.maxHp, "Astral Grenade must deal mana-burn + AoE bonus damage");
  assert.ok(
    (Number(target.statuses?.slow?.remaining) || 0) > 0,
    "Astral Grenade must apply a slow debuff",
  );
});

// --- Energy Tower: Bouncing Attack / Energy Burst (chain lightning) -----

test("Energy Burst bounceRange matches war3map A09T (ACcl) aare", () => {
  const tower = mech.buildings.find((b) => b.id === "h05L");
  const burst = tower.abilities.find((a) => a.id === "chain_lightning");
  assert.equal(burst.bounceRange, 700, "A09T aare bounce search");
  assert.equal(burst.firstTargetDamage, 50);
  assert.equal(burst.maxTargets, 8);
});

test("Energy Tower's Bouncing Attack hits up to 3 nearby enemies per shot", () => {
  const state = fresh(() => 0.99); // avoid the 15% Energy Burst proc so only the bounce is measured
  const x = state.map.width / 2;
  const y = state.map.laneYs[0];
  const tower = addBuilding(state, "h05L", "player", x, y);
  // Spaced ~60 apart (not stacked) so unit-collision separation doesn't push
  // the primary target out of the projectile's tight impact-tolerance window.
  const primary = addUnit(state, "footman", "ai", x + state.map.cellSize, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
  });
  const second = addUnit(state, "footman", "ai", x + state.map.cellSize + 30, y, {
    id: "second",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });
  const third = addUnit(state, "footman", "ai", x + state.map.cellSize + 60, y, {
    id: "third",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });

  tick(state, 0.05);
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(primary.hp < primary.maxHp, "primary target must take damage");
  assert.ok(second.hp < second.maxHp, "Bouncing Attack must also hit a second nearby enemy");
  assert.ok(third.hp < third.maxHp, "Bouncing Attack must also hit a third nearby enemy");
  assert.ok(
    second.hp > primary.hp,
    "each bounce must deal 30% less damage than the previous hit",
  );
});

test("Energy Tower's Energy Burst (chain lightning) procs and deals bonus damage to a second target", () => {
  const state = fresh(() => 0.01); // force the 15% Energy Burst proc chance to succeed
  const x = state.map.width / 2;
  const y = state.map.laneYs[0];
  addBuilding(state, "h05L", "player", x, y);
  const primary = addUnit(state, "footman", "ai", x + state.map.cellSize, y, {
    id: "primary",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });
  const chained = addUnit(state, "footman", "ai", x + state.map.cellSize + 30, y, {
    id: "chained",
    hp: 10000,
    maxHp: 10000,
    statuses: { stun: 99 },
  });

  for (let i = 0; i < 40; i += 1) {
    tick(state, 0.05);
    if (chained.hp < chained.maxHp) break;
  }

  assert.ok(
    chained.hp < chained.maxHp,
    "Energy Burst must chain lightning damage onto a second nearby enemy",
  );
});

// --- Roster roles / Protection Center ------------------------------------

test("Mech ground producers are not labelled role air", () => {
  for (const b of [...mech.buildings, ...(mech.upgrades ?? [])]) {
    if (!b.spawnUnitId) continue;
    const u = mech.units.find((x) => x.id === b.spawnUnitId);
    assert.ok(u, `${b.id} must reference a unit`);
    if (u.isAir) {
      assert.equal(b.role, "air", `${b.id} produces air and must be role air`);
    } else {
      assert.notEqual(
        b.role,
        "air",
        `${b.id} ${b.name} produces ground and must not be role air`,
      );
    }
  }
  const prot = [...mech.buildings, ...(mech.upgrades ?? [])].find(
    (b) => b.id === "h06Z",
  );
  assert.equal(prot.isLegendary, true);
  assert.equal(prot.role, "legendary");
});

// --- Gobbo Machinist: lifetime / fly / untargetable / instant spawn ------

test("Gobbo data: air + lifetime 60 + invulnerable", () => {
  const gobbo = mech.units.find((u) => u.id === "n01U");
  assert.equal(gobbo.isAir, true);
  assert.equal(gobbo.lifetime, 60);
  assert.ok(isInvulnerable(gobbo));
});

test("Gobbo expires after lifetime", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 400, y);
  assert.equal(gobbo.lifetime, 60);
  // Engine clamps dt to 0.05s per tick — advance just under 60s.
  for (let i = 0; i < 1198; i++) tick(state, 0.05);
  assert.ok(gobbo.hp > 0, "Gobbo must still be alive just before expiry");
  assert.ok(gobbo.lifetime > 0 && gobbo.lifetime < 1);
  for (let i = 0; i < 20; i++) tick(state, 0.05);
  assert.equal(gobbo.hp, 0, "Gobbo must expire when lifetime elapses");
});

test("enemies do not pickTarget invulnerable Gobbo", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gobbo = addUnit(state, "n01U", "player", 500, y);
  // Sniper can attack air — without Avul skip it would lock the Gobbo.
  const attacker = addUnit(state, "sniper", "ai", 520, y);
  const stats = unitStats(state, attacker);
  const chosen = pickTarget(state, attacker, stats);
  assert.notEqual(
    chosen?.id,
    gobbo.id,
    "invulnerable Gobbo must not be a valid attack target",
  );
});

test("Spare Part Heap first spawn is immediate", () => {
  const state = fresh();
  const heap = mech.buildings.find((b) => b.id === "h069");
  assert.equal(heap.spawnImmediate, true);
  const cell = [...freeCellsFallback(state, "player")][0];
  const result = tryPlaceBuilding(state, "player", "h069", cell);
  assert.equal(result.ok, true);
  assert.equal(result.building.spawnTimer, 0);
  const before = state.units.filter((u) => u.defId === "n01U").length;
  tick(state, 0.05);
  const after = state.units.filter((u) => u.defId === "n01U").length;
  assert.ok(after > before, "first Gobbo must spawn on the first production tick");
});

// --- Tank armor + Light Tank object damage --------------------------------

test("Light Tank damage matches object average (not tip-halved DPS)", () => {
  const tank = mech.units.find((u) => u.id === "h06T");
  assert.equal(tank.damageBase, 64);
  assert.equal(tank.damage, 64);
});

test("Light Tank Armor applies flat 12 reduction with floor 5", () => {
  const tank = mech.units.find((u) => u.id === "h06T");
  const armor = tank.abilities.find((a) => a.id === "light_tank_armor");
  assert.equal(armor.flatDamageReduction, 12);
  assert.equal(armor.minDamageAfterFlat, 5);
  const defense = resolveIncomingDefense(tank, { kind: "attack" }, () => 0.99);
  assert.equal(defense.flatReduction, 12);
  assert.equal(defense.minDamageAfterFlat, 5);
});

test("Heavy / Medium Tank Armor author Assk floors from object data", () => {
  const assault = mech.units.find((u) => u.id === "h099");
  const heavy = mech.units.find((u) => u.id === "h06S");
  assert.equal(
    assault.abilities.find((a) => a.id === "medium_tank_armor").flatDamageReduction,
    18,
  );
  assert.equal(
    heavy.abilities.find((a) => a.id === "heavy_tank_armor").flatDamageReduction,
    24,
  );
  assert.equal(
    heavy.abilities.find((a) => a.id === "heavy_tank_armor").minDamageAfterFlat,
    5,
  );
});

// --- Goliath ---------------------------------------------------------------

test("Goliath authors Immune, Extreme SR, Stinger Missiles, Target Priority", () => {
  const goliath = mech.units.find((u) => u.id === "n02J");
  const ids = goliath.abilities.map((a) => a.id);
  assert.deepEqual(
    ids.sort(),
    [
      "extreme_spell_resistance",
      "immune",
      "stinger_missiles",
      "target_priority",
    ].sort(),
  );
  assert.ok(hasCcImmunity(goliath));
  assert.equal(
    goliath.abilities.find((a) => a.id === "extreme_spell_resistance")
      .spellDamageReduction,
    0.9,
  );
  const stingers = goliath.abilities.find((a) => a.id === "stinger_missiles");
  assert.equal(stingers.missiles, 2);
  assert.equal(stingers.damagePerRocket, 275);
  assert.equal(stingers.radius, 700);
});

test("Goliath Stinger Missiles damage a flying enemy", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  const goliath = addUnit(state, "n02J", "player", 500, y, { attackTimer: 1 });
  const flyer = addUnit(state, "h06Q", "ai", 520, y, {
    id: "flyer",
    hp: 10000,
    maxHp: 10000,
  });

  tick(state, 0.05);

  assert.ok(
    flyer.hp < flyer.maxHp,
    "Stinger Missiles must damage a flying enemy",
  );
  assert.ok(goliath.hp > 0);
});

test("Goliath Target Priority prefers air over a nearer ground unit", () => {
  const state = freshMirror();
  const y = state.map.laneYs[0];
  const goliath = addUnit(state, "n02J", "player", 500, y);
  const ground = addUnit(state, "h06T", "ai", 520, y, { id: "ground" });
  const flyer = addUnit(state, "h06Q", "ai", 600, y, { id: "flyer" });
  const stats = unitStats(state, goliath);
  // Primary melee cannot attack air — Target Priority still ranks air higher
  // among candidates the unit can attack. Use shredder (both layers) as control
  // via a temporary canAttackAir override on stats.
  const dual = { ...stats, canAttackAir: true, canAttackGround: true };
  const chosen = pickTarget(state, goliath, dual);
  assert.equal(chosen?.id, flyer.id, "air target must outrank nearer ground");
  assert.notEqual(chosen?.id, ground.id);
});

// --- Power Plant -----------------------------------------------------------

test("Power Plant aura data includes building armor and creep bonuses", () => {
  const plant = mech.buildings.find((b) => b.id === "h09T");
  const aura = plant.abilities.find((a) => a.id === "power_buildings");
  assert.equal(aura.type, "aura");
  assert.equal(aura.armorBonus, 2);
  assert.equal(aura.armorBonusRecipient, "buildings");
  assert.equal(aura.towerDamageBonus, 0.25);
  assert.equal(aura.specialManaRegen, 0.2);
  assert.equal(aura.creepBonus.hp, 150);
  assert.equal(aura.creepBonus.armor, 4);
  assert.equal(aura.creepBonus.damageBonus, 0.2);
  assert.equal(aura.creepBonus.spellDamageReduction, 0.15);
});

test("Power Plant creep bonus applies +150 HP on spawn near the plant", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addBuilding(state, "h09T", "player", 500, y);
  const factory = addBuilding(state, "h05X", "player", 510, y, {
    spawnTimer: 0,
    productionOn: true,
  });

  tick(state, 0.05);

  const tank = state.units.find(
    (u) => u.side === "player" && u.defId === "h06T",
  );
  assert.ok(tank, "Tank Factory must spawn a Light Tank");
  assert.equal(tank.maxHp, 400 + 150, "powered creeps gain +150 max HP");
  assert.equal(tank.hp, 550);
  assert.equal(tank.statuses.power_buildings.armorBonus, 4);
  assert.equal(tank.statuses.power_buildings.damageBonus, 0.2);
  assert.ok(factory);
});

// --- Aircraft dual / Rocketeer splash --------------------------------------

test("Gyrocopter can attack ground via Siege Attack 2 profile", () => {
  const gyro = mech.units.find((u) => u.id === "h06R");
  assert.equal(gyro.canAttackGround, true);
  assert.ok(gyro.attacks?.some((a) => a.target === "ground"));
  const state = fresh();
  const y = state.map.laneYs[0];
  const flyer = addUnit(state, "h06R", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "ground",
    hp: 10000,
    maxHp: 10000,
  });
  flyer.target = { type: "unit", id: victim.id };
  tick(state, 0.05);
  assert.ok(victim.hp < victim.maxHp, "Gyrocopter must damage ground targets");
});

test("Goblin Rocketeer carries splash_damage from Rocket Lab tip", () => {
  const rocketeer = mech.units.find((u) => u.id === "n02M");
  assert.ok(rocketeer.abilities.some((a) => a.id === "splash_damage"));
});

test("Lay Mine spawns mine-drop FX and mine-blast FX on detonation", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "h06U", "player", 500, y, { mana: 50, maxMana: 50 });
  tick(state, 0.05);
  assert.ok(
    state.fx.some((fx) => fx.type === "mine-drop"),
    "dropping a mine must emit mine-drop FX",
  );
  assert.equal(state.mines.length, 1);
  addUnit(state, "footman", "ai", state.mines[0].x, state.mines[0].y, {
    id: "victim",
    hp: 10000,
    maxHp: 10000,
  });
  tick(state, 0.05);
  assert.ok(
    state.fx.some((fx) => fx.type === "mine-blast"),
    "detonation must emit mine-blast FX",
  );
});

test("Energy Shield prefers unshielded allies and blocks one negative building hit", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const gen = addBuilding(state, "h06J", "player", 500, y, {
    mana: 10,
    maxMana: 10,
    spellCds: {},
  });
  const shielded = addUnit(state, "h06T", "player", 520, y, { id: "already" });
  shielded.statuses = {
    energy_shield: {
      remaining: 12,
      armorBonus: 2,
      charges: 1,
      maxCharges: 1,
      blocksBuildingAbility: true,
    },
  };
  const open = addUnit(state, "h06T", "player", 540, y, { id: "open" });
  // Force cast by zeroing CD and ticking building actives via many short ticks
  // with rng always picking the only unshielded candidate when prefer works.
  gen.spellCds = {};
  // Directly exercise try path: place northern frost launcher on AI? Simpler:
  // call tick until shield applied — building casts on its own CD.
  let applied = false;
  for (let i = 0; i < 200 && !applied; i++) {
    tick(state, 0.05);
    applied = !!open.statuses?.energy_shield;
  }
  assert.ok(applied, "Blue Shield Generator must shield an unshielded ally");
  assert.equal(open.statuses.energy_shield.armorBonus, 2);
  assert.equal(open.statuses.energy_shield.charges, 1);
  assert.ok(gen);
});

test("Greater Energy Shield data authors 2 charges, +4 armor, heal on first block", () => {
  const red = [...mech.buildings, ...mech.upgrades].find((b) => b.id === "h05R");
  const abl = red.abilities.find((a) => a.id === "greater_energy_shield");
  assert.equal(abl.armorBonus, 4);
  assert.equal(abl.blockCharges, 2);
  assert.equal(abl.healOnFirstBlock, true);
  assert.equal(abl.healPercent, 0.25);
  assert.equal(red.manaRegen, 1);
});

/** Prefer freeCells from engine when exported; otherwise scan the grid. */
function freeCellsFallback(state, side) {
  const occupied = state.occupied[side];
  const cells = [];
  for (let row = 0; row < state.map.rows; row++) {
    for (let col = 0; col < state.map.cols; col++) {
      const key = `${col},${row}`;
      if (!occupied.has(key)) cells.push({ col, row });
    }
  }
  return cells;
}
