#!/usr/bin/env python3
"""给地形瓦片的边缘做 alpha 羽化，消掉「块边界一条硬线」。

为什么要单独一个脚本：
  块内 alpha ≈0.92，块外只有很淡的全球底图（≈0.33），边界是硬切，
  球面投影下会变成一条斜线，看起来像「地形被裁了一刀」。
  羽化不改变地形内容，只把边缘 32px 的透明度渐降到 0，接缝变成柔和的淡带。

注意顺序：
  必须先合并（merge-tiles.py）、后羽化。反过来会让 z7 的羽化边留在
  z6 块内部，形成「井」字淡带。

用法：
  python tools/feather-tiles.py --zoom 6
  python tools/feather-tiles.py --zoom 5 6 7 --width 32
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


def feather(path: Path, width: int, quality: int) -> bool:
    im = Image.open(path).convert("RGBA")
    a = np.array(im)
    h, w = a.shape[:2]
    f = max(1, min(width, min(h, w) // 2))
    # 线性渐变 0 → 1（边缘全透明，向内恢复原值）
    ramp = (np.arange(f, dtype=np.float32) / f)[:, None]
    alpha = a[:, :, 3].astype(np.float32)

    alpha[:f, :] *= ramp
    alpha[h - f :, :] *= ramp[::-1]
    alpha[:, :f] *= ramp.T
    alpha[:, w - f :] *= ramp.T[::-1]

    a[:, :, 3] = np.clip(alpha, 0, 255).astype(np.uint8)
    Image.fromarray(a).save(path, "WEBP", quality=quality, method=4)
    return True


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--zoom", type=int, nargs="+", required=True, help="要羽化的档位，如 5 6 7")
    ap.add_argument("--width", type=int, default=32, help="羽化宽度（像素）")
    ap.add_argument("--quality", type=int, default=82)
    args = ap.parse_args()

    doc = json.loads(MANIFEST.read_text(encoding="utf-8"))
    total = 0
    for z in args.zoom:
        files = [t for t in doc["tiles"] if int(t.get("zoom", 0)) == z]
        for t in files:
            p = OUT_DIR / "tiles" / t["file"]
            if not p.exists():
                continue
            feather(p, args.width, args.quality)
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
