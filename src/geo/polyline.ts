/** 折线按**弧长比例**切片：from/to ∈ [0,1]，返回中间那段。
 *
 *  路线生长原来按顶点数切（`pts.slice(0, cut)`），各段长短不一，走过长段时
 *  会突然"跳一下"；按长度切之后生长速度均匀，也才能稳定取「最后 18%」做尾段高亮。
 *  纯函数，不碰 canvas，方便单测（test/run9.ts）。
 */
export interface Pt {
  x: number;
  y: number;
}

export function slicePolyline(pts: Pt[], from: number, to = 1): Pt[] {
  if (!Array.isArray(pts) || pts.length === 0) return [];
  if (pts.length === 1) return [pts[0]];
  const cum: number[] = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  const total = cum[cum.length - 1] || 1;
  const A = total * Math.max(0, Math.min(1, from));
  const B = total * Math.max(0, Math.min(1, to));
  const at = (L: number): Pt => {
    for (let i = 1; i < pts.length; i++) {
      if (cum[i] >= L) {
        const t = (L - cum[i - 1]) / Math.max(1e-6, cum[i] - cum[i - 1]);
        return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
      }
    }
    return pts[pts.length - 1];
  };
  const out: Pt[] = [at(A)];
  for (let i = 1; i < pts.length; i++) if (cum[i] > A && cum[i] < B) out.push(pts[i]);
  out.push(at(B));
  return out;
}

/** 折线总长度（测试与调试用） */
export function polyLength(pts: Pt[]): number {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return d;
}
