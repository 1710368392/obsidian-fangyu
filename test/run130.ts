// 第 130 组：路线取代能力（站点 anchors / 皮肤段与扩展字段 / 交战事件表 / 老路线迁移）。
//  纯函数契约：DOM 与地图渲染仍需真机验证。
import {
  normalizeRouteStudio, anchorsOf, emptyRouteStudio, type RouteSkeleton,
} from "../src/show/routeStudioModel";
import {
  routeToSkeleton, engagementToLine, segStyleToSkin,
} from "../src/show/routeMigrate";
import type { FangyuRoute, Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ① anchors 归一化：坏项丢弃、日期/年份保留、旧骨架读侧派生
{
  const norm = normalizeRouteStudio({
    skeletons: [{
      id: "sk1", fromId: "a", toId: "b", viaIds: [],
      points: [{ lng: 1, lat: 2 }, { lng: 3, lat: 4 }],
      anchors: [
        { id: "a1", name: "官渡", kind: "place", placeId: "a", date: "200年", year: 200 },
        { id: "", name: "无 id" },
        { id: "a2", name: "许都", kind: "coord", lat: 34, lng: 113, year: null },
      ],
    }],
  });
  ok(norm.skeletons.length === 1, "骨架被保留");
  const sk = norm.skeletons[0];
  ok(sk.anchors?.length === 2, "坏 anchor 丢弃", JSON.stringify(sk.anchors));
  ok(sk.anchors?.[0].year === 200 && sk.anchors[0].date === "200年", "日期与年份保住");
  ok(sk.anchors?.[1].kind === "coord" && sk.anchors[1].year === null, "coord 与空年份");
  const legacy: RouteSkeleton = {
    id: "old", name: "老线", presetId: "smooth", fromId: "p1", toId: "p3",
    viaIds: ["p2"], points: [], createdAt: 0,
  };
  ok(eq(anchorsOf(legacy).map((a) => a.placeId), ["p1", "p2", "p3"]), "旧骨架按 from/via/to 派生站点");
}

// ② 皮肤段与扩展字段归一化
{
  const norm = normalizeRouteStudio({
    skeletons: [{ id: "sk1", fromId: "a", toId: "b", points: [{ lng: 1, lat: 2 }, { lng: 3, lat: 4 }] }],
    skins: { sk1: [{
      id: "s1", name: "段", color: "#ff0000", width: 3, opacity: 0.8, dash: "dashed",
      on: true, segment: 2, flow: 1.5, flowMode: "particles", texture: "wake", label: true, stopMarks: true,
    }] },
  });
  const skin = norm.skins.sk1[0];
  ok(skin.segment === 2, "段作用域保留");
  ok(skin.flowMode === "particles" && skin.texture === "wake", "扩展枚举保留");
  ok(skin.label === true && skin.stopMarks === true, "标签/站点标记保留");
}

// ③ 交战事件表按线 id 消毒
{
  const norm = normalizeRouteStudio({
    skeletons: [{ id: "sk1", fromId: "a", toId: "b", points: [{ lng: 1, lat: 2 }, { lng: 3, lat: 4 }] }],
    engagements: { sk1: ["甲 | 站@1,2 > 站@3,4 | 200..202 | 胜", "", 42], sk_none: ["x"] },
  });
  ok(norm.engagements?.sk1?.length === 1, "有效交战行保留，空/非字符串丢弃");
  ok(norm.engagements?.sk_none === undefined, "不属于骨架的事件丢弃");
}

// ④ 段样式与交战转换
{
  const skin = segStyleToSkin({ color: "#123456", width: 4, dash: "dotted", flow: 2, flowMode: "dash", texture: "rail", label: true }, 1);
  ok(skin.segment === 1 && skin.color === "#123456", "段样式转皮肤：段索引与颜色");
  ok(skin.flowMode === "dash" && skin.texture === "rail" && skin.label === true, "扩展字段迁移");
  const line = engagementToLine({
    sides: [{
      name: "甲", path: [{ name: "官渡", lat: 34, lng: 113, gLat: 34, gLng: 113 }],
      start: 200, end: 201, outcome: "win", kind: "navy",
    }],
    clash: 201,
  });
  ok(line.includes("官渡@34,113") && line.includes("200..201") && line.includes("胜") && line.includes("水"), "交战转 DSL 保住坐标/年/胜负/兵种");
}

// ⑤ 老路线 → 骨架迁移
{
  const places: Place[] = [{
    id: "p1", title: "官渡", label: "官渡", lat: 34, lng: 113, gLat: 34, gLng: 113,
  } as Place];
  const route = {
    path: "地图场景/官渡.md", name: "官渡之战", style: "", layer: "战役",
    stops: [
      { name: "官渡", kind: "place", placeId: "p1", lat: 34, lng: 113, gLat: 34, gLng: 113, srcIndex: 0 },
      { name: "乌巢", kind: "coord", lat: 35, lng: 114, gLat: 35, gLng: 114, srcIndex: 1 },
      { name: "找不到", kind: "missing", lat: NaN, lng: NaN, gLat: NaN, gLng: NaN, srcIndex: 2 },
    ],
    segStyles: [{ color: "#f00", dash: "dashed" }],
    engagements: [{
      sides: [{ name: "甲", path: [{ name: "官渡", lat: 34, lng: 113, gLat: 34, gLng: 113 }], start: 200, end: 200 }],
      clash: 200,
    }],
  } as unknown as FangyuRoute;
  const res = routeToSkeleton(route, "layer1", places);
  ok(res.skeleton.name === "官渡之战" && res.skeleton.layerId === "layer1", "迁移保留名字与图层");
  ok(res.skeleton.anchors?.length === 3, "三站都进站点（含缺失）");
  ok(res.skeleton.anchors?.[0].placeId === "p1" && res.skeleton.anchors?.[1].kind === "coord", "地点/坐标分类正确");
  ok(res.skeleton.points.length >= 2, "几何至少两点");
  ok(res.unresolved.length === 1 && res.unresolved[0] === "找不到", "未解析站被统计");
  ok(res.skins.length === 1 && res.skins[0].segment === 0, "段样式转皮肤层");
  ok(res.engagements.length === 1 && res.engagements[0].includes("官渡@"), "交战转义进事件表");
  const norm = normalizeRouteStudio({
    skeletons: [{ ...res.skeleton, points: res.skeleton.points }], skins: { [res.skeleton.id]: res.skins },
    engagements: { [res.skeleton.id]: res.engagements },
  });
  ok(norm.skeletons.length === 1 && norm.engagements?.[res.skeleton.id]?.length === 1, "迁移结果过归一化不丢");
}

// ⑥ 空 studio 也带事件表
{
  ok(eq(emptyRouteStudio().engagements, {}), "空 studio 初始化 engagements");
}

console.log(`\nrun130: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
