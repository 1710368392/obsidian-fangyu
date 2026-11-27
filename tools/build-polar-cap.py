#!/usr/bin/env python3
"""极冠纹理：用 ETOPO1 的**真实南极高程**烘一张圆形图，补 Mercator 到不了的 -85°~-90°。

为什么必须用真实数据：
  前几版试过程序化噪声、边界环延拓，都卡在「和周围对不上」——
  周围是真山（横贯南极山脉），极点区是平滑色块，纹理密度差一截，看着就像贴纸。

数据来源（覆盖到 -90°，含 Antarctic RAMP）：
  NOAA ETOPO1，经 ERDDAP 按经纬度子集取，不用下全球 400MB：
  https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180
  取 -90°~-84° × 全经度，stride 2（≈0.033°，约 71MB CSV）。
  缓存在 %TEMP%/fy-polar/，重跑不重复下载。

流程：
  ① CSV 长表 → (lat, lng) 网格
  ② 重投影到极射赤面（南极）：ρ = 2·tan((90+lat)/2)，极点为中心
  ③ 坡度用极射赤面的等距像素算（极区经线会聚，Mercator 的 cos(lat) 公式不适用）
  ④ 配色/固定方向光/陡坡压暗全部沿用 build-terrain.py，保证和周围瓦片同色系

用法：
  python tools/build-polar-cap.py                  # 首次会下载 71MB
  python tools/build-polar-cap.py --px-m 6000      # 阴影更柔（贴近 z5 的观感）
"""
from __future__ import annotations

import argparse
import math
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

from terrain_alpha import clean_rgba
from terrain_lighting import FIXED_LIGHT_ALTITUDE, FIXED_LIGHT_AZIMUTH

ROOT = Path(__file__).resolve().parent.parent
CACHE = Path(tempfile.gettempdir()) / "fy-polar"
CSV = CACHE / "etopo_antarctic.csv"

URL = (
    "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv"
    "?altitude%5B(-90):2:(-84)%5D%5B(-180):2:(180)%5D"
)

# 与 build-terrain.py 完全一致
LAND_RGB = np.array([250, 250, 243], dtype=np.float32)
ACCENT = np.array([132, 110, 82], dtype=np.float32)
STOPS_E = np.array([0, 180, 700, 1600, 3000, 5000], dtype=np.float32)
STOPS_C = np.array(
    [
        [250, 250, 243],
        [247, 241, 228],
        [240, 230, 211],
        [230, 214, 188],
        [215, 195, 165],
        [198, 176, 144],
    ],
    dtype=np.float32,
)
NORM = (-0.0166, 0.9433)  # 固定光世界 z7 的全局 2/98 分位
POLAR_EDGE_BLEND = 0.30


def ensure_csv() -> Path:
    if CSV.exists() and CSV.stat().st_size > 1_000_000:
        return CSV
    CACHE.mkdir(parents=True, exist_ok=True)
    print(f"下载 ETOPO1 南极带（约 71MB）→ {CSV}")
    with urllib.request.urlopen(URL, timeout=900) as r, CSV.open("wb") as f:
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    print(f"完成 {CSV.stat().st_size / 1048576:.0f}MB")
    return CSV


def load_grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """CSV 长表 → (lats, lngs, elev[lat, lng])。"""
    print("解析 CSV…")
    d = np.loadtxt(ensure_csv(), delimiter=",", skiprows=2, dtype=np.float64)
    lat = d[:, 0]
    lng = d[:, 1]
    alt = d[:, 2].astype(np.float32)
    lats = np.unique(lat)
    lngs = np.unique(lng)
    print(f"  {len(lats)} 行 × {len(lngs)} 列")
    return lats, lngs, alt.reshape(len(lats), len(lngs))


def reproject(lats, lngs, elev, size, lat_edge=-84.0) -> np.ndarray:
    """极射赤面重采样：输出 size²，半径 = lat_edge 对应的 ρ。"""
    rho_edge = 2.0 * math.tan(math.radians(90.0 + lat_edge) / 2.0)
    c = (size - 1) / 2
    yy, xx = np.mgrid[0:size, 0:size].astype(np.float64)
    dx = (xx - c) / (size / 2)
    dy = (yy - c) / (size / 2)
    r = np.hypot(dx, dy)
    rho = r * rho_edge
    lat = 2.0 * np.degrees(np.arctan(rho / 2.0)) - 90.0
    lng = np.degrees(np.arctan2(dy, dx))

    li = np.clip((lat - lats[0]) / (lats[1] - lats[0]), 0, len(lats) - 1 - 1e-6)
    gi = np.clip((lng - lngs[0]) / (lngs[1] - lngs[0]), 0, len(lngs) - 1 - 1e-6)
    l0 = np.floor(li).astype(int)
    g0 = np.floor(gi).astype(int)
    fl = li - l0
    fg = gi - g0
    e = (
        elev[l0, g0] * (1 - fl) * (1 - fg)
        + elev[l0 + 1, g0] * fl * (1 - fg)
        + elev[l0, g0 + 1] * (1 - fl) * fg
        + elev[l0 + 1, g0 + 1] * fl * fg
    )
    return e.astype(np.float32)


def shade(elev: np.ndarray, px_m: float) -> np.ndarray:
    """极射赤面版 hillshade：像素等距，坡度 = 梯度 / 像素地面尺寸。"""
    land = np.maximum(elev, 0.0)
    dzdy, dzdx = np.gradient(land)
    dzdx /= px_m
    dzdy /= px_m
    slope = np.arctan(np.hypot(dzdx, dzdy))
    aspect = np.arctan2(-dzdx, dzdy)

    def one(az_deg: float, alt_deg: float) -> np.ndarray:
        az, alt = math.radians(az_deg), math.radians(alt_deg)
        return np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)

    hs = one(FIXED_LIGHT_AZIMUTH, FIXED_LIGHT_ALTITUDE)

    # 海拔设色在这里**故意不用**：周围瓦片的南极高程来自 SRTM/GMTED（都不覆盖南极），
    # 实际是 0m，按分层设色是"海平面白"；而 ETOPO1 给的南极是真实 3000m+，
    # 照着色阶会变成一片暖褐 —— 和周围差二十多级，怎么都对不上。
    # 统一成「白底 + 山体阴影」：阴影来自真实坡度，明暗关系还在，色相与瓦片一致。
    # 但完全压成 0 又太白：周围瓦片的褐色其实集中在山脊上（平地白、山脊褐）。
    # 所以让"设色用的海拔"跟着坡度走 —— 平地归零、陡处用真实高程，
    # 观感就和周围一致了。阴影仍来自真实坡度，山形不作假。
    e = land * np.clip(slope / math.radians(8.0), 0, 1)
    rgb = np.stack([np.interp(e, STOPS_E, STOPS_C[:, i]) for i in range(3)], axis=-1)

    lo, hi = NORM
    t = np.clip((hs - lo) / max(1e-6, hi - lo), 0, 1) ** 1.15
    t = np.asarray(
        Image.fromarray((t * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1.1)),
        dtype=np.float32,
    ) / 255.0
    rgb *= (0.70 + 0.30 * t)[..., None]

    steep = np.clip((slope - math.radians(16)) / math.radians(22), 0, 1)
    rgb = rgb * (1 - 0.14 * steep[..., None]) + ACCENT * (0.14 * steep[..., None])
    flat = np.clip((math.radians(3) - slope) / math.radians(3), 0, 1)
    rgb = rgb * (1 - 0.22 * flat[..., None]) + LAND_RGB * (0.22 * flat[..., None])
    return np.clip(rgb, 0, 255)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--size", type=int, default=1024)
    ap.add_argument(
        "--lat-edge",
        type=float,
        default=-math.degrees(math.atan(math.sinh(math.pi))),
        help="圆盘外缘对应纬度",
    )
    ap.add_argument("--feather", type=float, default=0.32, help="外缘羽化占半径比例")
    ap.add_argument("--px-m", type=float, default=4000.0, help="坡度的等效像素米数，越大阴影越柔")
    ap.add_argument("--out", default=str(ROOT / "data" / "terrain" / "polar-cap.webp"))
    ap.add_argument("--quality", type=int, default=92)
    args = ap.parse_args()

    lats, lngs, elev = load_grid()
    grid = reproject(lats, lngs, elev, args.size, args.lat_edge)
    print(f"重采样 {args.size}²，海拔 {grid.min():.0f}~{grid.max():.0f}m")
    rgb = shade(grid, args.px_m)

    c = (args.size - 1) / 2
    yy, xx = np.mgrid[0 : args.size, 0 : args.size]
    r = np.hypot((xx - c) / (args.size / 2), (yy - c) / (args.size / 2))
    feather = max(0.001, min(1.0, args.feather))
    a = np.clip((1.0 - r) / feather, 0, 1)
    a = a * a * (3 - 2 * a)
    rgba = np.dstack([rgb, a * 255]).astype(np.uint8)
    Image.fromarray(clean_rgba(rgba), "RGBA").save(args.out, "WEBP", quality=args.quality, method=6, exact=True)
    print(f"已写 {args.out}（{Path(args.out).stat().st_size / 1024:.0f}KB）")


if __name__ == "__main__":
    main()
