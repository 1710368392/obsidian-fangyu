/** 球模式（透视轨迹球）：整个简图就是一颗地球。
 *
 *  `R = 256·2^z / 2π` 定义球缘半径；朝向由四元数单一真源决定，透视相机距离为 3。
 *  透视会改变球心附近的地面尺度，但保留既有 zoom 数值与球缘轮廓，避免切换时跳尺寸。球模式只属于简图；在线瓦片与图片世界保持平面。
 *
 *   Canvas 2D 画球的三件事：
 *   ① 透视投影 + 背面标记（z > 1/D 才可见）
 *   ② 多边形过地平线时按 z 插值切在 limb 上，隐藏段沿球缘弧线闭合
 *   ③ 球面不画经纬网——球体本身就是经纬网的实体化
 */

import { wrapLng, deltaLng } from "../geo/wrap";
import { GRATICULE_RGB } from "./palette";
import {
  basisFromQuaternion,
  cameraVectorFromScreen,
  dot,
  geoVector,
  orientationFromGeo,
  projectionScale,
  vectorGeo,
  type GlobeQuaternion,
} from "./globeOrientation";

const PI = Math.PI;
const D2R = PI / 180;

export interface GlobeCam {
  lng: number;
  lat: number;
  zoom: number;
  w: number;
  h: number;
  /** 运行时朝向真源；缺省时由 lng/lat 生成正北向上，兼容旧测试与数据。 */
  orientation?: GlobeQuaternion;
  /** 透视相机距离；0 = 正交。球缘半径保持不变，可见面为 z > 1/D。 */
  perspective?: number;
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
  const basis = basisFromQuaternion(cam.orientation ?? orientationFromGeo(cam.lng, cam.lat));
  const world = geoVector(lng, lat);
  const x = dot(world, basis.right);
  const y = dot(world, basis.up);
  const z = dot(world, basis.forward);
  const perspective = cam.perspective ?? 0;
  const scale = projectionScale(z, perspective);
  return {
    x: cam.w / 2 + R * x * scale,
    y: cam.h / 2 - R * y * scale,
    z,
    visible: perspective > 0.1 ? z > 1 / perspective : z > 0,
  };
}

/** 透视投影下，边与地平平面的真实交点；正交时退化为屏幕线性插值。 */
function horizonIntersection(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
  cam: GlobeCam,
  basis: GlobeBasis
): [number, number] {
  const distance = basis.perspective ?? 0;
  const horizon = distance > 0.1 ? 1 / distance : 0;
  const t = (a.z - horizon) / (a.z - b.z);
  const scaleA = projectionScale(a.z, distance);
  const scaleB = projectionScale(b.z, distance);
  const ax = (a.x - basis.cx) / (basis.R * scaleA);
  const ay = (basis.cy - a.y) / (basis.R * scaleA);
  const bx = (b.x - basis.cx) / (basis.R * scaleB);
  const by = (basis.cy - b.y) / (basis.R * scaleB);
  const ix = ax + (bx - ax) * t;
  const iy = ay + (by - ay) * t;
  const scale = projectionScale(horizon, distance);
  return [basis.cx + basis.R * ix * scale, basis.cy - basis.R * iy * scale];
}

/** 正交反投影：屏幕点 → 球面经纬度。射线出球（点在圆盘外）返回 null。 */
export function globeUnproject(
  sx: number,
  sy: number,
  cam: GlobeCam
): { lng: number; lat: number } | null {
  const R = globeRadius(cam.zoom);
  const dx = (sx - cam.w / 2) / R;
  const dy = (cam.h / 2 - sy) / R;
  const r2 = dx * dx + dy * dy;
  if (r2 > 1) return null;
  const perspective = cam.perspective ?? 0;
  const camera = cameraVectorFromScreen(dx, dy, r2, perspective);
  const cx = camera.x;
  const cy = camera.y;
  const z = camera.z;
  const basis = basisFromQuaternion(cam.orientation ?? orientationFromGeo(cam.lng, cam.lat));
  const world = {
    x: basis.right.x * cx + basis.up.x * cy + basis.forward.x * z,
    y: basis.right.y * cx + basis.up.y * cy + basis.forward.y * z,
    z: basis.right.z * cx + basis.up.z * cy + basis.forward.z * z,
  };
  return vectorGeo(world);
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
 * 历史值：曾用于「自动」模式的球↔平面门槛（zoom < 6.5 球，≥ 6.5 平面）。
 * 2026-11-24 起产品固定球体，此常量不再参与判断，仅留作引擎兼容与旧档读取。
 */
export const GLOBE_SWITCH_ZOOM = 6.5;

/** 球体视图模式：产品只有一个形态（2026-11-24 收紧）；auto/flat 只为旧存档保留，
 *  不再参与判断——离线简图永远球体。 */
export type GlobeViewMode = "auto" | "globe" | "flat";

/** 某一刻到底画不画球。
 *
 *  只有两种情况不是球：在线瓦片（Mercator 平铺）与图片世界（本身就是张图）。
 *  离线的简图无论缩放到哪一级都保持球面——不再有「放大自动转平面」的规则。
 */
export function shouldUseGlobe(
  _zoom: number,
  _mode: GlobeViewMode,
  opts: { outlineBasemap: boolean; imageWorld: boolean }
): boolean {
  if (!opts.outlineBasemap || opts.imageWorld) return false;
  return true;
}

/**
 * 球面折线笔：跨地平线的边切在 limb 上，背面段跳过。
 * 用法：push 每个顶点，收尾时调用方自己 closePath（环）或直接 stroke（线）。
 */
function limbPen(ctx: CanvasRenderingContext2D, cam: GlobeCam) {
  const basis = globeBasis(cam);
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
          const [hx, hy] = horizonIntersection(prev, p, cam, basis);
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

/** 经纬度点是否在环内：evenodd 射线法（向 +x 半射线）。
 *
 *  经度必须**沿环连续解卷绕**：从首点起，每走一步都累加「最近的一步」
 *  （deltaLng），得到一条在展开平面上首尾相接的多边形。
 *  踩过的坑：早先按「每个顶点各自取近路、再逐边修正」算，欧亚非大陆那种
 *  横跨 198° 经度的大环会被算成自交多边形，环内外判定整个反过来——
 *  球缘弧线因此选了绕远路那条，整环闭合成绕球一圈的形状，fill 的奇偶性
 *  在整个可见半球上翻转（陆海反色）。俄罗斯那种跨日界线的环同样要靠解卷绕才对。 */
function ringContainsPoint(ring: number[], lng: number, lat: number): boolean {
  const n = ring.length / 2;
  if (n < 3) return false;
  const firstX = deltaLng(lng, ring[0]);
  const firstY = ring[1];
  let prevX = firstX;
  let prevY = firstY;
  let inside = false;
  for (let i = 1; i <= n; i++) {
    let curX: number;
    let curY: number;
    if (i < n) {
      curX = prevX + deltaLng(ring[(i - 1) * 2], ring[i * 2]); // 连续解卷绕
      curY = ring[i * 2 + 1];
    } else {
      curX = firstX; // 闭合边：末点接回首点
      curY = firstY;
    }
    if ((prevY > lat) !== (curY > lat)) {
      const t = (lat - prevY) / (curY - prevY);
      if (prevX + t * (curX - prevX) > 0) inside = !inside;
    }
    prevX = curX;
    prevY = curY;
  }
  return inside;
}

/**
 * 把一度坐标环画到球面上。ring = [lng, lat, ...] 扁平数组。
 * 先过包围盒粗筛（整环在背面且张角小 → 跳过；盒子烘焙在 packed 里，不再逐帧扫环）。
 * 可见区域的边界 = 多边形的正面边 + 球缘弧线（隐藏段）：陆地躲在球后，
 * 边界就沿地平圆走。弧线方向用「弧中点反投影回球面、落在环内」判定——
 * 质心那种模糊启发式会把远侧环的碎屑闭合成横跨球面的垃圾多边形。
 * 整环一笔连续画出（内部不再 beginPath：路径由调用方开，多环才能累积
 * 进同一个 fill/stroke），fill 与 stroke 都正确。
 *
 * R5.3（2026-10-25）：环首次绘制时烘成单位球向量（WeakMap 按环身份缓存），
 * 投影从每顶点 6 次三角降到 6 乘 2 加——原逐顶点三角实现整体退役。
 * 环结构不动（rings: number[][] 原样保留）：ringContainsPoint 的经度解卷绕
 * 和 limbArc 都还要在度环上跑。
 */
export function traceGlobeRing(ctx: CanvasRenderingContext2D, ring: number[], cam: GlobeCam) {
  const packed = packedRing(ring);
  const n = packed.n;
  if (n < 2) return;
  if (!globeBoxVisible(cam, packed.box)) return;

  const b = globeBasis(cam);
  const vec = packed.vec;
  const pts = scratchFor(n + 1);
  const pole = packed.pole;
  for (let i = 0; i <= n; i++) {
    const j = (i % n) * 3;
    projectUnit(vec[j], vec[j + 1], vec[j + 2], b, pts, i * 3);
  }
  // 从第一个正面顶点起走：保证每条背面段都有配对的出口角
  const horizon = (cam.perspective ?? 0) > 0.1 ? 1 / (cam.perspective ?? 1) : 0;
  let start = -1;
  for (let i = 0; i < n; i++) {
    if (pts[i * 3 + 2] > horizon) {
      start = i;
      break;
    }
  }
  if (start < 0) return; // 整环背面

  const ccx = b.cx;
  const ccy = b.cy;
  const R = b.R;
  const TWO_PI = Math.PI * 2;

  /** 出口角 → 入口角的球缘弧线采样点。
   *  方向判定：把弧中点反投影回球面，落在环内的那段弧才是可见区的边界
   *  （陆地躲在球后，边界沿地平圆走）。两个中点都在环外 = 整环几乎都在
   *  背面、只剩贴球缘的碎屑，取短弧——碎屑贴球缘画，绝不横跨球面。 */
  const limbArc = (a0: number, a1: number): Array<[number, number]> => {
    let cw = (((a1 - a0) % TWO_PI) + TWO_PI) % TWO_PI;
    if (cw > TWO_PI - 1e-9) cw = 0;
    // 出口即入口（环在球缘上点了一下又缩回正面）：没有隐藏段，无需弧线。
    // 不拦的话「另一方向」会是整圈，碎屑被闭合成内切球面的怪形。
    if (cw < 1e-9) return [];
    const ccw = TWO_PI - cw;
    const shortCw = cw <= Math.PI;
    const insideAt = (ang: number) => {
      // 中点稍往球心收 0.1%：反投影的输入要稳稳落在圆盘内（浮点边界）
      const sx = ccx + R * 0.999 * Math.cos(ang);
      const sy = ccy + R * 0.999 * Math.sin(ang);
      const p = globeUnproject(sx, sy, cam);
      return p ? ringContainsPoint(packed.ring, p.lng, p.lat) : false;
    };
    const inShort = insideAt(shortCw ? a0 + cw / 2 : a0 - ccw / 2);
    const inLong = insideAt(shortCw ? a0 - ccw / 2 : a0 + cw / 2);
    const sweep = inShort
      ? shortCw
        ? cw
        : -ccw
      : inLong
        ? shortCw
          ? -ccw
          : cw
        : shortCw
          ? cw
          : -ccw;
    // 采样步数随张角自适应：大弧画出来也是弧线，不会露折线
    const steps = Math.max(2, Math.min(24, Math.ceil((Math.abs(sweep) / Math.PI) * 12)));
    const out: Array<[number, number]> = [];
    for (let s = 1; s < steps; s++) {
      const ang = a0 + (sweep * s) / steps;
      out.push([ccx + R * Math.cos(ang), ccy + R * Math.sin(ang)]);
    }
    return out;
  };

  // 注意：这里不 beginPath——路径由调用方开。多个环 trace 进同一条路径，
  // fill/stroke 才能一次覆盖全部（各自 moveTo 起笔，天然分子路径）。
  let started = false;
  let outAngle = 0;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const j = i * 3;
    // 极点参与的边不画：极点处经度无意义，(180,lat)→(-180,lat) 两端投影
    // 重合，路径天然连续；不跳过的话极冠闭合沿经线画出一根假边（2026-10-24 截图）
    if (pole && (pole[i] || pole[(i + 1) % n])) continue;
    const j2 = ((i + 1) % n) * 3;
    const ax = pts[j];
    const ay = pts[j + 1];
    const az = pts[j + 2];
    const bx = pts[j2];
    const by = pts[j2 + 1];
    const bz = pts[j2 + 2];
    const aVis = az > horizon;
    const bVis = bz > horizon;
    if (aVis && bVis) {
      if (!started) {
        ctx.moveTo(ax, ay);
        started = true;
      }
      ctx.lineTo(bx, by);
    } else if (aVis !== bVis) {
      const [hx, hy] = horizonIntersection({ x: ax, y: ay, z: az }, { x: bx, y: by, z: bz }, cam, b);
      if (aVis) {
        if (!started) {
          ctx.moveTo(ax, ay);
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
        ctx.lineTo(bx, by);
        started = true;
      }
    }
    // 两端都在背面：不可见，跳过
  }
}

// ---------- R5.3 预烘焙单位球向量（2026-10-25） ----------
//
// 原实现每帧对每个顶点算 6 次三角函数（globeProject 里的 sinLa/cosLa/sinLo/
// cosLo/sinLat0/cosLat0），10m 底图一次 draw 要投影十几万个点，投影就占 12ms+。
// 烘成单位球向量后投影只剩乘加，相机三角每环只算 4 次。Float32 存向量：
// R=5215（z7）时位置误差 <0.001px，肉眼不可见。

/** 相机基：sin/cos 每环只算一次，顶点循环里只剩乘加 */
export interface GlobeBasis {
  /** sin/cos(cam.lng) */
  s0: number;
  c0: number;
  /** sin/cos(cam.lat) */
  sp: number;
  cp: number;
  /** 画布中心 + 球半径（预乘，投影结果直接是屏幕坐标） */
  cx: number;
  cy: number;
  R: number;
  /** 完整相机基；轨迹球/透视存在时启用，旧字段仍保留给兼容测试。 */
  right?: { x: number; y: number; z: number };
  up?: { x: number; y: number; z: number };
  forward?: { x: number; y: number; z: number };
  perspective?: number;
}

interface BasisCacheEntry {
  lng: number;
  lat: number;
  zoom: number;
  w: number;
  h: number;
  perspective: number;
  qx: number | undefined;
  qy: number | undefined;
  qz: number | undefined;
  qw: number | undefined;
  basis: GlobeBasis;
}

const basisCache = new WeakMap<GlobeCam, BasisCacheEntry>();

export function globeBasis(cam: GlobeCam): GlobeBasis {
  const q = cam.orientation;
  const hit = basisCache.get(cam);
  if (
    hit &&
    hit.lng === cam.lng &&
    hit.lat === cam.lat &&
    hit.zoom === cam.zoom &&
    hit.w === cam.w &&
    hit.h === cam.h &&
    hit.perspective === (cam.perspective ?? 0) &&
    hit.qx === q?.x &&
    hit.qy === q?.y &&
    hit.qz === q?.z &&
    hit.qw === q?.w
  ) return hit.basis;
  const basis = basisFromQuaternion(cam.orientation ?? orientationFromGeo(cam.lng, cam.lat));
  const value: GlobeBasis = {
    s0: Math.sin(cam.lng * D2R),
    c0: Math.cos(cam.lng * D2R),
    sp: Math.sin(cam.lat * D2R),
    cp: Math.cos(cam.lat * D2R),
    cx: cam.w / 2,
    cy: cam.h / 2,
    R: globeRadius(cam.zoom),
    right: basis.right,
    up: basis.up,
    forward: basis.forward,
    perspective: cam.perspective ?? 0,
  };
  basisCache.set(cam, {
    lng: cam.lng,
    lat: cam.lat,
    zoom: cam.zoom,
    w: cam.w,
    h: cam.h,
    perspective: cam.perspective ?? 0,
    qx: q?.x,
    qy: q?.y,
    qz: q?.z,
    qw: q?.w,
    basis: value,
  });
  return value;
}

const ringBoxCache = new WeakMap<number[], [number, number, number, number]>();

export function globeRingBox(ring: number[]): [number, number, number, number] {
  const hit = ringBoxCache.get(ring);
  if (hit) return hit;
  let minLng = 180, minLat = 90, maxLng = -180, maxLat = -90;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const lng = ring[i];
    const lat = ring[i + 1];
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  const box: [number, number, number, number] = [minLng, minLat, maxLng, maxLat];
  ringBoxCache.set(ring, box);
  return box;
}

/** 烘焙后的环：单位球向量 + 度包围盒 + 极点标记 + 原环引用 */
export interface PackedRing {
  /** 单位球向量，3 floats/顶点：[cos(lat)cos(lng), cos(lat)sin(lng), sin(lat)] */
  vec: Float32Array;
  /** 度包围盒 [minLng, minLat, maxLng, maxLat]——原实现每帧重扫一遍，现在白送 */
  box: [number, number, number, number];
  /** 顶点数 */
  n: number;
  /** 极点顶点标记（|lat|≥89.9，与原实现同阈值）；绝大多数环为 null（无极点） */
  pole: Uint8Array | null;
  /** 原度环：ringContainsPoint（limb 弧方向判定）还要在度上跑 */
  ring: number[];
}

/** 环身份 → 烘焙缓存。环是加载产物（buildRings 生成后不再改动），身份稳定；
 *  dropWorldOutline 扔掉数据缓存时这里跟着 GC，不用手动清理 */
const packedCache = new WeakMap<number[], PackedRing>();

/** 度环 → 单位球向量。首次绘制时算一次（4 三角/顶点），之后每帧零三角 */
export function packedRing(ring: number[]): PackedRing {
  const hit = packedCache.get(ring);
  if (hit) return hit;
  const n = ring.length >> 1;
  const vec = new Float32Array(n * 3);
  const box: [number, number, number, number] = [180, 90, -180, -90];
  let hasPole = false;
  for (let i = 0; i < n; i++) {
    const lng = ring[i * 2];
    const lat = ring[i * 2 + 1];
    const la = lat * D2R;
    const cp = Math.cos(la);
    vec[i * 3] = cp * Math.cos(lng * D2R);
    vec[i * 3 + 1] = cp * Math.sin(lng * D2R);
    vec[i * 3 + 2] = Math.sin(la);
    if (lng < box[0]) box[0] = lng;
    if (lng > box[2]) box[2] = lng;
    if (lat < box[1]) box[1] = lat;
    if (lat > box[3]) box[3] = lat;
    if (lat >= 89.9 || lat <= -89.9) hasPole = true;
  }
  let pole: Uint8Array | null = null;
  if (hasPole) {
    pole = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const lat = ring[i * 2 + 1];
      if (lat >= 89.9 || lat <= -89.9) pole[i] = 1;
    }
  }
  const packed: PackedRing = { vec, box, n, pole, ring };
  packedCache.set(ring, packed);
  return packed;
}

/** 单位球向量 → 屏幕坐标，写入 out[k..k+2] = [x, y, z]。纯乘加，无三角无分配。
 *  与 globeProject 数学等价：经度差不用显式 wrap——sin/cos 对 360° 周期天然
 *  收敛，跨日界线的点自动落在近侧（与 globeProject 的 lo 取模等价）。 */
export function projectUnit(
  vx: number,
  vy: number,
  vz: number,
  b: GlobeBasis,
  out: Float64Array,
  k: number
) {
  if (b.right && b.up && b.forward) {
    const wx = vy;
    const wy = vz;
    const wz = vx;
    const x = b.right.x * wx + b.right.y * wy + b.right.z * wz;
    const y = b.up.x * wx + b.up.y * wy + b.up.z * wz;
    const z = b.forward.x * wx + b.forward.y * wy + b.forward.z * wz;
    const scale = projectionScale(z, b.perspective ?? 0);
    out[k] = b.cx + b.R * x * scale;
    out[k + 1] = b.cy - b.R * y * scale;
    out[k + 2] = z;
    return;
  }
  const xp = b.c0 * vy - b.s0 * vx; // = cos(lat)·sin(lng−lng0)
  const z1 = b.c0 * vx + b.s0 * vy; // = cos(lat)·cos(lng−lng0)
  const yp = b.cp * vz - b.sp * z1;
  out[k] = b.cx + b.R * xp;
  out[k + 1] = b.cy - b.R * yp;
  out[k + 2] = b.cp * z1 + b.sp * vz; // 相机系 z（>0 正面可见）
}

// 每帧复用的投影暂存（[x,y,z] × (n+1) 顶点）：原实现每环 new n+1 个 GlobePoint
// 对象，10m 底图一帧几万个短命对象，GC 抖动是帧时毛刺的另一半
let projScratch = new Float64Array(0);
function scratchFor(n1: number): Float64Array {
  const need = n1 * 3;
  if (projScratch.length < need) projScratch = new Float64Array(need * 2);
  return projScratch;
}

/** 按固定步长采样一条经纬度线并描上线（过 limb 自然断开；经纬网用） */
function strokeGlobeLine(
  ctx: CanvasRenderingContext2D,
  cam: GlobeCam,
  at: (t: number) => [number, number],
  samples = 24
) {
  const pen = limbPen(ctx, cam);
  for (let i = 0; i <= samples; i++) {
    const [lng, lat] = at(i / samples);
    pen.push(globeProject(lng, lat, cam));
  }
}

/** 球面经纬网：经线每 step 度一条（lat 采样），纬线每 step 度一条（lng 采样）。
 *  步长默认 30°：10° 在平面地图上是淡直线很合适，但球面上 36 条经线往极点
 *  收敛会炸成一片扇骨（极区视图尤其明显），30° 才像一颗正经地球的经纬网。
 *  采样密度随球半径自适应：弦切差压到 ~2px 以内，大球上画出来的才是弧线。 */
/**
 * 球面经纬网。分两层：
 *  ① 常规网格——经线 30° 一条、纬线 ±30/±60，很淡，只交代「这是颗球」
 *  ② 强调线——赤道（南北纬的分界）、本初子午线（东西经的分界）、180° 经线
 *     （国际日期变更线），再标出南北极点。这几条才是看图时的方位锚点。
 *
 *  alpha 是总强度（开关的渐强渐弱靠它），emphasis 是强调线相对常规线的权重；
 *  breath 由调用方给的呼吸系数（0..1），用于强调线的缓慢明暗。
 *  经纬网默认不画：球体本身就是经纬网的实体化，再糊一层淡线只会显脏。
 */
export function globeGraticule(
  ctx: CanvasRenderingContext2D,
  cam: GlobeCam,
  alpha: number,
  emphasis = 0.4,
  breath = 1,
  unit = 1
) {
  if (alpha <= 0.004) return;
  const R = globeRadius(cam.zoom);
  const seg = Math.max(8, Math.min(96, Math.round(Math.sqrt(R) * 1.5)));
  const TWO_PI = Math.PI * 2;

  ctx.save();
  ctx.lineCap = "round";

  // ① 常规网格：0° 经线与赤道留给强调层，这里跳过
  ctx.beginPath();
  for (let lng = -150; lng < 180; lng += 30) {
    strokeGlobeLine(ctx, cam, (t) => [lng, -90 + t * 180], seg);
  }
  for (const lat of [-60, -30, 30, 60]) {
    strokeGlobeLine(ctx, cam, (t) => [-180 + t * 360, lat], seg * 2);
  }
  ctx.lineWidth = 1 * unit;
  ctx.strokeStyle = `rgba(${GRATICULE_RGB},${(0.09 * alpha).toFixed(4)})`;
  ctx.stroke();

  // ② 强调线：赤道 + 本初子午线 + 180° 经线
  ctx.beginPath();
  strokeGlobeLine(ctx, cam, (t) => [-180 + t * 360, 0], seg * 2);
  strokeGlobeLine(ctx, cam, (t) => [0, -90 + t * 180], seg);
  strokeGlobeLine(ctx, cam, (t) => [180, -90 + t * 180], seg);
  ctx.lineWidth = Math.max(1.1, R * 0.0022);
  ctx.strokeStyle = `rgba(${GRATICULE_RGB},${(emphasis * alpha * breath).toFixed(4)})`;
  ctx.stroke();

  // 南北极：极点不是线，画环 + 十字当「顶」的标记
  const pr = Math.max(4, Math.min(11, R * 0.016));
  for (const lat of [90, -90]) {
    const p = globeProject(0, lat, cam);
    if (!p.visible) continue;
    if (p.x < -pr * 3 || p.x > cam.w + pr * 3 || p.y < -pr * 3 || p.y > cam.h + pr * 3) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, pr, 0, TWO_PI);
    ctx.moveTo(p.x - pr * 2.1, p.y);
    ctx.lineTo(p.x + pr * 2.1, p.y);
    ctx.moveTo(p.x, p.y - pr * 2.1);
    ctx.lineTo(p.x, p.y + pr * 2.1);
    ctx.lineWidth = Math.max(1, R * 0.0018);
    ctx.strokeStyle = `rgba(${GRATICULE_RGB},${(emphasis * alpha * breath * 1.1).toFixed(4)})`;
    ctx.stroke();
    // 极点注记：只标北极/南极。偏移一律朝球心方向——极点贴到球缘时，
    // 朝外摆的注记会被球盘裁掉；极点转到球心正上方时朝内没有方向了，
    // 退化成「北极在下、南极在上」。
    ctx.font = `10px system-ui, -apple-system, "PingFang SC", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = `rgba(${GRATICULE_RGB},${(emphasis * alpha * breath * 1.3).toFixed(4)})`;
    const vx = cam.w / 2 - p.x;
    const vy = cam.h / 2 - p.y;
    const vlen = Math.hypot(vx, vy);
    const nearCenter = vlen < R * 0.25;
    const lx = nearCenter ? p.x : p.x + (vx / vlen) * pr * 2.9;
    const ly = nearCenter
      ? p.y + (lat > 0 ? pr * 2.9 : -pr * 2.9)
      : p.y + (vy / vlen) * pr * 2.9;
    ctx.fillText(lat > 0 ? "北极" : "南极", lx, ly);
  }

  ctx.restore();
}

/** 包围盒粗筛：盒子中心在正面 → 画；在背面但张角够大（跨到 limb 附近）也画。
 *  宁可多画几个不出现的国家，不可把可见的裁掉。 */
export function globeBoxVisible(
  cam: GlobeCam,
  box: [number, number, number, number],
  centerLng?: number
): boolean {
  // 跨 ±180° 的国家 box 是 [-180, 180]，(min+max)/2 会把中心落到大西洋上
  // （俄罗斯因此被判到背面）——这种国家请传圆周中心经度。
  const clng = centerLng ?? (box[0] + box[2]) / 2;
  const p = globeProject(clng, (box[1] + box[3]) / 2, cam);
  if (p.z > 0) return true;
  const theta = Math.acos(Math.max(-1, Math.min(1, p.z))) / D2R;
  const r = Math.max(box[2] - box[0], box[3] - box[1]) / 2;
  return theta < 90 + r;
}

/** 包围盒是否可能落在**屏幕视口**里（球面）。
 *
 *  globeBoxVisible 只判「在盘面上」：判过关的环还是会被逐顶点投影再画出屏，
 *  10m 底图逐帧 trace 的白烧大头在这。这里加视口矩形粗筛：盒中心投影，
 *  盒的角距换算成屏幕半径，矩形扩那么多后不相交就整盒跳过。
 *  粗筛只求不漏（漏画是空白，多画只是性能）：cos 往小取、半径往外放。 */
export function globeBoxOnScreen(
  cam: GlobeCam,
  box: [number, number, number, number],
  centerLng: number | undefined,
  w: number,
  h: number
): boolean {
  const clng = centerLng ?? (box[0] + box[2]) / 2;
  const clat = (box[1] + box[3]) / 2;
  const p = globeProject(clng, clat, cam);
  const R = globeRadius(cam.zoom);
  if (p.z <= 0) {
    // 背面：退回球缘判据（贴着 limb 的盒子仍可能露出一条边）
    const theta = Math.acos(Math.max(-1, Math.min(1, p.z))) / D2R;
    const r = Math.max(box[2] - box[0], box[3] - box[1]) / 2;
    return theta < 90 + r;
  }
  const rLat = (Math.abs(box[3] - box[1]) / 2) * D2R * R;
  // 经度方向的屏幕半径用盒内最大 cos（最低纬的那条边）换算
  const latEdge = Math.min(Math.abs(box[1]), Math.abs(box[3]));
  const cosMax = Math.max(0.25, Math.cos(Math.min(88, latEdge) * D2R));
  const rLng = (Math.abs(box[2] - box[0]) / 2) * D2R * R * cosMax;
  const px = Math.max(rLng, rLat) + 12;
  return p.x + px > 0 && p.x - px < w && p.y + px > 0 && p.y - px < h;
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
