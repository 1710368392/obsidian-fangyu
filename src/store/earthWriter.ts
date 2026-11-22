/** 图数据写侧 I/O 接线（P0-1 第二批，2026-11-11）
 *
 *  把 earthGuard.prepareEarthWrite 的「可注入 I/O」接到真实的 Obsidian DataAdapter。
 *  隐藏备份目录不走 vault.getAbstractFileByPath（点开头目录不索引），一律用 adapter。
 *
 *  ⚠ 本批只是**把能力接好**：现有编辑入口（拖点改坐标、属性面板、批量表）仍写笔记，
 *     逐个切到 writeEarthPoints 属于下一批，需要每换一个入口就真机验一次。
 */

import { dump as yamlDump, load as yamlLoad } from "js-yaml";
import type { App } from "obsidian";
import {
  prepareEarthWrite,
  snapshotOf,
  splitHeader,
  type EarthDoc,
  type EarthIO,
  type EarthSnapshot,
  type EarthBackupEntry,
  type PointChanges,
  type EarthWriteResult,
} from "./earthGuard";
import { EARTH_PATH, type EarthPoint } from "./earthStore";

/** 后台备份目录：库根点开头，Obsidian 不索引不显示，用户无需管理。 */
export const EARTH_BACKUP_DIR = ".fangyu-data/备份";
const LOG_PATH = EARTH_BACKUP_DIR + "/operations.jsonl";

/** 序列化：stringify 只返回正文，头部注释由 prepareEarthWrite 负责拼回。 */
export function parseEarthBody(text: string): EarthDoc {
  return yamlLoad(splitHeader(text).body) as EarthDoc;
}

export function stringifyEarthDoc(doc: EarthDoc): string {
  return yamlDump(doc, { lineWidth: 200, noRefs: true, flowLevel: 3 });
}

/** DataAdapter 版 I/O：读不到、写不了日志都不抛错，避免影响主流程。 */
export function earthIO(app: App): EarthIO {
  const ad = app.vault.adapter;
  return {
    async read(path: string) {
      try {
        const st = await ad.stat(path);
        if (!st) return null;
        return { text: await ad.read(path), mtime: st.mtime };
      } catch {
        return null;
      }
    },
    async write(path: string, text: string) {
      await ad.write(path, text);
    },
    async list(dir: string): Promise<EarthBackupEntry[]> {
      try {
        const listed = await ad.list(dir);
        const out: EarthBackupEntry[] = [];
        for (const f of listed.files) {
          const st = await ad.stat(f).catch(() => null);
          out.push({ path: f, mtime: st?.mtime ?? 0 });
        }
        return out;
      } catch {
        return [];
      }
    },
    async appendLog(_path: string, line: string) {
      try {
        const old = await ad.read(LOG_PATH).catch(() => "");
        await ad.write(LOG_PATH, old + line);
      } catch {
        // 日志写不进去不影响数据写入
      }
    },
    now() {
      return new Date();
    },
  };
}

/** 读侧记下的快照，写侧必须原样带回来比对。 */
export async function readEarthSnapshot(app: App): Promise<EarthSnapshot | null> {
  const f = await earthIO(app).read(EARTH_PATH);
  return f ? snapshotOf(f) : null;
}

/** 一次写入：写前比对 → 冲突留底 → 按点位合并 → 保头写回 → 日志 → 轮换建议。 */
export async function writeEarthPoints(
  app: App,
  changes: PointChanges,
  /** 读侧记下的快照；不给就现场读一次（此时冲突检测只能防「读后立刻被改」）。 */
  previous?: EarthSnapshot | null
): Promise<EarthWriteResult | null> {
  return writeEarthDocChanges(app, changes, [], previous);
}

/** 同时改旧点 + 追加新点；追加点 id/note 冲突时只记 issue，不重复建点。 */
export async function writeEarthDocChanges(
  app: App,
  changes: PointChanges,
  add: EarthPoint[] = [],
  previous?: EarthSnapshot | null
): Promise<EarthWriteResult | null> {
  const before = previous ?? (await readEarthSnapshot(app));
  if (!before) return null;
  return prepareEarthWrite({
    dataPath: EARTH_PATH,
    backupDir: EARTH_BACKUP_DIR,
    before,
    changes,
    add,
    parse: parseEarthBody,
    stringify: stringifyEarthDoc,
    io: earthIO(app),
  });
}

export interface EnsureEarthResult {
  /** 写后快照；null = 没写成（文件缺失 / 写失败） */
  snapshot: EarthSnapshot | null;
  /** true = 这次新建了点位；false = 点已存在（可能更新了字段） */
  created: boolean;
  result: EarthWriteResult | null;
}

function findIdByNote(doc: EarthDoc | null, note: string): string | null {
  if (!doc || !Array.isArray(doc.points)) return null;
  const key = note.replace(/\\/g, "/");
  const hit = doc.points.find(
    (p) => p && typeof (p as unknown as { note?: unknown }).note === "string" &&
      String((p as unknown as { note: unknown }).note).replace(/\\/g, "/") === key
  );
  return typeof (hit as unknown as { id?: unknown })?.id === "string"
    ? String((hit as unknown as { id: unknown }).id)
    : null;
}

/** 确保一篇笔记在图数据里有点：有就写字段，没有就按传入的 point 追加。 */
export async function ensureEarthPointForNote(
  app: App,
  input: {
    note: string;
    point: EarthPoint;
    /** 点已存在时要更新的字段（坐标 / 层级 / 图层 / 年代 / 外观…） */
    fields?: Record<string, unknown>;
  },
  previous?: EarthSnapshot | null
): Promise<EnsureEarthResult> {
  const before = previous ?? (await readEarthSnapshot(app));
  if (!before) return { snapshot: null, created: false, result: null };
  const id = findIdByNote(parseEarthBody(before.text), input.note);
  if (id) {
    const result = await writeEarthPoints(app, { [id]: input.fields ?? { at: input.point.at } }, before);
    const snapshot = result?.wrote ? await readEarthSnapshot(app) : null;
    return { snapshot, created: false, result };
  }
  const result = await writeEarthDocChanges(app, {}, [input.point], before);
  const snapshot = result?.wrote ? await readEarthSnapshot(app) : null;
  return { snapshot, created: result?.addedIds.length === 1, result };
}

/** 只增不改：把一批缺失的点一次性追加进图数据。 */
export async function appendEarthPoints(
  app: App,
  points: EarthPoint[],
  previous?: EarthSnapshot | null
): Promise<EarthWriteResult | null> {
  if (!points.length) return null;
  return writeEarthDocChanges(app, {}, points, previous);
}

export interface EarthBackupItem {
  path: string;
  name: string;
  mtime: number;
}

/** 列出后台备份（只认 .yaml，按时间倒序），供设置页查看。 */
export async function listEarthBackups(app: App): Promise<EarthBackupItem[]> {
  const entries = await earthIO(app).list(EARTH_BACKUP_DIR);
  return entries
    .filter((e) => /\.ya?ml$/i.test(e.path))
    .sort((a, b) => b.mtime - a.mtime)
    .map((e) => ({ path: e.path, name: e.path.split(/[\\/]/).pop() ?? e.path, mtime: e.mtime }));
}

/** 恢复一份备份：先把当前图数据原样留底，再覆盖；返回是否成功与提示。 */
export async function restoreEarthBackup(app: App, backupPath: string): Promise<{ ok: boolean; message: string }> {
  const io = earthIO(app);
  const target = await io.read(backupPath);
  if (!target) return { ok: false, message: "方舆：找不到这份备份，未改动当前图数据" };

  const current = await io.read(EARTH_PATH);
  if (current) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await io.write(`${EARTH_BACKUP_DIR}/earth-before-restore-${stamp}.yaml`, current.text);
  }
  await io.write(EARTH_PATH, target.text);
  return { ok: true, message: `方舆：已从 ${backupPath.split(/[\\/]/).pop()} 恢复（原文件已留底）` };
}
