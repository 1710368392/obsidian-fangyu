/** 文字素材的排版：画布（drawStoryTexts）和画布上的编辑框共用这一份，
 *  否则同一句话两边会折成不同的行——编辑时看到的和成片里看到的就对不上。 */

import type { TextMaterial } from "../scene/types";

/** 只认十六进制 / rgb / hsl：frontmatter 里写错颜色不该把整段绘制带崩。 */
export function safeColorString(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return /^#[0-9a-f]{3,8}$/i.test(s) || /^(rgb|hsl)a?\([0-9.,%\s]+\)$/i.test(s) ? s : null;
}

/** 字号 1× 对应的像素（乘 unit 后才是屏幕像素） */
export const TEXT_BASE_PX = 18;
export const TEXT_LINE_GAP = 1.36;

export const FONT_STACKS: Record<NonNullable<TextMaterial["font"]>, string> = {
  serif: '"Songti SC", "Noto Serif CJK SC", "Noto Serif SC", serif',
  sans: '"PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif',
  mono: '"JetBrains Mono", "SFMono-Regular", Consolas, "Courier New", monospace',
};

export interface TextPaint {
  fontPx: number;
  fontCss: string;
  weight: number;
  italic: boolean;
  lineH: number;
  /** 字距（已乘 unit 的屏幕像素） */
  trackPx: number;
  /** 折行宽度（屏幕像素） */
  maxW: number;
  align: TextMaterial["align"];
  fill: string;
  opacity: number;
  stroke?: { color: string; width: number };
  shadow?: { color: string; blur: number; x: number; y: number };
  bg?: string;
}

/** `u` = 图纸缩放单位（unit）：字号、字距、描边都按它放大，跟图上其它元素一致。 */
export function textPaintOf(t: TextMaterial, u: number, maxW: number, fallbackFill = "#16181b"): TextPaint {
  const size = t.size > 0 ? t.size : 1;
  const fontPx = Math.max(10, TEXT_BASE_PX * size * u);
  const font = t.font ?? "serif";
  return {
    fontPx,
    fontCss: FONT_STACKS[font] ?? FONT_STACKS.serif,
    weight: t.weight ?? (size >= 1.5 ? 600 : 500),
    italic: !!t.italic,
    lineH: fontPx * (t.lineGap ?? TEXT_LINE_GAP),
    trackPx: (t.trackGap ?? 0) * u,
    maxW: t.w ? Math.max(24, t.w * u) : maxW,
    align: t.align ?? "center",
    fill: safeColorString(t.color) ?? fallbackFill,
    opacity: t.opacity == null ? 1 : Math.max(0, Math.min(1, t.opacity)),
    stroke: t.stroke
      ? { color: safeColorString(t.stroke.color) ?? "rgba(247,241,227,0.9)", width: Math.max(0, t.stroke.width) * u }
      : undefined,
    shadow: t.shadow
      ? {
          color: safeColorString(t.shadow.color) ?? "rgba(22,24,27,0.45)",
          blur: Math.max(0, t.shadow.blur) * u,
          x: t.shadow.x * u,
          y: t.shadow.y * u,
        }
      : undefined,
    bg: safeColorString(t.bg) ?? undefined,
  };
}

/** 一行放不下就断行：中日韩逐字断，拉丁按词，避免把单词劈开。 */
function tokens(line: string): string[] {
  const out: string[] = [];
  let buf = "";
  for (const ch of line) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) {
      if (buf) { out.push(buf); buf = ""; }
      out.push(ch);
      continue;
    }
    buf += ch;
    if (ch === " " || ch === "\t") {
      out.push(buf);
      buf = "";
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** 把素材文字排成行（含显式换行 + 按框宽折行）。
 *  字距交给 measure 负责（画布和离屏量字都开 ctx.letterSpacing），这里不重复加。 */
export function layoutText(text: string, paint: TextPaint, measure: (s: string) => number): string[] {
  const widthOf = (s: string) => measure(s);
  const lines: string[] = [];
  for (const hard of String(text ?? "").split(/\r?\n/)) {
    if (!hard) { lines.push(""); continue; }
    let cur = "";
    for (const tk of tokens(hard)) {
      const next = cur + tk;
      if (cur && widthOf(next.replace(/\s+$/, "")) > paint.maxW) {
        lines.push(cur.replace(/\s+$/, ""));
        cur = tk.replace(/^\s+/, "");
      } else {
        cur = next;
      }
    }
    if (cur) lines.push(cur.replace(/\s+$/, ""));
  }
  return lines.length ? lines : [""];
}

/** 给 DOM 编辑框用的量字器：借一张离屏 canvas（复用，别每帧新建——
 *  浏览器对 2D 上下文有数量上限，拖拽时每帧造会把人卡死）。 */
let measureCanvas: HTMLCanvasElement | null = null;
export function makeMeasurer(paint: TextPaint): (s: string) => number {
  if (!measureCanvas) measureCanvas = document.createElement("canvas");
  const ctx = measureCanvas.getContext("2d");
  if (!ctx) return (s) => [...s].length * paint.fontPx * 0.55;
  ctx.font = `${paint.italic ? "italic " : ""}${paint.weight} ${paint.fontPx}px ${paint.fontCss}`;
  ctx.letterSpacing = paint.trackPx ? `${paint.trackPx}px` : "0px";
  return (s: string) => ctx.measureText(s).width;
}

/** 排版盒子的尺寸（不含描边/阴影的外溢）。 */
export function boxOf(lines: string[], paint: TextPaint, measure: (s: string) => number): { w: number; h: number } {
  let w = 0;
  for (const l of lines) w = Math.max(w, measure(l));
  return { w: Math.min(paint.maxW, Math.max(1, w)), h: paint.lineH * lines.length };
}
