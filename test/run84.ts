// 第 84 组：Agent 只读索引与零依赖查询。
import { buildAgentIndex, type AgentIndexInput } from "../src/show/agentIndex";
// @ts-ignore 纯 JS 查询库，CLI 与测试共用
import { normalizeAgentIndex, placeAlive, queryAgentIndex, storyAlive } from "../tools/agent-lib.mjs";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const input: AgentIndexInput = {
  places: [
    {
      id: "地图场景/三国/赤壁.md#0",
      path: "地图场景/三国/赤壁.md",
      label: "赤壁",
      layer: "三国战事",
      hierarchy: "中国/湖北/赤壁",
      lat: 29.72246,
      lng: 113.92931,
      start: 208,
      end: 208,
      spans: [{ start: 208, end: 208 }],
      tags: ["战争"],
    },
    {
      id: "地图场景/三国/江陵.md#0",
      path: "地图场景/三国/江陵.md",
      label: "江陵",
      layer: "三国都邑",
      lat: 30.35,
      lng: 112.19,
      start: 200,
      end: 230,
      spans: [{ start: 200, end: 230 }],
    },
    {
      id: "地图场景/三国/洛阳.md#0",
      path: "地图场景/三国/洛阳.md",
      label: "洛阳",
      layer: "三国都邑",
      lat: 34.6586,
      lng: 112.4244,
      start: -50,
      end: 300,
      spans: [{ start: -50, end: 300, fuzzyEnd: true }],
    },
    {
      id: "地图场景/三国/襄阳.md#0",
      path: "地图场景/三国/襄阳.md",
      label: "襄阳",
      layer: "三国都邑",
      lat: 32.04,
      lng: 112.14,
      start: 190,
      end: 230,
      spans: [
        { start: 190, end: 205 },
        { start: 210, end: 230 },
      ],
    },
  ],
  routes: [
    {
      id: "地图场景/三国/路线册.md#r1",
      name: "赤壁南征",
      path: "地图场景/三国/路线册.md",
      bookPath: "地图场景/三国/路线册.md",
      layer: "三国战事",
      style: "进攻",
      start: 208,
      end: 208,
      stops: [
        { name: "江陵", lat: 30.35, lng: 112.19, year: 208, placeId: "地图场景/三国/江陵.md#0" },
        { name: "赤壁", lat: 29.72246, lng: 113.92931, year: 208, placeId: "地图场景/三国/赤壁.md#0" },
      ],
      engagements: [
        {
          clash: 208,
          sides: [
            { name: "曹操", start: 208, end: 208, outcome: "lose", kind: "infantry" },
            { name: "孙权", start: 208, end: 208, outcome: "win", kind: "navy" },
          ],
        },
      ],
    },
  ],
  stories: [
    {
      path: "地图场景/三国/赤壁故事.md",
      name: "赤壁",
      range: { start: 208, end: 208 },
      timebase: 2.6,
      layers: ["三国战事"],
      texts: [{ id: "t1", text: "赤壁之战", from: 208, to: 208, layers: ["三国战事"], focus: "中国" }],
      cameras: [{ id: "c1", name: "推近赤壁", from: 208, to: 208 }],
    },
  ],
  layers: ["三国战事", "三国都邑"],
};

{
  const doc = buildAgentIndex(input, {
    pluginVersion: "0.6.0",
    generatedAt: "2026-11-22T00:00:00.000Z",
    activeStory: { name: "赤壁", note: "地图场景/三国/赤壁故事.md" },
  });
  ok(doc.version === 1, "索引版本为 1");
  ok(doc.generatedAt === "2026-11-22T00:00:00.000Z", "生成时间可注入");
  ok(doc.pluginVersion === "0.6.0", "带插件版本");
  ok(doc.counts.places === 4 && doc.counts.routes === 1 && doc.counts.stories === 1, "计数与输入一致");
  ok(doc.counts.layers === 2, "图层数按设置顺序");
  ok(doc.places[0].id === "地图场景/三国/江陵.md#0", "标点按 id 排序", doc.places.map((p) => p.id).join(","));
  ok(doc.places.find((p) => p.name === "赤壁")?.hierarchy === "中国/湖北/赤壁", "保留层级");
  ok(doc.places.find((p) => p.name === "赤壁")?.tags?.[0] === "战争", "保留标签");
  const xiangyang = doc.places.find((p) => p.name === "襄阳");
  ok(xiangyang?.spans.length === 2 && xiangyang.spans[1][0] === 210, "多段生命原样保留");
  ok(doc.places.find((p) => p.name === "洛阳")?.fuzzyEnd === true, "模糊端点有标记");
  const route = doc.routes[0];
  ok(route.note === "地图场景/三国/路线册.md", "路线优先用路线册路径");
  ok(route.stops[1].place === "地图场景/三国/赤壁.md#0", "站保留标点引用");
  ok(route.engagements?.[0].clash === 208 && route.engagements[0].sides[0].outcome === "lose", "交战与胜负保留");
  ok(doc.stories[0].texts[0].text === "赤壁之战" && doc.stories[0].cameras[0].name === "推近赤壁", "故事文字与运镜保留");
  ok(doc.activeStory?.name === "赤壁", "记录当前故事");
  const text = JSON.stringify(doc);
  ok(!/"[A-Za-z]:[\\/]/.test(text), "不输出盘符路径");
  ok(!text.includes("D:\\ObsidianWork"), "不输出库根");
}

{
  const doc = buildAgentIndex(
    {
      places: [
        {
          id: "a.md#0",
          path: "a.md",
          label: "无段表",
          layer: "未分类",
          lat: 30,
          lng: 120,
          start: 196,
          end: null,
        },
      ],
      routes: [],
      stories: [],
    },
    { pluginVersion: "0.6.0", generatedAt: "2026-11-22T00:00:00.000Z" }
  );
  ok(doc.places[0].spans.length === 1 && doc.places[0].spans[0][0] === 196 && doc.places[0].spans[0][1] === null, "没有段表时用 from/to 兜底");
  ok(doc.activeStory === null, "没有当前故事时为 null");
}

{
  const doc = buildAgentIndex(input, { pluginVersion: "0.6.0", generatedAt: "2026-11-22T00:00:00.000Z" });
  normalizeAgentIndex(doc);
  ok(placeAlive(doc.places.find((p) => p.name === "襄阳"), 208) === false, "多段生命的空档年不在场");
  ok(placeAlive(doc.places.find((p) => p.name === "襄阳"), 215) === true, "多段生命第二段在场");
  ok(placeAlive(doc.places.find((p) => p.name === "洛阳"), -50) === true, "公元前端点可用");
  ok(storyAlive(doc.stories[0], 208) === true && storyAlive(doc.stories[0], 209) === false, "故事按区间判断");
  ok(storyAlive({ from: null, to: null, texts: [] }, 208) === false, "没有区间也没有文字的 story 不算在场");
  ok(storyAlive({ from: null, to: null, texts: [{ from: 210, to: 211 }] }, 208) === false, "无区间故事按文字卡判断");

  const y208 = queryAgentIndex(doc, { year: 208 });
  ok(y208.totals.places === 3 && y208.totals.routes === 1 && y208.totals.stories === 1, "208 年命中集合正确", JSON.stringify(y208.totals));
  ok(!y208.places.some((p: { name: string }) => p.name === "襄阳"), "208 年排除多段空档");
  ok(y208.places.every((p: { name: string }) => p.name !== ""), "查询结果结构完整");

  const y215 = queryAgentIndex(doc, { year: 215 });
  ok(y215.totals.places === 3 && y215.totals.routes === 0, "215 年路线已结束", JSON.stringify(y215.totals));
  ok(y215.places.some((p: { name: string }) => p.name === "襄阳"), "215 年多段第二段在场");

  const byPlace = queryAgentIndex(doc, { place: "赤壁" });
  ok(byPlace.totals.places === 1 && byPlace.totals.routes === 1 && byPlace.totals.stories === 1, "按地点带出相关路线与故事", JSON.stringify(byPlace.totals));
  ok(byPlace.routes[0].stops.some((s: { place?: string }) => s.place?.includes("赤壁")), "相关路线经过该点");

  const byLayer = queryAgentIndex(doc, { year: 208, layer: "三国都邑" });
  ok(byLayer.totals.places === 2 && byLayer.totals.routes === 0 && byLayer.totals.stories === 0, "图层过滤同时作用于点/路线/故事", JSON.stringify(byLayer.totals));
  const byStoryLayer = queryAgentIndex(doc, { year: 208, layer: "三国战事" });
  ok(byStoryLayer.totals.stories === 1, "故事按默认层或文字层命中");

  const bySearch = queryAgentIndex(doc, { search: "赤壁" });
  ok(bySearch.totals.places === 1 && bySearch.totals.routes === 1 && bySearch.totals.stories === 1, "关键词覆盖点/路线/故事");

  const limited = queryAgentIndex(doc, { year: 208, limit: 2 });
  ok(limited.places.length === 2 && limited.totals.places === 3, "limit 只截列表不改总数");

  const none = queryAgentIndex(doc, { place: "不存在的地名" });
  ok(none.totals.total === 0, "未知地名返回空结果");
}

{
  let bad = "";
  try {
    normalizeAgentIndex({ version: 2, places: [], routes: [], stories: [] });
  } catch (e) {
    bad = String(e);
  }
  ok(bad.includes("版本"), "拒绝不支持的索引版本", bad);

  let bad2 = "";
  try {
    normalizeAgentIndex({ version: 1, places: [{ id: "a", name: "A", note: "a.md", lat: 30, lng: 120 }], routes: [], stories: [] });
  } catch (e) {
    bad2 = String(e);
  }
  ok(bad2.includes("spans"), "拒绝缺段表的标点", bad2);
}

console.log(`\nAgent 只读索引：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
