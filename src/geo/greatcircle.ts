/** 大圆（球面最短路径）：长路线「贴地」用的纯函数（R6.4 / C3）。
 *
 *  为什么需要：屏幕空间贝塞尔只管「屏幕上好看」，一条西安→敦煌的直线会横穿
 *  真实的弧形地表——长线看起来像浮在空中。长跳先按大圆插值经纬度再投影，
 *  线就贴着地表走，也不用 clipPolylineToDisk 兜底。
 *
 *  单位：输入输出都是度；内部转弧度。
 */

const D = Math.PI / 180;

/** 两点的球面角距（度）：0 = 同一点，180 = 对跖 */
export function gcAngleDeg(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const p1 = aLat * D;
  const p2 = bLat * D;
  const dl = (bLng - aLng) * D;
  const c = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl);
  return Math.acos(Math.max(-1, Math.min(1, c))) / D;
}

/** 大圆上按比例 t（0→1）取点：slerp 在单位球上做，跨日界天然正确 */
export function gcPointAt(
  aLat: number,
  aLng: number,
  bLat: number,
  bLng: number,
  t: number
): { lat: number; lng: number } {
  const p1 = aLat * D;
  const l1 = aLng * D;
  const p2 = bLat * D;
  const l2 = bLng * D;
  const x1 = Math.cos(p1) * Math.cos(l1);
  const y1 = Math.cos(p1) * Math.sin(l1);
  const z1 = Math.sin(p1);
  const x2 = Math.cos(p2) * Math.cos(l2);
  const y2 = Math.cos(p2) * Math.sin(l2);
  const z2 = Math.sin(p2);
  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const w = Math.acos(dot);
  if (w < 1e-9) return { lat: aLat, lng: aLng };
  const s1 = Math.sin((1 - t) * w) / Math.sin(w);
  const s2 = Math.sin(t * w) / Math.sin(w);
  const x = s1 * x1 + s2 * x2;
  const y = s1 * y1 + s2 * y2;
  const z = s1 * z1 + s2 * z2;
  return { lat: Math.asin(Math.max(-1, Math.min(1, z))) / D, lng: Math.atan2(y, x) / D };
}
