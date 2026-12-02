import { App, TFile } from "obsidian";
import type { FolderOrderMap, NoteFileLike } from "./sourceTree";

export interface NoteSourceData {
  files: NoteFileLike[];
  order: FolderOrderMap;
  recentPluginPaths: string[];
  lastOpenPaths: string[];
}

async function readJson(app: App, path: string): Promise<any | null> {
  try {
    if (!(await app.vault.adapter.exists(path))) return null;
    return JSON.parse(await app.vault.adapter.read(path));
  } catch {
    return null;
  }
}

/** 文件树顺序优先兼容 Flexplorer 的 customOrder；没有该插件时回退 Obsidian 默认名称序。 */
export async function loadNoteSourceData(app: App): Promise<NoteSourceData> {
  const files: NoteFileLike[] = app.vault.getMarkdownFiles().map((f: TFile) => ({
    path: f.path,
    basename: f.basename,
    stat: { ctime: f.stat.ctime, mtime: f.stat.mtime },
  }));
  const configDir = app.vault.configDir;
  const flex = await readJson(app, `${configDir}/plugins/flexplorer/data.json`);
  const order: FolderOrderMap = {};
  for (const [path, value] of Object.entries(flex?.items ?? {})) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    order[path.replace(/^\/+|\/+$/g, "")] = {
      sortOrder: typeof v.sortOrder === "string" ? v.sortOrder : undefined,
      customOrder: Array.isArray(v.customOrder) ? v.customOrder.filter((x): x is string => typeof x === "string") : undefined,
      isPinned: v.isPinned === true,
    };
  }

  const recent = await readJson(app, `${configDir}/plugins/recent-files-obsidian/data.json`);
  const recentPluginPaths = Array.isArray(recent?.recentFiles)
    ? recent.recentFiles
        .map((x: unknown) => x && typeof x === "object" ? String((x as { path?: unknown }).path ?? "") : "")
        .filter(Boolean)
    : [];
  let lastOpenPaths: string[] = [];
  try {
    lastOpenPaths = app.workspace.getLastOpenFiles?.() ?? [];
  } catch {
    lastOpenPaths = [];
  }
  return { files, order, recentPluginPaths, lastOpenPaths };
}
