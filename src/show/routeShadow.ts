/** 骨架 → 只读「影子路线」：把一条线包装成 FangyuRoute 的形状，
 *  只为复用老路线的交战渲染（双色行军 / 会战冲击 / 败方消散）与特效。
 *
 *  影子对象不写盘、不进索引、不参与拾取；path 用 `sk:` 前缀，
 *  与真路线的 `r:path` key 区分开。站点只取锚点（军队沿站点推进，
 *  不需要骨架的自由采样点）。
 */

import type { Engagement, EngagementSide } from "../core/scene/types";
import type { DockLayer } from "../settings";
import type { FangyuRoute, Place, RouteStop } from "../index/placeIndex";
import { parseEngagements } from "../index/engagements";
import { anchorsOf, routeStudioOf, type RouteSkeleton, type RouteStudioData } from "./routeStudioModel";
import { skeletonKey } from "./routeMaterials";

/** 影子路线的 path 前缀：渲染侧据此区分真路线与线。 */
export const SHADOW_PREFIX = "sk:";

export const isShadowRoute = (r: { path: string }): boolean => r.path.startsWith(SHADOW_PREFIX);

/** 一条线的站点坐标：place 用地点投影坐标，coord 用自带坐标，missing 跳过。 */
function stopsOf(sk: RouteSkeleton, places: Place[]): RouteStop[] {
  const out: RouteStop[] = [];
  for (const a of anchorsOf(sk)) {
    if (a.kind === "missing") continue;
    if (a.kind === "coord" && Number.isFinite(a.lat) && Number.isFinite(a.lng)) {
      out.push({
        name: a.name, lat: a.lat!, lng: a.lng!,
        gLat: a.lat!, gLng: a.lng!,
        date: a.date, year: a.year ?? null, note: a.note,
        kind: "coord", srcIndex: out.length,
      });
      continue;
    }
    const p = a.placeId ? places.find((x) => x.id === a.placeId) : null;
    if (!p) continue;
    out.push({
      name: a.name || p.label || p.title,
      lat: p.lat, lng: p.lng, gLat: p.gLat ?? p.lat, gLng: p.gLng ?? p.lng,
      date: a.date, year: a.year ?? p.start ?? null, note: a.note,
      placeId: p.id, kind: "place", srcIndex: out.length,
    });
  }
  return out;
}

/** 交战 DSL → 带坐标的 Engagement。站名优先在本线锚点里找（更准），再退地点库。 */
function engagementsOf(lines: string[], anchors: ReturnType<typeof anchorsOf>, places: Place[]): Engagement[] {
  const drafts = parseEngagements(lines);
  const byName = new Map<string, { lat: number; lng: number; gLat: number; gLng: number; name: string }>();
  for (const a of anchors) {
    if (a.kind === "missing") continue;
    if (a.kind === "coord" && Number.isFinite(a.lat) && Number.isFinite(a.lng)) {
      byName.set(a.name, { lat: a.lat!, lng: a.lng!, gLat: a.lat!, gLng: a.lng!, name: a.name });
      continue;
    }
    const p = a.placeId ? places.find((x) => x.id === a.placeId) : null;
    if (p) byName.set(a.name, { lat: p.lat, lng: p.lng, gLat: p.gLat ?? p.lat, gLng: p.gLng ?? p.lng, name: a.name });
  }
  for (const p of places) {
    if (!byName.has(p.label || p.title)) byName.set(p.label || p.title, { lat: p.lat, lng: p.lng, gLat: p.gLat ?? p.lat, gLng: p.gLng ?? p.lng, name: p.label || p.title });
  }
  const out: Engagement[] = [];
  for (const d of drafts) {
    const sides: EngagementSide[] = [];
    for (const s of d.sides) {
      const path: EngagementSide["path"] = [];
      for (const stn of s.path) {
        const hit = byName.get(stn);
        if (hit) path.push({ name: hit.name, lat: hit.lat, lng: hit.lng, gLat: hit.gLat, gLng: hit.gLng });
      }
      if (path.length) sides.push({ ...s, path });
    }
    if (sides.length) out.push({ sides, clash: Math.max(...sides.map((s) => Math.max(s.end, s.start))) });
  }
  return out;
}

/** 造一条影子路线；没有交战或站点不足两条时返回 null（不必进渲染列表）。 */
export function shadowRouteOf(
  sk: RouteSkeleton,
  studio: RouteStudioData,
  layers: DockLayer[],
  places: Place[]
): FangyuRoute | null {
  const lines = studio.engagements?.[sk.id] ?? [];
  if (!lines.length) return null;
  const anchors = anchorsOf(sk);
  const stops = stopsOf(sk, places);
  if (stops.length < 2) return null;
  const engagements = engagementsOf(lines, anchors, places);
  if (!engagements.length) return null;
  const layerName = sk.layerId ? layers.find((l) => l.id === sk.layerId)?.name : undefined;
  const years = anchors.map((a) => a.year).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const skin = (studio.skins[sk.id] ?? []).find((l) => l.on) ?? (studio.skins[sk.id] ?? [])[0];
  return {
    path: skeletonKey(sk.id),
    id: skeletonKey(sk.id),
    title: sk.name,
    name: sk.name,
    stops,
    missing: 0,
    style: "",
    curve: 0,
    dash: "solid",
    arrow: "none",
    flow: 0,
    width: skin?.width ?? 2.4,
    start: years.length ? Math.min(...years) : null,
    end: years.length ? Math.max(...years) : null,
    color: skin?.color,
    layer: layerName,
    engagements,
  };
}

/** 当前图志里所有「有战事的线」的影子路线。 */
export function shadowRoutesOf(settings: {
  activeAtlasId?: string;
  routeStudio?: RouteStudioData;
  routeStudios?: Record<string, RouteStudioData>;
  layers: DockLayer[];
}, places: Place[]): FangyuRoute[] {
  const studio = routeStudioOf(settings);
  const out: FangyuRoute[] = [];
  for (const sk of studio.skeletons) {
    const shadow = shadowRouteOf(sk, studio, settings.layers, places);
    if (shadow) out.push(shadow);
  }
  return out;
}
