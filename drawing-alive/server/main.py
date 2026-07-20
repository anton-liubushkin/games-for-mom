"""Drawing Alive Phase B API + static frontend."""

from __future__ import annotations

import base64
import time
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from layers_animate import compose_frames, decode_image_bytes
from openrouter_magic import (
    configured_model,
    magic_ready,
    poll_magic_job,
    start_magic_job,
)

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")
load_dotenv(ROOT.parent / ".env")

app = FastAPI(title="Drawing Alive API", version="0.5.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def no_cache_frontend(request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/js/") or path.startswith("/css/") or path in {"/", "/index.html"}:
        response.headers["Cache-Control"] = "no-store"
    return response


@app.get("/api/health")
def health() -> dict:
    ready = magic_ready()
    return {
        "ok": True,
        "modes": ["layers"] + (["magic"] if ready else []),
        "magicReady": ready,
        "magicModel": configured_model() if ready else None,
        "phase": "B",
    }


@app.post("/api/animate/layers")
async def animate_layers(image: UploadFile = File(...)) -> dict:
    data = await image.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty image")

    started = time.perf_counter()
    try:
        bgr = decode_image_bytes(data)
        frames_png, layer_count, ink_pixels = compose_frames(bgr, frame_count=16)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if ink_pixels < 40 or not frames_png:
        raise HTTPException(
            status_code=422,
            detail="Too little ink — draw something darker or larger.",
        )

    ms = int((time.perf_counter() - started) * 1000)
    return {
        "frameCount": len(frames_png),
        "layerCount": layer_count,
        "inkPixels": ink_pixels,
        "ms": ms,
        "mode": "layers",
        "frames": [base64.b64encode(png).decode("ascii") for png in frames_png],
    }


@app.post("/api/animate/magic/start")
async def animate_magic_start(
    image: UploadFile = File(...),
    prompt: str | None = Form(default=None),
) -> dict:
    if not magic_ready():
        raise HTTPException(
            status_code=503,
            detail="Set OPENROUTER_API_KEY in drawing-alive/.env, then restart the server.",
        )

    data = await image.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty image")

    try:
        return await start_magic_job(data, prompt=prompt)
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/api/animate/magic/jobs/{job_id}")
async def animate_magic_job(job_id: str) -> dict:
    if not magic_ready():
        raise HTTPException(status_code=503, detail="OPENROUTER_API_KEY not set")
    try:
        return await poll_magic_job(job_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Unknown job id") from None
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.get("/")
def index() -> FileResponse:
    return FileResponse(ROOT / "index.html")


app.mount("/css", StaticFiles(directory=ROOT / "css"), name="css")
app.mount("/js", StaticFiles(directory=ROOT / "js"), name="js")
