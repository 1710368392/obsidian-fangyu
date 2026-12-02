#!/usr/bin/env python3
"""Recolor existing baked terrain assets to the shared alpine-teal palette."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import runpy
import shutil
import sys
import tempfile
from concurrent.futures import ProcessPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

from terrain_palette import PALETTE_ID, recolor_webp

ROOT = Path(__file__).resolve().parent.parent
TERRAIN = ROOT / "data" / "terrain"


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_json(path: Path, doc: dict) -> None:
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.stem}-", suffix=".tmp", dir=path.parent)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        tmp.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)


def recolor_job(job: tuple[str, bool, bool, int, bool]) -> str:
    path, polar, lossless, method, grain = job
    recolor_webp(Path(path), quality=90 if lossless else 84, polar=polar, lossless=lossless, method=method, grain=grain)
    return path


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force", action="store_true", help="recolor even if manifests already use the target palette")
    args = parser.parse_args()
    manifests = [TERRAIN / name for name in ("tiles.json", "cube.json", "layers.json") if (TERRAIN / name).exists()]
    if not args.force and manifests:
        current = [json.loads(path.read_text(encoding="utf-8")).get("palette") for path in manifests]
        if all(value == PALETTE_ID for value in current):
            print(f"already {PALETTE_ID}; use --force to recolor again")
            return

    files = sorted(TERRAIN.rglob("*.webp"))
    files = [p for p in files if p.name != "polar-cap.webp"]
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    backup = ROOT / "verify" / f"alpine-style-{stamp}" / "pre-alpine"
    backup.mkdir(parents=True, exist_ok=True)
    for path in files + manifests:
        target = backup / path.relative_to(TERRAIN)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)

    polar_files = {p for p in files if p.parent.name == "cube" and p.name.startswith("cube-ny-")}
    tiles_path = TERRAIN / "tiles.json"
    if tiles_path.exists():
        tile_doc = json.loads(tiles_path.read_text(encoding="utf-8"))
        for entry in tile_doc.get("tiles", []):
            if float(entry.get("bounds", {}).get("south", 0)) < -60:
                polar_files.add(TERRAIN / "tiles" / entry["file"])
    cube_files = [path for path in files if path.parent.name == "cube"]
    tile_files = [path for path in files if path.parent.name != "cube"]
    for index, path in enumerate(cube_files):
        recolor_webp(path, polar=path in polar_files, lossless=True, method=6, grain=True)
        print(f"cube {index + 1}/{len(cube_files)} {path.name}")
    if tile_files:
        jobs = [(str(path), path in polar_files, False, 4, False) for path in tile_files]
        with ProcessPoolExecutor(max_workers=4) as pool:
            futures = [pool.submit(recolor_job, job) for job in jobs]
            for index, future in enumerate(as_completed(futures), 1):
                path = Path(future.result())
                if index % 25 == 0 or index == len(futures):
                    print(f"tiles {index}/{len(futures)} {path.relative_to(ROOT)}")

    if tiles_path.exists():
        doc = json.loads(tiles_path.read_text(encoding="utf-8"))
        doc["palette"] = PALETTE_ID
        for entry in doc.get("tiles", []):
            path = TERRAIN / "tiles" / entry["file"]
            if not path.exists():
                continue
            entry["bytes"] = path.stat().st_size
            entry["palette"] = PALETTE_ID
            old_key = str(entry.get("buildKey", ""))
            entry["buildKey"] = hashlib.sha256((old_key + "|" + PALETTE_ID).encode("utf-8")).hexdigest()
        doc["totalBytes"] = sum(int(t.get("bytes", 0)) for t in doc.get("tiles", []))
        atomic_json(tiles_path, doc)

    cube_path = TERRAIN / "cube.json"
    if cube_path.exists():
        doc = json.loads(cube_path.read_text(encoding="utf-8"))
        doc["palette"] = PALETTE_ID
        sys.path.insert(0, str(ROOT / "tools"))
        legacy_hash = runpy.run_path(str(ROOT / "tools" / "build-terrain-cube.py"))["legacy_source_sha256"](tiles_path)
        doc["legacySourceSha256"] = legacy_hash
        doc.setdefault("sourceDetails", {}).setdefault("legacy", {})["sha256"] = legacy_hash
        modifications = doc.get("sourceDetails", {}).get("bedmap3", {}).get("modifications", "")
        if "alpine emerald palette" not in modifications:
            doc.setdefault("sourceDetails", {}).setdefault("bedmap3", {})["modifications"] = (modifications + "; alpine emerald palette").strip("; ")
        for entry in doc.get("faces", []):
            path = TERRAIN / "cube" / entry["file"]
            if path.exists():
                entry["bytes"] = path.stat().st_size
        atomic_json(cube_path, doc)

    layers_path = TERRAIN / "layers.json"
    if layers_path.exists():
        doc = json.loads(layers_path.read_text(encoding="utf-8"))
        doc["palette"] = PALETTE_ID
        for layer in doc.get("layers", []):
            layer["palette"] = PALETTE_ID
        atomic_json(layers_path, doc)

    print(f"done: {len(files)} WebPs, palette={PALETTE_ID}, backup={backup}")


if __name__ == "__main__":
    main()
