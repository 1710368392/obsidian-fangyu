// 第 24 组单测：时间轴上的事件刻度（routeTicks，2026-11-02 随死组件清理搬到 index/engagements）
import { routeTicks } from "../src/index/engagements";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string): void {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${msg}`);
  }
}

const side = (over: Record<string, any> = {}) => ({
  name: "官军",
  path: [{ name: "甲", lat: 34, lng: 109, gLat: 34, gLng: 109 }],
  start: 184,
  end: 188,
  kind: "infantry",
  ...over,
});
const eng = (...sides: any[]) => ({ sides, clash: Math.max(...sides.map((s) => Math.max(s.start, s.end))) });

// 空表
{
  ok(routeTicks({}).length === 0, "没有交战 → 没有刻度");
  ok(routeTicks({ engagements: [] }).length === 0, "空交战 → 空刻度");
  ok(routeTicks({ engagements: [eng()] }).length === 0, "一方都没有的交战不画刻度");
}

// 命中年 = 各方抵达年的最大者
{
  const t = routeTicks({
    engagements: [eng(side({ start: 184, end: 188 }), side({ name: "黄巾", start: 184, end: 190 }))],
  });
  ok(t.length === 1 && t[0].year === 190, "刻度落在最晚抵达年（不是出发年）");
  ok(t[0].title.includes("第 1 场 190"), "标题带场序与年份");
  ok(t[0].title.includes("官军（步·未分）") && t[0].title.includes("黄巾"), "各方名字与兵种/胜负都写进 tooltip");
}

// 兵种与胜负的中文
{
  const t = routeTicks({
    engagements: [eng(side({ kind: "cavalry", outcome: "win" }), side({ name: "水军", kind: "navy", outcome: "lose" }))],
  });
  ok(t[0].title.includes("官军（骑·胜）"), "骑/胜");
  ok(t[0].title.includes("水军（水·败）"), "水/败");
  const d = routeTicks({ engagements: [eng(side({ outcome: "draw" }))] });
  ok(d[0].title.includes("（步·和）"), "默认步兵 + 和局");
}

// 同年合成一格
{
  const t = routeTicks({
    engagements: [eng(side({ start: 200, end: 208 })), eng(side({ name: "乙", start: 201, end: 208 }))],
  });
  ok(t.length === 1, "两场同年 → 合成一个刻度（不叠两个 ⚔）");
  ok(t[0].title.includes("第 1 场") && t[0].title.includes("第 2 场"), "合成格的 tooltip 列全两场");
}

// 多年按升序
{
  const t = routeTicks({
    engagements: [eng(side({ start: 220, end: 225 })), eng(side({ name: "甲", start: 190, end: 195 })), eng(side({ name: "乙", start: 200, end: 205 }))],
  });
  ok(String(t.map((x) => x.year)) === "195,205,225", "多场按命中年升序（轨道上从左到右）");
}

// 小数年份（月份精度）
{
  const t = routeTicks({ engagements: [eng(side({ start: 208.25, end: 208.75 }))] });
  ok(t.length === 1 && t[0].year === 208.75, "小数命中年原样带出（渲染端按百分比定位）");
  ok(/208/.test(t[0].title), "tooltip 里的年份是人类可读的");
}

console.log(`时间轴事件刻度：${pass} 项通过，${fail} 项失败`);
if (fail > 0) throw new Error("时间轴事件刻度测试失败");
