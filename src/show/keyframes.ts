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
