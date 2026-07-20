/**
 * CFDE Warcraft III command-button icons for units and buildings.
 * Paths are local (`assets/icons/*.webp`) mirrored from castlefight.cfd.
 */

/** @type {Map<string, { img: CanvasImageSource, status: "loading"|"ready"|"error" }>} */
const cache = new Map();

/** Resolve a definition icon field to a browser-loadable URL. */
export function resolveIconUrl(icon) {
  if (!icon || typeof icon !== "string") return null;
  if (
    icon.startsWith("assets/") ||
    icon.startsWith("./") ||
    icon.startsWith("/") ||
    icon.startsWith("http")
  ) {
    return icon.startsWith("/") && !icon.startsWith("//")
      ? icon.replace(/^\/warcraft3_icons\//, "assets/icons/")
      : icon;
  }
  return `assets/icons/${icon}`;
}

/**
 * Begin loading an icon. Returns the Image when ready, otherwise null.
 * @param {string|null|undefined} icon
 * @returns {CanvasImageSource|null}
 */
export function getIconImage(icon) {
  const url = resolveIconUrl(icon);
  if (!url) return null;
  const hit = cache.get(url);
  if (hit?.status === "ready") return hit.img;
  if (hit) return null;
  if (typeof Image === "undefined") return null;

  const img = new Image();
  /** @type {{ img: CanvasImageSource, status: "loading"|"ready"|"error" }} */
  const entry = { img, status: "loading" };
  cache.set(url, entry);
  img.decoding = "async";
  img.onload = () => {
    entry.status = "ready";
  };
  img.onerror = () => {
    entry.status = "error";
  };
  img.src = url;
  return null;
}

/** @param {Iterable<string|null|undefined>} icons */
export function preloadIcons(icons) {
  const jobs = [];
  for (const icon of icons) {
    const url = resolveIconUrl(icon);
    if (!url || cache.has(url)) continue;
    getIconImage(icon);
    const entry = cache.get(url);
    if (!entry || entry.status === "ready" || entry.status === "error") continue;
    jobs.push(
      new Promise((resolve) => {
        const img = /** @type {HTMLImageElement} */ (entry.img);
        const done = () => resolve(null);
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      }),
    );
  }
  return Promise.all(jobs);
}

/** Collect every icon path from one or more race rosters + castle-defense. */
export function collectRosterIcons(...rostersAndDefense) {
  const out = [];
  for (const item of rostersAndDefense) {
    if (!item) continue;
    if (item.types) {
      for (const t of Object.values(item.types)) out.push(t.icon);
      continue;
    }
    for (const b of item.buildings ?? []) out.push(b.icon);
    for (const b of item.upgrades ?? []) out.push(b.icon);
    for (const u of item.units ?? []) out.push(u.icon);
  }
  return out;
}

/**
 * Draw an image covering a rectangle (object-fit: cover).
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} img
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 */
export function drawIconCover(ctx, img, x, y, w, h) {
  const iw = Number(img.width) || w;
  const ih = Number(img.height) || h;
  if (iw <= 0 || ih <= 0 || w <= 0 || h <= 0) return;
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

/**
 * Square badge: faction fill + icon inset + dark border.
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawIconSquare(ctx, img, cx, cy, size, fill, opts = {}) {
  const half = size / 2;
  ctx.fillStyle = fill;
  ctx.fillRect(cx - half, cy - half, size, size);
  if (img) {
    const inset = opts.inset ?? size * 0.08;
    drawIconCover(
      ctx,
      img,
      cx - half + inset,
      cy - half + inset,
      size - inset * 2,
      size - inset * 2,
    );
  }
  ctx.strokeStyle = opts.stroke ?? "#111";
  ctx.lineWidth = opts.lineWidth ?? 2;
  ctx.strokeRect(cx - half, cy - half, size, size);
  ctx.lineWidth = 1;
}

/**
 * Circular badge: clip icon to a disc, stroke outline.
 * @param {CanvasRenderingContext2D} ctx
 */
export function drawIconCircle(ctx, img, cx, cy, r, fill, opts = {}) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();

  if (img) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r - (opts.clipPad ?? 1), 0, Math.PI * 2);
    ctx.clip();
    drawIconCover(ctx, img, cx - r, cy - r, r * 2, r * 2);
    ctx.restore();
  }

  if (opts.outline) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = opts.outline;
    ctx.lineWidth = opts.outlineWidth ?? 2.5;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = opts.stroke ?? "#111";
  ctx.lineWidth = opts.lineWidth ?? 1.2;
  ctx.stroke();
  ctx.lineWidth = 1;
}
