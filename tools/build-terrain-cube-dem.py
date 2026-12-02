#!/usr/bin/env python3
"""Build Fangyu's Cube terrain directly from DEM with baked ocean."""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import runpy
import sys
import tempfile
from collections import OrderedDict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
TOOLS = ROOT / "tools"
sys.path.insert(0, str(TOOLS))
CUBE = runpy.run_path(str(TOOLS / "build-terrain-cube.py"))
TERRAIN = runpy.run_path(str(TOOLS / "build-terrain.py"))
from terrain_lighting import FIXED_LIGHT_ALTITUDE, FIXED_LIGHT_AZIMUTH, lighting_metadata
from terrain_palette import ACCENT, COAST_TRANSITION_M, LAND_RGB, PALETTE_ID, STOPS_C, STOPS_E, coast_sigma_px, coastal_blend
from terrain_water import build_masks, composite_water, load_water, ocean_color, selected_water

EARTH_R = 6371000.0
D2R = math.pi / 180


def ensure_global_dem_cache(cache: Path, zoom: int = 7) -> np.ndarray:
    world = 256 * (2 ** zoom)
    path = cache / f"z{zoom}-elevation.f32"
    expected = world * world * 4
    if path.exists() and path.stat().st_size == expected:
        return np.memmap(path, dtype=np.float32, mode="r", shape=(world, world))
    cache.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".z{zoom}-elevation-", suffix=".f32", dir=cache)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        tmp.write_bytes(b"\0" * expected)
        grid = np.memmap(tmp, dtype=np.float32, mode="r+", shape=(world, world))
        coords = [(x, y) for y in range(2 ** zoom) for x in range(2 ** zoom)]
        def fetch(xy):
            x, y = xy
            return x, y, TERRAIN["download_tile"](zoom, x, y, cache, attempts=4)
        done = 0
        with ThreadPoolExecutor(max_workers=6) as pool:
            for x, y, tile in pool.map(fetch, coords):
                if tile is not None:
                    grid[y * 256:(y + 1) * 256, x * 256:(x + 1) * 256] = tile
                done += 1
                if done % 1024 == 0:
                    print(f"global DEM cache {done}/{len(coords)}")
        grid.flush()
        del grid
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return np.memmap(path, dtype=np.float32, mode="r", shape=(world, world))


class GlobalDemSampler:
    def __init__(self, cache: Path, zoom: int = 7, max_tiles: int = 128):
        self.cache = cache
        self.zoom = zoom
        self.max_tiles = max_tiles
        self.tiles: OrderedDict[tuple[int, int], np.ndarray] = OrderedDict()
        self.grid = ensure_global_dem_cache(cache, zoom)

    def _tile(self, x: int, y: int) -> np.ndarray | None:
        key = (x, y)
        hit = self.tiles.get(key)
        if hit is not None:
            self.tiles.move_to_end(key)
            return hit
        tile = TERRAIN["download_tile"](self.zoom, x, y, self.cache, attempts=4)
        if tile is not None:
            self.tiles[key] = tile
            while len(self.tiles) > self.max_tiles:
                self.tiles.popitem(last=False)
        return tile

    def sample(self, lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
        lat = np.asarray(lat, dtype=np.float64)
        lng = np.asarray(lng, dtype=np.float64)
        shape = np.broadcast_shapes(lat.shape, lng.shape)
        lat = np.broadcast_to(lat, shape).ravel()
        lng = np.broadcast_to(lng, shape).ravel()
        n = 2 ** self.zoom
        world = 256 * n
        merc_lat = np.clip(lat, -85.05112878, 85.05112878)
        gx = ((lng + 180) / 360 * world - 0.5) % world
        gy = (1 - np.log(np.tan(np.pi / 4 + np.radians(merc_lat) / 2)) / np.pi) / 2 * world - 0.5
        gy = np.clip(gy, 0, world - 1 - 1e-6)
        x0 = np.floor(gx).astype(np.int32)
        y0 = np.floor(gy).astype(np.int32)
        fx = (gx - x0).astype(np.float32)
        fy = (gy - y0).astype(np.float32)
        out = np.zeros(lat.size, dtype=np.float32)
        x1 = (x0 + 1) % world
        y1 = np.minimum(y0 + 1, world - 1)
        out = (
            self.grid[y0, x0] * (1 - fx) * (1 - fy)
            + self.grid[y0, x1] * fx * (1 - fy)
            + self.grid[y1, x0] * (1 - fx) * fy
            + self.grid[y1, x1] * fx * fy
        ).astype(np.float32)
        return out.reshape(shape)


class LandMaskSampler:
    def __init__(self, world_path: Path, china_path: Path | None = None, width: int = 8192, height: int = 4096):
        self.height, self.width = height, width
        mask = Image.new("L", (width, height), 0)
        draw = ImageDraw.Draw(mask)
        paths = [world_path] + ([china_path] if china_path else [])
        for path in paths:
            if not path.exists():
                continue
            doc = json.loads(path.read_text(encoding="utf-8"))
            rings = doc.get("land") or doc.get("country") or []
            for ring in rings:
                if len(ring) < 6:
                    continue
                points = [(ring[i], ring[i + 1]) for i in range(0, len(ring) - 1, 2)]
                if any(abs(lat) >= 89.999 for _, lat in points):
                    unwrapped = points
                else:
                    unwrapped = [points[0]]
                    for lng, lat in points[1:]:
                        delta = lng - unwrapped[-1][0]
                        while delta > 180:
                            delta -= 360
                        while delta < -180:
                            delta += 360
                        unwrapped.append((unwrapped[-1][0] + delta, lat))
                for shift in (-360, 0, 360):
                    draw.polygon(
                        [((lng + shift + 180) / 360 * width, (90 - lat) / 180 * height) for lng, lat in unwrapped],
                        fill=255,
                    )
        self.mask = np.asarray(mask.filter(ImageFilter.GaussianBlur(0.6)))

    def sample(self, lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
        lat = np.asarray(lat, dtype=np.float64)
        lng = np.asarray(lng, dtype=np.float64)
        x = (((lng + 180) / 360 * self.width).astype(np.int32)) % self.width
        y = np.clip(((90 - lat) / 180 * self.height).astype(np.int32), 0, self.height - 1)
        return self.mask[y, x].astype(np.float32) / 255.0


class NearestDemGrid:
    def __init__(self, dem: np.ndarray, size: int = 1024):
        self.source_height, self.source_width = dem.shape
        rows = np.linspace(0, dem.shape[0] - 1, size).astype(np.int32)
        cols = np.linspace(0, dem.shape[1] - 1, size).astype(np.int32)
        grid = dem[np.ix_(rows, cols)].copy()
        valid = grid > CUBE["NODATA"] + 1
        missing = ~valid
        adjacent = np.zeros_like(valid)
        adjacent[1:] |= valid[:-1]
        adjacent[:-1] |= valid[1:]
        adjacent[:, 1:] |= valid[:, :-1]
        adjacent[:, :-1] |= valid[:, 1:]
        border = missing & adjacent
        queue = deque()
        for y, x in zip(*np.where(border)):
            neighbors = []
            if y > 0 and valid[y - 1, x]: neighbors.append(grid[y - 1, x])
            if y + 1 < size and valid[y + 1, x]: neighbors.append(grid[y + 1, x])
            if x > 0 and valid[y, x - 1]: neighbors.append(grid[y, x - 1])
            if x + 1 < size and valid[y, x + 1]: neighbors.append(grid[y, x + 1])
            grid[y, x] = np.mean(neighbors)
            missing[y, x] = False
            queue.append((int(y), int(x)))
        while queue:
            y, x = queue.popleft()
            for ny, nx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= ny < size and 0 <= nx < size and missing[ny, nx]:
                    grid[ny, nx] = grid[y, x]
                    missing[ny, nx] = False
                    queue.append((ny, nx))
        if missing.any():
            raise ValueError("Bedmap3 gap fill left invalid cells")
        self.grid = grid
        self.height = self.width = size

    def sample(self, lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
        row, col = CUBE["dem_row_col"](lat, lng)
        y = np.clip(row / (self.source_height - 1) * (self.height - 1), 0, self.height - 1 - 1e-6)
        x = np.clip(col / (self.source_width - 1) * (self.width - 1), 0, self.width - 1 - 1e-6)
        y0 = np.floor(y).astype(np.int32)
        x0 = np.floor(x).astype(np.int32)
        fy = (y - y0).astype(np.float32)
        fx = (x - x0).astype(np.float32)
        return (
            self.grid[y0, x0] * (1 - fy) * (1 - fx)
            + self.grid[y0 + 1, x0] * fy * (1 - fx)
            + self.grid[y0, x0 + 1] * (1 - fy) * fx
            + self.grid[y0 + 1, x0 + 1] * fy * fx
        ).astype(np.float32)


def atomic_save(image: Image.Image, path: Path) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        image.save(tmp, "WEBP", quality=92, method=6, exact=True, lossless=True)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def atomic_json(doc: dict, path: Path) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def render_face(face: str, size: int, dem: GlobalDemSampler, land: LandMaskSampler, masks, bedmap, norm, gap_fill: NearestDemGrid | None = None) -> Image.Image:
    out = np.empty((size, size, 4), dtype=np.uint8)
    s = 2 * (np.arange(size, dtype=np.float64) + 0.5) / size - 1
    probe = np.linspace(-0.999, 0.999, 65)
    probe_direction = CUBE["cube_directions"](face, probe[None, :], probe[:, None])
    probe_mpp = EARTH_R * np.linalg.norm(probe_direction[:, 1:] - probe_direction[:, :-1], axis=-1) / ((probe[1] - probe[0]) * size / 2)
    meters_per_pixel = float(np.median(probe_mpp))
    edge_halo = max(2, math.ceil(coast_sigma_px(meters_per_pixel) * 3))
    rows = 128
    for start in range(0, size, rows):
        end = min(size, start + rows)
        ext_start = max(0, start - edge_halo)
        ext_end = min(size, end + edge_halo)
        t = 2 * (np.arange(ext_start, ext_end, dtype=np.float64) + 0.5) / size - 1
        direction = CUBE["cube_directions"](face, s[None, :], t[:, None])
        lng, lat = CUBE["direction_to_geo"](direction)
        elev = dem.sample(lat, lng)
        alpha = land.sample(lat, lng)
        coast_alpha = alpha.copy()
        valid = np.ones(lat.shape, dtype=bool)
        south = lat < -58
        if south.any():
            south_lat = lat[south]
            south_lng = lng[south]
            south_land = alpha[south].copy()
            polar_elev, coverage = CUBE["sample_dem"](bedmap, south_lat, south_lng)
            if gap_fill is not None:
                fill = (coverage < 0.999) & (south_land >= 0.5)
                if fill.any():
                    polar_elev[fill] = gap_fill.sample(south_lat[fill], south_lng[fill])
                    coverage[fill] = 1.0
            elev[south] = polar_elev
            alpha[south] = coverage * south_land
            valid[south] = (coverage > 1e-6) & (south_land >= 0.5)
        elev = np.where(valid, np.maximum(elev, 0), 0)

        col_step = EARTH_R * np.linalg.norm(direction[:, 1:] - direction[:, :-1], axis=-1)
        row_step = EARTH_R * np.linalg.norm(direction[1:] - direction[:-1], axis=-1)
        scale_col = np.empty(lat.shape, dtype=np.float64)
        scale_row = np.empty(lat.shape, dtype=np.float64)
        scale_col[:, 0] = col_step[:, 0]
        scale_col[:, -1] = col_step[:, -1]
        scale_col[:, 1:-1] = (col_step[:, :-1] + col_step[:, 1:]) / 2
        scale_row[0] = row_step[0]
        scale_row[-1] = row_step[-1]
        scale_row[1:-1] = (row_step[:-1] + row_step[1:]) / 2
        scale_col = np.where(scale_col > 1e-3, scale_col, 1.0)
        scale_row = np.where(scale_row > 1e-3, scale_row, 1.0)
        dzdx = CUBE["_elevation_gradient"](elev, valid, 1) / scale_col
        dzdy = CUBE["_elevation_gradient"](elev, valid, 0) / scale_row
        dzdx[~valid] = 0
        dzdy[~valid] = 0
        slope = np.arctan(np.hypot(dzdx, dzdy))
        aspect = np.arctan2(-dzdx, dzdy)
        az, alt = math.radians(FIXED_LIGHT_AZIMUTH), math.radians(FIXED_LIGHT_ALTITUDE)
        hs = math.sin(alt) * np.cos(slope) + math.cos(alt) * np.sin(slope) * np.cos(az - aspect)
        lo, hi = norm
        light = np.clip((hs - lo) / max(1e-6, hi - lo), 0, 1) ** 1.05
        light = np.asarray(Image.fromarray((light * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.65)), dtype=np.float32) / 255.0
        e = np.clip(elev, 0, 5500)
        rgb = np.stack([np.interp(e, STOPS_E, STOPS_C[:, i]) for i in range(3)], axis=-1).astype(np.float32)
        rgb *= (0.50 + 0.72 * light)[..., None]
        shadow = np.clip((0.60 - light) / 0.60, 0, 1)
        rgb = rgb * (1 - 0.36 * shadow[..., None]) + np.array([16, 58, 66], dtype=np.float32) * 0.36 * shadow[..., None]
        steep = np.clip((slope - math.radians(14)) / math.radians(20), 0, 1)
        rgb = rgb * (1 - 0.18 * steep[..., None]) + ACCENT * (0.18 * steep[..., None])
        flat = np.clip((math.radians(3) - slope) / math.radians(3), 0, 1)
        rgb = rgb * (1 - 0.42 * flat[..., None]) + LAND_RGB * (0.42 * flat[..., None])
        rgb[~valid] = 0

        sea = ocean_color(lat, lng)
        rgb = coastal_blend(rgb, coast_alpha, sea, (scale_col + scale_row) / 2)
        composed = rgb * alpha[..., None] + sea * (1 - alpha[..., None])
        composed = composite_water(composed, lat, lng, masks, 8192, 4096)
        crop = composed[start - ext_start : end - ext_start]
        out[start:end, ..., :3] = np.clip(np.rint(crop), 0, 255).astype(np.uint8)
        out[start:end, ..., 3] = 255
    return Image.fromarray(out, "RGBA")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--size", type=int, default=2048)
    ap.add_argument("--out", default=str(ROOT / "data" / "terrain" / "cube"))
    ap.add_argument("--manifest", default=str(ROOT / "data" / "terrain" / "cube.json"))
    ap.add_argument("--dem", default=str(CUBE["DEFAULT_DEM"]))
    ap.add_argument("--cache", default=str(Path(tempfile.gettempdir()) / "fangyu-terrain"))
    ap.add_argument("--smoke", action="store_true")
    args = ap.parse_args()
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    water_doc = load_water(ROOT / "data" / "water" / "water.json")
    lakes, rivers = selected_water(water_doc)
    print(f"water: lakes={len(lakes)} rivers={len(rivers)}")
    masks = build_masks(water_doc)
    dem = GlobalDemSampler(Path(args.cache))
    land = LandMaskSampler(ROOT / "data" / "world-outline-10m.json", ROOT / "data" / "china-outline.json")
    bedmap = CUBE["load_dem"](Path(args.dem))
    gap_fill = NearestDemGrid(bedmap)
    norm = (0.0, 1.0)
    faces = []
    specs = [("px", args.size, 0.0, 6.6), ("nx", args.size, 0.0, 6.6), ("py", args.size, 0.0, 6.6), ("ny", args.size, 0.0, 5.6), ("pz", args.size, 0.0, 6.6), ("nz", args.size, 0.0, 6.6)]
    specs += [("px", args.size * 2, 6.4, 14.0), ("nx", args.size * 2, 6.4, 14.0), ("py", args.size * 2, 6.4, 14.0), ("ny", args.size * 2, 5.4, 14.0), ("pz", args.size * 2, 6.4, 14.0), ("nz", args.size * 2, 6.4, 14.0)]
    for face, size, min_zoom, max_zoom in specs:
        if args.smoke:
            size = 256 if size == args.size else 512
        image = render_face(face, size, dem, land, masks, bedmap, norm, gap_fill)
        name = f"cube-{face}-{size}.webp"
        atomic_save(image, out_dir / name)
        faces.append({"face": face, "file": name, "size": size, "minZoom": min_zoom, "maxZoom": max_zoom, "bytes": (out_dir / name).stat().st_size})
        print(f"{face}:{size} {(out_dir / name).stat().st_size}")
    base_doc = json.loads((ROOT / "data" / "terrain" / "cube.json").read_text(encoding="utf-8"))
    doc = {
        **base_doc,
        "format": "fangyu-terrain-cube/1",
        "version": 1,
        "faces": faces,
        "source": "AWS Terrain Tiles DEM + Bedmap3 Antarctica; ocean baked by Fangyu",
        "license": base_doc["license"],
        "attribution": base_doc["attribution"],
        "lighting": lighting_metadata(),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "faceOrder": ["px", "nx", "py", "ny", "pz", "nz"],
        "palette": PALETTE_ID,
        "oceanBaked": True,
        "waterBaked": False,
        "oceanPalette": "ocean-paper/1",
        "coastTransitionM": COAST_TRANSITION_M,
        "sourceSha256": CUBE["sha256_file"](Path(args.dem)),
        "sourceSha256Algorithm": "SHA-256 of the Bedmap3 bm3_surface.tif bytes",
        "legacySourceSha256": CUBE["legacy_source_sha256"](ROOT / "data" / "terrain" / "tiles.json"),
        "legacySourceSha256Algorithm": "SHA-256 of tiles.json plus every selected world-z7 WebP SHA-256",
        "legacyCutLat": -58.0,
    }
    doc["sourceDetails"]["bedmap3"]["modifications"] = (doc["sourceDetails"]["bedmap3"].get("modifications", "") + "; DEM alpine emerald rebuild with baked ocean; land-only nodata gaps filled from nearest valid Bedmap3 elevation").strip("; ")
    atomic_json(doc, Path(args.manifest))
    print(f"Manifest: {args.manifest}")


if __name__ == "__main__":
    main()
