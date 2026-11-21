/** 地点沿革卡（只读）：把「存在分段 / 别称 / 出处」拼成一段可展示的摘要。
 *
 *  只读推导：不改笔记、不新增字段；出处由属性面板从 frontmatter 原样读来再交给这里。
 */
import type { Place } from "./placeIndex";
import { formatSpansDisplay, spansOf } from "../core/geo/year";

export interface PlaceAlmanac {
  /** 存在分段；没有年代 = 一直存在 */
  exists: string;
  /** 笔记显式写的顶层 `名称:`，与显示名不同时才算别称 */
  aliases: string[];
  /** 出处原文（字符串或列表都已拼好）；没写 = 空串 */
  source: string;
}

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
  // 只认笔记里显式写的 `名称:`；文件名不算别称（`09-汉中` 去掉编号仍是它自己）。
  const primary = (p.label || p.name || p.title).trim();
  const name = String(p.name ?? "").trim();
  const aliases = name && name !== primary ? [name] : [];
  return { exists, aliases, source: textOf(source) };
}
