#!/usr/bin/env python3
"""把 Natural Earth 的河流 / 湖泊 GeoJSON 压成方舆的离线水系包。

来源：Natural Earth 1:10m / 1:50m（公有领域）。
输出：data/water/water.json（format = fangyu-water/1）。

只做三件事：
1. 河流只保留 River（丢掉 Lake Centerline，避免和湖泊面重复）；
2. 湖泊只取外环（这个尺度下岛屿洞可以忽略），MultiPolygon 拆成多个；
3. Douglas-Peucker 抽稀，坐标保留 4 位小数（约 11m），保证放大不糊。

用法：
  python tools/build-water.py \
    --rivers .water-src/ne_10m_rivers.geojson \
    --lakes  .water-src/ne_10m_lakes.geojson \
    --out    data/water/water.json
"""
from __future__ import annotations

import argparse
import json
import math
import os

TOL = 0.008  # 度；10m 数据在 1:1 放大下仍远细于屏幕像素


def simplify(points: list[list[float]], tol: float) -> list[list[float]]:
    """Douglas-Peucker；输入 [[lng,lat],...]，输出抽稀后的点。"""
    if len(points) <= 2:
        return points

    def d2(p, a, b):
        px, py = p
        ax, ay = a
        bx, by = b
        dx, dy = bx - ax, by - ay
        if dx == 0 and dy == 0:
            return (px - ax) ** 2 + (py - ay) ** 2
        t = ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)
        t = max(0.0, min(1.0, t))
        qx, qy = ax + t * dx, ay + t * dy
        return (px - qx) ** 2 + (py - qy) ** 2

    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    tol2 = tol * tol
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        best, idx = -1.0, -1
        for k in range(i + 1, j):
            dd = d2(points[k], points[i], points[j])
            if dd > best:
                best, idx = dd, k
        if best > tol2:
            keep[idx] = True
            stack.append((i, idx))
            stack.append((idx, j))
    return [p for p, k in zip(points, keep) if k]


def bbox(points: list[list[float]]) -> list[float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return [round(min(xs), 2), round(min(ys), 2), round(max(xs), 2), round(max(ys), 2)]


def flat(points: list[list[float]]) -> list[float]:
    out = []
    for lng, lat in points:
        out.append(round(lng, 4))
        out.append(round(lat, 4))
    return out


def read_rivers(path: str) -> list[dict]:
    doc = json.load(open(path, encoding="utf-8"))
    out = []
    for f in doc.get("features", []):
        p = f.get("properties") or {}
        if p.get("featurecla") != "River":
            continue
        g = f.get("geometry") or {}
        lines = []
        if g.get("type") == "LineString":
            lines = [g.get("coordinates") or []]
        elif g.get("type") == "MultiLineString":
            lines = g.get("coordinates") or []
        for line in lines:
            pts = [[float(x), float(y)] for x, y in line if len(line) >= 2]
            pts = simplify(pts, TOL)
            if len(pts) < 2:
                continue
            out.append({
                "n": p.get("name") or "",
                "r": int(p.get("scalerank") or 8),
                "z": round(float(p.get("min_zoom") or 6), 1),
                "b": bbox(pts),
                "p": flat(pts),
            })
    out.sort(key=lambda x: (x["r"], x["z"]))
    return out


def read_lakes(path: str) -> list[dict]:
    doc = json.load(open(path, encoding="utf-8"))
    out = []
    for f in doc.get("features", []):
        p = f.get("properties") or {}
        g = f.get("geometry") or {}
        polys = []
        if g.get("type") == "Polygon":
            polys = [g.get("coordinates") or []]
        elif g.get("type") == "MultiPolygon":
            polys = g.get("coordinates") or []
        for poly in polys:
            if not poly:
                continue
            ring = [[float(x), float(y)] for x, y in poly[0] if len(poly[0]) >= 3]
            ring = simplify(ring, TOL)
            if len(ring) < 3:
                continue
            if ring[0] != ring[-1]:
                ring.append(ring[0])
            out.append({
                "n": p.get("name") or "",
                "r": int(p.get("scalerank") or 6),
                "z": round(float(p.get("min_zoom") or 5), 1),
                "b": bbox(ring),
                "p": flat(ring),
            })
    out.sort(key=lambda x: (x["r"], x["z"]))
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rivers", required=True)
    ap.add_argument("--lakes", required=True)
    ap.add_argument("--out", default="data/water/water.json")
    args = ap.parse_args()

    rivers = read_rivers(args.rivers)
    lakes = read_lakes(args.lakes)
    doc = {
        "format": "fangyu-water/1",
        "source": "Natural Earth 1:10m rivers / lakes (public domain)",
        "rivers": rivers,
        "lakes": lakes,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(",", ":"))
    size = os.path.getsize(args.out)
    print(f"rivers {len(rivers)} / lakes {len(lakes)} / {size/1024/1024:.2f} MB -> {args.out}")


if __name__ == "__main__":
    main()
