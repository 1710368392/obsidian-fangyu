// 第 71 组：图数据只读接线（P0-1 第 6 步第一批）。
//
//  ① 解析容错：带注释的 YAML 能读；无 points / 坏 YAML 一律返回 null（调用方回退）；
//  ② 字段映射：at 是 WGS-84，渲染坐标现算 GCJ-02；span / where / group / weight / look；
//  ③ 只覆盖有效字段，YAML 没给的保留笔记解析值，非法值丢弃；
//  ④ 按路径逐点覆盖，不新增点、不改动未命中的对象，多余点位只报告。
import {
  EARTH_PATH,
  parseEarthDoc,
  earthPointPatch,
  applyEarthPoints,
  type EarthPoint,
} from "../src/store/earthStore";
import { wgs84ToGcj02 } from "../src/geo/gcj02";
import type { Place } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function mkPlace(path: string, over: Partial<Place> = {}): Place {
  return {
    id: path + "#0",
    path,
    title: "t",
    label: "t",
    lat: 1,
    lng: 2,
    gLat: 1,
    gLng: 2,
    layer: "旧层",
    hierarchy: "旧层级",
    crs: "wgs84",
    start: 1,
    end: 2,
    spans: [{ start: 1, end: 2 }],
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
    ...over,
  } as Place;
}

const ep = (over: Partial<EarthPoint> = {}): EarthPoint => ({
  id: "p1",
  note: "地图场景/三国/都邑/02-长安.md",
  at: [113.46241, 34.27334],
  crs: "wgs84",
  ...over,
});

{
  const yaml = [
    "# 方舆 · 地球图数据",
    "format: fangyu-map/1",
    "schema: 1",
    "points:",
    "  - id: p1",
    "    note: a.md",
    "    at: [113.0, 34.0]",
    "groups: []",
  ].join("\n");
  ok(parseEarthDoc(yaml)?.points.length === 1, "带头部注释的 YAML 能解析");
  ok(parseEarthDoc("format: fangyu-map/1\n") === null, "没有 points → null（回退）");
  ok(parseEarthDoc("points: [\n") === null, "坏 YAML → null（回退）");
  ok(EARTH_PATH === "方舆/earth.yaml", "路径常量指向可见目录");
}

{
  const p = earthPointPatch(ep());
  ok(p.lat === 34.27334 && p.lng === 113.46241, "at = [经度, 纬度] 落到 lat/lng");
  const [gLng, gLat] = wgs84ToGcj02(113.46241, 34.27334);
  ok(p.gLng === gLng && p.gLat === gLat, "渲染坐标由 WGS-84 现算 GCJ-02");
  ok(p.gLng !== p.lng, "国内点确实发生纠偏");
}

{
  const p = earthPointPatch(ep({ span: [190, 196], where: "中国/陕西", group: "都邑", weight: 2 }));
  ok(p.start === 190 && p.end === 196, "span → start/end");
  ok(JSON.stringify(p.spans) === '[{"start":190,"end":196}]', "span → 单段 spans");
  ok(p.hierarchy === "中国/陕西" && p.layer === "都邑" && p.weight === 2, "where/group/weight 映射");

  const cleared = earthPointPatch(ep({ span: null }));
  ok(cleared.start === null && cleared.end === null && cleared.spans?.length === 0, "span null 清空年代");
}

{
  const p = earthPointPatch(
    ep({ look: { color: "#f00", shape: "diamond", size: 9, stroke: false, icon: "sword", labelSize: 12 } })
  );
  ok(p.style?.shape === "diamond" && p.style?.color === "#f00" && p.style?.size === 9, "look → style");
  ok(p.icon === "sword" && p.style?.icon === "sword", "icon 同时进点与 style");
  ok(p.style?.stroke === false && p.style?.labelSize === 12, "布尔 / 字号字段保留");

  const badShape = earthPointPatch(ep({ look: { shape: "六边形" } }));
  ok(badShape.style === undefined || badShape.style.shape === undefined, "非法 shape 丢弃");
  ok(earthPointPatch(ep({ look: null })).style === undefined, "look 为空不覆盖");
}

{
  const p = earthPointPatch(ep({ at: [NaN, 1] }));
  ok(p.lat === undefined && p.gLng === undefined, "非法坐标不写补丁（保留笔记值）");
}

{
  const a = mkPlace("地图场景/三国/都邑/02-长安.md");
  const b = mkPlace("地图场景/三国/都邑/03-邺城.md");
  const r = applyEarthPoints([a, b], [ep({ span: [190, 200], group: "新层" })]);
  ok(r.matched === 1, "按路径匹配 1 条");
  ok(r.places[0].end === 200 && r.places[0].layer === "新层", "命中点被覆盖");
  ok(r.places[0].hierarchy === "旧层级", "YAML 没给的字段保留笔记解析值");
  ok(r.places[1] === b, "未命中点原对象不动（引用相等）");
  ok(r.places.length === 2, "不新增点");
  ok(r.unmatched.length === 0, "无多余点位");

  const r2 = applyEarthPoints([a], [ep(), ep({ id: "p2", note: "不存在的.md" })]);
  ok(r2.unmatched.length === 1 && r2.unmatched[0] === "不存在的.md", "多余点位只报告不新建");

  const backslash = mkPlace("地图场景\\三国\\都邑\\02-长安.md");
  ok(applyEarthPoints([backslash], [ep()]).matched === 1, "反斜杠路径归一后仍能匹配");
}

console.log(`第 71 组：图数据只读接线（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
