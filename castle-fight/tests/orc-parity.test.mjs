import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  scaledAoeRadius,
  tick,
  tryPlaceBuilding,
} from "../js/engine/game.js";
import {
  createSkillRuntime,
  resolveIncomingDefense,
  splashAbility,
} from "../js/engine/skills.js";
import { abilityText, configureLocale } from "../js/i18n.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const orc = JSON.parse(readFileSync(join(root, "data/orc.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const extract = JSON.parse(
  readFileSync(join(root, "data/cfde-map-extract.json"), "utf8"),
);
const inventory = JSON.parse(
  readFileSync(join(root, "data/ability-inventory.json"), "utf8"),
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

const EXPECTED_ABILITIES = [
  "armor_aura",
  "berserk",
  "burning_ammo",
  "critical_strike",
  "ensnare",
  "flying",
  "global_endurance",
  "global_healing",
  "global_stasis",
  "ground_only",
  "immune",
  "legendary_spell_resistance",
  "mass_ensnare",
  "melee_damage_aura",
  "minor_poison_attack",
  "poison_area",
  "poisoned_arrows",
  "pulverize",
  "shaman_buff",
  "spell_resistance",
  "spell_steal",
  "splash_damage",
  "tribal_blessing",
  "troll_regeneration",
];

function fresh(rng = () => 0.1) {
  const state = createGame({
    human: orc,
    playerRace: orc,
    aiRace: human,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng,
  });
  state.player.castleDefenders = [];
  state.ai.castleDefenders = [];
  return state;
}

function addUnit(state, defId, side, x, y, overrides = {}) {
  const definition = state[side].unitsById[defId] ?? state.unitsById[defId];
  assert.ok(definition, `missing unit ${defId}`);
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
  state.unitIndex = null;
  state.effectiveStatsCache?.clear();
  return unit;
}

function place(state, side, defId, col = 0) {
  const result = tryPlaceBuilding(state, side, defId, { col, row: 0 });
  assert.equal(result.ok, true, `${defId} place`);
  return result.building;
}

test("Orc ability inventory covers every authored ability id", () => {
  const seen = new Set();
  for (const group of ["buildings", "upgrades", "units"]) {
    for (const entry of orc[group] ?? []) {
      for (const ab of entry.abilities ?? []) {
        seen.add(ab.id);
        assert.ok(
          inventory.abilityIds.includes(ab.id),
          `${ab.id} missing from ability-inventory.json`,
        );
      }
    }
  }
  assert.deepEqual([...seen].sort(), EXPECTED_ABILITIES.slice().sort());
});

test("Orc sourceIds and core stats match CFDE map extract", () => {
  for (const group of ["buildings", "upgrades", "units"]) {
    for (const entry of orc[group] ?? []) {
      const obj = extract.objectsById[entry.sourceId];
      assert.ok(obj, `${entry.id} sourceId ${entry.sourceId} missing`);

      if (obj.hp != null && entry.hp != null) {
        assert.equal(entry.hp, obj.hp, `${entry.id} hp`);
      }
      if (obj.armor != null && entry.armor != null) {
        assert.equal(entry.armor, obj.armor, `${entry.id} armor`);
      }
      if (obj.goldCost != null && entry.gold != null) {
        assert.equal(entry.gold, obj.goldCost, `${entry.id} gold`);
      }
      if (obj.lumberCost != null && entry.lumber != null) {
        assert.equal(entry.lumber, obj.lumberCost, `${entry.id} lumber`);
      }
      if (group === "units" && obj.attackBase != null) {
        assert.equal(
          entry.damageBase,
          obj.attackBase,
          `${entry.id} damageBase`,
        );
      }
      if (group === "units" && obj.attackCooldown != null) {
        assert.ok(
          Math.abs(entry.attackCooldown - obj.attackCooldown) < 0.02,
          `${entry.id} attackCooldown`,
        );
      }
      if (group === "units" && obj.attackRange != null) {
        assert.equal(entry.range, obj.attackRange, `${entry.id} range`);
      }
    }
  }
});

test("Orc RU abilityDescriptions cover every rawDescription", () => {
  configureLocale(locale);
  const missing = [];
  for (const group of ["buildings", "upgrades", "units"]) {
    for (const entry of orc[group] ?? []) {
      for (const ab of entry.abilities ?? []) {
        const raw = String(ab.rawDescription || "").trim();
        if (!raw) continue;
        const text = abilityText(ab);
        if (!text.description) missing.push(`${entry.id}/${ab.id}`);
        assert.ok(locale.abilities[ab.id]?.name, `missing RU name ${ab.id}`);
      }
    }
  }
  assert.equal(missing.length, 0, `RU gaps: ${missing.join(", ")}`);
});

test("Serpent Rock Poison Area applies armor shred, slow, and DoT (not instant burst)", () => {
  const poison = ability(byId(orc.buildings, "h02N"), "poison_area");
  assert.equal(poison.dps, 30);
  assert.equal(poison.duration, 5);
  assert.equal(poison.armorReduction, 5);
  assert.equal(poison.slowAmount, 0.2);
  assert.equal(poison.attackSpeedBonus, 0.2);
  assert.equal(poison.radius, 300);

  const state = fresh();
  const rock = place(state, "player", "h02N");
  rock.spellCds.poison_area = 0;
  const victim = addUnit(state, "footman", "ai", rock.x + 40, rock.y, {
    id: "ground",
    hp: 100_000,
    maxHp: 100_000,
  });
  const flyer = addUnit(state, "gryphon_rider", "ai", rock.x + 50, rock.y, {
    id: "air",
    hp: 100_000,
    maxHp: 100_000,
  });

  for (let i = 0; i < 40 && !victim.statuses?.poison; i += 1) {
    tick(state, 0.05);
  }

  assert.ok(victim.statuses?.poison, "ground unit must be poisoned");
  assert.equal(victim.statuses.poison.dps, 30);
  assert.equal(victim.statuses.poison.remaining, 5);
  assert.equal(victim.statuses.poison.armorBonus, -5);
  assert.equal(victim.statuses.slow.moveSpeedFactor, 0.8);
  assert.equal(victim.statuses.slow.attackSpeedFactor, 0.8);
  assert.equal(
    flyer.statuses?.poison,
    undefined,
    "Poison Area is ground-only",
  );

  const hpAfterCast = victim.hp;
  assert.ok(
    hpAfterCast > 99_900,
    `cast must not dump full DoT instantly, hp=${hpAfterCast}`,
  );
  // tick() clamps dt to 0.05 — accumulate ~1s of DoT.
  for (let i = 0; i < 20; i += 1) tick(state, 0.05);
  assert.ok(
    victim.hp < hpAfterCast - 20,
    `expected ~30 dps over 1s, hp ${hpAfterCast} -> ${victim.hp}`,
  );

  const stats = effectiveUnitStats(state, victim);
  assert.ok(stats.armor < 4, "armor shred must lower effective armor");
});

test("Axemaster Pulverize procs flat AoE around the primary target", () => {
  const pulverize = ability(byId(orc.units, "o005"), "pulverize");
  assert.equal(pulverize.chance, 0.35);
  assert.equal(pulverize.radius, 200);
  assert.equal(pulverize.aoeDamage, 130);

  const state = fresh(() => 0);
  const y = state.map.laneYs[0];
  const axe = addUnit(state, "o005", "player", 500, y, { attackTimer: 0 });
  const primary = addUnit(state, "footman", "ai", 520, y, {
    id: "primary",
    hp: 10_000,
    maxHp: 10_000,
  });
  // scaledAoeRadius(200) = 40px from primary
  const splashVictim = addUnit(state, "footman", "ai", 545, y, {
    id: "splash",
    hp: 10_000,
    maxHp: 10_000,
  });
  primary.target = { type: "unit", id: axe.id };

  tick(state, 0.05);

  const loss = splashVictim.maxHp - splashVictim.hp;
  assert.ok(loss > 0, "nearby enemy should take pulverize damage");
  assert.ok(
    Math.abs(loss - 130) < 1 || loss > 50,
    `expected pulverize splash near 130, got ${loss}`,
  );
});

test("Defensive Kodo Rider Armor Aura grants +4 armor to nearby allies", () => {
  const aura = ability(byId(orc.units, "o006"), "armor_aura");
  assert.equal(aura.radius, 900);
  assert.equal(aura.armorBonus, 4);

  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "o006", "player", 500, y);
  const ally = addUnit(state, "o002", "player", 520, y);
  const baseArmor = state.player.unitsById.o002.armor;
  const stats = effectiveUnitStats(state, ally);
  assert.equal(stats.armor, baseArmor + 4);
});

test("Spellbreaker / Forest Troll spell resistance reduces spell damage", () => {
  const breaker = byId(orc.units, "o00B");
  const trapper = byId(orc.units, "n02G");
  assert.equal(
    ability(breaker, "spell_resistance").spellDamageReduction,
    0.8,
  );
  assert.equal(
    ability(trapper, "legendary_spell_resistance").spellDamageReduction,
    0.7,
  );

  const br = resolveIncomingDefense(breaker, { kind: "spell" }, () => 0.99);
  const tr = resolveIncomingDefense(trapper, { kind: "spell" }, () => 0.99);
  assert.ok(Math.abs(br.damageMultiplier - 0.2) < 1e-9);
  assert.ok(Math.abs(tr.damageMultiplier - 0.3) < 1e-9);
});

test("Catapult splash_damage uses diameter AoE scale (raw/2)*0.4", () => {
  const catapult = byId(orc.units, "o001");
  const splash = ability(catapult, "splash_damage");
  assert.equal(splash.radius, 160);

  const zones = splashAbility(catapult, COMBAT_RANGE_SCALE);
  assert.ok(zones);
  assert.equal(zones.radius, scaledAoeRadius(160));
  assert.equal(zones.radius, (160 / 2) * COMBAT_RANGE_SCALE);
});
