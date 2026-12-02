// 第 112 组：III 组并入现有健康检查——沿革规则问题 + 经纬颠倒提示。
import { readFileSync } from "node:fs";
import { looksSwapped } from "../src/core/geo/coord";
import { checkHealth } from "../src/show/health";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

{
  ok(looksSwapped("34.62, 112.45") === false, "正常「纬度, 经度」不报");
  ok(looksSwapped("112.45, 34.62") === true, "经度在前能识别");
  ok(looksSwapped([113.93, 29.72]) === true, "数组写法同样识别");
  ok(looksSwapped({ lat: 29.7, lng: 113.9 }) === false, "对象显式 lat/lng 不误报");
  ok(looksSwapped("113, 112") === false, "两个数都像经度时不当成颠倒（是越界）");
  ok(looksSwapped("120") === false, "读不出一对数时不报");
  ok(looksSwapped("-113, -29") === true, "西经南纬也能识别");
}

{
  const report = checkHealth({
    places: [],
    routes: [],
    scenes: [],
    layers: [],
    memberExists: () => true,
    placeIssues: [{ path: "a.md", index: -1, raw: "113.9, 29.7", reason: "swapped" }],
    chronicleIssues: [
      {
        path: "a.md",
        field: "名称沿革",
        index: 2,
        segment: "西安@1369..；长安@-202..8",
        reason: "开放的「起..」只能写最后一条",
      },
    ],
  });
  const swapped = report.items.find((i) => i.category === "坐标" && i.title.includes("经纬颠倒"));
  ok(!!swapped && swapped.severity === "info", "颠倒只提示，不当成错误");
  ok(!!swapped?.detail?.includes("经度在前"), "说明已经自动纠正");
  const chronicle = report.items.find((i) => i.category === "沿革");
  ok(!!chronicle && chronicle.severity === "warn", "沿革规则问题进体检");
  ok(!!chronicle?.title.includes("名称沿革") && !!chronicle?.detail?.includes("其余规则照常生效"), "报出字段与影响范围");
}

{
  const health = readFileSync("src/show/health.ts", "utf8");
  const mapView = readFileSync("src/map/mapView.ts", "utf8");
  const placeIndex = readFileSync("src/index/placeIndex.ts", "utf8");
  ok(health.includes('category: "沿革"'), "健康检查新增沿革分类");
  ok(mapView.includes("chronicleIssues: (() => {"), "地图把沿革问题交给体检");
  ok(mapView.includes("p.nameChronicle") && mapView.includes("p.sourceChronicle"), "两张表都扫");
  ok(placeIndex.includes("looksSwapped"), "索引在解析时就记下颠倒");
}

console.log(`第 112 组：健康检查补沿革与坐标颠倒（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
