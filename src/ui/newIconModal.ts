import { App, Modal, Notice, Setting } from "obsidian";
import { parseSvgIcon } from "../map/icons";
import { styleFangyuModal } from "./modalStyle";

export interface NewIconData {
  name: string;
  d: string;
  vb: number;
}

/** 新建图标：粘贴 SVG 源码，或选一个 .svg 文件；解析出 path 的 d 与 viewBox */
export class NewIconModal extends Modal {
  private name: string;
  private src = "";
  private submitted = false;
  private previewEl?: HTMLElement;
  private statusEl?: HTMLElement;

  constructor(
    app: App,
    private opts: { initialName?: string; onSubmit: (d: NewIconData) => void; onCancel?: () => void }
  ) {
    super(app);
    this.name = opts.initialName || "";
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-newicon");
    this.titleEl.setText("新建图标");

    new Setting(contentEl).setName("名称").addText((t) =>
      t
        .setPlaceholder("例：古战场")
        .setValue(this.name)
        .onChange((v) => {
          this.name = v.trim();
        })
    );

    const box = contentEl.createDiv({ cls: "fy-icon-src" });
    box.createDiv({
      cls: "fy-form-desc",
      text: "粘贴 SVG 源码，或选一个 .svg 文件。会把里面所有 <path d=\"…\"> 拼成一条，viewBox 自动读；只贴裸路径（M…）也认。",
    });

    const ta = box.createEl("textarea", {
      cls: "fy-icon-ta",
      attr: { rows: "5", placeholder: '<svg viewBox="0 0 24 24"><path d="M12 2 …"/></svg>' },
    });
    ta.oninput = () => {
      this.src = ta.value;
      this.refreshPreview();
    };

    const fileRow = box.createDiv({ cls: "fy-icon-file" });
    const label = fileRow.createEl("label", { cls: "fy-icon-filebtn", text: "选择 .svg 文件" });
    const fileInput = label.createEl("input", { attr: { type: "file", accept: ".svg,image/svg+xml" } });
    fileInput.style.display = "none";
    this.statusEl = fileRow.createSpan({ cls: "fy-icon-file-name" });
    fileInput.onchange = async () => {
      const f = fileInput.files?.[0];
      if (!f) return;
      const text = await f.text();
      this.src = text;
      ta.value = text;
      if (this.statusEl) this.statusEl.setText(f.name);
      this.refreshPreview();
    };

    const pv = contentEl.createDiv({ cls: "fy-icon-preview" });
    this.previewEl = pv.createDiv({ cls: "fy-icon-preview-box" });
    pv.createSpan({ cls: "fy-form-desc", text: "预览（灰底是标记盘，用来判断大小是否合适）" });

    const bar = contentEl.createDiv({ cls: "fy-modal-actions" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { text: "创建", cls: "mod-cta" });
    ok.onclick = () => {
      const parsed = parseSvgIcon(this.src);
      if (!parsed) {
        new Notice("没找到可用的 path：确认 SVG 里有 <path d=\"…\">");
        return;
      }
      this.submitted = true;
      this.opts.onSubmit({ name: this.name || "未命名图标", d: parsed.d, vb: parsed.vb });
      this.close();
    };

    this.scope.register([], "Enter", (ev) => {
      // 文本域里回车是换行，不要提交
      if ((ev.target as HTMLElement)?.tagName === "TEXTAREA") return true;
      ok.click();
      return false;
    });

    this.refreshPreview();
  }

  private refreshPreview() {
    const el = this.previewEl;
    if (!el) return;
    el.empty();
    const parsed = parseSvgIcon(this.src);
    if (!parsed) {
      el.addClass("is-empty");
      el.setText("—");
      return;
    }
    el.removeClass("is-empty");
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${parsed.vb} ${parsed.vb}`);
    svg.setAttribute("class", "fy-icon-preview-svg");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", parsed.d);
    path.setAttribute("fill", "currentColor");
    svg.appendChild(path);
    el.appendChild(svg);
  }

  onClose() {
    this.contentEl.empty();
    // 取消也要给调用方一个信号，否则「新建图标」那个 await 永远挂着
    if (!this.submitted) this.opts.onCancel?.();
  }
}
