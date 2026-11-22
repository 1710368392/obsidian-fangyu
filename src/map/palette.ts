/** 图面色板（R0.2）。
 *
 *  八个颜色原先散在 mapView 的 draw()/drawGlobe 与 overlay/inset 里，改一次海色
 *  要动好几处、还容易漏。收拢到这一处，球与平面同时生效——R1 的海色分层、
 *  R4 的中国弱化都只改这个文件。
 *
 *  命名约定：PAPER=画布纸底，SEA=海，LAND=陆地填充，COAST_*=海岸线，
 *  BORDER_*=界线，labelText()=注记，RIM=球缘。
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
 *  G2 纸墨精修：从偏蓝的 #d6e3ee 收到灰青 #d7e2e3——降饱和但保留海陆明度差，
 *  档案纸上的水色不该比陆地更抢眼。 */
export let SEA = "#d7e2e3";
/** 陆地填充（暖象牙：与冷海拉开色温，不靠明度硬压） */
export let LAND = "#f9f6ee";
/** 外国海岸线 */
export let COAST_WORLD = "#c2b9aa";
/** 中国海岸线 / 国界（比外国重一档，见 10-体检清单 A3） */
export let COAST_CN = "#7f7666";

/** 注记文字色相（classic: 116,108,92 / blueprint: 27,63,160） */
let LABEL_HUE = "116,108,92";
/** 注记文字·动态浓度（分层淡入时按 alpha 走） */
export let labelText = (a: number | string): string => `rgba(${LABEL_HUE},${a})`;
/** 球缘那一圈灰线 */
export let RIM = "rgba(120,112,96,0.45)";

/** 纸上的网格（球后面那一层）：细格 / 粗格两档。
 *  G2 各收一档：网格是纸纹，不该和经纬网抢注意力。 */
export let GRID_FINE = "rgba(150,142,126,0.08)";
export let GRID_COARSE = "rgba(150,142,126,0.15)";

/** 经纬网墨色（RGB 字符串，浓度由渲染处乘）：平面与球面共用，
 *  G2 起跟随主题——暗色纸上不能再用暖灰画经纬网。 */
export let GRATICULE_RGB = "112,108,96";

/** 一级区/省界描边的色相（classic: 150,142,126）。浓度按场景取——
 *  常规 0.46，市级 0.24，县级/聚焦淡出用 0.18~0.3（就地取，少见档不占名字）。 */
let BORDER_HUE = "150,142,126";
export let admin1Border = (a: number): string => `rgba(${BORDER_HUE},${a})`;
/** 外国一级区 / 省界常规档 */
export let BORDER_ADMIN1 = admin1Border(0.46);
/** 一级区界的基准浓度（球面按球缘分档时用它乘 0–1 的档位，别再写死 0.55） */
export let BORDER_ADMIN1_BASE = 0.46;
/** 市级界常规档 */
export let BORDER_ADMIN2 = admin1Border(0.24);

/** 衬底：海岸/界线/注记下面那一层「压住底图」的描边。
 *  亮纸上用暖白，比纯白少一层塑料感；夜纸上必须是近黑的墨。 */
export let HALO = "rgba(252,250,244,0.90)";
/** 注记描边衬底（比线衬底再实一点，字要压住任何底图） */
export let HALO_TEXT = "rgba(252,250,244,0.95)";
/** 实底衬：中国海岸这类要「完全断开海陆」的地方，亮纸用暖白，夜纸用近黑 */
export let HALO_SOLID = "#fdfbf5";
/** 路线衬边（casing）：亮纸暖白边断开底图，夜纸换成墨边，否则炭黑上会烧出一圈白筋 */
export let ROUTE_CASING = "rgba(252,250,244,0.75)";
/** 聚合气泡的盘底 */
export let HALO_BUBBLE = "rgba(252,250,244,0.92)";
/** 气泡盘底上的数字与组名 */
export let BUBBLE_TEXT = "#2c2c2a";

const CLASSIC = {
  PAPER: "#eeece7",
  SEA: "#d7e2e3",
  LAND: "#f9f6ee",
  COAST_WORLD: "#c2b9aa",
  COAST_CN: "#7f7666",
  LABEL_HUE: "116,108,92",
  RIM: "rgba(120,112,96,0.45)",
  GRID_FINE: "rgba(150,142,126,0.08)",
  GRID_COARSE: "rgba(150,142,126,0.15)",
  GRATICULE_RGB: "112,108,96",
  BORDER_HUE: "150,142,126",
  BORDER_ADMIN1: 0.46,
  BORDER_ADMIN2: 0.24,
  HALO: "rgba(252,250,244,0.90)",
  HALO_TEXT: "rgba(252,250,244,0.95)",
  HALO_SOLID: "#fdfbf5",
  ROUTE_CASING: "rgba(252,250,244,0.75)",
  HALO_BUBBLE: "rgba(252,250,244,0.92)",
  BUBBLE_TEXT: "#2c2c2a",
};

/** 蓝图：一个蓝的深浅即主次 —— 海淡青、陆暖白、界线全蓝、注记蓝。
 *  2026-11-04 纸底换成暖纸（对齐「纸墨 × 档案」）：纸/陆/海/衬底全部去冷，
 *  蓝墨（海岸线、界线、注记、网格）原样保留，仍是同一套图纸。 */
const BLUEPRINT = {
  PAPER: "#F3F4EE",
  SEA: "#E8EBE1",
  LAND: "#FAFAF3",
  // 2026-11-22：蓝墨整体调淡一档，别压过地形；注记保持浓度，字还要看得清
  COAST_WORLD: "rgba(27,63,160,0.24)",
  COAST_CN: "rgba(27,63,160,0.55)",
  LABEL_HUE: "27,63,160",
  RIM: "rgba(27,63,160,0.30)",
  GRID_FINE: "rgba(27,63,160,0.085)",
  GRID_COARSE: "rgba(27,63,160,0.15)",
  GRATICULE_RGB: "27,63,160",
  BORDER_HUE: "27,63,160",
  BORDER_ADMIN1: 0.20,
  BORDER_ADMIN2: 0.09,
  HALO: "rgba(250,250,243,0.90)",
  HALO_TEXT: "rgba(250,250,243,0.95)",
  HALO_SOLID: "#FAFAF3",
  ROUTE_CASING: "rgba(250,250,243,0.78)",
  HALO_BUBBLE: "rgba(250,250,243,0.95)",
  BUBBLE_TEXT: "#2c2c2a",
};

/** 深色主题：纸面墨色（2026-10-26 二改）
 *  旧版「红黑反相」仅适合夜战演出，作为日常底图太刺眼；这里对齐路线工作室
 *  的暗色纸面：深海蓝灰水、暖黑陆地、冷灰蓝界线与注记，红色只留给路线/演出。 */
const DARK = {
  PAPER: "#181b1f",
  SEA: "#131a1f",
  LAND: "#20262b",
  COAST_WORLD: "rgba(116,140,155,0.5)",
  COAST_CN: "#7e97a7",
  LABEL_HUE: "172,185,194",
  RIM: "rgba(120,150,165,0.35)",
  GRID_FINE: "rgba(170,190,200,0.055)",
  GRID_COARSE: "rgba(170,190,200,0.11)",
  GRATICULE_RGB: "170,190,200",
  BORDER_HUE: "118,144,160",
  BORDER_ADMIN1: 0.26,
  BORDER_ADMIN2: 0.12,
  HALO: "rgba(24,27,31,0.86)",
  HALO_TEXT: "rgba(22,26,30,0.92)",
  HALO_SOLID: "rgba(20,24,28,0.95)",
  ROUTE_CASING: "rgba(22,26,30,0.92)",
  HALO_BUBBLE: "rgba(30,34,38,0.92)",
  BUBBLE_TEXT: "#e9e5da",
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
  GRATICULE_RGB = t.GRATICULE_RGB;
  BORDER_HUE = t.BORDER_HUE;
  // 派生量要重算：const 时代它们是加载时算好的快照，不重算就会停在旧色
  labelText = (a: number | string) => `rgba(${LABEL_HUE},${a})`;
  admin1Border = (a: number) => `rgba(${BORDER_HUE},${a})`;
  BORDER_ADMIN1 = admin1Border(t.BORDER_ADMIN1);
  BORDER_ADMIN1_BASE = t.BORDER_ADMIN1;
  BORDER_ADMIN2 = admin1Border(t.BORDER_ADMIN2);
  HALO = t.HALO;
  HALO_TEXT = t.HALO_TEXT;
  HALO_SOLID = t.HALO_SOLID;
  ROUTE_CASING = t.ROUTE_CASING;
  HALO_BUBBLE = t.HALO_BUBBLE;
  BUBBLE_TEXT = t.BUBBLE_TEXT;
}

/** 当前图面主题 */
export function paletteTheme(): PaletteTheme {
  return current;
}
