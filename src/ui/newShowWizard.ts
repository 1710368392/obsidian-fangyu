/** 新建演出向导：模板 → 时间与素材 → 建一场普通故事。
 *
 *  两步：01 模板（含演出名 / 文件夹 / 类型），02 时间与素材（合并原 02/03）。
 *  空白模板在 02 只填年份，不列素材；「复制现有演出」走复制链路而不是模板。
 */

import { App, Modal } from "obsidian";
import type { FangyuRoute, Place } from "../index/placeIndex";
import { formatYearShort } from "../core/geo/year";
import { parseYearText } from "./transport";
import {
  SHOW_TEMPLATES, bestEventRoute, bestTrailRoute, pickTemplateMaterials, suggestTimebase,
  templateInfo, trailStopsOf, type ShowTemplateId,
} from "../show/templates";
import { styleFangyuModal } from "./modalStyle";

export type WizardTemplate = ShowTemplateId | "copy";

export interface NewShowWizardResult {
  name: string;
  folder: string;
  start: number;
  end: number;
  template: ShowTemplateId;
  /** 演出类型（写进演出文件 extensions.type，可右键改） */
  type: string;
  places: Place[];
  routes: FangyuRoute[];
  /** 复制现有演出时的来源路径 */
  copyFrom?: string;
}

export interface NewShowWizardOpts {
  defaultName: string;
  defaultFolder: string;
  defaultStart: number;
  defaultEnd: number;
  places: Place[];
  routes: FangyuRoute[];
  /** 已知文件夹（文件夹输入的建议列表） */
  folders?: string[];
  /** 已有演出名（重名自动编号） */
  existingNames?: string[];
  /** 可复制的演出 */
  shows?: Array<{ path: string; name: string }>;
  onSubmit: (v: NewShowWizardResult) => Promise<boolean>;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
const fmtRange = (a: number | null | undefined, b: number | null | undefined): string => {
  if (a == null) return "未设年代";
  if (b == null || Math.abs(a - b) < 1e-6) return formatYearShort(a);
  return `${formatYearShort(a)}–${formatYearShort(b)}`;
};
const clipFolder = (s: string) => s.trim().replace(/^\/+|\/+$/g, "");

/** 模板的“类型”标签（替代原来的「推荐」徽章）。 */
const TEMPLATE_TYPES: Record<WizardTemplate, string> = {
  blank: "自定义",
  battle: "战役",
  event: "事件",
  river: "水战",
  capital: "都邑",
  march: "行军",
  trail: "行迹",
  copy: "复制",
};

/** 模板建议年份：只作一键填充，不限制手改。 */
const TEMPLATE_RANGES: Partial<Record<WizardTemplate, [number, number]>> = {
  battle: [184, 280],
  event: [190, 280],
  river: [208, 280],
  capital: [220, 280],
  march: [227, 234],
  trail: [181, 234],
};

/** 模板预计铺多少文字 / 运镜（只用于建前摘要）。 */
const TEMPLATE_COUNTS: Partial<Record<WizardTemplate, [number, number]>> = {
  battle: [4, 1],
  event: [4, 1],
  river: [4, 1],
  capital: [3, 1],
  march: [4, 1],
  trail: [0, 1],
  blank: [0, 0],
};

function uniqueName(name: string, existing: string[]): string {
  const base = name.trim();
  if (!base || !existing.includes(base)) return base;
  let i = 2;
  while (existing.includes(`${base} ${i}`)) i++;
  return `${base} ${i}`;
}

export class NewShowWizard extends Modal {
  private step: 1 | 2 = 1;
  private template: WizardTemplate = "battle";
  private name: string;
  private folder: string;
  private type: string = TEMPLATE_TYPES.battle;
  private copyFrom = "";
  private startText: string;
  private endText: string;
  private start: number;
  private end: number;
  private search = "";
  private selectedPlaces = new Set<string>();
  private selectedRoutes = new Set<string>();
  private overlapOnly = true;
  private seeded = false;
  private seededKey = "";
  private busy = false;
  private renamed = "";

  constructor(app: App, private opts: NewShowWizardOpts) {
    super(app);
    this.name = opts.defaultName;
    this.folder = clipFolder(opts.defaultFolder);
    this.start = opts.defaultStart;
    this.end = opts.defaultEnd;
    this.startText = formatYearShort(opts.defaultStart);
    this.endText = formatYearShort(opts.defaultEnd);
  }

  onOpen(): void {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-wz-modal");
    this.titleEl.setText("新建演出");
    this.contentEl.addClass("fy-wz-content");
    this.contentEl.addEventListener("click", (ev) => this.onClick(ev));
    this.contentEl.addEventListener("input", (ev) => this.onInput(ev));
    this.contentEl.addEventListener("change", (ev) => this.onChange(ev));
    this.contentEl.addEventListener("keydown", (ev) => {
      if (ev.key !== "Enter") return;
      const t = ev.target as HTMLElement;
      if (!t.matches?.("input[data-f]")) return;
      if ((t as HTMLInputElement).dataset.f === "search") return;
      ev.preventDefault();
      if (this.step === 2) void this.submit();
      else this.next();
    });
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const steps = `<div class="wz-steps">
      <button type="button" class="wz-step ${this.step === 1 ? "on" : ""}" data-goto="1">01 模板</button>
      <button type="button" class="wz-step ${this.step === 2 ? "on" : ""}" data-goto="2">02 时间与素材</button>
    </div>`;
    const body = this.step === 1 ? this.stepOne() : this.stepTwo();
    this.contentEl.innerHTML = `<div class="fy-wz">${steps}${body}</div>`;
    this.syncCalc();
    this.updateCount();
    this.filterRows();
    if (this.step === 2) {
      const search = this.contentEl.querySelector("[data-f='search']") as HTMLInputElement | null;
      if (search && this.search) search.focus();
    }
  }

  private cards(): Array<{ id: WizardTemplate; name: string; kicker: string; body: string }> {
    const tpl = SHOW_TEMPLATES.filter((t) => t.id !== "blank").map((t) => ({
      id: t.id as WizardTemplate, name: t.name, kicker: t.kicker, body: t.body,
    }));
    return [...tpl, { id: "copy", name: "复制现有演出", kicker: "沿用某一场的轨道、区间与关键帧", body: "选一场现有演出作为底稿，只改名字与文件夹。" }];
  }

  private stepOne(): string {
    const cards = this.cards()
      .map((t) => `<button type="button" class="tpl ${t.id === this.template ? "on" : ""}" data-tpl="${t.id}" aria-pressed="${t.id === this.template}" title="${esc(t.body)}">
          <span class="tpl-name">${esc(t.name)}<em class="tpl-type">${esc(TEMPLATE_TYPES[t.id])}</em></span>
          <span class="tpl-kick">${esc(t.kicker)}</span>
        </button>`)
      .join("");
    const folders = [...new Set((this.opts.folders ?? []).concat(
      this.opts.places.map((p) => p.path.split("/").slice(0, -1).join("/")),
      this.opts.routes.map((r) => r.path.split("/").slice(0, -1).join("/"))
    ).filter(Boolean))].sort();
    const folderHint = this.folder && !folders.includes(this.folder)
      ? `<div class="wz-tiny" data-folderhint>这个文件夹还不在库里，创建时会自动新建</div>`
      : "";
    const showSelect = this.template === "copy"
      ? `<label class="wz-field"><span>复制自</span><select data-f="copyfrom">${(this.opts.shows ?? [])
          .map((s) => `<option value="${esc(s.path)}"${s.path === this.copyFrom ? " selected" : ""}>${esc(s.name)}</option>`)
          .join("") || `<option value="">（没有可复制的演出）</option>`}</select></label>`
      : "";
    return `<div class="wz-sec">
        <div class="wz-lbl">01 · 选一个起点 ${this.helpHTML("模板只铺第一版：文字 / 运镜 / 轨道 / 调度 / 画面 / 声场；建完就是普通演出笔记，随时可改。")}</div>
        <div class="tpl-grid">${cards}</div>
        <button type="button" class="wz-blank" data-blank>不用模板，直接空白 →</button>
      </div>
      <div class="wz-fields">
        <label class="wz-field"><span>演出名</span><input data-f="name" value="${esc(this.name)}" placeholder="如：官渡之战" /></label>
        <label class="wz-field"><span>文件夹</span><input data-f="folder" list="wz-folders" value="${esc(this.folder)}" placeholder="留空 = 库根目录" /></label>
        <label class="wz-field"><span>类型</span><input data-f="type" value="${esc(this.type)}" placeholder="战役 / 事件 / 水战…" /></label>
        ${showSelect}
      </div>
      <datalist id="wz-folders">${folders.map((f) => `<option value="${esc(f)}"></option>`).join("")}</datalist>
      ${folderHint}
      ${this.renamed ? `<div class="wz-tiny">已有同名演出，将创建为「${esc(this.renamed)}」</div>` : ""}
      ${this.foot(true)}`;
  }

  private stepTwo(): string {
    const blank = this.template === "blank";
    const copy = this.template === "copy";
    const tplRange = TEMPLATE_RANGES[this.template];
    const counts = TEMPLATE_COUNTS[this.template];
    const materials = blank || copy ? "" : this.materialsHTML();
    return `<div class="wz-sec">
        <div class="wz-lbl">02 · 演出发生在哪一段</div>
        <div class="wz-years">
          <label class="wz-year"><span>起</span><input data-f="start" value="${esc(this.startText)}" placeholder="184" /></label>
          <span class="wz-arrow">→</span>
          <label class="wz-year"><span>止</span><input data-f="end" value="${esc(this.endText)}" placeholder="280" /></label>
          ${tplRange ? `<button type="button" class="wz-mini" data-tplrange>用模板区间 ${tplRange[0]}–${tplRange[1]}</button>` : ""}
        </div>
        <div class="wz-calc" data-calc></div>
        <div class="wz-tiny">年份支持 184 / 200.5 / 前208。</div>
      </div>
      ${materials}
      ${this.summaryHTML()}
      ${this.foot(false, true)}`;
  }

  private helpHTML(text: string): string {
    return `<button type="button" class="wz-help" data-help title="${esc(text)}" aria-label="说明">?</button>`;
  }

  private materialsHTML(): string {
    const places = this.scopedPlaces().filter((p) => this.placeOverlaps(p));
    const routes = this.scopedRoutes().filter((r) => this.routeOverlaps(r));
    const q = this.search.trim().toLowerCase();
    const rows = (arr: Array<{ id: string; kind: "p" | "r"; name: string; range: string; layer: string; path: string }>) =>
      arr.map((x) => {
        const hay = `${x.name} ${x.path} ${x.layer}`.toLowerCase();
        const hidden = q && !hay.includes(q);
        const checked = x.kind === "p" ? this.selectedPlaces.has(x.id) : this.selectedRoutes.has(x.path);
        return `<label class="pick-row ${hidden ? "is-hidden" : ""}" data-q="${esc(hay)}">
          <input type="checkbox" data-${x.kind}="${esc(x.id)}" ${checked ? "checked" : ""} />
          <span class="nm">${esc(x.name)}</span>
          <span class="rg">${esc(x.range)}</span>
          <span class="ly">${esc(x.layer || "—")}</span>
        </label>`;
      }).join("");
    const placeRows = rows(places.map((p) => ({
      id: p.id, kind: "p" as const, name: p.label || p.title,
      range: fmtRange(p.start, p.end), layer: p.layer, path: p.path,
    })));
    const routeRows = rows(routes.map((r) => {
      const dated = this.template === "trail" ? trailStopsOf(r, this.start, this.end).length : 0;
      const events = this.template === "event"
        ? (r.engagements ?? []).filter((e) => e.sides.length > 0 && e.clash >= this.start - 1e-9 && e.clash <= this.end + 1e-9).length
        : 0;
      return {
        id: r.path, kind: "r" as const, name: r.name,
        range: `${fmtRange(r.start, r.end)}${dated ? ` · ${dated} 站有日期` : ""}${events ? ` · ${events} 场交战` : ""}`,
        layer: r.layer ?? "", path: r.path,
      };
    }));
    return `<div class="wz-sec wz-pick">
        <div class="wz-lbl">02 · 选素材（可选） ${this.helpHTML(
          this.template === "trail"
            ? "人物行迹：取所选路线里日期站最多的一条；每站按日期出一张卡，镜头逐站推进。年份范围内至少要有 2 个不同年份的日期站。"
            : this.template === "event"
            ? "事件始末：取所选路线里交战最多的一条；按出兵 / 推进 / 会战 / 收束出卡。年份范围要包住会战年。"
            : "不勾也能建：模板会只铺通用文字与镜头。勾上的标点 / 路线会进轨道，并写进上场层。"
        )}</div>
        <div class="pick-bar">
          <input class="pick-search" data-f="search" value="${esc(this.search)}" placeholder="搜标点 / 路线…" />
          <span class="pick-count" data-count></span>
          <button type="button" class="wz-mini" data-all>全选筛选</button>
          <button type="button" class="wz-mini" data-none>清空</button>
          <label class="wz-check"><input type="checkbox" data-overlap ${this.overlapOnly ? "checked" : ""} />只看与年份相交</label>
        </div>
        <div class="pick-list">
          <div class="pick-grp">标点 · ${places.length}</div>
          ${placeRows || `<div class="pick-none">这个文件夹里没有与年份相交的标点</div>`}
          <div class="pick-grp">路线 · ${routes.length}</div>
          ${routeRows || `<div class="pick-none">这个文件夹里没有与年份相交的路线</div>`}
          <div class="pick-none is-hidden" data-picknone>没有匹配的素材</div>
        </div>
      </div>`;
  }

  private summaryHTML(): string {
    const counts = TEMPLATE_COUNTS[this.template] ?? [0, 0];
    const parts = [`1 篇演出笔记`];
    if (counts[0]) parts.push(`${counts[0]} 条文字`);
    if (counts[1]) parts.push(`${counts[1]} 段运镜`);
    if (this.selectedPlaces.size) parts.push(`${this.selectedPlaces.size} 个标点`);
    if (this.selectedRoutes.size) parts.push(`${this.selectedRoutes.size} 条路线`);
    if (this.template === "copy") parts.push("复制来源的轨道 / 区间 / 关键帧");
    return `<div class="wz-summary">将创建：${parts.join(" · ")}${this.folder ? ` → ${esc(this.folder)}` : " → 库根目录"}</div>`;
  }

  private foot(first: boolean, create = false): string {
    return `<div class="wz-foot">
      <span class="wz-err" data-err></span>
      <span class="wz-sp"></span>
      ${first
        ? `<button type="button" class="wz-btn" data-cancel>取消</button><button type="button" class="wz-btn pri" data-next>下一步</button>`
        : create
        ? `<button type="button" class="wz-btn" data-back>上一步</button><button type="button" class="wz-btn pri" data-create ${this.busy ? "disabled" : ""}>${this.busy ? "正在建演出…" : "创建演出"}</button>`
        : `<button type="button" class="wz-btn" data-back>上一步</button><button type="button" class="wz-btn pri" data-next>下一步</button>`}
    </div>`;
  }

  private onClick(ev: MouseEvent): void {
    const t = ev.target as HTMLElement;
    if (t.closest("[data-help]")) { return; }
    const goto = t.closest("[data-goto]") as HTMLElement | null;
    if (goto) {
      const step = Number(goto.dataset.goto) === 2 ? 2 : 1;
      if (step === 2) {
        if (!this.validName()) return;
        this.step = 2;
      } else {
        this.step = 1;
      }
      this.render();
      return;
    }
    const tpl = t.closest("[data-tpl]") as HTMLElement | null;
    if (tpl) {
      const id = tpl.dataset.tpl as WizardTemplate;
      if (id !== "copy" && templateInfo(id as ShowTemplateId).id !== id) return;
      this.template = id;
      this.type = TEMPLATE_TYPES[id];
      if (id === "copy" && !this.copyFrom) this.copyFrom = this.opts.shows?.[0]?.path ?? "";
      const key = `${this.folder}|${this.start}|${this.end}`;
      this.selectedPlaces.clear();
      this.selectedRoutes.clear();
      this.seeded = false;
      this.seededKey = key;
      this.render();
      return;
    }
    if (t.closest("[data-blank]")) {
      this.template = "blank";
      this.type = TEMPLATE_TYPES.blank;
      if (!this.validName()) return;
      this.step = 2;
      this.render();
      return;
    }
    if (t.closest("[data-tplrange]")) {
      const r = TEMPLATE_RANGES[this.template];
      if (r) {
        this.startText = String(r[0]);
        this.endText = String(r[1]);
        this.start = r[0];
        this.end = r[1];
        this.render();
      }
      return;
    }
    if (t.closest("[data-cancel]")) { this.close(); return; }
    if (t.closest("[data-next]")) { this.next(); return; }
    if (t.closest("[data-back]")) {
      if (this.busy) return;
      this.step = 1;
      this.render();
      return;
    }
    if (t.closest("[data-all]")) { this.setVisibleChecked(true); return; }
    if (t.closest("[data-none]")) { this.setVisibleChecked(false); return; }
    if (t.closest("[data-create]")) { void this.submit(); return; }
  }

  private onInput(ev: Event): void {
    const el = ev.target as HTMLInputElement | HTMLSelectElement;
    const f = el.dataset.f;
    if (!f) return;
    if (f === "name") {
      this.name = el.value;
      this.renamed = "";
    } else if (f === "folder") {
      const next = clipFolder(el.value);
      if (next !== this.folder) {
        this.selectedPlaces.clear();
        this.selectedRoutes.clear();
        this.seeded = false;
        this.seededKey = "";
      }
      this.folder = next;
    } else if (f === "type") this.type = el.value;
    else if (f === "start") this.startText = el.value;
    else if (f === "end") this.endText = el.value;
    else if (f === "search") { this.search = el.value; this.filterRows(); }
    else if (f === "copyfrom") this.copyFrom = el.value;
    if (f === "start" || f === "end") {
      this.syncCalc();
      this.selectedPlaces.clear();
      this.selectedRoutes.clear();
      this.seeded = false;
      this.seededKey = "";
    }
  }

  private onChange(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    if (el.type === "checkbox") {
      if (el.dataset.overlap !== undefined) {
        this.overlapOnly = el.checked;
        this.render();
        return;
      }
      const p = el.dataset.p;
      const r = el.dataset.r;
      if (p) { if (el.checked) this.selectedPlaces.add(p); else this.selectedPlaces.delete(p); }
      else if (r) { if (el.checked) this.selectedRoutes.add(r); else this.selectedRoutes.delete(r); }
      this.updateCount();
      return;
    }
    if (el.tagName === "SELECT") this.onInput(ev);
  }

  private validName(): boolean {
    this.error("");
    if (!this.name.trim()) { this.error("先给演出起个名字"); return false; }
    this.renamed = uniqueName(this.name, this.opts.existingNames ?? []);
    return true;
  }

  private next(): void {
    if (this.busy) return;
    if (this.step === 1) {
      if (!this.validName()) return;
      if (this.template === "copy" && !this.copyFrom) { this.error("先选一场要复制的演出"); return; }
      this.step = 2;
      this.seedSelection();
      this.render();
      return;
    }
    const a = parseYearText(this.startText);
    const b = parseYearText(this.endText);
    if (a === undefined || b === undefined || a === null || b === null) {
      this.error("年份认不出来：写 184 / 200.5 / 前208");
      return;
    }
    if (a >= b) { this.error("起始年要早于结束年"); return; }
    this.start = a;
    this.end = b;
    void this.submit();
  }

  private seedSelection(): void {
    if (this.seeded || this.template === "blank" || this.template === "copy") return;
    this.seeded = true;
    this.seededKey = `${this.folder}|${this.start}|${this.end}`;
    const places = this.scopedPlaces();
    const routes = this.scopedRoutes();
    if (this.template === "event") {
      const route = bestEventRoute(routes, this.start, this.end);
      if (!route) return;
      this.selectedRoutes.add(route.path);
      const ids = new Set(route.stops.map((s) => s.placeId).filter((x): x is string => !!x));
      for (const p of places) if (ids.has(p.id)) this.selectedPlaces.add(p.id);
      return;
    }
    if (this.template === "trail") {
      const route = bestTrailRoute(routes, this.start, this.end);
      if (!route) return;
      this.selectedRoutes.add(route.path);
      const ids = new Set(trailStopsOf(route, this.start, this.end).map((s) => s.placeId).filter((x): x is string => !!x));
      for (const p of places) if (ids.has(p.id)) this.selectedPlaces.add(p.id);
      return;
    }
    const picked = pickTemplateMaterials(places, routes, this.start, this.end);
    for (const p of picked.places) this.selectedPlaces.add(p.id);
    for (const r of picked.routes) this.selectedRoutes.add(r.path);
  }

  private placeOverlaps(p: Place): boolean {
    if (!this.overlapOnly) return true;
    if (p.start == null) return true;
    return p.start <= this.end && (p.end ?? p.start) >= this.start;
  }

  private routeOverlaps(r: FangyuRoute): boolean {
    if (!this.overlapOnly) return true;
    if (r.start == null) return true;
    return r.start <= this.end && (r.end ?? r.start) >= this.start;
  }

  private scopedPlaces(): Place[] {
    const folder = clipFolder(this.folder);
    if (!folder) return this.opts.places;
    const prefix = folder + "/";
    return this.opts.places.filter((p) => p.path.startsWith(prefix));
  }

  private scopedRoutes(): FangyuRoute[] {
    const folder = clipFolder(this.folder);
    if (!folder) return this.opts.routes;
    const prefix = folder + "/";
    return this.opts.routes.filter((r) => r.path.startsWith(prefix));
  }

  private setVisibleChecked(on: boolean): void {
    this.contentEl.querySelectorAll<HTMLElement>(".pick-row").forEach((row) => {
      if (row.classList.contains("is-hidden")) return;
      const box = row.querySelector("input[type=checkbox]") as HTMLInputElement | null;
      if (!box) return;
      box.checked = on;
      if (box.dataset.p) { if (on) this.selectedPlaces.add(box.dataset.p); else this.selectedPlaces.delete(box.dataset.p); }
      if (box.dataset.r) { if (on) this.selectedRoutes.add(box.dataset.r); else this.selectedRoutes.delete(box.dataset.r); }
    });
    this.updateCount();
  }

  private filterRows(): void {
    const q = this.search.trim().toLowerCase();
    let visible = 0;
    this.contentEl.querySelectorAll<HTMLElement>(".pick-row").forEach((row) => {
      const hit = !q || (row.dataset.q || "").includes(q);
      row.classList.toggle("is-hidden", !hit);
      if (hit) visible++;
    });
    const none = this.contentEl.querySelector("[data-picknone]") as HTMLElement | null;
    if (none) none.classList.toggle("is-hidden", visible > 0);
  }

  private updateCount(): void {
    const el = this.contentEl.querySelector("[data-count]") as HTMLElement | null;
    if (el) el.textContent = `选中 ${this.selectedPlaces.size} 标点 · ${this.selectedRoutes.size} 路线`;
    const sum = this.contentEl.querySelector(".wz-summary") as HTMLElement | null;
    if (sum) sum.outerHTML = this.summaryHTML();
  }

  private syncCalc(): void {
    const el = this.contentEl.querySelector("[data-calc]") as HTMLElement | null;
    if (!el) return;
    const a = parseYearText(this.startText);
    const b = parseYearText(this.endText);
    if (a == null || b == null || a === undefined || b === undefined || a >= b) {
      el.setText("填起止年，下面显示总跨度与预计片长");
      return;
    }
    const span = b - a;
    const rate = suggestTimebase(this.template === "copy" ? "blank" : this.template, a, b);
    const secs = span / rate;
    el.setText(`共 ${span.toFixed(span < 10 ? 2 : 0)} 年 · 预计 ${secs.toFixed(1)} 秒 · 1秒 ≈ ${rate} 年（模板自动）`);
  }

  private error(msg: string): void {
    const el = this.contentEl.querySelector("[data-err]") as HTMLElement | null;
    if (el) el.textContent = msg;
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    if (!this.validName()) return;
    if (this.template === "copy") {
      if (!this.copyFrom) { this.error("先选一场要复制的演出"); return; }
    }
    const places = this.scopedPlaces().filter((p) => this.selectedPlaces.has(p.id));
    const routes = this.scopedRoutes().filter((r) => this.selectedRoutes.has(r.path));
    if (this.template === "trail" && !bestTrailRoute(routes, this.start, this.end)) {
      this.error("人物行迹需要一条在年份范围内至少跨 2 个年份、带日期的路线");
      return;
    }
    if (this.template === "event" && !bestEventRoute(routes, this.start, this.end)) {
      this.error("事件始末需要一条在年份范围内有 `交战:` 的路线");
      return;
    }
    this.busy = true;
    const btn = this.contentEl.querySelector("[data-create]") as HTMLButtonElement | null;
    if (btn) { btn.disabled = true; btn.setText("正在建演出…"); }
    try {
      const ok = await this.opts.onSubmit({
        name: (this.renamed || this.name).trim(),
        folder: clipFolder(this.folder),
        start: this.start,
        end: this.end,
        template: this.template === "copy" ? "blank" : this.template,
        type: this.type.trim() || TEMPLATE_TYPES[this.template],
        places,
        routes,
        copyFrom: this.template === "copy" ? this.copyFrom : undefined,
      });
      if (ok) { this.close(); return; }
      this.busy = false;
      this.render();
      this.error("创建失败：检查同名笔记或文件夹权限");
    } catch (e) {
      this.busy = false;
      this.render();
      this.error(`创建失败：${String((e as Error).message || e)}`);
    }
  }
}
