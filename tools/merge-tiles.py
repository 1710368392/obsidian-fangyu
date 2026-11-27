#!/usr/bin/env python3
"""从最精细的一级瓦片逐级降采样，生成更低一档（金字塔方向反转）。

与 build-terrain.py 的区别：
  build-terrain.py 每一档都从原始高程独立烘焙（要下载几千张高程瓦片）；
  本脚本只做纯图像合并：2×2 拼一张、降采样一半，得到下一档。

用法：
  python tools/merge-tiles.py --from 7 --to 6
  python tools/merge-tiles.py --from 6 --to 5 --min-zoom 2.4

对齐关系（块坐标，非源瓦片坐标）：
  源瓦片数每档翻倍，所以 1 个低档块 = 2×2 个高档块，严丝合缝。
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image

from terrain_alpha import clean_rgba

TILE = 256
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "terrain"
MANIFEST = OUT_DIR / "tiles.json"


def tile_bounds(z: int, tx: int, ty: int, w: int, h: int) -> dict[str, float]:
    n = 2 ** z

    def lat(y: float) -> float:
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / n))))

    return {
        "west": tx / n * 360 - 180,
        "east": (tx + w) / n * 360 - 180,
        "north": lat(ty),
        "south": lat(ty + h),
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="src", type=int, required=True, help="源档位（如 7）")
    ap.add_argument("--to", dest="dst", type=int, required=True, help="目标档位（如 6）")
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument("--min-zoom", type=float, default=None, help="目标档的 minZoom")
    ap.add_argument("--max-zoom", type=float, default=None)
    ap.add_argument("--tag", default=None, help="清单里的 group 名，默认 world-z{dst}")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    srcs = [t for t in doc["tiles"] if int(t.get("zoom", 0)) == args.src]
    if not srcs:
        raise SystemExit(f"清单里没有 z{args.src} 的块")

    # 块坐标 = 源瓦片坐标 // 每块瓦片数
    src_blocks: dict[tuple[int, int], dict] = {}
    for t in srcs:
        bx = int(t["tileX"]) // int(t["tilesX"])
        by = int(t["tileY"]) // int(t["tilesY"])
        src_blocks[(bx, by)] = t
    print(f"z{args.src}：{len(srcs)} 块，块坐标 {len(src_blocks)} 个")

    dst_blocks = sorted({(bx // 2, by // 2) for bx, by in src_blocks})
    tag = args.tag or f"world-z{args.dst}"
    print(f"→ z{args.dst}：预计 {len(dst_blocks)} 块")

    entries: list[dict] = []
    skipped = 0
    for bx, by in dst_blocks:
        name = f"world-z{args.dst}-x{bx}-y{by}.webp"
        path = OUT_DIR / "tiles" / name
        if args.dry_run:
            print("  dry:", name)
            continue

        canvas = Image.new("RGBA", (TILE * 8 * 2, TILE * 8 * 2), (0, 0, 0, 0))
        got = 0
        for i in range(2):
            for j in range(2):
                t = src_blocks.get((bx * 2 + i, by * 2 + j))
                if not t:
                    continue
                p = OUT_DIR / "tiles" / t["file"]
                if not p.exists():
                    continue
                im = Image.open(p).convert("RGBA")
                canvas.paste(im, (i * 2048, j * 2048))
                got += 1

        if got == 0:
            skipped += 1
            continue

        small = canvas.resize((2048, 2048), Image.LANCZOS)
        # 全透明块（纯海）不入清单，省体积
        alpha = small.getchannel("A")
        lo, hi = alpha.getextrema()
        if hi == 0:
            skipped += 1
            continue

        Image.fromarray(clean_rgba(np.asarray(small)), "RGBA").save(path, "WEBP", quality=args.quality, method=6, exact=True)

        tiles_x = 8
        tiles_y = 8
        tile_x = bx * tiles_x
        tile_y = by * tiles_y
        b = tile_bounds(args.dst, tile_x, tile_y, tiles_x, tiles_y)
        entry: dict = {
            "file": name,
            "version": 1,
            "zoom": args.dst,
            "tileX": tile_x,
            "tileY": tile_y,
            "tilesX": tiles_x,
            "tilesY": tiles_y,
            "width": 2048,
            "height": 2048,
            "bounds": {
                "west": round(b["west"], 6),
                "east": round(b["east"], 6),
                "south": round(b["south"], 6),
                "north": round(b["north"], 6),
            },
            "source": "AWS Terrain Tiles（公有领域高程）",
            "license": "hillshade generated for Fangyu",
            "group": tag,
            # 与 build-terrain.py 的分块保持一致：按视锥懒加载，且相邻块不互相羽化
            "tile": True,
            "feather": 0,
        }
        if args.min_zoom is not None:
            entry["minZoom"] = args.min_zoom
        if args.max_zoom is not None:
            entry["maxZoom"] = args.max_zoom
        if args.dst == 5:
            entry["wrap"] = False
        entries.append(entry)
        print(f"  {name}  {path.stat().st_size // 1024}KB  (合并 {got}/4)")

    if args.dry_run:
        return

    # 用新条目替换清单里的同档同组
    kept = [
        t
        for t in doc["tiles"]
        if not (int(t.get("zoom", 0)) == args.dst)
    ]
    doc["tiles"] = kept + entries
    doc["tiles"].sort(key=lambda t: (int(t.get("zoom", 0)), int(t.get("tileY", 0)), int(t.get("tileX", 0))))
    total = 0
    counts: dict[int, dict] = {}
    for t in doc["tiles"]:
        p = OUT_DIR / "tiles" / t["file"]
        if not p.exists():
            continue
        b = p.stat().st_size
        t["bytes"] = b
        total += b
        c = counts.setdefault(int(t.get("zoom", 0)), {"zoom": int(t.get("zoom", 0)), "tiles": 0, "bytes": 0})
        c["tiles"] += 1
        c["bytes"] += b
    doc["totalBytes"] = total
    doc["counts"] = [counts[k] for k in sorted(counts)]
    MANIFEST.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"已写 {len(entries)} 块（跳过纯海 {skipped}）；清单 {MANIFEST}（{total / 1048576:.2f}MB）")


if __name__ == "__main__":
    main()
