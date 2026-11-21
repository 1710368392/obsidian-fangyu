// 第 85 组：离线地形晕渲的元数据与屏幕定位。
import fs from "node:fs";
import { isTerrainMeta, terrainRect, type TerrainMeta } from "../src/map/render/terrain";
import { latToWorldY, lngToWorldX } from "../src/geo/mercator";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const meta: TerrainMeta = {
  version: 1,
  zoom: 6,
  tileX: 41,
  tileY: 18,
  tilesX: 19,
  tilesY: 14,
  width: 4864,
  height: 3584,
};

{
  ok(isTerrainMeta(meta), "合法元数据通过");
  ok(!isTerrainMeta({ ...meta, version: 2 }), "拒绝不支持的版本");
  ok(!isTerrainMeta({ ...meta, width: 0 }), "拒绝零宽图像");
  ok(!isTerrainMeta(null), "拒绝空元数据");
}

{
  const view = { w: 1000, h: 700, zoom: 6, center: { lng: 105, lat: 35 } };
  const r = terrainRect(meta, view);
  ok(!!r, "中国中心能看到地形");
  if (r) {
    ok(r.sw === 4864 && r.sh === 3584, "同级缩放按原像素绘制", `${r.sw}x${r.sh}`);
    const expectX = 41 * 256 - lngToWorldX(105, 0) * 64 + 500;
    const expectY = 18 * 256 - latToWorldY(35, 0) * 64 + 350;
    ok(Math.abs(r.sx - expectX) < 1e-6 && Math.abs(r.sy - expectY) < 1e-6, "屏幕定位按 Web Mercator 对齐");
  }
}

{
  const r7 = terrainRect(meta, { w: 1000, h: 700, zoom: 7, center: { lng: 105, lat: 35 } });
  ok(!!r7 && Math.abs(r7.sw - 9728) < 1e-6, "放大一级图像尺寸翻倍", r7 ? String(r7.sw) : "null");
  const r5 = terrainRect(meta, { w: 1000, h: 700, zoom: 5, center: { lng: 105, lat: 35 } });
  ok(!!r5 && Math.abs(r5.sw - 2432) < 1e-6, "缩小一级图像尺寸减半", r5 ? String(r5.sw) : "null");
  const half = terrainRect(meta, { w: 1000, h: 700, zoom: 6.5, center: { lng: 105, lat: 35 } });
  ok(!!half && Math.abs(half.sw - 4864 * Math.SQRT2) < 1e-6, "小数缩放连续");
}

{
  const far = terrainRect(meta, { w: 1000, h: 700, zoom: 6, center: { lng: -150, lat: 35 } });
  ok(far === null, "视口完全在图像外时剔除");
  ok(terrainRect(meta, { w: 0, h: 700, zoom: 6, center: { lng: 105, lat: 35 } }) === null, "零宽视口不画");
  ok(terrainRect(meta, { w: 1000, h: 700, zoom: NaN, center: { lng: 105, lat: 35 } }) === null, "非法缩放不画");
}

{
  const raw = fs.readFileSync("data/terrain/relief.json", "utf8");
  const real = JSON.parse(raw) as TerrainMeta;
  ok(isTerrainMeta(real), "随仓库分发的 relief.json 合法");
  ok(fs.existsSync("data/terrain/relief.webp"), "随仓库分发的 relief.webp 存在");
  ok(real.width >= 4096 && real.height >= 3072, "烘焙尺寸足够覆盖中国", `${real.width}x${real.height}`);
  ok(real.zoom >= 5 && real.zoom <= 7, "烘焙级别在可用范围", String(real.zoom));
}

console.log(`\n地形晕渲：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
