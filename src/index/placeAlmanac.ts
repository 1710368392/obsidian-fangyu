/** 地点沿革卡（只读）：把「存在分段 / 别称 / 出处」拼成一段可展示的摘要。
 *
 *  只读推导：不改笔记、不新增字段；出处由属性面板从 frontmatter 原样读来再交给这里。
 */
import type { Place } from "./placeIndex";
import { formatSpansDisplay, spansOf } from "../core/geo/year";

export interface PlaceAlmanac {
  /** 存在分段；没有年代 = 一直存在 */
  exists: string;
  /** 除显示名以外的称呼（顶层名称 / 文件名），去空去重 */
  aliases: string[];
  /** 出处原文（字符串或列表都已拼好）；没写 = 空串 */
  source: string;
}

/** 笔记标题常带 “02-长安” 这种编号；沿革卡里只留地名。 */
const cleanTitle = (s: unknown): string =>
  String(s ?? "")
    .replace(/^\s*\d+\s*[-–—·.、_]\s*/, "")
    .trim();

function textOf(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(textOf).filter(Boolean).join("、");
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return "";
}

export function placeAlmanac(
  p: Pick<Place, "label" | "name" | "title" | "spans" | "start" | "end" | "fuzzyStart" | "fuzzyEnd">,
  source?: unknown
): PlaceAlmanac {
  const spans = spansOf(p);
  const exists = spans.some((s) => s.start != null || s.end != null) ? formatSpansDisplay(spans) : "一直存在";
  const primary = (p.label || p.name || cleanTitle(p.title)).trim();
  const aliases: string[] = [];
  for (const cand of [p.name, cleanTitle(p.title)]) {
    const s = String(cand ?? "").trim();
    if (s && s !== primary && !aliases.includes(s)) aliases.push(s);
  }
  return { exists, aliases, source: textOf(source) };
}
