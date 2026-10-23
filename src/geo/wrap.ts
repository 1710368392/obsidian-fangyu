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

/** 一组环（扁平 [lng,lat,...]）的经度「圆周中心 + 半宽」。
 *
 *  为什么不能拿 min/max 聚合：跨 ±180° 的国家（俄罗斯 19°E~169°W、斐济）会得出
 *  lng [-180, 180]，再经 deltaLng 取最短差值就是 0° —— 判宽得 0px，内部界永远不画，
 *  取景也会飞到大西洋。
 *
 *  中心取「圆周上最大空隙的正对面」而不是向量平均：采样点的密度跟面积无关，
 *  俄罗斯的欧洲部分区多又密，向量平均会被拉到 68°E（真值约 105°E），
 *  半宽跟着从 171° 虚增到 246°，取景就偏宽。
 *
 *  半宽取「中心到最远顶点的角距」，宁可偏大（多画一帧只是性能，漏画是一片空白）。
 *  中心按步长 8 隔点采样够用；半宽遍历全部顶点，避免采样漏掉最远的那个角。 */
export function lngSpanOfRings(
  rings: number[][]
): { centerLng: number; halfSpanLng: number } {
  const lngs: number[] = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 8) {
      lngs.push(((ring[i] % 360) + 360) % 360);
    }
  }
  if (!lngs.length) return { centerLng: 0, halfSpanLng: 0 };
  lngs.sort((a, b) => a - b);
  // 环绕空隙（末点 → 首点 + 360）先当最大，再跟内部空隙比
  let gap = lngs[0] + 360 - lngs[lngs.length - 1];
  let gapMid = (lngs[lngs.length - 1] + lngs[0] + 360) / 2;
  for (let i = 0; i + 1 < lngs.length; i++) {
    const g = lngs[i + 1] - lngs[i];
    if (g > gap) {
      gap = g;
      gapMid = (lngs[i] + lngs[i + 1]) / 2;
    }
  }
  const centerLng = wrapLng(gapMid + 180);
  let halfSpanLng = 0;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const d = Math.abs(deltaLng(centerLng, ring[i]));
      if (d > halfSpanLng) halfSpanLng = d;
    }
  }
  return { centerLng, halfSpanLng };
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
