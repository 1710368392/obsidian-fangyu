/** 演出画面特效计划（纯数据层）：风格推断 / 故事范围 / 事件合并 / 轨道范围。 */
import { buildFxPlan, inferFxStyle, routeKindOf, type FxPlanInput } from "../src/map/fx";
import type { FangyuRoute, Place } from "../src/index/placeIndex";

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
function eq(a: unknown, b: unknown, label: string) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${label}（${JSON.stringify(a)} = ${JSON.stringify(b)}）`);
}

function place(
  id: string,
  label: string,
  layer: string,
  lng: number,
  lat: number,
  start: number | null,
  end: number | null = null
): Place {
  return {
    id,
    path: `notes/${id}.md`,
    title: label,
    label,
    lng,
    lat,
    gLng: lng,
    gLat: lat,
    layer,
    hierarchy: "",
    crs: "wgs84",
    start,
    end,
    tags: [],
    mtime: 0,
    ctime: 0,
    weight: 1,
    source: { key: "坐标", field: "coord", index: 0 },
  } as Place;
}

function route(
  path: string,
  name: string,
  style: string,
  start: number,
  end: number,
  opts: {
    kind?: "navy" | "cavalry" | "infantry";
    clash?: number;
    lng?: number;
    lat?: number;
    layer?: string;
  } = {}
): FangyuRoute {
  const lng = opts.lng ?? 114;
  const lat = opts.lat ?? 34;
  return {
    path,
    title: name,
    name,
    id: path,
    stops: [
      { name: "A", date: null, year: start, note: "", lat, lng, gLat: lat, gLng: lng, placeId: "a" },
      { name: "B", date: null, year: end, note: "", lat: lat + 0.1, lng: lng + 0.1, gLat: lat + 0.1, gLng: lng + 0.1, placeId: "b" },
    ],
    missing: 0,
    style,
    curve: 0,
    dash: "solid",
    arrow: "end",
    flow: 0,
    width: 2,
    start,
    end,
    layer: opts.layer,
    engagements: opts.clash == null
      ? undefined
      : [
          {
            clash: opts.clash,
            sides: [
              {
                name: "甲",
                start,
                end: opts.clash,
                kind: opts.kind ?? "infantry",
                path: [{ name: "B", lat: lat + 0.1, lng: lng + 0.1, gLat: lat + 0.1, gLng: lng + 0.1 }],
              },
            ],
          },
        ],
  } as unknown as FangyuRoute;
}

function input(partial: Partial<FxPlanInput> & Pick<FxPlanInput, "storyName" | "lanes">): FxPlanInput {
  return {
    storyPath: "story.md",
    places: [],
    routes: [],
    colorOfPlace: () => "#b0563f",
    colorOfRoute: () => "#5b7d8c",
    ...partial,
  };
}

console.log("FX 计划 · 风格推断");
eq(inferFxStyle("官渡之战", [], [place("g", "官渡", "战役", 114, 34.8, 200)]), "inkFire", "官渡 → 墨火");
eq(
  inferFxStyle("赤壁之战", [route("r", "赤壁南征", "水路", 207, 210, { kind: "navy" })], []),
  "river",
  "赤壁 + 水师 → 江河水师"
);
eq(
  inferFxStyle("诸葛北伐", [route("r", "诸葛北伐", "行军", 228, 234, { kind: "cavalry" })], []),
  "cavalry",
  "北伐 + 骑兵 → 铁骑尘土"
);
eq(
  inferFxStyle(
    "三分归晋",
    [route("a", "灭蜀", "进攻", 263, 263), route("b", "灭吴", "水路", 279, 280, { kind: "navy" })],
    [place("c", "洛阳", "都邑", 112, 34, 184)]
  ),
  "goldStone",
  "归晋 + 都邑 → 金石"
);
eq(inferFxStyle("官渡之战", [], [], "river"), "river", "用户指定风格优先");

console.log("FX 计划 · 路线类型");
eq(routeKindOf(route("r1", "赤壁南征", "水路", 207, 210)), "navy", "水路由笔刷/风格判断");
eq(routeKindOf(route("r2", "曹操定北方", "行军", 199, 207, { kind: "cavalry", clash: 200 })), "cavalry", "交战兵种判断");
eq(routeKindOf(route("r3", "普通行军", "行军", 199, 200)), "army", "普通路线");

console.log("FX 计划 · 故事范围与事件");
const storyPlaces = [
  place("p1", "许都", "都邑", 114.02, 33.99, 196),
  place("p2", "官渡", "战役", 114.05, 34.75, 200),
  place("p3", "乌巢", "战役", 114.35, 35.05, 200),
  place("p4", "旧事", "战役", 104, 30, 119),
  place("p5", "邺城", "都邑", 114.4, 36.3, 201.5),
];
const storyRoutes = [
  route("r1", "曹操定北方", "行军", 199, 207, { kind: "cavalry", clash: 200, lng: 114.05, lat: 34.75 }),
  route("r0", "旧路", "行军", -103, -37, { lng: 100, lat: 28 }),
];
const plan = buildFxPlan(
  input({
    storyName: "官渡之战",
    range: { start: 199, end: 202 },
    lanes: [
      ["p:p1", "p:p2", "p:p3", "p:p4", "p:p5"],
      ["r:r1", "r:r0"],
      ["t:t1"],
      ["p:missing"],
    ],
    places: storyPlaces,
    routes: storyRoutes,
  })
);
eq(plan.style, "inkFire", "官渡计划风格");
eq(plan.places.map((p) => p.place.id), ["p1", "p2", "p3", "p4", "p5"], "只收轨道里的地点（含范围外的 p4，供图层判断）");
eq(plan.routes.map((r) => r.route.path), ["r1", "r0"], "只收轨道里的路线");
const spawnEvents = plan.events.filter((e) => e.kind === "spawn");
const clashEvents = plan.events.filter((e) => e.kind === "clash");
eq(spawnEvents.length, 1, "范围外的出生事件被裁掉（只留 201.5 的邺城；200 的并入会战）");
eq(clashEvents.length, 1, "同地同时的出生 + 会战合并成一次");
eq(clashEvents[0].glyph, "火", "官渡火攻 → 火字");
ok(clashEvents[0].strength >= 0.9, "合并后强度不降反升");
ok(!plan.events.some((e) => e.at < 199 || e.at > 202), "没有故事范围外的事件");
ok(plan.events.some((e) => e.kind === "launch" && e.at === 199), "路线出发事件保留");

console.log("FX 计划 · 空轨道");
const empty = buildFxPlan(input({ storyName: "空", lanes: [["t:t1"], ["c:c1"]] }));
eq(empty.places.length, 0, "空计划无地点");
eq(empty.routes.length, 0, "空计划无路线");
eq(empty.events.length, 0, "空计划无事件");

console.log(`\nFX 计划测试 ${pass} 通过 / ${fail} 失败`);
if (fail) process.exit(1);
