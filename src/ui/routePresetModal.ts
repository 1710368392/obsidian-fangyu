/** 路线画笔预设的可视化编辑：命名 / 曲线 / 采样间距 / 吸附半径 / 增删 / 排序。
 *
 *  内置预设只读（BUILTIN_PRESETS 是契约的一部分），这里只编辑 customPresets；
 *  保存结果由调用方写进当前图志的 routeStudio（并进撤销栈）。
 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";
import type { RouteBrushPreset, RouteCurve } from "../show/routeStudioModel";

export interface RoutePresetModalOpts {
  presets: RouteBrushPreset[];
  onSave: (next: RouteBrushPreset[]) => void;
}

const CURVES: Array<{ id: RouteCurve; label: string }> = [
  { id: "smooth", label: "平滑" },
  { id: "poly", label: "折线" },
  { id: "line", label: "直线" },
];

export class RoutePresetModal extends Modal {
  private draft: RouteBrushPreset[];
  private listEl: HTMLElement | null = null;

  constructor(app: App, private opts: RoutePresetModalOpts) {
    super(app);
    this.draft = opts.presets.map((p) => ({ ...p }));
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-route-preset-modal");
    this.titleEl.setText("画笔预设");
    this.contentEl.createEl("p", {
      cls: "fy-rs-hint",
      text: "内置预设固定；这里管理自定义笔刷。保存后，绘制页会立即出现。",
    });
    this.listEl = this.contentEl.createDiv({ cls: "fy-rs-preset-list" });
    this.renderList();

    const foot = this.contentEl.createDiv({ cls: "fy-rsr" });
    const add = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 新预设" });
    add.onclick = () => {
      this.draft.push({
        id: "preset_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 4),
        name: `我的笔刷 ${this.draft.length + 1}`,
        curve: "smooth",
        spacing: 14,
        snapPx: 18,
      });
      this.renderList();
    };
    const spacer = foot.createDiv({ cls: "fy-rs-grow" });
    spacer.style.flex = "1";
    const cancel = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.close();
    const save = foot.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "保存" });
    save.onclick = () => {
      const clean = this.draft
        .map((p) => ({ ...p, name: p.name.trim() || "未命名笔刷" }))
        .filter((p) => !!p.id);
      this.opts.onSave(clean);
      this.close();
    };
  }

  private renderList() {
    const list = this.listEl;
    if (!list) return;
    list.empty();
    if (!this.draft.length) {
      list.createDiv({ cls: "fy-rs-hint", text: "还没有自定义预设。内置的四个随时可用。" });
      return;
    }
    this.draft.forEach((p, i) => {
      const row = list.createDiv({ cls: "fy-rs-preset-row" });
      const name = row.createEl("input", { type: "text" });
      name.value = p.name;
      name.placeholder = "预设名";
      name.oninput = () => { p.name = name.value; };

      const curve = row.createEl("select");
      for (const c of CURVES) {
        const opt = curve.createEl("option", { text: c.label });
        opt.value = c.id;
      }
      curve.value = p.curve;
      curve.onchange = () => { p.curve = curve.value as RouteCurve; };

      const spacing = row.createEl("input", { type: "number" });
      spacing.value = String(p.spacing);
      spacing.min = "4"; spacing.max = "120"; spacing.step = "1";
      spacing.title = "采样间距（px）：越小越贴合手绘";
      spacing.onchange = () => { p.spacing = clamp(Number(spacing.value), 4, 120, 14); spacing.value = String(p.spacing); };

      const snap = row.createEl("input", { type: "number" });
      snap.value = String(p.snapPx);
      snap.min = "0"; snap.max = "80"; snap.step = "1";
      snap.title = "终点吸附半径（px）";
      snap.onchange = () => { p.snapPx = clamp(Number(snap.value), 0, 80, 18); snap.value = String(p.snapPx); };

      const up = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "↑" });
      up.disabled = i === 0;
      up.onclick = () => {
        if (i === 0) return;
        const [item] = this.draft.splice(i, 1);
        this.draft.splice(i - 1, 0, item);
        this.renderList();
      };
      const down = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "↓" });
      down.disabled = i === this.draft.length - 1;
      down.onclick = () => {
        if (i >= this.draft.length - 1) return;
        const [item] = this.draft.splice(i, 1);
        this.draft.splice(i + 1, 0, item);
        this.renderList();
      };
      const del = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删" });
      del.onclick = () => {
        this.draft.splice(i, 1);
        this.renderList();
      };
    });
  }

  onClose() {
    this.contentEl.empty();
    this.listEl = null;
  }
}

const clamp = (v: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
