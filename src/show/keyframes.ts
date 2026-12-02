import type { PlaceKeyframe } from "../core/scene/types";
import { formatYearShort } from "../core/geo/year";

/** 关键帧 → frontmatter `关键帧:` 的缩进子行。
 *  只写有值的属性；键名用中文（parseKeyframes 中英文都认）。 */
const PROP_ORDER: Array<[keyof Omit<PlaceKeyframe["props"], "trail">, string]> = [
  ["opacity", "透明度"],
  ["scale", "缩放"],
  ["aura", "光环"],
  ["auraAlpha", "光环透明度"],
  ["lift", "浮现"],
  ["saturate", "饱和"],
];

const num = (v: number): string => String(Math.round(v * 1000) / 1000);

export function keyframeBlockLines(keys: PlaceKeyframe[]): string[] {
  const sorted = keys
    .filter((k) => k && Number.isFinite(k.t))
    .slice()
    .sort((a, b) => a.t - b.t);
  const out: string[] = [];
  for (const k of sorted) {
    out.push(`  - 年: ${formatYearShort(k.t)}`);
    if (k.ease) out.push(`    缓动: ${String(k.ease).trim()}`);
    for (const [prop, cn] of PROP_ORDER) {
      const v = k.props?.[prop];
      if (typeof v === "number" && Number.isFinite(v)) out.push(`    ${cn}: ${num(v)}`);
    }
  }
  return out;
}

export const KEYFRAME_KEYS = ["关键帧", "keyframes", "frames"];

// ---------------------------------------------------------------------------
// 演出台关键帧编辑的纯函数。只动内存数组，不碰 DOM、不写盘；
// 同一套逻辑供检视器按钮与单测共用。
// ---------------------------------------------------------------------------

type KeyProps = Record<string, unknown>;

/** 某一属性已打了值的帧，按年份升序 */
function propKeys(keys: PlaceKeyframe[], prop: string): PlaceKeyframe[] {
  return (keys ?? [])
    .filter((k) => k && Number.isFinite(k.t) && k.props && (k.props as KeyProps)[prop] != null)
    .slice()
    .sort((a, b) => a.t - b.t);
}

/** 空帧（props 里一个值都没有）不该写进笔记 */
function dropEmpty(keys: PlaceKeyframe[]): PlaceKeyframe[] {
  return keys.filter((k) => Object.keys(k.props ?? {}).length > 0);
}

/** 上一帧 / 下一帧的年份；到头返回 null（不循环） */
export function stepKeyYear(
  keys: PlaceKeyframe[],
  prop: string,
  year: number,
  dir: -1 | 1
): number | null {
  const years = propKeys(keys, prop).map((k) => k.t);
  if (!years.length) return null;
  if (dir > 0) return years.find((t) => t > year + 1e-6) ?? null;
  const before = years.filter((t) => t < year - 1e-6);
  return before.length ? before[before.length - 1] : null;
}

/** 复制某一属性的整组帧（含每帧缓动） */
export function extractPropKeys(keys: PlaceKeyframe[], prop: string): PlaceKeyframe[] {
  return propKeys(keys, prop).map((k) => ({
    t: k.t,
    ease: k.ease,
    props: { [prop]: (k.props as KeyProps)[prop] } as PlaceKeyframe["props"],
  }));
}

/** 粘贴：目标属性整组替换，其余属性按年份合并，同一帧上不同属性共存 */
export function mergePropKeys(
  base: PlaceKeyframe[],
  incoming: PlaceKeyframe[],
  prop: string
): PlaceKeyframe[] {
  const out = (base ?? []).map((k) => {
    const c = { ...k, props: { ...(k.props ?? {}) } as KeyProps };
    delete (c.props as KeyProps)[prop];
    return c as PlaceKeyframe;
  });
  const byYear = new Map<number, PlaceKeyframe>();
  for (const k of out) byYear.set(k.t, k);
  for (const k of incoming ?? []) {
    const cur = byYear.get(k.t);
    if (cur) {
      (cur.props as KeyProps)[prop] = (k.props as KeyProps)[prop];
      cur.ease = k.ease;
    } else {
      const add = { ...k, props: { ...(k.props ?? {}) } as KeyProps } as PlaceKeyframe;
      byYear.set(k.t, add);
      out.push(add);
    }
  }
  return dropEmpty(out).sort((a, b) => a.t - b.t);
}

/** 清空某一属性的所有帧；同帧上其他属性保留 */
export function clearPropKeys(keys: PlaceKeyframe[], prop: string): PlaceKeyframe[] {
  return dropEmpty(
    (keys ?? []).map((k) => {
      const c = { ...k, props: { ...(k.props ?? {}) } as KeyProps };
      delete (c.props as KeyProps)[prop];
      return c as PlaceKeyframe;
    })
  );
}

/** 把某一属性的帧整体平移 delta 年；同帧上其他属性留在原处 */
export function shiftPropKeys(keys: PlaceKeyframe[], prop: string, delta: number): PlaceKeyframe[] {
  if (!Number.isFinite(delta) || delta === 0) return (keys ?? []).slice();
  const out: PlaceKeyframe[] = [];
  for (const k of keys ?? []) {
    const v = (k.props as KeyProps | undefined)?.[prop];
    if (v == null) { out.push({ ...k, props: { ...(k.props ?? {}) } } as PlaceKeyframe); continue; }
    const keep = { ...k, props: { ...(k.props ?? {}) } as KeyProps };
    delete (keep.props as KeyProps)[prop];
    if (Object.keys(keep.props).length) out.push(keep as PlaceKeyframe);
    out.push({
      t: k.t + delta,
      ease: k.ease,
      props: { [prop]: v } as PlaceKeyframe["props"],
    } as PlaceKeyframe);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** 在首尾之间等距重排某一属性的帧；值、缓动、帧数不变 */
export function spreadPropKeys(keys: PlaceKeyframe[], prop: string): PlaceKeyframe[] {
  const arr = propKeys(keys, prop);
  if (arr.length < 3) return (keys ?? []).slice();
  const first = arr[0].t;
  const last = arr[arr.length - 1].t;
  const step = (last - first) / (arr.length - 1);
  const place = new Map<number, number>();
  arr.forEach((k, i) => place.set(k.t, first + i * step));
  const out: PlaceKeyframe[] = [];
  for (const k of keys ?? []) {
    const v = (k.props as KeyProps | undefined)?.[prop];
    if (v == null) { out.push({ ...k, props: { ...(k.props ?? {}) } } as PlaceKeyframe); continue; }
    const keep = { ...k, props: { ...(k.props ?? {}) } as KeyProps };
    delete (keep.props as KeyProps)[prop];
    if (Object.keys(keep.props).length) out.push(keep as PlaceKeyframe);
    out.push({
      ...k,
      t: place.get(k.t) ?? k.t,
      props: { [prop]: v } as PlaceKeyframe["props"],
    } as PlaceKeyframe);
  }
  return out.sort((a, b) => a.t - b.t);
}

/** 曲线背景用的「其他属性的帧」：年份 + 属性名，供淡显 */
export function otherKeyYears(
  keys: PlaceKeyframe[],
  prop: string
): Array<{ t: number; props: string[] }> {
  const by = new Map<number, Set<string>>();
  for (const k of keys ?? []) {
    for (const p of Object.keys(k.props ?? {})) {
      if (p === prop || (k.props as KeyProps)[p] == null) continue;
      if (!by.has(k.t)) by.set(k.t, new Set());
      by.get(k.t)!.add(p);
    }
  }
  return Array.from(by, ([t, set]) => ({ t, props: Array.from(set) })).sort((a, b) => a.t - b.t);
}
