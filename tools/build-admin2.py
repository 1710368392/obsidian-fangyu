#!/usr/bin/env python3
"""外国二级行政区（admin-2）数据构建：GADM / geoBoundaries → 紧凑 JSON。

为什么要这一步：Obsidian 运行时连不上 geoBoundaries / GADM（2026-10-24 实测，
只有阿里云 DataV 可达），所以外国二级区只能由用户手动下载、本地转换。
转换后按国一份，放进 data/world-admin2/，随插件包分发（不联网）。

输入：
  - GADM 的 gadm41_XXX_N.json.zip（任意 level；法国 N=3 才是「比省更细」的一级，
    因为 GADM 的 N=2 对法国正好等于我们已有的 department）
  - 或 geoBoundaries 的 *.geojson / *.json（要素里取 shapeName / shapeISO）
输出：
  - <out>/<ISO>.json       { format, iso, country, level, units: [{n, p, b, rings}] }
  - <out>/index.json        { "<NE 国名>": "<ISO>", ... }（插件按国名查文件）

用法：
  python tools/build-admin2.py gadm41_FRA_3.json.zip data/world-admin2
  python tools/build-admin2.py gadm41_FRA_3.json.zip data/world-admin2 --ne-name France
  python tools/build-admin2.py geoBoundaries-USA-ADM2.geojson data/world-admin2 --level 2
"""

import argparse
import io
import json
import os
import sys
import zipfile

# 坐标保留三位小数（约 111m）：z5.5 时 1° ≈ 46px，0.001° 远小于 1px
DEC = 3
# 相邻点最小间距（度）：比这更近的直接丢，压点数用（≈ 0.5km）
MIN_STEP = 0.004


def load_source(path):
    """读 zip 里的 json 或明文 json/geojson，返回 FeatureCollection"""
    if path.lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            names = [n for n in z.namelist() if n.lower().endswith((".json", ".geojson"))]
            if not names:
                raise SystemExit("zip 里没有 json/geojson")
            raw = z.read(names[0])
    else:
        with io.open(path, "rb") as f:
            raw = f.read()
    d = json.loads(raw.decode("utf-8-sig"))
    if d.get("type") == "FeatureCollection":
        return d
    if isinstance(d, list):
        return {"type": "FeatureCollection", "features": d}
    raise SystemExit("不是 FeatureCollection")


def poly_rings(geom):
    """Polygon / MultiPolygon → 环列表（外环+内环都留，绘制时 evenodd）"""
    if not geom:
        return []
    t = geom.get("type")
    if t == "Polygon":
        return list(geom.get("coordinates") or [])
    if t == "MultiPolygon":
        return [r for poly in (geom.get("coordinates") or []) for r in poly]
    return []


def thin(ring):
    """保首点 + 按最小间距抽稀 + 保末点，坐标降精度"""
    out = []
    last = None
    for pt in ring:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            continue
        x, y = round(float(pt[0]), DEC), round(float(pt[1]), DEC)
        if last is not None:
            dx, dy = x - last[0], y - last[1]
            if dx * dx + dy * dy < MIN_STEP * MIN_STEP:
                continue
        out.extend([x, y])
        last = (x, y)
    if len(out) < 8:
        return None
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", help="GADM .json.zip 或 geoBoundaries .geojson")
    ap.add_argument("out", help="输出目录（通常是 data/world-admin2）")
    ap.add_argument("--ne-name", help="NE 数据里的国名（index 键）；缺省用数据里的 COUNTRY")
    ap.add_argument("--level", type=int, default=0, help="层级号（仅记录）")
    args = ap.parse_args()

    fc = load_source(args.src)
    feats = fc.get("features") or []
    if not feats:
        raise SystemExit("要素为空")

    units = []
    iso = ""
    country = ""
    for f in feats:
        p = f.get("properties") or {}
        # GADM 的名字字段跟着层级走：level N 用 NAME_N。取「最深的非空 NAME_k」，
        # 上一层那个当 parent——这样同一个脚本能吃任意 level
        names = [p.get(f"NAME_{k}") for k in (1, 2, 3, 4)]
        names = [x for x in names if x]
        name = names[-1] if names else (p.get("shapeName") or p.get("name") or "")
        parent = names[-2] if len(names) >= 2 else ""
        iso = iso or (p.get("GID_0") or p.get("shapeISO") or "")
        country = country or (p.get("COUNTRY") or p.get("shapeGroup") or "")
        rings = []
        minx = miny = 1e9
        maxx = maxy = -1e9
        for ring in poly_rings(f.get("geometry")):
            r = thin(ring)
            if not r:
                continue
            rings.append(r)
            for i in range(0, len(r), 2):
                lng, lat = r[i], r[i + 1]
                minx, maxx = min(minx, lng), max(maxx, lng)
                miny, maxy = min(miny, lat), max(maxy, lat)
        if not rings:
            continue
        units.append(
            {
                "n": name,
                "p": parent,
                "b": [round(minx, DEC), round(miny, DEC), round(maxx, DEC), round(maxy, DEC)],
                "rings": rings,
            }
        )

    if not units:
        raise SystemExit("没有可用要素")

    os.makedirs(args.out, exist_ok=True)
    iso = iso or "UNK"
    doc = {
        "format": "fangyu-admin2/1",
        "iso": iso,
        "country": country or args.ne_name or "",
        "level": args.level,
        "units": units,
    }
    out_file = os.path.join(args.out, f"{iso}.json")
    with io.open(out_file, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))

    idx_path = os.path.join(args.out, "index.json")
    idx = {}
    if os.path.exists(idx_path):
        with io.open(idx_path, encoding="utf-8") as f:
            idx = json.load(f)
    idx[args.ne_name or country or iso] = iso
    with io.open(idx_path, "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=1, sort_keys=True)

    pts = sum(len(r) // 2 for u in units for r in u["rings"])
    size = os.path.getsize(out_file) / 1024
    print(f"{iso}: {len(units)} 个二级区 / {pts} 点 → {out_file} ({size:.0f}KB)")
    print(f"index: {idx}")


if __name__ == "__main__":
    sys.exit(main())
