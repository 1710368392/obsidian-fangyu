/** 球模式（正交投影）：整个简图就是一颗地球。
 *
 *  与平面地图共享 center/zoom 语义：R = 256·2^z / 2π，保证「相机正下方的
 *  地面尺度」与 Mercator 完全一致——第三期做球↔平面自动过渡时两边尺度连续，
 *  切换瞬间不需要修正相机。球模式只属于简图；在线瓦片与图片世界保持平面。
 *
 *   Canvas 2D 画球的三件事：
 *   ① 正交投影 + 背面标记（z = 与相机中心的天顶角余弦）
 *   ② 多边形过地平线时按 z 线性插值切在 limb 上（投影对相机系坐标是线性的，
 *      屏幕坐标同样线性插值），背面段整体跳过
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
 * 把一度坐标环画到球面上。ring = [lng, lat, ...] 扁平数组，自动闭合。
 * 先过一遍无三角函数的包围盒粗筛：整环在背面且张角小 → 直接跳过
 * （球模式下世界数据量大，逐环预筛比每顶点投影省一个量级）。
 * 注意：跨国界 limb 的多边形，隐藏段的两个切口之间用弦闭合（隐式 close），
 *  limb 处有一两个像素的近似——球体边缘看不出来，Phase 3 如果吹毛求疵再补弧线。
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
  const pen = limbPen(ctx);
  for (let i = 0; i <= n; i++) {
    // i === n 时回到起点，完成闭合边
    const j = i % n;
    pen.push(globeProject(ring[j * 2], ring[j * 2 + 1], cam));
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

/** 球面经纬网：经线每 step 度一条（lat 采样），纬线每 step 度一条（lng 采样）。 */
export function globeGraticule(
  ctx: CanvasRenderingContext2D,
  cam: GlobeCam,
  step = 10,
  sample = 5
) {
  for (let lng = -180; lng < 180; lng += step) {
    strokeGlobeLine(ctx, cam, (t) => [lng, -90 + t * 180], sample);
  }
  for (let lat = -80; lat <= 80; lat += step) {
    strokeGlobeLine(ctx, cam, (t) => [-180 + t * 360, lat], sample * 4);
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
