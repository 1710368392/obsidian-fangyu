/** 片段级关键帧：v1 `ClipV1.keyframes` 与世界年之间的转换与采样。
 *
 *  v1 用 `at`（片段内 0..1），演出台内部用世界年——和 `关键帧:` 的写法保持一致，
 *  编辑时不必关心片段区间。核心四值走 v1 的固定字段，其余属性走 `extensions`。
 *  纯函数，不碰 DOM / 不写盘。 */

import type { ClipKeyframeV1 } from "../core/schema/types";
import { easeOf } from "../core/anim/ease";

export interface ClipKey {
  t: number;
  ease?: string;
  props: Record<string, number>;
}

const CORE = new Set(["opacity", "scale", "x", "y"]);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** v1 片段帧 → 内部世界年帧 */
export function toClipKeys(
  frames: ClipKeyframeV1[] | undefined,
  start: number,
  end: number
): ClipKey[] {
  const span = Math.max(1e-9, end - start);
  return (frames ?? [])
    .filter((f) => f && Number.isFinite(f.at))
    .map((f) => {
      const props: Record<string, number> = {};
      for (const p of CORE) {
        const v = (f as unknown as Record<string, unknown>)[p];
        if (typeof v === "number" && Number.isFinite(v)) props[p] = v;
      }
      for (const [p, v] of Object.entries(f.extensions ?? {})) {
        if (typeof v === "number" && Number.isFinite(v)) props[p] = v;
      }
      return { t: start + clamp01(f.at) * span, ease: f.easing, props };
    })
    .sort((a, b) => a.t - b.t);
}

/** 内部世界年帧 → v1 片段帧 */
export function fromClipKeys(keys: ClipKey[], start: number, end: number): ClipKeyframeV1[] {
  const span = Math.max(1e-9, end - start);
  return keys
    .filter((k) => k && Number.isFinite(k.t))
    .slice()
    .sort((a, b) => a.t - b.t)
    .map((k) => {
      const out: ClipKeyframeV1 = { at: clamp01((k.t - start) / span) };
      const ext: Record<string, number> = {};
      for (const [p, v] of Object.entries(k.props)) {
        if (!Number.isFinite(v)) continue;
        if (CORE.has(p)) (out as unknown as Record<string, unknown>)[p] = v;
        else ext[p] = v;
      }
      if (Object.keys(ext).length) out.extensions = ext;
      if (k.ease) out.easing = k.ease;
      return out;
    });
}

/** 某一属性在世界年的采样值；无帧返回 null */
export function sampleClipKeys(keys: ClipKey[], year: number, prop: string): number | null {
  const arr = keys
    .filter((k) => k.props && typeof k.props[prop] === "number")
    .slice()
    .sort((a, b) => a.t - b.t);
  if (!arr.length) return null;
  if (year <= arr[0].t) return arr[0].props[prop];
  const last = arr[arr.length - 1];
  if (year >= last.t) return last.props[prop];
  for (let i = 1; i < arr.length; i++) {
    const b = arr[i];
    const a = arr[i - 1];
    if (year <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-9) return b.props[prop];
      const u = easeOf(b.ease)(clamp01((year - a.t) / span));
      return a.props[prop] + (b.props[prop] - a.props[prop]) * u;
    }
  }
  return last.props[prop];
}

/** 某一属性是否有帧 */
export function hasClipProp(keys: ClipKey[], prop: string): boolean {
  return keys.some((k) => k.props && typeof k.props[prop] === "number");
}
