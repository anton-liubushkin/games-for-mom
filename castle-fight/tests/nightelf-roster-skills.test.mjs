import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame, tick, tryPlaceBuilding } from "../js/engine/game.js";
import {
  blocksCertainSpells,
  createSkillRuntime,
  negativeSpellDurationFactor,
  resolveIncomingDefense,
  tickStatuses,
} from "../js/engine/skills.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nightelf = JSON.parse(readFileSync(join(root, "data/nightelf.json"), "utf8"));
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(
  readFileSync(join(root, "data/combat-table.json"), "utf8"),
);
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);

function fresh(rng = () => 0.99) {
  const state = createGame({
    human: nightelf,
    playerRace: nightelf,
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
  // Resolve from either race roster so nightelf units can sit on the AI
  // side (human aiRace) and still keep their authored abilities/stats.
  const definition =
    state[side].unitsById[defId] ??
    state.player.unitsById[defId] ??
    state.ai.unitsById[defId] ??
    state.unitsById?.[defId];
  assert.ok(definition, `missing unit definition ${defId}`);
  // Register cross-roster defs on the side's lookup so unitStats/tick see them.
  if (!state[side].unitsById[defId]) {
    state[side].unitsById[defId] = definition;
  }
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

// Ranged attacks (range > 120 CF-units) travel as projectiles rather than
// hitting instantly, so tests against ranged units need several ticks for
// the projectile to reach its target and resolve.
function tickMany(state, count, dt = 0.1) {
  for (let i = 0; i < count; i += 1) {
    tick(state, dt);
  }
}

function place(state, side, defId, col = 0, row = 0) {
  const result = tryPlaceBuilding(state, side, defId, { col, row });
  assert.equal(result.ok, true, `${defId} place: ${result.reason ?? ""}`);
  return result.building;
}

test("Amazon Multi Shot hits several nearby enemies in the same attack, not just the primary target", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const amazon = addUnit(state, "e004", "player", 500, y);
  const foes = [0, 1, 2].map((i) =>
    addUnit(state, "footman", "ai", 540 + i * 10, y, {
      id: `foe${i}`,
      hp: 100000,
      maxHp: 100000,
    }),
  );

  tickMany(state, 10);

  for (const foe of foes) {
    assert.ok(foe.hp < foe.maxHp, `${foe.id} should take Multi Shot damage`);
  }
});

test("Ranger Multi Shot is capped at 3 simultaneous targets", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e003", "player", 500, y);
  const foes = [0, 1, 2, 3].map((i) =>
    addUnit(state, "footman", "ai", 520 + i * 8, y, {
      id: `foe${i}`,
      hp: 100000,
      maxHp: 100000,
    }),
  );

  tickMany(state, 10);

  const hit = foes.filter((foe) => foe.hp < foe.maxHp);
  assert.equal(hit.length, 3, "Ranger's Multi Shot only lists 3 simultaneous targets");
});

test("Feedback burns up to the victim's mana and adds it as bonus damage on the same hit", () => {
  const withMana = fresh();
  const y1 = withMana.map.laneYs[0];
  addUnit(withMana, "n01Z", "player", 500, y1);
  const richVictim = addUnit(withMana, "footman", "ai", 520, y1, {
    id: "rich",
    hp: 100000,
    maxHp: 100000,
    mana: 100,
    maxMana: 100,
    statuses: { stun: 99 },
  });

  const noMana = fresh();
  const y2 = noMana.map.laneYs[0];
  addUnit(noMana, "n01Z", "player", 500, y2);
  const poorVictim = addUnit(noMana, "footman", "ai", 520, y2, {
    id: "poor",
    hp: 100000,
    maxHp: 100000,
    mana: 0,
    maxMana: 100,
  });

  tick(withMana, 0.05);
  tick(noMana, 0.05);

  assert.equal(richVictim.mana, 60, "Assassin's Feedback burns up to 40 mana per hit");
  const damageWithBurn = richVictim.maxHp - richVictim.hp;
  const damageWithoutBurn = poorVictim.maxHp - poorVictim.hp;
  assert.ok(
    damageWithBurn > damageWithoutBurn,
    `Feedback's burned-mana bonus damage should make the hit larger (${damageWithBurn} vs ${damageWithoutBurn})`,
  );
});

test("Backstab adds bonus damage to the Assassin's attack, then goes on cooldown", () => {
  const withBackstab = fresh();
  const y1 = withBackstab.map.laneYs[0];
  const readyAssassin = addUnit(withBackstab, "n01Z", "player", 500, y1, {
    mana: 50,
    maxMana: 50,
  });
  const victim1 = addUnit(withBackstab, "footman", "ai", 520, y1, {
    id: "victim1",
    hp: 100000,
    maxHp: 100000,
    mana: 0,
    maxMana: 0,
  });

  const withoutBackstab = fresh();
  const y2 = withoutBackstab.map.laneYs[0];
  const onCooldownAssassin = addUnit(withoutBackstab, "n01Z", "player", 500, y2, {
    mana: 50,
    maxMana: 50,
    spellCds: { backstab: 10 },
  });
  const victim2 = addUnit(withoutBackstab, "footman", "ai", 520, y2, {
    id: "victim2",
    hp: 100000,
    maxHp: 100000,
    mana: 0,
    maxMana: 0,
  });

  tick(withBackstab, 0.05);
  tick(withoutBackstab, 0.05);

  const damageWithBackstab = victim1.maxHp - victim1.hp;
  const damageWithoutBackstab = victim2.maxHp - victim2.hp;
  assert.ok(
    damageWithBackstab > damageWithoutBackstab,
    `Backstab's +150 bonus damage should make the opening hit bigger (${damageWithBackstab} vs ${damageWithoutBackstab})`,
  );
  assert.equal(
    readyAssassin.spellCds?.backstab,
    10,
    "Backstab must start its own 10s cooldown after triggering",
  );
  assert.ok(
    onCooldownAssassin.spellCds?.backstab > 0,
    "Backstab must stay on cooldown and not retrigger while it hasn't expired",
  );
});

test("Elune's Lantern tower also carries Feedback (regression: tooltip listed it but abilities[] was empty)", () => {
  const tower = nightelf.buildings.find((b) => b.id === "h073");
  const feedback = tower.abilities.find((a) => a.id === "feedback");
  assert.ok(feedback, "Elune's Lantern must carry the Feedback ability its own tooltip advertises");
  assert.equal(feedback.manaBurn, 35);
  assert.equal(feedback.manaBurnMultiplier, 1.75);
});

test("Elune's Lantern's tower attack actually procs Feedback (mana burn) against unit targets", () => {
  const state = fresh();
  state.ai.unitsById.footman = {
    ...state.ai.unitsById.footman,
    moveSpeed: 0,
  };
  const tower = place(state, "player", "h073");
  tower.attackTimer = 0;
  // Keep the victim close: a projectile's impact only lands within 18 units of
  // where it was aimed, so a distant, slow-flying shot can miss a unit that
  // wanders while it's in flight (see distant footmen approaching the tower).
  const victim = addUnit(
    state,
    "footman",
    "ai",
    tower.x + state.map.cellSize,
    tower.y,
    {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
    mana: 100,
    maxMana: 100,
    },
  );

  tickMany(state, 10);

  assert.equal(victim.mana, 65, "tower Feedback burns up to 35 mana per hit");
});

test("Corrosive Attack (Avenging Spirit) applies a temporary armor-reduction status on hit", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e00B", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  const corrosive = victim.statuses.corrosive_attack;
  assert.ok(corrosive, "victim must carry the corrosive_attack debuff after being hit");
  assert.equal(corrosive.armorBonus, -4);
  assert.ok(corrosive.remaining > 0 && corrosive.remaining <= 1.5);
});

test("Corrosive Attack scales to -7 armor for the Avatar of Vengeance upgrade", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e00A", "player", 500, y, { attackTimer: 0 });
  const victim = addUnit(state, "footman", "ai", 520, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  assert.equal(victim.statuses.corrosive_attack?.armorBonus, -7);
});

test("Heal on Kill restores a fraction of the attacker's max HP on a killing blow", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  const spirit = addUnit(state, "e00B", "player", 500, y, {
    hp: 300,
    maxHp: 425,
  });
  addUnit(state, "footman", "ai", 520, y, { id: "victim", hp: 1, maxHp: 1 });

  tick(state, 0.05);

  assert.equal(spirit.hp, Math.min(425, 300 + 425 * 0.14));
});

test("Revenge deals 350 chaos damage back to the killing unit, but the killer's building is untouched", () => {
  const killedByUnit = fresh();
  const y1 = killedByUnit.map.laneYs[0];
  const vengeance = addUnit(killedByUnit, "e00A", "player", 500, y1, { hp: 1 });
  const killer = addUnit(killedByUnit, "footman", "ai", 520, y1, {
    id: "killer",
    hp: 10000,
    maxHp: 10000,
  });

  tick(killedByUnit, 0.05);

  assert.ok(vengeance.hp <= 0, "Avatar of Vengeance must die from the killing hit");
  assert.ok(
    killer.hp < killer.maxHp,
    "the unit that landed the killing blow must take Revenge's retaliation damage",
  );
  assert.ok(
    killer.maxHp - killer.hp >= 300,
    `Revenge should deal roughly 350 chaos damage, got ${killer.maxHp - killer.hp}`,
  );

  const killedByBuilding = fresh();
  const guardTower = human.buildings.find((b) => b.id === "watch_tower");
  const tower = place(killedByBuilding, "ai", guardTower.id, 0, 0);
  tower.attackTimer = 0;
  addUnit(killedByBuilding, "e00A", "player", tower.x + 200, tower.y, { hp: 1 });

  tick(killedByBuilding, 0.05);

  assert.equal(
    tower.hp,
    tower.maxHp,
    "Revenge's tooltip is explicit that buildings take no retaliation damage",
  );
});

test("Bouncing Attack (Glaive Thrower) chains to additional enemies at reduced damage", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e002", "player", 500, y);
  // Space beyond unit hard-collision so separation does not reshuffle bounce order.
  const foes = [0, 1, 2, 3].map((i) =>
    addUnit(state, "footman", "ai", 540 + i * 64, y, {
      id: `foe${i}`,
      hp: 100000,
      maxHp: 100000,
    }),
  );

  tickMany(state, 10);
  for (let i = 0; i < 40 && state.projectiles?.length; i += 1) {
    tick(state, 0.05);
  }

  const damages = foes.map((foe) => foe.maxHp - foe.hp);
  assert.ok(damages.every((d) => d > 0), "Bouncing Attack must hit up to 4 enemies");
  for (let i = 1; i < damages.length; i += 1) {
    assert.ok(
      damages[i] < damages[i - 1],
      `each bounce should deal less damage than the previous one (${damages.join(", ")})`,
    );
  }
});

test("Entangle roots a ground unit and drains it with its listed 15 damage per second", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e007", "player", 500, y);
  const victim = addUnit(state, "footman", "ai", 540, y, {
    id: "victim",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  assert.ok(victim.statuses.stun > 0, "Entangle must root (stun) its target");
  const poison = victim.statuses.poison;
  assert.ok(poison, "Entangle must also carry its tooltip's 15 damage-per-second drain");
  assert.equal(poison.dps, 15);
  assert.ok(poison.remaining <= 4);
});

test("Mass Entangle (Sage Druid) hits up to 3 ground units for 35 damage per second", () => {
  const state = fresh();
  const y = state.map.laneYs[0];
  addUnit(state, "e00J", "player", 500, y);
  const foes = [0, 1, 2, 3].map((i) =>
    addUnit(state, "footman", "ai", 530 + i * 12, y, {
      id: `foe${i}`,
      hp: 100000,
      maxHp: 100000,
    }),
  );

  tick(state, 0.05);

  const entangled = foes.filter((f) => f.statuses.poison?.dps === 35);
  assert.equal(entangled.length, 3, "Mass Entangle caps at 3 simultaneous targets");
  for (const foe of entangled) {
    assert.ok(foe.statuses.stun > 0, `${foe.id} must be rooted`);
    assert.ok(
      foe.statuses.poison.remaining <= 5,
      `${foe.id} Mass Entangle drain lasts at most 5s`,
    );
  }
  assert.equal(foes[3].statuses.poison?.dps, undefined, "4th foe is outside the cap");
});

test("Resistance of the Wilderness permanently blesses a random ally with spell resistance and a flat damage-reduction chance", () => {
  const state = fresh();
  place(state, "player", "h07H", 0, 0);
  const ally = addUnit(state, "e001", "player", 480, state.map.laneYs[0], {
    id: "ally",
  });

  tick(state, 0.05);

  const buff = ally.statuses.wilderness_resist;
  assert.ok(buff, "Obelisk of Wilderness must bless a nearby ally");
  assert.equal(buff.spellDamageReduction, 0.5);
  assert.equal(buff.chance, 0.4);
  assert.equal(buff.flatReduction, 40);
  assert.ok(buff.remaining > 1000, "the buff must be permanent");
});

test("Moonshine Blessing arms on cast and triggers on the ally's next normal hit, not on a spell hit", () => {
  const state = fresh();
  const glade = place(state, "player", "h08P", 0, 0);
  glade.mana = glade.maxMana;
  const ally = addUnit(state, "e001", "player", glade.x + 40, glade.y, {
    id: "ally",
    hp: 50,
    maxHp: 300,
    mana: 0,
    maxMana: 100,
  });

  tick(state, 0.05);

  assert.ok(
    state.player.pendingMoonshineBlessing,
    "casting Moonshine Blessing must arm the side-wide trigger",
  );

  const beforeHp = ally.hp;
  addUnit(state, "footman", "ai", ally.x + 15, ally.y, { id: "attacker" });
  tick(state, 0.05);

  assert.ok(ally.hp > beforeHp, "ally should have been healed by the blessing burst");
  assert.equal(state.player.pendingMoonshineBlessing, null, "the trigger is consumed after firing once");
});

test("Starfall Obelisk deals persistent AoE spell damage around a random enemy, reduced vs buildings", () => {
  const ability = nightelf.buildings
    .find((b) => b.id === "h07I")
    .abilities.find((a) => a.id === "starfall");
  assert.ok(ability, "Starfall Obelisk must carry the Starfall ability");
  assert.equal(ability.dps, 50);
  assert.equal(ability.duration, 11);
  assert.equal(ability.buildingDamageFactor, 0.4);

  const state = fresh();
  const obelisk = place(state, "player", "h07I", 0, 0);
  obelisk.mana = obelisk.maxMana;
  const tower = place(state, "ai", "watch_tower", 0, 0);
  const foe = addUnit(state, "footman", "ai", tower.x, tower.y, {
    id: "foe",
    hp: 100000,
    maxHp: 100000,
  });

  tick(state, 0.05);

  assert.equal(state.hazards.length, 1, "Starfall must spawn a persistent hazard");
  assert.equal(state.hazards[0].dps, 50);
  assert.ok(state.hazards[0].remaining > 10 && state.hazards[0].remaining <= 11);
  assert.equal(state.hazards[0].buildingDamageFactor, 0.4);

  const hpAfterCast = foe.hp;
  const towerAfterCast = tower.hp;
  assert.ok(hpAfterCast < foe.maxHp, "Starfall must damage the anchor unit");
  assert.ok(towerAfterCast < tower.maxHp, "Starfall must damage nearby buildings at 40%");

  tickMany(state, 10, 0.1);
  assert.ok(foe.hp < hpAfterCast, "Starfall must keep ticking unit damage over time");
  assert.ok(tower.hp < towerAfterCast, "Starfall must keep ticking building damage");
  assert.ok(state.hazards[0]?.remaining < 11, "hazard duration must drain");
});

test("Legendary Spell Resistance cuts incoming spell damage to 30%", () => {
  const amazon = nightelf.units.find((unit) => unit.id === "e004");
  const resist = amazon.abilities.find((a) => a.id === "legendary_spell_resistance");
  assert.equal(resist.spellDamageReduction, 0.7);
  const defended = resolveIncomingDefense(amazon, { kind: "spell" }, () => 0.99);
  assert.ok(
    Math.abs(defended.damageMultiplier - 0.3) < 1e-9,
    `expected ~0.3 spell multiplier, got ${defended.damageMultiplier}`,
  );

  function mirrorNightelf() {
    const state = createGame({
      human: nightelf,
      playerRace: nightelf,
      aiRace: nightelf,
      combatTable,
      castleDefense,
      startGold: 100_000,
      startLumber: 100_000,
      castleHp: 5000,
      rng: () => 0.99,
    });
    state.player.castleDefenders = [];
    state.ai.castleDefenders = [];
    return state;
  }

  // Identical shell: only legendary_spell_resistance differs (same armor/HP).
  const bareAmazon = {
    ...amazon,
    abilities: amazon.abilities.filter((a) => a.id !== "legendary_spell_resistance"),
  };

  const resistState = mirrorNightelf();
  const obelisk = place(resistState, "ai", "h07I", 0, 0);
  obelisk.mana = obelisk.maxMana;
  const amazonLive = addUnit(resistState, "e004", "player", obelisk.x + 40, obelisk.y, {
    id: "amazon",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 99,
    inlineDefinition: amazon,
  });
  tick(resistState, 0.05);
  const amazonLost = amazonLive.maxHp - amazonLive.hp;

  const baseState = mirrorNightelf();
  const obelisk2 = place(baseState, "ai", "h07I", 0, 0);
  obelisk2.mana = obelisk2.maxMana;
  const bareLive = addUnit(baseState, "e004", "player", obelisk2.x + 40, obelisk2.y, {
    id: "bare",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 99,
    inlineDefinition: bareAmazon,
  });
  tick(baseState, 0.05);
  const bareLost = bareLive.maxHp - bareLive.hp;

  assert.ok(bareLost > 0, "baseline Starfall must deal spell damage");
  assert.ok(amazonLost > 0, "Amazon must still take some spell damage");
  assert.ok(
    amazonLost < bareLost * 0.45,
    `Amazon should take ~30% spell damage (${amazonLost} vs baseline ${bareLost})`,
  );
});

test("Spell Reduction halves negative-spell duration and blocks Hex", () => {
  const spirit = nightelf.units.find((unit) => unit.id === "e00B");
  assert.equal(negativeSpellDurationFactor(spirit), 0.5);
  assert.equal(blocksCertainSpells(spirit), true);

  const halved = tickStatuses({ stun: 4, poison: { remaining: 4, dps: 15 } }, 1, {
    negativeDurationTickMultiplier: 2,
  });
  assert.equal(halved.stun, 2);
  assert.equal(halved.poison.remaining, 2);

  // Runtime: negative stun decays twice as fast on Avenging Spirit.
  const reduced = fresh();
  const spiritUnit = addUnit(reduced, "e00B", "player", 500, reduced.map.laneYs[0], {
    id: "spirit",
    hp: 100000,
    maxHp: 100000,
    attackTimer: 99,
  });
  spiritUnit.statuses.stun = 4;
  // Engine clamps each tick to 0.05s — advance a full second via tickMany.
  tickMany(reduced, 20, 0.05);
  const stunAfterOneSecond = Number(spiritUnit.statuses.stun) || 0;
  assert.ok(
    stunAfterOneSecond <= 2.1,
    `Spell Reduction should burn ~2s of stun per 1s wall-clock (4 → ${stunAfterOneSecond})`,
  );
  assert.ok(
    stunAfterOneSecond >= 1.9,
    "Entangle-class roots must still land (not full CC immune)",
  );

  // Hex from City of Magic must fail against Spell Reduction.
  const elf = JSON.parse(readFileSync(join(root, "data/elf.json"), "utf8"));
  const hexState = createGame({
    human: nightelf,
    playerRace: elf,
    aiRace: nightelf,
    combatTable,
    castleDefense,
    startGold: 100_000,
    startLumber: 100_000,
    castleHp: 5000,
    rng: () => 0,
  });
  hexState.player.castleDefenders = [];
  hexState.ai.castleDefenders = [];
  const city = tryPlaceBuilding(hexState, "player", "h00Z", { col: 0, row: 0 });
  assert.equal(city.ok, true);
  city.building.mana = 999;
  city.building.spellCds = { hex: 0 };
  const victim = addUnit(hexState, "e00B", "ai", 800, hexState.map.laneYs[0], {
    id: "hex_target",
    hp: 100000,
    maxHp: 100000,
  });
  tickMany(hexState, 20);
  assert.equal(
    Number(victim.statuses?.stun) || 0,
    0,
    "Spell Reduction must block Hex",
  );
});

test("Nightelf roster inventory covers the known ability set", () => {
  const expected = new Set([
    "backstab",
    "bouncing_attack",
    "corrosive_attack",
    "entangle",
    "evade",
    "feedback",
    "flying",
    "ground_only",
    "heal",
    "heal_on_kill",
    "immune",
    "legendary_spell_resistance",
    "mass_entangle",
    "moonshine_blessing",
    "multi_shot",
    "resistance_of_the_wilderness",
    "revenge",
    "spell_reduction",
    "starfall",
  ]);
  const found = new Set();
  for (const entity of [...nightelf.units, ...nightelf.buildings]) {
    for (const ability of entity.abilities ?? []) found.add(ability.id);
  }
  assert.deepEqual([...found].sort(), [...expected].sort());
});
