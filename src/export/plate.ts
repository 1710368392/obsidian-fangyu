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
