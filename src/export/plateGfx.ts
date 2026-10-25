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
