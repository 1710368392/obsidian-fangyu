/** 图数据写前守卫（2026-11-11 拍板 B；权威口径见 docs/03-路线图.md §四、23 号方案 §3.3）
 *
 *  背景：P0-1 把图数据收进单文件 `<库根>/方舆/earth.yaml` 之后，冲突责任从
 *  Obsidian 转到插件自己。用户手改、或另一台设备同步回来时，整篇 dump 会静默覆盖。
 *
 *  口径：
 *    ① 读侧用 snapshotOf() 记下 mtime + 文本指纹；
 *    ② 写前重新读一次并比对，不一致 = 外部改动；
 *    ③ 先把磁盘上的原件**原样留一份冲突快照**，再按 points[].id 逐条合并：
 *       以磁盘最新版本为底，只覆盖本次自己改动的字段，用户手改一律保留；
 *    ④ 给一句提示 + 追加一条操作日志；
 *    ⑤ 备份轮换只「算清单」，绝不自动删文件；
 *    ⑥ 备份保持**不可见**（11-11 拍板：后台职责，不进用户视野），提示文案不暴露后台路径。
 *       配套要求：插件内提供「查看 / 恢复备份」入口，否则用户出事时找不到留底。
 *
 *  设计约束：核心是纯函数 + 可注入 EarthIO，不 import obsidian，也不 import js-yaml
 *  （parse / stringify 由调用方注入，运行时用 js-yaml），单测能完整跑一遍写流程。
 *
 *  ⚠ 现状：运行时读侧尚未接线（P0-1 第 6 步），本模块**暂无调用点**。
 *     真正生效要等切读时把读侧 / 写侧接上来，顺序见 docs/03-路线图.md 的 P0-1 执行顺序。
 */

export interface EarthPoint {
  id: string;
  [key: string]: unknown;
}

export interface EarthDoc {
  points: EarthPoint[];
  [key: string]: unknown;
}

/** 本次要写的字段：点位 id → 字段名 → 值。只列改动过的字段，不整点覆盖。 */
export type PointChanges = Record<string, Record<string, unknown>>;

export interface EarthFile {
  text: string;
  mtime: number;
}

export interface EarthSnapshot extends EarthFile {
  hash: string;
}

export interface EarthBackupEntry {
  path: string;
  mtime: number;
}

export interface EarthIO {
  read(path: string): Promise<EarthFile | null>;
  write(path: string, text: string): Promise<void>;
  list(dir: string): Promise<EarthBackupEntry[]>;
  appendLog(path: string, line: string): Promise<void>;
  now(): Date;
}

export interface EarthLogEntry {
  at: string;
  dataPath: string;
  conflict: boolean;
  snapshotPath: string | null;
  changedIds: string[];
  issues: string[];
}

export interface EarthWriteInput {
  dataPath: string;
  backupDir: string;
  /** 上次读到的快照，由读侧记录并一路带到写侧。 */
  before: EarthSnapshot;
  changes: PointChanges;
  parse: (text: string) => EarthDoc;
  stringify: (doc: EarthDoc) => string;
  io: EarthIO;
}

export interface EarthWriteResult {
  wrote: boolean;
  conflict: boolean;
  snapshotPath: string | null;
  notice: string;
  issues: string[];
  doc: EarthDoc | null;
  /** 只返回「建议删除」的清单；删文件由调用方在确认后执行。 */
  prune: string[];
  log: EarthLogEntry | null;
}

/** 文本指纹：双路 FNV-1a，只用于判断「有没有变」，不作安全用途。 */
export function hashText(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i) & 0xff;
    a = Math.imul(a ^ c, 0x01000193) >>> 0;
    b = Math.imul(b ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export function snapshotOf(file: EarthFile): EarthSnapshot {
  return { text: file.text, mtime: file.mtime, hash: hashText(file.text) };
}

export function hasExternalChange(before: EarthSnapshot, current: EarthFile): boolean {
  return current.mtime !== before.mtime || hashText(current.text) !== before.hash;
}

/** 拆出文件开头连续的 # 注释行；整篇重写时用它把说明保住。 */
export function splitHeader(text: string): { header: string; body: string } {
  const lines = text.split("\n");
  let n = 0;
  while (n < lines.length && lines[n].startsWith("#")) n++;
  return { header: lines.slice(0, n).join("\n") + (n ? "\n" : ""), body: lines.slice(n).join("\n") };
}

/** 以磁盘最新版本为底，只覆盖本次改动的字段；用户手改、新增点与其它顶层字段全部保留。 */
export function mergeEarthDoc(
  current: EarthDoc,
  changes: PointChanges
): { doc: EarthDoc; issues: string[] } {
  const issues: string[] = [];
  const points = (Array.isArray(current.points) ? current.points : []).map((p) => ({ ...p }));
  const byId = new Map<string, EarthPoint>();
  for (const p of points) if (p && typeof p.id === "string") byId.set(p.id, p);

  for (const [id, patch] of Object.entries(changes)) {
    const target = byId.get(id);
    if (!target) {
      issues.push(`点位 ${id} 已被外部删除，本次改动未写入（不静默重建）`);
      continue;
    }
    for (const [key, value] of Object.entries(patch)) {
      if (key === "id") {
        issues.push(`点位 ${id} 的 id 不允许覆盖（合并锚）`);
        continue;
      }
      target[key] = value;
    }
  }
  return { doc: { ...current, points }, issues };
}

export type BackupKind = "earth" | "earth-verified" | "earth-conflict" | "other";

export function backupKindOf(path: string): BackupKind {
  const name = path.split(/[\\/]/).pop() ?? path;
  if (name.startsWith("earth-conflict-")) return "earth-conflict";
  if (name.startsWith("earth-verified-")) return "earth-verified";
  if (name.startsWith("earth-")) return "earth";
  return "other";
}

/** 备份轮换建议：同一「类型 + 日期」只留最后一份，整体留最近 max 份（23 号 §八#8）。
 *  冲突快照是证据，**不参与轮换**，永远不会进待删清单。
 *  只返回清单，绝不自动删——删文件由调用方在两次确认后执行。
 */
export function planBackupPrune(entries: EarthBackupEntry[], max = 10): string[] {
  const dayOf = (path: string): string => {
    const m = /(\d{4}-\d{2}-\d{2})/.exec(path.split(/[\\/]/).pop() ?? path);
    return m ? m[1] : "unknown";
  };
  const regular = entries.filter((e) => {
    const kind = backupKindOf(e.path);
    return (kind === "earth" || kind === "earth-verified") && /\.ya?ml$/i.test(e.path);
  });

  const groups = new Map<string, EarthBackupEntry[]>();
  for (const e of regular) {
    const key = backupKindOf(e.path) + "|" + dayOf(e.path);
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }

  const kept: EarthBackupEntry[] = [];
  const prune: string[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => b.mtime - a.mtime);
    kept.push(sorted[0]);
    for (const e of sorted.slice(1)) prune.push(e.path);
  }
  kept.sort((a, b) => b.mtime - a.mtime);
  for (const e of kept.slice(max)) prune.push(e.path);
  return prune;
}

export function conflictNotice(changed: number): string {
  return `方舆：图数据被外部改过，已按点位合并（${changed} 处改动），并已自动留底`;
}

function stampOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** 一次完整写流程：比对 → 留底 → 合并 → 写回（保留头部）→ 记日志 → 算轮换清单。 */
export async function prepareEarthWrite(input: EarthWriteInput): Promise<EarthWriteResult> {
  const { io, dataPath, backupDir, before, changes, parse, stringify } = input;
  const changedIds = Object.keys(changes);
  const result: EarthWriteResult = {
    wrote: false,
    conflict: false,
    snapshotPath: null,
    notice: "",
    issues: [],
    doc: null,
    prune: [],
    log: null,
  };

  const current = await io.read(dataPath);
  if (!current) {
    result.issues.push(`图数据文件不存在：${dataPath}`);
    result.notice = "方舆：找不到图数据文件，本次未写入";
    return result;
  }

  result.conflict = hasExternalChange(before, current);
  const { header, body } = splitHeader(current.text);

  let currentDoc: EarthDoc;
  try {
    currentDoc = parse(body);
  } catch (e) {
    result.issues.push(`图数据解析失败：${e instanceof Error ? e.message : String(e)}`);
    result.notice = "方舆：图数据解析失败，本次未写入（文件未改动）";
    return result;
  }

  const merged = mergeEarthDoc(currentDoc, changes);
  result.issues.push(...merged.issues);
  result.doc = merged.doc;

  if (result.conflict) {
    const snapshotPath = `${backupDir}/earth-conflict-${stampOf(io.now())}.yaml`;
    await io.write(snapshotPath, current.text);
    result.snapshotPath = snapshotPath;
    result.notice = conflictNotice(changedIds.length);
  } else {
    result.notice = changedIds.length ? `方舆：已写入 ${changedIds.length} 处改动` : "";
  }

  await io.write(dataPath, header + stringify(merged.doc));

  const log: EarthLogEntry = {
    at: io.now().toISOString(),
    dataPath,
    conflict: result.conflict,
    snapshotPath: result.snapshotPath,
    changedIds,
    issues: result.issues,
  };
  await io.appendLog(`${backupDir}/operations.jsonl`, JSON.stringify(log) + "\n");
  result.log = log;
  result.wrote = true;
  result.prune = planBackupPrune(await io.list(backupDir));
  if (result.issues.length) {
    result.notice += `；${result.issues.length} 条需确认：${result.issues.join("；")}`;
  }
  return result;
}
