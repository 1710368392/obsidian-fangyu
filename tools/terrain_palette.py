#!/usr/bin/env python3
"""Shared alpine-teal terrain palette and offline baked-texture recoloring."""
from __future__ import annotations

import math
import os
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

PALETTE_ID = "dem-alpine-emerald/4"
COAST_TRANSITION_M = 20000.0
STOPS_E = np.array([0, 180, 500, 1000, 1800, 2800, 4000, 5500], dtype=np.float32)
STOPS_C = np.array(
    [
        [238, 241, 237],
        [224, 232, 224],
        [186, 208, 190],
        [120, 172, 137],
        [45, 126, 88],
        [28, 100, 74],
        [92, 124, 112],
        [225, 232, 228],
    ],
    dtype=np.float32,
)
LAND_RGB = np.array([238, 241, 237], dtype=np.float32)
ACCENT = np.array([28, 100, 74], dtype=np.float32)
POLAR_STOPS_E = np.array([0, 500, 1500, 3000, 5000], dtype=np.float32)
POLAR_STOPS_C = np.array(
    [[235, 240, 237], [224, 232, 229], [205, 216, 212], [184, 198, 193], [164, 180, 175]],
    dtype=np.float32,
)


def nature_colors(elevation: np.ndarray) -> np.ndarray:
    e = np.clip(np.asarray(elevation, dtype=np.float32), 0, 5500)
    return np.stack([np.interp(e, STOPS_E, STOPS_C[:, i]) for i in range(3)], axis=-1).astype(np.float32)


def polar_colors(elevation: np.ndarray) -> np.ndarray:
    e = np.clip(np.asarray(elevation, dtype=np.float32), 0, 5000)
    return np.stack([np.interp(e, POLAR_STOPS_E, POLAR_STOPS_C[:, i]) for i in range(3)], axis=-1).astype(np.float32)


def coast_sigma_px(meters_per_pixel: float) -> float:
    return COAST_TRANSITION_M / (2 * max(1.0, float(meters_per_pixel)))


def coastal_blend(rgb: np.ndarray, alpha: np.ndarray, sea: np.ndarray, meters_per_pixel: float | np.ndarray) -> np.ndarray:
    land = np.asarray(alpha, dtype=np.float32)
    if land.ndim == 3 and land.shape[-1] == 1:
        land = land[..., 0]
    mask = Image.fromarray(np.clip(land * 255.0, 0, 255).astype(np.uint8), "L")
    rgb = np.asarray(rgb, dtype=np.float32)
    sea = np.asarray(sea, dtype=np.float32)

    def inland_for(mpp: float) -> np.ndarray:
        soft = np.asarray(mask.filter(ImageFilter.GaussianBlur(coast_sigma_px(mpp))), dtype=np.float32) / 255.0
        inland = np.clip((soft - 0.05) / 0.90, 0, 1)
        return inland * inland * (3 - 2 * inland)

    mpp = np.asarray(meters_per_pixel, dtype=np.float32)
    if mpp.ndim == 0 or float(mpp.max()) / float(mpp.min()) < 1.5:
        inland = inland_for(float(mpp) if mpp.ndim == 0 else float(np.median(mpp)))
        return rgb * inland[..., None] + sea * (1 - inland[..., None])

    centers = np.geomspace(float(mpp.min()), float(mpp.max()), 4)
    maps = [np.clip(inland_for(center) * 255.0, 0, 255).astype(np.uint8) for center in centers]
    if mpp.ndim == 1:
        out = np.empty_like(rgb, dtype=np.float32)
        for row, value in enumerate(mpp):
            upper = int(np.clip(np.searchsorted(centers, value), 1, len(centers) - 1))
            lower = upper - 1
            t = (math.log(float(value)) - math.log(centers[lower])) / (math.log(centers[upper]) - math.log(centers[lower]))
            inland = (maps[lower][row].astype(np.float32) * (1 - t) + maps[upper][row].astype(np.float32) * t) / 255.0
            out[row] = rgb[row] * inland[:, None] + sea[row] * (1 - inland[:, None])
        return out

    upper = np.clip(np.searchsorted(centers, mpp), 1, len(centers) - 1)
    lower = upper - 1
    t = (np.log(mpp) - np.log(centers[lower])) / (np.log(centers[upper]) - np.log(centers[lower]))
    stacked = np.stack(maps)
    low_map = np.take_along_axis(stacked, lower[None, ...], axis=0)[0].astype(np.float32)
    high_map = np.take_along_axis(stacked, upper[None, ...], axis=0)[0].astype(np.float32)
    inland = (low_map * (1 - t) + high_map * t) / 255.0
    return rgb * inland[..., None] + sea * (1 - inland[..., None])


def recolor_baked(rgba: np.ndarray, polar: bool = False, grain: bool = True) -> np.ndarray:
    """Map the previous natural bake to alpine teal while preserving relief."""
    src = np.asarray(rgba, dtype=np.float32)
    out = np.zeros_like(src, dtype=np.uint8)
    alpha = src[..., 3]
    visible = alpha > 0
    if not visible.any():
        return out

    old = src[..., :3]
    old_luma = old.mean(axis=2)
    # Current natural lowlands are pale and mountain ridges darker; luma keeps
    # the existing DEM relief while the new ramp supplies the alpine color.
    elevation = np.clip((220.0 - old_luma) / 85.0, 0, 1) * 5500.0
    local = np.asarray(
        Image.fromarray(np.clip(old_luma, 0, 255).astype(np.uint8), "L").filter(
            ImageFilter.GaussianBlur(2.2)
        ),
        dtype=np.float32,
    )
    shade = np.clip(old_luma / np.maximum(local, 1), 0.50, 1.50)
    rgb = (polar_colors(elevation) if polar else nature_colors(elevation)) * shade[..., None]
    if not polar:
        shadow = np.clip((1.0 - shade) / 0.5, 0, 1)[..., None]
        rgb = rgb * (1 - shadow * 0.26) + np.array([16, 58, 66], dtype=np.float32) * shadow * 0.26
        lowland = np.clip((900.0 - elevation) / 900.0, 0, 1)
        if grain:
            noise = np.random.default_rng(1729).normal(0, 1.35, elevation.shape).astype(np.float32)
            rgb += noise[..., None] * lowland[..., None] * 0.65
    out[..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
    out[..., 3] = np.clip(np.rint(alpha), 0, 255).astype(np.uint8)
    out[~visible, :3] = 0
    return out


def recolor_webp(path, quality: int = 88, polar: bool = False, lossless: bool = False, method: int = 6, grain: bool = True) -> None:
    with Image.open(path) as image:
        rgba = np.array(image.convert("RGBA"))
    path = Path(path)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        Image.fromarray(recolor_baked(rgba, polar=polar, grain=grain), "RGBA").save(
            tmp, "WEBP", quality=quality, method=method, exact=True, lossless=lossless
        )
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()
