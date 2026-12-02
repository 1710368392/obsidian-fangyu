// 第 118 组：片段级关键帧（v1 at 0..1 ↔ 世界年）与采样。
import { fromClipKeys, hasClipProp, sampleClipKeys, toClipKeys, type ClipKey } from "../src/show/clipKeys";

let pass = 0;
let fail = 0;
function ok(cond: unknown, msg: string, detail?: string) {
  if (cond) pass++;
  else { fail++; console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`); }
}
function eq(a: unknown, b: unknown, msg: string) {
  ok(JSON.stringify(a) === JSON.stringify(b), msg, `${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
}

// ① 世界年 → at（片段 200..210）
{
  const keys: ClipKey[] = [
    { t: 200, ease: "linear", props: { opacity: 0, width: 2 } },
    { t: 205, ease: "inOut", props: { opacity: 0.5, width: 4 } },
    { t: 210, props: { opacity: 1, width: 2 } },
  ];
  const v1 = fromClipKeys(keys, 200, 210);
  eq(v1.map((f) => f.at), [0, 0.5, 1], "at 归一化");
  eq(v1.map((f) => (f as { opacity?: number }).opacity), [0, 0.5, 1], "核心属性走固定字段");
  eq(v1.map((f) => f.extensions), [{ width: 2 }, { width: 4 }, { width: 2 }], "其余属性进 extensions");
  eq(v1.map((f) => f.easing), ["linear", "inOut", undefined], "缓动字段");
}

// ② at → 世界年，往返不丢值
{
  const v1 = fromClipKeys([
    { t: 200, props: { opacity: 0, scale: 1 } },
    { t: 205, ease: "outCubic", props: { opacity: 0.8, x: 0.3 } },
  ], 200, 210);
  const back = toClipKeys(v1, 200, 210);
  eq(back.map((k) => k.t), [200, 205], "年份往返");
  eq(back[1].props, { opacity: 0.8, x: 0.3 }, "属性往返");
  ok(back[1].ease === "outCubic", "缓动往返");
}

// ③ 采样：边界夹住、区间内插值、无帧返回 null
{
  const keys: ClipKey[] = [
    { t: 200, ease: "linear", props: { opacity: 0 } },
    { t: 210, props: { opacity: 1 } },
  ];
  ok(sampleClipKeys(keys, 195, "opacity") === 0, "起点前夹住");
  ok(sampleClipKeys(keys, 215, "opacity") === 1, "终点后夹住");
  ok(sampleClipKeys(keys, 205, "opacity") === 0.5, "线性中点");
  ok(sampleClipKeys(keys, 205, "scale") === null, "没有的属性返回 null");
  ok(hasClipProp(keys, "opacity") && !hasClipProp(keys, "scale"), "属性存在性");
}

// ④ 路线曲度 / 文字位移走 extensions 也能往返
{
  const v1 = fromClipKeys([{ t: 204, props: { curve: 0.6, x: -0.2, y: 0.15 } }], 200, 210);
  eq(v1[0].at, 0.4, "at 归一化");
  eq(v1[0].extensions, { curve: 0.6 }, "非核心属性进 extensions");
  ok((v1[0] as { x?: number }).x === -0.2 && (v1[0] as { y?: number }).y === 0.15, "x/y 走 v1 固定字段");
  const backProps = toClipKeys(v1, 200, 210)[0].props;
  ok(backProps.curve === 0.6 && backProps.x === -0.2 && backProps.y === 0.15, "扩展与核心属性读回");
}

// ⑤ 非线性缓动改变中点值
{
  // 入帧缓动取自区间的后一帧（与 sampleProp 一致）
  const keys: ClipKey[] = [
    { t: 200, props: { opacity: 0 } },
    { t: 210, ease: "outCubic", props: { opacity: 1 } },
  ];
  const v = sampleClipKeys(keys, 205, "opacity");
  ok(v != null && v > 0.5, "出立方中点高于线性", String(v));
}

console.log(fail ? `第 118 组：${pass} 项通过，${fail} 项失败` : `第 118 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
