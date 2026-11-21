#!/usr/bin/env node
/** 方舆数据审计基线。
 *
 *  用法：
 *    node tools/audit-fangyu.mjs --check
 *    node tools/audit-fangyu.mjs --update
 *    node tools/audit-fangyu.mjs --update --allow-raise
 *
 *  默认读库根目录下的 `方舆/审计/health.json` 与 `方舆/审计/baseline.json`；
 *  可用 `--report <路径>` / `--baseline <路径>` 覆盖。
 *
 *  规则：基线只降不升。`--update` 只移除已解决的问题，不把新问题写进基线；
 *  确认要抬升基线时才加 `--allow-raise`。本工具只读写这两个 JSON，不碰笔记。
 */
import fs from "node:fs";
import path from "node:path";
import { compareAudit, lowerBaseline, normalizeReport } from "./audit-lib.mjs";

const args = process.argv.slice(2);
let reportPath = path.join("方舆", "审计", "health.json");
let baselinePath = path.join("方舆", "审计", "baseline.json");
let update = false;
let allowRaise = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--report") reportPath = args[++i] ?? reportPath;
  else if (a === "--baseline") baselinePath = args[++i] ?? baselinePath;
  else if (a === "--check") update = false;
  else if (a === "--update") update = true;
  else if (a === "--allow-raise") allowRaise = true;
  else if (a === "--help" || a === "-h") {
    console.log("用法: node tools/audit-fangyu.mjs [--check|--update] [--report <path>] [--baseline <path>] [--allow-raise]");
    process.exit(0);
  } else {
    console.error(`未知参数：${a}`);
    process.exit(2);
  }
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const exists = (p) => fs.existsSync(p);
const fmtCounts = (c) => `${c.error} 错 / ${c.warn} 警 / ${c.info} 提示`;
const describe = (it) => `[${it.severity}] ${it.title}${it.path ? `  (${it.path})` : ""}`;

if (!exists(reportPath)) {
  console.error(`找不到审计报告：${reportPath}`);
  console.error("先在 Obsidian 执行「方舆：导出数据审计报告（JSON）」，再运行本工具。");
  process.exit(2);
}

let report;
try {
  report = normalizeReport(readJson(reportPath));
} catch (e) {
  console.error(`审计报告读不出来：${e.message}`);
  process.exit(2);
}

if (!update) {
  if (!exists(baselinePath)) {
    console.error(`基线不存在：${baselinePath}`);
    console.error(`先运行：node tools/audit-fangyu.mjs --update --report "${reportPath}" --baseline "${baselinePath}"`);
    process.exit(1);
  }
  let baseline;
  try {
    baseline = normalizeReport(readJson(baselinePath));
  } catch (e) {
    console.error(`基线读不出来：${e.message}`);
    process.exit(2);
  }
  const cmp = compareAudit(report, baseline);
  console.log(`审计报告：${reportPath}`);
  console.log(`当前：${fmtCounts(cmp.current.counts)}`);
  console.log(`基线：${fmtCounts(cmp.baseline.counts)}`);
  console.log(`新增问题 ${cmp.added.length}；已解决 ${cmp.fixed.length}`);
  if (cmp.regressed.length) {
    console.log(`严重度计数上升：${cmp.regressed.map((s) => `${s} ${cmp.baseline.counts[s]} → ${cmp.current.counts[s]}`).join("；")}`);
  }
  const byKey = new Map(cmp.current.items.map((it) => [it.key, it]));
  if (cmp.added.length) {
    console.log("\n新增问题（未写入基线）：");
    for (const key of cmp.added.slice(0, 20)) console.log(`  ${describe(byKey.get(key))}`);
    if (cmp.added.length > 20) console.log(`  ……另有 ${cmp.added.length - 20} 项`);
  }
  if (cmp.fixed.length) {
    const fixedByKey = new Map(cmp.baseline.items.map((it) => [it.key, it]));
    console.log("\n已解决问题：");
    for (const key of cmp.fixed.slice(0, 20)) console.log(`  ${describe(fixedByKey.get(key))}`);
    if (cmp.fixed.length > 20) console.log(`  ……另有 ${cmp.fixed.length - 20} 项`);
  }
  process.exit(cmp.ok ? 0 : 1);
}

// --update
if (!exists(baselinePath)) {
  fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
  fs.writeFileSync(baselinePath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(`基线已建立：${baselinePath}`);
  console.log(`当前：${fmtCounts(report.counts)}`);
  process.exit(0);
}

let oldBaseline;
try {
  oldBaseline = normalizeReport(readJson(baselinePath));
} catch (e) {
  console.error(`基线读不出来：${e.message}`);
  process.exit(2);
}
const cmp = compareAudit(report, oldBaseline);
const next = lowerBaseline(report, oldBaseline, { allowRaise });
fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
fs.writeFileSync(baselinePath, JSON.stringify(next, null, 2) + "\n", "utf8");
console.log(`基线：${fmtCounts(oldBaseline.counts)} → ${fmtCounts(next.counts)}`);
console.log(`移除已解决 ${cmp.fixed.length} 项；保留 ${next.items.length} 项`);
if (cmp.added.length && !allowRaise) {
  const byKey = new Map(report.items.map((it) => [it.key, it]));
  console.log("\n新增问题未写入基线（基线只降不升）：");
  for (const key of cmp.added.slice(0, 20)) console.log(`  ${describe(byKey.get(key))}`);
  if (cmp.added.length > 20) console.log(`  ……另有 ${cmp.added.length - 20} 项`);
  console.log("确认要抬升基线，请加 --allow-raise 再执行一次。");
  process.exit(1);
}
process.exit(0);
