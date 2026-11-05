/** 一键补齐的预览卡：勾选 / 按类型剔除，确认后整批落轨。 */
import { Modal, type App } from "obsidian";
import { fillLanes } from "../show/laneFill";
import { styleFangyuModal } from "./modalStyle";

export interface FillCandidateView {
  key: string;
  kind: "place" | "route";
  name: string;
  start: number | null;
  end: number | null;
  layer?: string;
}

export interface FillPreviewOptions {
  fallback: { start: number; end: number };
  candidates: FillCandidateView[];
  rangeOf: (key: string) => { start: number | null; end: number | null } | null;
  onSubmit: (keys: string[]) => void;
}

const KIND_LABEL: Record<FillCandidateView["kind"], string> = { place: "标点", route: "路线" };

export class FillPreviewModal extends Modal {
  private opts: FillPreviewOptions;
  private selected: Set<string>;
  private muted = new Set<FillCandidateView["kind"]>();
  /** 预计落轨（按全部候选算一次，剔除/勾选只改入批，不改「预计」标注） */
  private laneOf = new Map<string, number>();

  constructor(app: App, opts: FillPreviewOptions) {
    super(app);
    this.opts = opts;
    this.selected = new Set(opts.candidates.map((c) => c.key));
    const plan = fillLanes(
      [],
      opts.candidates.map((c) => ({ key: c.key, start: c.start, end: c.end })),
      opts.fallback,
      (key) => opts.rangeOf(key)
    );
    for (const p of plan.placed) this.laneOf.set(p.key, p.lane);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-fill-modal");
    this.titleEl.setText("补齐本场 · 预览候选");
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private visible(): FillCandidateView[] {
    return this.opts.candidates.filter((c) => !this.muted.has(c.kind));
  }

  private picked(): FillCandidateView[] {
    return this.visible().filter((c) => this.selected.has(c.key));
  }

  private render(): void {
    const el = this.contentEl;
    el.empty();
    const head = el.createDiv({ cls: "fill-head" });
    head.createSpan({ cls: "k", text: "FILL / 候选" });
    head.createSpan({
      cls: "sum",
      text: `${this.visible().length} / ${this.opts.candidates.length} 条 · 按开始年排，同轨不重叠`,
    });

    const kinds = el.createDiv({ cls: "fill-kinds" });
    for (const kind of ["place", "route"] as const) {
      const n = this.opts.candidates.filter((c) => c.kind === kind).length;
      if (!n) continue;
      const b = kinds.createEl("button", { cls: `chip ${this.muted.has(kind) ? "" : "on"}` });
      b.setText(`${KIND_LABEL[kind]} ${n}`);
      b.addEventListener("click", () => {
        if (this.muted.has(kind)) this.muted.delete(kind);
        else this.muted.add(kind);
        this.render();
      });
    }
    const all = kinds.createEl("button", { cls: "chip" });
    all.setText("全选");
    all.addEventListener("click", () => {
      for (const c of this.visible()) this.selected.add(c.key);
      this.render();
    });
    const none = kinds.createEl("button", { cls: "chip" });
    none.setText("全不选");
    none.addEventListener("click", () => {
      for (const c of this.visible()) this.selected.delete(c.key);
      this.render();
    });

    const list = el.createDiv({ cls: "fill-list" });
    for (const c of this.visible()) {
      const row = list.createEl("label", { cls: "fill-row" });
      const box = row.createEl("input", { type: "checkbox" });
      box.checked = this.selected.has(c.key);
      box.addEventListener("change", () => {
        if (box.checked) this.selected.add(c.key);
        else this.selected.delete(c.key);
        this.updateFooter();
      });
      row.createSpan({ cls: "kind", text: KIND_LABEL[c.kind] });
      row.createSpan({ cls: "nm", text: c.name || c.key });
      const from = c.start == null ? this.opts.fallback.start : c.start;
      const to = c.end == null ? (c.start == null ? this.opts.fallback.end : Math.max(c.start, this.opts.fallback.end)) : c.end;
      row.createSpan({ cls: "sp", text: `${from}–${to}` });
      row.createSpan({ cls: "ln", text: `第 ${(this.laneOf.get(c.key) ?? 0) + 1} 轨` });
    }
    if (!this.visible().length) list.createDiv({ cls: "fill-none", text: "这个类型已经全部剔除了。" });

    const foot = el.createDiv({ cls: "fill-foot" });
    this.footerText = foot.createSpan({ cls: "sum" });
    const go = foot.createEl("button", { cls: "pri" });
    go.setText("补齐");
    go.addEventListener("click", () => {
      const keys = this.picked().map((c) => c.key);
      if (!keys.length) return;
      this.close();
      this.opts.onSubmit(keys);
    });
    this.goBtn = go;
    this.updateFooter();
  }

  private footerText?: HTMLElement;
  private goBtn?: HTMLButtonElement;

  private updateFooter(): void {
    const n = this.picked().length;
    if (this.footerText) this.footerText.setText(`将补齐 ${n} 条（整批一条撤销）`);
    if (this.goBtn) this.goBtn.disabled = n === 0;
  }
}
