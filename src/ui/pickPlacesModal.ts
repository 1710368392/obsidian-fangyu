/** 引入标点弹窗：把已有笔记地点加入图层的显式成员表。
 *
 *  自制轻量 Modal（Obsidian Modal 会挡地图，这里只挡面板自身）：
 *  搜索框 + 勾选列表（按标题/标签过滤当前索引的全部地点，每篇笔记一行），
 *  确认后回调选中的 path 列表。
 */
import { App, Modal } from "obsidian";
import type { Place } from "../index/placeIndex";
import { makeSearchField, stepHits } from "./searchField";
import { ensureRailsIn } from "./scrollRail";

export class PickPlacesModal extends Modal {
  private sel = new Set<string>();
  private listEl: HTMLElement | null = null;
  private countEl: HTMLElement | null = null;

  constructor(
    app: App,
    private opts: {
      layerName: string;
      places: Place[];
      /** 已在成员表里的（预勾选） */
      already: Set<string>;
      onConfirm: (paths: string[]) => void;
    }
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-pick");
    contentEl.createEl("div", { cls: "fy-pick-title", text: `引入标点到「${this.opts.layerName}」` });

    const input = contentEl.createEl("input", { cls: "fy-pick-input", attr: { placeholder: "搜索标题 / 路径…" } });
    this.countEl = contentEl.createEl("div", { cls: "fy-pick-count" });
    this.listEl = contentEl.createDiv({ cls: "fy-pick-list" });

    // 去重：一篇笔记多个地点只显示一行
    const byPath = new Map<string, Place>();
    for (const p of this.opts.places) if (!byPath.has(p.path)) byPath.set(p.path, p);
    for (const path of this.opts.already) this.sel.add(path);

    const render = () => {
      const q = input.value.trim().toLowerCase();
      const entries = [...byPath.entries()]
        .filter(([path, p]) => !q || p.title.toLowerCase().includes(q) || path.toLowerCase().includes(q))
        .sort((a, b) => a[1].title.localeCompare(b[1].title, "zh"));
      const el = this.listEl!;
      el.empty();
      if (!entries.length) {
        el.createDiv({ cls: "fy-pick-empty", text: "没有匹配的标点" });
      }
      for (const [path, p] of entries.slice(0, 200)) {
        const row = el.createDiv({ cls: "fy-pick-row" });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = this.sel.has(path);
        row.createSpan({ cls: "fy-pick-name", text: p.title });
        row.createSpan({ cls: "fy-pick-path", text: path });
        const toggle = (on: boolean) => {
          if (on) this.sel.add(path);
          else this.sel.delete(path);
          this.updateCount();
        };
        cb.onchange = () => toggle(cb.checked);
        row.onclick = () => {
          cb.checked = !cb.checked;
          toggle(cb.checked);
        };
      }
      this.updateCount();
    };
    input.oninput = () => render();
    render();

    const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "引入" });
    ok.onclick = () => {
      this.opts.onConfirm([...this.sel]);
      this.close();
    };
    setTimeout(() => input.focus(), 50);
  }

  private updateCount() {
    if (this.countEl) this.countEl.setText(`已选 ${this.sel.size} 篇`);
  }

  onClose() {
    this.contentEl.empty();
  }
}
