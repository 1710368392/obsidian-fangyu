/** 数据审计报告：把健康检查的只读结果压成稳定 JSON，供基线对比。
 *
 *  报告只描述问题，不修问题；key 带上严重度，严重度升级会被当成新增问题。
 */
import type { HealthItem, HealthReport, HealthSeverity } from "./health";

export interface AuditReportItem {
  key: string;
  severity: HealthSeverity;
  category: string;
  title: string;
  detail?: string;
  path?: string;
  kind: HealthItem["kind"];
  ref?: string;
}

export interface AuditReport {
  version: 1;
  generatedAt: string;
  pluginVersion: string;
  counts: { error: number; warn: number; info: number; total: number };
  items: AuditReportItem[];
}

export function auditCounts(items: Array<Pick<AuditReportItem, "severity">>): AuditReport["counts"] {
  const counts = { error: 0, warn: 0, info: 0, total: items.length };
  for (const item of items) counts[item.severity]++;
  return counts;
}

export function buildAuditReport(
  report: HealthReport,
  meta: { pluginVersion: string; generatedAt?: string }
): AuditReport {
  const items: AuditReportItem[] = report.items.map((it) => ({
    key: `${it.key}|${it.severity}`,
    severity: it.severity,
    category: it.category,
    title: it.title,
    ...(it.detail ? { detail: it.detail } : {}),
    ...(it.path ? { path: it.path } : {}),
    kind: it.kind,
    ...(it.ref ? { ref: it.ref } : {}),
  }));
  return {
    version: 1,
    generatedAt: meta.generatedAt ?? new Date().toISOString(),
    pluginVersion: meta.pluginVersion,
    counts: auditCounts(items),
    items,
  };
}
