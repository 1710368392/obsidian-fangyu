// 第 137 组：标点特效子层 A（2026-12-04）。
import { activeEffectOf, effectActiveAt, effectChannelOf, effectFieldLines, fxOfEffect, legacyEffectOf, parsePlaceEffects } from "../src/index/placeEffects";
import type { PlaceEffect } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}

const eff = (patch: Partial<PlaceEffect>): PlaceEffect => ({ id: "fx", start: null, end: null, ...patch });

// ① 解析中文键列表
{
  const list = parsePlaceEffects([
    { 标识: "e1", 原语: "pulse", 开: false, 起: "1900", 止: "1912", 时长: 600, 光环: 3 },
    { 原语: "motion", 位移: 4, 缩放: 1.2 },
  ])!;
  ok(list.length === 2 && list[0].id === "e1", "解析两条");
  ok(list[0].on === false && list[0].prim === "pulse", "开关与原语");
  ok(list[0].start === 1900 && list[0].end === 1912, "年份窗口");
  ok(list[0].dur === 600 && list[0].aura === 3, "参数");
  ok(list[1].id === "fx2", "缺标识按序号兜底");
  ok(list[1].lift === 4 && list[1].scale === 1.2, "motion 参数");
}

// ② 通道与生效窗口：同通道后写覆盖先写，不同通道并存
{
  const list = [
    eff({ id: "p1", prim: "appear", start: 1900, end: 1910 }),
    eff({ id: "s1", prim: "pulse", start: 1900, end: 1905 }),
    eff({ id: "p2", prim: "vanish", start: 1900, end: 1910 }),
    eff({ id: "m1", prim: "motion", lift: 3, start: null, end: null }),
  ];
  ok(effectChannelOf(list[0]) === "presence" && effectChannelOf(list[1]) === "emphasis" && effectChannelOf(list[3]) === "motion", "通道分类");
  ok(effectActiveAt(list[0], 1905) && !effectActiveAt(list[0], 1911), "时间窗");
  ok(!effectActiveAt(eff({ id: "x", on: false }), 1905), "关掉不生效");
  ok(activeEffectOf(list, "presence", 1905)?.id === "p2", "同通道后写覆盖");
  ok(activeEffectOf(list, "emphasis", 1905)?.id === "s1" && activeEffectOf(list, "motion", 1905)?.id === "m1", "不同通道并存");
}

// ③ 旧动效无损转一条全时段效果
{
  const legacy = legacyEffectOf({ prim: "flash", aura: 3.2, dur: 700 })!;
  ok(legacy.start === null && legacy.end === null && legacy.on === true, "全时段");
  ok(fxOfEffect(legacy)?.prim === "flash" && fxOfEffect(legacy)?.aura === 3.2, "参数不丢");
}

// ④ 写回 YAML 列表
{
  const lines = effectFieldLines([
    eff({ id: "e1", name: "脉冲", prim: "pulse", start: 1900, end: 1912, aura: 3 }),
    eff({ id: "e2", prim: "motion", lift: 4 }),
  ]);
  ok(lines[0] === "  - 标识: e1" && lines.includes("    名称: 脉冲"), "列表首行与名称");
  ok(lines.includes("    起: 1900") && lines.includes("    光环: 3"), "年份与参数");
  ok(effectFieldLines([]).length === 0, "空列表 = 删字段");
}

console.log(`\nrun137: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
