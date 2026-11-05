// 第 62 组：路线流动特效的常驻重绘门控 + 相位推进。
//
//  事故形态：只要存在一条 flow > 0 的路线，就常驻 rAF、每帧重投影 + 重建折线 + 整图重绘，
//  与「这条线是否可见 / 是否在视口 / 是否被图层或演出藏起 / 画布是否在前台」无关。
//  这里断言门控的每个「不跑」来源，以及相位按真实时间推进（与帧率无关、不追帧、不丢相位）。
import { advanceFlowPhase, bboxOnScreen, FLOW_MAX_STEP_MS, FLOW_PHASE_PER_SEC, flowShouldRun, type FlowRouteState } from "../src/map/flowGate";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}
function near(a: number, b: number, tol: number, msg: string) {
  ok(Math.abs(a - b) <= tol, msg, `实际 ${a} / 期望 ${b}（容差 ${tol}）`);
}

const view = { active: true, paused: false };
const route = (patch: Partial<FlowRouteState> = {}): FlowRouteState => ({
  flow: 2,
  hidden: false,
  onScreen: true,
  ...patch,
});

// ── 门控：每一种「不可见」都应该返回 false ────────────────────────────────
ok(flowShouldRun([route()], view), "可见的流动路线 → 跑");
ok(!flowShouldRun([route({ hidden: true })], view), "图层隐藏 / 行级隐藏 / 演出接管不在本场 → 不跑");
ok(!flowShouldRun([route({ onScreen: false })], view), "投影包围盒在视口外 → 不跑");
ok(!flowShouldRun([route({ flow: 0 })], view), "无 flow（flow=0）→ 不跑");
ok(!flowShouldRun([], view), "一条路线都没有 → 不跑");
ok(!flowShouldRun([route()], { active: false, paused: false }), "画布不当前台（切走/隐藏/失焦）→ 不跑");
ok(!flowShouldRun([route()], { active: true, paused: true }), "暂停（如逐帧导出）→ 不跑");

ok(
  flowShouldRun([route({ hidden: true }), route({ onScreen: false }), route()], view),
  "多条里只要有一条真的看得见 → 跑（共用一套循环）"
);
ok(
  !flowShouldRun([route({ hidden: true }), route({ onScreen: false }), route({ flow: 0 })], view),
  "多条全都不可见 → 不跑"
);

// 缺省 flow 按 0 处理（老数据没这一项时不误开循环）
const noFlow = { hidden: false, onScreen: true } as unknown as FlowRouteState;
ok(!flowShouldRun([noFlow], view), "缺 flow 字段按 0 处理 → 不跑");

// ── 相位：按真实时间推进，与帧率无关 ──────────────────────────────────────
eq(advanceFlowPhase(0, 0), 0, "dt=0 相位不动");
eq(advanceFlowPhase(7.5, -5), 7.5, "负 dt 不推进");
eq(advanceFlowPhase(7.5, Number.NaN), 7.5, "非法 dt 不推进");

const oneShot = advanceFlowPhase(0, 100);
near(oneShot, 3.3, 1e-9, "100ms 推进 3.3（33/秒）");
near(advanceFlowPhase(advanceFlowPhase(0, 50), 50), oneShot, 1e-9, "同 100ms 拆 2 帧，结果一致");
const four = [25, 25, 25, 25].reduce((p, dt) => advanceFlowPhase(p, dt), 0);
near(four, oneShot, 1e-9, "同 100ms 拆 4 帧，结果一致");
const sixty = Array.from({ length: 60 }, () => 1000 / 60).reduce((p, dt) => advanceFlowPhase(p, dt), 0);
const thirty = Array.from({ length: 30 }, () => 2000 / 60).reduce((p, dt) => advanceFlowPhase(p, dt), 0);
near(sixty, 33, 1e-6, "60Hz 跑 1 秒 → 33（与旧版每帧 0.55 的观感一致）");
near(thirty, 33, 1e-6, "30Hz 跑 1 秒结果与 60Hz 相同（与帧率无关）");
eq(advanceFlowPhase(0, 1000), advanceFlowPhase(0, FLOW_MAX_STEP_MS), "长帧封顶：1000ms 只推进 100ms，不追帧");
eq(FLOW_PHASE_PER_SEC, 33, "相位速率常量 = 33/秒（旧版 60fps × 0.55）");

// 循环回绕：到 3600 归零，而不是一直涨
const wrapped = advanceFlowPhase(3599, 1000);
near(wrapped, 2.3, 1e-9, "相位到 3600 回绕（3599 + 3.3 → 2.3）");
ok(wrapped >= 0 && wrapped < 3600, "回绕后仍在 0..3600");
eq(advanceFlowPhase(3599, 0), 3599, "静止时相位不跨圈");

// ── 包围盒：视口内 / 外 / 空 ──────────────────────────────────────────────
const W = 800;
const H = 600;
ok(bboxOnScreen([{ x: 100, y: 100 }, { x: 300, y: 280 }], W, H), "两站都在视口内 → 相交");
ok(bboxOnScreen([{ x: -20, y: 200 }, { x: 60, y: 400 }], W, H), "左边刚出界但在 32px 余量内 → 相交");
ok(!bboxOnScreen([{ x: 900, y: 100 }, { x: 1200, y: 300 }], W, H), "整体在右侧视口外 → 不相交");
ok(!bboxOnScreen([{ x: 100, y: -100 }, { x: 300, y: -60 }], W, H), "整体在上方视口外 → 不相交");
ok(!bboxOnScreen([{ x: 100, y: 700 }, { x: 300, y: 800 }], W, H), "整体在下方视口外 → 不相交");
ok(bboxOnScreen([{ x: -500, y: 300 }, { x: 1300, y: 320 }], W, H), "两端出界但线段横穿视口 → 相交");
ok(!bboxOnScreen([], W, H), "没有投影点 → 不相交");
ok(bboxOnScreen([{ x: 0, y: 0 }], W, H), "单点落在角上 → 相交");

console.log(`run62: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);

function eq(actual: unknown, expected: unknown, msg: string) {
  const a = typeof actual === "string" ? actual : JSON.stringify(actual);
  const e = typeof expected === "string" ? expected : JSON.stringify(expected);
  ok(a === e, msg, `\n实际: ${a}\n期望: ${e}`);
}
