// 第 131 组：骨架 → 影子路线（交战渲染复用老路线那套绘制）。
import { normalizeRouteStudio, type RouteSkeleton } from "../src/show/routeStudioModel";
import { shadowRouteOf, shadowRoutesOf, isShadowRoute, SHADOW_PREFIX } from "../src/show/routeShadow";
import type { DockLayer } from "../src/settings";
import type { Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const places: Place[] = [
  { id: "p1", title: "官渡", label: "官渡", lat: 34, lng: 113, gLat: 34, gLng: 113, start: 200, end: 202 } as Place,
  { id: "p2", title: "乌巢", label: "乌巢", lat: 35, lng: 114, gLat: 35, gLng: 114 } as Place,
];
const layers = [{ id: "L1", name: "战役", order: 1, style: {}, alpha: 1, hidden: false, locked: false } as unknown as DockLayer];

const sk: RouteSkeleton = {
  id: "sk1", name: "官渡之战", presetId: "smooth", layerId: "L1",
  fromId: "p1", toId: "p2", viaIds: [],
  points: [{ lng: 113, lat: 34 }, { lng: 114, lat: 35 }],
  createdAt: 0,
  anchors: [
    { id: "a1", kind: "place", name: "官渡", placeId: "p1", year: 200 },
    { id: "a2", kind: "place", name: "乌巢", placeId: "p2", year: 202 },
  ],
};

// ① 没有战事：不生成影子路线（不必进渲染列表）
{
  const studio = normalizeRouteStudio({ skeletons: [sk] });
  ok(shadowRouteOf(studio.skeletons[0], studio, layers, places) === null, "无战事不生成影子路线");
  ok(shadowRoutesOf({ routeStudios: { atlas_system_earth: studio }, layers }, places).length === 0, "全集也为空");
}

// ② 有战事：影子路线的 path 是 sk: key、站点与交战都带坐标
{
  const studio = normalizeRouteStudio({
    skeletons: [sk],
    engagements: { sk1: ["甲 | 官渡 > 乌巢 | 200..202 | 胜 | 骑"] },
  });
  const shadow = shadowRouteOf(studio.skeletons[0], studio, layers, places)!;
  ok(!!shadow, "有战事生成影子路线");
  ok(isShadowRoute(shadow) && shadow.path === SHADOW_PREFIX + "sk1", "path 用 sk: 前缀");
  ok(shadow.layer === "战役", "图层名从 layerId 反查");
  ok(shadow.stops.length === 2 && shadow.stops[0].gLat === 34, "站点取锚点坐标");
  ok(shadow.engagements?.length === 1, "交战被解析");
  const side = shadow.engagements![0].sides[0];
  ok(side.path.length === 2 && side.path[0].name === "官渡", "交战站名解析成坐标", JSON.stringify(side.path));
  ok(shadow.engagements![0].clash === 202, "命中年取最晚抵达年");
  ok(shadow.start === 200 && shadow.end === 202, "区间取锚点年份");
}

// ③ 站名优先在本线锚点里找（内联坐标站也能命中）
{
  const studio = normalizeRouteStudio({
    skeletons: [{
      ...sk,
      anchors: [
        { id: "a1", kind: "coord", name: "渡口", lat: 30, lng: 110, year: 210 },
        { id: "a2", kind: "place", name: "乌巢", placeId: "p2", year: 211 },
      ],
    }],
    engagements: { sk1: ["甲 | 渡口 > 乌巢 | 210..211"] },
  });
  const shadow = shadowRouteOf(studio.skeletons[0], studio, layers, places)!;
  const p0 = shadow.engagements![0].sides[0].path[0];
  ok(p0.name === "渡口" && p0.gLat === 30, "内联坐标站按本线锚点解析", JSON.stringify(p0));
}

// ④ 站点不足两条：不生成（画不出行军）
{
  const studio = normalizeRouteStudio({
    skeletons: [{
      ...sk,
      anchors: [{ id: "a1", kind: "missing", name: "找不到", year: 200 }],
    }],
    engagements: { sk1: ["甲 | 找不到 | 200..201"] },
  });
  ok(shadowRouteOf(studio.skeletons[0], studio, layers, places) === null, "站点不足两条不生成");
}

// ⑤ 全集：多条线各自生成，互不串
{
  const studio = normalizeRouteStudio({
    skeletons: [sk, { ...sk, id: "sk2", name: "第二条", layerId: undefined }],
    engagements: { sk1: ["甲 | 官渡 | 200..201"], sk2: ["乙 | 乌巢 | 202..203"] },
  });
  const all = shadowRoutesOf({ routeStudios: { atlas_system_earth: studio }, layers }, places);
  ok(all.length === 2, "两条线各一条影子", String(all.length));
  ok(all[1].layer === undefined, "未挂靠的线没有图层名");
}

console.log(`\nrun131: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
