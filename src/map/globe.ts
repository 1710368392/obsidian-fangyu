/** 球模式（正交投影）：整个简图就是一颗地球。
 *
 *  与平面地图共享 center/zoom 语义：R = 256·2^z / 2π，保证「相机正下方的
 *  地面尺度」与 Mercator 完全一致——球↔平面自动过渡时两边尺度连续，
 *  切换瞬间不需要修正相机。球模式只属于简图；在线瓦片与图片世界保持平面。
 *
 *   Canvas 2D 画球的三件事：
 *   ① 正交投影 + 背面标记（z = 与相机中心的天顶角余弦）
 *   ② 多边形过地平线时按 z 线性插值切在 limb 上，隐藏段沿球缘弧线闭合
 *      （弦闭合会在球缘留下可见的平切面，弧线才是球的边界）
 *   ③ 经纬网/路线按固定步长采样成折线，过 limb 自然断开
 */

import { wrapLng } from "../geo/wrap";

const PI = Math.PI;
const D2R = PI / 180;

export interface GlobeCam {
  lng: number;
  lat: number;
  zoom: number;
  w: number;
  h: number;
}

/** zoom → 地球屏幕半径（px）。与 Mercator 的 pxPerDeg 在球心处对齐。 */
export function globeRadius(zoom: number): number {
  return (256 * Math.pow(2, zoom)) / (2 * PI);
}

export interface GlobePoint {
  x: number;
  y: number;
  /** 相机系 z（单位球）：>0 正面可见，<0 背面，=0 正好在地平线上 */
  z: number;
  visible: boolean;
}

/** 正交投影。背面点也给屏幕坐标（穿透球体看过去的位置），由调用方按 z 裁剪。 */
export function globeProject(lng: number, lat: number, cam: GlobeCam): GlobePoint {
  const R = globeRadius(cam.zoom);
  const lat0 = cam.lat * D2R;
  const la = lat * D2R;
  // 经度差收敛到 [-180, 180)：跨日界线的点贴在另一侧，不会绕远路
  const lo = (((lng - cam.lng + 540) % 360) - 180) * D2R;
  const sinLa = Math.sin(la);
  const cosLa = Math.cos(la);
  const sinLo = Math.sin(lo);
  const cosLo = Math.cos(lo);
  const sinLat0 = Math.sin(lat0);
  const cosLat0 = Math.cos(lat0);
  const z = sinLat0 * sinLa + cosLat0 * cosLa * cosLo;
  return {
    x: cam.w / 2 + R * cosLa * sinLo,
    y: cam.h / 2 - R * (cosLat0 * sinLa - sinLat0 * cosLa * cosLo),
    z,
    visible: z > 0,
  };
}

/** 正交反投影：屏幕点 → 球面经纬度。射线出球（点在圆盘外）返回 null。 */
export function globeUnproject(
  sx: number,
  sy: number,
  cam: GlobeCam
): { lng: number; lat: number } | null {
  const R = globeRadius(cam.zoom);
  const dx = (sx - cam.w / 2) / R;
  const dy = (cam.h / 2 - sy) / R; // 屏幕 y 向下，球面 y 向上
  const r2 = dx * dx + dy * dy;
  if (r2 > 1) return null;
  const z = Math.sqrt(Math.max(0, 1 - r2));
  const lat0 = cam.lat * D2R;
  const sinLat0 = Math.sin(lat0);
  const cosLat0 = Math.cos(lat0);
  const lat = Math.asin(Math.max(-1, Math.min(1, sinLat0 * z + cosLat0 * dy))) / D2R;
  const lng = cam.lng + Math.atan2(dx, cosLat0 * z - sinLat0 * dy) / D2R;
  return { lng: wrapLng(lng), lat };
}

/** 球模式拖拽 = 旋转相机。返回新的相机中心（经度归一化、纬度限位在 ±85°
 *  以内——正极点附近正交投影的交互会退化，和主流地球软件一样不做越极）。 */
export function rotateCamera(
  cam: { lng: number; lat: number },
  dx: number,
  dy: number,
  radius: number
): { lng: number; lat: number } {
  // 横移量 / 半径 = 绕极轴的旋转角；纬度越高同一像素对应的经度变化越大，
  // cos 兜底 0.25 防止极点附近经度爆炸
  const cosLat = Math.max(0.25, Math.cos(cam.lat * D2R));
  const dLng = (-dx / (radius * cosLat)) / D2R;
  const dLat = (dy / radius) / D2R;
  return {
    lng: wrapLng(cam.lng + dLng),
    lat: Math.max(-85, Math.min(85, cam.lat + dLat)),
  };
}

/**
 * 球↔平面自动过渡阈值：zoom < 6.5 用球，≥ 6.5 展成平面。
 * 依据：R = 40.74·2^z，6.5 时 R ≈ 3685px，视口半对角线（约 900px）对应的
 * 角半径 ~14°，球面与 Mercator 在画面内的偏差 ≤1%（且集中在四角），
 * 缩放过程中瞬切无感。6.5 落在「视角：中国 4.6」与「视角：省 7.2」之间：
 * 国家及以上尺度看球，省及以下看平面。
 */
export const GLOBE_SWITCH_ZOOM = 6.5;

/** 球体视图设置：自动（按缩放切换）/ 始终球体 / 始终平面 */
export type GlobeViewMode = "auto" | "globe" | "flat";

/** 某一刻到底画不画球。在线瓦片与图片世界没有球面形态，一律平面。 */
export function shouldUseGlobe(
  zoom: number,
  mode: GlobeViewMode,
  opts: { outlineBasemap: boolean; imageWorld: boolean }
): boolean {
  if (!opts.outlineBasemap || opts.imageWorld) return false;
  if (mode === "globe") return true;
  if (mode === "flat") return false;
  return zoom < GLOBE_SWITCH_ZOOM;
}

/**
 * 球面折线笔：跨地平线的边切在 limb 上，背面段跳过。
 * 用法：push 每个顶点，收尾时调用方自己 closePath（环）或直接 stroke（线）。
 */
export function limbPen(ctx: CanvasRenderingContext2D) {
  let open = false;
  let prev: GlobePoint | null = null;
  return {
    push(p: GlobePoint) {
      if (prev) {
        if (prev.visible && p.visible) {
          if (!open) {
            ctx.moveTo(prev.x, prev.y);
            open = true;
          }
          ctx.lineTo(p.x, p.y);
        } else if (prev.visible !== p.visible) {
          // 一边正面一边背面：按 z 插值求地平线切点（屏幕坐标线性插值）
          const t = prev.z / (prev.z - p.z);
          const hx = prev.x + (p.x - prev.x) * t;
          const hy = prev.y + (p.y - prev.y) * t;
          if (prev.visible) {
            if (!open) {
              ctx.moveTo(prev.x, prev.y);
              open = true;
            }
            ctx.lineTo(hx, hy);
            open = false;
          } else {
            ctx.moveTo(hx, hy);
            ctx.lineTo(p.x, p.y);
            open = true;
          }
        }
        // 两端都在背面：不可见，跳过
      } else if (p.visible) {
        ctx.moveTo(p.x, p.y);
        open = true;
      }
      prev = p;
    },
    isOpen() {
      return open;
    },
  };
}

/**
 * 把一度坐标环画到球面上。ring = [lng, lat, ...] 扁平数组。
 * 先过一遍无三角函数的包围盒粗筛（整环在背面且张角小 → 跳过）。
 * 可见区域的边界 = 多边形的正面边 + 球缘弧线（隐藏段）：陆地躲在球后，
 * 边界就沿地平圆走，弧线鼓向远离正面质心的一侧。整环一笔连续画出，
 * fill 与 stroke 都正确（弦闭合会在球缘留下可见的平切面）。
 */
export function traceGlobeRing(ctx: CanvasRenderingContext2D, ring: number[], cam: GlobeCam) {
  const n = ring.length / 2;
  if (n < 2) return;
  let minLng = 180;
  let maxLng = -180;
  let minLat = 90;
  let maxLat = -90;
  for (let i = 0; i < n; i++) {
    const lng = ring[i * 2];
    const lat = ring[i * 2 + 1];
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!globeBoxVisible(cam, [minLng, minLat, maxLng, maxLat])) return;

  // 投影全部顶点（末尾补一个起点，处理闭合边）
  const pts: GlobePoint[] = new Array(n + 1);
  for (let i = 0; i <= n; i++) {
    const j = i % n;
    pts[i] = globeProject(ring[j * 2], ring[j * 2 + 1], cam);
  }
  // 从第一个正面顶点起走：保证每条背面段都有配对的出口角
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (pts[i].visible) {
      start = i;
      break;
    }
  }
  if (start < 0) return; // 整环背面

  // 正面质心：球缘弧线往「远离陆地」的一侧鼓
  let gx = 0;
  let gy = 0;
  let gn = 0;
  for (let i = 0; i < n; i++) {
    if (pts[i].visible) {
      gx += pts[i].x;
      gy += pts[i].y;
      gn++;
    }
  }
  gx /= gn;
  gy /= gn;
  const ccx = cam.w / 2;
  const ccy = cam.h / 2;
  const R = globeRadius(cam.zoom);
  const TWO_PI = Math.PI * 2;

  /** 出口角 → 入口角的球缘弧线采样点（两个方向取远离正面质心的那个） */
  const limbArc = (a0: number, a1: number, steps = 4): Array<[number, number]> => {
    const sample = (sweep: number, at: number): [number, number] => {
      const ang = a0 + (sweep * at) / steps;
      return [ccx + R * Math.cos(ang), ccy + R * Math.sin(ang)];
    };
    const cw = (((a1 - a0) % TWO_PI) + TWO_PI) % TWO_PI;
    const ccw = TWO_PI - cw;
    const mid = (sweep: number) => sample(sweep, steps / 2);
    const d = (p: [number, number]) => Math.hypot(p[0] - gx, p[1] - gy);
    const sweep = d(mid(cw)) >= d(mid(ccw)) ? cw : ccw;
    const out: Array<[number, number]> = [];
    for (let s = 1; s < steps; s++) out.push(sample(sweep, s));
    return out;
  };

  ctx.beginPath();
  let started = false;
  let outAngle = 0;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const a = pts[i];
    const b = pts[i + 1];
    if (a.visible && b.visible) {
      if (!started) {
        ctx.moveTo(a.x, a.y);
        started = true;
      }
      ctx.lineTo(b.x, b.y);
    } else if (a.visible !== b.visible) {
      // 一边正面一边背面：按 z 插值求地平线切点（屏幕坐标线性插值）
      const t = a.z / (a.z - b.z);
      const hx = a.x + (b.x - a.x) * t;
      const hy = a.y + (b.y - a.y) * t;
      if (a.visible) {
        if (!started) {
          ctx.moveTo(a.x, a.y);
          started = true;
        }
        ctx.lineTo(hx, hy);
        outAngle = Math.atan2(hy - ccy, hx - ccx);
      } else {
        // 背面段结束：先补球缘弧线（出口 → 入口），再连到重新露头的点
        for (const [px, py] of limbArc(outAngle, Math.atan2(hy - ccy, hx - ccx))) {
          ctx.lineTo(px, py);
        }
        ctx.lineTo(hx, hy);
        ctx.lineTo(b.x, b.y);
        started = true;
      }
    }
    // 两端都在背面：不可见，跳过
  }
}

/** 按固定步长采样一条经纬度线并描上线（经纬网用） */
export function strokeGlobeLine(
  ctx: CanvasRenderingContext2D,
  cam: GlobeCam,
  at: (t: number) => [number, number],
  samples = 24
) {
  const pen = limbPen(ctx);
  for (let i = 0; i <= samples; i++) {
    const [lng, lat] = at(i / samples);
    pen.push(globeProject(lng, lat, cam));
  }
}

/** 球面经纬网：经线每 step 度一条（lat 采样），纬线每 step 度一条（lng 采样）。
 *  步长默认 30°：10° 在平面地图上是淡直线很合适，但球面上 36 条经线往极点
 *  收敛会炸成一片扇骨（极区视图尤其明显），30° 才像一颗正经地球的经纬网。
 *  采样密度随球半径自适应：弦切差压到 ~2px 以内，大球上画出来的才是弧线。 */
export function globeGraticule(ctx: CanvasRenderingContext2D, cam: GlobeCam, step = 30) {
  const R = globeRadius(cam.zoom);
  const seg = Math.max(6, Math.min(72, Math.round(Math.sqrt(R) * 1.2)));
  for (let lng = -180; lng < 180; lng += step) {
    strokeGlobeLine(ctx, cam, (t) => [lng, -90 + t * 180], seg);
  }
  for (const lat of [-80, -60, -30, 0, 30, 60, 80]) {
    strokeGlobeLine(ctx, cam, (t) => [-180 + t * 360, lat], seg * 2);
  }
}

/** 包围盒粗筛：盒子中心在正面 → 画；在背面但张角够大（跨到 limb 附近）也画。
 *  宁可多画几个不出现的国家，不可把可见的裁掉。 */
export function globeBoxVisible(
  cam: GlobeCam,
  box: [number, number, number, number]
): boolean {
  const p = globeProject((box[0] + box[2]) / 2, (box[1] + box[3]) / 2, cam);
  if (p.z > 0) return true;
  const theta = Math.acos(Math.max(-1, Math.min(1, p.z))) / D2R;
  const r = Math.max(box[2] - box[0], box[3] - box[1]) / 2;
  return theta < 90 + r;
}

/**
 * 把屏幕空间折线裁进球面圆盘：跨 limb 的段切在圆上，球后的部分不画。
 * 路线停靠点全在正面也不代表安全——停靠点离相机远时段线贴着球缘走，
 * 贝塞尔的垂直鼓包会冲出球面画到「纸面」上（平面模式没有球边界所以看不出）。
 * 球后面就该消失，而不是穿球画弦。返回若干子路径（可能为空）。
 */
export function clipPolylineToDisk(
  pts: Array<{ x: number; y: number }>,
  cx: number,
  cy: number,
  R: number
): Array<Array<{ x: number; y: number }>> {
  const out: Array<Array<{ x: number; y: number }>> = [];
  let cur: Array<{ x: number; y: number }> = [];
  const r2 = R * R;
  const d2 = (p: { x: number; y: number }) => (p.x - cx) ** 2 + (p.y - cy) ** 2;
  const flush = () => {
    if (cur.length > 1) out.push(cur);
    cur = [];
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const ia = d2(a) <= r2;
    const ib = d2(b) <= r2;
    if (ia && ib) {
      if (!cur.length) cur.push({ ...a });
      cur.push({ ...b });
      continue;
    }
    // 线段与圆的交点（0/1/2 个根落在 [0,1] 内）
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const fx = a.x - cx;
    const fy = a.y - cy;
    const qa = dx * dx + dy * dy;
    const qb = 2 * (fx * dx + fy * dy);
    const qc = fx * fx + fy * fy - r2;
    const disc = qb * qb - 4 * qa * qc;
    const roots: number[] = [];
    if (disc >= 0 && qa > 0) {
      const sq = Math.sqrt(disc);
      for (const t of [(-qb - sq) / (2 * qa), (-qb + sq) / (2 * qa)]) {
        if (t >= 0 && t <= 1) roots.push(t);
      }
    }
    const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
    if (ia && !ib) {
      // 内 → 外：连到切点后断开
      if (roots.length) {
        if (!cur.length) cur.push({ ...a });
        cur.push(at(roots[0]));
      }
      flush();
    } else if (!ia && ib) {
      // 外 → 内：从切点起
      flush();
      cur = roots.length ? [at(roots[0]), { ...b }] : [{ ...b }];
    } else if (roots.length >= 2) {
      // 两端都在外但线段穿过球面：中间有一段可见的弦，独立成条
      flush();
      out.push([at(roots[0]), at(roots[1])]);
    } else {
      // 两端都在外且不穿过：断开
      flush();
    }
  }
  flush();
  return out;
}
