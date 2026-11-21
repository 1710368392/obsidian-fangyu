#!/usr/bin/env python3
"""生成方舆的离线地形晕渲底图。

数据来源：AWS Terrain Tiles（Terrarium 编码，SRTM / GMTED2010 / ETOPO1，公共领域）。
本脚本只下载公开高程瓦片，自己计算山体阴影并输出 WebP；不包含也不复制任何
第三方项目的 GPL 图片或代码。

用法：
  python tools/build-terrain.py
  python tools/build-terrain.py --zoom 6 --quality 82
  python tools/build-terrain.py --mask data/china-outline.json

输出：
  data/terrain/relief.webp
  data/terrain/relief.json
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
TILE = 256
EARTH_M = 40075016.686

# 纸色：亮部接近 LAND，暗部是暖灰褐。色值由方舆自己的纸面调色板决定。
LIGHT = np.array([250, 244, 232], dtype=np.float32)
SHADOW = np.array([166, 146, 118], dtype=np.float32)


def merc_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def tile_bounds(z: int, x0: int, y0: int, tx: int, ty: int) -> dict[str, float]:
    n = 2 ** z
    north = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y0 / n))))
    south = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y0 + ty) / n))))
    west = x0 / n * 360 - 180
    east = (x0 + tx) / n * 360 - 180
    return {"west": west, "east": east, "south": south, "north": north}


def download_tile(z: int, x: int, y: int, cache: Path) -> np.ndarray | None:
    path = cache / str(z) / f"{x}_{y}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        last = None
        for _ in range(3):
            try:
                with urllib.request.urlopen(url, timeout=30) as r:
                    path.write_bytes(r.read())
                break
            except Exception as e:  # noqa: BLE001
                last = e
        else:
            print(f"  跳过 {z}/{x}/{y}: {last}", file=sys.stderr)
            return None
    try:
        a = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
        return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    except Exception as e:  # noqa: BLE001
        print(f"  解码失败 {path}: {e}", file=sys.stderr)
        return None


def build_elevation(z: int, x0: int, y0: int, tx: int, ty: int, cache: Path) -> np.ndarray:
    elev = np.zeros((ty * TILE, tx * TILE), dtype=np.float32)
    total = tx * ty
    done = 0
    for j in range(ty):
        for i in range(tx):
            t = download_tile(z, x0 + i, y0 + j, cache)
            if t is not None:
                elev[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE] = t
            done += 1
            if done % 20 == 0 or done == total:
                print(f"  高程瓦片 {done}/{total}")
    return elev


def hillshade(elev: np.ndarray, z: int) -> np.ndarray:
    """按 Web Mercator 像素空间计算山体阴影，返回 RGB。"""
    n = TILE * (2 ** z)
    rows = np.arange(elev.shape[0]) + 0.5
    lat = np.degrees(np.arctan(np.sinh(math.pi - 2 * math.pi * rows / n)))
    px_m = EARTH_M / n * np.cos(np.radians(lat))
    # 低缩放时地面细节被压平，适度夸大梯度；高缩放保持克制。
    zf = 2.4 * 1.45 ** (9 - z)
    land = np.maximum(elev, 0)
    dzdy, dzdx = np.gradient(land * zf)
    dzdx /= px_m[:, None]
    dzdy /= px_m[:, None]
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, dzdy)

    def shade(az_deg: float, alt_deg: float) -> np.ndarray:
        az, alt = math.radians(az_deg), math.radians(alt_deg)
        return np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)

    hs = 0.6 * shade(315, 40) + 0.2 * shade(270, 40) + 0.2 * shade(0, 40)
    t = np.clip(hs / math.sin(math.radians(40)), 0, 1) ** 1.55
    mass = 1 - 0.30 * np.clip(slope / math.radians(38), 0, 1)
    hyp = 1 - 0.14 * np.clip((land - 400) / 2600, 0, 1)
    rgb = (SHADOW + (LIGHT - SHADOW) * t[..., None]) * (mass * hyp)[..., None]
    return np.clip(rgb, 0, 255).astype(np.uint8)


def land_mask(
    width: int,
    height: int,
    bounds: dict[str, float],
    world_path: Path,
    china_path: Path,
    wrap: bool,
) -> Image.Image:
    """栅格化陆地遮罩：优先用方舆自己的 10m 世界轮廓，海里透明。

    世界轮廓之外再用中国轮廓补一刀，保证中国海岸比 10m 世界环更贴合插件底图。
    边缘先腐蚀 1px 再羽化，避免高程瓦片与海岸线差半个像素时在海上拉出毛边。
    """
    mask = Image.new("L", (width, height), 0)
    west, east = bounds["west"], bounds["east"]
    north_y, south_y = merc_y(bounds["north"]), merc_y(bounds["south"])

    def xy(lng: float, lat: float) -> tuple[float, float]:
        # Web Mercator 在 ±85.0511° 以外没有定义；南极环给 -90 时夹到底边。
        lat = max(-85.05112878, min(85.05112878, lat))
        return (
            (lng - west) / (east - west) * width,
            (north_y - merc_y(lat)) / (north_y - south_y) * height,
        )

    draw = ImageDraw.Draw(mask)
    drew_world = False
    if world_path.exists():
        doc = json.loads(world_path.read_text(encoding="utf-8"))
        rings = doc.get("land") or []
        boxes = doc.get("landBoxes") or []
        for idx, ring in enumerate(rings):
            box = boxes[idx] if idx < len(boxes) else None
            if box and (box[2] < west or box[0] > east or box[3] < bounds["south"] or box[1] > bounds["north"]):
                continue
            pts = [xy(ring[i], ring[i + 1]) for i in range(0, len(ring) - 1, 2)]
            if len(pts) >= 3:
                draw.polygon(pts, fill=255)
                drew_world = True

    if china_path.exists():
        doc = json.loads(china_path.read_text(encoding="utf-8"))
        for ring in doc.get("country") or []:
            pts = [xy(ring[i], ring[i + 1]) for i in range(0, len(ring) - 1, 2)]
            if len(pts) >= 3:
                draw.polygon(pts, fill=255)

    if not drew_world and not china_path.exists():
        return mask
    mask = mask.filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(1.2))
    # 图像是有限矩形：四边做线性渐隐，避免在视野里出现一条硬直线接缝。
    # 全球图横向要无缝拼接，所以只裁上下边，左右边保持不透明。
    arr = np.asarray(mask, dtype=np.float32)
    h, w = arr.shape
    feather = max(16, int(min(w, h) * 0.045))
    fx = np.ones(w, dtype=np.float32) if wrap else np.clip(np.minimum(np.arange(w), w - 1 - np.arange(w)) / feather, 0, 1)
    fy = np.clip(np.minimum(np.arange(h), h - 1 - np.arange(h)) / feather, 0, 1)
    arr *= fy[:, None] * fx[None, :]
    return Image.fromarray(arr.astype(np.uint8), "L")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--zoom", type=int, default=6)
    ap.add_argument("--west", type=float, default=56.0)
    ap.add_argument("--east", type=float, default=152.0)
    ap.add_argument("--south", type=float, default=3.0)
    ap.add_argument("--north", type=float, default=59.0)
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument("--wrap", action="store_true", help="横向无缝（全球图）；左右边不做渐隐")
    ap.add_argument("--mask", default=str(ROOT / "data" / "china-outline.json"))
    ap.add_argument("--world", default=str(ROOT / "data" / "world-outline-10m.json"))
    ap.add_argument("--out", default=str(ROOT / "data" / "terrain" / "relief.webp"))
    args = ap.parse_args()

    z = args.zoom
    n = 2 ** z
    x0 = max(0, math.floor((args.west + 180) / 360 * n))
    x1 = min(n, math.ceil((args.east + 180) / 360 * n))
    y0 = max(0, math.floor((1 - math.log(math.tan(math.radians(args.north)) + 1 / math.cos(math.radians(args.north))) / math.pi) / 2 * n))
    y1 = min(n, math.ceil((1 - math.log(math.tan(math.radians(args.south)) + 1 / math.cos(math.radians(args.south))) / math.pi) / 2 * n))
    tx, ty = x1 - x0, y1 - y0
    bounds = tile_bounds(z, x0, y0, tx, ty)
    print(f"范围：z{z} x{x0}..{x1 - 1} y{y0}..{y1 - 1}，{tx}×{ty} 瓦片，{tx * TILE}×{ty * TILE}px")
    print(f"经纬：{bounds}")

    cache = Path(tempfile.gettempdir()) / "fangyu-terrain"
    elev = build_elevation(z, x0, y0, tx, ty, cache)
    rgb = hillshade(elev, z)
    alpha = np.asarray(land_mask(tx * TILE, ty * TILE, bounds, Path(args.world), Path(args.mask), args.wrap), dtype=np.uint8)
    rgba = np.dstack([rgb, alpha])

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba, "RGBA").save(out, "WEBP", quality=args.quality, method=6)
    meta = {
        "version": 1,
        "zoom": z,
        "tileX": x0,
        "tileY": y0,
        "tilesX": tx,
        "tilesY": ty,
        "width": tx * TILE,
        "height": ty * TILE,
        "bounds": bounds,
        "source": "AWS Terrain Tiles (SRTM / GMTED2010 / ETOPO1, public domain)",
        "license": "public domain elevation; rendered hillshade generated for Fangyu",
    }
    if args.wrap:
        meta["wrap"] = True
    out.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    # 把这一层登记进 layers.json；重新生成某一层时自动替换，不手工维护。
    bundle = out.parent / "layers.json"
    layers = []
    if bundle.exists():
        try:
            layers = json.loads(bundle.read_text(encoding="utf-8")).get("layers", [])
        except Exception:  # noqa: BLE001
            layers = []
    layers = [e for e in layers if e.get("file") != out.name] + [{"file": out.name, **meta}]
    layers.sort(key=lambda e: (e.get("zoom", 0), e.get("file", "")))
    bundle.write_text(
        json.dumps(
            {
                "version": 1,
                "layers": layers,
                "source": meta["source"],
                "license": meta["license"],
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"已写出：{out}（{out.stat().st_size / 1024 / 1024:.2f} MB）")
    print(f"元数据：{out.with_suffix('.json')}；图层清单：{bundle}")


if __name__ == "__main__":
    main()
