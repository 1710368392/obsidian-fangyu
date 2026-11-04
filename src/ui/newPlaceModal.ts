import { App, FuzzySuggestModal, Modal, TFile } from "obsidian";
import { iconDef } from "../map/icons";
import { buildEmbedLink } from "./embedLink";
import { styleFangyuModal } from "./modalStyle";

export interface NewPlaceData {
  name: string;
  layer: string;
  /** 所属地：国/省/市 三段拼成 `中国/湖北/宜昌`，空段丢弃 */
  hierarchy: string;
  /** 时间跨度：由两个框拼成 `1406..` / `..2024` / `1406..2024`，两个都空 = 一直存在 */
  exists: string;
  /** 图标键（内置名或自定义 id），空 = 按图层推导 */
  icon: string;
  /** 预览："" 关 / "hover" 悬停 / "always" 选中后常显 */
  preview: "" | "hover" | "always";
  /** 预览从哪一级缩放开始显示 */
  previewTier: "国" | "省" | "市";
  /** 现场新建的图层名（调用方负责落盘建层） */
  newLayerName?: string;
  /** 正文（创建时写在 frontmatter 之后）；空 = 只有 frontmatter */
  content?: string;
}

const PREVIEW_MODES: Array<[NewPlaceData["preview"], string, string]> = [
  ["", "关", "不显示预览"],
  ["hover", "悬停", "鼠标移到标记上显示，移开消失"],
  ["always", "常显", "选中这个标点后一直显示，点空白处收起"],
];

export class NewPlaceModal extends Modal {
  private name = "";
  private layer: string;
  private hier = ["", "", ""];
  private from = "";
  private to = "";
  private icon = "";
  private preview: NewPlaceData["preview"] = "";
  private previewTier: NewPlaceData["previewTier"] = "省";
  private newLayerName?: string;
  /** 正文（多行输入 + 引用笔记的 [[链接]] 直接落在里面） */
  private content = "";
  /** 图标候选（内置 + 自定义），可随新建增长 */
  private iconChoices: Array<{ id: string; name: string }>;

  constructor(
    app: App,
    private opts: {
      lat: number;
      lng: number;
      coordText?: string;
      layers: string[];
      defaultLayer: string;
      /** 库里已有的所属地分段（国/省/市），做 datalist 候选 */
      hierarchyLevels?: [string[], string[], string[]];
      /** 图标候选（内置在前、自定义在后） */
      iconChoices?: Array<{ id: string; name: string }>;
      /** 新建图标；返回新图标的键与显示名，取消返回 null */
      onCreateIcon?: () => Promise<{ id: string; name: string } | null>;
      onSubmit: (d: NewPlaceData) => void;
    }
  ) {
    super(app);
    this.layer = opts.defaultLayer;
    this.iconChoices = [...(opts.iconChoices ?? [])];
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-newplace");
    this.titleEl.setText("新建地点");

    contentEl.createDiv({
      cls: "fy-modal-coord",
      text: this.opts.coordText || `${this.opts.lat.toFixed(5)}, ${this.opts.lng.toFixed(5)}`,
    });

    // ---------- 名称（左对齐，和其他行一致）----------
    const nameRow = this.formRow("名称");
    const nameIn = nameRow.ctrl.createEl("input", { cls: "fy-form-name", attr: { type: "text", placeholder: "例：秭归北沱隧道" } });
    nameIn.oninput = () => {
      this.name = nameIn.value.trim();
    };
    setTimeout(() => nameIn.focus(), 0);

    // ---------- 图层：自定义选择器，顶部常驻「新建图层」 ----------
    const layerRow = this.formRow("分组", "点顶部「新建分组」当场建：名字会全选，直接打字；点到别处就用当前内容定下来");
    const lsel = layerRow.ctrl.createDiv({ cls: "fy-lsel" });
    const lbtn = lsel.createEl("button", { cls: "fy-lsel-btn", attr: { type: "button" } });
    const cur = lbtn.createSpan({ cls: "fy-lsel-cur", text: this.layer });
    lbtn.createSpan({ cls: "fy-lsel-caret", text: "▾" });
    const pop = lsel.createDiv({ cls: "fy-lsel-pop is-hidden" });
    const newItem = pop.createEl("button", { cls: "fy-lsel-new", attr: { type: "button" } });
    newItem.createSpan({ cls: "fy-lsel-plus", text: "＋" });
    newItem.createSpan({ text: "新建分组" });
    const list = pop.createDiv({ cls: "fy-lsel-list" });

    const closePop = () => pop.addClass("is-hidden");
    const rebuildList = () => {
      list.empty();
      for (const l of this.opts.layers) {
        const it = list.createEl("button", { cls: "fy-lsel-item" + (l === this.layer ? " is-on" : ""), text: l });
        it.onclick = (ev) => {
          ev.stopPropagation();
          this.layer = l;
          this.newLayerName = undefined;
          cur.setText(l);
          closePop();
          rebuildList();
        };
      }
      // 没在图层面板里出现、但是文档里用过的图层值
      if (!this.opts.layers.includes("未分类")) {
        const it = list.createEl("button", { cls: "fy-lsel-item", text: "未分类" });
        it.onclick = (ev) => {
          ev.stopPropagation();
          this.layer = "未分类";
          this.newLayerName = undefined;
          cur.setText("未分类");
          closePop();
        };
      }
    };
    rebuildList();

    /** 行内新建：全选待输入；Enter 或失焦就定下来（定下来之后这里不能再改）*/
    let editing = false;
    const beginNew = () => {
      closePop();
      if (editing) return;
      editing = true;
      lbtn.addClass("is-hidden");
      const input = lsel.createEl("input", { cls: "fy-lsel-input", attr: { type: "text", placeholder: "新分组名" } });
      requestAnimationFrame(() => {
        input.focus();
        input.select();
      });
      let done = false;
      const finish = (apply: boolean) => {
        if (done) return;
        done = true;
        editing = false;
        const v = input.value.trim();
        input.remove();
        lbtn.removeClass("is-hidden");
        if (!apply) return;
        const nm = v || "新建分组";
        const existed = this.opts.layers.includes(nm);
        if (!existed) this.opts.layers.push(nm);
        this.layer = nm;
        // 撞到已有层就只是选中它，不再建
        this.newLayerName = existed ? undefined : nm;
        cur.setText(nm);
        rebuildList();
      };
      input.addEventListener("keydown", (ev) => {
        ev.stopPropagation();
        if (ev.key === "Enter") finish(true);
        else if (ev.key === "Escape") finish(false);
      });
      // 点别处 = 按当前内容定下来（用户要求：不给反复修改的机会，后续去图层面板改）
      input.addEventListener("blur", () => finish(true));
    };
    newItem.onclick = (ev) => {
      ev.stopPropagation();
      beginNew();
    };
    lbtn.onclick = (ev) => {
      ev.stopPropagation();
      pop.toggleClass("is-hidden", !pop.hasClass("is-hidden"));
    };
    contentEl.addEventListener("mousedown", (ev) => {
      if (!lsel.contains(ev.target as Node)) closePop();
    });

    // ---------- 所属地：三级 ----------
    const hierRow = this.formRow(
      "所属地",
      "决定缩放时怎么聚合：国 → 省 → 市。某一级不填，这一层就不参与聚合，它会一直是独立点"
    );
    const levels = this.opts.hierarchyLevels ?? [[], [], []];
    const ph = ["国家（中国）", "省 / 州（湖北）", "市 / 区（宜昌）"];
    for (let i = 0; i < 3; i++) {
      const wrap = hierRow.ctrl.createDiv({ cls: "fy-form-hier" });
      const input = wrap.createEl("input", { attr: { type: "text", placeholder: ph[i] } });
      const listId = `fy-hier-${i}-${Math.random().toString(36).slice(2, 7)}`;
      input.setAttribute("list", listId);
      const dl = wrap.createEl("datalist");
      dl.id = listId;
      for (const v of levels[i]) dl.createEl("option", { value: v });
      input.oninput = () => {
        this.hier[i] = input.value.trim();
      };
    }

    // ---------- 时间跨度：两框 ----------
    const timeRow = this.formRow("时间跨度", "留空 = 一直存在；只填起始 = 从这年起一直存在；年可以写 1937 或 1937-08");
    const fromIn = timeRow.ctrl.createEl("input", { cls: "fy-form-year", attr: { type: "text", placeholder: "起（可空）" } });
    timeRow.ctrl.createSpan({ cls: "fy-form-tilde", text: "~" });
    const toIn = timeRow.ctrl.createEl("input", { cls: "fy-form-year", attr: { type: "text", placeholder: "止（可空）" } });
    fromIn.oninput = () => {
      this.from = fromIn.value.trim();
    };
    toIn.oninput = () => {
      this.to = toIn.value.trim();
    };

    // ---------- 图标（内置 + 自定义 + 末尾「新建」）----------
    const iconRow = this.formRow("图标", "内置图标在前、自定义在后；点「＋ 新建图标」可以导入自己的 SVG");
    const grid = iconRow.ctrl.createDiv({ cls: "fy-icon-grid" });
    const drawIconTile = (key: string, label: string) => {
      const b = grid.createEl("button", { cls: "fy-icon-tile" + (key === this.icon ? " is-on" : "") });
      const def = key ? iconDef(key) : null;
      if (def) {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${def.vb} ${def.vb}`);
        svg.setAttribute("class", "fy-icon-tile-svg");
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", def.d);
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        b.appendChild(svg);
      } else {
        b.createSpan({ cls: "fy-icon-tile-none", text: "—" });
      }
      b.createSpan({ cls: "fy-icon-tile-lbl", text: label });
      b.onclick = () => {
        this.icon = key;
        grid.querySelectorAll(".fy-icon-tile").forEach((n) => n.classList.remove("is-on"));
        b.addClass("is-on");
      };
      return b;
    };
    const renderIcons = () => {
      grid.empty();
      drawIconTile("", "无");
      for (const c of this.iconChoices) drawIconTile(c.id, c.name);
      if (this.opts.onCreateIcon) {
        const add = grid.createEl("button", { cls: "fy-icon-tile is-add" });
        add.createSpan({ cls: "fy-icon-tile-none", text: "＋" });
        add.createSpan({ cls: "fy-icon-tile-lbl", text: "新建图标" });
        add.title = "导入一个 SVG 当图标";
        add.onclick = async () => {
          const made = await this.opts.onCreateIcon!();
          if (!made) return;
          this.iconChoices.push(made);
          this.icon = made.id;
          renderIcons();
        };
      }
    };
    renderIcons();

    // ---------- 正文 + 引用笔记 ----------
    const contentRow = this.formRow("正文", "可留空。写这篇地点的描述、出处；用「![[嵌入]]」把别的笔记内容整段带进来（下面「引用笔记」会自动加）");
    const ta = contentRow.ctrl.createEl("textarea", {
      cls: "fy-form-content",
      attr: { placeholder: "例：北沱隧道 2021 年通车，是连接两个景区的捷径……\n![[相关笔记]]" },
    });
    ta.value = this.content;
    ta.oninput = () => {
      this.content = ta.value;
    };
    // 正文里回车要换行，不能触发弹窗的「创建」
    ta.addEventListener("keydown", (ev) => ev.stopPropagation());

    const refRow = this.formRow("引用笔记", "从库里选已有笔记挂进正文（可多次选择，以 ![[嵌入]] 落在正文里）");
    const refBar = refRow.ctrl.createDiv({ cls: "fy-form-seg" });
    const pickBtn = refBar.createEl("button", { cls: "fy-form-chip", text: "从库中选择…" });
    pickBtn.onclick = () => {
      new NotePickModal(this.app, (f) => {
        // 引用笔记 = **嵌入**（`![[…]]`），只写 `[[…]]` 的话正文里只有一个链接、看不到内容
        const link = buildEmbedLink(this.app.vault.getMarkdownFiles(), f);
        ta.value = ta.value ? `${ta.value.replace(/\s+$/, "")}\n${link}` : link;
        this.content = ta.value;
        ta.focus();
      }).open();
    };
    refBar.createSpan({ cls: "fy-form-desc", text: "选中的笔记以 ![[嵌入]] 追加到正文末尾，可自由改写" });

    // ---------- 预览 ----------
    const pvRow = this.formRow("预览", "在地图上悬浮一张小卡片，显示这篇笔记的标题与开头");
    const seg = pvRow.ctrl.createDiv({ cls: "fy-form-seg" });
    const tierWrap = pvRow.ctrl.createDiv({ cls: "fy-form-tier" });
    const tierSel = tierWrap.createEl("select", { cls: "fy-form-select" });
    for (const t of ["国", "省", "市"] as const) tierSel.createEl("option", { text: `从「${t}」级起`, value: t });
    tierSel.value = this.previewTier;
    tierSel.onchange = () => {
      this.previewTier = tierSel.value as NewPlaceData["previewTier"];
    };
    const syncTier = () => tierWrap.toggleClass("is-hidden", this.preview === "");
    for (const [val, label, hint] of PREVIEW_MODES) {
      const b = seg.createEl("button", { cls: "fy-form-chip" + (this.preview === val ? " is-on" : ""), text: label });
      b.title = hint;
      b.onclick = () => {
        this.preview = val;
        seg.querySelectorAll(".fy-form-chip").forEach((n) => n.classList.remove("is-on"));
        b.addClass("is-on");
        syncTier();
      };
    }
    syncTier();

    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { text: "创建", cls: "mod-cta" });
    ok.onclick = () => {
      if (!this.name) this.name = "未命名地点";
      this.opts.onSubmit({
        name: this.name,
        layer: this.layer,
        hierarchy: this.hier.filter(Boolean).join("/"),
        exists: this.spanText(),
        icon: this.icon,
        preview: this.preview,
        previewTier: this.previewTier,
        newLayerName: this.newLayerName,
        content: this.content,
      });
      this.close();
    };

    this.scope.register([], "Enter", () => {
      if (editing) return false; // 正在输新层名，回车归它
      ok.click();
      return false;
    });
  }

  /** 起止两框 → `1406..` / `..2024` / `1406..2024` / 空 */
  private spanText(): string {
    const a = this.from;
    const b = this.to;
    if (!a && !b) return "";
    return `${a}..${b}`;
  }

  /** 自定义表单行：Obsidian 的 Setting 塞不下三连输入与图标网格 */
  private formRow(label: string, desc?: string): { row: HTMLElement; ctrl: HTMLElement } {
    const row = this.contentEl.createDiv({ cls: "fy-form-row" });
    row.createSpan({ cls: "fy-form-label", text: label });
    const ctrl = row.createDiv({ cls: "fy-form-ctrl" });
    if (desc) ctrl.createDiv({ cls: "fy-form-desc", text: desc });
    return { row, ctrl };
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 库里笔记的模糊选择器：新建地点时引用已有笔记用 */
class NotePickModal extends FuzzySuggestModal<TFile> {
  constructor(app: App, private onPickFile: (f: TFile) => void) {
    super(app);
    this.setPlaceholder("选择要引用的笔记…");
  }
  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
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
}

