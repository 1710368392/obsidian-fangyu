/** 球面地形：在正交地球的屏幕上反投影出经纬度，再从预烘焙的 Web Mercator
 *  晕渲纹理取值，合成一张屏幕大小的 RGBA，最后乘到球面陆地上。
 *
 *  分两级画：
 *   · 拖拽/动画中用低分辨率缓冲，保帧率；
 *   · 静止后先在当帧画出预览，再用后续几帧分块补一张高分辨率版本，
 *     补完替换。这样既有清晰静止帧，也不会在松手瞬间卡一下。
 *
 *  只在相机/尺寸变化时重算；相机静止时直接复用缓存。
 */
import { globeRadius, type GlobeCam } from "../globe";
import { basisFromQuaternion, cameraVectorFromScreen, orientationFromGeo } from "../globeOrientation";
import { terrainDetailAlpha } from "../lod";
import type { GlobeTerrainLayer } from "./cubeTerrain";
import type { TerrainLayer } from "./terrain";

const R2D = 180 / Math.PI;
const MERC_MIN = -85.05112878;
const MERC_MAX = 85.05112878;
const MY_N = 4096;
const MY_TABLE = new Float32Array(MY_N + 1);
for (let i = 0; i <= MY_N; i++) {
  const lat = MERC_MIN + ((MERC_MAX - MERC_MIN) * i) / MY_N;
  MY_TABLE[i] = (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
}

function latToMy(lat: number): number {
  const t = ((Math.max(MERC_MIN, Math.min(MERC_MAX, lat)) - MERC_MIN) / (MERC_MAX - MERC_MIN)) * MY_N;
  const i = Math.min(MY_N - 1, Math.floor(t));
  const f = t - i;
  return MY_TABLE[i] * (1 - f) + MY_TABLE[i + 1] * f;
}

interface Tex {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}

const texCache = new WeakMap<CanvasImageSource, Tex>();

function textureOf(image: CanvasImageSource, meta: { width: number; height: number }): Tex {
  const hit = texCache.get(image);
  if (hit) return hit;
  // 3072：静止帧屏幕缓冲最大 1600 宽，一层 90° 视野约需 768 texel，留出余量；
  // 再高的内存换不来肉眼差别
  const max = 3072;
  const scale = Math.min(1, max / Math.max(meta.width, meta.height));
  const w = Math.max(1, Math.round(meta.width * scale));
  const h = Math.max(1, Math.round(meta.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("地形纹理画布不可用");
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(image, 0, 0, w, h);
  const tex = { w, h, data: g.getImageData(0, 0, w, h).data };
  texCache.set(image, tex);
  return tex;
}

/** 双线性采样，结果写进 out[0..3]（0..255）。 */
function sample(tex: Tex, x: number, y: number, wrapX: boolean, out: number[]): void {
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  if (wrapX) x0 = ((x0 % tex.w) + tex.w) % tex.w;
  else x0 = Math.max(0, Math.min(tex.w - 1, x0));
  const x1 = wrapX ? (x0 + 1) % tex.w : Math.min(tex.w - 1, x0 + 1);
  y0 = Math.max(0, Math.min(tex.h - 1, y0));
  const y1 = Math.min(tex.h - 1, y0 + 1);
  const i00 = (y0 * tex.w + x0) * 4;
  const i10 = (y0 * tex.w + x1) * 4;
  const i01 = (y1 * tex.w + x0) * 4;
  const i11 = (y1 * tex.w + x1) * 4;
  const d = tex.data;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  out[0] = d[i00] * w00 + d[i10] * w10 + d[i01] * w01 + d[i11] * w11;
  out[1] = d[i00 + 1] * w00 + d[i10 + 1] * w10 + d[i01 + 1] * w01 + d[i11 + 1] * w11;
  out[2] = d[i00 + 2] * w00 + d[i10 + 2] * w10 + d[i01 + 2] * w01 + d[i11 + 2] * w11;
  out[3] = d[i00 + 3] * w00 + d[i10 + 3] * w10 + d[i01 + 3] * w01 + d[i11 + 3] * w11;
}

interface Detail {
  tex: Tex;
  west: number;
  east: number;
  south: number;
  north: number;
  myNorth: number;
  mySouth: number;
  /** 0..1：这一层相对全球层的混合权重（已含主题/强度/细节淡入） */
  fade: number;
}

interface Buf {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  data: ImageData;
  SW: number;
  SH: number;
  /** 这张缓冲对应的场景（相机 + 细节渐入） */
  key: string;
  /** 已填充的行数（高分辨率缓冲分块补） */
  rows: number;
}

let preview: Buf | null = null;
let hi: Buf | null = null;
let hiKey = "";
let cacheImage: CanvasImageSource | null = null;
let cacheDetail = "";

function makeBuf(SW: number, SH: number): Buf | null {
  const canvas = document.createElement("canvas");
  canvas.width = SW;
  canvas.height = SH;
  const ctx = canvas.getContext("2d");
  const data = ctx?.createImageData(SW, SH);
  if (!ctx || !data) return null;
  return { canvas, ctx, data, SW, SH, key: "", rows: 0 };
}

/** 细节层四边的羽化宽度（度）：不羽化时亚洲层的矩形边界会在大范围视角
 *  露出一条直边；1.5° 在 z4 约 17px，看不出接缝，又不吃掉多少有效区域。 */
const DETAIL_FEATHER_DEG = 1.5;

/** 把 [y0, y1) 行画进缓冲；屏幕坐标始终按完整 h 归一，和缓冲分辨率无关。
 *  details 按加载顺序叠加：先全球细节（亚洲），再更细的区域层（中国）。 */
function renderRows(
  buf: Buf,
  y0: number,
  y1: number,
  texG: Tex,
  details: Detail[],
  cam: GlobeCam,
  w: number,
  h: number
): void {
  const R = globeRadius(cam.zoom);
  const basis = basisFromQuaternion(cam.orientation ?? orientationFromGeo(cam.lng, cam.lat));
  const perspective = cam.perspective ?? 0;
  const gpx = [0, 0, 0, 0];
  const dpx = [0, 0, 0, 0];
  const data = buf.data.data;
  const SW = buf.SW;
  const SH = buf.SH;
  for (let y = y0; y < y1; y++) {
    const sy = ((y + 0.5) / SH) * h;
    const dy = (h / 2 - sy) / R;
    for (let x = 0; x < SW; x++) {
      const sx = ((x + 0.5) / SW) * w;
      const dx = (sx - w / 2) / R;
      const r2 = dx * dx + dy * dy;
      if (r2 > 1) continue;
      const camera = cameraVectorFromScreen(dx, dy, r2, perspective);
      const cx = camera.x;
      const cy = camera.y;
      const z = camera.z;
      const wx = basis.right.x * cx + basis.up.x * cy + basis.forward.x * z;
      const wy = basis.right.y * cx + basis.up.y * cy + basis.forward.y * z;
      const wz = basis.right.z * cx + basis.up.z * cy + basis.forward.z * z;
      const lat = Math.asin(Math.max(-1, Math.min(1, wy))) * R2D;
      if (lat < MERC_MIN || lat > MERC_MAX) continue;
      let lng = Math.atan2(wx, wz) * R2D;
      lng = ((lng + 540) % 360) - 180;
      sample(texG, ((lng + 180) / 360) * texG.w, latToMy(lat) * texG.h, true, gpx);
      if (gpx[3] <= 0) continue;
      let r = gpx[0];
      let gg = gpx[1];
      let b = gpx[2];
      let a = gpx[3];
      for (let di = 0; di < details.length; di++) {
        const detail = details[di];
        if (lng < detail.west || lng > detail.east || lat < detail.south || lat > detail.north) continue;
        // 四边羽化：只在内侧 1.5° 内渐入，避免矩形接缝
        const edge = Math.min(lng - detail.west, detail.east - lng, lat - detail.south, detail.north - lat);
        let feather = 1;
        if (edge < DETAIL_FEATHER_DEG) {
          const t = Math.max(0, Math.min(1, edge / DETAIL_FEATHER_DEG));
          feather = t * t * (3 - 2 * t);
        }
        if (feather <= 0) continue;
        const tx = ((lng - detail.west) / (detail.east - detail.west)) * detail.tex.w;
        const ty = ((latToMy(lat) - detail.myNorth) / (detail.mySouth - detail.myNorth)) * detail.tex.h;
        sample(detail.tex, tx, ty, false, dpx);
        const da = (dpx[3] / 255) * detail.fade * feather;
        if (da > 0) {
          r = dpx[0] * da + r * (1 - da);
          gg = dpx[1] * da + gg * (1 - da);
          b = dpx[2] * da + b * (1 - da);
          a = Math.max(a, dpx[3] * detail.fade * feather);
        }
      }
      const o = (y * SW + x) * 4;
      data[o] = r;
      data[o + 1] = gg;
      data[o + 2] = b;
      data[o + 3] = a;
    }
  }
  buf.ctx.putImageData(buf.data, 0, 0, 0, y0, SW, y1 - y0);
}

function drawBuf(
  ctx: CanvasRenderingContext2D,
  buf: Buf,
  alpha: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = alpha;
  ctx.drawImage(buf.canvas, 0, 0, w, h);
  ctx.restore();
}

/** 把球面地形画进当前上下文；调用方必须已经 clip 到球盘。
 *  onRefine：高分辨率缓冲还没补完时，请求调用方再排一帧。
 *  返回是否真的画了。
 *
 *  CPU 回退把细节层合成进全球纹理后统一 multiply（观感比 GL 分遍略软）；
 *  正常路径优先走 globeTerrainGL，那一版逐层 composite，与平面完全一致。 */
export function drawGlobeTerrain(
  ctx: CanvasRenderingContext2D,
  layers: GlobeTerrainLayer[] | null | undefined,
  cam: GlobeCam,
  w: number,
  h: number,
  rotating: boolean,
  onRefine?: () => void
): boolean {
  const mercatorLayers = layers?.filter((l): l is TerrainLayer => "version" in l.meta) ?? [];
  if (!mercatorLayers.length || w <= 0 || h <= 0) return false;
  const global = mercatorLayers.find((l) => l.meta.wrap);
  if (!global) return false;
  const texG = textureOf(global.image, global.meta);
  const globalAlpha = global.alpha ?? 0.68;
  // 所有非全球层都参与叠加（亚洲 z6 + 中国 z7）。权重取「本层有效 alpha 相对
  // 全球层」——画到最后统一乘 globalAlpha，这样球面与平面的观感一致。
  // 旧实现只 find 第一层，relief-cn 在球面永远不生效（G0 §5 问题 1）。
  const details: Detail[] = [];
  for (const l of mercatorLayers) {
    if (l.meta.wrap || !l.meta.bounds) continue;
    // CPU 回退不采瓦片：逐像素多图太慢，保持现有三档即可用。
    if (l.meta.tile) continue;
    const rawAlpha = l.alpha ?? 0.92 * terrainDetailAlpha(cam.zoom);
    if (rawAlpha <= 0) continue;
    const b = l.meta.bounds;
    details.push({
      tex: textureOf(l.image, l.meta),
      west: b.west,
      east: b.east,
      south: b.south,
      north: b.north,
      myNorth: latToMy(b.north),
      mySouth: latToMy(b.south),
      fade: Math.max(0, Math.min(1, rawAlpha / Math.max(0.05, globalAlpha))),
    });
  }
  const detailKey = mercatorLayers
    .filter((l) => !l.meta.wrap)
    .map((l) => `${l.meta.zoom}:${l.meta.tileX}:${l.meta.tileY}:${l.alpha ?? 0}:${l.meta.minZoom ?? 0}`)
    .join("|");

  // 换了纹理（设置里重新加载）或细节层增减就把所有缓冲作废
  if (cacheImage !== global.image || cacheDetail !== detailKey) {
    preview = null;
    hi = null;
    hiKey = "";
    cacheImage = global.image;
    cacheDetail = detailKey;
  }

  const q = cam.orientation;
  const orientationKey = q ? `${q.x.toFixed(4)},${q.y.toFixed(4)},${q.z.toFixed(4)},${q.w.toFixed(4)}` : `${cam.lng},${cam.lat}`;
  const scene = `${cam.zoom.toFixed(3)}|${orientationKey}|${(cam.perspective ?? 0).toFixed(3)}|${details
    .map((d) => d.fade.toFixed(2))
    .join(",")}`;
  const alpha = globalAlpha;

  // 低分辨率预览：拖拽时 320 保帧率，静止时约屏幕宽度
  const pw = rotating ? 320 : Math.min(1024, Math.max(640, Math.round(w)));
  const ph = Math.max(1, Math.round((pw * h) / w));
  if (!preview || preview.SW !== pw || preview.SH !== ph) preview = makeBuf(pw, ph);
  if (!preview) return false;
  const fresh = preview.key !== scene;
  if (fresh) {
    preview.ctx.clearRect(0, 0, pw, ph);
    preview.data.data.fill(0);
    renderRows(preview, 0, ph, texG, details, cam, w, h);
    preview.key = scene;
  }
  if (rotating) {
    drawBuf(ctx, preview, alpha, w, h);
    return true;
  }
  // 这一帧刚换过场景：先把预览画出来，精修留到下一帧，避免连续缩放时白做工
  if (fresh && onRefine) {
    drawBuf(ctx, preview, alpha, w, h);
    onRefine();
    return true;
  }

  // 静止帧：按设备像素比补一张高分辨率版本，分块进行
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const hw = Math.min(1600, Math.max(960, Math.round(w * dpr)));
  if (hw <= pw * 1.15) {
    drawBuf(ctx, preview, alpha, w, h);
    return true;
  }
  const hh = Math.max(1, Math.round((hw * h) / w));
  if (!hi || hi.SW !== hw || hi.SH !== hh || hiKey !== scene) {
    if (!hi || hi.SW !== hw || hi.SH !== hh) hi = makeBuf(hw, hh);
    if (!hi) {
      drawBuf(ctx, preview, alpha, w, h);
      return true;
    }
    hi.data.data.fill(0);
    hi.rows = 0;
    hiKey = scene;
  }
  if (!onRefine) {
    // 导出/一次性绘制：没有下一帧，直接补完
    if (hi.rows < hh) {
      renderRows(hi, hi.rows, hh, texG, details, cam, w, h);
      hi.rows = hh;
    }
    drawBuf(ctx, hi, alpha, w, h);
    return true;
  }
  if (hi.rows < hh) {
    // 每帧只补一块（约 20 万像素），预览继续可见
    const rows = Math.max(24, Math.ceil(200000 / hw));
    const end = Math.min(hh, hi.rows + rows);
    renderRows(hi, hi.rows, end, texG, details, cam, w, h);
    hi.rows = end;
    if (hi.rows >= hh) drawBuf(ctx, hi, alpha, w, h);
    else {
      drawBuf(ctx, preview, alpha, w, h);
      onRefine();
    }
    return true;
  }
  drawBuf(ctx, hi, alpha, w, h);
  return true;
}
