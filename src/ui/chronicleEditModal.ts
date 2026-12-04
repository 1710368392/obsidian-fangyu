/** 沿革编辑弹窗（2026-12-04 用户选 1）：一个弹窗同时改 `名称沿革` / `出处沿革`。
 *
 *  规则写法沿用解析端：一行一条（也接受分号），`名字@起..止`。
 *  这里只做**原文编辑**——每条规则的文字照写，坏行原样保留交给体检；
 *  不提供结构化表格，免得保存一次就把用户手写的格式洗掉。 */
import { App, Modal } from "obsidian";
import { parseDatedText } from "../index/datedText";
import { styleFangyuModal } from "./modalStyle";

export interface ChronicleEditResult {
  name: string | null;
  source: string | null;
}

export class ChronicleEditModal extends Modal {
  private nameArea!: HTMLTextAreaElement;
  private sourceArea!: HTMLTextAreaElement;

  constructor(
    app: App,
    private title: string,
    private initial: { name?: string; source?: string },
    private onSave: (r: ChronicleEditResult) => void
  ) { super(app); }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText(this.title);
    const body = this.contentEl.createDiv({ cls: "fy-chronicle-edit" });
    body.createDiv({ cls: "fy-chronicle-hint", text: "一行一条：名字@起..止；空值 = 删掉这张表。坏行会原样保留，体检里看原因。" });

    const field = (label: string, value: string | undefined, tip: string): HTMLTextAreaElement => {
      const row = body.createDiv({ cls: "fy-chronicle-field" });
      row.createSpan({ cls: "fy-chronicle-label", text: label });
      const area = row.createEl("textarea", { cls: "fy-chronicle-area" });
      area.rows = 6;
      area.spellcheck = false;
      area.value = value ?? "";
      area.title = tip;
      return area;
    };
    this.nameArea = field("名称沿革", this.initial.name, "按年份显示的名字，例如：长安@-202..8；大兴@582..618");
    this.sourceArea = field("出处沿革", this.initial.source, "按年份显示的出处，例如：《汉书》@-202..8");

    const feedback = body.createDiv({ cls: "fy-chronicle-feedback" });
    const check = () => {
      const issues = [
        ...(parseDatedText(this.nameArea.value).issues ?? []),
        ...(parseDatedText(this.sourceArea.value).issues ?? []),
      ];
      feedback.setText(issues.length ? `${issues.length} 条写法问题：保存后可在体检页看原因；原文不会丢。` : "写法检查通过。");
      feedback.toggleClass("is-warn", issues.length > 0);
    };
    this.nameArea.addEventListener("input", check);
    this.sourceArea.addEventListener("input", check);
    check();

    const btns = body.createDiv({ cls: "fy-chronicle-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const save = btns.createEl("button", { cls: "fy-btn is-primary", text: "保存" });
    save.onclick = () => {
      this.onSave({
        name: this.nameArea.value.trim() || null,
        source: this.sourceArea.value.trim() || null,
      });
      this.close();
    };
  }
}
