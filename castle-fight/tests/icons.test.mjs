import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectRosterIcons,
  resolveIconUrl,
} from "../js/icons.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const castleDefense = JSON.parse(
  readFileSync(join(root, "data/castle-defense.json"), "utf8"),
);
const undead = JSON.parse(readFileSync(join(root, "data/undead.json"), "utf8"));

test("every building, upgrade, and unit has a local CFDE icon file", () => {
  const entries = [
    ...human.buildings.map((b) => ["building", b]),
    ...human.upgrades.map((b) => ["upgrade", b]),
    ...human.units.map((u) => ["unit", u]),
    ...Object.values(castleDefense.types).map((t) => ["defender", t]),
  ];
  for (const [kind, item] of entries) {
    assert.ok(item.icon, `${kind} ${item.id} missing icon`);
    const url = resolveIconUrl(item.icon);
    assert.ok(url.startsWith("assets/icons/"), `${item.id} icon not local: ${url}`);
    assert.ok(
      existsSync(join(root, url)),
      `${kind} ${item.id} file missing: ${url}`,
    );
  }
});

test("collectRosterIcons returns unique loadable paths", () => {
  const icons = collectRosterIcons(human, castleDefense);
  assert.ok(icons.length >= 20);
  assert.equal(
    icons.filter(Boolean).length,
    icons.length,
    "no empty icon paths",
  );
});

test("upgrade buildings and units keep distinct icons from their predecessors", () => {
  const buildings = [...human.buildings, ...human.upgrades];
  const byId = Object.fromEntries(buildings.map((b) => [b.id, b]));
  const unitsById = Object.fromEntries(human.units.map((u) => [u.id, u]));

  for (const b of buildings) {
    if (!b.predecessorId) continue;
    const prev = byId[b.predecessorId];
    assert.ok(prev, `${b.id} missing predecessor ${b.predecessorId}`);
    assert.notEqual(
      b.icon,
      prev.icon,
      `${b.id} reuses predecessor building icon ${b.icon}`,
    );
  }

  for (const u of human.units) {
    if (!u.upgradeFromId) continue;
    const prev = unitsById[u.upgradeFromId];
    assert.ok(prev, `${u.id} missing upgradeFrom ${u.upgradeFromId}`);
    assert.notEqual(
      u.icon,
      prev.icon,
      `${u.id} reuses predecessor unit icon ${u.icon}`,
    );
  }

  // Sibling upgrades from the same nest must also look different.
  assert.notEqual(
    byId.gunners_hall.icon,
    byId.marksmens_encampment.icon,
  );
  assert.notEqual(
    unitsById.heavy_gunner.icon,
    unitsById.marksman.icon,
  );
});

test("raised skeletons use their unit icons, not Dragon Cemetery", () => {
  const unitsById = Object.fromEntries(undead.units.map((unit) => [unit.id, unit]));
  const expectedIcons = {
    summon_skeleton_warrior: "assets/icons/btnskeletonwarrior.webp",
    summon_skeleton_archer: "assets/icons/btnskeletonarcher.webp",
    summon_greater_skeleton_warrior: "assets/icons/btnskeletonwarrior.webp",
    summon_greater_skeleton_archer: "assets/icons/btnskeletonarcher.webp",
    summon_greater_skeletal_mage: "assets/icons/btnskeletonmage.webp",
  };
  const dragonCemetery = undead.buildings.find(
    (building) => building.id === "h01S",
  );

  for (const [unitId, expectedIcon] of Object.entries(expectedIcons)) {
    const unit = unitsById[unitId];
    assert.ok(unit, `missing summoned unit ${unitId}`);
    assert.equal(unit.icon, expectedIcon, `${unit.name} has the wrong icon`);
    assert.notEqual(unit.icon, dragonCemetery.icon, `${unit.name} reuses Dragon Cemetery`);
    assert.ok(existsSync(join(root, unit.icon)), `${unit.name} icon file missing`);
  }
});
