/** 时间轴轨道面板（方案 C 核心）：图层=轨道组，标点/路线=轨道上的存在区间条。
 *
 *  交互（AE / 剪映式）：
 *  - 点/拖轨道区任意处 = 设播放头年份（地图实时预览该时刻）
 *  - 拖区间条两端 = 改这一条的 存在 起点/终点
 *  - 拖区间条中间 = 整体平移
 *  - 拖完松手回写笔记（行级替换 存在: 行，别处不动），防抖重建索引
 *  - 层头眼符 = 该层显隐（与图层面板同一份数据）
 *
 *  年份格式：整数年写 208；拖到月精度写 208-11（与解析端 YYYY-MM 对齐）。
 */
import { Place } from "../index/placeIndex";
import type { FangyuRoute } from "../index/placeIndex";
import type { Engagement } from "../scene/types";
import type { SceneEvent } from "../index/eventBook";
import { formatYearShort } from "../geo/year";

export interface TrackLayer {
  id: string;
  name: string;
  color: string;
  hidden: boolean;
  places: Place[];
  routes: FangyuRoute[];
}

/** 共享选中传进来的焦点：哪个组、哪条路线、哪个标点 */
export interface TrackFocus {
  layerId?: string | null;
  routePath?: string | null;
  placeId?: string | null;
}

export interface TracksHost {
  /** 播放头落点：设年份（null = 全部年代） */
  setYear(y: number | null): void;
  getYear(): number | null;
  getRange(): { min: number; max: number };
  /** 选中并飞到一个点 */
  focusPlace(p: Place): void;
  /** 选中一条路线（地图取景 + 属性面板切路线模式） */
  focusRoute(path: string): void;
  /** 选中一个分组（分组面板高亮 + 属性面板切组） */
  focusLayer(id: string): void;
  /** 层显隐切换（图层面板同步） */
  toggleLayer(id: string): void;
  /** 区间回写：改笔记的 存在 字段；返回是否成功 */
  writeInterval(path: string, start: number | null, end: number | null): Promise<boolean>;
  /** 事件册里的条目（只给时间轴用） */
  getEvents(): SceneEvent[];
  /** 打开事件册编辑器（省略 = 当前场景那本，没有就新建） */
  openEventEditor(bookPath?: string | null): void;
  /** 有位置的事件：取景到那个地方 */
  focusEvent(e: SceneEvent): void;
  /** 防抖重建索引 */
  scheduleRebuild(): void;
}

const LANE_H = 26;
/** 事件轨借 openGroups 记开合，用一个不会和图层 id 撞车的合成键 */
const EVENTS_GROUP = "__events__";

/** 轨道上的事件刻度（目前是交战命中年）。年份落在轨道范围内才画，
 *  同年多场合成一格，标题里列全——两条线在同一年会战，不该出现两个叠在一起的 ⚔。 */
export interface TrackTick {
  year: number;
  title: string;
}

interface TickRoute {
  engagements?: Engagement[];
}

export function routeTicks(r: TickRoute): TrackTick[] {
  const byYear = new Map<number, string[]>();
  for (const [i, eng] of (r.engagements ?? []).entries()) {
    if (!eng.sides.length) continue;
    const year = Math.max(...eng.sides.map((s) => Math.max(s.start, s.end)));
    const txt = eng.sides
      .map((s) => {
        const r0 = s.outcome === "lose" ? "败" : s.outcome === "win" ? "胜" : s.outcome === "draw" ? "和" : "未分";
        const k = s.kind === "cavalry" ? "骑" : s.kind === "navy" ? "水" : "步";
        return `${s.name}（${k}·${r0}）`;
      })
      .join(" ⚔ ");
    const list = byYear.get(year) ?? [];
    list.push(`第 ${i + 1} 场 ${fmtYear(year)}：${txt}`);
    byYear.set(year, list);
  }
  return [...byYear.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([year, titles]) => ({ year, title: titles.join("\n") }));
}

export class TimeTracks {
  private root: HTMLElement;
  private headsEl: HTMLElement;
  private lanesEl: HTMLElement;
  private playheadEl: HTMLElement;
  private yearsEl: HTMLElement;
  private layers: TrackLayer[] = [];
  private openGroups = new Set<string>();
  private focus: TrackFocus = {};
  private host: TracksHost;
  /** 拖拽中的区间条（不回写直到松手） */
  private drag: {
    kind: "move" | "start" | "end" | "playhead";
    path: string;
    el: HTMLElement;
    start0: number;
    end0: number;
    x0: number;
    pxPerYear: number;
    minYear: number;
    maxYear: number;
  } | null = null;

  constructor(parent: HTMLElement, host: TracksHost) {
    this.host = host;
    this.root = parent.createDiv({ cls: "fy-tracks" });

    const head = this.root.createDiv({ cls: "fy-tracks-head" });
    head.createSpan({ cls: "fy-tracks-title", text: "轨道" });
    this.rangeEl = head.createSpan({ cls: "fy-tracks-range text-small" });
    const collapse = head.createEl("button", { cls: "fy-btn fy-btn-mini", text: "收起" });
    collapse.onclick = () => this.setVisible(false);
    // 上缘拖高
    const resizer = this.root.createDiv({ cls: "fy-tracks-resize" });
    this.wireResize(resizer);

    const body = this.root.createDiv({ cls: "fy-tracks-body" });
    this.headsEl = body.createDiv({ cls: "fy-trk-heads" });
    const right = body.createDiv({ cls: "fy-trk-right" });
    this.yearsEl = right.createDiv({ cls: "fy-trk-years" });
    this.lanesEl = right.createDiv({ cls: "fy-trk-lanes" });
    this.playheadEl = right.createDiv({ cls: "fy-trk-playhead" });

    this.wirePlayhead();
    this.wireBarDrag();
  }

  private rangeEl: HTMLElement;

  setVisible(on: boolean) {
    this.root.toggleClass("is-hidden", !on);
    if (on) this.refresh(this.layers);
  }

  get visible() {
    return !this.root.hasClass("is-hidden");
  }

  /** 全量重绘（索引/图层变化后调用） */
  refresh(layers: TrackLayer[], focus: TrackFocus = {}) {
    this.layers = layers;
    this.focus = focus;
    // 选中的组自动展开，否则高亮在折叠的轨道里等于没有
    if (focus.layerId) this.openGroups.add(focus.layerId);
    if (!this.visible) return;
    const { min, max } = this.host.getRange();
    this.rangeEl.setText(`${fmtYear(min)} – ${fmtYear(max)}`);
    this.headsEl.empty();
    this.lanesEl.empty();
    this.yearsEl.empty();

    // 年刻度（6 段）
    for (let i = 0; i <= 6; i++) {
      const y = min + ((max - min) * i) / 6;
      const t = this.yearsEl.createSpan({ text: fmtYear(y) });
      t.style.left = ((i / 6) * 100) + "%";
    }

    if (!layers.length) {
      this.lanesEl.createDiv({ cls: "fy-tracks-empty", text: "没有分组（分组面板新建后这里出现轨道）" });
      this.syncPlayhead();
      return;
    }

    for (const l of layers) {
      const open = this.openGroups.has(l.id);
      const gh = this.headsEl.createDiv({
        cls: "fy-trk-head is-group" + (l.hidden ? " is-off" : "") + (this.focus.layerId === l.id ? " is-sel" : ""),
      });
      gh.createSpan({ cls: "fy-trk-caret", text: open ? "▾" : "▸" });
      const eye = gh.createSpan({ cls: "fy-trk-eye", text: l.hidden ? "🚫" : "👁" });
      eye.onclick = (ev) => {
        ev.stopPropagation();
        this.host.toggleLayer(l.id);
      };
      gh.createSpan({ cls: "fy-dot" }).style.background = l.color;
      gh.createSpan({ cls: "fy-trk-name", text: l.name });
      gh.createSpan({ cls: "fy-trk-n", text: `${l.places.length + l.routes.length}` });
      gh.onclick = () => {
        if (open) this.openGroups.delete(l.id);
        else this.openGroups.add(l.id);
        // 顺便把这一组选中：地图、分组、路线、属性四处跟着走（refresh 由宿主触发）
        this.host.focusLayer(l.id);
      };

      if (!open) continue;
      for (const p of l.places) this.addLane(l, p.start, p.end, p.label || p.title, l.color, p.path, false, p.id);
      for (const r of l.routes) this.addLane(l, r.start, r.end, r.name, "var(--fy-route-blue)", r.path, true, undefined, routeTicks(r));
    }
    this.renderEventGroup();
    this.syncPlayhead();
  }

  /** 事件轨：事件册里的条目，一条一行。点一下把播放头挪过去。
   *  与分组轨道同一个开合机制（借 openGroups 的一个合成 id）。 */
  private renderEventGroup() {
    const events = this.host.getEvents();
    if (!events.length) return;
    const { min, max } = this.host.getRange();
    const open = this.openGroups.has(EVENTS_GROUP);
    const gh = this.headsEl.createDiv({ cls: "fy-trk-head is-group is-events" });
    gh.createSpan({ cls: "fy-trk-caret", text: open ? "▾" : "▸" });
    gh.createSpan({ cls: "fy-trk-ico", text: "◆" });
    gh.createSpan({ cls: "fy-trk-name", text: "事件" });
    gh.createSpan({ cls: "fy-trk-n", text: String(events.length) });
    const add = gh.createEl("button", { cls: "fy-trk-add", text: "＋", title: "编辑事件册（当前场景没有就新建一本）" });
    add.onclick = (ev) => {
      ev.stopPropagation();
      this.host.openEventEditor(null);
    };
    gh.onclick = () => {
      if (open) this.openGroups.delete(EVENTS_GROUP);
      else this.openGroups.add(EVENTS_GROUP);
      this.refresh(this.layers, this.focus);
    };
    if (!open) return;
    const pct = (v: number) => ((v - min) / (max - min)) * 100;
    for (const e of events) {
      const h = this.headsEl.createDiv({ cls: "fy-trk-head is-item is-event" });
      h.createSpan({ cls: "fy-trk-ico", text: "◆" });
      h.createSpan({ cls: "fy-trk-name", text: e.name });
      h.title = [e.name, `${fmtYear(e.year)}${e.end ? "–" + fmtYear(e.end) : ""}`, e.where, e.note].filter(Boolean).join(" · ") + "\n双击 = 编辑这本事件册";
      h.ondblclick = () => this.host.openEventEditor(e.path);
      const lane = this.lanesEl.createDiv({ cls: "fy-trk-lane" });
      lane.style.height = LANE_H + "px";
      const span = e.end != null && e.end > e.year;
      // 区间事件：细带与标签是两个元素。带按百分比定宽，标签按内容撑开——
      // 合成一个元素的话，184..189 这种窄带会把文字裁没
      if (span) {
        const band = lane.createDiv({ cls: "fy-trk-band" });
        band.style.left = pct(e.year) + "%";
        band.style.width = Math.max(0.7, pct(e.end) - pct(e.year)) + "%";
        band.title = `${e.name} ${fmtYear(e.year)}–${fmtYear(e.end)}`;
      }
      const el = lane.createDiv({ cls: "fy-trk-event" + (span ? " is-span" : "") });
      const label = `${span ? "" : "◆ "}${e.name} ${fmtYear(e.year)}${span ? "–" + fmtYear(e.end) : ""}`;
      el.setText(label);
      el.title = e.where ? `${e.name} · ${e.where}` : e.name;
      el.style.left = pct(e.year) + "%";
      // 靠右端的事件反向锚定，否则胶囊顶出轨道、把轨道区撑出横向滚动
      if (!span && pct(e.year) > 88) el.addClass("is-flip");
      el.addEventListener("click", () => {
        this.host.setYear(e.year);
        this.host.focusEvent(e);
      });
    }
  }

  private addLane(
    l: TrackLayer,
    start: number | null,
    end: number | null,
    label: string,
    color: string,
    path: string,
    isRoute: boolean,
    placeId?: string,
    ticks: TrackTick[] = []
  ) {
    const { min, max } = this.host.getRange();
    const selected = isRoute ? this.focus.routePath === path : !!placeId && this.focus.placeId === placeId;
    const h = this.headsEl.createDiv({ cls: "fy-trk-head is-item" + (selected ? " is-sel" : "") });
    h.createSpan({ cls: "fy-trk-ico", text: isRoute ? "⤳" : "📍" });
    h.createSpan({ cls: "fy-trk-name", text: label });
    const lane = this.lanesEl.createDiv({ cls: "fy-trk-lane" });
    lane.style.height = LANE_H + "px";
    const pct = (v: number) => ((v - min) / (max - min)) * 100;
    // 事件刻度：年代没设的路线也能有战事（交战自己带年份），所以两个分支都要画
    const mkTicks = () => {
      for (const t of ticks) {
        if (t.year < min || t.year > max) continue;
        const el = lane.createSpan({ cls: "fy-trk-tick", text: "⚔︎" });
        el.style.left = pct(t.year) + "%";
        el.title = `${t.title}\n点一下把播放头挪到这个命中年`;
        el.addEventListener("click", (ev) => {
          ev.stopPropagation();
          this.host.setYear(t.year);
          this.host.focusRoute(path);
        });
      }
    };

    if (start == null) {
      // 无时间：灰色占位提示（点它可在图上选中）
      const hint = lane.createSpan({ cls: "fy-trk-undated" + (selected ? " is-sel" : ""), text: "未设年代" });
      hint.onclick = () => {
        const p = l.places.find((x) => x.path === path);
        if (p) this.host.focusPlace(p);
      };
      mkTicks();
      return;
    }
    const e2 = end != null && end > start ? end : start + 0.5;
    const bar = lane.createDiv({ cls: "fy-trk-bar" + (isRoute ? " is-route" : "") });
    bar.style.left = pct(start) + "%";
    bar.style.width = Math.max(0.7, pct(e2) - pct(start)) + "%";
    bar.style.background = isRoute ? "" : color;
    if (selected) bar.addClass("is-sel");
    bar.setText(`${label} ${fmtYear(start)}${e2 - start > 0.6 ? "–" + fmtYear(e2) : ""}`);
    bar.dataset.path = path;
    const mkHandle = (which: "start" | "end") => {
      const hd = bar.createDiv({ cls: "fy-trk-handle fy-trk-handle-" + which });
      hd.title = which === "start" ? "拖改起点（回到笔记「存在:」）" : "拖改终点";
      return hd;
    };
    mkHandle("start");
    mkHandle("end");
    // 点击条身 = 选中该点并跳播放头
    bar.addEventListener("click", () => {
      this.host.setYear(start);
      if (isRoute) {
        this.host.focusRoute(path);
        return;
      }
      const p = l.places.find((x) => x.path === path);
      if (p) this.host.focusPlace(p);
    });
    mkTicks();
  }

  /** 播放头位置同步（year 变化时每帧调，便宜） */
  syncPlayhead() {
    const { min, max } = this.host.getRange();
    const y = this.host.getYear();
    if (y == null) {
      this.playheadEl.style.display = "none";
      return;
    }
    this.playheadEl.style.display = "";
    this.playheadEl.style.left = (((y - min) / (max - min)) * 100) + "%";
  }

  // ---------- 交互 ----------

  private laneGeom() {
    const { min, max } = this.host.getRange();
    const w = this.lanesEl.clientWidth;
    return { min, max, pxPerYear: w / Math.max(1e-6, max - min), left: this.lanesEl.getBoundingClientRect().left };
  }

  private wirePlayhead() {
    const area = this.playheadEl.parentElement!;
    const down = (ev: PointerEvent) => {
      if ((ev.target as HTMLElement).closest(".fy-trk-bar")) return; // 条身上有独立逻辑
      this.drag = { kind: "playhead", path: "", el: this.playheadEl, start0: 0, end0: 0, x0: ev.clientX, pxPerYear: 0, minYear: 0, maxYear: 0 };
      this.applyPlayhead(ev);
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    const move = (ev: PointerEvent) => {
      if (this.drag?.kind === "playhead") this.applyPlayhead(ev);
    };
    const up = () => {
      this.drag = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    area.addEventListener("pointerdown", down);
  }

  private applyPlayhead(ev: PointerEvent) {
    const g = this.laneGeom();
    const y = g.min + (ev.clientX - g.left) / g.pxPerYear;
    this.host.setYear(Math.max(g.min, Math.min(g.max, y)));
  }

  /** 区间条拖拽（事件委托在 lanes 容器） */
  private wireBarDrag() {
    this.lanesEl.addEventListener("pointerdown", (ev) => {
      const bar = (ev.target as HTMLElement).closest(".fy-trk-bar") as HTMLElement | null;
      if (!bar) return;
      ev.preventDefault();
      const path = bar.dataset.path || "";
      const { min, max } = this.host.getRange();
      // 当前条的起终（从 style 反推，拖拽中实时更新）
      const pctL = parseFloat(bar.style.left);
      const pctW = parseFloat(bar.style.width);
      const start0 = min + (pctL / 100) * (max - min);
      const end0 = start0 + (pctW / 100) * (max - min);
      const handle = (ev.target as HTMLElement).closest(".fy-trk-handle");
      const kind = handle ? ((handle as HTMLElement).classList.contains("fy-trk-handle-start") ? "start" : "end") : "move";
      this.drag = { kind, path, el: bar, start0, end0, x0: ev.clientX, pxPerYear: this.laneGeom().pxPerYear, minYear: min, maxYear: max };
      bar.addClass("is-dragging");

      const move = (e: PointerEvent) => this.applyBarDrag(e);
      const up = (e: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        bar.removeClass("is-dragging");
        this.commitBarDrag(e);
        this.drag = null;
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  private applyBarDrag(ev: PointerEvent) {
    const d = this.drag;
    if (!d || d.kind === "playhead") return;
    const dy = (ev.clientX - d.x0) / d.pxPerYear;
    const { min, max } = this.host.getRange();
    const clamp = (v: number) => Math.max(min, Math.min(max, v));
    let s = d.start0;
    let e = d.end0;
    if (d.kind === "start") s = clamp(Math.min(d.start0 + dy, d.end0 - 0.1));
    else if (d.kind === "end") e = clamp(Math.max(d.end0 + dy, d.start0 + 0.1));
    else {
      const len = d.end0 - d.start0;
      s = clamp(d.start0 + dy);
      e = s + len;
      if (e > max) {
        e = max;
        s = e - len;
      }
    }
    const pct = (v: number) => ((v - min) / (max - min)) * 100;
    d.el.style.left = pct(s) + "%";
    d.el.style.width = Math.max(0.7, pct(e) - pct(s)) + "%";
    d.el.setText(`${d.el.textContent?.split("  ")[0] ?? ""}`);
  }

  private async commitBarDrag(ev: PointerEvent) {
    const d = this.drag;
    if (!d) return;
    const dy = (ev.clientX - d.x0) / d.pxPerYear;
    const { min, max } = this.host.getRange();
    const clamp = (v: number) => Math.max(min, Math.min(max, v));
    let s = d.start0;
    let e = d.end0;
    if (d.kind === "start") s = clamp(Math.min(d.start0 + dy, d.end0 - 0.1));
    else if (d.kind === "end") e = clamp(Math.max(d.end0 + dy, d.start0 + 0.1));
    else {
      const len = d.end0 - d.start0;
      s = clamp(d.start0 + dy);
      e = s + len;
      if (e > max) {
        e = max;
        s = e - len;
      }
    }
    // 月精度：0.1 年粒度换算成 YYYY-MM；恰整数年写整数
    const ok = await this.host.writeInterval(d.path, s, e);
    if (ok) {
      this.host.scheduleRebuild();
      new Notice(`存在区间 → ${fmtInterval(s, e)}（已写回笔记）`);
    }
  }

  private wireResize(resizer: HTMLElement) {
    resizer.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      const h0 = this.root.getBoundingClientRect().height;
      const y0 = ev.clientY;
      const move = (e: PointerEvent) => {
        const h = Math.max(120, Math.min(460, h0 + (y0 - e.clientY)));
        this.root.style.height = h + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }
}

/** 年显示：整数年直接写；带小数写 YYYY-MM（与解析端对齐） */
export function fmtYear(v: number): string {
  return formatYearShort(v);
}

/** 写 `存在:` 的「止」端。解析端把月份当「含该月末」（`asEnd` 会补一个月），
 *  所以 126 年 2 月初这个瞬间要写成 `126-01`；沿用起点那套写法（+1 月）会让读回来的值
 *  多 1/12 年——每拖一次标点，止端就累积漂一格。 */
export function fmtYearEnd(v: number): string {
  const MONTH = 1 / 12;
  const whole = Math.floor(v + 1e-6);
  const frac = v - whole;
  const idx = Math.round(frac * 12);
  if (frac > 1e-6 && Math.abs(frac - idx * MONTH) < 1e-5 && idx >= 1 && idx <= 12) {
    return `${whole}-${String(idx).padStart(2, "0")}`;
  }
  return fmtYear(v);
}

export function fmtInterval(s: number, e: number): string {
  return e - s <= 0.15 ? fmtYear(s) : `${fmtYear(s)}..${fmtYearEnd(e)}`;
}

import { Notice } from "obsidian";
