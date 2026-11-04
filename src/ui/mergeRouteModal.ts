/** 合并路线的目标选择弹窗：只列同一本路线册里的其它路线。 */
import { Modal } from "obsidian";
import type { App } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface MergeCandidate {
  id: string;
  name: string;
  stops: number;
}

export class MergeRouteModal extends Modal {
  constructor(
    app: App,
    private sourceName: string,
    private candidates: MergeCandidate[],
    private onPick: (id: string) => void
  ) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-pick");
    contentEl.createDiv({ cls: "fy-pick-title", text: `把另一条线接到「${this.sourceName}」后面` });
    contentEl.createDiv({
      cls: "fy-muted",
      text: "首尾是同一个站就并成一站；不是就中间接一段。合并后那条线从路线册里删掉，可 Ctrl+Z 撤销。",
    });
    const list = contentEl.createDiv({ cls: "fy-merge-list" });
    for (const c of this.candidates) {
      const row = list.createEl("button", { cls: "fy-merge-row" });
      row.createSpan({ cls: "fy-merge-n", text: c.name });
      row.createSpan({ cls: "fy-merge-k", text: `${c.stops} 站` });
      row.onclick = () => {
        this.close();
        this.onPick(c.id);
      };
    }
    const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
  }

  onClose() {
    this.contentEl.empty();
  }
}
