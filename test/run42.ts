// 第 42 组：标记画法常量的收口。
//
// `markerSpec.ts` 把散在 marker.ts / marks.ts 里的字面量收成一处。收口本身是纯替换，
// 但**收口之后真正的风险是有人只改一处**：改了半径忘了尺寸闸、改了降级忘了直方图分桶，
// 于是同一个数在项目里又变成两个答案（这条是红线）。
//
// 所以这里钉三件事：
// ① 旧字面量不许在渲染代码里重新出现（防止绕开 spec 自己写一个）；
// ② spec 内部互相牵连的阈值必须仍然对齐；
// ③ 几个「改了会不会静默变样」的推导关系（权重 → 半径 → 图标闸）钉成断言。
import { readFileSync } from "node:fs";

import { ALPHA_BUCKETS, BUBBLE, MARKER, RIPPLE, markerGeometry, markerTierFor } from "../src/map/markerSpec";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

void main();

async function main() {
  // ---- ① 单一来源：旧字面量不许回流到渲染代码 ------------------------------
  const srcs: Array<[string, string]> = [
    ["src/map/marker.ts", readFileSync("src/map/marker.ts", "utf8")],
    ["src/map/render/marks.ts", readFileSync("src/map/render/marks.ts", "utf8")],
    // 注记侧以前自己抄了一份半径公式（clamp(4.4 + 2.2 × w, 4.4, 12)），
    // 现在统一走 markerSpec.markerRadius()，所以它也进扫描范围
    ["src/map/overlay.ts", readFileSync("src/map/overlay.ts", "utf8")],
  ];
  // 只挑那些「一眼就能认出是老魔数」的串：颜色带小数透明度、比例系数、阈值
  const banned = [
    "rgba(255,255,255,0.97)",
    "rgba(60,52,40,0.16)",
    "rgba(150,148,142,0.25)",
    "rgba(150,148,142,0.5)",
    "rgba(90,90,88,0.75)",
    "rgba(90,90,88,0.8)",
    "#185FA5",
    "1.42",
    "4.4",
    "2.2",
    "0.004",
    "0.02",
    "0.28",
    "0.55",
    "3.2",
    "0.92",
  ];
  for (const [file, text] of srcs) {
    // 注释里提一下来历是可以的：只看代码行
    const code = text
      .split("\n")
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join("\n");
    // overlay.ts 只扫半径相关 token：它自己那批 `dim <= 0.004` 是**底图注记**的
    // 淡出闸，与标点画法无关，不该被算成"回流的老魔数"
    const list = file === "src/map/overlay.ts" ? ["4.4", "2.2", "1.42"] : banned;
    for (const b of list) {
      ok(!code.includes(b), `${file} 不该再出现老字面量 ${b}`);
    }
    ok(/from "\.\.?\/markerSpec"/.test(text) || /from "\.\/markerSpec"/.test(text), `${file} 必须 import markerSpec`);
  }

  // ---- ② 阈值对齐：同一个数在两个地方必须是同一个数 ------------------------
  ok(MARKER.skipAlpha === ALPHA_BUCKETS[0], "跳过画的阈值必须是直方图第一桶的边界", `${MARKER.skipAlpha} vs ${ALPHA_BUCKETS[0]}`);
  ok(MARKER.degradeAlpha === ALPHA_BUCKETS[2], "低透明度降级必须是直方图的一桶边界", `${MARKER.degradeAlpha} vs ${ALPHA_BUCKETS[2]}`);
  for (let i = 1; i < ALPHA_BUCKETS.length; i++) {
    ok(ALPHA_BUCKETS[i] > ALPHA_BUCKETS[i - 1], `透明度分桶必须递增（第 ${i} 个）`, ALPHA_BUCKETS.join(", "));
  }
  ok(ALPHA_BUCKETS.length === 6 - 1, "直方图是 6 桶，边界给 5 个", String(ALPHA_BUCKETS.length));
  ok(BUBBLE.aliveMin > BUBBLE.skipAlpha, "气泡「算活的」门槛必须高于「整组跳过」门槛", `${BUBBLE.aliveMin} vs ${BUBBLE.skipAlpha}`);

  // ---- ③ 半径 / 图标闸 / 降级之间那条会静默变样的链 -------------------------
  ok(MARKER.radiusMin === MARKER.radiusBase, "权重 0 的基础半径就是下限", `${MARKER.radiusBase} vs ${MARKER.radiusMin}`);
  const rAt = (w: number) => clamp(MARKER.radiusBase + MARKER.radiusPerWeight * w, MARKER.radiusMin, MARKER.radiusMax);
  ok(rAt(3) <= MARKER.radiusMax, "最大权重不能顶破半径上限", String(rAt(3)));
  // 图标闸已放开：所有半径都能画图标；白盘有下限，保证剪影 ≥ iconMinGlyph
  const iconDiscR = (r: number) => Math.max(r * MARKER.discRatio, MARKER.iconMinGlyph / MARKER.glyphRatio);
  ok(iconDiscR(rAt(1)) * MARKER.glyphRatio >= MARKER.iconMinGlyph, "权重 1 的点也能画图标且剪影不小于下限", `r=${rAt(1)} glyph=${iconDiscR(rAt(1)) * MARKER.glyphRatio}`);
  ok(iconDiscR(rAt(1)) > rAt(1), "图标白盘仍比光点大", `${iconDiscR(rAt(1))} vs ${rAt(1)}`);
  ok(MARKER.discRatio > 1 && MARKER.glyphRatio > 1, "白盘比光点大、字形比白盘小但仍大于半径", `${MARKER.discRatio}/${MARKER.glyphRatio}`);
  ok(MARKER.degradeRatio < 1, "降级实心圆必须小于原半径", String(MARKER.degradeRatio));
  ok(MARKER.stateGrow > 0, "选中/拖拽必须真的变大", String(MARKER.stateGrow));

  // ---- ③.5 实际聚合档与标点几何：绘制/命中/注记共用 -----------------------
  ok(markerTierFor(2, false, null) === 2, "静止无年份过滤时保留聚合档");
  ok(markerTierFor(2, true, null) === 0, "播放中强制散点");
  ok(markerTierFor(2, false, 208) === 0, "年份过滤强制散点");
  ok(markerTierFor(0, false, null) === 0, "无聚合数据时仍为散点");
  const geom = markerGeometry(1, 20, 1, 3, 2, true);
  ok(geom.r === 25, "点级大小、选中与悬停增幅先相加再缩放", String(geom.r));
  ok(Math.abs(geom.discR - 35.5) < 1e-9 && geom.outerR === geom.discR, "图标外缘使用真实白盘半径");
  const plain = markerGeometry(1, 20, 0.8, 0, 0, false);
  ok(plain.r === 16 && plain.outerR === 16 && plain.discR === 0, "无图标时外缘就是球面缩放后的点径");

  // ---- ④ 涟漪：新鲜度插值必须打满，否则最外一圈永远达不到标称透明度 --------
  ok(Math.abs(RIPPLE.floorFresh + RIPPLE.freshGain - 1) < 1e-9, "老化的下限 + 新鲜增益必须凑满 1", `${RIPPLE.floorFresh}+${RIPPLE.freshGain}`);
  ok(RIPPLE.ageYears > (RIPPLE.rings - 1) * RIPPLE.spacingYears, "存活年限内至少要能看见 2 圈", `${RIPPLE.ageYears} vs ${(RIPPLE.rings - 1) * RIPPLE.spacingYears}`);
  ok(RIPPLE.spanYears > RIPPLE.spacingYears, "一圈的展开跨度必须大于圈间隔", `${RIPPLE.spanYears} vs ${RIPPLE.spacingYears}`);
  // 已知不一致（等拍板）：涟漪基准半径不吃权重，标记半径吃。
  // 这里钉住「现状」而不是把它藏起来——真去统一时这条会红，改的人就知道要一起动。
  ok(RIPPLE.baseFallback > MARKER.radiusMin, "涟漪不吃权重时用的兜底半径应大于标记基础半径", `${RIPPLE.baseFallback} vs ${MARKER.radiusBase}`);

  // ---- ⑤ 气泡几何 ------------------------------------------------------------
  ok(BUBBLE.radiusMin < BUBBLE.radiusMax, "气泡半径区间要正着写", `${BUBBLE.radiusMin}-${BUBBLE.radiusMax}`);
  ok(BUBBLE.countFontMax / BUBBLE.countFontRatio > BUBBLE.radiusMin, "字号封顶时对应的半径必须还在区间内");

  console.log(`标记画法常量：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
