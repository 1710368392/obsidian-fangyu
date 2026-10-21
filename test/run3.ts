// 第三组单测：动画系统的时间域 / 映射表 / 轨道采样器（纯数学，不碰 DOM）
import { TimeMap } from "../src/anim/timeMap";
import { NEUTRAL, blend, compileTrack, presenceTrack, pulseTrack, sampleTrack } from "../src/anim/track";

let pass = 0;
let fail = 0;

function ok(cond: boolean, msg: string) {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.log(`  ✗ ${msg}`);
  }
}

function near(a: number, b: number, eps: number, msg: string) {
  ok(Math.abs(a - b) <= eps, `${msg}（得到 ${a}，期望 ${b}±${eps}）`);
}

// ---------- 1. 时间域：基础速度 ----------
{
  const m = new TimeMap(180, 300, { rate: 6 });
  near(m.duration, 20, 1e-6, "匀速 120 年 / 6 年每秒 = 20 秒");
  near(m.worldAt(0), 180, 1e-6, "起点");
  near(m.worldAt(20), 300, 1e-6, "终点");
  near(m.worldAt(10), 240, 1e-6, "中点");
  ok(m.worldAt(-5) === 180 && m.worldAt(999) === 300, "越界夹到端点");
}

// ---------- 2. 分段速度 ----------
{
  const m = new TimeMap(184, 280, {
    rate: 6,
    segments: [
      { from: 184, to: 189, rate: 12 },
      { from: 208, to: 209, rate: 2 },
    ],
  });
  // 184→189 用 12：5/12；189→208 用 6：19/6；208→209 用 2：1/2；209→280 用 6：71/6
  const want = 5 / 12 + 19 / 6 + 1 / 2 + 71 / 6;
  near(m.duration, want, 1e-9, "分段总时长");
  // 前 5/12 秒走完 5 年 → 平均 12 年/秒
  near(m.worldAt(5 / 12), 189, 1e-6, "分段边界命中");
  near(m.yearsForMs(1000, 200), 6, 1e-9, "1 秒在 200 年 = 6 年");
  near(m.yearsForMs(1000, 185), 12, 1e-9, "1 秒在 185 年 = 12 年");
}

// ---------- 3. 停顿 ----------
{
  const m = new TimeMap(184, 280, { rate: 6, holds: [{ year: 208, seconds: 2.5 }] });
  const p = m.playAt(208);
  near(m.worldAt(p), 208, 1e-6, "停顿起点仍是 208 年");
  near(m.worldAt(p + 1.25), 208, 1e-6, "停顿中途世界年不动");
  near(m.worldAt(p + 2.5), 208, 1e-6, "停顿结束仍在 208 年");
  ok(m.worldAt(p + 2.5 + 0.01) > 208, "停顿结束后继续前进");
  // 匀速段 24 年 / 6 = 4 秒，加上 2.5 秒停顿
  near(m.duration, (280 - 184) / 6 + 2.5, 1e-9, "总时长含停顿");
}

// ---------- 4. 往返一致 + 单调（这是「不闪不跳」的数学保证）----------
{
  const m = new TimeMap(184, 280, {
    rate: 6,
    segments: [{ from: 208, to: 209, rate: 2 }],
    holds: [{ year: 208, seconds: 2.5 }],
  });
  let worst = 0;
  for (let y = 184; y <= 280; y += 0.1) {
    const back = m.worldAt(m.playAt(y));
    worst = Math.max(worst, Math.abs(back - y));
  }
  ok(worst < 1e-6, `世界年→播放秒→世界年 往返误差 ${worst}`);

  let prev = -Infinity;
  let mono = true;
  for (let i = 0; i <= 2000; i++) {
    const w = m.worldAt((m.duration * i) / 2000);
    if (w < prev - 1e-9) mono = false;
    prev = w;
  }
  ok(mono, "worldAt 全程单调不回退");
}

// ---------- 5. 精度：0.1 年（约一个月）可精确寻址 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  near(m.worldAt(m.playAt(200.1)), 200.1, 1e-9, "200.1 年可精确命中");
  near(m.worldAt(m.playAt(208.7)), 208.7, 1e-9, "208.7 年可精确命中");
  ok(m.playAt(200.1) !== m.playAt(200.2), "相邻 0.1 年落在不同播放秒");
}

// ---------- 6. presence 轨道：出现 / 消失 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  const tr = presenceTrack("赤壁", m, 208, 220);
  const s = (y: number) => sampleTrack(tr, y).opacity;

  near(s(170), 0, 1e-6, "区间起点之前：不可见");
  near(s(207.999), 0, 1e-6, "出现前一刻：不可见");
  near(s(208), 0, 1e-6, "出现瞬间：从 0 起步");
  // 420ms × 6 年/秒 = 2.52 年
  near(s(208 + 2.52), 1, 1e-6, "出现结束：完全可见");
  near(s(214), 1, 1e-6, "存在期间：完全可见");
  near(s(220), 1, 1e-6, "消失开始：仍是 1");
  // 520ms × 6 年/秒 = 3.12 年
  near(s(220 + 3.12), 0, 1e-6, "消失结束：归零");
  near(s(280), s(220 + 3.12), 1e-6, "区间外取最近帧");

  // 单峰：先升后降，中间不抖
  let up = true;
  let bumps = 0;
  let prev = s(208);
  for (let y = 208; y <= 223; y += 0.05) {
    const v = s(y);
    if (up && v < prev - 1e-6) {
      up = false;
      bumps++;
    }
    prev = v;
  }
  ok(bumps === 1, `透明度曲线只有一个峰（实际 ${bumps} 次转向）`);
}

// ---------- 6b. 单年事件（存在: 208..208）：先立起来再淡出 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  // 420ms × 6 = 2.52 年出现；520ms × 6 = 3.12 年淡出
  const tr = presenceTrack("e", m, 208, 208, {
    vanish: { toScale: 0.82, saturate: 0.1, ghost: 0.16 },
  });
  const s = (y: number) => sampleTrack(tr, y).opacity;
  near(s(207.9), 0, 1e-6, "单年事件：出现前不可见");
  near(s(208), 0, 1e-6, "单年事件：出现瞬间从 0 起步");
  near(s(210.52), 1, 1e-6, "单年事件：出现结束完全可见");
  ok(s(211.5) > 0.5, `单年事件：完全可见期不会立刻塌下去（${s(211.5)}）`);
  near(s(213.64), 0.16, 1e-6, "单年事件：淡出结束停在灰影");
  ok(s(216) === 0.16, "单年事件：之后一直保持灰影");
  const mid = sampleTrack(tr, 209.2);
  ok(mid.aura > 1.5 && mid.auraAlpha > 0.2, `单年事件：出现期间有光环（${mid.aura}/${mid.auraAlpha}）`);
  ok(sampleTrack(tr, 214).auraAlpha <= 0.001, "单年事件：光环最终归零");
}

// ---------- 7. 没写年代 = 一直存在 ----------
{
  const m = new TimeMap(170, 300, { rate: 6 });
  const tr = presenceTrack("洛阳", m, null, null);
  near(sampleTrack(tr, 170).opacity, 1, 1e-6, "起点可见");
  near(sampleTrack(tr, 300).opacity, 1, 1e-6, "终点可见");
}

// ---------- 8. 属性继承：帧里没写的键不该被中间帧截断 ----------
{
  const ct = compileTrack({
    id: "t",
    kind: "presence",
    range: [0, 100],
    keys: [
      { t: 0, props: { opacity: 0 } },
      { t: 50, props: { aura: 2 } }, // 只写了光环
      { t: 100, props: { opacity: 1 } },
    ],
  });
  const mid = sampleTrack(ct, 50);
  near(mid.opacity, 0.5, 1e-6, "中间帧没写透明度 → 从前后最近的定义插值");
  near(mid.aura, 2, 1e-6, "光环在中间帧生效");
  // 只定义过一次的属性：首个定义之前也保持该值（「区间外取最近帧」）
  near(sampleTrack(ct, 0).aura, 2, 1e-6, "首个定义之前取最近帧的值");
  near(sampleTrack(ct, 100).aura, 2, 1e-6, "最后一个定义之后保持该值");
}

// ---------- 9. 越界安全与无 NaN ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  const tr = presenceTrack("五丈原", m, 234, null);
  for (const y of [-9999, 0, 184, 234, 280, 9999, NaN]) {
    const v = sampleTrack(tr, y);
    for (const k of Object.keys(NEUTRAL) as Array<keyof typeof NEUTRAL>) {
      ok(Number.isFinite(v[k]), `y=${y} 时 ${k} 必须是有限数`);
    }
  }
}

// ---------- 10. 光环脉冲 ----------
{
  const m = new TimeMap(184, 280, { rate: 6 });
  const tr = pulseTrack("e", m, 208, { times: 2, period: 600, aura: 2.6 });
  const a1 = sampleTrack(tr, 208 + 1.8).auraAlpha;
  const a2 = sampleTrack(tr, 208 + 5.4).auraAlpha;
  ok(a1 > 0.01, `第一次脉冲有光环（${a1}）`);
  ok(a2 > 0.01, `第二次脉冲有光环（${a2}）`);
  ok(sampleTrack(tr, 208 + 20).auraAlpha <= 0.01, "脉冲结束后光环归零");
}

// ---------- 11. 叠加：透明度相乘、光环取最强 ----------
{
  const out = blend(
    { ...NEUTRAL },
    { ...NEUTRAL, opacity: 0.5, aura: 3, auraAlpha: 0.2 },
    { ...NEUTRAL, opacity: 0.8, aura: 1.2, auraAlpha: 0.9 }
  );
  near(out.opacity, 0.4, 1e-9, "透明度相乘");
  ok(out.auraAlpha === 0.9 && out.aura === 1.2, "光环取最强的那一条，而不是相乘");
}

console.log(`  动画系统：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
