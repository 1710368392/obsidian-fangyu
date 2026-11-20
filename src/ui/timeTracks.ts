/** 年份显示的两个纯函数 + 区间写法。
 *
 *  这里原先是「时间轴轨道面板（方案 C）」的整块实现（TimeTracks 类 + .fy-trk-* DOM）。
 *  那套图层镜像逻辑在 2026-10-28 的演出台重构里被撤下（见 mapView 的注释），类再没被实例化，
 *  只剩下面这三个函数还在被 mapView / propsPanel 用来格式化 `存在:`。
 *  活的区间条是 showEditor 的年谱 `.bar`，不是这里的 .fy-trk-bar。
 */
import { formatYearShort } from "../core/geo/year";

/** 年显示：整数年直接写；带小数写 YYYY-MM（与解析端对齐） */
export function fmtYear(v: number): string {
  return formatYearShort(v);
}

/** 写 `存在:` 的「止」端。解析端把月份当「含该月末」（`asEnd` 会补一个月），
 *  所以 126 年 2 月初这个瞬间要写成 `126-01`；沿用起点那套写法（+1 月）会让读回来的值
 *  多 1/12 年——每拖一次标点，止端就累积漂一格。 */
function fmtYearEnd(v: number): string {
  const MONTH = 1 / 12;
  const whole = Math.floor(v + 1e-6);
  const frac = v - whole;
  const idx = Math.round(frac * 12);
  if (frac > 1e-6 && Math.abs(frac - idx * MONTH) < 1e-5 && idx >= 1 && idx <= 12) {
    return `${whole}-${String(idx).padStart(2, "0")}`;
  }
  return fmtYear(v);
}

export function fmtInterval(s: number, e: number): string {
  return e - s <= 0.15 ? fmtYear(s) : `${fmtYear(s)}..${fmtYearEnd(e)}`;
}
