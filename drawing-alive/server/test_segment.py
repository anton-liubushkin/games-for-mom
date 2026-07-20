"""Run: python test_segment.py (from server/)."""

from __future__ import annotations

import numpy as np

from layers_animate import compose_frames, frame_transform
from segment import segment_layers


def make_drawing() -> np.ndarray:
    img = np.full((128, 128, 3), 250, dtype=np.uint8)
    # Two separate dark blobs.
    img[30:50, 20:45] = (40, 40, 40)
    img[70:95, 80:110] = (20, 60, 90)
    return img


def main() -> None:
    bgr = make_drawing()
    layers, paper, ink = segment_layers(bgr)
    assert ink > 100, ink
    assert len(layers) >= 2, len(layers)

    t0 = frame_transform(0, 16, 0)
    tN = frame_transform(16, 16, 0)
    assert abs(t0["dx"] - tN["dx"]) < 1e-9
    assert abs(t0["dy"] - tN["dy"]) < 1e-9

    frames, layer_count, ink_pixels = compose_frames(bgr, frame_count=8)
    assert layer_count >= 2
    assert ink_pixels > 100
    assert len(frames) == 8
    assert frames[0][:8] == b"\x89PNG\r\n\x1a\n"
    print("test_segment.py: ok")


if __name__ == "__main__":
    main()
