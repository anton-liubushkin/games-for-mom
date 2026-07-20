import assert from "node:assert/strict";
import test from "node:test";
import { drawFx, drawProjectile, drawProjectileTrail } from "../js/render.js";

function describeStyle(value) {
  if (typeof value === "string") return value;
  if (value && Array.isArray(value._stops)) {
    return `gradient(${value._stops.join(",")})`;
  }
  return String(value);
}

function createRecordingContext() {
  const calls = [];
  const styles = [];
  return {
    calls,
    styles,
    beginPath() {
      calls.push("beginPath");
    },
    moveTo() {
      calls.push("moveTo");
    },
    lineTo() {
      calls.push("lineTo");
    },
    arc() {
      calls.push("arc");
    },
    ellipse() {
      calls.push("ellipse");
    },
    closePath() {
      calls.push("closePath");
    },
    fill() {
      calls.push("fill");
    },
    stroke() {
      calls.push("stroke");
    },
    save() {
      calls.push("save");
    },
    restore() {
      calls.push("restore");
    },
    translate() {
      calls.push("translate");
    },
    scale() {
      calls.push("scale");
    },
    createRadialGradient() {
      const stops = [];
      return {
        addColorStop(_offset, color) {
          stops.push(color);
        },
        get _stops() {
          return stops;
        },
      };
    },
    set fillStyle(value) {
      styles.push(describeStyle(value));
    },
    set strokeStyle(value) {
      styles.push(describeStyle(value));
    },
    set lineWidth(_value) {},
  };
}

function baseImpactFx(overrides) {
  return {
    type: "impact",
    x: 150,
    y: 100,
    visual: "fireball",
    side: "player",
    r: 12,
    life: 0.22,
    maxLife: 0.22,
    ...overrides,
  };
}

function baseProjectile(overrides) {
  return {
    x: 100,
    y: 100,
    tx: 180,
    ty: 100,
    side: "player",
    radius: 5.5,
    trail: [
      { x: 60, y: 100 },
      { x: 80, y: 100 },
      { x: 100, y: 100 },
    ],
    ...overrides,
  };
}

test("magic projectile uses a violet-blue palette, distinct from fireball", () => {
  const magicCtx = createRecordingContext();
  drawProjectile(magicCtx, baseProjectile({ visual: "magic" }));

  const fireballCtx = createRecordingContext();
  drawProjectile(fireballCtx, baseProjectile({ visual: "fireball" }));

  const magicStyles = magicCtx.styles.join(" | ").toLowerCase();
  const fireballStyles = fireballCtx.styles.join(" | ").toLowerCase();

  // Restrained WC3-like magic must read as violet-blue, never orange fire.
  assert.ok(
    magicStyles.includes("7a5cff") || magicStyles.includes("c8b6ff"),
    "magic orb should use the violet-blue anchors",
  );
  assert.ok(
    !magicStyles.includes("ff5a2e") && !magicStyles.includes("e23b2e"),
    "magic orb must not reuse the fireball's orange core colors",
  );
  assert.ok(
    fireballStyles.includes("ff5a2e") || fireballStyles.includes("e23b2e"),
    "fireball should keep its existing fire palette",
  );
  assert.notEqual(magicStyles, fireballStyles);
});

test("drawProjectileTrail colors differ across projectile families", () => {
  const magicCtx = createRecordingContext();
  drawProjectileTrail(magicCtx, baseProjectile({ visual: "magic" }));

  const frostCtx = createRecordingContext();
  drawProjectileTrail(frostCtx, baseProjectile({ visual: "frost_orb" }));

  const siegeCtx = createRecordingContext();
  drawProjectileTrail(siegeCtx, baseProjectile({ visual: "siege" }));

  assert.ok(magicCtx.styles.length > 0, "magic trail should paint strokes");
  assert.ok(frostCtx.styles.length > 0, "frost trail should paint strokes");
  assert.ok(siegeCtx.styles.length > 0, "siege trail should paint strokes");

  assert.notEqual(magicCtx.styles.join(""), frostCtx.styles.join(""));
  assert.notEqual(frostCtx.styles.join(""), siegeCtx.styles.join(""));
});

test("drawProjectileTrail applies a slight side-warmth bias", () => {
  const playerCtx = createRecordingContext();
  drawProjectileTrail(playerCtx, baseProjectile({ visual: "magic", side: "player" }));

  const aiCtx = createRecordingContext();
  drawProjectileTrail(aiCtx, baseProjectile({ visual: "magic", side: "ai" }));

  assert.notEqual(
    playerCtx.styles.join(""),
    aiCtx.styles.join(""),
    "same family should still read differently per side",
  );
});

test("drawProjectileTrail is a no-op below two trail samples", () => {
  const ctx = createRecordingContext();
  drawProjectileTrail(ctx, baseProjectile({ visual: "magic", trail: [{ x: 1, y: 1 }] }));
  assert.equal(ctx.calls.length, 0);
});

test("drawProjectile paints the trail before the projectile body", () => {
  const ctx = createRecordingContext();
  drawProjectile(ctx, baseProjectile({ visual: "magic" }));

  const firstLineTo = ctx.calls.indexOf("lineTo");
  const firstArc = ctx.calls.indexOf("arc");
  assert.ok(firstLineTo >= 0, "trail should draw line segments");
  assert.ok(firstArc >= 0, "body should draw an arc");
  assert.ok(
    firstLineTo < firstArc,
    "trail must be painted before the projectile body",
  );
});

test("rock projectile uses an irregular silhouette, not a perfect circle disc", () => {
  const ctx = createRecordingContext();
  drawProjectile(ctx, baseProjectile({ visual: "siege", radius: 8.5, trail: [] }));
  // An irregular polygon body relies on lineTo segments rather than a single arc sweep.
  assert.ok(ctx.calls.includes("lineTo"), "rock body should be a polygon outline");
  assert.ok(ctx.calls.includes("ellipse"), "rock should cast a soft elliptical shadow");
});

test("kind-only mage trail uses magic palette, not normal bolt tint", () => {
  const magicCtx = createRecordingContext();
  drawProjectileTrail(magicCtx, baseProjectile({ visual: "magic" }));

  const mageCtx = createRecordingContext();
  drawProjectileTrail(mageCtx, baseProjectile({ kind: "mage", visual: undefined }));

  const normalCtx = createRecordingContext();
  drawProjectileTrail(normalCtx, baseProjectile({ kind: "normal", visual: undefined }));

  assert.equal(
    mageCtx.styles.join(""),
    magicCtx.styles.join(""),
    "mage kind should normalize to magic trail colors",
  );
  assert.notEqual(
    mageCtx.styles.join(""),
    normalCtx.styles.join(""),
    "mage trail must not reuse the normal bolt tint",
  );
});

test("kind-only archer uses pierce arrow body, not a generic bolt", () => {
  const archerCtx = createRecordingContext();
  drawProjectile(archerCtx, baseProjectile({ kind: "archer", visual: undefined, trail: [] }));

  const pierceCtx = createRecordingContext();
  drawProjectile(pierceCtx, baseProjectile({ visual: "pierce", trail: [] }));

  const boltCtx = createRecordingContext();
  drawProjectile(boltCtx, baseProjectile({ kind: "normal", visual: undefined, trail: [] }));

  assert.equal(
    archerCtx.calls.join(""),
    pierceCtx.calls.join(""),
    "archer kind should route through the pierce arrow path",
  );
  assert.notEqual(
    archerCtx.calls.join(""),
    boltCtx.calls.join(""),
    "archer must not fall back to the generic bolt renderer",
  );
});

test("drawFx paints an impact ring with radial spokes", () => {
  const ctx = createRecordingContext();
  drawFx(ctx, baseImpactFx());

  assert.ok(ctx.calls.includes("arc"), "impact should draw a ring via arc");
  const lineToCount = ctx.calls.filter((call) => call === "lineTo").length;
  assert.ok(
    lineToCount >= 4,
    "impact should draw at least 4 radial spokes as line segments",
  );
});

test("drawFx impact ring is colored by projectile family", () => {
  const fireballCtx = createRecordingContext();
  drawFx(fireballCtx, baseImpactFx({ visual: "fireball" }));

  const frostCtx = createRecordingContext();
  drawFx(frostCtx, baseImpactFx({ visual: "frost_orb" }));

  assert.notEqual(
    fireballCtx.styles.join(""),
    frostCtx.styles.join(""),
    "impact colors should differ across projectile families",
  );
});

test("drawFx impact fades out as life approaches zero", () => {
  const freshCtx = createRecordingContext();
  drawFx(freshCtx, baseImpactFx({ life: 0.22, maxLife: 0.22 }));

  const staleCtx = createRecordingContext();
  drawFx(staleCtx, baseImpactFx({ life: 0.02, maxLife: 0.22 }));

  assert.notEqual(
    freshCtx.styles.join(""),
    staleCtx.styles.join(""),
    "impact alpha should decay with remaining life",
  );
});

test("cast and buff FX record different stroke colors", () => {
  const ctx = createRecordingContext();
  drawFx(ctx, { type: "cast", x: 0, y: 0, r: 20, life: 0.5, maxLife: 1, side: "player" });
  const castStyles = [...ctx.styles];
  ctx.styles.length = 0;
  drawFx(ctx, { type: "buff", x: 0, y: 0, r: 20, life: 0.5, maxLife: 1, side: "player" });
  assert.notDeepEqual(castStyles, ctx.styles);
});

test("cast/buff/resurrection FX paint a soft fill pulse in addition to the stroke ring", () => {
  for (const type of ["cast", "buff", "resurrection", "holy-power", "purify"]) {
    const ctx = createRecordingContext();
    drawFx(ctx, { type, x: 0, y: 0, r: 20, life: 0.5, maxLife: 1, side: "player" });
    assert.ok(ctx.calls.includes("fill"), `${type} fx should paint a fill pulse`);
    assert.ok(ctx.calls.includes("stroke"), `${type} fx should still paint a stroke ring`);
  }
});

test("chain-lightning draws a wider translucent afterglow stroke plus the crisp bolt", () => {
  const ctx = createRecordingContext();
  drawFx(ctx, {
    type: "chain-lightning",
    x: 0,
    y: 0,
    tx: 100,
    ty: 0,
    life: 0.3,
    maxLife: 0.4,
    side: "player",
  });
  const strokeCount = ctx.calls.filter((call) => call === "stroke").length;
  assert.ok(
    strokeCount >= 2,
    "chain lightning should draw an afterglow stroke behind the crisp bolt",
  );
  assert.equal(
    new Set(ctx.styles).size,
    ctx.styles.length,
    "afterglow and crisp bolt should use distinct alpha/style values",
  );
});

test("splash family frost uses a cooler stroke than the default side tint", () => {
  const frostCtx = createRecordingContext();
  drawFx(frostCtx, {
    type: "splash",
    x: 0,
    y: 0,
    r: 20,
    life: 0.4,
    maxLife: 0.55,
    side: "player",
    family: "frost_orb",
  });

  const defaultCtx = createRecordingContext();
  drawFx(defaultCtx, {
    type: "splash",
    x: 0,
    y: 0,
    r: 20,
    life: 0.4,
    maxLife: 0.55,
    side: "player",
  });

  assert.notDeepEqual(frostCtx.styles, defaultCtx.styles);

  const frostOuterStroke = frostCtx.styles[0];
  const match = frostOuterStroke.match(/rgba\((\d+), \d+, (\d+),/);
  assert.ok(match, "frost splash should record an rgba stroke color");
  const [, red, blue] = match.map(Number);
  assert.ok(blue > red, "frost splash should read cooler (bluer) than warmer default");
});

test("splash family fireball uses a hotter stroke than frost", () => {
  const fireCtx = createRecordingContext();
  drawFx(fireCtx, {
    type: "splash",
    x: 0,
    y: 0,
    r: 20,
    life: 0.4,
    maxLife: 0.55,
    side: "player",
    family: "fireball",
  });

  const frostCtx = createRecordingContext();
  drawFx(frostCtx, {
    type: "splash",
    x: 0,
    y: 0,
    r: 20,
    life: 0.4,
    maxLife: 0.55,
    side: "player",
    family: "frost_orb",
  });

  assert.notDeepEqual(fireCtx.styles, frostCtx.styles);
});
