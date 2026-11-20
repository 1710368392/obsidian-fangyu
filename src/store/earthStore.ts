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
import { wgs84ToGcj02 } from "../geo/gcj02";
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
}

/** 按 note === Place.path 逐点覆盖；没匹配上的点位原样保留，图数据多出来的点只报告不新建。 */
export function applyEarthPoints(places: Place[], points: EarthPoint[]): ApplyEarthResult {
  const byPath = new Map<string, EarthPoint>();
  for (const p of points) {
    if (p && typeof p.note === "string" && p.note) {
      byPath.set(p.note.replace(/\\/g, "/"), p);
    }
  }
  const used = new Set<string>();
  const out = places.map((pl) => {
    const key = (pl.path || "").replace(/\\/g, "/");
    const ep = byPath.get(key);
    if (!ep) return pl;
    used.add(key);
    const merged = { ...pl, ...earthPointPatch(ep) };
    // 名称覆盖后显示名跟着走；清空则回落文件名
    if (typeof merged.name === "string") merged.label = merged.name || pl.title;
    return merged;
  });
  return {
    places: out,
    matched: used.size,
    unmatched: [...byPath.keys()].filter((k) => !used.has(k)),
  };
}
