/** 离线地形晕渲：把一张预烘焙的 Web Mercator 纸色山体阴影贴到平面地图上。
 *
 *  图像由 `tools/build-terrain.py` 从公共领域高程瓦片生成；这里只负责按当前
 *  缩放/中心把图像放到画布正确位置。只读、不联网、不写笔记。
 */

import { latToWorldY, lngToWorldX, TILE } from "../../geo/mercator";

export interface TerrainLighting {
  type: "fixed";
  azimuth: number;
  altitude: number;
}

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
  /** 南极瓦片：极区扇区起点纬度与源图行号；平面模式只画 Mercator 部分。 */
  polarEdgeLat?: number;
  polarEdgeY?: number;
  bounds?: { west: number; east: number; south: number; north: number };
  source?: string;
  license?: string;
  /** 全球图层：横向无缝，渲染时左右各画一份 */
  wrap?: boolean;
  /** 只在放大到这一级后出现（用于区域高清补丁） */
  minZoom?: number;
  maxZoom?: number;
  /** 细节层四边羽化（度）；瓦片设 0，避免相邻块互相羽化出透明缝 */
  feather?: number;
  /** 瓦片层：按球面视锥懒加载，不随基础图层一次性解码 */
  tile?: boolean;
  /** 所属数据包（内置留空） */
  pack?: string;
  /** 构建分组，例如 world-z7 / china-z9。 */
  group?: string;
  /** 资产烘焙光源；固定光资产为 315°/45°。 */
  lighting?: TerrainLighting;
}

export interface TerrainLayer {
  /** 稳定标识：基础层 base:<file>，瓦片 tile:<pack>:<file> */
  id?: string;
  image: CanvasImageSource;
  meta: TerrainMeta;
  /** 0..1；纸色主题默认 0.72 */
  alpha?: number;
  /** 底图默认 multiply；亚洲细节层用 source-over 盖在模糊全球层上 */
  composite?: "multiply" | "source-over";
}

export interface TerrainSetLayerMeta extends TerrainMeta {
  file: string;
}

export interface TerrainSetMeta {
  version: 1;
  layers: TerrainSetLayerMeta[];
  source?: string;
  license?: string;
  lighting?: TerrainLighting;
}

/** 分块地形清单：每块是一张 WebP，带自己的 zoom/bounds。 */
export interface TerrainTileMeta extends TerrainMeta {
  file: string;
}

export interface TerrainTileSet {
  version: 1;
  tiles: TerrainTileMeta[];
  /** 可选统计，设置页直接显示，不遍历文件 */
  totalBytes?: number;
  counts?: { zoom: number; tiles: number; bytes: number }[];
  source?: string;
  license?: string;
  lighting?: TerrainLighting;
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
  const hasPolar = m.polarEdgeLat != null || m.polarEdgeY != null;
  return (
    m.version === 1 &&
    Number.isFinite(m.zoom) &&
    Number.isFinite(m.tileX) &&
    Number.isFinite(m.tileY) &&
    Number.isFinite(m.width) &&
    Number.isFinite(m.height) &&
    (m.width ?? 0) > 0 &&
    (m.height ?? 0) > 0 &&
    (!hasPolar ||
      (Number.isFinite(m.polarEdgeLat) &&
        (m.polarEdgeLat ?? 0) > -90 &&
        (m.polarEdgeLat ?? 0) < 0 &&
        Number.isFinite(m.polarEdgeY) &&
        (m.polarEdgeY ?? 0) > 0 &&
        (m.polarEdgeY ?? 0) <= (m.height ?? 0)))
  );
}

export function isTerrainSetMeta(doc: unknown): doc is TerrainSetMeta {
  if (!doc || typeof doc !== "object") return false;
  const d = doc as Partial<TerrainSetMeta>;
  return (
    d.version === 1 &&
    Array.isArray(d.layers) &&
    d.layers.length > 0 &&
    d.layers.every((l) => !!l && typeof l.file === "string" && l.file !== "" && isTerrainMeta(l))
  );
}

/** 分块清单的严格校验：必须有 bounds，file 只能是无路径的文件名。 */
export function isTerrainTileSet(doc: unknown): doc is TerrainTileSet {
  if (!doc || typeof doc !== "object") return false;
  const d = doc as Partial<TerrainTileSet>;
  return (
    d.version === 1 &&
    Array.isArray(d.tiles) &&
    d.tiles.length > 0 &&
    d.tiles.every((t) => {
      if (!t || typeof t.file !== "string" || t.file === "" || /[\\/]/.test(t.file)) return false;
      if (!isTerrainMeta(t)) return false;
      const b = t.bounds;
      return (
        !!b &&
        [b.west, b.east, b.south, b.north].every((v) => Number.isFinite(v)) &&
        b.west < b.east &&
        b.south < b.north
      );
    })
  );
}

export function terrainMercHeight(meta: TerrainMeta): number {
  return meta.polarEdgeY ?? meta.height;
}

/** 图像在屏幕上的目标矩形；完全在视口外时返回 null。dx 用于全球图横向复制。 */
export function terrainRect(meta: TerrainMeta, view: TerrainView, dx = 0): TerrainRect | null {
  if (!isTerrainMeta(meta) || !Number.isFinite(view.zoom) || view.w <= 0 || view.h <= 0) return null;
  const now = Math.pow(2, view.zoom);
  const k = Math.pow(2, view.zoom - meta.zoom);
  const sw = meta.width * k;
  const sh = terrainMercHeight(meta) * k;
  const sx = meta.tileX * TILE * k - lngToWorldX(view.center.lng, 0) * now + view.w / 2 + dx;
  const sy = meta.tileY * TILE * k - latToWorldY(view.center.lat, 0) * now + view.h / 2;
  if (sx + sw < 0 || sy + sh < 0 || sx > view.w || sy > view.h) return null;
  return { sx, sy, sw, sh };
}

function terrainImageSize(image: CanvasImageSource, meta: TerrainMeta): { width: number; height: number } {
  const src = image as CanvasImageSource & { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number };
  return {
    width: src.width ?? src.naturalWidth ?? meta.width,
    height: src.height ?? src.naturalHeight ?? meta.height,
  };
}

/** 把一层晕渲乘到纸面陆地上；返回是否真的画了。 */
export function drawTerrainLayer(
  ctx: CanvasRenderingContext2D,
  layer: TerrainLayer | null | undefined,
  view: TerrainView
): boolean {
  if (!layer) return false;
  const worldW = TILE * Math.pow(2, view.zoom);
  const copies = layer.meta.wrap ? Math.max(1, Math.ceil(view.w / worldW / 2) + 1) : 0;
  let drew = false;
  for (let n = -copies; n <= copies; n++) {
    const rect = terrainRect(layer.meta, view, n * worldW);
    if (!rect) continue;
    // 只把视口覆盖到的那一块源图交给 drawImage：高缩放时不必让浏览器每帧
    // 采样整张 4864×3584 的图。
    const x0 = Math.max(0, rect.sx);
    const y0 = Math.max(0, rect.sy);
    const x1 = Math.min(view.w, rect.sx + rect.sw);
    const y1 = Math.min(view.h, rect.sy + rect.sh);
    const dw = x1 - x0;
    const dh = y1 - y0;
    if (dw <= 0 || dh <= 0) continue;
    const imageSize = terrainImageSize(layer.image, layer.meta);
    const sourceH = imageSize.height * (terrainMercHeight(layer.meta) / layer.meta.height);
    const sx = ((x0 - rect.sx) / rect.sw) * imageSize.width;
    const sy = ((y0 - rect.sy) / rect.sh) * sourceH;
    const sw = (dw / rect.sw) * imageSize.width;
    const sh = (dh / rect.sh) * sourceH;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.globalCompositeOperation = layer.composite ?? "multiply";
    ctx.globalAlpha = layer.alpha ?? 0.72;
    ctx.drawImage(layer.image, sx, sy, sw, sh, x0, y0, dw, dh);
    ctx.restore();
    drew = true;
  }
  return drew;
}

/** 按加载顺序叠多层：全球底图在前，区域细节在后。 */
export function drawTerrainLayers(
  ctx: CanvasRenderingContext2D,
  layers: TerrainLayer[] | null | undefined,
  view: TerrainView
): boolean {
  if (!layers?.length) return false;
  let drew = false;
  for (const layer of layers) {
    if (!layer.alpha || layer.alpha <= 0) continue;
    drew = drawTerrainLayer(ctx, layer, view) || drew;
  }
  return drew;
}
