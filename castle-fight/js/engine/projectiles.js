/**
 * Discrete missile ballistics (weapon AA + spell rockets).
 * Traveling corridor waves (Carrion / Tsunami) stay in game.js as travelingWaves.
 */

/**
 * Hit radius: intended unit must still be this close to the frozen aim point.
 *
 * AA uses point guidance (aim frozen at fire). With WC3-calibrated missile
 * speeds a pierce shot at 500–800 wu spends ~0.26–0.42s in flight — a 270
 * wu/s marcher drifts ~70–115 wu, so the old 18-wu window missed constantly.
 * One cell (128) covers that drift without turning every shot into a homing hit.
 */
export const PROJECTILE_HIT_RADIUS = 128;

/**
 * Missile speeds in CF/WC3 world-units per second (1:1 map space).
 *
 * Calibrated to vanilla WC3 ballistics (Rifleman pierce ≈ 1900, Mortar ≈ 900).
 * Older pre-geometry builds stored ~2.5×-inflated numbers and multiplied by the
 * retired COMBAT_RANGE_SCALE 0.4; after the CFDE 1:1 map those raw values made
 * AA shots finish in ~0.1s. CFDE extract `umis`/`missileSpeed` is mostly the
 * junk default 175 and is intentionally not used for AA.
 */
export const PROJECTILE_SPEED_WU = {
  siege: 900,
  magic: 1500,
  pierce: 1900,
  normal: 1500,
  lightning: 1800,
  frost_orb: 1300,
  spell_orb: 1500,
};

/**
 * Logical missile profiles. `speedWu` is CF world-units/sec (optionally × scale).
 * `guidance`: point (frozen aim) | home (track living intended) | pierce_beam (spell chain).
 * `impact`: unit_if_near | ground_blast | spell_payload
 */
export const MISSILE_PROFILES = {
  siege_rock: {
    speedWu: PROJECTILE_SPEED_WU.siege,
    radius: 8.5,
    life: 5,
    visual: "siege",
    kind: "siege",
    guidance: "point",
    impact: "ground_blast",
    // No invented splash: pre-1:1 this was 400×worldScale≈36 wu. With scale=1
    // it became a 400 wu blast for every siege shot lacking splashAbility
    // (Ballista, Dragon Turtle, Infernal*). Authored splash comes from data.
    defaultSplashWu: 0,
  },
  magic_orb: {
    speedWu: PROJECTILE_SPEED_WU.magic,
    radius: 5.5,
    life: 2.8,
    visual: "magic",
    kind: "magic",
    guidance: "point",
    impact: "unit_if_near",
  },
  arrow: {
    speedWu: PROJECTILE_SPEED_WU.pierce,
    radius: 4.5,
    life: 2.4,
    visual: "pierce",
    kind: "pierce",
    guidance: "point",
    impact: "unit_if_near",
  },
  bolt: {
    speedWu: PROJECTILE_SPEED_WU.normal,
    radius: 3.5,
    life: 1.4,
    visual: "normal",
    kind: "normal",
    guidance: "point",
    impact: "unit_if_near",
  },
  lightning: {
    speedWu: PROJECTILE_SPEED_WU.lightning,
    radius: 4,
    life: 2.5,
    visual: "lightning",
    kind: "lightning",
    guidance: "pierce_beam",
    impact: "spell_payload",
  },
  frost_orb: {
    speedWu: PROJECTILE_SPEED_WU.frost_orb,
    radius: 5,
    life: 2.8,
    visual: "frost_orb",
    kind: "frost_orb",
    guidance: "point",
    impact: "spell_payload",
  },
  spell_orb: {
    speedWu: PROJECTILE_SPEED_WU.spell_orb,
    radius: 5.5,
    life: 2.8,
    visual: "magic",
    kind: "spell_orb",
    guidance: "point",
    impact: "spell_payload",
  },
  fireball: {
    speedWu: PROJECTILE_SPEED_WU.magic,
    radius: 5.5,
    life: 2.8,
    visual: "fireball",
    kind: "fireball",
    guidance: "point",
    impact: "spell_payload",
  },
};

const ATTACK_TYPE_TO_PROFILE = {
  siege: "siege_rock",
  magic: "magic_orb",
  pierce: "arrow",
  normal: "bolt",
  chaos: "bolt",
  hero: "bolt",
  spells: "magic_orb",
};

let nextProjectileId = 1;

export function profileFromAttackType(attackType) {
  return ATTACK_TYPE_TO_PROFILE[attackType] ?? "bolt";
}

export function getMissileProfile(profileId) {
  return MISSILE_PROFILES[profileId] ?? MISSILE_PROFILES.bolt;
}

/**
 * Flight numbers for an attack-type shot (legacy adapter used by fireAttack).
 * @param {{ attackType?: string, splash?: number }} stats
 * @param {number} [scale] usually worldScale (1 on the CFDE geometry map)
 */
export function projectileProfile(stats, scale = 1) {
  const s = Math.max(0.05, Number(scale) || 1);
  const profileId = profileFromAttackType(stats?.attackType ?? "normal");
  const base = getMissileProfile(profileId);
  const splashDefault =
    base.impact === "ground_blast"
      ? (Number.isFinite(Number(stats?.splash))
          ? Number(stats.splash)
          : (Number(base.defaultSplashWu) || 0) * s)
      : 0;
  return {
    profileId,
    speed: base.speedWu * s,
    radius: base.radius,
    splash: splashDefault,
    life: base.life,
    kind: base.kind,
    visual: base.visual,
    guidance: base.guidance,
    impact: base.impact,
  };
}

/**
 * @param {object} state
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} toPos
 * @param {string} side
 * @param {object} [opts]
 */
export function createProjectile(state, from, toPos, side, opts = {}) {
  const profileId = opts.profileId ?? null;
  const profile = profileId ? getMissileProfile(profileId) : null;
  const dist = Math.hypot(toPos.x - from.x, toPos.y - from.y);
  const speed = opts.speed ?? (profile ? profile.speedWu : 420);
  const travelLife = speed > 0 ? dist / speed + 0.35 : 1.5;
  const life = Math.max(opts.life ?? profile?.life ?? 1.5, travelLife);
  const projectile = {
    id: opts.id ?? `p${nextProjectileId++}`,
    x: from.x,
    y: from.y,
    sx: from.x,
    sy: from.y,
    tx: toPos.x,
    ty: toPos.y,
    flightDist: dist,
    speed,
    side,
    life,
    kind: opts.kind ?? profile?.kind ?? null,
    visual: opts.visual ?? profile?.visual ?? opts.kind ?? null,
    radius: opts.radius ?? profile?.radius ?? 4.5,
    guidance: opts.guidance ?? profile?.guidance ?? "point",
    impact: opts.impact ?? profile?.impact ?? "unit_if_near",
    profileId: profileId ?? opts.profileId ?? null,
    payload: opts.payload ?? null,
    trail: [{ x: from.x, y: from.y }],
  };
  state.projectiles.push(projectile);
  return projectile;
}

/** @deprecated alias — fireAttack historically called spawnProjectile */
export const spawnProjectile = createProjectile;

/**
 * Advance missiles. `resolveImpact(state, p)` applies damage/FX.
 * After each move step, appends `{x,y}` to `p.trail` (capped at 5 points).
 * Optional `locateUnit(state, id)` enables home guidance for units;
 * optional `locateBuilding(state, id)` for building targets.
 */
export function tickProjectiles(state, dt, resolveImpact, { locateUnit, locateBuilding } = {}) {
  if (!state.projectiles?.length) return;
  const next = [];
  for (const p of state.projectiles) {
    if (p.guidance === "home" && p.payload?.intended) {
      const { type, id } = p.payload.intended;
      let live = null;
      if (type === "unit" && locateUnit) live = locateUnit(state, id);
      if (type === "building" && locateBuilding) live = locateBuilding(state, id);
      if (live && live.hp > 0) {
        p.tx = live.x;
        p.ty = live.y;
      }
    }
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const d = Math.hypot(dx, dy);
    const step = p.speed * dt;
    if (d <= step || d < 2) {
      resolveImpact?.(state, p);
      continue;
    }
    p.x += (dx / d) * step;
    p.y += (dy / d) * step;
    p.trail ??= [];
    p.trail.push({ x: p.x, y: p.y });
    if (p.trail.length > 5) p.trail.splice(0, p.trail.length - 5);
    p.life -= dt;
    if (p.life > 0) next.push(p);
  }
  state.projectiles = next;
}
