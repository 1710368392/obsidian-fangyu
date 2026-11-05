/** 索引文件：id 映射的显式维护 + 多设备冲突诊断。
 *
 *  索引只存「顺序 + 故事路径↔演出 id 映射 + 诊断字段」，不存演出内容。
 *  这一层不做自动合并，也不写文件：只把冲突变成结构化告警，交给上层提示用户。
 */

import { normalizeStoryPath } from "./id";
import type { ShowIndexV1, ShowRefV1 } from "./types";
import { parseShowIndexLenient } from "./v1";

export type IndexIssueCode =
  | "invalid-index"
  | "duplicate-order-id"
  | "orphan-order-id"
  | "unindexed-show"
  | "orphan-story-map"
  | "show-not-mapped"
  | "story-id-mismatch"
  | "story-id-shared"
  | "revision-regressed"
  | "same-revision-divergent-order"
  | "mapping-missing"
  | "path-already-mapped"
  | "invalid-show"
  | "story-without-show";

export interface IndexIssue {
  code: IndexIssueCode;
  severity: "warning" | "error";
  message: string;
  showId?: string;
  storyPath?: string;
}

/** 调用方上次看到的索引状态；只带诊断字段与顺序。 */
export interface IndexMeta {
  revision?: number;
  updatedAt?: string;
  showOrder?: string[];
}

export interface DiagnoseShowIndexInput {
  raw: unknown;
  /** 已读到的演出文件；不给就只能查索引自身的自洽性。 */
  shows?: ShowRefV1[];
  /** 本地上次看到的索引状态；用于发现「远端回退」与「同版本分叉」。 */
  previous?: IndexMeta | null;
}

export interface IndexDiagnosis {
  /** 解析成功时的索引；失败为 null。原样返回，不做修复。 */
  index: ShowIndexV1 | null;
  issues: IndexIssue[];
  /** 可继续沿用的顺序：去重、保留缺失条目、补齐未入索引的演出，不静默丢任何 id。 */
  effectiveOrder: string[];
  /** 调用方能不能直接采用这份索引；false = 只告警、不要覆盖本地状态。 */
  accept: boolean;
}

function dedupe(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** 诊断一份索引：孤儿、未入索引、映射不一致、版本回退/分叉。
 *
 *  原则：**保内容、报冲突、不静默丢顺序**——任何 id 都不会被这里删掉。 */
export function diagnoseShowIndex(input: DiagnoseShowIndexInput): IndexDiagnosis {
  let parsed: ReturnType<typeof parseShowIndexLenient>;
  try {
    parsed = parseShowIndexLenient(input.raw);
  } catch (e) {
    return {
      index: null,
      issues: [
        {
          code: "invalid-index",
          severity: "error",
          message: `演出索引无法解析：${e instanceof Error ? e.message : String(e)}`,
        },
      ],
      effectiveOrder: [],
      accept: false,
    };
  }

  const { index, duplicateIds } = parsed;
  const issues: IndexIssue[] = [];
  const shows = input.shows ?? [];
  const catalog = new Map(shows.map((s) => [s.id, s]));
  const indexOrder = dedupe(index.showOrder);

  for (const id of duplicateIds) {
    issues.push({
      code: "duplicate-order-id",
      severity: "warning",
      message: `顺序里重复出现演出 ${id}，已按首次位置去重，条目未删除`,
      showId: id,
    });
  }

  if (shows.length) {
    for (const id of indexOrder) {
      if (!catalog.has(id)) {
        issues.push({
          code: "orphan-order-id",
          severity: "warning",
          message: `索引里的演出 ${id} 没有对应文件（疑似孤儿），已保留其顺序位置`,
          showId: id,
        });
      }
    }
  }

  const storyMap = index.storyMap ?? {};
  const pathsById = new Map<string, string[]>();
  for (const [path, id] of Object.entries(storyMap)) {
    const list = pathsById.get(id) ?? [];
    list.push(path);
    pathsById.set(id, list);
    const ref = catalog.get(id);
    if (!shows.length) continue;
    if (!ref) {
      issues.push({
        code: "orphan-story-map",
        severity: "warning",
        message: `映射 ${path} → ${id} 没有对应演出文件（疑似孤儿）`,
        showId: id,
        storyPath: path,
      });
    } else if (ref.storyPath && normalizeStoryPath(ref.storyPath) !== path) {
      issues.push({
        code: "story-id-mismatch",
        severity: "warning",
        message: `映射说 ${path} 是演出 ${id}，但文件里的 storyPath 是 ${ref.storyPath}`,
        showId: id,
        storyPath: path,
      });
    }
  }
  for (const [id, paths] of pathsById) {
    if (paths.length > 1) {
      issues.push({
        code: "story-id-shared",
        severity: "error",
        message: `多个故事路径映射到同一个演出 ${id}: ${paths.join(" / ")}`,
        showId: id,
      });
    }
  }

  /* 顺序：索引顺序优先；不采用（accept=false）时以本地记忆的顺序优先，再把远端多出的接在后面。 */
  const previousOrder = input.previous?.showOrder ? dedupe(input.previous.showOrder) : null;
  let accept = true;
  const curRev = index.revision;
  const prevRev = input.previous?.revision;
  if (input.previous && curRev != null && prevRev != null) {
    if (curRev < prevRev) {
      accept = false;
      issues.push({
        code: "revision-regressed",
        severity: "error",
        message: `索引 revision 从 ${prevRev} 退回 ${curRev}（疑似同步覆盖），不要用它覆盖本地顺序`,
      });
    } else if (curRev === prevRev && previousOrder && !sameOrder(indexOrder, previousOrder)) {
      accept = false;
      issues.push({
        code: "same-revision-divergent-order",
        severity: "error",
        message: `索引 revision 同为 ${curRev}，但顺序与本地记忆不一致（疑似多设备分叉）`,
      });
    }
  }

  const effectiveOrder = accept
    ? [...indexOrder]
    : dedupe([...(previousOrder ?? indexOrder), ...indexOrder]);

  for (const s of shows) {
    if (!indexOrder.includes(s.id)) {
      issues.push({
        code: "unindexed-show",
        severity: "warning",
        message: `演出 ${s.id} 有文件但不在顺序里，已追加到末尾`,
        showId: s.id,
        storyPath: s.storyPath,
      });
    }
    if (s.storyPath && !storyMap[normalizeStoryPath(s.storyPath)]) {
      issues.push({
        code: "show-not-mapped",
        severity: "warning",
        message: `演出 ${s.id} 没有故事路径映射（疑似孤儿），其 id 无法在改名后稳定`,
        showId: s.id,
        storyPath: s.storyPath,
      });
    }
    if (!effectiveOrder.includes(s.id)) effectiveOrder.push(s.id);
  }

  return { index, issues, effectiveOrder, accept };
}

function sameOrder(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((id, i) => id === b[i]);
}

export interface MoveStoryPathResult {
  ok: boolean;
  /** 成功 = 已更新映射的新索引；失败 = 原索引原样返回。 */
  index: ShowIndexV1;
  issue?: IndexIssue;
}

/** 显式「路径变更」入口：由上层在 rename / move 事件里调用。
 *
 *  只改 `storyMap` 的键并递增 `revision`，**不重算 id**：演出 id 一旦分配就跟着演出走。
 *  映射缺失时拒绝处理（返回 issue），绝不静默新建一条演出。 */
export function moveStoryPath(
  index: ShowIndexV1,
  fromPath: string,
  toPath: string,
  opts: { showId?: string; shows?: ShowRefV1[] } = {}
): MoveStoryPathResult {
  const from = normalizeStoryPath(fromPath);
  const to = normalizeStoryPath(toPath);
  if (!from || !to) {
    return {
      ok: false,
      index,
      issue: { code: "mapping-missing", severity: "error", message: "路径不能为空" },
    };
  }
  if (from === to) return { ok: true, index };

  const map = index.storyMap ?? {};
  const id =
    map[from] ?? opts.showId ?? opts.shows?.find((s) => s.storyPath && normalizeStoryPath(s.storyPath) === from)?.id;
  if (!id) {
    return {
      ok: false,
      index,
      issue: {
        code: "mapping-missing",
        severity: "error",
        message: `索引里没有 ${from} 的演出 id，拒绝凭路径新建演出（疑似孤儿，需先确认）`,
        storyPath: from,
      },
    };
  }

  const occupied = map[to];
  if (occupied && occupied !== id) {
    return {
      ok: false,
      index,
      issue: {
        code: "path-already-mapped",
        severity: "error",
        message: `${to} 已经映射到另一个演出 ${occupied}，不能把 ${id} 合并进去`,
        showId: id,
        storyPath: to,
      },
    };
  }

  const storyMap: Record<string, string> = { ...map };
  delete storyMap[from];
  storyMap[to] = id;
  return {
    ok: true,
    index: { ...index, storyMap, revision: (index.revision ?? 0) + 1 },
  };
}
