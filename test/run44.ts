// 第 44 组：标点交互反馈的档位表与渐变轨。
//
// 反馈是"看起来对不对"最容易骗人的地方：档位差 1px 肉眼分不清，但**关掉之后还留半截环**、
// **淡出比淡入快**、**按下没加成都算规则错**。所以这里只验可数的部分：
// ① 四档单调且每档 press ≥ grow；② 渐变轨进快出慢、走完就删；③ 关档一次抹平。
import { FEEDBACK, FEEDBACK_MS, type FeedbackLevel } from "../src/map/markerSpec";
import { MarkerFeedback } from "../src/map/feedback";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

// MarkerFeedback 的 rAF 只在 kick 里用到，测试里不需要真的跑帧
(globalThis as unknown as { requestAnimationFrame: (cb: () => void) => number }).requestAnimationFrame = () => 0;
(globalThis as unknown as { cancelAnimationFrame: (h: number) => void }).cancelAnimationFrame = () => {};

void main();

async function main() {
  // ---- ① 档位表 -------------------------------------------------------------
  const levels = Object.keys(FEEDBACK) as FeedbackLevel[];
  ok(levels.join(",") === "off,subtle,medium,strong", "四档齐且顺序固定", levels.join());
  for (const k of levels) {
    const f = FEEDBACK[k];
    ok(f.press >= f.grow, `${k}：按下不该比悬停弱`, `${f.press} vs ${f.grow}`);
    ok(f.ring >= 0 && f.ring <= 1, `${k}：环浓度是个比例不是绝对值`, String(f.ring));
  }
  for (let i = 1; i < levels.length; i++) {
    const a = FEEDBACK[levels[i - 1]];
    const b = FEEDBACK[levels[i]];
    ok(b.grow >= a.grow && b.ring >= a.ring, `档位递增：${levels[i - 1]} → ${levels[i]}`, `${a.grow}/${b.grow}`);
  }
  ok(FEEDBACK.off.grow === 0 && FEEDBACK.off.press === 0 && FEEDBACK.off.ring === 0, "关档三个增量全为 0");
  ok(FEEDBACK_MS.out > FEEDBACK_MS.in, "进快出慢（划过一排点才不闪）", `${FEEDBACK_MS.in}/${FEEDBACK_MS.out}`);

  // ---- ② 渐变轨 -------------------------------------------------------------
  const fb = new MarkerFeedback(() => {});
  ok(fb.quiet, "初始安静（渲染侧可以整条跳过）");
  fb.setLevel("medium");
  fb.setHover("a");
  ok(fb.hoverId === "a", "记录悬停对象");
  ok(!fb.quiet, "有悬停就不算安静");
  // 走到 1 需要几帧，这里直接喂一个大 dt
  ok(typeof fb.advance(10000) === "boolean", "advance 返回「是否还在动」");
  fb.advance(999);
  ok(fb.of("a").hover === 1, "一帧大 dt 就推到位", String(fb.of("a").hover));
  fb.setHover(null);
  fb.advance(FEEDBACK_MS.out + 1);
  ok(fb.of("a").hover === 0, "移开后按 out 时长淡到 0", String(fb.of("a").hover));
  ok(fb.quiet, "淡完就彻底安静（rAF 该停）");

  // 半程推进度：正好一个 in 时长 = 到位，半个 = 一半（线性推进，不做曲线）
  const fb2 = new MarkerFeedback(() => {});
  fb2.setLevel("strong");
  fb2.setHover("b");
  fb2.advance(FEEDBACK_MS.in / 2);
  const half = fb2.of("b").hover;
  ok(half > 0.4 && half < 0.6, "半个 in 时长走到约一半", String(half));
  fb2.setPress("b");
  fb2.advance(FEEDBACK_MS.in);
  ok(fb2.of("b").press === 1 && fb2.of("b").hover === 1, "按下与悬停各自独立走到 1", JSON.stringify(fb2.of("b")));

  // 换悬停对象：旧的从 1 开始淡出、新的从 0 开始淡入，不会同时满格
  fb2.setHover("c");
  fb2.advance(1);
  const bOut = fb2.of("b").hover;
  const cIn = fb2.of("c").hover;
  ok(bOut < 1 && bOut > 0.99, "旧目标从满格开始淡出", String(bOut));
  ok(cIn > 0 && cIn < 0.02, "新目标从零开始淡入", String(cIn));

  // ---- ③ 关档抹平 -----------------------------------------------------------
  const fb3 = new MarkerFeedback(() => {});
  fb3.setLevel("subtle");
  fb3.setHover("d");
  fb3.setPress("d");
  fb3.advance(FEEDBACK_MS.in);
  ok(fb3.of("d").hover === 1, "关档前先攒满进度");
  fb3.setLevel("off");
  ok(fb3.hoverId === null && fb3.pressId === null, "切到 off 立刻清空两个目标");
  ok(fb3.of("d").hover === 0 && fb3.of("d").press === 0, "切到 off 进度一次抹平（不留半截环）");
  fb3.setHover("d");
  ok(fb3.hoverId === null, "off 档不接受悬停");

  console.log(`标点交互反馈：${pass} 项通过，${fail} 项失败`);
  if (fail) process.exit(1);
}
