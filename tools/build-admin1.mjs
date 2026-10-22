// 构建外国一级行政区数据（聚焦系统第二级下拉用）
//   输入：Natural Earth 50m admin-1 states/provinces GeoJSON
//   输出：data/world-admin1.json —— { n: 名字, c: 所属国家, b: 包围盒, rings: [...] }
//   用法：node tools/build-admin1.mjs <admin1.geojson> <out.json>

import fs from "node:fs";

const [, , inPath, outPath] = process.argv;
if (!inPath || !outPath) {
  console.error("用法: node tools/build-admin1.mjs admin1.geojson out.json");
  process.exit(1);
}

const round = (n) => Math.round(n * 1000) / 1000;

function ringsOf(geom) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat = [];
    for (const [lng, lat] of ring) flat.push(round(lng), round(lat));
    let minX = 999, maxX = -999, minY = 999, maxY = -999;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]); maxX = Math.max(maxX, flat[i]);
      minY = Math.min(minY, flat[i + 1]); maxY = Math.max(maxY, flat[i + 1]);
    }
    if ((maxX - minX) * (maxY - minY) < 0.02) return;
    out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => poly.forEach(push));
  return out;
}

const src = JSON.parse(fs.readFileSync(inPath, "utf8"));
const list = [];
const skip = new Set(["China"]); // 中国用 DataV 的省界，更准

for (const f of src.features || []) {
  const p = f.properties || {};
  const name = p.name || p.NAME || "";
  const country = p.admin || p.ADMIN || "";
  if (!name || !country || skip.has(country)) continue;
  const rings = ringsOf(f.geometry);
  if (!rings.length) continue;
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]); maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]); maxY = Math.max(maxY, r[i + 1]);
    }
  }
  list.push({ n: name, c: country, b: [round(minX), round(minY), round(maxX), round(maxY)], rings });
}

const out = {
  format: "fangyu-admin1/1",
  source: "Natural Earth 1:50m admin-1（public domain）",
  admin1: list,
};
fs.writeFileSync(outPath, JSON.stringify(out));

const countries = new Set(list.map((x) => x.c)).size;
console.log(`一级行政区 ${list.length}（${countries} 国）→ ${outPath} ${(fs.statSync(outPath).size / 1024).toFixed(0)}KB`);
