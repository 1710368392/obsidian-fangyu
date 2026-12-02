#!/usr/bin/env python3
"""Rebuild all Mercator terrain blocks from DEM with baked ocean."""
from __future__ import annotations

import hashlib
import json
import os
import runpy
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
TOOLS = ROOT / "tools"
sys.path.insert(0, str(TOOLS))
TERRAIN = runpy.run_path(str(TOOLS / "build-terrain.py"))
from terrain_alpha import clean_rgba
from terrain_palette import COAST_TRANSITION_M, PALETTE_ID
from terrain_water import load_water


def rebuild_one(job):
    path, z, x, y, size, halo, norm, world, china, cache, water_doc, fade, quality = job
    rgba, bounds = TERRAIN["build_block"](z, x, y, size, halo, norm, Path(world), Path(china), Path(cache), water_doc, fade, 2)
    path = Path(path)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        Image.fromarray(clean_rgba(rgba), "RGBA").save(tmp, "WEBP", quality=quality, method=4, exact=True)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    return str(path), bounds, path.stat().st_size


def main() -> None:
    terrain = ROOT / "data" / "terrain"
    manifest_path = terrain / "tiles.json"
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    water_doc = load_water(ROOT / "data" / "water" / "water.json")
    cache = Path(tempfile.gettempdir()) / "fangyu-terrain"
    world = ROOT / "data" / "world-outline-10m.json"
    china = ROOT / "data" / "china-outline.json"
    groups = {}
    preserved = {entry["file"]: entry for entry in doc["tiles"] if "Bedmap3" in entry.get("source", "")}
    for entry in doc["tiles"]:
        groups.setdefault(entry["group"], []).append(entry)
    fade_by_group = {}
    for group, entries in groups.items():
        if group == "world-z7":
            continue
        fade_by_group[group] = {
            "west": min(e["bounds"]["west"] for e in entries),
            "east": max(e["bounds"]["east"] for e in entries),
            "south": min(e["bounds"]["south"] for e in entries),
            "north": max(e["bounds"]["north"] for e in entries),
        }
    jobs = []
    for entry in doc["tiles"]:
        if entry["file"] in preserved:
            continue
        jobs.append((
            str(terrain / "tiles" / entry["file"]), int(entry["zoom"]), int(entry["tileX"]), int(entry["tileY"]),
            int(entry["tilesX"]), 1, tuple(entry.get("norm", [-0.0166, 0.9433])), str(world), str(china), str(cache),
            water_doc, fade_by_group.get(entry["group"]), 84,
        ))
    print(f"rebuilding {len(jobs)} terrain blocks")
    results = {}
    with ProcessPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(rebuild_one, job) for job in jobs]
        for index, future in enumerate(as_completed(futures), 1):
            path, bounds, size = future.result()
            results[path] = (bounds, size)
            if index % 20 == 0 or index == len(futures):
                print(f"{index}/{len(futures)} {Path(path).name}")
    for index, entry in enumerate(doc["tiles"]):
        path = terrain / "tiles" / entry["file"]
        if entry["file"] in preserved:
            entry = dict(preserved[entry["file"]])
            entry["bytes"] = path.stat().st_size
        else:
            bounds, size = results[str(path)]
            entry["bounds"] = bounds
            entry["bytes"] = size
        entry["palette"] = PALETTE_ID
        entry["oceanBaked"] = True
        entry["waterBaked"] = False
        entry["oceanPalette"] = "ocean-paper/1"
        entry["coastTransitionM"] = COAST_TRANSITION_M
        old = str(entry.get("buildKey", ""))
        entry["buildKey"] = hashlib.sha256((old + "|" + PALETTE_ID + "|ocean-paper-v1|coast-20km-v1").encode("utf-8")).hexdigest()
        doc["tiles"][index] = entry
    doc["palette"] = PALETTE_ID
    doc["oceanBaked"] = True
    doc["waterBaked"] = False
    doc["oceanPalette"] = "ocean-paper/1"
    doc["coastTransitionM"] = COAST_TRANSITION_M
    doc["totalBytes"] = sum(int(e["bytes"]) for e in doc["tiles"])
    fd, tmp_name = tempfile.mkstemp(prefix=".tiles-", suffix=".tmp", dir=manifest_path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, manifest_path)
    finally:
        tmp.unlink(missing_ok=True)
    print(f"done: {doc['totalBytes']} bytes")


if __name__ == "__main__":
    main()
