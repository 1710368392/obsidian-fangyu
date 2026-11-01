/** 笔记写回事务：把「读 → 纯文本补丁 → 没变就不写 → 写回」这一段从视图里拿出来。
 *
 *  mapView / propsPanel 原先各抄一份这五行，抄出来的差异是要命的，所以这里
 *  **只收事务，不收反应**：重建索引、撤销栈、重绘、Notice 全部留在调用方。
 *  两条已验证的教训写在这里当注释，别藏进公共层：
 *  ① 演出台的区间/关键帧写回**不能 await rebuildIndex()**——它带着 refreshViews
 *    整条链，站在写回队列里等会挂几秒，最后弹一句「没写进笔记」（其实已经写了）；
 *  ② 新建标点**必须等**索引（先 260ms 让 metadataCache 追上，再 rebuild），
 *    否则选不中新点。同一个「写完」，两种收尾，所以不合并成一个 writeAndRefresh()。
 *
 *  「没变就不写」是这里统一带来的行为变化：拖拽落点若坐标没变，以前也会
 *  vault.modify 一次（触发整轮索引重建），现在跳过。
 */
import { App, TFile } from "obsidian";

/** 返回 null = 补丁自己放弃（例如笔记里找不到目标字段），与「算了但没变化」区分开 */
export type NotePatch = (raw: string) => string | null;

export interface PatchOutcome {
  /** 文件在不在、写没写成功 */
  ok: boolean;
  /** 真的落盘了 */
  changed: boolean;
  before: string;
  after: string;
  reason?: "no-file" | "patch-null" | "no-change";
}

const NO_FILE: PatchOutcome = { ok: false, changed: false, before: "", after: "", reason: "no-file" };

/** 行级补丁事务：读原文 → 算新文本 → 相同则不写 → 写回。undo 闭包用 before/after。 */
export async function patchNote(app: App, path: string, patch: NotePatch): Promise<PatchOutcome> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return NO_FILE;
  const before = await app.vault.read(f);
  const next = patch(before);
  if (next == null) return { ok: true, changed: false, before, after: before, reason: "patch-null" };
  if (next === before) return { ok: true, changed: false, before, after: before, reason: "no-change" };
  await app.vault.modify(f, next);
  return { ok: true, changed: true, before, after: next };
}

/** 按行补丁（spliceStyleBlock / routeStops 那一族都是行数组进出行数组） */
export async function patchNoteLines(
  app: App,
  path: string,
  patch: (lines: string[]) => string[] | null
): Promise<PatchOutcome> {
  return patchNote(app, path, (raw) => {
    const next = patch(raw.split(/\r?\n/));
    return next ? next.join("\n") : null;
  });
}

/** 整文件原文写回：撤销/重做的闭包就是它——原始字节即快照 */
export async function writeNoteRaw(app: App, path: string, raw: string): Promise<boolean> {
  const f = app.vault.getAbstractFileByPath(path);
  if (!(f instanceof TFile)) return false;
  await app.vault.modify(f, raw);
  return true;
}

/** 新建笔记；同名则不覆盖，返回 false 交给调用方提示 */
export async function createNote(app: App, path: string, text: string): Promise<boolean> {
  if (app.vault.getAbstractFileByPath(path)) return false;
  await app.vault.create(path, text);
  return true;
}

export async function ensureFolder(app: App, folder: string): Promise<void> {
  if (!folder) return;
  if (await app.vault.adapter.exists(folder)) return;
  // 并发新建标点会同时撞进同一个目录：mkdir 已存在时抛错，吞掉
  try { await app.vault.adapter.mkdir(folder); } catch (e) {}
}

/** 文件名清洗：Windows 非法字符换掉。地点用 `_`、演出用 `-`，两处历史不同，保留成参数；
 *  `max` 不给就不截断（只有新建地点当年截了 60 字） */
export function safeNoteName(
  raw: string,
  o: { sub?: string; max?: number; trim?: boolean; fallback?: string } = {}
): string {
  const { sub = "_", max, trim = false, fallback = "未命名" } = o;
  const s = String(raw ?? "").replace(/[\\/:*?"<>|]/g, sub);
  const t = trim ? s.trim() : s;
  return (max ? t.slice(0, max) : t) || fallback;
}

export function joinNotePath(folder: string, name: string): string {
  const f = String(folder ?? "").replace(/^\/+|\/+$/g, "");
  return f ? `${f}/${name}` : name;
}

/** 同目录下不撞名：base.md → base 2.md → base 3.md…
 *  存在性判断注入进来：视图用 adapter.exists（异步），复制演出用 getAbstractFileByPath（同步）。 */
export async function uniqueNotePath(
  exists: (p: string) => boolean | Promise<boolean>,
  folder: string,
  base: string
): Promise<string> {
  let path = joinNotePath(folder, `${base}.md`);
  for (let i = 2; await exists(path); i++) path = joinNotePath(folder, `${base} ${i}.md`);
  return path;
}

/** frontmatter 里带引号的字符串值（反斜杠与双引号都要逃） */
export function yamlQuote(v: string): string {
  return `"${String(v ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/* ───────────────────── 笔记正文模板（纯文本，字段顺序即契约） ───────────────────── */

export interface PlaceNoteInput {
  layer: string;
  /** 已投影好的坐标行值：真实地理 `纬度, 经度`，自定义世界 `x%, y%` */
  coord: string;
  /** 自定义世界 id；给了就同时写 `世界:`，坐标走百分比 */
  world?: string;
  hierarchy?: string;
  exists?: string;
  icon?: string;
  /** always = 常显，其余 = 悬停 */
  preview?: string;
  previewTier?: string | number;
  /** 正文（弹窗里写的描述 + [[引用]]） */
  content?: string;
}

/** 新建标点笔记：类型/世界/坐标/分组/层级/存在/图标/预览 —— 缺的键不写空行 */
export function placeNoteLines(o: PlaceNoteInput): string[] {
  const lines: string[] = ["---", "类型: 地点"];
  if (o.world) {
    lines.push(`世界: ${o.world}`, `位置: ${o.coord}`);
  } else {
    lines.push(`坐标: ${o.coord}`);
  }
  lines.push(`分组: ${o.layer}`);
  if (o.hierarchy) lines.push(`层级: ${o.hierarchy}`);
  if (o.exists) lines.push(`存在: ${o.exists}`);
  if (o.icon) lines.push(`图标: ${o.icon}`);
  if (o.preview) {
    lines.push(`预览: ${o.preview === "always" ? "常显" : "悬停"}`);
    lines.push(`预览层级: ${o.previewTier}`);
  }
  lines.push("---");
  const body = (o.content ?? "").replace(/\s+$/, "");
  if (body) lines.push("", body);
  return lines;
}

/** 新建演出（故事）笔记：`存在` 由调用方格式化好，模块不依赖 ui/ 的年份函数 */
export function showNoteLines(o: { name: string; folder: string; existed: string; timebase?: string }): string[] {
  return [
    "---",
    "类型: 故事",
    `名称: ${yamlQuote(o.name)}`,
    ...(o.folder ? [`范围: ${yamlQuote(o.folder)}`] : []),
    `存在: ${o.existed}`,
    `时基: ${o.timebase || "1秒=6年"}`,
    "---",
    "",
    "由演出台新建。文字 / 时基 / 调度 / 镜头写在 frontmatter；素材来自本文件夹的标点与路线。",
  ];
}
