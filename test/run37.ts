/** 数据健康检查：只读扫描规则。 */
import { checkHealth, type HealthInput, type HealthScene } from "../src/show/health";
import type { FangyuRoute, Place } from "../src/index/placeIndex";
import type { CameraClip, TextMaterial } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}`);
  }
}

function place(id: string, path: string, label: string, lat: number, lng: number): Place {
  return {
    id, path, title: label, label, gLat: lat, gLng: lng, lat, lng,
    layer: "战事", hierarchy: "", crs: "wgs84", start: 0, end: 10, tags: [], mtime: 0, ctime: 0, weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
  } as Place;
}
function route(path: string, name: string, missing = 0): FangyuRoute {
  return { path, name, id: path, stops: [], missing, layer: "路线" } as unknown as FangyuRoute;
}
function text(id: string, body: string, from: number, to: number): TextMaterial {
  return { id, text: body, from, to, space: "screen", x: 0.5, y: 0.8, size: 1, align: "center" };
}
function cam(id: string, name: string, from: number, to: number): CameraClip {
  return { id, name, from, to, start: { lat: 0, lng: 0, zoom: 1 }, end: { lat: 0, lng: 0, zoom: 1 } };
}
function scene(over: Partial<HealthScene>): HealthScene {
  return {
    path: "故事/ok.md", name: "好故事", range: { start: 0, end: 10 }, timebase: 1,
    texts: [text("t1", "开场", 0, 5)], cameras: [cam("c1", "推进", 0, 10)],
    lanes: [["t:t1", "c:c1"]], ...over,
  };
}
const p1 = place("p1", "地点/许都.md", "许都", 34, 114);
const p2 = place("p2", "地点/许都二.md", "许都二", 34, 114);
const r1 = route("路线/官渡.md", "官渡");
const base = (scenes: HealthScene[], members?: string[]): HealthInput => ({
  places: [p1, p2],
  routes: [r1],
  scenes,
  layers: [{ name: "战事", members: members ?? [] }],
  memberExists: () => true,
});

console.log("健康 · 干净数据");
const clean = checkHealth(base([scene({ lanes: [["t:t1", "c:c1", "p:p1", "r:路线/官渡.md"]] })]));
ok(clean.errors === 0 && clean.warns === 0, "有效故事无错误/警告");
ok(clean.items.some((x) => x.category === "坐标"), "同坐标作为提示列出");
ok(clean.items.filter((x) => x.category === "坐标").every((x) => x.severity === "info"), "同坐标不是错误");

console.log("健康 · 故事/文字/轨道");
const broken = checkHealth(base([
  scene({
    path: "故事/坏.md", name: "坏故事", range: null, timebase: null,
    texts: [text("t1", "倒置", 5, 5), text("t2", "越界", 20, 30)],
    lanes: [["t:missing", "t:missing", "c:nope", "p:没有", "r:没有", "", "x:怪"]],
  }),
]));
const has = (s: string) => broken.items.some((x) => x.title.includes(s));
ok(has("没有 存在"), "缺存在区间");
ok(has("没有 时基"), "缺时基");
ok(has("起止为零"), "起止为零");
ok(broken.items.filter((x) => x.title.includes("在故事区间外")).length === 0, "没有故事区间时不报越界");
ok(has("不存在的素材") && broken.items.filter((x) => x.title.includes("不存在的素材")).length >= 1, "坏轨道引用");
ok(broken.items.some((x) => x.title.includes("空引用")), "空引用");
ok(broken.items.some((x) => x.title.includes("空引用") && x.severity === "warn"), "空引用是警告");
const tMissing = broken.items.find((x) => x.title.includes("t:missing"));
ok(!!tMissing && tMissing.detail?.includes("2 次"), "同一坏键合并成一条并计数");
ok(broken.errors > 0 && broken.warns > 0, "错误/警告分开计数");
const keys = broken.items.map((x) => x.key);
ok(new Set(keys).size === keys.length, "每条报告的 key 唯一");

console.log("健康 · 区间越界单独场景");
const out = checkHealth(base([
  scene({ range: { start: 0, end: 10 }, texts: [text("t1", "全场外", 20, 30), text("t2", "半场外", 8, 12)] }),
]));
ok(out.items.filter((x) => x.title.endsWith("」在故事区间外")).length === 1, "完全越界一条");
ok(out.items.filter((x) => x.title.includes("有一部分在故事区间外")).length === 1, "部分越界一条");

console.log("健康 · 路线 / 图层 / 素材包 / 空白");
const routeBad = checkHealth({ ...base([scene({})]), routes: [route("路线/断.md", "断线", 3)] });
ok(routeBad.items.some((x) => x.title.includes("断线") && x.severity === "error"), "路线断站是错误");
const layerBad = checkHealth({ ...base([scene({})], ["地点/不存在.md", "地点/许都.md"]), memberExists: (p) => p === "地点/许都.md" });
ok(layerBad.items.some((x) => x.title.includes("成员路径不存在") && x.severity === "warn"), "图层成员缺失");
const inactive = checkHealth(base([scene({ inactive: true, path: "包/旧.md", name: "旧故事" })]));
ok(inactive.items.some((x) => x.category === "素材包" && x.severity === "info"), "未激活包是提示");
const blank = checkHealth(base([scene({ texts: [], cameras: [], lanes: [] })]));
ok(blank.items.some((x) => x.title.includes("空白演出") && x.severity === "info"), "空白演出是提示");

console.log("健康 · 重复 id");
const dup = checkHealth(base([scene({ texts: [text("t1", "甲", 0, 1), text("t1", "乙", 1, 2)], cameras: [cam("c1", "一", 0, 1), cam("c1", "二", 1, 2)] })]));
ok(dup.items.filter((x) => x.title.includes("重复文字 id")).length === 1, "重复文字 id");
ok(dup.items.filter((x) => x.title.includes("重复运镜 id")).length === 1, "重复运镜 id");

console.log(`\n${fail ? "失败" : "通过"}：${pass} 项`);
if (fail) process.exit(1);
