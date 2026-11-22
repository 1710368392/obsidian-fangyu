// 第 90 组：离线水系包（Natural Earth 河流 / 湖泊）的结构、范围与关键要素。
import fs from "node:fs";
import { isWaterData, type WaterData } from "../src/map/render/water";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const file = "data/water/water.json";
if (!fs.existsSync(file)) {
  console.log(`水系包不存在：${file}`);
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
ok(isWaterData(doc), "water.json 结构合法");
const water = doc as WaterData;
ok(water.rivers.length > 500, "河流数量足够", String(water.rivers.length));
ok(water.lakes.length > 200, "湖泊数量足够", String(water.lakes.length));

let boundsOk = true;
let pointsOk = true;
let bboxOk = true;
for (const f of [...water.rivers, ...water.lakes]) {
  if (!(f.b[0] >= -180 && f.b[2] <= 180 && f.b[1] >= -90 && f.b[3] <= 90) || f.b[0] > f.b[2] || f.b[1] > f.b[3]) boundsOk = false;
  for (let i = 0; i + 1 < f.p.length; i += 2) {
    const lng = f.p[i];
    const lat = f.p[i + 1];
    if (!(lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90)) pointsOk = false;
    if (lng < f.b[0] - 0.05 || lng > f.b[2] + 0.05 || lat < f.b[1] - 0.05 || lat > f.b[3] + 0.05) bboxOk = false;
  }
}
ok(boundsOk, "所有要素 bbox 在合法经纬范围内");
ok(pointsOk, "所有点坐标合法");
ok(bboxOk, "所有点落在自己的 bbox 内");

const riverNames = new Set(water.rivers.map((r) => r.n));
for (const name of ["Yangtze", "Huang", "Mekong", "Ganges", "Nile", "Amazonas"]) {
  ok(riverNames.has(name), `包含大江 ${name}`);
}
const lakeNames = new Set(water.lakes.map((l) => l.n));
ok(lakeNames.has("South Aral Sea"), "包含咸海");
ok(lakeNames.has("Lake Baikal"), "包含贝加尔湖");
ok(lakeNames.has("Qinghai Hu") || lakeNames.has("Qinghai Lake"), "包含青海湖");

// 细节级别：中国区放大后应该有足够多的河流可选，而不是只有几条大江
const chinaRivers = water.rivers.filter((r) => r.b[2] >= 73 && r.b[0] <= 135 && r.b[3] >= 18 && r.b[1] <= 54);
ok(chinaRivers.length > 80, "中国范围内河流数量足够", String(chinaRivers.length));
const highDetail = chinaRivers.filter((r) => r.z <= 6.2);
ok(highDetail.length > 40, "中国范围内 z≤6.2 的河流足够", String(highDetail.length));

console.log(`水系包：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
