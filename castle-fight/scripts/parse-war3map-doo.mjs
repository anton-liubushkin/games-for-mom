/**
 * Parses Warcraft III doodad placement data (war3map.doo).
 * Supports format version 8 (Reforged) with skinId and item table fields.
 */
export function parseWar3mapDoo(buf) {
  if (buf.toString("ascii", 0, 4) !== "W3do") throw new Error("not W3do");
  const version = buf.readInt32LE(4);
  const subVersion = buf.readInt32LE(8);
  const count = buf.readInt32LE(12);
  let off = 16;
  const doodads = [];
  for (let i = 0; i < count; i += 1) {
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
    const itemSets = buf.readInt32LE(off);
    off += 4;
    for (let s = 0; s < itemSets; s += 1) {
      const n = buf.readInt32LE(off);
      off += 4;
      off += n * 8;
    }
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
