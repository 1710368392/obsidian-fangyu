#!/usr/bin/env python3
"""按大洲顺序烘焙 z9 地形包，打成 .fypack，并刷新 regions.json / 下载页。

用法：
  python tools/build-terrain-packs.py                 # 全部大洲
  python tools/build-terrain-packs.py --only europe   # 只做一个
  python tools/build-terrain-packs.py --skip-existing # 已有包就跳过

每个大洲先烘到系统临时目录，再打到库外 fangyu-terrain-packs/。
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / "tools" / "build-terrain.py"
REGIONS = ROOT / "tools" / "build-terrain-regions.py"

# key, 名称, (west, east, south, north)
CONTINENTS = [
    ("europe", "欧洲", (-25, 45, 34, 72)),
    ("north-america", "北美", (-170, -50, 5, 75)),
    ("south-america", "南美", (-82, -34, -56, 13)),
    ("africa", "非洲", (-20, 52, -35, 38)),
    ("oceania", "大洋洲", (110, 180, -50, 0)),
    ("asia", "亚洲（含中国）", (25, 180, -11, 78)),
]


def run(cmd: list[str]) -> None:
    print("\n$ " + " ".join(cmd), flush=True)
    p = subprocess.run(cmd)
    if p.returncode != 0:
        raise SystemExit(f"命令失败：{p.returncode}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--packs-dir", default="D:/ObsidianWork/fangyu-terrain-packs")
    ap.add_argument("--only", default="")
    ap.add_argument("--skip-existing", action="store_true")
    args = ap.parse_args()
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    packs_dir = Path(args.packs_dir)
    packs_dir.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.gettempdir()) / "fangyu-terrain-packs"

    # 沿用全球 z7 的归一化，避免 z7→z9 交接时明暗跳变
    norm = None
    try:
        meta = json.loads((ROOT / "data" / "terrain" / "tiles.json").read_text(encoding="utf-8"))
        norm = meta.get("norm")
    except Exception:  # noqa: BLE001
        pass

    for key, name, (west, east, south, north) in CONTINENTS:
        if only and key not in only:
            continue
        pack = packs_dir / f"{key}.fypack"
        if args.skip_existing and pack.exists():
            print(f"跳过已有包 {key}")
            continue
        out = tmp / key
        cmd = [
            sys.executable,
            "-u",
            str(BUILD),
            "--tiles",
            "--zoom",
            "9",
            "--west",
            str(west),
            "--east",
            str(east),
            "--south",
            str(south),
            "--north",
            str(north),
            "--block-tiles",
            "8",
            "--halo",
            "1",
            "--tag",
            f"{key}-z9",
            "--min-zoom",
            "8.2",
            "--max-zoom",
            "12",
            "--out-dir",
            str(out),
            "--pack-out",
            str(pack),
            "--pack-id",
            key,
            "--pack-name",
            name,
            "--workers",
            "10",
            "--resume",
        ]
        if norm and len(norm) == 2:
            cmd += ["--norm-lo", str(norm[0]), "--norm-hi", str(norm[1])]
        run(cmd)
        run([sys.executable, str(REGIONS), "--packs-dir", str(packs_dir)])

    run([sys.executable, str(REGIONS), "--packs-dir", str(packs_dir)])


if __name__ == "__main__":
    main()
