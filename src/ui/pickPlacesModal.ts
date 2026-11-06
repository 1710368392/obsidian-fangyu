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
import { styleFangyuModal } from "./modalStyle";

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
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-pick");
    contentEl.createEl("div", { cls: "fy-pick-title", text: `引入标点到「${this.opts.layerName}」` });

    this.countEl = contentEl.createEl("div", { cls: "fy-pick-count" });
    this.listEl = contentEl.createDiv({ cls: "fy-pick-list" });

    // 去重：一篇笔记多个地点只显示一行
    const byPath = new Map<string, Place>();
    for (const p of this.opts.places) if (!byPath.has(p.path)) byPath.set(p.path, p);
    for (const path of this.opts.already) this.sel.add(path);

    let pos = 0;
    const render = () => {
      const q = sf.value().trim().toLowerCase();
      const entries = [...byPath.entries()]
        .filter(([path, p]) => !q || (p.label || p.title).toLowerCase().includes(q) || p.title.toLowerCase().includes(q) || path.toLowerCase().includes(q))
        .sort((a, b) => (a[1].label || a[1].title).localeCompare(b[1].label || b[1].title, "zh"));
      const el = this.listEl!;
      el.empty();
      if (!entries.length) {
        el.createDiv({ cls: "fy-pick-empty", text: "没有匹配的标点" });
      }
      for (const [path, p] of entries.slice(0, 200)) {
        const row = el.createDiv({ cls: "fy-pick-row" });
        const cb = row.createEl("input", { type: "checkbox" });
        cb.checked = this.sel.has(path);
        row.createSpan({ cls: "fy-pick-name", text: p.label || p.title });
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
      sf.report(Math.min(entries.length, 200), byPath.size);
      ensureRailsIn(contentEl);
    };
    // 搜索框与图层面板同款（刻度尺 + 命中跳转）。
    // 注意：Esc 在这里做不到「先清空再关」——Obsidian 的 Modal 在 document 捕获阶段
    // 就吃掉 Escape 直接关窗（改动前也是这个行为），组件的 onEscape 分支实际到不了。
    const sf = makeSearchField(contentEl, {
      placeholder: "搜索标题 / 路径…",
      cls: "fy-pick-search",
      onChange: () => {
        pos = 0;
        render();
      },
      onStep: (dir) => {
        const rows = Array.from(this.listEl!.querySelectorAll<HTMLElement>(".fy-pick-row"));
        const i = stepHits(rows, dir, pos, (el) => {
          this.listEl!.querySelectorAll(".is-hitpos").forEach((n) => n.removeClass("is-hitpos"));
          el.addClass("is-hitpos");
          el.scrollIntoView({ block: "nearest" });
        });
        if (i >= 0) {
          pos = i;
          sf.setPos(i, rows.length);
        }
      },
      onEscape: () => this.close(),   // 兜底：正常走不到（见上面的注释）
    });
    // 组件是追加到 contentEl 的，挪到标题下面、计数上面
    contentEl.insertBefore(sf.el, this.countEl);
    render();

    const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "引入" });
    ok.onclick = () => {
      this.opts.onConfirm([...this.sel]);
      this.close();
    };
    setTimeout(() => sf.focus(), 50);
  }

  private updateCount() {
    if (this.countEl) this.countEl.setText(`已选 ${this.sel.size} 篇`);
  }

  onClose() {
    this.contentEl.empty();
  }
}
