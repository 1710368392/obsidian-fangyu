/** 球面地形：在正交地球的屏幕上反投影出经纬度，再从预烘焙的 Web Mercator
 *  晕渲纹理取值，合成一张屏幕大小的 RGBA，最后乘到球面陆地上。
 *
 *  只在相机/尺寸变化时重算；相机静止时直接复用缓存。拖拽中降半分辨率，
 *  避免每帧在 CPU 上做几十万次反投影。
 */
import { globeRadius, type GlobeCam } from "../globe";
import type { TerrainLayer } from "./terrain";

const D2R = Math.PI / 180;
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
  const max = 2048;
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
  fade: number;
}

let screen: HTMLCanvasElement | null = null;
let screenCtx: CanvasRenderingContext2D | null = null;
let screenData: ImageData | null = null;
let cacheKey = "";
let cacheImage: CanvasImageSource | null = null;
let cacheDetail: CanvasImageSource | null = null;

/** 把球面地形画进当前上下文；调用方必须已经 clip 到球盘。
 *  返回是否真的画了。 */
export function drawGlobeTerrain(
  ctx: CanvasRenderingContext2D,
  layers: TerrainLayer[] | null | undefined,
  cam: GlobeCam,
  w: number,
  h: number,
  rotating: boolean
): boolean {
  if (!layers?.length || w <= 0 || h <= 0) return false;
  const global = layers.find((l) => l.meta.wrap) ?? layers[0];
  if (!global) return false;
  const detailLayer = layers.find((l) => !l.meta.wrap) ?? null;
  const texG = textureOf(global.image, global.meta);
  const detailMeta = detailLayer?.meta;
  const detailFade = detailMeta ? Math.max(0, Math.min(1, (cam.zoom - 3.2) / 1.2)) : 0;
  const detail: Detail | null =
    detailLayer && detailMeta?.bounds && detailFade > 0
      ? {
          tex: textureOf(detailLayer.image, detailMeta),
          west: detailMeta.bounds.west,
          east: detailMeta.bounds.east,
          south: detailMeta.bounds.south,
          north: detailMeta.bounds.north,
          myNorth: latToMy(detailMeta.bounds.north),
          mySouth: latToMy(detailMeta.bounds.south),
          fade: detailFade,
        }
      : null;

  const SW = rotating ? 256 : 512;
  const SH = Math.max(1, Math.round((SW * h) / w));
  const key = `${SW}x${SH}|${w}x${h}|${cam.zoom.toFixed(3)}|${cam.lng.toFixed(3)}|${cam.lat.toFixed(3)}|${detailFade.toFixed(2)}`;
  if (key !== cacheKey || cacheImage !== global.image || cacheDetail !== (detailLayer?.image ?? null)) {
    if (!screen || screen.width !== SW || screen.height !== SH) {
      screen = document.createElement("canvas");
      screen.width = SW;
      screen.height = SH;
      screenCtx = screen.getContext("2d");
      screenData = screenCtx?.createImageData(SW, SH) ?? null;
    }
    if (!screenCtx || !screenData) return false;
    const data = screenData.data;
    data.fill(0);

    const R = globeRadius(cam.zoom);
    const lat0 = cam.lat * D2R;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);
    const gpx = [0, 0, 0, 0];
    const dpx = [0, 0, 0, 0];
    for (let y = 0; y < SH; y++) {
      const sy = ((y + 0.5) / SH) * h;
      const dy = (h / 2 - sy) / R;
      for (let x = 0; x < SW; x++) {
        const sx = ((x + 0.5) / SW) * w;
        const dx = (sx - w / 2) / R;
        const r2 = dx * dx + dy * dy;
        if (r2 > 1) continue;
        const z = Math.sqrt(1 - r2);
        const lat = Math.asin(Math.max(-1, Math.min(1, sinLat0 * z + cosLat0 * dy))) * R2D;
        let lng = cam.lng + Math.atan2(dx, cosLat0 * z - sinLat0 * dy) * R2D;
        lng = ((lng + 540) % 360) - 180;
        sample(texG, ((lng + 180) / 360) * texG.w, latToMy(lat) * texG.h, true, gpx);
        if (gpx[3] <= 0) continue;
        let r = gpx[0];
        let gg = gpx[1];
        let b = gpx[2];
        let a = gpx[3];
        if (detail && lng >= detail.west && lng <= detail.east && lat >= detail.south && lat <= detail.north) {
          const tx = ((lng - detail.west) / (detail.east - detail.west)) * detail.tex.w;
          const ty = ((latToMy(lat) - detail.myNorth) / (detail.mySouth - detail.myNorth)) * detail.tex.h;
          sample(detail.tex, tx, ty, false, dpx);
          const da = (dpx[3] / 255) * detail.fade;
          if (da > 0) {
            r = dpx[0] * da + r * (1 - da);
            gg = dpx[1] * da + gg * (1 - da);
            b = dpx[2] * da + b * (1 - da);
            a = Math.max(a, dpx[3] * detail.fade);
          }
        }
        const o = (y * SW + x) * 4;
        data[o] = r;
        data[o + 1] = gg;
        data[o + 2] = b;
        data[o + 3] = a;
      }
    }
    screenCtx.putImageData(screenData, 0, 0);
    cacheKey = key;
    cacheImage = global.image;
    cacheDetail = detailLayer?.image ?? null;
  }

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = global.alpha ?? 0.68;
  if (screen) ctx.drawImage(screen, 0, 0, w, h);
  ctx.restore();
  return true;
}
