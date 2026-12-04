/** 老路线笔记 → 绘制骨架的迁移转换（纯函数，不碰文件/设置）。
 *
 *  骨架是新真源；老路线仍然可读。迁移只做「取老路线的一份快照转成骨架」，
 *  不删笔记、不改 frontmatter——由调用方决定是否撤销/写盘。
 *  站名转 place id 用索引里的地点集合；对不上的站保留为 coord/missing，
 *  尽量不让一条路线因为个别站名对不上而整条丢失。
 */

import type { Engagement } from "../core/scene/types";
import type { FangyuRoute, Place, RouteSegStyle } from "../index/placeIndex";
import {
  newRouteAnchor, newRouteSkeleton, type RouteAnchor,
  type RoutePoint, type RouteSkeleton, type RouteSkinLayer,
} from "./routeStudioModel";
import { newSkeletonId } from "./routeHealth";

/** 已解析的交战 → `交战:` DSL 一行（站用 `名@lat,lng` 内联，保住坐标）。
 *  与 engagements.ts 的 parseEngagements 对称：写出去还能读回来。 */
export function engagementToLine(eng: Engagement): string {
  const OUTCOME: Record<string, string> = { win: "胜", lose: "败", draw: "和" };
  const KIND: Record<string, string> = { cavalry: "骑", infantry: "", navy: "水" };
  return eng.sides.map((s) => {
    const path = s.path.map((p) => `${p.name || "站"}@${p.lat},${p.lng}`).join(" > ");
    const years = s.end === s.start ? String(s.start) : `${s.start}..${s.end}`;
    const tail = [s.outcome ? OUTCOME[s.outcome] : "", s.kind ? KIND[s.kind] : ""].filter(Boolean);
    return [`${s.name || "？"}`, path, years, ...tail].join(" | ");
  }).join("; ");
}

/** 段样式 → 皮肤层（限定到某段）。只迁移皮肤模型已有的字段，
 *  flowMode/texture/label/stopMarks 存在扩展字段上，交给归一化消毒。 */
export function segStyleToSkin(seg: RouteSegStyle, index: number): RouteSkinLayer {
  return {
    id: `segskin_${index}_${Date.now().toString(36)}`,
    name: `第 ${index + 1} 段`,
    color: seg.color ?? "#1b3fa0",
    width: seg.width ?? 2.4,
    opacity: seg.opacity ?? 1,
    dash: seg.dash === "dashed" || seg.dash === "dotted" ? seg.dash : "solid",
    on: true,
    arrow: seg.arrow === "end" || seg.arrow === "both" ? "end" : seg.arrow === "start" ? "along" : "none",
    taper: seg.taper,
    casing: seg.casing ? 2 : undefined,
    glow: seg.glow,
    segment: index,
    flow: seg.flow,
    flowMode: seg.flowMode && seg.flowMode !== "none" ? seg.flowMode : undefined,
    texture: seg.texture && seg.texture !== "none" ? seg.texture : undefined,
    label: seg.label,
    stopMarks: seg.stopMarks,
  };
}

export interface RouteMigrationResult {
  skeleton: RouteSkeleton;
  skins: RouteSkinLayer[];
  engagements: string[];
  unresolved: string[];
}

/** 一条老路线 → 一条骨架 + 皮肤 + 交战事件。 */
export function routeToSkeleton(
  r: FangyuRoute,
  layerId: string | undefined,
  places: Place[],
  presetId = "smooth"
): RouteMigrationResult {
  const byName = new Map<string, Place>();
  for (const p of places) {
    for (const key of [p.label, p.title]) if (key) byName.set(key, p);
    if (p.path) byName.set(p.path, p);
  }
  const unresolved: string[] = [];
  const anchors: RouteAnchor[] = [];
  const points: RoutePoint[] = [];
  r.stops.forEach((st, i) => {
    const id = `a_mig_${r.path}_${i}`;
    const hit = st.placeId ? places.find((p) => p.id === st.placeId) : byName.get(st.name);
    if (st.kind === "coord" || (!hit && Number.isFinite(st.lat) && Number.isFinite(st.lng))) {
      anchors.push(newRouteAnchor({ id, name: st.name, kind: "coord", lat: st.lat, lng: st.lng, date: st.date, year: st.year, note: st.note }));
      points.push({ lng: st.gLng, lat: st.gLat });
    } else if (hit) {
      anchors.push(newRouteAnchor({ id, name: st.name, kind: "place", placeId: hit.id, date: st.date, year: st.year, note: st.note }));
      points.push({ lng: hit.gLng ?? hit.lng, lat: hit.gLat ?? hit.lat });
    } else {
      unresolved.push(st.name);
      anchors.push(newRouteAnchor({ id, name: st.name, kind: "missing", date: st.date, year: st.year, note: st.note }));
    }
  });
  // 骨架至少需要两点；不足时用已有站点补齐（缺失站不产生坐标）
  if (points.length < 2) {
    for (const st of r.stops) {
      if (Number.isFinite(st.lat) && Number.isFinite(st.lng)) points.push({ lng: st.gLng, lat: st.gLat });
      if (points.length >= 2) break;
    }
  }
  const skeleton = newRouteSkeleton({
    id: newSkeletonId(),
    fromId: anchors[0]?.placeId ?? "",
    toId: anchors[anchors.length - 1]?.placeId ?? "",
    fromName: anchors[0]?.name ?? "起点",
    toName: anchors[anchors.length - 1]?.name ?? "终点",
    presetId,
    points,
    createdAt: Date.now(),
    layerId,
    anchors,
  });
  // 命名沿用老路线名（比「A → B」更有辨识度）
  skeleton.name = r.name;
  const skins: RouteSkinLayer[] = (r.segStyles ?? []).map(segStyleToSkin);
  const engagements = (r.engagements ?? []).map(engagementToLine);
  return { skeleton, skins, engagements, unresolved };
}
