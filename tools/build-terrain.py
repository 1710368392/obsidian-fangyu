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
import hashlib
import json
import math
import os
import sys
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

try:
    import requests
    from requests.adapters import HTTPAdapter
except Exception:  # noqa: BLE001
    requests = None
    HTTPAdapter = None  # type: ignore

_TLS = threading.local()


def _session():
    """每个线程一条 keep-alive 连接；TLS 握手是 1.5s/瓦片的主要来源。"""
    if requests is None:
        return None
    s = getattr(_TLS, "session", None)
    if s is None:
        s = requests.Session()
        adapter = HTTPAdapter(pool_connections=2, pool_maxsize=4, max_retries=0)
        s.mount("https://", adapter)
        s.headers.update({"Connection": "keep-alive"})
        _TLS.session = s
    return s

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from terrain_alpha import clean_rgba
from terrain_lighting import FIXED_LIGHT_ALTITUDE, FIXED_LIGHT_AZIMUTH, lighting_metadata
from terrain_palette import ACCENT, COAST_TRANSITION_M, LAND_RGB, PALETTE_ID, STOPS_C, STOPS_E, coastal_blend
from terrain_water import draw_mercator, load_water, ocean_color

ROOT = Path(__file__).resolve().parent.parent
TILE = 256
EARTH_M = 40075016.686

# Alpine 山海底色：低地石英白、山体翠绿、高处灰白；海洋一并烘焙，不包含水系。
TERRAIN_SOURCE = "AWS Terrain Tiles (SRTM / GMTED2010 / ETOPO1, public domain)"
TERRAIN_LICENSE = "public domain elevation; rendered hillshade generated for Fangyu"
TILE_SOURCE = "AWS Terrain Tiles（公有领域高程）"
TILE_LICENSE = "hillshade generated for Fangyu"


def file_sha256(path: Path) -> str:
    """文件内容指纹；文件不存在时与空文件明确区分。"""
    h = hashlib.sha256()
    try:
        with path.open("rb") as f:
            for chunk in iter(lambda: f.read(1024 * 1024), b""):
                h.update(chunk)
    except FileNotFoundError:
        return "missing"
    return h.hexdigest()


def terrain_build_key(
    z: int,
    bounds: dict[str, float],
    lighting: dict[str, float | str],
    norm: tuple[float, float],
    quality: int,
    halo: int,
    world_sha256: str,
    china_sha256: str,
) -> str:
    """覆盖会影响块像素的构建输入，供 --resume 判断能否复用。"""
    payload = {
        "z": z,
        "bounds": bounds,
        "lighting": lighting,
        "norm": norm,
        "quality": quality,
        "halo": halo,
        "worldSha256": world_sha256,
        "chinaSha256": china_sha256,
        "alphaClean": 1,
        "palette": PALETTE_ID,
        "ocean": "ocean-paper/1",
        "water": "disabled",
        "coastTransitionM": COAST_TRANSITION_M,
    }
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def can_resume(entry: dict, old: dict | None, path: Path) -> bool:
    return (
        old is not None
        and old.get("buildKey") == entry.get("buildKey")
        and path.is_file()
        and path.stat().st_size > 0
    )


def merc_y(lat: float) -> float:
    return math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))


def tile_bounds(z: int, x0: int, y0: int, tx: int, ty: int) -> dict[str, float]:
    n = 2 ** z
    north = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y0 / n))))
    south = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * (y0 + ty) / n))))
    west = x0 / n * 360 - 180
    east = (x0 + tx) / n * 360 - 180
    return {"west": west, "east": east, "south": south, "north": north}


def download_tile(z: int, x: int, y: int, cache: Path, attempts: int = 6) -> np.ndarray | None:
    path = cache / str(z) / f"{x}_{y}.png"
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        last = None
        for attempt in range(attempts):
            try:
                sess = _session()
                if sess is not None:
                    r = sess.get(url, timeout=40)
                    r.raise_for_status()
                    path.write_bytes(r.content)
                else:
                    with urllib.request.urlopen(url, timeout=40) as r:
                        path.write_bytes(r.read())
                break
            except Exception as e:  # noqa: BLE001
                last = e
                time.sleep(0.4 * (attempt + 1))
        else:
            print(f"  下载失败 {z}/{x}/{y}: {last}", file=sys.stderr)
            return None
    try:
        a = np.asarray(Image.open(path).convert("RGB"), dtype=np.float32)
        return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    except Exception as e:  # noqa: BLE001
        print(f"  解码失败 {path}: {e}", file=sys.stderr)
        return None


def build_elevation(z: int, x0: int, y0: int, tx: int, ty: int, cache: Path, workers: int = 10) -> np.ndarray:
    elev = np.zeros((ty * TILE, tx * TILE), dtype=np.float32)
    total = tx * ty
    done = 0
    coords = [(i, j) for j in range(ty) for i in range(tx)]

    # 下载是网络等待；AWS 在 8 路并发下会 SSL EOF，4 路更稳。
    def fetch(ij: tuple[int, int]):
        i, j = ij
        return j, i, download_tile(z, x0 + i, y0 + j, cache, attempts=4)

    missing: list[tuple[int, int]] = []
    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        for j, i, t in pool.map(fetch, coords):
            if t is not None:
                elev[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE] = t
            else:
                missing.append((i, j))
            done += 1
            if done % 20 == 0 or done == total:
                print(f"  高程瓦片 {done}/{total}")

    # 补漏：串行重试，避免把 0 高程烘进图里形成台阶。
    for round_no in range(1, 4):
        if not missing:
            break
        print(f"  补漏第 {round_no} 轮：{len(missing)} 块")
        still: list[tuple[int, int]] = []
        for i, j in missing:
            t = download_tile(z, x0 + i, y0 + j, cache, attempts=6)
            if t is None:
                still.append((i, j))
            else:
                elev[j * TILE:(j + 1) * TILE, i * TILE:(i + 1) * TILE] = t
        missing = still
    if missing:
        raise RuntimeError(f"缺少 {len(missing)} 块高程瓦片，停止烘焙：{missing[:6]}")
    return elev


def hillshade(
    elev: np.ndarray,
    z: int,
    norm: tuple[float, float] | None = None,
    stats: bool = False,
    row0: int = 0,
):
    """按 Web Mercator 像素空间计算山体阴影，返回 RGB。

    画风（样张 D）：高程分层设色打底，单一西北固定光（315°/45°）烘焙，再压陡坡与低地。
    分层设色让高原/山地一眼可读，固定光保留稳定坡向，低地回到纸色。

    norm：跨块统一的分位区间；瓦片模式必须先算全局 2/98，避免拼块明暗不一。
    stats=True 时只返回陆地 hs 抽样值，供第一遍统计使用。
    row0：这块图在全球 z 层里的起始像素行；不传会把局部行当成北极起算，
    不同纬度的块会得到不同的坡度缩放，拼起来就是明暗格子。
    """
    n = TILE * (2 ** z)
    rows = np.arange(elev.shape[0]) + 0.5 + row0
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

    # 自然地貌分层设色：绿色低地 → 黄绿丘陵 → 褐棕山地。
    e = np.clip(land, 0, 5500)
    rgb = np.stack([np.interp(e, STOPS_E, STOPS_C[:, i]) for i in range(3)], axis=-1)

    # 单一固定方向光：运行时不再叠加相机自由光，坡向只由 DEM 与烘焙光决定。
    hs = shade(FIXED_LIGHT_AZIMUTH, FIXED_LIGHT_ALTITUDE)
    landm = land > 0
    if stats:
        vals = hs[landm]
        if vals.size == 0:
            return vals
        step = max(1, vals.size // 200_000)
        return vals[::step]
    if not landm.any():
        # 纯海洋/零高程块：颜色无所谓，遮罩会把它全部丢掉；必须仍是 uint8
        return np.broadcast_to(LAND_RGB, (*elev.shape, 3)).astype(np.uint8).copy()
    if norm is None:
        lo, hi = np.percentile(hs[landm], (2, 98))
    else:
        lo, hi = norm
    t = np.clip((hs - lo) / max(1e-6, float(hi - lo)), 0, 1) ** 1.15
    # 低缩放的高程梯度很碎，轻微模糊掉颗粒，近景仍有山脊
    t = (
        np.asarray(
            Image.fromarray((t * 255).astype(np.uint8), "L").filter(ImageFilter.GaussianBlur(1.1)),
            dtype=np.float32,
        )
        / 255.0
    )
    rgb *= (0.52 + 0.68 * t)[..., None]
    shadow = np.clip((0.62 - t) / 0.62, 0, 1)
    rgb = rgb * (1 - 0.34 * shadow[..., None]) + np.array([16, 58, 66], dtype=np.float32) * 0.34 * shadow[..., None]

    # 陡坡压深青，平地进一步回到石英白，强化山体与低地的分工。
    steep = np.clip((slope - math.radians(14)) / math.radians(20), 0, 1)
    rgb = rgb * (1 - 0.20 * steep[..., None]) + ACCENT * (0.20 * steep[..., None])
    flat = np.clip((math.radians(3) - slope) / math.radians(3), 0, 1)
    rgb = rgb * (1 - 0.38 * flat[..., None]) + LAND_RGB * (0.38 * flat[..., None])
    return np.clip(rgb, 0, 255).astype(np.uint8)


def land_mask(
    width: int,
    height: int,
    bounds: dict[str, float],
    world_path: Path,
    china_path: Path,
    wrap: bool,
    edge_fade: bool = True,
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
    # 瓦片内部块边不能渐隐（相邻块会露透明缝），由调用方传 edge_fade=False。
    if not edge_fade:
        return mask
    # 全球图横向要无缝拼接，所以只裁上下边，左右边保持不透明。
    arr = np.asarray(mask, dtype=np.float32)
    h, w = arr.shape
    feather = max(16, int(min(w, h) * 0.045))
    fx = np.ones(w, dtype=np.float32) if wrap else np.clip(np.minimum(np.arange(w), w - 1 - np.arange(w)) / feather, 0, 1)
    fy = np.clip(np.minimum(np.arange(h), h - 1 - np.arange(h)) / feather, 0, 1)
    arr *= fy[:, None] * fx[None, :]
    return Image.fromarray(arr.astype(np.uint8), "L")


def finalize_ocean_water(rgba: np.ndarray, bounds: dict[str, float], water_doc: dict) -> np.ndarray:
    height, width = rgba.shape[:2]
    lngs = bounds["west"] + (np.arange(width, dtype=np.float64) + 0.5) / width * (bounds["east"] - bounds["west"])
    north_y = (1 - math.log(math.tan(math.pi / 4 + math.radians(bounds["north"]) / 2)) / math.pi) / 2
    south_y = (1 - math.log(math.tan(math.pi / 4 + math.radians(bounds["south"]) / 2)) / math.pi) / 2
    my = north_y + (np.arange(height, dtype=np.float64) + 0.5) / height * (south_y - north_y)
    lats = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * my))))
    sea = ocean_color(lats[:, None], lngs[None, :])
    alpha = rgba[..., 3:4].astype(np.float32) / 255.0
    meters_per_pixel = (bounds["east"] - bounds["west"]) / 360 * EARTH_M / width * np.cos(np.radians(lats))
    land_rgb = coastal_blend(rgba[..., :3], alpha, sea, meters_per_pixel)
    rgb = land_rgb * alpha + sea * (1 - alpha)
    image = Image.fromarray(np.dstack([np.clip(rgb, 0, 255).astype(np.uint8), np.full((height, width), 255, dtype=np.uint8)]), "RGBA")
    draw_mercator(image, bounds, water_doc)
    return np.array(image.convert("RGBA"))


def tile_range(bounds: dict[str, float], z: int) -> tuple[int, int, int, int]:
    n = 2 ** z
    x0 = max(0, math.floor((bounds["west"] + 180) / 360 * n))
    x1 = min(n, math.ceil((bounds["east"] + 180) / 360 * n))

    def y_of(lat: float) -> float:
        lat = max(-85.05112878, min(85.05112878, lat))
        return (
            1
            - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi
        ) / 2 * n

    y0 = max(0, math.floor(y_of(bounds["north"])))
    y1 = min(n, math.ceil(y_of(bounds["south"])))
    return x0, y0, x1, y1


def load_land_boxes(world_path: Path) -> list[tuple[float, float, float, float]]:
    if not world_path.exists():
        return []
    doc = json.loads(world_path.read_text(encoding="utf-8"))
    return [tuple(b) for b in doc.get("landBoxes") or []]


def block_has_land(bounds: dict[str, float], boxes: list[tuple[float, float, float, float]]) -> bool:
    if not boxes:
        return True
    w, e, s, n = bounds["west"], bounds["east"], bounds["south"], bounds["north"]
    return any(not (b[2] < w or b[0] > e or b[3] < s or b[1] > n) for b in boxes)


def block_has_land_pixels(bounds: dict[str, float], world_path: Path, china_path: Path) -> bool:
    """64×64 粗栅格化陆地遮罩，纯海块直接跳过，不下载高程。"""
    m = land_mask(64, 64, bounds, world_path, china_path, False, edge_fade=False)
    return m.getextrema()[1] > 0


def build_block(
    z: int,
    x0: int,
    y0: int,
    size: int,
    halo: int,
    norm: tuple[float, float],
    world_path: Path,
    china_path: Path,
    cache: Path,
    water_doc: dict,
    fade_bounds: dict[str, float] | None = None,
    workers: int = 10,
) -> tuple[np.ndarray, dict[str, float]]:
    """烘一块：多下载 halo 圈源瓦片做梯度，裁掉后块边无缝。"""
    n = 2 ** z
    px0 = max(0, x0 - halo)
    py0 = max(0, y0 - halo)
    px1 = min(n, x0 + size + halo)
    py1 = min(n, y0 + size + halo)
    tx, ty = px1 - px0, py1 - py0
    elev = build_elevation(z, px0, py0, tx, ty, cache, workers)
    rgb = hillshade(elev, z, norm, row0=py0 * TILE)
    bounds = tile_bounds(z, px0, py0, tx, ty)
    mask = land_mask(tx * TILE, ty * TILE, bounds, world_path, china_path, False, edge_fade=False)
    rgba = np.dstack([rgb, np.asarray(mask, dtype=np.uint8)])
    rgba = finalize_ocean_water(rgba, bounds, water_doc)
    left = (x0 - px0) * TILE
    top = (y0 - py0) * TILE
    out = rgba[top:top + size * TILE, left:left + size * TILE]
    bb = tile_bounds(z, x0, y0, size, size)
    # 大洲包/中国 z9 的外框会切在陆地上：只在外框 1.5° 内把 alpha 渐隐到 z7。
    if fade_bounds:
        w = size * TILE
        lngs = bb["west"] + (np.arange(w) + 0.5) / w * (bb["east"] - bb["west"])
        rows = np.arange(size * TILE) + 0.5 + y0 * TILE
        npx = TILE * (2 ** z)
        lats = np.degrees(np.arctan(np.sinh(math.pi - 2 * math.pi * rows / npx)))
        fb = fade_bounds
        edge_lng = np.minimum(lngs - fb["west"], fb["east"] - lngs)
        edge_lat = np.minimum(lats - fb["south"], fb["north"] - lats)
        edge = np.minimum(edge_lng[None, :], edge_lat[:, None])
        f = np.clip(edge / 1.5, 0, 1)
        out = out.copy()
        out[..., 3] = (out[..., 3].astype(np.float32) * f).astype(np.uint8)
    return out, bb


def run_tiles(args) -> None:
    z = args.zoom
    size = args.block_tiles
    out_dir = Path(args.out_dir)
    tile_dir = out_dir / "tiles"
    tile_dir.mkdir(parents=True, exist_ok=True)
    cache = Path(tempfile.gettempdir()) / "fangyu-terrain"
    water_doc = load_water(ROOT / "data" / "water" / "water.json")
    world_path = Path(args.world)
    china_path = Path(args.mask)
    bounds = {
        "west": args.west,
        "east": args.east,
        "south": args.south,
        "north": args.north,
    }
    x0, y0, x1, y1 = tile_range(bounds, z)
    bx0, bx1 = x0 // size, (x1 - 1) // size
    by0, by1 = y0 // size, (y1 - 1) // size
    boxes = load_land_boxes(world_path)
    blocks: list[tuple[int, int, dict[str, float]]] = []
    for by in range(by0, by1 + 1):
        for bx in range(bx0, bx1 + 1):
            b = tile_bounds(z, bx * size, by * size, size, size)
            if block_has_land(b, boxes) and block_has_land_pixels(b, world_path, china_path):
                blocks.append((bx, by, b))
    print(f"z{z} 分块：{len(blocks)} 个候选块（{size}×{size} 源瓦片/块），抽样统计归一化…")

    # 第一遍：分层抽样，得到跨块统一的 2/98 分位；也可用 --norm-lo/--norm-hi
    # 直接沿用全球 z7 的区间，避免 z7→z9 交接时明暗跳变。
    if args.norm_lo is not None and args.norm_hi is not None:
        norm = (float(args.norm_lo), float(args.norm_hi))
        print(f"沿用指定归一化：{norm[0]:.4f} .. {norm[1]:.4f}")
    else:
        stats: list[np.ndarray] = []
        step = max(1, len(blocks) // 12)
        for bx, by, _ in blocks[::step][:12]:
            elev = build_elevation(z, bx * size, by * size, size, size, cache, args.workers)
            vals = hillshade(elev, z, stats=True, row0=by * size * TILE)
            if vals.size:
                stats.append(vals)
        if stats:
            allv = np.concatenate(stats)
            norm = tuple(float(x) for x in np.percentile(allv, (2, 98)))
        else:
            norm = (0.0, 1.0)
        print(f"归一化区间：{norm[0]:.4f} .. {norm[1]:.4f}")

    entries = []
    skipped = 0
    fade_bounds = None
    if not (args.west <= -179 and args.east >= 179 and args.south <= -84 and args.north >= 84):
        fade_bounds = bounds

    manifest = out_dir / "tiles.json"
    old_doc = None
    if manifest.exists():
        try:
            old_doc = json.loads(manifest.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            old_doc = None
    old_tiles = (
        [t for t in (old_doc or {}).get("tiles") or [] if isinstance(t, dict)]
        if isinstance(old_doc, dict)
        else []
    )
    old_by_file = {t.get("file"): t for t in old_tiles if t.get("group") == args.tag}
    world_sha256 = file_sha256(world_path)
    china_sha256 = file_sha256(china_path)
    light = lighting_metadata()
    norm_value = [round(norm[0], 4), round(norm[1], 4)]

    def entry_for(bb: dict[str, float], name: str) -> dict:
        return {
            "file": name,
            "version": 1,
            "zoom": z,
            "tileX": bx * size,
            "tileY": by * size,
            "tilesX": size,
            "tilesY": size,
            "width": size * TILE,
            "height": size * TILE,
            "bounds": bb,
            "minZoom": args.min_zoom if args.min_zoom is not None else max(0, z - 0.4),
            "maxZoom": args.max_zoom if args.max_zoom is not None else z + 3.8,
            "tile": True,
            "feather": 0,
            "group": args.tag,
            "lighting": light,
            "palette": PALETTE_ID,
            "oceanBaked": True,
            "waterBaked": False,
            "source": TILE_SOURCE,
            "license": TILE_LICENSE,
            "norm": norm_value,
            "buildKey": terrain_build_key(
                z, bb, light, norm, args.quality, args.halo, world_sha256, china_sha256
            ),
        }

    for i, (bx, by, b) in enumerate(blocks, 1):
        name = f"{args.tag}-x{bx}-y{by}.webp"
        out = tile_dir / name
        entry = entry_for(b, name)
        if args.resume and can_resume(entry, old_by_file.get(name), out):
            entries.append(entry)
            continue
        rgba, bb = build_block(
            z,
            bx * size,
            by * size,
            size,
            args.halo,
            norm,
            world_path,
            china_path,
            cache,
            water_doc,
            fade_bounds,
            args.workers,
        )
        if int(np.asarray(rgba)[..., 3].max()) == 0:
            skipped += 1
            continue
        Image.fromarray(clean_rgba(rgba), "RGBA").save(out, "WEBP", quality=args.quality, method=6, exact=True)
        entries.append(entry_for(bb, name))
        if i % 10 == 0 or i == len(blocks):
            print(f"  块 {i}/{len(blocks)}，已写 {len(entries)}（跳过纯海 {skipped}）")

    doc = {
        "version": 1,
        "tiles": [],
        "source": TILE_SOURCE,
        "license": TILE_LICENSE,
        "lighting": light,
        "palette": PALETTE_ID,
    }
    if isinstance(old_doc, dict):
        doc["tiles"] = [t for t in old_tiles if t.get("group") != args.tag]
        old_norms = old_doc.get("normByGroup")
        if isinstance(old_norms, dict):
            doc["normByGroup"] = dict(old_norms)
    doc.setdefault("normByGroup", {})[args.tag] = norm_value
    doc["tiles"].extend(entries)
    doc["tiles"].sort(key=lambda t: (t.get("zoom", 0), t.get("tileY", 0), t.get("tileX", 0)))
    total = 0
    counts: dict[int, dict[str, int]] = {}
    for t in doc["tiles"]:
        p = out_dir / "tiles" / t["file"]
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
    doc["norm"] = norm_value
    manifest.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    write_pack(out_dir, args, entries)
    print(f"已写 {len(entries)} 块，跳过纯海 {skipped}；清单 {manifest}（{total / 1024 / 1024:.2f}MB）")


def write_pack(out_dir: Path, args, entries: list[dict]) -> None:
    """把刚烘好的块打成一个 .fypack（单文件导入）。"""
    if not args.pack_out:
        return
    header_tiles = []
    blobs: list[bytes] = []
    offset = 0
    for t in entries:
        p = out_dir / "tiles" / t["file"]
        data = p.read_bytes()
        item = {**t, "offset": offset, "length": len(data)}
        item.pop("bytes", None)
        header_tiles.append(item)
        blobs.append(data)
        offset += len(data)
    header = {
        "format": "fangyu-terrain-pack/1",
        "id": args.pack_id or args.tag,
        "name": args.pack_name or args.tag,
        "zoom": args.zoom,
        "bytes": offset,
        "lighting": lighting_metadata(),
        "source": TILE_SOURCE,
        "license": TILE_LICENSE,
        "tiles": header_tiles,
    }
    h = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out = Path(args.pack_out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("wb") as f:
        f.write(b"FYTP")
        f.write(int(1).to_bytes(2, "little"))
        f.write(len(h).to_bytes(4, "little"))
        f.write(h)
        for b in blobs:
            f.write(b)
    print(f"已打包 {out}（{out.stat().st_size / 1024 / 1024:.1f}MB，{len(entries)} 块）")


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
    ap.add_argument("--tiles", action="store_true", help="分块模式：输出 tiles/ 与 tiles.json")
    ap.add_argument("--block-tiles", type=int, default=8, help="每块多少源瓦片（8 = 2048px）")
    ap.add_argument("--halo", type=int, default=1, help="每块多下载几圈源瓦片做梯度")
    ap.add_argument("--tag", default="tiles", help="分块组名，用于合并 tiles.json")
    ap.add_argument("--out-dir", default=str(ROOT / "data" / "terrain"))
    ap.add_argument("--min-zoom", type=float, default=None)
    ap.add_argument("--max-zoom", type=float, default=None)
    ap.add_argument("--pack-out", default=None, help="同时打成 .fypack")
    ap.add_argument("--pack-id", default=None)
    ap.add_argument("--pack-name", default=None)
    ap.add_argument("--workers", type=int, default=10, help="下载并发（AWS 太高会 SSL EOF）")
    ap.add_argument("--norm-lo", type=float, default=None)
    ap.add_argument("--norm-hi", type=float, default=None)
    ap.add_argument("--resume", action="store_true", help="仅复用 buildKey 相同且非空的已有瓦片，补漏后续跑")
    args = ap.parse_args()

    if args.tiles:
        run_tiles(args)
        return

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
    water_doc = load_water(ROOT / "data" / "water" / "water.json")
    elev = build_elevation(z, x0, y0, tx, ty, cache, args.workers)
    rgb = hillshade(elev, z, row0=y0 * TILE)
    alpha = np.asarray(land_mask(tx * TILE, ty * TILE, bounds, Path(args.world), Path(args.mask), args.wrap), dtype=np.uint8)
    rgba = finalize_ocean_water(np.dstack([rgb, alpha]), bounds, water_doc)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(clean_rgba(rgba), "RGBA").save(out, "WEBP", quality=args.quality, method=6, exact=True)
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
        "source": TERRAIN_SOURCE,
        "license": TERRAIN_LICENSE,
        "lighting": lighting_metadata(),
        "palette": PALETTE_ID,
        "oceanBaked": True,
        "waterBaked": False,
        "oceanPalette": "ocean-paper/1",
        "coastTransitionM": COAST_TRANSITION_M,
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
                "palette": PALETTE_ID,
                "oceanBaked": True,
                "waterBaked": False,
                "oceanPalette": "ocean-paper/1",
                "coastTransitionM": COAST_TRANSITION_M,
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
