import { Place } from "../../index/placeIndex";
import { MIN_COUNTRY_LABEL_PX, zoomTier } from "../lod";
import { visibleAdmin1Countries } from "../admin1";
import { countryZh } from "../countryNames";
import { Outline } from "../outline";
import { SmallCountry } from "../smallCountries";
import { WorldAdmin1, WorldAdmin1Area, WorldOutline } from "../worldOutline";
import {
  CountryLabelItem,
  ViewFrame,
  drawCountryLabels as paintCountryLabels,
  drawForeignLabels as paintForeignLabels,
  drawGraticule as paintGraticule,
  drawProvinceLabels as paintLabels,
  drawScaleBar as paintScaleBar,
} from "../overlay";

/** 注记渲染的只读入口：注记只认「尺寸 + 投影」，球/平两套渲染共用同一份实现。 */
export interface LabelRenderCtx {
  readonly w: number;
  readonly h: number;
  readonly zoom: number;
  readonly centerLat: number;
  /** 球模式传相机经度，平面传地图中心经度（外国一级区可见性按它算） */
  readonly viewLng: number;
  readonly globeActive: boolean;
  readonly outline: Outline | null;
  readonly world: WorldOutline | null;
  readonly worldAdmin1: WorldAdmin1 | null;
  /** 110m 底图缺收的小国兜底；null = 未加载（不画点，不影响其余注记） */
  readonly smallCountries: SmallCountry[] | null;
  /** 播放中把注记压暗：player.playing ? 0.3 : 1 */
  readonly dim: number;
  readonly labelMix: number;
  readonly placed: Array<[number, number, number, number]>;
  readonly markers: Place[];
  /** 每帧由 drawCore 清零的计数对象，模块直接写回 */
  readonly labelInfo: { provinces: number; foreign: number };
  project(lng: number, lat: number): { x: number; y: number; visible?: boolean };
  centerOnScreen(lng: number, lat: number): boolean;
}

function frameOf(p: LabelRenderCtx): ViewFrame {
  return { w: p.w, h: p.h, zoom: p.zoom, project: p.project };
}

export function renderGraticule(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  paintGraticule(ctx, frameOf(p));
}

/** 省名：按面积从大到小放，放不下就跳过 */
export function renderProvinceLabels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  const o = p.outline;
  if (!o) return;
  p.labelInfo.provinces = paintLabels(ctx, frameOf(p), o.provinces, {
    dim: p.dim,
    markers: p.markers,
    tierMix: p.labelMix,
    placed: p.placed,
    alpha: zoomTier(p.zoom).admin1Label,
  });
}

/** 国名注记（③）：中国 + 够宽的在屏外国，锚在各自主集群中心 */
function countryLabelItems(p: LabelRenderCtx): CountryLabelItem[] {
  const out: CountryLabelItem[] = [];
  const seen = new Set<string>();
  const pxPerDeg = (256 * Math.pow(2, p.zoom)) / 360;
  const cosAt = (lat: number) => (p.globeActive ? Math.cos((lat * Math.PI) / 180) : 1);
  const b = p.outline?.boundsMain;
  if (b) {
    const midLat = (b.minLat + b.maxLat) / 2;
    const spanLng = b.maxLng - b.minLng;
    seen.add("中国");
    out.push({
      zh: "中国",
      lng: (b.minLng + b.maxLng) / 2,
      lat: midLat,
      wpx: spanLng * pxPerDeg * cosAt(midLat),
    });
  }
  const wd = p.world;
  if (wd) {
    for (const c of wd.countries) {
      const zh = countryZh(c.name);
      // 中国已经有 outline.boundsMain 那一份，world 里再来一份会叠出两个「中国」
      if (b && zh === "中国") continue;
      const midLat = (c.latMin + c.latMax) / 2;
      const wpx = c.halfSpanLng * 2 * pxPerDeg * cosAt(midLat);
      if (wpx < MIN_COUNTRY_LABEL_PX) continue;
      seen.add(zh);
      out.push({ zh, lng: c.centerLng, lat: midLat, wpx });
    }
  }
  // 小国兜底：110m 没有它们，10m 里的轮廓也永远过不了国名宽度门槛。
  // 已出现过的名字不重复（10m 数据里同一个国家也在 countries 里）。
  for (const c of p.smallCountries ?? []) {
    const zh = countryZh(c.n);
    if (seen.has(zh)) continue;
    seen.add(zh);
    out.push({ zh, lng: c.lng, lat: c.lat, wpx: c.w * pxPerDeg * cosAt(c.lat), dot: true });
  }
  return out;
}

export function renderCountryLabels(
  ctx: CanvasRenderingContext2D,
  p: LabelRenderCtx,
  only?: string
): void {
  const alpha = zoomTier(p.zoom).countryLabel;
  // 6.2 之后国名已完全退场：先在这里退出，别每帧白遍历两百多个国家
  if (alpha <= 0.004) return;
  const items = only
    ? countryLabelItems(p).filter((x) => x.zh === only)
    : countryLabelItems(p);
  if (!items.length) return;
  paintCountryLabels(ctx, frameOf(p), items, {
    dim: p.dim,
    markers: p.markers,
    placed: p.placed,
    minPx: MIN_COUNTRY_LABEL_PX,
    alpha,
  });
}

/** 外国一级区中文注记（F5）：聚焦某国时画全部；世界视图画够宽国家的（新增） */
export function renderForeignLabels(
  ctx: CanvasRenderingContext2D,
  p: LabelRenderCtx,
  areas: WorldAdmin1Area[]
): void {
  const alpha = zoomTier(p.zoom).admin1Label;
  p.labelInfo.foreign = paintForeignLabels(ctx, frameOf(p), areas, {
    dim: p.dim,
    markers: p.markers,
    placed: p.placed,
    // 交接初期只放行面积大的区：半透明的碎州名会变成一片灰噪点，
    // 等淡入完成（alpha=1）再回到聚焦态原本的 45px 门槛。
    minAreaPx: 45 + (1 - alpha) * 60,
    alpha,
  });
}

/** 世界视图的外国一级区名：只取「够宽且中心在屏」的国家，排在中国省名之后占位。
 *  **z≥5 才出现**——z4.6 时一屏有 130 个区名，整个画面变字墙；那一步只标国名。 */
export function renderWorldForeignLabels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  // 不设 zoom 闸门：能见度交给 minAreaPx（面积）+ 宽度门槛 + 碰撞让位，
  // 与中国省名同一套哲学——世界全景下小州自动被面积/宽度滤掉，
  // 大州（西澳大利亚、昆士兰这类）在大陆尺度就该有名字（2026-10-24 用户反馈
  // 「澳大利亚怎么这么空」：原来 zoom<5 一刀切，z4.6 整个大洋洲没有注记）
  if (!p.worldAdmin1) return;
  const alpha = zoomTier(p.zoom).admin1Label;
  if (alpha <= 0.004) return;
  const pxPerDeg = (256 * Math.pow(2, p.zoom)) / 360;
  const list = visibleAdmin1Countries(
    p.worldAdmin1,
    p.globeActive ? "globe" : "flat",
    {
      centerLng: p.viewLng,
      halfLng: p.globeActive ? 90 : p.w / 2 / pxPerDeg,
      zoom: p.zoom,
      pxPerDeg,
    }
  );
  const areas: WorldAdmin1Area[] = [];
  for (const c of list) {
    if (!p.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)) continue;
    for (const a of c.areas) areas.push(a);
  }
  if (areas.length) {
    p.labelInfo.foreign = paintForeignLabels(ctx, frameOf(p), areas, {
      dim: p.dim,
      markers: p.markers,
      placed: p.placed,
      // 同聚焦态：淡入初期只留大区，避免半透明碎名糊成一片
      minAreaPx: 70 + (1 - alpha) * 80,
      size: 11,
      alpha,
    });
  }
}

/** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */
export function renderScaleBar(
  ctx: CanvasRenderingContext2D,
  p: LabelRenderCtx,
  alignRight = false
): void {
  paintScaleBar(ctx, frameOf(p), p.centerLat, alignRight);
}
