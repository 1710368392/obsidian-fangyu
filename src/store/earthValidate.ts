/** 图数据字段级校验（2026-11-14 立项 Ⅰ，见 docs/03-路线图 §3.1）
 *
 *  背景：`方舆/earth.yaml` 已是权威数据源，但读侧只有一个「整体回退」——用户手改错一个
 *  字符，插件静默退回笔记，不说是第几个点的哪个字段。这层把「能不能用」和「哪里不对」
 *  分开：结构性错误记 error（整份不可用、读侧回退），语义可疑记 warning（照用但提示）。
 *
 *  约定：
 *  ① 报给用户的序号是 **1 基**（第 3 个点 = index 3），数组下标是 0 基，别混；
 *  ② `error` 只给「会让点位错乱」的问题（缺 id、坐标不是数、跨度倒置、顶层格式不对）；
 *     读侧本来就会忽略的可疑值一律 `warning`（未知 crs、未知 shape、weight 非数）；
 *  ③ members 指向不存在的点记 warning —— 与「不静默丢」一致，不因为一个孤成员否掉整份图。
 */

import type { EarthDoc } from "./earthGuard";

export type EarthIssueLevel = "error" | "warning";

export interface EarthIssue {
  level: EarthIssueLevel;
  /** 字段路径：`points[3].at` / `groups[1].members` / `format` */
  path: string;
  message: string;
  /** 报给用户看的序号（1 基，点位与图层分别计） */
  index?: number;
}

export interface EarthValidateResult {
  errors: EarthIssue[];
  warnings: EarthIssue[];
  /** errors 在前、warnings 在后 */
  issues: EarthIssue[];
  ok: boolean;
}

const CRS = new Set(["wgs84", "gcj02", "none"]);
const SHAPES = new Set(["circle", "square", "diamond", "triangle"]);

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function finish(errors: EarthIssue[], warnings: EarthIssue[]): EarthValidateResult {
  return { errors, warnings, issues: [...errors, ...warnings], ok: errors.length === 0 };
}

/** 校验一份已解析的图数据对象；不抛错。 */
export function validateEarthDoc(input: unknown): EarthValidateResult {
  const errors: EarthIssue[] = [];
  const warnings: EarthIssue[] = [];
  const err = (path: string, message: string, index?: number) =>
    errors.push({ level: "error", path, message, index });
  const warn = (path: string, message: string, index?: number) =>
    warnings.push({ level: "warning", path, message, index });

  if (!isObj(input)) {
    err("$", "顶层不是对象，读不出图数据");
    return finish(errors, warnings);
  }
  const doc = input;

  if (doc.format !== "fangyu-map/1") err("format", `format 应为 fangyu-map/1，实际 ${String(doc.format)}`);
  if (doc.schema !== 1) err("schema", `schema 应为 1，实际 ${String(doc.schema)}`);

  const points = doc.points;
  if (!Array.isArray(points) || !points.length) {
    err("points", "points 必须是非空数组");
    return finish(errors, warnings);
  }

  const ids = new Set<string>();
  const notes = new Set<string>();

  points.forEach((raw, i) => {
    const at = `points[${i}]`;
    const n = i + 1;
    if (!isObj(raw)) {
      err(at, "点位不是对象", n);
      return;
    }
    const p = raw;

    if (typeof p.id !== "string" || !p.id) err(at + ".id", "id 缺失或不是字符串", n);
    else if (ids.has(p.id)) err(at + ".id", `id 重复：${p.id}`, n);
    else ids.add(p.id);

    if (typeof p.note !== "string" || !p.note) err(at + ".note", "note 缺失（应写笔记路径）", n);
    else if (notes.has(p.note)) warn(at + ".note", `note 重复：${p.note}（同一个点写了两条？）`, n);
    else notes.add(p.note);

    const a = p.at;
    if (!Array.isArray(a) || a.length !== 2 || !isNum(a[0]) || !isNum(a[1])) {
      err(at + ".at", "at 必须是 [经度, 纬度] 两个数字", n);
    } else {
      const lng = a[0] as number;
      const lat = a[1] as number;
      if (lng < -180 || lng > 180) err(at + ".at", `经度越界：${lng}`, n);
      if (lat < -90 || lat > 90) err(at + ".at", `纬度越界：${lat}`, n);
    }

    if (p.crs !== undefined && (typeof p.crs !== "string" || !CRS.has(p.crs))) {
      warn(at + ".crs", `未知坐标系 ${String(p.crs)}（读侧按 wgs84 处理）`, n);
    }

    const span = p.span;
    if (span !== undefined && span !== null) {
      const checkSeg = (seg: unknown[], path: string) => {
        const s = seg[0];
        const e = seg[1];
        const okS = s === null || isNum(s);
        const okE = e === null || isNum(e);
        if (!okS) err(path, "起点必须是数字或 null", n);
        if (!okE) err(path, "终点必须是数字或 null", n);
        if (okS && okE && isNum(s) && isNum(e) && s > e) err(path, `跨度倒置：${s} > ${e}`, n);
      };
      if (!Array.isArray(span)) err(at + ".span", "span 必须是 [起, 止] 或 [[起,止], ...]", n);
      else if (span.length === 2 && !Array.isArray(span[0])) checkSeg(span, at + ".span");
      else {
        span.forEach((seg, k) => {
          if (!Array.isArray(seg) || seg.length !== 2) err(`${at}.span[${k}]`, "多段里每段都要是 [起, 止]", n);
          else checkSeg(seg, `${at}.span[${k}]`);
        });
      }
    }

    for (const key of ["where", "group", "name"] as const) {
      const v = p[key];
      if (v !== undefined && v !== null && typeof v !== "string") {
        warn(`${at}.${key}`, `${key} 应为字符串或 null`, n);
      }
    }
    if (p.weight !== undefined && !isNum(p.weight)) warn(at + ".weight", "weight 应为数字", n);

    const look = p.look;
    if (look !== undefined && look !== null) {
      if (!isObj(look)) warn(at + ".look", "look 应为对象", n);
      else if (look.shape !== undefined && !SHAPES.has(String(look.shape))) {
        warn(at + ".look.shape", `未知形状 ${String(look.shape)}（读侧会丢弃）`, n);
      }
    }
  });

  const groups = doc.groups;
  if (groups !== undefined && groups !== null) {
    if (!Array.isArray(groups)) err("groups", "groups 应为数组");
    else {
      const gids = new Set<string>();
      groups.forEach((raw, j) => {
        const at = `groups[${j}]`;
        if (!isObj(raw)) {
          err(at, "图层不是对象", j + 1);
          return;
        }
        const g = raw;
        if (typeof g.id !== "string" || !g.id) err(at + ".id", "图层 id 缺失", j + 1);
        else if (gids.has(g.id)) err(at + ".id", `图层 id 重复：${g.id}`, j + 1);
        else gids.add(g.id);

        if (g.members !== undefined) {
          if (!Array.isArray(g.members)) warn(at + ".members", "members 应为数组", j + 1);
          else {
            const missing = (g.members as unknown[]).filter(
              (m) => typeof m === "string" && !ids.has(m)
            );
            if (missing.length) {
              warn(
                at + ".members",
                `${missing.length} 个成员指向不存在的点：${missing.slice(0, 3).join("、")}${
                  missing.length > 3 ? "…" : ""
                }`,
                j + 1
              );
            }
          }
        }
      });
    }
  }

  return finish(errors, warnings);
}

/** 给 UI 用的一句话摘要（只取最靠前的一条，别把整串糊到 Notice 里）。 */
export function summarizeEarthIssues(issues: EarthIssue[]): string {
  const first = issues[0];
  if (!first) return "";
  const where = first.index ? `第 ${first.index} 个点 ${first.path}` : first.path;
  return `${where}：${first.message}`;
}
