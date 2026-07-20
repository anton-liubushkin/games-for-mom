import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("browser match setup and AI route randomness through state.rng", () => {
  const main = readFileSync(join(root, "js/main.js"), "utf8");
  const ai = readFileSync(join(root, "js/engine/ai.js"), "utf8");

  assert.doesNotMatch(main, /Math\.random/);
  assert.match(main, /createGame\(\{[^}]*rng/s);
  assert.match(main, /pickPersonality\(personalities,\s*state\.rng\)/);
  assert.match(main, /aiTryBuild\(state,\s*state\.personality\)/);
  assert.doesNotMatch(ai, /Math\.random/);
});
