/** 事件册：把「哪一年发生了什么」记下来，但不画成路线。
 *
 *  与路线册的分工：路线是**有路径**的（一串站、一条线）；事件只有一个时刻
 *  （或一个区间）加一句说明——「208-07 赤壁之战」这种，硬套成两站路线既难看
 *  也会污染路线工作室。
 *
 *  一篇 `类型: 事件册` 的笔记，frontmatter 的 `事件:` 是条目数组，
 *  每项可以是字符串 `名称 | 年 | 位置 | 说明`，也可以是对象
 *  （键名中英双认）。年份写法与 `存在:` 同一套：`208-07` / `前 221` / `184..189`。
 *
 *  一条线已通到底：索引 → 时间轴「事件」组 → 地图菱形标记 → 填表式编辑器。
 *  还没做的是事件标记的点击命中与选中态、事件图例，以及事件 ↔ 路线/交战互引。
 */

import { parseYaml, stringifyYaml } from "obsidian";
import { parseYearRange, formatYearShort } from "../geo/year";

export const EVENT_BOOK_TYPE = "事件册";

const FRONTMATTER_RE = /^---(\r?\n)([\s\S]*?)\r?\n---(?:\r?\n)?/;

export interface EventBookDoc {
  data: Record<string, any>;
  /** 原始条目（未消毒），写回时保留用户自己写的形状 */
  entries: any[];
  body: string;
  eol: "\n" | "\r\n";
}

/** 读一本事件册：只认 frontmatter 的 `事件:` 数组，正文原样留着。 */
export function readEventBook(content: string): EventBookDoc | null {
  const m = FRONTMATTER_RE.exec(content);
  if (!m) return null;
  let data: Record<string, any>;
  try {
    data = parseYaml(m[2]) ?? {};
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const entries = Array.isArray(data["事件"]) ? data["事件"] : [];
  return { data, entries, body: content.slice(m[0].length), eol: m[1] === "\r\n" ? "\r\n" : "\n" };
}

export function writeEventBook(doc: EventBookDoc): string {
  doc.data["类型"] = doc.data["类型"] ?? EVENT_BOOK_TYPE;
  doc.data["事件"] = doc.entries;
  let yaml: string;
  try {
    yaml = stringifyYaml(doc.data).replace(/\n+$/, "");
  } catch {
    return "";
  }
  return `---${doc.eol}${yaml.replace(/\n/g, doc.eol)}${doc.eol}---${doc.eol}${doc.body ?? ""}`;
}

export interface SceneEvent {
  /** 稳定 id：`册路径#序号`，条目自己写了 id 就用它的 */
  id: string;
  /** 来源笔记 */
  path: string;
  name: string;
  /** 世界年（小数 = 月份精度） */
  year: number;
  /** 区间终点；单年事件为 null */
  end: number | null;
  /** 年份那一段的**原文**（`208-07..208-11`）。
   *  终点按「整月底」存（`208-11` → 208+11/12），从浮点数反推会多算一个月，
   *  编辑器不带着原文回写就会每存一次漂一个月。 */
  yearText?: string;
  /** 位置原文（地名或层级），第一刀只用于展示 */
  where?: string;
  /** 说明 */
  note?: string;
}

export function isEventBookFrontmatter(fm: Record<string, any> | undefined | null): boolean {
  if (!fm) return false;
  const type = String(fm["类型"] ?? fm["type"] ?? "").trim();
  return type === EVENT_BOOK_TYPE || type.toLowerCase() === "eventbook";
}

const pick = (o: Record<string, any>, keys: string[]): any => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};

/** 一条 `事件:` → SceneEvent；缺名称或年份读不出来就返回 null（不猜） */
export function parseEventEntry(raw: unknown, bookPath: string, index: number): SceneEvent | null {
  let name = "";
  let yearRaw: any;
  let where: string | undefined;
  let note: string | undefined;
  let id: string | undefined;

  if (typeof raw === "string") {
    // 名称 | 年 | 位置 | 说明（后两段可省）
    const parts = raw.split("|").map((s) => s.trim());
    name = parts[0] ?? "";
    yearRaw = parts[1];
    where = parts[2] || undefined;
    note = parts[3] || undefined;
  } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const o = raw as Record<string, any>;
    name = String(pick(o, ["名称", "事件", "name"]) ?? "").trim();
    yearRaw = pick(o, ["年", "存在", "年份", "year", "when"]);
    const w = pick(o, ["位置", "地点", "where"]);
    const n = pick(o, ["说明", "注", "note"]);
    where = w == null ? undefined : String(w);
    note = n == null ? undefined : String(n);
    id = pick(o, ["id", "ID", "标识"]) ? String(pick(o, ["id", "ID", "标识"])) : undefined;
  }
  if (!name) return null;
  const span = parseYearRange(yearRaw);
  if (span.start == null) return null;
  return {
    id: id || `${bookPath}#e${index + 1}`,
    path: bookPath,
    name,
    year: span.start,
    end: span.end != null && span.end > span.start ? span.end : null,
    yearText: yearRaw == null ? undefined : String(yearRaw).trim(),
    where,
    note,
  };
}

/** 整本事件册；废条目直接跳过，不占序号后面的坑 */
export function parseEventBookEntries(v: unknown, bookPath: string): SceneEvent[] {
  if (!Array.isArray(v)) return [];
  const out: SceneEvent[] = [];
  v.forEach((raw, i) => {
    const e = parseEventEntry(raw, bookPath, i);
    if (e) out.push(e);
  });
  return out;
}

export function emptyEventBook(): string {
  return `---\n类型: ${EVENT_BOOK_TYPE}\n事件:\n  - 官渡之战 | 200-10 | 官渡\n---\n\n# 事件册\n\n> 每项写成 \`名称 | 年 | 位置 | 说明\`，年份支持 \`208-07\`、\`前 221\`、\`184..189\`。\n`;
}

/** 一条事件 → 存储文本 `名称 | 年 | 位置 | 说明`（空的尾段省掉）。
 *  年份优先用 `yearText`（解析时留下的原文）：终点浮点是「整月底」，
 *  反推会多算一个月——不带原文回写，每存一次区间就往后漂一格。
 *  没有原文时（新加的事件）才走 formatYearShort。 */
export function formatEventEntry(
  e: Pick<SceneEvent, "name" | "year" | "end" | "where" | "note" | "yearText">
): string {
  const year =
    (e.yearText ?? "").trim() ||
    (e.end != null && e.end > e.year ? `${formatYearShort(e.year)}..${formatYearShort(e.end)}` : formatYearShort(e.year));
  const parts = [e.name.trim() || "？", year];
  const tail = [(e.where ?? "").trim(), (e.note ?? "").trim()];
  while (tail.length && !tail[tail.length - 1]) tail.pop();
  parts.push(...tail);
  return parts.join(" | ");
}

export function formatEventEntries(
  list: Array<Pick<SceneEvent, "name" | "year" | "end" | "where" | "note" | "yearText">>
): string[] {
  return list.map(formatEventEntry);
}

/** 时间轴与后续地图标记共用的读法：区间事件用「中点」当代表时刻会误导，
 *  所以这里显式给出起点与终点，由调用方决定怎么画 */
export function eventSpan(e: SceneEvent): { start: number; end: number } {
  return { start: e.year, end: e.end ?? e.year };
}

/** 能被当成位置去匹配的东西（Place 的窄接口，测试里不用造整个 Place） */
export interface WhereTarget {
  label: string;
  title: string;
  lat: number;
  lng: number;
  gLat: number;
  gLng: number;
}

/** 事件条目的 `位置` → 落点。三档匹配，和 `交战:` 的站名解析同一套：
 *  精确（label/title）→ 去括号 → 「位置是某个地名的一部分」取最短的那个。
 *  也接受 `名@纬度,经度` 的内联写法。匹配不上返回 null（不猜一个坐标）。 */
export function resolveEventWhere(
  where: string | undefined,
  targets: WhereTarget[]
): { name: string; lat: number; lng: number; gLat: number; gLng: number } | null {
  const raw = String(where ?? "").trim();
  if (!raw) return null;
  const inline = /^(.*?)@\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)$/.exec(raw);
  if (inline) {
    const lat = parseFloat(inline[2]);
    const lng = parseFloat(inline[3]);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { name: inline[1].trim() || raw, lat, lng, gLat: lat, gLng: lng };
    }
  }
  const bare = raw.replace(/[（(].*?[)）]/g, "").trim();
  const exact = targets.find((p) => p.label === raw || p.title === raw || p.label === bare || p.title === bare);
  if (exact) return { name: exact.label || exact.title, lat: exact.lat, lng: exact.lng, gLat: exact.gLat, gLng: exact.gLng };
  let best: WhereTarget | null = null;
  let bestLen = Infinity;
  for (const p of targets) {
    for (const cand of [p.label, p.title]) {
      if (cand && cand.length > bare.length && cand.includes(bare) && cand.length < bestLen) {
        best = p;
        bestLen = cand.length;
      }
    }
  }
  return best ? { name: best.label || best.title, lat: best.lat, lng: best.lng, gLat: best.gLat, gLng: best.gLng } : null;
}
