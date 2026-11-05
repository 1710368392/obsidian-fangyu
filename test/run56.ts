// 第 56 组：一键补齐的打包算法（fillLanes）。
//
//  规则：候选按开始年排序后 first-fit；同轨不重叠、不重复；
//  都满就往下新开一轨；无年代素材用演出区间；整批结果一次落盘。
//  末尾附 500 / 2000 个候选的耗时实测（只打印，慢到不合理时判失败）。
import { fillLanes } from "../src/show/laneFill";
import type { LaneSpan } from "../src/show/laneFill";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}
const j = (x: unknown) => JSON.stringify(x);

const win = { start: 1200, end: 1250 };

// ① 空时间线 + 互不重叠的候选：全部进第 1 轨，按开始年排序
{
  const plan = fillLanes(
    [],
    [
      { key: "p:b", start: 1230, end: 1240 },
      { key: "p:a", start: 1200, end: 1210 },
      { key: "p:c", start: 1215, end: 1225 },
    ],
    win,
    () => null
  );
  ok(plan.lanes.filter((l) => l.length).length === 1 && plan.lanes[0].length === 3, "三条互不重叠 → 单轨 + 尾部落点空轨", j(plan.lanes));
  ok(plan.lanes[0].join(",") === "p:a,p:c,p:b", "按开始年排", j(plan.lanes[0]));
  ok(plan.skipped.length === 0, "没有跳过项");
  ok(plan.placed.every((p) => p.lane === 0), "每条都报预计轨号");
}

// ② 重叠候选：自动分层，不挤在同一轨
{
  const plan = fillLanes(
    [],
    [
      { key: "p:a", start: 1200, end: 1230 },
      { key: "p:b", start: 1220, end: 1250 },
      { key: "p:c", start: 1200, end: 1210 },
    ],
    win,
    () => null
  );
  const lanes = plan.lanes.filter((l) => l.length).map((l) => l.join(","));
  ok(lanes.length >= 2, "重叠的另起一轨", j(lanes));
  const laneA = plan.placed.find((p) => p.key === "p:a")!.lane;
  const laneB = plan.placed.find((p) => p.key === "p:b")!.lane;
  ok(laneA !== laneB, "1200–1230 与 1220–1250 不在同一轨");
}

// ③ 已有轨参与打包：不重复、不与已有片段重叠
{
  const plan = fillLanes(
    [["p:a"], []],
    [
      { key: "p:a", start: 1200, end: 1230 },
      { key: "p:b", start: 1220, end: 1250 },
      { key: "p:c", start: 1240, end: 1250 },
    ],
    win,
    (k) => (k === "p:a" ? { start: 1200, end: 1230 } : null)
  );
  ok(plan.skipped.includes("p:a"), "已在轨的候选被跳过（不重复加入）");
  ok(plan.lanes[0].includes("p:a") && plan.placed.some((p) => p.key === "p:b" && p.lane !== 0), "b 与 a 重叠 → 另起轨", j(plan.lanes));
}

// ④ 无年代 / 只写一端：用演出区间
{
  const plan = fillLanes(
    [],
    [
      { key: "p:x", start: null, end: null },
      { key: "p:y", start: 1210, end: null },
    ],
    win,
    () => null
  );
  const x = plan.placed.find((p) => p.key === "p:x")!;
  const y = plan.placed.find((p) => p.key === "p:y")!;
  ok(x.start === win.start && x.end === win.end, "无年代 → 整段演出区间", j(x));
  ok(y.start === 1210 && y.end >= win.end, "只写开始端 → 补到演出结束", j(y));
}

// ⑤ 输出按 compactLanes 收口：只保留一条尾部落点空轨
{
  const plan = fillLanes([["p:a"], [], []], [], win, () => null);
  const nonEmpty = plan.lanes.filter((l) => l.length);
  ok(nonEmpty.length === 1, "清掉多余尾部空轨", j(plan.lanes));
  ok(plan.lanes.length === nonEmpty.length + 1 && plan.lanes[plan.lanes.length - 1].length === 0, "只留一条拖拽落点空轨", j(plan.lanes));
  const spans = new Map(
    Array.from({ length: 40 }, (_, i) => [`p:s${i}`, { start: 1200 + i * 1.2, end: 1200 + i * 1.2 + 1.4 }])
  );
  const cands = Array.from(spans.keys()).map((key) => ({ key, ...spans.get(key)! }));
  const out = fillLanes([], cands, win, (k) => spans.get(k) ?? null);
  let overlap = 0;
  for (const lane of out.lanes) {
    for (let i = 0; i < lane.length; i++) {
      for (let k = i + 1; k < lane.length; k++) {
        const a = Array.from(cands).find((c) => c.key === lane[i])!;
        const b = Array.from(cands).find((c) => c.key === lane[k])!;
        if (a.start! < b.end! && b.start! < a.end!) overlap++;
      }
    }
  }
  ok(overlap === 0, "输出矩阵没有任何同轨重叠", String(overlap));
}

// ⑥ 性能：500 / 2000 个候选（实测耗时只打印；超过 500ms 判失败）
{
  const make = (n: number) => {
    const spans = new Map<string, LaneSpan>();
    for (let i = 0; i < n; i++) {
      const start = 1200 + (i % 200) * 0.25;
      spans.set(`p:${i}`, { start, end: start + 0.2 });
    }
    const cands = Array.from(spans.keys()).map((key) => ({ key, ...spans.get(key)! }));
    return { spans, cands };
  };
  for (const n of [500, 2000]) {
    const { spans, cands } = make(n);
    const t0 = performance.now();
    const plan = fillLanes([], cands, win, (k) => spans.get(k) ?? null);
    const ms = performance.now() - t0;
    console.log(`  实测：${n} 个候选 → ${plan.lanes.length} 轨，${ms.toFixed(1)} ms`);
    ok(plan.placed.length === n, `${n} 个候选全部落轨`);
    ok(ms < 500, `${n} 个候选在 500ms 内完成`, `${ms.toFixed(1)} ms`);
  }
}

console.log(fail ? `第 56 组：${pass} 项通过，${fail} 项失败` : `第 56 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
