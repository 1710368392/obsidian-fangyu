/** 旧格式读取：故事笔记 frontmatter 的 `轨道:` → v0 快照 → 统一内存模型。
 *
 *  这里刻意只用现有解析函数（`parseLanes` / `parseTimebase` / `parseYearRange`），
 *  保证特性开关关闭时读到的东西和当前版本一致。
 */

import { parseYearRange } from "../geo/year";
import { parseLanes } from "../scene/lanes";
import { parseTimebase } from "../scene/parse";
import { showIdForStoryPath } from "./id";
import type {
  LaneV1,
  LegacyShowSnapshotV0,
  MaterialKey,
  RangeV1,
  ShowV1,
  UnifiedShow,
} from "./types";
import { LEGACY_SCHEMA_VERSION } from "./version";

export interface LegacyShowInput {
  storyPath: string;
  name?: string;
  frontmatter: Record<string, unknown>;
  order?: number | null;
}

function basenameWithoutMd(path: string): string {
  const base = path.replace(/\\/g, "/").split("/").pop() ?? path;
  return base.replace(/\.md$/i, "");
}

function rangeFromFrontmatter(fm: Record<string, unknown>): RangeV1 | null {
  const raw = fm["存在"];
  if (raw == null || raw === "") return null;
  const r = parseYearRange(raw);
  if (r.start == null && r.end == null) return null;
  return {
    start: r.start,
    end: r.end,
    ...(r.fuzzyStart ? { fuzzyStart: true } : {}),
    ...(r.fuzzyEnd ? { fuzzyEnd: true } : {}),
  };
}

/** 把故事笔记 frontmatter 归一成 v0 快照；不写任何东西。 */
export function legacySnapshotFromFrontmatter(input: LegacyShowInput): LegacyShowSnapshotV0 {
  const fm = input.frontmatter ?? {};
  const lanes = parseLanes(fm["轨道"] ?? fm.tracks);
  return {
    schemaVersion: LEGACY_SCHEMA_VERSION as 0,
    storyPath: input.storyPath,
    name: (input.name ?? "").trim() || basenameWithoutMd(input.storyPath),
    order: input.order ?? null,
    timebaseSecondsPerYear: parseTimebase(fm["时基"]),
    range: rangeFromFrontmatter(fm),
    lanes,
  };
}

/** v0 快照 → v1 演出。纯函数；迁移步骤就是调它。 */
export function legacySnapshotToV1(snapshot: LegacyShowSnapshotV0): ShowV1 {
  const id = showIdForStoryPath(snapshot.storyPath);
  const lanes: LaneV1[] = snapshot.lanes.map((keys, laneIndex) => ({
    id: `lane-${laneIndex + 1}`,
    clips: keys.map((key) => ({
      // 旧格式全局去重，key 本身在旧库里唯一；用它派生稳定片段 id。
      id: `lg:${key}`,
      key: key as MaterialKey,
      range: null,
    })),
  }));
  return {
    schemaVersion: 1,
    kind: "fangyu.show",
    id,
    storyPath: snapshot.storyPath,
    name: snapshot.name,
    timebase:
      snapshot.timebaseSecondsPerYear != null
        ? { mode: "fixed", secondsPerYear: snapshot.timebaseSecondsPerYear }
        : null,
    range: snapshot.range,
    lanes,
    chapters: [],
    faces: [],
    routeBranches: [],
    ai: { narrative: { enabled: false }, music: { enabled: false } },
  };
}

/** 旧格式读取入口：返回统一内存模型，schemaVersion 固定为 0。 */
export function readLegacyShow(input: LegacyShowInput): UnifiedShow {
  const snapshot = legacySnapshotFromFrontmatter(input);
  const show = legacySnapshotToV1(snapshot);
  return {
    schemaVersion: LEGACY_SCHEMA_VERSION as 0,
    sourceFormat: "legacy",
    id: show.id,
    storyPath: show.storyPath,
    name: show.name,
    order: snapshot.order,
    timebase: snapshot.timebaseSecondsPerYear != null ? show.timebase : null,
    range: show.range,
    lanes: show.lanes,
    chapters: show.chapters ?? [],
    faces: [],
    routeBranches: [],
    ai: show.ai ?? null,
  };
}