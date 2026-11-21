// 第 80 组：事件始末模板（从 `交战:` 生成出兵 / 推进 / 会战 / 收束卡片）。
import { bestEventRoute, buildShowTemplate } from "../src/show/templates";
import type { FangyuRoute } from "../src/index/placeIndex";
import type { EngagementSide } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const pt = (name: string, lat: number, lng: number) => ({ name, lat, lng, gLat: lat, gLng: lng });

function route(name: string, sides: EngagementSide[], clash: number, layer = "路线"): FangyuRoute {
  return {
    path: `路/${name}.md`,
    title: name,
    name,
    stops: [],
    missing: 0,
    id: `路/${name}.md`,
    style: "行军",
    curve: 0,
    dash: "solid",
    arrow: "end",
    flow: 1,
    layer,
    engagements: [{ sides, clash }],
  } as unknown as FangyuRoute;
}

const cao: EngagementSide = {
  name: "曹操",
  path: [pt("许都", 34, 114), pt("官渡", 35, 114.5), pt("乌巢", 35.1, 114.6)],
  start: 199,
  end: 200,
  outcome: "win",
  kind: "cavalry",
};
const yuan: EngagementSide = {
  name: "袁绍",
  path: [pt("邺城", 36.3, 114.3), pt("官渡", 35, 114.5)],
  start: 198.8,
  end: 200,
  outcome: "lose",
};

{
  const r = route("官渡", [cao, yuan], 200);
  ok(bestEventRoute([r], 195, 205)?.path === r.path, "命中范围内的事件路线");
  ok(bestEventRoute([r], 180, 195) === null, "会战年在范围外不选");
}

{
  const tpl = buildShowTemplate({ id: "event", start: 195, end: 205, places: [], routes: [route("官渡", [cao, yuan], 200)] });
  ok(tpl.texts.length === 4, "出兵 / 推进 / 会战 / 收束四张卡", String(tpl.texts.length));
  ok(tpl.texts[0].text.includes("出兵") && tpl.texts[0].text.includes("曹操 × 袁绍"), "第一张写双方出兵", tpl.texts[0].text);
  ok(tpl.texts.some((t) => t.text.includes("官渡 会战")), "会战卡落在关键站");
  ok(tpl.texts.some((t) => t.text.includes("收束") && t.text.includes("曹操胜")), "收束卡写胜负", tpl.texts.map((t) => t.text).join(" / "));
  ok(tpl.texts.every((t) => t.to > t.from), "每张卡时长都为正");
  ok(tpl.texts.every((t, i, a) => i === 0 || t.from >= a[i - 1].to), "卡片首尾相接");
  ok(tpl.cameras.length === tpl.texts.length, "每张卡一段运镜", String(tpl.cameras.length));
  ok(tpl.cameras[0].start.lat === 35.15 && tpl.cameras[0].start.lng === 114.15, "出兵镜头取双方出发点中点", JSON.stringify(tpl.cameras[0].start));
  ok(tpl.cameras[0].end.lat === 35, "出兵镜头推向推进站", JSON.stringify(tpl.cameras[0].end));
  ok(tpl.cameras[2].start.zoom === 8.2, "会战镜头收紧", String(tpl.cameras[2].start.zoom));
  ok(tpl.lanes.some((l) => l.includes("r:路/官渡.md")), "路线进轨道");
  ok(tpl.lanes.some((l) => l.includes("t:te1")), "文字进轨道");
  ok(tpl.lanes.some((l) => l.includes("c:ecam1")), "运镜进轨道");
  ok(tpl.look === "inkFire" && tpl.sound === "fire", "陆战用墨火 / 火");
  ok(tpl.timebase > 0, "时基为正", String(tpl.timebase));
}

{
  const oneYear = route(
    "同年",
    [
      { name: "甲", path: [pt("A", 30, 110), pt("C", 31, 111)], start: 208, end: 208, outcome: "win" },
      { name: "乙", path: [pt("B", 32, 112), pt("C", 31, 111)], start: 208, end: 208, outcome: "lose" },
    ],
    208
  );
  const tpl = buildShowTemplate({ id: "event", start: 208, end: 209, places: [], routes: [oneYear] });
  ok(tpl.texts.length >= 3, "同一年也能排出多张卡", String(tpl.texts.length));
  ok(tpl.texts.every((t) => t.to > t.from), "同年卡片仍有正时长");
  ok(tpl.texts.every((t, i, a) => i === 0 || t.from >= a[i - 1].to), "同年卡片不重叠");
}

{
  const navy = route(
    "水战",
    [
      { name: "周瑜", path: [pt("柴桑", 29.7, 116), pt("赤壁", 29.72, 113.93)], start: 208, end: 208.6, outcome: "win", kind: "navy" },
      { name: "曹操", path: [pt("江陵", 30.35, 112.19), pt("赤壁", 29.72, 113.93)], start: 208, end: 208.6, outcome: "lose", kind: "navy" },
    ],
    208.6
  );
  const tpl = buildShowTemplate({ id: "event", start: 207, end: 210, places: [], routes: [navy] });
  ok(tpl.look === "river" && tpl.sound === "river", "水战用江河水师 / 河");
}

{
  const plain = route("无交战", [], 200);
  plain.engagements = [];
  const tpl = buildShowTemplate({ id: "event", start: 195, end: 205, places: [], routes: [plain] });
  ok(tpl.texts.length === 0 && tpl.cameras.length === 0, "没有交战不铺素材");
}

console.log(`\n事件始末模板：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
