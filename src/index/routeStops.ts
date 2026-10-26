/** 路线「停靠/途经」列表的最小改写器。
 *
 *  只动 frontmatter 里的列表行，不改其余字段、不重排 YAML。所有入口都要求
 *  目标键确实是一个简单的块列表；遇到行内数组/多行对象直接返回 null，
 *  让 UI 报「先修笔记」，绝不猜着写坏用户的手写内容。
 */

export const STOP_KEYS = ["停靠", "途经", "stops", "路线点", "站点"];

interface StopBlock {
  key: string;
  keyIndex: number;
  start: number;
  end: number;
  indent: string;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function splitContent(content: string): { lines: string[]; nl: string } {
  const crlf = /\r\n/.test(content);
  return { lines: content.split(/\r?\n/), nl: crlf ? "\r\n" : "\n" };
}

function frontmatterEnd(lines: string[]): number {
  if (lines[0]?.trim() !== "---") return -1;
  for (let i = 1; i < lines.length; i++) if (lines[i].trim() === "---") return i;
  return -1;
}

function findBlock(content: string): { block: StopBlock | null; invalid: boolean; lines: string[]; nl: string; fmEnd: number } {
  const { lines, nl } = splitContent(content);
  const fmEnd = frontmatterEnd(lines);
  if (fmEnd < 0) return { block: null, invalid: false, lines, nl, fmEnd };
  const keyRe = new RegExp(`^\\s*(?:${STOP_KEYS.map(escapeRe).join("|")})\\s*[:：](.*)$`);
  for (let i = 1; i < fmEnd; i++) {
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    if (m[1].trim()) return { block: null, invalid: true, lines, nl, fmEnd };
    let start = i + 1;
    let end = start;
    while (end < fmEnd && /^\s*-\s/.test(lines[end])) end++;
    const first = lines[start] ?? "";
    const indent = (/^\s*/.exec(first)?.[0] ?? "  ") || "  ";
    return { block: { key: lines[i].trim().replace(/[:：].*$/, ""), keyIndex: i, start, end, indent }, invalid: false, lines, nl, fmEnd };
  }
  return { block: null, invalid: false, lines, nl, fmEnd };
}

function yamlQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function unquote(value: string): { text: string; quote: string } {
  const t = value.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return { text: t.slice(1, -1), quote: t[0] };
  }
  return { text: t, quote: "" };
}

/** 在停靠列表末尾追加一项；没有停靠键就在 frontmatter 末尾新建。
 *  返回 null = 目标键不是简单块列表，调用方应拒绝写入。 */
export function appendStopItem(content: string, value: string): string | null {
  const { block, invalid, lines, nl, fmEnd } = findBlock(content);
  if (invalid) return null;
  if (!block) {
    if (fmEnd < 0) return null;
    const add = ["停靠:", `  - ${yamlQuote(value)}`];
    lines.splice(fmEnd, 0, ...add);
    return lines.join(nl);
  }
  lines.splice(block.end, 0, `${block.indent}- ${yamlQuote(value)}`);
  return lines.join(nl);
}

/** 删除停靠列表第 index 项（0 基，只按原始行）；列表空了顺手删掉键。 */
export function removeStopItem(content: string, index: number): string | null {
  const { block, invalid, lines, nl } = findBlock(content);
  if (invalid || !block) return null;
  const at = block.start + index;
  if (index < 0 || at >= block.end) return null;
  lines.splice(at, 1);
  if (block.end - block.start === 1) {
    lines.splice(block.keyIndex, 1);
  }
  return lines.join(nl);
}

/** 只改内联坐标站的坐标段：`名字 | lat, lng | 日期` 的第二段。
 *  引用站或已经坏掉的行返回 null，让 UI 提示去改笔记。 */
export function updateInlineStopCoord(
  content: string,
  index: number,
  lat: number,
  lng: number
): string | null {
  const { block, invalid, lines, nl } = findBlock(content);
  if (invalid || !block) return null;
  const at = block.start + index;
  if (index < 0 || at >= block.end) return null;
  const m = /^(\s*-\s*)(.*)$/.exec(lines[at]);
  if (!m) return null;
  const { text, quote } = unquote(m[2]);
  const parts = text.split("|").map((s) => s.trim());
  if (parts.length < 2) return null;
  if (!/^-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?$/.test(parts[1])) return null;
  parts[1] = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  const next = parts.join(" | ");
  lines[at] = m[1] + (quote ? `${quote}${next}${quote}` : next);
  return lines.join(nl);
}

/** 只改一条内联坐标站的值（路线册的 stop 是单个字符串，没有行上下文）。
 *  引用站/坏行返回 null。 */
export function updateInlineStopValue(value: string, lat: number, lng: number): string | null {
  const parts = String(value).split("|").map((s) => s.trim());
  if (parts.length < 2) return null;
  if (!/^-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?$/.test(parts[1])) return null;
  parts[1] = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  return parts.join(" | ");
}
