/** 用户自由涂抹的历史蒙版：只存经纬度，不写笔记。
 *
 *  width 是角度半径（度），渲染时按当前投影换算成像素，所以缩放后笔迹仍然贴地。
 */

export interface HistoryMaskStroke {
  color: string;
  /** 角度半径（度） */
  width: number;
  /** 扁平 [lng, lat, ...] */
  pts: number[];
}

const HEX = /^#[0-9a-f]{6}$/i;
const MIN_WIDTH = 0.02;
const MAX_WIDTH = 3;
const MAX_POINTS = 400;

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** 清洗一笔：非法颜色/点数不足直接丢；宽度与点数夹到安全范围。 */
export function sanitizeMaskStroke(v: unknown): HistoryMaskStroke | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Partial<HistoryMaskStroke>;
  if (typeof s.color !== "string" || !HEX.test(s.color)) return null;
  if (!finite(s.width)) return null;
  if (!Array.isArray(s.pts)) return null;
  const pts: number[] = [];
  for (let i = 0; i + 1 < s.pts.length && pts.length < MAX_POINTS * 2; i += 2) {
    if (finite(s.pts[i]) && finite(s.pts[i + 1])) pts.push(s.pts[i], s.pts[i + 1]);
  }
  if (pts.length < 2) return null;
  return {
    color: s.color.toLowerCase(),
    width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, s.width)),
    pts,
  };
}

/** 清洗整份蒙版表：packId → frameYear → 笔画数组。 */
export function sanitizeMasks(v: unknown): Record<string, Record<string, HistoryMaskStroke[]>> {
  const out: Record<string, Record<string, HistoryMaskStroke[]>> = {};
  if (!v || typeof v !== "object") return out;
  for (const [packId, frames] of Object.entries(v as Record<string, unknown>)) {
    if (!packId || !frames || typeof frames !== "object") continue;
    const byYear: Record<string, HistoryMaskStroke[]> = {};
    for (const [year, list] of Object.entries(frames as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      const strokes: HistoryMaskStroke[] = [];
      for (const raw of list.slice(0, 40)) {
        const s = sanitizeMaskStroke(raw);
        if (s) strokes.push(s);
      }
      if (strokes.length) byYear[year] = strokes;
    }
    if (Object.keys(byYear).length) out[packId] = byYear;
  }
  return out;
}

/** 追加一个采样点；太近就跳过，超过上限则拒绝。 */
export function pushMaskPoint(pts: number[], lng: number, lat: number, minDist = 0.02): boolean {
  if (!finite(lng) || !finite(lat)) return false;
  if (pts.length >= MAX_POINTS * 2) return false;
  const n = pts.length;
  if (n >= 2) {
    const dx = lng - pts[n - 2];
    const dy = lat - pts[n - 1];
    if (dx * dx + dy * dy < minDist * minDist) return false;
  }
  pts.push(lng, lat);
  return true;
}

/** 当前帧的蒙版笔画（只读视图）。 */
export function maskStrokesFor(
  masks: Record<string, Record<string, HistoryMaskStroke[]>> | undefined,
  packId: string,
  frameYear: number
): HistoryMaskStroke[] {
  return masks?.[packId]?.[String(Math.round(frameYear))] ?? [];
}
