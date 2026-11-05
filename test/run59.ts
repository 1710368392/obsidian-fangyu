// 第 59 组：走查里三个「界面没跟上数据」的回归断言。
//
//  ① 恢复跟随笔记：覆盖片段拖动只写本场 clipRanges，素材区间原样不动；
//     覆盖 remove 之后有效区间立刻回到笔记值（不需要重建索引）。
//  ② 「加入本场」重复点击：第二次插入必须幂等（不重复、轨号对应真实状态）。
//  ③ 一键补齐计数：类型剔除 / 整轨剔除后预计轨数与每轨 chip 计数随候选重算，
//     且预计轨数 = fillLanes 落盘轨数（含 compactLanes 那条尾部空轨）。
import { insertIntoLanes } from "../src/show/laneFill";
import { previewFill } from "../src/show/laneFill";
import { effectiveRange, withClipRange, clipRangeOf } from "../src/show/effectiveRange";
import { lanesEqual } from "../src/core/scene/lanes";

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

// ── ① 覆盖片段拖动不污染素材区间；恢复跟随立刻回到笔记值 ────────────────
{
  const note = { start: 255, end: 265 };
  const before = { ...note };
  let ranges: Record<string, { start: number | null; end: number | null }> = {};
  const staged = withClipRange(ranges, "t:x", 261, 292);

  ok(ranges["t:x"] === undefined, "原区间表没被就地改掉", j(ranges));
  ok(staged["t:x"]?.start === 261 && staged["t:x"]?.end === 292, "拖动值只写进本场覆盖", j(staged));
  ok(note.start === before.start && note.end === before.end, "素材笔记的内存区间没被拖动改写", j(note));

  const whileOver = effectiveRange(note, staged["t:x"]);
  ok(whileOver.overridden && whileOver.start === 261 && whileOver.end === 292, "覆盖中：有效区间 = 本场值", j(whileOver));

  // 「恢复跟随笔记」= 把该 key 从区间表去掉（写盘时 clipRangeOf(null,null) → null）
  const restored = Object.fromEntries(Object.entries(staged).filter(([k]) => k !== "t:x"));
  const after = effectiveRange(note, restored["t:x"]);
  ok(!after.overridden && after.start === 255 && after.end === 265, "恢复后：立刻回到笔记的 255–265（不用 reload）", j(after));
  ok(clipRangeOf(null, null) === null, "恢复跟随的落盘值仍是 null（演出文件 range = null）");
  ok(JSON.stringify(after) !== JSON.stringify(whileOver), "恢复前后有效区间确实变了（UI 有可断言的变化）");
}

// ── ② 「加入本场」重复点击：第二次必须幂等 ─────────────────────────────
{
  const spans: Record<string, { start: number; end: number }> = {
    "p:a": { start: 1200, end: 1250 },
    "p:b": { start: 1200, end: 1210 },
  };
  const spanOf = (k: string) => spans[k] ?? null;
  const first = insertIntoLanes([["p:a"], []], "p:b", spans["p:b"], spanOf, 0);
  ok(!first.created && first.lane === 1, "第一次：加到第 2 轨（第 1 轨被 a 占且重叠）", j(first));

  const second = insertIntoLanes(first.lanes, "p:b", spans["p:b"], spanOf, 0);
  ok(second.created === false, "第二次：不再新开轨", j(second));
  ok(second.lane === first.lane, "第二次：报的真实轨号与第一次一致（不是另算一个）", `${second.lane} vs ${first.lane}`);
  ok(lanesEqual(first.lanes, second.lanes), "第二次：轨道矩阵原样不动（不会重复写盘）", j(second.lanes));
  ok(second.lanes.flat().filter((k) => k === "p:b").length === 1, "第二次：b 在谱面里只有一份", j(second.lanes));
  ok(lanesEqual([["p:a"], []], first.lanes) === false, "对照：第一次确实改动了盘面");
}

// ── ③ 一键补齐：类型剔除 / 整轨剔除后计数重算，且含尾部空轨 ─────────────
{
  const win = { start: 1200, end: 1250 };
  const spans: Record<string, { start: number; end: number }> = {
    "p:a": { start: 1200, end: 1210 },
    "p:b": { start: 1200, end: 1210 },
    "p:c": { start: 1215, end: 1225 },
    "r:x": { start: 1200, end: 1230 },
    "r:y": { start: 1240, end: 1250 },
  };
  const spanOf = (k: string) => spans[k] ?? null;
  const places = ["p:a", "p:b", "p:c"].map((key) => ({ key, ...spans[key] }));
  const routes = ["r:x", "r:y"].map((key) => ({ key, ...spans[key] }));
  const all = [...places, ...routes];

  const before = previewFill([], all, win, spanOf);
  const countsSum = Array.from(before.laneCounts.values()).reduce((a, b) => a + b, 0);
  ok(countsSum === all.length, "打开时：每轨计数总和 = 全部候选", `${countsSum} / ${all.length}`);
  ok(before.totalLanes === 4, "打开时：落盘 4 轨（3 条有候选 + 1 条尾部空轨）", j(before.plan.lanes));
  ok(before.laneCounts.get(0) === 3 && before.laneCounts.get(1) === 1 && before.laneCounts.get(2) === 1, "打开时：第 1/2/3 轨 = 3/1/1", j(before.laneCounts));
  ok(before.plan.lanes[before.plan.lanes.length - 1].length === 0, "最后一条是尾部空轨（拖拽落点，不是数据行）");

  // 剔除路线（类型剔除）
  const afterType = previewFill([], places, win, spanOf);
  ok(afterType.plan.placed.length === 3, "剔除路线后：只剩 3 条标点");
  ok(afterType.laneCounts.get(0) === 2 && afterType.laneCounts.get(1) === 1, "剔除路线后：第 1/2 轨计数重算为 2/1", j(afterType.laneCounts));
  ok(!afterType.laneCounts.has(2), "剔除路线后：第 3 轨不再有候选（chip 不显示）", j(afterType.laneCounts));
  ok(afterType.totalLanes === 3, "剔除路线后：落盘 3 轨（2 条有候选 + 1 条尾部空轨）", j(afterType.plan.lanes));
  ok(afterType.totalLanes !== before.totalLanes, "预计轨数确实随类型剔除变化", `${before.totalLanes} → ${afterType.totalLanes}`);

  // 整轨剔除：删掉第 3 轨（r:x）的候选后重排（modal 里按 key 记剔除）
  const mutedKeys = before.plan.placed.filter((p) => p.lane === 2).map((p) => p.key);
  const rest = all.filter((c) => !mutedKeys.includes(c.key));
  const afterLane = previewFill([], rest, win, spanOf);
  ok(mutedKeys.join(",") === "r:x", "整轨剔除命中的是第 3 轨那条候选", j(mutedKeys));
  ok(afterLane.plan.placed.length === 4, "整轨剔除后：本批少 1 条");
  ok(afterLane.totalLanes === 3, "整轨剔除后：落盘 3 轨（2 条有候选 + 1 条尾部空轨）", j(afterLane.plan.lanes));
  ok(afterLane.laneCounts.get(0) === 3 && afterLane.laneCounts.get(1) === 1, "整轨剔除后：每轨计数随剩余候选重算为 3/1", j(afterLane.laneCounts));

  // 与最终落盘同口径：totalLanes 必须就是 fillLanes 的 lanes.length（含尾空轨）
  ok(afterLane.totalLanes === afterLane.plan.lanes.length, "预计轨数 = fillLanes 返回的轨数（同一份 plan）");
  ok(afterLane.totalLanes === afterLane.plan.lanes.filter((l) => l.length).length + 1, "口径写清：落盘轨数 = 有候选轨 + 1 条尾部空轨");
}

console.log(fail ? `第 59 组：${pass} 项通过，${fail} 项失败` : `第 59 组：${pass} 项通过，0 项失败`);
if (fail) process.exitCode = 1;
