/** 图面色板（R0.2）。
 *
 *  八个颜色原先散在 mapView 的 draw()/drawGlobe 与 overlay/inset 里，改一次海色
 *  要动好几处、还容易漏。收拢到这一处，球与平面同时生效——R1 的海色分层、
 *  R4 的中国弱化都只改这个文件。
 *
 *  命名约定：PAPER=画布纸底，SEA=海，LAND=陆地填充，COAST_*=海岸线，
 *  BORDER_*=界线，labelText()=注记，RIM=球缘。
 *
 *  **图面配色**：classic（米色纸质）与 blueprint（技术图纸，屏幕与默认图版）。
 *  切配色走 applyPaletteTheme()。用 `let` 而不是 `const`：
 *  ES module 的 live binding 会让所有 `import { SEA }` 的读者看到新值，
 *  不必把十几个文件改成「调对象」。
 */

export type PaletteTheme = "classic" | "blueprint";

/** 画布纸底（球外那一圈） */
export let PAPER = "#eeece7";
/** 海：球盘与平面底同色。
 *  Alpine 风格使用纸灰 #EAEDE1，运行时叠加低对比随机晕染。 */
export let SEA = "#EAEDE1";
/** 陆地填充（暖象牙：与冷海拉开色温，不靠明度硬压） */
export let LAND = "#f9f6ee";
/** 外国海岸线 */
export let COAST_WORLD = "#c2b9aa";
/** 中国海岸线 / 聚焦地域轮廓（比外国海岸重一档） */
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

/** 经纬网墨色（RGB 字符串，浓度由渲染处乘）：平面与球面共用。 */
export let GRATICULE_RGB = "112,108,96";

/** 所有行政边界核心线统一粗细；海岸与衬边另算。 */
export const BORDER_CORE_WIDTH = 1.3;
export const BORDER_CORE_ALPHA = 0.62;

/** 等级只控制淡入淡出，不再让深一级的线色天生更淡。 */
export function borderLevelAlpha(level: number, peak: number, fade = 1): number {
  return BORDER_CORE_ALPHA * Math.max(0, Math.min(1, level / peak)) * Math.max(0, Math.min(1, fade));
}

/** 一级区/省界描边的色相（青绿 #3F7568）。浓度按场景取——
 *  常规 0.46，市级 0.24，县级/聚焦淡出用 0.18~0.3（就地取，少见档不占名字）。 */
let BORDER_HUE = "63,117,104";
export let admin1Border = (a: number): string => `rgba(${BORDER_HUE},${a})`;
/** 外国一级区 / 省界常规档 */
export let BORDER_ADMIN1 = admin1Border(0.46);
/** 一级区界的基准浓度（球面按球缘分档时用它乘 0–1 的档位，别再写死 0.55） */
export let BORDER_ADMIN1_BASE = 0.46;
/** 市级界常规档 */
export let BORDER_ADMIN2 = admin1Border(0.24);

/** 衬底：海岸/界线/注记下面那一层「压住底图」的描边。 */
export let HALO = "rgba(252,250,244,0.90)";
/** 注记描边衬底（比线衬底再实一点，字要压住任何底图） */
export let HALO_TEXT = "rgba(252,250,244,0.95)";
/** 实底衬：中国海岸这类要「完全断开海陆」的地方。 */
export let HALO_SOLID = "#fdfbf5";
/** 路线衬边（casing）：暖白边断开底图。 */
export let ROUTE_CASING = "rgba(252,250,244,0.75)";
/** 聚合气泡的盘底 */
export let HALO_BUBBLE = "rgba(252,250,244,0.92)";
/** 气泡盘底上的数字与组名 */
export let BUBBLE_TEXT = "#2c2c2a";

const CLASSIC = {
  PAPER: "#eeece7",
  SEA: "#EAEDE1",
  LAND: "#f9f6ee",
  COAST_WORLD: "#c2b9aa",
  COAST_CN: "#7f7666",
  LABEL_HUE: "116,108,92",
  RIM: "rgba(120,112,96,0.45)",
  GRID_FINE: "rgba(150,142,126,0.08)",
  GRID_COARSE: "rgba(150,142,126,0.15)",
  GRATICULE_RGB: "112,108,96",
  BORDER_HUE: "63,117,104",
  BORDER_ADMIN1: 0.46,
  BORDER_ADMIN2: 0.24,
  HALO: "rgba(252,250,244,0.90)",
  HALO_TEXT: "rgba(252,250,244,0.95)",
  HALO_SOLID: "#fdfbf5",
  ROUTE_CASING: "rgba(252,250,244,0.75)",
  HALO_BUBBLE: "rgba(252,250,244,0.92)",
  BUBBLE_TEXT: "#2c2c2a",
};

/** 蓝图：一个蓝的深浅即主次 —— 海淡青、陆暖白、注记蓝、网格蓝；
 *  行政边界独立使用青绿，避免与注记和海岸混成同一层。 */
const BLUEPRINT = {
  PAPER: "#F3F4EE",
  // 2026-12-01：海面冷灰绿压一档、陆地暖象牙提一档，海陆靠色温+明度分开；
  // 网格再淡一档，球缘微加一圈墨线，避免整张图糊成一片浅灰。
  SEA: "#E3E9E4",
  LAND: "#FBFAF4",
  COAST_WORLD: "rgba(27,63,160,0.30)",
  COAST_CN: "rgba(27,63,160,0.62)",
  LABEL_HUE: "27,63,160",
  RIM: "rgba(27,63,160,0.36)",
  GRID_FINE: "rgba(27,63,160,0.085)",
  GRID_COARSE: "rgba(27,63,160,0.15)",
  GRATICULE_RGB: "27,63,160",
  BORDER_HUE: "63,117,104",
  BORDER_ADMIN1: 0.20,
  BORDER_ADMIN2: 0.09,
  HALO: "rgba(250,250,243,0.90)",
  HALO_TEXT: "rgba(250,250,243,0.95)",
  HALO_SOLID: "#FAFAF3",
  ROUTE_CASING: "rgba(250,250,243,0.78)",
  HALO_BUBBLE: "rgba(250,250,243,0.95)",
  BUBBLE_TEXT: "#2c2c2a",
};

let current: PaletteTheme = "classic";

/** 切图面配色。屏幕固定使用 blueprint；classic 仅供旧图版序列兼容。 */
export function applyPaletteTheme(theme: PaletteTheme): void {
  current = theme;
  const t = theme === "blueprint" ? BLUEPRINT : CLASSIC;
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
