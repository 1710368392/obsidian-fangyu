import { FangyuRoute } from "../../index/placeIndex";
import { DockLayer } from "../../settings";
import type { Engagement, EngagementSide } from "../../scene/types";
import { gcAngleDeg, gcPointAt } from "../../geo/greatcircle";
import { slicePolyline } from "../../geo/polyline";
import { clipPolylineToDisk, globeRadius } from "../globe";
import type FangyuPlugin from "../../main";

export interface RoutesScreenPoint {
  x: number;
  y: number;
  visible?: boolean;
}

/** 平滑折线：两点之间用二次贝塞尔鼓一道弧，曲度 0 = 原折线。
 *  抽成纯函数，渲染与命中测试共用同一份几何。 */
export function curveRoutePoints(pts: RoutesScreenPoint[], curve: number): RoutesScreenPoint[] {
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
  exportingFrames: boolean;
  stillExport: boolean;
  flowPhase: number;
  hiddenRoutes: Set<string>;
  project(pt: { gLng: number; gLat: number }): RoutesScreenPoint;
  routeColor(r: FangyuRoute): string;
  routeHidden(r: FangyuRoute): boolean;
  dockLayerOfRoute(r: FangyuRoute): DockLayer | null;
  routeProgress(r: FangyuRoute, y: number | null): number;
  routesForDraw(list: FangyuRoute[]): FangyuRoute[];
  colorOf(name: string): string;
  hexA(hex: string, a: number): string;
  ensureFlow(): void;
}

export class RoutesRenderer {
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

  applyDash(ctx: CanvasRenderingContext2D, dash: string) {
    switch (dash) {
      case "dashed":
        ctx.setLineDash([9, 6]);
        ctx.lineCap = "butt";
        break;
      case "dotted":
        ctx.setLineDash([1.5, 5]);
        ctx.lineCap = "round";
        break;
      case "dashdot":
        ctx.setLineDash([12, 4, 3, 4]);
        ctx.lineCap = "butt";
        break;
      case "longdash":
        ctx.setLineDash([18, 8]);
        ctx.lineCap = "butt";
        break;
      case "sparse":
        ctx.setLineDash([2, 10]);
        ctx.lineCap = "round";
        break;
      default:
        ctx.setLineDash([]);
        ctx.lineCap = "round";
    }
  }

  drawArrowHead(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    color: string,
    size = 7
  ) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.55, size * 0.62);
    ctx.lineTo(-size * 0.55, -size * 0.62);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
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
    ctx.strokeStyle = "rgba(255,255,255,.9)";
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
    if (!this.host.exportingFrames) this.host.ensureFlow();

    for (const r of routes) this.drawOneRoute(ctx, r);
  }

  /** 栈序交错（16 号 PS 结构 · 地基②）：点模式把点线合并成一棵 z 序栈逐行画。
   *  聚合模式（气泡）维持「线先气泡后」——气泡本来就该压线；
   *  点模式下显式 stackOrder（面板拖行写入）绝对优先，缺省秩与旧顺序
   *  逐像素一致（路线整体在下、标点按索引在上），本批不改观感。 */
  drawOneRoute(ctx: CanvasRenderingContext2D, r: FangyuRoute) {
    const rc = this.host.routeColor(r);
    const allAnchors = r.stops.map((s) => this.host.project(s));
    let anchors = allAnchors;
    // 球模式：丢掉背面的停靠点——横跨球面的路线会断成几截，各自成线
    // （区域路线大多不跨 limb；跨了断线也比穿球画弦直观）
    if (this.host.globeActive) anchors = anchors.filter((a) => a.visible !== false);
    if (anchors.length < 2) return;
    const pts = this.routePolyline(r.stops, r.curve, anchors);
    // trace 角色：挂靠本层的路线不用逐条点「▶」——时间轴一选年份就自动
    // 按播放头生长/回退（inSpan 判区间，无日期路线不受影响）
    // 随播放头生长：新字段 routeTrace，兼容旧档的 role: trace
    const rl = this.host.dockLayerOfRoute(r);
    const traceActive = this.host.year != null && !!(rl?.routeTrace ?? (rl?.role === "trace"));
    const isActive = this.host.activeRoute === r.path || traceActive;
    const isLegacy = !!this.host.routePlay && this.host.routePlay.path === r.path;
    const playing = isActive ? this.host.routeProgress(r, this.host.year) : isLegacy ? this.host.routePlay!.progress : 0;
    // 只有播放头确实落在路线区间内才切到「生长」形态；拖到区间外恢复整条线
    const spanEnd = r.start != null ? (r.end != null && r.end > r.start ? r.end : r.start + 1) : null;
    const inSpan =
      isActive && this.host.year != null && spanEnd != null && this.host.year >= r.start! - 1e-9 && this.host.year <= spanEnd + 1e-9;
    const showProgress = inSpan || isLegacy;

    // 球模式：整条折线裁进球面圆盘——停靠点全在正面也不代表安全，
    // 停得远的段贴着球缘走，贝塞尔鼓包会冲出球面画到纸面上
    const R = globeRadius(this.host.zoom);
    const clipPaths = (list: Array<{ x: number; y: number }>) =>
      this.host.globeActive
        ? clipPolylineToDisk(list, this.host.w / 2, this.host.h / 2, R)
        : [list];
    const inDisk = (p: { x: number; y: number }) =>
      !this.host.globeActive ||
      (p.x - this.host.w / 2) ** 2 + (p.y - this.host.h / 2) ** 2 <= R * R + 1;
    const strokePaths = (list: Array<Array<{ x: number; y: number }>>) => {
      ctx.beginPath();
      for (const sub of list) {
        if (sub.length < 2) continue;
        ctx.moveTo(sub[0].x, sub[0].y);
        for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
      }
    };

    ctx.save();

    const lineAlpha = showProgress ? 0.22 : r.flow ? 0.62 : 0.68;
      // 逐段样式（`线段样式:`）：静态线按段各画各的（缺键回落整条）；
      // 播放生长/拖动预览态退回整条线——进度切片与逐段叠加会互相打架
      const perSeg =
        !showProgress &&
        (r.segStyles?.some((x) => x && (x.dash || x.color || x.width != null || x.flow != null)) ?? false);
      if (!perSeg) {
        // 底层：整条线
        strokePaths(clipPaths(pts));
        this.applyDash(ctx, r.dash);
        ctx.lineDashOffset = r.flow && !this.host.exportingFrames ? -this.host.flowPhase * r.flow : 0;
        // R6.3：白色衬底先描一遍——压在密集省界上，线才不会断成虚虚线
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = r.width + 2.4;
        ctx.stroke();
        ctx.strokeStyle = this.host.hexA(rc, lineAlpha);
        ctx.lineWidth = r.width;
        ctx.stroke();
      } else {
        // 逐段：站 i → 站 i+1 用段样式；段在球面背面整段跳过
        for (let i = 0; i + 1 < r.stops.length; i++) {
          const so = r.segStyles![i] ?? {};
          if (this.host.globeActive && (allAnchors[i].visible === false || allAnchors[i + 1].visible === false)) continue;
          const segPts = this.routePolyline([r.stops[i], r.stops[i + 1]], r.curve, [allAnchors[i], allAnchors[i + 1]]);
          const dash = so.dash ?? r.dash;
          const color = so.color ?? rc;
          const width = so.width ?? r.width;
          const flow = so.flow ?? r.flow;
          for (const sub of clipPaths(segPts)) {
            if (sub.length < 2) continue;
            ctx.beginPath();
            ctx.moveTo(sub[0].x, sub[0].y);
            for (let k = 1; k < sub.length; k++) ctx.lineTo(sub[k].x, sub[k].y);
            this.applyDash(ctx, dash);
            ctx.lineDashOffset = flow && !this.host.exportingFrames ? -this.host.flowPhase * flow : 0;
            ctx.strokeStyle = "rgba(255,255,255,0.75)";
            ctx.lineWidth = width + 2.4;
            ctx.stroke();
            ctx.strokeStyle = this.host.hexA(color, lineAlpha);
            ctx.lineWidth = width;
            ctx.stroke();
          }
        }
      }

    // 播放中/拖动到路线区间内：已走过的部分实心覆盖 + 尾段高亮 + 头部光斑
    if (showProgress && playing > 0.001) {
      ctx.setLineDash([]);
      const walked = slicePolyline(pts, 0, playing);
      // ① 已走过：中饱和，别抢头部的亮度
      if (walked.length > 1) {
        strokePaths(clipPaths(walked));
        ctx.strokeStyle = this.host.hexA(rc, 0.62);
        ctx.lineWidth = r.width + 0.4;
        ctx.stroke();
      }
      // ② 尾段（最后 18%）：沿线渐变，制造“正在推进”的方向感
      const tail = slicePolyline(walked.length > 1 ? walked : pts, 0.82, 1);
      if (tail.length > 1) {
        const a0 = tail[0];
        const a1 = tail[tail.length - 1];
        const g = ctx.createLinearGradient(a0.x, a0.y, a1.x, a1.y);
        g.addColorStop(0, this.host.hexA(rc, 0));
        g.addColorStop(1, this.host.hexA(rc, 1));
        strokePaths(clipPaths(tail));
        ctx.strokeStyle = g;
        ctx.lineWidth = r.width + 1.1;
        ctx.stroke();
      }
      // ③ 头部：径向光斑 + 白芯（只在生长途中，走完就收）
      const head = walked[walked.length - 1];
      if (head && inDisk(head) && playing < 0.999) {
        const R0 = 10 + r.width * 2.4;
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

    // 箭头（球模式箭头在球面外就不画）
    ctx.setLineDash([]);
    const tail = pts[pts.length - 1];
    const before = pts[pts.length - 2] || pts[0];
    // R6.2：箭头尺寸随线宽（原来写死 7，粗线细头看着像两根东西），
    // 填充 alpha 与线一致
    const headSize = 5 + r.width * 2.2;
    const headColor = this.host.hexA(rc, lineAlpha);
    if ((r.arrow === "end" || r.arrow === "both") && inDisk(tail)) {
      this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), headColor, headSize);
    }
    if ((r.arrow === "both" || r.arrow === "start") && inDisk(pts[0])) {
      const second = pts[1] || tail;
      this.drawArrowHead(ctx, pts[0].x, pts[0].y, Math.atan2(pts[0].y - second.y, pts[0].x - second.x), headColor, headSize);
    }

    ctx.restore();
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
