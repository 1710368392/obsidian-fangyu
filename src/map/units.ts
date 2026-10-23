/** 线宽单位（R0.3）。
 *
 *  所有地图内容的线宽都以画宽为参照：同一张图在 900px 的窗口和 2071px 的
 *  图版上是同一种粗细（以前是绝对 px，两种场合两种观感）。图版导出时
 *  mapView 会把 this.w 换成图版宽度，unit 自动跟着走，无需特判。
 *
 *  取 w/1200：当前主役画幅下 ≈1，等于肉眼已习惯的观感。
 *  镜制 [0.55, 2.2]：再细，印章级小图上海岸线会断；再粗，国界会糊成一团。
 */

import { clamp } from "../geo/mercator";

export function lineUnit(w: number): number {
  return clamp(w / 1200, 0.55, 2.2);
}
