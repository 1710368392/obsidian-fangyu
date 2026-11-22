import { App, Modal, Setting } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface HistoryColorFeature {
  id: string;
  name: string;
  color: string;
}

export interface HistoryColorHost {
  title: string;
  features: HistoryColorFeature[];
  /** color = null 表示恢复默认 */
  onChange(id: string, color: string | null): void;
  onClear(): void;
}

/** 当前帧政权配色：每一项写 `historyColors["packId:featureId"]`，不改数据包。 */
export class HistoryColorModal extends Modal {
  constructor(app: App, private host: HistoryColorHost) {
    super(app);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText(this.host.title);
    this.contentEl.addClass("fy-history-colors");
    this.contentEl.createEl("p", {
      text: "只改本机显示，不改数据包；「恢复」清掉这一项的自定义色。",
      cls: "setting-item-description",
    });
    for (const f of this.host.features) {
      const row = new Setting(this.contentEl).setName(f.name);
      const input = row.controlEl.createEl("input", { type: "color" });
      input.value = f.color;
      input.addClass("fy-history-color-input");
      input.onchange = () => this.host.onChange(f.id, input.value);
      row.addButton((b) =>
        b.setButtonText("恢复").onClick(() => {
          this.host.onChange(f.id, null);
          input.value = f.color;
        })
      );
    }
    new Setting(this.contentEl).addButton((b) =>
      b.setButtonText("清除本包全部自定义色").setWarning().onClick(() => {
        this.host.onClear();
        this.close();
      })
    );
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
