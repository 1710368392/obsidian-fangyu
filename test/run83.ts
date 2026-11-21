// 第 83 组：数据审计报告与基线（只降不升）。
import type { HealthItem, HealthReport } from "../src/show/health";
import { buildAuditReport } from "../src/show/auditReport";
// @ts-ignore 纯 JS 工具库，CLI 与测试共用
import { compareAudit, lowerBaseline, normalizeReport } from "../tools/audit-lib.mjs";

let pass = 0;
let fail = 0;
function ok(cond: boolean, msg: string, detail?: string) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`  ✗ ${msg}${detail ? "  → " + detail : ""}`);
  }
}

const item = (key: string, severity: HealthItem["severity"], title = key): HealthItem => ({
  key,
  severity,
  category: "故事",
  title,
  kind: "scene",
  path: "地图场景/三国/故事.md",
});

const report = (items: HealthItem[]): HealthReport => ({
  items,
  errors: items.filter((i) => i.severity === "error").length,
  warns: items.filter((i) => i.severity === "warn").length,
  infos: items.filter((i) => i.severity === "info").length,
});

{
  const doc = buildAuditReport(report([item("a", "warn"), item("b", "error"), item("c", "info")]), {
    pluginVersion: "0.6.0",
    generatedAt: "2026-11-22T00:00:00.000Z",
  });
  ok(doc.version === 1, "报告版本为 1");
  ok(doc.generatedAt === "2026-11-22T00:00:00.000Z", "生成时间可注入");
  ok(doc.counts.error === 1 && doc.counts.warn === 1 && doc.counts.info === 1 && doc.counts.total === 3, "计数按严重度");
  ok(doc.items[0].key === "a|warn", "稳定 key 带严重度");
  ok(doc.items[1].key === "b|error" && doc.items[2].key === "c|info", "每项 key 可区分");
}

{
  const base = buildAuditReport(report([item("a", "warn"), item("b", "error")]), { pluginVersion: "0.6.0" });
  const same = compareAudit(base, base);
  ok(same.ok, "同一份报告对比通过");
  ok(same.added.length === 0 && same.fixed.length === 0, "无新增无解决");

  const fixed = buildAuditReport(report([item("a", "warn")]), { pluginVersion: "0.6.0" });
  const cmpFixed = compareAudit(fixed, base);
  ok(cmpFixed.ok, "问题减少算通过");
  ok(cmpFixed.fixed.length === 1 && cmpFixed.fixed[0] === "b|error", "识别已解决问题");

  const added = buildAuditReport(report([item("a", "warn"), item("b", "error"), item("c", "error")]), {
    pluginVersion: "0.6.0",
  });
  const cmpAdded = compareAudit(added, base);
  ok(!cmpAdded.ok, "新增问题判失败");
  ok(cmpAdded.added.length === 1 && cmpAdded.added[0] === "c|error", "识别新增问题");
  ok(cmpAdded.regressed.includes("error"), "报出 error 计数上升");

  const escalated = buildAuditReport(report([item("a", "error"), item("b", "error")]), { pluginVersion: "0.6.0" });
  const cmpEsc = compareAudit(escalated, base);
  ok(!cmpEsc.ok, "严重度升级判失败");
  ok(cmpEsc.added.includes("a|error") && cmpEsc.fixed.includes("a|warn"), "严重度变化视为新增 + 已解决");
}

{
  const baseline = buildAuditReport(report([item("a", "warn"), item("b", "error")]), { pluginVersion: "0.6.0" });
  const current = buildAuditReport(report([item("a", "warn"), item("c", "error")]), { pluginVersion: "0.6.0" });
  const lowered = lowerBaseline(current, baseline);
  const keys = lowered.items.map((i: { key: string }) => i.key);
  ok(keys.length === 1 && keys[0] === "a|warn", "更新基线只保留旧问题，不吸收新问题", keys.join(","));
  ok(lowered.counts.error === 0 && lowered.counts.warn === 1, "更新后计数下降");

  const raised = lowerBaseline(current, baseline, { allowRaise: true });
  const raisedKeys = raised.items.map((i: { key: string }) => i.key);
  ok(raisedKeys.includes("c|error"), "显式允许后才吸收新问题", raisedKeys.join(","));
}

{
  let bad = "";
  try {
    normalizeReport({ version: 2, items: [] });
  } catch (e) {
    bad = String(e);
  }
  ok(bad.includes("版本"), "拒绝不支持的版本", bad);
  let bad2 = "";
  try {
    normalizeReport({ version: 1, items: [{ key: "a", severity: "fatal" }] });
  } catch (e) {
    bad2 = String(e);
  }
  ok(bad2.includes("severity"), "拒绝非法严重度", bad2);
}

console.log(`\n数据审计基线：${pass} 项通过，${fail} 项失败`);
if (fail) process.exit(1);
