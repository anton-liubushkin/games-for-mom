#!/usr/bin/env python3
"""Bake a position-accurate CFDE terrain background from war3map.w3e + geometry.

war3mapMap.blp on this map is cover art, not a minimap — so we reconstruct
terrain from tile ground types, cliff lips, shadow map, trees, and wall doodads.
Output is aligned to browser world space (playable crop, Y-flipped).
"""
from __future__ import annotations

import json
import math
import struct
from pathlib import Path

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
EXTRACT = ROOT / "_ref" / "extract"
OUT = ROOT / "assets" / "map"
GEO_PATH = ROOT / "data" / "cfde-map-geometry.json"

GROUND_RGB = {
    "Zdtr": (92, 78, 52),
    "Adrt": (108, 92, 58),
    "Agrs": (62, 102, 48),
    "Arck": (88, 86, 78),
    "Agrd": (74, 110, 52),
    "Avin": (48, 78, 42),
    "Adrg": (70, 96, 50),
    "Alvd": (58, 88, 46),
    "Vstp": (120, 108, 78),
    "Nice": (55, 95, 70),
}
CLIFF_DARK = (42, 38, 30)
WALL_FILL = (78, 66, 48, 230)
WALL_EDGE = (32, 28, 22, 255)
# WC3 wall doodad length ≈ 256 wu; thickness ≈ 64 wu.
WALL_HALF_LEN = 128
WALL_HALF_THICK = 36


def parse_w3e(path: Path):
    data = path.read_bytes()
    assert data[:4] == b"W3E!"
    off = 8
    off += 1  # tileset
    off += 4  # custom flag
    ng = struct.unpack_from("<i", data, off)[0]
    off += 4
    grounds = [data[off + i * 4 : off + i * 4 + 4].decode("ascii") for i in range(ng)]
    off += 4 * ng
    nc = struct.unpack_from("<i", data, off)[0]
    off += 4
    off += 4 * nc  # cliff ids
    width = struct.unpack_from("<i", data, off)[0]
    off += 4
    height = struct.unpack_from("<i", data, off)[0]
    off += 4
    ox = struct.unpack_from("<f", data, off)[0]
    off += 4
    oy = struct.unpack_from("<f", data, off)[0]
    off += 4
    points = []
    for i in range(width * height):
        b = data[off + i * 7 : off + (i + 1) * 7]
        gh = struct.unpack_from("<H", b, 0)[0]
        water = struct.unpack_from("<H", b, 2)[0]
        flags_tex = b[4]
        detail = b[5]
        cliff_layer = b[6]
        gtex = flags_tex & 0x0F
        layer = cliff_layer >> 4
        height_wu = (gh - 0x2000) / 4.0
        points.append((height_wu, gtex, layer, water, detail))
    return grounds, width, height, ox, oy, points


def bake(out_width: int = 2560) -> Path:
    geo = json.loads(GEO_PATH.read_text())
    play = geo["playable"]
    grounds, W, H, ox, oy, points = parse_w3e(EXTRACT / "war3map.w3e")
    tw, th = W - 1, H - 1
    px_per_tile = 16

    full = Image.new("RGB", (tw * px_per_tile, th * px_per_tile))
    fp = full.load()
    hs = sorted(p[0] for p in points)
    hlo = hs[int(len(hs) * 0.05)]
    hhi = hs[int(len(hs) * 0.95)]

    def sample(tx: int, ty: int):
        tx = max(0, min(W - 1, tx))
        ty = max(0, min(H - 1, ty))
        return points[ty * W + tx]

    for ty in range(th):
        for tx in range(tw):
            corners = [sample(tx + dx, ty + dy) for dx, dy in ((0, 0), (1, 0), (0, 1), (1, 1))]
            votes: dict[int, int] = {}
            for _, g, *_ in corners:
                votes[g] = votes.get(g, 0) + 1
            gtex = max(votes, key=votes.get)
            gid = grounds[gtex] if gtex < len(grounds) else "Agrs"
            base = list(GROUND_RGB.get(gid, (62, 102, 48)))
            layers = {c[2] for c in corners}
            cliff = len(layers) > 1
            avg_h = sum(c[0] for c in corners) / 4
            t = 0.0 if hhi == hlo else (avg_h - hlo) / (hhi - hlo)
            t = max(0.0, min(1.0, t))
            shade = 0.78 + 0.34 * t + 0.04 * (max(layers) % 4)
            color = [max(0, min(255, int(v * shade))) for v in base]
            if cliff:
                color = [int(color[i] * 0.45 + CLIFF_DARK[i] * 0.55) for i in range(3)]
            detail = corners[0][4]
            noise = ((detail * 37 + tx * 13 + ty * 29) & 7) - 3
            color = [max(0, min(255, v + noise)) for v in color]
            iy0 = (th - 1 - ty) * px_per_tile
            for yy in range(px_per_tile):
                for xx in range(px_per_tile):
                    n2 = ((xx * 7 + yy * 11 + tx + ty) & 3) - 1
                    fp[tx * px_per_tile + xx, iy0 + yy] = (
                        max(0, min(255, color[0] + n2)),
                        max(0, min(255, color[1] + n2)),
                        max(0, min(255, color[2] + n2)),
                    )

    def world_to_tile_x(wx: float) -> float:
        return (wx - ox) / 128.0

    def world_to_tile_y(wy: float) -> float:
        return (wy - oy) / 128.0

    tx0, tx1 = world_to_tile_x(play["minX"]), world_to_tile_x(play["maxX"])
    ty0, ty1 = world_to_tile_y(play["minY"]), world_to_tile_y(play["maxY"])
    left = int(tx0 * px_per_tile)
    right = int(tx1 * px_per_tile)
    top = int((th - ty1) * px_per_tile)
    bottom = int((th - ty0) * px_per_tile)
    terrain = full.crop((left, top, right, bottom)).filter(ImageFilter.GaussianBlur(0.55))

    pw, ph = terrain.size

    def to_img(wx: float, wy: float) -> tuple[float, float]:
        # Same as js/engine/map-geometry.js wc3ToBrowser, then scale to pixels.
        ix = (wx - play["minX"]) / play["width"] * pw
        iy = (play["maxY"] - wy) / play["height"] * ph
        return ix, iy

    overlay = Image.new("RGBA", terrain.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)

    lane_half_wu = 160
    lane_ys = sorted(geo["lanes"]["ys"])
    # Crown radius in world units (matches tree draw below).
    tree_crown_wu = 36
    # Keep crowns fully off the road (corridor + full crown diameter + pad).
    road_clear_wu = lane_half_wu + tree_crown_wu * 2 + 48

    def on_road(wy: float) -> bool:
        return any(abs(wy - ly) <= road_clear_wu for ly in lane_ys)

    def terrain_hash(x: int, y: int, seed: int = 0) -> int:
        value = ((x + 0x7ED55D16) * 0x85EBCA6B) & 0xFFFFFFFF
        value ^= ((y + seed + 0x165667B1) * 0xC2B2AE35) & 0xFFFFFFFF
        value ^= value >> 16
        return value & 0xFFFFFFFF

    # Midfield forest between inner city walls (lowland between the cities).
    # Prefer the field-facing (inner) fences ±2016.
    field_inner = [x for x in geo["walls"]["fenceXs"] if abs(abs(x) - 2016) < 1]
    if len(field_inner) >= 2:
        fx0, fx1 = min(field_inner), max(field_inner)
    else:
        fx0, fx1 = -2016, 2016
    forest_y0 = lane_ys[0] + road_clear_wu
    forest_y1 = lane_ys[1] - road_clear_wu
    if forest_y1 > forest_y0:
        a = to_img(fx0, forest_y1)
        b = to_img(fx1, forest_y0)
        draw.rectangle(
            [a[0], a[1], b[0], b[1]],
            fill=(18, 42, 16, 220),
        )
        # Soft canopy mottling — never into the road clear zone.
        step = 220
        for wx in range(int(fx0) + 80, int(fx1), step):
            for wy in range(int(forest_y0) + 60, int(forest_y1), step):
                if on_road(wy):
                    continue
                ix, iy = to_img(wx, wy)
                r = max(3.0, 48 / play["width"] * pw)
                draw.ellipse(
                    [ix - r, iy - r * 0.8, ix + r, iy + r * 0.8],
                    fill=(28, 58, 24, 120),
                )

    # Wall doodads: WC3 facing angles are inconsistent across typeIds, so orient
    # each piece by its fence line (shared X ⇒ N/S, shared Y ⇒ E/W).
    segments = geo["walls"]["segments"]
    snap = 32.0

    def wall_axis(seg: dict) -> tuple[float, float]:
        sx = round(seg["x"] / snap) * snap
        sy = round(seg["y"] / snap) * snap
        same_x = sum(1 for o in segments if abs(o["x"] - sx) <= snap)
        same_y = sum(1 for o in segments if abs(o["y"] - sy) <= snap)
        if same_x >= same_y:
            return 0.0, 1.0  # north-south (vertical fence)
        return 1.0, 0.0  # east-west (city top/bottom)

    for seg in segments:
        ax, ay = wall_axis(seg)
        nx, ny = -ay, ax
        hx, hy = WALL_HALF_LEN, WALL_HALF_THICK
        corners_w = [
            (seg["x"] + ax * hx + nx * hy, seg["y"] + ay * hx + ny * hy),
            (seg["x"] - ax * hx + nx * hy, seg["y"] - ay * hx + ny * hy),
            (seg["x"] - ax * hx - nx * hy, seg["y"] - ay * hx - ny * hy),
            (seg["x"] + ax * hx - nx * hy, seg["y"] + ay * hx - ny * hy),
        ]
        draw.polygon([to_img(x, y) for x, y in corners_w], fill=WALL_FILL, outline=WALL_EDGE)

    # Mid wall between road gates — doodads leave a gap here on each fence line.
    gate_clearance = 12
    major_fences = [-3552, -2016, 2016, 3552]
    for fx in major_fences:
        line_segs = [s for s in segments if abs(s["x"] - fx) <= snap]
        if not line_segs:
            continue
        y_lo = min(s["y"] for s in line_segs) - WALL_HALF_LEN
        y_hi = max(s["y"] for s in line_segs) + WALL_HALF_LEN
        # Solid span minus lane gates (WC3 Y grows up).
        cuts = [(y_lo, y_hi)]
        for ly in lane_ys:
            g0 = ly - lane_half_wu - gate_clearance
            g1 = ly + lane_half_wu + gate_clearance
            nxt = []
            for a0, a1 in cuts:
                if g1 <= a0 or g0 >= a1:
                    nxt.append((a0, a1))
                    continue
                if g0 > a0:
                    nxt.append((a0, g0))
                if g1 < a1:
                    nxt.append((g1, a1))
            cuts = nxt
        for y0, y1 in cuts:
            if y1 - y0 < 8:
                continue
            # Vertical fence strip in WC3 space.
            corners_w = [
                (fx - WALL_HALF_THICK, y0),
                (fx + WALL_HALF_THICK, y0),
                (fx + WALL_HALF_THICK, y1),
                (fx - WALL_HALF_THICK, y1),
            ]
            draw.polygon(
                [to_img(x, y) for x, y in corners_w],
                fill=WALL_FILL,
                outline=WALL_EDGE,
            )

    # Trees at exact doodad coordinates — never on the road / in the gates.
    tree_r = max(4.8, tree_crown_wu / play["width"] * pw)
    trees_drawn = 0
    trees_cleared = 0
    for tree in geo["trees"]:
        if on_road(tree["y"]):
            trees_cleared += 1
            continue
        ix, iy = to_img(tree["x"], tree["y"])
        r = tree_r
        draw.ellipse([ix - r, iy - r, ix + r, iy + r], fill=(26, 54, 24, 195))
        draw.ellipse(
            [ix - r * 0.5, iy - r * 0.5, ix + r * 0.5, iy + r * 0.5],
            fill=(38, 74, 34, 150),
        )
        trees_drawn += 1

    terrain_rgba = terrain.convert("RGBA")
    terrain_rgba = Image.alpha_composite(terrain_rgba, overlay)

    # Shadow map multiply for depth (same grid as tiles * 4).
    shd = (EXTRACT / "war3map.shd").read_bytes()
    shd_img = Image.frombytes("L", (528, 256), shd).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    shd_full = shd_img.resize(full.size, Image.Resampling.BILINEAR)
    shd_crop = shd_full.crop((left, top, right, bottom)).resize(
        terrain_rgba.size, Image.Resampling.BILINEAR
    )
    rgb = terrain_rgba.convert("RGB")
    dark = ImageEnhance.Brightness(rgb).enhance(0.64)
    final_rgb = Image.composite(dark, rgb, shd_crop.point(lambda v: min(255, int(v * 0.85) + 30)))

    # Seal dirt roads on top: filled jagged ribbon + rut + speckles (procedural
    # drawDirtRoads look, baked so painted-terrain mode keeps them).
    road_draw = ImageDraw.Draw(final_rgb)
    wu_to_py = ph / play["height"]
    edge_pad_wu = 14
    jitter_wu = 28
    step_wu = 48
    for lane_i, ly in enumerate(lane_ys):
        top_edge = []
        bot_edge = []
        sample = 0
        wx = int(play["minX"])
        end_x = int(play["maxX"])
        while True:
            j_top = (
                ((terrain_hash(sample, lane_i, 41) % 201) - 100) / 100.0
            ) * jitter_wu
            j_bot = (
                ((terrain_hash(sample, lane_i, 67) % 201) - 100) / 100.0
            ) * jitter_wu
            x_clamp = min(wx, end_x)
            top_edge.append(
                to_img(x_clamp, ly + lane_half_wu + edge_pad_wu + j_top)
            )
            bot_edge.append(
                to_img(x_clamp, ly - lane_half_wu - edge_pad_wu + j_bot)
            )
            if wx >= end_x:
                break
            wx += step_wu
            sample += 1
        ribbon = top_edge + bot_edge[::-1]
        # Dark outer lip, then dirt body.
        road_draw.polygon(ribbon, fill=(72, 56, 30))
        inset = max(1, int(round(6 * wu_to_py)))
        body = []
        for (ix, iy) in top_edge:
            body.append((ix, iy + inset))
        for (ix, iy) in bot_edge[::-1]:
            body.append((ix, iy - inset))
        road_draw.polygon(body, fill=(118, 92, 52))
        # No center rut / speckles — keep a clean dirt ribbon.

    aspect = play["width"] / play["height"]
    OUT.mkdir(parents=True, exist_ok=True)
    native_path = OUT / "cfde-terrain-exact-native.png"
    final_rgb.save(native_path, optimize=True)

    main_path = OUT / "cfde-terrain-exact.png"
    h = int(round(out_width / aspect))
    final_rgb.resize((out_width, h), Image.Resampling.LANCZOS).save(main_path, optimize=True)

    for w in (2048, 4096):
        hh = int(round(w / aspect))
        final_rgb.resize((w, hh), Image.Resampling.LANCZOS).save(
            OUT / f"cfde-terrain-exact-{w}.png", optimize=True
        )

    print(f"Wrote {main_path} ({out_width}x{h}), native {final_rgb.size}")
    print(
        f"tiles {tw}x{th}, grounds {grounds}, "
        f"walls {len(geo['walls']['segments'])}, "
        f"trees drawn {trees_drawn}, cleared from roads {trees_cleared}"
    )
    return main_path


if __name__ == "__main__":
    bake()
