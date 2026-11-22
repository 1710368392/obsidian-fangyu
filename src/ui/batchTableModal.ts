/**
 * 点表 / 路线表 · 全量批量编辑面板。
 *
 * 只读部分：行模型 + 筛选/排序 + 虚拟滚动（一万点只渲染可视行）。
 * 写入部分：预览（逐行旧值 → 新值）→ 逐文件重读冲突检测 → 只改目标字段
 * → 写完重读校验 → 整批一条撤销。
 */

import { App, Modal, Notice, TFile } from "obsidian";
import type FangyuPlugin from "../main";
import { allRouteBrushes, routeBrushById } from "../index/routeBrushes";
import { ROUTE_PRESETS } from "../index/placeIndex";
import { flattenLanes, normalizePlaceKey, parseLanes } from "../core/scene/lanes";
import {
  allSelected,
  buildPlaceRows,
  buildRouteRows,
  EMPTY_FILTER,
  filterPlaceRows,
  filterRouteRows,
  selectAllKeys,
  sortPlaceRows,
  sortRouteRows,
  toggleSelection,
  uniqueValues,
  type FilterState,
  type PlaceRow,
  type RouteRow,
  type SortState,
} from "../batch/rowModel";
import type { PlaceChangeSet, RouteChangeSet } from "../batch/patchNotes";
import { buildPlaceChange as buildPlaceChangeSet, buildRouteChange as buildRouteChangeSet } from "../batch/changeSet";
import {
  applyPreview,
  previewBatch,
  restoreAppliedFiles,
  type ApplyResult,
  type BatchRequest,
  type FileIO,
  type PreviewResult,
  type RowPlan,
} from "../batch/batchApply";
import { styleFangyuModal } from "./modalStyle";
import { applyBatchToEarth } from "../batch/earthBatch";
import { EARTH_PATH } from "../store/earthStore";
import { createNoteBackup } from "../store/noteBackup";

type Tab = "places" | "routes";
type Mode = "edit" | "preview" | "result";

interface Column {
  id: string;
  label: string;
  width: number;
  sortKey?: string;
}

const SEL_W = 34;
const ROW_H = 30;
const PREVIEW_ROW_H = 48;

const PLACE_COLS: Column[] = [
  { id: "sel", label: "", width: SEL_W },
  { id: "name", label: "名称", width: 250, sortKey: "name" },
  { id: "type", label: "类型", width: 90, sortKey: "type" },
  { id: "layer", label: "图层", width: 110, sortKey: "layer" },
  { id: "exists", label: "存在（可点改）", width: 165, sortKey: "exists" },
  { id: "coord", label: "坐标", width: 150, sortKey: "coord" },
  { id: "hasYears", label: "有无年代", width: 78, sortKey: "years" },
  { id: "routeRefs", label: "路线引用", width: 78, sortKey: "routeRefs" },
  { id: "showRefs", label: "演出引用", width: 78, sortKey: "showRefs" },
];

const ROUTE_COLS: Column[] = [
  { id: "sel", label: "", width: SEL_W },
  { id: "name", label: "名称", width: 240, sortKey: "name" },
  { id: "layer", label: "挂靠图层", width: 110, sortKey: "layer" },
  { id: "stops", label: "站数", width: 64, sortKey: "stops" },
  { id: "years", label: "起止年", width: 130, sortKey: "years" },
  { id: "style", label: "风格 / 笔刷", width: 180, sortKey: "style" },
  { id: "missing", label: "缺站数", width: 68, sortKey: "missing" },
  { id: "coordStops", label: "坐标站数", width: 78, sortKey: "coordStops" },
];

interface PlaceForm {
  layerMode: "" | "set";
  layer: string;
  typeMode: "" | "set";
  type: string;
  existsMode: "" | "set" | "clear";
  exists: string;
  colorMode: "" | "set" | "clear";
  color: string;
  shapeMode: "" | "set" | "clear";
  shape: string;
  sizeMode: "" | "set" | "clear";
  size: string;
  opacityMode: "" | "set" | "clear";
  opacity: string;
  labelSizeMode: "" | "set" | "clear";
  labelSize: string;
  iconMode: "" | "set" | "clear";
  icon: string;
  allowCollapse: boolean;
}

interface RouteForm {
  layerMode: "" | "set";
  layer: string;
  styleMode: "" | "set" | "clear";
  style: string;
  brushMode: "" | "set" | "clear";
  brush: string;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

const DEFAULT_PLACE_FORM: PlaceForm = {
  layerMode: "",
  layer: "",
  typeMode: "",
  type: "",
  existsMode: "",
  exists: "",
  colorMode: "",
  color: "",
  shapeMode: "",
  shape: "",
  sizeMode: "",
  size: "",
  opacityMode: "",
  opacity: "",
  labelSizeMode: "",
  labelSize: "",
  iconMode: "",
  icon: "",
  allowCollapse: false,
};

const DEFAULT_ROUTE_FORM: RouteForm = { layerMode: "", layer: "", styleMode: "", style: "", brushMode: "", brush: "" };

function option(value: string, label: string, current: string): string {
  return `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
}

export class BatchTableModal extends Modal {
  private tab: Tab = "places";
  private mode: Mode = "edit";
  private placeFilter: FilterState = { ...EMPTY_FILTER };
  private routeFilter: FilterState = { ...EMPTY_FILTER };
  private placeSort: SortState = { key: "name", dir: "asc" };
  private routeSort: SortState = { key: "name", dir: "asc" };
  private placeSel = new Set<string>();
  private routeSel = new Set<string>();
  private placeRows: PlaceRow[] = [];
  private routeRows: RouteRow[] = [];
  private filtered: (PlaceRow | RouteRow)[] = [];
  private placeForm: PlaceForm = { ...DEFAULT_PLACE_FORM };
  private routeForm: RouteForm = { ...DEFAULT_ROUTE_FORM };
  private scrollEl: HTMLElement | null = null;
  private canvasEl: HTMLElement | null = null;
  private editingKey: string | null = null;
  private editingValue = "";
  private suppressFocus = false;
  private preview: PreviewResult | null = null;
  private result: ApplyResult | null = null;
  private lastOp: unknown = null;
  private previewScrollEl: HTMLElement | null = null;
  private previewCanvasEl: HTMLElement | null = null;
  private formError = "";

  constructor(app: App, private plugin: FangyuPlugin) {
    super(app);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-bt-modal");
    this.titleEl.setText("点表 / 路线表 · 批量编辑");
    this.contentEl.addClass("fy-bt-content");
    this.contentEl.addEventListener("click", (ev) => void this.onClick(ev));
    this.contentEl.addEventListener("change", (ev) => this.onChange(ev));
    this.contentEl.addEventListener("input", (ev) => this.onInput(ev));
    this.contentEl.addEventListener("keydown", (ev) => void this.onKeydown(ev));
    this.contentEl.addEventListener("focusout", (ev) => void this.onFocusOut(ev));
    this.reloadData();
    this.renderAll();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  // ── 数据 ─────────────────────────────────────────────────────────────────

  private reloadData(): void {
    const idx = this.plugin.index;
    const fmOf = (path: string) => {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) return undefined;
      return this.app.metadataCache.getFileCache(f)?.frontmatter;
    };
    const routeRefs = new Map<string, number>();
    const routeSeen = new Map<string, Set<string>>();
    for (const route of idx.routes) {
      const slots = route.stopSlots ?? [];
      for (const s of slots) {
        if (!s.placeId) continue;
        let set = routeSeen.get(s.placeId);
        if (!set) routeSeen.set(s.placeId, (set = new Set()));
        set.add(route.id);
      }
    }
    for (const [k, v] of routeSeen) routeRefs.set(k, v.size);

    const showRefs = new Map<string, number>();
    const placeRefs = idx.places;
    for (const scene of idx.sceneNotes) {
      if (scene.inactive) continue;
      let lanes = this.plugin.showLanesOf(scene.path);
      if (!lanes) lanes = parseLanes(fmOf(scene.path)?.["轨道"] ?? fmOf(scene.path)?.tracks);
      const keys = new Set(flattenLanes(lanes).map((k) => normalizePlaceKey(k, placeRefs)));
      for (const k of keys) {
        if (!k.startsWith("p:")) continue;
        const id = k.slice(2);
        showRefs.set(id, (showRefs.get(id) ?? 0) + 1);
      }
    }

    const ctx = {
      frontmatter: fmOf,
      routeRefs,
      showRefs,
      brushName: (id: string | undefined) => (id ? routeBrushById(id)?.name ?? id : ""),
    };
    this.placeRows = buildPlaceRows(idx.places, ctx);
    this.routeRows = buildRouteRows(idx.routes, ctx);
    // 清理已经不在索引里的选择
    const placeKeys = new Set(this.placeRows.map((r) => r.key));
    const routeKeys = new Set(this.routeRows.map((r) => r.key));
    for (const k of this.placeSel) if (!placeKeys.has(k)) this.placeSel.delete(k);
    for (const k of this.routeSel) if (!routeKeys.has(k)) this.routeSel.delete(k);
  }

  private currentFilter(): FilterState {
    return this.tab === "places" ? this.placeFilter : this.routeFilter;
  }

  private currentSort(): SortState {
    return this.tab === "places" ? this.placeSort : this.routeSort;
  }

  private currentSel(): Set<string> {
    return this.tab === "places" ? this.placeSel : this.routeSel;
  }

  private allRows(): (PlaceRow | RouteRow)[] {
    return this.tab === "places" ? this.placeRows : this.routeRows;
  }

  private computeFiltered(): (PlaceRow | RouteRow)[] {
    if (this.tab === "places") {
      return sortPlaceRows(filterPlaceRows(this.placeRows, this.placeFilter), this.placeSort);
    }
    return sortRouteRows(filterRouteRows(this.routeRows, this.routeFilter), this.routeSort);
  }

  // ── 渲染：编辑态 ─────────────────────────────────────────────────────────

  private renderAll(): void {
    if (this.mode === "preview") return this.renderPreview();
    if (this.mode === "result") return this.renderResult();
    this.renderEdit();
  }

  private renderEdit(): void {
    const rows = this.computeFiltered();
    this.filtered = rows;
    this.contentEl.innerHTML = `
      <div class="fy-bt-tabs">
        <button class="fy-bt-tab${this.tab === "places" ? " on" : ""}" data-act="tab" data-tab="places">点表 · ${this.placeRows.length}</button>
        <button class="fy-bt-tab${this.tab === "routes" ? " on" : ""}" data-act="tab" data-tab="routes">路线表 · ${this.routeRows.length}</button>
        <span class="fy-bt-spacer"></span>
        <button class="fy-bt-btn" data-act="reload" title="重读索引并刷新表格">刷新</button>
      </div>
      ${this.renderFilters()}
      ${this.renderBatchForm()}
      ${this.formError ? `<div class="fy-bt-error">${esc(this.formError)}</div>` : ""}
      <div class="fy-bt-tablewrap">
        <div class="fy-bt-head" style="grid-template-columns:${this.cols().map((c) => c.width + "px").join(" ")};width:${this.totalColWidth()}px">${this.renderHead()}</div>
        <div class="fy-bt-scroll"><div class="fy-bt-canvas" style="width:${this.totalColWidth()}px"></div></div>
      </div>
      <div class="fy-bt-foot">
        <span class="fy-bt-selcount">已选 <b>${this.currentSel().size}</b> 行 · 当前筛选 <b>${rows.length}</b> 行</span>
        <span class="fy-bt-spacer"></span>
        <button class="fy-bt-btn" data-act="clear-sel">清空选择</button>
        <button class="fy-bt-btn primary" data-act="preview">预览写入…</button>
      </div>`;
    this.scrollEl = this.contentEl.querySelector(".fy-bt-scroll");
    this.canvasEl = this.contentEl.querySelector(".fy-bt-canvas");
    this.scrollEl?.addEventListener("scroll", () => this.renderRows());
    const canvas = this.canvasEl;
    if (canvas) canvas.style.height = `${rows.length * ROW_H}px`;
    this.renderRows();
  }

  private cols(): Column[] {
    return this.tab === "places" ? PLACE_COLS : ROUTE_COLS;
  }

  /** 列宽合计：窄窗口下整表横向滚动，不裁掉右边的「演出引用 / 坐标站数」。 */
  private totalColWidth(): number {
    return this.cols().reduce((n, c) => n + c.width, 0);
  }

  private renderHead(): string {
    return this.cols()
      .map((c) => {
        if (c.id === "sel") {
          const allSel = allSelected(this.filtered, this.currentSel());
          return `<div class="fy-bt-hc"><input type="checkbox" data-act="sel-all" ${allSel ? "checked" : ""} title="全选当前筛选结果"></div>`;
        }
        const active = c.sortKey && this.currentSort().key === c.sortKey;
        const arrow = active ? (this.currentSort().dir === "asc" ? " ▲" : " ▼") : "";
        return `<div class="fy-bt-hc${c.sortKey ? " sortable" : ""}"${c.sortKey ? ` data-act="sort" data-key="${esc(c.sortKey)}"` : ""}>${esc(c.label)}${arrow}</div>`;
      })
      .join("");
  }

  private renderFilters(): string {
    const tab = this.tab;
    const f = this.currentFilter();
    const rows = this.allRows();
    const layerOpts = uniqueValues(rows as any, "layer")
      .map((v) => option(v, v, f.layer))
      .join("");
    const typeOpts =
      tab === "places" ? uniqueValues(this.placeRows, "type").map((v) => option(v, v, f.type)).join("") : "";
    const issueOpts =
      tab === "places"
        ? option("all", "全部问题", f.issue) + option("multi", "有多段", f.issue) + option("noyears", "无年代", f.issue)
        : option("all", "全部问题", f.issue) +
          option("missing", "有缺站", f.issue) +
          option("broken", "引用失效", f.issue) +
          option("noyears", "无年代", f.issue);
    return `<div class="fy-bt-filters">
      <label>图层 <select data-filter="layer"><option value="">全部</option>${layerOpts}</select></label>
      ${tab === "places" ? `<label>类型 <select data-filter="type"><option value="">全部</option>${typeOpts}</select></label>` : ""}
      <label>年代 <select data-filter="years">
        ${option("all", "全部", f.years)}${option("has", "有年代", f.years)}${option("none", "无年代", f.years)}
      </select></label>
      <label>问题 <select data-filter="issue">${issueOpts}</select></label>
      <label class="grow">搜索 <input type="search" data-filter="query" value="${esc(f.query)}" placeholder="名称 / 路径 / 图层 / 坐标…"></label>
      <button class="fy-bt-btn" data-act="clear-filter">清空筛选</button>
    </div>`;
  }

  private renderBatchForm(): string {
    return this.tab === "places" ? this.renderPlaceForm() : this.renderRouteForm();
  }

  private modeSelect(name: string, current: string, allowClear: boolean): string {
    return `<select data-form="${name}">
      <option value=""${current === "" ? " selected" : ""}>不修改</option>
      <option value="set"${current === "set" ? " selected" : ""}>设置</option>
      ${allowClear ? `<option value="clear"${current === "clear" ? " selected" : ""}>清除</option>` : ""}
    </select>`;
  }

  private renderPlaceForm(): string {
    const f = this.placeForm;
    const shapes = ["", "circle", "square", "diamond", "triangle"]
      .map((v) => option(v, v ? ({ circle: "圆", square: "方", diamond: "菱", triangle: "三角" } as any)[v] : "（默认）", f.shape))
      .join("");
    return `<div class="fy-bt-form">
      <label>图层 ${this.modeSelect("place.layerMode", f.layerMode, false)}
        <input data-form="place.layer" value="${esc(f.layer)}" placeholder="目标图层" ${f.layerMode === "" ? "disabled" : ""}></label>
      <label>类型 ${this.modeSelect("place.typeMode", f.typeMode, false)}
        <input data-form="place.type" value="${esc(f.type)}" placeholder="如 地点 / 战役" ${f.typeMode === "" ? "disabled" : ""}></label>
      <label>存在 ${this.modeSelect("place.existsMode", f.existsMode, true)}
        <input data-form="place.exists" value="${esc(f.exists)}" placeholder="200..300；400..500" ${f.existsMode === "" ? "disabled" : ""}></label>
      <label>颜色 ${this.modeSelect("place.colorMode", f.colorMode, true)}
        <input data-form="place.color" value="${esc(f.color)}" placeholder="#c25b4e" ${f.colorMode === "" ? "disabled" : ""}></label>
      <label>形状 ${this.modeSelect("place.shapeMode", f.shapeMode, true)}
        <select data-form="place.shape" ${f.shapeMode === "" ? "disabled" : ""}>${shapes}</select></label>
      <label>大小 ${this.modeSelect("place.sizeMode", f.sizeMode, true)}
        <input data-form="place.size" type="number" min="1" max="40" value="${esc(f.size)}" ${f.sizeMode === "" ? "disabled" : ""}></label>
      <label>透明度 ${this.modeSelect("place.opacityMode", f.opacityMode, true)}
        <input data-form="place.opacity" type="number" min="0" max="1" step="0.05" value="${esc(f.opacity)}" placeholder="0–1，乘图层" ${f.opacityMode === "" ? "disabled" : ""}></label>
      <label>字号 ${this.modeSelect("place.labelSizeMode", f.labelSizeMode, true)}
        <input data-form="place.labelSize" type="number" min="8" max="24" value="${esc(f.labelSize)}" placeholder="8–24" ${f.labelSizeMode === "" ? "disabled" : ""}></label>
      <label>图标 ${this.modeSelect("place.iconMode", f.iconMode, true)}
        <input data-form="place.icon" value="${esc(f.icon)}" ${f.iconMode === "" ? "disabled" : ""}></label>
      <label class="check"><input type="checkbox" data-form="place.allowCollapse" ${f.allowCollapse ? "checked" : ""}> 允许把多段合并为单段</label>
    </div>`;
  }

  private renderRouteForm(): string {
    const f = this.routeForm;
    const styles = Object.keys(ROUTE_PRESETS).map((k) => option(k, k, f.style)).join("");
    const brushes = allRouteBrushes()
      .map((b) => option(b.id, b.name, f.brush))
      .join("");
    return `<div class="fy-bt-form">
      <label>挂靠图层 ${this.modeSelect("route.layerMode", f.layerMode, false)}
        <input data-form="route.layer" value="${esc(f.layer)}" placeholder="图层名" ${f.layerMode === "" ? "disabled" : ""}></label>
      <label>风格 ${this.modeSelect("route.styleMode", f.styleMode, true)}
        <select data-form="route.style" ${f.styleMode === "" ? "disabled" : ""}><option value="">（默认）</option>${styles}</select></label>
      <label>笔刷 ${this.modeSelect("route.brushMode", f.brushMode, true)}
        <select data-form="route.brush" ${f.brushMode === "" ? "disabled" : ""}><option value="">（默认）</option>${brushes}</select></label>
    </div>`;
  }

  private renderRows(): void {
    if (!this.scrollEl || !this.canvasEl) return;
    const rows = this.filtered;
    const viewport = this.scrollEl.clientHeight || 360;
    const top = this.scrollEl.scrollTop;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(rows.length, Math.ceil((top + viewport) / ROW_H) + 4);
    const sel = this.currentSel();
    const templates: string[] = [];
    for (let i = first; i < last; i++) {
      const r = rows[i];
      templates.push(
        `<div class="fy-bt-row" style="top:${i * ROW_H}px;grid-template-columns:${this.cols().map((c) => c.width + "px").join(" ")}">${this.rowCells(r, sel.has(r.key))}</div>`
      );
    }
    this.suppressFocus = true;
    this.canvasEl.innerHTML = templates.join("");
    if (this.editingKey) {
      const input = this.canvasEl.querySelector<HTMLInputElement>(`.fy-bt-exists-input[data-key="${esc(this.editingKey)}"]`);
      if (input) {
        input.focus();
        input.select();
      }
    }
    setTimeout(() => {
      this.suppressFocus = false;
    }, 0);
  }

  private rowCells(r: PlaceRow | RouteRow, selected: boolean): string {
    const checkbox = `<div class="fy-bt-c"><input type="checkbox" data-act="sel-row" data-key="${esc(r.key)}" ${selected ? "checked" : ""}></div>`;
    if (r.kind === "place") {
      const exists =
        this.editingKey === r.key
          ? `<input class="fy-bt-exists-input" data-act="exists-input" data-key="${esc(r.key)}" value="${esc(this.editingValue)}">`
          : `<button class="fy-bt-cellbtn" data-act="edit-exists" data-key="${esc(r.key)}" title="点击改这条的存在区间">${esc(r.existsText || "—")}</button>`;
      return (
        checkbox +
        `<div class="fy-bt-c name" title="${esc(r.path)}">${esc(r.name)}</div>` +
        `<div class="fy-bt-c">${esc(r.type)}</div>` +
        `<div class="fy-bt-c">${esc(r.layer || "—")}</div>` +
        `<div class="fy-bt-c exists">${exists}</div>` +
        `<div class="fy-bt-c mono">${esc(r.coordText)}</div>` +
        `<div class="fy-bt-c center">${r.hasYears ? "有" : '<span class="fy-bt-warn">无</span>'}</div>` +
        `<div class="fy-bt-c center">${r.routeRefs}</div>` +
        `<div class="fy-bt-c center">${r.showRefs}</div>`
      );
    }
    return (
      checkbox +
      `<div class="fy-bt-c name" title="${esc(r.path)}">${esc(r.name)}</div>` +
      `<div class="fy-bt-c">${esc(r.layer || "—")}</div>` +
      `<div class="fy-bt-c center">${r.stops}</div>` +
      `<div class="fy-bt-c center">${esc(r.yearsText || "—")}</div>` +
      `<div class="fy-bt-c">${esc(r.style || "—")}${r.brushName ? `<span class="fy-bt-sub">${esc(r.brushName)}</span>` : ""}</div>` +
      `<div class="fy-bt-c center">${r.missing ? `<span class="fy-bt-warn">${r.missing}</span>` : "0"}</div>` +
      `<div class="fy-bt-c center">${r.coordStops}</div>`
    );
  }

  // ── 交互 ─────────────────────────────────────────────────────────────────

  private setFormValue(name: string, value: string, checked: boolean): void {
    const [form, key] = name.split(".");
    const target: any = form === "place" ? this.placeForm : this.routeForm;
    target[key] = key === "allowCollapse" ? checked : value;
  }

  private onInput(ev: Event): void {
    const t = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!t) return;
    const form = t.getAttribute("data-form");
    if (form) this.setFormValue(form, t.value, (t as HTMLInputElement).checked);
    const filter = t.getAttribute("data-filter");
    if (filter === "query") this.applyFilter(filter, t.value, true);
  }

  private onChange(ev: Event): void {
    const t = ev.target as HTMLInputElement | HTMLSelectElement | null;
    if (!t) return;
    const form = t.getAttribute("data-form");
    if (form) {
      this.setFormValue(form, t.value, (t as HTMLInputElement).checked);
      // 只有「模式」或下拉值变了才需要重绘（启用/禁用右侧输入、选项联动）
      if (t.tagName === "SELECT") this.refreshFormEnabled();
    }
    const filter = t.getAttribute("data-filter");
    if (filter && filter !== "query") this.applyFilter(filter, t.value, false);
  }

  private applyFilter(key: string, value: string, isQuery: boolean): void {
    const f = this.currentFilter();
    if (key === "query") {
      f.query = value;
      // 搜索时不整块重绘（保住输入焦点），只重算可见行
      this.filtered = this.computeFiltered();
      if (this.canvasEl) this.canvasEl.style.height = `${this.filtered.length * ROW_H}px`;
      this.renderRows();
      this.updateCounts();
      return;
    }
    if (key === "layer" || key === "type") (f as any)[key] = value;
    if (key === "years") f.years = value as any;
    if (key === "issue") f.issue = value;
    this.formError = "";
    this.renderAll();
  }

  private updateCounts(): void {
    const el = this.contentEl.querySelector(".fy-bt-selcount");
    if (el) el.innerHTML = `已选 <b>${this.currentSel().size}</b> 行 · 当前筛选 <b>${this.filtered.length}</b> 行`;
  }

  private refreshFormEnabled(): void {
    // 模式切换要立刻启用/禁用右侧输入；整块重绘即可（表单值已存在 state 里）
    this.formError = "";
    this.renderAll();
  }

  private async onClick(ev: MouseEvent): Promise<void> {
    const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-act]");
    if (!target) return;
    const act = target.getAttribute("data-act");
    if (act === "tab") {
      const tab = target.getAttribute("data-tab") as Tab;
      if (tab !== this.tab) {
        this.tab = tab;
        this.editingKey = null;
        this.mode = "edit";
        this.renderAll();
      }
      return;
    }
    if (act === "sort") {
      const key = target.getAttribute("data-key") ?? "name";
      const s = this.currentSort();
      if (s.key === key) s.dir = s.dir === "asc" ? "desc" : "asc";
      else {
        s.key = key;
        s.dir = "asc";
      }
      this.renderAll();
      return;
    }
    if (act === "sel-all") {
      const checked = (target as HTMLInputElement).checked;
      const sel = this.currentSel();
      if (checked) selectAllKeys(this.filtered, sel);
      else for (const r of this.filtered) sel.delete(r.key);
      this.renderRows();
      this.updateCounts();
      return;
    }
    if (act === "sel-row") {
      const key = target.getAttribute("data-key") ?? "";
      const checked = (target as HTMLInputElement).checked;
      toggleSelection(this.currentSel(), key, checked);
      this.updateCounts();
      this.updateSelectAll();
      return;
    }
    if (act === "clear-sel") {
      this.currentSel().clear();
      this.renderAll();
      return;
    }
    if (act === "clear-filter") {
      if (this.tab === "places") this.placeFilter = { ...EMPTY_FILTER };
      else this.routeFilter = { ...EMPTY_FILTER };
      this.renderAll();
      return;
    }
    if (act === "reload") {
      this.reloadData();
      this.renderAll();
      return;
    }
    if (act === "edit-exists") {
      const key = target.getAttribute("data-key") ?? "";
      const row = this.placeRows.find((r) => r.key === key);
      if (!row) return;
      this.editingKey = key;
      this.editingValue = row.existsText;
      this.renderRows();
      return;
    }
    if (act === "preview") {
      await this.doPreview();
      return;
    }
    if (act === "back-edit") {
      this.mode = "edit";
      this.preview = null;
      this.result = null;
      this.renderAll();
      return;
    }
    if (act === "apply") {
      await this.doApply();
      return;
    }
    if (act === "undo-batch") {
      await this.doUndoBatch();
      return;
    }
  }

  private updateSelectAll(): void {
    const box = this.contentEl.querySelector<HTMLInputElement>('[data-act="sel-all"]');
    if (box) box.checked = allSelected(this.filtered, this.currentSel());
  }

  private async onKeydown(ev: KeyboardEvent): Promise<void> {
    const t = ev.target as HTMLElement | null;
    if (!t || !t.classList.contains("fy-bt-exists-input")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      this.editingKey = null;
      this.editingValue = "";
      this.renderRows();
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const key = this.editingKey;
      if (key) await this.commitExists(key, (t as HTMLInputElement).value);
      return;
    }
  }

  private async onFocusOut(ev: FocusEvent): Promise<void> {
    const t = ev.target as HTMLElement | null;
    if (!t || !t.classList.contains("fy-bt-exists-input")) return;
    if (this.suppressFocus || !this.editingKey) return;
    await this.commitExists(this.editingKey, (t as HTMLInputElement).value);
  }

  private selectedRows(): (PlaceRow | RouteRow)[] {
    const sel = this.currentSel();
    return this.allRows().filter((r) => sel.has(r.key));
  }

  // ── 批量值构造 ───────────────────────────────────────────────────────────

  private buildPlaceChange(): PlaceChangeSet {
    return buildPlaceChangeSet(this.placeForm);
  }

  private buildRouteChange(): RouteChangeSet {
    return buildRouteChangeSet(this.routeForm);
  }

  private io(): FileIO {
    return {
      read: async (path: string) => {
        const f = this.app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) throw new Error(`找不到笔记：${path}`);
        return this.app.vault.read(f);
      },
      write: async (path: string, content: string) => {
        const f = this.app.vault.getAbstractFileByPath(path);
        if (!(f instanceof TFile)) throw new Error(`找不到笔记：${path}`);
        await this.app.vault.modify(f, content);
      },
    };
  }

  /** 这一篇笔记是否被某个图层的成员表收着（成员表按路径整篇归属，优先于 `图层:` 字段）。 */
  private memberOwnerOf(path: string): { id: string; name: string } | null {
    for (const l of this.plugin.settings.layers) {
      if (l.members?.includes(path)) return l;
    }
    return null;
  }

  private async doPreview(): Promise<void> {
    const rows = this.selectedRows();
    if (!rows.length) {
      new Notice("方舆：先勾选要修改的行");
      return;
    }
    const placeChange = this.tab === "places" ? this.buildPlaceChange() : null;
    if (placeChange?.layer) {
      const target = this.plugin.settings.layers.find((l) => l.name === placeChange.layer!.value);
      if (!target) {
        this.formError = `找不到图层「${placeChange.layer.value}」`;
        this.mode = "edit";
        this.renderAll();
        new Notice(`方舆：${this.formError}`, 8000);
        return;
      }
      // 成员表按路径整篇归属，写单条的 `图层:` 字段不会生效——宁可拦在预览前，
      // 也不能写完之后表格说成功、地图却不动。
      const owned = (rows as PlaceRow[]).filter(
        (r) => r.kind === "place" && r.sourceField === "list" && this.memberOwnerOf(r.path)
      );
      if (owned.length) {
        const owners = Array.from(
          new Set(owned.map((r) => this.memberOwnerOf(r.path)?.name ?? ""))
        ).filter(Boolean);
        this.formError =
          `这批里有 ${owned.length} 条多地点条目所在笔记被成员表收在「${owners.join("、")}」里；` +
          `成员表按整篇归属，批量表改不了单条的图层。请在图层面板或属性面板整篇移动。`;
        this.mode = "edit";
        this.renderAll();
        new Notice(`方舆：${this.formError}`, 10000);
        return;
      }
    }
    const request: BatchRequest =
      this.tab === "places"
        ? { kind: "places", rows, placeChange: placeChange ?? {} }
        : { kind: "routes", rows, routeChange: this.buildRouteChange() };
    const preview = await previewBatch(request, this.io());
    if (preview.errors.length) {
      this.formError = preview.errors.join("；");
      this.mode = "edit";
      this.renderAll();
      new Notice(`方舆：批量值不合法 — ${preview.errors[0]}`, 8000);
      return;
    }
    // 一行都写不了也要进预览：逐行列出「值未变化 / 写法不支持 / 多段合并被拦」的原因。
    this.preview = preview;
    this.formError = "";
    this.mode = "preview";
    this.renderAll();
  }

  /** 批量换层：把成功写入的**单点**笔记按属性面板同一口径挪进目标层成员表。
   *  返回改动前的快照（没有改动返回 null），供整批撤销/重做一起回滚。 */
  private moveSinglePointsIntoLayer(paths: string[], targetName: string): string | null {
    if (!paths.length) return null;
    const target = this.plugin.settings.layers.find((l) => l.name === targetName);
    if (!target) return null;
    const before = JSON.stringify(this.plugin.settings.layers);
    const set = new Set(paths);
    for (const l of this.plugin.settings.layers) {
      if (!l.members?.length) continue;
      const next = l.members.filter((m) => !set.has(m));
      if (next.length !== l.members.length) l.members = next;
    }
    if (!target.members) target.members = [];
    for (const p of paths) if (!target.members.includes(p)) target.members.push(p);
    return before;
  }

  private async restoreLayerSnapshot(snap: string): Promise<void> {
    this.plugin.settings.layers = JSON.parse(snap);
    await this.plugin.saveSettings();
  }

  private async doApply(): Promise<void> {
    if (!this.preview) return;
    const rows = this.selectedRows();
    const placeChange = this.tab === "places" ? this.buildPlaceChange() : null;
    const layerTarget = placeChange?.layer?.value ?? null;
    const layersBefore = layerTarget ? JSON.stringify(this.plugin.settings.layers) : null;
    // 图数据模式：批量表的字段改动写进 earth.yaml，不碰笔记。
    // 换层 / 改类型在图数据里没有位置 —— 遇到就整批不动并提示，绝不静默丢掉这两项。
    if (this.plugin.earthMode && this.tab === "places" && placeChange) {
      const earth = await applyBatchToEarth(
        this.plugin.app,
        rows as PlaceRow[],
        placeChange,
        this.plugin.index.earthSnapshot
      );
      if (earth.unsupported.length) {
        new Notice(
          "方舆：图数据模式暂不承载「换层 / 改类型」，这一批未写入。请去掉这两项，或在设置里关闭「标点以 方舆/earth.yaml 为准」后重试。",
          10000
        );
        this.mode = "edit";
        this.renderAll();
        return;
      }
      if (earth.ok) {
        this.plugin.index.earthSnapshot = earth.afterSnapshot;
        const skippedSet = new Set(earth.skipped);
        this.result = {
          written: earth.written,
          skipped: earth.skipped.length,
          failed: 0,
          rows: (rows as PlaceRow[]).map((row) => ({
            key: row.key,
            path: row.path,
            name: row.name,
            kind: "places" as const,
            fields: [],
            changed: true,
            status: skippedSet.has(row.path) ? ("blocked" as const) : ("written" as const),
            reason: skippedSet.has(row.path) ? "图数据里找不到这个点" : undefined,
          })),
          files: [],
          conflictRows: 0,
          conflictFiles: [],
        };
        this.mode = "result";
        const beforeText = earth.beforeText;
        const afterText = earth.afterSnapshot?.text ?? null;
        const op = {
          kind: "generic" as const,
          label: `批量改点 ${earth.written} 行（图数据）`,
          at: Date.now(),
          undo: async () => {
            if (!beforeText) return;
            await this.plugin.app.vault.adapter.write(EARTH_PATH, beforeText);
            await this.afterWrite();
          },
          redo: async () => {
            if (!afterText) return;
            await this.plugin.app.vault.adapter.write(EARTH_PATH, afterText);
            await this.afterWrite();
          },
        };
        this.plugin.history.pushGeneric(op);
        this.lastOp = op;
        await this.afterWrite();
        new Notice(`方舆：批量写入完成（图数据）— 实际写入 ${earth.written} 行 / 跳过 ${earth.skipped.length} 行`, 8000);
        this.renderAll();
        return;
      }
    }

    // 笔记路径：写前先把原文留底；留底失败就中止，保证任何一次批量写都能回到写前。
    if (this.preview.files.length) {
      const backup = await createNoteBackup(
        this.plugin.app,
        this.preview.files.map((f) => f.path),
        `批量表 · ${this.tab === "places" ? "点" : "路线"}`
      );
      if (!backup) {
        new Notice("方舆：写前留底失败，为保证数据安全已中止批量写入", 10000);
        this.mode = "edit";
        this.renderAll();
        return;
      }
    }
    const result = await applyPreview(this.preview, this.io());
    this.result = result;
    this.mode = "result";
    let layersAfter: string | null = null;
    if (layerTarget) {
      const writtenKeys = new Set(result.rows.filter((r) => r.status === "written").map((r) => r.key));
      const paths = (rows as PlaceRow[])
        .filter((r) => r.kind === "place" && r.sourceField !== "list" && writtenKeys.has(r.key))
        .map((r) => r.path);
      layersAfter = this.moveSinglePointsIntoLayer(paths, layerTarget);
      if (layersAfter) void this.plugin.saveSettings();
    }
    if (result.files.length) {
      const io = this.io();
      const files = result.files;
      const op = {
        kind: "generic" as const,
        label: `批量改${this.tab === "places" ? "点" : "路线"} ${result.written} 行`,
        at: Date.now(),
        undo: async () => {
          const r = await restoreAppliedFiles(files, io, "before");
          if (layersBefore) await this.restoreLayerSnapshot(layersBefore);
          await this.afterWrite();
          if (r.skipped) new Notice(`方舆：撤销时有 ${r.skipped} 个文件已被外部改过，未覆盖`, 8000);
        },
        redo: async () => {
          const r = await restoreAppliedFiles(files, io, "after");
          if (layersAfter) await this.restoreLayerSnapshot(layersAfter);
          await this.afterWrite();
          if (r.skipped) new Notice(`方舆：重做时有 ${r.skipped} 个文件已被外部改过，未覆盖`, 8000);
        },
      };
      this.plugin.history.pushGeneric(op);
      this.lastOp = op;
    }
    await this.afterWrite();
    if (result.conflictRows) {
      new Notice(`方舆：已跳过 ${result.conflictRows} 行，原因：文件内容已变`, 8000);
    }
    new Notice(`方舆：批量写入完成 — 实际写入 ${result.written} 行 / 跳过 ${result.skipped} 行${result.failed ? ` / 失败 ${result.failed} 行` : ""}`, 8000);
    this.renderAll();
  }

  private async afterWrite(): Promise<void> {
    await this.plugin.rebuildIndex();
    this.plugin.refreshViews();
    // metadataCache 更新是异步的，等一拍再重建表格里的类型/存在原文
    await new Promise((r) => setTimeout(r, 80));
    this.reloadData();
  }

  private async doUndoBatch(): Promise<void> {
    if (this.plugin.history.peekUndo() !== this.lastOp) {
      new Notice("方舆：撤销栈顶已不是这一批（期间有其它编辑），请用全局撤销");
      return;
    }
    await this.plugin.undoEdit();
    this.lastOp = null;
    await new Promise((r) => setTimeout(r, 80));
    this.reloadData();
    this.mode = "edit";
    this.result = null;
    this.preview = null;
    this.renderAll();
    new Notice("方舆：已撤销这一批批量写入");
  }

  /** 表格里的单条存在区间编辑：同样走预览/冲突/撤销管线（只是一行）。 */
  private async commitExists(key: string, value: string): Promise<void> {
    const row = this.placeRows.find((r) => r.key === key);
    this.editingKey = null;
    this.editingValue = "";
    if (!row) return;
    const raw = value.trim();
    const change: PlaceChangeSet = raw ? { exists: { mode: "set", value: raw }, allowCollapse: false } : { exists: { mode: "clear" }, allowCollapse: false };
    const preview = await previewBatch({ kind: "places", rows: [row], placeChange: change }, this.io());
    if (preview.errors.length) {
      new Notice(`方舆：${preview.errors[0]}`, 8000);
      this.renderRows();
      return;
    }
    if (!preview.files.length) {
      new Notice(`方舆：没有写入 — ${preview.rows[0]?.blocked ?? "值未变化"}`, 8000);
      this.renderRows();
      return;
    }
    const result = await applyPreview(preview, this.io());
    if (result.files.length) {
      const io = this.io();
      const files = result.files;
      const op = {
        kind: "generic" as const,
        label: `改存在区间 ${row.name}`,
        at: Date.now(),
        undo: async () => {
          await restoreAppliedFiles(files, io, "before");
          await this.afterWrite();
        },
        redo: async () => {
          await restoreAppliedFiles(files, io, "after");
          await this.afterWrite();
        },
      };
      this.plugin.history.pushGeneric(op);
    }
    await this.afterWrite();
    new Notice(`方舆：已写入 1 行${result.conflictRows ? "（文件内容已变，已跳过）" : ""}`);
    this.renderAll();
  }

  // ── 渲染：预览态 ─────────────────────────────────────────────────────────

  private renderPreview(): void {
    const p = this.preview!;
    const okRows = p.rows.filter((r) => r.changed);
    const skipped = p.rows.filter((r) => !r.changed);
    this.contentEl.innerHTML = `
      <div class="fy-bt-tabs"><span class="fy-bt-crumb">预览 · 逐行 旧值 → 新值</span><span class="fy-bt-spacer"></span>
        <button class="fy-bt-btn" data-act="back-edit">返回编辑</button>
        <button class="fy-bt-btn primary" data-act="apply" ${!p.files.length ? "disabled" : ""}>确认写入（${p.noteCount} 篇 / ${p.fieldCount} 个字段）</button>
      </div>
      <div class="fy-bt-summary">
        受影响笔记 <b>${p.noteCount}</b> 篇 · 字段 <b>${p.fieldCount}</b> 个 · 将写入 <b>${okRows.length}</b> 行 · 跳过 <b>${skipped.length}</b> 行
      </div>
      <div class="fy-bt-preview-scroll"><div class="fy-bt-preview-canvas"></div></div>
      <div class="fy-bt-foot"><span class="fy-bt-selcount">写入前会逐文件重读；预览之后被改过的文件会整文件跳过，不覆盖。</span></div>`;
    this.previewScrollEl = this.contentEl.querySelector(".fy-bt-preview-scroll");
    this.previewCanvasEl = this.contentEl.querySelector(".fy-bt-preview-canvas");
    if (this.previewCanvasEl) this.previewCanvasEl.style.height = `${p.rows.length * PREVIEW_ROW_H}px`;
    this.previewScrollEl?.addEventListener("scroll", () => this.renderPreviewRows());
    this.renderPreviewRows();
  }

  private renderPreviewRows(): void {
    const p = this.preview;
    if (!p || !this.previewScrollEl || !this.previewCanvasEl) return;
    const top = this.previewScrollEl.scrollTop;
    const viewport = this.previewScrollEl.clientHeight || 360;
    const first = Math.max(0, Math.floor(top / PREVIEW_ROW_H) - 3);
    const last = Math.min(p.rows.length, Math.ceil((top + viewport) / PREVIEW_ROW_H) + 3);
    const out: string[] = [];
    for (let i = first; i < last; i++) {
      out.push(
        `<div class="fy-bt-prow${p.rows[i].changed ? "" : " skip"}" style="top:${i * PREVIEW_ROW_H}px">${this.previewRowHtml(p.rows[i])}</div>`
      );
    }
    this.previewCanvasEl.innerHTML = out.join("");
  }

  private previewRowHtml(r: RowPlan): string {
    const diff = r.changed
      ? r.fields.map((f) => `<span class="fy-bt-diff">${esc(f.field)}：${esc(f.oldText)} → ${esc(f.newText)}</span>`).join(" ")
      : `<span class="fy-bt-skip">跳过：${esc(r.blocked ?? "未变化")}</span>`;
    return `<div class="tt">${esc(r.name)} <span class="path">${esc(r.path)}</span></div><div class="dd">${diff}</div>`;
  }

  // ── 渲染：结果态 ─────────────────────────────────────────────────────────

  private renderResult(): void {
    const r = this.result!;
    const badRows = r.rows.filter((x) => x.status !== "written");
    const canUndo = this.plugin.history.peekUndo() === this.lastOp && this.lastOp != null;
    this.contentEl.innerHTML = `
      <div class="fy-bt-tabs"><span class="fy-bt-crumb">写入结果</span><span class="fy-bt-spacer"></span>
        ${canUndo ? `<button class="fy-bt-btn" data-act="undo-batch">撤销这一批</button>` : ""}
        <button class="fy-bt-btn primary" data-act="back-edit">返回表格</button></div>
      <div class="fy-bt-summary">
        实际写入 <b>${r.written}</b> 行 / 跳过 <b>${r.skipped}</b> 行${r.failed ? ` / 失败 <b>${r.failed}</b> 行` : ""}
        ${r.conflictRows ? `<div class="fy-bt-error">已跳过 ${r.conflictRows} 行，原因：文件内容已变（预览之后被其它编辑 / 设备改过）</div>` : ""}
      </div>
      <div class="fy-bt-resultscroll"><div class="fy-bt-resultcanvas" style="height:${Math.max(badRows.length, 1) * 34}px"></div></div>
      <div class="fy-bt-foot"><span class="fy-bt-selcount">整批只占一条撤销；撤销会逐文件校验，批量写之后又被外部改过的文件不覆盖。</span></div>`;
    const canvas = this.contentEl.querySelector(".fy-bt-resultcanvas");
    if (!canvas) return;
    canvas.innerHTML = badRows
      .map(
        (x, i) =>
          `<div class="fy-bt-rrow" style="top:${i * 34}px"><span class="name">${esc(x.name)}</span><span class="path">${esc(x.path)}</span><span class="reason">${esc(x.reason ?? x.status)}</span></div>`
      )
      .join("");
  }
}
