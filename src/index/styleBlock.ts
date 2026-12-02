/**
 * 线段样式表（`线段样式:` 列表）的行级编辑：第 idx 项 = 站 idx → 站 idx+1 的样式。
 * 项的形状：
 *   线段样式:
 *     - 线型: 虚线
 *       颜色: "#c25b4e"
 *     - 宽: 2.4
 * patch 键 = 线型/颜色/宽/流动；值 null = 删该键；patch = null = 删整项。
 */

/** 线段样式表行级编辑。返回新行数组；无需改动返回 null */
export function setSegStyle(
  lines: string[],
  idx: number,
  patch: Record<string, string | number | null> | null
): string[] | null {
  // 定位键行与体
  let keyLine = -1;
  let fmEnd = lines.length;
  if (lines[0]?.trim() === "---") {
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === "---") {
        fmEnd = i;
        break;
      }
    }
  }
  for (let i = 1; i < fmEnd; i++) {
    if (/^(线段样式|segStyles):[ \t]*(.*)$/.test(lines[i])) {
      keyLine = i;
      break;
    }
  }
  // 拆出现有项（每项 = 行数组）
  const items: string[][] = [];
  if (keyLine >= 0) {
    let j = keyLine + 1;
    let cur: string[] | null = null;
    while (j < fmEnd && (lines[j].startsWith("  ") || lines[j].startsWith("\t") || lines[j].trim() === "")) {
      if (/^\s*-\s|^\s*-$/i.test(lines[j])) {
        if (cur) items.push(cur);
        cur = [lines[j]];
      } else if (cur) {
        cur.push(lines[j]);
      }
      j++;
    }
    if (cur) items.push(cur);
    while (items.length && items[items.length - 1].every((l) => l.trim() === "")) items.pop();
  }

  if (idx < 0 || (!patch && idx >= items.length)) return null;

  // 生成目标项的行
  const itemLines = (p: Record<string, string | number | null>): string[] => {
    const out = ["  -"];
    if (p["线型"] != null) out.push(`    线型: ${p["线型"]}`);
    if (p["颜色"] != null) out.push(`    颜色: "${p["颜色"]}"`);
    if (p["宽"] != null) out.push(`    宽: ${p["宽"]}`);
    if (p["流动"] != null) out.push(`    流动: ${p["流动"]}`);
    return out;
  };

  let next: string[][];
  if (!patch) {
    next = items.filter((_, i) => i !== idx);
  } else {
    next = items.slice();
    while (next.length <= idx) next.push(["  -"]);
    // 现项键值读出 → 合并 → 重写
    const cur = next[idx];
    const kv: Record<string, string | number | null> = {};
    for (const l of cur) {
      const m = l.trim().replace(/^-\s*/, "").match(/^(线型|颜色|宽|流动):\s*(.*)$/);
      if (m) kv[m[1]] = m[2].replace(/^"(.*)"$/, "$1");
    }
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete kv[k];
      else kv[k] = v;
    }
    next[idx] = itemLines(kv);
  }

  // 组装回行数组：替换 keyLine..体 为 键行+全部项；块不存在则新建（需要 fm 存在）
  const block = ["线段样式:"];
  for (const it of next) block.push(...it);
  if (keyLine < 0) {
    if (fmEnd === lines.length) return null; // 没有 frontmatter，无处可写
    const out = lines.slice();
    out.splice(fmEnd, 0, ...block);
    return out;
  }
  let bodyEnd = keyLine + 1;
  while (bodyEnd < fmEnd && (lines[bodyEnd].startsWith("  ") || lines[bodyEnd].startsWith("\t") || lines[bodyEnd].trim() === "")) bodyEnd++;
  while (bodyEnd > keyLine + 1 && lines[bodyEnd - 1].trim() === "") bodyEnd--;
  const oldBlock = lines.slice(keyLine, bodyEnd);
  const newBlock = next.length ? block : [`线段样式: ${""}`.trim() + ""];
  if (!next.length) {
    // 全部项删光 = 整块删除
    const out = lines.slice();
    out.splice(keyLine, bodyEnd - keyLine);
    return out;
  }
  if (oldBlock.length === newBlock.length && oldBlock.every((l, i) => l === newBlock[i])) return null;
  const out = lines.slice();
  out.splice(keyLine, bodyEnd - keyLine, ...newBlock);
  return out;
}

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
 *     透明度: 0.6
 *     字号: 15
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

/** 整块重写只认这七个子键（中英双写）；其余行一律当「未知」原样保留 */
const KNOWN_STYLE_KEY_RE = /^(颜色|color|形状|shape|大小|size|描边|stroke|图标|icon|透明度|opacity|字号|labelSize|显示名字|showLabel|名字透明度|labelAlpha|名字锚位|labelAnchor)[ \t]*[:：]/;

/** 块体里不认识的子键 / 注释行：整块重写时必须原样保留，否则将来加新子键会被旧路径抹掉 */
function preservedBodyLines(body: string[]): string[] {
  return body.filter((l) => {
    const t = l.trim();
    return t !== "" && !KNOWN_STYLE_KEY_RE.test(t);
  });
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
  if (style.opacity != null) out.push(`  透明度: ${style.opacity}`);
  if (style.labelSize != null) out.push(`  字号: ${style.labelSize}`);
  if (style.showLabel != null) out.push(`  显示名字: ${style.showLabel ? "开" : "关"}`);
  if (style.labelAlpha != null) out.push(`  名字透明度: ${style.labelAlpha}`);
  if (style.labelAnchor) {
    const cn: Record<string, string> = { right: "右", left: "左", bottom: "下", top: "上" };
    out.push(`  名字锚位: ${cn[style.labelAnchor] ?? style.labelAnchor}`);
  }
  return out;
}

/** 样式子键的单键补丁（批量改外观用）：只动命中的那几行，其余键原样。 */
const STYLE_PATCH_KEYS: { id: string; keys: string[]; fmt: (v: any) => string }[] = [
  { id: "color", keys: ["颜色", "color"], fmt: (v) => `"${String(v)}"` },
  { id: "shape", keys: ["形状", "shape"], fmt: (v) => (typeof v === "string" && /^(circle|square|diamond|triangle)$/.test(v) ? shapeCn(v as any) : String(v)) },
  { id: "size", keys: ["大小", "size"], fmt: (v) => String(Number(v)) },
  { id: "stroke", keys: ["描边", "stroke"], fmt: (v) => (v === true || v === "开" || v === "true" ? "开" : "关") },
  { id: "icon", keys: ["图标", "icon"], fmt: (v) => yamlPlain(String(v)) },
  { id: "opacity", keys: ["透明度", "opacity"], fmt: (v) => String(Math.max(0, Math.min(1, Number(v)))) },
  { id: "labelSize", keys: ["字号", "labelSize"], fmt: (v) => String(Math.max(8, Math.min(24, Number(v)))) },
  { id: "showLabel", keys: ["显示名字", "showLabel"], fmt: (v) => (v === true || v === "开" || v === "true" ? "开" : "关") },
  { id: "labelAlpha", keys: ["名字透明度", "labelAlpha"], fmt: (v) => String(Math.max(0, Math.min(1, Number(v)))) },
  { id: "labelAnchor", keys: ["名字锚位", "labelAnchor"], fmt: (v) => String(v) },
];

function yamlPlain(s: string): string {
  if (/^[^\s\-?:,[\]{}#&*!|>'"%@`][^#:\n]*$/.test(s) && !/^(true|false|null|yes|no)$/i.test(s)) return s;
  return `"${s.replace(/"/g, '\\"')}"`;
}

/**
 * 样式块按子键打补丁（对比 `spliceStyleBlock` 的整块重写，这里只改目标子键）。
 * `patch` 的键 = color / shape / size / stroke / icon / opacity / labelSize；值 null = 删该键。
 * 返回新行数组；**无需改动返回 null**。
 */
export function patchStyleKeys(
  lines: string[],
  patch: Partial<Record<"color" | "shape" | "size" | "stroke" | "icon" | "opacity" | "labelSize" | "showLabel" | "labelAlpha" | "labelAnchor", string | number | boolean | null>>
): string[] | null {
  const range = fmRange(lines);
  if (!range) return null;
  const [start, end] = range;
  const existing = blockRange(lines, start, end);
  const entries = Object.entries(patch).filter(([k, v]) => v !== undefined && STYLE_PATCH_KEYS.some((s) => s.id === k)) as [
    string,
    string | number | boolean | null,
  ][];
  if (!entries.length) return null;

  if (!existing) {
    const want = entries.filter(([, v]) => v !== null);
    if (!want.length) return null;
    const body: string[] = [];
    for (const [k, v] of want) {
      const spec = STYLE_PATCH_KEYS.find((s) => s.id === k)!;
      body.push(`  ${spec.keys[0]}: ${spec.fmt(v)}`);
    }
    const out = lines.slice();
    out.splice(end, 0, "样式:", ...body);
    return out;
  }

  const [ki, after] = existing;
  let body = lines.slice(ki + 1, after);
  // 每个子键：有就改值（沿用原键名与缩进），没有就在块尾插一行；null 则删行
  for (const [k, v] of entries) {
    const spec = STYLE_PATCH_KEYS.find((s) => s.id === k)!;
    const idx = body.findIndex((l) => {
      const t = l.trim();
      return spec.keys.some((key) => new RegExp(`^${key}\\s*[:：]`).test(t));
    });
    if (v === null) {
      if (idx >= 0) body.splice(idx, 1);
      continue;
    }
    const value = spec.fmt(v);
    if (idx >= 0) {
      const indent = /^\s*/.exec(body[idx])?.[0] ?? "  ";
      const used = spec.keys.find((key) => new RegExp(`^${key}\\s*[:：]`).test(body[idx].trim())) ?? spec.keys[0];
      body[idx] = `${indent}${used}: ${value}`;
    } else {
      const indent = body.length ? /^\s*/.exec(body[0])?.[0] ?? "  " : "  ";
      body.push(`${indent}${spec.keys[0]}: ${value}`);
    }
  }
  // 空块 = 整块删掉
  if (!body.filter((l) => l.trim()).length) {
    const out = lines.slice();
    out.splice(ki, after - ki);
    return out;
  }
  const old = lines.slice(ki, after);
  const next = [lines[ki], ...body];
  if (old.length === next.length && old.every((l, i) => l === next[i])) return null;
  const out = lines.slice();
  out.splice(ki, after - ki, ...next);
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
  // 只覆盖认识的七个子键；未知子键（含注释行）跟在新块尾部，原样保留
  const keep = preservedBodyLines(lines.slice(ki + 1, after));
  const next = want ? [...want, ...keep] : keep.length ? ["样式:", ...keep] : null;
  if (!next) {
    if (!old.length) return null;
    const out = lines.slice();
    out.splice(ki, after - ki);
    return out;
  }
  // 逐行比对新旧：一样就返回 null（幂等）
  if (old.length === next.length && old.every((l, i) => l === next[i])) return null;
  const out = lines.slice();
  out.splice(ki, after - ki, ...next);
  return out;
}
