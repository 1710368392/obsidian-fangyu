/** 故事板纯函数：排序、换位、时间条几何、素材交集。
 *  不碰 DOM，也不写盘；演出台只负责把这些结果画成卡片。 */

import type { CameraClip, TextMaterial } from "../core/scene/types";
import type { RangeV1 } from "../core/schema/types";
import { effectiveRange } from "./effectiveRange";

export interface TimeWindow {
  start: number;
  end: number;
}

/** 分镜板显示用的文字：本场片段覆盖了笔记区间就换成有效区间，
 *  并带 `overridden` 供卡片画「覆」；没给的 key 原样返回。 */
export type BoardText = TextMaterial & { overridden?: boolean };

export function storyboardTexts(
  texts: TextMaterial[],
  ranges?: Record<string, RangeV1>
): BoardText[] {
  if (!ranges) return texts;
  return texts.map((t) => {
    const e = effectiveRange({ start: t.from, end: t.to }, ranges["t:" + t.id]);
    if (!e.overridden) return { ...t, overridden: false };
    return { ...t, from: e.start ?? t.from, to: e.end ?? t.to, overridden: true };
  });
}


/** 按开始年排序；同起点的短卡在前，再按 id 定序——卡片顺序必须稳定，
 *  否则拖动换位后重绘会自己调头。 */
export function storyboardOrder<T extends TextMaterial>(texts: T[]): T[] {
  return texts.slice().sort((a, b) => a.from - b.from || a.to - b.to || a.id.localeCompare(b.id));
}

/** 两张卡互换时间区间（时长跟着卡走，其他卡不动）。
 *  id 相同 / 找不到 / 区间完全相同 → null（调用方不写盘）。 */
export function swapTextSpans(texts: TextMaterial[], aId: string, bId: string): TextMaterial[] | null {
  if (!aId || !bId || aId === bId) return null;
  const a = texts.find((t) => t.id === aId);
  const b = texts.find((t) => t.id === bId);
  if (!a || !b) return null;
  if (Math.abs(a.from - b.from) < 1e-9 && Math.abs(a.to - b.to) < 1e-9) return null;
  return texts.map((t) => {
    if (t.id === a.id) return { ...t, from: b.from, to: b.to };
    if (t.id === b.id) return { ...t, from: a.from, to: a.to };
    return t;
  });
}

/** 卡片里那根时间条：相对整场窗口的百分比；两端都夹在 0–100，最短留 0.6%。 */
export function spanGeometry(from: number, to: number, win: TimeWindow): { left: number; width: number } {
  const span = Math.max(1e-9, win.end - win.start);
  const clampPct = (v: number) => Math.max(0, Math.min(100, v));
  const left = clampPct(((from - win.start) / span) * 100);
  const right = clampPct(((to - win.start) / span) * 100);
  return { left, width: Math.max(0.6, Math.min(100 - left, right - left)) };
}

/** 标点 / 路线是否在 [from, to] 里露过面；没有开始年的素材不算，避免每张卡都挂一长串。 */
export function overlapsRange(
  start: number | null | undefined,
  end: number | null | undefined,
  from: number,
  to: number
): boolean {
  if (start == null || !Number.isFinite(start)) return false;
  const e = end == null || !Number.isFinite(end) ? start : end;
  return start <= to + 1e-9 && e >= from - 1e-9;
}

/** 与这张卡时间相交的运镜（首尾相接不算）。 */
export function overlappingCameras(cams: CameraClip[], from: number, to: number): CameraClip[] {
  return cams.filter((c) => c.from < to - 1e-9 && c.to > from + 1e-9);
}
