import { App, TFile } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { worldXToLng, worldYToLat } from "../geo/mercator";
import { EaseName } from "../anim/ease";
import type { AnimProps } from "../anim/track";
import { parseYearRange, parseYearToken } from "../geo/year";

export interface Place {
  /** 唯一 id：同一篇笔记可能有多个地点 */
  id: string;
  path: string;
  title: string;
  /** 多地点时，这条地点自己的名字 */
  label: string;
  /** WGS-84 真值 */
  lat: number;
  lng: number;
  /** 渲染用 GCJ-02 */
  gLat: number;
  gLng: number;
  layer: string;
  hierarchy: string;
  /** 原始坐标的坐标系：wgs84（默认）或 gcj02（直接抄自高德/腾讯地图） */
  crs: string;
  /** 存在区间（年，可为负=公元前；null 表示未填） */
  start: number | null;
  end: number | null;
  tags: string[];
  mtime: number;
  /** 图片世界：为空表示真实地理 */
  world?: string;
  /** 图片世界内的归一化位置（0..1，相对底图） */
  px?: number;
  py?: number;
  /** 图标名（frontmatter 覆盖），空则按图层推导 */
  icon?: string;
  /** 重要度：手动 权重 > 内链数 + 体量 */
  weight: number;
  /** 记下坐标来自哪个字段，便于拖拽后精确回写 */
  source: { key: string; field: "coord" | "list"; index: number };
  /** 动画 L2：单条覆盖（动效:） */
  fx?: PlaceFx;
  /** 动画 L3：显式关键帧（关键帧:）。写了就完全接管 */
  keys?: PlaceKeyframe[];
}

const COORD_KEYS = ["坐标", "经纬度", "coordinates", "coordinate", "location", "geo"];
const WORLD_KEYS = ["世界", "world"];
const POS_KEYS = ["位置", "position", "pos"];
const PLACES_KEYS = ["地点", "多处", "places", "locations", "sites"];
const LAYER_KEYS = ["图层", "类别", "layer", "category"];
const HIERARCHY_KEYS = ["层级", "归属", "hierarchy", "region"];
const EXIST_KEYS = ["存在", "存续", "existed", "period", "年代"];
const FALLBACK_LAYER = "未分类";

function pick(fm: Record<string, any>, keys: string[]): any {
  for (const k of keys) {
    const v = fm[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

/** 同时返回命中的键名，回写时要用 */
function pickWithKey(fm: Record<string, any>, keys: string[]): { key: string; value: any } | null {
  for (const k of keys) {
    const v = fm[k];
    if (v !== undefined && v !== null && v !== "") return { key: k, value: v };
  }
  return null;
}

/** 容错解析坐标：字符串 / 数组 / 对象，中英文逗号均可；自动纠正 lng,lat 顺序 */
export function parseCoord(v: any): [number, number] | null {
  let a: number | null = null;
  let b: number | null = null;

  if (v == null) return null;

  if (Array.isArray(v) && v.length >= 2) {
    a = Number(v[0]);
    b = Number(v[1]);
  } else if (typeof v === "object") {
    const lat = Number((v as any).lat ?? (v as any).latitude);
    const lng = Number((v as any).lng ?? (v as any).lon ?? (v as any).longitude);
    if (isFinite(lat) && isFinite(lng)) return normalize(lat, lng);
    return null;
  } else {
    const s = String(v).replace(/[，、;；]/g, ",").trim();
    const m = s.match(/(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }

  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  return normalize(a, b);
}

function normalize(a: number, b: number): [number, number] | null {
  // 常规：第一个是纬度
  if (Math.abs(a) <= 90 && Math.abs(b) <= 180) return [a, b];
  // 反了：第一个是经度
  if (Math.abs(a) <= 180 && Math.abs(b) <= 90) return [b, a];
  return null;
}

/** 解析存在区间：1406 / 1406.. / 2019..2024 / 1406-1420 / -221..1912 / 1937-08..1937-11 */
export function parseInterval(
  v: any,
  openEndBare = false
): { start: number | null; end: number | null } {
  return parseYearRange(v, openEndBare);
}

/** 解析「62%, 37%」这类图片世界坐标，返回 0..1 归一化值 */
export function parsePercentPair(v: any): [number, number] | null {
  if (v == null) return null;
  let a: number | null = null;
  let b: number | null = null;
  if (Array.isArray(v) && v.length >= 2) {
    a = Number(String(v[0]).replace("%", ""));
    b = Number(String(v[1]).replace("%", ""));
  } else if (typeof v === "object") {
    a = Number(String((v as any).x).replace("%", ""));
    b = Number(String((v as any).y).replace("%", ""));
  } else {
    const m = String(v).match(/(-?\d+(?:\.\d+)?)\s*%?\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*%?/);
    if (!m) return null;
    a = Number(m[1]);
    b = Number(m[2]);
  }
  if (a == null || b == null || !isFinite(a) || !isFinite(b)) return null;
  // 允许 0-100 或 0-1 两种写法
  const nx = a > 1 ? a / 100 : a;
  const ny = b > 1 ? b / 100 : b;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return [nx, ny];
}

export interface RouteStop {
  name: string;
  /** 原始日期写法（展示用） */
  date?: string;
  /** 解析后的世界年（月份会落到月初） */
  year?: number | null;
  note?: string;
  lat: number;
  lng: number;
  gLat: number;
  gLng: number;
  placeId?: string;
}

export type RouteDash = "solid" | "dashed" | "dotted" | "dashdot" | "longdash" | "sparse";
export type RouteArrow = "end" | "start" | "both" | "none";

export interface FangyuRoute {
  path: string;
  title: string;
  name: string;
  color: string;
  stops: RouteStop[];
  /** 有几站没解析到 */
  missing: number;
  /** 风格预设：行军 / 航行 / 关系 / 影响 */
  style: string;
  /** 曲度 0–1，0 是直线 */
  curve: number;
  dash: RouteDash;
  arrow: RouteArrow;
  /** 流动速度倍数，0 = 不动 */
  flow: number;
  /** 线宽 */
  width: number;
  /** 存在区间（年）：有了它，路线才跟着播放头生长 */
  start: number | null;
  end: number | null;
}

export interface PlaceEntry {
  name?: string;
  coord: [number, number];
  layer?: string;
  hierarchy?: string;
  interval: { start: number | null; end: number | null };
}

/** 解析「地点」列表：支持 "名称 | 30.1, 111.2"、对象 {名称, 坐标, 图层} */
export function parsePlaceList(v: any): PlaceEntry[] {
  if (!Array.isArray(v)) return [];
  const out: PlaceEntry[] = [];

  for (const raw of v) {
    if (raw == null) continue;

    if (typeof raw === "string") {
      const s = raw.trim();
      let name = "";
      let coordRaw = s;
      let interval: { start: number | null; end: number | null } = { start: null, end: null };
      let hierarchy = "";
      if (s.includes("|")) {
        const parts = s.split("|").map((x) => x.trim());
        name = parts[0];
        coordRaw = parts[1] || "";
        // 第三段可选：存在区间；第四段可选：层级
        if (parts[2]) interval = parseInterval(parts[2], true);
        if (parts[3]) hierarchy = parts[3];
      } else {
        const m = s.match(/^(.*?)[\s：:]+(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
        if (m) {
          name = m[1].trim();
          coordRaw = `${m[2]},${m[3]}`;
        }
      }
      const c = parseCoord(coordRaw);
      if (c) out.push({ name, coord: c, interval, hierarchy: hierarchy || undefined });
      continue;
    }

    if (typeof raw === "object") {
      const c = parseCoord(raw.坐标 ?? raw.coord ?? raw.location ?? raw.coordinates);
      if (!c) continue;
      const layer = raw.图层 ?? raw.layer;
      out.push({
        name: toStr(raw.名称 ?? raw.name),
        coord: c,
        layer: layer ? toStr(layer) : undefined,
        hierarchy: raw.层级 ? toStr(raw.层级) : undefined,
        interval: parseInterval(raw.存在 ?? raw.existed, true),
      });
    }
  }
  return out;
}

function toStr(v: any): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(toStr).join("/");
  return String(v).trim();
}

export interface IndexStats {
  total: number;
  layers: { name: string; count: number }[];
  skipped: number;
  lastBuildMs: number;
}

// ---------- 动画：L2 单条覆盖 / L3 显式关键帧 / 场景级节奏 ----------

/** L2：写在笔记 frontmatter 的 `动效:` 下，只改这一条 */
export interface PlaceFx {
  /** 原语：appear / vanish / pulse / flash */
  prim?: string;
  /** 毫秒 */
  dur?: number;
  /** 毫秒 */
  delay?: number;
  ease?: string;
  /** 光环峰值倍率（pulse / flash） */
  aura?: number;
  /** pulse 次数 */
  times?: number;
  /** pulse 单周期毫秒 */
  period?: number;
  /** 浮现位移 px */
  lift?: number;
  /** 缩放：appear 当起始缩放，vanish 当终止缩放 */
  scale?: number;
  /** 同批错峰毫秒 */
  stagger?: number;
}

/** L3：写了 `关键帧:` 就完全接管，不再自动生成。
 *  只覆盖样式属性；位置/行进属于 motion 轨道，不放在这里。 */
export interface PlaceKeyframe {
  /** 世界年，可小数（184.6 ≈ 184 年 7 月） */
  t: number;
  ease?: string;
  props: Partial<Omit<AnimProps, "trail">>;
}

/** 场景级节奏：分段速度 + 停顿。只认一篇「场景主控」笔记，避免顺序不确定。 */
export interface TempoData {
  /** 基础速度：年/秒 */
  rate: number;
  segments: { from: number; to: number; rate: number }[];
  holds: { year: number; seconds: number }[];
}

/** 场景级镜头：某一年看向哪里、缩放多少。 */
export interface CameraKey {
  t: number;
  lng: number;
  lat: number;
  zoom: number;
  ease?: EaseName;
}

const FX_KEYS = ["动效", "动画", "fx", "anim", "animation"];
const KEYFRAME_KEYS = ["关键帧", "keyframes", "frames"];
const TEMPO_KEYS = ["节奏", "tempo", "pacing"];
const CAMERA_KEYS = ["镜头", "camera", "cameras", "运镜"];
const SCENE_TYPE_KEYS = ["类型", "type", "kind"];

const FX_FIELD: Record<string, string> = {
  原语: "prim",
  prim: "prim",
  primitive: "prim",
  时长: "dur",
  dur: "dur",
  duration: "dur",
  毫秒: "dur",
  延迟: "delay",
  delay: "delay",
  缓动: "ease",
  ease: "ease",
  easing: "ease",
  光环: "aura",
  aura: "aura",
  次数: "times",
  times: "times",
  周期: "period",
  period: "period",
  浮现: "lift",
  lift: "lift",
  缩放: "scale",
  scale: "scale",
  错峰: "stagger",
  stagger: "stagger",
};

const KF_FIELD: Record<string, keyof Omit<AnimProps, "trail">> = {
  透明度: "opacity",
  opacity: "opacity",
  透明: "opacity",
  缩放: "scale",
  scale: "scale",
  光环: "aura",
  aura: "aura",
  光环透明度: "auraAlpha",
  光环透明: "auraAlpha",
  auraalpha: "auraAlpha",
  浮现: "lift",
  lift: "lift",
  饱和: "saturate",
  饱和度: "saturate",
  saturate: "saturate",
};

const normKey = (k: string) => String(k).trim().toLowerCase().replace(/[\s_-]/g, "");

function numOr(v: any): number | undefined {
  const n = Number(v);
  return isFinite(n) ? n : undefined;
}

export function parseFx(v: any): PlaceFx | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const out: PlaceFx = {};
  for (const [k, val] of Object.entries(v as Record<string, any>)) {
    const key = FX_FIELD[normKey(k)];
    if (!key) continue;
    if (key === "prim" || key === "ease") {
      const s = toStr(val);
      if (s) (out as any)[key] = s;
    } else {
      const n = numOr(val);
      if (n !== undefined) (out as any)[key] = n;
    }
  }
  return Object.keys(out).length ? out : undefined;
}

export function parseKeyframes(v: any): PlaceKeyframe[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: PlaceKeyframe[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t: number | undefined;
    let ease: string | undefined;
    const props: Partial<Omit<AnimProps, "trail">> = {};
    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "年" || nk === "year" || nk === "t" || nk === "at" || nk === "时间") {
        t = parseYearToken(String(val)) ?? numOr(val);
        continue;
      }
      if (nk === "缓动" || nk === "ease" || nk === "easing") {
        ease = toStr(val) || undefined;
        continue;
      }
      const pk = KF_FIELD[nk];
      if (!pk) continue;
      const n = numOr(val);
      if (n !== undefined) (props as any)[pk] = n;
    }
    if (t === undefined) continue;
    out.push({ t, ease, props });
  }
  return out.length ? out : undefined;
}

export function parseTempo(v: any): TempoData | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const data: TempoData = { rate: 6, segments: [], holds: [] };
  let any = false;
  const asYear = (x: any): number | undefined => (typeof x === "number" ? x : parseYearToken(String(x)) ?? numOr(x));

  for (const [k, val] of Object.entries(v as Record<string, any>)) {
    const nk = normKey(k);

    if (nk === "基础速度" || nk === "速度" || nk === "rate" || nk === "base") {
      const n = numOr(val);
      if (n !== undefined && n > 0) {
        data.rate = n;
        any = true;
      }
      continue;
    }

    if (nk === "分段" || nk === "segments" || nk === "段") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let from: number | undefined;
        let to: number | undefined;
        let rate: number | undefined;
        for (const [sk, sv] of Object.entries(raw as Record<string, any>)) {
          const snk = normKey(sk);
          if (snk === "起" || snk === "始" || snk === "from" || snk === "start") from = asYear(sv);
          else if (snk === "止" || snk === "终" || snk === "至" || snk === "to" || snk === "end") to = asYear(sv);
          else if (snk === "速度" || snk === "rate" || snk === "倍") rate = numOr(sv);
        }
        if (from !== undefined && to !== undefined && rate && rate > 0 && to > from) {
          data.segments.push({ from, to, rate });
          any = true;
        }
      }
      continue;
    }

    if (nk === "停顿" || nk === "停留" || nk === "停" || nk === "holds" || nk === "pause") {
      if (!Array.isArray(val)) continue;
      for (const raw of val) {
        if (!raw || typeof raw !== "object") continue;
        let year: number | undefined;
        let sec: number | undefined;
        for (const [sk, sv] of Object.entries(raw as Record<string, any>)) {
          const snk = normKey(sk);
          if (snk === "年" || snk === "year" || snk === "at") year = asYear(sv);
          else if (snk === "秒" || snk === "seconds" || snk === "sec" || snk === "时长") sec = numOr(sv);
        }
        if (year !== undefined && sec !== undefined && sec > 0) {
          data.holds.push({ year, seconds: sec });
          any = true;
        }
      }
    }
  }
  return any ? data : undefined;
}

/** 解析镜头：年 / 中心 / 层级 / 缩放 / 缓动。
 *  层级会在 places 建好后解析成包围盒中心；这里只保留原始意图。 */
export interface RawCameraKey {
  t: number;
  lng?: number;
  lat?: number;
  hierarchy?: string;
  zoom?: number;
  ease?: EaseName;
}

export interface RawCamera {
  keys: RawCameraKey[];
  source: string;
  mtime: number;
}

export function parseCamera(v: any): RawCameraKey[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: RawCameraKey[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    let t: number | undefined;
    let lng: number | undefined;
    let lat: number | undefined;
    let hierarchy: string | undefined;
    let zoom: number | undefined;
    let ease: EaseName | undefined;

    for (const [k, val] of Object.entries(raw as Record<string, any>)) {
      const nk = normKey(k);
      if (nk === "年" || nk === "year" || nk === "t" || nk === "at" || nk === "时间") {
        t = parseYearToken(String(val)) ?? numOr(val);
      } else if (nk === "中心" || nk === "center" || nk === "坐标" || nk === "coord") {
        const c = parseCoord(val);
        if (c) {
          lat = c[0];
          lng = c[1];
        }
      } else if (nk === "层级" || nk === "hierarchy" || nk === "区域" || nk === "region") {
        hierarchy = toStr(val) || undefined;
      } else if (nk === "缩放" || nk === "zoom") {
        zoom = numOr(val);
      } else if (nk === "缓动" || nk === "ease" || nk === "easing") {
        const e = toStr(val);
        if (e) ease = e as EaseName;
      }
    }

    if (t === undefined) continue;
    if (lng === undefined && !hierarchy) continue;
    out.push({ t, lng, lat, hierarchy, zoom, ease });
  }
  out.sort((a, b) => a.t - b.t);
  return out.length ? out : undefined;
}

const ROUTE_COLORS = ["#8c6d4f", "#5b7d8c", "#7d6b8c", "#6d8c6b", "#8c5b5b"];

export interface RoutePreset {
  curve: number;
  dash: RouteDash;
  arrow: RouteArrow;
  flow: number;
  width: number;
  /** 中文说明，用于设置面板与文档 */
  desc: string;
}

/**
 * 风格预设。四组：行进 / 交通 / 人文 / 关系。
 * 曲度越大越像大圆弧；flow 是虚线流动速度倍数。
 */
export const ROUTE_PRESETS: Record<string, RoutePreset> = {
  // —— 行进 ——
  行军: { curve: 0.18, dash: "solid", arrow: "end", flow: 0, width: 1.6, desc: "陆路推进，实线带终点箭头" },
  急行: { curve: 0.1, dash: "dashed", arrow: "end", flow: 1.6, width: 1.8, desc: "长途奔袭，虚线快流" },
  进攻: { curve: 0.06, dash: "solid", arrow: "end", flow: 0, width: 2.3, desc: "正面进攻，粗直" },
  撤退: { curve: 0.22, dash: "dashed", arrow: "start", flow: 0, width: 1.6, desc: "箭头指向起点，表示撤出" },
  合围: { curve: 0.35, dash: "solid", arrow: "both", flow: 0, width: 1.7, desc: "包抄合围，双向箭头" },
  对峙: { curve: 0.05, dash: "solid", arrow: "both", flow: 0, width: 1.3, desc: "两军对垒，短而直" },
  补给: { curve: 0.2, dash: "dashed", arrow: "end", flow: 0.8, width: 1.2, desc: "后勤线，细虚线慢流" },

  // —— 交通 ——
  驿道: { curve: 0.12, dash: "dashdot", arrow: "end", flow: 1.2, width: 1.4, desc: "传信驿路，点划线" },
  铁路: { curve: 0.08, dash: "longdash", arrow: "none", flow: 0.6, width: 1.6, desc: "铁道，长虚线无箭头" },
  航线: { curve: 0.72, dash: "dotted", arrow: "end", flow: 1.8, width: 1.4, desc: "空中航线，大弧点线" },
  水路: { curve: 0.28, dash: "solid", arrow: "none", flow: 0, width: 2, desc: "河道运河，粗实线无箭头" },
  商路: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.4, desc: "双向贸易，点线" },

  // —— 人文 ——
  迁徙: { curve: 0.55, dash: "dashed", arrow: "end", flow: 0.6, width: 2.2, desc: "人口迁移，粗弧线慢流" },
  朝圣: { curve: 0.32, dash: "sparse", arrow: "end", flow: 0.4, width: 1.5, desc: "朝圣路，稀疏长点" },
  巡幸: { curve: 0.26, dash: "dashed", arrow: "both", flow: 0, width: 1.5, desc: "往返巡游" },
  传承: { curve: 0.4, dash: "dashed", arrow: "end", flow: 0, width: 1.4, desc: "文化传播，弧线虚线" },

  // —— 关系 ——
  关系: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.3, desc: "两地关联，点线双向" },
  影响: { curve: 0.42, dash: "dashed", arrow: "none", flow: 0, width: 1.2, desc: "影响所及，无箭头" },
};
const ROUTE_NAME_KEYS = ["路线", "route"];
const STOPS_KEYS = ["途经", "stops", "路线点", "站点"];

export class PlaceIndex {
  places: Place[] = [];
  routes: FangyuRoute[] = [];
  /** 场景主控笔记的 `节奏:`；null = 没写，用默认匀速 */
  tempo: TempoData | null = null;
  tempoSource = "";
  /** 场景主控笔记自己的 `存在:`：全局播放时当默认入点/出点，让一场戏能自动停 */
  sceneRange: { start: number; end: number } | null = null;
  sceneSource = "";
  /** 场景主控笔记的 `镜头:`，已解析成世界坐标 */
  camera: CameraKey[] = [];
  cameraSource = "";
  /** 当前展示的世界（空字符串 = 真实地理） */
  activeWorld = "";
  stats: IndexStats = { total: 0, layers: [], skipped: 0, lastBuildMs: 0 };
  private timer: number | null = null;

  constructor(private app: App) {}

  async rebuild(): Promise<IndexStats> {
    const t0 = performance.now();
    const files = this.app.vault.getMarkdownFiles();
    const out: Place[] = [];

    // 反向链接数：一次遍历所有文件的内链
    const backlinks = new Map<string, number>();
    for (const f of files) {
      const c = this.app.metadataCache.getFileCache(f);
      for (const l of c?.links || []) {
        const dest = this.app.metadataCache.getFirstLinkpathDest(l.link, f.path);
        if (dest) backlinks.set(dest.path, (backlinks.get(dest.path) || 0) + 1);
      }
    }
    let curWeight = 1;
    let curIcon = "";
    const rawRoutes: Array<{
      path: string;
      title: string;
      name: string;
      stops: any[];
      style?: string;
      curve?: number;
      dash?: string;
      arrow?: string;
      flow?: number;
      width?: number;
      color?: string;
      start?: number | null;
      end?: number | null;
    }> = [];
    let skipped = 0;
    const tempoCandidates: Array<{ tempo: TempoData; source: string; mtime: number; scene: boolean }> = [];
    const cameraCandidates: Array<{ keys: RawCameraKey[]; source: string; mtime: number; scene: boolean }> = [];
    const sceneCandidates: Array<{ start: number; end: number; source: string; mtime: number }> = [];

    for (const file of files) {
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter;
      if (!fm) continue;

      const tags: string[] = Array.isArray(fm.tags)
        ? fm.tags.map((t: any) => String(t))
        : fm.tag
        ? [String(fm.tag)]
        : Array.isArray(cache?.tags)
        ? cache.tags.map((t) => t.tag.replace(/^#/, ""))
        : [];

      // 坐标系：默认 WGS-84；若用户直接抄的是高德/腾讯上的坐标，本身已是 GCJ-02，不能再转
      const crsRaw = String(pick(fm, ["坐标系", "crs", "coord_system"]) || "wgs84").toLowerCase();
      const isGcj = /gcj|火星|高德|腾讯|amap|tencent/.test(crsRaw);
      const baseLayer = toStr(pick(fm, LAYER_KEYS)) || deriveLayer(tags) || FALLBACK_LAYER;
      const baseIv = parseInterval(pick(fm, EXIST_KEYS), true);
      const baseHierarchy = toStr(pick(fm, HIERARCHY_KEYS));

      // 节奏 / 镜头：只认「场景主控」笔记（类型: 场景）。
      // 没有场景笔记时，取最近修改的带该字段的笔记——不再跨文件合并，导出才能复现。
      const typeStr = toStr(pick(fm, SCENE_TYPE_KEYS));
      const isScene = /场景|scene/i.test(typeStr);
      if (isScene && baseIv.start != null) {
        sceneCandidates.push({
          start: baseIv.start,
          end: baseIv.end ?? baseIv.start,
          source: file.path,
          mtime: file.stat.mtime,
        });
      }
      const tp = parseTempo(pick(fm, TEMPO_KEYS));
      if (tp) tempoCandidates.push({ tempo: tp, source: file.path, mtime: file.stat.mtime, scene: isScene });
      const cam = parseCamera(pick(fm, CAMERA_KEYS));
      if (cam) cameraCandidates.push({ keys: cam, source: file.path, mtime: file.stat.mtime, scene: isScene });

      const fx = parseFx(pick(fm, FX_KEYS));
      const kfs = parseKeyframes(pick(fm, KEYFRAME_KEYS));

      const manual = Number(pick(fm, ["权重", "weight"]));
      if (isFinite(manual) && manual > 0) {
        curWeight = manual;
      } else {
        const inl = backlinks.get(file.path) || 0;
        const kb = file.stat.size / 1024;
        curWeight = 1 + Math.log10(1 + inl) * 1.1 + Math.log10(1 + kb / 2) * 0.55;
      }
      curIcon = toStr(pick(fm, ["图标", "icon"]));

      // 路线笔记：一条路线 = 一篇笔记
      const routeName = toStr(pick(fm, ROUTE_NAME_KEYS));
      const rawStops = pick(fm, STOPS_KEYS);
      if (routeName && Array.isArray(rawStops)) {
        const num = (v: any) => {
          const n = Number(v);
          return isFinite(n) ? n : undefined;
        };
        const flowNum = (v: any): number | undefined => {
          if (v === true || /^(是|true|yes|开)$/i.test(String(v))) return 1;
          if (v === false || /^(否|false|no|关)$/i.test(String(v))) return 0;
          const n = Number(v);
          return isFinite(n) ? n : undefined;
        };
        rawRoutes.push({
          path: file.path,
          title: file.basename,
          name: routeName,
          stops: rawStops,
          style: toStr(pick(fm, ["风格", "style"])) || undefined,
          curve: num(pick(fm, ["曲度", "curve"])),
          dash: toStr(pick(fm, ["线型", "dash"])) || undefined,
          arrow: toStr(pick(fm, ["箭头", "arrow"])) || undefined,
          flow: flowNum(pick(fm, ["流动", "flow"])),
          width: num(pick(fm, ["线宽", "width"])),
          color: toStr(pick(fm, ["路线颜色", "颜色", "color"])) || undefined,
          start: baseIv.start,
          end: baseIv.end,
        });
      }

      const push = (
        coord: [number, number],
        label: string,
        layer?: string,
        iv?: { start: number | null; end: number | null },
        src?: { key: string; field: "coord" | "list"; index: number },
        hierarchy?: string
      ) => {
        const [lat, lng] = coord;
        const [gLng, gLat] = isGcj ? [lng, lat] : wgs84ToGcj02(lng, lat);
        out.push({
          id: `${file.path}#${out.length}`,
          path: file.path,
          title: file.basename,
          label: label || file.basename,
          lat,
          lng,
          gLat,
          gLng,
          layer: layer || baseLayer,
          hierarchy: hierarchy || baseHierarchy,
          crs: isGcj ? "gcj02" : "wgs84",
          start: iv ? iv.start : baseIv.start,
          end: iv ? iv.end : baseIv.end,
          tags,
          mtime: file.stat.mtime,
          weight: curWeight,
          icon: curIcon || undefined,
          fx,
          keys: kfs,
          source: src || { key: "坐标", field: "coord", index: -1 },
        });
      };

      let any = false;

      // 图片世界：世界 + 位置
      const worldName = toStr(pick(fm, WORLD_KEYS));
      if (worldName) {
        const pos = parsePercentPair(pick(fm, POS_KEYS));
        if (pos) {
          const [px, py] = pos;
          // 用 z=0 的世界平面当图片世界坐标系，渲染层直接复用
          out.push({
            id: `${file.path}#w`,
            path: file.path,
            title: file.basename,
            label: file.basename,
            lat: worldYToLat(py * 256, 0),
            lng: worldXToLng(px * 256, 0),
            gLat: worldYToLat(py * 256, 0),
            gLng: worldXToLng(px * 256, 0),
            layer: baseLayer,
            hierarchy: baseHierarchy,
            crs: "wgs84",
            start: baseIv.start,
            end: baseIv.end,
            tags,
            mtime: file.stat.mtime,
            world: worldName,
            px,
            py,
            weight: curWeight,
            icon: curIcon || undefined,
            fx,
            keys: kfs,
            source: { key: "位置", field: "coord", index: -1 },
          });
          any = true;
        } else skipped++;
      }

      // 单一坐标
      const coordHit = pickWithKey(fm, COORD_KEYS);
      if (coordHit) {
        const coord = parseCoord(coordHit.value);
        if (coord) {
          push(coord, "", undefined, undefined, { key: coordHit.key, field: "coord", index: -1 });
          any = true;
        } else skipped++;
      }

      // 多地点列表
      const listHit = pickWithKey(fm, PLACES_KEYS);
      if (listHit) {
        parsePlaceList(listHit.value).forEach((item, i) => {
          push(item.coord, item.name || "", item.layer, item.interval, {
            key: listHit.key,
            field: "list",
            index: i,
          }, item.hierarchy);
          any = true;
        });
      }

      if (!any) continue;
    }

    out.sort((a, b) => b.mtime - a.mtime);
    this.places = out;
    this.routes = resolveRoutes(rawRoutes, out);

    const best = <T extends { mtime: number; scene: boolean; source: string }>(arr: T[]): T | null =>
      arr
        .slice()
        .sort((a, b) => Number(b.scene) - Number(a.scene) || b.mtime - a.mtime || a.source.localeCompare(b.source))[0] ?? null;
    const tempoBest = best(tempoCandidates);
    this.tempo = tempoBest?.tempo ?? null;
    this.tempoSource = tempoBest?.source ?? "";
    const cameraBest = best(cameraCandidates);
    this.camera = resolveCamera(cameraBest?.keys ?? [], out);
    this.cameraSource = cameraBest?.source ?? "";
    const sceneBest =
      sceneCandidates.slice().sort((a, b) => b.mtime - a.mtime || a.source.localeCompare(b.source))[0] ?? null;
    this.sceneRange = sceneBest ? { start: sceneBest.start, end: sceneBest.end } : null;
    this.sceneSource = sceneBest?.source ?? "";

    const counts = new Map<string, number>();
    for (const p of out) counts.set(p.layer, (counts.get(p.layer) || 0) + 1);

    this.stats = {
      total: out.length,
      layers: Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
      skipped,
      lastBuildMs: Math.round(performance.now() - t0),
    };
    return this.stats;
  }

  /** 笔记改动后延迟重建，避免频繁扫描 */
  scheduleRebuild(onDone?: () => void, delay = 600) {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      this.timer = null;
      await this.rebuild();
      onDone?.();
    }, delay);
  }

  visible(hidden: Set<string>): Place[] {
    const w = this.activeWorld;
    return this.places.filter((p) => (p.world || "") === w && !hidden.has(p.layer));
  }

  /** 图片世界的拖拽写回 */
  updateLocalWorld(p: Place, px: number, py: number) {
    p.px = px;
    p.py = py;
    p.lat = p.gLat = worldYToLat(py * 256, 0);
    p.lng = p.gLng = worldXToLng(px * 256, 0);
  }

  /** 拖拽写库后同步内存，避免等重建导致的跳回 */
  updateLocal(p: Place, lat: number, lng: number) {
    p.lat = lat;
    p.lng = lng;
    const [gLng, gLat] = p.crs === "gcj02" ? [lng, lat] : wgs84ToGcj02(lng, lat);
    p.gLng = gLng;
    p.gLat = gLat;
  }

  find(path: string): Place | undefined {
    return this.places.find((p) => p.path === path);
  }
}

/** 没填图层时，用标签猜一个（P0 的轻量规则） */
function deriveLayer(tags: string[]): string | null {
  const known = ["官方建筑", "文化场馆", "宝藏餐馆", "个人足迹", "历史事件"];
  for (const t of tags) {
    const hit = known.find((k) => t === k || t.includes(k));
    if (hit) return hit;
  }
  return null;
}

function parseStop(raw: any): { name: string; date?: string; note?: string } | null {
  if (typeof raw === "string") {
    const parts = raw.split("|").map((x) => x.trim());
    if (!parts[0]) return null;
    return { name: parts[0], date: parts[1] || undefined, note: parts[2] || undefined };
  }
  if (raw && typeof raw === "object") {
    const name = toStr(raw.名称 ?? raw.name ?? raw.地点);
    if (!name) return null;
    return {
      name,
      date: toStr(raw.日期 ?? raw.date) || undefined,
      note: toStr(raw.备注 ?? raw.note) || undefined,
    };
  }
  return null;
}

/** 把「途经」里的名字解析到已有地点上 */
function resolveRoutes(
  raws: Array<{
    path: string;
    title: string;
    name: string;
    stops: any[];
    start?: number | null;
    end?: number | null;
  }>,
  places: Place[]
): FangyuRoute[] {
  const byName = new Map<string, Place>();
  for (const p of places) {
    if (p.label && !byName.has(p.label)) byName.set(p.label, p);
    if (!byName.has(p.title)) byName.set(p.title, p);
    const base = (p.path.replace(/\.md$/, "").split("/").pop() || "").trim();
    if (base && !byName.has(base)) byName.set(base, p);
    // 「01-北京大学」也要能用「北京大学」引用
    const bare = base.replace(/^\d+[-_.、\s]*/, "").trim();
    if (bare && !byName.has(bare)) byName.set(bare, p);
  }

  const out: FangyuRoute[] = [];
  raws.forEach((r, i) => {
    const stops: RouteStop[] = [];
    let missing = 0;
    for (const raw of r.stops) {
      const st = parseStop(raw);
      if (!st) {
        missing++;
        continue;
      }
      const bare = st.name.replace(/[（(].*?[)）]/g, "").trim();
      let hit = byName.get(st.name) || byName.get(bare);
      if (!hit) {
        // 兜底：站名是某个地点名的一部分（「秭归」→「秭归北坨隧道」），取最短的那个
        let best: Place | null = null;
        let bestLen = Infinity;
        for (const p of places) {
          for (const cand of [p.label, p.title]) {
            if (cand && cand.length > st.name.length && cand.includes(st.name) && cand.length < bestLen) {
              best = p;
              bestLen = cand.length;
            }
          }
        }
        hit = best || undefined;
      }
      if (!hit) {
        missing++;
        continue;
      }
      stops.push({
        name: st.name,
        date: st.date,
        year: st.date ? parseYearToken(st.date, false) : null,
        note: st.note,
        lat: hit.lat,
        lng: hit.lng,
        gLat: hit.gLat,
        gLng: hit.gLng,
        placeId: hit.id,
      });
    }
    if (stops.length >= 2) {
      const style = toStr((r as any).style) || "行军";
      const preset = ROUTE_PRESETS[style] || ROUTE_PRESETS["行军"];
      // 路线时间：笔记自己的「存在」优先；否则用首末站日期。
      // 只写了一站日期时，按站数补一个跨度，避免路线瞬间走完。
      const years = stops.map((s) => s.year).filter((y): y is number => y != null && isFinite(y));
      const derivedStart = years.length ? Math.min(...years) : null;
      const derivedEnd = years.length ? Math.max(...years) : null;
      let start = r.start ?? derivedStart;
      let end = r.end ?? derivedEnd;
      if (start != null && (end == null || end <= start)) end = start + Math.max(1, stops.length - 1);
      out.push({
        path: r.path,
        title: r.title,
        name: r.name,
        color: toStr((r as any).color) || ROUTE_COLORS[i % ROUTE_COLORS.length],
        stops,
        missing,
        style,
        curve: (r as any).curve ?? preset.curve,
        dash: ((r as any).dash as RouteDash) || preset.dash,
        arrow: ((r as any).arrow as RouteArrow) || preset.arrow,
        flow: (r as any).flow ?? preset.flow,
        width: (r as any).width ?? preset.width,
        start,
        end,
      });
    }
  });
  return out;
}

/** 把镜头的「层级」解析成该层级下所有地点的包围盒中心。 */
function resolveCamera(raw: RawCameraKey[], places: Place[]): CameraKey[] {
  const out: CameraKey[] = [];
  for (const k of raw) {
    let lng = k.lng;
    let lat = k.lat;
    let zoom = k.zoom;

    if ((lng == null || lat == null) && k.hierarchy) {
      const hits = places.filter((p) => {
        const h = p.hierarchy || "";
        return h === k.hierarchy || h.startsWith(`${k.hierarchy}/`);
      });
      if (!hits.length) continue;
      let minLng = Infinity;
      let maxLng = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const p of hits) {
        minLng = Math.min(minLng, p.lng);
        maxLng = Math.max(maxLng, p.lng);
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
      }
      lng = (minLng + maxLng) / 2;
      lat = (minLat + maxLat) / 2;
      if (zoom == null) {
        const span = Math.max(maxLng - minLng, (maxLat - minLat) * 1.4, 0.02);
        zoom = Math.max(3, Math.min(12, Math.log2(320 / span)));
      }
    }

    if (lng == null || lat == null) continue;
    out.push({ t: k.t, lng, lat, zoom: zoom ?? 6, ease: k.ease });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
