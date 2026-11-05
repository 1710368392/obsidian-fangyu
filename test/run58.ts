// 第 58 组：一键补齐的「按轨道」筛选。
//
//  两种形态：自动铺轨（顺次 first-fit）/ 只补到指定轨（放不下的另开新轨，
//  绝不挤进别的已有轨）。按轨道剔除后，剩余候选重新铺轨仍不重叠。
import { fillLanes } from "../src/show/laneFill";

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

const spans: Record<string, { start: number | null; end: number | null }> = {
  "p:a": { start: 1200, end: 1210 },
  "p:b": { start: 1200, end: 1210 },
  "p:c": { start: 1215, end: 1225 },
  "p:d": { start: 1230, end: 1240 },
};
const spanOf = (k: string) => spans[k] ?? null;

// ① 只补到第 1 轨：空的就落第 1 轨
{
  const plan = fillLanes([["p:a"]], [{ key: "p:c", ...spans["p:c"] }], win, spanOf, { lane: 0 });
  ok(plan.placed[0].lane === 0, "不重叠的候选仍落指定轨", j(plan.lanes));
}

// ② 指定轨已占：另开新轨，不挤进别的已有轨
{
  // 第 1 轨被 a 占，第 2 轨有 c（与 b 不重叠）；指定第 1 轨的 b 与 a 重叠
  const plan = fillLanes([["p:a"], ["p:c"]], [{ key: "p:b", ...spans["p:b"] }], win, spanOf, { lane: 0 });
  ok(plan.placed[0].lane !== 0, "指定轨占满 → 不落在第 1 轨", j(plan.placed));
  ok(plan.placed[0].lane === 2, "新开第 3 轨，不挤进有空位的第 2 轨", j(plan.placed));
  const lane0 = plan.lanes[0].join(",");
  ok(!lane0.includes("p:b"), "第 1 轨没有重叠加入", lane0);
}

// ③ 指定轨越界：自动补空轨后仍按指定轨落
{
  const plan = fillLanes([], [{ key: "p:c", ...spans["p:c"] }], win, spanOf, { lane: 2 });
  ok(plan.placed[0].lane === 2, "指定第 3 轨（原为空）→ 直接补到第 3 轨", j(plan.lanes));
  ok(plan.lanes.filter((l) => l.length).length === 1, "不多开轨");
}

// ④ 按轨道剔除：剔除第 1 轨的候选后，剩余候选重新铺轨仍不重叠
{
  const all = [
    { key: "p:a", ...spans["p:a"] },
    { key: "p:b", ...spans["p:b"] },
    { key: "p:c", ...spans["p:c"] },
    { key: "p:d", ...spans["p:d"] },
  ];
  const first = fillLanes([], all, win, spanOf);
  const lane1Keys = first.placed.filter((p) => p.lane === 0).map((p) => p.key);
  ok(lane1Keys.length > 0, "自动铺轨有第 1 轨候选", j(first.lanes));
  const rest = all.filter((c) => !lane1Keys.includes(c.key));
  const second = fillLanes([], rest, win, spanOf);
  let overlap = 0;
  for (const lane of second.lanes) {
    for (let i = 0; i < lane.length; i++) {
      for (let k = i + 1; k < lane.length; k++) {
        const x = spans[lane[i]];
        const y = spans[lane[k]];
        if (x.start! < y.end! && y.start! < x.end!) overlap++;
      }
    }
  }
  ok(overlap === 0, "剔除第 1 轨后剩下来的候选仍无同轨重叠", String(overlap));
  ok(second.placed.length === rest.length, "剔除只影响入批，不掉候选", `${second.placed.length}/${rest.length}`);
}

// ⑤ 未设年代：按演出区间参与重叠判断（与谱面同一口径）
{
  const plan = fillLanes([["p:a"]], [{ key: "p:x", start: null, end: null }], win, spanOf, { lane: 0 });
  const placed = plan.placed[0];
  ok(placed.start === win.start && placed.end === win.end, "无年代候选落演出区间", j(placed));
  ok(placed.lane !== 0, "演出区间与第 1 轨重叠 → 另开轨", j(plan.lanes));
}

// ⑥ 性能：500 / 2000，自动与指定轨各跑一遍
{
  const make = (n: number) => {
    const s = new Map<string, { start: number; end: number }>();
    for (let i = 0; i < n; i++) {
      const start = 1200 + (i % 200) * 0.25;
      s.set(`p:${i}`, { start, end: start + 0.2 });
    }
    return s;
  };
  for (const n of [500, 2000]) {
    const s = make(n);
    const cands = Array.from(s.keys()).map((key) => ({ key, ...s.get(key)! }));
    for (const mode of ["auto", "only"] as const) {
      const t0 = performance.now();
      const plan = fillLanes([], cands, win, (k) => s.get(k) ?? null, mode === "only" ? { lane: 0 } : undefined);
      const ms = performance.now() - t0;
      console.log(`  实测：${mode} · ${n} 个候选 → ${plan.lanes.filter((l) => l.length).length} 轨，${ms.toFixed(1)} ms`);
      ok(plan.placed.length === n, `${mode} · ${n} 个候选全部落轨`);
      ok(ms < 500, `${mode} · ${n} 个候选 < 500ms`, `${ms.toFixed(1)} ms`);
    }
  }
}

console.log(fail ? `第 58 组：${pass} 项通过，${fail} 项失败` : `第 58 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
