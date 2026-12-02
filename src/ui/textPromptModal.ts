/** 单行文本输入弹窗：Electron 里 window.prompt 不可靠（常直接返回 null），统一走这里。 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface TextPromptOpts {
  title: string;
  label?: string;
  value?: string;
  placeholder?: string;
  confirmText?: string;
  onSubmit: (value: string) => void;
}

export class TextPromptModal extends Modal {
  private input!: HTMLInputElement;

  constructor(app: App, private opts: TextPromptOpts) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-text-prompt");
    this.titleEl.setText(this.opts.title);
    const row = this.contentEl.createDiv({ cls: "fy-rsr" });
    if (this.opts.label) row.createSpan({ cls: "fy-rs-meta", text: this.opts.label });
    this.input = row.createEl("input", { type: "text" });
    this.input.value = this.opts.value ?? "";
    this.input.placeholder = this.opts.placeholder ?? "";
    this.input.style.flex = "1 1 auto";
    this.input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); this.submit(); }
    });
    const foot = this.contentEl.createDiv({ cls: "fy-rsr" });
    const sp = foot.createDiv();
    sp.style.flex = "1";
    const cancel = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = foot.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: this.opts.confirmText ?? "确定" });
    ok.onclick = () => this.submit();
    window.setTimeout(() => { this.input.focus(); this.input.select(); }, 0);
  }

  private submit() {
    const v = this.input.value.trim();
    this.close();
    this.opts.onSubmit(v);
  }

  onClose() {
    this.contentEl.empty();
  }
}
