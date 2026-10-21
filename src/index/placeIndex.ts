import { App, TFile } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { worldXToLng, worldYToLat } from "../geo/mercator";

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

/** 解析存在区间：1406 / 1406.. / 2019..2024 / 1406-1420 / -221..1912 */
export function parseInterval(
  v: any,
  openEndBare = false
): { start: number | null; end: number | null } {
  if (v == null) return { start: null, end: null };
  if (typeof v === "number" && isFinite(v)) return { start: v, end: openEndBare ? null : v };

  const s = String(v).trim();
  if (/^-?\d{1,4}$/.test(s)) {
    // 「存在: 1406」按"自 1406 年起延续至今"理解；事件式的单年请写 1406..1406
    return { start: Number(s), end: openEndBare ? null : Number(s) };
  }

  let m = s.match(/^(-?\d{1,4})\s*(?:\.\.|~|～|至|—|–)\s*(-?\d{1,4})?\s*$/);
  if (m) return { start: Number(m[1]), end: m[2] ? Number(m[2]) : null };

  m = s.match(/^(-?\d{1,4})\s*[-]\s*(\d{1,4})$/);
  if (m) return { start: Number(m[1]), end: Number(m[2]) };

  // 「今」「至今」尾缀
  m = s.match(/^(-?\d{1,4})\s*(?:\.\.|~|至|—|–)?\s*(?:今|现在|present|now).*$/i);
  if (m) return { start: Number(m[1]), end: null };

  return { start: null, end: null };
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
  date?: string;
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
    }> = [];
    let skipped = 0;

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
  raws: Array<{ path: string; title: string; name: string; stops: any[] }>,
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
      });
    }
  });
  return out;
}
