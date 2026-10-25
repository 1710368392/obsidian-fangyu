/**
 * 标点样式覆盖块的行级编辑（16/17 号图层面板大改 · 数据地基）。
 *
 * 为什么不走 processFrontMatter：它把 YAML 解析后整体重新序列化，用户手写的
 * `来源: |-` 多行块、注释、缩进都会被重排——「坐标回写」当年就是为此改的行级
 * 正则替换，这里沿用同一条字节纪律：**只动 `样式:` 块自己的行，其余字节原样**。
 *
 * 块的形状（键中英双认，写出用中文，友好优先）：
 *   样式:
 *     颜色: "#c25b4e"     # 必须引号——裸 # 会被 YAML 当注释
 *     形状: 圆
 *     大小: 7
 *     描边: 开
 *     图标: 都城
 */

import type { PlaceStyle } from "./placeIndex";

const KEY_RE = /^(样式|style):[ \t]*(.*)$/;

/** frontmatter 行区间 [start, end)：不含首尾 --- 围栏。没有 frontmatter 返回 null */
function fmRange(lines: string[]): [number, number] | null {
  if (lines[0]?.trim() !== "---") return null;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") return [1, i];
  }
  return null;
}

/** 样式块占用的行区间 [key, afterBody)。没找到返回 null */
function blockRange(lines: string[], start: number, end: number): [number, number] | null {
  for (let i = start; i < end; i++) {
    if (!KEY_RE.test(lines[i])) continue;
    let j = i + 1;
    while (j < end && (lines[j].startsWith("  ") || lines[j].startsWith("\t") || lines[j].trim() === "")) j++;
    while (j > i + 1 && lines[j - 1].trim() === "") j--; // 体尾空行不算块的一部分
    return [i, j];
  }
  return null;
}

function shapeCn(shape: NonNullable<PlaceStyle["shape"]>): string {
  return { circle: "圆", square: "方", diamond: "菱", triangle: "三角" }[shape];
}

/** 覆盖块的目标行。空样式返回 []（= 整块删除） */
export function styleBlockLines(style: PlaceStyle): string[] {
  const out = ["样式:"];
  if (style.color) out.push(`  颜色: "${style.color}"`);
  if (style.shape) out.push(`  形状: ${shapeCn(style.shape)}`);
  if (style.size != null) out.push(`  大小: ${style.size}`);
  if (style.stroke != null) out.push(`  描边: ${style.stroke ? "开" : "关"}`);
  if (style.icon) out.push(`  图标: ${style.icon}`);
  return out;
}

/**
 * 把样式块写进（或从）frontmatter 行数组。返回新行数组；**无需改动返回 null**
 * （幂等：同样的内容写两遍，第二遍是 null，调用方据此跳过落盘）。
 * 没有 frontmatter 时无法落块，返回 null——调用方自行提示。
 */
export function spliceStyleBlock(lines: string[], style: PlaceStyle | null): string[] | null {
  const range = fmRange(lines);
  if (!range) return null;
  const [start, end] = range;
  const existing = blockRange(lines, start, end);
  const want = style && styleBlockLines(style).length > 1 ? styleBlockLines(style) : null;

  if (!existing) {
    if (!want) return null;
    const out = lines.slice();
    out.splice(end, 0, ...want);
    return out;
  }

  const [ki, after] = existing;
  const old = lines.slice(ki, after);
  if (!want) {
    if (!old.length) return null;
    const out = lines.slice();
    out.splice(ki, after - ki);
    return out;
  }
  // 逐行比对新旧：一样就返回 null（幂等）
  if (old.length === want.length && old.every((l, i) => l === want[i])) return null;
  const out = lines.slice();
  out.splice(ki, after - ki, ...want);
  return out;
}
