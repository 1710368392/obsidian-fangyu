import { App, Modal, TFile } from "obsidian";
import { NewPlaceData, NewPlaceModal } from "./newPlaceModal";
import { styleFangyuModal } from "./modalStyle";

/** 已有笔记的现状：能不能看见、是不是已经是点、现有图层 */
export interface ExistingNoteInfo {
  title: string;
  /** 路径在当前图志范围内（范围外注入也不会出现在图上） */
  scoped: boolean;
  /** 当前已收录的点数（顶层坐标 + 地点/多处 列表项） */
  placeCount: number;
  /** 是否已有顶层坐标：true = 覆盖；false = 列表点，再添会多一个点 */
  hasTopCoord: boolean;
  /** 笔记现有的图层值（`图层:` / `分组:`），空 = 未分类 */
  layer: string;
}

export interface NewPlaceFlowHost {
  app: App;
  layerNames(): string[];
  defaultLayer(): string;
  hierarchyLevels(): [string[], string[], string[]];
  iconOpts(): {
    iconChoices: Array<{ id: string; name: string }>;
    onCreateIcon?: () => Promise<{ id: string; name: string } | null>;
  };
  noteInfo(file: TFile): ExistingNoteInfo;
  /** 进入地图点选：选中的那一刻只记候选，不落盘（由地图负责画候选点） */
  pickMapPoint(hint: string, onPoint: (lng: number, lat: number) => void): void;
  clearPending(): void;
  createPlace(lat: number, lng: number, d: NewPlaceData): Promise<string>;
  /** 往已有笔记注入字段 + 补成员 + 重建 + 选中；replace = 覆盖现有顶层坐标 */
  injectPlace(file: TFile, lat: number, lng: number, d: NewPlaceData, replace: boolean): Promise<boolean>;
}

/** 第一步：选来源。模糊搜索全库 markdown，或直接起个新名字。 */
class NewPlaceSourceModal extends Modal {
  constructor(
    app: App,
    private opts: {
      onPickNote: (f: TFile) => void;
      onCreate: (name: string) => void;
      /** Esc / 取消：把（右键带进来的）候选点清掉，保证取消零残留 */
      onCancel?: () => void;
    }
  ) {
    super(app);
  }

  onClose() {
    this.contentEl.empty();
    if (!this.picked) this.opts.onCancel?.();
  }

  private picked = false;

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-newplace-source");
    this.titleEl.setText("新建标点 · 选择来源");
    contentEl.createDiv({
      cls: "fy-form-desc",
      text: "从已有笔记里挑一篇，或新建一篇。下一步才在地图上点位置；选中的位置在确认前不会写盘。",
    });

    // ---------- 已有笔记：模糊搜索 ----------
    const searchRow = this.formRow("已有笔记", "输入标题或路径片段；点一行即选中");
    const input = searchRow.ctrl.createEl("input", {
      cls: "fy-form-name fy-nps-search",
      attr: { type: "text", placeholder: "搜索全库笔记…" },
    });
    const list = contentEl.createDiv({ cls: "fy-nps-list" });
    const files = this.app.vault
      .getMarkdownFiles()
      .sort((a, b) => a.basename.localeCompare(b.basename, "zh"));
    const render = (q: string) => {
      list.empty();
      const needle = q.trim().toLowerCase();
      const hits = (needle
        ? files.filter((f) => f.path.toLowerCase().includes(needle))
        : files
      ).slice(0, 40);
      if (!hits.length) {
        list.createDiv({ cls: "fy-nps-empty", text: "没有匹配的笔记" });
        return;
      }
      for (const f of hits) {
        const row = list.createEl("button", { cls: "fy-nps-item", attr: { type: "button" } });
        row.createSpan({ cls: "fy-nps-name", text: f.basename });
        const dir = f.parent?.path && f.parent.path !== "/" ? f.parent.path : "";
        if (dir) row.createSpan({ cls: "fy-nps-dir", text: dir });
        row.onclick = () => {
          this.picked = true;
          this.close();
          this.opts.onPickNote(f);
        };
      }
    };
    input.oninput = () => render(input.value);
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") {
        const first = list.querySelector<HTMLElement>(".fy-nps-item");
        first?.click();
      }
    });
    render("");
    setTimeout(() => input.focus(), 0);

    // ---------- 新建一篇 ----------
    const newRow = this.formRow("新建笔记", "新建一篇普通内容笔记：插件只写标点字段，正文留空由你自己写");
    const nameIn = newRow.ctrl.createEl("input", {
      cls: "fy-form-name",
      attr: { type: "text", placeholder: "例：秭归北沱隧道" },
    });
    const go = newRow.ctrl.createEl("button", { cls: "fy-form-chip", text: "新建" });
    const submit = () => {
      const name = nameIn.value.trim();
      if (!name) {
        nameIn.focus();
        return;
      }
      this.picked = true;
      this.close();
      this.opts.onCreate(name);
    };
    go.onclick = submit;
    nameIn.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") submit();
    });

    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
  }

  /** 与 NewPlaceModal 同款的两列行（左标签右控件） */
  private formRow(label: string, hint = "") {
    const row = this.contentEl.createDiv({ cls: "fy-form-row" });
    const lab = row.createDiv({ cls: "fy-form-label" });
    lab.setText(label);
    if (hint) lab.title = hint;
    const ctrl = row.createDiv({ cls: "fy-form-ctrl" });
    return { row, ctrl };
  }
}

/** 通用二选一：范围警告、已是点时的覆盖/取消，都用它 */
class ChoiceModal extends Modal {
  constructor(
    app: App,
    private opts: {
      title: string;
      body: string;
      okLabel: string;
      cancelLabel?: string;
      onCancel?: () => void;
      onOk: () => void;
    }
  ) {
    super(app);
  }

  private proceeded = false;

  /** Esc 关闭也要走取消：候选点不能留在图上 */
  onClose() {
    this.contentEl.empty();
    if (!this.proceeded) this.opts.onCancel?.();
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-newplace-choice");
    this.titleEl.setText(this.opts.title);
    contentEl.createDiv({ cls: "fy-form-desc", text: this.opts.body });
    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: this.opts.cancelLabel || "取消" });
    cancel.onclick = () => {
      this.proceeded = true;
      this.close();
      this.opts.onCancel?.();
    };
    const ok = bar.createEl("button", { text: this.opts.okLabel, cls: "mod-cta" });
    ok.onclick = () => {
      this.proceeded = true;
      this.close();
      this.opts.onOk();
    };
  }
}

export function startNewPlaceFlow(
  host: NewPlaceFlowHost,
  opts: { defaultLayer?: string; seed?: { lng: number; lat: number } } = {}
) {
  const baseLayer = (opts.defaultLayer || host.defaultLayer() || "").trim() || "未分类";
  const seed = opts.seed;

  /** 第二步 + 第三步（新建）：点位置 → 表单确认 → 一次建好 */
  const newPath = (name: string) => {
    const confirm = (lng: number, lat: number) => {
      new NewPlaceModal(host.app, {
        lat, lng,
        layers: host.layerNames(),
        defaultLayer: baseLayer,
        initialName: name,
        hierarchyLevels: host.hierarchyLevels(),
        ...host.iconOpts(),
        onCancel: () => host.clearPending(),
        // createPlace 内部负责成员表 / 索引 / 选中，并在成功时清掉候选
        onSubmit: (d) => void host.createPlace(lat, lng, d),
      }).open();
    };
    if (seed) confirm(seed.lng, seed.lat);
    else host.pickMapPoint("点选新标点的位置（Esc 取消）", confirm);
  };

  /** 第二步 + 第三步（已有笔记）：注入缺字段 → 确认 → 写盘 */
  const existingPath = (file: TFile) => {
    const info = host.noteInfo(file);
    const confirm = (lng: number, lat: number) => {
      new NewPlaceModal(host.app, {
        lat, lng,
        layers: [...new Set([info.layer, ...host.layerNames()].filter(Boolean))],
        defaultLayer: info.layer || baseLayer,
        lockedName: info.title,
        submitLabel: "写入这篇笔记",
        title: "确认：把笔记变成地图上的点",
        hierarchyLevels: host.hierarchyLevels(),
        ...host.iconOpts(),
        onCancel: () => host.clearPending(),
        onSubmit: (d) => void host.injectPlace(file, lat, lng, d, info.hasTopCoord),
      }).open();
    };
    const pick = () => {
      if (seed) {
        confirm(seed.lng, seed.lat);
        return;
      }
      host.pickMapPoint(`点选「${info.title}」的位置（Esc 取消）`, confirm);
    };

    /** 已是点：必须显式选择，不默认覆盖、也不默认加点 */
    const afterChoice = () => {
      if (info.placeCount <= 0) {
        pick();
        return;
      }
      new ChoiceModal(host.app, {
        title: "这篇笔记已经是一个点",
        body: info.hasTopCoord
          ? "它已有顶层坐标。继续会覆盖那一个坐标，不会新增点。"
          : "它已经通过「地点/多处」挂了点。继续会在笔记里再加一个顶层点（坐标 + 图层），原有点保持不变。",
        okLabel: info.hasTopCoord ? "覆盖坐标" : "仍要再添加一个点",
        onOk: pick,
        onCancel: () => host.clearPending(),
      }).open();
    };

    /** 范围警告：让用户自己决定继续还是取消 */
    if (!info.scoped) {
      new ChoiceModal(host.app, {
        title: "这篇笔记在当前图志范围外",
        body: "它的路径不在当前图志的扫描范围内，注入坐标后也不会出现在这张地图上。仍然继续？",
        okLabel: "仍然继续",
        cancelLabel: "取消",
        onOk: afterChoice,
        onCancel: () => host.clearPending(),
      }).open();
    } else {
      afterChoice();
    }
  };

  new NewPlaceSourceModal(host.app, {
    onPickNote: existingPath,
    onCreate: newPath,
    onCancel: () => host.clearPending(),
  }).open();
}
