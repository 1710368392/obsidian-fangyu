import type { CoordRef } from "../edit/history";

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 只替换坐标文本，不动其余 frontmatter —— 避免 processFrontMatter 重排字段、
 * 破坏用户手写的多行块（例如 `来源: |-` 里的 URL）。
 */
export function rewriteCoord(
  content: string,
  place: CoordRef,
  lat: number,
  lng: number,
  percent?: { x: number; y: number }
): string | null {
  const coordText = percent
    ? `${(percent.x * 100).toFixed(1)}%, ${(percent.y * 100).toFixed(1)}%`
    : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (place.source.field === "coord") {
    const re = new RegExp(`^(\\s*${escapeRe(place.source.key)}\\s*[:：]\\s*).*$`, "m");
    if (!re.test(content)) return null;
    return content.replace(re, (_m, p1: string) => p1 + coordText);
  }

  const lines = content.split("\n");
  const headRe = new RegExp(`^\\s*${escapeRe(place.source.key)}\\s*[:：]`);
  const headIdx = lines.findIndex((l) => headRe.test(l));
  if (headIdx < 0) return null;

  // 按 source.index 定位第 n 个列表项——不再靠「名字包含」或「纬度前四位」猜行。
  // 名字互相包含（襄阳 / 襄阳古城）或两条纬度相近时，猜法会静默改错行。
  // source.index 是**原文序号**（坏项也占号）；这里只数同一缩进层级的项，
  // 避免把对象项内部的子列表（`- 别名:`）也当成一条地点。
  const topKeyRe = /^(?!\s*-)\S[^:：]*[:：]/;
  const starts: number[] = [];
  let itemIndent = -1;
  let listEnd = lines.length;
  for (let i = headIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "---" || topKeyRe.test(line)) {
      listEnd = i;
      break;
    }
    const m = /^(\s*)-(\s|$)/.exec(line);
    if (!m) continue;
    const indent = m[1].length;
    if (itemIndent < 0) itemIndent = indent;
    if (indent === itemIndent) starts.push(i);
  }
  const idx = place.source.index;
  if (idx < 0 || idx >= starts.length) return null;

  const start = starts[idx];
  const end = idx + 1 < starts.length ? starts[idx + 1] : listEnd;
  const block = lines.slice(start, end);

  // 对象写法：优先改块内的 `坐标:` / `coord:` / `location:` 行
  const coordKeyRe = /^(\s*(?:-\s*)?(?:坐标|coord|coordinates|location)\s*[:：]\s*)(.*?)(\r?)$/i;
  for (let j = 0; j < block.length; j++) {
    const m = block[j].match(coordKeyRe);
    if (!m) continue;
    block[j] = m[1] + coordText + m[3];
    lines.splice(start, end - start, ...block);
    return lines.join("\n");
  }

  // 字符串写法：`名称 | 坐标 | 年代` 只换坐标段；否则换第一对坐标
  const first = block[0].match(/^(\s*-\s*)(.*?)(\r?)$/);
  if (!first) return null;
  let body = first[2];
  if (body.includes("|")) {
    const segs = body.split("|");
    if (segs.length < 2) return null;
    segs[1] = ` ${coordText} `;
    body = segs.join("|");
  } else if (/-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?/.test(body)) {
    body = body.replace(/-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?/, coordText);
  } else {
    return null;
  }
  block[0] = first[1] + body + first[3];
  lines.splice(start, end - start, ...block);
  return lines.join("\n");
}
