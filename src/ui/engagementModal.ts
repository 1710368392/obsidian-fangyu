/** 战事编排器：把 `交战:` 那行紧凑 DSL 变成能填表的地方。
 *
 *  存的是文本 DSL（`名 | 甲 > 乙 | 184..188 | 胜 | 骑`，多方用 `;` 隔），
 *  编辑的是一行一方的表格。读写都走 index/engagements.ts，
 *  所以**编辑器认得的形状 == 索引解析的形状**。
 *
 *  路径给两个入口：直接改文本框（要写 `站@lat,lng` 也行），或点下面的站点 chip 追加。
 *  保存时把播放头挪到最后一场的命中年，演出立刻能看见。
 */
import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import {
  blankEngagement,
  clashOf,
  formatEngagements,
  parseEngagements,
  type EngagementDraft,
  type SideDraft,
} from "../index/engagements";
import { formatYear } from "../core/geo/year";
import { styleFangyuModal } from "./modalStyle";

export class EngagementModal extends Modal {
  private drafts: EngagementDraft[];

  constructor(
    app: App,
    private routeName: string,
    private stopNames: string[],
    /** 原始 `交战:` 列表项（未解析的文本） */
    initial: string[],
    private onSave: (lines: string[]) => Promise<void>,
    /** 起手年份：新开一场时填它，别让默认值是 0 */
    private defaultYear = 0
  ) {
    super(app);
    this.drafts = parseEngagements(initial);
    // 从「＋ 编排战事」进来时多半还没有战事：先给一场两方，别让用户对着空弹窗找按钮
    if (!this.drafts.length) this.drafts.push(blankEngagement(this.stopNames, this.defaultYear));
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-eng-edit");
    const head = contentEl.createDiv({ cls: "fy-eng-head" });
    head.createDiv({ cls: "fy-eng-title", text: `战事编排 · ${this.routeName}` });
    head.createDiv({
      cls: "fy-muted",
      text: "一方一行：名称、推进路径、起止年、胜负、兵种。播放头扫到命中年就在地图上演出会战。",
    });
    const body = contentEl.createDiv({ cls: "fy-eng-body" });
    const paint = () => {
      body.empty();
      if (!this.drafts.length) {
        body.createDiv({ cls: "fy-muted", text: "还没有交战。点下面「＋ 加一场」起手。" });
      }
      this.drafts.forEach((eng, ei) => body.appendChild(this.engagementBlock(eng, ei, paint)));
    };
    paint();

    const foot = contentEl.createDiv({ cls: "fy-pick-btns" });
    const addEng = foot.createEl("button", { cls: "fy-btn", text: "＋ 加一场" });
    addEng.onclick = () => {
      this.drafts.push(blankEngagement(this.stopNames, this.defaultYear));
      paint();
    };
    foot.createEl("button", { cls: "fy-btn", text: "取消" }).onclick = () => this.close();
    const save = foot.createEl("button", { cls: "fy-btn is-primary", text: "保存" });
    save.onclick = async () => {
      // 年份没填不许落盘：0 年会写成 `名 | 甲 | 0` 这种看着能演、其实永远不命中的死数据
      const empty = this.drafts.flatMap((e) => e.sides).find((s) => !s.start);
      if (empty) {
        new Notice(`「${empty.name}」还没填出发年`);
        return;
      }
      save.disabled = true;
      try {
        await this.onSave(formatEngagements(this.drafts));
        this.close();
      } catch (e) {
        save.disabled = false;
        new Notice("保存失败：" + (e instanceof Error ? e.message : String(e)));
      }
    };
    const clash = clashOf(this.drafts);
    if (clash != null) foot.createSpan({ cls: "fy-eng-clash", text: `最后命中 ${formatYear(clash)}` });
  }

  private engagementBlock(eng: EngagementDraft, ei: number, repaint: () => void): HTMLElement {
    const box = createDiv({ cls: "fy-eng-block" });
    const bar = box.createDiv({ cls: "fy-eng-bar" });
    const years = eng.sides.map((s) => Math.max(s.start, s.end));
    bar.createSpan({ cls: "fy-eng-n", text: `第 ${ei + 1} 场` });
    bar.createSpan({ cls: "fy-eng-k", text: years.length ? `命中 ${formatYear(Math.max(...years))}` : "没填年份" });
    const addSide = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 加一方" });
    addSide.onclick = () => {
      const y = clashOf([eng]) ?? this.defaultYear;
      eng.sides.push({ name: `方${eng.sides.length + 1}`, path: [this.stopNames[0] ?? "？"], start: y, end: y, kind: "infantry" });
      repaint();
    };
    const delEng = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删掉这场" });
    delEng.onclick = () => {
      this.drafts.splice(ei, 1);
      repaint();
    };
    eng.sides.forEach((side, si) => box.appendChild(this.sideRow(eng, side, si, repaint)));
    return box;
  }

  private sideRow(eng: EngagementDraft, side: SideDraft, si: number, repaint: () => void): HTMLElement {
    const row = createDiv({ cls: "fy-eng-side" });
    const name = row.createEl("input", { type: "text", cls: "fy-eng-name", value: side.name });
    name.oninput = () => (side.name = name.value.trim());
    const path = row.createEl("input", { type: "text", cls: "fy-eng-path", value: side.path.join(" > ") });
    path.oninput = () => {
      side.path = path.value.split(/>|→|->/).map((x) => x.trim()).filter(Boolean);
    };
    // step 0.01：年份带月份精度（219-07 = 219.583…），默认 step=1 会让上下箭头把小数抹掉
    const start = row.createEl("input", { type: "number", cls: "fy-eng-year", attr: { step: "0.01" }, value: String(side.start || "") });
    const end = row.createEl("input", { type: "number", cls: "fy-eng-year", attr: { step: "0.01" }, value: String(side.end || "") });
    const year = (el: HTMLInputElement, key: "start" | "end") => {
      el.onchange = () => {
        const v = Number(el.value);
        if (!Number.isFinite(v)) return;
        side[key] = v;
        if (key === "start" && side.end < side.start) {
          side.end = side.start;
          end.value = String(side.end || "");
        }
      };
    };
    year(start, "start");
    year(end, "end");
    const out = row.createEl("select", { cls: "fy-eng-sel" });
    for (const [text, v] of [["未定", ""], ["胜", "win"], ["败", "lose"], ["和", "draw"]] as const) {
      out.createEl("option", { text, value: v }).selected = (side.outcome ?? "") === v;
    }
    out.onchange = () => {
      side.outcome = (out.value || undefined) as SideDraft["outcome"];
    };
    const kind = row.createEl("select", { cls: "fy-eng-sel" });
    for (const [text, v] of [["步", "infantry"], ["骑", "cavalry"], ["水", "navy"]] as const) {
      kind.createEl("option", { text, value: v }).selected = (side.kind ?? "infantry") === v;
    }
    kind.onchange = () => {
      side.kind = kind.value as SideDraft["kind"];
    };
    const del = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "×", title: "删掉这一方" });
    del.onclick = () => {
      eng.sides.splice(si, 1);
      repaint();
    };

    const chips = row.createDiv({ cls: "fy-eng-chips" });
    chips.createSpan({ cls: "fy-eng-chips-k", text: "点站点接进路径：" });
    for (const s of this.stopNames) {
      const c = chips.createEl("button", { cls: "fy-eng-chip", text: s, title: `把「${s}」加到这一方的路径末尾` });
      c.onclick = () => {
        side.path.push(s);
        path.value = side.path.join(" > ");
        c.addClass("is-flash");
        window.setTimeout(() => c.removeClass("is-flash"), 260);
      };
    }
    return row;
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 命中年：编排器与保存后跳转共用 */
export function engagementClashYear(lines: string[]): number | null {
  return clashOf(parseEngagements(lines));
}
