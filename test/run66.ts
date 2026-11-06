// 第 66 组：非法 `存在:` 段的状态栏提示（聚合 + 会话内去重）。
//
//  口径：
//   ① 聚合：跨笔记 / 同笔记多段都只报「笔记数 + 条数」；
//   ② 同一批问题一次会话只提示一次（重建、对象重建都不重弹）；
//   ③ 批内容变化算新批，会再提示；
//   ④ 健康页仍逐条完整列出，条数 = 非法段数。
import { ExistNoticeGate, existNoticeText, existStatusText, summarizeExistIssues } from "../src/index/existNotice";
import { checkHealth } from "../src/show/health";
import type { ExistIssue } from "../src/index/placeIndex";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const issue = (path: string, index: number, segment = "abc", reason = "不是区间"): ExistIssue => ({
  path,
  index,
  segment,
  reason,
});

// ── ① 聚合 ───────────────────────────────────────────────────────────────
{
  const batch = [
    issue("甲.md", 1),
    issue("甲.md", 2),
    issue("乙.md", 1),
  ];
  const s = summarizeExistIssues(batch);
  ok(s.notes === 2, "跨笔记聚合：2 篇笔记", String(s.notes));
  ok(s.segments === 3, "同笔记多段也计条数：3 条", String(s.segments));
  ok(s.signature.length > 0, "非空批有签名");

  const reordered = [batch[2], batch[0], batch[1]];
  ok(
    summarizeExistIssues(reordered).signature === s.signature,
    "同一批问题顺序变化 → 签名不变"
  );

  ok(summarizeExistIssues([]).notes === 0 && summarizeExistIssues([]).segments === 0, "空批 → 0/0");
  ok(summarizeExistIssues([]).signature === "", "空批 → 空签名");
}

// ── ② 文案：必须写明笔记数、条数、其余段照常生效 ─────────────────────────
{
  const s = summarizeExistIssues([issue("甲.md", 1), issue("甲.md", 2), issue("乙.md", 1)]);
  const status = existStatusText(s);
  ok(status.includes("3 条"), "状态栏文案有条数", status);
  ok(status.includes("2 篇笔记"), "状态栏文案有笔记数", status);
  ok(status.includes("其余段照常生效"), "状态栏文案写明其余段照常生效", status);

  const notice = existNoticeText(s);
  ok(notice.includes("3 条") && notice.includes("2 篇笔记"), "Notice 文案有笔记数与条数", notice);
  ok(notice.includes("其余段照常生效"), "Notice 文案写明其余段照常生效", notice);
  ok(notice.includes("数据健康页"), "Notice 文案指向健康页入口", notice);
}

// ── ③ 去重：同一批一次会话只弹一次；重建 / 对象重建都不重弹 ───────────────
{
  const gate = new ExistNoticeGate();
  const batch = [issue("甲.md", 1), issue("甲.md", 2), issue("乙.md", 1)];
  ok(gate.shouldAnnounce(batch), "首次索引到非法段 → 提示一次");
  ok(!gate.shouldAnnounce(batch), "同一批再次调用 → 不再提示");
  ok(
    !gate.shouldAnnounce([issue("甲.md", 1), issue("甲.md", 2), issue("乙.md", 1)]),
    "重建后内容相同的新对象 → 不重复提示"
  );
  ok(gate.shouldAnnounce([issue("甲.md", 1), issue("乙.md", 1)]), "批内容变化（少一条）→ 视为新批，再提示");
  ok(gate.shouldAnnounce([issue("甲.md", 1), issue("甲.md", 2), issue("甲.md", 3)]), "批内容变化（多一条）→ 再提示");
  ok(!gate.shouldAnnounce([]), "问题清空 → 不提示");
  ok(gate.shouldAnnounce([issue("丙.md", 1)]), "修复后又出现新问题 → 再提示");
}

// ── ④ 健康页仍完整：逐条列出，不聚合 ──────────────────────────────────────
{
  const batch = [issue("甲.md", 1), issue("甲.md", 2), issue("乙.md", 1)];
  const report = checkHealth({
    places: [],
    routes: [],
    scenes: [],
    layers: [],
    memberExists: () => true,
    existIssues: batch,
  });
  const rows = report.items.filter((i) => i.category === "存在");
  ok(rows.length === 3, "健康页逐条列出 3 条非法段", String(rows.length));
  ok(rows.every((i) => i.severity === "error"), "非法段在健康页是 error");
  ok(rows.every((i) => !!i.path), "每条都带笔记路径用于定位");
  ok(
    rows.every((i) => (i.detail ?? "").includes("其余段照常生效")),
    "健康页详情写明其余段照常生效"
  );
  ok(
    rows.some((i) => i.title.includes("第 2 段")),
    "健康页保留段号"
  );
  ok(report.errors === 3, "errors 计数 = 非法段条数", String(report.errors));
}

console.log(`run66: ${pass} 通过, ${fail} 失败`);
if (fail) process.exit(1);
