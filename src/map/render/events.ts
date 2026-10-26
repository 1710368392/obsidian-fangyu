/** 事件标记：事件册里「有位置」的条目画在地图上。
 *
 *  与标点的区别是刻意的：事件是**一个时刻**，不是一直存在的东西，
 *  所以它只在播放头落在它的时间范围内时才出现（没设播放头 = 全部年代时
 *  淡显，作为「这里发生过事」的提示）。符号用菱形 + 细环，和圆/方/菱的
 *  标点形状族区分开，避免被误读成一个地点。
 */

import { withAlpha } from "../../util/color";
import { HALO_TEXT } from "../palette";

/** 与 overlay.ts 同一套衬线字族（那边是局部常量，先不为了复用去动它） */
const SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';

export interface EventMark {
  id: string;
  name: string;
  year: number;
  end: number | null;
  gLat: number;
  gLng: number;
  where: string;
}

export interface EventMarksCtx {
  readonly unit: number;
  readonly year: number | null;
  readonly globeActive: boolean;
  readonly stillExport: boolean;
  readonly exportingFrames: boolean;
  marks(): EventMark[];
  project(p: { gLat: number; gLng: number }): { x: number; y: number; visible?: boolean };
  inGlobe?(x: number, y: number): boolean;
  /** 注记墨色（跟着主题走），alpha 由调用方按可见性给 */
  colorOf(alpha: number): string;
}

/** 播放头是否落在这条事件的时间里。单年事件给半个月容差：
 *  年份按月初存，滑杆停在 208.0 时不该看不到 208-01 的事。 */
export function eventAliveAt(e: Pick<EventMark, "year" | "end">, y: number): boolean {
  const EPS = 1e-9;
  const to = e.end != null && e.end > e.year ? e.end : e.year + 0.9999;
  return y >= e.year - EPS && y <= to + EPS;
}

export function renderEventMarks(ctx: CanvasRenderingContext2D, p: EventMarksCtx): void {
  if (p.exportingFrames && p.stillExport) return;
  const marks = p.marks();
  if (!marks.length) return;
  const y = p.year;
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const e of marks) {
    if (y != null && !eventAliveAt(e, y)) continue;
    const s = p.project(e);
    if (s.visible === false) continue;
    if (p.globeActive && p.inGlobe && !p.inGlobe(s.x, s.y)) continue;
    // 全部年代时淡显；播放头对上时满强度并加一圈细环
    const alpha = y == null ? 0.42 : 1;
    const color = p.colorOf(0.92 * alpha);
    const r = 4.2 * p.unit;
    ctx.beginPath();
    ctx.moveTo(s.x, s.y - r);
    ctx.lineTo(s.x + r, s.y);
    ctx.lineTo(s.x, s.y + r);
    ctx.lineTo(s.x - r, s.y);
    ctx.closePath();
    ctx.fillStyle = withAlpha(color, 0.9 * alpha);
    ctx.fill();
    ctx.lineWidth = 1.1 * p.unit;
    ctx.strokeStyle = withAlpha(HALO_TEXT, 0.9 * alpha);
    ctx.stroke();
    if (y != null) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 2.6 * p.unit, 0, Math.PI * 2);
      ctx.lineWidth = 1 * p.unit;
      ctx.strokeStyle = withAlpha(color, 0.5);
      ctx.stroke();
    }
    const label = e.name;
    ctx.font = `${(10 * p.unit).toFixed(1)}px ${SERIF}`;
    ctx.lineWidth = 2.6 * p.unit;
    ctx.strokeStyle = withAlpha(HALO_TEXT, alpha);
    ctx.strokeText(label, s.x + r + 4 * p.unit, s.y - 1 * p.unit);
    ctx.fillStyle = color;
    ctx.fillText(label, s.x + r + 4 * p.unit, s.y - 1 * p.unit);
  }
  ctx.restore();
}
