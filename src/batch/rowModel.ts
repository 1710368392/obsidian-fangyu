/**
 * 点表 / 路线表的只读行模型、筛选与排序（纯函数，无 obsidian 依赖）。
 *
 * 口径：
 *  - 行 = 索引里的一个标点 / 一条路线；`key` 用稳定 id（`p:` / `r:` 的同一套）。
 *  - 「类型」取笔记 frontmatter 的 `类型:` 原值（没有则显示「地点」）。
 *  - 「存在」优先用原文写法（多段 `；` 原样保留），没有原文时用规范段表兜底。
 */

import type { FangyuRoute, Place, PlaceStyle, RouteStopSlot } from "../index/placeIndex";
import {
  PLACE_EXIST_KEYS,
  PLACE_HIERARCHY_KEYS,
  PLACE_ICON_KEYS,
  PLACE_LAYER_KEYS,
  PLACE_PREVIEW_KEYS,
  PLACE_PREVIEW_TIER_KEYS,
  PLACE_WEIGHT_KEYS,
} from "../index/placeIndex";
import { formatSpansField, formatYearShort, isMultiLife, spansOf, type YearSpan } from "../core/geo/year";

export const PLACE_TYPE_KEYS = ["类型", "type"];
/** 标点别名只有一处定义（`placeIndex.ts`）：解析与写回共用，避免一边认、一边不认。 */
export { PLACE_EXIST_KEYS, PLACE_HIERARCHY_KEYS, PLACE_ICON_KEYS, PLACE_LAYER_KEYS, PLACE_PREVIEW_KEYS, PLACE_PREVIEW_TIER_KEYS, PLACE_WEIGHT_KEYS };
export const ROUTE_LAYER_KEYS = ["挂靠", "分组", "group", "图层", "layer", "category"];
export const ROUTE_STYLE_KEYS = ["风格", "style"];
export const ROUTE_BRUSH_KEYS = ["笔刷", "brush"];

export type Frontmatter = Record<string, any>;

export interface PlaceRow {
  kind: "place";
  key: string;
  path: string;
  title: string;
  name: string;
  type: string;
  layer: string;
  existsText: string;
  multi: boolean;
  hasYears: boolean;
  spans: YearSpan[];
  coordText: string;
  lat: number;
  lng: number;
  icon?: string;
  style?: PlaceStyle;
  routeRefs: number;
  showRefs: number;
  /** 原文定位：顶层坐标 / `地点:` 列表的第几项 */
  sourceKey: string;
  sourceField: "coord" | "list";
  sourceIndex: number;
}

export interface RouteRow {
  kind: "route";
  key: string;
  /** 索引里的稳定 path（册路线 = 册路径#id） */
  path: string;
  /** 真正要写的文件 */
  writePath: string;
  inBook: boolean;
  name: string;
  layer: string;
  stops: number;
  missing: number;
  coordStops: number;
  /** 原文有 `[[...]]` 却解析不到的站（引用失效） */
  brokenRefs: number;
  start: number | null;
  end: number | null;
  yearsText: string;
  style: string;
  brushId?: string;
  brushName: string;
}

export interface RowContext {
  frontmatter: (path: string) => Frontmatter | undefined;
  routeRefs: Map<string, number>;
  showRefs: Map<string, number>;
  brushName?: (id: string | undefined) => string;
}

function pick(obj: Frontmatter | undefined, keys: string[]): any {
  if (!obj) return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

function textOf(v: any): string {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}

function listItem(fm: Frontmatter | undefined, key: string, index: number): any {
  if (!fm) return undefined;
  const arr = fm[key];
  if (!Array.isArray(arr)) return undefined;
  return arr[index];
}

function existsTextOf(fm: Frontmatter | undefined, p: Place): string {
  if (p.source?.field === "coord") {
    const raw = textOf(pick(fm, PLACE_EXIST_KEYS)).trim();
    if (raw) return raw;
  } else if (p.source?.field === "list") {
    const item = listItem(fm, p.source.key, p.source.index);
    if (typeof item === "string") {
      const segs = item.split("|");
      return (segs[2] ?? "").trim();
    }
    if (item && typeof item === "object") {
      const raw = textOf(pick(item as Frontmatter, PLACE_EXIST_KEYS)).trim();
      if (raw) return raw;
    }
  }
  const spans = spansOf(p);
  const has = spans.some((s) => s.start != null);
  return has ? formatSpansField(spans) : "";
}

function coordTextOf(p: Place): string {
  if (p.world) {
    const px = p.px == null ? "?" : `${(p.px * 100).toFixed(1)}%`;
    const py = p.py == null ? "?" : `${(p.py * 100).toFixed(1)}%`;
    return `图 ${px}, ${py}`;
  }
  return `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;
}

export function buildPlaceRows(places: Place[], ctx: RowContext): PlaceRow[] {
  return places.map((p) => {
    const fm = ctx.frontmatter(p.path);
    const spans = spansOf(p);
    const rawType = textOf(pick(fm, PLACE_TYPE_KEYS)).trim();
    return {
      kind: "place",
      key: p.id,
      path: p.path,
      title: p.title,
      name: p.label || p.title,
      type: rawType || "地点",
      layer: p.layer,
      existsText: existsTextOf(fm, p),
      multi: isMultiLife(p) || spans.length > 1,
      hasYears: spans.some((s) => s.start != null),
      spans,
      coordText: coordTextOf(p),
      lat: p.lat,
      lng: p.lng,
      icon: p.icon,
      style: p.style,
      routeRefs: ctx.routeRefs.get(p.id) ?? 0,
      showRefs: ctx.showRefs.get(p.id) ?? 0,
      sourceKey: p.source?.key ?? "坐标",
      sourceField: p.source?.field ?? "coord",
      sourceIndex: p.source?.index ?? -1,
    };
  });
}

function brokenRefsOf(route: FangyuRoute): number {
  const slots: RouteStopSlot[] = route.stopSlots ?? [];
  return slots.filter((s) => s.kind === "missing" && /\[\[/.test(s.raw ?? "")).length;
}

export function buildRouteRows(routes: FangyuRoute[], ctx: RowContext): RouteRow[] {
  return routes.map((r) => {
    const start = r.start ?? null;
    const end = r.end ?? null;
    const years =
      start == null && end == null
        ? ""
        : `${start == null ? "?" : formatYearShort(start)}–${end == null ? "…" : formatYearShort(end)}`;
    const brushName = ctx.brushName ? ctx.brushName(r.brushId) : r.brushId || "";
    return {
      kind: "route",
      key: r.id,
      path: r.path,
      writePath: r.bookPath ?? r.legacyPath ?? r.path,
      inBook: !!r.bookPath,
      name: r.name,
      layer: r.layer ?? "",
      stops: r.stops.length,
      missing: r.missing,
      coordStops: r.stops.filter((s) => s.kind === "coord").length,
      brokenRefs: brokenRefsOf(r),
      start,
      end,
      yearsText: years,
      style: r.style,
      brushId: r.brushId,
      brushName,
    };
  });
}

// ── 筛选 ────────────────────────────────────────────────────────────────────

export type YearsFilter = "all" | "has" | "none";
export type PlaceIssue = "all" | "multi" | "noyears";
export type RouteIssue = "all" | "missing" | "broken" | "noyears";

export interface FilterState {
  layer: string;
  type: string;
  years: YearsFilter;
  query: string;
  issue: string;
}

export const EMPTY_FILTER: FilterState = { layer: "", type: "", years: "all", query: "", issue: "all" };

export function uniqueValues(rows: { layer: string }[] | { type: string }[], field: "layer" | "type"): string[] {
  const out = new Set<string>();
  for (const r of rows as any[]) if (r[field]) out.add(r[field]);
  return [...out].sort((a, b) => a.localeCompare(b, "zh-CN"));
}

function matchQuery(text: string, q: string): boolean {
  return !q || text.toLowerCase().includes(q);
}

export function filterPlaceRows(rows: PlaceRow[], f: FilterState): PlaceRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.layer && r.layer !== f.layer) return false;
    if (f.type && r.type !== f.type) return false;
    if (f.years === "has" && !r.hasYears) return false;
    if (f.years === "none" && r.hasYears) return false;
    if (f.issue === "multi" && !r.multi) return false;
    if (f.issue === "noyears" && r.hasYears) return false;
    if (!q) return true;
    return matchQuery(
      `${r.name} ${r.title} ${r.path} ${r.type} ${r.layer} ${r.existsText} ${r.coordText}`,
      q
    );
  });
}

export function filterRouteRows(rows: RouteRow[], f: FilterState): RouteRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((r) => {
    if (f.layer && r.layer !== f.layer) return false;
    if (f.years === "has" && (r.start == null && r.end == null)) return false;
    if (f.years === "none" && r.start != null) return false;
    if (f.issue === "missing" && r.missing <= 0) return false;
    if (f.issue === "broken" && r.brokenRefs <= 0) return false;
    if (f.issue === "noyears" && (r.start != null || r.end != null)) return false;
    if (!q) return true;
    return matchQuery(`${r.name} ${r.path} ${r.layer} ${r.yearsText} ${r.style} ${r.brushName}`, q);
  });
}

// ── 排序 ────────────────────────────────────────────────────────────────────

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}

function byText(a: string, b: string): number {
  return a.localeCompare(b, "zh-CN", { numeric: true });
}

function byPath(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function byNum(a: number | null, b: number | null): number {
  const av = a == null ? Number.POSITIVE_INFINITY : a;
  const bv = b == null ? Number.POSITIVE_INFINITY : b;
  return av - bv;
}

export function sortPlaceRows(rows: PlaceRow[], s: SortState): PlaceRow[] {
  const mul = s.dir === "desc" ? -1 : 1;
  const cmp = (a: PlaceRow, b: PlaceRow): number => {
    let r = 0;
    switch (s.key) {
      case "type":
        r = byText(a.type, b.type);
        break;
      case "layer":
        r = byText(a.layer, b.layer);
        break;
      case "exists":
        r = byNum(a.spans[0]?.start ?? null, b.spans[0]?.start ?? null);
        break;
      case "coord":
        r = byNum(a.lat, b.lat);
        break;
      case "years":
        r = Number(a.hasYears) - Number(b.hasYears);
        break;
      case "routeRefs":
        r = a.routeRefs - b.routeRefs;
        break;
      case "showRefs":
        r = a.showRefs - b.showRefs;
        break;
      default:
        r = byText(a.name, b.name);
    }
    if (r === 0) r = byPath(a.path, b.path) || a.sourceIndex - b.sourceIndex;
    return r * mul;
  };
  return rows.slice().sort(cmp);
}

export function sortRouteRows(rows: RouteRow[], s: SortState): RouteRow[] {
  const mul = s.dir === "desc" ? -1 : 1;
  const cmp = (a: RouteRow, b: RouteRow): number => {
    let r = 0;
    switch (s.key) {
      case "layer":
        r = byText(a.layer, b.layer);
        break;
      case "stops":
        r = a.stops - b.stops;
        break;
      case "years":
        r = byNum(a.start, b.start);
        break;
      case "style":
        r = byText(a.style, b.style);
        break;
      case "missing":
        r = a.missing - b.missing;
        break;
      case "coordStops":
        r = a.coordStops - b.coordStops;
        break;
      default:
        r = byText(a.name, b.name);
    }
    if (r === 0) r = byPath(a.path, b.path);
    return r * mul;
  };
  return rows.slice().sort(cmp);
}

/** 可见窗口的切片（虚拟滚动首屏/翻页都走这个纯函数，便于基准计时）。 */
export function windowSlice<T>(rows: T[], scrollTop: number, viewportH: number, rowH: number, overscan = 4): T[] {
  if (!rows.length || rowH <= 0 || viewportH <= 0) return [];
  const first = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewportH) / rowH) + overscan);
  return rows.slice(first, last);
}

// ── 多选 ──────────────────────────────────────────────────────────────────

export function toggleSelection(sel: Set<string>, key: string, on: boolean): Set<string> {
  if (on) sel.add(key);
  else sel.delete(key);
  return sel;
}

/** 全选「当前筛选结果」：只加这些 key，不清掉筛选外已选的行。 */
export function selectAllKeys(rows: { key: string }[], sel: Set<string>): Set<string> {
  for (const r of rows) sel.add(r.key);
  return sel;
}

export function allSelected(rows: { key: string }[], sel: Set<string>): boolean {
  return rows.length > 0 && rows.every((r) => sel.has(r.key));
}
