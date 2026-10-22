// 构建世界边界数据（离线、一次性的开发脚本）
//   输入：Natural Earth 110m 的 land / admin_0_countries GeoJSON
//   输出：data/world-outline.json —— 扁平的 [lng,lat,...] 环，坐标保留三位小数
//   用法：node tools/build-world.mjs <land.geojson> <countries.geojson> <out.json>

import fs from "node:fs";

const [, , landPath, countriesPath, outPath] = process.argv;
if (!landPath || !countriesPath || !outPath) {
  console.error("用法: node tools/build-world.mjs land.geojson countries.geojson out.json");
  process.exit(1);
}

const round = (n) => Math.round(n * 1000) / 1000;

/** GeoJSON 几何 → 若干扁平环；跳过太小的环（世界尺度看不见） */
function ringsOf(geom) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const flat = [];
    for (const [lng, lat] of ring) {
      flat.push(round(lng), round(lat));
    }
    // 面积代理：包围盒；太小的环（小岛礁）世界尺度看不见，去了省体积
    let minX = 999, maxX = -999, minY = 999, maxY = -999;
    for (let i = 0; i < flat.length; i += 2) {
      minX = Math.min(minX, flat[i]); maxX = Math.max(maxX, flat[i]);
      minY = Math.min(minY, flat[i + 1]); maxY = Math.max(maxY, flat[i + 1]);
    }
    if ((maxX - minX) * (maxY - minY) < 0.05) return;
    out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") geom.coordinates.forEach(push);
  else if (geom.type === "MultiPolygon") geom.coordinates.forEach((poly) => poly.forEach(push));
  return out;
}

const land = JSON.parse(fs.readFileSync(landPath, "utf8"));
const countries = JSON.parse(fs.readFileSync(countriesPath, "utf8"));

const landRings = [];
for (const f of land.features) landRings.push(...ringsOf(f.geometry));

// 中国另有更精确的边界（DataV），这里剔掉，避免两套线叠在一起
const skip = new Set(["China"]);
const list = [];
for (const f of countries.features) {
  const p = f.properties || {};
  const name = p.ADMIN || p.NAME || p.name || "";
  if (!name || skip.has(name)) continue;
  const rings = ringsOf(f.geometry);
  if (!rings.length) continue;
  // 包围盒：绘制时按视口裁剪，世界图有 176 个国家，不裁会白白遍历
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]); maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]); maxY = Math.max(maxY, r[i + 1]);
    }
  }
  list.push({ n: name, b: [round(minX), round(minY), round(maxX), round(maxY)], rings });
}

const out = {
  format: "fangyu-world/1",
  source: "Natural Earth 1:110m（public domain）",
  land: landRings,
  countries: list,
};
fs.writeFileSync(outPath, JSON.stringify(out));

const kb = (n) => (n / 1024).toFixed(0) + "KB";
console.log(`陆地环 ${landRings.length}，国家 ${list.length} → ${outPath} ${kb(fs.statSync(outPath).size)}`);
