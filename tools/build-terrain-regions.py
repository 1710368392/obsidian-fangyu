#!/usr/bin/env python3
"""扫描 fangyu-terrain-packs/*.fypack，生成大洲地形包元数据与本地下载页。

用法：
  python tools/build-terrain-regions.py
  python tools/build-terrain-regions.py --packs-dir D:/ObsidianWork/fangyu-terrain-packs

输出：
  <packs-dir>/index.html
  data/terrain/regions.json（随插件部署，设置页据此显示可下载区域）
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ORDER = {"asia": 0, "europe": 1, "africa": 2, "north-america": 3, "south-america": 4, "oceania": 5}


def read_header(path: Path) -> dict | None:
    try:
        with path.open("rb") as f:
            if f.read(4) != b"FYTP":
                return None
            f.read(2)
            hlen = int.from_bytes(f.read(4), "little")
            return json.loads(f.read(hlen).decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"  跳过 {path.name}: {e}")
        return None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs-dir", default="D:/ObsidianWork/fangyu-terrain-packs")
    ap.add_argument("--out-meta", default=str(ROOT / "data" / "terrain" / "regions.json"))
    args = ap.parse_args()

    packs_dir = Path(args.packs_dir)
    packs_dir.mkdir(parents=True, exist_ok=True)
    regions = []
    for p in sorted(packs_dir.glob("*.fypack")):
        h = read_header(p)
        if not h:
            continue
        regions.append(
            {
                "key": str(h.get("id") or p.stem),
                "name": str(h.get("name") or p.stem),
                "zoom": int(h.get("zoom") or 9),
                "tiles": len(h.get("tiles") or []),
                "bytes": p.stat().st_size,
                "file": p.name,
            }
        )
    regions.sort(key=lambda r: (ORDER.get(r["key"], 99), r["name"]))
    total = sum(r["bytes"] for r in regions)
    meta = {
        "format": "fangyu-terrain-regions/1",
        "generated": __import__("datetime").date.today().isoformat(),
        "source": "AWS Terrain Tiles（公有领域高程）；晕渲图由方舆离线烘焙",
        "regions": regions,
    }
    out_meta = Path(args.out_meta)
    out_meta.parent.mkdir(parents=True, exist_ok=True)
    out_meta.write_text(json.dumps(meta, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    cards = "\n".join(
        f"""    <article class="card">
      <h2>{r["name"]}</h2>
      <p class="meta">z{r["zoom"]} · {r["tiles"]} 块 · {r["bytes"] / 1048576:.1f}MB</p>
      <a class="btn" href="{r["file"]}" download>下载 {r["name"]}地形包</a>
    </article>"""
        for r in regions
    )
    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>方舆 · 地形高清数据包</title>
<style>
  :root {{ --paper:#f9f6ee; --ink:#3d3a33; --line:#d8d1c2; --accent:#7f7666; }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; padding:48px 24px; background:var(--paper); color:var(--ink);
         font:15px/1.7 "Noto Serif SC", "Songti SC", serif; }}
  main {{ max-width: 920px; margin: 0 auto; }}
  h1 {{ font-size: 28px; letter-spacing: .08em; margin: 0 0 8px; }}
  .lead {{ color:#6d675c; margin: 0 0 32px; }}
  .grid {{ display:grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap:16px; }}
  .card {{ border:1px solid var(--line); background:#fffdf7; padding:20px; border-radius:6px; }}
  .card h2 {{ font-size:20px; margin:0 0 6px; }}
  .meta {{ color:#7b7468; margin:0 0 16px; font-size:13px; }}
  .btn {{ display:inline-block; padding:8px 14px; border:1px solid var(--accent); color:var(--ink);
         text-decoration:none; border-radius:4px; font-size:14px; }}
  .btn:hover {{ background:var(--accent); color:#fff; }}
  .note {{ margin-top:32px; padding:16px 18px; border-left:3px solid var(--accent);
          background:#f3eee2; color:#5f594e; font-size:13px; }}
  code {{ font-family: ui-monospace, Consolas, monospace; background:#efe9dc; padding:1px 5px; border-radius:3px; }}
</style>
</head>
<body>
<main>
  <h1>方舆 · 地形高清数据包</h1>
  <p class="lead">按大洲下载 z9 地形包，然后在方舆「设置 → 简图图面 → 地形细节（高清）」里用「选择文件…」安装；已安装的包可卸载。全球 z7 与中国 z9 已随插件内置。</p>
  <div class="grid">
{cards}
  </div>
  <p class="note">
    数据来源：AWS Terrain Tiles（SRTM / GMTED2010 / ETOPO1，公有领域高程）；晕渲图由方舆离线烘焙。<br>
    合计 {len(regions)} 个区域 / {total / 1048576:.1f}MB；文件格式 <code>.fypack</code>（fangyu-terrain-pack/1）。<br>
    安装后写到插件旁 <code>user-terrain/</code>，不会覆盖内置文件，也不碰用户笔记。
  </p>
</main>
</body>
</html>
"""
    page = packs_dir / "index.html"
    page.write_text(html, encoding="utf-8")
    print(f"区域元数据 → {out_meta}（{len(regions)} 个区域 / {total / 1048576:.1f}MB）")
    print(f"下载页 → {page}")


if __name__ == "__main__":
    main()
