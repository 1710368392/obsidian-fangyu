/** 一键补齐的预览卡：勾选 / 按类型剔除 / 按轨道剔除，确认后整批落轨。 */
import { Modal, type App } from "obsidian";
import { fillLanes, type FillPlan } from "../show/laneFill";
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
  /** 本场当前轨道：预览直接按它算，预计轨号与真正落盘一致 */
  baseLanes?: string[][];
  rangeOf: (key: string) => { start: number | null; end: number | null } | null;
  onSubmit: (keys: string[], pick?: { lane: number }) => void;
}

const KIND_LABEL: Record<FillCandidateView["kind"], string> = { place: "标点", route: "路线" };

export class FillPreviewModal extends Modal {
  private opts: FillPreviewOptions;
  private selected: Set<string>;
  private muted = new Set<FillCandidateView["kind"]>();
  /** 只往指定轨补；auto = 顺次 first-fit */
  private mode: "auto" | "only" = "auto";
  private onlyLane = 0;
  /** 按轨道剔除：勾掉一条轨，落在该轨的候选就不进本批 */
  private mutedLanes = new Set<number>();
  /** 预计落轨（用本场现有轨道算，mode 变了重算） */
  private laneOf = new Map<string, number>();
  private counts = new Map<number, number>();
  private laneOptions = 1;

  constructor(app: App, opts: FillPreviewOptions) {
    super(app);
    this.opts = opts;
    this.selected = new Set(opts.candidates.map((c) => c.key));
    this.replan();
  }

  /** 按当前模式重算预计落轨；剔除只影响入批，不改预计标注。 */
  private replan(): void {
    const plan: FillPlan = fillLanes(
      this.opts.baseLanes ?? [],
      this.opts.candidates.map((c) => ({ key: c.key, start: c.start, end: c.end })),
      this.opts.fallback,
      (key) => this.opts.rangeOf(key),
      this.mode === "only" ? { lane: this.onlyLane } : undefined
    );
    this.laneOf.clear();
    this.counts.clear();
    for (const p of plan.placed) {
      this.laneOf.set(p.key, p.lane);
      this.counts.set(p.lane, (this.counts.get(p.lane) ?? 0) + 1);
    }
    const maxLane = plan.placed.reduce((m, p) => Math.max(m, p.lane), -1);
    this.laneOptions = Math.max(1, this.opts.baseLanes?.length ?? 0, maxLane + 1);
    if (this.onlyLane >= this.laneOptions) this.onlyLane = this.laneOptions - 1;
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

  private laneMuted(c: FillCandidateView): boolean {
    return this.mutedLanes.has(this.laneOf.get(c.key) ?? 0);
  }

  private picked(): FillCandidateView[] {
    return this.visible().filter((c) => this.selected.has(c.key) && !this.laneMuted(c));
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
      for (const c of this.visible()) if (!this.laneMuted(c)) this.selected.add(c.key);
      this.render();
    });
    const none = kinds.createEl("button", { cls: "chip" });
    none.setText("全不选");
    none.addEventListener("click", () => {
      for (const c of this.visible()) this.selected.delete(c.key);
      this.render();
    });

    // 落轨：自动 / 只补到第 N 轨；下面每条有候选的轨道都可勾掉
    const lanesRow = el.createDiv({ cls: "fill-kinds" });
    const auto = lanesRow.createEl("button", { cls: `chip ${this.mode === "auto" ? "on" : ""}` });
    auto.setText("自动铺轨");
    auto.addEventListener("click", () => {
      if (this.mode === "auto") return;
      this.mode = "auto";
      this.mutedLanes.clear();
      this.replan();
      this.render();
    });
    const only = lanesRow.createEl("button", { cls: `chip ${this.mode === "only" ? "on" : ""}` });
    only.setText("只补到");
    only.addEventListener("click", () => {
      if (this.mode === "only") return;
      this.mode = "only";
      this.mutedLanes.clear();
      this.replan();
      this.render();
    });
    if (this.mode === "only") {
      const sel = lanesRow.createEl("select", { cls: "fy-props-select" });
      for (let i = 0; i < this.laneOptions; i++) {
        sel.createEl("option", { text: `第 ${i + 1} 轨`, value: String(i) });
      }
      sel.value = String(this.onlyLane);
      sel.addEventListener("change", () => {
        this.onlyLane = Number(sel.value);
        this.mutedLanes.clear();
        this.replan();
        this.render();
      });
      lanesRow.createSpan({ cls: "sum", text: "放不下的另开新轨" });
    }
    const laneChips = el.createDiv({ cls: "fill-kinds" });
    const laneIds = Array.from(this.counts.keys()).sort((a, b) => a - b);
    for (const lane of laneIds) {
      const n = this.counts.get(lane) ?? 0;
      const b = laneChips.createEl("button", {
        cls: `chip ${this.mutedLanes.has(lane) ? "" : "on"}`,
      });
      b.setText(`第 ${lane + 1} 轨 ${n}`);
      b.title = "勾掉这一轨：落在该轨的候选不进本批";
      b.addEventListener("click", () => {
        if (this.mutedLanes.has(lane)) this.mutedLanes.delete(lane);
        else this.mutedLanes.add(lane);
        this.render();
      });
    }

    const list = el.createDiv({ cls: "fill-list" });
    for (const c of this.visible()) {
      const muted = this.laneMuted(c);
      const row = list.createEl("label", { cls: `fill-row ${muted ? "is-muted" : ""}` });
      const box = row.createEl("input", { type: "checkbox" });
      box.checked = this.selected.has(c.key) && !muted;
      box.disabled = muted;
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
      row.createSpan({ cls: "ln", text: muted ? "已剔除" : `第 ${(this.laneOf.get(c.key) ?? 0) + 1} 轨` });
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
      this.opts.onSubmit(keys, this.mode === "only" ? { lane: this.onlyLane } : undefined);
    });
    this.goBtn = go;
    this.updateFooter();
  }

  private footerText?: HTMLElement;
  private goBtn?: HTMLButtonElement;

  private updateFooter(): void {
    const n = this.picked().length;
    const lanes = new Set(this.picked().map((c) => this.laneOf.get(c.key) ?? 0)).size;
    if (this.footerText) this.footerText.setText(`将补齐 ${n} 条 · 预计 ${lanes} 轨（整批一条撤销）`);
    if (this.goBtn) this.goBtn.disabled = n === 0;
  }
}
