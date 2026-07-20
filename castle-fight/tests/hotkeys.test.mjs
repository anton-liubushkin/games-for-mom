import test from "node:test";
import assert from "node:assert/strict";
import { hotkeyFromEvent } from "../js/hotkeys.js";

test("hotkeyFromEvent uses physical Key* codes across layouts", () => {
  assert.equal(hotkeyFromEvent({ code: "KeyQ", key: "q" }), "Q");
  assert.equal(hotkeyFromEvent({ code: "KeyQ", key: "й" }), "Q");
  assert.equal(hotkeyFromEvent({ code: "KeyW", key: "ц" }), "W");
  assert.equal(hotkeyFromEvent({ code: "KeyA", key: "ф" }), "A");
  assert.equal(hotkeyFromEvent({ code: "KeyY", key: "н" }), "Y");
});

test("hotkeyFromEvent keeps Escape and digit physical keys", () => {
  assert.equal(hotkeyFromEvent({ code: "Escape", key: "Escape" }), "Escape");
  assert.equal(hotkeyFromEvent({ code: "Digit1", key: "1" }), "1");
  assert.equal(hotkeyFromEvent({ code: "Digit1", key: "!" }), "1");
});
