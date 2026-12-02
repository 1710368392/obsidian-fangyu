#!/usr/bin/env python3
"""Build Fangyu's six-face terrain cube without changing legacy terrain assets.

Production defaults write data/terrain/cube/ and data/terrain/cube.json.  Use
--size 32 --smoke for a complete twelve-face test in a new temporary directory.
No network access is performed: legacy world-z7 WebPs and the cached Bedmap3
GeoTIFF are the only image/elevation inputs.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import tempfile
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from terrain_lighting import FIXED_LIGHT_ALTITUDE, FIXED_LIGHT_AZIMUTH, lighting_metadata
from terrain_palette import ACCENT, LAND_RGB, PALETTE_ID, POLAR_STOPS_C, POLAR_STOPS_E, STOPS_C, STOPS_E

ROOT = Path(__file__).resolve().parent.parent
TERRAIN_DIR = ROOT / "data" / "terrain"
TILES_MANIFEST = TERRAIN_DIR / "tiles.json"
DEFAULT_DEM = Path(tempfile.gettempdir()) / "fy-polar" / "bm3_surface.tif"
FACE_ORDER = ("px", "nx", "py", "ny", "pz", "nz")
FACE_NAMES = {
    "px": "+X",
    "nx": "-X",
    "py": "+Y",
    "ny": "-Y",
    "pz": "+Z",
    "nz": "-Z",
}
LEGACY_CUT_LAT = -58.0
BLEND_SOUTH_LAT = -62.0
A = 6378137.0
E = math.sqrt(0.00669437999014)
K0 = 1.0
STEREO_Q = math.sqrt((1 + E) ** (1 + E) * (1 - E) ** (1 - E))
X0 = -3333500.0
Y0 = 3333500.0
STEP = 500.0
NODATA = -9999.0
Z7_WORLD_SIZE = 256 * 2**7
Z7_BLOCK_SIZE = 8 * 256
BEDMAP_DATA_DOI = "10.5285/2d0e4791-8e20-46a3-80e4-f5f6716025d2"
BEDMAP_PAPER_DOI = "10.1038/s41597-025-04672-y"
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"


def smooth(t: np.ndarray) -> np.ndarray:
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(4 << 20):
            h.update(chunk)
    return h.hexdigest()


def project(lat: np.ndarray, lng: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """EPSG:3031, with the GeoTIFF's +Y at longitude 0 (not the old sign bug)."""
    rho = 2 * A * K0 * np.tan(np.radians(90 + np.asarray(lat)) / 2) / STEREO_Q
    return rho * np.sin(np.radians(lng)), rho * np.cos(np.radians(lng))


def dem_row_col(lat: np.ndarray, lng: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    x, y = project(lat, lng)
    return (Y0 - y) / STEP - 0.5, (x - X0) / STEP - 0.5


def load_dem(path: Path = DEFAULT_DEM) -> np.ndarray:
    if not path.is_file():
        raise FileNotFoundError(f"Bedmap3 DEM not found: {path}")
    Image.MAX_IMAGE_PIXELS = None
    with Image.open(path) as im:
        if im.size != (13334, 13334):
            raise ValueError(f"unexpected Bedmap3 dimensions: {im.size}, expected (13334, 13334)")
        tiepoint = im.tag_v2.get(33922)
        pixel = im.tag_v2.get(33550)
        if tiepoint is not None and tuple(float(v) for v in tiepoint) != (0.0, 0.0, 0.0, X0, Y0, 0.0):
            raise ValueError(f"unexpected EPSG:3031 tiepoint: {tiepoint}")
        if pixel is not None and tuple(float(v) for v in pixel) != (STEP, STEP, 0.0):
            raise ValueError(f"unexpected DEM pixel scale: {pixel}")
        dem = np.array(im, dtype=np.float32, copy=True)
    if not np.any(dem == NODATA):
        raise ValueError("DEM has no -9999 nodata cells; refusing to treat ocean as ice")
    return dem


def sample_dem(dem: np.ndarray, lat: np.ndarray, lng: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Bilinear DEM sample; nodata contributes no weight instead of making holes."""
    lat = np.asarray(lat, dtype=np.float64)
    lng = np.asarray(lng, dtype=np.float64)
    row, col = dem_row_col(lat, lng)
    height, width = dem.shape
    inside = (row >= 0) & (col >= 0) & (row <= height - 1) & (col <= width - 1)
    row = np.clip(row, 0, height - 1 - 1e-6)
    col = np.clip(col, 0, width - 1 - 1e-6)
    r0 = np.floor(row).astype(np.int32)
    c0 = np.floor(col).astype(np.int32)
    fr = (row - r0).astype(np.float32)
    fc = (col - c0).astype(np.float32)
    weighted = np.zeros(lat.shape, dtype=np.float32)
    coverage = np.zeros(lat.shape, dtype=np.float32)
    for dr, wr in ((0, 1 - fr), (1, fr)):
        for dc, wc in ((0, 1 - fc), (1, fc)):
            value = dem[r0 + dr, c0 + dc]
            good = (value > NODATA + 1) & inside
            weight = np.where(good, wr * wc, 0).astype(np.float32)
            weighted += np.where(good, value, 0) * weight
            coverage += weight
    elevation = np.divide(weighted, coverage, out=np.zeros_like(weighted), where=coverage > 0)
    return elevation.astype(np.float32), coverage.astype(np.float32)


def cube_directions(face: str, s: np.ndarray, t: np.ndarray) -> np.ndarray:
    """Directions for pixel-center coordinates s,t in [-1,1]; image v grows down."""
    s, t = np.broadcast_arrays(np.asarray(s, dtype=np.float64), np.asarray(t, dtype=np.float64))
    if face == "px":
        x, y, z = np.ones_like(s), -t, -s
    elif face == "nx":
        x, y, z = -np.ones_like(s), -t, s
    elif face == "py":
        x, y, z = s, np.ones_like(s), t
    elif face == "ny":
        x, y, z = s, -np.ones_like(s), -t
    elif face == "pz":
        x, y, z = s, -t, np.ones_like(s)
    elif face == "nz":
        x, y, z = -s, -t, -np.ones_like(s)
    else:
        raise ValueError(f"unknown cube face: {face}")
    direction = np.stack((x, y, z), axis=-1)
    return direction / np.linalg.norm(direction, axis=-1, keepdims=True)


def direction_to_geo(direction: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    direction = np.asarray(direction, dtype=np.float64)
    direction = direction / np.linalg.norm(direction, axis=-1, keepdims=True)
    x, y, z = np.moveaxis(direction, -1, 0)
    # Legacy ordinary Cube faces use X=0E, Z=90E.
    return np.degrees(np.arctan2(z, x)), np.degrees(np.arcsin(np.clip(y, -1, 1)))


def direction_to_cube(direction: np.ndarray) -> tuple[str, np.ndarray, np.ndarray]:
    """Inverse of cube_directions, returning face and continuous s,t."""
    direction = np.asarray(direction, dtype=np.float64)
    direction = direction / np.linalg.norm(direction, axis=-1, keepdims=True)
    x, y, z = np.moveaxis(direction, -1, 0)
    ax, ay, az = np.abs(x), np.abs(y), np.abs(z)
    scalar = direction.ndim == 1
    m = np.maximum(ax, np.maximum(ay, az))
    px = (ax >= ay) & (ax >= az) & (x >= 0)
    nx = (ax >= ay) & (ax >= az) & (x < 0)
    py = (ay > ax) & (ay >= az) & (y >= 0)
    ny = (ay > ax) & (ay >= az) & (y < 0)
    pz = (az > ax) & (az > ay) & (z >= 0)
    face = np.select([px, nx, py, ny, pz], ["px", "nx", "py", "ny", "pz"], default="nz")
    s = np.select([px, nx, py, ny, pz, True], [-z / m, z / m, x / m, x / m, x / m, -x / m])
    t = np.select([px, nx, py, ny, pz, True], [-y / m, -y / m, z / m, -z / m, -y / m, -y / m])
    if scalar:
        return str(face), s, t
    return face, s, t


def selected_z7_entries(manifest_path: Path) -> list[dict]:
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries = []
    for tile in doc.get("tiles", []):
        if tile.get("group") != "world-z7" or not tile.get("tile"):
            continue
        # Blocks crossing -58 or the -62..-58 blend band are usable only in
        # that northern strip.  Antarctic-only/polar sectors are excluded.
        if float(tile["bounds"]["north"]) < BLEND_SOUTH_LAT - 1e-9:
            continue
        if tile.get("polarEdgeY") or tile.get("polarEdgeLat"):
            continue
        entries.append(tile)
    if not entries:
        raise ValueError("no world-z7 tiles available north of the Antarctic cut")
    return sorted(entries, key=lambda t: t["file"])


def legacy_source_sha256(manifest_path: Path = TILES_MANIFEST) -> str:
    """Hash the legacy manifest and every z7 WebP that can be sampled."""
    h = hashlib.sha256(b"fangyu-legacy-world-z7-v1\0")
    h.update(manifest_path.read_bytes())
    for tile in selected_z7_entries(manifest_path):
        path = manifest_path.parent / "tiles" / tile["file"]
        h.update(tile["file"].encode("utf-8"))
        h.update(b"\0")
        h.update(sha256_file(path).encode("ascii"))
        h.update(b"\0")
    return h.hexdigest()


class LegacySampler:
    """Virtual global z7 image with premultiplied-alpha bilinear sampling."""

    def __init__(self, manifest_path: Path, cache_blocks: int = 12):
        self.manifest_path = manifest_path
        self.entries = selected_z7_entries(manifest_path)
        self.blocks: dict[tuple[int, int], dict] = {}
        for tile in self.entries:
            key = (int(tile["tileX"]) // int(tile["tilesX"]), int(tile["tileY"]) // int(tile["tilesY"]))
            if key in self.blocks:
                raise ValueError(f"duplicate z7 block {key}")
            self.blocks[key] = tile
        self.cache: OrderedDict[tuple[int, int], np.ndarray] = OrderedDict()
        self.cache_blocks = max(1, cache_blocks)

    def _load(self, key: tuple[int, int]) -> np.ndarray:
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        tile = self.blocks[key]
        path = self.manifest_path.parent / "tiles" / tile["file"]
        with Image.open(path) as im:
            image = np.array(im.convert("RGBA"), copy=True)
        edge_y = int(tile.get("polarEdgeY", image.shape[0]))
        image = image[:edge_y]
        if image.shape[:2] != (int(tile["height"]), int(tile["width"])):
            raise ValueError(f"source size mismatch for {path}: {image.shape[:2]}")
        self.cache[key] = image
        while len(self.cache) > self.cache_blocks:
            self.cache.popitem(last=False)
        return image

    def sample(self, lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
        """Return straight RGBA, RGB 0..255 and alpha 0..1; missing ocean is clear."""
        lat = np.asarray(lat, dtype=np.float64)
        lng = np.asarray(lng, dtype=np.float64)
        shape = np.broadcast_shapes(lat.shape, lng.shape)
        lat = np.broadcast_to(lat, shape).ravel()
        lng = np.broadcast_to(lng, shape).ravel()
        lat_valid = (lat >= -85.0511287798066) & (lat <= 85.0511287798066)
        merc_lat = np.clip(lat, -85.0511287798066, 85.0511287798066)
        gx = ((lng + 180) / 360 * Z7_WORLD_SIZE - 0.5) % Z7_WORLD_SIZE
        gy = (1 - np.log(np.tan(math.pi / 4 + np.radians(merc_lat) / 2)) / math.pi) / 2 * Z7_WORLD_SIZE - 0.5
        gy = np.clip(gy, 0, Z7_WORLD_SIZE - 1 - 1e-6)
        x0 = np.floor(gx).astype(np.int32)
        y0 = np.floor(gy).astype(np.int32)
        fx = (gx - x0).astype(np.float32)
        fy = (gy - y0).astype(np.float32)
        rgb = np.zeros((lat.size, 3), dtype=np.float32)
        alpha = np.zeros(lat.size, dtype=np.float32)
        for dy, wy in ((0, 1 - fy), (1, fy)):
            for dx, wx in ((0, 1 - fx), (1, fx)):
                world_x = (x0 + dx) % Z7_WORLD_SIZE
                world_y = y0 + dy
                bx = world_x // Z7_BLOCK_SIZE
                by = world_y // Z7_BLOCK_SIZE
                weight = (wx * wy).astype(np.float32)
                # Sort once per bilinear corner, then visit contiguous source
                # blocks.  This avoids a full-image boolean mask for every block.
                keys = bx.astype(np.int64) * 128 + by
                order = np.argsort(keys, kind="stable")
                sorted_keys = keys[order]
                boundaries = np.flatnonzero(sorted_keys[1:] != sorted_keys[:-1]) + 1
                for group_start, group_end in zip(np.r_[0, boundaries], np.r_[boundaries, lat.size]):
                    indices = order[group_start:group_end]
                    block_x, block_y = divmod(int(sorted_keys[group_start]), 128)
                    block = (block_x, block_y)
                    if block not in self.blocks:
                        continue
                    lx = world_x[indices] - block_x * Z7_BLOCK_SIZE
                    ly = world_y[indices] - block_y * Z7_BLOCK_SIZE
                    rgba = self._load(block)[ly, lx].astype(np.float32)
                    a = rgba[..., 3:4] / 255.0
                    rgb[indices] += rgba[..., :3] * a * weight[indices, None]
                    alpha[indices] += a[..., 0] * weight[indices]
        out = np.zeros((lat.size, 4), dtype=np.float32)
        out[..., 3] = alpha * lat_valid
        np.divide(rgb, alpha[:, None], out=out[..., :3], where=alpha[:, None] > 1e-8)
        out[..., :3] *= lat_valid[:, None]
        return out.reshape((*shape, 4))


def _axis_delta(values: np.ndarray, axis: int) -> np.ndarray:
    if axis == 1:
        out = np.empty_like(values)
        out[:, 0] = values[:, 1] - values[:, 0]
        out[:, -1] = values[:, -1] - values[:, -2]
        out[:, 1:-1] = (values[:, 2:] - values[:, :-2]) / 2
        return out
    out = np.empty_like(values)
    out[0] = values[1] - values[0]
    out[-1] = values[-1] - values[-2]
    out[1:-1] = (values[2:] - values[:-2]) / 2
    return out


def _elevation_gradient(elev: np.ndarray, valid: np.ndarray, axis: int) -> np.ndarray:
    """Central/one-sided derivative that never jumps across DEM nodata."""
    grad = np.zeros_like(elev)
    if axis == 1:
        both = valid[:, 2:] & valid[:, :-2]
        pair_valid = valid[:, :-1] & valid[:, 1:]
        pair_diff = elev[:, 1:] - elev[:, :-1]
        grad[:, 0] = np.where(pair_valid[:, 0], pair_diff[:, 0], 0)
        grad[:, -1] = np.where(pair_valid[:, -1], pair_diff[:, -1], 0)
        central = (elev[:, 2:] - elev[:, :-2]) / 2
        grad[:, 1:-1] = np.where(both, central, np.where(pair_valid[:, :-1], pair_diff[:, :-1], 0))
    else:
        both = valid[2:] & valid[:-2]
        pair_valid = valid[:-1] & valid[1:]
        pair_diff = elev[1:] - elev[:-1]
        grad[0] = np.where(pair_valid[0], pair_diff[0], 0)
        grad[-1] = np.where(pair_valid[-1], pair_diff[-1], 0)
        central = (elev[2:] - elev[:-2]) / 2
        grad[1:-1] = np.where(both, central, np.where(pair_valid[:-1], pair_diff[:-1], 0))
    return grad


def antarctic_shade(
    elev: np.ndarray,
    lat: np.ndarray,
    lng: np.ndarray,
    valid: np.ndarray,
    norm: tuple[float, float] | None,
    stats: bool = False,
    polar: bool = False,
) -> tuple[np.ndarray, np.ndarray]:
    """Bedmap3 fixed-light hillshade in cube-pixel neighborhoods, measured in EPSG:3031 metres."""
    x = np.zeros_like(elev, dtype=np.float32)
    y = np.zeros_like(elev, dtype=np.float32)
    px, py = project(lat[valid], lng[valid])
    x[valid] = px
    y[valid] = py
    # Chord distance between the two neighbors avoids the coordinate singularity
    # at the South Pole, where individual x/y derivatives can both vanish.
    scale_col = np.hypot(_axis_delta(x, 1), _axis_delta(y, 1))
    scale_row = np.hypot(_axis_delta(x, 0), _axis_delta(y, 0))
    scale_col = np.where(scale_col > 1e-3, scale_col, 1.0)
    scale_row = np.where(scale_row > 1e-3, scale_row, 1.0)
    dzdx = _elevation_gradient(elev, valid, 1) / scale_col
    dzdy = _elevation_gradient(elev, valid, 0) / scale_row
    dzdx[~valid] = 0
    dzdy[~valid] = 0
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, dzdy)

    def light(az_deg: float, alt_deg: float) -> np.ndarray:
        az, alt = math.radians(az_deg), math.radians(alt_deg)
        return math.sin(alt) * np.cos(slope) + math.cos(alt) * np.sin(slope) * np.cos(az - aspect)

    hs = light(FIXED_LIGHT_AZIMUTH, FIXED_LIGHT_ALTITUDE)
    land = np.where(valid, np.maximum(elev, 0), 0)
    if stats:
        # The complete high-resolution ny face contains every Antarctic direction.
        return hs, hs[valid & (lat < LEGACY_CUT_LAT)]
    lo, hi = norm if norm is not None else (0.0, 1.0)
    t = np.clip((hs - lo) / max(1e-6, hi - lo), 0, 1) ** 1.05
    t = np.asarray(
        Image.fromarray((t * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(0.8)),
        dtype=np.float32,
    ) / 255.0
    if polar:
        e = np.clip(land, 0, 5000)
        rgb = np.stack([np.interp(e, POLAR_STOPS_E, POLAR_STOPS_C[:, i]) for i in range(3)], axis=-1).astype(np.float32)
    else:
        e = np.clip(land, 0, 5500)
        rgb = np.stack([np.interp(e, STOPS_E, STOPS_C[:, i]) for i in range(3)], axis=-1).astype(np.float32)
    rgb *= (0.58 + 0.42 * t)[..., None]
    steep = np.clip((slope - math.radians(12)) / math.radians(20), 0, 1)
    rgb = rgb * (1 - 0.18 * steep[..., None]) + ACCENT * (0.18 * steep[..., None])
    flat = np.clip((math.radians(3) - slope) / math.radians(3), 0, 1)
    rgb = rgb * (1 - 0.08 * flat[..., None]) + LAND_RGB * (0.08 * flat[..., None])
    rgb[~valid] = 0
    return np.clip(rgb, 0, 255).astype(np.float32), hs


def _unpremultiply(pm: np.ndarray) -> np.ndarray:
    out = np.zeros_like(pm)
    alpha = pm[..., 3:4]
    np.divide(pm[..., :3], alpha, out=out[..., :3], where=alpha > 1e-8)
    out[..., 3] = alpha[..., 0]
    return out


def render_face(
    face: str,
    size: int,
    dem: np.ndarray,
    legacy: LegacySampler,
    norm: tuple[float, float] | None,
    rows: int = 128,
    collect_norm_stats: bool = False,
) -> tuple[np.ndarray, np.ndarray | None]:
    out = np.empty((size, size, 4), dtype=np.uint8)
    s = 2 * (np.arange(size, dtype=np.float64) + 0.5) / size - 1
    stats: list[np.ndarray] = []
    for start in range(0, size, rows):
        end = min(size, start + rows)
        ext_start = max(0, start - 2)
        ext_end = min(size, end + 2)
        t = 2 * (np.arange(ext_start, ext_end, dtype=np.float64) + 0.5) / size - 1
        direction = cube_directions(face, s[None, :], t[:, None])
        lng, lat = direction_to_geo(direction)
        dem_weight = smooth((-58.0 - lat) / 4.0)
        need_legacy = lat > BLEND_SOUTH_LAT
        need_dem = lat < LEGACY_CUT_LAT
        legacy_rgba = np.zeros((*lat.shape, 4), dtype=np.float32)
        if need_legacy.any():
            legacy_rgba[need_legacy] = legacy.sample(lat[need_legacy], lng[need_legacy])
        elev = np.zeros(lat.shape, dtype=np.float32)
        coverage = np.zeros(lat.shape, dtype=np.float32)
        if need_dem.any():
            elev[need_dem], coverage[need_dem] = sample_dem(dem, lat[need_dem], lng[need_dem])
        valid = need_dem & (coverage > 1e-6)
        rgb, hs = antarctic_shade(elev, lat, lng, valid, norm, polar=(face == "ny"))
        legacy_pm = np.zeros_like(legacy_rgba)
        legacy_pm[..., :3] = legacy_rgba[..., :3] * legacy_rgba[..., 3:4]
        legacy_pm[..., 3] = legacy_rgba[..., 3]
        dem_pm = np.zeros_like(legacy_pm)
        dem_pm[..., :3] = rgb * coverage[..., None]
        dem_pm[..., 3] = coverage
        w = dem_weight[..., None]
        mixed = _unpremultiply(legacy_pm * (1 - w) + dem_pm * w)
        crop = mixed[start - ext_start : end - ext_start]
        rgba8 = np.empty(crop.shape, dtype=np.uint8)
        rgba8[..., :3] = np.rint(np.clip(crop[..., :3], 0, 255)).astype(np.uint8)
        rgba8[..., 3] = np.rint(np.clip(crop[..., 3], 0, 1) * 255).astype(np.uint8)
        rgba8[rgba8[..., 3] == 0, :3] = 0
        out[start:end] = rgba8
        if collect_norm_stats:
            crop_valid = valid[start - ext_start : end - ext_start]
            crop_lat = lat[start - ext_start : end - ext_start]
            crop_hs = hs[start - ext_start : end - ext_start]
            values = crop_hs[crop_valid & (crop_lat < LEGACY_CUT_LAT)]
            if values.size:
                stats.append(values.astype(np.float32, copy=True))
    values = np.concatenate(stats) if stats else None
    return out, values


def atomic_save_webp(image: np.ndarray, path: Path, quality: int) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        # Pillow's exact=True alone does not clear hidden RGB in lossy WebP.
        # Lossless RGBA is required to uphold the manifest's transparent-RGB rule.
        Image.fromarray(image, "RGBA").save(tmp, "WEBP", quality=quality, method=6, exact=True, lossless=True)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def atomic_write_json(doc: dict, path: Path) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def source_metadata(dem_path: Path, legacy_hash: str, legacy_count: int) -> dict:
    return {
        "legacy": {
            "name": "AWS Terrain Tiles / Joerd",
            "input": "data/terrain/tiles.json (world-z7 WebPs)",
            "usage": "RGB and alpha north of -58 degrees plus the -62..-58 blend; no Antarctic polar sector is sampled",
            "sha256": legacy_hash,
            "tileCount": legacy_count,
            "urls": [
                "https://registry.opendata.aws/terrain-tiles/",
                "https://github.com/tilezen/joerd",
                "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png",
            ],
            "license": "AWS/Joerd and upstream dataset terms retained; these cube WebPs are modified renderings",
        },
        "bedmap3": {
            "name": "Bedmap3 surface, 500 m, EPSG:3031",
            "file": dem_path.name,
            "usage": "Real Antarctic ice-surface elevation, hillshade and validity mask",
            "publisher": "NERC Environmental Data Service, UK Polar Data Centre",
            "version": "1.0",
            "dataDoi": f"https://doi.org/{BEDMAP_DATA_DOI}",
            "paperDoi": f"https://doi.org/{BEDMAP_PAPER_DOI}",
            "license": "CC BY 4.0",
            "licenseUrl": LICENSE_URL,
            "modifications": (
                "Correct EPSG:3031 +Y projection; bilinear resampling to cube directions; "
                "DEM-validity alpha; fixed 315/45-degree hillshade with one Antarctic 2/98 normalization; "
                "alpine emerald palette with polar ice colors; -62 to -58 degree legacy blend; WebP encoding"
            ),
        },
    }


def build(args: argparse.Namespace) -> Path:
    if args.size < 8 or args.size & (args.size - 1):
        raise ValueError("--size must be a power of two >= 8")
    if args.out:
        out_dir = Path(args.out).resolve()
    elif args.smoke:
        out_dir = Path(tempfile.mkdtemp(prefix=f"fy-cube-smoke-{args.size}-")) / "cube"
    else:
        out_dir = TERRAIN_DIR / "cube"
    manifest_path = Path(args.manifest).resolve() if args.manifest else (out_dir.parent / "cube.json" if args.smoke else TERRAIN_DIR / "cube.json")
    dem_path = Path(args.dem).resolve()
    tiles_path = Path(args.tiles_manifest).resolve()
    low = args.size
    level_specs: dict[tuple[str, int], tuple[str, float, float]] = {}
    for face in FACE_ORDER:
        specs = (
            [(2 * low, "low", 0.0, 5.6), (4 * low, "high", 5.4, 14.0)]
            if face == "ny"
            else [(low, "low", 0.0, 5.6), (2 * low, "mid", 5.4, 6.6), (4 * low, "high", 6.4, 14.0)]
        )
        for size, level, min_zoom, max_zoom in specs:
            level_specs[(face, size)] = (level, min_zoom, max_zoom)
    jobs = [("ny", 4 * low)] + [
        (face, size)
        for face in FACE_ORDER
        for size in ((2 * low,) if face == "ny" else (low, 2 * low, 4 * low))
    ]
    paths = {(face, size): out_dir / f"cube-{face}-{size}.webp" for face, size in jobs}
    for path in [*paths.values(), manifest_path]:
        if path.exists():
            raise FileExistsError(f"refusing to overwrite existing file: {path}")
    if out_dir.exists() and not out_dir.is_dir():
        raise ValueError(f"output is not a directory: {out_dir}")

    print(f"Loading Bedmap3: {dem_path}")
    dem = load_dem(dem_path)
    print(f"Hashing Bedmap3: {dem_path}")
    dem_hash = sha256_file(dem_path)
    print("Hashing legacy z7 inputs")
    legacy_hash = legacy_source_sha256(tiles_path)
    legacy = LegacySampler(tiles_path, args.cache_blocks)
    print(f"Legacy z7 blocks: {len(legacy.blocks)}; Antarctic cut: {LEGACY_CUT_LAT} degrees")
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path.parent.mkdir(parents=True, exist_ok=True)

    entries: dict[tuple[str, int], dict] = {}
    norm: tuple[float, float] | None = None
    for face, size in jobs:
        level, min_zoom, max_zoom = level_specs[(face, size)]
        print(f"Rendering {FACE_NAMES[face]} {size}x{size} ({level})")
        image, stats = render_face(
            face,
            size,
            dem,
            legacy,
            norm,
            rows=args.rows,
            collect_norm_stats=(face == "ny" and size == 4 * low),
        )
        if stats is not None:
            if not stats.size:
                raise RuntimeError("no valid Antarctic DEM pixels for global hillshade normalization")
            lo, hi = (float(v) for v in np.percentile(stats, (2, 98)))
            if hi <= lo + 1e-6:
                hi = lo + 1e-6
            norm = (lo, hi)
            print(f"Global Antarctic hillshade norm: {lo:.8f} .. {hi:.8f} ({stats.size} valid pixels)")
        path = paths[(face, size)]
        atomic_save_webp(image, path, args.quality)
        entries[(face, size)] = {
            "face": face,
            "file": path.name,
            "size": size,
            "minZoom": min_zoom,
            "maxZoom": max_zoom,
            "bytes": path.stat().st_size,
        }
        print(f"  {path.name}: {path.stat().st_size} bytes")

    ordered = [
        entries[(face, size)]
        for face in FACE_ORDER
        for size in ((2 * low, 4 * low) if face == "ny" else (low, 2 * low, 4 * low))
    ]
    attribution = (
        "Bedmap3: Pritchard et al. (2025), NERC Environmental Data Service, UK Polar Data Centre, "
        f"Version 1.0, data DOI {BEDMAP_DATA_DOI}, paper DOI {BEDMAP_PAPER_DOI}, CC BY 4.0 ({LICENSE_URL}). "
        "Modified by Fangyu: EPSG:3031 reprojection, hillshade, blending and WebP encoding. "
        "Legacy terrain: AWS Terrain Tiles and Joerd (https://github.com/tilezen/joerd); upstream attribution retained."
    )
    doc = {
        "format": "fangyu-terrain-cube/1",
        "version": 1,
        "faces": ordered,
        "palette": PALETTE_ID,
        "source": "AWS Terrain Tiles / Joerd legacy z7 + Bedmap3 surface 500 m (Antarctica, EPSG:3031)",
        "license": "Mixed: Bedmap3 CC BY 4.0; AWS/Joerd upstream terms retained; modified Fangyu renderings",
        "attribution": attribution,
        "sourceDetails": source_metadata(dem_path, legacy_hash, len(legacy.blocks)),
        "norm": [round(norm[0], 8), round(norm[1], 8)],
        "lighting": lighting_metadata(),
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "sourceSha256": dem_hash,
        "sourceSha256Algorithm": "SHA-256 of the Bedmap3 bm3_surface.tif bytes",
        "legacySourceSha256": legacy_hash,
        "legacySourceSha256Algorithm": "SHA-256 of tiles.json plus every selected world-z7 WebP SHA-256",
        "faceOrder": list(FACE_ORDER),
        "legacyCutLat": LEGACY_CUT_LAT,
    }
    atomic_write_json(doc, manifest_path)
    print(f"Manifest: {manifest_path}")
    print(f"Output: {out_dir}")
    return manifest_path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--size", type=int, default=1024, help="general low size; ordinary faces use low/2x/4x, ny uses 2x/4x (default: 1024)")
    ap.add_argument("--smoke", action="store_true", help="write a complete small build to a new system temporary directory")
    ap.add_argument("--out", help="cube WebP directory (default: data/terrain/cube, or temp with --smoke)")
    ap.add_argument("--manifest", help="manifest path (default: data/terrain/cube.json, or temp with --smoke)")
    ap.add_argument("--dem", default=str(DEFAULT_DEM))
    ap.add_argument("--tiles-manifest", default=str(TILES_MANIFEST))
    ap.add_argument("--quality", type=int, default=92)
    ap.add_argument("--rows", type=int, default=128, help="face render strip height including a two-pixel DEM halo")
    ap.add_argument("--cache-blocks", type=int, default=12)
    args = ap.parse_args()
    if args.rows < 5:
        ap.error("--rows must be >= 5")
    if not 0 <= args.quality <= 100:
        ap.error("--quality must be 0..100")
    build(args)


if __name__ == "__main__":
    main()
