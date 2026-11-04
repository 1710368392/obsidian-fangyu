/** 图版的版式计算：A4 比例、留白、页眉页脚高度、文件名。
 *
 *  纯计算，不碰 canvas —— 批量导出只需要换年份，版式必须保持一致，
 *  所以把这几个数字单独放一处，避免两张图版因为算法漂移对不齐。
 *
 *  两种主题（2026-10-26）：
 *    blueprint 技术图纸：图框 / 分区标 / 图签 / 网格标注 / 刻度比例尺
 *    classic   经典纸质：原来那套装裱留白 + 衬线标题
 */

export type PlateTheme = "blueprint" | "classic";

/** 图版调色板：绘制端只认这些名字，不写死颜色 */
export interface PlatePalette {
  /** 纸底 */
  paper: string;
  /** 主文字 */
  ink: string;
  /** 次级文字 */
  dim: string;
  /** 强调 / 主线条 */
  accent: string;
  /** 辅助线（图框、分隔） */
  line: string;
  /** 更淡的线（网格、内框） */
  faint: string;
  /** 面积填充（陆地） */
  wash: string;
  serif: string;
  sans: string;
  mono: string;
}

export function platePalette(theme: PlateTheme): PlatePalette {
  if (theme === "blueprint") {
    return {
      paper: "#F3F4EE",
      ink: "#10151F",
      dim: "#8A93A6",
      accent: "#1B3FA0",
      line: "rgba(27,63,160,0.42)",
      faint: "rgba(27,63,160,0.17)",
      wash: "rgba(27,63,160,0.045)",
      serif: PLATE_SERIF,
      sans: '-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
      mono: '"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace',
    };
  }
  return {
    paper: "#fbfaf6",
    ink: "#2f2b25",
    dim: "#8a8172",
    accent: "#2f2b25",
    line: "#cfc7b8",
    faint: "rgba(207,199,184,0.55)",
    wash: "#f8f6f0",
    serif: PLATE_SERIF,
    sans: '-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif',
    mono: '"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace',
  };
}

export interface PlateLayout {
  theme: PlateTheme;
  portrait: boolean;
  /** 整幅宽高（px，1× 输出尺寸） */
  W: number;
  H: number;
  /** 页边距（版心到纸边） */
  M: number;
  headH: number;
  footH: number;
  /** 地图内框（左上角 + 尺寸） */
  mapX: number;
  mapY: number;
  mapW: number;
  mapH: number;
  /** 图注基线（有图注时才有意义） */
  capY: number;
  /** 图例基线 */
  legendY: number;
  /** 图框内缩（blueprint 才有；classic 为 0） */
  frameInset: number;
  /** 分区标字号与位置（blueprint） */
  zoneBand: number;
  /** 图签（blueprint）：左上角 + 尺寸 */
  tbX: number;
  tbY: number;
  tbW: number;
  tbH: number;
}

export function plateLayout(opts: {
  portrait: boolean;
  legend: boolean;
  caption?: boolean;
  theme?: PlateTheme;
}): PlateLayout {
  const theme = opts.theme ?? "classic";
  const portrait = opts.portrait;
  const W = portrait ? 1600 : 2263;
  const H = portrait ? 2263 : 1600;

  if (theme === "blueprint") {
    // 技术图纸：外框贴边 20，双线内框再内缩 7；内容再让 17 —— 合计版心 44
    const frameInset = 20;
    const M = frameInset + 24; // 44
    const headH = 176;
    const CAP_H = opts.caption ? 52 : 0;
    const footH = (opts.legend ? 176 : 96) + CAP_H;
    const mapX = M;
    const mapY = M + headH;
    const mapW = W - M * 2;
    const mapH = H - mapY - M - footH;
    const capY = mapY + mapH + 34;
    const legendY = mapY + mapH + (opts.caption ? 86 : 44);
    // 图签固定右下：宽 440，高 108，落在页脚区右侧
    const tbW = 440;
    const tbH = 108;
    const tbX = W - M - tbW;
    const tbY = H - M - tbH;
    return {
      theme,
      portrait,
      W,
      H,
      M,
      headH,
      footH,
      mapX,
      mapY,
      mapW,
      mapH,
      capY,
      legendY,
      frameInset,
      zoneBand: frameInset + 6,
      tbX,
      tbY,
      tbW,
      tbH,
    };
  }

  const M = 96;
  const headH = 150;
  // 图注是地图正下方的一行，占 46px（含与图例之间的空隙）；
  // 它在地图之外，所以要从版心高度里扣，而不是压在图例上
  const CAP_H = opts.caption ? 46 : 0;
  const footH = (opts.legend ? 200 : 100) + CAP_H;
  const mapX = M;
  const mapY = M + headH;
  const mapW = W - M * 2;
  const mapH = H - mapY - M - footH;
  const capY = mapY + mapH + 44;
  const legendY = mapY + mapH + (opts.caption ? 90 : 58);
  return {
    theme,
    portrait,
    W,
    H,
    M,
    headH,
    footH,
    mapX,
    mapY,
    mapW,
    mapH,
    capY,
    legendY,
    frameInset: 0,
    zoneBand: 0,
    tbX: 0,
    tbY: 0,
    tbW: 0,
    tbH: 0,
  };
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

/**
 * 拼版（一页多图）的版式：同一张 A4 上放 N 格，每格一张地图 + 一行「图号 · 年份 · 图注」。
 *
 * 关键约束：**整页只有一套取景**。同一场景不同年份要放在一起比，各格尺度必须完全一致，
 * 否则读者会把「图变小了」误读成「疆域变小了」。
 *
 * @param count 格子数（1–4）；1 格时直接走单张图版，不必用这里
 */
export interface SheetCell {
  /** 地图区（左上 + 尺寸） */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 格子说明文字（图号 · 年份 · 图注）的基线 */
  labelY: number;
}

export interface SheetLayout {
  W: number;
  H: number;
  M: number;
  /** 页眉区底部（地图区上沿） */
  mapTop: number;
  titleY: number;
  subY: number;
  cells: SheetCell[];
  legendY: number;
  cols: number;
  rows: number;
}

export function sheetLayout(opts: { portrait: boolean; count: number; legend: boolean }): SheetLayout {
  const portrait = opts.portrait;
  const W = portrait ? 1600 : 2263;
  const H = portrait ? 2263 : 1600;
  const M = 96;
  const headH = 150;
  const footH = opts.legend ? 150 : 80;
  const n = Math.max(1, Math.min(4, opts.count));
  const cols = n <= 2 ? n : 2;
  const rows = Math.ceil(n / cols);
  const gap = 40;

  const mapTop = M + headH;
  const areaW = W - M * 2;
  const areaH = H - mapTop - M - footH;
  const cellW = (areaW - gap * (cols - 1)) / cols;
  const cellH = (areaH - gap * (rows - 1)) / rows;
  // 每格底部留一行放说明（图号 · 年份 · 图注）
  const LABEL_H = 34;

  const cells: SheetCell[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % cols;
    const r = Math.floor(i / cols);
    const x = M + c * (cellW + gap);
    const y = mapTop + r * (cellH + gap);
    cells.push({ x, y, w: cellW, h: cellH - LABEL_H, labelY: y + cellH - 8 });
  }

  return {
    W,
    H,
    M,
    mapTop,
    titleY: M + 62,
    subY: M + 102,
    cells,
    legendY: H - M - (opts.legend ? 40 : 6),
    cols,
    rows,
  };
}

/**
 * 取某一年的图注。
 *
 * `图注:` 可以写两种形态：
 * ```yaml
 * 图注: 三国疆域及主要都邑分布          # 共用一句
 * 图注:                                # 按年份分开
 *   184: 群雄逐鹿，董卓之乱后州郡割据
 *   208: 赤壁之战后三分之势初成
 *   默认: 三国疆域及主要都邑分布
 * ```
 * 查找顺序：该年的键 → `默认` / `*` → 共用那句 → 空串（不印图注）。
 */
export function captionForYear(
  shared: string,
  byYear: Record<string, string> | null | undefined,
  year: number | null
): string {
  const map = byYear ?? {};
  if (year != null) {
    const hit = map[String(year)];
    if (hit) return hit;
  }
  return map["默认"] || map["*"] || shared || "";
}

/**
 * 按可用宽度截断文字，末尾加省略号。
 * 图注是「一句话」，不换行也不许溢出版心——截断比硬挤好看。
 */
export function ellipsize(text: string, maxWidth: number, measure: (s: string) => number): string {
  if (measure(text) <= maxWidth) return text;
  const ell = "…";
  let s = text;
  while (s.length > 1 && measure(s + ell) > maxWidth) s = s.slice(0, -1);
  return s + ell;
}

/**
 * 图版图号：`图 3-1`。
 * - 场景笔记写了 `图版编号: 3`，批量导出时第 i 张 → `图 3-i`
 * - 单张导出没有子号 → `图 3`
 * - 没写编号 → 返回空串（不印）
 */
export function figureLabel(no: number | null, sub: number | null = null): string {
  if (no == null || !isFinite(no)) return "";
  return sub == null ? `图 ${no}` : `图 ${no}-${sub}`;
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
