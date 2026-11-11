/** 批量表 → 图数据的写入通道（P0-1 最后一段，2026-11-11）
 *
 *  批量表能改的字段里，只有下面这些在图数据里有对应位置：
 *    存在 → span（单段 / 多段）
 *    颜色 / 形状 / 大小 / 透明度 / 字号 / 图标 → look（逐点合并，不整块覆盖）
 *  **换层（layer）与改类型（type）不在此列**：换层改的是图层面板的成员表与笔记 `图层:`，
 *  改类型是笔记语义；这两项继续走笔记路径，调用方要提示用户「这一批仍有改动写进了笔记」。
 *
 *  本模块只做「转换 + 一次写入」，不碰 UI：批量面板的预览 / 结果表 / 整批撤销仍是原有那一套，
 *  接进来要单独一轮（需要构造 ApplyResult 并复用 pushOp 的快照恢复）。
 */

import type { App } from "obsidian";
import type { PlaceChangeSet } from "./patchNotes";
import { parseExistSpans } from "../core/geo/year";
import { writeEarthPoints, parseEarthBody, readEarthSnapshot } from "../store/earthWriter";
import { findEarthPointId } from "../write/placeCoordWrite";
import type { EarthDoc, EarthSnapshot, PointChanges } from "../store/earthGuard";

/** 图数据能承载的样式字段；与 YAML look 的键一一对应。 */
export const LOOK_KEYS = ["color", "shape", "size", "opacity", "labelSize", "icon"] as const;

export interface EarthBatchRow {
  path: string;
}

export interface BuildEarthChangesResult {
  changes: PointChanges;
  /** 图数据里找不到的点 / 没有任何可写字段的点 */
  skipped: string[];
  /** 这一批里图数据接不住的字段（layer / type），调用方据此提示 */
  unsupported: string[];
  error?: string;
}

/** 纯函数：把批量改动翻成 points[] 补丁。逐点合并 look，避免整块覆盖冲掉别的样式。 */
export function buildEarthChanges(
  doc: EarthDoc,
  rows: EarthBatchRow[],
  change: PlaceChangeSet
): BuildEarthChangesResult {
  const unsupported: string[] = [];
  if (change.layer) unsupported.push("layer");
  if (change.type) unsupported.push("type");

  let spanValue: unknown = undefined;
  if (change.exists) {
    if (change.exists.mode === "clear") {
      spanValue = null;
    } else {
      const parsed = parseExistSpans(String(change.exists.value));
      if (parsed.issues.length || !parsed.spans.length) {
        return { changes: {}, skipped: rows.map((r) => r.path), unsupported, error: "存在值读不出年份" };
      }
      spanValue =
        parsed.spans.length === 1
          ? [parsed.spans[0].start, parsed.spans[0].end]
          : parsed.spans.map((s) => [s.start, s.end]);
    }
  }

  const changes: PointChanges = {};
  const skipped: string[] = [];

  for (const row of rows) {
    const id = findEarthPointId(doc, row.path);
    if (!id) {
      skipped.push(row.path);
      continue;
    }
    const point = doc.points.find((p) => p.id === id) as Record<string, unknown> | undefined;
    const fields: Record<string, unknown> = {};

    if (spanValue !== undefined) fields.span = spanValue;

    const look = { ...((point?.look && typeof point.look === "object" ? point.look : {}) as Record<string, unknown>) };
    let lookTouched = false;
    for (const key of LOOK_KEYS) {
      const op = change[key];
      if (!op) continue;
      lookTouched = true;
      if (op.mode === "clear") delete look[key];
      else look[key] = op.value;
    }
    if (lookTouched) fields.look = look;

    if (Object.keys(fields).length) changes[id] = fields;
    else skipped.push(row.path);
  }

  return { changes, skipped, unsupported };
}

export interface EarthBatchResult {
  ok: boolean;
  reason?: string;
  written: number;
  skipped: string[];
  unsupported: string[];
  /** 写前的图数据原文：整批撤销时原样写回，不用逐点反算 */
  beforeText: string | null;
  afterSnapshot: EarthSnapshot | null;
}

/** 一次写入整批改动；失败不动盘。返回写前原文，供整批撤销直接恢复。 */
export async function applyBatchToEarth(
  app: App,
  rows: EarthBatchRow[],
  change: PlaceChangeSet,
  before?: EarthSnapshot | null
): Promise<EarthBatchResult> {
  const snap = before ?? (await readEarthSnapshot(app));
  if (!snap) {
    return { ok: false, reason: "找不到图数据文件", written: 0, skipped: [], unsupported: [], beforeText: null, afterSnapshot: null };
  }
  const built = buildEarthChanges(parseEarthBody(snap.text), rows, change);
  if (built.error) {
    return { ok: false, reason: built.error, written: 0, skipped: built.skipped, unsupported: built.unsupported, beforeText: null, afterSnapshot: null };
  }
  const ids = Object.keys(built.changes);
  if (!ids.length) {
    return { ok: false, reason: "没有可写进图数据的改动", written: 0, skipped: built.skipped, unsupported: built.unsupported, beforeText: null, afterSnapshot: null };
  }
  const result = await writeEarthPoints(app, built.changes, before);
  if (!result?.wrote) {
    return { ok: false, reason: "写图数据失败", written: 0, skipped: built.skipped, unsupported: built.unsupported, beforeText: null, afterSnapshot: null };
  }
  const fresh = await readEarthSnapshot(app);
  return {
    ok: true,
    written: ids.length,
    skipped: built.skipped,
    unsupported: built.unsupported,
    beforeText: snap.text,
    afterSnapshot: fresh,
  };
}
