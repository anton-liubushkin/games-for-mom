"""Magic mode: chained image-to-image frames via OpenRouter Images API."""

from __future__ import annotations

import asyncio
import base64
import io
import os
import uuid
from typing import Any

import cv2
import httpx
import numpy as np
from PIL import Image

OPENROUTER_IMAGES_URL = "https://openrouter.ai/api/v1/images"

# Cheapest + small + fast img2img on OpenRouter (~$0.015/frame, ~3–5s).
DEFAULT_MODEL = "black-forest-labs/flux.2-klein-4b"
DEFAULT_FRAME_COUNT = 6
DEFAULT_INPUT_MAX_SIDE = 256
DEFAULT_STEPS = 4
DEFAULT_GUIDANCE = 2.5
DEFAULT_PROMPT = (
    "Next frame of a short looping animation of this children's hand drawing. "
    "Keep the exact same crude crayon strokes, colors, and composition — "
    "do not redraw as a new illustration. "
    "Only apply a tiny playful change: sun rays wiggle, chimney smoke drifts, "
    "or a slight paper wobble. Vintage cartoon feel, no photorealism, no new objects."
)

_JOBS: dict[str, dict[str, Any]] = {}


def api_key() -> str | None:
    key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    return key or None


def configured_model() -> str:
    return (
        os.environ.get("OPENROUTER_IMAGE_MODEL")
        or os.environ.get("OPENROUTER_VIDEO_MODEL")
        or DEFAULT_MODEL
    ).strip() or DEFAULT_MODEL


def configured_frame_count() -> int:
    raw = os.environ.get("OPENROUTER_FRAME_COUNT", str(DEFAULT_FRAME_COUNT))
    try:
        n = int(raw)
    except ValueError:
        n = DEFAULT_FRAME_COUNT
    return max(2, min(12, n))


def magic_ready() -> bool:
    return api_key() is not None


def downscale_png(png_bytes: bytes, max_side: int = DEFAULT_INPUT_MAX_SIDE) -> bytes:
    """Shrink drawing before upload — faster and cheaper for megapixel-priced models."""
    arr = np.frombuffer(png_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        return png_bytes
    h, w = bgr.shape[:2]
    scale = min(1.0, max_side / max(h, w))
    if scale < 1.0:
        bgr = cv2.resize(
            bgr,
            (max(1, int(w * scale)), max(1, int(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def _headers(key: str) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "http://127.0.0.1:8010/",
        "X-Title": "Drawing Alive",
    }


def _to_data_url(image_bytes: bytes, media_type: str = "image/png") -> str:
    return f"data:{media_type};base64," + base64.b64encode(image_bytes).decode("ascii")


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": job["id"],
        "status": job["status"],
        "phase": job["phase"],
        "model": job["model"],
        "frameCount": job["frameCount"],
        "currentFrame": job.get("currentFrame", 0),
        "error": job.get("error"),
        "usage": job.get("usage"),
        "frames": job.get("frames"),
        "progress": _progress(job),
    }


def _progress(job: dict[str, Any]) -> int:
    phase = job.get("phase")
    if phase == "done":
        return 100
    if phase == "failed":
        return 100
    if phase == "queued":
        return 8
    # generating: map completed frames into 10–95
    total = max(1, job.get("frameCount", DEFAULT_FRAME_COUNT))
    done = min(total, job.get("currentFrame", 0))
    return int(10 + (done / total) * 85)


async def start_magic_job(
    png_bytes: bytes,
    *,
    prompt: str | None = None,
) -> dict[str, Any]:
    key = api_key()
    if not key:
        raise RuntimeError("OPENROUTER_API_KEY is not set")

    model = configured_model()
    frame_count = configured_frame_count()
    max_side = int(
        os.environ.get("OPENROUTER_INPUT_MAX_SIDE", str(DEFAULT_INPUT_MAX_SIDE))
    )
    prompt = (prompt or DEFAULT_PROMPT).strip()

    local_id = uuid.uuid4().hex[:12]
    _JOBS[local_id] = {
        "id": local_id,
        "model": model,
        "frameCount": frame_count,
        "currentFrame": 0,
        "status": "pending",
        "phase": "queued",
        "error": None,
        "frames": None,
        "usage": {"cost": 0.0, "calls": 0},
        "prompt": prompt,
        "maxSide": max_side,
        "pngBytes": png_bytes,
    }

    asyncio.create_task(_run_frame_chain(local_id))
    return _public_job(_JOBS[local_id])


async def poll_magic_job(local_id: str) -> dict[str, Any]:
    job = _JOBS.get(local_id)
    if not job:
        raise KeyError(local_id)
    return _public_job(job)


async def _run_frame_chain(local_id: str) -> None:
    job = _JOBS[local_id]
    key = api_key()
    if not key:
        job["status"] = "failed"
        job["phase"] = "failed"
        job["error"] = "OPENROUTER_API_KEY is not set"
        return

    try:
        small_png = downscale_png(job["pngBytes"], max_side=job["maxSide"])
        # Frame 0 = the child's drawing; then chain img2img for the rest.
        frames_b64: list[str] = [base64.b64encode(small_png).decode("ascii")]
        job["currentFrame"] = 1
        job["status"] = "in_progress"
        job["phase"] = "generating"

        current_bytes = small_png
        current_mime = "image/png"
        total = job["frameCount"]

        async with httpx.AsyncClient(timeout=httpx.Timeout(60.0, read=120.0)) as client:
            for index in range(1, total):
                job["currentFrame"] = index
                next_bytes, next_mime, call_usage = await _img2img(
                    client,
                    key,
                    model=job["model"],
                    prompt=_frame_prompt(job["prompt"], index, total),
                    image_bytes=current_bytes,
                    media_type=current_mime,
                )
                frames_b64.append(base64.b64encode(next_bytes).decode("ascii"))
                current_bytes = next_bytes
                current_mime = next_mime
                _accumulate_usage(job, call_usage)

        job["frames"] = frames_b64
        job["status"] = "completed"
        job["phase"] = "done"
        job["currentFrame"] = total
    except Exception as exc:  # noqa: BLE001 — surface to UI
        job["status"] = "failed"
        job["phase"] = "failed"
        job["error"] = str(exc)
    finally:
        job.pop("pngBytes", None)


def _frame_prompt(base: str, index: int, total: int) -> str:
    return (
        f"{base} "
        f"Animation step {index} of {total - 1}. "
        "Continue the same gentle motion so the sequence can loop."
    )


def _accumulate_usage(job: dict[str, Any], usage: dict[str, Any] | None) -> None:
    if not usage:
        return
    bucket = job.setdefault("usage", {"cost": 0.0, "calls": 0})
    bucket["calls"] = int(bucket.get("calls") or 0) + 1
    try:
        bucket["cost"] = float(bucket.get("cost") or 0.0) + float(usage.get("cost") or 0.0)
    except (TypeError, ValueError):
        pass


async def _img2img(
    client: httpx.AsyncClient,
    key: str,
    *,
    model: str,
    prompt: str,
    image_bytes: bytes,
    media_type: str,
) -> tuple[bytes, str, dict[str, Any] | None]:
    steps = int(os.environ.get("OPENROUTER_IMAGE_STEPS", str(DEFAULT_STEPS)))
    guidance = float(os.environ.get("OPENROUTER_IMAGE_GUIDANCE", str(DEFAULT_GUIDANCE)))

    payload: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
        "output_format": "png",
        "input_references": [
            {
                "type": "image_url",
                "image_url": {"url": _to_data_url(image_bytes, media_type)},
            }
        ],
    }

    # FLUX Klein accepts steps/guidance passthrough — keeps latency low.
    if "flux" in model or "black-forest-labs" in model:
        payload["provider"] = {
            "options": {
                "black-forest-labs": {
                    "steps": steps,
                    "guidance": guidance,
                }
            }
        }

    response = await client.post(
        OPENROUTER_IMAGES_URL, headers=_headers(key), json=payload
    )
    if response.status_code >= 400:
        raise RuntimeError(_error_message(response))

    data = response.json()
    items = data.get("data") or []
    if not items:
        raise RuntimeError(f"Unexpected OpenRouter image response: {data}")

    item = items[0]
    b64 = item.get("b64_json")
    if not b64:
        raise RuntimeError("OpenRouter returned no image bytes")

    out_mime = item.get("media_type") or "image/png"
    return base64.b64decode(b64), out_mime, data.get("usage")


def _error_message(response: httpx.Response) -> str:
    try:
        data = response.json()
        if isinstance(data, dict):
            err = data.get("error")
            if isinstance(err, dict):
                return str(err.get("message") or err)
            if err:
                return str(err)
            if data.get("detail"):
                return str(data["detail"])
            return str(data)[:500]
    except Exception:
        pass
    return f"HTTP {response.status_code}: {response.text[:500]}"
