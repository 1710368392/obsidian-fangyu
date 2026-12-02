#!/usr/bin/env python3
"""Shared ocean and water styling for DEM-baked terrain assets."""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

OCEAN_RGB = np.array([234, 237, 225], dtype=np.float32)
POLAR_OCEAN_RGB = np.array([239, 241, 232], dtype=np.float32)
LAKE_RGB = np.array([63, 112, 128], dtype=np.float32)
LAKE_EDGE_RGB = np.array([111, 158, 170], dtype=np.float32)
RIVER_RGB = np.array([125, 190, 205], dtype=np.float32)
RIVER_BANK_RGB = np.array([190, 220, 220], dtype=np.float32)

CHINA_LAKE_NAMES = {
    "Qinghai Hu", "Poyang Hu", "Dongting Hu", "Tai Hu", "Hongze Hu",
    "Bosten Hu", "Lake Khanka", "Hulun Nuur", "Buyr Nuur", "Chao Hu",
    "Weishan Hu", "Gaoyou Hu", "Daguan Hu", "Long Hu", "Liangzi Hu",
    "Ngoring Hu", "Gyaring Hu", "Danjiangkou Shuiku", "Xinanjiang Shuiku",
    "Xinfengjiang Shuiku", "Guanting Shuiku", "Ulansuhai Nur",
}


def load_water(path: Path) -> dict:
    import json
    doc = json.loads(path.read_text(encoding="utf-8"))
    if doc.get("format") != "fangyu-water/1":
        raise ValueError("water.json format must be fangyu-water/1")
    return doc


def lake_area(lake: dict) -> float:
    west, south, east, north = lake["b"]
    mid = (south + north) / 2
    return max(0.0, (east - west) * max(0.05, math.cos(math.radians(mid))) * (north - south)) * 111.32 * 111.32


def feature_length(feature: dict) -> float:
    p = feature.get("p") or []
    total = 0.0
    for i in range(0, len(p) - 2, 2):
        dx = (p[i + 2] - p[i]) * 111.32 * math.cos(math.radians((p[i + 1] + p[i + 3]) / 2))
        dy = (p[i + 3] - p[i + 1]) * 111.32
        total += math.hypot(dx, dy)
    return total


def selected_water(doc: dict) -> tuple[list[dict], list[dict]]:
    return [], []


def merc_y(lat: np.ndarray | float) -> np.ndarray:
    lat = np.clip(np.asarray(lat, dtype=np.float64), -85.05112878, 85.05112878)
    return (1 - np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) / np.pi) / 2


def ocean_color(lat: np.ndarray, lng: np.ndarray) -> np.ndarray:
    variation = 1.8 * np.sin(np.radians(lat * 2.7)) + 1.2 * np.sin(np.radians(lng * 2.1 + lat * 1.3))
    rgb = OCEAN_RGB + variation[..., None]
    polar = np.clip((np.abs(lat) - 68) / 22, 0, 1)
    polar = polar * polar * (3 - 2 * polar)
    return rgb * (1 - polar[..., None]) + POLAR_OCEAN_RGB * polar[..., None]


def _unwrap(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    if not points:
        return []
    out = [points[0]]
    previous = points[0][0]
    for lng, lat in points[1:]:
        delta = lng - previous
        while delta > 180:
            delta -= 360
        while delta < -180:
            delta += 360
        lng = out[-1][0] + delta
        out.append((lng, lat))
        previous = lng
    return out


def build_masks(doc: dict, width: int = 8192, height: int = 4096) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    lakes, rivers = selected_water(doc)
    lake_image = Image.new("L", (width, height), 0)
    river_image = Image.new("L", (width, height), 0)
    lake_draw = ImageDraw.Draw(lake_image)
    river_draw = ImageDraw.Draw(river_image)

    def xy(lng: float, lat: float) -> tuple[float, float]:
        return (lng + 180) / 360 * width, float(merc_y(lat)) * height

    for lake in lakes:
        p = lake.get("p") or []
        points = _unwrap([(float(p[i]), float(p[i + 1])) for i in range(0, len(p) - 1, 2)])
        if len(points) < 3:
            continue
        for shift in (-360, 0, 360):
            lake_draw.polygon([xy(lng + shift, lat) for lng, lat in points], fill=255)
    for river in rivers:
        p = river.get("p") or []
        points = _unwrap([(float(p[i]), float(p[i + 1])) for i in range(0, len(p) - 1, 2)])
        if len(points) < 2:
            continue
        rank = int(river.get("r", 5))
        line_width = max(1, min(4, round(3.4 - rank * 0.28)))
        for shift in (-360, 0, 360):
            river_draw.line([xy(lng + shift, lat) for lng, lat in points], fill=255, width=line_width, joint="curve")

    lake_image = lake_image.filter(ImageFilter.GaussianBlur(0.35))
    river_image = river_image.filter(ImageFilter.GaussianBlur(0.35))
    lake_edge = Image.fromarray(np.clip(np.asarray(lake_image, dtype=np.int16) - np.asarray(lake_image.filter(ImageFilter.MinFilter(3)), dtype=np.int16), 0, 255).astype(np.uint8))
    river_bank = river_image.filter(ImageFilter.MaxFilter(3))
    return tuple(np.asarray(image, dtype=np.uint8) for image in (lake_image, lake_edge, river_image, river_bank))


def sample(mask: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    return mask[y, x].astype(np.float32) / 255.0


def blend(rgb: np.ndarray, color: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    return rgb * (1 - alpha[..., None]) + color * alpha[..., None]


def composite_water(rgb: np.ndarray, lat: np.ndarray, lng: np.ndarray, masks: tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray], width: int, height: int) -> np.ndarray:
    lake, lake_edge, river, river_bank = masks
    x = (((lng + 180) / 360 * width).astype(np.int32)) % width
    y = np.clip((merc_y(lat) * height).astype(np.int32), 0, height - 1)
    lake_a = sample(lake, x, y)
    edge_a = sample(lake_edge, x, y)
    river_a = sample(river, x, y)
    bank_a = sample(river_bank, x, y)
    rgb = blend(rgb, LAKE_RGB, lake_a * 0.78)
    rgb = blend(rgb, LAKE_EDGE_RGB, edge_a * 0.88)
    rgb = blend(rgb, RIVER_BANK_RGB, bank_a * 0.42)
    return blend(rgb, RIVER_RGB, river_a * 0.92)


def draw_mercator(image: Image.Image, bounds: dict[str, float], doc: dict) -> None:
    lakes, rivers = selected_water(doc)
    draw = ImageDraw.Draw(image, "RGBA")
    west, east = bounds["west"], bounds["east"]
    north_y, south_y = float(merc_y(bounds["north"])), float(merc_y(bounds["south"]))
    width, height = image.size

    def xy(lng: float, lat: float) -> tuple[float, float]:
        return (lng - west) / (east - west) * width, (north_y - float(merc_y(lat))) / (north_y - south_y) * height

    for lake in lakes:
        if lake["b"][2] < west or lake["b"][0] > east or lake["b"][3] < bounds["south"] or lake["b"][1] > bounds["north"]:
            continue
        p = lake.get("p") or []
        points = _unwrap([(float(p[i]), float(p[i + 1])) for i in range(0, len(p) - 1, 2)])
        if len(points) < 3:
            continue
        for shift in (-360, 0, 360):
            pts = [xy(lng + shift, lat) for lng, lat in points]
            draw.polygon(pts, fill=(*LAKE_RGB.astype(int), 205))
            draw.line(pts + [pts[0]], fill=(*LAKE_EDGE_RGB.astype(int), 220), width=1)
    for river in rivers:
        if river["b"][2] < west or river["b"][0] > east or river["b"][3] < bounds["south"] or river["b"][1] > bounds["north"]:
            continue
        p = river.get("p") or []
        points = _unwrap([(float(p[i]), float(p[i + 1])) for i in range(0, len(p) - 1, 2)])
        if len(points) < 2:
            continue
        rank = int(river.get("r", 5))
        line_width = max(1, min(4, round(3.4 - rank * 0.28)))
        for shift in (-360, 0, 360):
            pts = [xy(lng + shift, lat) for lng, lat in points]
            draw.line(pts, fill=(*RIVER_BANK_RGB.astype(int), 120), width=line_width + 1)
            draw.line(pts, fill=(*RIVER_RGB.astype(int), 220), width=line_width)
