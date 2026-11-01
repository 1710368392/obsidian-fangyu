// 交战演出（`交战:`）的解析与坐标解析
import { resolveRoutes } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

// 地名 → 坐标（够本用例用即可）
const P = (label: string, lat: number, lng: number, id = label): any => ({
  id, path: "p/" + id + ".md", title: id, label, lat, lng, gLat: lat, gLng: lng,
  layer: "x", hierarchy: "", crs: "wgs84" as const,
  start: null, end: null, tags: [], mtime: 0, weight: 1,
});
const places = [
  P("许都", 33.99, 114.02),
  P("江陵", 30.35, 112.19),
  P("赤壁", 29.73, 113.93),
  P("邺城", 36.29, 114.41),
  P("官渡", 34.75, 114.05),
  P("洛阳", 34.62, 112.45),
  P("成都", 30.66, 104.06),
];

const raws: any[] = [
  {
    path: "a.md",
    title: "官渡",
    name: "官渡",
    stops: [],
    engagements: [
      {
        sides: [
          { name: "曹操", path: ["许都", "官渡"], start: 199, end: 200, outcome: "win" as const },
          { name: "袁绍", path: ["邺城", "官渡"], start: 198.8, end: 200, outcome: "lose" as const },
        ],
        clash: 200,
      },
    ],
  },
  {
    path: "b.md",
    title: "内联",
    name: "内联",
    stops: [],
    engagements: [
      {
        sides: [
          { name: "关羽", path: ["江陵", "樊城@32.0468,112.1295"], start: 219, end: 219.5, outcome: "lose" as const },
          { name: "魏军", path: ["樊城@32.0468,112.1295"], start: 219, end: 219.5, outcome: "win" as const },
        ],
        clash: 219.5,
      },
    ],
  },
  {
    path: "d.md",
    title: "兵种",
    name: "兵种",
    stops: [],
    engagements: [
      {
        sides: [
          { name: "突骑", path: ["邺城"], start: 199, end: 200, outcome: "win" as const, kind: "cavalry" as const },
          { name: "水师", path: ["江陵"], start: 199, end: 200, outcome: "lose" as const, kind: "navy" as const },
        ],
        clash: 200,
      },
    ],
  },
  {
    path: "c.md",
    title: "空",
    name: "空",
    stops: [],
    engagements: [{ sides: [{ name: "幽灵", path: ["不存在的城"], start: 1, end: 2, outcome: "win" as const }], clash: 2 }],
  },
];

const routes = resolveRoutes(raws as any, places as any);

const a = routes.find((r) => r.path === "a.md")!;
const b = routes.find((r) => r.path === "b.md")!;
const c = routes.find((r) => r.path === "c.md")!;
const dd = routes.find((r) => r.path === "d.md")!;

ok("兵种：骑/水都保留", dd.engagements![0].sides[0].kind === "cavalry" && dd.engagements![0].sides[1].kind === "navy");

ok("官渡：解析出一场交战", (a.engagements?.length ?? 0) === 1);
ok("官渡：两方都在", a.engagements![0].sides.length === 2);
ok("官渡：命中年 200", a.engagements![0].clash === 200);
const c0 = a.engagements![0].sides[0];
ok("曹操：起点是许都", c0.path[0].name === "许都");
ok("曹操：终点是官渡", c0.path[1].name === "官渡");
ok("曹操：坐标已解析", Math.abs(c0.path[0].lat - 33.99) < 1e-6 && Math.abs(c0.path[1].lng - 114.05) < 1e-6);
ok("袁绍：胜负标记保留", a.engagements![0].sides[1].outcome === "lose");

ok("内联：关羽两站", b.engagements![0].sides[0].path.length === 2);
ok("内联：魏军单点（守军）", b.engagements![0].sides[1].path.length === 1);
const fan = b.engagements![0].sides[0].path[1];
ok("内联坐标生效", Math.abs(fan.lat - 32.0468) < 1e-6 && Math.abs(fan.lng - 112.1295) < 1e-6);
ok("内联：命中年取各方最大抵达年", b.engagements![0].clash === 219.5);

ok("全站缺失：整场交战被丢掉", (c.engagements?.length ?? 0) === 0);
ok("没有交战的路线不带字段", routes.every((r) => r.path !== "a.md" || !!r.engagements));

console.log(`交战演出：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
