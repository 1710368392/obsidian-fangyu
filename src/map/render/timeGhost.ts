/** 时间差分鬼影：上一年在场、今年已消失的点/路线。
 *
 *  纯选择逻辑，不画、不写数据；渲染端只负责把选出来的对象画成朱砂虚线。
 */
export interface GhostRouteLike {
  start: number | null;
  end: number | null;
}

/** 路线在某个世界年是否在场（起止都是闭区间；空端 = 不限）。 */
export function routeAliveAt(r: GhostRouteLike, y: number): boolean {
  if (r.start != null && y < r.start - 1e-9) return false;
  if (r.end != null && y > r.end + 1e-9) return false;
  return true;
}

/** 上一年还在、今年已消失的点。
 *  存活判断由调用方给，这样能带上本场片段覆盖（mapView.aliveAt），不另造一套年代规则。 */
export function ghostPlaces<T>(
  places: T[],
  isAlive: (p: T, year: number) => boolean,
  year: number,
  delta = 1
): T[] {
  const prev = year - delta;
  return places.filter((p) => isAlive(p, prev) && !isAlive(p, year));
}

/** 上一年还在、今年已消失的路线。 */
export function ghostRoutes<T extends GhostRouteLike>(routes: T[], year: number, delta = 1): T[] {
  const prev = year - delta;
  return routes.filter((r) => routeAliveAt(r, prev) && !routeAliveAt(r, year));
}
