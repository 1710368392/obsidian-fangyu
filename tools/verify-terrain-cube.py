#!/usr/bin/env python3
"""Verify a Fangyu terrain cube manifest, geometry, assets and Bedmap3 inputs."""
from __future__ import annotations

import argparse
import importlib.util
import json
import math
import sys
from datetime import datetime
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
# Importing the sibling builder must not create unrequested __pycache__ files.
sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).parent))
from terrain_water import ocean_color

SPEC = importlib.util.spec_from_file_location("build_terrain_cube", Path(__file__).with_name("build-terrain-cube.py"))
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("cannot import build-terrain-cube.py")
CUBE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CUBE)


class VerificationError(RuntimeError):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise VerificationError(message)


def close(actual: float, expected: float, tolerance: float, message: str) -> None:
    require(abs(actual - expected) <= tolerance, f"{message}: {actual} != {expected} (tol {tolerance})")


def verify_geometry() -> None:
    normals = {
        "px": np.array([1.0, 0.0, 0.0]),
        "nx": np.array([-1.0, 0.0, 0.0]),
        "py": np.array([0.0, 1.0, 0.0]),
        "ny": np.array([0.0, -1.0, 0.0]),
        "pz": np.array([0.0, 0.0, 1.0]),
        "nz": np.array([0.0, 0.0, -1.0]),
    }
    expected_geo = {
        "px": (0.0, 0.0),
        "nx": (180.0, 0.0),
        "py": (0.0, 90.0),
        "ny": (0.0, -90.0),
        "pz": (90.0, 0.0),
        "nz": (-90.0, 0.0),
    }
    max_uv_error = 0.0
    for face in CUBE.FACE_ORDER:
        center = CUBE.cube_directions(face, np.array(0.0), np.array(0.0))
        require(np.allclose(center, normals[face], atol=1e-12), f"{face} center direction is wrong")
        lng, lat = CUBE.direction_to_geo(center)
        if face not in ("py", "ny"):
            delta = abs((float(lng) - expected_geo[face][0] + 180.0) % 360.0 - 180.0)
            require(delta <= 1e-12, f"{face} center longitude: {lng} != {expected_geo[face][0]}")
        close(float(lat), expected_geo[face][1], 1e-12, f"{face} center latitude")
        for s in (-0.9, -0.5, -0.1, 0.0, 0.1, 0.5, 0.9):
            for t in (-0.9, -0.5, -0.1, 0.0, 0.1, 0.5, 0.9):
                direction = CUBE.cube_directions(face, np.array(s), np.array(t))
                got_face, got_s, got_t = CUBE.direction_to_cube(direction)
                require(got_face == face, f"UV round-trip changed face {face} to {got_face}")
                max_uv_error = max(max_uv_error, abs(float(got_s) - s), abs(float(got_t) - t))
        # Check actual pixel-center UV inversion, not only the continuous formula.
        size = 256
        ii = np.array([0, 1, 31, 127, 128, 254, 255])
        jj = np.array([255, 200, 128, 64, 1, 0, 127])
        s = 2 * (ii + 0.5) / size - 1
        t = 2 * (jj + 0.5) / size - 1
        _, got_s, got_t = CUBE.direction_to_cube(CUBE.cube_directions(face, s, t))
        pixel_i = (got_s + 1) * size / 2 - 0.5
        pixel_j = (got_t + 1) * size / 2 - 0.5
        require(np.max(np.abs(pixel_i - ii)) < 1e-9, f"{face} pixel U round-trip failed")
        require(np.max(np.abs(pixel_j - jj)) < 1e-9, f"{face} pixel V round-trip failed")
    require(max_uv_error < 1e-12, f"continuous UV round-trip error {max_uv_error}")

    for lng, lat in ((0.0, 0.0), (90.0, 0.0), (30.0, 45.0), (-78.5253, -85.6169)):
        la, lo = math.radians(lat), math.radians(lng)
        direction = np.array([math.cos(la) * math.cos(lo), math.sin(la), math.cos(la) * math.sin(lo)])
        got_lng, got_lat = CUBE.direction_to_geo(direction)
        close(float(got_lng), lng, 1e-10, f"legacy geographic longitude {lng},{lat}")
        close(float(got_lat), lat, 1e-10, f"legacy geographic latitude {lng},{lat}")

    # Pair every face edge by its shared direction curve.  Each of the twelve
    # cube edges must have exactly one partner, in either parameter direction.
    q = np.linspace(-1, 1, 65)
    edges: list[tuple[str, str, np.ndarray]] = []
    for face in CUBE.FACE_ORDER:
        edges.extend(
            [
                (face, "top", CUBE.cube_directions(face, q, np.full_like(q, -1))),
                (face, "bottom", CUBE.cube_directions(face, q, np.full_like(q, 1))),
                (face, "left", CUBE.cube_directions(face, np.full_like(q, -1), q)),
                (face, "right", CUBE.cube_directions(face, np.full_like(q, 1), q)),
            ]
        )
    partners = [0] * len(edges)
    max_edge_error = 0.0
    for i, (face_i, edge_i, directions_i) in enumerate(edges):
        for j in range(i + 1, len(edges)):
            face_j, edge_j, directions_j = edges[j]
            if face_i == face_j:
                continue
            error = min(
                float(np.max(np.linalg.norm(directions_i - directions_j, axis=1))),
                float(np.max(np.linalg.norm(directions_i - directions_j[::-1], axis=1))),
            )
            if error < 1e-12:
                partners[i] += 1
                partners[j] += 1
                max_edge_error = max(max_edge_error, error)
    require(all(count == 1 for count in partners), f"cube edge pairing is not one-to-one: {partners}")
    print(f"geometry: 6 centers, UV round-trips and 12 shared edges OK (max errors {max_uv_error:.2e}, {max_edge_error:.2e})")


def verify_manifest(doc: dict, manifest_path: Path, size: int | None) -> tuple[int, dict[str, list[dict]]]:
    require(doc.get("format") == "fangyu-terrain-cube/1", "wrong manifest format")
    require(doc.get("version") == 1, "wrong manifest version")
    require(doc.get("palette") == CUBE.PALETTE_ID, "wrong terrain palette")
    if doc.get("oceanBaked"):
        require(doc.get("waterBaked") is False, "water features must stay disabled in the baked terrain")
        require(doc.get("oceanPalette") == "ocean-paper/1", "wrong baked ocean palette")
        close(float(doc.get("coastTransitionM", math.nan)), 20000.0, 1e-9, "coastTransitionM")
    require(doc.get("faceOrder") == list(CUBE.FACE_ORDER), "faceOrder must be px,nx,py,ny,pz,nz")
    close(float(doc.get("legacyCutLat", math.nan)), -58.0, 1e-12, "legacyCutLat")
    for key in ("source", "license", "attribution"):
        require(isinstance(doc.get(key), str) and doc[key].strip(), f"missing {key}")
    try:
        generated = datetime.fromisoformat(str(doc["generatedAt"]).replace("Z", "+00:00"))
        require(generated.tzinfo is not None, "generatedAt must include a timezone")
    except (KeyError, ValueError) as exc:
        raise VerificationError(f"invalid generatedAt: {exc}") from exc
    norm = doc.get("norm")
    require(isinstance(norm, list) and len(norm) == 2, "norm must be [lo,hi]")
    require(all(isinstance(v, (int, float)) and math.isfinite(v) for v in norm), "norm must be finite")
    require(float(norm[0]) < float(norm[1]), "norm lo must be below hi")
    lighting = doc.get("lighting")
    require(isinstance(lighting, dict), "missing fixed-light metadata")
    require(lighting.get("type") == "fixed", "terrain lighting must be fixed")
    close(float(lighting.get("azimuth", math.nan)), CUBE.FIXED_LIGHT_AZIMUTH, 1e-12, "fixed-light azimuth")
    close(float(lighting.get("altitude", math.nan)), CUBE.FIXED_LIGHT_ALTITUDE, 1e-12, "fixed-light altitude")
    text = json.dumps(doc, ensure_ascii=False)
    for token in (
        "Pritchard et al.",
        "NERC Environmental Data Service",
        "UK Polar Data Centre",
        "Version 1.0",
        CUBE.BEDMAP_DATA_DOI,
        CUBE.BEDMAP_PAPER_DOI,
        "CC BY 4.0",
        CUBE.LICENSE_URL,
        "AWS Terrain Tiles",
        "Joerd",
        "Modified",
    ):
        require(token in text, f"attribution/source metadata is missing {token!r}")
    require("public domain" not in str(doc.get("license", "")).lower(), "mixed AWS/Joerd data must not be labeled public domain")

    faces = doc.get("faces")
    ocean_baked = bool(doc.get("oceanBaked"))
    require(isinstance(faces, list) and len(faces) == (12 if ocean_baked else 17), "manifest face count does not match ocean mode")
    if size is None:
        low_sizes = {
            int(face["size"])
            for face in faces
            if face.get("face") != "ny" and float(face.get("minZoom", math.nan)) == 0.0
        }
        require(len(low_sizes) == 1, "cannot infer one ordinary low-resolution size")
        size = low_sizes.pop()
    require(size >= 8 and not (size & (size - 1)), "verification size must be a power of two >= 8")
    if size >= 256:
        require(size == (2048 if ocean_baked else 1024), "production low face size does not match ocean mode")
    expected_zooms: dict[tuple[str, int], tuple[float, float]] = {}
    for face in CUBE.FACE_ORDER:
        specs = (
            [(size, 0.0, 5.6), (2 * size, 5.4, 14.0)]
            if face == "ny"
            else [(size, 0.0, 6.6), (2 * size, 6.4, 14.0)]
        ) if ocean_baked else (
            [(2 * size, 0.0, 5.6), (4 * size, 5.4, 14.0)]
            if face == "ny"
            else [(size, 0.0, 5.6), (2 * size, 5.4, 6.6), (4 * size, 6.4, 14.0)]
        )
        for n, min_zoom, max_zoom in specs:
            expected_zooms[(face, n)] = (min_zoom, max_zoom)
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    ocean_baked = bool(doc.get("oceanBaked"))
    seen: set[tuple[str, int]] = set()
    grouped: dict[str, list[dict]] = {face: [] for face in CUBE.FACE_ORDER}
    for face in faces:
        code = face.get("face")
        require(code in CUBE.FACE_ORDER, f"invalid face code: {code}")
        n = face.get("size")
        require(isinstance(n, int) and not isinstance(n, bool), f"{code} size must be an integer")
        require((code, n) not in seen, f"duplicate face {code}:{n}")
        seen.add((code, n))
        require((code, n) in expected_zooms, f"unexpected {code} size {n}")
        min_zoom, max_zoom = expected_zooms[(code, n)]
        close(float(face["minZoom"]), min_zoom, 1e-12, f"{code}:{n} minZoom")
        close(float(face["maxZoom"]), max_zoom, 1e-12, f"{code}:{n} maxZoom")
        require(face.get("file") == f"cube-{code}-{n}.webp", f"wrong filename for {code}:{n}")
        require("/" not in face["file"] and "\\" not in face["file"], "face file must be a basename")
        path = manifest_path.parent / "cube" / face["file"]
        require(path.is_file(), f"missing WebP: {path}")
        actual_bytes = path.stat().st_size
        require(face.get("bytes") == actual_bytes, f"byte count mismatch for {path}")
        with Image.open(path) as im:
            require(im.format == "WEBP", f"not WebP: {path}")
            require(im.mode in (("RGB", "RGBA") if ocean_baked else ("RGBA",)), f"unexpected mode: {path} ({im.mode})")
            require(im.size == (n, n), f"dimension mismatch for {path}: {im.size}")
            im.load()
        grouped[code].append(face)
    require(seen == set(expected_zooms), "face/size coverage is incomplete")
    print(f"manifest: {len(faces)} WebPs match dimensions, byte counts, names and zoom ranges (low size {size})")
    return size, grouped


def verify_images(manifest_path: Path, grouped: dict[str, list[dict]]) -> None:
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    ocean_baked = bool(doc.get("oceanBaked"))
    for code in CUBE.FACE_ORDER:
        for face in grouped[code]:
            path = manifest_path.parent / "cube" / face["file"]
            with Image.open(path) as im:
                rgba = np.array(im.convert("RGBA"))
            if ocean_baked:
                require(int(rgba[..., 3].min()) == 255, f"baked ocean has a transparent hole: {path}")
            else:
                transparent = rgba[..., 3] == 0
                if transparent.any():
                    require(not np.any(rgba[transparent, :3]), f"transparent RGB is not zero: {path}")

    # Every direction below -85 degrees is deep Antarctic ice.  No transparent
    # or lossy-alpha hole is allowed there in either South Pole face level.
    for face in grouped["ny"]:
        path = manifest_path.parent / "cube" / face["file"]
        n = int(face["size"])
        with Image.open(path) as im:
            alpha = np.array(im.convert("RGBA"))[..., 3]
        s = 2 * (np.arange(n, dtype=np.float64) + 0.5) / n - 1
        min_alpha = 255
        polar_pixels = 0
        for start in range(0, n, 128):
            end = min(n, start + 128)
            t = 2 * (np.arange(start, end, dtype=np.float64) + 0.5) / n - 1
            direction = CUBE.cube_directions("ny", s[None, :], t[:, None])
            _, lat = CUBE.direction_to_geo(direction)
            polar = lat < -85.0
            polar_pixels += int(polar.sum())
            if polar.any():
                min_alpha = min(min_alpha, int(alpha[start:end][polar].min()))
        require(polar_pixels > 0, f"no polar-cap pixels in {path}")
        require(min_alpha >= 250, f"Antarctic hole below -85 degrees in {path}: min alpha {min_alpha}")
        center_alpha = int(alpha[n // 2 - 1 : n // 2 + 1, n // 2 - 1 : n // 2 + 1].min())
        require(center_alpha >= 250, f"South Pole is transparent in {path}")
        vinson = CUBE.cube_directions("ny", *geo_direction_s_t(-78.5253, -85.6169))
        v_face, vs, vt = CUBE.direction_to_cube(vinson)
        require(v_face == "ny", "Vinson test direction does not belong to ny")
        vi = int(np.floor((float(vs) + 1) * n / 2))
        vj = int(np.floor((float(vt) + 1) * n / 2))
        require(int(alpha[vj, vi]) >= 250, f"Vinson Massif is transparent in {path}")
        print(f"Antarctica: {path.name} deep-cap pixels {polar_pixels}, min alpha {min_alpha}, pole/Vinson opaque")

    # North has no dedicated DEM in this South-first delivery. Without baked
    # ocean the legacy Mercator edge must stay transparent; with baked ocean it
    # becomes opaque polar water instead of leaking a stretched land edge.
    for face in grouped["py"]:
        path = manifest_path.parent / "cube" / face["file"]
        n = int(face["size"])
        with Image.open(path) as im:
            alpha = np.array(im.convert("RGBA"))[..., 3]
        s = 2 * (np.arange(n, dtype=np.float64) + 0.5) / n - 1
        extrema = 255 if ocean_baked else 0
        polar_pixels = 0
        for start in range(0, n, 128):
            end = min(n, start + 128)
            t = 2 * (np.arange(start, end, dtype=np.float64) + 0.5) / n - 1
            direction = CUBE.cube_directions("py", s[None, :], t[:, None])
            _, lat = CUBE.direction_to_geo(direction)
            polar = lat > 85.0
            polar_pixels += int(polar.sum())
            if polar.any():
                value = int(alpha[start:end][polar].min() if ocean_baked else alpha[start:end][polar].max())
                extrema = min(extrema, value) if ocean_baked else max(extrema, value)
        require(polar_pixels > 0, f"no north-cap pixels in {path}")
        if ocean_baked:
            require(extrema >= 250, f"baked polar ocean is transparent above 85N in {path}: min alpha {extrema}")
            print(f"Arctic: {path.name} above 85N is opaque baked ocean")
        else:
            require(extrema == 0, f"legacy Mercator edge leaks across North Pole in {path}: max alpha {extrema}")
            print(f"Arctic: {path.name} above 85N stays transparent pending real Arctic data")


def geo_direction_s_t(lat: float, lng: float) -> tuple[np.ndarray, np.ndarray]:
    """Independently map geographic axes to ny face coordinates."""
    la, lo = math.radians(lat), math.radians(lng)
    x = math.cos(la) * math.cos(lo)
    y = math.sin(la)
    z = math.cos(la) * math.sin(lo)
    m = -y
    return np.asarray(x / m), np.asarray(-z / m)


def verify_surface_colors(manifest_path: Path, grouped: dict[str, list[dict]]) -> None:
    def pixel(lat: float, lng: float) -> np.ndarray:
        la, lo = math.radians(lat), math.radians(lng)
        direction = np.array([math.cos(la) * math.cos(lo), math.sin(la), math.cos(la) * math.sin(lo)])
        face, s, t = CUBE.direction_to_cube(direction)
        meta = max(grouped[str(face)], key=lambda item: int(item["size"]))
        n = int(meta["size"])
        x = min(n - 1, max(0, int((float(s) + 1) * n / 2)))
        y = min(n - 1, max(0, int((float(t) + 1) * n / 2)))
        with Image.open(manifest_path.parent / "cube" / meta["file"]) as im:
            return np.asarray(im.convert("RGB"))[y, x].astype(np.float32)

    for lng, lat in ((-150.0, 0.0), (-30.0, 0.0), (-44.5, -61.3)):
        expected = ocean_color(np.array(lat), np.array(lng))
        require(float(np.linalg.norm(pixel(lat, lng) - expected)) < 8.0, f"ocean is not slate blue at {lng},{lat}")
    for lat, lng in ((-66.37, 103.82), (-89.0, 0.0)):
        expected = ocean_color(np.array(lat), np.array(lng))
        require(float(np.linalg.norm(pixel(lat, lng) - expected)) > 5.0, f"Antarctic DEM hole exposes ocean at {lng},{lat}")
    print("surface: ocean uses paper gray; Antarctic sample points are not ocean-colored holes")


def verify_dem(doc: dict, dem_path: Path, tiles_path: Path) -> None:
    expected_hash = doc.get("sourceSha256")
    require(isinstance(expected_hash, str) and len(expected_hash) == 64, "sourceSha256 must be a SHA-256 string")
    print(f"hashing Bedmap3 source: {dem_path}")
    require(CUBE.sha256_file(dem_path) == expected_hash, "Bedmap3 sourceSha256 mismatch")
    legacy_hash = doc.get("legacySourceSha256")
    require(isinstance(legacy_hash, str) and len(legacy_hash) == 64, "legacySourceSha256 missing")
    print("hashing legacy tiles.json and selected world-z7 WebPs")
    require(CUBE.legacy_source_sha256(tiles_path) == legacy_hash, "legacy source hash mismatch")
    entries = CUBE.selected_z7_entries(tiles_path)
    require(all(float(tile["bounds"]["north"]) >= -62.0 - 1e-9 for tile in entries), "an Antarctic-only z7 sector can be sampled")
    require(all(not tile.get("polarEdgeY") and not tile.get("polarEdgeLat") for tile in entries), "a legacy Antarctic polar sector can be sampled")
    print(f"sources: Bedmap3 and {len(entries)} legacy z7 inputs match manifest hashes")

    dem = CUBE.load_dem(dem_path)
    row, col = CUBE.dem_row_col(np.array(-90.0), np.array(0.0))
    close(float(row), 6666.5, 1e-9, "South Pole DEM row")
    close(float(col), 6666.5, 1e-9, "South Pole DEM col")
    pole, pole_coverage = CUBE.sample_dem(dem, np.array(-90.0), np.array(123.0))
    expected_pole = float(np.mean(dem[6666:6668, 6666:6668], dtype=np.float64))
    close(float(pole), expected_pole, 1e-4, "South Pole bilinear elevation")
    close(float(pole_coverage), 1.0, 1e-7, "South Pole DEM coverage")

    lat, lng = -78.5253, -85.6169
    row, col = CUBE.dem_row_col(np.array(lat), np.array(lng))
    # The supplied coordinate gives 6471.256 with the exact formula; allow the
    # documented 6471.76 rounded reference while rejecting the old 6862.24 row.
    close(float(row), 6471.76, 0.6, "Vinson DEM row")
    require(abs(float(row) - 6862.24) > 100, "Vinson still uses the old reversed-y row")
    r0, c0 = int(math.floor(float(row))), int(math.floor(float(col)))
    fr, fc = float(row) - r0, float(col) - c0
    manual = (
        float(dem[r0, c0]) * (1 - fr) * (1 - fc)
        + float(dem[r0, c0 + 1]) * (1 - fr) * fc
        + float(dem[r0 + 1, c0]) * fr * (1 - fc)
        + float(dem[r0 + 1, c0 + 1]) * fr * fc
    )
    value, coverage = CUBE.sample_dem(dem, np.array(lat), np.array(lng))
    close(float(value), manual, 1e-4, "Vinson bilinear elevation")
    close(float(coverage), 1.0, 1e-7, "Vinson DEM coverage")
    print(f"DEM: pole row/col 6666.5, elevation {expected_pole:.2f} m; Vinson row/col {float(row):.6f}/{float(col):.6f}, elevation {manual:.2f} m")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--manifest", default=str(ROOT / "data" / "terrain" / "cube.json"))
    ap.add_argument("--size", type=int, help="expected low face size (default: infer; production must be 2048)")
    ap.add_argument("--dem", default=str(CUBE.DEFAULT_DEM))
    ap.add_argument("--tiles-manifest", default=str(CUBE.TILES_MANIFEST))
    args = ap.parse_args()
    manifest_path = Path(args.manifest).resolve()
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    verify_geometry()
    _, grouped = verify_manifest(doc, manifest_path, args.size)
    verify_images(manifest_path, grouped)
    verify_surface_colors(manifest_path, grouped)
    verify_dem(doc, Path(args.dem).resolve(), Path(args.tiles_manifest).resolve())
    print("PASS: terrain cube geometry, Antarctic coverage, WebPs, manifest and source hashes")


if __name__ == "__main__":
    main()
