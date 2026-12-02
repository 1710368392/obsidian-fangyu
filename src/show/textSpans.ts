/** 文字的区间口径：本场片段覆盖了笔记区间时，换成有效区间。
 *  不碰 DOM，也不写盘；演出册的跨度、秒数、色带都走这一份，避免各算各的。
 *
 *  原 `storyboard.ts`：故事板（文字卡片视图）已于 2026-12-02 撤掉，
 *  同一天段落步进也撤掉，排序函数随之删除——这里只剩区间折算。 */

import type { TextMaterial } from "../core/scene/types";
import type { RangeV1 } from "../core/schema/types";
import { effectiveRange } from "./effectiveRange";

/** 本场片段覆盖了笔记区间时换成有效区间，并带 `overridden` 供 UI 画「覆」。 */
export type EffectiveText = TextMaterial & { overridden?: boolean };

export function effectiveTexts(
  texts: TextMaterial[],
  ranges?: Record<string, RangeV1>
): EffectiveText[] {
  if (!ranges) return texts;
  return texts.map((t) => {
    const e = effectiveRange({ start: t.from, end: t.to }, ranges["t:" + t.id]);
    if (!e.overridden) return { ...t, overridden: false };
    return { ...t, from: e.start ?? t.from, to: e.end ?? t.to, overridden: true };
  });
}
