/** 新建路线弹窗（连线交互的确认环节）。
 *
 *  两条入口汇到这里：
 *  - 地图 Alt 拖连线（起终点已填）
 *  - 路线面板「新建」/ 图层「点选成线」（可进地图点选模式补站）
 *
 *  站分两种：[[引用]]（绑定笔记，坐标/日期跟着笔记走）与内联坐标站（点在空白处）。
 *  确认后生成一篇路线笔记到 newNoteFolder（或场景文件夹）。
 */
import { App, Modal, Notice } from "obsidian";
import { FangyuRoute, ROUTE_PRESETS } from "../index/placeIndex";
import { styleFangyuModal } from "./modalStyle";

export interface SketchStop {
  /** 引用目标（笔记名/路径），坐标站为空 */
  ref?: string;
  /** 显示名 */
  label: string;
  /** 坐标站（WGS-84，lat,lng） */
  coord?: [number, number];
  date?: string;
}

export class NewRouteModal extends Modal {
  private name = "";
  private style = "行军";
  private layer = "";
  private span = "";
  private stops: SketchStop[];

  constructor(
    app: App,
    private opts: {
      initialStops?: SketchStop[];
      layerNames: string[];
      /** 停靠点共同所在的分组：新建时预填「挂靠分组」 */
      defaultLayer?: string;
      /** 进入「地图点选停靠」模式（modal 会关，选完回来） */
      onPickOnMap: () => void;
      onSubmit: (d: { name: string; style: string; layer: string; span: string; stops: SketchStop[] }) => void;
    }
  ) {
    super(app);
    this.stops = opts.initialStops ? [...opts.initialStops] : [];
    this.layer = opts.defaultLayer && opts.layerNames.includes(opts.defaultLayer) ? opts.defaultLayer : "";
  }

  onOpen() {
    styleFangyuModal(this);
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("fy-nroute");
    contentEl.createEl("div", { cls: "fy-pick-title", text: "新建路线" });

    const row1 = contentEl.createDiv({ cls: "fy-optrow" });
    row1.createSpan({ text: "路线名" });
    const nameI = row1.createEl("input", { cls: "fy-pick-input", attr: { placeholder: "如：曹操北归" } });
    nameI.value = this.name;
    nameI.oninput = () => (this.name = nameI.value);

    const row2 = contentEl.createDiv({ cls: "fy-optrow" });
    row2.createSpan({ text: "风格" });
    const styleSel = row2.createEl("select", { cls: "fy-role-select" });
    for (const s of ["行军", "急行", "进攻", "撤退", "驿道", "水路", "航线", "迁徙", "关系", "影响"]) {
      const o = styleSel.createEl("option", { text: s });
      o.value = s;
    }
    styleSel.value = this.style;
    // 风格是什么：语义预设 → 默认笔刷（线型 / 箭头 / 曲度 / 流速 / 线宽）与图例
    const styleHint = contentEl.createDiv({ cls: "fy-nroute-hint" });
    const syncStyleHint = () => {
      const desc = ROUTE_PRESETS[this.style]?.desc ?? "";
      styleHint.setText(
        `风格 = 语义预设：${desc}。它决定新建路线的默认笔刷（线型 / 箭头 / 曲度 / 流速 / 线宽）与图例配色；建好后可在属性面板的「外观」页换成任意笔刷。`
      );
    };
    styleSel.onchange = () => {
      this.style = styleSel.value;
      syncStyleHint();
    };
    syncStyleHint();

    const row3 = contentEl.createDiv({ cls: "fy-optrow" });
    row3.createSpan({ text: "挂靠分组" });
    const layerSel = row3.createEl("select", { cls: "fy-role-select" });
    const none = layerSel.createEl("option", { text: "（不挂靠）" });
    none.value = "";
    for (const n of this.opts.layerNames) {
      const o = layerSel.createEl("option", { text: n });
      o.value = n;
    }
    layerSel.value = this.layer;
    if (this.layer) layerSel.title = "已按停靠点共同所在的分组预填；可改";
    layerSel.onchange = () => (this.layer = layerSel.value);

    const row4 = contentEl.createDiv({ cls: "fy-optrow" });
    row4.createSpan({ text: "年代" });
    const spanI = row4.createEl("input", { cls: "fy-pick-input", attr: { placeholder: "如 208 或 208-11..209（可空）" } });
    spanI.value = this.span;
    spanI.oninput = () => (this.span = spanI.value);

    // 站列表
    const listTitle = contentEl.createDiv({ cls: "fy-nroute-stops-title" });
    const renderStops = () => {
      listTitle.setText(`停靠 ${this.stops.length} 站（按顺序）`);
      const list = contentEl.querySelector(".fy-nroute-stops") as HTMLElement | null;
      list?.remove();
      const el = contentEl.createDiv({ cls: "fy-nroute-stops" });
      this.stops.forEach((st, i) => {
        const row = el.createDiv({ cls: "fy-nroute-stop" });
        row.createSpan({ cls: "fy-nroute-idx", text: String(i + 1) });
        row.createSpan({ cls: "fy-nroute-name", text: st.ref ? `[[${st.ref}]]` : `${st.label}（坐标）` });
        const up = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "↑" });
        up.onclick = () => {
          if (i > 0) [this.stops[i - 1], this.stops[i]] = [this.stops[i], this.stops[i - 1]];
          renderStops();
        };
        const del = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "✕" });
        del.onclick = () => {
          this.stops.splice(i, 1);
          renderStops();
        };
      });
      if (!this.stops.length) el.createDiv({ cls: "fy-pick-empty", text: "还没有站——在地图上点选或 Alt 拖连线" });
    };
    renderStops();

    const btns = contentEl.createDiv({ cls: "fy-pick-btns" });
    const pick = btns.createEl("button", { cls: "fy-btn", text: "＋ 在地图上点选" });
    pick.title = "关闭弹窗，到地图上依次点击各站（标记点=引用，空白处=坐标站），完成后回来";
    pick.onclick = () => {
      this.name = nameI.value;
      this.span = spanI.value;
      this.close();
      this.opts.onPickOnMap();
    };
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "创建路线" });
    ok.onclick = () => {
      this.name = nameI.value;
      this.span = spanI.value;
      if (!this.name.trim()) {
        new Notice("路线还差个名字");
        return;
      }
      if (this.stops.length < 2) {
        new Notice("至少要有 2 站（地图点选或 Alt 连线）");
        return;
      }
      this.opts.onSubmit({
        name: this.name.trim(),
        style: this.style,
        layer: this.layer,
        span: this.span.trim(),
        stops: this.stops,
      });
      this.close();
    };
    setTimeout(() => nameI.focus(), 50);
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 生成路线笔记的 frontmatter 文本（停靠：引用站用 [[..]]，坐标站用 名字 | lat,lng） */
export function routeNoteYaml(d: {
  name: string;
  style: string;
  layer: string;
  span: string;
  stops: SketchStop[];
}): string {
  const lines: string[] = ["---", "类型: 路线", `路线: ${d.name}`];
  lines.push(`风格: ${d.style}`);
  if (d.layer) lines.push(`挂靠: ${d.layer}`);
  if (d.span) lines.push(`存在: ${d.span}`);
  lines.push("停靠:");
  for (const st of d.stops) {
    if (st.ref) lines.push(`  - "[[${st.ref}]]${st.date ? ` | ${st.date}` : ""}"`);
    else lines.push(`  - "${st.label} | ${st.coord![0].toFixed(4)}, ${st.coord![1].toFixed(4)}"`);
  }
  lines.push("---", "", "");
  return lines.join("\n");
}

export type { FangyuRoute };
