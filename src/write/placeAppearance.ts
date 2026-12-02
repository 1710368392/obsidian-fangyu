/** 标点外观写回的唯一入口。
 *
 *  收口前有两条互不相干的路径：样式条走 `spliceStyleBlock` 整块重写，批量表走
 *  `patchStyleKeys` 单键改写，顶层 `图标:` 走 `setFieldLine` 单行改写。三条路各自的
 *  「读 → 补丁 → 写回」事务分散在 mapView / batch / propsPanel 里，行为差异很难对齐。
 *  现在统一从这里出去，调用方只管选语义：
 *
 *  - `replace`：样式条 / 属性面板用。整块重写 `样式:`，只覆盖认识的七个子键；其余子键
 *    与注释行原样保留、跟在新块尾部（见 docs/02-架构.md「标点外观写回」）。
 *  - `patch`：批量表用。只改命中的子键，其余键与未知子键原样保留。
 *  - `icon`：图标统一写在顶层 `图标:`（唯一写入口），同时把 `样式:图标` 的旧写法摘掉；
 *    读取端两个位置仍然都认，老笔记不用搬家。
 *
 *  所有模式都走 `patchNote`（读原文 → 算新文本 → 没变就不写），并且按原文的换行符
 *  重新拼接，保证「只动目标块/行，其余字节不变」。
 *
 *  动效：`动效:` 目前**有意不提供插件写入口**，只能手写笔记。将来要加写入，应在这里
 *  增一个 `fx` 模式并接入 UI；解析在 core/scene/parse.ts 的 `parseFx`，运行时消费在
 *  map/mapView.ts 的 `fxOf` / `presenceOpts`。不要在各视图里散写。
 */
import { App } from "obsidian";
import type { PlaceStyle } from "../index/placeIndex";
import { patchStyleKeys, spliceStyleBlock } from "../index/styleBlock";
import { patchNote, type PatchOutcome } from "./noteWrite";

export type PlaceStylePatch = Partial<
  Record<"color" | "shape" | "size" | "stroke" | "icon" | "opacity" | "labelSize" | "showLabel" | "labelAlpha" | "labelAnchor", string | number | boolean | null>
>;

export type PlaceAppearanceOp =
  | { kind: "replace"; style: PlaceStyle | null }
  | { kind: "patch"; patch: PlaceStylePatch; clearTopIcon?: boolean }
  | { kind: "icon"; icon: string | null };

const TOP_ICON_KEYS = ["图标", "icon"];
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function splitDocument(raw: string): { lines: string[]; eol: string } {
  return { lines: raw.split(/\r?\n/), eol: /\r\n/.test(raw) ? "\r\n" : "\n" };
}

function joinDocument(lines: string[], eol: string): string {
  return lines.join(eol);
}

/** 只写顶层 frontmatter 字段（`^键:`，不带缩进），与 batch 的 setTopField 同语义。
 *  这里不能直接引用 batch/patchNotes 里的那份（它反向依赖本模块，会成环）；
 *  更不能用 `setFieldLine`——它按 `^\s*键:` 匹配，`样式:` / `地点:` 列表项里缩进的
 *  同名 `图标:` 会被它命中，图标就被写到了子键上、随后又被本模块清掉。 */
function setTopField(content: string, keys: string[], value: string | null): string {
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

/** 只删顶层 frontmatter 字段（`^键:`，不带缩进），与 batch 的 setTopField 删除语义一致 */
function clearTopField(content: string, keys: string[]): string {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---/.exec(content);
  if (!m) return content;
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const idx = lines.findIndex((l) => keys.some((k) => new RegExp(`^${escapeRe(k)}\\s*[:：]`).test(l)));
  if (idx < 0) return content;
  lines.splice(idx, 1);
  return `---${nl}${lines.join(nl)}${nl}---` + content.slice(m[0].length);
}

/** 纯文本层的外观补丁：返回 null = 无需改动。原地不动 raw。 */
export function applyPlaceAppearance(raw: string, op: PlaceAppearanceOp): string | null {
  if (op.kind === "icon") {
    // 图标只有一个写入位：顶层 `图标:`。样式块里的旧写法同一次落盘摘掉（读取端仍认两个）
    const next = setTopField(raw, TOP_ICON_KEYS, op.icon ? op.icon : null);
    const { lines, eol } = splitDocument(next);
    const cleared = patchStyleKeys(lines, { icon: null });
    const out = cleared ? joinDocument(cleared, eol) : next;
    return out === raw ? null : out;
  }

  let cur = raw;
  // 批量清图标：样式块的图标与顶层 `图标:` 必须同一次落盘一起清，否则顶层会顶上来
  if (op.kind === "patch" && op.clearTopIcon) cur = clearTopField(cur, TOP_ICON_KEYS);

  const { lines, eol } = splitDocument(cur);
  const next =
    op.kind === "replace" ? spliceStyleBlock(lines, op.style) : patchStyleKeys(lines, op.patch);
  const out = next ? joinDocument(next, eol) : cur;
  return out === raw ? null : out;
}

/** 标点外观写回事务；撤销/重建索引/重绘仍在调用方，与 noteWrite 的边界一致。 */
export async function writePlaceAppearance(
  app: App,
  path: string,
  op: PlaceAppearanceOp
): Promise<PatchOutcome> {
  return patchNote(app, path, (raw) => applyPlaceAppearance(raw, op));
}
