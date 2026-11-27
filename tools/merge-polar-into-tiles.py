#!/usr/bin/env python3
"""把 ETOPO1 极冠按经度扇区并入 z5/z6/z7 最南瓦片。"""
from __future__ import annotations

import argparse
import json
import math
import runpy
from pathlib import Path

import numpy as np
from PIL import Image

from terrain_alpha import clean_rgba

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "terrain"
MANIFEST = OUT / "tiles.json"


def smooth(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def sample(rgb: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    h, w = rgb.shape[:2]
    x = np.clip(x, 0, w - 1 - 1e-6)
    y = np.clip(y, 0, h - 1 - 1e-6)
    x0 = np.floor(x).astype(np.int32)
    y0 = np.floor(y).astype(np.int32)
    fx = (x - x0)[..., None]
    fy = (y - y0)[..., None]
    return (
        rgb[y0, x0] * (1 - fx) * (1 - fy)
        + rgb[y0, x0 + 1] * fx * (1 - fy)
        + rgb[y0 + 1, x0] * (1 - fx) * fy
        + rgb[y0 + 1, x0 + 1] * fx * fy
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--polar-size", type=int, default=2048)
    ap.add_argument("--px-m", type=float, default=2600.0)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    common = runpy.run_path(str(ROOT / "tools" / "build-polar-cap.py"))
    edge = -math.degrees(math.atan(math.sinh(math.pi)))
    radial_deg = edge + 90
    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    tiles = [
        t
        for t in doc["tiles"]
        if t.get("tile")
        and str(t.get("group", "")).startswith("world-z")
        and t["bounds"]["south"] <= edge + 1e-4
        and t["bounds"]["north"] > edge + 0.01
    ]
    if not tiles:
        raise SystemExit("清单里没有可扩展的南极瓦片")
    print(f"南极瓦片 {len(tiles)} 块；Mercator 外缘 {edge:.8f}°")
    if args.dry_run:
        for t in tiles:
            print(t["file"])
        return

    lats, lngs, elev = common["load_grid"]()
    grid = common["reproject"](lats, lngs, elev, args.polar_size, edge)
    rgb = common["shade"](grid, args.px_m)
    c = (args.polar_size - 1) / 2
    rho_edge = 2 * math.tan(math.radians(radial_deg) / 2)

    for t in tiles:
        path = OUT / "tiles" / t["file"]
        im = Image.open(path).convert("RGBA")
        edge_y = int(t.get("polarEdgeY", im.height))
        im = im.crop((0, 0, im.width, edge_y))
        w, h0 = im.size
        span = t["bounds"]["east"] - t["bounds"]["west"]
        polar_h = max(64, ((round(w * radial_deg / span) + 63) // 64) * 64)
        yy = np.arange(polar_h, dtype=np.float64)[:, None]
        xx = np.arange(w, dtype=np.float64)[None, :]
        r = 1 - yy / max(1, polar_h - 1)
        lat = -90 + radial_deg * r
        rho = 2 * np.tan(np.radians(90 + lat) / 2)
        pr = rho / rho_edge
        angle = np.radians(t["bounds"]["west"] + (xx + 0.5) / w * span)
        px = c + pr * (args.polar_size / 2) * np.cos(angle)
        py = c + pr * (args.polar_size / 2) * np.sin(angle)
        cap = sample(rgb, px, py)

        base = np.asarray(im, dtype=np.float64)
        bottom = base[-1:, :, :]
        blend = smooth(yy / max(1, round(polar_h * common["POLAR_EDGE_BLEND"])))
        cap = bottom[..., :3] * (1 - blend[..., None]) + cap * blend[..., None]
        alpha = bottom[..., 3] * (1 - blend) + 255 * blend
        polar = np.dstack([np.clip(cap, 0, 255), np.clip(alpha, 0, 255)]).astype(np.uint8)
        out = Image.fromarray(np.vstack([np.asarray(im), polar]), "RGBA")
        Image.fromarray(clean_rgba(np.asarray(out)), "RGBA").save(path, "WEBP", quality=args.quality, method=6, exact=True)

        t["width"] = w
        t["height"] = out.height
        t["bounds"]["south"] = -90
        t["polarEdgeLat"] = edge
        t["polarEdgeY"] = h0
        t["source"] = str(t.get("source", "")) + "; polar: NOAA ETOPO1"
        print(f"{t['file']}  {w}x{out.height}  +{polar_h}px")

    total = 0
    counts: dict[int, dict] = {}
    for t in doc["tiles"]:
        p = OUT / "tiles" / t["file"]
        if not p.exists():
            continue
        n = p.stat().st_size
        t["bytes"] = n
        total += n
        c = counts.setdefault(int(t["zoom"]), {"zoom": int(t["zoom"]), "tiles": 0, "bytes": 0})
        c["tiles"] += 1
        c["bytes"] += n
    doc["totalBytes"] = total
    doc["counts"] = [counts[k] for k in sorted(counts)]
    MANIFEST.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"清单已更新；地形总量 {total / 1048576:.2f}MB")


if __name__ == "__main__":
    main()
