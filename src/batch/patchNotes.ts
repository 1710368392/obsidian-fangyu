/**
 * 批量写回的行级补丁（纯函数，无 obsidian 依赖）。
 *
 * 纪律：
 *  - 只动目标字段那一行 / `样式:` 块里的目标子键 / `地点:` 列表里的目标项；
 *  - 其余行、注释、缩进、CRLF 原样保留；
 *  - 定位不到、写法看不懂 → 返回 blocked 原因，调用方跳过该行并逐条报路径 + 原因。
 */

import { parseExistSpans, type YearSpan } from "../core/geo/year";
import type { PlaceStylePatch } from "../write/placeAppearance";
import { applyPlaceAppearance } from "../write/placeAppearance";
import {
  PLACE_EXIST_KEYS,
  PLACE_HIERARCHY_KEYS,
  PLACE_ICON_KEYS,
  PLACE_LAYER_KEYS,
  PLACE_PREVIEW_KEYS,
  PLACE_PREVIEW_TIER_KEYS,
  PLACE_TYPE_KEYS,
  PLACE_WEIGHT_KEYS,
  ROUTE_BRUSH_KEYS,
  ROUTE_LAYER_KEYS,
  ROUTE_STYLE_KEYS,
  type PlaceRow,
  type RouteRow,
} from "./rowModel";

export type SetMode = { mode: "set"; value: string | number };
export type OptionalMode = { mode: "set"; value: string | number } | { mode: "clear" };

export interface PlaceChangeSet {
  layer?: { value: string };
  type?: { value: string };
  exists?: OptionalMode;
  color?: OptionalMode;
  shape?: OptionalMode;
  size?: { mode: "set"; value: number } | { mode: "clear" };
  opacity?: { mode: "set"; value: number } | { mode: "clear" };
  labelSize?: { mode: "set"; value: number } | { mode: "clear" };
  icon?: OptionalMode;
  /** 允许把多段合并成单段。默认 false：多段行遇到单段新值会逐行跳过。 */
  allowCollapse?: boolean;
}

export interface RouteChangeSet {
  layer?: { value: string };
  style?: OptionalMode;
  brush?: OptionalMode;
}

export interface FieldDiff {
  field: string;
  oldText: string;
  newText: string;
}

export interface PatchResult {
  raw: string;
  blocked?: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function yamlScalar(v: string): string {
  const s = String(v);
  if (/^[^\s\-?:,[\]{}#&*!|>'"%@`][^#:\n]*$/.test(s) && !/^(true|false|null|yes|no)$/i.test(s)) return s;
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function splitDocument(raw: string): { lines: string[]; eol: string } {
  return { lines: raw.split(/\r?\n/), eol: /\r\n/.test(raw) ? "\r\n" : "\n" };
}

function joinDocument(lines: string[], eol: string): string {
  return lines.join(eol);
}

/** 只改顶层 frontmatter 字段（`^键:`，不带缩进）。避免 setFieldLine 误伤列表项里的同名键。 */
export function setTopField(content: string, keys: string[], value: string | null): string {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---/.exec(content);
  if (!m) {
    if (value == null) return content;
    const nl = /\r\n/.test(content) ? "\r\n" : "\n";
    return `---${nl}${keys[0]}: ${value}${nl}---${nl}${nl}${content}`;
  }
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const idx = lines.findIndex((l) => keys.some((k) => new RegExp(`^${escapeRe(k)}\\s*[:：]`).test(l)));
  if (value == null) {
    if (idx < 0) return content;
    lines.splice(idx, 1);
  } else if (idx >= 0) {
    const used = keys.find((k) => new RegExp(`^${escapeRe(k)}\\s*[:：]`).test(lines[idx])) ?? keys[0];
    lines[idx] = `${used}: ${value}`;
  } else {
    lines.push(`${keys[0]}: ${value}`);
  }
  return `---${nl}${lines.join(nl)}${nl}---` + content.slice(m[0].length);
}

// ── `地点:` 列表项的定位与行级补丁 ─────────────────────────────────────────

interface ListItemRange {
  start: number;
  end: number;
  indent: number;
}

interface ListBlock {
  keyLine: number;
  fmEnd: number;
  items: ListItemRange[];
}

const ITEM_RE = /^(\s*)-(\s|$)/;

function findListBlock(lines: string[], key: string, fmEnd: number): ListBlock | null {
  let keyLine = -1;
  for (let i = 1; i < fmEnd; i++) {
    if (new RegExp(`^${escapeRe(key)}\\s*[:：]`).test(lines[i])) {
      keyLine = i;
      break;
    }
  }
  if (keyLine < 0) return null;
  let bodyEnd = keyLine + 1;
  while (bodyEnd < fmEnd && (lines[bodyEnd].startsWith(" ") || lines[bodyEnd].startsWith("\t") || lines[bodyEnd].trim() === "")) bodyEnd++;
  const items: ListItemRange[] = [];
  let itemIndent = -1;
  for (let i = keyLine + 1; i < bodyEnd; i++) {
    const m = ITEM_RE.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    if (itemIndent < 0) itemIndent = indent;
    if (indent !== itemIndent) continue;
    const prev = items[items.length - 1];
    if (prev) prev.end = i;
    items.push({ start: i, end: bodyEnd, indent });
  }
  if (!items.length) return null;
  return { keyLine, fmEnd, items };
}

function itemInnerText(line: string): string {
  return line.replace(/^\s*-\s?/, "");
}

function isObjectItem(lines: string[], item: ListItemRange): boolean {
  const startText = itemInnerText(lines[item.start]);
  if (/^[[{]/ .test(startText)) return false;
  if (/^(名称|name|标题|title)\s*[:：]/.test(startText)) return true;
  for (let i = item.start + 1; i < item.end; i++) {
    if (/^\s*(名称|name|标题|title)\s*[:：]/.test(lines[i])) return true;
  }
  return false;
}

function lastContentIndex(lines: string[], item: ListItemRange): number {
  let i = item.end - 1;
  while (i > item.start && lines[i].trim() === "") i--;
  return i;
}

function childIndent(lines: string[], item: ListItemRange): string {
  for (let i = item.start + 1; i < item.end; i++) {
    const m = /^(\s*)\S/.exec(lines[i]);
    if (m && m[1].length > item.indent) return m[1];
  }
  return " ".repeat(item.indent + 2);
}

function replaceOrInsertField(
  lines: string[],
  item: ListItemRange,
  keys: string[],
  value: string | null
): string[] {
  let idx = -1;
  let prefix = "";
  let used = keys[0];
  for (let i = item.start; i < item.end; i++) {
    const m = /^(\s*)(-\s*)?([^:：]+)\s*[:：]/.exec(lines[i]);
    if (!m) continue;
    const key = m[3].trim();
    if (!keys.includes(key)) continue;
    idx = i;
    prefix = m[1] + (m[2] ?? "");
    used = key;
    break;
  }
  const out = lines.slice();
  if (value == null) {
    if (idx >= 0) out.splice(idx, 1);
    return out;
  }
  if (idx >= 0) {
    out[idx] = `${prefix}${used}: ${value}`;
    return out;
  }
  const at = lastContentIndex(lines, item) + 1;
  out.splice(at, 0, `${childIndent(lines, item)}${keys[0]}: ${value}`);
  return out;
}

/** 列表项的名称键（块写法）；与解析端 `名称` 同一套别名 */
const ITEM_NAME_KEYS = ["名称", "name", "标题", "title"];

/** 单行管道写法 `- 名称 | 坐标 | …`：只改第一段的名称 */
function patchScalarItemName(lines: string[], item: ListItemRange, value: string): string[] | null {
  const line = lines[item.start];
  const m = /^(\s*-\s*)(.*)$/.exec(line);
  if (!m) return null;
  const segs = m[2].split("|");
  // 无管道 = 名称和坐标连在一段里，拆不开
  if (segs.length < 2) return null;
  segs[0] = ` ${value} `;
  const out = lines.slice();
  out[item.start] = `${m[1]}${segs.join("|").replace(/\s+$/, "")}`;
  return out;
}

function patchScalarItemField(
  lines: string[],
  item: ListItemRange,
  field: "exists" | "hierarchy",
  value: string | null
): string[] | null {
  const line = lines[item.start];
  const m = /^(\s*-\s*)(.*)$/.exec(line);
  if (!m) return null;
  const segs = m[2].split("|");
  // 只有 `名称 | 坐标` 两段；「甲 30.1, 111.2」这种无管道写法没有年代/层级槽位
  if (segs.length < 2) return null;
  const idx = field === "exists" ? 2 : 3;
  const hasLater = segs.slice(idx + 1).some((s) => s.trim());
  if (value == null) {
    if (idx >= segs.length) return lines.slice();
    if (hasLater) segs[idx] = " ";
    else {
      segs.splice(idx, 1);
      while (segs.length > 2 && !segs[segs.length - 1].trim()) segs.pop();
    }
  } else {
    while (segs.length <= idx) segs.push(" ");
    segs[idx] = ` ${value} `;
  }
  const out = lines.slice();
  out[item.start] = `${m[1]}${segs.join("|").replace(/\s+$/, "")}`;
  return out;
}

/** 多地点笔记：只改第 `sourceIndex` 项的图层 / 存在 / 层级 / 图标。
 *  `sourceIndex` 是**原文序号**（坏项也占号），与解析端 `source.index` 同一口径。
 *  纯函数；定位不到或写法不支持时返回 `blocked` 原因，调用方原样提示。 */
export function patchListItemField(
  raw: string,
  sourceKey: string,
  sourceIndex: number,
  field: "layer" | "exists" | "hierarchy" | "icon" | "name" | "weight" | "preview" | "previewTier",
  value: string | null
): PatchResult {
  const { lines, eol } = splitDocument(raw);
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!fm) return { raw, blocked: "笔记没有 frontmatter，无法定位列表项" };
  const fmEnd = fm[1].split(/\r?\n/).length + 1;
  // `地点: [{...}]` 整段行内数组：列表块找不到项，单独给出可行动的提示
  for (let i = 1; i < fmEnd; i++) {
    if (!new RegExp(`^${escapeRe(sourceKey)}\\s*[:：]`).test(lines[i])) continue;
    const rest = lines[i].replace(/^[^:：]*[:：]/, "").trim();
    if (rest.startsWith("[")) {
      return { raw, blocked: `\`${sourceKey}:\` 整段是行内数组写法，暂不支持逐条改；请改成多行块写法（\`- 名称:\` 换行后写坐标等）` };
    }
    break;
  }
  const block = findListBlock(lines, sourceKey, fmEnd);
  if (!block) return { raw, blocked: `找不到 \`${sourceKey}:\` 列表` };
  const item = block.items[sourceIndex];
  if (!item) return { raw, blocked: `\`${sourceKey}:\` 第 ${sourceIndex + 1} 项已不存在（笔记可能被改过）` };
  const startText = itemInnerText(lines[item.start]);
  if (/^[[{]/.test(startText)) {
    return { raw, blocked: "这条是行内对象写法（`- {…}`），面板与批量表都不支持逐条改；请改成块写法（`- 名称:` 换行后写坐标等）" };
  }
  if (field === "name" && (!value || !value.trim())) {
    return { raw, blocked: "列表项名称不能为空（清空会把这一条从地图上抹掉）" };
  }
  const objectItem = isObjectItem(lines, item);
  let next: string[] | null = null;
  if (!objectItem) {
    if (field === "layer" || field === "icon" || field === "weight" || field === "preview" || field === "previewTier") {
      const slot = field === "layer" ? "图层" : field === "icon" ? "图标" : field === "weight" ? "权重" : field === "preview" ? "预览" : "预览层级";
      return { raw, blocked: `这条是单行管道写法，没有${slot}槽位；${slot}请改成对象写法（\`- 名称:\` + 缩进的 \`${slot}:\`）` };
    }
    if (field === "name") {
      next = patchScalarItemName(lines, item, value!.trim());
      if (!next) {
        return { raw, blocked: "这条是单行无管道写法（名称和坐标连在一起），无法安全改名；请改成 `- 名称 | 坐标` 或对象写法" };
      }
    } else {
      next = patchScalarItemField(lines, item, field, value);
      if (!next) return { raw, blocked: "这条是单行写法且缺少管道，无法定位年代/层级" };
    }
  } else {
    const keys =
      field === "name"
        ? ITEM_NAME_KEYS
        : field === "layer"
          ? PLACE_LAYER_KEYS
          : field === "exists"
            ? PLACE_EXIST_KEYS
            : field === "icon"
              ? PLACE_ICON_KEYS
              : field === "weight"
                ? PLACE_WEIGHT_KEYS
                : field === "preview"
                  ? PLACE_PREVIEW_KEYS
                  : field === "previewTier"
                    ? PLACE_PREVIEW_TIER_KEYS
                    : PLACE_HIERARCHY_KEYS;
    next = replaceOrInsertField(lines, item, keys, value);
  }
  return { raw: joinDocument(next, eol) };
}

/** 批量写回入口（保留旧签名）：转调 `patchListItemField`。 */
function patchListItem(
  raw: string,
  row: PlaceRow,
  field: "layer" | "exists" | "hierarchy" | "icon",
  value: string | null
): PatchResult {
  return patchListItemField(raw, row.sourceKey, row.sourceIndex, field, value);
}

// ── 标点补丁 ───────────────────────────────────────────────────────────────

const SHAPE_ID: Record<string, string> = { 圆: "circle", 圆形: "circle", 方: "square", 方形: "square", 菱: "diamond", 菱形: "diamond", 三角: "triangle", 三角形: "triangle" };

function shapeText(id: string | undefined): string {
  const table: Record<string, string> = { circle: "圆", square: "方", diamond: "菱", triangle: "三角", 圆: "圆", 圆形: "圆", 方: "方", 方形: "方", 菱: "菱", 菱形: "菱", 三角: "三角", 三角形: "三角" };
  return table[id ?? ""] ?? "—";
}

function styleValue(change: OptionalMode | { mode: "set"; value: number } | undefined): string | null | undefined {
  if (!change) return undefined;
  if (change.mode === "clear") return null;
  return String(change.value);
}

function effectiveIcon(row: PlaceRow): string {
  return row.style?.icon ?? row.icon ?? "";
}

export function patchPlaceRaw(raw: string, row: PlaceRow, change: PlaceChangeSet): PatchResult {
  let out = raw;
  if (change.layer) {
    const v = yamlScalar(change.layer.value);
    if (row.sourceField === "list") {
      const r = patchListItem(out, row, "layer", v);
      if (r.blocked) return r;
      out = r.raw;
    } else {
      out = setTopField(out, PLACE_LAYER_KEYS, v);
    }
  }
  if (change.type) out = setTopField(out, PLACE_TYPE_KEYS, yamlScalar(change.type.value));
  if (change.exists) {
    const v = change.exists.mode === "clear" ? null : String(change.exists.value);
    if (row.sourceField === "list") {
      const r = patchListItem(out, row, "exists", v);
      if (r.blocked) return r;
      out = r.raw;
    } else {
      out = setTopField(out, PLACE_EXIST_KEYS, v);
    }
  }
  const stylePatch: PlaceStylePatch = {};
  if (change.color) stylePatch.color = styleValue(change.color);
  if (change.shape) stylePatch.shape = styleValue(change.shape);
  if (change.size) stylePatch.size = change.size.mode === "clear" ? null : change.size.value;
  if (change.opacity) stylePatch.opacity = change.opacity.mode === "clear" ? null : change.opacity.value;
  if (change.labelSize) stylePatch.labelSize = change.labelSize.mode === "clear" ? null : change.labelSize.value;
  // 外观子键（颜色/形状/大小/透明度/标签字号）走样式块；图标统一走 `icon` 模式，
  // 写到顶层 `图标:` 并摘掉 `样式:图标` 旧写法（读取端仍两处都认）
  if (Object.keys(stylePatch).length) {
    out = applyPlaceAppearance(out, { kind: "patch", patch: stylePatch }) ?? out;
  }
  if (change.icon) {
    const v = change.icon.mode === "clear" ? null : String(change.icon.value);
    if (row.sourceField === "list") {
      // 多地点笔记：图标必须写进目标条目，写顶层会被条目自己的 `图标:` 盖住。
      const r = patchListItem(out, row, "icon", v);
      if (r.blocked) return r;
      out = r.raw;
    } else {
      out = applyPlaceAppearance(out, { kind: "icon", icon: v }) ?? out;
    }
  }
  return { raw: out };
}

// ── 路线补丁（旧单路线笔记 / 路线册条目） ─────────────────────────────────

interface BookItemRange {
  start: number;
  end: number;
  indent: number;
}

function routeNameKeys(): string[] {
  return ["名称", "name", "标题", "title"];
}

function findBookItems(lines: string[], fmEnd: number): BookItemRange[] | null {
  let keyLine = -1;
  for (let i = 1; i < fmEnd; i++) {
    if (/^(路线|routes)\s*[:：]/.test(lines[i])) {
      keyLine = i;
      break;
    }
  }
  if (keyLine < 0) return null;
  let bodyEnd = keyLine + 1;
  while (bodyEnd < fmEnd && (lines[bodyEnd].startsWith(" ") || lines[bodyEnd].startsWith("\t") || lines[bodyEnd].trim() === "")) bodyEnd++;
  const items: BookItemRange[] = [];
  let itemIndent = -1;
  for (let i = keyLine + 1; i < bodyEnd; i++) {
    const m = ITEM_RE.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    if (itemIndent < 0) itemIndent = indent;
    if (indent !== itemIndent) continue;
    const prev = items[items.length - 1];
    if (prev) prev.end = i;
    items.push({ start: i, end: bodyEnd, indent });
  }
  return items.length ? items : null;
}

function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
}

function fieldValueIn(lines: string[], item: BookItemRange, keys: string[]): string | null {
  for (let i = item.start; i < item.end; i++) {
    if (i === item.start && /^\s*-\s/.test(lines[i]) && !new RegExp(`^\\s*-\\s*(${keys.join("|")})\\s*[:：]`).test(lines[i])) continue;
    const m = new RegExp(`^\\s*(?:-\\s*)?(${keys.map(escapeRe).join("|")})\\s*[:：]\\s*(.*)$`).exec(lines[i]);
    if (m) return unquote(m[2]);
  }
  return null;
}

/** 路线册：按 id（优先）或名称定位条目，只改目标字段行。 */
export function patchRouteBookRaw(raw: string, row: RouteRow, change: RouteChangeSet): PatchResult {
  const { lines, eol } = splitDocument(raw);
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
  if (!fm) return { raw, blocked: "路线册没有 frontmatter" };
  const fmEnd = fm[1].split(/\r?\n/).length + 1;
  const items = findBookItems(lines, fmEnd);
  if (!items) return { raw, blocked: "路线册里找不到 `路线:` 列表" };
  const idMatches = items.filter((it) => fieldValueIn(lines, it, ["id"]) === row.key);
  const nameMatches = items.filter((it) => fieldValueIn(lines, it, routeNameKeys()) === row.name);
  const hit = idMatches[0] ?? nameMatches[0];
  if (!hit) return { raw, blocked: "路线册里找不到该条目（id / 名称都不匹配）" };
  if (!idMatches.length && nameMatches.length > 1) {
    return { raw, blocked: "路线册里有同名路线且没有 id，无法安全定位" };
  }
  const startText = itemInnerText(lines[hit.start]);
  if (/^[[{]/.test(startText)) return { raw, blocked: "路线册条目是行内写法，暂不支持批量改字段（请改成块写法）" };

  let out = lines.slice();
  const apply = (keys: string[], value: string | null) => {
    out = replaceOrInsertField(out, hit, keys, value);
  };
  if (change.layer) apply(ROUTE_LAYER_KEYS, yamlScalar(change.layer.value));
  if (change.style) apply(ROUTE_STYLE_KEYS, change.style.mode === "clear" ? null : yamlScalar(String(change.style.value)));
  if (change.brush) apply(ROUTE_BRUSH_KEYS, change.brush.mode === "clear" ? null : yamlScalar(String(change.brush.value)));
  return { raw: joinDocument(out, eol) };
}

export function patchRouteRaw(raw: string, row: RouteRow, change: RouteChangeSet): PatchResult {
  if (!row.inBook) {
    let out = raw;
    if (change.layer) out = setTopField(out, ROUTE_LAYER_KEYS, yamlScalar(change.layer.value));
    if (change.style) out = setTopField(out, ROUTE_STYLE_KEYS, change.style.mode === "clear" ? null : yamlScalar(String(change.style.value)));
    if (change.brush) out = setTopField(out, ROUTE_BRUSH_KEYS, change.brush.mode === "clear" ? null : yamlScalar(String(change.brush.value)));
    return { raw: out };
  }
  return patchRouteBookRaw(raw, row, change);
}

// ── 预览用 diff（旧值 → 新值） ─────────────────────────────────────────────

function pushDiff(diffs: FieldDiff[], field: string, oldText: string, newText: string) {
  const oldV = oldText || "—";
  if (oldV === newText) return;
  diffs.push({ field, oldText: oldV, newText });
}

export function placeDiffs(row: PlaceRow, change: PlaceChangeSet): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (change.layer && change.layer.value !== row.layer) pushDiff(diffs, "图层", row.layer, change.layer.value);
  if (change.type && change.type.value !== row.type) pushDiff(diffs, "类型", row.type, change.type.value);
  if (change.exists) {
    const newText = change.exists.mode === "clear" ? "（清除）" : String(change.exists.value);
    pushDiff(diffs, "存在", row.existsText, newText);
  }
  if (change.color) {
    const old = row.style?.color ?? "";
    pushDiff(diffs, "颜色", old, change.color.mode === "clear" ? "（清除）" : String(change.color.value));
  }
  if (change.shape) {
    const old = row.style?.shape ? shapeText(row.style.shape) : "—";
    const newText = change.shape.mode === "clear" ? "（清除）" : shapeText(String(change.shape.value));
    pushDiff(diffs, "形状", old, newText);
  }
  if (change.size) {
    const old = row.style?.size == null ? "" : String(row.style.size);
    pushDiff(diffs, "大小", old, change.size.mode === "clear" ? "（清除）" : String(change.size.value));
  }
  if (change.opacity) {
    const old = row.style?.opacity == null ? "" : String(row.style.opacity);
    pushDiff(diffs, "透明度", old, change.opacity.mode === "clear" ? "（清除）" : String(change.opacity.value));
  }
  if (change.labelSize) {
    const old = row.style?.labelSize == null ? "" : String(row.style.labelSize);
    pushDiff(diffs, "字号", old, change.labelSize.mode === "clear" ? "（清除）" : String(change.labelSize.value));
  }
  if (change.icon) {
    const old = effectiveIcon(row);
    pushDiff(diffs, "图标", old, change.icon.mode === "clear" ? "（清除）" : String(change.icon.value));
  }
  return diffs;
}

export function routeDiffs(row: RouteRow, change: RouteChangeSet): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  if (change.layer && change.layer.value !== row.layer) pushDiff(diffs, "挂靠图层", row.layer, change.layer.value);
  if (change.style) {
    const newText = change.style.mode === "clear" ? "（清除）" : String(change.style.value);
    if (row.style !== newText) pushDiff(diffs, "风格", row.style, newText);
  }
  if (change.brush) {
    const newText = change.brush.mode === "clear" ? "（清除）" : String(change.brush.value);
    const old = row.brushName || row.brushId || "";
    if (old !== newText) pushDiff(diffs, "笔刷", old, newText);
  }
  return diffs;
}

// ── 输入校验（全局非法值在预览前拦住，不静默） ─────────────────────────────

function badLine(s: string): boolean {
  return /[\r\n]/.test(s);
}

export function validatePlaceChange(c: PlaceChangeSet): string[] {
  const errs: string[] = [];
  if (c.layer && (!c.layer.value.trim() || badLine(c.layer.value))) errs.push("图层：不能为空或含换行");
  if (c.type && (!c.type.value.trim() || badLine(c.type.value))) errs.push("类型：不能为空或含换行");
  if (c.exists && c.exists.mode === "set") {
    const raw = String(c.exists.value).trim();
    if (!raw) errs.push("存在：不能为空（如需删除整行请用「清除」）");
    else {
      const parsed = parseExistSpans(raw);
      if (parsed.issues.length) {
        errs.push(...parsed.issues.map((i) => `存在：第 ${i.index} 段「${i.segment}」${i.reason}`));
      } else if (!parsed.spans.length) {
        errs.push("存在：读不出年份");
      }
    }
  }
  if (c.color && c.color.mode === "set" && !/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(String(c.color.value))) {
    errs.push("颜色：只接受 #rgb / #rrggbb / #rrggbbaa");
  }
  if (c.shape && c.shape.mode === "set" && !/^(circle|square|diamond|triangle|圆|方|菱|三角)$/.test(String(c.shape.value))) {
    errs.push("形状：只接受 圆 / 方 / 菱 / 三角");
  }
  if (c.size && c.size.mode === "set" && (!Number.isFinite(Number(c.size.value)) || Number(c.size.value) < 1 || Number(c.size.value) > 40)) {
    errs.push("大小：必须是 1–40 的数字");
  }
  if (c.opacity && c.opacity.mode === "set" && (!Number.isFinite(Number(c.opacity.value)) || Number(c.opacity.value) < 0 || Number(c.opacity.value) > 1)) {
    errs.push("透明度：必须是 0–1 的数字");
  }
  if (c.labelSize && c.labelSize.mode === "set" && (!Number.isFinite(Number(c.labelSize.value)) || Number(c.labelSize.value) < 8 || Number(c.labelSize.value) > 24)) {
    errs.push("字号：必须是 8–24 的数字");
  }
  if (c.icon && c.icon.mode === "set" && (!String(c.icon.value).trim() || badLine(String(c.icon.value)))) {
    errs.push("图标：不能为空或含换行（清除请用「清除」）");
  }
  return errs;
}

export function validateRouteChange(c: RouteChangeSet): string[] {
  const errs: string[] = [];
  if (c.layer && (!c.layer.value.trim() || badLine(c.layer.value))) errs.push("挂靠图层：不能为空或含换行");
  if (c.style && c.style.mode === "set" && (!String(c.style.value).trim() || badLine(String(c.style.value)))) errs.push("风格：不能为空或含换行");
  if (c.brush && c.brush.mode === "set" && (!String(c.brush.value).trim() || badLine(String(c.brush.value)))) errs.push("笔刷：不能为空或含换行");
  return errs;
}

export function existsSpansOf(value: string): YearSpan[] {
  return parseExistSpans(value).spans;
}

export { SHAPE_ID, shapeText };
