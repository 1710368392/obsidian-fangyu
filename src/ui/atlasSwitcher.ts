import { App, Modal, setIcon } from "obsidian";
import type { AtlasEntry } from "../store/atlasStore";
import { styleFangyuModal } from "./modalStyle";

export class AtlasSwitcherModal extends Modal {
  constructor(
    app: App,
    private items: AtlasEntry[],
    private activeId: string,
    private counts: Record<string, { places: number; routes: number }>,
    private onSwitch: (id: string) => Promise<boolean>,
    private onNew: () => void,
    private onImport: () => void,
    private onEdit: (atlas: AtlasEntry) => void,
    private onDelete: (atlas: AtlasEntry) => Promise<boolean>
  ) {
    super(app);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText("图志");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-atlas-modal");
    contentEl.createDiv({
      cls: "fy-form-desc",
      text: "切换当前图志、新建空白图，或把素材包导入当前图志。新图志从空图层和图片底图开始，不会继承地球或其他图志。",
    });

    const list = contentEl.createDiv({ cls: "fy-atlas-list" });
    if (!this.items.length) {
      list.createDiv({ cls: "fy-atlas-empty", text: "还没有图志。可以在下面新建。" });
    }
    for (const atlas of this.items) {
      const row = list.createDiv({ cls: "fy-atlas-row" });
      row.toggleClass("is-active", atlas.id === this.activeId);
      const switchBtn = row.createEl("button", { cls: "fy-atlas-switch" });
      switchBtn.setAttr("aria-pressed", atlas.id === this.activeId ? "true" : "false");
      const main = switchBtn.createSpan({ cls: "fy-atlas-row-main" });
      main.createSpan({ cls: "fy-atlas-row-name", text: atlas.name });
      main.createSpan({
        cls: "fy-atlas-row-sub",
        text:
          atlas.source === "library"
            ? "系统内置 · 动态全库"
            : atlas.image
            ? `图片底图：${atlas.image.path.split("/").pop() ?? atlas.image.path}`
            : atlas.defaultFolder
            ? `新素材默认目录：${atlas.defaultFolder}`
            : "新素材默认目录：库根",
      });
      const count = this.counts[atlas.id] ?? {
        places: atlas.source === "library" ? 0 : atlas.placePaths.length,
        routes: atlas.source === "library" ? 0 : atlas.routePaths.length,
      };
      switchBtn.createSpan({
        cls: "fy-atlas-row-count",
        text: `${count.places} 点 · ${count.routes} 路线`,
      });
      switchBtn.onclick = () => {
        switchBtn.disabled = true;
        void this.onSwitch(atlas.id)
          .then((ok) => {
            if (ok) this.close();
            else switchBtn.disabled = false;
          })
          .catch(() => {
            switchBtn.disabled = false;
          });
      };

      if (atlas.source !== "library") {
        const actions = row.createDiv({ cls: "fy-atlas-actions" });
        const edit = actions.createEl("button", { cls: "fy-atlas-action" });
        setIcon(edit, "pencil");
        edit.title = "编辑图志";
        edit.setAttr("aria-label", `编辑${atlas.name}`);
        edit.onclick = () => {
          this.close();
          this.onEdit(atlas);
        };
        const del = actions.createEl("button", { cls: "fy-atlas-action is-danger" });
        setIcon(del, "trash-2");
        del.title = "删除图志";
        del.setAttr("aria-label", `删除${atlas.name}`);
        del.onclick = () => {
          del.disabled = true;
          void this.onDelete(atlas)
            .then((ok) => {
              if (ok) this.close();
              else del.disabled = false;
            })
            .catch(() => {
              del.disabled = false;
            });
        };
      }
    }

    const actions = contentEl.createDiv({ cls: "fy-modal-actions fy-atlas-new" });
    const importBtn = actions.createEl("button", { text: "导入素材包" });
    importBtn.onclick = () => {
      this.close();
      this.onImport();
    };
    actions.createEl("button", { text: "＋ 新建图志", cls: "mod-cta" }).onclick = () => {
      this.close();
      this.onNew();
    };
  }
}
