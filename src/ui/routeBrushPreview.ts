/** 路线笔刷缩略图：用同一套 dash/衬底/箭头词表画一条小 S 线。
 *  不依赖地图视图，面板里的 12 张卡片共用它。 */
import type { RouteBrush, RouteBrushSpec } from "../index/routeBrushes";

function dashOf(spec: RouteBrushSpec): number[] {
  switch (spec.dash) {
    case "dashed": return [9, 6];
    case "dotted": return [1.5, 5];
    case "dashdot": return [12, 4, 3, 4];
    case "longdash": return [18, 8];
    case "sparse": return [2, 10];
    case "custom": return spec.dashPattern?.length ? spec.dashPattern : [10, 4];
    default: return [];
  }
}

function arrow(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, color: string, size: number, shape: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(0.9, size * 0.24);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  if (shape === "open") {
    ctx.beginPath();
    ctx.moveTo(-size * 0.55, -size * 0.6);
    ctx.lineTo(0, 0);
    ctx.lineTo(-size * 0.55, size * 0.6);
    ctx.stroke();
  } else if (shape === "barb") {
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.62, size * 0.7);
    ctx.lineTo(-size * 0.28, 0);
    ctx.lineTo(-size * 0.62, -size * 0.7);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.62, size * 0.62);
    ctx.lineTo(-size * 0.36, 0);
    ctx.lineTo(-size * 0.62, -size * 0.62);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function lighten(hex: string, t: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = m[1];
  const v = [0, 2, 4].map((i) => Math.round(parseInt(n.slice(i, i + 2), 16) + (255 - parseInt(n.slice(i, i + 2), 16)) * t));
  return `#${v.map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function drawRouteBrushPreview(canvas: HTMLCanvasElement, brush: RouteBrush, opts: { color?: string; width?: number; height?: number } = {}) {
  const W = opts.width ?? 240;
  const H = opts.height ?? 80;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const spec = brush.spec;
  const dark = document.body.classList.contains("theme-dark");
  const baseColor = spec.color === "auto" ? opts.color ?? "#8c6d4f" : spec.color;
  const color = dark ? lighten(baseColor, 0.2) : baseColor;

  // 极淡的参考网格
  ctx.save();
  ctx.strokeStyle = "rgba(120,120,120,0.28)";
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 0.6;
  ctx.setLineDash([1, 5]);
  for (let x = 22; x < W; x += 34) {
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x, H - 10);
    ctx.stroke();
  }
  ctx.restore();

  const p0 = { x: 12, y: H * 0.76 };
  const p1 = { x: W * 0.48, y: H * 0.22 };
  const p2 = { x: W - 14, y: H * 0.4 };
  const path = new Path2D();
  path.moveTo(p0.x, p0.y);
  path.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);

  const dash = dashOf(spec);
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (spec.glow > 0) {
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, spec.width) + spec.glow * 1.6;
    ctx.setLineDash(dash);
    ctx.stroke(path);
    ctx.restore();
  }
  if (spec.casing !== false) {
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = dark ? "rgba(20,25,29,0.9)" : "rgba(255,255,255,0.72)";
    ctx.lineWidth = Math.max(1, spec.width) + 2.4;
    ctx.setLineDash(dash);
    ctx.stroke(path);
    ctx.restore();
  }
  ctx.globalAlpha = spec.opacity ?? 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, spec.width);
  ctx.setLineDash(dash);
  ctx.stroke(path);
  ctx.restore();

  // 端点 + 箭头（缩略图只画终点，重复箭头画两枚示意）
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(p0.x, p0.y, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(p2.x, p2.y, 1.8, 0, Math.PI * 2);
  ctx.fill();
  const size = 4 + spec.width * 1.5;
  if (spec.arrow === "end" || spec.arrow === "both" || spec.arrowShape === "repeat") {
    arrow(ctx, p2.x, p2.y, Math.atan2(p2.y - p1.y, p2.x - p1.x), color, size, spec.arrowShape === "repeat" ? "tri" : spec.arrowShape);
  }
  if (spec.arrow === "start" || spec.arrow === "both") {
    arrow(ctx, p0.x, p0.y, Math.atan2(p0.y - p1.y, p0.x - p1.x), color, size, spec.arrowShape === "repeat" ? "tri" : spec.arrowShape);
  }
  if (spec.arrowShape === "repeat" || (spec.arrowSpacing || 0) > 0) {
    for (const t of [0.34, 0.66]) {
      const mt = 1 - t;
      const x = mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x;
      const y = mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y;
      const dx = 2 * mt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x);
      const dy = 2 * mt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y);
      arrow(ctx, x, y, Math.atan2(dy, dx), color, size * 0.72, "tri");
    }
  }
  ctx.restore();
}
