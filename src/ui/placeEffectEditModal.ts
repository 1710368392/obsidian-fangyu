/** 编辑一条标点特效子层（2026-12-04 A）。
 *  只管字段录入与校验；写盘仍走 placeField 统一通道（备份 + 撤销）。 */
import { App, Modal } from "obsidian";
import type { PlaceEffect } from "../core/scene/types";
import { styleFangyuModal } from "./modalStyle";

const PRIMS: Array<[string, string]> = [
  ["appear", "出现"], ["vanish", "消失"], ["pulse", "脉冲"], ["flash", "闪光"], ["motion", "位移缩放"],
];

export class PlaceEffectEditModal extends Modal {
  private draft: PlaceEffect;

  constructor(app: App, private initial: PlaceEffect, private onSave: (e: PlaceEffect) => void) {
    super(app);
    this.draft = { ...initial };
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.titleEl.setText(this.initial.name ? `编辑特效 · ${this.initial.name}` : "编辑特效");
    const body = this.contentEl.createDiv({ cls: "fy-fx-edit" });
    const input = (label: string, key: keyof PlaceEffect, type = "text", hint = "") => {
      const r = body.createDiv({ cls: "fy-fx-row" });
      r.createSpan({ cls: "fy-fx-label", text: label });
      const el = r.createEl("input", { cls: "fy-fx-input", type });
      el.value = String((this.draft as any)[key] ?? "");
      if (hint) el.title = hint;
      el.oninput = () => {
        const v = el.value.trim();
        if (["start", "end", "dur", "delay", "aura", "times", "period", "lift", "scale", "stagger"].includes(key)) {
          (this.draft as any)[key] = v === "" ? null : Number(v);
        } else (this.draft as any)[key] = v || undefined;
      };
      return el;
    };
    input("名称", "name", "text", "给自己看的备注，不参与渲染");
    const primRow = body.createDiv({ cls: "fy-fx-row" });
    primRow.createSpan({ cls: "fy-fx-label", text: "原语" });
    const sel = primRow.createEl("select", { cls: "fy-fx-input" });
    for (const [v, label] of PRIMS) sel.createEl("option", { value: v, text: `${label} (${v})` });
    sel.value = this.draft.prim ?? "pulse";
    this.draft.prim = sel.value;
    sel.onchange = () => { this.draft.prim = sel.value; };
    input("起（年）", "start", "number", "留空 = 不限；pulse / flash 的爆点年");
    input("止（年）", "end", "number", "留空 = 不限");
    input("时长 ms", "dur", "number");
    input("延迟 ms", "delay", "number");
    input("缓动", "ease", "text", "linear / inOut / outCubic …");
    input("光环", "aura", "number");
    input("次数", "times", "number", "pulse 用");
    input("周期 ms", "period", "number", "pulse 用");
    input("位移 px", "lift", "number");
    input("缩放", "scale", "number");
    input("错峰 ms", "stagger", "number");

    const btns = body.createDiv({ cls: "fy-fx-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const save = btns.createEl("button", { cls: "fy-btn is-primary", text: "保存" });
    save.onclick = () => {
      const d = this.draft;
      for (const k of ["start", "end", "dur", "delay", "aura", "times", "period", "lift", "scale", "stagger"] as const) {
        const v = d[k];
        if (v != null && !isFinite(Number(v))) {
          this.titleEl.setText(`${k} 不是数字，未保存`);
          return;
        }
      }
      this.onSave({
        ...d,
        start: d.start == null ? null : Number(d.start),
        end: d.end == null ? null : Number(d.end),
      });
      this.close();
    };
  }
}
