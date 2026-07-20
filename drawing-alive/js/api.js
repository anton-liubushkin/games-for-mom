/**
 * Phase B API client. Same-origin when UI is served by FastAPI.
 */

const API_BASE = "";

/**
 * @returns {Promise<{ ok: boolean, modes: string[], magicReady: boolean, magicModel?: string } | null>}
 */
export async function fetchHealth() {
  try {
    const res = await fetch(`${API_BASE}/api/health`, { cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * @param {Blob} pngBlob
 * @param {"layers" | "magic"} mode
 * @param {{ signal?: AbortSignal }} [opts]
 */
export async function animateRemote(pngBlob, mode, opts = {}) {
  if (mode === "magic") {
    throw new Error("Use startMagicJob / pollMagicJob for Magic");
  }

  const body = new FormData();
  body.append("image", pngBlob, "drawing.png");

  const res = await fetch(`${API_BASE}/api/animate/${mode}`, {
    method: "POST",
    body,
    signal: opts.signal,
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* ignore */
  }

  if (!res.ok) {
    const detail = payload?.detail || res.statusText || "request failed";
    const err = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    err.status = res.status;
    throw err;
  }

  return payload;
}

/**
 * @param {Blob} pngBlob
 */
export async function startMagicJob(pngBlob) {
  const body = new FormData();
  body.append("image", pngBlob, "drawing.png");
  const res = await fetch(`${API_BASE}/api/animate/magic/start`, {
    method: "POST",
    body,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = payload?.detail || res.statusText;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return payload;
}

/**
 * @param {string} jobId
 */
export async function pollMagicJob(jobId) {
  const res = await fetch(`${API_BASE}/api/animate/magic/jobs/${jobId}`, {
    cache: "no-store",
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = payload?.detail || res.statusText;
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return payload;
}

/**
 * @param {string[]} base64Frames
 * @returns {Promise<HTMLImageElement[]>}
 */
export async function framesFromBase64(base64Frames) {
  return Promise.all(
    base64Frames.map(
      (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("frame decode failed"));
          // PNG or JPEG — browsers sniff the payload; png prefix works for both.
          img.src = `data:image/png;base64,${b64}`;
        })
    )
  );
}
