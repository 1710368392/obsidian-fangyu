#!/usr/bin/env python3
"""用 ETOPO1 冰面高程重绘南极陆区，并重建极区扇区。"""
from __future__ import annotations

import argparse
import json
import math
import runpy
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from terrain_alpha import clean_rgba
from terrain_lighting import FIXED_LIGHT_ALTITUDE, FIXED_LIGHT_AZIMUTH

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "terrain"
MANIFEST = OUT / "tiles.json"
CACHE = Path(tempfile.gettempdir()) / "fy-polar"
CSV = CACHE / "etopo_antarctic_60.csv"
URL = (
    "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv"
    "?altitude%5B(-90):4:(-60)%5D%5B(-180):4:(180)%5D"
)
EDGE = -math.degrees(math.atan(math.sinh(math.pi)))
TERRAIN = runpy.run_path(str(ROOT / "tools" / "build-terrain.py"))
POLAR = runpy.run_path(str(ROOT / "tools" / "build-polar-cap.py"))
MERGE = runpy.run_path(str(ROOT / "tools" / "merge-polar-into-tiles.py"))
LAND_RGB = TERRAIN["LAND_RGB"]
ACCENT = TERRAIN["ACCENT"]
EARTH_M = TERRAIN["EARTH_M"]


def smooth(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def load_grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    if not CSV.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"下载 ETOPO1 南极带 → {CSV}")
        with urllib.request.urlopen(URL, timeout=900) as r, CSV.open("wb") as f:
            while True:
                chunk = r.read(1 << 20)
                if not chunk:
                    break
                f.write(chunk)
    d = np.loadtxt(CSV, delimiter=",", skiprows=2, dtype=np.float32)
    lat = np.unique(d[:, 0])
    lng = np.unique(d[:, 1])
    return lat, lng, d[:, 2].reshape(len(lat), len(lng))


def sample_grid(lat: np.ndarray, lng: np.ndarray, lats: np.ndarray, lngs: np.ndarray, elev: np.ndarray) -> np.ndarray:
    li = np.clip((lat - lats[0]) / (lats[1] - lats[0]), 0, len(lats) - 1 - 1e-6)
    gi = np.clip((lng - lngs[0]) / (lngs[1] - lngs[0]), 0, len(lngs) - 1 - 1e-6)
    l0 = np.floor(li).astype(np.int32)
    g0 = np.floor(gi).astype(np.int32)
    fl = li - l0
    fg = gi - g0
    return (
        elev[l0, g0] * (1 - fl) * (1 - fg)
        + elev[l0, g0 + 1] * (1 - fl) * fg
        + elev[l0 + 1, g0] * fl * (1 - fg)
        + elev[l0 + 1, g0 + 1] * fl * fg
    )


def merc_elev(bounds: dict, size: int, lats: np.ndarray, lngs: np.ndarray, elev: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    rows = (np.arange(size, dtype=np.float64) + 0.5) * (2048 / size)
    n = 256 * (2 ** int(bounds.get("zoom", 7)))
    y0 = int(bounds["tileY"]) * 256
    world_rows = rows + y0
    lat = np.degrees(np.arctan(np.sinh(math.pi - 2 * math.pi * world_rows / n)))
    lng = bounds["west"] + (np.arange(size, dtype=np.float64) + 0.5) / size * (bounds["east"] - bounds["west"])
    return sample_grid(lat[:, None], lng[None, :], lats, lngs, elev), lat


def antarctic_shade(elev: np.ndarray, z: int, tile_y: int, norm: tuple[float, float] | None = None, stats: bool = False):
    size = elev.shape[0]
    n = 256 * (2 ** z)
    rows = (np.arange(size, dtype=np.float64) + 0.5) * (2048 / size) + tile_y * 256
    lat = np.degrees(np.arctan(np.sinh(math.pi - 2 * math.pi * rows / n)))
    px_m = EARTH_M / n * np.cos(np.radians(lat))
    land = np.maximum(elev, 0)
    zf = 2.2 * 1.35 ** (9 - z)
    dzdy, dzdx = np.gradient(land * zf)
    dzdx /= px_m[:, None]
    dzdy /= px_m[:, None]
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, dzdy)

    def one(az_deg: float, alt_deg: float) -> np.ndarray:
        az, alt = math.radians(az_deg), math.radians(alt_deg)
        return math.sin(alt) * np.cos(slope) + math.cos(alt) * np.sin(slope) * np.cos(az - aspect)

    hs = one(FIXED_LIGHT_AZIMUTH, FIXED_LIGHT_ALTITUDE)
    landm = land > 0
    if stats:
        vals = hs[landm]
        return vals[:: max(1, vals.size // 120_000)] if vals.size else vals
    if not landm.any():
        return np.broadcast_to(LAND_RGB, (*elev.shape, 3)).astype(np.uint8).copy()
    lo, hi = norm if norm else tuple(np.percentile(hs[landm], (2, 98)))
    t = np.clip((hs - lo) / max(1e-6, hi - lo), 0, 1) ** 1.05
    t = np.asarray(Image.fromarray((t * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.8)), dtype=np.float32) / 255
    stops_e = np.array([0, 500, 1500, 3000, 5000], dtype=np.float32)
    stops_c = np.array(
        [[250, 250, 243], [248, 244, 233], [240, 230, 210], [228, 208, 178], [205, 180, 145]],
        dtype=np.float32,
    )
    rgb = np.stack([np.interp(land, stops_e, stops_c[:, i]) for i in range(3)], axis=-1)
    rgb *= (0.58 + 0.42 * t)[..., None]
    steep = np.clip((slope - math.radians(12)) / math.radians(20), 0, 1)
    rgb = rgb * (1 - 0.18 * steep[..., None]) + ACCENT * (0.18 * steep[..., None])
    flat = np.clip((math.radians(3) - slope) / math.radians(3), 0, 1)
    rgb = rgb * (1 - 0.08 * flat[..., None]) + LAND_RGB * (0.08 * flat[..., None])
    return np.clip(rgb, 0, 255).astype(np.uint8)


def polar_shade(grid: np.ndarray, px_m: float) -> np.ndarray:
    land = np.maximum(grid, 0)
    dzdy, dzdx = np.gradient(land)
    dzdx /= px_m
    dzdy /= px_m
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, dzdy)

    def one(az_deg: float, alt_deg: float) -> np.ndarray:
        az, alt = math.radians(az_deg), math.radians(alt_deg)
        return math.sin(alt) * np.cos(slope) + math.cos(alt) * np.sin(slope) * np.cos(az - aspect)

    hs = one(FIXED_LIGHT_AZIMUTH, FIXED_LIGHT_ALTITUDE)
    lo, hi = np.percentile(hs[land > 0], (2, 98))
    t = np.clip((hs - lo) / max(1e-6, hi - lo), 0, 1) ** 1.05
    t = np.asarray(Image.fromarray((t * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.7)), dtype=np.float32) / 255
    e = land * np.clip(slope / math.radians(7), 0, 1)
    stops_e = np.array([0, 500, 1500, 3000, 5000], dtype=np.float32)
    stops_c = np.array(
        [[250, 250, 243], [248, 244, 233], [240, 230, 210], [228, 208, 178], [205, 180, 145]],
        dtype=np.float32,
    )
    rgb = np.stack([np.interp(e, stops_e, stops_c[:, i]) for i in range(3)], axis=-1)
    rgb *= (0.82 + 0.18 * t)[..., None]
    steep = np.clip((slope - math.radians(10)) / math.radians(20), 0, 1)
    rgb = rgb * (1 - 0.16 * steep[..., None]) + ACCENT * (0.16 * steep[..., None])
    return np.clip(rgb, 0, 255)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--work-size", type=int, default=1024)
    ap.add_argument("--polar-size", type=int, default=2048)
    ap.add_argument("--polar-px-m", type=float, default=1200.0)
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
        if t.get("polarEdgeY"):
            b["south"] = EDGE
        if b["south"] >= -60:
            continue
        if not TERRAIN["block_has_land"](b, boxes):
            continue
        candidates.append(t)
    print(f"南极候选瓦片 {len(candidates)} 块")
    if args.dry_run:
        for t in candidates:
            print(t["file"])
        return

    lats, lngs, elev = load_grid()
    stats: list[np.ndarray] = []
    for t in candidates:
        b = dict(t["bounds"])
        if t.get("polarEdgeY"):
            b["south"] = EDGE
        b["zoom"] = int(t["zoom"])
        b["tileY"] = int(t["tileY"])
        grid, lat = merc_elev(b, args.work_size, lats, lngs, elev)
        mask = np.asarray(TERRAIN["land_mask"](args.work_size, args.work_size, b, ROOT / "data" / "world-outline-10m.json", ROOT / "data" / "china-outline.json", False, False))
        vals = antarctic_shade(grid, int(t["zoom"]), int(t["tileY"]), stats=True)
        if vals.size:
            stats.append(vals[:: max(1, vals.size // 40_000)])
    allv = np.concatenate(stats) if stats else np.array([0.0, 1.0])
    norm = tuple(float(x) for x in np.percentile(allv, (2, 98)))
    print(f"南极阴影归一化 {norm[0]:.4f}..{norm[1]:.4f}")

    polar_grid = POLAR["reproject"](lats, lngs, elev, args.polar_size, EDGE)
    polar_rgb = polar_shade(polar_grid, args.polar_px_m)
    c = (args.polar_size - 1) / 2
    rho_edge = 2 * math.tan(math.radians(EDGE + 90) / 2)

    for t in candidates:
        path = OUT / "tiles" / t["file"]
        im = Image.open(path).convert("RGBA")
        edge_y = int(t.get("polarEdgeY", im.height))
        im = im.crop((0, 0, im.width, edge_y))
        orig = im.resize((args.work_size, args.work_size), Image.Resampling.LANCZOS)
        orig_arr = np.asarray(orig, dtype=np.float32)
        b = dict(t["bounds"])
        if t.get("polarEdgeY"):
            b["south"] = EDGE
        b["zoom"] = int(t["zoom"])
        b["tileY"] = int(t["tileY"])
        grid, lat = merc_elev(b, args.work_size, lats, lngs, elev)
        rgb = antarctic_shade(grid, int(t["zoom"]), int(t["tileY"]), norm).astype(np.float32)
        mask = np.asarray(TERRAIN["land_mask"](args.work_size, args.work_size, b, ROOT / "data" / "world-outline-10m.json", ROOT / "data" / "china-outline.json", False, False), dtype=np.float32)
        weight = smooth((-60 - lat) / 2)[:, None]
        out_arr = orig_arr.copy()
        out_arr[..., :3] = rgb * weight[..., None] + orig_arr[..., :3] * (1 - weight[..., None])
        out_arr[..., 3] = mask * weight + orig_arr[..., 3] * (1 - weight)
        base = Image.fromarray(np.clip(out_arr, 0, 255).astype(np.uint8), "RGBA").resize((im.width, im.height), Image.Resampling.LANCZOS)

        if t.get("polarEdgeY"):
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
            t["height"] = out.height
        else:
            out = base
        Image.fromarray(clean_rgba(np.asarray(out)), "RGBA").save(path, "WEBP", quality=args.quality, method=6, exact=True)
        t["source"] = "NOAA ETOPO1 Ice Surface; hillshade generated for Fangyu"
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
    print(f"已重绘 {len(candidates)} 块；地形总量 {total / 1048576:.2f}MB")


if __name__ == "__main__":
    main()
