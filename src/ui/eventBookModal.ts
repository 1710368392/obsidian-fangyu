/** 事件册编辑器：把 `事件:` 那串 `名称 | 年 | 位置 | 说明` 变成能填表的地方。
 *
 *  与战事编排器同一个套路：读原文、表格化编辑、保存时一次写盘 = 一条 Ctrl+Z。
 *  年份输入允许 `208-07` / `前 221` / `184..189`（和笔记里 `存在:` 同一套写法），
 *  所以这里不写死 type=number——那会把月份精度和公元前都挡掉。
 */
import { Modal, Notice } from "obsidian";
import type { App } from "obsidian";
import { formatEventEntries, parseEventEntry, type SceneEvent } from "../index/eventBook";
import { parseYearRange, formatYearShort } from "../geo/year";

interface Draft {
  name: string;
  yearText: string;
  /** 用户没改过年份时，回写用这个原文（浮点终点反推会多算一个月） */
  origYearText: string;
  where: string;
  note: string;
}

function toDraft(e: SceneEvent): Draft {
  const computed = e.end != null ? `${formatYearShort(e.year)}..${formatYearShort(e.end)}` : formatYearShort(e.year);
  const yearText = (e.yearText ?? "").trim() || computed;
  return { name: e.name, yearText, origYearText: yearText, where: e.where ?? "", note: e.note ?? "" };
}

export class EventBookModal extends Modal {
  private drafts: Draft[];

  constructor(
    app: App,
    private bookTitle: string,
    entries: SceneEvent[],
    /** 原始 `事件:` 列表：用来找出「解析器读不出」的条目，保存时原样带回去 */
    private rawEntries: unknown[],
    private onSave: (lines: string[]) => Promise<void>
  ) {
    super(app);
    this.drafts = entries.map(toDraft);
  }

  /** 读不出来的原始条目（年份写错、形状不对）——不能因为打开过一次编辑器就被删掉 */
  private unreadable(): string[] {
    const out: string[] = [];
    this.rawEntries.forEach((raw, i) => {
      if (parseEventEntry(raw, "__", i)) return;
      out.push(typeof raw === "string" ? raw : JSON.stringify(raw));
    });
    return out;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-ev-edit");
    const head = contentEl.createDiv({ cls: "fy-eng-head" });
    head.createDiv({ cls: "fy-eng-title", text: `事件册 · ${this.bookTitle}` });
    head.createDiv({
      cls: "fy-muted",
      text: "一条一行：名称、年份、位置、说明。年份可以写 208-07、前 221，或 184..189 这样的区间；位置写已有地名就能从时间轴取景过去。",
    });
    const list = contentEl.createDiv({ cls: "fy-ev-list" });
    const unread = this.unreadable();
    if (unread.length) {
      contentEl.createDiv({
        cls: "fy-ev-warn",
        text: `另有 ${unread.length} 条这里读不出（年份或形状不对），编辑不会动它们；想修就打开笔记原文：${unread.join(" ／ ").slice(0, 120)}`,
      });
    }
    const paint = () => {
      list.empty();
      if (!this.drafts.length) list.createDiv({ cls: "fy-muted", text: "还没有事件。点「＋ 加一条」起手。" });
      this.drafts.forEach((d, i) => list.appendChild(this.row(d, i, paint)));
    };
    paint();

    const foot = contentEl.createDiv({ cls: "fy-pick-btns" });
    const add = foot.createEl("button", { cls: "fy-btn", text: "＋ 加一条" });
    add.onclick = () => {
      this.drafts.push({ name: "", yearText: "", origYearText: "", where: "", note: "" });
      paint();
    };
    foot.createEl("button", { cls: "fy-btn", text: "取消" }).onclick = () => this.close();
    const save = foot.createEl("button", { cls: "fy-btn is-primary", text: "保存" });
    save.onclick = async () => {
      const kept: Draft[] = [];
      for (const [i, d] of this.drafts.entries()) {
        const name = d.name.trim();
        const span = parseYearRange(d.yearText.trim());
        if (!name && !d.yearText.trim() && !d.where.trim() && !d.note.trim()) continue; // 整行空 = 放弃
        if (!name) return void new Notice(`第 ${i + 1} 条没有名称`);
        if (span.start == null) return void new Notice(`第 ${i + 1} 条「${name}」的年份读不出来：${d.yearText || "（空）"}`);
        kept.push({ ...d, name });
      }
      kept.sort((a, b) => (parseYearRange(a.yearText).start ?? 0) - (parseYearRange(b.yearText).start ?? 0));
      this.drafts = kept;
      save.disabled = true;
      try {
        // 年份一律按用户框里的原文回写：浮点终点是「整月底」，反推会多算一个月
        await this.onSave([...formatEventEntries(kept.map((d) => ({
          name: d.name,
          year: parseYearRange(d.yearText).start ?? 0,
          end: parseYearRange(d.yearText).end,
          yearText: d.yearText.trim(),
          where: d.where || undefined,
          note: d.note || undefined,
        }))), ...unread]);
        this.close();
      } catch (e) {
        save.disabled = false;
        new Notice("保存失败：" + (e instanceof Error ? e.message : String(e)));
      }
    };
  }

  private row(d: Draft, i: number, repaint: () => void): HTMLElement {
    const row = document.createElement("div");
    row.className = "fy-ev-row";
    const name = row.createEl("input", { type: "text", cls: "fy-ev-name", value: d.name, placeholder: "事件名" });
    name.oninput = () => (d.name = name.value);
    const year = row.createEl("input", { type: "text", cls: "fy-ev-year", value: d.yearText, placeholder: "208-07" });
    year.oninput = () => (d.yearText = year.value);
    year.onchange = () => {
      const s = parseYearRange(year.value.trim());
      if (s.start == null) {
        year.addClass("is-bad");
        year.title = "年份读不出来：写 208、208-07、前 221 或 184..189";
      } else {
        year.removeClass("is-bad");
        year.title = `解析为 ${formatYearShort(s.start)}${s.end != null && s.end > s.start ? " → " + formatYearShort(s.end) : ""}`;
      }
    };
    const where = row.createEl("input", { type: "text", cls: "fy-ev-where", value: d.where, placeholder: "位置（已有地名）" });
    where.oninput = () => (d.where = where.value);
    const note = row.createEl("input", { type: "text", cls: "fy-ev-note", value: d.note, placeholder: "说明" });
    note.oninput = () => (d.note = note.value);
    const del = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "×", title: `删掉第 ${i + 1} 条` });
    del.onclick = () => {
      this.drafts.splice(i, 1);
      repaint();
    };
    year.dispatchEvent(new Event("change"));
    return row;
  }

  onClose() {
    this.contentEl.empty();
  }
}
