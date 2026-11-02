/** 聚合态散开（spiderfy）的布局与腿。
 *
 *  只做两件事：算出成员该摊在哪儿（纯几何，可单测）、画那几根连接腿。
 *  成员本体仍然走 `marks.ts` 的 drawPoint——散开的点必须和散点态长一个样，
 *  否则同一枚点在两种状态下会换个面孔（那是第二个真相）。
 */
import { SPIDER } from "../markerSpec";
import { withAlpha } from "../../util/color";

export interface SpiderSlot {
  dx: number;
  dy: number;
  /** 第几圈（诊断与名字配额都看它） */
  ring: number;
}

/** n 颗成员的环带布局：先外圈后内圈、每圈最多 perRing 颗。
 *  用环带而不是螺线，是为了让「相邻两颗至少隔多远」这件事可以直接算出来。 */
export function spiderSlots(n: number): SpiderSlot[] {
  const out: SpiderSlot[] = [];
  let i = 0;
  let ring = 0;
  while (i < n) {
    const count = Math.min(SPIDER.perRing, n - i);
    const r = SPIDER.ring0 + ring * SPIDER.ringGap;
    // 一颗的时候不偏移？不——仍然放在 ring0 上，气泡中心留给气泡本身
    const step = (2 * Math.PI) / Math.max(3, count);
    for (let k = 0; k < count; k++) {
      const a = SPIDER.startAngle + k * step;
      out.push({ dx: Math.cos(a) * r, dy: Math.sin(a) * r, ring });
      i++;
    }
    ring++;
  }
  return out;
}

/** 气泡中心到每颗成员的细腿。画在成员点之前，点才压得住腿。 */
export function drawSpiderLegs(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  slots: SpiderSlot[],
  unit: number,
  color: string,
  alpha: number
): void {
  if (!slots.length || alpha <= 0) return;
  ctx.save();
  ctx.strokeStyle = withAlpha(color, SPIDER.legAlpha * alpha);
  ctx.lineWidth = SPIDER.legWidth * unit;
  ctx.beginPath();
  for (const s of slots) {
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + s.dx, cy + s.dy);
  }
  ctx.stroke();
  ctx.restore();
}
