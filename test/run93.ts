// 第 93 组：G1 统一缩放层级表 + 小国兜底数据。
//
//  ① 六档名字互斥（洋 → 大洲 → 国 → 省 → 市 → 区县），同一时刻只亮一档；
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

// ① 档位互斥：同一时刻只有一档名字在显（2026-11-24 起，不再交叉淡入）
const z22 = zoomTier(2.2);
ok(z22.labelLevel === "ocean", "z2.2 落在「板块」档", z22.labelLevel);
ok(z22.oceanLabel === 1, "z2.2 只显示洋名");
ok(z22.countryLabel === 0 && z22.admin1Label === 0, "z2.2 国名/区名都不出");

const z35 = zoomTier(3.5);
ok(z35.labelLevel === "continent", "z3.5 落在「大洲」档", z35.labelLevel);
ok(z35.continentLabel === 1 && z35.oceanLabel === 0, "z3.5 只显示大洲名");

const z54 = zoomTier(5.4);
ok(z54.labelLevel === "country", "z5.4 落在「国家」档", z54.labelLevel);
ok(z54.countryLabel === 1 && z54.admin1Label === 0, "z5.4 只显示国名");

// 交班：旧名在边界前退完、新名在边界后才出，中间有一段空窗，但绝不叠字
const z59 = zoomTier(5.9);
ok(z59.countryLabel === 0, "z5.9 国名已退干净", String(z59.countryLabel));
ok(z59.admin1Label === 0, "z5.9 区名还没登场", String(z59.admin1Label));

const z62 = zoomTier(6.2);
ok(z62.countryLabel === 0 && z62.admin1Label === 1, "z6.2 区名完全接手");
ok(z62.chinaAdmin1 === 1, "省名不再额外退场（改由档位管）");
ok(z62.admin2Label === 0, "z6.2 市名未出");

const z72 = zoomTier(7.2);
ok(z72.labelLevel === "admin1", "z7.2 落在「省」档", z72.labelLevel);
ok(z72.admin1Label === 1 && z72.admin2Label === 0, "z7.2 只显示省名");

const z78 = zoomTier(7.8);
ok(z78.labelLevel === "admin2", "z7.8 落在「市」档", z78.labelLevel);
ok(z78.admin2Label === 1 && z78.admin1Label === 0, "z7.8 只显示市名");

const z9 = zoomTier(9);
ok(z9.labelLevel === "admin2" && z9.admin2Label === 1, "z9.0 仍是市档");
ok(z9.admin3Label === 0, "z9.0 区县名还没出");

const z98 = zoomTier(9.8);
ok(z98.labelLevel === "admin3" && z98.admin3Label === 1, "z9.8 只显示区县名");
ok(z98.admin2Label === 0, "z9.8 市名已退");

// 任意缩放都只能有一档名字亮着
for (const z of [1.5, 2.2, 3.5, 5.0, 6.5, 8.0, 10.0, 13.0]) {
  const t = zoomTier(z);
  const lit = [t.oceanLabel, t.continentLabel, t.countryLabel, t.admin1Label, t.admin2Label, t.admin3Label].filter(
    (v) => v > 0.5
  );
  ok(lit.length <= 1, `z${z} 至多一档名字在显`, String(lit.length));
}
const z8 = zoomTier(8);
ok(z8.countryLabel === 0 && z8.admin1Label === 0 && z8.admin2Label === 1, "z8 只显示市名");

// ② 水系 / 地形同表
ok(waterRankLimit(2.0) === 2, "水系 z2 → rank 2");
ok(waterRankLimit(2.6) === 4, "水系 z2.6 → rank 4");
ok(waterRankLimit(3.6) === 7, "水系 z3.6 → rank 7");
ok(waterRankLimit(5.2) === 10, "水系 z5.2 → rank 10");
ok(terrainDetailAlpha(3.2) === 0, "地形细节 z3.2 未淡入");
ok(Math.abs(terrainDetailAlpha(3.8) - 0.5) < 0.001, "地形细节 z3.8 半透明");
ok(terrainDetailAlpha(4.4) === 1, "地形细节 z4.4 全显");
ok(z59.waterRank === 10 && Math.abs(z59.terrainDetail - 1) < 1e-9, "zoomTier 带出同一档的水系/地形");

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
