// 第 78 组：人物行迹模板（从带日期的路线生成文字卡与逐站运镜）。
import { bestTrailRoute, buildShowTemplate, trailStopsOf } from "../src/show/templates";
import type { FangyuRoute, Place, RouteStop } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

function stop(name: string, year: number | null, lat: number, lng: number, placeId?: string): RouteStop {
  return {
    name,
    date: year == null ? undefined : String(year),
    year,
    lat,
    lng,
    gLat: lat,
    gLng: lng,
    placeId,
    kind: "place",
    srcIndex: 0,
  };
}

function route(name: string, stops: RouteStop[], layer = "路线"): FangyuRoute {
  return {
    path: `路/${name}.md`,
    title: name,
    name,
    stops,
    missing: 0,
    id: `路/${name}.md`,
    style: "行军",
    curve: 0,
    dash: "solid",
    arrow: "end",
    flow: 1,
    layer,
  } as unknown as FangyuRoute;
}

function place(id: string, label: string, layer: string): Place {
  return { id, label, title: label, layer, lat: 30, lng: 110, gLat: 30, gLng: 110 } as unknown as Place;
}

{
  const r = route("杜甫行迹", [
    stop("成都", 759, 30.57, 104.06, "p1"),
    stop("途中", null, 30.8, 105.2),
    stop("夔州", 766, 31.04, 109.47, "p2"),
    stop("潭州", 769, 28.23, 112.94, "p3"),
    stop("范围外", 900, 20, 100),
  ]);
  const stops = trailStopsOf(r, 700, 800);
  ok(stops.length === 3, "只保留范围内且带日期的站", String(stops.length));
  ok(stops[0].year === 759 && stops[1].year === 766 && stops[2].year === 769, "按日期排序");
  ok(stops[0].name === "成都" && stops[0].lat === 30.57, "站名与坐标");
}

{
  const a = route("短", [stop("甲", 200, 30, 110), stop("乙", 201, 31, 111)]);
  const b = route("长", [stop("甲", 200, 30, 110), stop("乙", 201, 31, 111), stop("丙", 202, 32, 112)]);
  ok(bestTrailRoute([a, b], 180, 220)?.path === b.path, "取日期站最多的路线");
  ok(bestTrailRoute([a], 180, 199) === null, "范围内不足 2 站返回 null");
  const same = route("同年", [stop("甲", 200, 30, 110), stop("乙", 200, 31, 111)]);
  ok(bestTrailRoute([same], 180, 220) === null, "同一年份的站排不出先后，不选");
}

{
  const r = route("行迹", [
    stop("洛阳", 184, 34.62, 112.45, "p1"),
    stop("长安", 190, 34.26, 108.94, "p2"),
    stop("成都", 200, 30.57, 104.06, "p3"),
  ]);
  const tpl = buildShowTemplate({
    id: "trail",
    start: 180,
    end: 210,
    places: [place("p1", "洛阳", "都城"), place("p2", "长安", "都城")],
    routes: [r],
  });
  ok(tpl.texts.length === 3, "每站一张文字卡", String(tpl.texts.length));
  ok(tpl.texts[0].from === 184 && tpl.texts[1].from === 190, "卡片落在站日期上");
  ok(tpl.texts[0].text === "184 · 洛阳", "卡片写年份与站名", tpl.texts[0].text);
  ok(tpl.cameras.length === 3, "每站一段运镜", String(tpl.cameras.length));
  ok(tpl.cameras[0].from === tpl.texts[0].from && tpl.cameras[0].to === tpl.texts[0].to, "运镜与卡片同区间");
  ok(tpl.cameras[0].start.lat === 34.62 && tpl.cameras[0].end.lat === 34.26, "镜头从本站推到下一站");
  ok(tpl.cameras[2].name?.includes("收束") === true, "最后一站收束");
  ok(tpl.lanes.some((l) => l.includes("r:路/行迹.md")), "路线进轨道");
  ok(tpl.lanes.some((l) => l.includes("c:cam1")), "运镜进轨道");
  ok(tpl.lanes.some((l) => l.includes("p:p1")), "站引用到的标点进轨道");
  ok(!tpl.lanes.some((l) => l.includes("p:p3")), "未随素材勾选的标点不硬塞");
  ok(tpl.schedule?.layers?.includes("都城") === true, "上场层含标点的层");
  ok(tpl.timebase > 0, "时基为正", String(tpl.timebase));
  ok(tpl.look === "auto" && tpl.sound === "auto", "行迹不强制风格与声场");
}

{
  const r = route("同年", [stop("甲", 190, 30, 110), stop("乙", 190, 31, 111), stop("丙", 192, 32, 112)]);
  const tpl = buildShowTemplate({ id: "trail", start: 180, end: 200, places: [], routes: [r] });
  ok(tpl.texts.length === 2, "同年的站并成一张卡", String(tpl.texts.length));
  ok(tpl.texts[0].text === "190 · 甲 → 乙", "合并卡列出同站名的两站", tpl.texts[0].text);
  ok(tpl.cameras.length === 2, "合并后运镜数跟卡片一致");
}

{
  const onlyOne = route("单站", [stop("甲", 190, 30, 110), stop("乙", null, 31, 111)]);
  const tpl = buildShowTemplate({ id: "trail", start: 180, end: 200, places: [], routes: [onlyOne] });
  ok(tpl.texts.length === 0 && tpl.cameras.length === 0, "不足 2 个日期站不铺素材");
  ok(tpl.timebase > 0, "仍给出默认时基");

  const sameYear = route("同日", [stop("甲", 190, 30, 110), stop("乙", 190, 31, 111)]);
  const none = buildShowTemplate({ id: "trail", start: 180, end: 200, places: [], routes: [sameYear] });
  ok(none.texts.length === 0 && none.cameras.length === 0, "同一年份的站不铺行迹");
}

{
  const tpl = buildShowTemplate({ id: "blank", start: 100, end: 200, places: [], routes: [] });
  ok(tpl.texts.length === 0 && tpl.lanes.length === 0, "空白模板不受影响");
}

console.log(`\n人物行迹模板：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
