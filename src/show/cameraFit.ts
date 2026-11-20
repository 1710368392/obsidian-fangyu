/** 点位 → 取景：自动运镜和模板共用的一条粗略换算。
 *  不是 Web 墨卡托的精确 fitBounds，只求“站在高处看得全、贴近终点看得清”。 */

import type { CameraView } from "../core/scene/types";

export interface GeoPoint {
  lat: number;
  lng: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function validPoints(points: GeoPoint[]): GeoPoint[] {
  return points.filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180
  );
}

/** adjust：在基础缩放上加几档（正 = 更近，负 = 更远）。 */
export function fitView(points: GeoPoint[], adjust = 0): CameraView | null {
  const pts = validPoints(points);
  if (!pts.length) return null;
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const span = Math.max(maxLat - minLat, maxLng - minLng);
  const base = span > 30 ? 3.2 : span > 15 ? 4.2 : span > 6 ? 5.2 : span > 2 ? 6.4 : 7.6;
  return {
    lat: round3(clamp((minLat + maxLat) / 2, -85, 85)),
    lng: round3(clamp((minLng + maxLng) / 2, -180, 180)),
    zoom: round3(clamp(base + adjust, 1, 18)),
  };
}
