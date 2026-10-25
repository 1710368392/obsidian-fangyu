/** 图面色板（R0.2）。
 *
 *  八个颜色原先散在 mapView 的 draw()/drawGlobe 与 overlay/inset 里，改一次海色
 *  要动好几处、还容易漏。收拢到这一处，球与平面同时生效——R1 的海色分层、
 *  R4 的中国弱化都只改这个文件。
 *
 *  命名约定：PAPER=画布纸底，SEA=海，LAND=陆地填充，COAST_*=海岸线，
 *  BORDER_*=界线，LABEL_TEXT=注记，RIM=球缘。
 *
 *  **主题（2026-10-26）**：两套值 —— classic（米色纸质，屏幕默认）与 blueprint
 *  （技术图纸，图版用）。切主题走 applyPaletteTheme()。用 `let` 而不是 `const`：
 *  ES module 的 live binding 会让所有 `import { SEA }` 的读者看到新值，
 *  不必把十几个文件改成「调对象」。
 */

export type PaletteTheme = "classic" | "blueprint" | "dark";

/** 画布纸底（球外那一圈） */
export let PAPER = "#eeece7";
/** 海：球盘与平面底同色。
 *  #d6e3ee（R1.1 海色分层）：陆/海对比 1.07 → 1.21，球与纸面也分得开（1.11）。
 *  嫌重可退 #dde8f2（陆/海 1.15）——一个数的事，见 10-体检清单 §7 待拍板① */
export let SEA = "#d6e3ee";
/** 陆地填充 */
export let LAND = "#f8f6f0";
/** 外国海岸线 */
export let COAST_WORLD = "#c9c2b4";
/** 中国海岸线 / 国界（比外国重一档，见 10-体检清单 A3） */
export let COAST_CN = "#8d8474";

/** 注记文字色相（classic: 122,114,98 / blueprint: 27,63,160） */
let LABEL_HUE = "122,114,98";
/** 注记文字（省名等，常规浓度） */
export let LABEL_TEXT = `rgba(${LABEL_HUE},0.8)`;
/** 注记文字·动态浓度（分层淡入时按 alpha 走） */
export let labelText = (a: number | string): string => `rgba(${LABEL_HUE},${a})`;
/** 球缘那一圈灰线 */
export let RIM = "rgba(141,132,116,0.55)";

/** 纸上的网格（球后面那一层）：细格 / 粗格两档 */
export let GRID_FINE = "rgba(150,142,126,0.10)";
export let GRID_COARSE = "rgba(150,142,126,0.18)";

/** 一级区/省界描边的色相（classic: 150,142,126）。浓度按场景取——
 *  常规 0.55，市级 0.28，县级/聚焦淡出用 0.22~0.3（就地取，少见档不占名字）。 */
let BORDER_HUE = "150,142,126";
export let admin1Border = (a: number): string => `rgba(${BORDER_HUE},${a})`;
/** 外国一级区 / 省界常规档 */
export let BORDER_ADMIN1 = admin1Border(0.55);
/** 市级界常规档 */
export let BORDER_ADMIN2 = admin1Border(0.28);

const CLASSIC = {
  PAPER: "#eeece7",
  SEA: "#d6e3ee",
  LAND: "#f8f6f0",
  COAST_WORLD: "#c9c2b4",
  COAST_CN: "#8d8474",
  LABEL_HUE: "122,114,98",
  RIM: "rgba(141,132,116,0.55)",
  GRID_FINE: "rgba(150,142,126,0.10)",
  GRID_COARSE: "rgba(150,142,126,0.18)",
  BORDER_HUE: "150,142,126",
  BORDER_ADMIN1: 0.55,
  BORDER_ADMIN2: 0.28,
};

/** 蓝图：一个蓝的深浅即主次 —— 海极淡蓝、陆近白、界线全蓝、注记蓝 */
const BLUEPRINT = {
  PAPER: "#F7F8FB",
  SEA: "#E9EEF8",
  LAND: "#FBFCFE",
  COAST_WORLD: "rgba(27,63,160,0.38)",
  COAST_CN: "#1B3FA0",
  LABEL_HUE: "27,63,160",
  RIM: "rgba(27,63,160,0.40)",
  GRID_FINE: "rgba(27,63,160,0.085)",
  GRID_COARSE: "rgba(27,63,160,0.15)",
  BORDER_HUE: "27,63,160",
  BORDER_ADMIN1: 0.34,
  BORDER_ADMIN2: 0.16,
};

/** 深色主题：红黑 —— 近黑底、红界线、红注记（2026-10-26 用户指定方向） */
const DARK = {
  PAPER: "#08050A",
  SEA: "#120810",
  LAND: "#1A0C12",
  COAST_WORLD: "rgba(255,90,120,0.42)",
  COAST_CN: "#FF3B5C",
  LABEL_HUE: "255,140,155",
  RIM: "rgba(255,45,85,0.45)",
  GRID_FINE: "rgba(255,90,120,0.09)",
  GRID_COARSE: "rgba(255,90,120,0.17)",
  BORDER_HUE: "255,90,120",
  BORDER_ADMIN1: 0.3,
  BORDER_ADMIN2: 0.14,
};

let current: PaletteTheme = "classic";

/** 切图面色板。图版导出前切 blueprint，导出后务必切回 classic。 */
export function applyPaletteTheme(theme: PaletteTheme): void {
  current = theme;
  const t = theme === "blueprint" ? BLUEPRINT : theme === "dark" ? DARK : CLASSIC;
  PAPER = t.PAPER;
  SEA = t.SEA;
  LAND = t.LAND;
  COAST_WORLD = t.COAST_WORLD;
  COAST_CN = t.COAST_CN;
  LABEL_HUE = t.LABEL_HUE;
  RIM = t.RIM;
  GRID_FINE = t.GRID_FINE;
  GRID_COARSE = t.GRID_COARSE;
  BORDER_HUE = t.BORDER_HUE;
  // 派生量要重算：const 时代它们是加载时算好的快照，不重算就会停在旧色
  LABEL_TEXT = `rgba(${LABEL_HUE},0.8)`;
  labelText = (a: number | string) => `rgba(${LABEL_HUE},${a})`;
  admin1Border = (a: number) => `rgba(${BORDER_HUE},${a})`;
  BORDER_ADMIN1 = admin1Border(t.BORDER_ADMIN1);
  BORDER_ADMIN2 = admin1Border(t.BORDER_ADMIN2);
}

/** 当前图面主题 */
export function paletteTheme(): PaletteTheme {
  return current;
}
