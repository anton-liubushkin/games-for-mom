import { createDrawingSurface } from "./draw.js";
import { buildLoopFrames } from "./animate.js";
import {
  animateRemote,
  fetchHealth,
  framesFromBase64,
  pollMagicJob,
  startMagicJob,
} from "./api.js";

const DRAW_SIZE = 640;

const els = {
  draw: document.getElementById("draw-canvas"),
  preview: document.getElementById("preview-canvas"),
  previewVideo: document.getElementById("preview-video"),
  frames: document.getElementById("frames"),
  animate: document.getElementById("btn-animate"),
  clear: document.getElementById("btn-clear"),
  brush: document.getElementById("btn-brush"),
  eraser: document.getElementById("btn-eraser"),
  color: document.getElementById("color"),
  size: document.getElementById("size"),
  sizeLabel: document.getElementById("size-label"),
  status: document.getElementById("status"),
  brandTag: document.getElementById("brand-tag"),
  modeLayers: document.getElementById("mode-layers"),
  modeMagic: document.getElementById("mode-magic"),
  backendPill: document.getElementById("backend-pill"),
  progress: document.getElementById("progress"),
  progressBar: document.getElementById("progress-bar"),
  progressLabel: document.getElementById("progress-label"),
};

els.draw.width = DRAW_SIZE;
els.draw.height = DRAW_SIZE;
els.preview.width = DRAW_SIZE;
els.preview.height = DRAW_SIZE;

const drawing = createDrawingSurface(els.draw);
let frames = [];
let frameIndex = 0;
let rafId = 0;
let lastFrameAt = 0;
let videoObjectUrl = null;
const FRAME_MS = 1000 / 10;

/** @type {"layers" | "magic"} */
let mode = "layers";
/** @type {{ ok: boolean, modes: string[], magicReady: boolean, magicModel?: string } | null} */
let health = null;

// Wait for canvas restore before announcing status (avoids racing a blank save).
const appReady = drawing.ready;

function setStatus(text, tone = "muted") {
  els.status.textContent = text;
  els.status.dataset.tone = tone;
}

function setTool(tool) {
  drawing.setTool(tool);
  els.brush.classList.toggle("is-active", tool === "brush");
  els.eraser.classList.toggle("is-active", tool === "eraser");
}

function setMode(next) {
  mode = next;
  els.modeLayers.classList.toggle("is-active", mode === "layers");
  els.modeMagic.classList.toggle("is-active", mode === "magic");
  if (mode === "magic" && !health?.magicReady) {
    setStatus(
      "Magic нужен OPENROUTER_API_KEY в drawing-alive/.env (см. .env.example).",
      "warn"
    );
  } else if (mode === "magic" && health?.magicReady) {
    setStatus(
      `Magic: ${health.magicModel || "OpenRouter"} · цепочка img2img кадров (без видео).`,
      "ok"
    );
  }
}

const PHASE_LABELS = {
  queued: "Готовим кадры…",
  generating: "Генерируем кадры…",
  done: "Готово",
  failed: "Ошибка",
};

function showProgress(percent, label) {
  els.progress.hidden = false;
  els.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
  els.progressLabel.textContent = label;
}

function hideProgress() {
  els.progress.hidden = true;
  els.progressBar.style.width = "0%";
}

function updateBackendPill() {
  if (!els.backendPill) return;
  if (health?.ok) {
    els.backendPill.textContent = health.magicReady ? "API + Magic" : "API online";
    els.backendPill.dataset.state = "online";
    if (els.brandTag) {
      els.brandTag.textContent = health.magicReady
        ? "Фаза B · Layers + OpenRouter Magic"
        : "Фаза B · локальный backend";
    }
  } else {
    els.backendPill.textContent = "API offline · fallback A";
    els.backendPill.dataset.state = "offline";
    if (els.brandTag) els.brandTag.textContent = "Фаза A/B · без backend";
  }
  els.modeMagic.title = health?.magicReady
    ? `OpenRouter img2img · ${health.magicModel || "image"}`
    : "Нужен OPENROUTER_API_KEY";
}

async function refreshHealth() {
  health = await fetchHealth();
  updateBackendPill();
}

els.brush.addEventListener("click", () => setTool("brush"));
els.eraser.addEventListener("click", () => setTool("eraser"));
els.modeLayers.addEventListener("click", () => setMode("layers"));
els.modeMagic.addEventListener("click", () => setMode("magic"));

els.clear.addEventListener("click", () => {
  stopPreview();
  hideVideo();
  hideProgress();
  drawing.clear();
  frames = [];
  els.frames.replaceChildren();
  clearPreview();
  setStatus("Лист очищен. Рисунок удалён из сохранения.");
});

els.color.addEventListener("input", () => drawing.setColor(els.color.value));
els.size.addEventListener("input", () => {
  const value = Number(els.size.value);
  drawing.setSize(value);
  els.sizeLabel.textContent = String(value);
});

els.animate.addEventListener("click", async () => {
  if (!drawing.dirty) {
    setStatus("Сначала нарисуй что-нибудь на листе.", "warn");
    return;
  }

  els.animate.disabled = true;

  try {
    if (mode === "magic") {
      await runMagic();
    } else {
      hideProgress();
      setStatus("Оживляю…");
      await runLayers();
    }
  } catch (err) {
    console.error(err);
    hideProgress();
    const msg =
      err?.name === "AbortError"
        ? "Magic превысил время ожидания."
        : err?.message || "Не удалось оживить рисунок.";
    setStatus(msg, "warn");
  } finally {
    els.animate.disabled = false;
  }
});

async function canvasPngBlob() {
  return new Promise((resolve, reject) => {
    els.draw.toBlob((blob) => {
      if (!blob) reject(new Error("PNG export failed"));
      else resolve(blob);
    }, "image/png");
  });
}

async function runLayers() {
  await refreshHealth();
  hideVideo();

  if (health?.ok) {
    const blob = await canvasPngBlob();
    const result = await animateRemote(blob, "layers");
    const images = await framesFromBase64(result.frames);
    frames = images;
    renderFrameStrip(frames);
    startPreview();
    setStatus(
      `Слои: ${result.layerCount} объект(ов), ${result.frameCount} кадров за ${result.ms} мс.`,
      "ok"
    );
    return;
  }

  await new Promise((r) => requestAnimationFrame(r));
  const started = performance.now();
  const result = buildLoopFrames(els.draw, { frameCount: 16 });
  if (result.inkPixelCount < 40) {
    setStatus("Слишком мало линий — нарисуй поярче или крупнее.", "warn");
    return;
  }
  frames = result.frames;
  renderFrameStrip(frames);
  startPreview();
  const ms = Math.round(performance.now() - started);
  setStatus(`Fallback A: ${frames.length} кадров за ${ms} мс (API offline).`, "ok");
}

async function runMagic() {
  await refreshHealth();
  if (!health?.ok) {
    setStatus("Magic нужен backend. Запусти: npm run serve:api", "warn");
    return;
  }
  if (!health.magicReady) {
    setStatus(
      "Добавь OPENROUTER_API_KEY в drawing-alive/.env и перезапусти сервер.",
      "warn"
    );
    return;
  }

  stopPreview();
  hideVideo();
  const started = performance.now();
  showProgress(8, "Отправляем рисунок…");
  setStatus("Magic: цепочка img2img через OpenRouter…");

  const blob = await canvasPngBlob();
  const startedJob = await startMagicJob(blob);
  const totalFrames = startedJob.frameCount || 6;
  showProgress(
    startedJob.progress ?? 8,
    `${PHASE_LABELS.queued} · ${startedJob.model} · ${totalFrames} кадров`
  );
  setStatus(`Magic · ${startedJob.model} · ${totalFrames} кадров`);

  // ~5s/frame × 12 + slack
  const maxAttempts = 180;
  for (let i = 0; i < maxAttempts; i += 1) {
    await sleep(1000);
    const job = await pollMagicJob(startedJob.id);
    const elapsed = Math.round((performance.now() - started) / 1000);
    const cur = job.currentFrame ?? 0;
    const total = job.frameCount || totalFrames;
    const label =
      job.phase === "generating"
        ? `Кадр ${Math.min(cur, total)}/${total} · ${elapsed} с`
        : `${PHASE_LABELS[job.phase] || job.status} · ${elapsed} с`;
    showProgress(job.progress ?? 20, label);
    setStatus(label);

    if (job.phase === "done" && Array.isArray(job.frames) && job.frames.length) {
      const images = await framesFromBase64(job.frames);
      frames = images;
      renderFrameStrip(frames);
      startPreview();
      const cost =
        typeof job.usage?.cost === "number" ? ` · ~$${job.usage.cost.toFixed(3)}` : "";
      showProgress(100, `Готово за ${elapsed} с`);
      setStatus(
        `Magic: ${job.model}, ${job.frames.length} кадров за ${elapsed} с${cost}. Loop на превью.`,
        "ok"
      );
      return;
    }
    if (job.phase === "failed") {
      hideProgress();
      throw new Error(job.error || "Magic generation failed");
    }
  }
  hideProgress();
  throw new Error("Magic превысил время ожидания.");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function showVideo(base64, mime) {
  hideVideo();
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  videoObjectUrl = URL.createObjectURL(blob);
  els.previewVideo.src = videoObjectUrl;
  els.previewVideo.hidden = false;
  els.preview.hidden = true;
  els.previewVideo.play().catch(() => {
    /* user gesture / autoplay policies */
  });
}

function hideVideo() {
  if (videoObjectUrl) {
    URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = null;
  }
  if (els.previewVideo) {
    els.previewVideo.pause();
    els.previewVideo.removeAttribute("src");
    els.previewVideo.load();
    els.previewVideo.hidden = true;
  }
  if (els.preview) els.preview.hidden = false;
}

function renderFrameStrip(list) {
  els.frames.replaceChildren();
  for (const frame of list) {
    const thumb = document.createElement("button");
    thumb.type = "button";
    thumb.className = "frame-thumb";
    thumb.title = "Показать кадр";
    const img = document.createElement("canvas");
    img.width = 72;
    img.height = 72;
    const ctx = img.getContext("2d");
    ctx.drawImage(frame, 0, 0, 72, 72);
    thumb.append(img);
    thumb.addEventListener("click", () => {
      hideVideo();
      const pctx = els.preview.getContext("2d");
      pctx.drawImage(frame, 0, 0, els.preview.width, els.preview.height);
      stopPreview();
      setStatus("Показан один кадр. Нажми «Оживить», чтобы снова запустить loop.");
    });
    els.frames.append(thumb);
  }
}

function clearPreview() {
  hideVideo();
  const ctx = els.preview.getContext("2d");
  ctx.fillStyle = "#fffef8";
  ctx.fillRect(0, 0, els.preview.width, els.preview.height);
  ctx.fillStyle = "#9a9488";
  ctx.font = "20px 'Fraunces', Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText("Здесь появится анимация", els.preview.width / 2, els.preview.height / 2);
}

function startPreview() {
  hideVideo();
  stopPreview();
  frameIndex = 0;
  lastFrameAt = 0;
  rafId = requestAnimationFrame(tick);
}

function stopPreview() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
}

function tick(now) {
  if (!frames.length) return;
  if (!lastFrameAt || now - lastFrameAt >= FRAME_MS) {
    const ctx = els.preview.getContext("2d");
    const frame = frames[frameIndex];
    ctx.drawImage(frame, 0, 0, els.preview.width, els.preview.height);
    frameIndex = (frameIndex + 1) % frames.length;
    lastFrameAt = now;
  }
  rafId = requestAnimationFrame(tick);
}

setTool("brush");
drawing.setColor(els.color.value);
drawing.setSize(Number(els.size.value));
els.sizeLabel.textContent = els.size.value;
setMode("layers");
clearPreview();
Promise.all([appReady, refreshHealth()]).then(() => {
  const restored = drawing.dirty ? "Рисунок восстановлен. " : "";
  if (!health?.ok) {
    setStatus(`${restored}Нарисуй на листе. Для API: npm run serve:api`);
  } else if (health.magicReady) {
    setStatus(`${restored}Backend + Magic онлайн.`);
  } else {
    setStatus(`${restored}Backend онлайн. Для Magic добавь OPENROUTER_API_KEY в .env`);
  }
});
