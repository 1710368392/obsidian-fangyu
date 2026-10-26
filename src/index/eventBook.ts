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
 *  第一刀只让事件出现在时间轴上（点一下把播放头挪过去）；
 *  地图标记与编排 UI 还没做，所以这里不假装支持。
 */

import { parseYearRange } from "../geo/year";

export const EVENT_BOOK_TYPE = "事件册";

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

/** 时间轴与后续地图标记共用的读法：区间事件用「中点」当代表时刻会误导，
 *  所以这里显式给出起点与终点，由调用方决定怎么画 */
export function eventSpan(e: SceneEvent): { start: number; end: number } {
  return { start: e.year, end: e.end ?? e.year };
}
