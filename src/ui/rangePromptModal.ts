/** 批量改区间：起止年一次填，应用到所选素材条。 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";
import { parseYearText } from "./transport";
import { formatYearShort } from "../core/geo/year";

export interface RangePromptOpts {
  start: number | null;
  end: number | null;
  count: number;
  onSubmit: (start: number, end: number) => void;
}

export class RangePromptModal extends Modal {
  private a!: HTMLInputElement;
  private b!: HTMLInputElement;
  private err!: HTMLElement;

  constructor(app: App, private opts: RangePromptOpts) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-range-prompt");
    this.titleEl.setText(`批量改区间（${this.opts.count} 条）`);
    const row = this.contentEl.createDiv({ cls: "fy-rsr" });
    row.createSpan({ cls: "fy-rs-meta", text: "起" });
    this.a = row.createEl("input", { type: "text" });
    this.a.value = this.opts.start == null ? "" : formatYearShort(this.opts.start);
    row.createSpan({ cls: "fy-rs-meta", text: "止" });
    this.b = row.createEl("input", { type: "text" });
    this.b.value = this.opts.end == null ? "" : formatYearShort(this.opts.end);
    this.err = this.contentEl.createDiv({ cls: "fy-rs-hint" });
    this.contentEl.createDiv({ cls: "fy-rs-hint", text: "年份支持 184 / 200.5 / 前208；空着表示该端不设。" });

    const foot = this.contentEl.createDiv({ cls: "fy-rsr" });
    const sp = foot.createDiv();
    sp.style.flex = "1";
    const cancel = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = foot.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "应用" });
    ok.onclick = () => this.submit();
    for (const inp of [this.a, this.b]) {
      inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); this.submit(); } });
    }
  }

  private submit() {
    const a = parseYearText(this.a.value);
    const b = parseYearText(this.b.value);
    if (a == null || b == null || a === undefined || b === undefined) {
      this.err.setText("年份认不出来：写 184 / 200.5 / 前208");
      return;
    }
    if (a >= b) {
      this.err.setText("起始年要早于结束年");
      return;
    }
    this.close();
    this.opts.onSubmit(a, b);
  }

  onClose() {
    this.contentEl.empty();
  }
}
