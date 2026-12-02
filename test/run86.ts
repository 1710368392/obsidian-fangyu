// 第 86 组：缩放自动边界档、地名交接与地形三档舒适度。
import { readFileSync } from "node:fs";
import {
  TIER_CONTINENT_TO_COUNTRY,
  TIER_COUNTRY_ENTER,
  TIER_ADMIN1_TO_ADMIN2,
  TIER_ADMIN2_TO_ADMIN3,
  TIER_COUNTRY_TO_ADMIN1,
  BOUNDARY_PREFETCH_ZOOM,
  boundaryLevelsAt,
  boundaryTierAt,
  labelLevelAt,
  terrainComfortFactor,
} from "../src/map/lod";
import { FOREIGN_ADMIN2_MAX_COUNTRIES, FOREIGN_ADMIN2_MAX_UNITS, FOREIGN_ADMIN2_MIN_COUNTRY_PX, foreignAdmin2VisibleAt } from "../src/map/worldAdmin2";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const off = boundaryLevelsAt(7.2, false);
ok(Object.values(off).every((v) => v === 0), "边界总开关关闭时各级均为 0");
ok(boundaryTierAt(2.7, true) === "待显示" && boundaryTierAt(3.0, true) === "大陆", "状态栏大陆档从 z3.0 开始");
ok(boundaryTierAt(4.2, true) === "国" && boundaryTierAt(5.1, true) === "国", "状态栏国界档覆盖 z4.2–5.6");
ok(boundaryTierAt(5.6, true) === "州省" && boundaryTierAt(7.8, true) === "市" && boundaryTierAt(9.6, true) === "县", "状态栏州/市/县档按目标节点切换");
ok(boundaryTierAt(10, false) === "关", "状态栏关闭档不显示层级");

ok(boundaryLevelsAt(2.7, true).continent === 0 && boundaryLevelsAt(3.3, true).continent === 1, "大陆描边在 z3.0 交接");
ok(boundaryLevelsAt(4.2, true).continent === 1 && boundaryLevelsAt(4.5, true).continent > 0.4 && boundaryLevelsAt(4.5, true).continent < 0.6 && boundaryLevelsAt(4.8, true).continent === 0, "大陆描边在 z4.2–4.8 淡出");
ok(boundaryLevelsAt(3.7, true).country === 0 && boundaryLevelsAt(4.3, true).country > 0.6, "国界在 z4.2 接管");
ok(boundaryLevelsAt(5.1, true).admin1 === 0 && boundaryLevelsAt(5.7, true).admin1 > 0.4, "州/省界在 z5.6 接管");

const far = boundaryLevelsAt(4.6, true);
ok(far.country === 0.70 && far.continent > 0 && far.continent < 1 && far.admin1 === 0 && far.admin2 === 0 && far.admin3 === 0, "国档国界满显，大陆岸线正在淡出");

const middle = boundaryLevelsAt(6.5, true);
ok(middle.admin1 > 0.45 && middle.admin2 === 0 && middle.admin3 === 0, "中档省界主导且无市县界");
ok(middle.country === far.country, "国界保持同色参照，不随深入降浓");

const city = boundaryLevelsAt(8.4, true);
ok(city.admin2 > 0.23 && city.admin1 < middle.admin1 && city.admin3 === 0, "市档市界升为主角，省界退后");

const county = boundaryLevelsAt(10.0, true);
ok(county.admin3 === 0.18 && county.admin2 === 0 && county.admin1 === 0 && county.continent === 0, "县档县界接管，省/市/大陆界完全退场");
ok(city.admin1 === 0 && city.admin2 > 0.23, "市档省界完全退场，市界接管");
ok(Math.abs(boundaryLevelsAt(7.7, true).admin1 - boundaryLevelsAt(7.7, true).admin2) < 0.13, "省/市界在交接带交叉淡化");
ok(Math.abs(boundaryLevelsAt(9.5, true).admin2 - boundaryLevelsAt(9.5, true).admin3) < 0.13, "市/县界在交接带交叉淡化");

ok(labelLevelAt(4.6) === "country", "z4.6 地名为国名");
ok(labelLevelAt(5.5) === "country" && labelLevelAt(5.6) === "admin1", "地名在 z5.6 才切到州/省，避免 z5.5 密集省名");
ok(labelLevelAt(6.5) === "admin1", "z6.5 地名为省名");
ok(labelLevelAt(8.4) === "admin2", "z8.4 地名为市名");
ok(labelLevelAt(10.0) === "admin3", "z10 地名为区县名");
ok(TIER_CONTINENT_TO_COUNTRY === 3.0 && TIER_COUNTRY_ENTER === 4.2 && TIER_COUNTRY_TO_ADMIN1 === 5.6 && TIER_ADMIN1_TO_ADMIN2 === 7.8 && TIER_ADMIN2_TO_ADMIN3 === 9.6, "自动边界节点为 3.0/4.2/5.6/7.8/9.6");
ok(BOUNDARY_PREFETCH_ZOOM.admin1 < TIER_COUNTRY_TO_ADMIN1 && BOUNDARY_PREFETCH_ZOOM.admin2 < TIER_ADMIN1_TO_ADMIN2 && BOUNDARY_PREFETCH_ZOOM.admin3 < TIER_ADMIN2_TO_ADMIN3, "边界数据均提前于显示档预取");
ok(BOUNDARY_PREFETCH_ZOOM.world10 < TIER_COUNTRY_ENTER && BOUNDARY_PREFETCH_ZOOM.world110 < TIER_CONTINENT_TO_COUNTRY, "世界轮廓提前于大陆/国界档预取");

ok(terrainComfortFactor(4.6) === 1, "远档地形系数 1.00");
ok(Math.abs(terrainComfortFactor(6.5) - 0.85) < 1e-9, "中档地形系数 0.85");
ok(Math.abs(terrainComfortFactor(8.4) - 0.72) < 1e-9, "市档地形系数 0.72");
ok(Math.abs(terrainComfortFactor(10.0) - 0.62) < 1e-9, "县档地形系数 0.62");
let last = terrainComfortFactor(1);
let monotonic = true;
for (let z = 1; z <= 14; z += 0.1) {
  const value = terrainComfortFactor(z);
  if (value > last + 1e-9) monotonic = false;
  last = value;
}
ok(monotonic, "地形舒适度系数随缩放单调不增");

ok(FOREIGN_ADMIN2_MIN_COUNTRY_PX === 150 && FOREIGN_ADMIN2_MAX_COUNTRIES === 2, "外国市界只加载屏内少数宽国");
ok(foreignAdmin2VisibleAt(2, 3233, 8.4), "美国 ADM2 在市档可见");
ok(!foreignAdmin2VisibleAt(2, FOREIGN_ADMIN2_MAX_UNITS + 1, 8.4), "过密外国包回退一级界");
ok(!foreignAdmin2VisibleAt(3, 320, 7.2) && foreignAdmin2VisibleAt(3, 320, 7.6), "ADM3 包从 z7.6 才显示");

const globeRender = readFileSync("src/map/render/globeRender.ts", "utf8");
const flatRender = readFileSync("src/map/render/flatRender.ts", "utf8");
const world110 = JSON.parse(readFileSync("data/world-outline.json", "utf8"));
const world10 = JSON.parse(readFileSync("data/world-outline-10m.json", "utf8"));
const worldBuilder = readFileSync("tools/build-world.mjs", "utf8");
const statusBar = readFileSync("src/ui/statusBar.ts", "utf8");
const inset = readFileSync("src/map/inset.ts", "utf8");
const worldOutline = readFileSync("src/map/worldOutline.ts", "utf8");
const globe = readFileSync("src/map/globe.ts", "utf8");
ok(!globeRender.includes("COAST_CN") && !flatRender.includes("COAST_CN"), "聚焦外国边界不再走旧蓝色通道");
ok(inset.includes("admin1Border(0.75)") && inset.includes("BORDER_CORE_WIDTH / s"), "南海小图边界使用青绿与统一线宽基准");
ok(globeRender.includes("Math.max(1, Math.round(fade * 5))"), "球缘部分可见国家不再被整国丢弃");
ok(worldOutline.includes("convert = true") && /midRings,\s+false/.test(worldOutline), "LOD 环不会二次转换 GCJ-02");
ok(globe.includes("horizonIntersection") && !globe.includes("屏幕坐标线性插值"), "透视地平线按真实球面交点投影");
ok(statusBar.includes('text: "边界"') && statusBar.includes("当前档位：${m.levelText}"), "状态栏边界按钮改亮灭语义，title 保留当前自动边界档");
ok(world110.countries.some((c: { n: string }) => c.n === "China"), "110m 世界国界包含中国，低缩放不漏国界");
ok(world10.countries.some((c: { n: string }) => c.n === "China"), "10m 世界国界包含中国");
ok(!worldBuilder.includes("skip.has(name)"), "世界国界构建脚本不再剔除中国");
ok(!globeRender.includes("skipChina") && !flatRender.includes('c.name === "China" && p.outline'), "中国国界不再从通用边界层跳过");
ok(!globeRender.includes("if (lv.country || lv.admin1)"), "球面不再额外叠绘中国国界");
const globeFocus = globeRender.slice(globeRender.indexOf("if (fa)"), globeRender.indexOf("// 聚焦到外国"));
const flatFocus = flatRender.slice(flatRender.indexOf("if (fa)"), flatRender.indexOf('if (fc && fc !== "中国")'));
ok(globeFocus.includes("const outlineAlpha = Math.max(lv.country / 0.70, lv.admin1 / 0.46)") && globeFocus.includes("borderLevelAlpha(outlineAlpha, 1)"), "球面聚焦省遵守边界总开关");
ok(flatFocus.includes("const outlineAlpha = Math.max(lv.country / 0.70, lv.admin1 / 0.46)") && flatFocus.includes("borderLevelAlpha(outlineAlpha, 1)"), "平面聚焦省遵守边界总开关");
ok(globeFocus.includes("p.admin2.rings") && globeFocus.includes("block.rings"), "球面聚焦省按自动档补市县界");
ok(flatRender.includes('if (fc === "中国" && lv.country > 0.004)') && flatRender.includes("ctx.stroke(o.countryStrokePath)"), "平面聚焦中国补通用国界");
ok(globeRender.includes("if (lv.admin2 > 0.004 && !fc && !p.rotating && p.foreignAdmin2BudgetOk)"), "球面拖动时暂停外国市界");
const terrainAt = globeRender.indexOf("if (p.terrain && !fc && !fa)");
const worldBoundaryAt = globeRender.indexOf("// 世界边界描边必须在地形之后");
const historyAt = globeRender.indexOf("// 历史政区：压在地形之上");
ok(terrainAt >= 0 && worldBoundaryAt > terrainAt, "球面世界边界描边位于地形之后");
ok(globeRender.indexOf("if (lv.continent && coastRings.length)") > terrainAt, "大陆海岸线不会被地形覆盖");
ok(globeRender.indexOf("wd.countries.filter") > terrainAt, "通用国界不会被地形覆盖");
ok(worldBoundaryAt >= 0 && historyAt > worldBoundaryAt && !globeRender.slice(worldBoundaryAt, historyAt).includes("ctx.fill"), "地形后的世界边界只描边、不覆盖地形");
const worldBoundarySlice = globeRender.slice(worldBoundaryAt, historyAt);
ok(!worldBoundarySlice.includes("HALO") && !worldBoundarySlice.includes("COAST_WORLD"), "世界边界不再叠加白色衬边或旧蓝色海岸");
ok(globeRender.includes("borderLevelAlpha(lv.continent, 1)") && flatRender.includes("borderLevelAlpha(lv0.continent, 1)"), "大陆描边统一使用青绿边界色");
ok(!/admin1Border\(lv/.test(globeRender) && !/admin1Border\(lv/.test(flatRender), "各级边界不再直接使用不同等级透明度");

console.log(`\n自动边界档：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
