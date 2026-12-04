/** 路线外观效果：流动（pulse/dash/particles）与纹理（rail/wake/foot/ember）。
 *
 *  从 RoutesRenderer 里抽出来，让老路线与绘制骨架共用同一套实现——
 *  否则「老路线能画纹理、线不能」会变成两套要各自维护的绘制逻辑。
 *  入参只依赖屏幕点集（ClipSub）与几个宿主能力，不绑 FangyuRoute。
 */

import type { ClipSub } from "./routeClip";
import { walkSamples } from "./routeClip";

export interface RouteFxStyle {
  color: string;
  width: number;
  dash: string;
  flow?: number;
  flowMode?: string;
  texture?: string;
}

export interface RouteFxCtx {
  /** 流动相位（宿主每帧递增） */
  flowPhase: number;
  hexA(hex: string, a: number): string;
  /** 该屏幕点当前是否可见（球面背面 / 裁剪外返回 false） */
  visible(pt: { x: number; y: number }): boolean;
}

/** 流动效果。`subs` 已按视口裁剪；相位从整条线累计。 */
export function drawRouteFlow(
  ctx: CanvasRenderingContext2D,
  subs: ClipSub[],
  style: RouteFxStyle,
  alpha: number,
  fx: RouteFxCtx
): void {
  if (!style.flow || style.flow <= 0 || style.flowMode === "none" || !style.flowMode) return;
  if (style.flowMode === "pulse") {
    // 整条线上跑一个光点
    const all = subs.flatMap((s) => s.pts);
    if (all.length < 2) return;
    let total = 0;
    for (let i = 1; i < all.length; i++) total += Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y);
    if (total <= 0.001) return;
    let target = total * ((fx.flowPhase * 0.006) % 1);
    let at = all[0];
    for (let i = 1; i < all.length; i++) {
      const d = Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y);
      if (target <= d) {
        const t = d > 0 ? target / d : 0;
        at = { x: all[i - 1].x + (all[i].x - all[i - 1].x) * t, y: all[i - 1].y + (all[i].y - all[i - 1].y) * t };
        break;
      }
      target -= d;
      at = all[i];
    }
    if (!fx.visible(at)) return;
    const r = 8 + style.width * 2.2;
    const grad = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, r);
    grad.addColorStop(0, fx.hexA(style.color, 0.55 * alpha));
    grad.addColorStop(0.45, fx.hexA(style.color, 0.18 * alpha));
    grad.addColorStop(1, fx.hexA(style.color, 0));
    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(at.x, at.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (style.flowMode === "dash" && style.dash !== "solid") return;
  ctx.save();
  ctx.fillStyle = style.color;
  const step = style.flowMode === "particles" ? 15 : 25;
  for (const s of walkSamples(subs, step)) {
    if (!fx.visible({ x: s.x, y: s.y })) continue;
    const offset = ((fx.flowPhase * style.flow * 0.22 + s.index * 7) % 13) - 6.5;
    const nx = Math.cos(s.angle + Math.PI / 2) * offset * (style.flowMode === "particles" ? 1 : 0.45);
    const ny = Math.sin(s.angle + Math.PI / 2) * offset * (style.flowMode === "particles" ? 1 : 0.45);
    ctx.globalAlpha = 0.58 * alpha;
    ctx.beginPath();
    ctx.arc(s.x + nx, s.y + ny, style.flowMode === "particles" ? 1.0 : 1.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** 纹理效果：铁轨枕木 / 船尾迹 / 脚印 / 火星。 */
export function drawRouteTexture(
  ctx: CanvasRenderingContext2D,
  subs: ClipSub[],
  style: RouteFxStyle,
  alpha: number,
  fx: RouteFxCtx
): void {
  if (!style.texture || style.texture === "none") return;
  ctx.save();
  ctx.strokeStyle = style.color;
  ctx.fillStyle = style.color;
  if (style.texture === "rail") {
    ctx.globalAlpha = 0.46 * alpha;
    ctx.lineWidth = 0.85;
    for (const s of walkSamples(subs, 9)) {
      if (!fx.visible({ x: s.x, y: s.y })) continue;
      const nx = Math.cos(s.angle + Math.PI / 2) * 3.2;
      const ny = Math.sin(s.angle + Math.PI / 2) * 3.2;
      ctx.beginPath();
      ctx.moveTo(s.x - nx, s.y - ny);
      ctx.lineTo(s.x + nx, s.y + ny);
      ctx.stroke();
    }
  } else if (style.texture === "wake") {
    ctx.globalAlpha = 0.25 * alpha;
    ctx.lineWidth = 0.9;
    ctx.setLineDash([3, 7]);
    ctx.lineDashOffset = -fx.flowPhase * 0.8;
    for (const s of walkSamples(subs, 7)) {
      if (!fx.visible({ x: s.x, y: s.y })) continue;
      const nx = Math.cos(s.angle + Math.PI / 2) * 5;
      const ny = Math.sin(s.angle + Math.PI / 2) * 5;
      ctx.beginPath();
      ctx.moveTo(s.x + nx, s.y + ny);
      ctx.lineTo(s.x + nx + Math.cos(s.angle) * 1.4, s.y + ny + Math.sin(s.angle) * 1.4);
      ctx.stroke();
    }
  } else if (style.texture === "foot") {
    ctx.globalAlpha = 0.33 * alpha;
    for (const s of walkSamples(subs, 13)) {
      if (!fx.visible({ x: s.x, y: s.y })) continue;
      const side = s.index % 2 ? 1 : -1;
      const nx = Math.cos(s.angle + Math.PI / 2) * side * 2.4;
      const ny = Math.sin(s.angle + Math.PI / 2) * side * 2.4;
      ctx.save();
      ctx.translate(s.x + nx, s.y + ny);
      ctx.rotate(s.angle);
      ctx.beginPath();
      ctx.ellipse(0, 0, 1.05, 2.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else if (style.texture === "ember") {
    for (const s of walkSamples(subs, 11)) {
      if (!fx.visible({ x: s.x, y: s.y })) continue;
      const seed = Math.sin(s.index * 127.1) * 43758.5453;
      const rnd = seed - Math.floor(seed);
      const nx = Math.cos(s.angle + Math.PI / 2) * (rnd - 0.5) * 9;
      const ny = Math.sin(s.angle + Math.PI / 2) * (rnd - 0.5) * 9;
      ctx.globalAlpha = (0.28 + rnd * 0.38) * alpha;
      ctx.fillStyle = rnd > 0.55 ? "#e3a06c" : style.color;
      ctx.beginPath();
      ctx.arc(s.x + nx, s.y + ny, 0.7 + rnd * 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}
