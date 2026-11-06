/** 界面色板唯一来源。
 *
 *  三处消费者都从这里取色：
 *  - 图层面板 / 图面图层色（map/mapView.ts）
 *  - 属性页的颜色按钮（ui/propsPanel.ts）
 *  - 状态栏样式条（ui/styleBar.ts）
 *
 *  只放「界面展示用」的色板常量；纸/海/陆等图面主题色仍在 map/palette.ts。
 *  颜色值一律保持原样，要改配色只改这一个文件。
 */

/** 八色主色板：图层默认色、属性页图层/笔刷颜色按钮。 */
export const LAYER_PALETTE: readonly string[] = [
  "#378ADD",
  "#BA7517",
  "#1D9E75",
  "#D4537E",
  "#7F77DD",
  "#D85A30",
  "#0F6E56",
  "#993C1D",
];

/** 蓝图模式：图层只用八档蓝阶（图纸不靠彩色区分图层）。 */
export const LAYER_PALETTE_BLUEPRINT: readonly string[] = [
  "#1B3FA0",
  "#2E56B8",
  "#4169C8",
  "#557CD2",
  "#6B8FDA",
  "#83A2E2",
  "#9BB7E9",
  "#B4CBF0",
];

/** 深色模式：图层用哑色纸面墨色，红色只留给路线/演出。 */
export const LAYER_PALETTE_DARK: readonly string[] = [
  "#c2a26d",
  "#86a9a2",
  "#a996bd",
  "#8db1c8",
  "#d07a64",
  "#a7adb4",
  "#b9a279",
  "#7e9bb3",
];

/** 标点样式八色：样式条给标点用的完整色板。 */
export const PLACE_PALETTE: readonly string[] = [
  "#c25b4e",
  "#5b7fb4",
  "#6a9a5f",
  "#b08b3e",
  "#8d6ac2",
  "#4a8a8a",
  "#a06a8a",
  "#8a6a4a",
];

/** 样式条高频六色：标点批量、单点、路线、线段的快捷色，取标点八色的前六。 */
export const QUICK_COLORS: readonly string[] = PLACE_PALETTE.slice(0, 6);
