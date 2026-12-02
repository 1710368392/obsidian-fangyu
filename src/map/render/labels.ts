import { Place } from "../../index/placeIndex";
import { MIN_COUNTRY_LABEL_PX, zoomTier } from "../lod";
import { visibleAdmin1Countries } from "../admin1";
import { countryZh } from "../countryNames";
import { Outline } from "../outline";
import { AdminUnit } from "../remoteOutline";
import { SmallCountry } from "../smallCountries";
import { WorldAdmin1, WorldAdmin1Area, WorldAdmin1Country, WorldOutline } from "../worldOutline";
import { WorldAdmin2, foreignAdmin2VisibleAt } from "../worldAdmin2";
import {
  CountryLabelItem,
  LABEL_SANS,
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
  readonly worldAdmin2: ReadonlyMap<string, WorldAdmin2>;
  readonly foreignAdmin2Countries: readonly WorldAdmin1Country[];
  readonly foreignAdmin2BudgetOk: boolean;
  /** 110m 底图缺收的小国兜底；null = 未加载（不画点，不影响其余注记） */
  readonly smallCountries: SmallCountry[] | null;
  /** 中国地级市单元（离线包，已按面积降序）；null = 未加载 */
  readonly admin2Units: AdminUnit[] | null;
  /** 中国区县单元（离线包，已按面积降序扁平化）；null = 未加载 */
  readonly admin3Units: AdminUnit[] | null;
  /** 播放中把注记压暗：player.playing ? 0.3 : 1 */
  readonly dim: number;
  readonly labelMix: number;
  readonly placed: Array<[number, number, number, number]>;
  readonly markers: Place[];
  /** 每帧由 drawCore 清零的计数对象，模块直接写回 */
  readonly labelInfo: { provinces: number; cities: number; counties: number; foreign: number };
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
  const tier = zoomTier(p.zoom);
  p.labelInfo.provinces = paintLabels(ctx, frameOf(p), o.provinces, {
    dim: p.dim,
    markers: p.markers,
    tierMix: p.labelMix,
    placed: p.placed,
    alpha: tier.admin1Label * tier.chinaAdmin1,
    maxLabels: 24,
  });
}

/** 中国市名 / 区县名：复用一级区名的画法（面积优先 + 碰撞让位），
 *  只换数据源、字号和淡入区间。 */
function unitLabelItems(units: AdminUnit[]): Array<{ zh: string; anchor: { lng: number; lat: number }; weight: number }> {
  return units.map((u) => ({ zh: u.name, anchor: u.anchor, weight: u.weight }));
}

export function renderChinaAdmin2Labels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  const alpha = zoomTier(p.zoom).admin2Label;
  if (!p.admin2Units?.length || alpha <= 0.004) return;
  p.labelInfo.cities = paintForeignLabels(ctx, frameOf(p), unitLabelItems(p.admin2Units), {
    dim: p.dim,
    markers: p.markers,
    placed: p.placed,
    // 交接初期只放行面积大的市，避免半透明碎名糊成一片；市名本来就比省名多，
    // 门槛要比一级区名严得多（z7.2 实测 150 条 → 目标 15–30 条）
    minAreaPx: 100 + (1 - alpha) * 90,
    size: 11.5,
    family: LABEL_SANS,
    alpha,
    maxLabels: 18,
    sorted: true,
  });
}

export function renderChinaAdmin3Labels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  const alpha = zoomTier(p.zoom).admin3Label;
  if (!p.admin3Units?.length || alpha <= 0.004) return;
  p.labelInfo.counties = paintForeignLabels(ctx, frameOf(p), unitLabelItems(p.admin3Units), {
    dim: p.dim,
    markers: p.markers,
    placed: p.placed,
    minAreaPx: 40 + (1 - alpha) * 40,
    size: 10.5,
    family: LABEL_SANS,
    alpha,
    maxLabels: 28,
    sorted: true,
  });
}

/** 国名注记（③）：中国 + 够宽的在屏外国，锚在各自主集群中心 */
function countryLabelItems(p: LabelRenderCtx): CountryLabelItem[] {  const out: CountryLabelItem[] = [];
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
    maxLabels: 10,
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
    size: 11.5,
    alpha,
    maxLabels: 24,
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
      size: 11.5,
      alpha,
      maxLabels: 24,
    });
  }
}

/** 外国市名：市档在全球视图跟随可见国家显示，总量受同一预算限制。 */
export function renderWorldForeignAdmin2Labels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  const alpha = zoomTier(p.zoom).admin2Label;
  if (alpha <= 0.004 || !p.foreignAdmin2BudgetOk) return;
  const items: Array<{ zh: string; anchor: { lng: number; lat: number }; weight: number }> = [];
  for (const c of p.foreignAdmin2Countries) {
    const a2 = p.worldAdmin2.get(c.name);
    if (!a2 || !foreignAdmin2VisibleAt(a2.level, a2.units.length, p.zoom)) continue;
    for (const u of a2.units) {
      const b = u.box;
      items.push({
        zh: u.name,
        anchor: { lng: (b[0] + b[2]) / 2, lat: (b[1] + b[3]) / 2 },
        weight: Math.max(0.001, (b[2] - b[0]) * (b[3] - b[1])),
      });
    }
  }
  p.labelInfo.cities += paintForeignLabels(ctx, frameOf(p), items, {
    dim: p.dim,
    markers: p.markers,
    placed: p.placed,
    minAreaPx: 55 + (1 - alpha) * 45,
    size: 11,
    family: LABEL_SANS,
    alpha,
    maxLabels: 18,
  });
}

/* ───────────── 大洋 / 大洲：只有 12 条，直接内联，不建 JSON ─────────────
 *
 *  锚点取该区域视觉重心并避开主要陆地，免得压住国名。
 *  字号比国名大一档、颜色更淡——读起来像「区域标题」，不是普通注记。
 */
interface RegionLabel {
  zh: string;
  anchor: { lng: number; lat: number };
  weight: number;
}

const OCEAN_LABELS: RegionLabel[] = [
  { zh: "太平洋", anchor: { lng: -160, lat: 8 }, weight: 1 },
  { zh: "大西洋", anchor: { lng: -32, lat: 22 }, weight: 1 },
  { zh: "印度洋", anchor: { lng: 78, lat: -22 }, weight: 1 },
  { zh: "北冰洋", anchor: { lng: 0, lat: 84 }, weight: 1 },
  { zh: "南大洋", anchor: { lng: 20, lat: -60 }, weight: 1 },
];

const CONTINENT_LABELS: RegionLabel[] = [
  { zh: "亚洲", anchor: { lng: 92, lat: 46 }, weight: 1 },
  { zh: "欧洲", anchor: { lng: 16, lat: 53 }, weight: 1 },
  { zh: "非洲", anchor: { lng: 20, lat: 4 }, weight: 1 },
  { zh: "北美洲", anchor: { lng: -102, lat: 46 }, weight: 1 },
  { zh: "南美洲", anchor: { lng: -60, lat: -14 }, weight: 1 },
  { zh: "大洋洲", anchor: { lng: 134, lat: -25 }, weight: 1 },
  { zh: "南极洲", anchor: { lng: 0, lat: -80 }, weight: 1 },
];

/** 区域标题（大洋 / 大洲）：档位互斥，同一时刻只会有一层有 alpha。
 *
 *  这两个名字是「地图标题」性质，不是注记——所以字号更大、浓度更淡，
 *  并且在国名之前占位（不过 alpha 为 0 时 drawForeignLabels 会直接早退，不占位）。
 */
export function renderRegionLabels(ctx: CanvasRenderingContext2D, p: LabelRenderCtx): void {
  const tier = zoomTier(p.zoom);
  if (tier.oceanLabel > 0.004) {
    paintForeignLabels(ctx, frameOf(p), OCEAN_LABELS, {
      dim: p.dim,
      placed: p.placed,
      minAreaPx: 0,
      size: 17,
      tone: 0.48,
      alpha: tier.oceanLabel,
      sorted: true,
    });
  }
  if (tier.continentLabel > 0.004) {
    paintForeignLabels(ctx, frameOf(p), CONTINENT_LABELS, {
      dim: p.dim,
      placed: p.placed,
      minAreaPx: 0,
      size: 17,
      tone: 0.72,
      alpha: tier.continentLabel,
      sorted: true,
    });
  }
}

/** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */export function renderScaleBar(
  ctx: CanvasRenderingContext2D,
  p: LabelRenderCtx,
  alignRight = false
): void {
  paintScaleBar(ctx, frameOf(p), p.centerLat, alignRight);
}
