import { App, Modal, TFile } from "obsidian";
import { Extracted } from "../ai/extract";
import { styleFangyuModal } from "./modalStyle";

export interface BatchRow {
  file: TFile;
  candidates: Extracted[];
  chosen: number;
  checked: boolean;
}

export class BatchCoordModal extends Modal {
  constructor(
    app: App,
    private rows: BatchRow[],
    private onApply: (rows: BatchRow[]) => void
  ) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-batch");
    this.titleEl.setText("批量坐标化");

    const total = this.rows.length;
    const okCount = () => this.rows.filter((r) => r.checked).length;

    contentEl.createDiv({
      cls: "fy-batch-hint",
      text: `扫描到 ${total} 篇笔记含可识别地名。勾选后写入「坐标」字段，其余 frontmatter 不动。`,
    });

    const toolbar = contentEl.createDiv({ cls: "fy-batch-toolbar" });
    const btnAll = toolbar.createEl("button", { cls: "fy-btn", text: "全选" });
    const btnNone = toolbar.createEl("button", { cls: "fy-btn", text: "全不选" });
    const counter = toolbar.createSpan({ cls: "fy-batch-count" });

    const list = contentEl.createDiv({ cls: "fy-batch-list" });

    const refreshCount = () => {
      counter.setText(`已选 ${okCount()} / ${total}`);
      applyBtn.setText(`写入 ${okCount()} 条`);
      applyBtn.disabled = okCount() === 0;
    };

    for (const row of this.rows) {
      const item = list.createDiv({ cls: "fy-batch-row" });

      const cb = item.createEl("input", { type: "checkbox" });
      cb.checked = row.checked;
      cb.onchange = () => {
        row.checked = cb.checked;
        refreshCount();
      };

      const name = item.createDiv({ cls: "fy-batch-name" });
      name.createSpan({ text: row.file.basename });
      name.createSpan({ cls: "fy-batch-path", text: row.file.parent ? row.file.parent.path : "/" });

      const sel = item.createEl("select", { cls: "dropdown" });
      row.candidates.forEach((c, i) => {
        sel.createEl("option", {
          value: String(i),
          text: `${c.name} · ${c.lat.toFixed(3)}, ${c.lng.toFixed(3)}${c.inTitle ? " ·标题" : ""}`,
        });
      });
      sel.value = String(row.chosen);
      sel.onchange = () => {
        row.chosen = Number(sel.value);
        if (!row.checked) {
          row.checked = true;
          cb.checked = true;
          refreshCount();
        }
      };

      if (row.candidates.length > 1) {
        sel.title = "多个候选，可切换";
      }
    }

    btnAll.onclick = () => {
      this.rows.forEach((r) => (r.checked = true));
      list.querySelectorAll("input[type=checkbox]").forEach((el: any) => (el.checked = true));
      refreshCount();
    };
    btnNone.onclick = () => {
      this.rows.forEach((r) => (r.checked = false));
      list.querySelectorAll("input[type=checkbox]").forEach((el: any) => (el.checked = false));
      refreshCount();
    };

    const actions = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = actions.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const applyBtn = actions.createEl("button", { text: "写入 0 条", cls: "mod-cta" });
    applyBtn.onclick = () => {
      this.close();
      this.onApply(this.rows.filter((r) => r.checked));
    };

    refreshCount();

    const warn = contentEl.createDiv({ cls: "fy-batch-warn" });
    warn.setText("提示：地名库来自 Wikidata（约 3.6 万条），只做名称匹配，不理解上下文。同名地点可能选错，请扫一眼再确认。");
  }

  onClose() {
    this.contentEl.empty();
  }
}
