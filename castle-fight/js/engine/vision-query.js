/**
 * Late-bound FoW query so `game.js` can gate combat targeting without a
 * circular import with `fog.js` (fog already imports game helpers).
 */

/** @type {null | ((state: object, side: string, x: number, y: number) => boolean)} */
let query = null;

/**
 * @param {(state: object, side: string, x: number, y: number) => boolean} fn
 */
export function bindVisionQuery(fn) {
  query = typeof fn === "function" ? fn : null;
}

/**
 * True when `side` can see world point (x, y) under FoW rules.
 * Until fog.js binds the real implementation, returns true (legacy open map).
 *
 * @param {object} state
 * @param {"player"|"ai"} side
 * @param {number} x
 * @param {number} y
 */
export function sideCanSeePoint(state, side, x, y) {
  if (!query) return true;
  return query(state, side, x, y) === true;
}
