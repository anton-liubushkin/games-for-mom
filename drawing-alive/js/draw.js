/**
 * Pointer drawing on a canvas: brush + eraser.
 * Persists the drawing in localStorage until explicit clear.
 */

const DEFAULT_STORAGE_KEY = "drawingAlive.canvas.v1";

export function createDrawingSurface(canvas, options = {}) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d context unavailable");

  const storageKey = options.storageKey ?? DEFAULT_STORAGE_KEY;
  const paper = options.paper ?? "#fffef8";

  const state = {
    tool: "brush",
    color: options.color ?? "#2c2a26",
    size: options.size ?? 6,
    drawing: false,
    dirty: false,
    restoring: false,
  };

  let saveTimer = 0;
  let readyResolve;
  const ready = new Promise((resolve) => {
    readyResolve = resolve;
  });

  // Restore first (async). Only paint blank paper if nothing was saved.
  const hadSaved = Boolean(readSaved());
  if (!hadSaved) {
    paintPaper();
    readyResolve();
  } else {
    state.restoring = true;
    state.dirty = true;
    restoreFromStorage().finally(() => {
      state.restoring = false;
      readyResolve();
    });
  }

  function paintPaper() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function readSaved() {
    if (!storageKey) return null;
    try {
      return localStorage.getItem(storageKey);
    } catch {
      return null;
    }
  }

  function persistNow() {
    if (!storageKey || state.restoring) return;
    try {
      if (!state.dirty) {
        localStorage.removeItem(storageKey);
        return;
      }
      // Avoid accidentally saving a blank frame over a good drawing.
      if (!canvasHasInk()) return;
      localStorage.setItem(storageKey, canvas.toDataURL("image/png"));
    } catch (err) {
      console.warn("Could not save drawing", err);
    }
  }

  function persistSoon() {
    if (!storageKey || state.restoring) return;
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(persistNow, 50);
  }

  function canvasHasInk() {
    const { width, height } = canvas;
    if (!width || !height) return false;
    const sample = ctx.getImageData(0, 0, width, height).data;
    // Paper is near #fffef8; any darker/colored pixel counts as ink.
    for (let i = 0; i < sample.length; i += 16) {
      const r = sample[i];
      const g = sample[i + 1];
      const b = sample[i + 2];
      const a = sample[i + 3];
      if (a < 8) continue;
      if (r < 245 || g < 245 || b < 240) return true;
    }
    return false;
  }

  function restoreFromStorage() {
    return new Promise((resolve) => {
      const dataUrl = readSaved();
      if (!dataUrl) {
        paintPaper();
        state.dirty = false;
        resolve(false);
        return;
      }

      const img = new Image();
      img.onload = () => {
        paintPaper();
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        state.dirty = canvasHasInk();
        if (!state.dirty) {
          try {
            localStorage.removeItem(storageKey);
          } catch {
            /* ignore */
          }
        }
        resolve(state.dirty);
      };
      img.onerror = () => {
        paintPaper();
        state.dirty = false;
        try {
          localStorage.removeItem(storageKey);
        } catch {
          /* ignore */
        }
        resolve(false);
      };
      img.src = dataUrl;
    });
  }

  function pointerPos(event) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  function strokeTo(x, y) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = state.size;

    if (state.tool === "eraser") {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = paper;
      ctx.lineWidth = state.size * 2.2;
    } else {
      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = state.color;
    }

    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y);
    state.dirty = true;
  }

  function onPointerDown(event) {
    if (state.restoring) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    state.drawing = true;
    const { x, y } = pointerPos(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
    strokeTo(x, y);
  }

  function onPointerMove(event) {
    if (!state.drawing) return;
    event.preventDefault();
    const { x, y } = pointerPos(event);
    strokeTo(x, y);
    persistSoon();
  }

  function endStroke(event) {
    if (!state.drawing) return;
    state.drawing = false;
    ctx.beginPath();
    if (event?.pointerId != null) {
      try {
        canvas.releasePointerCapture(event.pointerId);
      } catch {
        /* already released */
      }
    }
    // Save immediately so a quick refresh does not lose the stroke.
    window.clearTimeout(saveTimer);
    persistNow();
  }

  function clear() {
    window.clearTimeout(saveTimer);
    state.restoring = false;
    paintPaper();
    state.dirty = false;
    if (storageKey) {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        /* ignore */
      }
    }
  }

  function onPageHide() {
    window.clearTimeout(saveTimer);
    persistNow();
  }

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endStroke);
  canvas.addEventListener("pointercancel", endStroke);
  canvas.addEventListener("lostpointercapture", () => {
    if (state.drawing) {
      state.drawing = false;
      ctx.beginPath();
      window.clearTimeout(saveTimer);
      persistNow();
    }
  });
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onPageHide);

  return {
    get dirty() {
      return state.dirty;
    },
    ready,
    setTool(tool) {
      state.tool = tool;
    },
    setColor(color) {
      state.color = color;
    },
    setSize(size) {
      state.size = size;
    },
    clear,
    getCanvas: () => canvas,
  };
}
