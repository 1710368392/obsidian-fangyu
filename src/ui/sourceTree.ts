import type { NewPlaceRecentMode, NewPlaceRecentRecord } from "../settings";

export interface NoteFileLike {
  path: string;
  basename: string;
  stat?: { ctime: number; mtime: number };
}

export interface FolderOrderRule {
  sortOrder?: string;
  customOrder?: string[];
  isPinned?: boolean;
}

export type FolderOrderMap = Record<string, FolderOrderRule>;

export interface SourceFileNode {
  kind: "file";
  path: string;
  name: string;
  file: NoteFileLike;
}

export interface SourceFolderNode {
  kind: "folder";
  path: string;
  name: string;
  children: SourceNode[];
}

export type SourceNode = SourceFileNode | SourceFolderNode;

export const RECENT_NOTE_LIMIT = 20;
export const SOURCE_TREE_INDENT_PX = 14;
const FANGYU_RECENT_LIMIT = 80;

function folderKey(path: string): string {
  return path.replace(/^\/+|\/+$/g, "");
}

function compareName(a: string, b: string): number {
  return a.localeCompare(b, "zh", { numeric: true });
}

function childRank(rule: FolderOrderRule | undefined, name: string): number {
  const i = rule?.customOrder?.indexOf(name) ?? -1;
  return i >= 0 ? i : Number.MAX_SAFE_INTEGER;
}

function sortNodes(nodes: SourceNode[], folderPath: string, order: FolderOrderMap): SourceNode[] {
  const rule = order[folderKey(folderPath)];
  const mode = rule?.sortOrder ?? "";
  const pinned = (n: SourceNode) => (n.kind === "folder" ? order[folderKey(n.path)]?.isPinned : false) ? 0 : 1;
  const base = (a: SourceNode, b: SourceNode) => pinned(a) - pinned(b);
  const sorted = [...nodes];
  if (mode === "custom" && rule?.customOrder?.length) {
    sorted.sort((a, b) => base(a, b) || childRank(rule, a.name) - childRank(rule, b.name) || compareName(a.name, b.name));
  } else if (mode === "byCreatedTimeDesc") {
    sorted.sort((a, b) => base(a, b) || (b.kind === "file" && a.kind === "file" ? (b.file.stat?.ctime ?? 0) - (a.file.stat?.ctime ?? 0) : compareName(a.name, b.name)));
  } else if (mode === "byModifiedTimeDesc") {
    sorted.sort((a, b) => base(a, b) || (b.kind === "file" && a.kind === "file" ? (b.file.stat?.mtime ?? 0) - (a.file.stat?.mtime ?? 0) : compareName(a.name, b.name)));
  } else {
    sorted.sort((a, b) => base(a, b) || (a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : compareName(a.name, b.name)));
  }
  for (const node of sorted) {
    if (node.kind === "folder") node.children = sortNodes(node.children, node.path, order);
  }
  return sorted;
}

export function buildNoteTree(files: readonly NoteFileLike[], order: FolderOrderMap = {}): SourceFolderNode {
  const root: SourceFolderNode = { kind: "folder", path: "", name: "", children: [] };
  const folders = new Map<string, SourceFolderNode>([["", root]]);
  for (const file of files) {
    const parts = file.path.split("/").filter(Boolean);
    const name = parts.pop() ?? file.basename;
    let parent = root;
    let path = "";
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      let folder = folders.get(path);
      if (!folder) {
        folder = { kind: "folder", path, name: part, children: [] };
        folders.set(path, folder);
        parent.children.push(folder);
      }
      parent = folder;
    }
    parent.children.push({ kind: "file", path: file.path, name, file });
  }
  root.children = sortNodes(root.children, "", order);
  return root;
}

export function flattenTree(root: SourceFolderNode): SourceFileNode[] {
  const out: SourceFileNode[] = [];
  const walk = (nodes: SourceNode[]) => {
    for (const node of nodes) {
      if (node.kind === "file") out.push(node);
      else walk(node.children);
    }
  };
  walk(root.children);
  return out;
}

export function matchingNotes(files: readonly NoteFileLike[], query: string): NoteFileLike[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...files];
  return files.filter((f) => f.path.toLocaleLowerCase().includes(q));
}

function uniquePaths(paths: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of paths) {
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

export function obsidianRecentPaths(
  files: readonly NoteFileLike[],
  pluginPaths: readonly string[] = [],
  lastOpenPaths: readonly string[] = []
): string[] {
  const valid = new Set(files.map((f) => f.path));
  const explicit = uniquePaths([...pluginPaths, ...lastOpenPaths]).filter((p) => valid.has(p));
  const byMtime = [...files]
    .sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0) || compareName(a.path, b.path))
    .map((f) => f.path);
  return uniquePaths([...explicit, ...byMtime]).slice(0, RECENT_NOTE_LIMIT);
}

export function fangyuRecentPaths(
  records: readonly NewPlaceRecentRecord[],
  files: readonly NoteFileLike[]
): string[] {
  const valid = new Set(files.map((f) => f.path));
  return uniquePaths(
    [...records]
      .sort((a, b) => b.at - a.at)
      .map((r) => r.path)
      .filter((p) => valid.has(p))
  ).slice(0, RECENT_NOTE_LIMIT);
}

export function mergeRecentPaths(a: readonly string[], b: readonly string[], limit = RECENT_NOTE_LIMIT): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (path: string) => {
    if (!path || seen.has(path) || out.length >= limit) return;
    seen.add(path);
    out.push(path);
  };
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n && out.length < limit; i++) {
    if (i < a.length) push(a[i]);
    if (i < b.length) push(b[i]);
  }
  return out;
}

export function resolveRecentPaths(
  mode: NewPlaceRecentMode,
  files: readonly NoteFileLike[],
  fangyuRecords: readonly NewPlaceRecentRecord[],
  pluginPaths: readonly string[] = [],
  lastOpenPaths: readonly string[] = []
): string[] {
  const obsidian = obsidianRecentPaths(files, pluginPaths, lastOpenPaths);
  if (mode === "obsidian") return obsidian;
  const fangyu = fangyuRecentPaths(fangyuRecords, files);
  if (mode === "fangyu") return fangyu;
  return mergeRecentPaths(fangyu, obsidian);
}

export function pruneRecentRecords(
  records: readonly NewPlaceRecentRecord[],
  validPaths: ReadonlySet<string>,
  limit = FANGYU_RECENT_LIMIT
): NewPlaceRecentRecord[] {
  const seen = new Set<string>();
  const out: NewPlaceRecentRecord[] = [];
  for (const r of [...records].sort((a, b) => b.at - a.at)) {
    if (!validPaths.has(r.path) || seen.has(r.path) || !Number.isFinite(r.at)) continue;
    seen.add(r.path);
    out.push({ path: r.path, at: r.at });
    if (out.length >= limit) break;
  }
  return out;
}

export function touchRecentRecord(
  records: readonly NewPlaceRecentRecord[],
  path: string,
  at: number
): NewPlaceRecentRecord[] {
  const valid = new Set([...records.map((r) => r.path), path]);
  return pruneRecentRecords([{ path, at }, ...records.filter((r) => r.path !== path)], valid, FANGYU_RECENT_LIMIT);
}
