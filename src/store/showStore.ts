/** 演出数据落盘：把故事笔记的 `轨道:` 迁到 `方舆/演出/`，并维护索引。
 *
 *  三条硬规则：
 *  ① 只在索引不存在时做首次迁移，之后不再凭路径自动新建演出（改名靠显式入口）；
 *  ② 先写单场文件、最后写索引；中途失败删掉本次新建的文件，不留半迁移；
 *  ③ 已有演出文件与已有 id 映射一律不覆盖。
 */

import { App, parseYaml, TFile } from "obsidian";
import { legacySnapshotFromFrontmatter, legacySnapshotToV1 } from "../core/schema/legacy";
import { normalizeStoryPath, resolveShowId, showIdForStoryPath } from "../core/schema/id";
import { diagnoseShowIndex, moveStoryPath, type IndexIssue, type MoveStoryPathResult } from "../core/schema/indexFile";
import {
  SHOW_DATA_DIR,
  SHOW_INDEX_PATH,
  showFileRelPath,
  type ClipKeyframeV1,
  type ClipV1,
  type LaneV1,
  type RangeV1,
  type ShowIndexV1,
  type ShowRefV1,
  type ShowV1,
} from "../core/schema/types";
import { parseShowIndexV1, parseShowV1 } from "../core/schema/v1";

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---/;

export interface SceneNoteRef {
  path: string;
  name: string;
}

export interface EnsureShowInput {
  app: App;
  sceneNotes: SceneNoteRef[];
  /** 插件 settings 的旧顺序，仅首次迁移时用于排定 index 顺序。 */
  settingsOrder?: Record<string, number>;
}

export interface EnsureShowResult {
  /** 本次是否真的写了文件。 */
  migrated: boolean;
  created: string[];
  totalShows: number;
  issues: IndexIssue[];
  index: ShowIndexV1 | null;
}

async function readJson(app: App, path: string): Promise<unknown | null> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return null;
  const text = await app.vault.read(f);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${path} 不是合法 JSON：${e instanceof Error ? e.message : String(e)}`);
  }
}

async function writeJson(app: App, path: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value, null, 2) + "\n";
  const f = app.vault.getAbstractFileByPath(path);
  if (f instanceof TFile) await app.vault.modify(f, text);
  else await app.vault.create(path, text);
}

async function ensureFolder(app: App, dir: string): Promise<void> {
  if (app.vault.getAbstractFileByPath(dir)) return;
  await app.vault.createFolder(dir);
}

async function readFrontmatter(app: App, path: string): Promise<Record<string, unknown>> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return {};
  const raw = await app.vault.cachedRead(f);
  const m = raw.match(FM_RE);
  if (!m) return {};
  try {
    return ((parseYaml(m[1]) ?? {}) as Record<string, unknown>);
  } catch {
    throw new Error(`${path} 的 frontmatter 无法解析`);
  }
}

/** 读 `方舆/演出/` 下已有的单场文件；坏文件记成 issue，不让整次读取失败。 */
export async function readShowCatalog(app: App): Promise<{ shows: ShowRefV1[]; issues: IndexIssue[] }> {
  const issues: IndexIssue[] = [];
  const shows: ShowRefV1[] = [];
  const prefix = SHOW_DATA_DIR + "/";
  for (const f of app.vault.getFiles()) {
    if (!f.path.startsWith(prefix) || !f.path.endsWith(".json")) continue;
    if (f.path === SHOW_INDEX_PATH) continue;
    try {
      const raw = await readJson(app, f.path);
      if (raw == null) continue;
      const show = parseShowV1(raw);
      shows.push({ id: show.id, storyPath: show.storyPath });
    } catch (e) {
      issues.push({
        code: "invalid-show",
        severity: "error",
        message: `${f.path} 无法解析：${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }
  return { shows, issues };
}

/** 首次迁移时沿用演出册的旧排序：settings 显式序号优先，其余按路径 zh 排序。 */
function legacyOrder(sceneNotes: SceneNoteRef[], order?: Record<string, number>): SceneNoteRef[] {
  const custom = order ?? {};
  return sceneNotes.slice().sort((a, b) => {
    const oa = custom[a.path];
    const ob = custom[b.path];
    if (oa != null || ob != null) {
      if (oa == null) return 1;
      if (ob == null) return -1;
      if (oa !== ob) return oa - ob;
    }
    return a.path.localeCompare(b.path, "zh");
  });
}

/** 读取既有索引；不存在返回 null，存在但坏掉直接抛错（不半读）。 */
export async function loadShowIndex(app: App): Promise<ShowIndexV1 | null> {
  const raw = await readJson(app, SHOW_INDEX_PATH);
  if (raw == null) return null;
  return parseShowIndexV1(raw);
}

/** 迁移 / 体检入口。索引存在时只体检不写文件。 */
export async function ensureShowData(input: EnsureShowInput): Promise<EnsureShowResult> {
  const app = input.app;
  const existing = await loadShowIndex(app);
  const catalog = await readShowCatalog(app);
  const issues = [...catalog.issues];

  if (existing) {
    const diag = diagnoseShowIndex({
      raw: existing,
      shows: catalog.shows,
      previous: null,
    });
    issues.push(...diag.issues);
    const mapped = new Set(Object.values(existing.storyMap ?? {}));
    for (const note of input.sceneNotes) {
      if (!(existing.storyMap ?? {})[note.path] && !catalog.shows.some((s) => s.storyPath === note.path)) {
        issues.push({
          code: "story-without-show",
          severity: "warning",
          message: `故事笔记 ${note.path} 没有对应演出，未自动新建（疑似孤儿）`,
          storyPath: note.path,
        });
      }
    }
    for (const id of mapped) {
      if (!catalog.shows.some((s) => s.id === id)) {
        issues.push({
          code: "orphan-order-id",
          severity: "warning",
          message: `索引映射到演出 ${id}，但单场文件不存在（疑似孤儿）`,
          showId: id,
        });
      }
    }
    return { migrated: false, created: [], totalShows: existing.showOrder.length, issues, index: existing };
  }

  /* ── 首次迁移 ─────────────────────────────────────────────── */
  if (!input.sceneNotes.length) {
    return { migrated: false, created: [], totalShows: 0, issues, index: null };
  }

  const created: string[] = [];
  const ids: string[] = [];
  const storyMap: Record<string, string> = {};
  const payloads: Array<{ path: string; show: ShowV1 }> = [];

  for (const note of legacyOrder(input.sceneNotes, input.settingsOrder)) {
    const fm = await readFrontmatter(app, note.path);
    const snapshot = legacySnapshotFromFrontmatter({ storyPath: note.path, name: note.name, frontmatter: fm });
    const show = legacySnapshotToV1(snapshot);
    const resolved = resolveShowId({ storyPath: note.path, index: null, shows: catalog.shows });
    const id = resolved.source === "show-file" ? resolved.id : showIdForStoryPath(note.path);
    show.id = id;
    show.storyPath = note.path;
    ids.push(id);
    storyMap[note.path] = id;
    const rel = showFileRelPath(id);
    if (!catalog.shows.some((s) => s.id === id)) payloads.push({ path: rel, show });
  }

  const index: ShowIndexV1 = {
    schemaVersion: 1,
    kind: "fangyu.show-index",
    showOrder: ids,
    storyMap,
    revision: 1,
    updatedAt: new Date().toISOString(),
  };

  try {
    await ensureFolder(app, "方舆");
    await ensureFolder(app, SHOW_DATA_DIR);
    for (const p of payloads) {
      if (app.vault.getAbstractFileByPath(p.path)) continue;
      await writeJson(app, p.path, p.show);
      created.push(p.path);
    }
    await writeJson(app, SHOW_INDEX_PATH, index);
  } catch (e) {
    // 半迁移回退：删掉本次新建的单场文件；索引没写成，旧数据原样保留。
    for (const p of created) {
      const f = app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile) await app.vault.delete(f).catch(() => {});
    }
    throw e;
  }

  return { migrated: true, created, totalShows: ids.length, issues, index };
}

/** rename / move 的显式入口：只改映射，不重算 id；顺手把单场文件的 storyPath 跟上。 */
export async function applyStoryRename(
  app: App,
  index: ShowIndexV1,
  fromPath: string,
  toPath: string
): Promise<{ result: MoveStoryPathResult; issues: IndexIssue[] }> {
  const result = moveStoryPath(index, fromPath, toPath);
  if (!result.ok) return { result, issues: result.issue ? [result.issue] : [] };

  const issues: IndexIssue[] = [];
  const next: ShowIndexV1 = { ...result.index, updatedAt: new Date().toISOString() };
  try {
    await writeJson(app, SHOW_INDEX_PATH, next);
  } catch (e) {
    return {
      result: { ...result, ok: false },
      issues: [{ code: "invalid-index", severity: "error", message: `索引写入失败：${e instanceof Error ? e.message : String(e)}` }],
    };
  }

  const id = next.storyMap?.[toPath];
  if (id) {
    const path = showFileRelPath(id);
    const f = app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) {
      try {
        const raw = await readJson(app, path);
        const show = parseShowV1(raw);
        await writeJson(app, path, { ...show, storyPath: toPath });
      } catch (e) {
        issues.push({
          code: "invalid-show",
          severity: "warning",
          message: `单场文件 ${path} 的 storyPath 未能更新：${e instanceof Error ? e.message : String(e)}`,
        });
      }
    }
  }
  return { result: { ...result, index: next }, issues };
}

/* ─────────────────────────── 运行时读写（v1 单一真源） ─────────────────────────── */

/** v1 演出 → 旧版二维 key 矩阵。读取端只消费 key，轨序/空轨原样保留。 */
export function showLaneKeys(show: ShowV1): string[][] {
  return show.lanes.map((lane) => lane.clips.map((c) => String(c.key)));
}

/** 本场显式覆盖过区间的片段（key → range）；`range` 为 null 的不返回。
 *  有效区间的唯一读法：`effectiveRangeAt(key, 素材区间, showClipRanges(show))`。 */
export function showClipRanges(show: ShowV1): Map<string, RangeV1> {
  const out = new Map<string, RangeV1>();
  for (const lane of show.lanes) {
    for (const clip of lane.clips) {
      const range = clip.range;
      if (range && (range.start != null || range.end != null)) out.set(String(clip.key), range);
    }
  }
  return out;
}

/** 本场开了时间差分虚影的片段 key（`extensions.ghost === true`）。
 *  没开的 / 没演出的都不在里面；渲染端只对这里的素材画朱砂残影。 */
export function showClipGhosts(show: ShowV1): Set<string> {
  const out = new Set<string>();
  for (const lane of show.lanes) {
    for (const clip of lane.clips) {
      if (clip.extensions?.ghost === true) out.add(String(clip.key));
    }
  }
  return out;
}

/** 本场片段自己的显隐（`ClipV1.hidden === true`）。
 *  演出接管期间素材显隐只认这一份，不读图层面板的 hidden / rowHidden。 */
export function showClipHidden(show: ShowV1): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const lane of show.lanes) {
    for (const clip of lane.clips) {
      if (clip.hidden === true) out[String(clip.key)] = true;
    }
  }
  return out;
}

/** 旧版二维 key 矩阵 → v1 轨道。能对上的旧片段沿用原 id，新增的用确定性 id，
 *  重复执行同一份矩阵得到同样的结果（幂等）。
 *
 *  区间：默认沿用上一版同一 key 的 `range`（这样拖轨/排序不会把手动覆盖弄丢）；
 *  `ranges` 里显式给出的 key 以它为准，`null` = 恢复跟随素材笔记。
 *  扩展字段与本场显隐也按同一片段带走。 */
export function keysToShowLanes(
  keys: string[][],
  prev: LaneV1[] = [],
  ranges?: Record<string, RangeV1 | null>
): LaneV1[] {
  const pool = new Map<string, string[]>();
  const rangePool = new Map<string, Array<RangeV1 | null>>();
  const extPool = new Map<string, Array<ClipV1["extensions"] | undefined>>();
  const hiddenPool = new Map<string, Array<boolean | undefined>>();
  for (const lane of prev) {
    for (const clip of lane.clips) {
      const key = String(clip.key);
      const list = pool.get(key) ?? [];
      list.push(clip.id);
      pool.set(key, list);
      const rl = rangePool.get(key) ?? [];
      rl.push(clip.range ?? null);
      rangePool.set(key, rl);
      const el = extPool.get(key) ?? [];
      el.push(clip.extensions);
      extPool.set(key, el);
      const hl = hiddenPool.get(key) ?? [];
      hl.push(clip.hidden);
      hiddenPool.set(key, hl);
    }
  }
  const occurrence = new Map<string, number>();
  return keys.map((lane, laneIndex) => {
    const id = prev[laneIndex]?.id || `lane-${laneIndex + 1}`;
    const clips: ClipV1[] = lane.filter(Boolean).map((rawKey) => {
      const key = String(rawKey);
      const n = occurrence.get(key) ?? 0;
      occurrence.set(key, n + 1);
      const reused = pool.get(key)?.[n];
      const carried = rangePool.get(key)?.[n] ?? null;
      const carriedExt = extPool.get(key)?.[n];
      const carriedHidden = hiddenPool.get(key)?.[n];
      const explicit = !!ranges && Object.prototype.hasOwnProperty.call(ranges, key);
      const out: ClipV1 = {
        id: reused || `cl:${key}#${n}`,
        key: key as ClipV1["key"],
        range: explicit ? (ranges![key] ?? null) : carried,
      };
      // 扩展字段（含差分开关）与本场显隐跟着原片段走，拖轨/改区间不丢
      if (carriedExt && Object.keys(carriedExt).length) out.extensions = { ...carriedExt };
      if (carriedHidden) out.hidden = true;
      return out;
    });
    return { id, clips };
  });
}

export interface ShowRuntime {
  index: ShowIndexV1 | null;
  /** 故事路径 → 演出文件内容（只含能解析的场次）。 */
  byPath: Map<string, ShowV1>;
  /** 演出册顺序对应的故事路径；没入索引的演出按文件里的 storyPath 接在末尾。 */
  orderPaths: string[];
  issues: IndexIssue[];
}

/** 读一遍索引 + 全部单场文件，供插件内存缓存使用。坏文件记告警，不整批失败。 */
export async function loadShowRuntime(app: App): Promise<ShowRuntime> {
  const byPath = new Map<string, ShowV1>();
  const issues: IndexIssue[] = [];
  let index: ShowIndexV1 | null = null;
  try {
    index = await loadShowIndex(app);
  } catch (e) {
    issues.push({
      code: "invalid-index",
      severity: "error",
      message: `演出索引无法解析：${e instanceof Error ? e.message : String(e)}`,
    });
  }
  if (!index) return { index: null, byPath, orderPaths: [], issues };

  const idToPath = new Map<string, string>();
  for (const [path, id] of Object.entries(index.storyMap ?? {})) {
    const norm = normalizeStoryPath(path);
    if (!idToPath.has(id)) idToPath.set(id, norm);
  }

  for (const id of new Set([...index.showOrder, ...idToPath.keys()]) ) {
    const path = showFileRelPath(id);
    const f = app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) continue;
    try {
      const raw = await readJson(app, path);
      if (raw == null) continue;
      const show = parseShowV1(raw);
      const storyPath = normalizeStoryPath(show.storyPath || idToPath.get(id) || "");
      if (storyPath) {
        byPath.set(storyPath, show);
        if (!idToPath.has(id)) idToPath.set(id, storyPath);
      }
    } catch (e) {
      issues.push({
        code: "invalid-show",
        severity: "error",
        message: `${path} 无法解析：${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  const orderPaths: string[] = [];
  const seen = new Set<string>();
  for (const id of index.showOrder) {
    const p = idToPath.get(id);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    orderPaths.push(p);
  }
  for (const [path] of byPath) {
    if (seen.has(path)) continue;
    seen.add(path);
    orderPaths.push(path);
  }
  return { index, byPath, orderPaths, issues };
}

/** 把轨道写进该故事的演出文件。没有 id 映射返回 issue，不新建演出。 */
export async function writeShowLanes(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  lanes: string[][],
  ranges?: Record<string, RangeV1 | null>
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: {
        code: "mapping-missing",
        severity: "warning",
        message: `${from} 没有演出 id 映射，轨道没有写入（疑似孤儿，需先确认）`,
        storyPath: from,
      },
    };
  }
  const path = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) {
    return {
      ok: false,
      issue: {
        code: "orphan-story-map",
        severity: "warning",
        message: `演出 ${id} 的单场文件不存在，轨道没有写入`,
        showId: id,
        storyPath: from,
      },
    };
  }
  try {
    const raw = await readJson(app, path);
    const show = parseShowV1(raw);
    const next: ShowV1 = { ...show, lanes: keysToShowLanes(lanes, show.lanes, ranges) };
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-show",
        severity: "error",
        message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}`,
      },
    };
  }
}

export interface ShowSoundV1 {
  id: string;
  /** 世界年 */
  at: number;
  /** 音效库条目 id */
  soundId: string;
  /** 0–2，默认 1 */
  gain?: number;
}

/** 读本场音效（存在 `extensions.sounds`，旧文件没有就是空表）。 */
export function showSoundsOf(show?: ShowV1 | null): ShowSoundV1[] {
  const raw = show?.extensions?.sounds;
  if (!Array.isArray(raw)) return [];
  const out: ShowSoundV1[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const soundId = typeof o.soundId === "string" ? o.soundId : "";
    const at = Number(o.at);
    if (!soundId || !Number.isFinite(at)) continue;
    const gain = Number(o.gain);
    out.push({
      id: typeof o.id === "string" && o.id ? o.id : `snd_${soundId}_${at}`,
      at,
      soundId,
      gain: Number.isFinite(gain) ? Math.max(0, Math.min(2, gain)) : 1,
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** 写本场音效；空表时清掉 `extensions.sounds`，不删其他扩展字段。 */
export async function writeShowSounds(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  sounds: ShowSoundV1[]
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: { code: "mapping-missing", severity: "warning", message: `${from} 没有演出 id 映射，音效没有写入`, storyPath: from },
    };
  }
  const path = showFileRelPath(id);
  if (!(app.vault.getAbstractFileByPath(path) instanceof TFile)) {
    return {
      ok: false,
      issue: { code: "orphan-story-map", severity: "warning", message: `演出 ${id} 的单场文件不存在，音效没有写入`, showId: id, storyPath: from },
    };
  }
  try {
    const show = parseShowV1(await readJson(app, path));
    const extensions = { ...(show.extensions ?? {}) } as Record<string, unknown>;
    if (sounds.length) extensions.sounds = sounds.map((s) => ({ ...s }));
    else delete extensions.sounds;
    const next: ShowV1 = { ...show };
    if (Object.keys(extensions).length) next.extensions = extensions;
    else delete next.extensions;
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: { code: "invalid-show", severity: "error", message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}` },
    };
  }
}

/** 写演出类型（`extensions.type`）；空串就清掉。 */
export async function writeShowType(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  type: string
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return { ok: false, issue: { code: "mapping-missing", severity: "warning", message: `${from} 没有演出 id 映射，类型没有写入`, storyPath: from } };
  }
  const path = showFileRelPath(id);
  if (!(app.vault.getAbstractFileByPath(path) instanceof TFile)) {
    return { ok: false, issue: { code: "orphan-story-map", severity: "warning", message: `演出 ${id} 的单场文件不存在，类型没有写入`, showId: id, storyPath: from } };
  }
  try {
    const show = parseShowV1(await readJson(app, path));
    const extensions = { ...(show.extensions ?? {}) } as Record<string, unknown>;
    const clean = type.trim();
    if (clean) extensions.type = clean;
    else delete extensions.type;
    const next: ShowV1 = { ...show };
    if (Object.keys(extensions).length) next.extensions = extensions;
    else delete next.extensions;
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return { ok: false, issue: { code: "invalid-show", severity: "error", message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}` } };
  }
}

/** 只改片段区间，不动轨序。`patch[key] = null` = 恢复跟随素材笔记。 */
export async function writeShowClipRanges(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  patch: Record<string, RangeV1 | null>
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: {
        code: "mapping-missing",
        severity: "warning",
        message: `${from} 没有演出 id 映射，片段区间没有写入`,
        storyPath: from,
      },
    };
  }
  const path = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) {
    return {
      ok: false,
      issue: {
        code: "orphan-story-map",
        severity: "warning",
        message: `演出 ${id} 的单场文件不存在，片段区间没有写入`,
        showId: id,
        storyPath: from,
      },
    };
  }
  try {
    const raw = await readJson(app, path);
    const show = parseShowV1(raw);
    const lanes = show.lanes.map((lane) => ({
      ...lane,
      clips: lane.clips.map((clip) => {
        const key = String(clip.key);
        if (!Object.prototype.hasOwnProperty.call(patch, key)) return clip;
        return { ...clip, range: patch[key] ?? null };
      }),
    }));
    const next: ShowV1 = { ...show, lanes };
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-show",
        severity: "error",
        message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}`,
      },
    };
  }
}

/** 只改本场片段的时间差分开关（`extensions.ghost`），不动 range / 轨序 / 其他扩展字段。
 *  `on=false` 时删掉 ghost 键而不是写 false，让未设置的片段保持干净。 */
export async function writeShowClipGhost(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  key: string,
  on: boolean
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: {
        code: "mapping-missing",
        severity: "warning",
        message: `${from} 没有演出 id 映射，差分开关没有写入`,
        storyPath: from,
      },
    };
  }
  const path = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) {
    return {
      ok: false,
      issue: {
        code: "orphan-story-map",
        severity: "warning",
        message: `演出 ${id} 的单场文件不存在，差分开关没有写入`,
        showId: id,
      },
    };
  }
  try {
    const raw = await readJson(app, path);
    const show = parseShowV1(raw);
    const lanes = show.lanes.map((lane) => ({
      ...lane,
      clips: lane.clips.map((clip) => {
        if (String(clip.key) !== key) return clip;
        const extensions = { ...(clip.extensions ?? {}) };
        if (on) extensions.ghost = true;
        else delete extensions.ghost;
        const next: ClipV1 = { ...clip };
        if (Object.keys(extensions).length) next.extensions = extensions;
        else delete next.extensions;
        return next;
      }),
    }));
    const next: ShowV1 = { ...show, lanes };
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-show",
        severity: "error",
        message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}`,
      },
    };
  }
}

/** 只改本场片段的显隐（`ClipV1.hidden`），不动轨序 / 区间 / 其他字段。
 *  `on=false` 时删掉字段，让未隐藏的片段保持干净。 */
export async function writeShowClipHidden(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  key: string,
  on: boolean
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: { code: "mapping-missing", severity: "warning", message: `${from} 没有演出 id 映射，显隐没有写入`, storyPath: from },
    };
  }
  const path = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) {
    return {
      ok: false,
      issue: { code: "orphan-story-map", severity: "warning", message: `演出 ${id} 的单场文件不存在，显隐没有写入`, showId: id },
    };
  }
  try {
    const raw = await readJson(app, path);
    const show = parseShowV1(raw);
    const lanes = show.lanes.map((lane) => ({
      ...lane,
      clips: lane.clips.map((clip) => {
        if (String(clip.key) !== key) return clip;
        const next: ClipV1 = { ...clip };
        if (on) next.hidden = true;
        else delete next.hidden;
        return next;
      }),
    }));
    const next: ShowV1 = { ...show, lanes };
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-show",
        severity: "error",
        message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}`,
      },
    };
  }
}

/** 本场所有片段的关键帧，按素材 key 索引；没有帧的片段不进表。 */
export function showClipKeyframes(show: ShowV1): Record<string, ClipKeyframeV1[]> {
  const out: Record<string, ClipKeyframeV1[]> = {};
  for (const lane of show.lanes) {
    for (const clip of lane.clips) {
      if (clip.keyframes?.length) out[String(clip.key)] = clip.keyframes;
    }
  }
  return out;
}

/** 只改本场片段的关键帧（`ClipV1.keyframes`），不动轨序 / 区间 / 其他扩展字段。
 *  `frames=[]` 时删掉字段，让未设置的片段保持干净。 */
export async function writeShowClipKeyframes(
  app: App,
  index: ShowIndexV1,
  storyPath: string,
  key: string,
  frames: ClipKeyframeV1[]
): Promise<{ ok: boolean; show?: ShowV1; issue?: IndexIssue }> {
  const from = normalizeStoryPath(storyPath);
  const id = (index.storyMap ?? {})[from];
  if (!id) {
    return {
      ok: false,
      issue: { code: "mapping-missing", severity: "warning", message: `${from} 没有演出 id 映射，关键帧没有写入`, storyPath: from },
    };
  }
  const path = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) {
    return {
      ok: false,
      issue: { code: "orphan-story-map", severity: "warning", message: `演出 ${id} 的单场文件不存在，关键帧没有写入`, showId: id },
    };
  }
  try {
    const raw = await readJson(app, path);
    const show = parseShowV1(raw);
    const lanes = show.lanes.map((lane) => ({
      ...lane,
      clips: lane.clips.map((clip) => {
        if (String(clip.key) !== key) return clip;
        const next: ClipV1 = { ...clip };
        if (frames.length) next.keyframes = frames;
        else delete next.keyframes;
        return next;
      }),
    }));
    const next: ShowV1 = { ...show, lanes };
    await writeJson(app, path, next);
    return { ok: true, show: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-show",
        severity: "error",
        message: `${path} 写入失败：${e instanceof Error ? e.message : String(e)}`,
        storyPath: from,
      },
    };
  }
}

/** 按故事路径顺序写索引顺序；未在列表里的已有序演出接在末尾，不静默丢条目。 */
export async function writeShowOrder(
  app: App,
  index: ShowIndexV1,
  paths: string[]
): Promise<{ ok: boolean; index?: ShowIndexV1; issue?: IndexIssue }> {
  const map = index.storyMap ?? {};
  const ids: string[] = [];
  for (const raw of paths) {
    const id = map[normalizeStoryPath(raw)];
    if (id && !ids.includes(id)) ids.push(id);
  }
  for (const id of index.showOrder) {
    if (!ids.includes(id)) ids.push(id);
  }
  const next: ShowIndexV1 = {
    ...index,
    showOrder: ids,
    revision: (index.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    await writeJson(app, SHOW_INDEX_PATH, next);
    return { ok: true, index: next };
  } catch (e) {
    return {
      ok: false,
      issue: {
        code: "invalid-index",
        severity: "error",
        message: `演出索引写入失败：${e instanceof Error ? e.message : String(e)}`,
      },
    };
  }
}

/** 新建演出后的显式登记：只给调用方明确指定的故事建演出文件，绝不按路径自动发现。
 *  已有映射时原样返回（幂等），不覆盖已有文件。 */
export async function adoptStory(
  app: App,
  index: ShowIndexV1 | null,
  input: { storyPath: string; name: string; frontmatter: Record<string, unknown> }
): Promise<{ ok: boolean; id?: string; created?: string; index?: ShowIndexV1; issue?: IndexIssue }> {
  const storyPath = normalizeStoryPath(input.storyPath);
  const base: ShowIndexV1 = index ?? {
    schemaVersion: 1,
    kind: "fangyu.show-index",
    showOrder: [],
    storyMap: {},
    revision: 0,
  };
  const existing = (base.storyMap ?? {})[storyPath];
  if (existing) return { ok: true, id: existing, index: base };

  // 刚创建的笔记 metadataCache 可能还没解析出来：空对象时直接读文件 frontmatter。
  const frontmatter = Object.keys(input.frontmatter).length
    ? input.frontmatter
    : await readFrontmatter(app, storyPath);
  const snapshot = legacySnapshotFromFrontmatter({
    storyPath,
    name: input.name,
    frontmatter,
  });
  const show = legacySnapshotToV1(snapshot);
  show.storyPath = storyPath;
  show.name = input.name || show.name;

  const catalog = await readShowCatalog(app);
  const id = show.id;
  if (catalog.shows.some((s) => s.id === id)) {
    return {
      ok: false,
      issue: {
        code: "story-id-shared",
        severity: "error",
        message: `演出 id ${id} 已被其他场次占用，未新建`,
        showId: id,
        storyPath,
      },
    };
  }

  const rel = showFileRelPath(id);
  const order = [...base.showOrder, id];
  const next: ShowIndexV1 = {
    ...base,
    showOrder: order,
    storyMap: { ...(base.storyMap ?? {}), [storyPath]: id },
    revision: (base.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    await ensureFolder(app, "方舆");
    await ensureFolder(app, SHOW_DATA_DIR);
    await writeJson(app, rel, show);
    await writeJson(app, SHOW_INDEX_PATH, next);
    return { ok: true, id, created: rel, index: next };
  } catch (e) {
    // 索引没写成 → 单场文件留着也没人引用，删掉，保持旧状态。
    const f = app.vault.getAbstractFileByPath(rel);
    if (f instanceof TFile) await app.vault.delete(f).catch(() => {});
    return {
      ok: false,
      issue: {
        code: "invalid-index",
        severity: "error",
        message: `新演出登记失败：${e instanceof Error ? e.message : String(e)}`,
        storyPath,
      },
    };
  }
}

/** 状态栏一句话摘要；没有告警返回空串。 */
export function summarizeIssues(issues: IndexIssue[]): string {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warns = issues.length - errors;
  if (!issues.length) return "";
  const head = issues[0]?.message ?? "";
  return `方舆：演出索引 ${errors} 冲突 / ${warns} 告警 · ${head}`;
}

/** 浅复制一场演出：只复制演出数据（轨道 / 区间 / 关键帧 / 章节），素材仍是引用。
 *  新 id 由新故事路径派生（与 adoptStory 同规则），插到原场后面，不改变其他场。 */
export async function duplicateShow(
  app: App,
  index: ShowIndexV1,
  input: { fromId: string; storyPath: string; name: string }
): Promise<{ ok: boolean; id?: string; index?: ShowIndexV1; issue?: IndexIssue }> {
  const storyPath = normalizeStoryPath(input.storyPath);
  const raw = await readJson(app, showFileRelPath(input.fromId));
  if (raw == null) {
    return {
      ok: false,
      issue: { code: "invalid-show", severity: "error", message: `找不到原场数据：${input.fromId}`, storyPath },
    };
  }
  let src: ShowV1;
  try {
    src = parseShowV1(raw);
  } catch (e) {
    return {
      ok: false,
      issue: { code: "invalid-show", severity: "error", message: `原场数据无法解析：${e instanceof Error ? e.message : String(e)}`, storyPath },
    };
  }
  const id = showIdForStoryPath(storyPath);
  if (index.showOrder.includes(id) || (index.storyMap ?? {})[storyPath]) {
    return { ok: false, issue: { code: "story-id-shared", severity: "error", message: `目标演出已存在：${storyPath}`, storyPath } };
  }
  const show: ShowV1 = { ...src, id, storyPath, name: input.name || src.name };
  const order = [...index.showOrder];
  const at = order.indexOf(input.fromId);
  if (at >= 0) order.splice(at + 1, 0, id);
  else order.push(id);
  const next: ShowIndexV1 = {
    ...index,
    showOrder: order,
    storyMap: { ...(index.storyMap ?? {}), [storyPath]: id },
    revision: (index.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    await ensureFolder(app, "方舆");
    await ensureFolder(app, SHOW_DATA_DIR);
    await writeJson(app, showFileRelPath(id), show);
    await writeJson(app, SHOW_INDEX_PATH, next);
    return { ok: true, id, index: next };
  } catch (e) {
    const f = app.vault.getAbstractFileByPath(showFileRelPath(id));
    if (f instanceof TFile) await app.vault.delete(f).catch(() => {});
    return {
      ok: false,
      issue: { code: "invalid-index", severity: "error", message: `复制演出失败：${e instanceof Error ? e.message : String(e)}`, storyPath },
    };
  }
}

/** 撤掉一场演出的数据（撤销复制用）：删单场文件 + 摘掉索引里的顺序与映射。笔记由调用方处理。 */
export async function dropShow(
  app: App,
  index: ShowIndexV1,
  id: string
): Promise<{ ok: boolean; index?: ShowIndexV1 }> {
  const rel = showFileRelPath(id);
  const f = app.vault.getAbstractFileByPath(rel);
  if (f instanceof TFile) await app.vault.delete(f).catch(() => {});
  const storyMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(index.storyMap ?? {})) if (v !== id) storyMap[k] = v;
  const next: ShowIndexV1 = {
    ...index,
    showOrder: index.showOrder.filter((x) => x !== id),
    storyMap,
    revision: (index.revision ?? 0) + 1,
    updatedAt: new Date().toISOString(),
  };
  try {
    await writeJson(app, SHOW_INDEX_PATH, next);
    return { ok: true, index: next };
  } catch {
    return { ok: false };
  }
}
