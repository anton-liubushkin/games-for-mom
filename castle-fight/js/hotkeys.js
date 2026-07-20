/**
 * Resolve a building hotkey from a keyboard event using the physical key
 * (`event.code`), so QWERTY bindings work on Cyrillic and other layouts.
 *
 * @param {{ code?: string, key?: string }} ev
 * @returns {string}
 */
export function hotkeyFromEvent(ev) {
  const code = String(ev?.code ?? "");
  if (code.startsWith("Key") && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith("Digit") && code.length === 6) {
    return code.slice(5);
  }
  if (code === "Escape") return "Escape";

  const key = String(ev?.key ?? "");
  if (key.length === 1) return key.toUpperCase();
  return key;
}
