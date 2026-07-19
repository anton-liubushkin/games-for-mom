import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { damageAfterArmor, canAttackTarget } from "../js/engine/combat.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const table = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));

test("pierce deals reduced damage to fortified", () => {
  const dmg = damageAfterArmor(100, "pierce", "fortified", table);
  assert.equal(dmg, 35);
});

test("siege deals bonus damage to fortified", () => {
  const dmg = damageAfterArmor(100, "siege", "fortified", table);
  assert.equal(dmg, 150);
});

test("ground without AA cannot attack air", () => {
  assert.equal(
    canAttackTarget(
      { canAttackAir: false, canAttackGround: true },
      { isAir: true },
    ),
    false,
  );
});

test("AA can attack air", () => {
  assert.equal(
    canAttackTarget(
      { canAttackAir: true, canAttackGround: true },
      { isAir: true },
    ),
    true,
  );
});
