/** 拖点改坐标的写侧分流（P0-1 第三批，2026-11-11）
 *
 *  开关关 → 调用方继续走原来的 `patchNote + rewriteCoord`（写笔记 frontmatter）。
 *  开关开 → 这里把 WGS-84 坐标写进 `方舆/earth.yaml`，笔记一个字不动。
 *
 *  口径：
 *  ① earth.yaml 的 `at` 是 `[经度, 纬度]`、WGS-84，渲染坐标由读侧现算 GCJ-02；
 *  ② 按 `note === Place.path` 找点位 id（与 earthStore.applyEarthPoints 同一套匹配）；
 *  ③ 读侧快照从 PlaceIndex 带过来，写前比对才真的能发现外部改动；
 *  ④ 图片世界的百分比坐标（px/py）不属于地球图，**不切**，仍写笔记。
 */

import type { App } from "obsidian";
import {
  readEarthSnapshot,
  parseEarthBody,
  writeEarthPoints,
  ensureEarthPointForNote,
  type EnsureEarthResult,
} from "../store/earthWriter";
import { earthPointFromPlace } from "../store/earthStore";
import type { EarthDoc, EarthSnapshot, PointChanges } from "../store/earthGuard";
import type { Place } from "../index/placeIndex";

/** 纯函数：按笔记路径找图数据里的点位 id。 */
export function findEarthPointId(doc: EarthDoc | null, path: string): string | null {
  if (!doc || !Array.isArray(doc.points) || !path) return null;
  const key = path.replace(/\\/g, "/");
  const hit = doc.points.find((p) => p && typeof p.note === "string" && p.note.replace(/\\/g, "/") === key);
  return hit?.id ?? null;
}

/** 纯函数：一次坐标改动对应到 points[] 的补丁。 */
export function coordChangesFor(id: string, lat: number, lng: number): PointChanges {
  return { [id]: { at: [lng, lat] } };
}

/** 通用字段写入：坐标 / 层级 / 权重 走同一套「比对 → 留底 → 按点合并」。 */
export async function writePlaceFields(
  app: App,
  path: string,
  fields: Record<string, unknown>,
  before?: EarthSnapshot | null
): Promise<EarthSnapshot | null> {
  const snap = before ?? (await readEarthSnapshot(app));
  if (!snap) return null;
  const id = findEarthPointId(parseEarthBody(snap.text), path);
  if (!id) return null;

  // 带上读侧快照：prepareEarthWrite 会重新读一次并比对，不一致就留底再合并。
  const result = await writeEarthPoints(app, { [id]: fields }, before);
  if (!result?.wrote) return null;
  // 返回写后的新快照：调用方必须回写 index.earthSnapshot，
  // 否则下一次写入还拿旧快照比对，会被自己刚写的文件误判成「外部改动」。
  return readEarthSnapshot(app);
}

/** 图数据里没有这个点时补一条（只增不改已有字段）；有就原样返回。 */
export async function ensureEarthPointForPlace(
  app: App,
  place: Place,
  before?: EarthSnapshot | null
): Promise<EnsureEarthResult> {
  const snap = before ?? (await readEarthSnapshot(app));
  if (!snap) return { snapshot: null, created: false, result: null };
  const doc = parseEarthBody(snap.text);
  const ids = (Array.isArray(doc.points) ? doc.points : [])
    .map((p) => (typeof p?.id === "string" ? p.id : ""))
    .filter(Boolean);
  const point = earthPointFromPlace(place, ids);
  return ensureEarthPointForNote(app, { note: place.path, point }, snap);
}

/** 笔记侧样式操作的宽松形态（与 PlaceAppearanceOp 结构兼容，避免本模块 import obsidian）。 */
export interface LookOpLike {
  kind: "replace" | "patch" | "icon";
  style?: Record<string, unknown> | null;
  patch?: Record<string, unknown>;
  icon?: string | null;
  clearTopIcon?: boolean;
}

/** 把样式操作翻成 YAML 的 look 块：replace 整体换、patch 逐字段（null 删键）、icon 只动图标。
 *  `look` 是一整块，绝不能拿一个字段的 patch 去整块覆盖，否则颜色图标互相冲掉。 */
export function lookFromOp(current: Record<string, unknown>, op: LookOpLike): Record<string, unknown> | null {
  if (op.kind === "replace") return op.style ? { ...op.style } : null;
  const next: Record<string, unknown> = { ...current };
  if (op.kind === "icon") {
    if (op.icon == null) delete next.icon;
    else next.icon = op.icon;
    return next;
  }
  for (const [k, v] of Object.entries(op.patch ?? {})) {
    if (v === null || v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** 读某点当前的 look：undefined = 图数据里没有这个点；null = 有但没写样式。 */
export async function readEarthLook(
  app: App,
  path: string,
  before?: EarthSnapshot | null
): Promise<Record<string, unknown> | null | undefined> {
  const snap = before ?? (await readEarthSnapshot(app));
  if (!snap) return undefined;
  const doc = parseEarthBody(snap.text);
  const id = findEarthPointId(doc, path);
  if (!id) return undefined;
  const point = doc.points.find((x) => x.id === id) as Record<string, unknown> | undefined;
  const look = point?.look;
  return look && typeof look === "object" ? (look as Record<string, unknown>) : null;
}

/** 写 look 块：null = 清空（还原图层默认）。 */
export async function writePlaceLook(
  app: App,
  path: string,
  look: Record<string, unknown> | null,
  before?: EarthSnapshot | null
): Promise<EarthSnapshot | null> {
  return writePlaceFields(app, path, { look }, before);
}

/** 拖点改坐标：`at` 是 [经度, 纬度] 的 WGS-84。 */
export async function writePlaceCoord(
  app: App,
  path: string,
  lat: number,
  lng: number,
  before?: EarthSnapshot | null
): Promise<EarthSnapshot | null> {
  return writePlaceFields(app, path, { at: [lng, lat] }, before);
}
