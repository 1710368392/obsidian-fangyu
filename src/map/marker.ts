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
  /** 权重决定基础半径（层样式给了 size 就以它为准） */
  weight: number;
  /** 图标路径；太小或没配就不画图标，退回实心形状 */
  icon?: Path2D | null;
  /** 图标的 viewBox 宽（内置 256，导入的 SVG 常见 24）。缺省按 256 处理 */
  iconVb?: number;
  /** 层样式：形状（默认圆） */
  shape?: "circle" | "square" | "diamond" | "triangle";
  /** 层样式：半径直接覆盖（px） */
  size?: number;
  /** 层样式：是否画外圈描边（默认画；false = 光板） */
  stroke?: boolean;
  selected?: boolean;
  dragging?: boolean;
  /** 低帧率降级时关掉光环 */
  auraEnabled?: boolean;
}

/** 形状路径：以 (x, y) 为中心、外接半径 r。调用方负责 beginPath。 */
function traceShape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  shape: NonNullable<MarkerDraw["shape"]>
): void {
  if (shape === "circle") {
    ctx.arc(x, y, r, 0, Math.PI * 2);
    return;
  }
  if (shape === "square") {
    const s = r * 0.88; // 方片视觉重量与圆对齐（面积近似）
    ctx.rect(x - s, y - s, s * 2, s * 2);
    return;
  }
  if (shape === "diamond") {
    ctx.moveTo(x, y - r * 1.1);
    ctx.lineTo(x + r * 1.1, y);
    ctx.lineTo(x, y + r * 1.1);
    ctx.lineTo(x - r * 1.1, y);
    ctx.closePath();
    return;
  }
  // triangle：等边、尖朝上
  const t = r * 1.18;
  ctx.moveTo(x, y - t);
  ctx.lineTo(x + t * 0.866, y + t * 0.5);
  ctx.lineTo(x - t * 0.866, y + t * 0.5);
  ctx.closePath();
}

/** @returns 是否真的画了（调用方用它统计 drawn） */
export function drawMarker(ctx: CanvasRenderingContext2D, m: MarkerDraw): boolean {
  const base = m.size ?? clamp(4.4 + 2.2 * m.weight, 4.4, 12);
  const r = (m.selected || m.dragging ? base + 3 : base) * m.scale;
  const cy = m.y + m.lift;
  const shape = m.shape ?? "circle";
  const stroked = m.stroke !== false;

  // R2.1 低 alpha 降级（B3）：< 0.28 只画一个小实心圆——白盘、阴影、图标、光环
  // 在这个透明度下本来就看不见，只是把地弄脏（东部一团灰的来源）。
  // 选中/拖拽不降级：那是状态，必须看得见。
  if (m.alpha < 0.28 && !m.selected && !m.dragging) {
    ctx.save();
    ctx.globalAlpha = m.alpha;
    ctx.beginPath();
    ctx.arc(m.x, cy, Math.max(1, r * 0.55), 0, Math.PI * 2);
    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.restore();
    return true;
  }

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

    // 层样式 stroke=false：只留白底与剪影，不画彩环（「描边」关）
    if (stroked) {
      ctx.beginPath();
      ctx.arc(m.x, cy, discR, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = m.dragging ? "#185FA5" : withAlpha(m.color, 0.45);
      ctx.stroke();
    }

    const size = discR * 1.2;
    // 自定义图标的 viewBox 可能不是 256：按它自己的坐标系缩放，否则会画到天上去
    const vb = m.iconVb && m.iconVb > 0 ? m.iconVb : ICON_VIEWBOX;
    const k = size / vb;
    const half = vb / 2;
    ctx.save();
    ctx.translate(m.x, cy);
    ctx.scale(k, k);
    ctx.translate(-half, -half);
    ctx.fillStyle = m.dragging ? "#185FA5" : m.color;
    ctx.fill(icon);
    ctx.restore();
  } else {
    ctx.beginPath();
    traceShape(ctx, m.x, cy, r, shape);
    ctx.fillStyle = m.color;
    ctx.fill();
    // 层样式 stroke=false：实心形状不描白边（选中/拖拽时的蓝边保留，是状态不是装饰）
    if (stroked || m.dragging) {
      ctx.lineWidth = m.dragging ? 2.5 : 2;
      ctx.strokeStyle = m.dragging ? "#185FA5" : "#ffffff";
      ctx.stroke();
    }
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
