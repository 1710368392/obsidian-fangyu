import { App, Modal, Setting } from "obsidian";

export interface NewPlaceData {
  name: string;
  layer: string;
  exists: string;
  hierarchy: string;
}

export class NewPlaceModal extends Modal {
  private name = "";
  private layer: string;
  private exists = "";
  private hierarchy = "";

  constructor(
    app: App,
    private opts: {
      lat: number;
      lng: number;
      coordText?: string;
      layers: string[];
      defaultLayer: string;
      onSubmit: (d: NewPlaceData) => void;
    }
  ) {
    super(app);
    this.layer = opts.defaultLayer;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    this.titleEl.setText("新建地点");

    contentEl.createDiv({
      cls: "fy-modal-coord",
      text: this.opts.coordText || `${this.opts.lat.toFixed(5)}, ${this.opts.lng.toFixed(5)}`,
    });

    new Setting(contentEl).setName("名称").addText((t) =>
      t
        .setPlaceholder("例：秭归北沱隧道")
        .onChange((v) => {
          this.name = v.trim();
        })
        .inputEl.focus()
    );

    new Setting(contentEl).setName("图层").addDropdown((d) => {
      for (const l of this.opts.layers) d.addOption(l, l);
      if (!this.opts.layers.includes("未分类")) d.addOption("未分类", "未分类");
      d.setValue(this.layer).onChange((v) => {
        this.layer = v;
      });
    });

    new Setting(contentEl)
      .setName("层级")
      .setDesc("可选。用斜杠分层，决定聚合层级：中国/湖北/宜昌")
      .addText((t) =>
        t.setPlaceholder("中国/省/市").onChange((v) => {
          this.hierarchy = v.trim();
        })
      );

    new Setting(contentEl)
      .setName("存在")
      .setDesc("可选。区间写法：1406.. / 2019..2024 / 1937")
      .addText((t) =>
        t.setPlaceholder("至今").onChange((v) => {
          this.exists = v.trim();
        })
      );

    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { text: "创建", cls: "mod-cta" });
    ok.onclick = () => {
      if (!this.name) {
        this.name = "未命名地点";
      }
      this.opts.onSubmit({ name: this.name, layer: this.layer, exists: this.exists, hierarchy: this.hierarchy });
      this.close();
    };

    this.scope.register([], "Enter", () => {
      ok.click();
      return false;
    });
  }

  onClose() {
    this.contentEl.empty();
  }
}
