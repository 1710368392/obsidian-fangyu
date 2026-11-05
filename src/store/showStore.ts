/** 演出数据落盘：把故事笔记的 `轨道:` 迁到 `方舆/演出/`，并维护索引。
 *
 *  三条硬规则：
 *  ① 只在索引不存在时做首次迁移，之后不再凭路径自动新建演出（改名靠显式入口）；
 *  ② 先写单场文件、最后写索引；中途失败删掉本次新建的文件，不留半迁移；
 *  ③ 已有演出文件与已有 id 映射一律不覆盖。
 */

import { App, parseYaml, TFile } from "obsidian";
import { legacySnapshotFromFrontmatter, legacySnapshotToV1 } from "../core/schema/legacy";
import { resolveShowId, showIdForStoryPath } from "../core/schema/id";
import { diagnoseShowIndex, moveStoryPath, type IndexIssue, type MoveStoryPathResult } from "../core/schema/indexFile";
import {
  SHOW_DATA_DIR,
  SHOW_INDEX_PATH,
  showFileRelPath,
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

/** 状态栏一句话摘要；没有告警返回空串。 */
export function summarizeIssues(issues: IndexIssue[]): string {
  const errors = issues.filter((i) => i.severity === "error").length;
  const warns = issues.length - errors;
  if (!issues.length) return "";
  const head = issues[0]?.message ?? "";
  return `方舆：演出索引 ${errors} 冲突 / ${warns} 告警 · ${head}`;
}
