/** 图面覆盖物：经纬网、省名、比例尺。
 *
 *  这三个都只依赖「画布尺寸 + 投影」，不依赖视图状态，
 *  所以既能给 Obsidian 视图用，也能给导出的网页版图志复用。
 */

import { clamp } from "../geo/mercator";
import type { OutlineProvince } from "./outline";

/** 一层薄薄的投影视图：只给这些覆盖物用到的东西 */
export interface ViewFrame {
  w: number;
  h: number;
  zoom: number;
  /** 经纬度 → 屏幕像素（调用方决定要不要做 GCJ 纠偏）。
   *  visible=false 表示球模式背面，调用方应跳过。 */
  project(lng: number, lat: number): { x: number; y: number; visible?: boolean };
}

const SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';

/** 每 10° 一条，极淡 */
export function drawGraticule(ctx: CanvasRenderingContext2D, f: ViewFrame, step = 10) {
  ctx.save();
  ctx.strokeStyle = "rgba(118,114,102,0.12)";
  ctx.lineWidth = 1;
  ctx.beginPath();

  for (let lng = -180; lng <= 180; lng += step) {
    const x = f.project(lng, 0).x;
    if (x < -2 || x > f.w + 2) continue;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, f.h);
  }
  for (let lat = -80; lat <= 80; lat += step) {
    const y = f.project(0, lat).y;
    if (y < -2 || y > f.h + 2) continue;
    ctx.moveTo(0, y);
    ctx.lineTo(f.w, y);
  }
  ctx.stroke();
  ctx.restore();
}

export interface LabelMarker {
  gLng: number;
  gLat: number;
  weight?: number;
}

export interface LabelOptions {
  /** 播放中把省名压暗：观众要看的是点，不是底图注记 */
  dim?: number;
  /** 已经占位的标记，省名不再压上去 */
  markers?: LabelMarker[];
}

/** 省名：按面积从大到小放，放不下就跳过 */
export function drawProvinceLabels(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  provinces: OutlineProvince[],
  opts: LabelOptions = {}
) {
  if (!provinces.length) return;
  const pxPerDeg = (256 * Math.pow(2, f.zoom)) / 360;
  const dim = opts.dim ?? 1;

  ctx.save();
  ctx.font = `12px ${SERIF}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(122,114,98,${0.8 * dim})`;

  // 先把标记占的位置标成禁区
  const placed: Array<[number, number, number, number]> = [];
  for (const m of opts.markers ?? []) {
    const sp = f.project(m.gLng, m.gLat);
    if (sp.visible === false) continue; // 球模式背面标记不占位
    const rr = clamp(4.4 + 2.2 * (m.weight ?? 1), 4.4, 12) * 1.9;
    placed.push([sp.x - rr, sp.y - rr, rr * 2, rr * 2]);
  }

  const sorted = provinces
    .filter((p) => !p.skipLabel && p.short !== "香港" && p.short !== "澳门")
    .sort((a, b) => b.weight - a.weight);

  for (const p of sorted) {
    // 屏幕上太小就不标，避免字挤成一团
    if (Math.sqrt(p.weight) * pxPerDeg < 18) continue;

    const s = f.project(p.anchor.lng, p.anchor.lat);
    if (s.visible === false) continue; // 球模式背面的省不标
    if (s.x < 24 || s.x > f.w - 24 || s.y < 20 || s.y > f.h - 20) continue;

    const bw = ctx.measureText(p.short).width + 8;
    const bh = 17;
    const box: [number, number, number, number] = [s.x - bw / 2, s.y - bh / 2, bw, bh];
    const clash = placed.some(
      (r) => !(box[0] > r[0] + r[2] || box[0] + box[2] < r[0] || box[1] > r[1] + r[3] || box[1] + box[3] < r[1])
    );
    if (clash) continue;

    placed.push(box);
    ctx.fillText(p.short, s.x, s.y);
  }
  ctx.restore();
}

/** 比例尺，长度取 1/2/5 ×10ⁿ 公里 */
export function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  centerLat: number,
  alignRight = false
) {
  const pxPerDeg = (256 * Math.pow(2, f.zoom)) / 360;
  const kmPerDeg = 111.32 * Math.cos((centerLat * Math.PI) / 180);
  const kmPerPx = kmPerDeg / pxPerDeg;
  if (!isFinite(kmPerPx) || kmPerPx <= 0) return;

  const target = 110 * kmPerPx;
  const pow = Math.pow(10, Math.floor(Math.log10(target)));
  const n = target / pow;
  const nice = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  const km = nice * pow;
  const px = km / kmPerPx;
  if (px < 20 || px > f.w * 0.5) return;

  const x0 = alignRight ? f.w - 24 - px : 24;
  const y0 = f.h - 28;
  ctx.save();
  ctx.strokeStyle = "rgba(90,86,76,0.65)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + px, y0);
  ctx.moveTo(x0, y0 - 3.5);
  ctx.lineTo(x0, y0 + 3.5);
  ctx.moveTo(x0 + px, y0 - 3.5);
  ctx.lineTo(x0 + px, y0 + 3.5);
  ctx.stroke();

  ctx.font = `10px ${SERIF}`;
  ctx.fillStyle = "rgba(90,86,76,0.75)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(`${km.toLocaleString()} 公里`, x0 + px / 2, y0 - 5);
  ctx.restore();
}
