// 第 104 组：标点交互/注记/图版状态一致性。
import { readFileSync } from "node:fs";

let pass = 0;
let fail = 0;
const ok = (condition: boolean, message: string) => {
  if (condition) pass++;
  else {
    fail++;
    console.log(`  ✗ ${message}`);
  }
};

const mapView = readFileSync("src/map/mapView.ts", "utf8");
const marks = readFileSync("src/map/render/marks.ts", "utf8");
const interaction = readFileSync("src/map/interaction.ts", "utf8");
const labels = readFileSync("src/map/render/placeLabels.ts", "utf8");

ok(mapView.includes("private actualMarkerTier") && mapView.includes("markerTierFor(this.effectiveTier(places)"), "视图提供单一实际聚合档");
ok(mapView.includes("const tier = this.actualMarkerTier(places)"), "绘制栈使用实际聚合档");
ok(mapView.includes("tier: this.actualMarkerTier(places)"), "名字计划使用实际聚合档");
ok(mapView.includes("effectiveTier: (places) => this.actualMarkerTier(places)"), "命中与框选使用实际聚合档");
ok(marks.includes("markerTierFor(p.effectiveTier(places), p.playing, p.year)"), "渲染层再次使用同一聚合公式");
ok(!marks.includes("tier === 0 || p.playing || p.year != null"), "渲染层不再保留第二套聚合判断");
ok(!marks.includes("p.markerInfo.drawn += members.length"), "spider 成员不再重复计数");

ok(interaction.includes("this.host.markerHitRadius(p)") && interaction.includes("this.host.markerInteractive(p)"), "散点命中使用真实点径与可见性");
ok(interaction.includes("this.host.effectiveTier(places) > 0"), "聚合态不按散点命中");
ok(mapView.includes("if (this.layerOf(it.place)?.locked || !this.markerInteractive(it.place)) continue;"), "spider 命中统一跳过锁定层与不可见点");
ok(mapView.includes("const lim = this.markerOuterRadius(it.place) + SPIDER.hitPad;"), "spider 命中使用真实标点外缘");

ok(labels.includes("c.markerFootprintOf(p) + LABEL.gap"), "名字避让接入真实标点外缘");
ok(mapView.includes("markerFootprintOf: (p) => this.markerFootprint(p)"), "视图向名字计划提供真实外缘");
ok(mapView.includes("this.draggingPlace?.id === id && this.dragCoord"), "拖拽时名字跟随临时坐标");
ok(mapView.includes("x: s.x + pose.dx, y: s.y + pose.lift"), "入场位移与抬升时名字跟随标点");

ok(mapView.includes("selectedId: this.stillExport ? null : this.selected?.id ?? null"), "图版不泄漏选中态");
ok(mapView.includes("spiderKey: this.stillExport ? null : this.spiderKey"), "图版不泄漏 spider 展开态");
ok(mapView.includes("draggingPlaceId: this.stillExport ? null : this.draggingPlace?.id ?? null"), "图版不泄漏拖动态");
ok(mapView.includes("actFxPoseFor: (place) => this.stillExport ? null : this.actFxPoseFor(place)"), "图版不泄漏入场姿势");
ok(mapView.includes("!this.stillExport || this.year == null || this.aliveAt(p, this.year)"), "图版名字只来自当年存世点");

console.log(`第 104 组：标点状态一致性（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
