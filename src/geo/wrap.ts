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
/** 海外属地判定门槛：占用弧内相邻采样点经度差超过它，视为隔洋的两块地。
 *  实测参照：法国本土↔法属圭亚那 46°、葡萄牙↔亚速尔 16° 要切；
 *  印尼诸岛（<10°）、日本列岛（<10°）、新西兰两岛（经度重合）不能切。 */
const OVERSEAS_GAP = 15;

export interface LngSpan {
  centerLng: number;
  /** 经度半宽（度）：主集群中心到其最远顶点的角距 */
  halfSpanLng: number;
  /** 主集群的纬度范围（海外属地的纬度不参与——聚焦取景的纵向边界） */
  latMin: number;
  latMax: number;
}

/** 国家的经度主集群：圆周最大间隙定「占用弧」，弧内 > OVERSEAS_GAP 的空缺
 *  切出海外属地，取点数最多的一簇算中心 / 半宽 / 纬度范围。
 *
 *  为什么不能只用整弧：法国（本土 + 法属圭亚那）、美国（本土 + 阿拉斯加）
 *  的盒子中心会被海外省拖到洋里——2026-10-24 实测聚焦法国，取景中心落在
 *  (-22.5°E, 29.5°N) 的大西洋里，就是这么来的。判宽同理：海外属不该让
 *  本土「永远够宽」而把一级区画到球外。
 *
 *  单簇国家（绝大多数）与旧行为完全一致：中心 = 占用弧中点，半宽 = 全点最远角距。 */
export function lngSpanOfRings(rings: number[][]): LngSpan {
  // 采样：每 2 点取 1（切簇要看得细；加载时一次性成本，可接受）
  const pts: Array<[number, number]> = [];
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 4) {
      pts.push([((ring[i] % 360) + 360) % 360, ring[i + 1]]);
    }
  }
  if (!pts.length) return { centerLng: 0, halfSpanLng: 0, latMin: -90, latMax: 90 };
  pts.sort((a, b) => a[0] - b[0]);
  const n = pts.length;

  // ① 圆周最大间隙（含末→首的环绕空隙）= 国界外那片洋；占用弧从间隙后一站开始
  let gap = pts[0][0] + 360 - pts[n - 1][0];
  let gapAt = n - 1; // 该间隙在 sorted[gapAt] 与 sorted[gapAt+1] 之间
  for (let i = 0; i + 1 < n; i++) {
    const g = pts[i + 1][0] - pts[i][0];
    if (g > gap) {
      gap = g;
      gapAt = i;
    }
  }

  // ② 从占用弧起点起把点排成一行（绕回起点的 +360，等价于整体平移坐标系）
  const ordered: Array<[number, number]> = [];
  for (let j = 0; j < n; j++) {
    const idx = (gapAt + 1 + j) % n;
    const p = pts[idx];
    ordered.push(idx <= gapAt ? [p[0] + 360, p[1]] : [p[0], p[1]]);
  }

  // ③ 弧内空隙 > 门槛即切簇；取点数最多的一簇（点数 = 国土规模的代理）
  let bestStart = 0;
  let bestEnd = n - 1;
  let bestCount = -1;
  let start = 0;
  for (let i = 1; i <= n; i++) {
    const cut = i === n || ordered[i][0] - ordered[i - 1][0] > OVERSEAS_GAP;
    if (cut) {
      if (i - start > bestCount) {
        bestCount = i - start;
        bestStart = start;
        bestEnd = i - 1;
      }
      start = i;
    }
  }

  const lo = ordered[bestStart][0];
  const hi = ordered[bestEnd][0];
  const centerLng = wrapLng((lo + hi) / 2);
  let halfSpanLng = 0;
  let latMin = 90;
  let latMax = -90;
  for (let i = bestStart; i <= bestEnd; i++) {
    const d = Math.abs(deltaLng(centerLng, ordered[i][0]));
    if (d > halfSpanLng) halfSpanLng = d;
    if (ordered[i][1] < latMin) latMin = ordered[i][1];
    if (ordered[i][1] > latMax) latMax = ordered[i][1];
  }
  return { centerLng, halfSpanLng, latMin, latMax };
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
  // 宽盒（跨度 ≥180°，欧亚大陆主环这类）永远保守判可见：shortest-delta 逻辑
  // 对它必然算错——盒子包住大半圈经度，中心明明在盒内，两端的最短差却把它
  // 判到「远处」直接裁掉，大陆填充整层消失（2026-10-24 z6.8 平面模式外国
  // 渲染失效的根因）。宽环只有几根，多画无妨。
  if (box[2] - box[0] >= 180) return true;
  const d0 = deltaLng(centerLng, box[0]);
  const d1 = deltaLng(centerLng, box[2]);
  const a0 = Math.abs(d0);
  const a1 = Math.abs(d1);
  // 两端分居中心两侧且近路过 0 → 盒子跨过视窗中心，距离为 0
  const crossZero = d0 > 0 !== d1 > 0 && a0 + a1 <= 180;
  const dist = crossZero ? 0 : Math.min(a0, a1);
  return dist <= halfLng;
}
