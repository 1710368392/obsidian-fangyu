// 分镜演出层（anim/enter.ts）：四词表入场 + 出场姿势 + 窗口判断（批次③/④）
import {
  ENTER_DUR,
  ENTER_STAGGER,
  EXIT_DUR,
  EXIT_TOTAL,
  enterPose,
  exitPose,
  enterStagger,
  poseLive,
  exitPoseLive,
  withPose,
} from "../src/anim/enter";
import { NEUTRAL } from "../src/core/anim/track";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};
const near = (name: string, got: number, want: number, eps = 1e-9) => {
  if (Math.abs(got - want) <= eps) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}\n   got  ${got}\n   want ${want}`);
  }
};

// 采样时间全部带上 "a" 的错峰量：姿势的 u 才是确定值
const stag = enterStagger("a");

// 1) 四词表齐全，窗口计算对得上
{
  const words = Object.keys(ENTER_DUR).sort().join(",");
  ok("四词表 = fade,flyin,grow,slide", words === "fade,flyin,grow,slide");
  const at = 1000;
  ok("fade 窗口 = 时长 + 错峰", poseLive({ at, fx: "fade" }, at + ENTER_DUR.fade + ENTER_STAGGER - 1));
  ok("fade 窗口刚好过后失效", !poseLive({ at, fx: "fade" }, at + ENTER_DUR.fade + ENTER_STAGGER));
  ok("空记录不活", !poseLive(null, at));
  ok("出场窗口", exitPoseLive({ at }, at + EXIT_TOTAL - 1) && !exitPoseLive({ at }, at + EXIT_TOTAL));
}

// 2) fade：淡入上浮——透明度单调升、lift 从负回零、无水平位移
{
  const s = { at: 0, fx: "fade" as const };
  const p0 = enterPose(s, stag, "a")!; // u = 0
  ok("fade 起点 alpha 0", p0.opacity === 0 && p0.lift < 0 && p0.dx === 0);
  const mid = enterPose(s, stag + Math.round(ENTER_DUR.fade / 2), "a")!;
  const end = enterPose(s, stag + ENTER_DUR.fade - 1, "a")!;
  ok("fade 单调升", p0.opacity < mid.opacity && mid.opacity < end.opacity && end.opacity < 1);
  ok("fade lift 回升", mid.lift > p0.lift && end.lift > mid.lift);
  ok("fade 结束返回 null", enterPose(s, stag + ENTER_DUR.fade, "a") === null);
}

// 3) grow：炸开——outBack 过冲（scale 破 1）、光环钟形峰在中段
{
  const s = { at: 0, fx: "grow" as const };
  const start = enterPose(s, stag + 1, "a")!;
  ok("grow 起点小而透明", start.scale < 0.5 && start.opacity < 0.2);
  const peak = enterPose(s, stag + Math.round(ENTER_DUR.grow / 2), "a")!; // u = 0.5
  const late = enterPose(s, stag + Math.round(ENTER_DUR.grow * 0.9), "a")!;
  ok("grow 中段 scale 过冲 >1", peak.scale > 1);
  ok("grow 光环钟形（峰在中间、尾段回落）", peak.auraAlpha > late.auraAlpha && peak.aura > 0);
  const end = enterPose(s, stag + ENTER_DUR.grow - 1, "a")!;
  near("grow 收尾光环归零", end.auraAlpha, 0, 0.01);
}

// 4) flyin / slide：位移从满到零
{
  const fly = { at: 0, fx: "flyin" as const };
  const f0 = enterPose(fly, stag, "a")!;
  const fEnd = enterPose(fly, stag + ENTER_DUR.flyin - 1, "a")!;
  ok("flyin 自上（lift 负）落位", f0.lift < -60 && Math.abs(fEnd.lift) < 1e-6);
  ok("flyin 结束后 null", enterPose(fly, stag + ENTER_DUR.flyin, "a") === null);

  const sld = { at: 0, fx: "slide" as const };
  const s0 = enterPose(sld, stag, "a")!;
  const sEnd = enterPose(sld, stag + ENTER_DUR.slide - 1, "a")!;
  ok("slide 自左（dx 负）进位", s0.dx < -60 && Math.abs(sEnd.dx) < 1e-6);
  ok("slide 不带垂直位移", s0.lift === 0 && sEnd.lift === 0);
}

// 5) 错峰：同 id 稳定、窗口内 < ENTER_STAGGER、没轮到的点不可见
{
  const a1 = enterStagger("三国·赤壁");
  const a2 = enterStagger("三国·赤壁");
  ok("错峰同 id 稳定", a1 === a2 && a1 < ENTER_STAGGER);
  const s = { at: 0, fx: "fade" as const };
  if (a1 > 0) {
    const early = enterPose(s, 0, "三国·赤壁")!;
    ok("错峰未到不可见（u=0）", early.opacity === 0 && early.u === 0);
  } else {
    ok("错峰为 0 时起点即有姿势", enterPose(s, 0, "三国·赤壁") !== null);
  }
  // 不同 id 至少可能不同（存在性验证：100 个里有两个不同档）
  const ids = Array.from({ length: 100 }, (_, i) => `p${i}`);
  ok("错峰确实散开", new Set(ids.map(enterStagger)).size > 1);
}

// 6) 出场：淡出下沉、窗口后 null
{
  const p0 = exitPose({ at: 0 }, stag, "a")!; // u = 0
  const half = exitPose({ at: 0 }, stag + Math.round(EXIT_DUR / 2), "a")!;
  const end = exitPose({ at: 0 }, stag + EXIT_DUR - 1, "a")!;
  ok("出场起点满强度", p0.opacity === 1 && p0.lift === 0);
  ok("出场单调淡出", p0.opacity > half.opacity && half.opacity > end.opacity && end.opacity < 0.01);
  ok("出场下沉（lift ≥ 0）", end.lift > p0.lift && half.lift >= 0);
  ok("出场结束 null", exitPose({ at: 0 }, stag + EXIT_DUR, "a") === null);
}

// 7) withPose：乘透明度/缩放、加 lift、光环取强（不叠加成两败俱伤）
{
  const base = { ...NEUTRAL };
  const pose = { u: 0.5, opacity: 0.5, scale: 1.2, lift: -10, dx: 0, aura: 2.5, auraAlpha: 0.4 };
  const out = withPose(base, pose);
  near("opacity 相乘", out.opacity, 0.5);
  near("scale 相乘", out.scale, 1.2);
  near("lift 相加", out.lift, -10);
  ok("光环取强", out.aura === 2.5 && out.auraAlpha === 0.4);
  const weak = withPose({ ...NEUTRAL, aura: 3, auraAlpha: 0.8 }, pose);
  ok("已有光环更强时保留", weak.aura === 3 && weak.auraAlpha === 0.8);
  const untouched = withPose({ ...NEUTRAL }, null);
  near("null 姿势原样", untouched.opacity, 1);
}

console.log(`分镜演出（enter）：${pass} 项通过，${fail} 项失败`);
if (fail > 0) process.exit(1);
