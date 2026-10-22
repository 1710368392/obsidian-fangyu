/** 一个标记点的绘制：光环 + 白底图标 / 实心圆 + 选中环。
 *
 *  只吃"算好的样式"，不查数据、不读动画轨道 —— 视图和网页版图志
 *  各自算出 style，共用同一份画法，标记才不会两边长得不一样。
 */

import { clamp } from "../geo/mercator";
import { ICON_VIEWBOX } from "./icons";
import { withAlpha } from "../util/color";

export interface MarkerDraw {
  x: number;
  y: number;
  color: string;
  alpha: number;
  scale: number;
  /** 垂直偏移（浮现动效用） */
  lift: number;
  /** 光环半径倍率 */
  aura: number;
  auraAlpha: number;
  /** 权重决定基础半径 */
  weight: number;
  /** 图标路径；太小或没配就不画图标，退回实心圆 */
  icon?: Path2D | null;
  selected?: boolean;
  dragging?: boolean;
  /** 低帧率降级时关掉光环 */
  auraEnabled?: boolean;
}

/** @returns 是否真的画了（调用方用它统计 drawn） */
export function drawMarker(ctx: CanvasRenderingContext2D, m: MarkerDraw): boolean {
  const base = clamp(4.4 + 2.2 * m.weight, 4.4, 12);
  const r = (m.selected || m.dragging ? base + 3 : base) * m.scale;
  const cy = m.y + m.lift;

  // 光环：出现、事件、焦点共用同一套视觉签名，只是参数不同
  if (m.aura > 0.01 && m.auraAlpha > 0.004 && m.auraEnabled !== false) {
    ctx.save();
    ctx.globalAlpha = m.alpha * m.auraAlpha;
    ctx.beginPath();
    ctx.arc(m.x, cy, Math.max(1, r * m.aura), 0, Math.PI * 2);
    ctx.strokeStyle = m.color;
    ctx.lineWidth = Math.max(0.9, r * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.globalAlpha = m.alpha;

  const icon = r >= 7 && m.icon ? m.icon : null;

  if (icon) {
    // 白底盘 + 细彩环 + 实心剪影：图标坐在白底上才清晰，也不会被地图吃掉
    const discR = r * 1.42;
    ctx.save();
    ctx.shadowColor = "rgba(60,52,40,0.16)";
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 0.8;
    ctx.beginPath();
    ctx.arc(m.x, cy, discR, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.97)";
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(m.x, cy, discR, 0, Math.PI * 2);
    ctx.lineWidth = 1;
    ctx.strokeStyle = m.dragging ? "#185FA5" : withAlpha(m.color, 0.45);
    ctx.stroke();

    const size = discR * 1.2;
    const k = size / ICON_VIEWBOX;
    const half = ICON_VIEWBOX / 2;
    ctx.save();
    ctx.translate(m.x, cy);
    ctx.scale(k, k);
    ctx.translate(-half, -half);
    ctx.fillStyle = m.dragging ? "#185FA5" : m.color;
    ctx.fill(icon);
    ctx.restore();
  } else {
    ctx.beginPath();
    ctx.arc(m.x, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.lineWidth = m.dragging ? 2.5 : 2;
    ctx.strokeStyle = m.dragging ? "#185FA5" : "#ffffff";
    ctx.stroke();
  }

  if (m.selected || m.dragging) {
    ctx.beginPath();
    ctx.arc(m.x, cy, r + 7, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(m.color, 0.5);
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
  return true;
}
