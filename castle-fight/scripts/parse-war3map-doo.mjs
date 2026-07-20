/**
 * Parses Warcraft III doodad placement data (war3map.doo).
 * Supports format version 8 (Reforged) with skinId and item table fields.
 */

/** Minimum bytes for one doodad with zero item sets (v8). */
const MIN_DOODAD_BYTES = 54;

function ensureReadable(buf, off, size, label) {
  if (off < 0 || off + size > buf.length) {
    throw new Error(
      `war3map.doo truncated${label ? ` (${label})` : ""} at offset ${off}, need ${size} bytes`,
    );
  }
}

export function parseWar3mapDoo(buf) {
  ensureReadable(buf, 0, 4, "magic");
  if (buf.toString("ascii", 0, 4) !== "W3do") throw new Error("not W3do");
  ensureReadable(buf, 0, 16, "header");
  const version = buf.readInt32LE(4);
  const subVersion = buf.readInt32LE(8);
  const count = buf.readInt32LE(12);
  if (count < 0) throw new Error(`war3map.doo invalid doodad count ${count}`);
  if (count > 0 && buf.length < 16 + count * MIN_DOODAD_BYTES) {
    throw new Error(
      `war3map.doo truncated: ${count} doodads need at least ${16 + count * MIN_DOODAD_BYTES} bytes, got ${buf.length}`,
    );
  }

  let off = 16;
  const doodads = [];
  for (let i = 0; i < count; i += 1) {
    ensureReadable(buf, off, MIN_DOODAD_BYTES, `doodad ${i} header`);
    const typeId = buf.toString("latin1", off, off + 4);
    off += 4;
    const variation = buf.readInt32LE(off);
    off += 4;
    const x = buf.readFloatLE(off);
    off += 4;
    const y = buf.readFloatLE(off);
    off += 4;
    const z = buf.readFloatLE(off);
    off += 4;
    const angle = buf.readFloatLE(off);
    off += 4;
    const scaleX = buf.readFloatLE(off);
    off += 4;
    const scaleY = buf.readFloatLE(off);
    off += 4;
    const scaleZ = buf.readFloatLE(off);
    off += 4;
    off += 1; // flags
    off += 1; // life
    off += 4; // item table pointer
    ensureReadable(buf, off, 4, `doodad ${i} itemSets`);
    const itemSets = buf.readInt32LE(off);
    off += 4;
    if (itemSets > 0) {
      for (let s = 0; s < itemSets; s += 1) {
        ensureReadable(buf, off, 4, `doodad ${i} item set ${s} count`);
        const n = buf.readInt32LE(off);
        off += 4;
        if (n < 0) {
          throw new Error(`war3map.doo invalid item count ${n} on doodad ${i}`);
        }
        ensureReadable(buf, off, n * 8, `doodad ${i} item set ${s} payload`);
        off += n * 8;
      }
    }
    ensureReadable(buf, off, 8, `doodad ${i} skinId`);
    const skinId = buf.toString("latin1", off, off + 4);
    off += 4;
    off += 4; // creation number
    doodads.push({
      typeId,
      skinId: skinId.replace(/\0/g, "") || null,
      variation,
      x,
      y,
      z,
      angle,
      scaleX,
      scaleY,
      scaleZ,
    });
  }
  return { version, subVersion, doodads };
}
