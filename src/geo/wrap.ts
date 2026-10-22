/** 经度环绕工具：让平面地图水平方向可以无限平移（跨 180° 无缝）。
 *  Web Mercator 的 x 是线性的，环绕只需在「差值」与「归一化」两处处理：
 *  投影前把经度差收敛到 [-180, 180)，几何绘制时按 360° 周期补拷贝。 */
import { TILE } from "./mercator";

/** 归一化到 [-180, 180)。180 归到 -180，保证一圈只有一个边界。
 *  单次取模 + 分支：区间内的值恒等返回（浮点零误差），只有真正越界才做一次加减。 */
export function wrapLng(lng: number): number {
  const x = lng % 360;
  if (x >= 180) return x - 360;
  if (x < -180) return x + 360;
  return x;
}

/** from → to 的最短有向经度差，落在 [-180, 180)。
 *  跨日界线时走「近路」：179 → -179 是 +2 而不是 -358。 */
export function deltaLng(from: number, to: number): number {
  return wrapLng(to - from);
}

/**
 * 世界（z=0 烘焙坐标，整圈宽 TILE px）在视口 [v0, v1]（世界 px）内可见的拷贝序号。
 * 拷贝 k 覆盖 [k*TILE, (k+1)*TILE)；跨 180° 平移时几何在两侧重复出现，实现无缝。
 * 视口完全落在一个拷贝内时只返回一份（正常缩放下的常见情形，零额外开销）。
 */
export function visibleWorldCopies(v0: number, v1: number): number[] {
  const out: number[] = [];
  for (let k = Math.floor(v0 / TILE); k <= Math.floor(v1 / TILE); k++) out.push(k);
  return out;
}

/** 经纬度包围盒 [minLng, minLat, maxLng, maxLat] 是否落在以 centerLng 为中心、
 *  半宽 halfLng 的经度视窗内。基于端点的圆弧距离判定，正确处理两种坑：
 *  ① 盒子跨 180°（俄罗斯、斐济）——算术中心会跑到地球另一边；
 *  ② 视窗中心在日界线附近——端点差值可能绕一圈。
 *  判定偏保守（拿不准就判可见）：裁错是 visual bug，多画一帧只是性能。 */
export function lngBoxVisible(
  centerLng: number,
  halfLng: number,
  box: [number, number, number, number]
): boolean {
  if (halfLng * 2 >= 360) return true;
  const d0 = deltaLng(centerLng, box[0]);
  const d1 = deltaLng(centerLng, box[2]);
  const a0 = Math.abs(d0);
  const a1 = Math.abs(d1);
  // 两端分居中心两侧且近路过 0 → 盒子跨过视窗中心，距离为 0
  const crossZero = d0 > 0 !== d1 > 0 && a0 + a1 <= 180;
  const dist = crossZero ? 0 : Math.min(a0, a1);
  return dist <= halfLng;
}
