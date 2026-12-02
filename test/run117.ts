// 第 117 组：关键帧批量编辑纯函数——步进 / 复制粘贴 / 清空 / 平移 / 等距 / 旁帧。
import {
  clearPropKeys,
  extractPropKeys,
  mergePropKeys,
  otherKeyYears,
  shiftPropKeys,
  spreadPropKeys,
  stepKeyYear,
} from "../src/show/keyframes";
import type { PlaceKeyframe } from "../src/core/scene/types";

let pass = 0;
let fail = 0;
function ok(cond: unknown, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
function eq(a: unknown, b: unknown, msg: string) {
  ok(JSON.stringify(a) === JSON.stringify(b), msg, `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
}

const k = (t: number, props: Record<string, number>, ease = "inOut"): PlaceKeyframe =>
  ({ t, ease, props: props as PlaceKeyframe["props"] } as PlaceKeyframe);
const years = (keys: PlaceKeyframe[]) => keys.map((x) => x.t);

// ① 步进：不循环，到头返回 null
{
  const keys = [k(10, { opacity: 0.2 }), k(20, { opacity: 0.8 }), k(30, { opacity: 1 })];
  ok(stepKeyYear(keys, "opacity", 15, 1) === 20, "下一帧");
  ok(stepKeyYear(keys, "opacity", 15, -1) === 10, "上一帧");
  ok(stepKeyYear(keys, "opacity", 35, 1) === null, "尾部无下一帧返回 null");
  ok(stepKeyYear(keys, "opacity", 5, -1) === null, "头部无上一帧返回 null");
  ok(stepKeyYear(keys, "scale", 15, 1) === null, "该属性无帧返回 null");
}

// ② 复制：只带走当前属性
{
  const keys = [k(10, { opacity: 0.2, scale: 1.1 }), k(20, { opacity: 0.9, scale: 1.3 })];
  eq(extractPropKeys(keys, "opacity"), [k(10, { opacity: 0.2 }), k(20, { opacity: 0.9 })], "复制只含当前属性");
}

// ③ 粘贴：同年合并进同一帧，其余属性不动
{
  const base = [k(10, { opacity: 0.2, scale: 1.1 }), k(20, { scale: 1.3 })];
  const clip = extractPropKeys([k(10, { opacity: 0.8 }), k(30, { opacity: 0.4 })], "opacity");
  const out = mergePropKeys(base, clip, "opacity");
  eq(years(out), [10, 20, 30], "同年不新建重复帧");
  eq((out[0].props as Record<string, number>).opacity, 0.8, "同年覆盖本属性");
  eq((out[0].props as Record<string, number>).scale, 1.1, "同年保留别的属性");
  eq(out[1].props, { scale: 1.3 }, "目标没有的属性帧原样保留");
  eq(out[2].props, { opacity: 0.4 }, "新年份按剪贴板建帧");
}

// ④ 清空：只删当前属性，帧里还有别的属性就留着
{
  const out = clearPropKeys([k(10, { opacity: 0.2, scale: 1.1 }), k(20, { opacity: 0.9 })], "opacity");
  eq(out, [k(10, { scale: 1.1 })], "空帧被丢弃");
}

// ⑤ 平移：同帧多属性时拆开，别的属性留在原地
{
  const out = shiftPropKeys([k(10, { opacity: 0.2, scale: 1.1 }), k(20, { opacity: 0.9 })], "opacity", 5);
  eq(years(out), [10, 15, 25], "只有透明度帧移动");
  eq(out[0].props, { scale: 1.1 }, "缩放留在原年份");
}

// ⑥ 等距：首尾不动，中间重排，值不变
{
  const out = spreadPropKeys([k(10, { opacity: 0 }), k(12, { opacity: 0.5 }), k(30, { opacity: 1 })], "opacity");
  eq(years(out), [10, 20, 30], "三帧等距");
  eq(out.map((x) => (x.props as Record<string, number>).opacity), [0, 0.5, 1], "值不变");
  const two = spreadPropKeys([k(10, { opacity: 0 }), k(20, { opacity: 1 })], "opacity");
  eq(years(two), [10, 20], "两帧不重排");
}

// ⑦ 旁帧：曲线背景淡显用
{
  const out = otherKeyYears([k(10, { opacity: 0.2, scale: 1.1 }), k(20, { opacity: 0.9 })], "opacity");
  eq(out, [{ t: 10, props: ["scale"] }], "只报其他属性");
}

console.log(fail ? `第 117 组：${pass} 项通过，${fail} 项失败` : `第 117 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
