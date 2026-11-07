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
}

/** 新建标点的默认权重：注记门槛是 ≥2（`LABEL.tryWeight`），库内已有标点的
 *  权重均值约 2.11。不写这个字段时索引按内链+体量算，新笔记只有 ~1.0，
 *  建完自动缩放过去会是个没名字的小点。只影响新建，已有笔记不动。 */
const NEW_PLACE_WEIGHT = 2;

/** 新建标点的标记行：类型/世界/坐标/图层/层级/存在/权重/图标 —— 缺的键不写空行。
 *  **只写 frontmatter**：笔记是用户自己的内容笔记，正文归用户，插件不写。 */
export function placeNoteLines(o: PlaceNoteInput): string[] {
  const lines: string[] = ["---", "类型: 地点"];
  if (o.world) {
    lines.push(`世界: ${o.world}`, `位置: ${o.coord}`);
  } else {
    lines.push(`坐标: ${o.coord}`);
  }
  // 新笔记统一写 `图层:`；读取端仍同时认 `分组:`（老笔记不迁移）
  lines.push(`图层: ${o.layer}`);
  if (o.hierarchy) lines.push(`层级: ${o.hierarchy}`);
  if (o.exists) lines.push(`存在: ${o.exists}`);
  lines.push(`权重: ${NEW_PLACE_WEIGHT}`);
  if (o.icon) lines.push(`图标: ${o.icon}`);
  lines.push("---");
  return lines;
}

/* ───────────────────── 删除标点：只摘插件字段，正文与文件不动 ───────────────────── */

const P_COORD_KEYS = ["坐标", "经纬度", "coordinates", "coordinate", "location", "geo"];
const P_WORLD_KEYS = ["世界", "world"];
const P_POS_KEYS = ["位置", "pos", "position"];
const P_LIST_KEYS = ["地点", "多处", "places", "locations", "sites"];
const P_STYLE_KEYS = [
  "图层", "分组", "group", "类别", "layer", "category",
  "层级", "归属", "hierarchy", "region",
  "存在", "存续", "existed", "period", "年代",
  "图标", "icon",
  "权重", "weight",
  "预览", "preview", "预览层级", "previewTier",
  "坐标系", "crs", "coord_system",
];

const escKey = (k: string) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const topKeyRe = (keys: string[]) => new RegExp(`^(?:${keys.map(escKey).join("|")})\\s*[:：]`);

/** frontmatter 边界；没有 frontmatter 返回 -1 */
function frontmatterEnd(lines: string[]): number {
  if (!/^---\s*$/.test(lines[0] ?? "")) return -1;
  for (let i = 1; i < lines.length; i++) if (/^---\s*$/.test(lines[i])) return i;
  return -1;
}

/** 列表块：从 key 行到下一个顶层键之前。itemStart = 以 `- ` 开头的行 */
function listItemRanges(lines: string[], keyIdx: number, end: number): Array<[number, number]> {
  const items: Array<[number, number]> = [];
  for (let i = keyIdx + 1; i < end; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (/^\s*-\s/.test(line) || /^-\s/.test(line)) {
      items.push([i, i]);
    } else if (!/^\s/.test(line)) {
      break; // 下一个顶层键
    }
  }
  for (let k = 0; k < items.length; k++) {
    const next = items[k + 1]?.[0] ?? end;
    items[k][1] = next - 1;
  }
  // 去掉尾部的空行（留给下一个键）
  for (let k = 0; k < items.length; k++) {
    while (items[k][1] > items[k][0] && !lines[items[k][1]].trim()) items[k][1]--;
  }
  return items;
}

/** frontmatter 被摘空 → 整块去掉（不留一对空 `---`，让笔记回到普通笔记） */
function collapseEmptyFrontmatter(out: string[]): string[] {
  if (!/^---\s*$/.test(out[0] ?? "")) return out;
  let end = -1;
  for (let i = 1; i < out.length; i++) if (/^---\s*$/.test(out[i])) { end = i; break; }
  if (end < 0) return out;
  if (out.slice(1, end).some((l) => l.trim())) return out;
  const rest = out.slice(end + 1);
  while (rest.length && !rest[0].trim()) rest.shift();
  return rest;
}

/** 摘掉一篇笔记的全部标点标记（行级，不碰正文、不删文件、不碰其它用户字段）。
 *  返回 null = 没有 frontmatter（无从摘除）。 */
export function stripAllPlaceMarkers(raw: string): string | null {
  const lines = raw.split(/\r?\n/);
  const end = frontmatterEnd(lines);
  if (end < 0) return null;
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i === 0 || i >= end) {
      out.push(lines[i]);
      continue;
    }
    const line = lines[i];
    // 列表型坐标：整块摘（这里没有「留一项」的问题，因为不再有点了）
    if (topKeyRe(P_LIST_KEYS).test(line)) {
      const ranges = listItemRanges(lines, i, end);
      i = ranges.length ? ranges[ranges.length - 1][1] : i;
      continue;
    }
    if (topKeyRe([...P_COORD_KEYS, ...P_WORLD_KEYS, ...P_POS_KEYS, ...P_STYLE_KEYS]).test(line)) {
      continue;
    }
    // 类型：只摘「地点 / 事件」，故事/路线/路线册 的 类型 是别的身份
    if (/^(?:类型|type|kind)\s*[:：]\s*(地点|事件)\s*$/.test(line)) continue;
    out.push(line);
  }
  return collapseEmptyFrontmatter(out).join("\n");
}

/** 删除单个标点：坐标键摘一行；多地点只摘对应那一项。
 *  若这篇笔记还有别的点（例如同时有 `坐标` 与 `地点`），只摘这一项，不动共享标记；
 *  摘完不再是点，就整篇剥标记。返回 null = 找不到对应行（不写盘）。 */
export function stripOnePlace(
  raw: string,
  place: { key: string; field: "coord" | "list"; index: number }
): string | null {
  const lines = raw.split(/\r?\n/);
  const end = frontmatterEnd(lines);
  if (end < 0) return null;

  if (place.field === "list") {
    const keyIdx = lines.findIndex((l, i) => i > 0 && i < end && new RegExp(`^${escKey(place.key)}\\s*[:：]`).test(l));
    if (keyIdx < 0) return null;
    const ranges = listItemRanges(lines, keyIdx, end);
    if (place.index < 0 || place.index >= ranges.length) return null;
    const [from, to] = ranges[place.index];
    lines.splice(from, to - from + 1);
    // 块空了：连键行一起摘
    const newEnd = frontmatterEnd(lines);
    if (!listItemRanges(lines, keyIdx, newEnd).length) lines.splice(keyIdx, 1);
    const stillPlace = hasOtherPlaceSource(lines);
    return stillPlace ? lines.join("\n") : stripAllPlaceMarkers(lines.join("\n"));
  }

  const keyRe = new RegExp(`^${escKey(place.key)}\\s*[:：]`);
  const idx = lines.findIndex((l, i) => i > 0 && i < end && keyRe.test(l));
  if (idx < 0) return null;
  lines.splice(idx, 1);
  // 图片世界点位：连带 `世界:` 一起摘
  if (P_POS_KEYS.includes(place.key) || P_WORLD_KEYS.includes(place.key)) {
    const wi = lines.findIndex((l, i) => i > 0 && i < end && topKeyRe(P_WORLD_KEYS).test(l));
    if (wi >= 0) lines.splice(wi, 1);
  }
  const stillPlace = hasOtherPlaceSource(lines);
  return stillPlace ? lines.join("\n") : stripAllPlaceMarkers(lines.join("\n"));
}

function hasOtherPlaceSource(lines: string[]): boolean {
  const end = frontmatterEnd(lines);
  if (end < 0) return false;
  for (let i = 1; i < end; i++) {
    if (topKeyRe(P_COORD_KEYS).test(lines[i]) || topKeyRe(P_WORLD_KEYS).test(lines[i])) return true;
    if (topKeyRe(P_LIST_KEYS).test(lines[i]) && listItemRanges(lines, i, end).length > 0) return true;
  }
  return false;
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
