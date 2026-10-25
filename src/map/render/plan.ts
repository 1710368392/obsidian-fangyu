import { OutlineLevels } from "../../settings";

/** 详细度开关的聚合判定：全关 = 真正的空白地图，只留底色。 */
export function anyLevel(lv: OutlineLevels): boolean {
  return !!(lv.continent || lv.country || lv.admin1 || lv.admin2 || lv.admin3);
}

/** 中国陆地是否要铺底：只开「洲」时不铺（与原来的 `国 || 省 || 市 || 县` 等价）。 */
export function anyBoundaryLevel(lv: OutlineLevels): boolean {
  return !!(lv.country || lv.admin1 || lv.admin2 || lv.admin3);
}
