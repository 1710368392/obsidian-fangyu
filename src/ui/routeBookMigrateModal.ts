/** 「整理路线笔记到路线册」确认弹窗：先看清单，再写盘；可 Ctrl+Z 撤销。 */
import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import type FangyuPlugin from "../main";
import { getLegacyRouteCandidates, migrateLegacyRoutes } from "../index/routeBookMigrate";
import { styleFangyuModal } from "./modalStyle";

export class RouteBookMigrateModal extends Modal {
  private busy = false;

  constructor(app: App, private plugin: FangyuPlugin) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-pick");
    contentEl.createDiv({ cls: "fy-pick-title", text: "整理到路线册" });
    contentEl.createDiv({
      cls: "fy-muted",
      text: "把旧的一条路线一篇笔记合并进各自目录的「路线册」。旧笔记不删，正文不动，只记一个「路线已并入」标记；整理后可 Ctrl+Z 撤销。",
    });
    const candidates = getLegacyRouteCandidates(this.plugin);
    if (!candidates.length) {
      contentEl.createDiv({ cls: "fy-muted", text: "没有需要整理的旧路线。" });
      const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
      const close = btns.createEl("button", { cls: "fy-btn is-primary", text: "关闭" });
      close.onclick = () => this.close();
      return;
    }
    const byFolder = new Map<string, string[]>();
    for (const c of candidates) {
      if (!byFolder.has(c.folder)) byFolder.set(c.folder, []);
      byFolder.get(c.folder)!.push(c.name);
    }
    const list = contentEl.createDiv({ cls: "fy-migrate-list" });
    for (const [folder, names] of byFolder) {
      const row = list.createDiv({ cls: "fy-migrate-group" });
      row.createDiv({ cls: "fy-migrate-folder", text: `${folder || "（根目录）"} → 路线册` });
      row.createDiv({ cls: "fy-migrate-names", text: names.join("、") });
    }
    contentEl.createDiv({
      cls: "fy-muted",
      text: `共 ${candidates.length} 条旧路线，整理后统一出现在路线工作室里。`,
    });

    const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "开始整理" });
    ok.onclick = async () => {
      if (this.busy) return;
      this.busy = true;
      ok.disabled = true;
      cancel.disabled = true;
      ok.setText("整理中…");
      try {
        const result = await migrateLegacyRoutes(this.plugin);
        if (result.migrated) this.close();
      } catch (e) {
        console.error("[fangyu] route book migration failed", e);
        new Notice("整理失败：" + (e instanceof Error ? e.message : String(e)));
        this.busy = false;
        ok.disabled = false;
        cancel.disabled = false;
        ok.setText("重试");
      }
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}
