import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COMBAT_RANGE_SCALE,
  createGame,
  effectiveUnitStats,
  laneSlotOffset,
  tick,
  UNIT_SEPARATION_RADIUS,
} from "../js/engine/game.js";
import { laneYAt } from "../js/engine/map.js";
import { createSkillRuntime } from "../js/engine/skills.js";
import { damageAfterArmor } from "../js/engine/combat.js";
import * as renderModule from "../js/render.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh() {
  const state = createGame({
    human,
    combatTable,
    castleDefense,
    castleHp: 5000,
    rng: () => 0.99,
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

test("a dead unit creates one expiring corpse with its resurrection identity", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const dead = addUnit(state, "footman", "player", 500, y, {
    id: "fallen",
    hp: 0,
  });

  tick(state, 0.05);

  assert.equal(state.units.includes(dead), false);
  assert.deepEqual(state.corpses, [
    {
      id: "corpse_fallen",
      x: 500,
      y,
      side: "player",
      unitTypeId: "footman",
      legendary: false,
      life: 24.95,
    },
  ]);

  tick(state, 0.05);
  assert.equal(state.corpses.length, 1);

  for (let elapsed = 0.1; elapsed < 25; elapsed += 0.05) tick(state, 0.05);
  assert.equal(state.corpses.length, 0);
});

test("Crusader Blessing spends and cools down only with an eligible target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const crusader = addUnit(state, "crusader", "player", 500, y);

  tick(state, 0.05);
  assert.equal(crusader.mana, 200);
  assert.equal(crusader.spellCds.blessing, 0);

  const ally = addUnit(state, "footman", "player", 525, y, {
    hp: 100,
    maxHp: 250,
  });
  crusader.mana = 65;
  tick(state, 0.05);
  assert.ok(
    Math.abs(crusader.mana - (65 + (66 / (7 * 1.25)) * 0.05)) <
      1e-9,
  );
  assert.equal(crusader.spellCds.blessing, 0);

  crusader.mana = 200;
  crusader.spellCds.blessing = 1;
  tick(state, 0.05);
  assert.equal(crusader.mana, 200);
  assert.ok(Math.abs(crusader.spellCds.blessing - 0.95) < 1e-9);

  crusader.spellCds.blessing = 0;
  crusader.statuses.stun = 1;
  tick(state, 0.05);
  assert.equal(crusader.mana, 200);
  assert.equal(crusader.spellCds.blessing, 0);
  assert.deepEqual(ally.statuses, {});

  crusader.statuses = {};
  tick(state, 0.05);
  assert.equal(crusader.mana, 134);
  assert.equal(crusader.spellCds.blessing, 7);
  assert.equal(ally.statuses.blessing.armorBonus, 6);
  assert.equal(ally.statuses.blessing.healthRegenPerSecond, 16);
  assert.equal(ally.statuses.blessing.remaining, 10);
  assert.equal(effectiveUnitStats(state, ally).armor, 10);
  assert.ok(state.fx.some((fx) => fx.type === "buff"));

  const hpAfterCast = ally.hp;
  tick(state, 0.05);
  assert.ok(Math.abs(ally.hp - (hpAfterCast + 0.8)) < 1e-9);
  assert.ok(
    Math.abs(crusader.mana - (134 + (66 / (7 * 1.25)) * 0.05)) <
      1e-9,
  );
  assert.ok(Math.abs(crusader.spellCds.blessing - 6.95) < 1e-9);
});

test("marching Crusader (340) does not outrun trailing Marksmen (200) and keeps recasting Blessing", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  // No enemies at all on the field: both units have no attack target and
  // rely purely on the automatic march AI — this is exactly the scenario
  // (fast support caster, no combat holding the group together) where a
  // caster used to bless one ally, outrun the rest of the squad, and then
  // never find another valid target again despite full mana and CD.
  // Marksmen (200) are far slower than the Crusader (340) so, without
  // pacing, the gap blows past the ~160-unit Blessing cast range within
  // ~10s of marching — a decisive, non-borderline reproduction of the bug.
  // We only allow a 20s window (under three 7s cooldown cycles): without
  // pacing the caster still recovers a 3rd cast eventually once it stalls
  // at the enemy castle wall and the squad catches up, but that recovery
  // takes ~46s — far too slow to help during the march itself, and this
  // window catches that regression instead of masking it.
  const gap = UNIT_SEPARATION_RADIUS * 2 + 3;
  const crusader = addUnit(state, "crusader", "player", 500, y);
  const marksmen = [0, 1, 2].map((i) =>
    addUnit(state, "marksman", "player", 500 - i * gap, y, {
      id: `marksman_${i}`,
    }),
  );

  // Blessing's armor/regen buff only lasts 10s (CFDE map data adur=10 on the
  // underlying Inner Fire buff), so a tightly clustered escort may
  // legitimately get re-blessed on its nearest member once the prior cast
  // expires — count total casts via cooldown resets rather than requiring
  // three distinct recipients.
  let castCount = 0;
  let prevCooldown = crusader.spellCds.blessing;
  for (let t = 0; t < 20 && castCount < 3; t += 0.05) {
    tick(state, 0.05);
    if (crusader.spellCds.blessing > prevCooldown) castCount += 1;
    prevCooldown = crusader.spellCds.blessing;
  }

  assert.equal(
    castCount,
    3,
    "Blessing must keep firing across cooldown cycles instead of stopping after the first cast",
  );
  // The caster must have actually kept pace with (not sprinted away from) its squad.
  // Escort spans ~2 soft-body gaps behind the caster.
  const maxGap = Math.max(...marksmen.map((m) => Math.abs(crusader.x - m.x)));
  assert.ok(
    maxGap < gap * 3 + 20,
    `Crusader drifted ${maxGap}px away from its slowest ally`,
  );
});

test("a lone support caster with no allies nearby still marches at full speed", () => {
  const state = fresh();
  const x = 500;
  const unitId = "crusader_solo";
  const y =
    laneYAt(state.map, 0, x) +
    laneSlotOffset({ id: unitId }, state.map.laneHalf);
  const crusader = addUnit(state, "crusader", "player", x, y, { id: unitId });
  const startX = crusader.x;
  const expectedSpeed = effectiveUnitStats(state, crusader).moveSpeed;

  for (let i = 0; i < 20; i += 1) tick(state, 0.05);

  assert.ok(
    Math.abs(crusader.x - startX - expectedSpeed * 1) < 1,
    "an unescorted caster must not be slowed down",
  );
});

test("Blessing rejects out-of-range and equally blessed targets without spending", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const crusader = addUnit(state, "crusader", "player", 300, y);
  const ally = addUnit(state, "footman", "player", 750, y);

  tick(state, 0.05);
  assert.equal(crusader.mana, 200);
  assert.equal(crusader.spellCds.blessing, 0);

  ally.x = 400;
  ally.statuses.blessing = {
    remaining: 10,
    armorBonus: 6,
    healthRegenPerSecond: 16,
  };
  tick(state, 0.05);
  assert.equal(crusader.mana, 200);
  assert.equal(crusader.spellCds.blessing, 0);
});

test("Paladin Blessing grants permanent HP once and its timed bonuses expire", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const paladin = addUnit(state, "paladin", "player", 500, y);
  const ally = addUnit(state, "footman", "player", 525, y, {
    hp: 200,
    maxHp: 250,
  });

  tick(state, 0.05);
  assert.equal(paladin.mana, 234);
  assert.equal(ally.maxHp, 350);
  assert.equal(ally.hp, 300);
  assert.equal(ally.statuses.blessing.armorBonus, 9);
  assert.equal(ally.statuses.blessing.healthRegenPerSecond, 24);

  paladin.statuses.stun = 99;
  for (let elapsed = 0; elapsed < 30; elapsed += 0.05) tick(state, 0.05);
  assert.equal(Object.hasOwn(ally.statuses, "blessing"), false);
  assert.equal(effectiveUnitStats(state, ally).armor, 4);

  paladin.statuses = {};
  paladin.mana = 300;
  paladin.spellCds.blessing = 0;
  ally.x = paladin.x + 25;
  ally.y = paladin.y;
  tick(state, 0.05);
  assert.equal(ally.maxHp, 350);
  assert.equal(ally.statuses.blessing.armorBonus, 9);
});

test("Paladin Blessing permanent HP is global per recipient ability across casters", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const first = addUnit(state, "paladin", "player", 500, y, {
    id: "paladin_first",
  });
  const second = addUnit(state, "paladin", "player", 300, y, {
    id: "paladin_second",
    statuses: { stun: 99 },
  });
  const ally = addUnit(state, "footman", "player", 525, y, {
    hp: 200,
    maxHp: 250,
  });

  tick(state, 0.05);
  assert.equal(ally.maxHp, 350);
  assert.equal(ally.hp, 300);
  assert.equal(ally.statuses.blessing.sourceId, first.id);

  first.statuses.stun = 99;
  first.x = 300;
  second.statuses = {};
  second.x = 500;
  ally.x = 525;
  delete ally.statuses.blessing;
  second.mana = 300;
  second.spellCds.blessing = 0;

  tick(state, 0.05);

  assert.equal(second.mana, 234);
  assert.equal(second.spellCds.blessing, 7);
  assert.equal(ally.maxHp, 350);
  assert.equal(ally.hp, 300);
  assert.equal(ally.statuses.blessing.sourceId, second.id);
});

test("Paladin Resurrection consumes one allied non-legendary corpse", () => {
  const state = fresh();
  const x = state.map.width / 2;
  const y = state.map.laneYs[0];
  const paladin = addUnit(state, "paladin", "player", x, y);
  state.corpses.push({
    id: "corpse_footman",
    x: x + 30,
    y,
    side: "player",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(paladin.mana, 197);
  assert.equal(paladin.spellCds.resurrection, 40);
  assert.equal(paladin.spellCds.blessing, 0);
  assert.equal(state.corpses.length, 0);
  const revived = state.units.find(
    (unit) => unit !== paladin && unit.defId === "footman",
  );
  assert.ok(revived);
  assert.equal(revived.hp, 250);
  assert.equal(revived.maxHp, 250);
  assert.ok(
    Math.abs(revived.x - (x + 30)) < UNIT_SEPARATION_RADIUS * 2 + 4,
    "revived near corpse after one march tick",
  );
  assert.ok(state.fx.some((fx) => fx.type === "resurrection"));
});

test("Paladin prioritizes Resurrection over an equally valid Blessing", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const paladin = addUnit(state, "paladin", "player", 500, y);
  const ally = addUnit(state, "footman", "player", 525, y, {
    hp: 200,
    maxHp: 250,
  });
  state.corpses.push({
    id: "corpse_priority",
    x: 530,
    y,
    side: "player",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(paladin.mana, 197);
  assert.equal(paladin.spellCds.resurrection, 40);
  assert.equal(paladin.spellCds.blessing, 0);
  assert.equal(state.corpses.length, 0);
  assert.equal(ally.maxHp, 250);
  assert.equal(ally.hp, 200);
  assert.equal(Object.hasOwn(ally.statuses, "blessing"), false);
  assert.equal(state.fx.filter((fx) => fx.type === "resurrection").length, 1);
  assert.equal(state.fx.some((fx) => fx.type === "buff"), false);
});

test("Paladin never resurrects or spends mana on a legendary corpse", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const paladin = addUnit(state, "paladin", "player", 500, y);
  state.corpses.push({
    id: "corpse_crusader",
    x: 580,
    y,
    side: "player",
    unitTypeId: "crusader",
    legendary: true,
    life: 20,
  });

  tick(state, 0.05);

  assert.equal(paladin.mana, 300);
  assert.equal(paladin.spellCds.resurrection, 0);
  assert.equal(state.corpses.length, 1);
  assert.equal(
    state.units.some((unit) => unit !== paladin && unit.defId === "crusader"),
    false,
  );
});

test("Holy Warrior Prayer affects itself and nearby allies and resurrects at most three", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const warrior = addUnit(state, "holy_warrior", "player", 500, y, {
    hp: 1200,
    mana: 100,
  });
  const ally = addUnit(state, "footman", "player", 510, y, {
    hp: 100,
    maxHp: 250,
    mana: 0,
    maxMana: 100,
  });
  const farAlly = addUnit(state, "footman", "player", 800, y, {
    hp: 100,
    maxHp: 250,
  });
  state.corpses.push(
    ...[505, 510, 515, 520].map((x, index) => ({
      id: `corpse_${index}`,
      x,
      y,
      side: "player",
      unitTypeId: "footman",
      legendary: false,
      life: 20,
    })),
    {
      id: "corpse_legendary",
      x: 510,
      y,
      side: "player",
      unitTypeId: "crusader",
      legendary: true,
      life: 20,
    },
  );

  tick(state, 0.05);

  assert.equal(warrior.mana, 150);
  assert.equal(warrior.hp, 1250);
  assert.equal(warrior.spellCds.prayer, 20);
  assert.equal(warrior.statuses.prayer.damageBonus, 0.2);
  assert.equal(warrior.statuses.prayer.armorBonus, 3);
  assert.equal(warrior.statuses.prayer.remaining, 7);
  assert.equal(ally.hp, 150);
  assert.equal(ally.mana, 50);
  assert.equal(ally.statuses.prayer.damageBonus, 0.2);
  assert.ok(Math.abs(effectiveUnitStats(state, ally).damage - 28.8) < 1e-9);
  assert.equal(effectiveUnitStats(state, ally).armor, 16);
  assert.equal(farAlly.hp, 100);
  assert.equal(Object.hasOwn(farAlly.statuses, "prayer"), false);
  assert.equal(
    state.units.filter((unit) => unit.defId === "footman").length,
    5,
  );
  assert.equal(state.corpses.length, 2);
  assert.ok(state.corpses.some((corpse) => corpse.legendary));

  warrior.statuses.stun = 99;
  for (let elapsed = 0; elapsed < 7; elapsed += 0.05) tick(state, 0.05);
  assert.equal(Object.hasOwn(ally.statuses, "prayer"), false);
  assert.equal(effectiveUnitStats(state, ally).damage, 24);
});

test("Warlock Chamber uses spell mitigation then retreats for its cooldown", () => {
  const state = fresh();
  const x = state.map.width / 2;
  const y = state.map.laneYs[0];
  const warlock = addUnit(state, "warlock", "player", x, y);
  const defender = addUnit(state, "defender", "ai", x + 30, y, {
    hp: 1000,
    maxHp: 1000,
    statuses: { stun: 99 },
  });
  const startX = warlock.x;

  tick(state, 0.05);

  const expected =
    damageAfterArmor(
      270,
      "spells",
      state.unitsById.defender.armorType,
      combatTable,
      state.unitsById.defender.armor,
    ) * 0.5;
  assert.ok(Math.abs(1000 - defender.hp - expected) < 1e-9);
  assert.equal(warlock.mana, 65);
  assert.equal(warlock.spellCds.chamber, 12);
  assert.equal(warlock.statuses.chamber_retreat.remaining, 12);
  assert.ok(Number.isFinite(warlock.statuses.chamber_retreat.tx));
  assert.ok(warlock.x < startX);
  assert.equal(warlock.target, null);
  assert.ok(state.fx.some((fx) => fx.type === "cast"));

  const retreatX = warlock.x;
  tick(state, 0.05);
  assert.ok(warlock.x <= retreatX + 0.01);
  assert.equal(warlock.target, null);
});

test("Warlock Chamber damages every enemy inside its scaled AoE and FX uses that radius", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const warlock = addUnit(state, "warlock", "player", 500, y);
  // Chamber's authored 370 AoE is a diameter — halve before scaling.
  const aoe = (370 / 2) * COMBAT_RANGE_SCALE;
  const near = addUnit(state, "footman", "ai", 500 + aoe * 0.4, y, {
    hp: 2000,
    maxHp: 2000,
    statuses: { stun: 99 },
  });
  const edge = addUnit(state, "footman", "ai", 500 + aoe * 0.95, y, {
    hp: 2000,
    maxHp: 2000,
    statuses: { stun: 99 },
  });
  const outside = addUnit(state, "footman", "ai", 500 + aoe * 1.15, y, {
    hp: 2000,
    maxHp: 2000,
    statuses: { stun: 99 },
  });

  tick(state, 0.05);

  const expected = damageAfterArmor(
    270,
    "spells",
    state.unitsById.footman.armorType,
    combatTable,
    state.unitsById.footman.armor,
  );
  assert.ok(Math.abs(2000 - near.hp - expected) < 1e-9);
  assert.ok(Math.abs(2000 - edge.hp - expected) < 1e-9);
  assert.equal(outside.hp, 2000);

  const castFx = state.fx.find((fx) => fx.type === "cast");
  assert.ok(castFx);
  assert.ok(Math.abs(castFx.maxR - aoe) < 1e-9);

  // Expand FX toward the true AoE radius (not a tiny r=4 spark).
  for (let i = 0; i < 8; i += 1) tick(state, 0.05);
  const grown = state.fx.find((fx) => fx.type === "cast");
  assert.ok(grown, "cast FX should still be alive");
  assert.ok(
    grown.r > aoe * 0.5,
    `cast FX r=${grown.r} should approach ${aoe}`,
  );
});

test("Paladin spell cooldowns are independent", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const paladin = addUnit(state, "paladin", "player", 500, y);
  const ally = addUnit(state, "footman", "player", 525, y);
  state.corpses.push({
    id: "corpse_footman",
    x: 530,
    y,
    side: "player",
    unitTypeId: "footman",
    legendary: false,
    life: 20,
  });
  paladin.spellCds.resurrection = 5;

  tick(state, 0.05);

  assert.equal(paladin.mana, 234);
  assert.ok(Math.abs(paladin.spellCds.resurrection - 4.95) < 1e-9);
  assert.equal(paladin.spellCds.blessing, 7);
  assert.equal(ally.statuses.blessing.armorBonus, 9);
  assert.equal(state.corpses.length, 1);
});

test("cast, resurrection, and buff effects have a minimal canvas rendering", () => {
  assert.equal(typeof renderModule.drawFx, "function");
  const arcs = [];
  const ctx = {
    beginPath() {},
    arc(x, y, radius) {
      arcs.push({ x, y, radius });
    },
    stroke() {},
    fill() {},
    set fillStyle(value) {},
    set strokeStyle(value) {},
    set lineWidth(value) {},
  };

  for (const type of ["cast", "resurrection", "buff"]) {
    renderModule.drawFx(ctx, {
      type,
      x: 10,
      y: 20,
      r: 12,
      maxR: 24,
      life: 0.25,
      maxLife: 0.5,
      side: "player",
    });
  }

  assert.equal(arcs.length, 3);
});
