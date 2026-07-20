"""Ink-mask segmentation into object layers via connected components."""

from __future__ import annotations

import cv2
import numpy as np

MIN_AREA = 80
MAX_AREA_RATIO = 0.55


def estimate_paper_rgb(bgr: np.ndarray) -> np.ndarray:
    h, w = bgr.shape[:2]
    samples = np.array(
        [
            bgr[0, 0],
            bgr[0, w - 1],
            bgr[h - 1, 0],
            bgr[h - 1, w - 1],
        ],
        dtype=np.float32,
    )
    return samples.mean(axis=0)


def ink_mask(bgr: np.ndarray, paper_rgb: np.ndarray | None = None) -> np.ndarray:
    if paper_rgb is None:
        paper_rgb = estimate_paper_rgb(bgr)

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    paper_gray = float(
        0.114 * paper_rgb[0] + 0.587 * paper_rgb[1] + 0.299 * paper_rgb[2]
    )
    # Ink is darker / farther from paper than typical shading.
    diff = np.abs(bgr.astype(np.float32) - paper_rgb.reshape(1, 1, 3)).sum(axis=2)
    mask = ((gray < min(236, paper_gray - 12)) | (diff > 40)).astype(np.uint8) * 255

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel, iterations=1)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel, iterations=1)
    return mask


def segment_layers(bgr: np.ndarray) -> tuple[list[np.ndarray], np.ndarray, int]:
    """
    Returns RGBA layers (uint8), paper BGR color, and total ink pixel count.
    """
    paper = estimate_paper_rgb(bgr)
    mask = ink_mask(bgr, paper)
    ink_pixels = int(np.count_nonzero(mask))

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    h, w = mask.shape
    max_area = int(h * w * MAX_AREA_RATIO)

    layers: list[np.ndarray] = []
    for label in range(1, num_labels):
        area = int(stats[label, cv2.CC_STAT_AREA])
        if area < MIN_AREA or area > max_area:
            continue

        layer_mask = labels == label
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        rgba[layer_mask, 0:3] = bgr[layer_mask][:, ::-1]  # BGR → RGB
        rgba[layer_mask, 3] = 255
        layers.append(rgba)

    # Largest first so background-ish blobs render under smaller marks if overlap.
    layers.sort(key=lambda layer: int(np.count_nonzero(layer[:, :, 3])), reverse=True)

    if not layers and ink_pixels >= MIN_AREA:
        # Fallback: single full ink layer.
        rgba = np.zeros((h, w, 4), dtype=np.uint8)
        ink = mask > 0
        rgba[ink, 0:3] = bgr[ink][:, ::-1]
        rgba[ink, 3] = 255
        layers.append(rgba)

    paper_bgr = paper.astype(np.uint8)
    return layers, paper_bgr, ink_pixels
