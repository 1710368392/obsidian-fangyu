// 第 57 组：文字的「有效区间」与谱面 / 演出册同一口径。
//
//  文字被片段覆盖时，演出册的跨度、秒数与谱面条都必须用有效区间；
//  未覆盖样本必须零变化（同一个 from/to，不带「覆」标记）。
//  原先还断言故事板卡片的时间条几何；故事板撤掉后只保留区间口径本身。
import { effectiveRange } from "../src/show/effectiveRange";
import { effectiveTexts } from "../src/show/textSpans";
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
  const out = effectiveTexts([t], { "t:t1": { start: 1230, end: 1240 } });
  ok(out[0].from === 1230 && out[0].to === 1240, "改用片段 1230–1240", `${out[0].from}–${out[0].to}`);
  ok(out[0].overridden === true, "覆盖条目带「覆」标记");
  const eff = effectiveRange({ start: 1200, end: 1250 }, { start: 1230, end: 1240 });
  ok(out[0].from === eff.start && out[0].to === eff.end, "与 effectiveRange（谱面 / 演出册口径）一致");

  const cover = effectiveTexts([t], { "t:t1": { start: 1230, end: 1250 } })[0];
  ok(cover.to - cover.from < 1250 - 1200 && cover.from > 1200, "1200–1250 被 1230–1250 覆盖后区间右移收窄", `${cover.from}–${cover.to}`);
}

// ② 未覆盖（range=null / 表里没有这个 key / 没有覆盖表）：零变化
{
  const t = text("t2", 1200, 1250);
  const a = effectiveTexts([t], {});
  const b = effectiveTexts([t], { "t:other": { start: 1230, end: 1240 } });
  const c = effectiveTexts([t]);
  for (const [name, out] of [["空覆盖表", a], ["表里没有这个 key", b], ["没有覆盖表", c]] as const) {
    ok(out[0].from === 1200 && out[0].to === 1250, `${name}：区间不变`);
    ok(out[0].overridden !== true, `${name}：没有「覆」标记`);
  }
}

// ③ 只覆盖一端：开始端采用片段，结束端沿用笔记（显示口径）
{
  const out = effectiveTexts([text("t3", 1200, 1250)], { "t:t3": { start: 1230, end: null } })[0];
  ok(out.from === 1230 && out.to === 1250, "只写 start：起点改、终点沿用笔记", `${out.from}–${out.to}`);
}

console.log(fail ? `第 57 组：${pass} 项通过，${fail} 项失败` : `第 57 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
