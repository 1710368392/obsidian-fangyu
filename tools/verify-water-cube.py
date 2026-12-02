#!/usr/bin/env python3
"""Verify Fangyu's baked water Cube manifest and WebP assets."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
WATER = ROOT / "data" / "water"
FACE_ORDER = ["px", "nx", "py", "ny", "pz", "nz"]


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> None:
    manifest_path = WATER / "cube.json"
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    require(doc.get("format") == "fangyu-terrain-cube/1", "format must be fangyu-terrain-cube/1")
    require(doc.get("version") == 1, "version must be 1")
    require(doc.get("kind") == "water", "kind must be water")
    require(len(doc.get("faces", [])) == 17, "expected 17 water faces")
    seen: set[tuple[str, int]] = set()
    total = 0
    for face in doc["faces"]:
        code = face.get("face")
        size = face.get("size")
        require(code in FACE_ORDER, f"invalid face: {code}")
        require(isinstance(size, int) and size > 0 and (size & (size - 1)) == 0, f"invalid size: {size}")
        require((code, size) not in seen, f"duplicate face: {code}:{size}")
        seen.add((code, size))
        require(face.get("file") == f"water-{code}-{size}.webp", f"wrong filename: {code}:{size}")
        path = WATER / "cube" / face["file"]
        require(path.is_file(), f"missing WebP: {path}")
        require(face.get("bytes") == path.stat().st_size, f"byte count mismatch: {path}")
        with Image.open(path) as image:
            require(image.format == "WEBP", f"not WebP: {path}")
            require(image.mode == "RGBA", f"not RGBA: {path} ({image.mode})")
            require(image.size == (size, size), f"dimension mismatch: {path}: {image.size}")
            rgba = np.array(image.convert("RGBA"))
        alpha = rgba[..., 3]
        require(int(alpha.max()) > 0, f"empty water layer: {path}")
        require(int((alpha == 0).sum()) > 0, f"water layer is not transparent: {path}")
        require(not np.any(rgba[alpha == 0, :3]), f"transparent RGB is not zero: {path}")
        total += path.stat().st_size
    require(len(seen) == 17, "face/size coverage is incomplete")
    print(f"PASS: 17 baked water WebPs match manifest; total {total} bytes")


if __name__ == "__main__":
    main()
