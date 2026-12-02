// 第 103 组：小岛永久退出边界描边，但陆地填充与深层界线裁剪保持完整。
import { readFileSync } from "node:fs";
import { hasCoastStroke, MIN_COAST_STROKE_KM2, ringAreaKm2 } from "../src/map/coastStroke";

let pass = 0;
let fail = 0;
const ok = (condition: boolean, message: string) => {
  if (condition) pass++;
  else {
    fail++;
    console.log(`  ✗ ${message}`);
  }
};

ok(MIN_COAST_STROKE_KM2 === 5, "小岛描边阈值固定为 5 平方公里");
const tiny = [122.76, 30.13, 122.765, 30.13, 122.765, 30.135, 122.76, 30.135, 122.76, 30.13];
const mainIsland = [121.935, 29.937, 122.135, 29.937, 122.135, 30.137, 121.935, 30.137, 121.935, 29.937];
ok(ringAreaKm2(tiny) > 0.2 && ringAreaKm2(tiny) < 0.3, "球面面积公式能量出亚平方公里小岛");
ok(!hasCoastStroke(tiny), "不足 5 平方公里的小岛不描边");
ok(ringAreaKm2(mainIsland) > 300 && ringAreaKm2(mainIsland) < 450 && hasCoastStroke(mainIsland), "大岛保留描边");

const closed = [0, 0, 0.1, 0, 0.1, 0.1, 0, 0.1, 0, 0];
const open = closed.slice(0, -2);
ok(Math.abs(ringAreaKm2(closed) - ringAreaKm2(open)) < 1e-6, "未重复首点的环也能正确闭合");
const dateline = [179.95, -0.025, -179.95, -0.025, -179.95, 0.025, 179.95, 0.025, 179.95, -0.025];
ok(ringAreaKm2(dateline) > 61 && ringAreaKm2(dateline) < 63 && hasCoastStroke(dateline), "跨日界线环不会算成零面积或巨面积");

const china = JSON.parse(readFileSync("data/china-outline.json", "utf8"));
const chinaRings: number[][] = [...china.country];
for (const feature of china.features) chinaRings.push(...feature.g);
const removed = chinaRings.filter((ring) => !hasCoastStroke(ring));
ok(removed.length > 100 && removed.length < 200, `中国轮廓会移除一批碎岛环（实际 ${removed.length}）`);
ok(chinaRings.some((ring) => ringAreaKm2(ring) > 500 && ringAreaKm2(ring) < 600), "真实数据中的舟山主岛仍在描边集合");

const outline = readFileSync("src/map/outline.ts", "utf8");
const world = readFileSync("src/map/worldOutline.ts", "utf8");
const flat = readFileSync("src/map/render/flatRender.ts", "utf8");
const globe = readFileSync("src/map/render/globeRender.ts", "utf8");
const mapView = readFileSync("src/map/mapView.ts", "utf8");
ok(outline.includes("countryStrokePath") && outline.includes("strokePath: strokePathOf(strokeRings)"), "中国省界与国界保留独立描边几何");
ok(world.includes("landStrokeRings") && world.includes("midStrokePath") && world.includes("strokeRingBoxes"), "世界陆地、国界与一级区保留独立描边几何");
ok(mapView.includes("strokeRings: wd.landLodStrokeRings") && mapView.includes("strokeRings: wd.landStrokeRings"), "陆地 LOD 同步返回过滤后的描边环");
ok(flat.includes("ctx.stroke(frameStrokeLand)") && flat.includes("ctx.stroke(c.midStrokePath)"), "平面大陆与国界不使用完整填充路径描边");
ok(flat.includes('ctx.clip(o.countryStrokePath, "evenodd")') && globe.includes("for (const ring of o.countryStrokeRings)"), "中国市县界裁在过滤后的陆地上，小岛不会被深层界线重新画回");
ok(globe.includes("out[bi].push(...c.strokeRings)") && globe.includes("c.midStrokeRings"), "球面国界与一级区使用过滤后的环");

console.log(`第 103 组：小岛描边过滤（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
