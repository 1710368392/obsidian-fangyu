// 第 93 组：G1 统一缩放层级表 + 小国兜底数据。
//
//  ① zoomTier 在 5.4–6.2 之间做国名 / 一级区名的互补交接；
//  ② 水系、地形细节与注记共用同一张表；
//  ③ 底图 110m/10m 的滞回边界；
//  ④ data/world-small-countries.json 与 110m 国名不重复，且全部有中文名。
import { readFileSync } from "node:fs";
import { landPrecision, terrainDetailAlpha, waterRankLimit, zoomTier } from "../src/map/lod";
import { countryZh } from "../src/map/countryNames";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

// ① 交接区间
const z22 = zoomTier(2.2);
ok(z22.countryLabel === 1, "z2.2 国名全显");
ok(z22.admin1Label === 0, "z2.2 一级区名全隐");
const z54 = zoomTier(5.4);
ok(z54.countryLabel === 1 && z54.admin1Label === 0, "z5.4 交接起点：国名 1 / 区名 0");
const z58 = zoomTier(5.8);
ok(Math.abs(z58.countryLabel - 0.5) < 0.001, "z5.8 国名半透明", String(z58.countryLabel));
ok(Math.abs(z58.admin1Label - 0.5) < 0.001, "z5.8 区名半透明", String(z58.admin1Label));
ok(Math.abs(z58.countryLabel + z58.admin1Label - 1) < 1e-9, "交接期间两者互补");
const z62 = zoomTier(6.2);
ok(z62.countryLabel === 0 && z62.admin1Label === 1, "z6.2 交接完成：国名 0 / 区名 1");
ok(z62.chinaAdmin1 === 1 && z62.admin2Label === 0, "z6.2 中国省名仍在、市名未出");
const z72 = zoomTier(7.2);
ok(Math.abs(z72.chinaAdmin1 - 0.648) < 0.001, "z7.2 中国省名半退", String(z72.chinaAdmin1));
ok(Math.abs(z72.admin2Label - 0.352) < 0.001, "z7.2 市名半入", String(z72.admin2Label));
ok(z72.admin1Label === 1, "外国一级区名不受中国市名交接影响");
const z78 = zoomTier(7.8);
ok(z78.chinaAdmin1 === 0 && z78.admin2Label === 1, "z7.8 市名完全接手");
const z9 = zoomTier(9);
ok(z9.admin2Label > 0.8 && z9.admin3Label > 0 && z9.admin3Label < 0.2, "z9.0 市名将退、区县名开始");
const z98 = zoomTier(9.8);
ok(z98.admin2Label === 0 && z98.admin3Label === 1, "z9.8 区县名完全接手");
const z8 = zoomTier(8);
ok(z8.countryLabel === 0 && z8.admin1Label === 1, "z8 外国区名仍在");

// ② 水系 / 地形同表
ok(waterRankLimit(2.0) === 2, "水系 z2 → rank 2");
ok(waterRankLimit(2.6) === 4, "水系 z2.6 → rank 4");
ok(waterRankLimit(3.6) === 7, "水系 z3.6 → rank 7");
ok(waterRankLimit(5.2) === 10, "水系 z5.2 → rank 10");
ok(terrainDetailAlpha(3.2) === 0, "地形细节 z3.2 未淡入");
ok(Math.abs(terrainDetailAlpha(3.8) - 0.5) < 0.001, "地形细节 z3.8 半透明");
ok(terrainDetailAlpha(4.4) === 1, "地形细节 z4.4 全显");
ok(z58.waterRank === 10 && Math.abs(z58.terrainDetail - 1) < 1e-9, "zoomTier 带出同一档的水系/地形");

// ③ 底图精度滞回
ok(landPrecision(4.7, 110) === 110, "4.7 未到门槛保持 110m");
ok(landPrecision(4.8, 110) === 10, "4.8 升到 10m");
ok(landPrecision(4.6, 10) === 10, "4.6 仍在滞回区间，保持 10m");
ok(landPrecision(4.55, 10) === 10, "4.55 滞回下沿仍保持 10m");
ok(landPrecision(4.54, 10) === 110, "4.54 退回 110m");
ok(landPrecision(2.0, 110) === 110, "世界视角 110m");

// ④ 小国兜底数据
type Raw = { format?: string; countries?: Array<{ n: string; lng: number; lat: number; w: number }> };
const raw = JSON.parse(readFileSync("data/world-small-countries.json", "utf8")) as Raw;
const small = raw.countries ?? [];
ok(raw.format === "fangyu-small-countries/1", "小国数据格式");
ok(small.length >= 20, `小国数据条目数 ${small.length}`);
const outline = JSON.parse(readFileSync("data/world-outline.json", "utf8")) as {
  countries: Array<{ n: string }>;
};
const in110 = new Set(outline.countries.map((c) => c.n));
const dup = small.filter((c) => in110.has(c.n)).map((c) => c.n);
ok(dup.length === 0, "小国不与 110m 国名重复", dup.join(", "));
const noZh = small.filter((c) => countryZh(c.n) === c.n).map((c) => c.n);
ok(noZh.length === 0, "小国全部有中文名", noZh.join(", "));
const bad = small.filter((c) => !(c.lng >= -180 && c.lng <= 180 && c.lat >= -90 && c.lat <= 90 && c.w > 0));
ok(bad.length === 0, "小国坐标/宽度合法", bad.map((c) => c.n).join(", "));

console.log(`第 93 组：缩放层级与注记交接（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
