/** 故事板纯函数：排序 / 换位 / 时间条几何 / 素材交集。 */
import {
  overlappingCameras,
  overlapsRange,
  spanGeometry,
  storyboardOrder,
  swapTextSpans,
} from "../src/show/storyboard";
import type { CameraClip, TextMaterial } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: unknown, label: string) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${label}`);
  } else {
    fail++;
    console.error(`  ✗ ${label}`);
  }
}
function eq(a: unknown, b: unknown, label: string) {
  ok(JSON.stringify(a) === JSON.stringify(b), `${label}（${JSON.stringify(a)} = ${JSON.stringify(b)}）`);
}

function text(id: string, from: number, to: number, body = id): TextMaterial {
  return { id, text: body, from, to, space: "screen", x: 0.5, y: 0.8, size: 1, align: "center" };
}
function cam(id: string, from: number, to: number): CameraClip {
  return { id, from, to, start: { lat: 0, lng: 0, zoom: 1 }, end: { lat: 0, lng: 0, zoom: 1 } };
}

console.log("故事板 · 排序");
const raw = [text("c", 4, 6), text("a", 0, 2), text("b", 2, 4), text("d", 0, 1)];
const ordered = storyboardOrder(raw);
eq(ordered.map((t) => t.id), ["d", "a", "b", "c"], "按开始年排序，同时长的短卡在前");
eq(raw.map((t) => t.id), ["c", "a", "b", "d"], "输入数组不被排序修改");

console.log("故事板 · 换位");
const before = [text("a", 0, 2), text("b", 2, 4), text("c", 4, 6)];
const swapped = swapTextSpans(before, "a", "c");
eq(swapped?.map((t) => [t.id, t.from, t.to]), [["a", 4, 6], ["b", 2, 4], ["c", 0, 2]], "两张卡互换区间，其他卡不动");
ok(swapTextSpans(before, "a", "a") === null, "同一张卡不换");
ok(swapTextSpans(before, "a", "zz") === null, "找不到的卡不换");
ok(swapTextSpans([text("a", 1, 2), text("b", 1, 2)], "a", "b") === null, "区间完全相同不写盘");

console.log("故事板 · 时间条几何");
eq(spanGeometry(0, 5, { start: 0, end: 10 }), { left: 0, width: 50 }, "区间起点 0、占一半");
eq(spanGeometry(20, 30, { start: 0, end: 10 }), { left: 100, width: 0.6 }, "完全在场后仍留最小宽");
eq(spanGeometry(-5, 5, { start: 0, end: 10 }), { left: 0, width: 50 }, "场前部分夹到 0");
eq(spanGeometry(2, 8, { start: 2, end: 8 }), { left: 0, width: 100 }, "窗口即卡区间");

console.log("故事板 · 素材交集");
ok(overlapsRange(1, 2, 2, 4), "端点相接算露面");
ok(!overlapsRange(null, null, 0, 10), "没有开始年的素材不挂");
ok(overlapsRange(3, null, 0, 4), "只有开始年的点按单点算");
ok(!overlapsRange(5, 6, 0, 4), "完全在卡后不挂");
const cams = [cam("c1", 0, 1), cam("c2", 1, 3), cam("c3", 3, 5)];
eq(overlappingCameras(cams, 1, 3).map((c) => c.id), ["c2"], "首尾相接的运镜不算相交");

console.log(`\n${fail ? "失败" : "通过"}：${pass} 项`);
if (fail) process.exit(1);
