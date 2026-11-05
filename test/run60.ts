// 第 60 组：拖拽尾巴 click 的判定（拖拽后第一次点击不能被吞）
//
//  ① 位移超阈值：抑制一次且只抑制一次；
//  ② 位移在阈值内：不抑制（纯点击照常生效）；
//  ③ 连续两次拖动：各自独立抑制，不漏不叠；
//  ④ 尾巴核销要对上位置与时间：拖完点别处（新一次按下）不再被吞。
import { DragClickGuard, DRAG_SLOP_PX, TAIL_CLICK_MS } from "../src/ui/dragClickGuard";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

let now = 0;
const mk = () => new DragClickGuard(() => now);
const at = (x: number, y: number) => ({ clientX: x, clientY: y });
/** 走完一轮完整手势：按下 → 移动 → 松手 */
function gesture(g: DragClickGuard, from: [number, number], to: [number, number]) {
  g.begin(at(from[0], from[1]));
  g.move(at(to[0], to[1]));
  g.end(at(to[0], to[1]));
}

// ── ① 位移超阈值：抑制一次且只抑制一次 ────────────────────────────────
{
  const g = mk();
  now = 1000;
  gesture(g, [100, 100], [100, 90]);          // 竖直拖 10px（换轨那种，dx≈0）
  ok(g.pending, "真拖动后挂起一枚尾巴 click");
  now = 1010;
  ok(g.consume(at(100, 90)), "同一位置的 click 被吞（是这次拖动的尾巴）");
  ok(!g.pending, "吞掉后尾巴立刻清空");
  ok(!g.consume(at(100, 90)), "只吞一次：紧接着的第二次 click 不再被抑制");
}

// ── ② 位移在阈值内：不抑制 ─────────────────────────────────────────────
{
  const g = mk();
  now = 2000;
  gesture(g, [10, 10], [11, 11]);             // 两轴都 1px，落在阈值内
  ok(!g.pending, "位移在阈值内：不留尾巴");
  ok(!g.consume(at(11, 11)), "纯点击照常放行");
  ok(DRAG_SLOP_PX === 2, "阈值沿用已有的 2px 拖动起手判定");
}
{
  const g = mk();
  now = 2100;
  gesture(g, [10, 10], [12, 10]);             // 恰好到 2px = 拖动（与 startBarDrag 的 <2 一致）
  ok(g.pending, "恰好 2px 已算拖动（现有拖动起手用的是 |dx| < 2 才返回）");
  ok(g.consume(at(12, 10)), "这一次照旧抑制");
}

// ── ③ 连续两次拖动：各自独立抑制，不漏不叠 ─────────────────────────────
{
  const g = mk();
  now = 3000;
  gesture(g, [30, 10], [40, 10]);
  now = 3010;
  ok(g.consume(at(40, 10)), "第一次拖动：尾巴被吞");
  now = 3020;
  ok(!g.consume(at(40, 10)), "第一次拖动：不叠加第二次抑制");
  now = 3100;
  gesture(g, [60, 10], [70, 10]);
  now = 3110;
  ok(g.consume(at(70, 10)), "第二次拖动：尾巴同样被吞（不漏）");
  ok(!g.consume(at(70, 10)), "第二次拖动：也只吞一次");
}
{
  const g = mk();
  now = 3200;
  gesture(g, [30, 10], [40, 10]);
  now = 3300;
  // 第一次的尾巴还没核销，就开始第二次拖动：新的按下直接作废旧尾巴，不排队
  gesture(g, [60, 10], [70, 10]);
  now = 3310;
  ok(g.consume(at(70, 10)), "两次拖动之间没有 click：按最新一次的松手点核销");
  ok(!g.consume(at(40, 10)), "被作废的旧尾巴不会再吞一次（不叠）");
}

// ── ④ 尾巴要对上位置与时间：拖完点别处不再被吞 ─────────────────────────
{
  const g = mk();
  now = 4000;
  gesture(g, [30, 10], [40, 10]);
  now = 4050;
  // 用户拖完去点别的按钮：新的按下会先清掉旧尾巴（真实的 click 在 pointerup 之后才来）
  g.begin(at(200, 50));
  g.end(at(200, 50));
  ok(!g.pending, "新的一次按下清掉上一轮尾巴");
  ok(!g.consume(at(200, 50)), "拖完点别处：这次点击不被吞（本组要修的就是这个）");
}
{
  const g = mk();
  now = 4100;
  gesture(g, [30, 10], [40, 10]);
  now = 4110;
  ok(!g.consume(at(200, 50)), "同一时刻但位置不对的 click 不认作尾巴");
  ok(!g.pending, "位置不匹配也会把尾巴作废");
}
{
  const g = mk();
  now = 4200;
  gesture(g, [30, 10], [40, 10]);
  now = 4200 + TAIL_CLICK_MS + 10;
  ok(!g.consume(at(40, 10)), "超出时间窗的 click 不再算尾巴");
}

// ── ⑤ 长按（没有位移）也要吞掉这一下的 click；取消不留尾巴 ──────────────
{
  const g = mk();
  now = 5000;
  g.begin(at(50, 50));
  g.arm();                                    // 长按 340ms 进入排序：不靠位移
  now = 5350;
  g.end(at(50, 50));
  ok(g.consume(at(50, 50)), "长按排序后的 click 被吞（不会误切演出）");
  ok(!g.consume(at(50, 50)), "也只吞一次");
}
{
  const g = mk();
  now = 6000;
  g.begin(at(10, 10));
  g.move(at(40, 10));
  g.cancel();
  ok(!g.pending, "pointercancel 不留下尾巴");
  ok(!g.consume(at(40, 10)), "取消后的 click 照常放行");
}

console.log(`run60: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
