import io

# ============ newPlaceModal.ts：正文区 + 引用笔记 ============
p = 'src/ui/newPlaceModal.ts'
s = io.open(p, encoding='utf-8').read()

old = 'import { App, Modal } from "obsidian";'
new = 'import { App, FuzzySuggestModal, Modal, TFile } from "obsidian";'
assert s.count(old) == 1
s = s.replace(old, new)

old = """  /** 现场新建的图层名（调用方负责落盘建层） */
  newLayerName?: string;
}"""
new = """  /** 现场新建的图层名（调用方负责落盘建层） */
  newLayerName?: string;
  /** 正文（创建时写在 frontmatter 之后）；空 = 只有 frontmatter */
  content?: string;
}"""
assert s.count(old) == 1, 'data content'
s = s.replace(old, new)

old = """  private newLayerName?: string;
  /** 图标候选（内置 + 自定义），可随新建增长 */"""
new = """  private newLayerName?: string;
  /** 正文（多行输入 + 引用笔记的 [[链接]] 直接落在里面） */
  private content = "";
  /** 图标候选（内置 + 自定义），可随新建增长 */"""
assert s.count(old) == 1, 'field content'
s = s.replace(old, new)

# 正文 + 引用笔记两行：插在 预览 行之前
old = """    // ---------- 预览 ----------
    const pvRow = this.formRow("预览", "在地图上悬浮一张小卡片，显示这篇笔记的标题与开头");"""
new = """    // ---------- 正文 + 引用笔记 ----------
    const contentRow = this.formRow("正文", "可留空。写这篇地点的描述、出处；「[[链接]]」会挂到库里的其他笔记");
    const ta = contentRow.ctrl.createEl("textarea", {
      cls: "fy-form-content",
      attr: { placeholder: "例：北沱隧道 2021 年通车，是连接两个景区的捷径……\\n[[ related-note ]]" },
    });
    ta.value = this.content;
    ta.oninput = () => {
      this.content = ta.value;
    };
    // 正文里回车要换行，不能触发弹窗的「创建」
    ta.addEventListener("keydown", (ev) => ev.stopPropagation());

    const refRow = this.formRow("引用笔记", "从库里选已有笔记挂进正文（可多次选择，以 [[链接]] 落在正文里）");
    const refBar = refRow.ctrl.createDiv({ cls: "fy-form-seg" });
    const pickBtn = refBar.createEl("button", { cls: "fy-form-chip", text: "从库中选择…" });
    pickBtn.onclick = () => {
      new NotePickModal(this.app, (f) => {
        const link = `[[${f.basename}]]`;
        ta.value = ta.value ? `${ta.value.replace(/\\s+$/, "")}\\n${link}` : link;
        this.content = ta.value;
        ta.focus();
      }).open();
    };
    refBar.createSpan({ cls: "fy-form-desc", text: "选中的笔记以 [[链接]] 追加到正文末尾，可自由改写" });

    // ---------- 预览 ----------
    const pvRow = this.formRow("预览", "在地图上悬浮一张小卡片，显示这篇笔记的标题与开头");"""
assert s.count(old) == 1, 'content rows'
s = s.replace(old, new)

old = """        previewTier: this.previewTier,
        newLayerName: this.newLayerName,
      });
      this.close();"""
new = """        previewTier: this.previewTier,
        newLayerName: this.newLayerName,
        content: this.content,
      });
      this.close();"""
assert s.count(old) == 1, 'submit content'
s = s.replace(old, new)

# 文件尾：NotePickModal（库里笔记的模糊选择器）
old = """  onClose() {
    this.contentEl.empty();
  }
}"""
new = """  onClose() {
    this.contentEl.empty();
  }
}

/** 库里笔记的模糊选择器：新建地点时引用已有笔记用 */
class NotePickModal extends FuzzySuggestModal<TFile> {
  constructor(app: App, private onPickFile: (f: TFile) => void) {
    super(app);
    this.setPlaceholder("选择要引用的笔记…");
  }
  getItems(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }
  getItemText(f: TFile): string {
    const dir = f.parent?.path ?? "";
    return `${f.basename}${dir ? `（${dir}）` : ""}`;
  }
  onChooseItem(f: TFile): void {
    this.onPickFile(f);
  }
}"""
assert s.count(old) == 1, 'notepick modal'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('modal ok')

# ============ mapView.ts：createPlace 写正文 ============
p = 'src/map/mapView.ts'
s = io.open(p, encoding='utf-8').read()
old = """    lines.push("---", "", "");
    await this.app.vault.create(path, lines.join("\\n"));"""
new = """    lines.push("---");
    // 正文（弹窗里写的描述 + [[引用]]）：有则写进 frontmatter 之后
    const body = (d.content ?? "").replace(/\\s+$/, "");
    if (body) lines.push("", body);
    await this.app.vault.create(path, lines.join("\\n"));"""
assert s.count(old) == 1, 'createPlace body'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('mapView ok')
