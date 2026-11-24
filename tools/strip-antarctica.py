#!/usr/bin/env python3
"""把南极冰盖的地形抹掉（alpha 置 0）。

为什么：南极冰盖极其平坦，晕渲靠坡度出阴影，冰盖内部坡度≈0，于是渲染出来
就是一大块纯白，看着像「数据缺失的洞」。直接去掉比硬凑纹理更干净。

只动 alpha，不改地形内容；纬度按 Mercator 逐行反算。

用法：
  python tools/strip-antarctica.py --cutoff -70
  python tools/strip-antarctica.py --cutoff -70 --dry-run
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "terrain"
MANIFEST = OUT_DIR / "tiles.json"


def merc(lat: float) -> float:
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def inv_merc(y: float) -> float:
    return math.degrees(2 * math.atan(math.exp(y)) - math.pi / 2)


def strip(path: Path, north: float, south: float, cutoff: float, feather: float, quality: int) -> int:
    """纬度低于 cutoff 的行 alpha 清零；cutoff..cutoff+feather 之间线性渐隐。"""
    if south >= cutoff + feather:
        return 0
    im = Image.open(path).convert("RGBA")
    a = np.array(im)
    h = a.shape[0]
    y0, y1 = merc(north), merc(south)
    lats = np.array([inv_merc(y0 + (y1 - y0) * (r + 0.5) / h) for r in range(h)])
    # 1 = 完全保留，0 = 完全抹掉
    keep = np.clip((lats - cutoff) / max(feather, 1e-6), 0.0, 1.0)[:, None]
    if keep.min() >= 0.999:
        return 0
    a[:, :, 3] = np.clip(a[:, :, 3].astype(np.float32) * keep, 0, 255).astype(np.uint8)
    Image.fromarray(a).save(path, "WEBP", quality=quality, method=4)
    return int((keep[:, 0] < 0.999).sum())


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--cutoff", type=float, default=-70.0, help="这条纬线以南全部抹掉")
    ap.add_argument("--feather", type=float, default=4.0, help="cutoff 以北多少度内渐隐")
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    hits = []
    for t in doc["tiles"]:
        b = t.get("bounds")
        if not b or b["south"] >= args.cutoff:
            continue
        hits.append(t)

    print(f"覆盖南极的瓦片 {len(hits)} 块（cutoff {args.cutoff}°）")
    total = 0
    for t in hits:
        b = t["bounds"]
        p = OUT_DIR / "tiles" / t["file"]
        if not p.exists():
            continue
        if args.dry_run:
            print(f"  dry {t['file']}  {b['south']:.1f}..{b['north']:.1f}")
            continue
        n = strip(p, b["north"], b["south"], args.cutoff, args.feather, args.quality)
        print(f"  {t['file']:26s} 渐隐 {n} 行")
        total += 1

    # 全球底图也有南极，一起处理
    world = OUT_DIR / "world.webp"
    if world.exists() and not args.dry_run:
        wm = json.loads((OUT_DIR / "world.json").read_text(encoding="utf-8")) if (OUT_DIR / "world.json").exists() else None
        b = (wm or {}).get("bounds") or {"north": 85.0511287798066, "south": -85.0511287798066}
        n = strip(world, b["north"], b["south"], args.cutoff, args.feather, args.quality)
        print(f"  world.webp                 渐隐 {n} 行")

    if args.dry_run:
        return

    size = 0
    for t in doc["tiles"]:
        p = OUT_DIR / "tiles" / t["file"]
        if p.exists():
            b = p.stat().st_size
            t["bytes"] = b
            size += b
    doc["totalBytes"] = size
    MANIFEST.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"处理 {total} 块；瓦片总量 {size / 1048576:.2f}MB")


if __name__ == "__main__":
    main()
