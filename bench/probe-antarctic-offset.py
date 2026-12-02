#!/usr/bin/env python3
"""Diagnose the Antarctic terrain offset reported on the globe.

Probe A: sample the baked cube-ny WebP alpha along Natural Earth 10m coastline
rings (lat <= -65, i.e. the pure Bedmap3 region below the legacy blend band)
and compare coverage-boundary longitudes per latitude circle against the
outline longitudes.  A pure rotation about the pole shows up as a constant
dLng; a scale error as dLng proportional to lng.

Run:  python -I bench/probe-antarctic-offset.py
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
FACE = "ny"
SIZE = 4096


def ny_uv(lat: float, lng: float) -> tuple[float, float]:
    """Builder convention: cube ny pixel (u,v) for a geographic point."""
    la, lo = math.radians(lat), math.radians(lng)
    x, y, z = math.cos(la) * math.cos(lo), math.sin(la), math.cos(la) * math.sin(lo)
    m = -y  # |y|, y < 0 south of -64
    u = (x / m + 1) / 2
    v = (-z / m + 1) / 2
    return u, v


def sample_alpha(alpha: np.ndarray, lat: float, lng: float) -> float:
    u, v = ny_uv(lat, lng)
    col = u * SIZE - 0.5
    row = v * SIZE - 0.5
    c0, r0 = int(math.floor(col)), int(math.floor(row))
    fc, fr = col - c0, row - r0
    if r0 < 0 or c0 < 0 or r0 + 1 >= SIZE or c0 + 1 >= SIZE:
        return 0.0
    a00 = alpha[r0, c0]
    a01 = alpha[r0, c0 + 1]
    a10 = alpha[r0 + 1, c0]
    a11 = alpha[r0 + 1, c0 + 1]
    return float(
        a00 * (1 - fr) * (1 - fc) + a01 * (1 - fr) * fc
        + a10 * fr * (1 - fc) + a11 * fr * fc
    ) / 255.0


def ring_crossings(ring: list[float], lat_ring: float) -> list[float]:
    """Longitudes where a closed (lng,lat) ring crosses a latitude circle."""
    out: list[float] = []
    n = len(ring) // 2
    for i in range(n):
        lng1, lat1 = ring[2 * i], ring[2 * i + 1]
        lng2, lat2 = ring[2 * ((i + 1) % n)], ring[2 * ((i + 1) % n) + 1]
        if (lat1 - lat_ring) * (lat2 - lat_ring) < 0:
            f = (lat_ring - lat1) / (lat2 - lat1)
            out.append(lng1 + f * (lng2 - lng1))
    return sorted(out)


def coverage_crossings(alpha: np.ndarray, lat_ring: float, step_deg: float = 0.02) -> list[float]:
    """Longitudes where baked alpha crosses 0.5 along a latitude circle."""
    lngs = np.arange(-180.0, 180.0, step_deg)
    vals = np.array([sample_alpha(alpha, lat_ring, float(lng)) for lng in lngs])
    out = []
    for i in range(len(lngs) - 1):
        a, b = vals[i], vals[i + 1]
        if (a - 0.5) * (b - 0.5) < 0:
            f = (0.5 - a) / (b - a)
            out.append(float(lngs[i] + f * step_deg))
    return out


def match_shifts(outline: list[float], baked: list[float]) -> list[float]:
    """Signed dLng = baked - outline for nearest-outline matching."""
    shifts = []
    for b in baked:
        best = min(outline, key=lambda o: min(abs(b - o), abs(b - o + 360), abs(b - o - 360)))
        d = b - best
        if d > 180:
            d -= 360
        if d < -180:
            d += 360
        if abs(d) < 15:  # ignore gross mismatches (fjords / disjoint features)
            shifts.append(d)
    return shifts


def main() -> None:
    doc = json.loads((ROOT / "data" / "world-outline-10m.json").read_text(encoding="utf-8"))
    rings = doc["land"]
    with Image.open(ROOT / "data" / "terrain" / "cube" / f"cube-{FACE}-{SIZE}.webp") as im:
        alpha = np.array(im.convert("RGBA"))[..., 3].astype(np.float32)

    outline_rings = [r for r in rings if len(r) >= 6]
    print(f"outline rings: {len(outline_rings)}; baked face {FACE} {SIZE}px")
    for lat_ring in (-66.0, -70.0, -74.0, -78.0):
        outline_pts: list[float] = []
        for r in outline_rings:
            outline_pts.extend(ring_crossings(r, lat_ring))
        baked_pts = coverage_crossings(alpha, lat_ring)
        shifts = match_shifts(outline_pts, baked_pts)
        if not shifts:
            print(f"lat {lat_ring}: no comparable crossings (outline {len(outline_pts)}, baked {len(baked_pts)})")
            continue
        arr = np.array(shifts)
        med = float(np.median(arr))
        iqr = float(np.percentile(arr, 75) - np.percentile(arr, 25))
        print(
            f"lat {lat_ring}: outline {len(outline_pts)} baked {len(baked_pts)} matched {len(shifts)}"
            f" | dLng median {med:+.3f} deg  IQR {iqr:.3f}  mean {float(arr.mean()):+.3f}"
        )
        # sector breakdown to distinguish rotation from distortion
        west = np.array([d for d, b in zip(shifts, baked_pts) if ((b - d + 180) % 360) - 180 < 0])
        east = np.array([d for d, b in zip(shifts, baked_pts) if ((b - d + 180) % 360) - 180 >= 0])
        if west.size:
            print(f"    west half: median {float(np.median(west)):+.3f} (n={west.size})")
        if east.size:
            print(f"    east half: median {float(np.median(east)):+.3f} (n={east.size})")


if __name__ == "__main__":
    main()
