import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import {
  calculateAuraBonuses,
  createSkillRuntime,
  multiShotAbility,
  resolveIncomingDefense,
  resolveOnHitAbilities,
  splashAbility,
  cleaveAbility,
} from "../js/engine/skills.js";
import { configureLocale, abilityText } from "../js/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const extract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
const locale = JSON.parse(
  readFileSync(join(root, "data/locales/ru.json"), "utf8"),
);
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

const byId = (items, id) => items.find((item) => item.id === id);
const ability = (owner, id) => owner.abilities.find((item) => item.id === id);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    startGold: 5000,
    startLumber: 5000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state.unitsById[defId];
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
    target: overrides.target ?? null,
    pathPhase: "march",
    ...createSkillRuntime(definition),
    ...overrides,
  };
  state.units.push(unit);
  return unit;
}

function tickMany(state, count, dt = 0.1) {
  for (let i = 0; i < count; i += 1) tick(state, dt);
}

function trackHits(state, victim, count, dt = 0.1) {
  const hits = [];
  let lastHp = victim.hp;
  for (let i = 0; i < count; i += 1) {
    tick(state, dt);
    if (victim.hp < lastHp) {
      hits.push(lastHp - victim.hp);
      lastHp = victim.hp;
    }
  }
  return hits;
}

test("Human sourceIds match CFDE map extract objects", () => {
  for (const group of ["buildings", "upgrades", "units"]) {
    for (const entry of human[group]) {
      assert.ok(
        extract.objectsById[entry.sourceId],
        `${entry.id} sourceId ${entry.sourceId} missing from extract`,
      );
    }
  }
});

test("Human core costs/HP/armor match extract when extract provides values", () => {
  const checks = [
    ["barracks", "buildings", { goldCost: 100, lumberCost: 0, buildTime: 2 }],
    ["weapon_lab", "buildings", { hp: 1300, goldCost: 210 }],
    ["watch_tower", "buildings", { hp: 1500, goldCost: 150, lumberCost: 300, attackRange: 950 }],
    ["artillery", "buildings", { hp: 700, attackBase: 299, attackCooldown: 15 }],
    ["holy_altar", "upgrades", { hp: 1400, armor: 6, goldCost: 200, lumberCost: 500 }],
    ["tiny_watch_tower", "upgrades", { hp: 750, armor: 3, buildTime: 10, attackRange: 900 }],
    ["tiny_multishot_tower", "upgrades", { hp: 1000, armor: 4, goldCost: 100, lumberCost: 200 }],
    ["footman", "units", { hp: 250, armor: 4, attackBase: 24 }],
    ["defender", "units", { hp: 575, armor: 7, moveSpeed: 250 }],
    ["heavy_gunner", "units", { hp: 500, armor: 3, attackRange: 550, attackCooldown: 1.7 }],
    ["marksman", "units", { hp: 450, armor: 1, attackRange: 800, moveSpeed: 200 }],
    ["holy_warrior", "units", { hp: 1400, armor: 12, moveSpeed: 300 }],
    ["warlock", "units", { hp: 320, armor: 1, attackRange: 160, attackType: "chaos" }],
  ];

  for (const [id, group, fields] of checks) {
    const entry = byId(human[group], id);
    const obj = extract.objectsById[entry.sourceId];
    for (const [field, expected] of Object.entries(fields)) {
      const extractValue = obj[field];
      if (typeof expected === "number") {
        assert.ok(
          Math.abs(Number(extractValue) - expected) < 0.02,
          `${id} extract.${field}: ${extractValue} vs ${expected}`,
        );
      } else {
        assert.equal(extractValue, expected, `${id} extract.${field}`);
      }
      const ours =
        field === "goldCost"
          ? entry.gold
          : field === "lumberCost"
            ? entry.lumber
            : field === "attackBase"
              ? entry.damageBase ?? entry.tower?.damageBase
              : field === "attackCooldown"
                ? entry.attackCooldown ?? entry.tower?.attackCooldown
                : field === "attackRange"
                  ? entry.range ?? entry.tower?.range
                  : field === "attackType"
                    ? entry.attackType
                    : entry[field];
      if (typeof expected === "number") {
        assert.ok(
          Math.abs(Number(ours) - expected) < 0.02,
          `${id}.${field}: ours=${ours} extract=${expected}`,
        );
      } else {
        assert.equal(ours, expected, `${id}.${field}`);
      }
    }
  }
});

test("every Human ability has owner-specific rawDescription and RU translation", () => {
  configureLocale(locale);
  const owners = [...human.buildings, ...human.upgrades, ...human.units];
  for (const owner of owners) {
    for (const item of owner.abilities ?? []) {
      const raw = String(item.rawDescription || "").trim();
      assert.ok(raw.length > 0, `${owner.id}.${item.id} rawDescription`);
      assert.equal(
        typeof locale.abilityDescriptions[raw],
        "string",
        `${owner.id}.${item.id} abilityDescriptions`,
      );
      assert.ok(
        locale.abilityDescriptions[raw].trim().length > 0,
        `${owner.id}.${item.id} empty RU`,
      );
      const text = abilityText(item);
      assert.ok(locale.abilities[item.id]?.name, `${item.id} name`);
      assert.equal(text.name, locale.abilities[item.id].name);
      assert.equal(text.description, locale.abilityDescriptions[raw]);
      assert.match(text.description, /[А-Яа-яЁё]/);
    }
  }
});

test("Human combat ability ids bind to existing skill helpers", () => {
  const sniper = byId(human.units, "sniper");
  const gunner = byId(human.units, "heavy_gunner");
  const marksman = byId(human.units, "marksman");
  const crusader = byId(human.units, "crusader");
  const holy = byId(human.units, "holy_warrior");
  const tower = byId(human.upgrades, "tiny_multishot_tower");

  assert.ok(splashAbility(gunner, COMBAT_RANGE_SCALE));
  assert.ok(cleaveAbility(crusader));
  assert.ok(cleaveAbility(holy));
  assert.ok(multiShotAbility(tower));
  assert.equal(multiShotAbility(tower).id, "multishot");

  const crit = resolveOnHitAbilities(sniper, { isAir: false }, () => 0.0);
  assert.equal(crit.damageMultiplier, 1.5);

  const airCrit = resolveOnHitAbilities(marksman, { isAir: true }, () => 0.0);
  assert.equal(airCrit.damageMultiplier, 3);

  const airCritGround = resolveOnHitAbilities(
    marksman,
    { isAir: false },
    () => 0.0,
  );
  assert.equal(airCritGround.damageMultiplier, 1);

  const bash = resolveOnHitAbilities(crusader, { isAir: false }, () => 0.0);
  assert.equal(bash.stunDuration, 2);
  assert.equal(bash.bonusDamage, 25);

  const chain = resolveOnHitAbilities(
    byId(human.units, "gryphon_rider"),
    { isAir: false },
    () => 0.0,
  );
  assert.ok(chain.chainLightning);
  assert.equal(chain.chainLightning.maxTargets, 5);
  // A01B Iobu → A05X (ACcl) omits aare; bounceRange keeps vanilla ACcl 500.
  assert.equal(chain.chainLightning.bounceRange, 500);
});

test("Defender Evade and Defend resolve in the defense pipeline", () => {
  const defender = byId(human.units, "defender");
  const evade = resolveIncomingDefense(
    defender,
    { kind: "attack", isRanged: true, attackType: "pierce", directProjectile: true },
    () => 0.0,
  );
  assert.equal(evade.negated, true);

  const defendRanged = resolveIncomingDefense(
    defender,
    { kind: "attack", isRanged: true, attackType: "magic", directProjectile: false },
    () => 0.99,
  );
  assert.ok(defendRanged.damageMultiplier < 1);
  assert.ok(
    Math.abs(defendRanged.damageMultiplier - 0.4) < 1e-9,
    `ranged reduce 60% => 0.4, got ${defendRanged.damageMultiplier}`,
  );

  const reflect = resolveIncomingDefense(
    defender,
    { kind: "attack", isRanged: true, attackType: "pierce", directProjectile: true },
    () => 0.0,
  );
  // evade chance rolls first at 15%; with rng=0 it negates via evade.
  // Use rng that fails evade (0.2) but succeeds reflect (0.2 < 0.5).
  const reflectOnly = resolveIncomingDefense(
    defender,
    { kind: "attack", isRanged: true, attackType: "pierce", directProjectile: true },
    (() => {
      let n = 0;
      return () => {
        n += 1;
        return n === 1 ? 0.2 : 0.2; // evade fail (0.2>=0.15), reflect success
      };
    })(),
  );
  // First roll is evade (0.2 >= 0.15 → no evade), second is reflect (0.2 < 0.5).
  // Actually both use same rng stream sequentially - evade uses first call.
  assert.equal(reflectOnly.reflected, true);
  assert.equal(reflectOnly.negated, true);
});

test("Paladin Armor Aura and Holy Warrior Protection Aura apply armor bonuses", () => {
  const paladin = byId(human.units, "paladin");
  const holy = byId(human.units, "holy_warrior");
  const ally = { side: "player", x: 500, y: 500, hp: 100 };
  const sources = [
    { side: "player", x: 500, y: 500, hp: 100, def: paladin },
  ];
  const definitionFor = (u) => u.def ?? byId(human.units, "footman");
  // Fake source carrying paladin abilities
  sources[0] = {
    side: "player",
    x: 500,
    y: 500,
    hp: 100,
    abilities: paladin.abilities,
  };
  const withPaladin = calculateAuraBonuses(
    ally,
    [
      {
        side: "player",
        x: 510,
        y: 500,
        hp: 100,
        _def: paladin,
      },
    ],
    (u) => u._def ?? footmanDef(),
    COMBAT_RANGE_SCALE,
  );
  function footmanDef() {
    return byId(human.units, "footman");
  }
  assert.equal(withPaladin.armorBonus, 3);

  const withHoly = calculateAuraBonuses(
    ally,
    [
      {
        side: "player",
        x: 510,
        y: 500,
        hp: 100,
        _def: holy,
      },
    ],
    (u) => u._def ?? footmanDef(),
    COMBAT_RANGE_SCALE,
  );
  assert.equal(withHoly.armorBonus, 9);
});

test("Sniper Critical Strike multiplies landed attack damage in combat", () => {
  const state = fresh(() => 0.0); // always proc
  const y = state.map.laneYs[0];
  const sniper = addUnit(state, "sniper", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  sniper.target = { type: "unit", id: victim.id };

  const hits = trackHits(state, victim, 80);
  assert.ok(hits.length >= 1, "sniper must land a hit");

  const baseline = fresh(() => 0.99); // never proc
  const sniper2 = addUnit(baseline, "sniper", "player", 500, y, {
    attackTimer: 0,
  });
  const victim2 = addUnit(baseline, "footman", "ai", 520, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  sniper2.target = { type: "unit", id: victim2.id };
  const normalHits = trackHits(baseline, victim2, 80);
  assert.ok(normalHits.length >= 1);
  assert.ok(
    hits[0] > normalHits[0] * 1.2,
    `crit hit ${hits[0]} should exceed normal ${normalHits[0]}`,
  );
});

test("Heavy Gunner splash damages a nearby secondary target", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  // Keep gunner from moving and force melee-adjacent positioning within splash.
  state.unitsById.heavy_gunner = {
    ...state.unitsById.heavy_gunner,
    moveSpeed: 0,
  };
  const gunner = addUnit(state, "heavy_gunner", "player", 500, y, {
    attackTimer: 0,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  const splashVictim = addUnit(state, "footman", "ai", 525, y + 8, {
    id: "splash",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  gunner.target = { type: "unit", id: primary.id };

  tickMany(state, 40);

  assert.ok(primary.hp < primary.maxHp, "primary must take damage");
  assert.ok(
    splashVictim.hp < splashVictim.maxHp,
    "splash must damage a nearby secondary target",
  );
});

test("Crusader Cleaving Attack damages a frontal secondary enemy", () => {
  const state = fresh(() => 0.99);
  const y = state.map.laneYs[0];
  state.unitsById.crusader = { ...state.unitsById.crusader, moveSpeed: 0 };
  const crusader = addUnit(state, "crusader", "player", 500, y, {
    attackTimer: 0,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "p",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  const side = addUnit(state, "footman", "ai", 530, y + 10, {
    id: "s",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  crusader.target = { type: "unit", id: primary.id };

  tickMany(state, 20);

  assert.ok(primary.hp < primary.maxHp);
  assert.ok(side.hp < side.maxHp, "cleave must hit frontal secondary");
});

test("Gryphon Rider Chain Lightning damages bounce targets on proc", () => {
  const state = fresh(() => 0.0); // proc bash+chain
  const y = state.map.laneYs[0];
  state.unitsById.gryphon_rider = {
    ...state.unitsById.gryphon_rider,
    moveSpeed: 0,
  };
  const rider = addUnit(state, "gryphon_rider", "player", 500, y, {
    attackTimer: 0,
  });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "p",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  const bounce = addUnit(state, "footman", "ai", 530, y + 5, {
    id: "b",
    hp: 1_000_000,
    maxHp: 1_000_000,
  });
  rider.target = { type: "unit", id: primary.id };

  tickMany(state, 40);

  assert.ok(primary.hp < primary.maxHp);
  assert.ok(
    bounce.hp < bounce.maxHp,
    "chain lightning must bounce to a nearby enemy",
  );
});

test("Tiny Multishot Tower fires three projectiles at distinct targets", () => {
  const state = fresh();
  const placed = tryPlaceBuilding(
    state,
    "player",
    "tiny_watch_tower",
    { col: 2, row: 2 },
  );
  assert.equal(placed.ok, true, "place tiny watch tower");
  const building = state.player.buildings.find(
    (b) => b.defId === "tiny_watch_tower" || b.defId === "tiny_multishot_tower",
  );
  assert.ok(building);
  // Force upgrade definition with multishot
  building.defId = "tiny_multishot_tower";
  Object.assign(building, createSkillRuntime(state.player.buildingsById.tiny_multishot_tower));
  building.attackTimer = 0;
  building.hp = 1000;
  building.maxHp = 1000;

  const y = building.y;
  const targets = [
    addUnit(state, "footman", "ai", building.x + 40, y, {
      id: "t1",
      hp: 1_000_000,
      maxHp: 1_000_000,
    }),
    addUnit(state, "footman", "ai", building.x + 40, y + 12, {
      id: "t2",
      hp: 1_000_000,
      maxHp: 1_000_000,
    }),
    addUnit(state, "footman", "ai", building.x + 40, y - 12, {
      id: "t3",
      hp: 1_000_000,
      maxHp: 1_000_000,
    }),
    addUnit(state, "footman", "ai", building.x + 40, y + 24, {
      id: "t4",
      hp: 1_000_000,
      maxHp: 1_000_000,
    }),
  ];

  tickMany(state, 30);

  const hit = targets.filter((t) => t.hp < t.maxHp);
  assert.ok(hit.length >= 3, `multishot must hit at least 3, got ${hit.length}`);
});

test("Heroic Shrine Call to Arms can spawn an extra non-legendary unit", () => {
  const state = fresh(() => 0.0); // always proc 16% chance
  assert.ok(
    tryPlaceBuilding(state, "player", "heroic_shrine", { col: 1, row: 1 })
      ?.building,
  );
  const barracks = tryPlaceBuilding(state, "player", "barracks", {
    col: 2,
    row: 1,
  })?.building;
  assert.ok(barracks);
  barracks.spawnTimer = 0;
  const before = state.units.filter(
    (u) => u.side === "player" && u.defId === "footman",
  ).length;

  tick(state, 0.05);

  const after = state.units.filter(
    (u) => u.side === "player" && u.defId === "footman",
  ).length;
  assert.ok(
    after >= before + 2,
    `call to arms should double-spawn (before=${before}, after=${after})`,
  );
});

test("Warlock Chamber deals AoE spell damage and retreats", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const warlock = addUnit(state, "warlock", "player", 500, y, {
    attackTimer: 999,
  });
  const enemy = addUnit(state, "footman", "ai", 510, y, {
    hp: 1_000_000,
    maxHp: 1_000_000,
  });

  tickMany(state, 5);

  assert.ok(enemy.hp < enemy.maxHp, "chamber must damage nearby enemies");
  assert.ok(warlock.spellCds.chamber > 0, "chamber must enter cooldown");
  assert.ok(warlock.statuses?.chamber_retreat, "warlock must retreat");
});

test("effectiveUnitStats expose Marksman air-only and Heavy Gunner ground-only", () => {
  const state = fresh();
  const marksman = addUnit(state, "marksman", "player", 100, 100);
  const gunner = addUnit(state, "heavy_gunner", "player", 120, 100);
  const mStats = effectiveUnitStats(state, marksman);
  const gStats = effectiveUnitStats(state, gunner);
  assert.equal(mStats.canAttackAir, true);
  assert.equal(mStats.canAttackGround, false);
  assert.equal(gStats.canAttackAir, false);
  assert.equal(gStats.canAttackGround, true);
});
