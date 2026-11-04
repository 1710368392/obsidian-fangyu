/** 保存视图书签的小弹窗：只收一个名字。 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface BookmarkNameOpts {
  defaultName: string;
  onSubmit: (name: string) => Promise<boolean> | boolean;
}

export class BookmarkNameModal extends Modal {
  private name: string;
  private busy = false;

  constructor(app: App, private opts: BookmarkNameOpts) {
    super(app);
    this.name = opts.defaultName;
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText("保存视图书签");
    this.contentEl.addClass("fy-bookmark-modal");
    const wrap = this.contentEl.createDiv({ cls: "fy-bm-form" });
    wrap.createDiv({ cls: "fy-bm-label", text: "书签名字" });
    const input = wrap.createEl("input", { type: "text", cls: "fy-bm-input" });
    input.value = this.name;
    input.spellcheck = false;
    const hint = wrap.createDiv({
      cls: "fy-bm-hint",
      text: "会记住：中心 / 缩放 / 年份或区间 / 聚焦 / 图层显隐。只存在插件设置里，不写笔记。",
    });
    void hint;
    const bar = wrap.createDiv({ cls: "fy-bm-bar" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { cls: "mod-cta", text: "保存" });
    const submit = async () => {
      if (this.busy) return;
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      this.busy = true;
      ok.disabled = true;
      const done = await this.opts.onSubmit(name);
      if (done) this.close();
      else { this.busy = false; ok.disabled = false; }
    };
    ok.onclick = () => void submit();
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") { ev.preventDefault(); void submit(); }
      else if (ev.key === "Escape") { ev.preventDefault(); this.close(); }
    });
    setTimeout(() => { input.focus(); input.select(); }, 0);
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export interface BookmarkManagerOpts {
  items: Array<{ id: string; name: string; sub: string }>;
  onApply: (id: string) => void;
  onDelete: (id: string) => Promise<Array<{ id: string; name: string; sub: string }>>;
}

/** 视图书签管理：跳转 / 删除。 */
export class BookmarkManagerModal extends Modal {
  private items: Array<{ id: string; name: string; sub: string }>;

  constructor(app: App, private opts: BookmarkManagerOpts) {
    super(app);
    this.items = opts.items.slice();
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText("视图书签");
    this.contentEl.addClass("fy-bookmark-manager");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const rows = this.items.length
      ? this.items
          .map(
            (b) => `<div class="fy-bm-row">
              <div class="main"><div class="nm">${escapeHTML(b.name)}</div><div class="sub">${escapeHTML(b.sub)}</div></div>
              <button class="fy-bm-go" data-go="${escapeHTML(b.id)}">跳转</button>
              <button class="fy-bm-del" data-del="${escapeHTML(b.id)}">删除</button>
            </div>`
          )
          .join("")
      : `<div class="fy-bm-empty">还没有书签。用命令「保存当前视图书签…」或状态栏 ⋯ 保存一个。</div>`;
    this.contentEl.innerHTML = `<div class="fy-bm-list">${rows}</div>
      <div class="fy-bm-note">只存在插件设置里，不写笔记。</div>`;
    this.contentEl.querySelectorAll<HTMLElement>("[data-go]").forEach((el) => {
      el.onclick = () => {
        const id = el.dataset.go;
        if (!id) return;
        this.close();
        this.opts.onApply(id);
      };
    });
    this.contentEl.querySelectorAll<HTMLElement>("[data-del]").forEach((el) => {
      el.onclick = async () => {
        const id = el.dataset.del;
        if (!id) return;
        this.items = await this.opts.onDelete(id);
        this.render();
      };
    });
  }
}

const escapeHTML = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
