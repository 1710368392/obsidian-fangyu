import { App, Modal, TFile, setIcon } from "obsidian";
import { NewPlaceData, NewPlaceModal } from "./newPlaceModal";
import { styleFangyuModal } from "./modalStyle";
import { loadNoteSourceData } from "./noteSourceData";
import {
  NoteFileLike,
  SourceFolderNode,
  SourceNode,
  SOURCE_TREE_INDENT_PX,
  buildNoteTree,
  flattenTree,
  matchingNotes,
  resolveRecentPaths,
} from "./sourceTree";
import type { NewPlaceRecentMode, NewPlaceRecentRecord } from "../settings";

/** 已有笔记的现状：能不能看见、是不是已经是点、现有图层 */
export interface ExistingNoteInfo {
  title: string;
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
  recentMode(): NewPlaceRecentMode;
  recentRecords(): NewPlaceRecentRecord[];
  /** null = 不限；数组 = 只允许这些文件／文件夹范围内的已有笔记 */
  scopePaths(): string[] | null;
  touchRecentNote?(path: string): void;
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
  /** 只把现有那一个点的坐标移到新位置；图层/层级/年代/图标等字段一个字不动 */
  migratePlace(file: TFile, lat: number, lng: number): Promise<boolean>;
}

/** 第一步：选来源。全库文件树 + 置顶最近文件，或直接起个新名字。 */
class NewPlaceSourceModal extends Modal {
  private files: NoteFileLike[] = [];
  private tree: SourceFolderNode | null = null;
  private fileByPath = new Map<string, NoteFileLike>();
  private recent: NoteFileLike[] = [];
  private expanded = new Set<string>();
  private recentOpen = true;
  private query = "";
  private loading = true;
  private firstVisible: HTMLButtonElement | null = null;
  private list!: HTMLDivElement;

  constructor(
    app: App,
    private opts: {
      onPickNote: (f: TFile) => void;
      onCreate: (name: string) => void;
      recentMode: NewPlaceRecentMode;
      recentRecords: NewPlaceRecentRecord[];
      scopePaths: string[] | null;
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
      text: "从当前图志允许导入的笔记里挑一篇，或新建一篇。下一步才在地图上点位置；确认前不会写盘。",
    });

    const searchRow = this.formRow("已有笔记", "搜索标题或路径；清空后按文件树浏览");
    const input = searchRow.ctrl.createEl("input", {
      cls: "fy-form-name fy-nps-search",
      attr: { type: "text", placeholder: "搜索全库笔记…" },
    });
    this.list = contentEl.createDiv({ cls: "fy-nps-list fy-nps-tree" });
    input.oninput = () => {
      this.query = input.value;
      this.render(false);
    };
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") this.firstVisible?.click();
    });

    const newRow = this.formRow("新建笔记", "新建一篇普通内容笔记：插件只写标点字段，正文留空由你自己写");
    const nameIn = newRow.ctrl.createEl("input", {
      cls: "fy-form-name",
      attr: { type: "text", placeholder: "输入新标点名称" },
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
    setTimeout(() => input.focus(), 0);
    void this.load();
  }

  private async load() {
    const data = await loadNoteSourceData(this.app);
    this.files = data.files;
    this.tree = buildNoteTree(data.files, data.order);
    this.fileByPath = new Map(data.files.map((f) => [f.path, f]));
    const paths = resolveRecentPaths(
      this.opts.recentMode,
      data.files,
      this.opts.recentRecords,
      data.recentPluginPaths,
      data.lastOpenPaths
    );
    this.recent = paths.map((p) => this.fileByPath.get(p)).filter((f): f is NoteFileLike => !!f);
    this.loading = false;
    this.render();
  }

  private render(preserveScroll = true) {
    if (!this.list) return;
    const scrollTop = preserveScroll ? this.list.scrollTop : 0;
    try {
      this.renderContent();
    } finally {
      this.list.scrollTop = scrollTop;
    }
  }

  private renderContent() {
    this.list.empty();
    this.firstVisible = null;
    if (this.loading) {
      this.list.createDiv({ cls: "fy-nps-empty", text: "正在读取文件树…" });
      return;
    }

    const q = this.query.trim();
    const recent = q ? this.recent.filter((f) => f.path.toLocaleLowerCase().includes(q.toLocaleLowerCase())) : this.recent;
    this.renderRecentFolder(recent);

    if (q) {
      const order = new Map(flattenTree(this.tree!).map((n, i) => [n.path, i]));
      const matches = matchingNotes(this.files, q)
        .sort((a, b) => (order.get(a.path) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.path) ?? Number.MAX_SAFE_INTEGER));
      this.list.createDiv({ cls: "fy-nps-section", text: `搜索结果 · ${matches.length}` });
      if (matches.length) {
        for (const file of matches) this.renderFile(file, 0, true);
      } else {
        this.list.createDiv({ cls: "fy-nps-empty", text: "没有匹配的笔记" });
      }
      return;
    }

    if (this.tree) this.renderNodes(this.tree.children, 0);
  }

  private renderRecentFolder(recent: NoteFileLike[]) {
    const row = this.folderRow("最近文件", 0, recent.length, "history", this.recentOpen, () => {
      this.recentOpen = !this.recentOpen;
      this.render();
    });
    row.addClass("fy-nps-recent");
    if (!this.recentOpen) return;
    if (recent.length) {
      for (const file of recent) this.renderFile(file, 1, true);
    } else {
      const empty = this.list.createDiv({ cls: "fy-nps-empty", text: this.query.trim() ? "最近文件里没有匹配项" : "暂无最近文件" });
      empty.style.paddingLeft = `${8 + SOURCE_TREE_INDENT_PX}px`;
    }
  }

  private folderRow(
    name: string,
    depth: number,
    count: number | string,
    iconName: string,
    open: boolean,
    toggle: () => void
  ): HTMLButtonElement {
    const row = this.list.createEl("button", { cls: "fy-nps-folder" });
    row.style.paddingLeft = `${8 + depth * SOURCE_TREE_INDENT_PX}px`;
    row.createSpan({ cls: "fy-nps-chevron", text: open ? "▾" : "▸" });
    const icon = row.createSpan({ cls: "fy-nps-icon" });
    setIcon(icon, iconName);
    row.createSpan({ cls: "fy-nps-folder-name", text: name });
    row.createSpan({ cls: "fy-nps-count", text: String(count) });
    row.onclick = toggle;
    return row;
  }

  private renderNodes(nodes: SourceNode[], depth: number) {
    for (const node of nodes) {
      if (node.kind === "file") {
        this.renderFile(node.file, depth, false);
        continue;
      }
      const open = this.expanded.has(node.path);
      const allowed = this.allowedCount(node);
      const row = this.folderRow(
        node.name,
        depth,
        allowed === this.countFiles(node) ? allowed : `${allowed}/${this.countFiles(node)}`,
        "folder",
        open,
        () => {
          if (this.expanded.has(node.path)) this.expanded.delete(node.path);
          else this.expanded.add(node.path);
          this.render();
        }
      );
      if (!allowed) {
        row.addClass("is-out-of-scope");
        row.setAttr("aria-disabled", "true");
        row.title = "该内容未被图志引入范围";
        row.onclick = () => undefined;
      }
      if (open) this.renderNodes(node.children, depth + 1);
    }
  }

  private countFiles(folder: SourceFolderNode): number {
    let n = 0;
    for (const child of folder.children) n += child.kind === "file" ? 1 : this.countFiles(child);
    return n;
  }

  private allowed(path: string): boolean {
    const scopes = this.opts.scopePaths;
    if (!scopes) return true;
    return scopes.some((scope) => path === scope || path.startsWith(scope + "/"));
  }

  private allowedCount(folder: SourceFolderNode): number {
    let n = 0;
    for (const child of folder.children) {
      if (child.kind === "file") n += this.allowed(child.path) ? 1 : 0;
      else n += this.allowedCount(child);
    }
    return n;
  }

  private renderFile(file: NoteFileLike, depth: number, showPath: boolean) {
    const row = this.list.createEl("button", { cls: "fy-nps-item fy-nps-file" });
    const ok = this.allowed(file.path);
    if (!ok) {
      row.addClass("is-out-of-scope");
      row.setAttr("aria-disabled", "true");
    }
    row.style.paddingLeft = `${8 + depth * SOURCE_TREE_INDENT_PX}px`;
    row.createSpan({ cls: "fy-nps-chevron" });
    const icon = row.createSpan({ cls: "fy-nps-icon" });
    setIcon(icon, "file-text");
    row.createSpan({ cls: "fy-nps-name", text: file.basename });
    if (showPath) {
      const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")) : "";
      if (dir) row.createSpan({ cls: "fy-nps-dir", text: dir });
    }
    row.title = ok ? file.path : `该内容未被图志引入范围：${file.path}`;
    row.onclick = () => {
      if (!ok) return;
      const f = this.app.vault.getAbstractFileByPath(file.path);
      if (!(f instanceof TFile)) return;
      this.picked = true;
      this.close();
      this.opts.onPickNote(f);
    };
    if (ok && !this.firstVisible) this.firstVisible = row;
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

/** 通用确认弹窗：次要按钮可以是「取消」，也可以是第二个操作（迁移）；
 *  右上角 × / Esc 的关闭永远走 onCancel，不会误触发操作。 */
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
      /** 给了就在次要按钮位置取代「取消」；真正的取消仍走右上角 × 与 Esc */
      altLabel?: string;
      onAlt?: () => void;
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
    // 有 alt 时这个按钮是第二个「操作」，不是取消；取消交给右上角 × / Esc。
    const secondary = bar.createEl("button", { text: this.opts.altLabel || this.opts.cancelLabel || "取消" });
    secondary.onclick = () => {
      this.proceeded = true;
      this.close();
      if (this.opts.onAlt) this.opts.onAlt();
      else this.opts.onCancel?.();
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
    host.touchRecentNote?.(file.path);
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
          ? "它已有顶层坐标。覆盖会重写这一个坐标，不会新增点；「迁移到这里」只移动坐标，其它字段不动。"
          : "它已经通过「地点/多处」挂了点。继续会再加一个顶层点（坐标 + 图层），原有点不变；「迁移到这里」只移动原有点坐标。",
        okLabel: info.hasTopCoord ? "覆盖坐标" : "仍要再添加一个点",
        // 次要按钮取代取消：取消仍由右上角 × / Esc 完成
        altLabel: "迁移到这里",
        onAlt: () => {
          const apply = (lng: number, lat: number) => void host.migratePlace(file, lat, lng);
          if (seed) apply(seed.lng, seed.lat);
          else host.pickMapPoint(`点选「${info.title}」的新位置（Esc 取消）`, apply);
        },
        onOk: pick,
        onCancel: () => host.clearPending(),
      }).open();
    };

    afterChoice();
  };

  new NewPlaceSourceModal(host.app, {
    onPickNote: existingPath,
    onCreate: newPath,
    recentMode: host.recentMode(),
    recentRecords: host.recentRecords(),
    scopePaths: host.scopePaths(),
    onCancel: () => host.clearPending(),
  }).open();
}
