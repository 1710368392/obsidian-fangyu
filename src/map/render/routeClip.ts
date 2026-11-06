/** 路线绘制的视口裁剪：把屏幕折线裁到「视口 + 余量」矩形内，并保留原折线上的
 *  弧长起点 / 顶点序号，供虚线相位、渐细线宽、箭头与流动采样继续按**整条路线**
 *  的参数推进——裁剪只减少「提交给 canvas 的几何」，不改变任何可见像素的位置。
 *
 *  纯函数、不碰 canvas，渲染与单测共用同一份逻辑（test/run63.ts）。
 */
import type { Pt } from "../../geo/polyline";

export interface ClipRect {
  l: number;
  t: number;
  r: number;
  b: number;
}

/** 一条被裁出来的子折线；`start` 是它在原折线上的弧长起点，
 *  `i0` 是它在原折线上的（可能是小数的）顶点序号。 */
export interface ClipSub {
  pts: Pt[];
  start: number;
  i0: number;
}

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** 视口矩形 + 四周余量。余量要盖住线宽/衬底/光晕/箭头/站点标记的外沿，
 *  让「重新开始画」发生在画面之外。 */
export function rectOf(w: number, h: number, margin: number): ClipRect {
  return { l: -margin, t: -margin, r: w + margin, b: h + margin };
}

/** 点是否在矩形内；pad 为正时允许点在矩形外 pad 像素仍算命中。 */
export function pointInRect(p: Pt, rect: ClipRect, pad = 0): boolean {
  return p.x >= rect.l - pad && p.x <= rect.r + pad && p.y >= rect.t - pad && p.y <= rect.b + pad;
}

export function polylineBBox(pts: Pt[]): BBox | null {
  if (!pts.length) return null;
  let minX = pts[0].x;
  let maxX = pts[0].x;
  let minY = pts[0].y;
  let maxY = pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

export function bboxIntersectsRect(box: BBox, rect: ClipRect): boolean {
  return box.maxX >= rect.l && box.minX <= rect.r && box.maxY >= rect.t && box.minY <= rect.b;
}

/** 未裁剪时的一条子折线（start=0、i0=0），调用方不必为「不裁」写分支。 */
export function subsOf(pts: Pt[]): ClipSub[] {
  return pts.length ? [{ pts, start: 0, i0: 0 }] : [];
}

/** Liang–Barsky：求线段 a→b 落在矩形内的参数区间 [t0,t1]；完全在外返回 null。 */
function clipSegment(a: Pt, b: Pt, rect: ClipRect): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - rect.l, rect.r - a.x, a.y - rect.t, rect.b - a.y];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-12) {
      if (q[i] < 0) return null;
      continue;
    }
    const t = q[i] / p[i];
    if (p[i] < 0) {
      if (t > t1) return null;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return null;
      if (t < t1) t1 = t;
    }
  }
  return t0 <= t1 ? [t0, t1] : null;
}

/** 折线 → 若干条落在矩形内的子折线。
 *
 *  - 完全在内：1 条，start=0；
 *  - 完全在外：0 条；
 *  - 跨界：可能 1 条（穿过一角/一段）或多条（进进出出），每条都带原弧长起点；
 *  - 相邻段在同一个视口内顶点相接时合并成一条，不在接缝处切断。
 */
export function clipPolyline(pts: Pt[], rect: ClipRect): ClipSub[] {
  if (pts.length === 1) return pointInRect(pts[0], rect) ? [{ pts: [pts[0]], start: 0, i0: 0 }] : [];
  if (pts.length < 2) return [];

  const out: ClipSub[] = [];
  let cur: ClipSub | null = null;
  let curEnd = 0;
  let cum = 0;

  const flush = () => {
    if (cur && cur.pts.length) out.push(cur);
    cur = null;
  };

  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const segStart = cum;
    cum += len;
    if (len < 1e-9) continue;

    const hit = clipSegment(a, b, rect);
    if (!hit) {
      flush();
      continue;
    }
    const [te, tx] = hit;
    const enter = { x: a.x + (b.x - a.x) * te, y: a.y + (b.y - a.y) * te };
    const exit = { x: a.x + (b.x - a.x) * tx, y: a.y + (b.y - a.y) * tx };
    const enterS = segStart + len * te;

    // 上一段刚好终止在同一顶点，且本段从该顶点开始 → 继续同一条子折线
    if (cur && te <= 1e-9 && Math.abs(curEnd - enterS) <= 1e-6) {
      // continue
    } else {
      flush();
      cur = { pts: [enter], start: enterS, i0: i - 1 + te };
    }
    const last = cur!.pts[cur!.pts.length - 1];
    if (Math.abs(last.x - exit.x) > 1e-9 || Math.abs(last.y - exit.y) > 1e-9) cur!.pts.push(exit);
    curEnd = segStart + len * tx;
    if (tx < 1 - 1e-9) flush();
  }
  flush();
  return out;
}

export interface WalkSample {
  x: number;
  y: number;
  angle: number;
  /** 在**原折线**上的采样序号（0 基）。流动相位、纹理、箭头都按它取模/跳首个。 */
  index: number;
}

/** 沿被裁出的子折线按弧长采样，但采样点仍落在原折线的 `index * step` 处。
 *
 *  这是「视觉逐点一致」的核心：原实现从整条折线的 0 开始每 step 采一个点；
 *  子折线从原弧长 s0 处开始，第一个采样序号取 ceil(s0 / step)，局部距离是
 *  `m*step - s0`，之后每 step 一个——位置、朝向、序号与未裁剪版本完全相同。
 */
export function walkSamples(subs: ClipSub[], step: number): WalkSample[] {
  const out: WalkSample[] = [];
  if (!(step > 0)) return out;
  for (const sub of subs) {
    const pts = sub.pts;
    if (pts.length < 2) continue;
    let m = Math.ceil(sub.start / step - 1e-9);
    if (m < 0) m = 0;
    let carry = Math.max(0, m * step - sub.start);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 0.001) continue;
      let d = carry;
      while (d < len) {
        const t = d / len;
        out.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          angle: Math.atan2(b.y - a.y, b.x - a.x),
          index: m,
        });
        m++;
        d += step;
      }
      carry = d - len;
    }
  }
  return out;
}
