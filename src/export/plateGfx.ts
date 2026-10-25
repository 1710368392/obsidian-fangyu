/**
 * 图版的「地图身份」图形：比例尺、指北针、图例排版。
 *
 * 这些在屏幕上都有对应物（map/overlay.ts 的 drawScaleBar / 图例），但图版是
 * **印出来的 A4**，不能照抄屏幕的像素值：字号要能被印刷读到，比例尺长度要按
 * 版心算，图例放不下时不能像现在这样「超出就 break」——那会让读者以为图层只有前几个。
 *
 * 全部走显式参数 + 传进来的 ctx，不读全局状态；排版部分是纯函数（layoutLegend），
 * 便于单测（test/run17.ts）。
 */

import { ellipsize, type PlateLayout, type PlatePalette } from "./plate";

/** 图例一项：图层名 + 圆点颜色 */
export interface LegendItem {
  name: string;
  color: string;
}

export interface LegendSlot {
  item: LegendItem;
  x: number;
  y: number;
}

export interface LegendLayout {
  slots: LegendSlot[];
  /** 没放下的条目数（> 0 表示要画「等 N 项」） */
  overflow: number;
  /** 实际占用行数 */
  lines: number;
  /** 「等 N 项」的位置；无溢出为 null */
  more: { x: number; y: number } | null;
  /** 「等 N 项」放不下时为 true，调用方应改用右对齐贴边 */
  moreOverflowRight: boolean;
}

/**
 * 图例排版：逐项流式排，放不下换行，行数用尽后把剩余项折叠成「等 N 项」。
 * 纯函数——measure 由调用方给（canvas 的 measureText 或测试里的假函数）。
 */
export function layoutLegend(
  items: LegendItem[],
  measure: (s: string) => number,
  o: {
    x: number;
    y: number;
    width: number;
    lineHeight: number;
    maxLines: number;
    /** 项与项之间的空隙 */
    gap?: number;
    /** 圆点到文字的间距 */
    dotGap?: number;
  }
): LegendLayout {
  const gap = o.gap ?? 34;
  const dotGap = o.dotGap ?? 22;
  const right = o.x + o.width;
  const slots: LegendSlot[] = [];
  let line = 0;
  let lx = o.x;
  let overflow = 0;
  let more: { x: number; y: number } | null = null;
  let moreOverflowRight = false;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const need = dotGap + measure(it.name);
    if (lx + need > right && lx > o.x) {
      if (line + 1 >= o.maxLines) {
        overflow = items.length - i;
        const label = `等 ${overflow} 项`;
        const labelW = measure(label);
        more = { x: lx, y: o.y + line * o.lineHeight };
        moreOverflowRight = lx + labelW > right;
        break;
      }
      line++;
      lx = o.x;
    }
    slots.push({ item: it, x: lx, y: o.y + line * o.lineHeight });
    lx += need + gap;
  }

  return { slots, overflow, lines: line + 1, more, moreOverflowRight };
}

/** 圆点半径（图例） */
const DOT_R = 7;

/**
 * 画图例。返回图例实际占用的高度，供调用方决定页脚是否要挤。
 */
export function drawLegend(
  ctx: CanvasRenderingContext2D,
  lay: LegendLayout,
  font: string,
  maxRight: number
): void {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  for (const s of lay.slots) {
    ctx.fillStyle = s.item.color;
    ctx.beginPath();
    ctx.arc(s.x + DOT_R, s.y - DOT_R, DOT_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#5f5a50";
    ctx.fillText(s.item.name, s.x + DOT_R + 8, s.y);
  }
  if (lay.more && lay.overflow > 0) {
    const label = `等 ${lay.overflow} 项`;
    ctx.fillStyle = "#a89f8c";
    if (lay.moreOverflowRight) {
      ctx.textAlign = "right";
      ctx.fillText(label, maxRight, lay.more.y);
      ctx.textAlign = "left";
    } else {
      ctx.fillText(label, lay.more.x + DOT_R + 2, lay.more.y);
    }
  }
  ctx.restore();
}

/**
 * 比例尺（印在图内右下角）。
 *
 * 底衬是半透明纸色，不是纯白——压在平原/海面上都不会像贴了张便利贴。
 * 刻度线两端各一道短竖，中间写字；和屏幕版同构，读者一眼认得。
 */
export function drawPlateScaleBar(
  ctx: CanvasRenderingContext2D,
  opts: { right: number; bottom: number; km: number; px: number; font: string }
): void {
  const { right, bottom, km, px, font } = opts;
  const x0 = right - px;
  const y0 = bottom;
  const padX = 14;
  const padTop = 26;
  const padBottom = 12;
  const boxW = px + padX * 2;
  const boxH = padTop + padBottom;

  ctx.save();
  // 底衬
  ctx.fillStyle = "rgba(251,250,246,0.9)";
  ctx.strokeStyle = "rgba(207,199,184,0.9)";
  ctx.lineWidth = 1;
  const bx = x0 - padX;
  const by = y0 - padTop;
  ctx.beginPath();
  ctx.rect(bx, by, boxW, boxH);
  ctx.fill();
  ctx.stroke();

  // 线 + 两端刻度
  ctx.strokeStyle = "rgba(70,66,58,0.85)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + px, y0);
  ctx.moveTo(x0, y0 - 5);
  ctx.lineTo(x0, y0 + 5);
  ctx.moveTo(x0 + px, y0 - 5);
  ctx.lineTo(x0 + px, y0 + 5);
  ctx.stroke();

  // 文字
  ctx.font = font;
  ctx.fillStyle = "#5f5a50";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(`${km.toLocaleString()} 公里`, x0 + px / 2, y0 - 10);
  ctx.restore();
}

/**
 * 指北针（印在图内右上角）。
 *
 * 球面正交投影下，屏幕「上」在世界坐标系里恒为北（相机只绕球心转，不改 up），
 * 所以静态朝上的箭头在中国/世界尺度都成立；到极区才会失真，那时图版本来就少。
 */
export function drawPlateNorth(
  ctx: CanvasRenderingContext2D,
  opts: { cx: number; cy: number; font: string }
): void {
  const { cx, cy, font } = opts;
  ctx.save();
  ctx.translate(cx, cy);

  // 淡底衬：压在海岸线或山脉上也要能读，但别像贴了张白纸
  ctx.fillStyle = "rgba(251,250,246,0.9)";
  ctx.beginPath();
  ctx.arc(0, 2, 23, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(70,66,58,0.85)";
  ctx.fillStyle = "rgba(70,66,58,0.85)";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, 16);
  ctx.lineTo(0, -6);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(-5.5, -5);
  ctx.lineTo(5.5, -5);
  ctx.closePath();
  ctx.fill();

  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("N", 0, 19);
  ctx.restore();
}

/** 图内元素距内框边缘的留白（比例尺/指北针共用，保证两者对齐同一圈边距） */
export const PLATE_INSET = 26;

/** 图版比例尺/指北针的字号：印在 A4 上约 6–7pt，够读但不抢地图 */
export function plateGfxFont(serif: string, size = 19): string {
  return `${size}px ${serif}`;
}

/** 版心宽度里留给比例尺的那一段（超过就会压住图） */
export function scaleBarMaxPx(mapW: number): number {
  return Math.round(mapW * 0.4);
}

/* ============================================================================
 * 蓝图（技术图纸）绘制层 · 2026-10-26
 *
 * 图纸语言的三条硬规则（改这里之前先看一眼）：
 *   ① 只有线、字、留白 —— 不加圆角、阴影、发光、渐变填充
 *   ② 线宽只有两档（0.5 / 0.75）—— 粗细即层级
 *   ③ 只有一个强调色 —— 蓝的深浅即主次
 * ========================================================================== */


export interface PlateMeta {
  /** 主标题（场景名 / 世界名） */
  title: string;
  /** 页眉上方那行小字：Sheet 03 · Territory & Campaigns */
  eyebrow: string;
  /** 标题下的一句说明（可空） */
  lede: string;
  /** 图号：图 3-1 */
  figNo: string;
  /** 年份文案：184 年 / 全部年代 */
  yearText: string;
  /** 存世点数 */
  count: number;
  /** 日期 2026-10-26 */
  date: string;
  /** 比例分母（按版心与 kmPerPx 算出来的 1:N） */
  scaleDenom: number | null;
}

/** 0.75px 主线条 / 0.5px 辅助线 —— 只有这两档 */
const LW_MAIN = 0.75;
const LW_HAIR = 0.5;

/** 图框：外框 + 双线内框 + 四角 L 形角标 */
export function drawBlueprintFrame(
  ctx: CanvasRenderingContext2D,
  L: PlateLayout,
  P: PlatePalette
): void {
  const f = L.frameInset;
  ctx.save();
  ctx.strokeStyle = P.line;
  ctx.lineWidth = LW_MAIN;
  ctx.strokeRect(f, f, L.W - f * 2, L.H - f * 2);
  ctx.strokeStyle = P.faint;
  ctx.lineWidth = LW_HAIR;
  ctx.strokeRect(f + 7, f + 7, L.W - (f + 7) * 2, L.H - (f + 7) * 2);

  // 四角 L 形角标
  const arm = 18;
  ctx.strokeStyle = P.accent;
  ctx.lineWidth = 1;
  const corners: Array<[number, number, number, number]> = [
    [f, f, 1, 1],
    [L.W - f, f, -1, 1],
    [L.W - f, L.H - f, -1, -1],
    [f, L.H - f, 1, -1],
  ];
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(x, y + arm * sy);
    ctx.lineTo(x, y);
    ctx.lineTo(x + arm * sx, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** 分区标：上边 A–D + 左边 1–4（真图纸用来定位「B-3 区」） */
export function drawBlueprintZones(
  ctx: CanvasRenderingContext2D,
  L: PlateLayout,
  P: PlatePalette
): void {
  const cols = ["A", "B", "C", "D"];
  const rows = ["1", "2", "3", "4"];
  const band = L.zoneBand;
  ctx.save();
  ctx.fillStyle = P.line;
  ctx.font = `8px ${P.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // 上下：均分版心宽
  const x0 = L.frameInset + 40;
  const x1 = L.W - L.frameInset - 40;
  cols.forEach((c, i) => {
    const x = x0 + ((x1 - x0) / (cols.length - 1)) * i;
    ctx.fillText(c, x, band);
    ctx.fillText(c, x, L.H - band);
  });

  // 左右：均分版心高（避开图签）
  const y0 = L.frameInset + 60;
  const y1 = L.tbY - 24;
  rows.forEach((r, i) => {
    const y = y0 + ((y1 - y0) / (rows.length - 1)) * i;
    ctx.fillText(r, band, y);
    ctx.fillText(r, L.W - band, y);
  });
  ctx.restore();
}

/** 页眉：eyebrow + 主标题 + lede + 右上元信息 */
export function drawBlueprintMasthead(
  ctx: CanvasRenderingContext2D,
  L: PlateLayout,
  P: PlatePalette,
  meta: PlateMeta
): void {
  const x = L.M;
  const top = L.frameInset + 44;
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  // eyebrow
  ctx.fillStyle = P.accent;
  ctx.font = `9px ${P.mono}`;
  ctx.fillText(meta.eyebrow, x, top);

  // 主标题
  ctx.fillStyle = P.ink;
  ctx.font = `600 44px ${P.sans}`;
  ctx.fillText(meta.title, x, top + 52);

  // lede（超过一行就截断，图纸不换行）
  if (meta.lede) {
    ctx.fillStyle = P.dim;
    ctx.font = `15px ${P.sans}`;
    const avail = L.W - L.M * 2 - 420; // 右侧留给元信息
    ctx.fillText(ellipsize(meta.lede, avail, (s) => ctx.measureText(s).width), x, top + 84);
  }

  // 右上元信息（四行，右对齐）
  const mx = L.W - L.M;
  const rows: Array<[string, string]> = [
    ["PLATE", meta.figNo || "—"],
    ["SCALE", meta.scaleDenom ? `1 : ${meta.scaleDenom.toLocaleString()}` : "—"],
    ["REV", meta.date],
  ];
  ctx.textAlign = "right";
  let my = top + 4;
  for (const [k, v] of rows) {
    ctx.font = `8px ${P.mono}`;
    ctx.fillStyle = P.dim;
    ctx.fillText(k, mx - 118, my);
    ctx.fillStyle = P.accent;
    ctx.fillText(v, mx, my);
    my += 15;
  }

  // 页眉下的分隔线
  ctx.strokeStyle = P.line;
  ctx.lineWidth = LW_HAIR;
  ctx.beginPath();
  ctx.moveTo(x, L.mapY - 16);
  ctx.lineTo(L.W - L.M, L.mapY - 16);
  ctx.stroke();
  ctx.restore();
}

/** 符号图例：小方块（图层色）+ 名称 + 计数，横排两列 */
export function drawBlueprintLegend(
  ctx: CanvasRenderingContext2D,
  L: PlateLayout,
  P: PlatePalette,
  items: Array<{ name: string; color: string; count?: number }>
): void {
  const x0 = L.M;
  const y = L.legendY;
  const colW = Math.min(430, (L.tbX - L.M - 32) / 2);
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `15px ${P.sans}`;

  items.forEach((it, i) => {
    const col = i % 2;
    const row = Math.floor(i / 2);
    if (row > 2) return; // 最多 3 行 6 项
    const x = x0 + col * colW;
    const yy = y + row * 26;
    // 色块
    ctx.fillStyle = it.color;
    ctx.fillRect(x, yy - 4.5, 9, 9);
    ctx.strokeStyle = P.line;
    ctx.lineWidth = LW_HAIR;
    ctx.strokeRect(x, yy - 4.5, 9, 9);
    // 名称
    ctx.fillStyle = P.ink;
    ctx.fillText(it.name, x + 17, yy);
    // 计数
    if (it.count != null) {
      ctx.fillStyle = P.dim;
      ctx.font = `11px ${P.mono}`;
      ctx.fillText(String(it.count), x + 17 + ctx.measureText(it.name).width + 40, yy);
      ctx.font = `15px ${P.sans}`;
    }
  });
  ctx.restore();
}

/** 图签（右下）：图名 / 图号 / 比例 / 制图 */
export function drawBlueprintTitleBlock(
  ctx: CanvasRenderingContext2D,
  L: PlateLayout,
  P: PlatePalette,
  meta: PlateMeta
): void {
  const x = L.tbX;
  const y = L.tbY;
  const w = L.tbW;
  const h = L.tbH;
  const kx = x + 58; // 键列宽

  ctx.save();
  ctx.textBaseline = "middle";

  // 外框
  ctx.strokeStyle = P.line;
  ctx.lineWidth = LW_MAIN;
  ctx.strokeRect(x, y, w, h);

  const rows: Array<[string, string]> = [
    ["图名", meta.title],
    ["图号", meta.figNo || "—"],
    ["比例", meta.scaleDenom ? `1 : ${meta.scaleDenom.toLocaleString()}` : "—"],
    ["制图", `方舆 · ${meta.date}`],
  ];
  const rh = h / rows.length;

  rows.forEach(([k, v], i) => {
    const ry = y + rh * i;
    if (i > 0) {
      ctx.strokeStyle = P.faint;
      ctx.lineWidth = LW_HAIR;
      ctx.beginPath();
      ctx.moveTo(x, ry);
      ctx.lineTo(x + w, ry);
      ctx.stroke();
    }
    // 键列底色（极淡）
    ctx.fillStyle = "rgba(27,63,160,0.035)";
    ctx.fillRect(x, ry, 58, rh);
    ctx.strokeStyle = P.faint;
    ctx.lineWidth = LW_HAIR;
    ctx.beginPath();
    ctx.moveTo(kx, ry);
    ctx.lineTo(kx, ry + rh);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = `8px ${P.mono}`;
    ctx.fillStyle = P.dim;
    ctx.fillText(k, x + 7, ry + rh / 2 + 0.5);

    ctx.font = `11px ${P.mono}`;
    ctx.fillStyle = P.accent;
    ctx.fillText(ellipsize(v, w - 66, (s) => ctx.measureText(s).width), kx + 8, ry + rh / 2 + 0.5);
  });
  ctx.restore();
}

/** 刻度比例尺（比原来的两段线更像尺子） */
export function drawRulerScaleBar(
  ctx: CanvasRenderingContext2D,
  opts: { right: number; bottom: number; km: number; px: number; font: string; color: string }
): void {
  const { right, bottom, km, px, font, color } = opts;
  const x0 = right - px;
  const y0 = bottom;
  const seg = px / 4;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 0.8;
  // 主尺
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + px, y0);
  ctx.stroke();
  // 刻度：0/1/2/3/4 段，长短交替
  for (let i = 0; i <= 8; i++) {
    const x = x0 + (px / 8) * i;
    const long = i % 2 === 0;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y0 - (long ? 10 : 5));
    ctx.stroke();
  }
  // 数字
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (let i = 0; i <= 4; i++) {
    ctx.fillText(String(Math.round((km / 4) * i)), x0 + seg * i, y0 + 5);
  }
  ctx.textAlign = "left";
  ctx.fillText("km", x0 + px + 6, y0 + 5);
  ctx.restore();
}

/** 罗盘指北针：外圈 + 内虚线圈 + 十字参考线 + 细三角 */
export function drawCompassRose(
  ctx: CanvasRenderingContext2D,
  opts: { cx: number; cy: number; r: number; color: string; faint: string; mono: string }
): void {
  const { cx, cy, r, color, faint, mono } = opts;
  ctx.save();
  ctx.translate(cx, cy);

  ctx.strokeStyle = faint;
  ctx.lineWidth = 0.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
  ctx.setLineDash([1, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  // 十字参考线
  ctx.beginPath();
  ctx.moveTo(-r * 0.7, 0);
  ctx.lineTo(r * 0.7, 0);
  ctx.moveTo(0, -r * 0.7);
  ctx.lineTo(0, r * 0.7);
  ctx.stroke();

  // 指北三角（空心）
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.62);
  ctx.lineTo(r * 0.16, r * 0.18);
  ctx.lineTo(0, r * 0.02);
  ctx.lineTo(-r * 0.16, r * 0.18);
  ctx.closePath();
  ctx.stroke();

  // N
  ctx.fillStyle = color;
  ctx.font = `8px ${mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 0, -r - 7);
  ctx.restore();
}
