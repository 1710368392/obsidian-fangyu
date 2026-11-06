/** 片段区间的唯一口径。
 *
 *  `ClipV1.range` 为 null → 这条素材跟随自己的笔记 / 故事字段；
 *  `range` 写了具体端点 → 本场片段覆盖素材（只影响这一场演出）。
 *
 *  播放、谱面、演出册时间跨度、体检、打包、导出一律从这里取「有效区间」，
 *  不要在别处再写一遍 `range ?? note.start`。
 */
import type { RangeV1 } from "../core/schema/types";
import type { YearSpan } from "../core/geo/year";

export interface MaterialRange {
  start: number | null;
  end: number | null;
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
}

export interface EffectiveRange extends MaterialRange {
  /** true = 本场片段的 range 压过了素材笔记 */
  overridden: boolean;
}

/** 片段是否显式覆盖：写了任一端点就算；`null` / 两端全空 = 跟随素材。 */
export function rangeOverrides(range: RangeV1 | null | undefined): boolean {
  return !!range && (range.start != null || range.end != null);
}

/** 有效区间：片段覆盖优先，否则跟随素材。 */
export function effectiveRange(material: MaterialRange, range: RangeV1 | null | undefined): EffectiveRange {
  if (rangeOverrides(range)) {
    const r = range as RangeV1;
    return {
      start: r.start,
      end: r.end,
      fuzzyStart: !!r.fuzzyStart,
      fuzzyEnd: !!r.fuzzyEnd,
      overridden: true,
    };
  }
  return {
    start: material.start,
    end: material.end,
    fuzzyStart: !!material.fuzzyStart,
    fuzzyEnd: !!material.fuzzyEnd,
    overridden: false,
  };
}

/** 多段生命的有效窗口：片段区间与生命期各段取交集。
 *  - 没有覆盖：原样返回段表；
 *  - 单段素材：完全沿用 `effectiveRange` 的老语义（片段整段替换），保证旧演出一个字节不变；
 *  - 多段素材：只保留落在片段里的部分；全落在空档里返回空数组（打包不折算、播放不出现）。 */
export function effectiveSpans(spans: YearSpan[], range: RangeV1 | null | undefined): YearSpan[] {
  if (!rangeOverrides(range)) return spans;
  if (spans.length <= 1) {
    const r = range as RangeV1;
    return [{ start: r.start, end: r.end, fuzzyStart: !!r.fuzzyStart, fuzzyEnd: !!r.fuzzyEnd }];
  }
  const out: YearSpan[] = [];
  for (const s of spans) {
    const a = s.start ?? -Infinity;
    const ae = s.end ?? Infinity;
    const lo = Math.max(a, range!.start ?? -Infinity);
    const hi = Math.min(ae, range!.end ?? Infinity);
    if (lo > hi) continue;
    out.push({
      start: lo === -Infinity ? null : lo,
      end: hi === Infinity ? null : hi,
      fuzzyStart: lo === a ? s.fuzzyStart : undefined,
      fuzzyEnd: hi === ae ? s.fuzzyEnd : undefined,
    });
  }
  return out;
}

/** 按素材 key 查本场覆盖（Map / 普通对象都收）。 */
export function effectiveRangeAt(
  key: string,
  material: MaterialRange,
  ranges: Map<string, RangeV1> | Record<string, RangeV1> | null | undefined
): EffectiveRange {
  const range = ranges instanceof Map ? ranges.get(key) : ranges?.[key];
  return effectiveRange(material, range ?? null);
}

/** 覆盖片段拖动后的本场区间表：返回新表，只写这一场的覆盖；
 *  素材笔记的区间（内存里的对象）一个字段都不碰。 */
export function withClipRange(
  ranges: Record<string, RangeV1>,
  key: string,
  start: number,
  end: number
): Record<string, RangeV1> {
  return { ...ranges, [key]: { start, end } };
}

/** 片段覆盖的落盘形态：两端都必须是有限数；全空返回 null（= 跟随）。 */
export function clipRangeOf(
  start: number | null,
  end: number | null,
  fuzzyStart = false,
  fuzzyEnd = false
): RangeV1 | null {
  const s = start != null && Number.isFinite(start) ? start : null;
  const e = end != null && Number.isFinite(end) ? end : null;
  if (s == null && e == null) return null;
  const out: RangeV1 = { start: s, end: e };
  if (fuzzyStart) out.fuzzyStart = true;
  if (fuzzyEnd) out.fuzzyEnd = true;
  return out;
}
