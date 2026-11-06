/**
 * 批量编辑的「预览 → 逐文件重读 → 只改目标字段 → 重读校验 → 整批撤销」管线。
 *
 * IO 由调用方注入（Obsidian 用 vault.read / vault.modify，测试用内存 fs），
 * 这样冲突跳过、字节级回滚都能在单测里直接验证。
 */

import type { FieldDiff, PlaceChangeSet, RouteChangeSet } from "./patchNotes";
import { parseExistSpans } from "../core/geo/year";
import {
  patchPlaceRaw,
  patchRouteRaw,
  placeDiffs,
  routeDiffs,
  validatePlaceChange,
  validateRouteChange,
} from "./patchNotes";
import type { PlaceRow, RouteRow } from "./rowModel";

export interface FileIO {
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
}

export type BatchKind = "places" | "routes";

export interface BatchRequest {
  kind: BatchKind;
  rows: (PlaceRow | RouteRow)[];
  placeChange?: PlaceChangeSet;
  routeChange?: RouteChangeSet;
}

export interface RowPlan {
  key: string;
  path: string;
  name: string;
  kind: BatchKind;
  fields: FieldDiff[];
  /** 跳过原因（含「值未变化」） */
  blocked?: string;
  changed: boolean;
}

export interface PlannedFile {
  path: string;
  before: string;
  after: string;
  rowKeys: string[];
}

export interface PreviewResult {
  rows: RowPlan[];
  files: PlannedFile[];
  noteCount: number;
  fieldCount: number;
  skippedRows: number;
  /** 全局非法值：非空时不允许进入写入 */
  errors: string[];
}

function sourcePath(row: PlaceRow | RouteRow): string {
  return row.kind === "place" ? row.path : row.writePath;
}

function rowDiff(row: PlaceRow | RouteRow, req: BatchRequest): FieldDiff[] {
  if (req.kind === "places") return placeDiffs(row as PlaceRow, req.placeChange ?? {});
  return routeDiffs(row as RouteRow, req.routeChange ?? {});
}

function rowPatch(raw: string, row: PlaceRow | RouteRow, req: BatchRequest): { raw: string; blocked?: string } {
  if (req.kind === "places") return patchPlaceRaw(raw, row as PlaceRow, req.placeChange ?? {});
  return patchRouteRaw(raw, row as RouteRow, req.routeChange ?? {});
}

/** 多段合并护栏：默认不把多段压成单段；勾选 allowCollapse 才放行。 */
function collapseBlocked(row: PlaceRow | RouteRow, req: BatchRequest): string | null {
  if (req.kind !== "places") return null;
  const p = row as PlaceRow;
  const change = req.placeChange;
  if (!change?.exists || change.exists.mode !== "set" || !p.multi) return null;
  const spans = parseExistSpans(String(change.exists.value)).spans;
  if (spans.length <= 1 && !change.allowCollapse) {
    return "多段存在不能批量压成单段（需在批量面板勾选「允许合并为单段」）";
  }
  return null;
}

export async function previewBatch(req: BatchRequest, io: FileIO): Promise<PreviewResult> {
  const errors =
    req.kind === "places"
      ? validatePlaceChange(req.placeChange ?? {})
      : validateRouteChange(req.routeChange ?? {});
  if (errors.length) {
    return { rows: [], files: [], noteCount: 0, fieldCount: 0, skippedRows: req.rows.length, errors };
  }

  // 按文件分组；同一文件在预览阶段只读一次
  const groups = new Map<string, { rows: (PlaceRow | RouteRow)[]; before: string }>();
  for (const row of req.rows) {
    const path = sourcePath(row);
    const g = groups.get(path);
    if (g) g.rows.push(row);
    else groups.set(path, { rows: [row], before: "" });
  }

  const plans: RowPlan[] = [];
  const files: PlannedFile[] = [];

  for (const [path, group] of groups) {
    let before = "";
    let readError: string | null = null;
    try {
      before = await io.read(path);
    } catch (err) {
      readError = `读不到文件：${(err as Error)?.message ?? String(err)}`;
    }
    if (readError) {
      for (const row of group.rows) {
        plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: [], blocked: readError, changed: false });
      }
      continue;
    }

    let working = before;
    const changedKeys: string[] = [];
    for (const row of group.rows) {
      const diffs = rowDiff(row, req);
      if (!diffs.length) {
        plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: [], blocked: "值未变化", changed: false });
        continue;
      }
      const collapse = collapseBlocked(row, req);
      if (collapse) {
        plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: diffs, blocked: collapse, changed: false });
        continue;
      }
      const result = rowPatch(working, row, req);
      if (result.blocked) {
        plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: diffs, blocked: result.blocked, changed: false });
        continue;
      }
      if (result.raw === working) {
        plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: [], blocked: "写回后与原文相同", changed: false });
        continue;
      }
      working = result.raw;
      changedKeys.push(row.key);
      plans.push({ key: row.key, path, name: row.name, kind: req.kind, fields: diffs, changed: true });
    }

    if (working !== before) {
      files.push({ path, before, after: working, rowKeys: changedKeys });
    }
  }

  const fieldCount = plans.filter((p) => p.changed).reduce((n, p) => n + p.fields.length, 0);
  return {
    rows: plans,
    files,
    noteCount: files.length,
    fieldCount,
    skippedRows: plans.filter((p) => !p.changed).length,
    errors: [],
  };
}

export type ApplyStatus = "written" | "conflict" | "failed" | "blocked" | "unchanged";

export interface ApplyRowResult extends RowPlan {
  status: ApplyStatus;
  reason?: string;
}

export interface AppliedFile {
  path: string;
  before: string;
  after: string;
  rowKeys: string[];
}

export interface ApplyResult {
  written: number;
  skipped: number;
  failed: number;
  rows: ApplyRowResult[];
  files: AppliedFile[];
  /** 冲突导致的跳过（Notice 用） */
  conflictRows: number;
  conflictFiles: string[];
}

export async function applyPreview(preview: PreviewResult, io: FileIO): Promise<ApplyResult> {
  const byKey = new Map<string, ApplyRowResult>();
  for (const p of preview.rows) {
    byKey.set(p.key, { ...p, status: p.changed ? "blocked" : p.blocked === "值未变化" ? "unchanged" : "blocked", reason: p.blocked });
  }

  const files: AppliedFile[] = [];
  const conflictFiles: string[] = [];
  let conflictRows = 0;

  for (const file of preview.files) {
    let current: string;
    try {
      current = await io.read(file.path);
    } catch (err) {
      for (const key of file.rowKeys) {
        const r = byKey.get(key)!;
        r.status = "failed";
        r.reason = `写入前重读失败：${(err as Error)?.message ?? String(err)}`;
      }
      continue;
    }
    if (current !== file.before) {
      conflictFiles.push(file.path);
      conflictRows += file.rowKeys.length;
      for (const key of file.rowKeys) {
        const r = byKey.get(key)!;
        r.status = "conflict";
        r.reason = "文件内容已变（预览之后被其它编辑 / 设备改过），已跳过";
      }
      continue;
    }
    try {
      await io.write(file.path, file.after);
    } catch (err) {
      for (const key of file.rowKeys) {
        const r = byKey.get(key)!;
        r.status = "failed";
        r.reason = `写入失败：${(err as Error)?.message ?? String(err)}`;
      }
      continue;
    }
    let back: string;
    try {
      back = await io.read(file.path);
    } catch (err) {
      for (const key of file.rowKeys) {
        const r = byKey.get(key)!;
        r.status = "failed";
        r.reason = `写入后重读失败：${(err as Error)?.message ?? String(err)}`;
      }
      continue;
    }
    if (back !== file.after) {
      for (const key of file.rowKeys) {
        const r = byKey.get(key)!;
        r.status = "failed";
        r.reason = "写入后重读校验不一致（可能被外部写入）";
      }
      continue;
    }
    files.push({ path: file.path, before: file.before, after: file.after, rowKeys: file.rowKeys });
    for (const key of file.rowKeys) {
      const r = byKey.get(key)!;
      r.status = "written";
      r.reason = undefined;
    }
  }

  const rows = [...byKey.values()];
  const written = rows.filter((r) => r.status === "written").length;
  const failed = rows.filter((r) => r.status === "failed").length;
  const skipped = rows.length - written - failed;
  return { written, skipped, failed, rows, files, conflictRows, conflictFiles };
}

export type RestoreTarget = "before" | "after";

export interface RestoreResult {
  written: number;
  skipped: number;
  failed: number;
  items: { path: string; action: "written" | "skipped" | "failed"; reason?: string }[];
}

/**
 * 整批撤销 / 重做：只覆盖「当前内容还等于我们上一次写下的内容」的文件。
 * 若批量写之后又被外部改过，跳过该文件，不覆盖别人的改动。
 */
export async function restoreAppliedFiles(
  files: AppliedFile[],
  io: FileIO,
  target: RestoreTarget
): Promise<RestoreResult> {
  const items: RestoreResult["items"] = [];
  let written = 0;
  let skipped = 0;
  let failed = 0;
  for (const file of files) {
    const expected = target === "before" ? file.after : file.before;
    const desired = target === "before" ? file.before : file.after;
    let current: string;
    try {
      current = await io.read(file.path);
    } catch (err) {
      failed++;
      items.push({ path: file.path, action: "failed", reason: `读不到文件：${(err as Error)?.message ?? String(err)}` });
      continue;
    }
    if (current !== expected) {
      skipped++;
      items.push({ path: file.path, action: "skipped", reason: "文件在批量写之后又被改过，未覆盖" });
      continue;
    }
    try {
      await io.write(file.path, desired);
      const back = await io.read(file.path);
      if (back !== desired) {
        failed++;
        items.push({ path: file.path, action: "failed", reason: "恢复后重读校验不一致" });
        continue;
      }
      written++;
      items.push({ path: file.path, action: "written" });
    } catch (err) {
      failed++;
      items.push({ path: file.path, action: "failed", reason: `写入失败：${(err as Error)?.message ?? String(err)}` });
    }
  }
  return { written, skipped, failed, items };
}
