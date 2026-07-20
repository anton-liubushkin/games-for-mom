/**
 * One-shot extractor for CFDE war3map object/economy data.
 *
 * Reads an already-unpacked map directory (default: _ref/extract) and writes
 * data/cfde-map-extract.json with map size, misc overrides, and every unit
 * object’s bounty/cost/HP fields — all races, so we never re-parse the MPQ
 * just to add the next faction.
 *
 * Usage:
 *   node scripts/extract-cfde-map.mjs
 *   node scripts/extract-cfde-map.mjs --extract-dir=_ref/extract --out=data/cfde-map-extract.json
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function argValue(flag, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  return hit ? hit.slice(flag.length + 1) : fallback;
}

const extractDir = resolve(
  root,
  argValue("--extract-dir", "_ref/extract"),
);
const outPath = resolve(root, argValue("--out", "data/cfde-map-extract.json"));

const TILE_WU = 128;

function parseMisc(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (!m) continue;
    out[m[1]] = m[2];
  }
  return out;
}

function parseW3eSize(buf) {
  let off = 8; // magic + version
  off += 1; // main tileset
  off += 4; // custom flag
  const ng = buf.readInt32LE(off);
  off += 4 + 4 * ng;
  const nc = buf.readInt32LE(off);
  off += 4 + 4 * nc;
  const width = buf.readInt32LE(off);
  const height = buf.readInt32LE(off + 4);
  return { width, height, offset: off };
}

function readValue(buf, typ, off) {
  if (typ === 0) return [buf.readInt32LE(off), off + 4];
  if (typ === 1 || typ === 2) return [buf.readFloatLE(off), off + 4];
  if (typ === 3) {
    const end = buf.indexOf(0, off);
    return [buf.toString("utf8", off, end), end + 1];
  }
  throw new Error(`unknown mod type ${typ} at ${off}`);
}

function readMod(buf, off, { hasLevelAndData = false } = {}) {
  const id = buf.toString("latin1", off, off + 4);
  off += 4;
  const typ = buf.readInt32LE(off);
  off += 4;
  const mod = { id, type: typ, source: "object-data" };
  if (hasLevelAndData) {
    mod.level = buf.readInt32LE(off);
    mod.dataIndex = buf.readInt32LE(off + 4);
    off += 8;
  }
  const [val, next] = readValue(buf, typ, off);
  mod.value = val;
  off = next;
  off += 4; // end token
  return [mod, off];
}

function readTable(buf, off, options = {}) {
  const count = buf.readInt32LE(off);
  off += 4;
  const objs = [];
  for (let i = 0; i < count; i += 1) {
    const originalId = buf.toString("latin1", off, off + 4);
    off += 4;
    const modifiedRaw = buf.subarray(off, off + 4);
    off += 4;
    const modifiedId =
      modifiedRaw.equals(Buffer.alloc(4)) || modifiedRaw.equals(Buffer.from([0, 0, 0, 0]))
        ? null
        : modifiedRaw.toString("latin1").replace(/\0+$/, "") || null;
    const setsCount = buf.readInt32LE(off);
    off += 4;
    const mods = {};
    const modifications = [];
    for (let s = 0; s < setsCount; s += 1) {
      off += 4; // set flag
      const nmod = buf.readInt32LE(off);
      off += 4;
      for (let m = 0; m < nmod; m += 1) {
        const [mod, next] = readMod(buf, off, options);
        mods[mod.id] = mod.value;
        modifications.push(mod);
        off = next;
      }
    }
    objs.push({
      id: modifiedId || originalId,
      parentId: originalId,
      isCustom: Boolean(modifiedId),
      mods,
      modifications,
    });
  }
  return [objs, off];
}

/**
 * Reads Warcraft III ability object data (war3map.w3a).
 * Ability modifications carry level/data-index fields after the value;
 * preserving them avoids losing multi-level raw object values.
 */
export function parseAbilityObjectData(buf) {
  const version = buf.readInt32LE(0);
  let off = 4;
  const [original, afterOriginal] = readTable(buf, off, {
    hasLevelAndData: true,
  });
  off = afterOriginal;
  const [custom] = readTable(buf, off, { hasLevelAndData: true });
  return [...original, ...custom].map(({ mods, ...ability }) => ability);
}

function bountyFromMods(mods) {
  const base = mods.ubba;
  if (!Number.isFinite(Number(base))) return null;
  const dice = Number.isFinite(Number(mods.ubdi)) ? Number(mods.ubdi) : 1;
  const sides = Number.isFinite(Number(mods.ubs1))
    ? Number(mods.ubs1)
    : Number.isFinite(Number(mods.ubsi))
      ? Number(mods.ubsi)
      : 1;
  // WC3: dice 0 → no bounty regardless of base.
  const gold = dice <= 0 ? 0 : Number(base) + dice * ((sides + 1) / 2);
  return {
    base: Number(base),
    dice,
    sides,
    min: dice <= 0 ? 0 : Number(base) + dice * 1,
    max: dice <= 0 ? 0 : Number(base) + dice * sides,
    // Deterministic payout used by the browser port (CFDE uses 1d1 → fixed).
    gold,
  };
}

function loadWc3ParentBounty() {
  try {
    const raw = JSON.parse(
      readFileSync(join(root, "data/wc3-parent-bounty.json"), "utf8"),
    );
    const out = {};
    for (const [id, entry] of Object.entries(raw)) {
      if (id.startsWith("_")) continue;
      if (entry && Number.isFinite(Number(entry.gold))) out[id] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

/**
 * Custom units omit unmodified ubba/ubdi/ubsi; WC3 inherits from the parent
 * unit balance. Fill those gaps from in-map parents or vendored SLK defaults.
 */
function resolveInheritedBounty(obj, byId, wc3ParentBounty) {
  if (obj.bounty) return obj.bounty;
  let parentId = obj.parentId;
  const seen = new Set([obj.id]);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = byId[parentId];
    if (parent?.bounty) {
      return { ...parent.bounty, inheritedFrom: parentId };
    }
    const fromSlk = wc3ParentBounty[parentId];
    if (fromSlk) {
      const dice = Number(fromSlk.dice) || 0;
      const base = Number(fromSlk.base) || 0;
      const sides = Number(fromSlk.sides) || 0;
      return {
        base,
        dice,
        sides,
        min: dice <= 0 ? 0 : base + dice,
        max: dice <= 0 ? 0 : base + dice * sides,
        gold: Number(fromSlk.gold) || 0,
        inheritedFrom: parentId,
      };
    }
    parentId = parent?.parentId ?? null;
  }
  return null;
}

function raceGuess(id) {
  if (!id || id.length < 1) return "unknown";
  const c = id[0];
  if (c === "h") return "human";
  if (c === "o") return "orc";
  if (c === "u") return "undead";
  if (c === "e") return "night_elf";
  if (c === "n") return "neutral";
  return "custom";
}

function numField(mods, key) {
  return Number.isFinite(Number(mods[key])) ? Number(mods[key]) : null;
}

function strField(mods, key) {
  return typeof mods[key] === "string" ? mods[key] : null;
}

function firstFinite(...values) {
  for (const value of values) {
    if (Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

/**
 * Level-1 (or unleveled) numeric/string lookup from raw war3map.w3a mods.
 * Higher levels are ignored so audits stay deterministic for CFDE customs.
 */
function abilityModMap(ability) {
  const out = {};
  for (const mod of ability.modifications || []) {
    const level = mod.level;
    if (level != null && level !== 0 && level !== 1) continue;
    if (out[mod.id] !== undefined && level !== 1) continue;
    out[mod.id] = mod.value;
  }
  return out;
}

/**
 * Compact ability fields used when authoring shaped AoE (cones / lines / waves).
 * - aare → areaOfEffect (often corridor / wave width for AUcs-family)
 * - nca1 → cleaveDamageFraction (ACce Cleaving Attack)
 * - Ucs3 / Nbf3 → distance (travel / breath length)
 * - Ucs4 / Nbf4 → finalArea (tip width; map to lineWidth / endWidth in race JSON)
 * Angle fields are absent in WC3 cleave/breath object data — callers must keep
 * documented runtime defaults rather than invent halfAngle.
 */
export function summarizeAbility(ability) {
  const mods = abilityModMap(ability);
  const areaOfEffect = numField(mods, "aare");
  const cleaveDamageFraction = numField(mods, "nca1");
  const castRange = numField(mods, "aran");
  const missileSpeed = numField(mods, "amsp");
  const damage = firstFinite(mods.Ucs1, mods.Nbf1, mods.Ncs1);
  const maxDamage = firstFinite(mods.Ucs2, mods.Nbf2);
  const distance = firstFinite(mods.Ucs3, mods.Nbf3);
  const finalArea = firstFinite(mods.Ucs4, mods.Nbf4);
  return {
    id: ability.id,
    parentId: ability.parentId ?? null,
    name: strField(mods, "anam"),
    areaOfEffect,
    cleaveDamageFraction,
    castRange,
    missileSpeed,
    damage,
    maxDamage,
    distance,
    finalArea,
  };
}

/** True when the ability carries any shaped-AoE-relevant numeric field. */
export function hasShapedAbilityFields(summary) {
  return (
    summary.areaOfEffect != null ||
    summary.cleaveDamageFraction != null ||
    summary.distance != null ||
    summary.finalArea != null
  );
}

/**
 * Compact unit summary for audits. Weapon/combat fields (ua1*, udef/udty,
 * umvt, uarm, utub) were historically omitted — n01C Raised Tentacle and
 * similar summon audits need them without re-parsing war3map.w3u.
 */
export function summarizeObject(obj) {
  const { mods } = obj;
  const bounty = bountyFromMods(mods);
  return {
    id: obj.id,
    parentId: obj.parentId,
    isCustom: obj.isCustom,
    raceGuess: raceGuess(obj.id),
    name: strField(mods, "unam"),
    tooltip: strField(mods, "utip"),
    extendedTooltip: strField(mods, "utub"),
    goldCost: numField(mods, "ugol"),
    lumberCost: numField(mods, "ulum"),
    hp: numField(mods, "uhpm"),
    mana: numField(mods, "umpm"),
    moveSpeed: numField(mods, "umvs"),
    moveType: strField(mods, "umvt"),
    buildTime: numField(mods, "ubld"),
    armor: numField(mods, "udef"),
    armorType: strField(mods, "udty"),
    armorSound: strField(mods, "uarm"),
    acquisitionRange: numField(mods, "uacq"),
    attackBase: numField(mods, "ua1b"),
    attackDice: numField(mods, "ua1d"),
    attackSides: numField(mods, "ua1s"),
    attackCooldown: numField(mods, "ua1c"),
    attackRange: numField(mods, "ua1r"),
    attackType: strField(mods, "ua1t"),
    attackTargets: strField(mods, "ua1g"),
    // Missile (Bounce) weapon fields — Bouncing Attack / Glaive, etc.
    weaponType: strField(mods, "ua1w"),
    bounceRange: numField(mods, "ua1f"),
    damageLossFactor: numField(mods, "udl1"),
    maxBounceTargets: numField(mods, "utc1"),
    missileSpeed: numField(mods, "umis"),
    abilityIds:
      typeof mods.uabi === "string"
        ? mods.uabi.split(",").filter(Boolean)
        : [],
    bounty,
  };
}

export function extractCfdeMap({
  sourceDir = extractDir,
  outputPath = outPath,
} = {}) {
  const w3u = readFileSync(join(sourceDir, "war3map.w3u"));
  const w3a = readFileSync(join(sourceDir, "war3map.w3a"));
  const w3e = readFileSync(join(sourceDir, "war3map.w3e"));
  const miscText = readFileSync(join(sourceDir, "war3mapMisc.txt"), "utf8");

  const version = w3u.readInt32LE(0);
  let off = 4;
  const [original, off2] = readTable(w3u, off);
  off = off2;
  const [custom] = readTable(w3u, off);

  const objects = [...original, ...custom].map(summarizeObject);
  const byId = Object.fromEntries(objects.map((o) => [o.id, o]));
  const wc3ParentBounty = loadWc3ParentBounty();
  for (const obj of objects) {
    if (!obj.bounty) {
      obj.bounty = resolveInheritedBounty(obj, byId, wc3ParentBounty);
    }
  }
  const withBounty = objects.filter((o) => o.bounty);
  const abilities = parseAbilityObjectData(w3a);
  const abilitySummaries = abilities.map(summarizeAbility);
  const shapedAbilityFieldsById = Object.fromEntries(
    abilitySummaries
      .filter(hasShapedAbilityFields)
      .map((summary) => [summary.id, summary]),
  );
  const mapSize = parseW3eSize(w3e);
  const misc = parseMisc(miscText);

  const payload = {
    source: {
      map: "Castle Fight DE Beta 9.04",
      file: "5329_Castle_Fight_DE_beta9.04_w3p.w3x",
      extractedFrom: "war3map.w3u / war3map.w3a / war3map.w3e / war3mapMisc.txt",
      w3uVersion: version,
      w3aVersion: w3a.readInt32LE(0),
      note: "Raw object fields come from the map; scripted semantics require CFDE tooltip or Lua evidence.",
    },
    map: {
      fullTiles: [mapSize.width, mapSize.height],
      tileWorldUnits: TILE_WU,
      fullWu: [mapSize.width * TILE_WU, mapSize.height * TILE_WU],
      // Hive resource page lists playable area separately from full terrain.
      hivePlayableTiles: [100, 56],
      hivePlayableWu: [100 * TILE_WU, 56 * TILE_WU],
    },
    misc,
    counts: {
      originalObjects: original.length,
      customObjects: custom.length,
      totalObjects: objects.length,
      withBounty: withBounty.length,
      abilityObjects: abilities.length,
      shapedAbilityFields: Object.keys(shapedAbilityFieldsById).length,
    },
    objectsById: byId,
    abilitiesById: Object.fromEntries(abilities.map((ability) => [ability.id, ability])),
    // aare / nca1 / Ucs3–4 (and Nbf*) for shaped-AoE authoring without scanning mods.
    shapedAbilityFieldsById,
    // Convenience indexes for quick lookups while adding races.
    bountyById: Object.fromEntries(
      withBounty.map((o) => [
        o.id,
        { ...o.bounty, name: o.name, raceGuess: o.raceGuess },
      ]),
    ),
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`);
  return {
    outputPath,
    objectCount: objects.length,
    bountyCount: withBounty.length,
    abilityCount: abilities.length,
    mapSize,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = extractCfdeMap();
  console.log(
    `Wrote ${result.outputPath} (${result.objectCount} objects, ${result.bountyCount} with bounty, ${result.abilityCount} abilities, map ${result.mapSize.width}x${result.mapSize.height})`,
  );
}
