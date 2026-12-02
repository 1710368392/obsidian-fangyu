import { App, Modal, SuggestModal, TFile, setIcon } from "obsidian";
import type { AtlasEntry } from "../store/atlasStore";
import { loadNoteSourceData } from "./noteSourceData";
import { buildNoteTree, flattenTree, type NoteFileLike, type SourceFolderNode, type SourceNode } from "./sourceTree";
import { styleFangyuModal } from "./modalStyle";

export interface AtlasEditorResult {
  name: string;
  imagePath: string;
  scopePaths?: string[];
  defaultFolder: string;
}

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif"]);

class ImageSuggestModal extends SuggestModal<string> {
  constructor(app: App, private onPick: (path: string) => void) {
    super(app);
    this.setPlaceholder("选择图片底图");
  }

  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
  }

  getItems(): string[] {
    return this.app.vault.getFiles()
      .filter((f) => IMAGE_EXT.has(f.extension.toLowerCase()))
      .map((f) => f.path)
      .sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
  }

  getSuggestions(query: string): string[] {
    const q = query.trim().toLowerCase();
    const items = this.getItems();
    if (!q) return items;
    return items.filter((path) => path.toLowerCase().includes(q));
  }

  getItemText(path: string): string {
    return path;
  }

  renderSuggestion(path: string, el: HTMLElement): void {
    el.createDiv({ text: path.split("/").pop() ?? path });
    el.createEl("small", { text: path });
  }

  onChooseSuggestion(path: string): void {
    this.onPick(path);
  }
}

class FolderSuggestModal extends SuggestModal<string> {
  constructor(app: App, files: NoteFileLike[], private onPick: (path: string) => void) {
    super(app);
    this.folders = this.collect(files);
    this.setPlaceholder("选择新建素材默认目录");
  }

  private folders: string[] = [];

  private collect(files: NoteFileLike[]): string[] {
    const set = new Set<string>([""]);
    for (const f of files) {
      const parts = f.path.split("/");
      parts.pop();
      let p = "";
      for (const part of parts) {
        p = p ? `${p}/${part}` : part;
        set.add(p);
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b, "zh", { numeric: true }));
  }

  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
  }

  getSuggestions(query: string): string[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.folders;
    return this.folders.filter((p) => p.toLowerCase().includes(q));
  }

  getItemText(path: string): string {
    return path || "库根";
  }

  renderSuggestion(path: string, el: HTMLElement): void {
    el.createDiv({ text: path || "库根" });
  }

  onChooseSuggestion(path: string): void {
    this.onPick(path);
  }
}

class AtlasScopeModal extends Modal {
  private tree: SourceFolderNode | null = null;
  private files: NoteFileLike[] = [];
  private selected: Set<string>;
  private expanded = new Set<string>();
  private list!: HTMLDivElement;
  private query = "";

  constructor(app: App, initial: string[], private onDone: (paths: string[]) => void) {
    super(app);
    this.selected = new Set(initial);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText("选择素材范围");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-atlas-scope");
    contentEl.createDiv({
      cls: "fy-form-desc",
      text: "范围只决定哪些已有笔记允许被导入；不会自动把目录里的笔记变成素材。留空表示暂不导入已有笔记。",
    });
    const search = contentEl.createEl("input", { type: "text", attr: { placeholder: "搜索文件或路径…" } });
    search.addEventListener("input", () => {
      this.query = search.value;
      this.render();
    });
    const actions = contentEl.createDiv({ cls: "fy-modal-actions" });
    actions.createEl("button", { text: "清空" }).onclick = () => {
      this.selected.clear();
      this.render();
    };
    actions.createEl("button", { text: "完成", cls: "mod-cta" }).onclick = () => {
      this.onDone([...this.selected].sort());
      this.close();
    };
    this.list = contentEl.createDiv({ cls: "fy-atlas-scope-list" });
    void this.load();
  }

  private async load(): Promise<void> {
    const data = await loadNoteSourceData(this.app);
    this.files = data.files;
    this.tree = buildNoteTree(data.files, data.order);
    this.render();
  }

  private allowed(path: string): boolean {
    if (this.selected.has(path)) return true;
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (this.selected.has(parts.slice(0, i).join("/"))) return true;
    }
    return false;
  }

  private folderFiles(folder: SourceFolderNode): NoteFileLike[] {
    return flattenTree(folder).map((node) => node.file);
  }

  private hasSelectedAncestor(path: string): boolean {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      if (this.selected.has(parts.slice(0, i).join("/"))) return true;
    }
    return false;
  }

  private folderState(folder: SourceFolderNode): "on" | "off" | "partial" {
    if (this.selected.has(folder.path)) return "on";
    const files = this.folderFiles(folder);
    if (!files.length) return "off";
    const n = files.filter((f) => this.allowed(f.path)).length;
    return n === 0 ? "off" : n === files.length ? "on" : "partial";
  }

  private toggleFolder(folder: SourceFolderNode): void {
    const state = this.folderState(folder);
    if (state === "on") {
      this.selected.delete(folder.path);
      for (const f of this.folderFiles(folder)) this.selected.delete(f.path);
    } else {
      this.selected.add(folder.path);
      for (const f of this.folderFiles(folder)) this.selected.delete(f.path);
    }
    this.render();
  }

  private toggleFile(path: string): void {
    if (this.selected.has(path)) this.selected.delete(path);
    else this.selected.add(path);
    this.render();
  }

  private render(): void {
    if (!this.list) return;
    this.list.empty();
    if (!this.tree) {
      this.list.createDiv({ text: "正在读取文件树…" });
      return;
    }
    const q = this.query.trim().toLowerCase();
    if (q) {
      const matches = this.files.filter((f) => f.path.toLowerCase().includes(q));
      for (const f of matches) this.renderFile(f, 0);
      if (!matches.length) this.list.createDiv({ text: "没有匹配的笔记" });
      return;
    }
    this.renderNodes(this.tree.children, 0);
  }

  private renderNodes(nodes: SourceNode[], depth: number): void {
    for (const node of nodes) {
      if (node.kind === "file") {
        this.renderFile(node.file, depth);
        continue;
      }
      const open = this.expanded.has(node.path);
      const row = this.list.createDiv({ cls: "fy-atlas-scope-row" });
      row.style.paddingLeft = `${8 + depth * 14}px`;
      const cb = row.createEl("input", { type: "checkbox" });
      const state = this.folderState(node);
      cb.checked = state === "on";
      cb.indeterminate = state === "partial";
      cb.disabled = this.hasSelectedAncestor(node.path);
      cb.onchange = () => this.toggleFolder(node);
      const name = row.createEl("button", { cls: "fy-atlas-scope-name" });
      name.setText(`${open ? "▾" : "▸"} ${node.name}`);
      name.onclick = () => {
        if (this.expanded.has(node.path)) this.expanded.delete(node.path);
        else this.expanded.add(node.path);
        this.render();
      };
      if (open) this.renderNodes(node.children, depth + 1);
    }
  }

  private renderFile(file: NoteFileLike, depth: number): void {
    const row = this.list.createDiv({ cls: "fy-atlas-scope-row" });
    row.style.paddingLeft = `${8 + depth * 14}px`;
    const cb = row.createEl("input", { type: "checkbox" });
    cb.checked = this.allowed(file.path);
    cb.disabled = this.allowed(file.path) && [...this.selected].some((p) => p !== file.path && file.path.startsWith(p + "/"));
    cb.onchange = () => this.toggleFile(file.path);
    row.createSpan({ text: file.basename });
    row.title = file.path;
  }
}

export class AtlasEditorModal extends Modal {
  private errorEl!: HTMLElement;
  private submitBtn!: HTMLButtonElement;
  private files: NoteFileLike[] = [];

  constructor(
    app: App,
    private atlas: AtlasEntry | null,
    private onSubmit: (result: AtlasEditorResult) => Promise<boolean>
  ) {
    super(app);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText(this.atlas ? "编辑图志" : "新建图志");
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-atlas-editor");
    contentEl.createDiv({
      cls: "fy-form-desc",
      text: this.atlas
        ? "修改图志信息；范围只控制允许导入哪些已有笔记。"
        : "新建一张真正的空白画布：必须命名并选择图片底图，不会继承地球或其他图志。",
    });

    const nameWrap = contentEl.createDiv({ cls: "fy-atlas-field" });
    nameWrap.createEl("label", { text: "图志名（必填）" });
    const nameInput = nameWrap.createEl("input", { type: "text", attr: { placeholder: "例如：战国" } });
    nameInput.disabled = false;
    nameInput.readOnly = false;
    nameInput.value = this.atlas?.name ?? "";

    const imageWrap = contentEl.createDiv({ cls: "fy-atlas-field" });
    imageWrap.createEl("label", { text: "图片底图（必填）" });
    const imageRow = imageWrap.createDiv({ cls: "fy-atlas-pick-row" });
    const imageText = imageRow.createSpan({ cls: "fy-atlas-pick-value", text: this.atlas?.image?.path ?? "尚未选择图片" });
    const imageBtn = imageRow.createEl("button", { text: "选择图片" });
    let imagePath = this.atlas?.image?.path ?? "";
    imageBtn.onclick = () => {
      new ImageSuggestModal(this.app, (path) => {
        imagePath = path;
        imageText.setText(path);
      }).open();
    };

    const scopeWrap = contentEl.createDiv({ cls: "fy-atlas-field" });
    scopeWrap.createEl("label", { text: "素材范围（可多选）" });
    const scopeRow = scopeWrap.createDiv({ cls: "fy-atlas-pick-row" });
    let scopePaths: string[] | undefined = this.atlas ? this.atlas.scopePaths : [];
    const scopeText = scopeRow.createSpan({ cls: "fy-atlas-pick-value", text: this.scopeSummary(scopePaths) });
    const scopeBtn = scopeRow.createEl("button", { text: "选择范围" });
    scopeBtn.onclick = () => {
      new AtlasScopeModal(this.app, scopePaths ?? [], (paths) => {
        scopePaths = paths;
        scopeText.setText(this.scopeSummary(paths));
      }).open();
    };

    const folderWrap = contentEl.createDiv({ cls: "fy-atlas-field" });
    folderWrap.createEl("label", { text: "新建素材默认目录（可选）" });
    const folderRow = folderWrap.createDiv({ cls: "fy-atlas-pick-row" });
    const folderInput = folderRow.createEl("input", { type: "text", attr: { placeholder: "留空 = 库根" } });
    folderInput.disabled = false;
    folderInput.readOnly = false;
    folderInput.value = this.atlas?.defaultFolder ?? "";
    folderRow.createEl("button", { text: "选择目录" }).onclick = () => {
      new FolderSuggestModal(this.app, this.files, (path) => {
        folderInput.value = path;
      }).open();
    };
    folderWrap.createDiv({
      cls: "fy-form-desc",
      text: "只决定以后新建地点／路线写到哪，可以超出素材范围；不会自动导入目录里已有的笔记。",
    });

    this.errorEl = contentEl.createDiv({ cls: "fy-atlas-error" });
    const actions = contentEl.createDiv({ cls: "fy-modal-actions" });
    actions.createEl("button", { text: "取消" }).onclick = () => this.close();
    this.submitBtn = actions.createEl("button", { text: this.atlas ? "保存" : "新建图志", cls: "mod-cta" });
    this.submitBtn.onclick = () => void this.submit(nameInput, imagePath, scopePaths, folderInput);
    nameInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") void this.submit(nameInput, imagePath, scopePaths, folderInput);
    });
    void loadNoteSourceData(this.app).then((data) => {
      this.files = data.files;
    });
    window.setTimeout(() => nameInput.focus(), 0);
  }

  private scopeSummary(paths: string[] | undefined): string {
    if (paths === undefined) return "不限（旧数据）";
    return paths.length ? `已选择 ${paths.length} 个文件／文件夹` : "未选择；暂不导入已有笔记";
  }

  private async submit(
    nameInput: HTMLInputElement,
    imagePath: string,
    scopePaths: string[] | undefined,
    folderInput: HTMLInputElement
  ): Promise<void> {
    if (this.submitBtn.disabled) return;
    const name = nameInput.value.trim();
    if (!name) {
      this.errorEl.setText("图志名不能为空。");
      nameInput.focus();
      return;
    }
    if (!imagePath) {
      this.errorEl.setText("请选择一张图片底图。");
      return;
    }
    this.submitBtn.disabled = true;
    this.submitBtn.setText("正在保存…");
    this.errorEl.setText("");
    try {
      const ok = await this.onSubmit({ name, imagePath, scopePaths, defaultFolder: folderInput.value });
      if (ok) this.close();
      else {
        this.submitBtn.disabled = false;
        this.submitBtn.setText(this.atlas ? "保存" : "新建图志");
        this.errorEl.setText("保存失败：检查同名图志、图片是否可读，或「方舆/图志.yaml」是否可写。");
      }
    } catch {
      this.submitBtn.disabled = false;
      this.submitBtn.setText(this.atlas ? "保存" : "新建图志");
      this.errorEl.setText("保存失败，请稍后重试。");
    }
  }
}
