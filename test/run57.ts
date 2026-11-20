// 第 57 组：分镜板与谱面 / 演出册同一口径（有效区间）。
//
//  文字被片段覆盖时，分镜板卡片的时间文字、秒数、时间条几何都必须用有效区间；
//  未覆盖样本必须零变化（同一个 from/to，不带「覆」标记）。
import { effectiveRange } from "../src/show/effectiveRange";
import { spanGeometry, storyboardOrder, storyboardTexts } from "../src/show/storyboard";
import type { TextMaterial } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const text = (id: string, from: number, to: number): TextMaterial =>
  ({ id, text: id, from, to, space: "map", x: 0.5, y: 0.86 } as TextMaterial);

// ① 被覆盖（窄于原始范围）：显示区间 = 片段区间，并带「覆」
{
  const t = text("t1", 1200, 1250);
  const out = storyboardTexts([t], { "t:t1": { start: 1230, end: 1240 } });
  ok(out[0].from === 1230 && out[0].to === 1240, "分镜板改用片段 1230–1240", `${out[0].from}–${out[0].to}`);
  ok(out[0].overridden === true, "覆盖卡片带「覆」标记");
  const eff = effectiveRange({ start: 1200, end: 1250 }, { start: 1230, end: 1240 });
  ok(out[0].from === eff.start && out[0].to === eff.end, "与 effectiveRange（谱面 / 演出册口径）一致");

  const win = { start: 1200, end: 1250 };
  const rawGeo = spanGeometry(1200, 1250, win);
  const effGeo = spanGeometry(out[0].from, out[0].to, win);
  ok(effGeo.width < rawGeo.width, "时间条比原始窄", `${effGeo.width} < ${rawGeo.width}`);
  const cover = storyboardTexts([t], { "t:t1": { start: 1230, end: 1250 } })[0];
  const coverGeo = spanGeometry(cover.from, cover.to, win);
  ok(coverGeo.width < rawGeo.width && coverGeo.left > rawGeo.left, "1200–1250 被 1230–1250 覆盖后条带右移收窄", JSON.stringify(coverGeo));
}

// ② 未覆盖（range=null / 表里没有这个 key / 没有覆盖表）：零变化
{
  const t = text("t2", 1200, 1250);
  const a = storyboardTexts([t], {});
  const b = storyboardTexts([t], { "t:other": { start: 1230, end: 1240 } });
  const c = storyboardTexts([t]);
  for (const [name, out] of [["空覆盖表", a], ["表里没有这个 key", b], ["没有覆盖表", c]] as const) {
    ok(out[0].from === 1200 && out[0].to === 1250, `${name}：区间不变`);
    ok(out[0].overridden !== true, `${name}：没有「覆」标记`);
  }
}

// ③ 只覆盖一端：开始端采用片段，结束端沿用笔记（显示口径）
{
  const out = storyboardTexts([text("t3", 1200, 1250)], { "t:t3": { start: 1230, end: null } })[0];
  ok(out.from === 1230 && out.to === 1250, "只写 start：起点改、终点沿用笔记", `${out.from}–${out.to}`);
}

// ④ 排序仍稳定；覆盖不改卡片顺序
{
  const a = text("a", 1200, 1210);
  const b = text("b", 1210, 1220);
  const out = storyboardOrder(storyboardTexts([b, a], { "t:a": { start: 1205, end: 1215 } }));
  ok(out.map((x) => x.id).join(",") === "a,b", "覆盖后仍按有效开始年排序", out.map((x) => x.id).join(","));
}

console.log(fail ? `第 57 组：${pass} 项通过，${fail} 项失败` : `第 57 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
