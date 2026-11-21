/** 数据审计基线的纯函数：报告归一化、对比、只降不升地更新基线。
 *
 *  报告由 Obsidian 命令「导出数据审计报告（JSON）」生成；这里不读笔记、不改数据。
 */

export const SEVERITIES = ["error", "warn", "info"];

export function auditCounts(items) {
  const counts = { error: 0, warn: 0, info: 0, total: items.length };
  for (const item of items) {
    if (counts[item.severity] != null) counts[item.severity]++;
  }
  return counts;
}

/** 读进来的 JSON 可能是手改过的：只校验最小结构，计数一律按 items 重算。 */
export function normalizeReport(raw) {
  if (!raw || typeof raw !== "object") throw new Error("报告不是对象");
  if (raw.version !== 1) throw new Error(`不支持的审计报告版本：${raw.version}`);
  if (!Array.isArray(raw.items)) throw new Error("报告缺少 items 数组");
  const items = raw.items.map((it, i) => {
    if (!it || typeof it !== "object") throw new Error(`items[${i}] 不是对象`);
    if (typeof it.key !== "string" || !it.key) throw new Error(`items[${i}] 缺少 key`);
    if (!SEVERITIES.includes(it.severity)) throw new Error(`items[${i}] 的 severity 非法：${it.severity}`);
    return it;
  });
  return { ...raw, counts: auditCounts(items), items };
}

export function compareAudit(currentRaw, baselineRaw) {
  const current = normalizeReport(currentRaw);
  const baseline = normalizeReport(baselineRaw);
  const curKeys = new Set(current.items.map((i) => i.key));
  const baseKeys = new Set(baseline.items.map((i) => i.key));
  const added = [...curKeys].filter((k) => !baseKeys.has(k)).sort();
  const fixed = [...baseKeys].filter((k) => !curKeys.has(k)).sort();
  const regressed = SEVERITIES.filter((s) => current.counts[s] > baseline.counts[s]);
  return {
    ok: added.length === 0 && regressed.length === 0,
    added,
    fixed,
    regressed,
    current,
    baseline,
  };
}

/** 只降不升：只保留基线里已经有的问题；新问题不自动写进基线。 */
export function lowerBaseline(currentRaw, baselineRaw, opts = {}) {
  const current = normalizeReport(currentRaw);
  const baseline = normalizeReport(baselineRaw);
  const baseKeys = new Set(baseline.items.map((i) => i.key));
  const items = current.items.filter((it) => opts.allowRaise || baseKeys.has(it.key));
  return {
    ...current,
    generatedAt: new Date().toISOString(),
    counts: auditCounts(items),
    items,
  };
}
