import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  PROJECTILE_HIT_RADIUS,
  PROJECTILE_SPEED_WU,
  createGame,
  createProjectile,
  projectileProfile,
  profileFromAttackType,
  tick,
  worldScale,
} from "../js/engine/game.js";
import { createMap } from "../js/engine/map.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import {
  getMissileProfile,
  MISSILE_PROFILES,
  tickProjectiles,
} from "../js/engine/projectiles.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
    playerRace: human,
    aiRace: human,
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
    attackTimer: overrides.attackTimer ?? 999,
    target: null,
    pathPhase: "march",
    moveSpeed: 0,
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

test("attackType maps to missile profile ids", () => {
  assert.equal(profileFromAttackType("pierce"), "arrow");
  assert.equal(profileFromAttackType("siege"), "siege_rock");
  assert.equal(profileFromAttackType("magic"), "magic_orb");
  assert.ok(MISSILE_PROFILES.lightning);
  assert.ok(MISSILE_PROFILES.frost_orb);
});

test("projectileProfile speeds still follow the caller scale", () => {
  const map = createMap();
  const scale = worldScale(map.width);
  const pierce = projectileProfile({ attackType: "pierce" }, scale);
  // WC3 Rifleman-class pierce (~1900 wu/s); Marksman (h05C) inherits this family.
  assert.ok(Math.abs(pierce.speed - PROJECTILE_SPEED_WU.pierce * scale) < 1e-6);
  assert.equal(PROJECTILE_SPEED_WU.pierce, 1900);
  assert.equal(pierce.profileId, "arrow");
  assert.equal(pierce.visual, "pierce");
});

test("siege profile does not invent a default splash radius on 1:1 maps", () => {
  const siege = projectileProfile({ attackType: "siege" }, worldScale(createMap().width));
  assert.equal(siege.splash, 0);
  assert.equal(siege.profileId, "siege_rock");
});

test("unit_if_near misses when the target drifts past the hit radius", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const victim = addUnit(state, "footman", "ai", 700, y, {
    id: "drift",
    hp: 100000,
    maxHp: 100000,
  });
  const hpBefore = victim.hp;
  createProjectile(
    state,
    { x: 500, y },
    { x: 700, y },
    "player",
    {
      profileId: "arrow",
      speed: 5000,
      payload: {
        stats: {
          damage: 50,
          attackType: "pierce",
          canAttackAir: true,
          canAttackGround: true,
        },
        intended: { type: "unit", id: victim.id },
        sourceId: null,
        sourceSnapshot: null,
        splash: 0,
        splashZones: null,
      },
    },
  );
  // Move target away from the frozen aim before impact.
  victim.x = 700 + PROJECTILE_HIT_RADIUS + 40;
  for (let i = 0; i < 40 && state.projectiles.length; i += 1) tick(state, 0.05);
  assert.equal(victim.hp, hpBefore, "drifted target must not take a direct hit");
});

test("resolveProjectileImpact emits an impact FX with projectile visual", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  createProjectile(
    state,
    { x: 500, y },
    { x: 700, y },
    "player",
    {
      profileId: "arrow",
      visual: "pierce",
      speed: 5000,
      payload: {
        stats: {
          damage: 50,
          attackType: "pierce",
          canAttackAir: true,
          canAttackGround: true,
        },
        intended: { type: "unit", id: "none" },
        sourceId: null,
        sourceSnapshot: null,
        splash: 0,
        splashZones: null,
      },
    },
  );
  for (let i = 0; i < 40 && state.projectiles.length; i += 1) tick(state, 0.05);
  const impactFx = state.fx.find(
    (fx) => fx.type === "impact" && fx.visual === "pierce",
  );
  assert.ok(impactFx, "expected an impact FX tagged with the projectile visual");
  assert.equal(impactFx.side, "player");
});

test("ground_blast siege still detonates when the intended unit is gone", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const bystander = addUnit(state, "footman", "ai", 705, y, {
    id: "nearBlast",
    hp: 100000,
    maxHp: 100000,
  });
  const scale = worldScale(state.map.width);
  const profile = projectileProfile({ attackType: "siege" }, scale);
  // Authored splash (Mortar-class); siege profile itself no longer invents one.
  const splash = 80;
  createProjectile(
    state,
    { x: 500, y },
    { x: 700, y },
    "player",
    {
      ...profile,
      speed: 8000,
      payload: {
        stats: {
          damage: 80,
          attackType: "siege",
          canAttackAir: false,
          canAttackGround: true,
        },
        intended: { type: "unit", id: "already_dead" },
        sourceId: null,
        sourceSnapshot: null,
        splash,
        splashZones: {
          radius: splash,
          full: 0,
          half: splash,
          quarter: splash,
          mediumFactor: 1,
          smallFactor: 1,
          hasDistanceFalloff: false,
        },
      },
    },
  );
  for (let i = 0; i < 40 && state.projectiles.length; i += 1) tick(state, 0.05);
  assert.ok(
    bystander.hp < bystander.maxHp,
    "siege ground blast must damage units at the impact point",
  );
});

test("fireball profile exists with spell_payload impact", () => {
  const p = getMissileProfile("fireball");
  assert.equal(p.visual, "fireball");
  assert.equal(p.impact, "spell_payload");
  assert.ok(p.speedWu > 0);
});

test("home guidance retargets a living building", () => {
  const building = { id: "b1", x: 100, y: 50, hp: 100 };
  const state = {
    projectiles: [],
  };
  createProjectile(state, { x: 0, y: 50 }, { x: 100, y: 50 }, "player", {
    profileId: "fireball",
    speed: 1000,
    guidance: "home",
    impact: "spell_payload",
    payload: {
      intended: { type: "building", id: "b1" },
      onImpact: () => {},
    },
  });
  building.x = 140;
  tickProjectiles(state, 0.01, () => {}, {
    locateBuilding: (_s, id) => (id === "b1" && building.hp > 0 ? building : null),
  });
  assert.equal(state.projectiles[0].tx, 140);
});

test("tickProjectiles samples a trail capped at 5 points", () => {
  const state = { projectiles: [] };
  createProjectile(state, { x: 0, y: 0 }, { x: 1000, y: 0 }, "player", {
    profileId: "bolt",
    speed: 200,
    guidance: "point",
    impact: "unit_if_near",
    payload: { intended: { type: "unit", id: "none" }, stats: { damage: 1 } },
  });
  for (let i = 0; i < 12; i += 1) {
    tickProjectiles(state, 0.05, () => {}, {});
  }
  const p = state.projectiles[0];
  assert.ok(p, "projectile still in flight");
  assert.ok(Array.isArray(p.trail), "trail exists");
  assert.ok(p.trail.length <= 5, "trail capped at 5");
  assert.ok(p.trail.length >= 2, "trail accumulated samples");
});

test("tickProjectiles home guidance retargets toward a living unit", () => {
  const state = { projectiles: [], units: [] };
  const impacts = [];
  createProjectile(
    state,
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    "player",
    {
      profileId: "frost_orb",
      speed: 50,
      guidance: "home",
      payload: { intended: { type: "unit", id: "u1" } },
    },
  );
  tickProjectiles(
    state,
    0.05,
    (_s, p) => impacts.push({ x: p.tx, y: p.ty }),
    {
      locateUnit: () => ({ id: "u1", x: 40, y: 30, hp: 10 }),
    },
  );
  assert.equal(state.projectiles.length, 1);
  assert.ok(Math.abs(state.projectiles[0].tx - 40) < 1e-9);
  assert.ok(Math.abs(state.projectiles[0].ty - 30) < 1e-9);
  assert.equal(impacts.length, 0);
  assert.ok(COMBAT_RANGE_SCALE > 0);
});
