/** 新建演出向导：模板 → 时间 → 素材 → 建一场普通故事。
 *
 *  只是把 `文字:` / `运镜:` / `轨道:` / `调度:` / `画面:` / `声场:` 的第一版填好；
 *  建完就在演出台里改，模板不是新格式，也不藏在插件数据里。
 */

import { App, Modal } from "obsidian";
import type { FangyuRoute, Place } from "../index/placeIndex";
import { formatYearShort } from "../core/geo/year";
import { parseYearText } from "./transport";
import { SHOW_TEMPLATES, bestEventRoute, bestTrailRoute, pickTemplateMaterials, suggestTimebase, templateInfo, trailStopsOf, type ShowTemplateId } from "../show/templates";
import { styleFangyuModal } from "./modalStyle";

export interface NewShowWizardResult {
  name: string;
  folder: string;
  start: number;
  end: number;
  template: ShowTemplateId;
  places: Place[];
  routes: FangyuRoute[];
}

export interface NewShowWizardOpts {
  defaultName: string;
  defaultFolder: string;
  defaultStart: number;
  defaultEnd: number;
  places: Place[];
  routes: FangyuRoute[];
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

export class NewShowWizard extends Modal {
  private step: 1 | 2 | 3 = 1;
  private template: ShowTemplateId = "battle";
  private name: string;
  private folder: string;
  private startText: string;
  private endText: string;
  private start: number;
  private end: number;
  private search = "";
  private selectedPlaces = new Set<string>();
  private selectedRoutes = new Set<string>();
  private seeded = false;
  private seededKey = "";
  private busy = false;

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
    this.titleEl.setText("新建故事");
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
      if (this.step === 3) void this.submit();
      else this.next();
    });
    this.render();
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private render(): void {
    const steps = `<div class="wz-steps">
      <span class="${this.step === 1 ? "on" : ""}">01 模板</span>
      <span class="${this.step >= 2 ? "on" : ""}">02 时间</span>
      <span class="${this.step >= 3 ? "on" : ""}">03 素材</span>
    </div>`;
    const body = this.step === 1 ? this.stepOne() : this.step === 2 ? this.stepTwo() : this.stepThree();
    this.contentEl.innerHTML = `<div class="fy-wz">${steps}${body}</div>`;
    this.syncCalc();
    this.updateCount();
    this.filterRows();
    if (this.step === 3) {
      const search = this.contentEl.querySelector("[data-f='search']") as HTMLInputElement | null;
      if (search && this.search) search.focus();
    }
  }

  private stepOne(): string {
    const order = [
      ...SHOW_TEMPLATES.filter((t) => t.id !== "blank"),
      ...SHOW_TEMPLATES.filter((t) => t.id === "blank"),
    ];
    const cards = order
      .map(
        (t) => `<button type="button" class="tpl ${t.id === this.template ? "on" : ""}" data-tpl="${t.id}" aria-pressed="${t.id === this.template}">
          <span class="tpl-name">${esc(t.name)}${t.id === "battle" ? "<em>推荐</em>" : ""}</span>
          <span class="tpl-kick">${esc(t.kicker)}</span>
          <span class="tpl-body">${esc(t.body)}</span>
        </button>`
      )
      .join("");
    return `<div class="wz-sec">
        <div class="wz-lbl">01 · 选一个起点</div>
        <div class="tpl-grid">${cards}</div>
      </div>
      <div class="wz-fields">
        <label class="wz-field"><span>故事名</span><input data-f="name" value="${esc(this.name)}" placeholder="故事名" /></label>
        <label class="wz-field"><span>文件夹</span><input data-f="folder" value="${esc(this.folder)}" placeholder="留空 = 库根目录" /></label>
      </div>
      <div class="wz-note">模板只铺第一版：文字 / 运镜 / 轨道 / 调度 / 画面 / 声场；建完就是普通故事笔记，随时可改。</div>
      ${this.foot(true)}`;
  }

  private stepTwo(): string {
    return `<div class="wz-sec">
        <div class="wz-lbl">02 · 故事发生在哪一段</div>
        <div class="wz-years">
          <label class="wz-year"><span>起</span><input data-f="start" value="${esc(this.startText)}" placeholder="184" /></label>
          <span class="wz-arrow">→</span>
          <label class="wz-year"><span>止</span><input data-f="end" value="${esc(this.endText)}" placeholder="280" /></label>
        </div>
        <div class="wz-calc" data-calc></div>
        <div class="wz-note">年份支持 184 / 200.5 / 前208；模板会把文字与运镜铺在这段区间里。</div>
      </div>
      ${this.foot(false)}`;
  }

  private stepThree(): string {
    if (this.template === "blank") {
      return `<div class="wz-sec">
          <div class="wz-lbl">03 · 素材</div>
          <div class="wz-note">空白模板只建故事与年份，不铺素材。建完可以自己从图层把标点 / 路线拖进谱面。</div>
        </div>
        ${this.foot(false, true)}`;
    }
    const places = this.scopedPlaces();
    const routes = this.scopedRoutes();
    const q = this.search.trim().toLowerCase();
    const rows = (arr: Array<{ id: string; kind: "p" | "r"; name: string; range: string; layer: string; path: string }>) =>
      arr
        .map((x) => {
          const hay = `${x.name} ${x.path} ${x.layer}`.toLowerCase();
          const hidden = q && !hay.includes(q);
          const checked = x.kind === "p" ? this.selectedPlaces.has(x.id) : this.selectedRoutes.has(x.id);
          return `<label class="pick-row ${hidden ? "is-hidden" : ""}" data-q="${esc(hay)}">
            <input type="checkbox" data-${x.kind}="${esc(x.id)}" ${checked ? "checked" : ""} />
            <span class="nm">${esc(x.name)}</span>
            <span class="rg">${esc(x.range)}</span>
            <span class="ly">${esc(x.layer || "—")}</span>
          </label>`;
        })
        .join("");
    const placeRows = rows(
      places.map((p) => ({
        id: p.id,
        kind: "p" as const,
        name: p.label || p.title,
        range: fmtRange(p.start, p.end),
        layer: p.layer,
        path: p.path,
      }))
    );
    const routeRows = rows(
      routes.map((r) => {
        const dated = this.template === "trail" ? trailStopsOf(r, this.start, this.end).length : 0;
        const events =
          this.template === "event"
            ? (r.engagements ?? []).filter(
                (e) => e.sides.length > 0 && e.clash >= this.start - 1e-9 && e.clash <= this.end + 1e-9
              ).length
            : 0;
        return {
          id: r.path,
          kind: "r" as const,
          name: r.name,
          range: `${fmtRange(r.start, r.end)}${dated ? ` · ${dated} 站有日期` : ""}${events ? ` · ${events} 场交战` : ""}`,
          layer: r.layer ?? "",
          path: r.path,
        };
      })
    );
    return `<div class="wz-sec wz-pick">
        <div class="wz-lbl">03 · 选素材（可选）</div>
        <div class="pick-bar">
          <input class="pick-search" data-f="search" value="${esc(this.search)}" placeholder="搜标点 / 路线…" />
          <span class="pick-count" data-count></span>
          <button type="button" class="wz-mini" data-all>全选筛选</button>
          <button type="button" class="wz-mini" data-none>清空</button>
        </div>
        <div class="pick-list">
          <div class="pick-grp">标点 · ${places.length}</div>
          ${placeRows || `<div class="pick-none">这个文件夹里没有标点</div>`}
          <div class="pick-grp">路线 · ${routes.length}</div>
          ${routeRows || `<div class="pick-none">这个文件夹里没有路线</div>`}
          <div class="pick-none is-hidden" data-picknone>没有匹配的素材</div>
        </div>
        <div class="wz-note">${
          this.template === "trail"
            ? "人物行迹：取所选路线里日期站最多的一条；每站按日期出一张卡，镜头逐站推进。年份范围内至少要有 2 个不同年份的日期站。"
            : this.template === "event"
            ? "事件始末：取所选路线里交战最多的一条；按出兵 / 推进 / 会战 / 收束出卡，双方军队颜色与推进由地图现有的交战渲染负责。年份范围要包住会战年。"
            : "不勾也能建：模板会只铺通用文字与镜头。勾上的标点 / 路线会进轨道，并写进上场层。"
        }</div>
      </div>
      ${this.foot(false, true)}`;
  }

  private foot(first: boolean, create = false): string {
    return `<div class="wz-foot">
      <span class="wz-err" data-err></span>
      <span class="wz-sp"></span>
      ${
        first
          ? `<button type="button" class="wz-btn" data-cancel>取消</button><button type="button" class="wz-btn pri" data-next>下一步</button>`
          : create
          ? `<button type="button" class="wz-btn" data-back>上一步</button><button type="button" class="wz-btn pri" data-create ${this.busy ? "disabled" : ""}>${this.busy ? "正在建故事…" : "创建故事"}</button>`
          : `<button type="button" class="wz-btn" data-back>上一步</button><button type="button" class="wz-btn pri" data-next>下一步</button>`
      }
    </div>`;
  }

  private onClick(ev: MouseEvent): void {
    const t = ev.target as HTMLElement;
    const tpl = t.closest("[data-tpl]") as HTMLElement | null;
    if (tpl) {
      const id = tpl.dataset.tpl as ShowTemplateId;
      if (templateInfo(id).id !== id) return;
      this.template = id;
      this.contentEl.querySelectorAll<HTMLElement>(".tpl").forEach((el) => {
        const on = el.dataset.tpl === id;
        el.classList.toggle("on", on);
        el.setAttribute("aria-pressed", String(on));
      });
      return;
    }
    if (t.closest("[data-cancel]")) { this.close(); return; }
    if (t.closest("[data-next]")) { this.next(); return; }
    if (t.closest("[data-back]")) {
      if (this.busy) return;
      this.step = this.step === 3 ? 2 : 1;
      this.render();
      return;
    }
    if (t.closest("[data-all]")) {
      this.setVisibleChecked(true);
      return;
    }
    if (t.closest("[data-none]")) {
      this.setVisibleChecked(false);
      return;
    }
    if (t.closest("[data-create]")) { void this.submit(); return; }
  }

  private onInput(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const f = el.dataset.f;
    if (!f) return;
    if (f === "name") this.name = el.value;
    else if (f === "folder") {
      const next = clipFolder(el.value);
      if (next !== this.folder) {
        this.selectedPlaces.clear();
        this.selectedRoutes.clear();
        this.seeded = false;
        this.seededKey = "";
      }
      this.folder = next;
    } else if (f === "start") this.startText = el.value;
    else if (f === "end") this.endText = el.value;
    else if (f === "search") {
      this.search = el.value;
      this.filterRows();
    }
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
    if (el.type !== "checkbox") return;
    const p = el.dataset.p;
    const r = el.dataset.r;
    if (p) {
      if (el.checked) this.selectedPlaces.add(p);
      else this.selectedPlaces.delete(p);
    } else if (r) {
      if (el.checked) this.selectedRoutes.add(r);
      else this.selectedRoutes.delete(r);
    }
    this.updateCount();
  }

  private next(): void {
    if (this.busy) return;
    this.error("");
    if (this.step === 1) {
      if (!this.name.trim()) { this.error("先给故事起个名字"); return; }
      this.step = 2;
      this.render();
      return;
    }
    if (this.step === 2) {
      const a = parseYearText(this.startText);
      const b = parseYearText(this.endText);
      if (a === undefined || b === undefined || a === null || b === null) {
        this.error("年份认不出来：写 184 / 200.5 / 前208");
        return;
      }
      if (a >= b) { this.error("起始年要早于结束年"); return; }
      this.start = a;
      this.end = b;
      const key = `${this.folder}|${a}|${b}`;
      if (key !== this.seededKey) {
        this.selectedPlaces.clear();
        this.selectedRoutes.clear();
        this.seeded = false;
      }
      this.step = 3;
      this.seedSelection();
      this.render();
    }
  }

  private seedSelection(): void {
    if (this.seeded || this.template === "blank") return;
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
      // 行迹只取一条主线：日期站最多的一条，并把它引用到的标点一起勾上。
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
      if (box.dataset.p) {
        if (on) this.selectedPlaces.add(box.dataset.p);
        else this.selectedPlaces.delete(box.dataset.p);
      }
      if (box.dataset.r) {
        if (on) this.selectedRoutes.add(box.dataset.r);
        else this.selectedRoutes.delete(box.dataset.r);
      }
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
    const rate = suggestTimebase(this.template, a, b);
    const secs = span / rate;
    el.setText(`共 ${span.toFixed(span < 10 ? 2 : 0)} 年 · 预计 ${secs.toFixed(1)} 秒 · 1秒 ≈ ${rate} 年（模板自动）`);
  }

  private error(msg: string): void {
    const el = this.contentEl.querySelector("[data-err]") as HTMLElement | null;
    if (el) el.textContent = msg;
  }

  private async submit(): Promise<void> {
    if (this.busy) return;
    if (!this.name.trim()) { this.error("先给故事起个名字"); return; }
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
    if (btn) { btn.disabled = true; btn.setText("正在建故事…"); }
    try {
      const ok = await this.opts.onSubmit({
        name: this.name.trim(),
        folder: clipFolder(this.folder),
        start: this.start,
        end: this.end,
        template: this.template,
        places,
        routes,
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
