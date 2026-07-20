"""Composite segmented layers into a seamless looping frame sequence."""

from __future__ import annotations

import math
from io import BytesIO

import cv2
import numpy as np
from PIL import Image

from segment import segment_layers


def frame_transform(frame_index: int, frame_count: int, layer_index: int) -> dict[str, float]:
    phase = (2 * math.pi * frame_index) / frame_count
    # Stagger layers so objects move out of sync.
    phase += layer_index * 0.85
    sin = math.sin(phase)
    cos = math.cos(phase)
    sin2 = math.sin(phase * 2)
    amp = 6.0 + (layer_index % 3) * 1.5
    return {
        "dx": cos * amp * 0.55 + sin2 * 1.2,
        "dy": sin * amp,
        "rotate": sin * (1.8 + layer_index * 0.2),
        "scale_x": 1.0 + sin * 0.04,
        "scale_y": 1.0 - sin * 0.04,
    }


def _warp_layer(rgba: np.ndarray, transform: dict[str, float]) -> np.ndarray:
    h, w = rgba.shape[:2]
    cx, cy = w / 2.0, h / 2.0
    angle = transform["rotate"]
    scale = (transform["scale_x"] + transform["scale_y"]) / 2.0
    rot = cv2.getRotationMatrix2D((cx, cy), angle, scale)
    rot[0, 2] += transform["dx"]
    rot[1, 2] += transform["dy"]
    return cv2.warpAffine(
        rgba,
        rot,
        (w, h),
        flags=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(0, 0, 0, 0),
    )


def _apply_grain(rgb: np.ndarray, frame_index: int, amount: float = 14.0) -> np.ndarray:
    rng = np.random.default_rng(9973 + frame_index * 13)
    noise = rng.normal(0.0, amount, size=rgb.shape[:2]).astype(np.float32)
    out = rgb.astype(np.float32)
    out += noise[:, :, None]
    return np.clip(out, 0, 255).astype(np.uint8)


def compose_frames(
    bgr: np.ndarray,
    frame_count: int = 16,
) -> tuple[list[bytes], int, int]:
    layers, paper_bgr, ink_pixels = segment_layers(bgr)
    if ink_pixels < 40 or not layers:
        return [], 0, ink_pixels

    h, w = bgr.shape[:2]
    paper_rgb = paper_bgr[::-1].astype(np.uint8)  # BGR → RGB triple
    frames_png: list[bytes] = []

    for i in range(frame_count):
        canvas = np.zeros((h, w, 3), dtype=np.uint8)
        canvas[:, :] = paper_rgb

        for li, layer in enumerate(layers):
            transform = frame_transform(i, frame_count, li)
            warped = _warp_layer(layer, transform)
            alpha = warped[:, :, 3:4].astype(np.float32) / 255.0
            color = warped[:, :, 0:3].astype(np.float32)
            canvas = (
                color * alpha + canvas.astype(np.float32) * (1.0 - alpha)
            ).astype(np.uint8)

        canvas = _apply_grain(canvas, i)
        frames_png.append(_encode_png(canvas))

    return frames_png, len(layers), ink_pixels


def _encode_png(rgb: np.ndarray) -> bytes:
    image = Image.fromarray(rgb, mode="RGB")
    buf = BytesIO()
    image.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def decode_image_bytes(data: bytes) -> np.ndarray:
    arr = np.frombuffer(data, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if bgr is None:
        raise ValueError("Could not decode image")
    return bgr
