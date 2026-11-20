/** 镜头采样：`镜头:` 关键帧 + 年份 → 中心与缩放。
 *
 *  纯函数，不碰视图状态 —— 地图视图和将来的网页版图志共用同一套取景逻辑，
 *  否则两边运镜会慢慢走偏。
 */

import { easeOf } from "../core/anim/ease";
import { clamp } from "../geo/mercator";
import type { CameraKey } from "../core/scene/types";

export interface CameraSample {
  lng: number;
  lat: number;
  zoom: number;
}

/**
 * @returns null 表示这一帧不该抢镜头（没有关键帧，或年份在关键帧覆盖区之外）
 */
export function sampleCamera(
  keys: CameraKey[],
  year: number,
  limits: { minZoom: number; maxZoom: number }
): CameraSample | null {
  if (!keys.length) return null;
  const first = keys[0];
  const last = keys[keys.length - 1];
  // 给端点留半年的咬合区；再往外就不抢镜头了
  if (year < first.t - 0.5 || year > last.t + 0.5) return null;

  const z = (v: number) => clamp(v, limits.minZoom, limits.maxZoom);
  if (year <= first.t || keys.length === 1) return { lng: first.lng, lat: first.lat, zoom: z(first.zoom) };
  if (year >= last.t) return { lng: last.lng, lat: last.lat, zoom: z(last.zoom) };

  for (let i = 1; i < keys.length; i++) {
    if (year <= keys[i].t) {
      const a = keys[i - 1];
      const b = keys[i];
      const span = b.t - a.t;
      const u = span > 0 ? clamp((year - a.t) / span, 0, 1) : 1;
      const e = easeOf(b.ease)(u);
      return {
        lng: a.lng + (b.lng - a.lng) * e,
        lat: a.lat + (b.lat - a.lat) * e,
        zoom: z(a.zoom + (b.zoom - a.zoom) * e),
      };
    }
  }
  return null;
}
