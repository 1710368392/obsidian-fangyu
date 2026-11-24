#!/usr/bin/env python3
"""给地形瓦片的**外框**做 alpha 羽化（内部网格接缝禁用）。

⚠️ 2026-11-24 复盘：这个脚本当初是错的方向，不要对内部接缝再跑一次。
  - 内部网格边（相邻两块共享的那条经纬线）羽化后，两侧 alpha 同时降到 0，
    中间只剩全球底图，于是「硬斜线」变成一条 30px 宽的透底亮带——只是把
    台阶摊成了斜坡，并没有消掉。
  - 2026-11-24 起 z5/z6/z7 由 build-terrain.py / merge-tiles.py 直接产出，
    块边**不羽化**（halo + 全局 norm 保证内容连续，硬拼无缝）。
  - 本脚本保留只为一件事：区域包 / 大洲包的**数据外框**（外面真的没有数据），
    此时用 --edges 显式指定要羽化的边。

注意顺序：
  必须先合并（merge-tiles.py）、后羽化。反过来会让 z7 的羽化边留在
  z6 块内部，形成「井」字淡带。

用法：
  python tools/feather-tiles.py --zoom 6 --edges ltrb   # 只给区域包外框用
  python tools/feather-tiles.py --zoom 5 6 7 --edges none  # 内部接缝：不要羽化
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "terrain"
MANIFEST = OUT_DIR / "tiles.json"


def feather(path: Path, width: int, quality: int, edges: str = "ltrb") -> bool:
    im = Image.open(path).convert("RGBA")
    a = np.array(im)
    h, w = a.shape[:2]
    f = max(1, min(width, min(h, w) // 2))
    # 线性渐变 0 → 1（边缘全透明，向内恢复原值）
    ramp = (np.arange(f, dtype=np.float32) / f)[:, None]
    alpha = a[:, :, 3].astype(np.float32)

    # 只对显式指定的边羽化。内部网格接缝绝不能进来：两侧同时降到 0 会挖出
    # 一条 alpha=0 的沟（见文件头 2026-11-24 复盘）。
    if "t" in edges:
        alpha[:f, :] *= ramp
    if "b" in edges:
        alpha[h - f :, :] *= ramp[::-1]
    if "l" in edges:
        alpha[:, :f] *= ramp.T
    if "r" in edges:
        # 注意：ramp.T 的形状是 (1, f)，对它做 [::-1] 反转的是「行」（长度 1），
        # 等于什么都没做——2026-11-24 之前这里就是这个 bug，导致右边缘没渐隐，
        # 反而在距右 32px 处挖了一条 alpha=0 的沟。必须 ramp[::-1].T。
        alpha[:, w - f :] *= ramp[::-1].T

    a[:, :, 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    Image.fromarray(a).save(path, "WEBP", quality=quality, method=4)
    return True


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--zoom", type=int, nargs="+", required=True, help="要羽化的档位，如 5 6 7")
    ap.add_argument("--width", type=int, default=32, help="羽化宽度（像素）")
    ap.add_argument("--quality", type=int, default=82)
    ap.add_argument(
        "--edges",
        default="none",
        choices=["none", "ltrb", "lr", "tb", "l", "r", "t", "b"],
        help="要羽化的边；内部网格接缝必须用 none（默认），区域包外框才用 ltrb",
    )
    args = ap.parse_args()
    if args.edges == "none":
        print("edges=none：不做任何羽化（内部网格接缝的正确状态）")
        return

    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    total = 0
    for z in args.zoom:
        files = [t for t in doc["tiles"] if int(t.get("zoom", 0)) == z]
        for t in files:
            p = OUT_DIR / "tiles" / t["file"]
            if not p.exists():
                continue
            feather(p, args.width, args.quality, args.edges)
            total += 1
        print(f"z{z}: 羽化 {len(files)} 块（宽 {args.width}px）")

    # 体积会略变，重算清单
    size = 0
    for t in doc["tiles"]:
        p = OUT_DIR / "tiles" / t["file"]
        if p.exists():
            b = p.stat().st_size
            t["bytes"] = b
            size += b
    doc["totalBytes"] = size
    MANIFEST.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"共羽化 {total} 块；地形总量 {size / 1048576:.2f}MB")


if __name__ == "__main__":
    main()
