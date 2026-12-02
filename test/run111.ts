// 第 111 组：II-4 外观随包走 + 图标推导表可读。
// 口径：preset < 图层 < 点；已有图层不被包内外观覆盖，不重拍旧决策。
import { readFileSync } from "node:fs";
import { iconRulesAll, iconForLayer } from "../src/map/icons";
import { applyLookPreset, buildLookPreset, parseLookPreset, type LookPreset } from "../src/store/lookPreset";
import type { DockLayer } from "../src/settings";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

const layer = (name: string, color: string, order: number): DockLayer => ({
  id: name, name, order, filter: {}, style: { color }, icon: "flag", alpha: 1, hidden: false, locked: false,
  members: [`${name}.md`],
});

{
  const layers = [layer("都邑", "#8c6d4f", 2), layer("战役", "#a33", 1)];
  const exported = buildLookPreset(layers, new Date("2026-01-01T00:00:00Z"));
  ok(exported.format === "fangyu-look/1" && exported.layers.length === 2, "从图层导出外观");
  ok(exported.layers[0].name === "都邑" && exported.layers[0].style?.color === "#8c6d4f", "层名与颜色进包");
  const parsed = parseLookPreset(JSON.stringify(exported));
  ok(parsed.preset?.layers.length === 2 && !parsed.error, "包内外观过消毒器");

  const merged = applyLookPreset(layers, {
    format: "fangyu-look/1", schema: 1,
    layers: [{ name: "都邑", style: { color: "#123456", shape: "diamond" }, icon: "buildings", alpha: 0.7 }],
  });
  const got = merged.layers.find((l) => l.name === "都邑")!;
  ok(got.style?.color === "#123456" && got.style?.shape === "diamond", "外观按层名覆盖");
  ok(got.icon === "buildings" && got.alpha === 0.7, "图标与透明度一并套用");
  ok(got.members?.[0] === "都邑.md" && got.filter && got.hidden === false, "成员/过滤/显隐一个不动");
  ok(merged.layers.find((l) => l.name === "战役")?.style?.color === "#a33", "没命中的层原样保留");
}

{
  const rules = iconRulesAll();
  ok(rules.length >= 20 && rules.every((r) => r.pattern && r.label), "推导规则可读地列出来");
  ok(rules.some((r) => r.icon === "sword") && rules.some((r) => r.icon === "buildings"), "关键规则都在");
  ok(iconForLayer("战役").length > 0, "规则表仍供实际推导使用");
}

{
  const pack = readFileSync("src/pack/pack.ts", "utf8");
  const main = readFileSync("src/main.ts", "utf8");
  const preset = readFileSync("src/pack/preset.ts", "utf8");
  const settings = readFileSync("src/settings.ts", "utf8");
  ok(pack.includes("look?: LookPreset") && pack.includes("look: opts.look"), "导出包写入可选外观字段");
  ok(main.includes("look: buildLookPreset(this.settings.layers)"), "打包时带上当前外观");
  ok(preset.includes("parseLookPreset(JSON.stringify(manifest.look))"), "读包时过同一个消毒器");
  ok(preset.includes("if (exist) {") && preset.indexOf("if (exist) {") < preset.indexOf("const lookLayer"), "已有图层先返回，包外观碰不到它");
  ok(settings.includes("iconRulesAll()"), "设置页展示推导表");
}

console.log(`第 111 组：外观随包与图标规则（${pass} 项通过，${fail} 项失败）`);
if (fail) process.exit(1);
