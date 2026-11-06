// 第 49 组：演出 id 持久化 + 索引多设备冲突诊断。
//
//  ① id 先查映射、再查已有演出文件、最后才派生；补算出来的 id 必须报「疑似孤儿」；
//  ② 显式路径变更入口改名两次仍解析到同一个 id，缺映射/占位冲突都拒绝执行；
//  ③ 冲突样本能被识别成结构化告警，且不静默丢任何顺序条目。
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveShowId, showIdForStoryPath } from "../src/core/schema/id";
import { diagnoseShowIndex, moveStoryPath, type IndexIssue } from "../src/core/schema/indexFile";
import type { ShowIndexV1 } from "../src/core/schema/types";
import { parseShowIndexV1 } from "../src/core/schema/v1";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  →" + detail : ""}`);
  }
}

function throws(fn: () => unknown): boolean {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const root = process.cwd();
const fixture = (name: string): any =>
  JSON.parse(readFileSync(path.join(root, "test/fixtures/schema-v1", name), "utf8"));

const conflictRaw = fixture("index-conflict-v1.json");
const v1Show = fixture("show-v1.json");

const hasIssue = (issues: IndexIssue[], code: string, showId?: string): boolean =>
  issues.some((i) => i.code === code && (showId === undefined || i.showId === showId));

const baseIndex = (over: Partial<ShowIndexV1> = {}): ShowIndexV1 => ({
  schemaVersion: 1,
  kind: "fangyu.show-index",
  showOrder: ["s_silk"],
  storyMap: { "演出/丝路.md": "s_silk" },
  revision: 1,
  ...over,
});

// ① id 解析优先级
{
  const index = baseIndex();
  const mapped = resolveShowId({ storyPath: "演出/丝路.md", index });
  ok(mapped.id === "s_silk", "映射命中：沿用已分配的 id", mapped.id);
  ok(mapped.source === "map" && !mapped.suspectedOrphan, "映射命中不算孤儿");

  const winPath = resolveShowId({ storyPath: "演出\\丝路.md", index });
  ok(winPath.id === "s_silk", "Windows 反斜杠路径也能查到同一条映射", winPath.id);

  const fromFile = resolveShowId({
    storyPath: "演出/其他.md",
    index: baseIndex({ storyMap: {} }),
    shows: [{ id: "show-other", storyPath: "演出/其他.md" }],
  });
  ok(fromFile.id === "show-other", "映射缺失时先回收已有演出文件的 id", fromFile.id);
  ok(fromFile.source === "show-file" && !fromFile.suspectedOrphan, "已有演出文件不算孤儿");

  const derived = resolveShowId({
    storyPath: "演出/新篇.md",
    index: baseIndex({ storyMap: {} }),
  });
  ok(derived.id === showIdForStoryPath("演出/新篇.md"), "两者都没有才按路径派生", derived.id);
  ok(derived.source === "derived" && derived.suspectedOrphan, "派生结果标记为疑似孤儿");
}

// ② 改名两次仍同一个 id
{
  const first = moveStoryPath(baseIndex(), "演出/丝路.md", "演出/新丝路.md");
  ok(first.ok, "第一次改名成功");
  ok(first.index.storyMap?.["演出/新丝路.md"] === "s_silk", "新路径映射到同一个 id");
  ok(first.index.storyMap?.["演出/丝路.md"] === undefined, "旧路径映射已移除");
  ok(first.index.revision === 2, "改名让 revision 递增", String(first.index.revision));

  const second = moveStoryPath(first.index, "演出/新丝路.md", "演出/改名后.md");
  ok(second.ok, "第二次改名成功");
  ok(second.index.revision === 3, "改名两次 revision 递增两次", String(second.index.revision));

  const resolved = resolveShowId({ storyPath: "演出/改名后.md", index: second.index });
  ok(resolved.id === "s_silk", "改名两次后仍解析到同一个 id", resolved.id);
  ok(!resolved.suspectedOrphan, "映射齐全不算孤儿");

  const oldPath = resolveShowId({ storyPath: "演出/丝路.md", index: second.index });
  ok(oldPath.source === "derived" && oldPath.suspectedOrphan, "旧路径现在只能补算，并报疑似孤儿");

  ok(second.index.showOrder.join(",") === "s_silk", "改名不动演出顺序");
}

// ②b 缺映射 / 路径已被占用：拒绝执行，不新建演出
{
  const noMap = baseIndex({ storyMap: {} });
  const res = moveStoryPath(noMap, "演出/无主.md", "演出/新位置.md");
  ok(!res.ok, "没有映射时拒绝改名");
  ok(res.issue?.code === "mapping-missing", "告警：映射缺失", res.issue?.code);
  ok(res.index === noMap, "拒绝时原索引原样返回");

  const occupied = baseIndex({ storyMap: { "演出/a.md": "s_a", "演出/b.md": "s_b" } });
  const clash = moveStoryPath(occupied, "演出/a.md", "演出/b.md");
  ok(!clash.ok, "目标路径已映射到别的演出：拒绝");
  ok(clash.issue?.code === "path-already-mapped", "告警：路径已被占用", clash.issue?.code);
  ok(clash.index === occupied, "拒绝时不改写映射");

  const byShowId = moveStoryPath(baseIndex({ storyMap: {}, revision: 0 }), "演出/带 id.md", "演出/带 id2.md", {
    showId: "s_given",
  });
  ok(byShowId.ok && byShowId.index.storyMap?.["演出/带 id2.md"] === "s_given", "显式传入 id 也能落映射");
}

// ③ 冲突样本：结构化告警，且不静默丢条目
{
  const shows = [
    { id: "show-silk", storyPath: "演出/丝路.md" },
    { id: "show-other", storyPath: "演出/其他.md" },
  ];
  const diag = diagnoseShowIndex({ raw: conflictRaw, shows });
  ok(diag.index !== null, "冲突样本仍能宽松解析");
  ok(!!diag.index && diag.index.revision === 3, "revision 被保留");

  ok(hasIssue(diag.issues, "duplicate-order-id", "show-silk"), "识别重复顺序项 show-silk");
  ok(hasIssue(diag.issues, "orphan-order-id", "show-missing"), "识别顺序里的孤儿 show-missing");
  ok(hasIssue(diag.issues, "orphan-story-map", "show-lost"), "识别映射指向缺失文件的孤儿");
  ok(hasIssue(diag.issues, "story-id-shared", "show-silk"), "识别两条路径映射到同一演出");
  ok(hasIssue(diag.issues, "unindexed-show", "show-other"), "识别有文件但不在顺序里的演出");

  ok(diag.accept, "没有冲突迹象时允许采用");
  ok(diag.effectiveOrder.join(",") === "show-silk,show-missing,show-other", "顺序去重并保留孤儿、补齐未入索引项", diag.effectiveOrder.join(","));
  ok(diag.effectiveOrder.includes("show-missing"), "孤儿条目没有被静默删掉");

  ok(throws(() => parseShowIndexV1(conflictRaw)), "严格读取仍拒绝重复顺序（不静默吞）");
}

// ③b revision 回退：不要用旧索引覆盖本地
{
  const diag = diagnoseShowIndex({
    raw: conflictRaw,
    shows: [{ id: "show-silk", storyPath: "演出/丝路.md" }],
    previous: { revision: 7, updatedAt: "2026-11-05T09:00:00Z", showOrder: ["show-silk", "show-other"] },
  });
  ok(hasIssue(diag.issues, "revision-regressed"), "识别 revision 回退");
  ok(!diag.accept, "回退的索引不被采纳");
  ok(diag.effectiveOrder[0] === "show-silk" && diag.effectiveOrder[1] === "show-other", "以本地顺序为主", diag.effectiveOrder.join(","));
  ok(diag.effectiveOrder.includes("show-missing"), "远端多出的 id 接在后面，不丢");
}

// ③c 同 revision 但顺序分叉
{
  const diag = diagnoseShowIndex({
    raw: conflictRaw,
    shows: [{ id: "show-silk", storyPath: "演出/丝路.md" }],
    previous: { revision: 3, showOrder: ["show-other", "show-silk"] },
  });
  ok(hasIssue(diag.issues, "same-revision-divergent-order"), "识别同版本分叉");
  ok(!diag.accept, "分叉时不被自动采纳");
  ok(diag.effectiveOrder.join(",") === "show-other,show-silk,show-missing", "合并顺序保留双方条目", diag.effectiveOrder.join(","));
}

// ③d 索引本身坏掉：给告警而不是崩
{
  const diag = diagnoseShowIndex({ raw: { schemaVersion: 1, kind: "fangyu.show-index", showOrder: [1] } });
  ok(diag.index === null, "坏索引不返回半成品");
  ok(hasIssue(diag.issues, "invalid-index"), "坏索引给 invalid-index 告警");
  ok(!diag.accept && diag.effectiveOrder.length === 0, "坏索引不被采纳");
}

// ③e 演出文件的 storyPath 与映射不一致
{
  const diag = diagnoseShowIndex({
    raw: baseIndex(),
    shows: [{ id: "s_silk", storyPath: "演出/另起.md" }],
  });
  ok(hasIssue(diag.issues, "story-id-mismatch", "s_silk"), "识别映射与文件 storyPath 不一致");
}

console.log(`v1 id 持久化与索引冲突：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
