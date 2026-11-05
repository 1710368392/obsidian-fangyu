import { FangyuRoute } from "../../index/placeIndex";
import { DockLayer } from "../../settings";
import type { Engagement, EngagementSide } from "../../scene/types";
import { gcAngleDeg, gcPointAt } from "../../geo/greatcircle";
import { slicePolyline } from "../../geo/polyline";
import { clipPolylineToDisk, globeRadius } from "../globe";
import { HALO_TEXT, ROUTE_CASING } from "../palette";
import type FangyuPlugin from "../../main";

export interface RoutesScreenPoint {
  x: number;
  y: number;
  visible?: boolean;
}

interface RouteDrawStyle {
  color: string;
  dash: string;
  dashPattern?: number[];
  width: number;
  flow: number;
  flowMode?: string;
  taper?: number;
  opacity?: number;
  casing?: boolean;
  glow?: number;
  arrow?: string;
  arrowShape?: string;
  arrowSpacing?: number;
  texture?: string;
}

function walkPath(pts: Array<{ x: number; y: number }>, step: number, cb: (x: number, y: number, angle: number, i: number) => void): void {
  let carry = 0;
  let index = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.001) continue;
    let d = carry;
    while (d < len) {
      const t = d / len;
      cb(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, Math.atan2(b.y - a.y, b.x - a.x), index++);
      d += step;
    }
    carry = d - len;
  }
}

function pointAtRatio(pts: Array<{ x: number; y: number }>, ratio: number): { x: number; y: number; angle: number } | null {
  if (!pts.length) return null;
  if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, angle: 0 };
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  if (total <= 0.001) return { x: pts[0].x, y: pts[0].y, angle: 0 };
  let target = total * Math.max(0, Math.min(1, ratio));
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (target <= d || i === pts.length - 1) {
      const t = d > 0 ? Math.max(0, Math.min(1, target / d)) : 0;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    target -= d;
  }
  const last = pts[pts.length - 1];
  return { x: last.x, y: last.y, angle: 0 };
}

/** 平滑折线：两点之间用二次贝塞尔鼓一道弧，曲度 0 = 原折线。
 *  抽成纯函数，渲染与命中测试共用同一份几何。 */
function curveRoutePoints(pts: RoutesScreenPoint[], curve: number): RoutesScreenPoint[] {
  if (curve <= 0.01 || pts.length < 2) return pts;
  const out: RoutesScreenPoint[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) {
      out.push(b);
      continue;
    }
    const nx = -dy / len;
    const ny = dx / len;
    const cx = (a.x + b.x) / 2 + nx * len * curve * 0.42;
    const cy = (a.y + b.y) / 2 + ny * len * curve * 0.42;
    const steps = 20;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const u = 1 - t;
      out.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
    }
  }
  return out;
}

/** 路线站 → 屏幕折线（长距离段走大圆，短段走曲线预设）。
 *  fallback 是已投影的站（球模式可能已滤掉背面），长度不一致时退回它。 */
export function buildRouteScreenPoints(
  stops: Array<{ gLat: number; gLng: number }>,
  curve: number,
  fallback: RoutesScreenPoint[],
  project: (pt: { gLng: number; gLat: number }) => RoutesScreenPoint
): RoutesScreenPoint[] {
  if (stops.length < 2 || fallback.length !== stops.length) return curveRoutePoints(fallback, curve);
  const out: RoutesScreenPoint[] = [project(stops[0])];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    const ang = gcAngleDeg(a.gLat, a.gLng, b.gLat, b.gLng);
    if (ang > 5) {
      const n = Math.max(2, Math.ceil(ang / 2));
      for (let k = 1; k <= n; k++) {
        const q = gcPointAt(a.gLat, a.gLng, b.gLat, b.gLng, k / n);
        out.push(project({ gLng: q.lng, gLat: q.lat }));
      }
    } else {
      const seg = curveRoutePoints([project(a), project(b)], curve);
      for (let k = 1; k < seg.length; k++) out.push(seg[k]);
    }
  }
  return out;
}

/** 路线 / 交战渲染的只读入口：播放头与路线状态留在视图，几何与画笔在这里。 */
export interface RoutesRenderCtx {
  plugin: FangyuPlugin;
  w: number;
  h: number;
  zoom: number;
  globeActive: boolean;
  year: number | null;
  activeRoute: string | null;
  routePlay: { path: string; progress: number } | null;
  stillExport: boolean;
  flowPhase: number;
  hiddenRoutes: Set<string>;
  project(pt: { gLng: number; gLat: number }): RoutesScreenPoint;
  routeColor(r: FangyuRoute): string;
  routeHidden(r: FangyuRoute): boolean;
  dockLayerOfRoute(r: FangyuRoute): DockLayer | null;
  routeProgress(r: FangyuRoute, y: number | null): number;
  /** 路线在本场的有效区间：片段覆盖优先，否则跟随笔记。 */
  routeRange(r: FangyuRoute): { start: number | null; end: number | null };
  routesForDraw(list: FangyuRoute[]): FangyuRoute[];
  colorOf(name: string): string;
  hexA(hex: string, a: number): string;
  ensureFlow(): void;
  /** 该站此刻有没有「可见标点」（有则让位给标点，不再叠站点标记）。
   *  实现在视图里，复用标点渲染的可见性/透明度口径，不另起一套。 */
  stopMarkerVisible(stop: { placeId?: string }): boolean;
}

/** 站点标记半径（px）：跟线宽走，并随缩放微调，钳在 [1.6, 5.6]。
 *  低缩放时是贴着线的小点，放大后仍是「站」而不是「城」。 */
function stopMarkRadius(zoom: number, width: number): number {
  const z = Math.min(1, Math.max(0, (zoom - 2) / 12));
  return Math.min(5.6, Math.max(1.6, (1.15 + width * 0.75) * (0.72 + 0.6 * z)));
}

class RoutesRenderer {
  constructor(private host: RoutesRenderCtx) {}

  routePolyline(
    stops: Array<{ gLat: number; gLng: number }>,
    curve: number,
    fallback: Array<{ x: number; y: number }>
  ): Array<{ x: number; y: number }> {
    return buildRouteScreenPoints(stops, curve, fallback, (pt) => this.host.project(pt));
  }

  curveRoute(pts: Array<{ x: number; y: number }>, curve: number) {
    return curveRoutePoints(pts, curve);
  }

  dashArray(style: RouteDrawStyle): number[] {
    switch (style.dash) {
      case "dashed": return [9, 6];
      case "dotted": return [1.5, 5];
      case "dashdot": return [12, 4, 3, 4];
      case "longdash": return [18, 8];
      case "sparse": return [2, 10];
      case "custom": return style.dashPattern && style.dashPattern.length ? style.dashPattern : [10, 4];
      default: return [];
    }
  }

  applyDash(ctx: CanvasRenderingContext2D, style: RouteDrawStyle) {
    const dash = this.dashArray(style);
    ctx.setLineDash(dash);
    ctx.lineDashOffset = 0;
    ctx.lineCap = style.dash === "dotted" || style.dash === "sparse" ? "round" : "butt";
  }

  drawArrowHead(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    color: string,
    size = 7,
    shape = "tri"
  ) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (shape === "open") {
      ctx.lineWidth = Math.max(0.9, size * 0.24);
      ctx.beginPath();
      ctx.moveTo(-size * 0.55, -size * 0.62);
      ctx.lineTo(0, 0);
      ctx.lineTo(-size * 0.55, size * 0.62);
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

  /** 路线挂靠的图层（按 图层名 或 类型名 匹配 DockLayer） */
  drawEngagements(ctx: CanvasRenderingContext2D) {
    if (this.host.stillExport || this.host.year == null) return;
    const y = this.host.year;
    // 第 0 方用路线自己的颜色，其余按序取对比色（最多四方，够了）
    const others = ["#7a4fa3", "#4a6b78", "#3f6b47"];
    for (const r of this.host.plugin.index.routes) {
      if (!r.engagements?.length || this.host.routeHidden(r)) continue;
      const base = this.host.routeColor(r);
      for (const eng of r.engagements) {
        eng.sides.forEach((side, i) => {
          const col = i === 0 ? base : others[(i - 1) % others.length];
          this.drawArmy(ctx, side, eng, col, i, eng.sides.length);
        });
        this.drawClash(ctx, eng, r.name);
      }
    }
    void y;
  }

  /** 折线上按弧长比例取位置与朝向 */
  armyAt(
    pts: Array<{ x: number; y: number; visible?: boolean }>,
    p: number
  ): { pos: { x: number; y: number; visible?: boolean }; ang: number } {
    const segs: number[] = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segs.push(d);
      total += d;
    }
    if (total <= 0 || pts.length < 2) return { pos: pts[0], ang: 0 };
    let L = total * Math.max(0, Math.min(1, p));
    for (let i = 0; i < segs.length; i++) {
      if (L <= segs[i] || i === segs.length - 1) {
        const t = segs[i] > 0 ? Math.min(1, L / segs[i]) : 1;
        const a = pts[i];
        const b = pts[i + 1];
        return {
          pos: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, visible: a.visible && b.visible !== false },
          ang: Math.atan2(b.y - a.y, b.x - a.x),
        };
      }
      L -= segs[i];
    }
    return { pos: pts[pts.length - 1], ang: 0 };
  }

  /** 球面模式：只在球盘内的元素才画 */
  inDisk(p: { x: number; y: number }): boolean {
    if (!this.host.globeActive) return true;
    const R = globeRadius(this.host.zoom);
    return (p.x - this.host.w / 2) ** 2 + (p.y - this.host.h / 2) ** 2 <= R * R + 1;
  }

  drawArmy(
    ctx: CanvasRenderingContext2D,
    side: EngagementSide,
    eng: Engagement,
    color: string,
    idx: number,
    count: number
  ) {
    const y = this.host.year!;
    if (y < side.start - 1e-6) return;
    const span = Math.max(0.2, side.end - side.start);
    const p = Math.min(1, (y - side.start) / span);
    const done = y >= side.end;
    // 败方在命中后 0.6 年开始消散，2 年内散尽
    const fade =
      side.outcome === "lose"
        ? Math.max(0, 1 - Math.max(0, (y - eng.clash - 0.6) / 2))
        : 1;
    if (fade <= 0.02) return;

    const pts = side.path.map((s) => this.host.project({ gLat: s.gLat, gLng: s.gLng }));
    if (!pts.length) return;
    const stationary = pts.length === 1; // 只有一个站 = 守军，原地驻扎
    const head = stationary ? pts[0] : this.armyAt(pts, p).pos;
    const ang = stationary ? -Math.PI / 2 : this.armyAt(pts, p).ang;
    if (head.visible === false || !this.inDisk(head)) return;

    // 抖动只用世界年：同一帧导出两次必须一样
    const ph = y * 137.5 + idx * 91.7 + side.name.length * 7.3;
    const shake = done && y < eng.clash + 0.9 ? (1 - (y - eng.clash) / 0.9) * 2.2 : 0;
    const jx = shake ? Math.sin(ph) * shake : 0;
    const jy = shake ? Math.cos(ph * 1.13) * shake : 0;

    // 多方在法线两侧排开，否则汇合后只看得见一支
    const off = (idx - (count - 1) / 2) * 11;
    const HX = head.x + jx + Math.cos(ang + Math.PI / 2) * off;
    const HY = head.y + jy + Math.sin(ang + Math.PI / 2) * off;

    ctx.save();
    ctx.globalAlpha = fade;

    // 尾随兵点：沿路径回退，越靠后越淡。
    // 兵种差异：骑 = 椭圆（像奔马的人列）+ 箭头后两条速度线；水 = 短划（尾迹）
    if (!stationary) {
      const cav = side.kind === "cavalry";
      const navy = side.kind === "navy";
      for (let k = 1; k <= 6; k++) {
        const q = this.armyAt(pts, Math.max(0, p - k * 0.021)).pos;
        if (q.visible === false || !this.inDisk(q)) continue;
        const wob = Math.sin(ph + k * 1.7) * 1.6;
        const nx = Math.cos(ang + Math.PI / 2) * ((k % 2 ? 1 : -1) * (3 + k) * 0.5 + wob);
        const ny = Math.sin(ang + Math.PI / 2) * ((k % 2 ? 1 : -1) * (3 + k) * 0.5 + wob);
        const px = q.x + nx;
        const py = q.y + ny;
        ctx.fillStyle = color;
        ctx.globalAlpha = fade * (0.6 - k * 0.07);
        if (navy) {
          // 尾迹：沿行进方向的短划
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.fillRect(-2.4, -0.6, 4.8, 1.2);
          ctx.restore();
        } else if (cav) {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.ellipse(0, 0, k > 4 ? 1.6 : 2.2, k > 4 ? 0.9 : 1.2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, k > 4 ? 1.2 : 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = fade;

      // 骑兵速度线：箭头后方的两条平行短线，长度随进度轻微呼吸
      if (cav && p < 0.999) {
        const L = 9 + Math.sin(ph * 0.7) * 1.6;
        ctx.save();
        ctx.globalAlpha = fade * 0.55;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        for (const sgn of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(HX - Math.cos(ang) * 7 + Math.cos(ang + Math.PI / 2) * sgn * 4, HY - Math.sin(ang) * 7 + Math.sin(ang + Math.PI / 2) * sgn * 4);
          ctx.lineTo(HX - Math.cos(ang) * (7 + L) + Math.cos(ang + Math.PI / 2) * sgn * 4, HY - Math.sin(ang) * (7 + L) + Math.sin(ang + Math.PI / 2) * sgn * 4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 箭头本体（骑兵大一号，水军压扁）
    const s = side.kind === "cavalry" ? 8 : side.kind === "navy" ? 6 : 7;
    ctx.save();
    ctx.translate(HX, HY);
    ctx.rotate(ang + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.72, s * 0.75);
    ctx.lineTo(0, s * 0.35);
    ctx.lineTo(-s * 0.72, s * 0.75);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = HALO_TEXT;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 番号：败方放下面，避免和胜方叠成一片
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";
    ctx.globalAlpha = fade * 0.9;
    ctx.fillStyle = color;
    ctx.fillText(side.name, HX, HY + (side.outcome === "lose" ? 20 : -13));
    ctx.restore();
  }

  /** 会战冲击：三圈环 + 12 道火星 + 战名 */
  drawClash(ctx: CanvasRenderingContext2D, eng: Engagement, label: string) {
    const y = this.host.year!;
    const dt = y - eng.clash;
    if (dt < 0 || dt > 2.6) return;
    const last = eng.sides[eng.sides.length - 1];
    const end = last.path[last.path.length - 1];
    const tgt = this.host.project({ gLat: end.gLat, gLng: end.gLng });
    if (tgt.visible === false || !this.inDisk(tgt)) return;

    const k = Math.min(1, dt / 1.6);
    for (let i = 0; i < 3; i++) {
      const t = Math.min(1, (dt + i * 0.18) / 1.4);
      if (t >= 1) continue;
      ctx.beginPath();
      ctx.arc(tgt.x, tgt.y, 6 + t * (44 + i * 10), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(176,58,46,${0.55 * (1 - t)})`;
      ctx.lineWidth = 1.6 * (1 - t) + 0.5;
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.26;
      const sp = 26 + (i % 4) * 9;
      const r0 = 6 + sp * k;
      ctx.beginPath();
      ctx.moveTo(tgt.x + Math.cos(a) * (r0 - 7), tgt.y + Math.sin(a) * (r0 - 7));
      ctx.lineTo(tgt.x + Math.cos(a) * r0, tgt.y + Math.sin(a) * r0);
      ctx.strokeStyle = `rgba(190,72,38,${0.85 * (1 - k)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.font = "500 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = `rgba(122,42,34,${0.95 * (1 - k * 0.7)})`;
    ctx.fillText(label, tgt.x, tgt.y + 28);
  }

  drawRoutes(ctx: CanvasRenderingContext2D) {
    // z 序：先按分组 order 升序、再按组内 routeOrder 升序——后画的压住先画的
    const routes = this.host.routesForDraw(this.host.plugin.index.routes.filter((r) => !this.host.routeHidden(r)));
    if (!routes.length) return;
    this.host.ensureFlow();

    for (const r of routes) this.drawOneRoute(ctx, r);
  }

  /** 栈序交错（16 号 PS 结构 · 地基②）：点模式把点线合并成一棵 z 序栈逐行画。
   *  聚合模式（气泡）维持「线先气泡后」——气泡本来就该压线；
   *  点模式下显式 stackOrder（面板拖行写入）绝对优先，缺省秩与旧顺序
   *  逐像素一致（路线整体在下、标点按索引在上），本批不改观感。 */
  private routeStyle(r: FangyuRoute, seg: number | null): RouteDrawStyle {
    const so = seg == null ? undefined : r.segStyles?.[seg];
    return {
      color: so?.color ?? this.host.routeColor(r),
      dash: String(so?.dash ?? r.dash ?? "solid"),
      dashPattern: so?.dashPattern ?? r.dashPattern,
      width: so?.width ?? r.width ?? 2,
      flow: so?.flow ?? r.flow ?? 0,
      flowMode: so?.flowMode ?? r.flowMode ?? "dash",
      taper: so?.taper ?? r.taper ?? 0,
      opacity: so?.opacity ?? r.opacity ?? 1,
      casing: so?.casing ?? r.casing !== false,
      glow: so?.glow ?? r.glow ?? 0,
      arrow: so?.arrow ?? r.arrow ?? "end",
      arrowShape: so?.arrowShape ?? r.arrowShape ?? "tri",
      arrowSpacing: so?.arrowSpacing ?? r.arrowSpacing ?? 0,
      texture: so?.texture ?? r.texture ?? "none",
    };
  }

  private strokePath(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, width: number, color: string) {
    if (pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  private drawTapered(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, style: RouteDrawStyle, alpha: number) {
    if (pts.length < 2) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = style.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < pts.length; i++) {
      const t = i / (pts.length - 1);
      ctx.lineWidth = Math.max(0.55, style.width * (1 - (style.taper || 0) * t));
      ctx.beginPath();
      ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
      ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawFlow(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, style: RouteDrawStyle, alpha: number) {
    if (!style.flow || style.flow <= 0 || style.flowMode === "none") return;
    if (style.flowMode === "pulse") {
      const at = pointAtRatio(pts, (this.host.flowPhase * 0.006) % 1);
      if (!at || !this.inDisk(at)) return;
      const r = 8 + style.width * 2.2;
      const grad = ctx.createRadialGradient(at.x, at.y, 0, at.x, at.y, r);
      grad.addColorStop(0, this.host.hexA(style.color, 0.55 * alpha));
      grad.addColorStop(0.45, this.host.hexA(style.color, 0.18 * alpha));
      grad.addColorStop(1, this.host.hexA(style.color, 0));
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
    walkPath(pts, step, (x, y, angle, i) => {
      if (!this.inDisk({ x, y })) return;
      const offset = ((this.host.flowPhase * style.flow * 0.22 + i * 7) % 13) - 6.5;
      const nx = Math.cos(angle + Math.PI / 2) * offset * (style.flowMode === "particles" ? 1 : 0.45);
      const ny = Math.sin(angle + Math.PI / 2) * offset * (style.flowMode === "particles" ? 1 : 0.45);
      ctx.globalAlpha = 0.58 * alpha;
      ctx.beginPath();
      ctx.arc(x + nx, y + ny, style.flowMode === "particles" ? 1.0 : 1.35, 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.restore();
  }

  private drawTexture(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, style: RouteDrawStyle, alpha: number) {
    if (!style.texture || style.texture === "none") return;
    ctx.save();
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    if (style.texture === "rail") {
      ctx.globalAlpha = 0.46 * alpha;
      ctx.lineWidth = 0.85;
      walkPath(pts, 9, (x, y, angle) => {
        if (!this.inDisk({ x, y })) return;
        const nx = Math.cos(angle + Math.PI / 2) * 3.2;
        const ny = Math.sin(angle + Math.PI / 2) * 3.2;
        ctx.beginPath();
        ctx.moveTo(x - nx, y - ny);
        ctx.lineTo(x + nx, y + ny);
        ctx.stroke();
      });
    } else if (style.texture === "wake") {
      ctx.globalAlpha = 0.25 * alpha;
      ctx.lineWidth = 0.9;
      ctx.setLineDash([3, 7]);
      ctx.lineDashOffset = -this.host.flowPhase * 0.8;
      walkPath(pts, 7, (x, y, angle) => {
        if (!this.inDisk({ x, y })) return;
        const nx = Math.cos(angle + Math.PI / 2) * 5;
        const ny = Math.sin(angle + Math.PI / 2) * 5;
        ctx.beginPath();
        ctx.moveTo(x + nx, y + ny);
        ctx.lineTo(x + nx + Math.cos(angle) * 1.4, y + ny + Math.sin(angle) * 1.4);
        ctx.stroke();
      });
    } else if (style.texture === "foot") {
      ctx.globalAlpha = 0.33 * alpha;
      walkPath(pts, 13, (x, y, angle, i) => {
        if (!this.inDisk({ x, y })) return;
        const side = i % 2 ? 1 : -1;
        const nx = Math.cos(angle + Math.PI / 2) * side * 2.4;
        const ny = Math.sin(angle + Math.PI / 2) * side * 2.4;
        ctx.save();
        ctx.translate(x + nx, y + ny);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, 1.05, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    } else if (style.texture === "ember") {
      walkPath(pts, 11, (x, y, angle, i) => {
        if (!this.inDisk({ x, y })) return;
        const seed = Math.sin(i * 127.1) * 43758.5453;
        const rnd = seed - Math.floor(seed);
        const nx = Math.cos(angle + Math.PI / 2) * (rnd - 0.5) * 9;
        const ny = Math.sin(angle + Math.PI / 2) * (rnd - 0.5) * 9;
        ctx.globalAlpha = (0.28 + rnd * 0.38) * alpha;
        ctx.fillStyle = rnd > 0.55 ? "#e3a06c" : style.color;
        ctx.beginPath();
        ctx.arc(x + nx, y + ny, 0.7 + rnd * 1.2, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    ctx.restore();
  }

  private drawStyledPath(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, style: RouteDrawStyle, alpha: number) {
    if (pts.length < 2) return;
    const a = alpha * (style.opacity ?? 1);
    const width = Math.max(0.7, style.width);
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    if (style.glow && style.glow > 0) {
      ctx.save();
      ctx.globalAlpha = a * 0.17;
      this.applyDash(ctx, style);
      this.strokePath(ctx, pts, width + style.glow * 2.1, style.color);
      ctx.restore();
    }

    if (style.casing !== false) {
      ctx.save();
      ctx.globalAlpha = a * 0.9;
      this.applyDash(ctx, style);
      this.strokePath(ctx, pts, width + 2.4, ROUTE_CASING);
      ctx.restore();
    }

    if ((style.taper || 0) > 0 && style.dash === "solid") {
      this.drawTapered(ctx, pts, style, a);
    } else {
      ctx.save();
      ctx.globalAlpha = a;
      this.applyDash(ctx, style);
      if (style.flow > 0 && style.flowMode !== "none" && style.dash !== "solid") {
        ctx.lineDashOffset = -this.host.flowPhase * style.flow * 0.9;
      }
      this.strokePath(ctx, pts, width, style.color);
      ctx.restore();
    }

    this.drawFlow(ctx, pts, style, a);
    this.drawTexture(ctx, pts, style, a);
    ctx.restore();
  }

  private drawArrowheads(
    ctx: CanvasRenderingContext2D,
    pts: Array<{ x: number; y: number }>,
    style: RouteDrawStyle,
    alpha: number,
    allowEnd = true
  ) {
    if (pts.length < 2 || style.arrow === "none") return;
    const color = this.host.hexA(style.color, alpha);
    const size = 5 + style.width * 2.2;
    const shape = style.arrowShape === "repeat" ? "tri" : style.arrowShape || "tri";
    if ((style.arrowSpacing || 0) > 0 || style.arrowShape === "repeat") {
      const gap = Math.max(28, style.arrowSpacing || 54);
      walkPath(pts, gap, (x, y, angle, i) => {
        if (i === 0 || !this.inDisk({ x, y })) return;
        this.drawArrowHead(ctx, x, y, angle, color, size * 0.72, "tri");
      });
    }
    if ((style.arrow === "end" || style.arrow === "both") && allowEnd) {
      const tail = pts[pts.length - 1];
      const before = pts[pts.length - 2] || pts[0];
      if (this.inDisk(tail)) {
        this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), color, size, shape);
      }
    }
    if (style.arrow === "start" || style.arrow === "both") {
      const head = pts[0];
      const second = pts[1] || pts[pts.length - 1];
      if (this.inDisk(head)) {
        this.drawArrowHead(ctx, head.x, head.y, Math.atan2(head.y - second.y, head.x - second.x), color, size, shape);
      }
    }
  }

  private drawRouteLabel(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>, r: FangyuRoute, color: string) {
    if (!r.label || pts.length < 2) return;
    const at = pointAtRatio(pts, 0.5);
    if (!at || !this.inDisk(at)) return;
    let angle = at.angle;
    if (Math.cos(angle) < 0) angle += Math.PI;
    ctx.save();
    ctx.translate(at.x, at.y);
    ctx.rotate(angle);
    ctx.font = '600 10.5px "Songti SC", "Noto Serif SC", "Source Han Serif SC", serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.lineWidth = 3;
    ctx.strokeStyle = HALO_TEXT;
    ctx.lineJoin = "round";
    ctx.strokeText(r.name, 0, -4);
    ctx.fillStyle = color;
    ctx.fillText(r.name, 0, -4);
    ctx.restore();
  }

  /** 停靠站标记（`站点标记`）：画在每一站的位置上，颜色/粗细/透明度跟随路线样式。
   *  只复用 drawOneRoute 已经投影好的锚点，不额外投影一遍——大量路线时这是主要开销。
   *  站 i 归属「站 i-1 → i」那一段；首站没有入站段，跟第 0 段走。
   *  画在路线之后、箭头之前：端点箭头不会被标记盖掉；选中手柄与交战队都在
   *  drawStack 之后绘制，仍然压在最上面。 */
  private drawStopMarks(
    ctx: CanvasRenderingContext2D,
    anchors: RoutesScreenPoint[],
    r: FangyuRoute,
    showProgress: boolean,
    growOnly: boolean
  ) {
    if (r.stopMarks === false) return;
    for (let i = 0; i < r.stops.length && i < anchors.length; i++) {
      const a = anchors[i];
      if (!a || a.visible === false || !this.inDisk(a)) continue;
      // 这一站已经有可见标点：标记让位，别压在标点底盘上
      if (this.host.stopMarkerVisible(r.stops[i])) continue;
      // 故事态行进中只给已经抵达的站画标记，别把未来的停靠点提前剧透
      if (growOnly) {
        const at = r.stops[i].year ?? r.start;
        if (at != null && this.host.year != null && this.host.year < at - 1e-9) continue;
      }
      const seg = i > 0 ? i - 1 : 0;
      const so = r.segStyles?.[seg];
      if ((so?.stopMarks ?? r.stopMarks) === false) continue;
      const color = so?.color ?? this.host.routeColor(r);
      const width = so?.width ?? r.width ?? 2;
      const alpha = Math.min(1, Math.max(0.12, (so?.opacity ?? r.opacity ?? 1) * (showProgress ? 0.6 : 0.95)));
      const rad = stopMarkRadius(this.host.zoom, width);
      ctx.save();
      ctx.globalAlpha = alpha;
      // 纸色衬底先铺一档：压省界与深色纸上都读得出来
      ctx.beginPath();
      ctx.arc(a.x, a.y, rad + 1, 0, Math.PI * 2);
      ctx.fillStyle = ROUTE_CASING;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(a.x, a.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }
  }

  drawOneRoute(ctx: CanvasRenderingContext2D, r: FangyuRoute) {
    const rc = this.host.routeColor(r);
    const allAnchors = r.stops.map((s) => this.host.project(s));
    let anchors = allAnchors;
    if (this.host.globeActive) anchors = anchors.filter((a) => a.visible !== false);
    if (anchors.length < 2) return;
    const pts = this.routePolyline(r.stops, r.curve, anchors);
    const rl = this.host.dockLayerOfRoute(r);
    const traceActive = this.host.year != null && !!(rl?.routeTrace ?? rl?.role === "trace");
    const isActive = this.host.activeRoute === r.path || traceActive;
    const isLegacy = !!this.host.routePlay && this.host.routePlay.path === r.path;
    const rStart = this.host.routeRange(r).start;
    const rEnd = this.host.routeRange(r).end;
    const spanEnd = rStart != null ? (rEnd != null && rEnd > rStart ? rEnd : rStart + 1) : null;
    // 故事态：路线也听播放头。未出发不画，行进中只高亮走过的段，抵达后恢复整条。
    // 以前只有路线工作室的「播放这条」才生长；演出里路线一开场就全长铺着，
    // 未来的路提前剧透，和标点的出现节奏对不上。
    const storyMode = !!(this.host.plugin.settings.activeScene || "");
    const storyTimed = storyMode && rStart != null && this.host.year != null && spanEnd != null;
    if (storyTimed && this.host.year! < rStart! - 1e-9) return;
    const playing = isActive
      ? this.host.routeProgress(r, this.host.year)
      : isLegacy
        ? this.host.routePlay!.progress
        : storyTimed
          ? this.host.routeProgress(r, this.host.year)
          : 0;
    const inSpan =
      (isActive || storyTimed) &&
      this.host.year != null &&
      spanEnd != null &&
      this.host.year >= rStart! - 1e-9 &&
      this.host.year <= spanEnd + 1e-9;
    const showProgress = inSpan || isLegacy;
    const style = this.routeStyle(r, null);
    const baseAlpha = (showProgress ? 0.22 : r.flow ? 0.62 : 0.68) * (style.opacity ?? 1);

    const R = globeRadius(this.host.zoom);
    const clipPaths = (list: Array<{ x: number; y: number }>) =>
      this.host.globeActive ? clipPolylineToDisk(list, this.host.w / 2, this.host.h / 2, R) : [list];
    const inDisk = (p: { x: number; y: number }) =>
      !this.host.globeActive || (p.x - this.host.w / 2) ** 2 + (p.y - this.host.h / 2) ** 2 <= R * R + 1;
    const strokePaths = (list: Array<Array<{ x: number; y: number }>>) => {
      ctx.beginPath();
      for (const sub of list) {
        if (sub.length < 2) continue;
        ctx.moveTo(sub[0].x, sub[0].y);
        for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
      }
    };

    const perSeg = !showProgress && (r.segStyles?.some((x) => x && Object.keys(x).length > 0) ?? false);
    // 故事态行进中：只画走过的段，不先铺整条「未来路线」。
    // 抵达终点后恢复完整路线与箭头；进度只由世界年决定，导出帧也一样。
    const growOnly = storyTimed && inSpan;

    if (!growOnly) {
      if (!perSeg) {
        for (const sub of clipPaths(pts)) this.drawStyledPath(ctx, sub, style, showProgress ? 0.22 : r.flow ? 0.62 : 0.68);
      } else {
        for (let i = 0; i + 1 < r.stops.length; i++) {
          if (this.host.globeActive && (allAnchors[i].visible === false || allAnchors[i + 1].visible === false)) continue;
          const segStyle = this.routeStyle(r, i);
          const segPts = this.routePolyline([r.stops[i], r.stops[i + 1]], r.curve, [allAnchors[i], allAnchors[i + 1]]);
          for (const sub of clipPaths(segPts)) this.drawStyledPath(ctx, sub, segStyle, showProgress ? 0.22 : r.flow ? 0.62 : 0.68);
        }
      }
    }

    if (showProgress && playing > 0.001) {
      ctx.setLineDash([]);
      const walked = slicePolyline(pts, 0, playing);
      if (walked.length > 1) {
        strokePaths(clipPaths(walked));
        ctx.strokeStyle = this.host.hexA(rc, growOnly ? 0.9 : 0.62);
        ctx.lineWidth = style.width + (growOnly ? 0.9 : 0.4);
        ctx.stroke();
      }
      const tail = slicePolyline(walked.length > 1 ? walked : pts, 0.82, 1);
      if (tail.length > 1) {
        const a0 = tail[0];
        const a1 = tail[tail.length - 1];
        const g = ctx.createLinearGradient(a0.x, a0.y, a1.x, a1.y);
        g.addColorStop(0, this.host.hexA(rc, 0));
        g.addColorStop(1, this.host.hexA(rc, 1));
        strokePaths(clipPaths(tail));
        ctx.strokeStyle = g;
        ctx.lineWidth = style.width + 1.1;
        ctx.stroke();
      }
      const head = walked[walked.length - 1];
      if (head && inDisk(head) && playing < 0.999) {
        const R0 = 10 + style.width * 2.4;
        const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, R0);
        glow.addColorStop(0, this.host.hexA(rc, 0.75));
        glow.addColorStop(0.45, this.host.hexA(rc, 0.28));
        glow.addColorStop(1, this.host.hexA(rc, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(head.x, head.y, R0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(head.x, head.y, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = rc;
        ctx.stroke();
      }
    }

    ctx.setLineDash([]);
    this.drawStopMarks(ctx, allAnchors, r, showProgress, growOnly);
    if (!growOnly) {
      this.drawArrowheads(ctx, pts, style, baseAlpha, !(showProgress && playing < 0.999));
      this.drawRouteLabel(ctx, pts, r, rc);
    }
  }

  /** 组内显示顺序：routeOrder 大的在上（后画、压住下面的） */
}

export function renderRoutes(ctx: CanvasRenderingContext2D, p: RoutesRenderCtx): void {
  new RoutesRenderer(p).drawRoutes(ctx);
}

export function renderEngagements(ctx: CanvasRenderingContext2D, p: RoutesRenderCtx): void {
  new RoutesRenderer(p).drawEngagements(ctx);
}

export function renderRoute(ctx: CanvasRenderingContext2D, p: RoutesRenderCtx, r: FangyuRoute): void {
  new RoutesRenderer(p).drawOneRoute(ctx, r);
}
