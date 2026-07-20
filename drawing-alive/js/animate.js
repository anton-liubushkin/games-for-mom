/**
 * Phase A animation pipeline: separate ink from paper, build looping frames.
 * Pure logic — no DOM except OffscreenCanvas / canvas APIs passed in.
 */

export const DEFAULT_OPTIONS = {
  frameCount: 16,
  /** Max ink displacement in pixels (float + wiggle). */
  floatAmplitude: 5,
  rotateDegrees: 1.6,
  squashAmount: 0.035,
  /** Luminance threshold: pixels darker than this (0–255) count as ink. */
  inkThreshold: 236,
  grainAmount: 18,
};

/**
 * @param {ImageData} imageData
 * @param {number} [threshold]
 * @returns {{ ink: ImageData, paperRgb: [number, number, number], inkPixelCount: number }}
 */
export function separateInk(imageData, threshold = DEFAULT_OPTIONS.inkThreshold) {
  const { width, height, data } = imageData;
  const ink = new ImageData(width, height);
  const out = ink.data;

  // Estimate paper color from corner samples (handles off-white paper).
  const corners = [
    sampleRgb(data, width, 0, 0),
    sampleRgb(data, width, width - 1, 0),
    sampleRgb(data, width, 0, height - 1),
    sampleRgb(data, width, width - 1, height - 1),
  ];
  const paperRgb = averageRgb(corners);

  let inkPixelCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a < 8) continue;

    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const dist =
      Math.abs(r - paperRgb[0]) +
      Math.abs(g - paperRgb[1]) +
      Math.abs(b - paperRgb[2]);

    const isInk = lum < threshold || dist > 40;
    if (!isInk) continue;

    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = a;
    inkPixelCount += 1;
  }

  return { ink, paperRgb, inkPixelCount };
}

/**
 * Transform parameters for frame index that tile seamlessly over [0, frameCount).
 * @param {number} frameIndex
 * @param {number} frameCount
 * @param {typeof DEFAULT_OPTIONS} [opts]
 */
export function frameTransform(frameIndex, frameCount, opts = DEFAULT_OPTIONS) {
  const phase = (2 * Math.PI * frameIndex) / frameCount;
  const sin = Math.sin(phase);
  const cos = Math.cos(phase);
  const sin2 = Math.sin(phase * 2);

  return {
    phase,
    dx: cos * opts.floatAmplitude * 0.55,
    dy: sin * opts.floatAmplitude,
    rotate: sin * opts.rotateDegrees + cos * opts.rotateDegrees * 0.25,
    scaleX: 1 + sin * opts.squashAmount,
    scaleY: 1 - sin * opts.squashAmount,
    wobbleX: sin2 * opts.floatAmplitude * 0.35,
    wobbleY: cos * opts.floatAmplitude * 0.2,
  };
}

/**
 * Render one animation frame onto a 2d context.
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement|OffscreenCanvas} inkCanvas
 * @param {[number, number, number]} paperRgb
 * @param {ReturnType<typeof frameTransform>} transform
 * @param {number} grainAmount
 * @param {number} frameIndex
 */
export function renderFrame(ctx, inkCanvas, paperRgb, transform, grainAmount, frameIndex) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;

  ctx.save();
  ctx.fillStyle = `rgb(${paperRgb[0]}, ${paperRgb[1]}, ${paperRgb[2]})`;
  ctx.fillRect(0, 0, w, h);

  const cx = w / 2;
  const cy = h / 2;
  ctx.translate(cx + transform.dx + transform.wobbleX, cy + transform.dy + transform.wobbleY);
  ctx.rotate((transform.rotate * Math.PI) / 180);
  ctx.scale(transform.scaleX, transform.scaleY);
  ctx.drawImage(inkCanvas, -cx, -cy);
  ctx.restore();

  if (grainAmount > 0) {
    applyGrain(ctx, grainAmount, frameIndex);
  }
}

/**
 * Build looping frame canvases from a source drawing canvas.
 * @param {HTMLCanvasElement} sourceCanvas
 * @param {Partial<typeof DEFAULT_OPTIONS>} [options]
 * @returns {{ frames: HTMLCanvasElement[], paperRgb: [number, number, number], inkPixelCount: number }}
 */
export function buildLoopFrames(sourceCanvas, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const ctx = sourceCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d context unavailable");

  const imageData = ctx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const { ink, paperRgb, inkPixelCount } = separateInk(imageData, opts.inkThreshold);

  const inkCanvas = document.createElement("canvas");
  inkCanvas.width = sourceCanvas.width;
  inkCanvas.height = sourceCanvas.height;
  const inkCtx = inkCanvas.getContext("2d");
  inkCtx.putImageData(ink, 0, 0);

  const frames = [];
  for (let i = 0; i < opts.frameCount; i += 1) {
    const frame = document.createElement("canvas");
    frame.width = sourceCanvas.width;
    frame.height = sourceCanvas.height;
    const frameCtx = frame.getContext("2d");
    const transform = frameTransform(i, opts.frameCount, opts);
    renderFrame(frameCtx, inkCanvas, paperRgb, transform, opts.grainAmount, i);
    frames.push(frame);
  }

  return { frames, paperRgb, inkPixelCount };
}

function sampleRgb(data, width, x, y) {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2]];
}

function averageRgb(samples) {
  const sum = samples.reduce(
    (acc, s) => [acc[0] + s[0], acc[1] + s[1], acc[2] + s[2]],
    [0, 0, 0]
  );
  const n = samples.length;
  return [Math.round(sum[0] / n), Math.round(sum[1] / n), Math.round(sum[2] / n)];
}

/** Deterministic grain so loops don't shimmer randomly each pass. */
function applyGrain(ctx, amount, frameIndex) {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;
  let seed = (frameIndex + 1) * 9973;

  for (let i = 0; i < data.length; i += 16) {
    seed = (seed * 16807 + 11) % 2147483647;
    const n = ((seed % 1000) / 1000 - 0.5) * amount;
    data[i] = clampByte(data[i] + n);
    data[i + 1] = clampByte(data[i + 1] + n);
    data[i + 2] = clampByte(data[i + 2] + n);
  }
  ctx.putImageData(imageData, 0, 0);
}

function clampByte(v) {
  return Math.max(0, Math.min(255, v));
}
