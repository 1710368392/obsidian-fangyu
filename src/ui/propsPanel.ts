import { Menu, Modal, Notice, setIcon, TFile } from "obsidian";
import type { App } from "obsidian";
import { FangyuRoute, Place, PlaceStyle, ROUTE_PRESETS } from "../index/placeIndex";
import { DockLayer, OutlineLevels } from "../settings";
import { LEVEL_LABELS } from "../settings";
import { NewIconModal } from "./newIconModal";
import { IconPickerModal } from "./iconPickerModal";
import { NewRouteModal, SketchStop, routeNoteYaml } from "./newRouteModal";
import { NewPlaceModal, NewPlaceData } from "./newPlaceModal";
import { PickPlacesModal } from "./pickPlacesModal";
import { setFieldLine, moveListBlockItem } from "../ai/extract";
import { customIconList, iconDef, iconLabel, iconNamesAll, iconPath, setCustomIcons } from "../map/icons";
import { formatSpan, formatYear } from "../geo/year";
import type FangyuPlugin from "../main";
import type { ToolDock } from "./toolDock";
import type { LayerPanel } from "./layerPanel";

const PALETTE = ["#378ADD", "#BA7517", "#1D9E75", "#D4537E", "#7F77DD", "#D85A30", "#0F6E56", "#993C1D"];
const uid = (prefix: string) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** 属性面板 / 图标库 / 新建层与标点菜单：只通过 host 反查视图与另外两个 UI 模块。 */
export interface PropsPanelHost {
  afterLayerMembershipChange(): void;
  app: App;
  canvas: HTMLCanvasElement;
  colorOf(name: string): string;
  connectMode: boolean;
  createPlace(lat: number, lng: number, d: NewPlaceData): Promise<string>;
  dock: ToolDock;
  ensureLayerNamed(name: string): DockLayer | null;
  hierarchyLevels(): [string[], string[], string[]];
  invalidate(): void;
  layerOf(p: Place): DockLayer | null;
  mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null;
  mapPickBarEl: HTMLElement | null;
  mapWrap: HTMLElement;
  panel: LayerPanel;
  plugin: FangyuPlugin;
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  refresh(): void;
  routeColor(r: FangyuRoute): string;
  selectedLayerId: string | null;
  selectedRoutePath: string | null;
  setYear(y: number | null): void;
  sketchStops: SketchStop[] | null;
  stopsPick: boolean;
  updateStatus(force?: boolean): void;
  writeRaw(path: string, raw: string): Promise<void>;
}

export class PropsPanel {
  constructor(private host: PropsPanelHost) {}

  iconOptsForModal() {
    return {
      iconChoices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      onCreateIcon: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
    };
  }

  /** 新建图标（图标库 / 新建地点里的「＋」都走这里）→ 回到新图标的 id */
  openNewIcon(initialName: string, done: (id: string) => void, onCancel?: () => void) {
    new NewIconModal(this.host.app, {
      initialName,
      onCancel,
      onSubmit: (d) => {
        const st = this.host.plugin.settings;
        const id = uid("CI");
        st.customIcons = [...(st.customIcons ?? []), { id, name: d.name, d: d.d, vb: d.vb }];
        setCustomIcons(st.customIcons);
        void this.host.plugin.saveSettings();
        this.host.dock!.refreshToolBody("icons");
        this.host.invalidate();
        done(id);
      },
    }).open();
  }

  /** 「图标库」面板：内置 + 自定义，末尾一个「＋」新建；右键自定义图标可删 */
  renderIconLib(container: HTMLElement) {
    container.empty();
    container.createDiv({
      cls: "fy-muted",
      text: "内置图标在前、自定义在后。右键自定义图标可删除；新图标也可以在「新建地点」的图标格里点 ＋ 新建。",
    });
    const grid = container.createDiv({ cls: "fy-icon-grid fy-iconlib" });
    const customIds = new Set(customIconList().map((c) => c.id));
    for (const key of iconNamesAll()) {
      const tile = grid.createEl("button", { cls: "fy-icon-tile" });
      const def = iconDef(key);
      if (def) {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${def.vb} ${def.vb}`);
        svg.setAttribute("class", "fy-icon-tile-svg");
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", def.d);
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        tile.appendChild(svg);
      }
      tile.createSpan({ cls: "fy-icon-tile-lbl", text: iconLabel(key) });
      tile.title = `${iconLabel(key)} · ${key}`;
      if (customIds.has(key)) {
        tile.addEventListener("contextmenu", (ev) => {
          ev.preventDefault();
          const st = this.host.plugin.settings;
          st.customIcons = (st.customIcons ?? []).filter((c) => c.id !== key);
          setCustomIcons(st.customIcons);
          void this.host.plugin.saveSettings();
          this.host.invalidate();
          this.renderIconLib(container);
          new Notice(`已删除图标「${iconLabel(key)}」；用到它的标点会退回分组推导的图标`);
        });
      }
    }
    const add = grid.createEl("button", { cls: "fy-icon-tile is-add" });
    add.createSpan({ cls: "fy-icon-tile-none", text: "＋" });
    add.createSpan({ cls: "fy-icon-tile-lbl", text: "新建" });
    add.title = "新建图标（粘贴或导入 SVG）";
    add.onclick = () => this.openNewIcon("", () => this.renderIconLib(container));
  }

  /** 属性面板 · 路线模式：外观（风格 / 挂靠）+ 站序。
   *  坐标归地图、年代归轨道——这里只读，不给第二处编辑入口。 */
  renderRouteProps(container: HTMLElement, r: FangyuRoute) {
    const head = container.createDiv({ cls: "fy-props-head" });
    const sw = head.createDiv({ cls: "fy-route-swatch" });
    sw.style.background = this.host.routeColor(r);
    head.createSpan({ cls: "fy-props-title", text: r.name });
    head.createSpan({ cls: "fy-props-n", text: `${r.stops.length} 站` });

    const row = (label: string) => {
      const el = container.createDiv({ cls: "fy-optrow fy-props-row" });
      el.createSpan({ cls: "fy-props-label", text: label });
      return el;
    };

    const styleRow = row("风格");
    const sel = styleRow.createEl("select", { cls: "fy-props-select" });
    const keys = Object.keys(ROUTE_PRESETS);
    if (r.style && !keys.includes(r.style)) keys.unshift(r.style);
    for (const k of keys) sel.createEl("option", { text: k, value: k });
    sel.value = r.style;
    sel.title = "线型预设（曲度 / 虚实 / 箭头 / 流速 / 线宽一起换）";
    sel.onchange = () => void this.writeRouteField(r.path, ["风格", "style"], sel.value);

    const layRow = row("挂靠");
    const lsel = layRow.createEl("select", { cls: "fy-props-select" });
    lsel.createEl("option", { text: "不挂靠", value: "" });
    for (const l of [...this.host.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      lsel.createEl("option", { text: l.name, value: l.name });
    }
    if (r.layer && !this.host.plugin.settings.layers.some((l) => l.name === r.layer)) {
      lsel.createEl("option", { text: r.layer, value: r.layer });
    }
    lsel.value = r.layer ?? "";
    lsel.title = "挂到哪个分组；显隐与颜色默认跟随那一层";
    lsel.onchange = () => void this.writeRouteField(r.path, ["挂靠", "layer"], lsel.value || null);

    const spanRow = row("年代");
    spanRow.createSpan({ cls: "fy-props-ro", text: formatSpan(r.start, r.end) || "无" });
    spanRow.title = "改区间请到「轨道」面板拖这条线";

    // 交战演出摘要（只读：要改去笔记的 `交战:`）
    if (r.engagements?.length) {
      container.createDiv({ cls: "fy-props-sec", text: "交战 · 拖播放头看演出" });
      for (const eng of r.engagements) {
        const txt = eng.sides
          .map((s) => {
            const from = s.path[0]?.name ?? "?";
            const to = s.path[s.path.length - 1]?.name ?? "?";
            const r0 = s.outcome === "lose" ? "败" : s.outcome === "win" ? "胜" : "和";
            const leg = from === to ? from : `${from}→${to}`;
            return `${s.name} ${leg} ${formatYear(s.start)}–${formatYear(s.end)} ${r0}`;
          })
          .join("  ⚔  ");
        container.createDiv({ cls: "fy-eng-line", text: txt });
      }
    }

    container.createDiv({ cls: "fy-props-sec", text: "站点 · 拖动改顺序" });
    r.stops.forEach((st, i) => {
      const el = container.createDiv({ cls: "fy-stop-row" });
      el.draggable = true;
      el.createSpan({ cls: "fy-stop-grip", text: "⋮⋮" });
      el.createSpan({ cls: "fy-stop-i", text: String(i + 1) });
      el.createSpan({ cls: "fy-stop-n", text: st.name });
      if (st.date) el.createSpan({ cls: "fy-stop-d", text: st.date });
      el.ondragstart = (ev) => {
        this.host.panel!.dragStopIdx = i;
        ev.dataTransfer?.setData("text/plain", String(i));
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
        el.addClass("is-dragging");
      };
      el.ondragend = () => {
        el.removeClass("is-dragging");
        this.clearStopDropMarks();
      };
      el.ondragover = (ev) => {
        if (this.host.panel!.dragStopIdx == null || this.host.panel!.dragStopIdx === i) return;
        ev.preventDefault();
        const rect = el.getBoundingClientRect();
        const after = ev.clientY - rect.top > rect.height / 2;
        this.clearStopDropMarks();
        el.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      el.ondrop = (ev) => {
        ev.preventDefault();
        const from = this.host.panel!.dragStopIdx;
        this.clearStopDropMarks();
        if (from == null || from === i) return;
        const rect = el.getBoundingClientRect();
        const after = ev.clientY - rect.top > rect.height / 2;
        // moveListBlockItem 的 to 是「移除之后」的下标
        const adj = from < i ? i - 1 : i;
        this.moveStop(r.path, from, after ? adj + 1 : adj);
      };
    });
  }

  clearStopDropMarks() {
    this.host.mapWrap
      .querySelectorAll(".fy-stop-row.is-drop-before, .fy-stop-row.is-drop-after")
      .forEach((n) => n.classList.remove("is-drop-before", "is-drop-after"));
  }

  /** 改路线笔记（行级/块级），改完重建索引并刷新三处 */
  async patchRouteNote(path: string, fn: (raw: string) => string, label?: string) {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.host.app.vault.read(f);
    const next = fn(raw);
    if (next === raw) return;
    await this.host.app.vault.modify(f, next);
    if (label) this.host.pushOp(label, () => this.host.writeRaw(path, raw), () => this.host.writeRaw(path, next));
    await this.host.plugin.rebuildIndex();
    this.host.panel!.renderLayers();
    this.host.dock!.refreshToolBody("props");
    this.host.invalidate();
  }

  /** 路线停靠块的结构化编辑：append/remove/update 返回 null 时绝不落盘。
   *  与 patchRouteNote 的区别是给调用方一个「成功/格式不支持」的布尔值。 */
  async editRouteNote(
    path: string,
    fn: (raw: string) => string | null,
    label?: string
  ): Promise<boolean> {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return false;
    const raw = await this.host.app.vault.read(f);
    const next = fn(raw);
    if (next == null || next === raw) return false;
    await this.host.app.vault.modify(f, next);
    if (label) this.host.pushOp(label, () => this.host.writeRaw(path, raw), () => this.host.writeRaw(path, next));
    await this.host.plugin.rebuildIndex();
    this.host.panel!.renderLayers();
    this.host.dock!.refreshToolBody("props");
    this.host.invalidate();
    return true;
  }

  writeRouteField(path: string, keys: string[], value: string | null, label?: string) {
    return this.patchRouteNote(path, (raw) => setFieldLine(raw, keys, value), label ?? `路线 · ${keys[0]}`);
  }

  moveStop(path: string, from: number, to: number) {
    void this.patchRouteNote(path, (raw) =>
      moveListBlockItem(raw, ["停靠", "途经", "stops", "路线点", "站点"], from, to), "调整站序"
    );
  }

  /** 「属性」面板：选中层的样式工作台（形状/颜色/大小/字号/描边/不透明度）。
   *  单独成面板而不是塞进图层行，是为了让层列表永远保持单行干净（方案 A）。 */
  renderPropsBody(container: HTMLElement) {
    container.empty();
    // 选中路线时切「路线模式」：外观 + 归属 + 站序（坐标归地图、时间归轨道）
    const r = this.host.selectedRoutePath
      ? this.host.plugin.index.routes.find((x) => x.path === this.host.selectedRoutePath) ?? null
      : null;
    if (r) {
      this.renderRouteProps(container, r);
      return;
    }
    const s = this.host.plugin.settings;
    const l = this.host.selectedLayerId ? s.layers.find((x) => x.id === this.host.selectedLayerId) ?? null : null;
    if (!l) {
      container.createDiv({
        cls: "fy-muted",
        text: "在「分组」里选中一层，这里改它的样式：形状 / 颜色 / 大小 / 字号 / 描边 / 不透明度",
      });
      return;
    }
    const head = container.createDiv({ cls: "fy-props-head" });
    head.appendChild(this.host.panel!.layerThumb(l));
    head.createSpan({ cls: "fy-props-title", text: l.name });

    // 改完统一收口：落盘 + 列表缩略图跟着变 + 画布重绘
    const commit = () => {
      void this.host.plugin.saveSettings();
      this.host.panel!.renderLayers();
      this.host.invalidate();
      this.host.dock!.refreshToolBody("props");
    };
    const row = (label: string) => {
      const r = container.createDiv({ cls: "fy-optrow fy-props-row" });
      r.createSpan({ cls: "fy-props-label", text: label });
      return r;
    };

    // 形状
    const shapeRow = row("形状").createDiv({ cls: "fy-props-seg" });
    for (const sh of ["circle", "square", "diamond", "triangle"] as const) {
      const b = shapeRow.createEl("button", {
        cls: "fy-props-shape" + ((l.style.shape ?? "circle") === sh ? " is-on" : ""),
        attr: { "aria-label": sh },
      });
      const g = b.createDiv({ cls: "fy-shape-g fy-props-shape-g is-" + sh });
      b.title = sh;
      b.onclick = () => {
        l.style.shape = sh;
        commit();
      };
    }

    // 颜色（PALETTE 八色 + 「自动」= 清掉自定义色，回落到按类型配色）
    const swRow = row("颜色").createDiv({ cls: "fy-props-sw" });
    const auto = swRow.createEl("button", {
      cls: "fy-props-auto" + (l.style.color ? "" : " is-on"),
      text: "自动",
    });
    auto.title = "自动（按类型配色）";
    auto.onclick = () => {
      delete l.style.color;
      commit();
    };
    for (const c of PALETTE) {
      const b = swRow.createEl("button", { cls: "fy-props-color" + (l.style.color === c ? " is-on" : "") });
      b.style.background = c;
      b.title = c;
      b.onclick = () => {
        l.style.color = c;
        commit();
      };
    }

    // 大小（点半径；聚合气泡与标记同吃）
    const sizeRow = row("大小");
    const size = sizeRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "3", max: "14", step: "1" } });
    size.value = String(l.style.size ?? 6);
    const sizeVal = sizeRow.createSpan({ cls: "fy-props-val", text: String(l.style.size ?? 6) });
    size.oninput = () => {
      l.style.size = Number(size.value);
      sizeVal.setText(size.value);
      this.host.invalidate();
    };
    size.onchange = () => commit();

    // 字号（聚合气泡上的地名；缺省 12）
    const fontRow = row("字号");
    const font = fontRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "9", max: "18", step: "1" } });
    font.value = String(l.style.labelSize ?? 12);
    const fontVal = fontRow.createSpan({ cls: "fy-props-val", text: String(l.style.labelSize ?? 12) });
    font.oninput = () => {
      l.style.labelSize = Number(font.value);
      fontVal.setText(font.value);
      this.host.invalidate();
    };
    font.onchange = () => commit();

    // 描边（圈外一道白边，深底图上才分得清）
    const strokeRow = row("描边");
    const sw = strokeRow.createDiv({ cls: "fy-switch" + (l.style.stroke !== false ? " on" : "") });
    sw.title = "标记外圈白描边";
    sw.onclick = () => {
      l.style.stroke = l.style.stroke === false;
      commit();
    };

    // 路线随播放头生长（本组挂靠的线，配合轨道拖播放头就是“演变动画”）
    const traceRow = row("路线");
    const traceSw = traceRow.createDiv({ cls: "fy-switch" + (l.routeTrace ? " on" : "") });
    traceSw.title = "本组挂靠的路线随播放头生长（拖轨道或播放时线一点点画出来）";
    traceSw.onclick = () => {
      l.routeTrace = !l.routeTrace;
      commit();
    };

    // 不透明度（与顶部条同一字段，两处都可改——PS 的 Properties 也是）
    const opRow = row("不透明");
    const op = opRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "0", max: "100", step: "1" } });
    op.value = String(Math.round(l.alpha * 100));
    const opVal = opRow.createSpan({ cls: "fy-props-val", text: `${Math.round(l.alpha * 100)}%` });
    op.oninput = () => {
      l.alpha = Number(op.value) / 100;
      opVal.setText(`${op.value}%`);
      this.host.invalidate();
    };
    op.onchange = () => commit();
  }

  /** 通用小输入弹窗（新建/重命名图层、命名收编等） */
  openTinyPrompt(title: string, label: string, initial: string, cb: (v: string) => void) {
    const m = new Modal(this.host.app);
    const el = m.contentEl;
    el.addClass("fy-tinyprompt");
    el.createEl("div", { cls: "fy-pick-title", text: title });
    const row = el.createDiv({ cls: "fy-optrow" });
    row.createSpan({ text: label });
    const input = row.createEl("input", { cls: "fy-pick-input" });
    input.value = initial;
    const btns = el.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => m.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "确定" });
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      m.close();
      cb(v);
    };
    ok.onclick = submit;
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") submit();
    });
    m.open();
    setTimeout(() => input.focus(), 50);
  }

  /** 进入地图点选模式：顶部提示条 + 十字光标，点一下回调经纬度（WGS-84） */
  enterMapPick(hint: string, cb: (lng: number, lat: number) => void) {
    this.exitMapPick();
    this.host.mapPick = { hint, cb };
    const bar = this.host.dock!.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    bar.createSpan({ text: `${hint} · 点击地图 · Esc 取消` });
    const cancel = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.exitMapPick();
    this.host.mapPickBarEl = bar;
    this.host.canvas.addClass("is-picking");
  }

  exitMapPick() {
    this.host.mapPick = null;
    this.host.mapPickBarEl?.remove();
    this.host.mapPickBarEl = null;
    this.host.canvas.removeClass("is-picking");
  }

  /** 新建路线弹窗（Alt 连线 / 面板新建共用）。pickOnMap 模式下完成点选会带着站回来 */
  openNewRoute(initialStops?: SketchStop[]) {
    this.host.sketchStops = initialStops ?? [];
    const layerNames = this.host.plugin.settings.layers.map((l) => l.name);
    const reopen = () => this.openNewRoute();
    new NewRouteModal(this.host.app, {
      initialStops: this.host.sketchStops,
      layerNames,
      onPickOnMap: () => {
        // 关弹窗 → 地图点选建线模式（点击标记=引用站，空白=坐标站）
        new Notice("依次点击各站：标记点 = 引用笔记，空白处 = 坐标站");
        this.enterStopsPick();
      },
      onSubmit: (d) => void this.createRouteNote(d),
    }).open();
  }

  /** 点选建线模式：独立于 enterMapPick（要区分标记/空白并支持多站） */
  /** ⌇ 连线模式（16 号底栏工具）：下一次点击两个标记即建线，等价于 Alt 拖线 */
  enterConnectMode() {
    this.host.connectMode = !this.host.connectMode;
    if (this.host.connectMode) new Notice("连线模式：在地图上点第一个标记（Esc 退出）");
    this.host.updateStatus(true);
  }

  enterStopsPick() {
    this.exitMapPick();
    this.host.stopsPick = true;
    this.host.sketchStops = this.host.sketchStops ?? [];
    const bar = this.host.dock!.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    const update = () => bar.querySelector(".fy-pickbar-n")?.setText(String(this.host.sketchStops?.length ?? 0));
    bar.createSpan({ text: "点选停靠站 · 已选 " });
    bar.createSpan({ cls: "fy-pickbar-n", text: "0" });
    bar.createSpan({ text: " 站 · Esc 结束" });
    const done = bar.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "完成" });
    done.onclick = () => {
      this.exitStopsPick();
      this.openNewRoute(this.host.sketchStops ?? []);
    };
    this.host.mapPickBarEl = bar;
    this.host.canvas.addClass("is-picking");
    update();
    void update;
  }

  exitStopsPick() {
    this.host.stopsPick = false;
    this.host.mapPickBarEl?.remove();
    this.host.mapPickBarEl = null;
    this.host.canvas.removeClass("is-picking");
  }

  /** 生成路线笔记（停靠用 [[引用]] / 内联坐标），写盘后重建索引并打开它 */
  async createRouteNote(d: { name: string; style: string; layer: string; span: string; stops: SketchStop[] }) {
    const folder = (this.host.plugin.settings.newNoteFolder || "地图场景").replace(/\/$/, "");
    if (folder && !(await this.host.app.vault.adapter.exists(folder))) {
      await this.host.app.vault.adapter.mkdir(folder);
    }
    const safe = d.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "未命名路线";
    let path = folder ? `${folder}/${safe}.md` : `${safe}.md`;
    let i = 2;
    while (await this.host.app.vault.adapter.exists(path)) {
      path = folder ? `${folder}/${safe} ${i++}.md` : `${safe} ${i++}.md`;
    }
    await this.host.app.vault.create(path, routeNoteYaml(d));
    await new Promise((r) => window.setTimeout(r, 260));
    await this.host.plugin.rebuildIndex();
    this.host.dock!.refreshToolBody("routes");
    this.host.invalidate();
    new Notice(`已创建路线「${d.name}」（${d.stops.length} 站）`);
  }

  /** PS 式新建（空）图层：直接建出来，名字行内全选待改（默认「新建图层 N」） */
  addLayer(cb?: (l: DockLayer) => void) {
    const s = this.host.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
    const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
    const l: DockLayer = {
      id: uid("L"),
      name,
      order: maxOrder + 1,
      filter: {},
      style: {},
      alpha: 1,
      hidden: false,
      locked: false,
    };
    s.layers.push(l);
    this.host.selectedLayerId = l.id;
    this.host.panel!.editingLayerId = l.id;
    void this.host.plugin.saveSettings();
    this.host.panel!.renderLayers();
    this.host.invalidate();
    cb?.(l);
  }

  /** 「建层收编」：新建层并直接装成员（名字同样行内可改） */
  addLayerWithMembers(paths: string[]) {
    const s = this.host.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
    const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
    const l: DockLayer = {
      id: uid("L"),
      name,
      order: maxOrder + 1,
      filter: {},
      style: {},
      alpha: 1,
      hidden: false,
      locked: false,
      members: paths,
    };
    s.layers.push(l);
    this.host.selectedLayerId = l.id;
    this.host.panel!.editingLayerId = l.id;
    void this.host.plugin.saveSettings();
    this.host.afterLayerMembershipChange();
  }

  renameLayerInline(id: string) {
    this.host.panel!.editingLayerId = id;
    this.host.panel!.renderLayers();
  }

  // ---------- 右键标点：换层 / 建层 ----------

  /** 右键落在标点上时给的菜单：给它换层，或建一个包含它的新层。
   *  「添加到…」的候选列表是自绘浮层——Obsidian 的 Menu 没有子菜单 API，
   *  所以复用 .menu 的原生外观，hover 时贴在菜单右侧展开。 */
  showPlaceMenu(p: Place, ev: MouseEvent) {
    const cur = this.host.layerOf(p);
    const menu = new Menu();
    // 标题 + 元信息：右键时先确认没点错点
    menu.addItem((i) => i.setTitle(p.label || p.title).setIcon("map-pin").setIsLabel(true));
    const meta = [
      cur ? cur.name : "未收纳",
      formatSpan(p.start, p.end) || "无年代",
      `${p.lat.toFixed(2)}, ${p.lng.toFixed(2)}`,
    ].join(" · ");
    menu.addItem((i) => i.setTitle(meta).setIsLabel(true));
    menu.addSeparator();

    menu.addItem((i) =>
      i
        .setTitle("打开笔记")
        .setIcon("file-text")
        .onClick(() => this.openPlaceNote(p))
    );
    menu.addSeparator();

    // 归属：加 / 移出 / 新建。移出只在「成员表里真有它」时出现——
    // 规则命中的点移不走，给个假按钮只会让人困惑
    menu.addItem((i) => i.setTitle("添加到…").setIcon("corner-down-right"));
    if (cur?.members?.includes(p.path)) {
      menu.addItem((i) =>
        i
          .setTitle(`从此分组移出（${cur.name}）`)
          .setIcon("corner-up-left")
          .onClick(() => this.removeFromLayer(p, cur))
      );
    }
    menu.addItem((i) =>
      i
        .setTitle("新建分组（含此标点）")
        .setIcon("folder-plus")
        .onClick(() => {
          this.addLayerWithMembers([p.path]);
          new Notice(`已新建分组，放入「${p.label || p.title}」`);
        })
    );
    menu.addSeparator();

    // 呈现
    menu.addItem((i) =>
      i
        .setTitle(p.icon ? `设置图标…（当前 ${iconLabel(p.icon)}）` : "设置图标…")
        .setIcon("palette")
        .onClick(() => this.pickIconFor(p))
    );
    if (p.start != null) {
      const y = p.start;
      menu.addItem((i) =>
        i
          .setTitle(`跳到 ${formatYear(y)} 年`)
          .setIcon("calendar-clock")
          .onClick(() => {
            this.host.setYear(y);
            new Notice(`时间轴 → ${formatYear(y)}`);
          })
      );
    }
    menu.addSeparator();

    menu.addItem((i) =>
      i
        .setTitle("复制坐标")
        .setIcon("clipboard")
        .onClick(() => {
          void navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
          new Notice("已复制坐标");
        })
    );
    menu.addItem((i) =>
      i
        .setTitle("复制为 Markdown 行")
        .setIcon("text")
        .onClick(() => this.copyPlaceLine(p))
    );

    // 删除（系统回收站，可恢复）——与图层面板行右键同一条路
    if (!(p.label && p.title && p.label !== p.title)) {
      menu.addSeparator();
      menu.addItem((i) =>
        i
          .setTitle("删除（移入系统回收站）")
          .setIcon("trash-2")
          .onClick(() => void this.host.panel!.trashPlace(p))
      );
    }

    menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    this.wireLayerFlyout(p, menu);
  }

  /** 在右侧新标签打开这颗标点的笔记 */
  openPlaceNote(p: Place) {
    const f = this.host.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) {
      new Notice("找不到这篇笔记（可能已被移动或删除）");
      return;
    }
    void this.host.app.workspace.getLeaf("tab").openFile(f);
  }

  /** 从成员表里摘掉。规则命中的点摘了还会回来，如实提示。 */
  removeFromLayer(p: Place, l: DockLayer) {
    if (!l.members?.length) return;
    l.members = l.members.filter((x) => x !== p.path);
    this.host.afterLayerMembershipChange();
    const still = this.host.layerOf(p);
    if (still?.id === l.id) {
      new Notice(`已从「${l.name}」的成员表移出，但它符合这层的规则，仍然归这里`);
    } else {
      new Notice(`已从「${l.name}」移出`);
    }
  }

  /** 给单个标点选图标 → 行级改写 `图标:`（「无」= 删掉这行，回落到分组推导） */
  pickIconFor(p: Place) {
    new IconPickerModal(this.host.app, {
      current: p.icon ?? "",
      choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      onCreate: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
      onPick: (id) => void this.setPlaceIcon(p, id),
    }).open();
  }

  async setPlaceIcon(p: Place, iconId: string) {
    const f = this.host.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) return;
    const raw = await this.host.app.vault.read(f);
    const next = setFieldLine(raw, ["图标", "icon"], iconId ? iconId : null);
    if (next !== raw) await this.host.app.vault.modify(f, next);
    await this.host.plugin.rebuildIndex();
    this.host.refresh();
    this.host.invalidate();
    new Notice(iconId ? `图标已设为「${iconLabel(iconId)}」` : "已改回按分组推导图标");
  }

  /** 摘进正文用的一行：名称 · 年代 · 所属地 · 坐标 · 链接 */
  copyPlaceLine(p: Place) {
    const parts = [`- ${p.label || p.title}`];
    const span = formatSpan(p.start, p.end);
    if (span) parts.push(span);
    if (p.hierarchy) parts.push(p.hierarchy);
    parts.push(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
    parts.push(`[[${p.path}|${p.title}]]`);
    void navigator.clipboard.writeText(parts.join(" · "));
    new Notice("已复制 Markdown 行");
  }

  /** 给刚弹出的菜单挂 hover 浮层：等一帧菜单进 DOM，再找「添加到…」那一行当锚点 */
  wireLayerFlyout(p: Place, menu: Menu) {
    window.requestAnimationFrame(() => {
      const menus = Array.from(document.body.querySelectorAll(".menu")) as HTMLElement[];
      const host = menus[menus.length - 1];
      if (!host) return;
      const anchor = Array.from(host.querySelectorAll(".menu-item")).find((el) =>
        (el.textContent || "").includes("添加到")
      ) as HTMLElement | undefined;
      if (!anchor) return;

      let fly: HTMLElement | null = null;
      let timer = 0;
      const drop = () => {
        window.clearTimeout(timer);
        fly?.remove();
        fly = null;
      };
      const hideSoon = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(drop, 180);
      };
      const show = () => {
        window.clearTimeout(timer);
        if (fly) return;
        fly = this.buildLayerFlyout(p, () => { drop(); menu.hide(); });
        document.body.appendChild(fly);
        const r = anchor.getBoundingClientRect();
        const w = fly.offsetWidth || 170;
        const h = fly.offsetHeight || 200;
        // 右侧放不下就翻到左边，纵向不出视口
        let x = r.right + 2;
        if (x + w > window.innerWidth - 6) x = Math.max(6, r.left - w - 2);
        fly.style.left = `${x}px`;
        fly.style.top = `${Math.max(6, Math.min(r.top - 4, window.innerHeight - h - 6))}px`;
        fly.addEventListener("mouseenter", () => window.clearTimeout(timer));
        fly.addEventListener("mouseleave", hideSoon);
      };

      anchor.addEventListener("mouseenter", show);
      anchor.addEventListener("mouseleave", hideSoon);
      anchor.addEventListener("click", show);

      // 菜单本身关掉时浮层跟着走（菜单被移除 = 用户点了别处）
      const obs = new MutationObserver(() => {
        if (!document.body.contains(host)) {
          drop();
          obs.disconnect();
        }
      });
      obs.observe(document.body, { childList: true });
    });
  }

  /** 「添加到…」的候选列表：当前所有层（栈序）+ 最底下「新建图层」 */
  buildLayerFlyout(p: Place, onDone: () => void): HTMLElement {
    const s = this.host.plugin.settings;
    const cur = this.host.layerOf(p);
    const el = document.createElement("div");
    el.className = "menu fy-layer-flyout";
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    for (const l of layers) {
      const item = el.createDiv({ cls: "menu-item" });
      const dot = item.createDiv({ cls: "fy-fly-dot" });
      dot.style.background = l.style.color || this.host.colorOf(l.filter.type || l.name);
      item.createSpan({ cls: "fy-fly-name", text: l.name });
      if (cur?.id === l.id) item.createSpan({ cls: "fy-fly-cur", text: "当前" });
      item.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onDone();
        this.assignPlaceToLayer(p, l.id);
      };
      el.appendChild(item);
    }
    if (layers.length) el.createDiv({ cls: "fy-fly-sep" });
    const mk = el.createDiv({ cls: "menu-item" });
    setIcon(mk, "plus");
    mk.createSpan({ cls: "fy-fly-name", text: "新建图层…" });
    mk.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onDone();
      this.addLayerWithMembers([p.path]);
      new Notice(`已新建分组，放入「${p.label || p.title}」`);
    };
    el.appendChild(mk);
    return el;
  }

  /** 把一个标点挂到指定层：先从别的层的成员表摘掉（一个点只留一份成员归属），
   *  再写进目标层。规则命中的层不受成员表影响——B1 上层优先仍是最终裁判，
   *  所以可能出现「记进去了但画面上还在上层」，这时如实提示。 */
  assignPlaceToLayer(p: Place, layerId: string) {
    const s = this.host.plugin.settings;
    const target = s.layers.find((x) => x.id === layerId);
    if (!target) return;
    for (const l of s.layers) {
      if (l.id !== layerId && l.members?.length) l.members = l.members.filter((x) => x !== p.path);
    }
    const mem = new Set(target.members || []);
    mem.add(p.path);
    target.members = [...mem];
    this.host.afterLayerMembershipChange();
    const now = this.host.layerOf(p);
    if (now && now.id !== layerId) {
      new Notice(`已记入「${target.name}」，但上层「${now.name}」的规则优先，画面上仍归它`);
    } else {
      new Notice(`已加入分组「${target.name}」`);
    }
  }

  /** 引入已有标点：勾选列表 → members */
  importPlacesToLayer(id: string) {
    const l = this.host.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new PickPlacesModal(this.host.app, {
      layerName: l.name,
      places: this.host.plugin.index.places,
      already: new Set(l.members ?? []),
      onConfirm: (paths) => {
        l.members = paths;
        void this.host.plugin.saveSettings();
        this.host.afterLayerMembershipChange();
        new Notice(`「${l.name}」已收纳 ${paths.length} 篇`);
      },
    }).open();
  }

  /** 在选中层创建标点：先点地图选位置（顶部提示条），再弹新建表单（预填层名），
   *  落盘后把笔记收进 members——新层无规则也立刻能看到这个点。 */
  createPlaceInLayer(id: string) {
    const l = this.host.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new Notice("点地图选一个位置（Esc 取消）");
    this.enterMapPick("点选新标点位置", (lng, lat) => {
      const layers = [...new Set([l.name, ...this.host.plugin.index.stats.layers.map((x) => x.name)])];
      new NewPlaceModal(this.host.app, {
        lat,
        lng,
        layers,
        defaultLayer: l.name,
        hierarchyLevels: this.host.hierarchyLevels(),
        ...this.iconOptsForModal(),
        onSubmit: (d) =>
          void this.host.createPlace(lat, lng, d).then((path) => {
            // 弹窗里现场新建的层，落盘后再把这篇收进成员表
            const ll = this.host.ensureLayerNamed(d.layer);
            if (!ll) return;
            ll.members = [...new Set([...(ll.members ?? []), path])];
            this.host.afterLayerMembershipChange();
          }),
      }).open();
    });
  }

  /** 成员/层集合变化后的统一收尾 */

}
