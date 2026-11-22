/** 图数据只读接线（P0-1 第 6 步第一批，2026-11-11）
 *
 *  做什么：把 `<库根>/方舆/earth.yaml` 的 points[] 覆盖到 PlaceIndex 解析出来的点位上。
 *  不做什么：不写文件、不改笔记、不碰路线/演出/故事——这些仍从笔记索引读。
 *
 *  三条硬约束：
 *  ① **默认关闭**（settings.useEarthData），关掉时代码路径与改动前完全一致；
 *  ② 文件缺失 / 解析失败 / 字段非法 → 一律回退笔记解析结果，绝不抛错；
 *  ③ 数据层一律 **WGS-84**（`at: [lng, lat]`），渲染用的 GCJ-02 在这里现算。
 *     11-11 修过一次：迁移脚本原来误把 `gLng/gLat`（GCJ-02）写进 at 却标 crs: wgs84。
 *
 *  写侧（earthGuard.ts）尚未接线，本批只读；新旧并存几天做对照后再切写入。
 */

import { load as yamlLoad } from "js-yaml";
import { validateEarthDoc, type EarthIssue } from "./earthValidate";
import { gcj02ToWgs84, wgs84ToGcj02 } from "../geo/gcj02";
import { parseExistSpans } from "../core/geo/year";
import type { Place, PlaceStyle } from "../index/placeIndex";

export const EARTH_PATH = "方舆/earth.yaml";

export interface EarthLook {
  color?: string;
  shape?: string;
  size?: number;
  stroke?: boolean;
  icon?: string;
  opacity?: number;
  labelSize?: number;
}

export interface EarthPoint {
  id: string;
  note: string;
  /** 点的显示名；null / 缺省 = 未命名，显示回落文件名 */
  name?: string | null;
  /** [经度, 纬度]，WGS-84 */
  at: [number, number];
  crs?: string;
  /** 单段 `[起始年, 结束年]`，或多段 `[[a,b],[c,d]]`；null = 无年代。
   *  多段与笔记 `存在: 45..190；220..534` 是同一件事（23 号 §四 预留的形状）。 */
  span?: [number | null, number | null] | Array<[number | null, number | null]> | null;
  where?: string | null;
  group?: string | null;
  weight?: number;
  look?: EarthLook | null;
  [key: string]: unknown;
}

export interface EarthDoc {
  points: EarthPoint[];
  groups?: unknown[];
  shows?: unknown[];
  [key: string]: unknown;
}

/** 解析图数据文本；任何异常都返回 null，让调用方完整回退旧路径。 */
/** 解析 + 字段级校验：有 error 时 doc=null（读侧整体回退），只有 warning 时 doc 照常返回。 */
export function inspectEarthText(text: string): { doc: EarthDoc | null; issues: EarthIssue[] } {
  let raw: unknown;
  try {
    raw = yamlLoad(text);
  } catch (e) {
    return {
      doc: null,
      issues: [
        {
          level: "error",
          path: "$",
          message: `YAML 解析失败：${e instanceof Error ? e.message : String(e)}`,
        },
      ],
    };
  }
  const result = validateEarthDoc(raw);
  if (!result.ok) return { doc: null, issues: result.issues };
  return { doc: raw as EarthDoc, issues: result.warnings };
}

export function parseEarthDoc(text: string): EarthDoc | null {
  return inspectEarthText(text).doc;
}

const SHAPES = new Set<PlaceStyle["shape"]>(["circle", "square", "diamond", "triangle"]);

/** 一条图数据点位 → Place 补丁。只放有效字段，绝不把 undefined 盖到原值上。 */
export function earthPointPatch(p: EarthPoint): Partial<Place> {
  const patch: Partial<Place> = {};

  if (
    Array.isArray(p.at) &&
    p.at.length === 2 &&
    p.at.every((n) => typeof n === "number" && Number.isFinite(n))
  ) {
    const [lng, lat] = p.at;
    const [gLng, gLat] = wgs84ToGcj02(lng, lat);
    patch.lng = lng;
    patch.lat = lat;
    patch.gLng = gLng;
    patch.gLat = gLat;
  }

  const span = p.span;
  if (Array.isArray(span) && span.length === 2 && !Array.isArray(span[0])) {
    // 单段：[起始年, 结束年]（端点可以是 null，表示开区间）
    const [s, e] = span as [number | null, number | null];
    patch.start = s;
    patch.end = e;
    patch.spans = [{ start: s, end: e }];
  } else if (Array.isArray(span) && Array.isArray(span[0])) {
    // 多段：[[a,b],[c,d]] —— 包络取首段起点 / 末段终点，与笔记口径一致
    const raw = span as Array<[number | null, number | null]>;
    const segs = raw
      .filter((x) => Array.isArray(x) && x.length === 2)
      .map((x) => ({ start: x[0] ?? null, end: x[1] ?? null }));
    if (segs.length) {
      patch.spans = segs;
      patch.start = segs[0].start;
      patch.end = segs[segs.length - 1].end;
    }
  } else if (span === null) {
    patch.start = null;
    patch.end = null;
    patch.spans = [];
  }

  if (typeof p.name === "string") patch.name = p.name;
  else if (p.name === null) patch.name = "";

  if (typeof p.where === "string") patch.hierarchy = p.where;
  else if (p.where === null) patch.hierarchy = "";
  if (typeof p.group === "string") patch.layer = p.group;
  else if (p.group === null) patch.layer = "";
  if (typeof p.weight === "number" && Number.isFinite(p.weight)) patch.weight = p.weight;

  const look = p.look;
  if (look && typeof look === "object") {
    const style: PlaceStyle = {};
    if (typeof look.color === "string") style.color = look.color;
    if (typeof look.shape === "string" && SHAPES.has(look.shape as PlaceStyle["shape"])) {
      style.shape = look.shape as PlaceStyle["shape"];
    }
    if (typeof look.size === "number" && Number.isFinite(look.size)) style.size = look.size;
    if (typeof look.stroke === "boolean") style.stroke = look.stroke;
    if (typeof look.opacity === "number" && Number.isFinite(look.opacity)) style.opacity = look.opacity;
    if (typeof look.labelSize === "number" && Number.isFinite(look.labelSize)) style.labelSize = look.labelSize;
    if (typeof look.icon === "string") {
      style.icon = look.icon;
      patch.icon = look.icon;
    }
    if (Object.keys(style).length) patch.style = style;
  }

  return patch;
}

export interface ApplyEarthResult {
  places: Place[];
  /** 成功匹配并覆盖的点位数 */
  matched: number;
  /** 图数据里有、但笔记索引里找不到的路径（只报告，不新增点） */
  unmatched: string[];
  /** 一篇笔记有多个点：图数据一个 note 只能放一个点，这些点继续走笔记解析 */
  multiPointNotes: string[];
}

/** 按 note === Place.path 逐点覆盖；没匹配上的点位原样保留，图数据多出来的点只报告不新建。
 *  一篇笔记多个点时**不覆盖**（earth 的 note 是唯一键），并记入 multiPointNotes。
 */
export function applyEarthPoints(places: Place[], points: EarthPoint[]): ApplyEarthResult {
  const byPath = new Map<string, EarthPoint>();
  for (const p of points) {
    if (p && typeof p.note === "string" && p.note) {
      byPath.set(p.note.replace(/\\/g, "/"), p);
    }
  }
  const count = new Map<string, number>();
  for (const pl of places) {
    if (pl.world) continue; // 图片世界的百分比坐标不属于地球图数据
    const k = (pl.path || "").replace(/\\/g, "/");
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const multiPointNotes = [...count.entries()].filter(([, n]) => n > 1).map(([k]) => k);
  const multi = new Set(multiPointNotes);

  const used = new Set<string>();
  const out = places.map((pl) => {
    if (pl.world) return pl;
    const key = (pl.path || "").replace(/\\/g, "/");
    const ep = byPath.get(key);
    if (!ep) return pl;
    used.add(key);
    if (multi.has(key)) return pl;
    const merged = { ...pl, ...earthPointPatch(ep) };
    // 名称覆盖后显示名跟着走；清空则回落文件名
    if (typeof merged.name === "string") merged.label = merged.name || pl.title;
    return merged;
  });
  return {
    places: out,
    matched: used.size,
    unmatched: [...byPath.keys()].filter((k) => !used.has(k)),
    multiPointNotes,
  };
}

/** 与迁移脚本 tools/migrate-earth.mjs 同一个短码算法：同一篇笔记永远得到同一个 id。 */
export function earthIdForNote(path: string): string {
  let h = 0x811c9dc5;
  const s = path.replace(/\\/g, "/");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "p" + h.toString(36).padStart(7, "0").slice(-6);
}

/** 生成不与现有 id 冲突的新点 id；撞了就追加 -2 / -3。 */
export function nextEarthId(path: string, existing: Iterable<string>): string {
  const used = new Set(existing);
  const base = earthIdForNote(path);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) {
    const id = `${base}-${i}`;
    if (!used.has(id)) return id;
  }
}

/** `存在:` 段表 → earth 的 span 形态（单段 [a,b]，多段 [[a,b],...]）。 */
export function earthSpanOfPlace(p: Place): EarthPoint["span"] {
  const spans = p.spans?.length ? p.spans : p.start == null && p.end == null ? [] : [{ start: p.start, end: p.end }];
  if (!spans.length) return null;
  if (spans.length === 1) return [spans[0].start, spans[0].end];
  return spans.map((s) => [s.start, s.end] as [number | null, number | null]);
}

/** 一个已解析的 Place → 图数据点位；只写有效字段，不把 undefined 落盘。 */
export function earthPointFromPlace(p: Place, existingIds: Iterable<string> = []): EarthPoint {
  const look: EarthLook = {};
  if (p.style) {
    for (const key of ["color", "shape", "size", "stroke", "icon", "opacity", "labelSize"] as const) {
      const v = p.style[key];
      if (v !== undefined) (look as Record<string, unknown>)[key] = v;
    }
  }
  if (p.icon && !look.icon) look.icon = p.icon;
  const point: EarthPoint = {
    id: nextEarthId(p.path, existingIds),
    note: p.path,
    at: [p.lng, p.lat],
    crs: p.crs || "wgs84",
    span: earthSpanOfPlace(p),
    where: p.hierarchy || null,
    group: p.layer || null,
    look: Object.keys(look).length ? look : null,
  };
  if (p.name) point.name = p.name;
  if (p.manualWeight != null) point.weight = p.manualWeight;
  return point;
}

/** 新建标点：地图给的是 GCJ-02 显示坐标，图数据层统一存 WGS-84。 */
export function earthPointForNewPlace(o: {
  path: string;
  lat: number;
  lng: number;
  layer?: string;
  hierarchy?: string;
  exists?: string;
  icon?: string;
  name?: string;
  existingIds?: Iterable<string>;
}): EarthPoint {
  const [lng, lat] = gcj02ToWgs84(o.lng, o.lat);
  return earthPointForNote({ ...o, lng, lat, crs: "wgs84" });
}

/** 按“已经是 WGS-84”的坐标建点；批量坐标化（地名库）走这里。 */
export function earthPointForNote(o: {
  path: string;
  lng: number;
  lat: number;
  crs?: string;
  layer?: string;
  hierarchy?: string;
  exists?: string;
  icon?: string;
  name?: string;
  existingIds?: Iterable<string>;
}): EarthPoint {
  const parsed = o.exists ? parseExistSpans(o.exists, false) : null;
  const span: EarthPoint["span"] = parsed?.spans?.length
    ? parsed.spans.length === 1
      ? [parsed.spans[0].start, parsed.spans[0].end]
      : parsed.spans.map((s) => [s.start, s.end] as [number | null, number | null])
    : null;
  const point: EarthPoint = {
    id: nextEarthId(o.path, o.existingIds ?? []),
    note: o.path,
    at: [o.lng, o.lat],
    crs: o.crs || "wgs84",
    span,
    where: o.hierarchy || null,
    group: o.layer || null,
    look: o.icon ? { icon: o.icon } : null,
  };
  if (o.name) point.name = o.name;
  return point;
}
