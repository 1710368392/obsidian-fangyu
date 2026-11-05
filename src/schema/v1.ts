/** 新格式解析：`方舆/演出/*.json` 与 `index.json`。
 *
 *  只读骨架：解析、校验、归一成 `UnifiedShow`；不写文件、不碰库。
 *  留位字段只做「保形」——校验到能安全保存的深度，读取端不消费。
 */

import type {
  AiHooksV1,
  ChapterV1,
  ClipKeyframeV1,
  ClipV1,
  FaceGeometryV1,
  LaneV1,
  RangeV1,
  RouteBranchV1,
  ShowIndexV1,
  ShowV1,
  TimebaseV1,
  UnifiedShow,
} from "./types";
import { normalizeStoryPath } from "./id";
import { CURRENT_SCHEMA_VERSION, SchemaVersionError } from "./version";

export class SchemaDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaDataError";
  }
}

function fail(path: string, msg: string): never {
  throw new SchemaDataError(`${path}: ${msg}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function requireString(v: unknown, path: string): string {
  if (typeof v !== "string" || !v.trim()) fail(path, "必须是非空字符串");
  return v;
}

function optionalBoolean(v: unknown, path: string): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") fail(path, "必须是布尔值");
  return v;
}

function parseRange(v: unknown, path: string, optional: boolean): RangeV1 | null {
  if (v == null) {
    if (optional) return null;
    fail(path, "缺少区间");
  }
  if (!isObject(v)) fail(path, "区间必须是对象");
  const start = v.start;
  const end = v.end;
  if (start !== null && !(typeof start === "number" && Number.isFinite(start))) {
    fail(`${path}.start`, "必须是数字或 null");
  }
  if (end !== null && !(typeof end === "number" && Number.isFinite(end))) {
    fail(`${path}.end`, "必须是数字或 null");
  }
  const out: RangeV1 = { start: start as number | null, end: end as number | null };
  if (optionalBoolean(v.fuzzyStart, `${path}.fuzzyStart`)) out.fuzzyStart = true;
  if (optionalBoolean(v.fuzzyEnd, `${path}.fuzzyEnd`)) out.fuzzyEnd = true;
  return out;
}

function parseTimebase(v: unknown, path: string): TimebaseV1 | null {
  if (v == null) return null;
  if (!isObject(v)) fail(path, "时基必须是对象或 null");
  if (v.mode !== "fixed") fail(`${path}.mode`, `只支持 "fixed"`);
  const n = v.secondsPerYear;
  if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) {
    fail(`${path}.secondsPerYear`, "必须是大于 0 的数字");
  }
  return { mode: "fixed", secondsPerYear: n };
}

function parseKeyframe(v: unknown, path: string): ClipKeyframeV1 {
  if (!isObject(v)) fail(path, "关键帧必须是对象");
  const at = v.at;
  if (typeof at !== "number" || !Number.isFinite(at) || at < 0 || at > 1) {
    fail(`${path}.at`, "必须是 0..1 的数字");
  }
  const out: ClipKeyframeV1 = { at };
  if (v.opacity !== undefined) {
    if (typeof v.opacity !== "number" || !Number.isFinite(v.opacity)) fail(`${path}.opacity`, "必须是数字");
    out.opacity = v.opacity;
  }
  if (v.scale !== undefined) {
    if (typeof v.scale !== "number" || !Number.isFinite(v.scale)) fail(`${path}.scale`, "必须是数字");
    out.scale = v.scale;
  }
  if (v.x !== undefined) {
    if (typeof v.x !== "number" || !Number.isFinite(v.x)) fail(`${path}.x`, "必须是数字");
    out.x = v.x;
  }
  if (v.y !== undefined) {
    if (typeof v.y !== "number" || !Number.isFinite(v.y)) fail(`${path}.y`, "必须是数字");
    out.y = v.y;
  }
  if (v.easing !== undefined) out.easing = requireString(v.easing, `${path}.easing`);
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseClip(v: unknown, path: string): ClipV1 {
  if (!isObject(v)) fail(path, "片段必须是对象");
  const id = requireString(v.id, `${path}.id`);
  const key = requireString(v.key, `${path}.key`);
  if (!/^[a-z][a-z0-9_-]*:(.+)$/.test(key)) fail(`${path}.key`, "必须是 命名空间:标识");
  const out: ClipV1 = { id, key: key as ClipV1["key"] };
  if (v.range !== undefined) out.range = parseRange(v.range, `${path}.range`, true);
  const hidden = optionalBoolean(v.hidden, `${path}.hidden`);
  if (hidden !== undefined) out.hidden = hidden;
  if (v.keyframes !== undefined) {
    if (!Array.isArray(v.keyframes)) fail(`${path}.keyframes`, "必须是数组");
    out.keyframes = v.keyframes.map((k, i) => parseKeyframe(k, `${path}.keyframes[${i}]`));
  }
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseLane(v: unknown, path: string): LaneV1 {
  if (!isObject(v)) fail(path, "轨道必须是对象");
  const id = requireString(v.id, `${path}.id`);
  if (!Array.isArray(v.clips)) fail(`${path}.clips`, "必须是数组");
  const out: LaneV1 = {
    id,
    clips: v.clips.map((c, i) => parseClip(c, `${path}.clips[${i}]`)),
  };
  if (v.name !== undefined) out.name = requireString(v.name, `${path}.name`);
  const hidden = optionalBoolean(v.hidden, `${path}.hidden`);
  if (hidden !== undefined) out.hidden = hidden;
  if (v.nested !== undefined) {
    if (!Array.isArray(v.nested)) fail(`${path}.nested`, "必须是数组");
    out.nested = v.nested.map((n, i) => parseLane(n, `${path}.nested[${i}]`));
  }
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseChapter(v: unknown, path: string): ChapterV1 {
  if (!isObject(v)) fail(path, "章节必须是对象");
  const out: ChapterV1 = {
    id: requireString(v.id, `${path}.id`),
    range: parseRange(v.range, `${path}.range`, false) as RangeV1,
  };
  if (v.title !== undefined) out.title = requireString(v.title, `${path}.title`);
  if (v.textKey !== undefined) out.textKey = requireString(v.textKey, `${path}.textKey`) as ChapterV1["textKey"];
  if (v.laneId !== undefined) out.laneId = requireString(v.laneId, `${path}.laneId`);
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseFace(v: unknown, path: string): FaceGeometryV1 {
  if (!isObject(v)) fail(path, "面必须是对象");
  const id = requireString(v.id, `${path}.id`);
  if (!Array.isArray(v.rings)) fail(`${path}.rings`, "必须是数组");
  // 留位字段只校验到「rings 是数组」；环内坐标消费端尚未实现。
  const out: FaceGeometryV1 = { id, rings: v.rings as FaceGeometryV1["rings"] };
  if (v.key !== undefined) out.key = requireString(v.key, `${path}.key`) as FaceGeometryV1["key"];
  if (v.name !== undefined) out.name = requireString(v.name, `${path}.name`);
  if (v.holes !== undefined) {
    if (!Array.isArray(v.holes)) fail(`${path}.holes`, "必须是数组");
    out.holes = v.holes as FaceGeometryV1["holes"];
  }
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseBranch(v: unknown, path: string): RouteBranchV1 {
  if (!isObject(v)) fail(path, "分支必须是对象");
  if (typeof v.fromStopIndex !== "number" || !Number.isInteger(v.fromStopIndex) || v.fromStopIndex < 0) {
    fail(`${path}.fromStopIndex`, "必须是非负整数");
  }
  const out: RouteBranchV1 = {
    id: requireString(v.id, `${path}.id`),
    routeKey: requireString(v.routeKey, `${path}.routeKey`) as RouteBranchV1["routeKey"],
    fromStopIndex: v.fromStopIndex,
    branchKey: requireString(v.branchKey, `${path}.branchKey`) as RouteBranchV1["branchKey"],
  };
  if (v.label !== undefined) out.label = requireString(v.label, `${path}.label`);
  if (v.extensions !== undefined) {
    if (!isObject(v.extensions)) fail(`${path}.extensions`, "必须是对象");
    out.extensions = v.extensions;
  }
  return out;
}

function parseAi(v: unknown, path: string): AiHooksV1 | null {
  if (v == null) return null;
  if (!isObject(v)) fail(path, "ai 必须是对象或 null");
  const out: AiHooksV1 = {};
  for (const name of ["narrative", "music"] as const) {
    const hook = v[name];
    if (hook == null) continue;
    if (!isObject(hook)) fail(`${path}.${name}`, "必须是对象或 null");
    if (typeof hook.enabled !== "boolean") fail(`${path}.${name}.enabled`, "必须是布尔值");
    out[name] = hook as unknown as AiHooksV1[typeof name];
  }
  return out;
}

/** 解析单场演出。缺字段/类型错会抛 `SchemaDataError`，调用方不得静默吞掉。 */
export function parseShowV1(raw: unknown): ShowV1 {
  if (!isObject(raw)) throw new SchemaDataError("演出数据必须是对象");
  if (raw.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    throw new SchemaVersionError(`演出数据 schemaVersion 必须是 ${CURRENT_SCHEMA_VERSION}`);
  }
  if (raw.kind !== "fangyu.show") fail("kind", `必须是 "fangyu.show"`);
  const id = requireString(raw.id, "id");
  const storyPath = requireString(raw.storyPath, "storyPath");
  const name = requireString(raw.name, "name");
  if (!Array.isArray(raw.lanes)) fail("lanes", "必须是数组");
  const show: ShowV1 = {
    schemaVersion: 1,
    kind: "fangyu.show",
    id,
    storyPath,
    name,
    timebase: parseTimebase(raw.timebase, "timebase"),
    range: raw.range === undefined ? null : parseRange(raw.range, "range", true),
    lanes: raw.lanes.map((l, i) => parseLane(l, `lanes[${i}]`)),
  };
  if (raw.chapters !== undefined) {
    if (!Array.isArray(raw.chapters)) fail("chapters", "必须是数组");
    show.chapters = raw.chapters.map((c, i) => parseChapter(c, `chapters[${i}]`));
  }
  if (raw.faces !== undefined) {
    if (!Array.isArray(raw.faces)) fail("faces", "必须是数组");
    show.faces = raw.faces.map((f, i) => parseFace(f, `faces[${i}]`));
  }
  if (raw.routeBranches !== undefined) {
    if (!Array.isArray(raw.routeBranches)) fail("routeBranches", "必须是数组");
    show.routeBranches = raw.routeBranches.map((b, i) => parseBranch(b, `routeBranches[${i}]`));
  }
  show.ai = parseAi(raw.ai, "ai");
  if (raw.extensions !== undefined) {
    if (!isObject(raw.extensions)) fail("extensions", "必须是对象");
    show.extensions = raw.extensions;
  }
  return show;
}

export interface ParsedShowIndex {
  index: ShowIndexV1;
  /** 严格模式会因重复 id 抛错；宽松模式把它们记在这里，重复项仍留在 `showOrder` 里。 */
  duplicateIds: string[];
}

function parseStoryMap(v: unknown): Record<string, string> {
  if (!isObject(v)) fail("storyMap", "必须是对象");
  const out: Record<string, string> = {};
  for (const [rawPath, rawId] of Object.entries(v)) {
    const path = normalizeStoryPath(rawPath);
    if (!path) fail("storyMap", "故事路径不能为空");
    if (out[path] !== undefined) fail("storyMap", `规范化后重复的故事路径: ${path}`);
    out[path] = requireString(rawId, `storyMap["${rawPath}"]`);
  }
  return out;
}

function readShowIndex(raw: unknown, strict: boolean): ParsedShowIndex {
  if (!isObject(raw)) throw new SchemaDataError("演出索引必须是对象");
  if (raw.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    throw new SchemaVersionError(`演出索引 schemaVersion 必须是 ${CURRENT_SCHEMA_VERSION}`);
  }
  if (raw.kind !== "fangyu.show-index") fail("kind", `必须是 "fangyu.show-index"`);
  if (!Array.isArray(raw.showOrder)) fail("showOrder", "必须是数组");
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  const showOrder = raw.showOrder.map((v, i) => {
    const id = requireString(v, `showOrder[${i}]`);
    if (seen.has(id)) {
      if (strict) fail(`showOrder[${i}]`, `重复的演出 id: ${id}`);
      if (!duplicateIds.includes(id)) duplicateIds.push(id);
    }
    seen.add(id);
    return id;
  });
  const out: ShowIndexV1 = { schemaVersion: 1, kind: "fangyu.show-index", showOrder };
  if (raw.storyMap !== undefined) out.storyMap = parseStoryMap(raw.storyMap);
  if (raw.revision !== undefined) {
    if (typeof raw.revision !== "number" || !Number.isInteger(raw.revision) || raw.revision < 0) {
      fail("revision", "必须是非负整数");
    }
    out.revision = raw.revision;
  }
  if (raw.updatedAt !== undefined) out.updatedAt = requireString(raw.updatedAt, "updatedAt");
  if (raw.extensions !== undefined) {
    if (!isObject(raw.extensions)) fail("extensions", "必须是对象");
    out.extensions = raw.extensions;
  }
  return { index: out, duplicateIds };
}

/** 解析顺序索引。`showOrder` 是唯一权威顺序，不存演出副本。
 *  严格模式：重复 id 直接报错，避免悄悄吞掉一条顺序。 */
export function parseShowIndexV1(raw: unknown): ShowIndexV1 {
  return readShowIndex(raw, true).index;
}

/** 宽松解析：重复 id 保留在 `showOrder` 里并回报，供诊断用，不用于正常读取。 */
export function parseShowIndexLenient(raw: unknown): ParsedShowIndex {
  return readShowIndex(raw, false);
}

/** 演出 id → 顺序；索引里没有就返回 null，不猜。 */
export function orderOfShow(index: ShowIndexV1 | null, showId: string): number | null {
  if (!index) return null;
  const i = index.showOrder.indexOf(showId);
  return i < 0 ? null : i;
}

/** v1 → 统一内存模型。 */
export function toUnifiedShow(show: ShowV1, order: number | null): UnifiedShow {
  return {
    schemaVersion: 1,
    sourceFormat: "v1",
    id: show.id,
    storyPath: show.storyPath,
    name: show.name,
    order,
    timebase: show.timebase,
    range: show.range,
    lanes: show.lanes,
    chapters: show.chapters ?? [],
    faces: show.faces ?? [],
    routeBranches: show.routeBranches ?? [],
    ai: show.ai ?? null,
    extensions: show.extensions,
  };
}
