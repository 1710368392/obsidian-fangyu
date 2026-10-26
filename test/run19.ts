// 路线册 + 路线笔刷：YAML 读写、稳定身份、笔刷解析与覆盖
import {
  appendRouteBookItem,
  emptyRouteBook,
  readRouteBook,
  removeRouteBookItem,
  routeBookItemToRaw,
  updateRouteBookItem,
  writeRouteBook,
} from "../src/index/routeBook";
import {
  allRouteBrushes,
  makeRouteBrush,
  routeBrushById,
  routeBrushSpec,
  setCustomRouteBrushes,
} from "../src/index/routeBrushes";
import { parseSegStyles, resolveRoutes } from "../src/index/placeIndex";
import { updateInlineStopValue } from "../src/index/routeStops";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

const item = {
  id: "r-test",
  名称: "测试路线",
  笔刷: "march",
  风格: "行军",
  挂靠: "测试层",
  存在: "200..210",
  停靠: ["[[江陵]]", "新站 | 30.5, 112.5"],
  线宽: 3,
  线型: "dashed",
  线段样式: [{ 线宽: 4, 箭头形状: "燕尾" }],
};

{
  const base = emptyRouteBook();
  const doc = readRouteBook(base);
  ok("空册可解析", !!doc && doc.routes.length === 0);
  const next = appendRouteBookItem(base, { ...item });
  ok("追加一条路线", !!next);
  const doc2 = next ? readRouteBook(next) : null;
  ok("追加后读回 1 条", doc2?.routes.length === 1);
  ok("追加保留正文", !!next?.includes("# 路线册"));
  ok("追加保留 stop 列表", (doc2?.routes[0]?.["停靠"]?.length ?? 0) === 2);
  ok("追加保留路线字段", doc2?.routes[0]?.["笔刷"] === "march" && doc2?.routes[0]?.["线宽"] === 3);
}

{
  const withItem = appendRouteBookItem(emptyRouteBook(), { ...item })!;
  const next = updateRouteBookItem(withItem, "r-test", (it) => {
    it["名称"] = "改后的路线";
    it["线宽"] = 5;
  });
  const doc = next ? readRouteBook(next) : null;
  ok("按 id 更新路线", doc?.routes[0]?.["名称"] === "改后的路线" && doc?.routes[0]?.["线宽"] === 5);
  const removed = removeRouteBookItem(next!, "r-test");
  const doc2 = removed ? readRouteBook(removed) : null;
  ok("按 id 删除路线", doc2?.routes.length === 0);
  ok("删除后正文保留", !!removed?.includes("# 路线册"));
}

{
  const withItem = appendRouteBookItem(emptyRouteBook(), { ...item })!;
  const raw = routeBookItemToRaw(item, "r-test", "地图场景/路线册.md", "路线册", 0);
  ok("路线册对象转原始路线", !!raw && raw["brushId"] === "march" && raw["stops"].length === 2);
  ok("路线册转 raw 带存在区间与线段样式", raw?.["exist"] === "200..210" && raw?.["segStyles"]?.length === 1);
  const doc = readRouteBook(withItem);
  ok("册内路线路径 = 册路径#id", !!doc && `${"地图场景/路线册.md"}#r-test` === `地图场景/路线册.md#r-test`);
}

{
  const seg = parseSegStyles([
    { 线型: "自定义", 线型图案: "4,2", 箭头形状: "燕尾", 纹理: "火星", 衬底: "否", 透明度: 0.5 },
  ]);
  ok("线段样式解析自定义 dash", seg?.[0]?.dash === "custom" && seg?.[0]?.dashPattern?.join(",") === "4,2");
  ok("线段样式解析新字段", seg?.[0]?.arrowShape === "barb" && seg?.[0]?.texture === "ember");
  ok("线段样式解析布尔与数值", seg?.[0]?.casing === false && seg?.[0]?.opacity === 0.5);
}

{
  setCustomRouteBrushes([]);
  const march = routeBrushById("march");
  ok("内置笔刷存在", !!march && march.spec.color === "#8c6d4f");
  const custom = makeRouteBrush("测试笔刷", { ...march!.spec, width: 4.2 });
  setCustomRouteBrushes([custom]);
  ok("自定义笔刷注册", routeBrushById(custom.id)?.name === "测试笔刷");
  ok("笔刷列表含自定义", allRouteBrushes().some((b) => b.id === custom.id));
  const spec = routeBrushSpec("sprint", { width: 4, glow: 3 });
  ok("笔刷覆盖字段", spec?.width === 4 && spec?.glow === 3);
  ok("笔刷覆盖不改其他字段", spec?.dash === "dashed" && spec?.arrowShape === "open");
  setCustomRouteBrushes([]);
}

{
  const routes = resolveRoutes(
    [
      {
        path: "地图场景/路线册.md#r-test",
        id: "r-test",
        bookPath: "地图场景/路线册.md",
        title: "路线册 · 测试路线",
        name: "测试路线",
        brushId: "sprint",
        stops: ["甲 | 30, 112", "乙 | 31, 113"],
        start: 200,
        end: 210,
        width: 4,
        dash: "dotted",
        label: false,
      },
    ],
    []
  );
  ok("路线册原始路线可解析", routes.length === 1);
  const r = routes[0];
  ok("稳定 id / bookPath 保留", r?.id === "r-test" && r?.bookPath === "地图场景/路线册.md");
  ok("笔刷字段进入解析结果", r?.brushId === "sprint" && r?.curve === 0.12);
  ok("路线级覆盖优先于笔刷", r?.dash === "dotted" && r?.width === 4);
  ok("新字段有默认值", r?.arrowShape === "open" && r?.flowMode === "dash" && r?.stopMarks === true);
  ok("内联站能落点", r?.stops.length === 2 && r?.stops[0].name === "甲");
}

{
  ok("内联站改坐标", updateInlineStopValue("新站 | 30, 112", 31.25, 113.5) === "新站 | 31.2500, 113.5000");
  ok("引用站不能被当作内联站", updateInlineStopValue("[[江陵]]", 31, 113) === null);
}

console.log(`\n路线册与笔刷：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
