/** 批量写入前的笔记留底（2026-11-22，第 7 项）。
 *
 *  为什么要有：撤销栈在内存里、最多 60 步、重启就没了；批量表 / 批量坐标化 / 演出写回
 *  一次会改很多文件，必须有磁盘上的原文快照，出事能一键恢复。
 *
 *  口径：
 *  ① 只在“批量写”前留底，单点拖拽不刷屏；
 *  ② 备份放库根隐藏目录 `.fangyu-data/备份/notes/<时间戳>/`，Obsidian 不索引；
 *  ③ 每份备份带 manifest.json（原路径 → 备份文件），恢复按 manifest 走，不猜目录；
 *  ④ 恢复前先把“当前内容”再留一份，恢复本身也可回滚；
 *  ⑤ 备份轮换不自动删，先只保留最近 20 份的清单供用户确认。
 */

import type { App } from "obsidian";

export const NOTE_BACKUP_DIR = ".fangyu-data/备份/notes";

export interface NoteBackupFile {
  /** 原笔记路径（库内相对路径） */
  path: string;
  /** 备份目录内的文件名（扁平化，避免深层目录） */
  file: string;
  bytes: number;
}

export interface NoteBackupManifest {
  version: 1;
  at: string;
  label: string;
  files: NoteBackupFile[];
  /** 读不到 / 不存在的原文件：只记录，不阻断整批 */
  skipped: string[];
}

export interface NoteBackupEntry {
  dir: string;
  manifestPath: string;
  manifest: NoteBackupManifest;
}

function stampOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function safeName(path: string): string {
  const base = path.split(/[\\/]/).pop() || "note.md";
  return base.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) || "note.md";
}

async function ensureDir(app: App, dir: string): Promise<void> {
  const parts = dir.split("/").filter(Boolean);
  let cur = "";
  for (const part of parts) {
    cur = cur ? `${cur}/${part}` : part;
    try {
      await app.vault.adapter.mkdir(cur);
    } catch {
      // 已存在 / 不允许 mkdir 的适配器：继续，写文件时再报错
    }
  }
}

async function readText(app: App, path: string): Promise<string | null> {
  try {
    return await app.vault.adapter.read(path);
  } catch {
    return null;
  }
}

/** 写前留底：读得到几篇就备份几篇；一篇都读不到返回 null。 */
export async function createNoteBackup(
  app: App,
  paths: string[],
  label: string
): Promise<NoteBackupManifest | null> {
  const uniq = [...new Set(paths.map((p) => p.replace(/\\/g, "/")).filter(Boolean))];
  if (!uniq.length) return null;

  const entries: NoteBackupFile[] = [];
  const skipped: string[] = [];
  const dir = `${NOTE_BACKUP_DIR}/${stampOf(new Date())}-${Math.random().toString(36).slice(2, 6)}`;
  await ensureDir(app, `${dir}/files`);

  for (let i = 0; i < uniq.length; i++) {
    const path = uniq[i];
    const text = await readText(app, path);
    if (text == null) {
      skipped.push(path);
      continue;
    }
    const file = `${String(i + 1).padStart(3, "0")}-${safeName(path)}`;
    try {
      await app.vault.adapter.write(`${dir}/files/${file}`, text);
      entries.push({ path, file, bytes: text.length });
    } catch {
      skipped.push(path);
    }
  }

  if (!entries.length) return null;
  const manifest: NoteBackupManifest = {
    version: 1,
    at: new Date().toISOString(),
    label: label || "批量写入",
    files: entries,
    skipped,
  };
  try {
    await app.vault.adapter.write(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2));
  } catch {
    return null;
  }
  return manifest;
}

/** 列出可用备份（按时间倒序）；manifest 坏掉的目录直接跳过。 */
export async function listNoteBackups(app: App): Promise<NoteBackupEntry[]> {
  let folders: string[] = [];
  try {
    const listed = await app.vault.adapter.list(NOTE_BACKUP_DIR);
    folders = listed.folders;
  } catch {
    return [];
  }
  const out: NoteBackupEntry[] = [];
  for (const dir of folders) {
    const manifestPath = `${dir}/manifest.json`;
    const text = await readText(app, manifestPath);
    if (!text) continue;
    try {
      const manifest = JSON.parse(text) as NoteBackupManifest;
      if (manifest?.version !== 1 || !Array.isArray(manifest.files)) continue;
      out.push({ dir, manifestPath, manifest });
    } catch {
      // 坏 manifest 不参与恢复
    }
  }
  return out.sort((a, b) => b.manifest.at.localeCompare(a.manifest.at));
}

export interface NoteRestoreResult {
  ok: boolean;
  written: number;
  skipped: number;
  failed: number;
  message: string;
}

/** 一键恢复：先把当前内容留底，再按 manifest 覆盖；每个文件写后重读校验。 */
export async function restoreNoteBackup(app: App, entry: NoteBackupEntry): Promise<NoteRestoreResult> {
  const paths = entry.manifest.files.map((f) => f.path);
  const before = await createNoteBackup(app, paths, "恢复前留底");
  if (!before) {
    return { ok: false, written: 0, skipped: 0, failed: 0, message: "方舆：恢复前留底失败，未改动任何笔记" };
  }

  let written = 0;
  let skipped = 0;
  let failed = 0;
  for (const f of entry.manifest.files) {
    const text = await readText(app, `${entry.dir}/files/${f.file}`);
    if (text == null) {
      failed++;
      continue;
    }
    try {
      const current = await readText(app, f.path);
      if (current === text) {
        skipped++;
        continue;
      }
      await app.vault.adapter.write(f.path, text);
      const back = await readText(app, f.path);
      if (back !== text) {
        failed++;
        continue;
      }
      written++;
    } catch {
      failed++;
    }
  }
  const ok = failed === 0;
  return {
    ok,
    written,
    skipped,
    failed,
    message:
      `方舆：${ok ? "已恢复" : "恢复完成但有失败"} —— 写入 ${written} 篇，相同跳过 ${skipped} 篇` +
      (failed ? `，失败 ${failed} 篇` : "") +
      `（恢复前的内容已留底）`,
  };
}

/** 最近一份备份；没有返回 null。 */
export async function latestNoteBackup(app: App): Promise<NoteBackupEntry | null> {
  const all = await listNoteBackups(app);
  return all[0] ?? null;
}
