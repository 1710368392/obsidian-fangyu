// 第 110 组：II-3 聚合早晚可调 + 悬停卡按年补名字/图层/出处。
import { readFileSync } from "node:fs";
import { tierForZoom, tierForZoomBiased } from "../src/map/render/tiles";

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
  ok(tierForZoomBiased(5, 0) === tierForZoom(5), "偏移 0 与原来完全一致");
  ok(tierForZoom(5) === 2 && tierForZoomBiased(5, 2) === 1, "正偏移更早抱团：5 级从 tier2 退到 tier1");
  ok(tierForZoomBiased(3, -2) === 2, "负偏移更晚散开：3 级提到 tier2");
  ok(tierForZoomBiased(12, 2) === 0 && tierForZoomBiased(0, -2) === 1, "两端不越界，仍落回合法档位");
}

{
  const interaction = readFileSync("src/map/interaction.ts", "utf8");
  const settings = readFileSync("src/settings.ts", "utf8");
  const mapView = readFileSync("src/map/mapView.ts", "utf8");
  const styles = readFileSync("styles.css", "utf8");
  ok(settings.includes("markerTierBias: number") && settings.includes("markerTierBias: 0"), "设置项有类型与默认值");
  ok(settings.includes("聚合早晚"), "设置页给出可调入口");
  ok(mapView.includes("tierForZoomBiased(this.zoom, this.plugin.settings.markerTierBias ?? 0)"), "标点分档吃用户设置");
  ok(mapView.includes("renderTiles") && !mapView.includes("tierForZoomBiased(this.zoom)"), "底图瓦片仍用原分档，没被带偏");
  ok(interaction.includes("textAtYear(p.nameChronicle, year, p.label || p.title)"), "悬停卡标题按年份取名字");
  ok(interaction.includes("sourceAt(p, year)"), "悬停卡出处按年份取");
  ok(interaction.includes('cls: "fy-mcard-layer"'), "悬停卡补图层");
  ok(interaction.includes("this.mcardYear !== year"), "年份变化时卡片重画");
  ok(styles.includes(".fy-mcard-src"), "出处行有样式");
}

console.log(`第 110 组：聚合偏移与悬停卡（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
