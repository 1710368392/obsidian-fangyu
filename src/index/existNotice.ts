/** 非法 `存在:` 段的状态栏提示：聚合 + 会话内去重。
 *
 *  索引重建时 `PlaceIndex.existIssues` 会把所有「读不出来的段」攒成一批；
 *  这里只负责把这批问题压成一句可读文案，并保证同一批在一次插件会话内只提示一次。
 *  不写笔记、不阻断操作、不新增设置。
 */

import type { ExistIssue } from "./placeIndex";

export interface ExistIssueSummary {
  /** 受影响笔记数（按路径去重） */
  notes: number;
  /** 非法段条数（每段一条） */
  segments: number;
  /** 整批问题的稳定签名：同一批内容无论顺序如何都得到同一个值 */
  signature: string;
}

/** 把一批非法段压成「笔记数 / 条数 / 签名」。空批 → 0/0/空签名。 */
export function summarizeExistIssues(issues: ExistIssue[]): ExistIssueSummary {
  const paths = new Set<string>();
  const rows: string[] = [];
  for (const it of issues) {
    paths.add(it.path);
    rows.push([it.path, it.index, it.segment, it.reason].join("\u0001"));
  }
  // 排序后再拼：重建时遍历顺序可能变化，但同一批问题必须得到同一个签名。
  rows.sort();
  return { notes: paths.size, segments: issues.length, signature: rows.join("\u0002") };
}

/** 「同一批问题只提示一次」的闸门。
 *
 *  只记签名、不落盘：插件重载 = 新会话，会再提示一次。
 *  批内容变化（新增 / 修复掉部分条目）视为新批，会再提示一次——用户看到的仍是真实问题。
 */
export class ExistNoticeGate {
  private seen = new Set<string>();

  /** true = 这批问题本会话内第一次见到，调用方可以弹一次提示。 */
  shouldAnnounce(issues: ExistIssue[]): boolean {
    const { signature } = summarizeExistIssues(issues);
    if (!signature) return false;
    if (this.seen.has(signature)) return false;
    this.seen.add(signature);
    return true;
  }
}

/** 状态栏 item 文案：笔记数、条数、其余段照常生效。 */
export function existStatusText(s: ExistIssueSummary): string {
  return `方舆：存在: ${s.segments} 条读不出来（${s.notes} 篇笔记，其余段照常生效）`;
}

/** 首次提示的 Notice 文案：说清影响面，并指向已有健康页入口。 */
export function existNoticeText(s: ExistIssueSummary): string {
  return (
    `方舆：${s.notes} 篇笔记里有 ${s.segments} 条 存在: 段读不出来，这些段已忽略，其余段照常生效。\n` +
    `点状态栏这一项可打开数据健康页定位。`
  );
}
