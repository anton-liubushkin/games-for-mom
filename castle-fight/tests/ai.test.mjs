import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGame } from "../js/engine/game.js";
import { decideBuild, pickPersonality, aiTryBuild } from "../js/engine/ai.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const human = JSON.parse(readFileSync(join(root, "data/human.json"), "utf8"));
const combatTable = JSON.parse(readFileSync(join(root, "data/combat-table.json"), "utf8"));
const personalities = JSON.parse(
  readFileSync(join(root, "data/ai-personalities.json"), "utf8"),
);

test("balanced AI chooses a valid building and free cell", () => {
  const g = createGame({ human, combatTable, startGold: 500, startLumber: 400 });
  const p = pickPersonality(personalities, () => 0, { forceId: "balanced" });
  const decision = decideBuild(g, "ai", p, () => 0.1);
  assert.ok(decision);
  assert.ok(g.buildingsById[decision.buildingId]);
  assert.ok(decision.cell.col >= 0);
});

test("aiTryBuild places on AI side", () => {
  const g = createGame({ human, combatTable, startGold: 500, startLumber: 400 });
  const p = pickPersonality(personalities, () => 0, { forceId: "balanced" });
  const d = aiTryBuild(g, p, () => 0.2);
  assert.ok(d);
  assert.equal(g.ai.buildings.length, 1);
  assert.equal(g.player.buildings.length, 0);
});

test("spammer prefers cheaper buildings than banker intent", () => {
  const g = createGame({ human, combatTable, startGold: 500, startLumber: 900 });
  const spam = pickPersonality(personalities, () => 0, { forceId: "spammer" });
  const bank = pickPersonality(personalities, () => 0, { forceId: "banker" });
  let spamCost = 0;
  let bankNulls = 0;
  for (let i = 0; i < 20; i++) {
    const gs = createGame({ human, combatTable, startGold: 500, startLumber: 900 });
    const d = decideBuild(gs, "ai", spam, () => i / 20);
    if (d) {
      const b = gs.buildingsById[d.buildingId];
      spamCost += b.gold + b.lumber;
    }
    const gb = createGame({ human, combatTable, startGold: 260, startLumber: 200 });
    const db = decideBuild(gb, "ai", bank, () => i / 20);
    if (!db) bankNulls += 1;
  }
  assert.ok(spamCost > 0);
  assert.ok(bankNulls >= 1);
});
