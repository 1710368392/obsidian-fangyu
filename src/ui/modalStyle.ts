import type { Modal } from "obsidian";

/**
 * 弹窗根节点的样式钩子。
 *
 * 为什么必须有：色板与字阶令牌只铺在 `.fangyu-view / .fy-dock-overlay / .fangyu-modal`
 * 三个作用域上，而 Obsidian 把弹窗挂在 `body` 下 —— 漏挂的弹窗里所有 `var(--fy-*)`
 * 会静默失效（属性变成 unset，颜色掉成继承值），且不会报错，只有肉眼能发现。
 *
 * 用法：在每个 Modal 子类的 `onOpen()` 第一行调用 `styleFangyuModal(this)`。
 * test/run46.ts 会扫源码，确保没有弹窗漏挂。
 */
export const FANGYU_MODAL_CLS = "fangyu-modal";

export function styleFangyuModal(modal: Modal): void {
  const el = modal.modalEl ?? modal.contentEl;
  if (el && !el.hasClass(FANGYU_MODAL_CLS)) el.addClass(FANGYU_MODAL_CLS);
}
