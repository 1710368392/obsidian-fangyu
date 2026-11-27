#!/usr/bin/env python3
"""用 Bedmap3 500m 冰面高程重绘南极瓦片与极区扇区。"""
from __future__ import annotations

import argparse
import json
import math
import os
import runpy
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

from terrain_alpha import clean_rgba

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "terrain"
MANIFEST = OUT / "tiles.json"
CACHE = Path(tempfile.gettempdir()) / "fy-polar"
DEM = CACHE / "bm3_surface.tif"
URL = (
    "https://ramadda.data.bas.ac.uk/repository/entry/get/bm3_surface.tif"
    "?entryid=synth%3A2d0e4791-8e20-46a3-80e4-f5f6716025d2%3AL2JtM19zdXJmYWNlLnRpZg%3D%3D"
)
EDGE = -math.degrees(math.atan(math.sinh(math.pi)))
COMMON = runpy.run_path(str(ROOT / "tools" / "rebuild-antarctic-terrain.py"))
TERRAIN = COMMON["TERRAIN"]
MERGE = COMMON["MERGE"]
POLAR = COMMON["POLAR"]
A = 6378137.0
E = math.sqrt(0.00669437999014)
K0 = 1.0
STEREO_Q = math.sqrt((1 + E) ** (1 + E) * (1 - E) ** (1 - E))
X0 = -3333500.0
Y0 = 3333500.0
STEP = 500.0


def smooth(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def load_dem() -> np.ndarray:
    if not DEM.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"下载 Bedmap3 surface → {DEM}")
        with urllib.request.urlopen(URL, timeout=900) as r, DEM.open("wb") as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
    Image.MAX_IMAGE_PIXELS = None
    with Image.open(DEM) as image:
        return np.asarray(image, dtype=np.float32)


def project(lat: np.ndarray, lng: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    t = np.tan(np.radians(90 + lat) / 2)
    rho = 2 * A * K0 * t / STEREO_Q
    return rho * np.sin(np.radians(lng)), rho * np.cos(np.radians(lng))


def sample_dem(dem: np.ndarray, lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
    x, y = project(lat, lng)
    col = (x - X0) / STEP - 0.5
    row = (Y0 - y) / STEP - 0.5
    valid = (col >= 0) & (row >= 0) & (col <= dem.shape[1] - 1) & (row <= dem.shape[0] - 1)
    col = np.clip(col, 0, dem.shape[1] - 1 - 1e-6)
    row = np.clip(row, 0, dem.shape[0] - 1 - 1e-6)
    c0 = np.floor(col).astype(np.int32)
    r0 = np.floor(row).astype(np.int32)
    fc = col - c0
    fr = row - r0
    v00 = dem[r0, c0]
    v10 = dem[r0, c0 + 1]
    v01 = dem[r0 + 1, c0]
    v11 = dem[r0 + 1, c0 + 1]
    good = (v00 > -9998) & (v10 > -9998) & (v01 > -9998) & (v11 > -9998)
    v00 = np.where(good, v00, 0)
    v10 = np.where(good, v10, 0)
    v01 = np.where(good, v01, 0)
    v11 = np.where(good, v11, 0)
    out = v00 * (1 - fc) * (1 - fr) + v10 * fc * (1 - fr) + v01 * (1 - fc) * fr + v11 * fc * fr
    return np.where(valid & good, out, 0)


def merc_elev(
    dem: np.ndarray,
    bounds: dict,
    width: int,
    height: int,
    source_width: int = 2048,
    source_height: int = 2048,
) -> tuple[np.ndarray, np.ndarray]:
    rows = (np.arange(height, dtype=np.float64) + 0.5) * (source_height / height)
    n = 256 * (2 ** int(bounds["zoom"]))
    world_rows = rows + int(bounds["tileY"]) * 256
    lat = np.degrees(np.arctan(np.sinh(math.pi - 2 * math.pi * world_rows / n)))
    lng = bounds["west"] + (np.arange(width, dtype=np.float64) + 0.5) / width * (bounds["east"] - bounds["west"])
    return sample_dem(dem, lat[:, None], lng[None, :]), lat


def merc_block(dem: np.ndarray, tile: dict, work_size: int, halo: int) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
    z = int(tile["zoom"])
    n = 2 ** z
    x0 = int(tile["tileX"])
    y0 = int(tile["tileY"])
    size = int(tile["tilesX"])
    px0 = max(0, x0 - halo)
    py0 = max(0, y0 - halo)
    px1 = min(n, x0 + size + halo)
    py1 = min(n, y0 + size + halo)
    bounds = TERRAIN["tile_bounds"](z, px0, py0, px1 - px0, py1 - py0)
    bounds["zoom"] = z
    bounds["tileY"] = py0
    expanded_w = max(work_size, round(work_size * (px1 - px0) / size))
    expanded_h = max(work_size, round(work_size * (py1 - py0) / size))
    grid, lat = merc_elev(
        dem, bounds, expanded_w, expanded_h, (px1 - px0) * 256, (py1 - py0) * 256
    )
    left = round(work_size * (x0 - px0) / size)
    top = round(work_size * (y0 - py0) / size)
    return grid, lat, (left, top)


def polar_grid(dem: np.ndarray, size: int) -> np.ndarray:
    c = (size - 1) / 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    dx = (xx - c) / (size / 2)
    dy = (yy - c) / (size / 2)
    rho = np.hypot(dx, dy) * 2 * math.tan(math.radians(EDGE + 90) / 2)
    lat = 2 * np.degrees(np.arctan(rho / 2)) - 90
    lng = np.degrees(np.arctan2(dy, dx))
    return sample_dem(dem, lat, lng)


def save_webp_atomic(image: Image.Image, path: Path, quality: int) -> None:
    tmp = path.with_name(f".{path.stem}-{os.getpid()}.tmp")
    try:
        image = Image.fromarray(clean_rgba(np.asarray(image.convert("RGBA"))), "RGBA")
        image.save(tmp, "WEBP", quality=quality, method=6, exact=True)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def touches_polar_edge(tile: dict) -> bool:
    return tile.get("polarEdgeY") is not None or abs(float(tile["bounds"]["south"]) - EDGE) < 1e-6


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work-size", type=int, default=1024)
    ap.add_argument("--halo", type=int, default=2)
    ap.add_argument("--polar-size", type=int, default=2048)
    ap.add_argument("--polar-px-m", type=float, default=650.0)
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    boxes = TERRAIN["load_land_boxes"](ROOT / "data" / "world-outline-10m.json")
    candidates = []
    for t in doc["tiles"]:
        if not t.get("tile") or not str(t.get("group", "")).startswith("world-z"):
            continue
        b = dict(t["bounds"])
        if touches_polar_edge(t):
            b["south"] = EDGE
        if b["south"] >= -60:
            continue
        if not TERRAIN["block_has_land"](b, boxes):
            continue
        candidates.append(t)
    print(f"Bedmap3 南极候选瓦片 {len(candidates)} 块")
    if args.dry_run:
        for t in candidates:
            print(t["file"])
        return

    dem = load_dem()
    print(f"DEM {dem.shape[1]}x{dem.shape[0]}，南极点 {dem[6667, 6667]:.0f}m")
    stats: list[np.ndarray] = []
    for t in candidates:
        grid, _, _ = merc_block(dem, t, args.work_size, args.halo)
        py0 = max(0, int(t["tileY"]) - args.halo)
        vals = COMMON["antarctic_shade"](grid, int(t["zoom"]), py0, stats=True)
        if vals.size:
            stats.append(vals[:: max(1, vals.size // 40_000)])
    allv = np.concatenate(stats) if stats else np.array([0.0, 1.0])
    norm = tuple(float(x) for x in np.percentile(allv, (2, 98)))
    print(f"南极阴影归一化 {norm[0]:.4f}..{norm[1]:.4f}")

    grid = polar_grid(dem, args.polar_size)
    polar_rgb = COMMON["polar_shade"](grid, args.polar_px_m)
    c = (args.polar_size - 1) / 2
    rho_edge = 2 * math.tan(math.radians(EDGE + 90) / 2)

    for t in candidates:
        path = OUT / "tiles" / t["file"]
        with Image.open(path) as source:
            im = source.convert("RGBA")
        edge_y = int(t.get("polarEdgeY", im.height))
        im = im.crop((0, 0, im.width, edge_y))
        orig = im.resize((args.work_size, args.work_size), Image.Resampling.LANCZOS)
        orig_arr = np.asarray(orig, dtype=np.float32)
        b = dict(t["bounds"])
        if touches_polar_edge(t):
            b["south"] = EDGE
        grid, lat_full, (left, top) = merc_block(dem, t, args.work_size, args.halo)
        py0 = max(0, int(t["tileY"]) - args.halo)
        rgb = COMMON["antarctic_shade"](grid, int(t["zoom"]), py0, norm)
        rgb = rgb[top:top + args.work_size, left:left + args.work_size]
        lat = lat_full[top:top + args.work_size]
        mask = np.asarray(
            TERRAIN["land_mask"](
                args.work_size,
                args.work_size,
                b,
                ROOT / "data" / "world-outline-10m.json",
                ROOT / "data" / "china-outline.json",
                False,
                False,
            ),
            dtype=np.float32,
        )
        weight = smooth((-60 - lat) / 2)[:, None]
        out_arr = orig_arr.copy()
        out_arr[..., :3] = rgb * weight[..., None] + orig_arr[..., :3] * (1 - weight[..., None])
        out_arr[..., 3] = mask * weight + orig_arr[..., 3] * (1 - weight)
        base = Image.fromarray(np.clip(out_arr, 0, 255).astype(np.uint8), "RGBA").resize(
            (im.width, im.height), Image.Resampling.LANCZOS
        )

        if touches_polar_edge(t):
            w, h0 = base.size
            span = t["bounds"]["east"] - t["bounds"]["west"]
            polar_h = max(64, ((round(w * (EDGE + 90) / span) + 63) // 64) * 64)
            yy = np.arange(polar_h, dtype=np.float64)[:, None]
            xx = np.arange(w, dtype=np.float64)[None, :]
            r = 1 - yy / max(1, polar_h - 1)
            plat = -90 + (EDGE + 90) * r
            rho = 2 * np.tan(np.radians(90 + plat) / 2)
            pr = rho / rho_edge
            angle = np.radians(t["bounds"]["west"] + (xx + 0.5) / w * span)
            px = c + pr * (args.polar_size / 2) * np.cos(angle)
            py = c + pr * (args.polar_size / 2) * np.sin(angle)
            cap = MERGE["sample"](polar_rgb, px, py)
            bottom = np.asarray(base, dtype=np.float64)[-1:, :, :]
            blend = smooth(yy / max(1, round(polar_h * POLAR["POLAR_EDGE_BLEND"])))
            cap = bottom[..., :3] * (1 - blend[..., None]) + cap * blend[..., None]
            alpha = bottom[..., 3] * (1 - blend) + 255 * blend
            polar = np.dstack([np.clip(cap, 0, 255), np.clip(alpha, 0, 255)]).astype(np.uint8)
            out = Image.fromarray(np.vstack([np.asarray(base), polar]), "RGBA")
            t["bounds"]["south"] = -90
            t["polarEdgeLat"] = EDGE
            t["polarEdgeY"] = h0
            t["height"] = out.height
        else:
            out = base
        save_webp_atomic(out, path, args.quality)
        t["source"] = "Bedmap3 surface (500m, EPSG:3031, CC BY 4.0); hillshade generated for Fangyu"
        t["license"] = "CC BY 4.0; data DOI 10.5285/2d0e4791-8e20-46a3-80e4-f5f6716025d2"
        print(t["file"])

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
    print(f"已用 Bedmap3 重绘 {len(candidates)} 块；地形总量 {total / 1048576:.2f}MB")


if __name__ == "__main__":
    main()
