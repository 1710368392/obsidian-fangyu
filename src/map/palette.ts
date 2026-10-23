/** 图面色板（R0.2）。
 *
 *  八个颜色原先散在 mapView 的 draw()/drawGlobe 与 overlay/inset 里，改一次海色
 *  要动好几处、还容易漏。收拢到这一处，球与平面同时生效——R1 的海色分层、
 *  R4 的中国弱化都只改这个文件。
 *
 *  命名约定：PAPER=画布纸底，SEA=海，LAND=陆地填充，COAST_*=海岸线，
 *  BORDER_*=界线，LABEL_TEXT=注记，RIM=球缘。
 */

/** 画布纸底（球外那一圈） */
export const PAPER = "#eeece7";
/** 海：球盘与平面底同色。
 *  #d6e3ee（R1.1 海色分层）：陆/海对比 1.07 → 1.21，球与纸面也分得开（1.11）。
 *  嫌重可退 #dde8f2（陆/海 1.15）——一个数的事，见 10-体检清单 §7 待拍板① */
export const SEA = "#d6e3ee";
/** 陆地填充 */
export const LAND = "#f8f6f0";
/** 外国海岸线 */
export const COAST_WORLD = "#c9c2b4";
/** 中国海岸线 / 国界（比外国重一档，见 10-体检清单 A3） */
export const COAST_CN = "#8d8474";
/** 注记文字色相（122,114,98） */
const LABEL_HUE = "122,114,98";
/** 注记文字（省名等，常规浓度） */
export const LABEL_TEXT = `rgba(${LABEL_HUE},0.8)`;
/** 注记文字·动态浓度（分层淡入时按 alpha 走） */
export const labelText = (a: number | string): string => `rgba(${LABEL_HUE},${a})`;
/** 球缘那一圈灰线 */
export const RIM = "rgba(141,132,116,0.55)";

/** 一级区/省界描边的色相（150,142,126）。浓度按场景取——
 *  常规 0.55，市级 0.28，县级/聚焦淡出用 0.22~0.3（就地取，少见档不占名字）。 */
const BORDER_HUE = "150,142,126";
export const admin1Border = (a: number): string => `rgba(${BORDER_HUE},${a})`;
/** 外国一级区 / 省界常规档 */
export const BORDER_ADMIN1 = admin1Border(0.55);
/** 市级界常规档 */
export const BORDER_ADMIN2 = admin1Border(0.28);
