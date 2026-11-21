/** 离线地形晕渲：把一张预烘焙的 Web Mercator 纸色山体阴影贴到平面地图上。
 *
 *  图像由 `tools/build-terrain.py` 从公共领域高程瓦片生成；这里只负责按当前
 *  缩放/中心把图像放到画布正确位置。只读、不联网、不写笔记。
 */

import { latToWorldY, lngToWorldX, TILE } from "../../geo/mercator";

export interface TerrainMeta {
  version: 1;
  /** 烘焙时的 Web Mercator 级别 */
  zoom: number;
  /** 图像左上角对应的瓦片坐标 */
  tileX: number;
  tileY: number;
  tilesX: number;
  tilesY: number;
  /** 图像像素尺寸（烘焙级别的瓦片像素） */
  width: number;
  height: number;
  bounds?: { west: number; east: number; south: number; north: number };
  source?: string;
  license?: string;
}

export interface TerrainLayer {
  image: CanvasImageSource;
  meta: TerrainMeta;
  /** 0..1；纸色主题默认 0.72 */
  alpha?: number;
}

export interface TerrainView {
  w: number;
  h: number;
  zoom: number;
  center: { lng: number; lat: number };
}

export interface TerrainRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export function isTerrainMeta(meta: unknown): meta is TerrainMeta {
  if (!meta || typeof meta !== "object") return false;
  const m = meta as Partial<TerrainMeta>;
  return (
    m.version === 1 &&
    Number.isFinite(m.zoom) &&
    Number.isFinite(m.tileX) &&
    Number.isFinite(m.tileY) &&
    Number.isFinite(m.width) &&
    Number.isFinite(m.height) &&
    (m.width ?? 0) > 0 &&
    (m.height ?? 0) > 0
  );
}

/** 图像在屏幕上的目标矩形；完全在视口外时返回 null。 */
export function terrainRect(meta: TerrainMeta, view: TerrainView): TerrainRect | null {
  if (!isTerrainMeta(meta) || !Number.isFinite(view.zoom) || view.w <= 0 || view.h <= 0) return null;
  const now = Math.pow(2, view.zoom);
  const k = Math.pow(2, view.zoom - meta.zoom);
  const sw = meta.width * k;
  const sh = meta.height * k;
  const sx = meta.tileX * TILE * k - lngToWorldX(view.center.lng, 0) * now + view.w / 2;
  const sy = meta.tileY * TILE * k - latToWorldY(view.center.lat, 0) * now + view.h / 2;
  if (sx + sw < 0 || sy + sh < 0 || sx > view.w || sy > view.h) return null;
  return { sx, sy, sw, sh };
}

/** 把晕渲图乘到纸面陆地上；返回是否真的画了。 */
export function drawTerrainLayer(
  ctx: CanvasRenderingContext2D,
  layer: TerrainLayer | null | undefined,
  view: TerrainView
): boolean {
  if (!layer) return false;
  const rect = terrainRect(layer.meta, view);
  if (!rect) return false;
  // 只把视口覆盖到的那一块源图交给 drawImage：高缩放时不必让浏览器每帧
  // 采样整张 4864×3584 的图。
  const x0 = Math.max(0, rect.sx);
  const y0 = Math.max(0, rect.sy);
  const x1 = Math.min(view.w, rect.sx + rect.sw);
  const y1 = Math.min(view.h, rect.sy + rect.sh);
  const dw = x1 - x0;
  const dh = y1 - y0;
  if (dw <= 0 || dh <= 0) return false;
  const sx = ((x0 - rect.sx) / rect.sw) * layer.meta.width;
  const sy = ((y0 - rect.sy) / rect.sh) * layer.meta.height;
  const sw = (dw / rect.sw) * layer.meta.width;
  const sh = (dh / rect.sh) * layer.meta.height;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = layer.alpha ?? 0.72;
  ctx.drawImage(layer.image, sx, sy, sw, sh, x0, y0, dw, dh);
  ctx.restore();
  return true;
}
