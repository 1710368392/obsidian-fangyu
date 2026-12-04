/** 标点的一条时间线（2026-12-03 A4）：把「存在区间」和「名称沿革 / 出处沿革」
 *  收进同一个按年份排序的查询模型。笔记字段仍是三个（不写盘的新格式），
 *  但查询只走这里一处——上层不要再各自拼 years。
 *
 *  「存在」由 spans 决定（没写 = 一直存在）；名字/出处由 dated table 决定。
 *  两者并不天然同步：一条规则没命中名字，不代表这个点不存在。 */
import type { Place } from "./placeIndex";
import { textAtYear } from "./datedText";

export interface PlaceTimelineEntry {
  from: number | null;
  to: number | null;
  /** 这一段显示的名字（没写 = 用默认名） */
  name?: string;
  /** 这一段显示的出处（没写 = 无） */
  source?: string;
  /** 这一段是否算存在（spans 没覆盖时为 false） */
  alive: boolean;
}

/** 某一年是否存在。没有 spans / 起止都空 = 一直存在。 */
export function aliveInTimeline(p: Place, year: number | null | undefined): boolean {
  if (year == null || !isFinite(year)) return true;
  const spans = p.spans?.length ? p.spans : p.start == null && p.end == null ? [] : [{ start: p.start, end: p.end }];
  if (!spans.length) return true;
  return spans.some((s) => (s.start == null || year >= s.start) && (s.end == null || year <= s.end));
}

/** 某一年显示的名字：沿用 dated table 的规则，没写/没命中/年份未定 = 默认名。 */
export function nameInTimeline(p: Place, year: number | null | undefined, fallback: string): string {
  return textAtYear(p.nameChronicle, year, fallback);
}

/** 某一年显示的出处：没有则 undefined。 */
export function sourceInTimeline(p: Place, year: number | null | undefined): string | undefined {
  const v = textAtYear(p.sourceChronicle, year, "");
  return v || undefined;
}

/** 给 UI 用的一整条时间线：按 spans 分段，每段带上该年的名字/出处。
 *  名字规则本身可能跨段（例如 1900..1950 覆盖多段），所以这里逐段取中点那年的名字，
 *  仅作展示；真值查询请用上面三个函数。 */
export function placeTimeline(p: Place): PlaceTimelineEntry[] {
  const spans = p.spans?.length
    ? p.spans
    : p.start == null && p.end == null
      ? [{ start: null, end: null }]
      : [{ start: p.start, end: p.end }];
  return spans.map((s) => {
    const mid = s.start != null && s.end != null ? Math.round((s.start + s.end) / 2) : s.start ?? s.end;
    const name = textAtYear(p.nameChronicle, mid ?? null, "");
    const source = textAtYear(p.sourceChronicle, mid ?? null, "");
    return { from: s.start, to: s.end, name: name || undefined, source: source || undefined, alive: true };
  });
}
