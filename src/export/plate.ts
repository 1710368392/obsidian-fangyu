/** 图版的版式计算：A4 比例、留白、页眉页脚高度、文件名。
 *
 *  纯计算，不碰 canvas —— 批量导出只需要换年份，版式必须保持一致，
 *  所以把这几个数字单独放一处，避免两张图版因为算法漂移对不齐。
 */

export interface PlateLayout {
  portrait: boolean;
  /** 整幅宽高（px，1× 输出尺寸） */
  W: number;
  H: number;
  /** 页边距 */
  M: number;
  headH: number;
  footH: number;
  /** 地图内框（左上角 + 尺寸） */
  mapX: number;
  mapY: number;
  mapW: number;
  mapH: number;
}

export function plateLayout(opts: { portrait: boolean; legend: boolean }): PlateLayout {
  const portrait = opts.portrait;
  const W = portrait ? 1600 : 2263;
  const H = portrait ? 2263 : 1600;
  const M = 96;
  const headH = 150;
  const footH = opts.legend ? 200 : 100;
  const mapX = M;
  const mapY = M + headH;
  const mapW = W - M * 2;
  const mapH = H - mapY - M - footH;
  return { portrait, W, H, M, headH, footH, mapX, mapY, mapW, mapH };
}

/** 图版用衬线体，和地图上的无衬线拉开层次 */
export const PLATE_SERIF = '"Songti SC","SimSun","Noto Serif CJK SC",serif';

/** 文件名里不能出现的字符 */
export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|]/g, "_");
}

/** 图版文件名：方舆图版-<标题>[-<年份>年].png */
export function plateFileName(title: string, year: number | null): string {
  return `方舆图版-${safeFileName(title)}${year == null ? "" : "-" + year + "年"}.png`;
}

/** 年月日，用于页脚与目录戳 */
export function stampNow(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * 图版比例尺长度：取 1 / 2 / 5 × 10ⁿ 公里，长度落在版心的 40% 附近。
 *
 * 屏幕上那份比例尺（map/overlay.ts）直接把 110px 当目标，因为屏幕是「看」的；
 * 图版是「印」的——同一张 A4 上，尺寸必须按版心重算，而且不能长到压住地图内容。
 * 纯计算，便于单测（test/run17.ts）。
 *
 * @param kmPerPx 每像素代表多少公里（按中心纬度做余弦修正后的值）
 * @param maxPx   这条比例尺最长能占多少像素（一般是版心宽度的 40%）
 * @returns 取整后的公里数与其像素长度；数值不合理时返回 null（宁可不画，也不画个假的）
 */
export function niceScaleKm(kmPerPx: number, maxPx: number): { km: number; px: number } | null {
  if (!isFinite(kmPerPx) || kmPerPx <= 0 || !isFinite(maxPx) || maxPx <= 0) return null;
  const targetKm = maxPx * 0.42 * kmPerPx;
  if (!isFinite(targetKm) || targetKm <= 0) return null;
  const pow = Math.pow(10, Math.floor(Math.log10(targetKm)));
  const n = targetKm / pow;
  const nice = n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10;
  const km = nice * pow;
  const px = km / kmPerPx;
  // 短于 30px 说明公里档位跳得比版心还小，读不出来；长过版心就是算错了
  if (!isFinite(px) || px < 30 || px > maxPx) return null;
  return { km, px };
}
