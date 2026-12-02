/** 通用二次确认弹窗：删除骨架这类会丢数据的动作走这里，别用 window.confirm。 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface ConfirmModalOpts {
  title: string;
  body: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  onConfirm: () => void;
}

export class ConfirmModal extends Modal {
  constructor(app: App, private opts: ConfirmModalOpts) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-confirm-modal");
    this.titleEl.setText(this.opts.title);
    this.contentEl.createEl("p", { text: this.opts.body });
    const foot = this.contentEl.createDiv({ cls: "fy-rsr" });
    const spacer = foot.createDiv();
    spacer.style.flex = "1";
    const cancel = foot.createEl("button", {
      cls: "fy-btn fy-btn-mini",
      text: this.opts.cancelText ?? "取消",
    });
    cancel.onclick = () => this.close();
    const ok = foot.createEl("button", {
      cls: "fy-btn fy-btn-mini" + (this.opts.danger ? " mod-warning" : " is-primary"),
      text: this.opts.confirmText ?? "确定",
    });
    ok.onclick = () => {
      this.close();
      this.opts.onConfirm();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}
