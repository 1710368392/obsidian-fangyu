import { App, Modal, Setting } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface FocusOption {
  value: string;
  label: string;
}

export interface FocusPickerHost {
  focus(): { country: string; admin1: string };
  countries(): FocusOption[];
  admin1Options(country: string): FocusOption[];
  admin1Ready(country: string): boolean;
  ensureAdmin1(country: string): Promise<void>;
  apply(focus: { country: string; admin1: string }): void;
}

/** 聚焦选择器：原来在「图面」面板里，2026-10-28 面板删掉后由状态栏「聚焦」章打开。
 *  国家 / 一级行政区两级，改动即时生效，关窗即完成。 */
export class FocusModal extends Modal {
  private country = "";
  private admin1 = "";
  private loadingAdmin1 = false;
  private admin1Failed = false;

  constructor(app: App, private host: FocusPickerHost) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    const f = this.host.focus();
    this.country = f.country;
    this.admin1 = f.admin1;
    this.render();
  }

  onClose() {
    this.contentEl.empty();
  }

  private render() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-focus-modal");
    this.titleEl.setText("聚焦");
    contentEl.createDiv({
      cls: "fy-muted",
      text: "聚焦后底图只画选中地域（数据笔记不受影响）",
    });

    new Setting(contentEl)
      .setName("国家")
      .addDropdown((d) => {
        d.addOption("", "全世界（不聚焦）");
        for (const c of this.host.countries()) d.addOption(c.value, c.label);
        d.setValue(this.country);
        d.onChange(async (v) => {
          this.country = v;
          this.admin1 = "";
          this.loadingAdmin1 = false;
          this.admin1Failed = false;
          this.host.apply({ country: v, admin1: "" });
          if (v && v !== "中国") await this.host.ensureAdmin1(v);
          this.render();
        });
      });

    if (this.country) {
      const ready = this.host.admin1Ready(this.country);
      new Setting(contentEl)
        .setName("一级行政区")
        .addDropdown((d) => {
          d.addOption("", "全部");
          for (const o of this.host.admin1Options(this.country)) d.addOption(o.value, o.label);
          d.setValue(this.admin1);
          d.onChange((v) => {
            this.admin1 = v;
            this.host.apply({ country: this.country, admin1: v });
          });
        });
      if (!ready) {
        if (this.admin1Failed) {
          contentEl.createDiv({ cls: "fy-muted", text: "一级行政区数据载入失败，重开本窗可再试。" });
        } else {
          contentEl.createDiv({ cls: "fy-muted", text: "正在载入一级行政区…" });
          if (!this.loadingAdmin1) {
            this.loadingAdmin1 = true;
            void this.host
              .ensureAdmin1(this.country)
              .then(() => {
                this.loadingAdmin1 = false;
                if (this.country && this.containerEl.isConnected) this.render();
              })
              .catch(() => {
                this.loadingAdmin1 = false;
                this.admin1Failed = true;
                if (this.country && this.containerEl.isConnected) this.render();
              });
          }
        }
      }
    }

    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText("完成")
        .setCta()
        .onClick(() => this.close())
    );
  }
}
