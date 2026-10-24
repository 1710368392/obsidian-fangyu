/** 外国一级行政区（admin-1）的绘制策略。
 *
 *  抽成独立模块的原因：这块逻辑与界面无关（工具栏/面板 dock 怎么改都不影响它），
 *  单独放一处，主视图里只留调用点，改动面小、好合并。
 *
 *  数据来自 Natural Earth 1:10m admin-1（public domain），
 *  由 tools/build-admin1.mjs 构建成 data/world-admin1.json。
 */

import { lngBoxVisible } from "../geo/wrap";
import { globeRadius } from "./globe";
import { WorldAdmin1, WorldAdmin1Country } from "./worldOutline";

/** 判宽门槛统一放在 lod.ts（中国与外国共用一套尺子），这里转出以保持旧引用可用 */
export { MIN_COUNTRY_PX } from "./lod";
import { MIN_COUNTRY_PX } from "./lod";

/** 挑出「值得画一级区界」的国家。
 *
 *  mode=flat  : 按经度跨度 × 像素/度 算屏幕宽度
 *  mode=globe : 按球面投影后的横向弧长算（R·cos(lat)·Δλ）
 */
export function visibleAdmin1Countries(
  admin1: WorldAdmin1 | null,
  mode: "flat" | "globe",
  view: {
    centerLng: number;
    halfLng: number;
    zoom: number;
    pxPerDeg?: number;
  },
  /** 判宽门槛（缺省 MIN_COUNTRY_PX；LOD 用更大的值收窄名单） */
  minPx = MIN_COUNTRY_PX
): WorldAdmin1Country[] {
  if (!admin1) return [];
  const out: Array<{ c: WorldAdmin1Country; w: number }> = [];
  for (const c of admin1.countries) {
    const [, by0, , by1] = c.box;
    // 国家在画面上是否可见（经度用最短差值，跨日界线的国家不误裁）
    if (!lngBoxVisible(view.centerLng, view.halfLng, c.box)) continue;
    // 跨度必须用圆周中心 + 半宽：俄罗斯/美国/新西兰/斐济的 box 是 [-180, 180]，
    // 对它取最短差值会得 0°，判宽恒为 0px，这些国家的内部界就永远画不出来。
    const spanLng = c.halfSpanLng * 2;
    let wpx: number;
    if (mode === "flat") {
      wpx = spanLng * (view.pxPerDeg ?? 0);
    } else {
      // 球面：1° 经度的屏幕弧长 ≈ R·cos(lat)·Δλ
      const R = globeRadius(view.zoom);
      const midLat = (by0 + by1) / 2;
      wpx = ((spanLng * Math.PI) / 180) * R * Math.cos((midLat * Math.PI) / 180);
    }
    if (wpx >= minPx) out.push({ c, w: wpx });
  }
  // 按屏幕宽度从大到小：LOD 取前几个时先顾最显眼的
  out.sort((a, b) => b.w - a.w);
  return out.map((x) => x.c);
}
