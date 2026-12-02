#!/usr/bin/env python3
"""Bake styled rivers into transparent Cube layers; lakes stay vector."""
from __future__ import annotations

import hashlib
import json
import math
import os
import runpy
import tempfile
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
TERRAIN = ROOT / "data" / "terrain"
WATER = ROOT / "data" / "water"
CUBE = runpy.run_path(str(ROOT / "tools" / "build-terrain-cube.py"))
MASK_W = 8192
MASK_H = 4096
RIVER_BANK_RGB = np.array([205, 224, 221], dtype=np.float32)
RIVER_RGB = np.array([91, 143, 153], dtype=np.float32)


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def merc_y(lat: np.ndarray | float) -> np.ndarray:
    lat = np.clip(np.asarray(lat, dtype=np.float64), -85.05112878, 85.05112878)
    return (1 - np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) / np.pi) / 2


def unwrap(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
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


def xy(lng: float, lat: float) -> tuple[float, float]:
    return (lng + 180) / 360 * MASK_W, float(merc_y(lat)) * MASK_H


def draw_wrapped(draw: ImageDraw.ImageDraw, points: list[tuple[float, float]], width: int) -> None:
    points = unwrap(points)
    if len(points) < 2:
        return
    for shift in (-360, 0, 360):
        draw.line([xy(lng + shift, lat) for lng, lat in points], fill=255, width=width, joint="curve")


def build_masks(doc: dict) -> tuple[np.ndarray, np.ndarray]:
    image = Image.new("L", (MASK_W, MASK_H), 0)
    draw = ImageDraw.Draw(image)
    for river in doc.get("rivers", []):
        p = river.get("p") or []
        points = [(float(p[i]), float(p[i + 1])) for i in range(0, len(p) - 1, 2)]
        rank = int(river.get("r", 5))
        width = max(1, min(4, round(3.2 - rank * 0.25)))
        draw_wrapped(draw, points, width)
    image = image.filter(ImageFilter.GaussianBlur(0.35))
    bank = image.filter(ImageFilter.MaxFilter(3))
    return np.asarray(image, dtype=np.uint8), np.asarray(bank, dtype=np.uint8)


def sample(mask: np.ndarray, x: np.ndarray, y: np.ndarray) -> np.ndarray:
    return mask[y, x].astype(np.float32) / 255.0


def atomic_save(image: Image.Image, path: Path) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        image.save(tmp, "WEBP", quality=90, method=6, exact=True, lossless=True)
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


def main() -> None:
    water_path = WATER / "water.json"
    water_doc = json.loads(water_path.read_text(encoding="utf-8"))
    if water_doc.get("format") != "fangyu-water/1":
        raise ValueError("water.json format must be fangyu-water/1")
    river, river_bank = build_masks(water_doc)
    print(f"river mask: {MASK_W}x{MASK_H}, rivers={len(water_doc.get('rivers', []))}; lakes remain vector")

    cube_doc = json.loads((TERRAIN / "cube.json").read_text(encoding="utf-8"))
    water_dir = WATER / "cube"
    water_dir.mkdir(parents=True, exist_ok=True)
    water_faces = []
    for face in cube_doc["faces"]:
        code = face["face"]
        size = int(face["size"])
        overlay = np.zeros((size, size, 4), dtype=np.uint8)
        s = 2 * (np.arange(size, dtype=np.float64) + 0.5) / size - 1
        for start in range(0, size, 128):
            end = min(size, start + 128)
            t = 2 * (np.arange(start, end, dtype=np.float64) + 0.5) / size - 1
            direction = CUBE["cube_directions"](code, s[None, :], t[:, None])
            lng, lat = CUBE["direction_to_geo"](direction)
            x = (((lng + 180) / 360 * MASK_W).astype(np.int32)) % MASK_W
            y = np.clip((merc_y(lat) * MASK_H).astype(np.int32), 0, MASK_H - 1)
            bank_a = sample(river_bank, x, y)
            river_a = sample(river, x, y)
            alpha = np.maximum(bank_a * 0.30, river_a * 0.88)
            rgb = RIVER_BANK_RGB * (bank_a * 0.30)[..., None] + RIVER_RGB * (river_a * 0.88)[..., None]
            visible = alpha > 0.001
            rgb[visible] /= alpha[visible, None]
            overlay[start:end, ..., :3] = np.clip(np.rint(rgb), 0, 255).astype(np.uint8)
            overlay[start:end, ..., 3] = np.clip(np.rint(alpha * 255), 0, 255).astype(np.uint8)
            overlay[start:end][~visible, :3] = 0
        water_name = f"water-{code}-{size}.webp"
        atomic_save(Image.fromarray(overlay, "RGBA"), water_dir / water_name)
        water_faces.append({
            "face": code,
            "file": water_name,
            "size": size,
            "minZoom": face["minZoom"],
            "maxZoom": face["maxZoom"],
            "bytes": (water_dir / water_name).stat().st_size,
        })
        print(f"{code}:{size} water={water_faces[-1]['bytes']}")

    manifest = {
        "format": "fangyu-terrain-cube/1",
        "version": 1,
        "kind": "water",
        "faces": water_faces,
        "source": water_doc.get("source", "Natural Earth 1:10m rivers / lakes (public domain)"),
        "license": "public domain",
        "attribution": "Natural Earth 1:10m rivers; baked by Fangyu. Lakes remain vector.",
        "sourceSha256": sha256(water_path),
        "palette": "natural-water/1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "faceOrder": cube_doc.get("faceOrder", ["px", "nx", "py", "ny", "pz", "nz"]),
    }
    atomic_json(manifest, WATER / "cube.json")
    print(f"water bytes: {sum(int(f['bytes']) for f in water_faces)}")


if __name__ == "__main__":
    main()
