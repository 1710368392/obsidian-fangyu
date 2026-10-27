import type { TFile } from "obsidian";

/** 在 frontmatter 结束线之前插一行（没有 frontmatter 就造一个），其余字节原样 */
export function insertFrontmatterLine(content: string, line: string): string {
  const crlf = /\r\n/.test(content);
  const nl = crlf ? "\r\n" : "\n";
  const m = /^---\r?\n[\s\S]*?\r?\n---/.exec(content);
  if (m) {
    const fmEnd = content.lastIndexOf("---", m.index + m[0].length);
    const head = content.slice(0, fmEnd).replace(/\r?\n$/, "");
    const tail = content.slice(fmEnd);
    return head + nl + line + nl + tail;
  }
  return `---${nl}${line}${nl}---${nl}${nl}${content}`;
}

/** 在最前面插入坐标字段，不动其它 frontmatter */
export function insertCoordField(content: string, lat: number, lng: number): string {
  return insertFrontmatterLine(content, `坐标: ${lat.toFixed(4)}, ${lng.toFixed(4)}`);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 行级改 frontmatter 字段（支持中文键与英文别名）。
 *  - 有这一行：只改值，缩进与其余字节不动
 *  - 没有：在 frontmatter 末尾插一行
 *  - value 为 null：删掉那一行；本来就没有则原样返回
 *  刻意不用 processFrontMatter：它会重排 YAML，把用户的注释与多行块弄乱。 */
export function setFieldLine(content: string, keys: string[], value: string | null): string {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---/.exec(content);
  if (!m) {
    if (value == null) return content;
    return insertFrontmatterLine(content, `${keys[0]}: ${value}`);
  }
  const nl = m[1];
  const body = m[2];
  const lines = body.split(/\r?\n/);
  const idx = lines.findIndex((l) => keys.some((k) => new RegExp(`^\\s*${escapeRe(k)}\\s*[:：]`).test(l)));
  if (value == null) {
    if (idx < 0) return content;
    lines.splice(idx, 1);
  } else if (idx >= 0) {
    const indent = /^\s*/.exec(lines[idx])?.[0] ?? "";
    // 沿用用户原来那个键名（写的是 icon: 就还是 icon:），别悄悄改成中文键
    const used = keys.find((k) => new RegExp(`^\\s*${escapeRe(k)}\\s*[:：]`).test(lines[idx])) ?? keys[0];
    lines[idx] = `${indent}${used}: ${value}`;
  } else {
    lines.push(`${keys[0]}: ${value}`);
  }
  return `---${nl}${lines.join(nl)}${nl}---` + content.slice(m[0].length);
}

/** 行级整块改 frontmatter 字段（多行列表 / 嵌套块）。
 *  - 有这一块：连键带缩进子行一起换掉，键名与缩进沿用原文
 *  - 没有：插到 frontmatter 末尾
 *  - valueLines 为 null：删掉整块；本来就没有则原样返回
 *  valueLines 是「键下一层的原文行」，已带相对缩进；顶层键缩进 0 时通常以两个空格开头。
 *  刻意不用 processFrontMatter：它会重排整篇 YAML。 */
export function setFieldBlock(content: string, keys: string[], valueLines: string[] | null): string {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---/.exec(content);
  if (!m) {
    if (!valueLines || !valueLines.length) return content;
    return insertFrontmatterLine(content, `${keys[0]}:\n${valueLines.join("\n")}`);
  }
  const nl = m[1];
  const lines = m[2].split(/\r?\n/);
  const keyRe = (k: string) => new RegExp(`^\s*${escapeRe(k)}\s*[:：]`);
  const idx = lines.findIndex((l) => keys.some((k) => keyRe(k).test(l)));
  const blockEnd = (start: number): number => {
    let end = start + 1;
    while (end < lines.length && (lines[end].trim() === "" || /^\s/.test(lines[end]))) end++;
    return end;
  };
  if (!valueLines || !valueLines.length) {
    if (idx < 0) return content;
    lines.splice(idx, blockEnd(idx) - idx);
  } else if (idx >= 0) {
    const indent = /^\s*/.exec(lines[idx])?.[0] ?? "";
    const used = keys.find((k) => keyRe(k).test(lines[idx])) ?? keys[0];
    const block = [`${indent}${used}:`, ...valueLines.map((l) => indent + l)];
    lines.splice(idx, blockEnd(idx) - idx, ...block);
  } else {
    lines.push(`${keys[0]}:`, ...valueLines);
  }
  return `---${nl}${lines.join(nl)}${nl}---` + content.slice(m[0].length);
}

/** 去掉 frontmatter，返回正文 */
export function stripFrontmatter(content: string): string {
  return content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
}

export interface Extracted {
  path: string;
  basename: string;
  name: string;
  lat: number;
  lng: number;
  score: number;
  inTitle: boolean;
  hits: number;
}

const MAX_BODY = 3000;
const MAX_PER_NOTE = 3;

/**
 * 两字地名没有分词就没法可靠识别：
 * "苏格拉底" 里能切出"格拉"，"免费资源" 里有"资源"（广西资源县），
 * "友好" 是伊春的友好区。所以两字名只认这份知名白名单，
 * 其余两字地名请用 3 字以上的全称，或手动写坐标。
 */
const FAMOUS_2CHAR = new Set([
  "北京","上海","天津","重庆","广州","深圳","杭州","南京","武汉","成都","西安","苏州",
  "长沙","郑州","青岛","厦门","福州","昆明","贵阳","南宁","海口","三亚","拉萨","兰州",
  "西宁","银川","长春","沈阳","大连","济南","合肥","南昌","太原","洛阳","开封","扬州",
  "绍兴","嘉兴","湖州","温州","宁波","无锡","常州","徐州","佛山","东莞","珠海","汕头",
  "桂林","大理","丽江","平遥","敦煌","泰山","黄山","庐山","华山","衡山","峨眉","西湖",
  "太湖","故宫","天坛","长城","香山",
]);

/** 这些词在地名库里但语义太泛，正文里出现不算地点 */
const STOPWORDS = new Set([
  "雪山", "高原", "盆地", "平原", "河谷", "山口", "草原", "沙漠", "丘陵",
  "海岛", "半岛", "大陆", "遗址", "古城", "新村", "东村", "西村", "南山", "北山",
]);

/**
 * 在一篇笔记里找地名。
 * 做法是「最长优先」的滑窗匹配：每个位置从长到短试，命中就跳过该段，
 * 避免「北京市」和「北京」重复计数。
 */
export function findPlaces(text: string, gaz: Map<string, [number, number]>): Map<string, number> {
  const counts = new Map<string, number>();
  let i = 0;
  while (i < text.length) {
    let hit = "";
    // 末尾窗口要按剩余长度收敛，否则短标题（如"敦煌行记"）会整段匹配失败
    const maxLen = Math.min(8, text.length - i);
    for (let len = maxLen; len >= 2; len--) {
      const sub = text.substr(i, len);
      if (gaz.has(sub)) {
        hit = sub;
        break;
      }
    }
    if (hit) {
      counts.set(hit, (counts.get(hit) || 0) + 1);
      i += hit.length;
    } else {
      i++;
    }
  }
  return counts;
}

export async function extractForFile(
  file: TFile,
  raw: string,
  gaz: Map<string, [number, number]>
): Promise<Extracted[]> {
  const body = stripFrontmatter(raw).slice(0, MAX_BODY);
  const title = file.basename;

  const titleHits = findPlaces(title, gaz);
  const bodyHits = findPlaces(body, gaz);

  const all = new Map<string, { hits: number; inTitle: boolean }>();
  for (const [k, v] of bodyHits) all.set(k, { hits: v, inTitle: false });
  for (const [k, v] of titleHits) {
    const cur = all.get(k);
    all.set(k, { hits: (cur ? cur.hits : 0) + v, inTitle: true });
  }

  const out: Extracted[] = [];
  for (const [name, info] of all) {
    if (STOPWORDS.has(name)) continue;
    const score = (info.inTitle ? 3 : 0) + Math.min(info.hits, 3);
    // 两字地名只认知名白名单
    if (name.length === 2 && !FAMOUS_2CHAR.has(name)) continue;
    // 标题里出现就算；只在正文里出现，至少提两次
    if (!info.inTitle && info.hits < 2) continue;
    const coord = gaz.get(name);
    if (!coord) continue;
    out.push({
      path: file.path,
      basename: file.basename,
      name,
      lat: coord[0],
      lng: coord[1],
      score,
      inTitle: info.inTitle,
      hits: info.hits,
    });
  }

  out.sort((a, b) => b.score - a.score || b.hits - a.hits);
  return out.slice(0, MAX_PER_NOTE);
}

/** 有坐标行就改值，没有就插一行 */
export function setCoordLine(content: string, lat: number, lng: number): string {
  const value = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  if (/^\s*坐标\s*[:：]/m.test(content)) {
    return content.replace(/^(\s*坐标\s*[:：]\s*).*$/m, (_m, p1: string) => p1 + value);
  }
  return insertCoordField(content, lat, lng);
}


/** frontmatter 里的**列表块**换位：找到 `停靠:` 这类键，紧随其后的 `- ` 项整块搬动。
 *  只搬原始行，不重新序列化——用户的 `[[链接]] | 1937` 写法一个字节都不动。
 *  from/to 是块内下标；越界或找不到键都原样返回。 */
export function moveListBlockItem(content: string, keys: string[], from: number, to: number): string {
  const crlf = /\r\n/.test(content);
  const nl = crlf ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  // frontmatter 结束线（第一行是 --- 不算）
  let fmEnd = lines.length;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      fmEnd = i;
      break;
    }
  }
  const keyRe = new RegExp(`^\\s*(?:${keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\s*[:：]\\s*$`);
  let start = -1;
  for (let i = 0; i < fmEnd; i++) {
    if (keyRe.test(lines[i])) {
      start = i + 1;
      break;
    }
  }
  if (start < 0 || start >= fmEnd) return content;
  let end = start;
  while (end < fmEnd && /^\s*-\s/.test(lines[end])) end++;
  const block = lines.slice(start, end);
  if (from < 0 || from >= block.length) return content;
  const [moved] = block.splice(from, 1);
  const at = Math.max(0, Math.min(block.length, to));
  block.splice(at, 0, moved);
  const out = [...lines.slice(0, start), ...block, ...lines.slice(end)];
  return out.join(nl);
}
