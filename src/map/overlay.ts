/** 图面覆盖物：经纬网、省名、比例尺。
 *
 *  这三个都只依赖「画布尺寸 + 投影」，不依赖视图状态，
 *  所以既能给 Obsidian 视图用，也能给导出的网页版图志复用。
 */

import { clamp } from "../geo/mercator";
import { GRATICULE_RGB, HALO_TEXT, labelText } from "./palette";
import { markerRadius } from "./markerSpec";
import { lineUnit } from "./units";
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
export const LABEL_SANS = '"Inter","PingFang SC","Microsoft YaHei",system-ui,sans-serif';

/** 直辖市与港澳台：地理上不能没有名字，注记排最前，字号也大一号 */
const MUNICIPALITY = new Set(["北京", "天津", "上海", "重庆", "香港", "澳门", "台湾"]);
/** 面积太小，标出来只是噪声（南海诸岛另有 skipLabel） */
const MICRO_SKIP = new Set(["香港", "澳门"]);

/** 国名注记（②③）：**一帧里最先占位**的一层——比省名/一级区名都大一号，
 *  带白衬底；够宽（minPx）且中心在视口内才画，放不下就跳过。
 *  中国与外国同一套规则（中国名锚在 boundsMain 中心，外国锚在主集群中心）。
 *  dot 项是小国兜底：轮廓小到没有注记空间，画「点 + 小一号的名字」。 */
export function drawCountryLabels(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  items: CountryLabelItem[],
  opts: {
    dim?: number;
    markers?: LabelMarker[];
    placed?: Array<[number, number, number, number]>;
    minPx?: number;
    /** 缩放交接的整体不透明度 */
    alpha?: number;
    maxLabels?: number;
  } = {}
): number {
  const dim = opts.dim ?? 1;
  const fade = clamp(opts.alpha ?? 1, 0, 1);
  if (!items.length || dim <= 0.004 || fade <= 0.004) return 0;
  const minPx = opts.minPx ?? 120;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const placed: Array<[number, number, number, number]> = opts.placed ?? [];
  for (const m of opts.markers ?? []) {
    const sp = f.project(m.gLng, m.gLat);
    if (sp.visible === false) continue;
    const rr = markerRadius(m.weight ?? 1) + 2;
    placed.push([sp.x - rr, sp.y - rr, rr * 2, rr * 2]);
  }

  let drawn = 0;
  for (const it of [...items].sort((a, b) => b.wpx - a.wpx)) {
    if (opts.maxLabels && drawn >= opts.maxLabels) break;
    // 小国兜底不看宽度：它本来就没有「够宽」的时候；点与名字必须成对出现，
    // 单独一个点会被读成用户标点，所以放不下名字时整条跳过。
    if (!it.dot && it.wpx < minPx) continue;
    const s = f.project(it.lng, it.lat);
    if (s.visible === false) continue;
    if (s.x < 30 || s.x > f.w - 30 || s.y < 22 || s.y > f.h - 22) continue;

    if (it.dot) {
      const size = 11;
      ctx.font = `${size}px ${SERIF}`;
      const tw = ctx.measureText(it.zh).width;
      const bh = size + 5;
      const x0 = s.x + 5;
      const cand: [number, number, number, number] = [s.x - 3, s.y - bh / 2, tw + 11, bh];
      if (cand[0] < 4 || cand[0] + cand[2] > f.w - 4 || cand[1] < 2 || cand[1] + cand[3] > f.h - 2) continue;
      if (placed.some((r) => boxesOverlap(cand, r))) continue;
      placed.push(cand);
      ctx.save();
      ctx.globalAlpha = fade;
      // 点的白圈衬底 + 墨点：和国名同一套「纸墨」语言，不抢标点的视觉重量
      ctx.beginPath();
      ctx.arc(s.x, s.y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = HALO_TEXT;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(s.x, s.y, 1.5, 0, Math.PI * 2);
      ctx.fillStyle = labelText((0.75 * dim).toFixed(3));
      ctx.fill();
      ctx.textAlign = "left";
      ctx.lineJoin = "round";
      ctx.lineWidth = 3;
      ctx.strokeStyle = HALO_TEXT;
      ctx.strokeText(it.zh, x0, s.y);
      ctx.fillStyle = labelText((0.8 * dim).toFixed(3));
      ctx.fillText(it.zh, x0, s.y);
      ctx.restore();
      ctx.textAlign = "center";
      drawn++;
      continue;
    }

    ctx.font = `600 14px ${SERIF}`;
    const bw = ctx.measureText(it.zh).width + 16;
    const bh = 21;
    // 撞了也试备选位（和省市名同一套）：国名的锚点是几何中心，经常正落在
    // 点簇上（「中国」就压在三国 37 个点的正中间），不挪的话整条国名消失
    let tx = 0;
    let ty = 0;
    let ok = false;
    for (const [dx, dy] of LABEL_NUDGE) {
      const cand: [number, number, number, number] = [s.x + dx - bw / 2, s.y + dy - bh / 2, bw, bh];
      if (cand[0] < 6 || cand[0] + bw > f.w - 6 || cand[1] < 4 || cand[1] + bh > f.h - 4) continue;
      if (placed.some((r) => boxesOverlap(cand, r))) continue;
      placed.push(cand);
      tx = s.x + dx;
      ty = s.y + dy;
      ok = true;
      break;
    }
    if (!ok) continue;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(it.zh, tx, ty);
    ctx.fillStyle = labelText((0.85 * dim).toFixed(3));
    ctx.fillText(it.zh, tx, ty);
    ctx.restore();
    drawn++;
  }
  ctx.restore();
  return drawn;
}

/** 外国一级区中文注记（F5）：**聚焦某国时**才画（世界视图下画会成粥）。
 *  规矩和中国省名同一套：面积从大到小优先占位、屏幕上太小的不标、
 *  和标记/彼此矩形避让。中文名来自 admin-1 数据（build-admin1 的
 *  ADMIN_ALIAS 已和两份数据的国名对齐过）。 */
export function drawForeignLabels(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  areas: Array<{ zh: string; anchor: { lng: number; lat: number }; weight: number }>,
  opts: {
    dim?: number;
    markers?: LabelMarker[];
    placed?: Array<[number, number, number, number]>;
    /** 一级区在屏幕上的最小宽度（px）：聚焦态 45，世界视图要更大（60–70） */
    minAreaPx?: number;
    /** 字号：聚焦态 12，世界视图可降到 11（比国名小一档） */
    size?: number;
    /** 缩放交接的整体不透明度（档位互斥后由 label band 给 0/1） */
    alpha?: number;
    /** 文字浓度：国名/一级区名 0.8（默认），大洋/大洲名更淡 */
    tone?: number;
    family?: string;
    maxLabels?: number;
    /** 调用方已按面积降序排好（中国市/县包在加载时排一次，省掉每帧 sort） */
    sorted?: boolean;
  } = {}
) {
  // 提前退出也要报数：调用方把返回值直接记进 labelInfo.foreign（画了几颗），
  // 早退返回 undefined 会让那个字段在导出诊断里变成 undefined 而不是 0。
  if (!areas.length) return 0;
  const pxPerDeg = (256 * Math.pow(2, f.zoom)) / 360;
  const dim = opts.dim ?? 1;
  const fade = clamp(opts.alpha ?? 1, 0, 1);
  // 淡入初期先不占位：alpha 太低时把位置让给还在淡出的国名，避免「看不见的字
  // 把看得见的字挤走」。0.16 与省名那一档一致。
  if (dim <= 0.004 || fade < 0.16) return 0;

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 标记先占位（与中国省名同一套避让；占位表可共享）
  const placed: Array<[number, number, number, number]> = opts.placed ?? [];
  for (const m of opts.markers ?? []) {
    const sp = f.project(m.gLng, m.gLat);
    if (sp.visible === false) continue;
    // R2.2：占位缩到「点的实际半径 + 2px」（原来 ×1.9 ≈ 25px 见方，太贪）
    const rr = markerRadius(m.weight ?? 1) + 2;
    placed.push([sp.x - rr, sp.y - rr, rr * 2, rr * 2]);
  }

  const minAreaPx = opts.minAreaPx ?? 45;
  const fontSize = opts.size ?? 12;
  let drawn = 0;
  const sorted = opts.sorted ? areas : [...areas].sort((a, b) => b.weight - a.weight);
  for (const a of sorted) {
    if (opts.maxLabels && drawn >= opts.maxLabels) break;
    // 屏幕上太小不标：一级区在画面上窄于门槛就只会添乱
    if (Math.sqrt(a.weight) * pxPerDeg < minAreaPx) continue;
    const s = f.project(a.anchor.lng, a.anchor.lat);
    if (s.visible === false) continue; // 球模式背面不标
    if (s.x < 24 || s.x > f.w - 24 || s.y < 20 || s.y > f.h - 20) continue;

    ctx.font = `${fontSize}px ${opts.family ?? SERIF}`;
    ctx.fillStyle = labelText(((opts.tone ?? 0.8) * dim).toFixed(3));
    const bw = ctx.measureText(a.zh).width + 8;
    const bh = fontSize + 5;
    // 撞了别立刻丢：按备选位挪一圈（R2.2 同省名）
    let tx = s.x;
    let ty = s.y;
    let ok = false;
    for (const [dx, dy] of LABEL_NUDGE) {
      const cand: [number, number, number, number] = [s.x + dx - bw / 2, s.y + dy - bh / 2, bw, bh];
      if (cand[0] < 4 || cand[0] + bw > f.w - 4 || cand[1] < 2 || cand[1] + bh > f.h - 2) continue;
      if (placed.some((r) => boxesOverlap(cand, r))) continue;
      placed.push(cand);
      tx = s.x + dx;
      ty = s.y + dy;
      ok = true;
      break;
    }
    if (!ok) continue;

    // 白描边衬底（R2.3 C4）：压在省界/海岸上也读得清
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(a.zh, tx, ty);
    ctx.fillText(a.zh, tx, ty);
    ctx.restore();
    drawn++;
  }
  ctx.restore();
  return drawn;
}

/** 每 10° 一条，极淡 */
export function drawGraticule(ctx: CanvasRenderingContext2D, f: ViewFrame, step = 10) {
  ctx.save();
  ctx.strokeStyle = `rgba(${GRATICULE_RGB},0.10)`;
  ctx.lineWidth = 1 * lineUnit(f.w);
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

/** 注记被挤时的备选位（R2.2 B2）：先原位，再上下 14px、左右 16px 试一圈。
 *  不许把所有候选都占进 placed——只占最终命中的那个。 */
const LABEL_NUDGE: Array<[number, number]> = [
  [0, 0],
  [0, -16],
  [0, 16],
  [18, 0],
  [-18, 0],
  [14, -14],
  [-14, -14],
  [14, 14],
  [-14, 14],
];

/** 两个矩形是否相交（注记避让用）。标点名字与底图注记共用这一份判据，别另写。 */
export function boxesOverlap(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  return !(a[0] > b[0] + b[2] || a[0] + a[2] < b[0] || a[1] > b[1] + b[3] || a[1] + a[3] < b[1]);
}

export interface LabelOptions {
  /** 播放中把省名压暗：观众要看的是点，不是底图注记 */
  dim?: number;
  /** 已经占位的标记，省名不再压上去 */
  markers?: LabelMarker[];
  /** 分层混合度：0 = 完全分层（小盘省随缩放淡入），1 = 不分层（全量显示）。
   *  工具栏开关的渐强渐弱就靠它从 1 走到 0 再走回来。 */
  tierMix?: number;
  /** 共享占位表：一帧里「国名 → 中国省名 → 外国一级区名」依次占位，
   *  后来的避开先来的（三者各自调用，但占位是同一张表）。 */
  placed?: Array<[number, number, number, number]>;
  /** 缩放交接的整体不透明度 */
  alpha?: number;
  maxLabels?: number;
}

/** 国名注记条目 */
export interface CountryLabelItem {
  zh: string;
  lng: number;
  lat: number;
  /** 屏幕宽度（px）：大的先占位 */
  wpx: number;
  /** 小国兜底：没有轮廓可画时用「点 + 小一号名字」占位 */
  dot?: boolean;
}

/** 小盘省的淡入区间：到这个缩放已全显 */
const LABEL_FADE_IN = 5.2;
const LABEL_FADE_FULL = 5.9;

/** 分层：0 = 常显层（直辖市 + 港澳台 + 面积前列），1 = 随缩放淡入层 */
function labelTier(p: OutlineProvince): 0 | 1 {
  if (MUNICIPALITY.has(p.short)) return 0;
  if (p.weight >= 120) return 0;
  return 1;
}

/** 缩放决定的淡入系数（smoothstep，起收都不生硬） */
function zoomFadeIn(zoom: number): number {
  const t = clamp((zoom - LABEL_FADE_IN) / (LABEL_FADE_FULL - LABEL_FADE_IN), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 省名：常显层优先占位，小盘省随缩放淡入；放不下就跳过。
 *  分层的意义是全国图自动清爽（只留几个大盘省），放大后自然填满，
 *  不靠手工维护一张「哪个省该显示」的表。 */
export function drawProvinceLabels(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  provinces: OutlineProvince[],
  opts: LabelOptions = {}
) {
  if (!provinces.length) return 0;
  const pxPerDeg = (256 * Math.pow(2, f.zoom)) / 360;
  const dim = opts.dim ?? 1;
  const mix = clamp(opts.tierMix ?? 1, 0, 1);
  const fade = clamp(opts.alpha ?? 1, 0, 1);
  if (dim <= 0.004 || fade <= 0.004) return 0;
  const fadeIn = zoomFadeIn(f.zoom);

  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 先把标记占的位置标成禁区（占位表可与国名/外国名共享）
  const placed: Array<[number, number, number, number]> = opts.placed ?? [];
  for (const m of opts.markers ?? []) {
    const sp = f.project(m.gLng, m.gLat);
    if (sp.visible === false) continue; // 球模式背面标记不占位
    // R2.2：占位缩到「点的实际半径 + 2px」（原来 ×1.9 ≈ 25px 见方，46 个点
    // 铺在华东就能把常显省名从 7 个压到 3 个）
    const rr = markerRadius(m.weight ?? 1) + 2;
    placed.push([sp.x - rr, sp.y - rr, rr * 2, rr * 2]);
  }

  const sorted = provinces
    .filter((p) => !p.skipLabel && !MICRO_SKIP.has(p.short))
    .map((p) => ({ p, tier: labelTier(p) }))
    .sort((a, b) => a.tier - b.tier || b.p.weight - a.p.weight);

  let drawn = 0;
  for (const { p, tier } of sorted) {
    if (opts.maxLabels && drawn >= opts.maxLabels) break;
    // 分层时小盘省的透明度 = 缩放淡入系数；不分层时一律 1（老行为）
    const base = tier === 0 ? 1 : mix + (1 - mix) * fadeIn;
    const alpha = base * dim;
    // 太淡就先让位给常显层，等淡入到看得清再冒出来
    if (alpha * fade < 0.16) continue;
    // 屏幕上太小就不标，避免字挤成一团
    if (Math.sqrt(p.weight) * pxPerDeg < 18) continue;

    const s = f.project(p.anchor.lng, p.anchor.lat);
    if (s.visible === false) continue; // 球模式背面的省不标
    if (s.x < 24 || s.x > f.w - 24 || s.y < 20 || s.y > f.h - 20) continue;

    const size = tier === 0 && MUNICIPALITY.has(p.short) ? 13 : 12;
    ctx.font = `${size}px ${SERIF}`;
    ctx.fillStyle = labelText((0.8 * alpha).toFixed(3));
    const bw = ctx.measureText(p.short).width + 8;
    const bh = size + 5;
    // 撞了别立刻放弃：原位 → 上下 14px → 左右 16px，挪一圈再丢（R2.2 重点）
    let tx = s.x;
    let ty = s.y;
    let ok = false;
    for (const [dx, dy] of LABEL_NUDGE) {
      const cand: [number, number, number, number] = [s.x + dx - bw / 2, s.y + dy - bh / 2, bw, bh];
      if (cand[0] < 4 || cand[0] + bw > f.w - 4 || cand[1] < 2 || cand[1] + bh > f.h - 2) continue;
      if (placed.some((r) => boxesOverlap(cand, r))) continue;
      placed.push(cand);
      tx = s.x + dx;
      ty = s.y + dy;
      ok = true;
      break;
    }
    if (!ok) continue;

    // 白描边衬底（R2.3 C4）：压在省界/海岸上也读得清（聚合气泡组名早就这么干了）
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.lineJoin = "round";
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO_TEXT;
    ctx.strokeText(p.short, tx, ty);
    ctx.fillText(p.short, tx, ty);
    ctx.restore();
    drawn++;
  }
  ctx.restore();
  return drawn;
}

/** 比例尺，长度取 1/2/5 ×10ⁿ 公里 */
/** 比例尺的「整数公里 + 像素长」：画布导出与 DOM HUD 共用同一套算法 */
export function scaleBarMetrics(
  f: { w: number; h: number; zoom: number },
  centerLat: number
): { km: number; px: number } | null {
  const pxPerDeg = (256 * Math.pow(2, f.zoom)) / 360;
  const kmPerDeg = 111.32 * Math.cos((centerLat * Math.PI) / 180);
  const kmPerPx = kmPerDeg / pxPerDeg;
  if (!isFinite(kmPerPx) || kmPerPx <= 0) return null;

  const target = 110 * kmPerPx;
  const pow = Math.pow(10, Math.floor(Math.log10(target)));
  const n = target / pow;
  const nice = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  const km = nice * pow;
  const px = km / kmPerPx;
  if (px < 20 || px > f.w * 0.5) return null;
  return { km, px };
}

export function drawScaleBar(
  ctx: CanvasRenderingContext2D,
  f: ViewFrame,
  centerLat: number,
  alignRight = false
) {
  const m = scaleBarMetrics(f, centerLat);
  if (!m) return;
  const { km, px } = m;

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
