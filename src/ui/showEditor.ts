/** 演出台：基于场景笔记的『演出』编辑器。
 *
 *  场景 = 一场演出；左侧播放列表直接切场景；中间是年谱（幕 / 节奏 / 事件 / 素材轨 / 镜头）；
 *  右侧素材架 + 检视器。标点的 `关键帧:` 在这里编辑并写回笔记；区间仍写 `存在:`。
 *
 *  和旧 TimeTracks 的关系：它把图层镜像成轨道，这里把「素材」变成可编排的轨；
 *  播放、时间域、幕、镜头、事件都继续复用 anim/TimeMap + Player + scene/*。
 *  美术语言：B1 总谱（暖纸 / 朱印 / 等宽注记）。
 */
import { App, Menu, Modal, Notice, TFile } from "obsidian";
import type { Place, FangyuRoute } from "../index/placeIndex";
import type { Act, CameraKey, PlaceKeyframe, TempoData } from "../scene/types";
import type { SceneEvent } from "../index/eventBook";
import type { AnimProps } from "../anim/track";
import { DEFAULT_RATE, TimeMap } from "../anim/timeMap";
import { easeOf } from "../anim/ease";
import { formatYearShort, parseYearToken } from "../geo/year";
import { keyframeBlockLines, KEYFRAME_KEYS } from "../show/keyframes";
// 16 号批 3b：播放控件与年份框和时间条共用同一套
import { playGlyph, parseYearText, TRANSPORT_TITLE, yearFieldHTML } from "./transport";
// 16 号批 4：镜头帧写回场景笔记的 `镜头:`
import { addAct, addCameraKey, dropAct, dropCameraKey, updateAct, updateTempo } from "../scene/write";

export interface ShowSceneMeta {
  path: string;
  name: string;
  folder: string;
  mtime: number;
  range?: { start: number; end: number } | null;
  acts?: number;
  tempo?: TempoData | null;
}

export interface ShowLayerInfo {
  id: string;
  name: string;
  color: string;
  hidden: boolean;
  order: number;
}

export interface ShowData {
  activePath: string;
  activeName: string;
  activeFolder: string;
  scenes: ShowSceneMeta[];
  places: Place[];
  routes: FangyuRoute[];
  layers: ShowLayerInfo[];
  events: SceneEvent[];
  tempo: TempoData | null;
  camera: CameraKey[];
  sceneRange: { start: number; end: number } | null;
  allRange: { min: number; max: number };
  sceneSource: string;
  rowHidden: Record<string, boolean>;
}

export interface ShowHost {
  getData(): ShowData;
  refresh(): void;
  setYear(y: number | null): void;
  getYear(): number | null;
  isPlaying(): boolean;
  getSpeed(): number;
  getLoop(): boolean;
  togglePlay(): void;
  stepYear(d: number): void;
  cycleSpeed(): void;
  toggleLoop(): void;
  /** 镜头跟随（16 号批 1 从取景面板挪过来的，播放时才有意义） */
  getCamFollow(): boolean;
  toggleCameraFollow(): void;
  playWindow(start: number, end: number): void;
  pause(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): Promise<void>;
  redo(): Promise<void>;
  selectPlace(p: Place): void;
  selectRoute(r: FangyuRoute): void;
  focusPlace(p: Place): void;
  focusRoute(r: FangyuRoute): void;
  openRouteStudio(path: string): void;
  openEventEditor(): void;
  openNote(path: string): void;
  /** 当前视图（拍镜头帧用）：中心 + 缩放 */
  getView(): { lng: number; lat: number; zoom: number };
  /** 跑一个插件命令（导出这类入口统一收在 ⋯ 里，别再各自摊在面板上） */
  runCommand(id: string): void;
  switchShow(path: string, name: string): Promise<void>;
  createShow(opts: { name: string; folder: string; start: number; end: number }): Promise<{ path: string; name: string } | null>;
  duplicateShow(): Promise<{ path: string; name: string } | null>;
  toggleRowHidden(id: string): void;
  writePlaceInterval(place: Place, start: number, end: number): Promise<boolean>;
  writeRouteInterval(route: FangyuRoute, start: number, end: number): Promise<boolean>;
  writeKeys(place: Place, keys: PlaceKeyframe[]): Promise<boolean>;
  resolveMaterial(id: string): { kind: "place"; place: Place } | { kind: "route"; route: FangyuRoute } | null;
  samplePlace(p: Place, year: number): AnimProps | null;
  close(): void;
  getShowHeight(): number;
  saveShowHeight(h: number): void;
  app: App;
}

const MIN_SHOW_H = 280;

type ShowSel =
  | { kind: "place"; id: string; prop: keyof Omit<AnimProps, "trail">; keyT?: number }
  | { kind: "route"; path: string }
  | { kind: "camera"; keyT?: number }
  | { kind: "event"; id: string }
  | { kind: "act"; idx: number }
  | { kind: "tempo" }
  | null;

interface TrackRow {
  key: string;
  kind: "place" | "route";
  place?: Place;
  route?: FangyuRoute;
  name: string;
  layerName: string;
  color: string;
  hidden: boolean;
  start: number | null;
  end: number | null;
  keys: PlaceKeyframe[];
  order: number;
}

const ESC_MAP: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: unknown): string => String(s ?? "").replace(/[&<>"']/g, (c) => ESC_MAP[c]);
const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v));
const safeColor = (v: unknown, fallback: string): string => {
  const s = String(v ?? "").trim();
  return /^#[0-9a-f]{3,8}$/i.test(s) || /^(rgb|hsl)a?\([0-9.,%\s]+\)$/i.test(s) ? s : fallback;
};

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");
const FERMATA =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 15a8 8 0 0 1 16 0"></path><circle cx="12" cy="18" r="1.4" fill="currentColor" stroke="none"></circle></svg>';

const PROPS: Array<[keyof Omit<AnimProps, "trail">, string, number, number, number, string]> = [
  ["opacity", "透明度", 0, 1, 0.01, ""],
  ["scale", "缩放", 0.5, 1.6, 0.01, "×"],
  ["aura", "光环", 0, 3, 0.05, "×"],
  ["auraAlpha", "光环透明度", 0, 1, 0.01, ""],
  ["lift", "浮现", -40, 40, 1, "px"],
  ["saturate", "饱和", 0, 1, 0.01, ""],
];
const PROP_MAP = new Map(PROPS.map((p) => [p[0], p]));
const propDef = (k: keyof Omit<AnimProps, "trail">) => PROP_MAP.get(k) ?? PROPS[0];
const EASES: Array<[string, string]> = [
  ["linear", "线性"],
  ["inOut", "缓入出"],
  ["outCubic", "出立方"],
  ["outBack", "回弹"],
];

function fmtYear(v: number | null): string {
  return v == null ? "—" : formatYearShort(v);
}
function fmtRange(a: number | null, b: number | null): string {
  if (a == null) return "未设年代";
  if (b == null || Math.abs(a - b) < 1e-6) return fmtYear(a);
  return `${fmtYear(a)}–${fmtYear(b)}`;
}
function fmtSpan(a: number, b: number): string {
  return `${fmtYear(a)}–${fmtYear(b)}`;
}
function fmtClock(s: number): string {
  const x = Math.max(0, s);
  return `${pad(Math.floor(x / 60))}:${pad(Math.floor(x % 60))}.${Math.floor((x % 1) * 10)}`;
}
function fmtSecs(s: number): string {
  if (!isFinite(s)) return "—";
  return s < 60 ? s.toFixed(1) + "s" : `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;
}
function monthSnap(y: number): number {
  return Math.round(y * 12) / 12;
}
function keysFor(keys: PlaceKeyframe[] | undefined, prop: string): PlaceKeyframe[] {
  return (keys ?? []).filter((k) => k && Number.isFinite(k.t) && k.props && (k.props as any)[prop] != null).slice().sort((a, b) => a.t - b.t);
}
function sampleProp(keys: PlaceKeyframe[] | undefined, prop: string, year: number): number | null {
  const arr = keysFor(keys, prop);
  if (!arr.length) return null;
  if (year <= arr[0].t) return (arr[0].props as any)[prop];
  if (year >= arr[arr.length - 1].t) return (arr[arr.length - 1].props as any)[prop];
  for (let i = 1; i < arr.length; i++) {
    const b = arr[i], a = arr[i - 1];
    if (year <= b.t) {
      const span = b.t - a.t;
      if (span <= 1e-9) return (b.props as any)[prop];
      const u = (year - a.t) / span;
      const e = easeOf(b.ease)(u);
      return (a.props as any)[prop] + ((b.props as any)[prop] - (a.props as any)[prop]) * e;
    }
  }
  return (arr[arr.length - 1].props as any)[prop];
}
function cameraAt(keys: CameraKey[], year: number): { zoom: number; lng: number; lat: number } | null {
  if (!keys.length) return null;
  if (year <= keys[0].t) return { zoom: keys[0].zoom, lng: keys[0].lng, lat: keys[0].lat };
  if (year >= keys[keys.length - 1].t) {
    const k = keys[keys.length - 1];
    return { zoom: k.zoom, lng: k.lng, lat: k.lat };
  }
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i], a = keys[i - 1];
    if (year <= b.t) {
      const span = b.t - a.t;
      const u = span > 0 ? (year - a.t) / span : 1;
      const e = easeOf(b.ease)(u);
      return {
        zoom: a.zoom + (b.zoom - a.zoom) * e,
        lng: a.lng + (b.lng - a.lng) * e,
        lat: a.lat + (b.lat - a.lat) * e,
      };
    }
  }
  return null;
}
function niceStep(raw: number): number {
  const list = [0.25, 0.5, 1, 2, 5, 10, 20, 50, 100];
  return list.find((s) => s >= raw) ?? 200;
}
function sceneWinOf(d: ShowData): { start: number; end: number } {
  const sane = (a: number | null | undefined, b: number | null | undefined) =>
    a != null && isFinite(a) && (b == null || !isFinite(b) || b - a >= 0.25);
  if (d.sceneRange && sane(d.sceneRange.start, d.sceneRange.end)) {
    return { start: d.sceneRange.start, end: Math.max(d.sceneRange.end, d.sceneRange.start + 0.25) };
  }
  const acts = d.tempo?.acts ?? [];
  if (acts.length) {
    const a = Math.min(...acts.map((x) => x.from));
    const b = Math.max(...acts.map((x) => x.to));
    if (b - a >= 0.25) return { start: a, end: b };
  }
  let lo = Infinity, hi = -Infinity;
  for (const p of d.places) {
    if (p.start == null) continue;
    lo = Math.min(lo, p.start);
    hi = Math.max(hi, p.end ?? p.start + 1);
  }
  for (const r of d.routes) {
    if (r.start == null) continue;
    lo = Math.min(lo, r.start);
    hi = Math.max(hi, r.end ?? r.start + 1);
  }
  for (const e of d.events) {
    lo = Math.min(lo, e.year);
    hi = Math.max(hi, e.end ?? e.year);
  }
  if (lo < hi) return { start: lo, end: hi };
  return { start: d.allRange.min, end: d.allRange.max };
}
function sceneTMOf(d: ShowData): TimeMap {
  const w = sceneWinOf(d);
  return new TimeMap(w.start, w.end, {
    rate: d.tempo?.rate,
    segments: d.tempo?.segments,
    holds: d.tempo?.holds,
  });
}
function rateAt(d: ShowData, y: number): number {
  let r = d.tempo?.rate ?? DEFAULT_RATE;
  for (const s of d.tempo?.segments ?? []) if (y >= s.from && y < s.to) r = s.rate;
  return r;
}

export class ShowEditor {
  private root: HTMLElement;
  private host: ShowHost;
  private data: ShowData | null = null;
  private open = false;
  private winMode: "scene" | "all" = "scene";
  private sel: ShowSel = null;
  private railTab: "lib" | "insp" = "insp";
  private libTab: "place" | "route" | "event" = "place";
  private query = "";
  private prop: keyof Omit<AnimProps, "trail"> = "opacity";
  private height = 540;
  private raf = 0;
  private lastActive: string | null = null;
  private lastSig = "";
  private dragging: null | {
    kind: "move" | "start" | "end" | "playhead" | "kf" | "curve";
    x0: number;
    ppy: number;
    moved: boolean;
    label: string;
    bar?: HTMLElement;
    row?: TrackRow;
    prop?: keyof Omit<AnimProps, "trail">;
    key?: PlaceKeyframe;
    s0?: number;
    e0?: number;
    t0?: number;
    win?: { start: number; end: number };
    guide?: HTMLElement;
  } = null;
  private pop?: HTMLElement;
  private dragMat: { kind: "place" | "route"; id: string; name: string } | null = null;
  private suppressClick = false;
  private scrollSel = false;
  private folded = new Set<string>();
  private laneW = 900;

  constructor(parent: HTMLElement, host: ShowHost) {
    this.host = host;
    this.height = Math.max(MIN_SHOW_H, Math.round(host.getShowHeight() || 540));
    this.root = parent.createDiv({ cls: "fy-show is-hidden" });
    this.applyHeight();
    this.root.addEventListener("click", (ev) => this.onClick(ev));
    this.root.addEventListener("dblclick", (ev) => this.onDblClick(ev));
    this.root.addEventListener("pointerdown", (ev) => this.onPointerDown(ev));
    this.root.addEventListener("input", (ev) => this.onInput(ev));
    this.root.addEventListener("change", (ev) => this.onChange(ev));
    this.root.addEventListener("dragstart", (ev) => this.onDragStart(ev));
    this.root.addEventListener("dragover", (ev) => this.onDragOver(ev));
    this.root.addEventListener("dragleave", () => this.hideDrag());
    this.root.addEventListener("drop", (ev) => this.onDrop(ev));
    this.root.addEventListener("dragend", () => this.hideDrag());
  }

  get visible(): boolean {
    return this.open;
  }

  setVisible(on: boolean) {
    if (this.open === on) return;
    this.open = on;
    this.root.toggleClass("is-hidden", !on);
    if (on) {
      this.applyHeight();
      this.refresh();
      this.startRaf();
    } else {
      this.stopRaf();
    }
  }

  /** 地图尺寸变化后重新夹取高度；不覆盖用户存的偏好值 */
  resize() {
    this.applyHeight();
  }

  private maxHeight(): number {
    const map = this.root.closest(".fy-map-wrap") as HTMLElement | null;
    const h = map && map.clientHeight > 0 ? map.clientHeight : window.innerHeight;
    return Math.max(MIN_SHOW_H, h - 80);
  }

  private applyHeight() {
    const h = clamp(this.height, MIN_SHOW_H, this.maxHeight());
    this.root.style.height = h + "px";
  }

  /** 地图索引 / 场景 / 槽位变化后重取数据 */
  refresh() {
    this.data = this.host.getData();
    const active = this.data.activePath;
    if (active !== this.lastActive) {
      this.lastActive = active;
      this.sel = null;
      this.winMode = "scene";
      this.railTab = "insp";
      // 全库总览不强行改年份；具体一场演出才把播放头放到开场
      if (this.open && active) this.host.setYear(this.sceneWin().start);
    }
    if (this.open && this.host.getYear() == null) {
      this.host.setYear(this.sceneWin().start);
    }
    this.render();
    if (this.open) this.sync();
  }

  /** 场景运行时每一帧调；内部 rAF 也调，保留给宿主 */
  syncPlayhead() {
    this.sync();
  }

  destroy() {
    this.stopRaf();
    this.root.remove();
  }

  private startRaf() {
    if (this.raf) return;
    const step = () => {
      this.raf = 0;
      if (!this.open) return;
      this.sync();
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }

  private stopRaf() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  // ---------- 数据派生 ----------

  private sceneWin(): { start: number; end: number } {
    if (!this.data) return { start: 0, end: 1 };
    if (!this.data.activePath) return { start: this.data.allRange.min, end: this.data.allRange.max };
    return sceneWinOf(this.data);
  }
  private viewWin(): { start: number; end: number } {
    if (!this.data) return { start: 0, end: 1 };
    return this.winMode === "all" ? { start: this.data.allRange.min, end: this.data.allRange.max } : this.sceneWin();
  }
  private tm(): TimeMap {
    return this.data ? sceneTMOf(this.data) : new TimeMap(0, 1, {});
  }
  private activeMeta(): ShowSceneMeta | null {
    if (!this.data) return null;
    return this.data.scenes.find((s) => s.path === this.data!.activePath) ?? null;
  }
  private actAt(y: number | null): Act | null {
    if (!this.data || y == null) return null;
    const acts = this.data.tempo?.acts ?? [];
    let hit: Act | null = null;
    for (const a of acts) if (y >= a.from && y < a.to) hit = a;
    return hit;
  }
  private rows(): TrackRow[] {
    if (!this.data) return [];
    const d = this.data;
    const layerOf = (name: string) => d.layers.find((l) => l.name === name);
    const all: TrackRow[] = [];
    for (const p of d.places) {
      const l = layerOf(p.layer);
      all.push({
        key: "p:" + p.id,
        kind: "place",
        place: p,
        name: p.label || p.title,
        layerName: p.layer,
        color: safeColor(l?.color, "#8a8f98"),
        hidden: !!d.rowHidden[p.id] || !!l?.hidden,
        start: p.start,
        end: p.end,
        keys: p.keys ?? [],
        order: l ? l.order : -999,
      });
    }
    for (const r of d.routes) {
      const l = layerOf(r.layer || "");
      all.push({
        key: "r:" + r.path,
        kind: "route",
        route: r,
        name: r.name,
        layerName: r.layer || "未挂靠",
        color: safeColor(r.color || l?.color, "#5b7d8c"),
        hidden: !!d.rowHidden[r.path] || !!l?.hidden,
        start: r.start,
        end: r.end,
        keys: [],
        order: l ? l.order : -998,
      });
    }
    all.sort((a, b) => b.order - a.order || (a.kind === b.kind ? a.name.localeCompare(b.name, "zh") : a.kind === "place" ? -1 : 1));
    return all;
  }
  private rowOf(key: string): TrackRow | null {
    return this.rows().find((r) => r.key === key) ?? null;
  }
  private selectedPlace(): Place | null {
    if (!this.sel || this.sel.kind !== "place" || !this.data) return null;
    return this.data.places.find((p) => p.id === (this.sel as any).id) ?? null;
  }
  private selectedRoute(): FangyuRoute | null {
    if (!this.sel || this.sel.kind !== "route" || !this.data) return null;
    return this.data.routes.find((r) => r.path === (this.sel as any).path) ?? null;
  }
  private selRow(): TrackRow | null {
    if (!this.sel) return null;
    if (this.sel.kind === "place") return this.rows().find((r) => r.place?.id === (this.sel as any).id) ?? null;
    if (this.sel.kind === "route") return this.rows().find((r) => r.route?.path === (this.sel as any).path) ?? null;
    return null;
  }
  private activeRateLabel(): string {
    if (!this.data) return "—";
    const y = this.host.getYear();
    return y == null ? "—" : rateAt(this.data, y).toFixed(2);
  }

  // ---------- 渲染 ----------

  private render() {
    if (!this.data) return;
    const d = this.data;
    const idx = Math.max(0, d.scenes.findIndex((s) => s.path === d.activePath));
    const n = d.scenes.length;
    const oldRl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (oldRl && oldRl.clientWidth > 0) this.laneW = oldRl.clientWidth;
    this.root.innerHTML = `${this.headerHTML(d, idx, n)}${this.bodyHTML(d, idx, n)}${this.footHTML(d)}`;
    this.ensureResizeHandle();
    this.bindIcons();
    this.wireYearInput();
    this.applyPlayhead();
  }

  /** 年份框：回车生效、Esc 还原、失焦提交。
   *  与时间条上那一个共用同一套解析（parseYearText），认不出来就还原，绝不乱改年份。 */
  private wireYearInput() {
    const inp = this.root.querySelector("[data-year-input]") as HTMLInputElement | null;
    if (!inp) return;
    const paint = () => {
      const y = this.host.getYear();
      inp.value = y == null ? "" : fmtYear(y);
    };
    const commit = () => {
      const r = parseYearText(inp.value);
      if (r === undefined) {
        paint();
        return;
      }
      this.host.setYear(r);
    };
    inp.addEventListener("keydown", (ev) => {
      ev.stopPropagation(); // 输入框里打字不该被播放快捷键吃掉（空格是播放）
      if (ev.key === "Enter") {
        ev.preventDefault();
        commit();
        inp.blur();
      } else if (ev.key === "Escape") {
        paint();
        inp.blur();
      }
    });
    inp.addEventListener("blur", commit);
  }

  /** render() 会重写 innerHTML，把手必须每次补回 */
  private ensureResizeHandle() {
    const rz = this.root.createDiv({ cls: "fy-show-resize" });
    rz.title = "拖动调整演出台高度";
    rz.addEventListener("pointerdown", (ev) => this.startResize(ev));
  }

  private headerHTML(d: ShowData, idx: number, n: number): string {
    const meta = this.activeMeta();
    const w = this.sceneWin();
    const range = fmtSpan(w.start, w.end);
    const acts = d.tempo?.acts?.length ?? 0;
    const year = this.host.getYear();
    const tm = this.tm();
    const play = year == null ? 0 : tm.playAt(year) - tm.playAt(w.start);
    const dur = tm.duration;
    const playing = this.host.isPlaying();
    const loop = this.host.getLoop();
    const camFollow = this.host.getCamFollow();
    const canU = this.host.canUndo();
    const canR = this.host.canRedo();
    return `<header class="fy-show-head">
      <div class="fy-show-id">
        <div class="kicker">FY · 演出台 <em>NO. ${pad(idx + 1)} / ${pad(Math.max(n, 1))}</em></div>
        <div class="title-row"><h2>${esc(d.activeName || "全库 · 总谱")}</h2><span class="tag">${d.activePath ? "场景" : "总览"}</span></div>
        <div class="note">${esc(d.activeFolder || "所有笔记")} · ${range} · ${acts} 幕${meta?.mtime ? " · " + new Date(meta.mtime).toLocaleDateString("zh-CN") : ""}</div>
      </div>
      <div class="fy-show-transport">
        <button class="tbtn" data-tr="home" title="回到本场起点">⏮</button>
        <button class="tbtn" data-tr="back" title="${TRANSPORT_TITLE.back}">◀</button>
        <button class="tbtn play" data-tr="play" title="${TRANSPORT_TITLE.play}">${playGlyph(playing)}</button>
        <button class="tbtn" data-tr="fwd" title="${TRANSPORT_TITLE.fwd}">▶</button>
        <button class="tbtn" data-tr="end" title="到本场终点">⏭</button>
        <div class="clock"><span class="c"><b data-clock>${fmtClock(play)}</b><small> / ${fmtClock(dur)}</small></span><span class="y">年 ${yearFieldHTML(year)} · <span data-rate>${this.activeRateLabel()}</span> 年/秒 · <span data-loopword>${loop ? "循环" : "一次"}</span></span></div>
        <button class="tbtn small" data-tr="speed" data-speed title="${TRANSPORT_TITLE.speed}">${this.host.getSpeed()}×</button>
        <button class="tbtn small ${loop ? "on" : ""}" data-tr="loop" data-loop title="${TRANSPORT_TITLE.loop}">LOOP</button>
        <button class="tbtn small ${camFollow ? "on" : ""}" data-tr="camfollow" data-camfollow title="镜头跟随：播放/拖时间时按「镜头:」取景">🎥</button>
      </div>
      <div class="fy-show-actions">
        <button class="abtn" data-undo ${canU ? "" : "disabled"} title="撤销（Ctrl+Z）">↶</button>
        <button class="abtn" data-redo ${canR ? "" : "disabled"} title="重做（Ctrl+Shift+Z）">↷</button>
        <button class="abtn text" data-open-scene ${d.activePath ? "" : "disabled"} title="打开场景笔记（幕 / 节奏 / 镜头都在 frontmatter）">场景笔记</button>
        <button class="abtn" data-show-more title="导出与更多">⋯</button>
        <button class="abtn text" data-close title="收起演出台">收起</button>
      </div>
    </header>`;
  }

  private bodyHTML(d: ShowData, idx: number, n: number): string {
    return `<div class="fy-show-body">
      ${this.playlistHTML(d, idx, n)}
      ${this.scoreHTML(d)}
      ${this.railHTML(d)}
    </div>`;
  }

  private playlistHTML(d: ShowData, idx: number, n: number): string {
    const rows = d.scenes.map((s, i) => {
      const active = s.path === d.activePath;
      const range = s.range ?? (s.tempo?.acts?.length ? { start: Math.min(...s.tempo.acts.map((a) => a.from)), end: Math.max(...s.tempo.acts.map((a) => a.to)) } : null);
      const dur = (() => {
        if (!range) return "—";
        try {
          const tm = new TimeMap(range.start, range.end, { rate: s.tempo?.rate, segments: s.tempo?.segments, holds: s.tempo?.holds });
          return fmtSecs(tm.duration);
        } catch (e) { return "—"; }
      })();
      const acts = s.tempo?.acts ?? [];
      const bands = acts.length
        ? acts.map((a) => `<i style="flex:${Math.max(0.2, a.to - a.from)} 1 0;background:${safeColor(a.tone, "#8a8f98")}"></i>`).join("")
        : `<i style="flex:1 1 0;background:var(--fy-show-line)"></i>`;
      return `<div class="row ${active ? "is-on" : ""}" data-show="${esc(s.path)}" data-show-name="${esc(s.name)}" title="${esc(s.name)} · ${esc(s.folder)}">
        <span class="no">${pad(i + 1)}</span>
        <span class="main">
          <span class="line"><span class="name">${esc(s.name)}</span><span class="dots"></span><span class="time">${dur}</span></span>
          <span class="meta">${range ? fmtSpan(range.start, range.end) : "未写存在"} · ${s.acts ?? 0} 幕 · ${esc(s.folder || "根目录")}</span>
          <span class="bands">${bands}</span>
        </span>
        <button class="row-more" data-show-menu="${esc(s.path)}" data-show-name="${esc(s.name)}" title="打开 / 复制">⋯</button>
        <button class="row-play" data-show-play="${esc(s.path)}" data-show-name="${esc(s.name)}" title="切到这一场并试演">▶</button>
      </div>`;
    }).join("");
    const total = (() => {
      let t = 0;
      for (const s of d.scenes) {
        const range = s.range;
        if (!range) continue;
        try { t += new TimeMap(range.start, range.end, { rate: s.tempo?.rate, segments: s.tempo?.segments, holds: s.tempo?.holds }).duration; } catch (e) {}
      }
      return t;
    })();
    const allActive = !d.activePath;
    return `<aside class="fy-show-pl">
      <div class="head"><b>演出册</b><span>PLAYBILL</span><span class="n">${n} 场</span></div>
      <div class="list">
        ${rows}
        <div class="allrow ${allActive ? "is-on" : ""}" data-show="" data-show-name="全库 · 总谱" title="所有笔记的总览；不是一场演出">
          <span class="no">—</span><span class="main"><span class="line"><span class="name">全库 · 总谱</span><span class="dots"></span><span class="time">—</span></span><span class="meta">所有笔记 · ${d.allRange.min}–${d.allRange.max} · ${d.places.length} 标点</span></span>
        </div>
        <div class="colophon"><span>本册 ${n} 场 · 合计 ${fmtSecs(total)}</span><span>FOLIO ${pad(idx + 1)}</span></div>
      </div>
      <button class="new" data-new-show>＋ 新演出</button>
    </aside>`;
  }

  private scoreHTML(d: ShowData): string {
    const w = this.viewWin();
    const cell = this.rangeTicks(w);
    const acts = this.actsHTML(d, w);
    const tempo = this.tempoHTML(d, w);
    const events = this.eventsHTML(d, w);
    const rows = this.rowsHTML(d, w);
    const by = this.host.getYear();
    const pct = by == null ? 0 : ((by - w.start) / Math.max(1e-6, w.end - w.start)) * 100;
    return `<main class="fy-show-score">
      <div class="ruler"><div class="corner">
        <button class="fit ${this.winMode === "scene" ? "on" : ""}" data-fit="scene">场景</button>
        <button class="fit ${this.winMode === "all" ? "on" : ""}" data-fit="all">全部</button>
        <span class="span">${fmtSpan(w.start, w.end)}</span>
        <span class="unit">年</span>
      </div><div class="rl" data-ruler>${cell}<span class="chip" data-chip style="left:${pct}%">${by == null ? "—" : fmtYear(by)}</span></div></div>
      <div class="acts"><div class="cell"><b>幕</b><span>ACT</span><span class="live" data-actnow>${this.actAt(by)?.name ?? "—"}</span></div><div class="lane">${acts}</div></div>
      <div class="tempo"><div class="cell" data-tempo title="点这里改节奏：基础速率 / 分段 / 停顿"><b>节奏</b><span>TEMPO</span><span class="live" data-temponow>${this.activeRateLabel()}</span></div><div class="lane">${tempo}</div></div>
      <div class="events"><div class="cell"><b>事件</b><span>CUE</span><button class="add" data-add-event title="打开事件册，在播放头附近新建">＋</button></div><div class="lane">${events}</div></div>
      <div class="rows" data-rows><div class="inner">${rows}<div class="drop-hint">把素材拖到谱面 · 落点即入点</div></div></div>
      <div class="playhead" data-playhead style="left:calc(var(--trkw) + (100% - var(--trkw)) * ${(pct / 100).toFixed(6)})"></div>
      <div class="guide" data-guide></div>
    </main>`;
  }

  private rangeTicks(w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const step = niceStep(span / 5);
    const minor = step / 4;
    let out = "";
    for (let y = Math.ceil(w.start / minor) * minor; y <= w.end + 1e-6; y += minor) {
      if (Math.abs(y / step - Math.round(y / step)) < 1e-6) continue;
      out += `<i class="tick" style="left:${((y - w.start) / span) * 100}%"></i>`;
    }
    for (let y = Math.ceil(w.start / step) * step; y <= w.end + 1e-6; y += step) {
      out += `<i class="tick major" style="left:${((y - w.start) / span) * 100}%"><span>${fmtYear(y)}</span></i>`;
    }
    return out;
  }

  private actsHTML(d: ShowData, w: { start: number; end: number }): string {
    const acts = d.tempo?.acts ?? [];
    if (!acts.length) return `<span class="rail-empty">这一场没有写幕</span>`;
    const span = Math.max(1e-6, w.end - w.start);
    const y = this.host.getYear();
    // 幕与幕的空窗画淡斜纹：读作「休止」，而不是幕行缺了一块
    const cov = acts
      .map((a) => [Math.max(a.from, w.start), Math.min(a.to, w.end)] as [number, number])
      .filter(([a, b]) => b - a > 1e-9)
      .sort((a, b) => a[0] - b[0]);
    let gaps = "";
    let cur = w.start;
    for (const [a, b] of cov) {
      if (a - cur > 1e-9) gaps += `<i class="actgap" style="left:${(((cur - w.start) / span) * 100).toFixed(3)}%;width:${(((a - cur) / span) * 100).toFixed(3)}%"></i>`;
      cur = Math.max(cur, b);
    }
    if (w.end - cur > 1e-9) gaps += `<i class="actgap" style="left:${(((cur - w.start) / span) * 100).toFixed(3)}%;width:${(((w.end - cur) / span) * 100).toFixed(3)}%"></i>`;
    return gaps + acts.map((a, i) => {
      const l = Math.max(0, ((a.from - w.start) / span) * 100);
      const r = Math.min(100, ((a.to - w.start) / span) * 100);
      if (r <= 0 || l >= 100) return "";
      const on = y != null && y >= a.from && y < a.to;
      const roman = ["Ⅰ", "Ⅱ", "Ⅲ", "Ⅳ", "Ⅴ", "Ⅵ", "Ⅶ", "Ⅷ"][i] ?? String(i + 1);
      const width = r - l;
      return `<div class="act ${on ? "on" : ""}" data-act="${i}" style="left:${l}%;width:${width}%;--tone:${safeColor(a.tone, "#8a8f98")}" title="${esc(a.name)} ${fmtYear(a.from)}–${fmtYear(a.to)}｜点击跳到这一幕">
        <span class="no">${roman}</span>${width > 8 ? `<span class="nm">${esc(a.name)}</span>` : ""}${width > 18 ? `<span class="rng">${fmtYear(a.to)}</span>` : ""}
      </div>`;
    }).join("");
  }

  private tempoHTML(d: ShowData, w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const segs = this.rateSegments(d, w);
    const mn = Math.min(...segs.map((s) => s.rate));
    const mx = Math.max(...segs.map((s) => s.rate));
    const gy = (r: number) => 3 + (1 - (r - mn) / Math.max(1e-6, mx - mn)) * 10;
    const y = this.host.getYear();
    let out = "";
    segs.forEach((s, i) => {
      const l = ((s.from - w.start) / span) * 100;
      const width = ((s.to - s.from) / span) * 100;
      const on = y != null && y >= s.from && y < s.to;
      out += `<div class="rate ${on ? "on" : ""}" style="left:${l}%;width:${width}%;top:${gy(s.rate)}px" title="${fmtYear(s.from)}–${fmtYear(s.to)} · ${s.rate.toFixed(2)} 年/秒"></div>`;
      if (i < segs.length - 1) {
        const y1 = gy(s.rate), y2 = gy(segs[i + 1].rate);
        out += `<i class="step" style="left:${l + width}%;top:${Math.min(y1, y2)}px;height:${Math.abs(y1 - y2)}px"></i>`;
      }
    });
    for (const h of d.tempo?.holds ?? []) {
      if (h.year < w.start || h.year > w.end) continue;
      out += `<div class="hold" style="left:${((h.year - w.start) / span) * 100}%" title="${fmtYear(h.year)} · 停顿 ${h.seconds.toFixed(1)} 秒">${FERMATA}</div>`;
    }
    if (y != null) out += `<i class="now" data-temponow-dot style="left:${((y - w.start) / span) * 100}%;top:${gy(rateAt(d, y)) - 2}px"></i>`;
    return out;
  }

  private rateSegments(d: ShowData, w: { start: number; end: number }): Array<{ from: number; to: number; rate: number }> {
    const bps = new Set<number>([w.start, w.end]);
    for (const s of d.tempo?.segments ?? []) {
      if (s.from > w.start && s.from < w.end) bps.add(s.from);
      if (s.to > w.start && s.to < w.end) bps.add(s.to);
    }
    const ys = Array.from(bps).sort((a, b) => a - b);
    const out: Array<{ from: number; to: number; rate: number }> = [];
    for (let i = 0; i < ys.length - 1; i++) {
      if (ys[i + 1] - ys[i] < 1e-9) continue;
      out.push({ from: ys[i], to: ys[i + 1], rate: rateAt(d, (ys[i] + ys[i + 1]) / 2) });
    }
    return out;
  }

  private eventsHTML(d: ShowData, w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const y = this.host.getYear();
    const out = d.events
      .filter((e) => e.year >= w.start - 1e-6 && e.year <= w.end + 1e-6)
      .map((e, i) => {
        const l = ((e.year - w.start) / span) * 100;
        const on = y != null && Math.abs(y - e.year) < 0.25;
        const sel = this.sel?.kind === "event" && (this.sel as any).id === e.id;
        const flip = l > 78;
        return `<button class="ev ${on ? "on" : ""} ${sel ? "sel" : ""} ${flip ? "flip" : ""}" data-ev="${esc(e.id)}" style="left:${l}%" title="${esc(e.name)} · ${fmtYear(e.year)}${e.where ? " · " + esc(e.where) : ""}｜双击打开事件册">
          <i class="d"></i><span class="no">${pad(i + 1)}</span><span class="nm">${esc(e.name)}</span>
        </button>`;
      }).join("");
    return out || `<span class="rail-empty">这一场没有事件</span>`;
  }

  private rowsHTML(d: ShowData, w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const rows = this.rows();
    const y = this.host.getYear();
    const rowHTML = (r: TrackRow, i: number): string => {
      const sel = this.sel && ((this.sel.kind === "place" && r.place?.id === (this.sel as any).id) || (this.sel.kind === "route" && r.route?.path === (this.sel as any).path));
      const live = y != null && r.start != null && y >= r.start && (r.end == null || y <= r.end);
      const primary = this.sel && this.sel.kind === "place" && r.place?.id === (this.sel as any).id ? (this.sel as any).prop : "opacity";
      const kfs = r.place ? keysFor(r.keys, primary).filter((k) => k.t >= w.start - 1e-6 && k.t <= w.end + 1e-6) : [];
      const kfHTML = kfs.map((k) => {
        const on = sel && this.sel?.kind === "place" && (this.sel as any).keyT != null && Math.abs((this.sel as any).keyT - k.t) < 1e-6;
        return `<button class="kf ${on ? "on" : ""}" data-kf-year="${k.t}" data-kf-row="${esc(r.key)}" data-kf-prop="${primary}" style="left:${((k.t - w.start) / span) * 100}%" title="${fmtYear(k.t)} · ${propDef(primary as any)[1]} ${Number((k.props as any)[primary] ?? 0).toFixed(2)}"></button>`;
      }).join("");
      // 层名已经在组头里；行副标题只留区间（路线保留「路线」前缀区分条形语言）
      const sub = r.kind === "route" ? `路线 · ${fmtRange(r.start, r.end)}` : fmtRange(r.start, r.end);
      const bar = r.start == null
        ? `<button class="undated ${sel ? "on" : ""}" data-row="${esc(r.key)}">＋ 年代</button>`
        : (() => {
            const l = Math.max(0, ((r.start! - w.start) / span) * 100);
            const right = Math.min(100, (((r.end ?? r.start! + 0.5) - w.start) / span) * 100);
            const widthPct = Math.max(0.3, right - l);
            const label = (widthPct / 100) * this.laneW > 56 ? `${esc(r.name)} <em>${fmtYear(r.start)}${r.end != null ? "–" + fmtYear(r.end) : ""}</em>` : "";
            return `<div class="bar ${r.kind === "route" ? "route" : ""} ${sel ? "sel" : ""} ${live ? "live" : ""} ${r.hidden ? "dim" : ""}" data-bar="${esc(r.key)}" data-start="${r.start}" data-end="${r.end ?? r.start! + 0.5}" style="left:${l}%;width:${widthPct}%;--c:${r.color}">
              <span class="lb">${label}</span><span class="hd l" data-hd="l"></span><span class="hd r" data-hd="r"></span>
            </div>`;
          })();
      return `<div class="trk ${sel ? "sel" : ""} ${r.hidden ? "hid" : ""}" data-track="${esc(r.key)}" style="--c:${r.color}">
        <div class="head" data-row="${esc(r.key)}">
          <span class="idx">${pad(i + 1)}</span><span class="dot"></span>
          <span class="main"><span class="nm">${esc(r.name)}</span><span class="sub">${esc(sub)}</span></span>
          <button class="eye" data-eye="${esc(r.kind === "place" ? r.place!.id : r.route!.path)}" title="${r.hidden ? "显示这一行" : "隐藏这一行"}">${r.hidden ? "○" : "◉"}</button>
        </div>
        <div class="lane" data-lane="${esc(r.key)}">${bar}${kfHTML}</div>
      </div>`;
    };
    // 图层分组：rows() 已按层序排序，同名层必相邻；组头可折叠（状态按层名记）
    const groups: Array<{ name: string; rows: TrackRow[] }> = [];
    for (const r of rows) {
      const last = groups[groups.length - 1];
      if (last && last.name === r.layerName) last.rows.push(r);
      else groups.push({ name: r.layerName, rows: [r] });
    }
    let list = "";
    let no = 0;
    for (const g of groups) {
      const fold = this.folded.has(g.name);
      list += `<div class="trkgrp ${fold ? "fold" : ""}" data-grp="${esc(g.name)}" title="${fold ? "展开" : "折叠"}这一组 · 点组头切换">
        <span class="caret"></span><i class="gdot" style="--c:${esc(g.rows[0].color)}"></i>
        <span class="gnm">${esc(g.name)}</span><span class="gcount">${g.rows.length} 轨</span>
      </div>`;
      if (!fold) for (const r of g.rows) list += rowHTML(r, no++);
    }
    const cam = this.cameraRowHTML(d, w, no);
    const empty = !rows.length ? `<div class="empty">把左侧素材拖进谱面：标点 / 路线会在这里生成轨道。</div>` : "";
    return list + cam + empty;
  }

  private cameraRowHTML(d: ShowData, w: { start: number; end: number }, idx: number): string {
    const keys = (d.camera ?? []).slice().sort((a, b) => a.t - b.t);
    const span = Math.max(1e-6, w.end - w.start);
    const sel = this.sel?.kind === "camera" ? (this.sel as any) : null;
    if (!keys.length) {
      return `<div class="trk cam" data-track="camera"><div class="head"><span class="idx">${pad(idx + 1)}</span><span class="dot"></span><span class="main"><span class="nm">镜头</span><span class="sub">CAMERA · 无镜头帧</span></span></div><div class="lane"><span class="rail-empty">场景笔记里没有写「镜头:」</span></div></div>`;
    }
    const minZ = Math.min(...keys.map((k) => k.zoom));
    const maxZ = Math.max(...keys.map((k) => k.zoom));
    const yOf = (z: number) => 5 + (1 - (z - minZ) / Math.max(1e-6, maxZ - minZ)) * 30;
    let pathD = "";
    const n = 46;
    for (let i = 0; i <= n; i++) {
      const yy = w.start + ((w.end - w.start) * i) / n;
      const hit = cameraAt(keys, yy);
      if (!hit) continue;
      const x = (i / n) * 100;
      const y = 5 + (1 - (hit.zoom - minZ) / Math.max(1e-6, maxZ - minZ)) * 30;
      pathD += (i ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2);
    }
    const dots = keys
      .filter((k) => k.t >= w.start - 1e-6 && k.t <= w.end + 1e-6)
      .map((k) => {
        const on = sel && sel.keyT != null && Math.abs(sel.keyT - k.t) < 1e-6;
        // 曲线画在 viewBox 40 高里按行高缩放；点用百分比定位才能贴住曲线
        return `<button class="camk ${on ? "on" : ""}" data-cam-key="${k.t}" style="left:${((k.t - w.start) / span) * 100}%;top:${((yOf(k.zoom) / 40) * 100).toFixed(2)}%" title="${fmtYear(k.t)} · ${k.zoom.toFixed(2)}×"></button>`;
      }).join("");
    const y = this.host.getYear();
    const now = y != null ? cameraAt(keys, y) : null;
    const nowDot = now ? `<i class="camnow" style="left:${((y! - w.start) / span) * 100}%;top:${((yOf(now.zoom) / 40) * 100).toFixed(2)}%"></i>` : "";
    return `<div class="trk cam" data-track="camera" style="--c:#7f8fae">
      <div class="head"><span class="idx">${pad(idx + 1)}</span><span class="dot"></span><span class="main"><span class="nm">镜头</span><span class="sub">CAMERA · ${keys.length} 帧 · ${now ? now.zoom.toFixed(2) + "×" : "—"}</span></span></div>
      <div class="lane"><svg class="camcurve" viewBox="0 0 100 40" preserveAspectRatio="none"><path d="${pathD}"></path></svg>${dots}${nowDot}</div>
    </div>`;
  }

  private footHTML(d: ShowData): string {
    const acts = d.tempo?.acts?.length ?? 0;
    const rows = this.rows();
    const places = rows.filter((r) => r.kind === "place").length;
    const routes = rows.filter((r) => r.kind === "route").length;
    return `<footer class="fy-show-foot">
      <span>${esc(d.activeName)} · ${fmtSpan(this.sceneWin().start, this.sceneWin().end)} · ${acts} 幕</span>
      <span>${places} 标点 · ${routes} 路线 · ${d.events.length} 事件 · ${d.camera.length} 镜头帧</span>
      <span>笔记即真源 · 关键帧 / 区间即时写回</span>
    </footer>`;
  }

  private bindIcons() {
    /* 目前全用几何字符；保留钩子，以后换 lucide 不动布局 */
  }

  // ---------- 右栏：素材架 / 检视 ----------

  private railHTML(d: ShowData): string {
    const count = d.places.length + d.routes.length + d.events.length;
    return `<aside class="fy-show-rail">
      <div class="tabs">
        <button class="${this.railTab === "lib" ? "on" : ""}" data-rail="lib">素材 <span>${count}</span></button>
        <button class="${this.railTab === "insp" ? "on" : ""}" data-rail="insp">检视</button>
      </div>
      <div class="rbody">${this.railTab === "lib" ? this.libraryHTML(d) : this.inspectorHTML(d)}</div>
    </aside>`;
  }

  private renderRail() {
    if (!this.data) return;
    const old = this.root.querySelector(".fy-show-rail");
    if (!old) return;
    const wrap = document.createElement("div");
    wrap.innerHTML = this.railHTML(this.data);
    const next = wrap.firstElementChild as HTMLElement;
    old.replaceWith(next);
  }

  private libraryHTML(d: ShowData): string {
    const tabs: Array<["place" | "route" | "event", string, number]> = [
      ["place", "标点", d.places.length],
      ["route", "路线", d.routes.length],
      ["event", "事件", d.events.length],
    ];
    const q = this.query.trim().toLowerCase();
    let items = "";
    if (this.libTab === "place") {
      items = d.places
        .filter((p) => !q || `${p.label || p.title} ${p.title} ${p.layer}`.toLowerCase().includes(q))
        .map((p) => {
          const layer = d.layers.find((l) => l.name === p.layer);
          const sel = this.sel?.kind === "place" && (this.sel as any).id === p.id;
          return `<div class="mat ${sel ? "on" : ""}" draggable="true" data-mat="p:${esc(p.id)}" title="${esc(p.label || p.title)} · 拖到谱面改入点">
            <i class="dot" style="background:${safeColor(layer?.color, "#8a8f98")}"></i>
            <span class="main"><span class="nm">${esc(p.label || p.title)}</span><span class="sub">${esc(p.layer)} · ${fmtRange(p.start, p.end)}</span></span>
            <span class="grip">⋮⋮</span>
          </div>`;
        }).join("");
    } else if (this.libTab === "route") {
      items = d.routes
        .filter((r) => !q || `${r.name} ${r.layer || ""}`.toLowerCase().includes(q))
        .map((r) => {
          const sel = this.sel?.kind === "route" && (this.sel as any).path === r.path;
          return `<div class="mat ${sel ? "on" : ""}" draggable="true" data-mat="r:${esc(r.path)}" title="${esc(r.name)} · 拖到谱面改入点">
            <i class="dot route"></i>
            <span class="main"><span class="nm">${esc(r.name)}</span><span class="sub">${esc(r.layer || "未挂靠")} · ${fmtRange(r.start, r.end)}</span></span>
            <span class="grip">⋮⋮</span>
          </div>`;
        }).join("");
    } else {
      items = d.events
        .filter((e) => !q || `${e.name} ${e.where || ""}`.toLowerCase().includes(q))
        .map((e) => {
          const sel = this.sel?.kind === "event" && (this.sel as any).id === e.id;
          return `<div class="mat ${sel ? "on" : ""}" data-ev-mat="${esc(e.id)}" title="${esc(e.name)}｜单击定位，双击打开事件册">
            <i class="dot ev"></i>
            <span class="main"><span class="nm">${esc(e.name)}</span><span class="sub">${fmtYear(e.year)}${e.where ? " · " + esc(e.where) : ""}</span></span>
          </div>`;
        }).join("");
    }
    return `<div class="lib">
      <div class="cats">${tabs.map(([k, label, n]) => `<button class="${this.libTab === k ? "on" : ""}" data-libtab="${k}">${label}·${n}</button>`).join("")}</div>
      <label class="search"><span>⌕</span><input data-search placeholder="搜素材 / 图层" value="${esc(this.query)}"></label>
      <div class="mats">${items || `<div class="rail-empty">没有匹配的素材</div>`}</div>
      <div class="hint">点 = 定位 · 拖到谱面 = 改入点<br>事件单击定位，双击打开事件册</div>
    </div>`;
  }

  private inspectorHTML(d: ShowData): string {
    if (this.sel?.kind === "place") {
      const p = this.selectedPlace();
      if (p) return this.placeInspector(d, p);
    }
    if (this.sel?.kind === "route") {
      const r = this.selectedRoute();
      if (r) return this.routeInspector(d, r);
    }
    if (this.sel?.kind === "tempo") return this.tempoInspector(d);
    if (this.sel?.kind === "act") {
      const a = d.tempo?.acts?.[this.sel.idx];
      if (a) return this.actInspector(d, a, this.sel.idx);
    }
    if (this.sel?.kind === "camera") return this.cameraInspector(d);
    if (this.sel?.kind === "event") {
      const e = d.events.find((x) => x.id === (this.sel as any).id);
      if (e) return this.eventInspector(e);
    }
    return this.sceneInspector(d);
  }

  private sceneInspector(d: ShowData): string {
    const w = this.sceneWin();
    const acts = d.tempo?.acts ?? [];
    const rate = d.tempo?.rate;
    return `<div class="insp">
      <div class="ins-head"><span class="code">SCENE</span><div class="title"><div class="nm">${esc(d.activeName || "全库 · 总谱")}</div><div class="kind">${d.activePath ? esc(d.activeFolder || "根目录") : "所有笔记"} · ${fmtSpan(w.start, w.end)}</div></div></div>
      <div class="ins-sec"><div class="k">这一场</div>
        <div class="kv"><span>幕</span><b>${acts.length}</b></div>
        <div class="kv"><span>节奏</span><b>${rate ? rate.toFixed(2) + " 年/秒" : "默认速度"}</b></div>
        <div class="kv"><span>停顿</span><b>${d.tempo?.holds?.length ?? 0}</b></div>
        <div class="kv"><span>镜头帧</span><b>${d.camera.length}</b></div>
        <div class="kv"><span>事件</span><b>${d.events.length}</b></div>
        <div class="kv"><span>素材</span><b>${d.places.length} 标点 / ${d.routes.length} 路线</b></div>
      </div>
      <div class="ins-sec"><div class="k">怎么改</div>
        <div class="tips">· 点谱面上的标点条 / 菱形，或在左侧素材里选一条。<br>· 关键帧写回标点笔记的 <code>关键帧:</code>；区间写回 <code>存在:</code>。<br>· 点「镜头」轨可以在当前视图<b>拍一帧</b>（写回场景笔记的 <code>镜头:</code>）；幕 / 节奏仍按 <b>场景笔记</b> 改。</div>
        <div class="btns"><button class="b" data-open-scene ${d.activePath ? "" : "disabled"}>打开场景笔记</button></div>
      </div>
      <div class="ins-sec last"><div class="k">来源</div><div class="src">${esc(d.sceneSource || "—")}</div></div>
    </div>`;
  }

  private placeInspector(d: ShowData, p: Place): string {
    const row = this.rows().find((r) => r.place?.id === p.id);
    const idx = row ? this.rows().indexOf(row) + 1 : 0;
    const sel = this.sel as { kind: "place"; id: string; prop: keyof Omit<AnimProps, "trail">; keyT?: number };
    const prop = sel.prop || "opacity";
    const def = propDef(prop);
    const keys = p.keys ?? [];
    const year = this.host.getYear();
    const curYear = year ?? p.start ?? d.allRange.min;
    const pose = this.host.samplePlace(p, curYear);
    const hasKeys = keys.length > 0;
    const current = hasKeys ? sampleProp(keys, prop, curYear) : pose ? (pose as any)[prop] : null;
    const selKey = keys.find((k) => sel.keyT != null && Math.abs(k.t - sel.keyT) < 1e-6) ?? null;
    const kfN = keysFor(keys, prop).length;
    const fx = p.fx;
    const propTabs = PROPS.map(([k, label]) => `<button class="prop ${k === prop ? "on" : ""}" data-prop="${k}">${label}</button>`).join("");
    const easeBtns = EASES.map(([k, label]) => `<button class="ease ${selKey && (selKey.ease || "inOut") === k ? "on" : ""}" data-ease="${k}" ${selKey ? "" : "disabled"} title="${label}">
      <svg viewBox="0 0 36 14"><path d="${this.easePath(k)}" fill="none" stroke="currentColor" stroke-width="1.2"></path></svg><span>${label}</span></button>`).join("");
    const canKey = year != null && year >= d.allRange.min - 1e-6 && year <= d.allRange.max + 1e-6;
    return `<div class="insp">
      <div class="ins-head"><span class="code">PL-${pad(idx)}</span><div class="title"><div class="nm">${esc(p.label || p.title)}</div><div class="kind">${esc(p.layer)} · ${fmtRange(p.start, p.end)}${hasKeys ? " · 关键帧接管" : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">时间 <span class="r">存在 / 年</span></div>
        <div class="tstrip">
          <span>起</span><input data-field="start" data-place="${esc(p.id)}" value="${p.start == null ? "" : fmtYear(p.start)}" placeholder="未设">
          <span class="arr">→</span><span>止</span><input data-field="end" data-place="${esc(p.id)}" value="${p.end == null ? "" : fmtYear(p.end)}" placeholder="未设">
          <span class="dur">${p.start != null ? `${Math.max(0, (p.end ?? p.start) - p.start).toFixed(2)} 年` : ""}</span>
        </div>
        <div class="tiny">区间只写笔记；<b>有关键帧时，透明度/缩放的接管会盖过存在区间。</b></div>
      </div>
      <div class="ins-sec"><div class="k">动画 <span class="r">${kfN} 帧 · ${def[1]}${hasKeys ? "" : " · 自动"}</span></div>
        <div class="props">${propTabs}</div>
        <div class="vrow"><span>播放头</span><b data-val>${current == null ? "—" : Number(current).toFixed(2)}</b><span class="u">${def[5]}</span><span class="selinfo">${selKey ? "选中 " + fmtYear(selKey.t) : ""}</span></div>
        ${this.curveHTML(p, prop, selKey, curYear)}
        <div class="slider"><input type="range" data-slider min="${def[2]}" max="${def[3]}" step="${def[4]}" value="${current == null ? def[2] : clamp(current, def[2], def[3])}" ${canKey ? "" : "disabled"}><span data-slval>${current == null ? "—" : Number(current).toFixed(2)}</span></div>
        ${hasKeys ? "" : `<div class="warn">现在走 <b>L2 动效</b>${fx?.prim ? `（${esc(fx.prim)}）` : ""} + 存在进出；写第一帧后由关键帧接管。</div>`}
        ${fx?.prim ? `<div class="tiny">动效: ${esc(fx.prim)}${fx.dur ? " · " + fx.dur + "ms" : ""}${fx.aura ? " · 光环 " + fx.aura : ""}</div>` : ""}
      </div>
      <div class="ins-sec"><div class="k">缓动 <span class="r">EASE · 入帧</span></div>
        <div class="eases">${easeBtns}</div>
        <div class="btns"><button class="b pri" data-add-kf ${canKey ? "" : "disabled"}>＋ 播放头加帧</button><button class="b" data-del-kf ${selKey ? "" : "disabled"}>删除帧</button></div>
        <div class="tiny">${selKey ? `${fmtYear(selKey.t)} · ${def[1]} ${Number((selKey.props as any)[prop] ?? 0).toFixed(2)} · ${EASES.find((e) => e[0] === (selKey.ease || "inOut"))?.[1] ?? ""}` : "拖菱形改时间 · 曲线点改值 · 点空白加帧"}</div>
      </div>
      <div class="ins-sec last"><div class="btns"><button class="b" data-focus-place>定位</button><button class="b" data-open-note="${esc(p.path)}">打开笔记</button><button class="b" data-hide-row="${esc(p.id)}">${d.rowHidden[p.id] ? "显示" : "隐藏"}这一行</button></div></div>
    </div>`;
  }

  private routeInspector(d: ShowData, r: FangyuRoute): string {
    const idx = this.rows().findIndex((x) => x.route?.path === r.path) + 1;
    return `<div class="insp">
      <div class="ins-head"><span class="code">RT-${pad(idx)}</span><div class="title"><div class="nm">${esc(r.name)}</div><div class="kind">路线 · ${esc(r.layer || "未挂靠")} · ${fmtRange(r.start, r.end)}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">时间 <span class="r">存在 / 年</span></div>
        <div class="tstrip"><span>起</span><input data-field="start" data-route="${esc(r.path)}" value="${r.start == null ? "" : fmtYear(r.start)}" placeholder="未设"><span class="arr">→</span><span>止</span><input data-field="end" data-route="${esc(r.path)}" value="${r.end == null ? "" : fmtYear(r.end)}" placeholder="未设"></div>
        <div class="tiny">写回路线笔记 / 路线册的 <code>存在:</code>。</div>
      </div>
      <div class="ins-sec"><div class="k">路线</div>
        <div class="kv"><span>站点</span><b>${r.stops.length}${r.missing ? `（缺 ${r.missing}）` : ""}</b></div>
        <div class="kv"><span>风格</span><b>${esc(r.style || "—")}</b></div>
        <div class="kv"><span>交战</span><b>${r.engagements?.length ?? 0}</b></div>
        <div class="kv"><span>笔刷</span><b>${esc(r.brushId || "—")}</b></div>
      </div>
      <div class="ins-sec last"><div class="btns"><button class="b pri" data-open-route="${esc(r.path)}">在路线工作室打开</button><button class="b" data-focus-route>定位</button><button class="b" data-open-note="${esc(r.bookPath || r.legacyPath || r.path)}">打开笔记</button></div><div class="tiny">路线的行进/尾迹是自动的；这里先改存在区间。</div></div>
    </div>`;
  }

  /** 节奏检视器（16 号批 4c）：基础速率 + 分段 + 停顿，改完写回 `节奏:`。
   *  注意 `幕` 就在同一个 `节奏` 块里——写回只碰速度/分段/停顿，别把它抹了。 */
  private tempoInspector(d: ShowData): string {
    const rate = d.tempo?.rate ?? 1;
    const segs = d.tempo?.segments ?? [];
    const holds = d.tempo?.holds ?? [];
    const segRows = segs
      .map(
        (s, i) =>
          `<div class="frow frow-4"><span>${i + 1}</span><input class="fin" data-seg-from value="${fmtYear(s.from)}" /><input class="fin" data-seg-to value="${fmtYear(s.to)}" /><input class="fin" data-seg-rate value="${s.rate}" /><button class="x" data-seg-del="${i}" title="删掉这一分段">×</button></div>`
      )
      .join("");
    const holdRows = holds
      .map(
        (h, i) =>
          `<div class="frow frow-4"><span>${i + 1}</span><input class="fin" data-hold-year value="${fmtYear(h.year)}" /><input class="fin" data-hold-sec value="${h.seconds}" /><span class="tiny">秒</span><button class="x" data-hold-del="${i}" title="删掉这个停顿">×</button></div>`
      )
      .join("");
    return `<div class="insp">
      <div class="ins-head"><span class="code">TEMPO</span><div class="title"><div class="nm">节奏</div><div class="kind">播放快慢与停顿</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec">
        <label class="frow"><span>速率</span><input class="fin" data-tempo-rate value="${rate}" /><span class="tiny">年/秒</span></label>
        <div class="tiny">有分段时按分段走；分段之外用这个速率。</div>
      </div>
      <div class="ins-sec"><div class="k">分段 <span class="r">${segs.length} 段</span></div>
        ${segRows || `<div class="rail-empty">没有分段：整场按上面的速率播</div>`}
        <div class="btns"><button class="b" data-seg-add>＋ 加一段</button></div>
      </div>
      <div class="ins-sec"><div class="k">停顿 <span class="r">${holds.length} 处</span></div>
        ${holdRows || `<div class="rail-empty">没有停顿</div>`}
        <div class="btns"><button class="b" data-hold-add>＋ 在播放头加停顿</button></div>
      </div>
      <div class="ins-sec last"><div class="tiny">写回场景笔记的 <code>节奏:</code>。同一块里的 <code>幕</code> 不会被这次改动碰掉。</div></div>
    </div>`;
  }

  /** 幕检视器（16 号批 4b）：这一幕的字段都能改，改完写回 `节奏.幕`。
   *  以前改幕必须开场景笔记手改 YAML，这里是「在谱面上直接改脚本」的那一半。 */
  private actInspector(d: ShowData, a: Act, idx: number): string {
    const picked = new Set(a.layers ?? []);
    const chips = d.layers
      .map(
        (l) =>
          `<button class="chip ${picked.has(l.name) ? "on" : ""}" data-act-layer="${esc(l.name)}">${esc(l.name)}</button>`
      )
      .join("");
    const ENTERS: Array<[string, string]> = [
      ["", "无"],
      ["fade", "淡入上浮"],
      ["grow", "炸开"],
      ["flyin", "自顶飞入"],
      ["slide", "自左滑入"],
    ];
    const enterOpts = ENTERS.map(
      ([v, label]) => `<option value="${v}"${(a.enter ?? "") === v ? " selected" : ""}>${label}</option>`
    ).join("");
    return `<div class="insp">
      <div class="ins-head"><span class="code">ACT ${idx + 1}</span><div class="title"><div class="nm">${esc(a.name || "未命名幕")}</div><div class="kind">${fmtYear(a.from)}–${fmtYear(a.to)}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec">
        <label class="frow"><span>名称</span><input class="fin" data-act-name value="${esc(a.name || "")}" /></label>
        <label class="frow"><span>起</span><input class="fin" data-act-from value="${fmtYear(a.from)}" /></label>
        <label class="frow"><span>止</span><input class="fin" data-act-to value="${fmtYear(a.to)}" /></label>
        <label class="frow"><span>色调</span><input class="fin" type="color" data-act-tone value="${a.tone || "#8a8f98"}" /></label>
        <label class="frow"><span>入场</span><select class="fin" data-act-enter>${enterOpts}</select></label>
      </div>
      <div class="ins-sec"><div class="k">上场层 <span class="r">${picked.size ? picked.size + " 层" : "不接管"}</span></div><div class="chips">${chips || `<div class="rail-empty">还没有图层</div>`}</div><div class="tiny">勾上的层在这一幕上场；一个都不勾 = 不接管显隐。</div></div>
      <div class="ins-sec"><div class="k">聚焦 / 取景</div>
        <label class="frow"><span>聚焦</span><input class="fin" data-act-focus value="${esc(a.focusText || "")}" placeholder="中国/湖北省" /></label>
        <div class="btns"><button class="b" data-act-cam>用当前视图</button>${a.view ? `<button class="b" data-act-camclear>清掉取景</button>` : ""}</div>
        <div class="tiny">${a.view ? `取景 ${a.view.lat.toFixed(3)}, ${a.view.lng.toFixed(3)} · ${a.view.zoom.toFixed(2)}×` : "没有取景：这一幕不接管镜头"}</div>
      </div>
      <div class="ins-sec last"><div class="btns"><button class="b pri" data-act-new>在后面加一幕</button><button class="b" data-act-del>删掉这一幕</button></div></div>
    </div>`;
  }

  private cameraInspector(d: ShowData): string {
    const keys = d.camera.slice().sort((a, b) => a.t - b.t);
    const y = this.host.getYear() ?? this.sceneWin().start;
    const now = cameraAt(keys, y);
    const sel = this.sel as { kind: "camera"; keyT?: number };
    const selKey = keys.find((k) => sel.keyT != null && Math.abs(k.t - sel.keyT) < 1e-6) ?? null;
    const list = keys
      .map(
        (k) =>
          `<div class="camrow ${selKey === k ? "on" : ""}" data-cam-row="${k.t}"><span>${fmtYear(k.t)}</span><span>${k.zoom.toFixed(2)}×</span><span>${k.lng.toFixed(2)}, ${k.lat.toFixed(2)}</span><button class="x" data-cam-del="${k.t}" title="删掉这一帧">×</button></div>`
      )
      .join("");
    return `<div class="insp">
      <div class="ins-head"><span class="code">CAM</span><div class="title"><div class="nm">镜头</div><div class="kind">场景镜头 · ${keys.length} 帧${now ? ` · 当前 ${now.zoom.toFixed(2)}×` : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">镜头帧</div><div class="camlist">${list || `<div class="rail-empty">还没有镜头帧：调好视图，点下面「拍一帧」。</div>`}</div></div>
      <div class="ins-sec last">
        <div class="btns"><button class="b pri" data-cam-shoot ${d.activePath ? "" : "disabled"}>在当前视图拍一帧</button></div>
        <div class="tiny">写进场景笔记的 <code>镜头:</code>：年 = 当前播放头（${fmtYear(y)}），中心与缩放 = 当前视图。同年已有帧会被覆盖；播放时开 🎥 才看得到镜头动。</div>
      </div>
    </div>`;
  }

  /** 拍一帧：当前播放头 + 当前视图 → 场景笔记的 `镜头:`（16 号批 4） */
  private async shootCamera() {
    const d = this.data;
    if (!d?.activePath) {
      new Notice("方舆：先在左侧选一场场景");
      return;
    }
    const y = this.host.getYear();
    if (y == null) {
      new Notice("方舆：先把播放头停在一个年份上");
      return;
    }
    const v = this.host.getView();
    const ok = await addCameraKey(this.host.app, d.activePath, { t: y, lng: v.lng, lat: v.lat, zoom: v.zoom });
    new Notice(ok ? `方舆：已在 ${fmtYear(y)} 拍下这一帧` : "方舆：写回失败（场景笔记没有 frontmatter？）");
    if (ok) this.host.refresh();
    this.renderRail();
  }

  /** 删掉某一年的镜头帧 */
  private async dropCameraFrame(t: number) {
    const d = this.data;
    if (!d?.activePath) return;
    const ok = await dropCameraKey(this.host.app, d.activePath, t);
    new Notice(ok ? `方舆：已删掉 ${fmtYear(t)} 那一帧` : "方舆：删除失败");
    if (ok) this.host.refresh();
    this.renderRail();
  }

  /** 改节奏并写回 `节奏:`（16 号批 4c） */
  private async patchTempo(patch: { 基础速度?: number; 分段?: any[]; 停顿?: any[] }) {
    const d = this.data;
    if (!d?.activePath) return;
    const ok = await updateTempo(this.host.app, d.activePath, patch);
    if (!ok) {
      new Notice("方舆：写回失败（场景笔记没有 frontmatter？）");
      return;
    }
    this.host.refresh();
    this.renderRail();
  }

  /** 加一段：接在最后一段之后，默认跨 20 年、沿用上一段的速度 */
  private async addTempoSeg() {
    const d = this.data;
    if (!d?.activePath) return;
    const w = this.sceneWin();
    const segs = (d.tempo?.segments ?? []).map((s) => ({ 起: s.from, 止: s.to, 速度: s.rate }));
    const last = segs[segs.length - 1];
    const from = last ? last.止 : w.start;
    segs.push({
      起: from,
      止: Math.min(w.end, from + 20),
      速度: last?.速度 ?? d.tempo?.rate ?? 1,
    });
    await this.patchTempo({ 分段: segs });
  }

  /** 在播放头加一个停顿 */
  private async addTempoHold() {
    const d = this.data;
    if (!d?.activePath) return;
    const y = this.host.getYear();
    if (y == null) {
      new Notice("方舆：先把播放头停在一个年份上");
      return;
    }
    const holds = (d.tempo?.holds ?? []).map((h) => ({ 年: h.year, 秒: h.seconds }));
    holds.push({ 年: y, 秒: 1 });
    holds.sort((a, b) => a.年 - b.年);
    await this.patchTempo({ 停顿: holds });
  }

  /** 改一幕的字段并写回 `节奏.幕`（16 号批 4b） */
  private async patchAct(idx: number, patch: Record<string, any>) {
    const d = this.data;
    if (!d?.activePath) return;
    const ok = await updateAct(this.host.app, d.activePath, idx, patch);
    if (!ok) {
      new Notice("方舆：写回失败（场景笔记没有 frontmatter？）");
      return;
    }
    this.host.refresh();
    this.renderRail();
  }

  /** 在当前幕后面插一幕（起止自动接上前后幕） */
  private async addActAfter(idx: number) {
    const d = this.data;
    if (!d?.activePath) return;
    const ok = await addAct(this.host.app, d.activePath, idx);
    if (!ok) {
      new Notice("方舆：写回失败");
      return;
    }
    this.host.refresh();
    this.sel = { kind: "act", idx: idx + 1 };
    this.render();
  }

  /** 删一幕。笔记改动不进 undo 栈，所以先问一句 */
  private async deleteAct(idx: number) {
    const d = this.data;
    if (!d?.activePath) return;
    const name = d.tempo?.acts?.[idx]?.name || "这一幕";
    if (!window.confirm(`删掉「${name}」？会直接改场景笔记，不进撤销栈。`)) return;
    const ok = await dropAct(this.host.app, d.activePath, idx);
    if (!ok) {
      new Notice("方舆：删除失败");
      return;
    }
    this.host.refresh();
    this.sel = null;
    this.render();
  }

  private eventInspector(e: SceneEvent): string {
    return `<div class="insp">
      <div class="ins-head"><span class="code">CUE</span><div class="title"><div class="nm">${esc(e.name)}</div><div class="kind">事件 · ${fmtYear(e.year)}${e.end != null ? "–" + fmtYear(e.end) : ""}${e.where ? " · " + esc(e.where) : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">提示</div><div class="tiny">${esc(e.note || "事件只负责提示，不改素材显隐。")}</div><div class="kv"><span>来源</span><b style="max-width:160px;overflow:hidden;text-overflow:ellipsis">${esc(e.path || "—")}</b></div></div>
      <div class="ins-sec last"><div class="btns"><button class="b pri" data-open-event>打开事件册</button><button class="b" data-seek-event="${e.year}">跳到这一刻</button></div></div>
    </div>`;
  }

  private curveHTML(p: Place, prop: keyof Omit<AnimProps, "trail">, selKey: PlaceKeyframe | null, curYear: number): string {
    const win = this.sceneWin();
    const def = propDef(prop);
    const keys = keysFor(p.keys, prop).filter((k) => k.t >= win.start - 1e-6 && k.t <= win.end + 1e-6);
    const W = 230, H = 58, PX = 9, PY = 7;
    const xOf = (y: number) => PX + ((y - win.start) / Math.max(1e-9, win.end - win.start)) * (W - PX * 2);
    const yOf = (v: number) => H - PY - clamp((v - def[2]) / Math.max(1e-9, def[3] - def[2]), 0, 1) * (H - PY * 2);
    let dPath = "";
    const flat = keys.length ? null : (this.host.samplePlace(p, curYear) as any)?.[prop] ?? def[2];
    const n = 44;
    for (let i = 0; i <= n; i++) {
      const yy = win.start + ((win.end - win.start) * i) / n;
      const v = keys.length ? sampleProp(p.keys, prop, yy) : flat;
      const vv = v == null ? def[2] : v;
      dPath += (i ? "L" : "M") + xOf(yy).toFixed(2) + " " + yOf(vv).toFixed(2);
    }
    const area = `${dPath} L${xOf(win.end).toFixed(2)} ${H - PY} L${xOf(win.start).toFixed(2)} ${H - PY} Z`;
    const dots = keys.map((k) => {
      const on = selKey && Math.abs(selKey.t - k.t) < 1e-6;
      const cx = xOf(k.t).toFixed(2), cy = yOf((k.props as any)[prop]).toFixed(2);
      return `<circle class="gk ${on ? "on" : ""}" data-gk="${k.t}" cx="${cx}" cy="${cy}" r="3.1"></circle><circle class="gkh" data-gk="${k.t}" cx="${cx}" cy="${cy}" r="7"></circle>`;
    }).join("");
    const py = this.host.getYear();
    const playLine = py != null && py >= win.start && py <= win.end ? `<line class="gplay" x1="${xOf(py)}" y1="${PY}" x2="${xOf(py)}" y2="${H - PY}"></line>` : "";
    const empty = keys.length ? "" : `<div class="cempty">还没有关键帧 · 在播放头按「加帧」</div>`;
    return `<div class="curve" data-curve data-prop="${prop}" title="上下拖点改值；点空白加帧">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line class="ga" x1="${PX}" y1="${yOf(def[2])}" x2="${W - PX}" y2="${yOf(def[2])}"></line>
        <line class="ga" x1="${PX}" y1="${yOf((def[2] + def[3]) / 2)}" x2="${W - PX}" y2="${yOf((def[2] + def[3]) / 2)}"></line>
        <line class="ga" x1="${PX}" y1="${yOf(def[3])}" x2="${W - PX}" y2="${yOf(def[3])}"></line>
        <path class="garea" d="${area}"></path>
        <path class="gpath" d="${dPath}"></path>
        ${playLine}${dots}
      </svg>${empty}
    </div>`;
  }

  private easePath(k: string): string {
    let d = "";
    for (let i = 0; i <= 12; i++) {
      const u = i / 12;
      d += (i ? "L" : "M") + (3 + u * 30).toFixed(2) + " " + (12 - easeOf(k)(u) * 10).toFixed(2);
    }
    return d;
  }

  // ---------- 选择 ----------

  private pickPlace(p: Place, prop?: keyof Omit<AnimProps, "trail">, keyT?: number) {
    this.prop = prop ?? (this.sel?.kind === "place" && (this.sel as any).id === p.id ? this.prop : "opacity");
    this.sel = { kind: "place", id: p.id, prop: this.prop, keyT };
    this.railTab = "insp";
    this.host.selectPlace(p);
    this.scrollSel = true;
    this.render();
  }
  private pickRoute(r: FangyuRoute) {
    this.sel = { kind: "route", path: r.path };
    this.railTab = "insp";
    this.host.selectRoute(r);
    this.scrollSel = true;
    this.render();
  }
  private pickCamera(t?: number) {
    this.sel = { kind: "camera", keyT: t };
    this.railTab = "insp";
    this.render();
  }
  private pickEvent(e: SceneEvent) {
    this.sel = { kind: "event", id: e.id };
    this.railTab = "insp";
    this.render();
  }

  private selectTrack(key: string, ev?: MouseEvent) {
    const row = this.rowOf(key);
    if (!row) return;
    if (row.place) {
      this.pickPlace(row.place);
      if (row.place.start != null && (this.host.getYear() == null || this.host.getYear()! < row.place.start || this.host.getYear()! > (row.place.end ?? row.place.start))) {
        this.host.setYear(row.place.start);
      }
    } else if (row.route) {
      this.pickRoute(row.route);
      if (row.route.start != null && this.host.getYear() == null) this.host.setYear(row.route.start);
    }
    this.sync();
  }

  private scrollSelectedRow() {
    if (!this.scrollSel) return;
    this.scrollSel = false;
    const row = this.selRow();
    if (!row) return;
    const rowsEl = this.root.querySelector(".fy-show-score .rows") as HTMLElement | null;
    if (!rowsEl) return;
    const trk = Array.from(rowsEl.querySelectorAll(".trk")).find((el) => (el as HTMLElement).dataset.track === row.key) as HTMLElement | undefined;
    if (!trk) return;
    const top = trk.offsetTop;
    if (top < rowsEl.scrollTop) rowsEl.scrollTop = top;
    else if (top + trk.offsetHeight > rowsEl.scrollTop + rowsEl.clientHeight) rowsEl.scrollTop = top + trk.offsetHeight - rowsEl.clientHeight;
  }

  // ---------- 事件 ----------

  private onClick(ev: MouseEvent) {
    const t = ev.target as HTMLElement;
    if (t.closest("input,textarea,select")) return;
    if (this.suppressClick) { this.suppressClick = false; return; }
    const d = this.data;
    if (!d) return;
    const tr = t.closest("[data-tr]") as HTMLElement | null;
    if (tr) { this.onTransport(tr.dataset.tr!); return; }
    // 镜头帧：拍一帧 / 删一帧（16 号批 4）
    if (t.closest("[data-cam-shoot]")) { void this.shootCamera(); return; }
    const camDel = t.closest("[data-cam-del]") as HTMLElement | null;
    if (camDel) { void this.dropCameraFrame(Number(camDel.dataset.camDel)); return; }
    // 节奏的按钮（16 号批 4c）
    if (this.sel?.kind === "tempo") {
      const segDel = t.closest("[data-seg-del]") as HTMLElement | null;
      if (segDel) {
        const i = Number(segDel.dataset.segDel);
        const segs = (this.data?.tempo?.segments ?? []).filter((_, k) => k !== i);
        void this.patchTempo({ 分段: segs.map((s) => ({ 起: s.from, 止: s.to, 速度: s.rate })) });
        return;
      }
      const holdDel = t.closest("[data-hold-del]") as HTMLElement | null;
      if (holdDel) {
        const i = Number(holdDel.dataset.holdDel);
        const holds = (this.data?.tempo?.holds ?? []).filter((_, k) => k !== i);
        void this.patchTempo({ 停顿: holds.map((h) => ({ 年: h.year, 秒: h.seconds })) });
        return;
      }
      if (t.closest("[data-seg-add]")) { void this.addTempoSeg(); return; }
      if (t.closest("[data-hold-add]")) { void this.addTempoHold(); return; }
    }
    // 幕的按钮（16 号批 4b）
    if (this.sel?.kind === "act") {
      const idx = this.sel.idx;
      const layerBtn = t.closest("[data-act-layer]") as HTMLElement | null;
      if (layerBtn) {
        const name = layerBtn.dataset.actLayer!;
        const cur = new Set<string>(this.data?.tempo?.acts?.[idx]?.layers ?? []);
        if (cur.has(name)) cur.delete(name);
        else cur.add(name);
        void this.patchAct(idx, { 层: cur.size ? Array.from(cur) : undefined });
        return;
      }
      if (t.closest("[data-act-cam]")) {
        const v = this.host.getView();
        void this.patchAct(idx, { 取景: `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}, ${v.zoom.toFixed(2)}` });
        return;
      }
      if (t.closest("[data-act-camclear]")) { void this.patchAct(idx, { 取景: undefined }); return; }
      if (t.closest("[data-act-new]")) { void this.addActAfter(idx); return; }
      if (t.closest("[data-act-del]")) { void this.deleteAct(idx); return; }
    }
    if (t.closest("[data-undo]")) { void this.host.undo(); return; }
    if (t.closest("[data-redo]")) { void this.host.redo(); return; }
    // 导出与更多（16 号批 5）：截图 / 图版 / 帧序列不再各摊一块，统一从这个 ⋯ 进
    if (t.closest("[data-show-more]")) {
      ev.stopPropagation();
      const menu = new Menu();
      menu.addItem((i) =>
        i.setTitle("导出当前截图").setIcon("camera").onClick(() => this.host.runCommand("export-screenshot"))
      );
      menu.addItem((i) =>
        i.setTitle("导出图版（A4）").setIcon("file-image").onClick(() => this.host.runCommand("export-plate"))
      );
      menu.addItem((i) =>
        i.setTitle("导出本场帧序列").setIcon("film").onClick(() => this.host.runCommand("export-frames"))
      );
      menu.showAtMouseEvent(ev);
      return;
    }
    if (t.closest("[data-close]")) { this.host.close(); return; }
    if (t.closest("[data-open-scene]")) { if (d.activePath) this.host.openNote(d.activePath); return; }

    const more = t.closest("[data-show-menu]") as HTMLElement | null;
    if (more) {
      ev.stopPropagation();
      const path = more.dataset.showMenu!;
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("打开场景笔记").setIcon("file-text").onClick(() => this.host.openNote(path)));
      menu.addItem((i) => i.setTitle("复制一场").setIcon("copy").onClick(() => void this.duplicateScene()));
      menu.showAtMouseEvent(ev);
      return;
    }
    const rowPlay = t.closest("[data-show-play]") as HTMLElement | null;
    if (rowPlay) {
      ev.stopPropagation();
      void this.playScene(rowPlay.dataset.showPlay!, rowPlay.dataset.showName || "");
      return;
    }
    const showRow = t.closest("[data-show]") as HTMLElement | null;
    if (showRow) {
      void this.switchTo(showRow.dataset.show ?? "", showRow.dataset.showName || "");
      return;
    }
    if (t.closest("[data-new-show]")) { this.openNewScene(); return; }

    const rail = t.closest("[data-rail]") as HTMLElement | null;
    if (rail) { this.railTab = rail.dataset.rail as any; this.renderRail(); return; }
    const libtab = t.closest("[data-libtab]") as HTMLElement | null;
    if (libtab) { this.libTab = libtab.dataset.libtab as any; this.railTab = "lib"; this.renderRail(); return; }

    const mat = t.closest("[data-mat]") as HTMLElement | null;
    if (mat) {
      const [kind, id] = (mat.dataset.mat || "").split(":");
      if (kind === "p") {
        const p = d.places.find((x) => x.id === id);
        if (p) { this.pickPlace(p); if (p.start != null) this.host.setYear(p.start); this.sync(); }
      } else if (kind === "r") {
        const r = d.routes.find((x) => x.path === id);
        if (r) { this.pickRoute(r); if (r.start != null) this.host.setYear(r.start); this.sync(); }
      }
      return;
    }
    const evMat = t.closest("[data-ev-mat]") as HTMLElement | null;
    if (evMat) {
      const e = d.events.find((x) => x.id === evMat.dataset.evMat);
      if (e) { this.host.pause(); this.host.setYear(e.year); this.pickEvent(e); this.sync(); }
      return;
    }

    const eye = t.closest("[data-eye]") as HTMLElement | null;
    if (eye) { this.host.toggleRowHidden(eye.dataset.eye!); this.refresh(); return; }

    if (t.closest("[data-tempo]")) {
      this.sel = { kind: "tempo" };
      this.railTab = "insp";
      this.render();
      return;
    }
    const act = t.closest("[data-act]") as HTMLElement | null;
    if (act) {
      const idx = Number(act.dataset.act);
      const a = d.tempo?.acts?.[idx];
      if (a) {
        this.host.pause();
        this.host.setYear(a.from);
        // 点一下同时选中：右栏换成这一幕的检视（16 号批 4b）
        this.sel = { kind: "act", idx };
        this.railTab = "insp";
        this.render();
      }
      return;
    }
    const evEl = t.closest("[data-ev]") as HTMLElement | null;
    if (evEl) {
      const e = d.events.find((x) => x.id === evEl.dataset.ev);
      if (e) { this.host.pause(); this.host.setYear(e.year); this.pickEvent(e); this.sync(); }
      return;
    }
    if (t.closest("[data-add-event]")) { this.host.openEventEditor(); return; }

    const camKey = t.closest("[data-cam-key]") as HTMLElement | null;
    if (camKey) {
      const kt = Number(camKey.dataset.camKey);
      this.host.pause();
      this.host.setYear(kt);
      this.pickCamera(kt);
      this.sync();
      return;
    }
    const camRow = t.closest("[data-cam-row]") as HTMLElement | null;
    if (camRow) {
      const kt = Number(camRow.dataset.camRow);
      this.host.pause();
      this.host.setYear(kt);
      this.pickCamera(kt);
      this.sync();
      return;
    }
    // 点镜头轨的其余部分（轨名 / 曲线）也进镜头检视。
    // 以前只有帧点能选中，而帧点是个 6px 的圆——想改镜头得先点中它，太难了。
    if (t.closest('[data-track="camera"]')) { this.pickCamera(); return; }

    const kf = t.closest("[data-kf-year]") as HTMLElement | null;
    if (kf) {
      const row = this.rowOf(kf.dataset.kfRow!);
      if (row?.place) {
        const kt = Number(kf.dataset.kfYear);
        this.host.pause();
        this.host.setYear(kt);
        this.pickPlace(row.place, kf.dataset.kfProp as any, kt);
        this.sync();
      }
      return;
    }

    const grp = t.closest("[data-grp]") as HTMLElement | null;
    if (grp && ev.detail < 2) {
      const n = grp.dataset.grp!;
      if (this.folded.has(n)) this.folded.delete(n);
      else this.folded.add(n);
      this.render();
      this.sync();
      return;
    }

    const rowEl = t.closest("[data-row]") as HTMLElement | null;
    if (rowEl) { this.selectTrack(rowEl.dataset.row!); return; }
    const bar = t.closest("[data-bar]") as HTMLElement | null;
    if (bar) { this.selectTrack(bar.dataset.bar!); return; }

    const fit = t.closest("[data-fit]") as HTMLElement | null;
    if (fit) { this.winMode = fit.dataset.fit as any; this.render(); this.sync(); return; }

    if (t.closest("[data-deselect]")) { this.sel = null; this.railTab = "lib"; this.render(); return; }
    const prop = t.closest("[data-prop]") as HTMLElement | null;
    if (prop) {
      if (this.sel?.kind === "place") {
        const p = this.selectedPlace();
        if (p) {
          this.prop = prop.dataset.prop as any;
          (this.sel as any).prop = this.prop;
          const at = (this.sel as any).keyT;
          if (at != null && !keysFor(p.keys, this.prop).some((k) => Math.abs(k.t - at) < 1e-6)) (this.sel as any).keyT = undefined;
          this.render();
        }
      }
      return;
    }
    const ease = t.closest("[data-ease]") as HTMLElement | null;
    if (ease) { void this.setEase(ease.dataset.ease!); return; }
    if (t.closest("[data-add-kf]")) { void this.addKey(); return; }
    if (t.closest("[data-del-kf]")) { void this.deleteKey(); return; }
    if (t.closest("[data-open-event]")) { this.host.openEventEditor(); return; }
    if (t.closest("[data-open-route]")) {
      const r = this.selectedRoute();
      if (r) this.host.openRouteStudio(r.path);
      return;
    }
    if (t.closest("[data-focus-place]")) {
      const p = this.selectedPlace();
      if (p) this.host.focusPlace(p);
      return;
    }
    if (t.closest("[data-focus-route]")) {
      const r = this.selectedRoute();
      if (r) this.host.focusRoute(r);
      return;
    }
    const openNote = t.closest("[data-open-note]") as HTMLElement | null;
    if (openNote) { this.host.openNote(openNote.dataset.openNote!); return; }
    const hide = t.closest("[data-hide-row]") as HTMLElement | null;
    if (hide) { this.host.toggleRowHidden(hide.dataset.hideRow!); return; }
    const seek = t.closest("[data-seek-event]") as HTMLElement | null;
    if (seek) { this.host.pause(); this.host.setYear(Number(seek.dataset.seekEvent)); this.sync(); return; }
  }

  private onDblClick(ev: MouseEvent) {
    const t = ev.target as HTMLElement;
    const evMat = t.closest("[data-ev-mat]") as HTMLElement | null;
    if (evMat) { this.host.openEventEditor(); return; }
    const evEl = t.closest("[data-ev]") as HTMLElement | null;
    if (evEl) { this.host.openEventEditor(); return; }
    const mat = t.closest("[data-mat]") as HTMLElement | null;
    if (mat) {
      const [kind, id] = (mat.dataset.mat || "").split(":");
      if (kind === "p") {
        const p = this.data?.places.find((x) => x.id === id);
        if (p) this.host.focusPlace(p);
      } else if (kind === "r") {
        const r = this.data?.routes.find((x) => x.path === id);
        if (r) this.host.focusRoute(r);
      }
    }
  }

  private onTransport(action: string) {
    const w = this.sceneWin();
    const y = this.host.getYear();
    if (action === "play") {
      if (this.host.isPlaying()) this.host.pause();
      else {
        if (y == null || y < w.start || y >= w.end) this.host.setYear(w.start);
        this.host.playWindow(w.start, w.end);
      }
    } else if (action === "home") { this.host.pause(); this.host.setYear(w.start); }
    else if (action === "end") { this.host.pause(); this.host.setYear(w.end); }
    else if (action === "back") this.host.stepYear(-0.1);
    else if (action === "fwd") this.host.stepYear(0.1);
    else if (action === "speed") this.host.cycleSpeed();
    else if (action === "loop") this.host.toggleLoop();
    else if (action === "camfollow") this.host.toggleCameraFollow();
    this.sync();
  }

  // ---------- 场景 ----------

  private async switchTo(path: string, name: string) {
    if (this.data && path === this.data.activePath) return;
    this.host.pause();
    // 宿主切场链偶尔会卡在索引重建/全局刷新上；演出台不等它整条链，只等 activeScene 落定。
    // 这样左列表永远先切、谱面永远跟得上；宿主那侧完成后再补一次索引刷新。
    void this.host.switchShow(path, name);
    const deadline = Date.now() + 2800;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 110));
      const d = this.host.getData();
      if (d.activePath === path) {
        this.lastActive = path;
        this.sel = null;
        this.winMode = "scene";
        this.railTab = "insp";
        this.refresh();
        return;
      }
    }
    this.refresh();
  }

  private async playScene(path: string, name: string) {
    await this.switchTo(path, name);
    const w = this.sceneWin();
    this.host.setYear(w.start);
    this.host.playWindow(w.start, w.end);
    this.sync();
  }

  private async duplicateScene() {
    const res = await this.host.duplicateShow();
    if (!res) return;
    await this.switchTo(res.path, res.name);
    new Notice("已复制一场演出：" + res.name);
  }

  private openNewScene() {
    const w = this.sceneWin();
    const modal = new NewShowModal(this.host.app, {
      defaultFolder: this.data?.activeFolder || "",
      defaultStart: w.start,
      defaultEnd: w.end,
      onSubmit: async (v) => {
        const res = await this.host.createShow(v);
        if (!res) return false;
        await this.switchTo(res.path, res.name);
        return true;
      },
    });
    modal.open();
  }

  // ---------- 写回 ----------

  private async commitKeys(p: Place, keys: PlaceKeyframe[]) {
    const sorted = keys.slice().sort((a, b) => a.t - b.t);
    const prev = p.keys;
    p.keys = sorted;
    this.render();
    const ok = await this.host.writeKeys(p, sorted);
    if (!ok) {
      p.keys = prev;
      new Notice("关键帧写回失败：笔记 frontmatter 可能不是标准结构");
    }
    this.host.refresh();
  }

  private async commitInterval(row: TrackRow, start: number, end: number) {
    const s = monthSnap(Math.min(start, end));
    const e = monthSnap(Math.max(start, end));
    if (e - s < 1 / 12) { this.render(); return; }
    if (row.place) {
      const p = row.place;
      const ps = p.start, pe = p.end;
      p.start = s; p.end = e;
      this.render();
      const ok = await this.host.writePlaceInterval(p, s, e);
      if (!ok) { p.start = ps; p.end = pe; new Notice("存在区间写回失败：笔记里没有 frontmatter"); }
    } else if (row.route) {
      const r = row.route;
      const rs = r.start, re = r.end;
      r.start = s; r.end = e;
      this.render();
      const ok = await this.host.writeRouteInterval(r, s, e);
      if (!ok) { r.start = rs; r.end = re; new Notice("路线区间写回失败"); }
    }
    this.host.refresh();
  }

  private async setEase(k: string) {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    const t = (this.sel as any).keyT;
    if (!p || t == null) return;
    const key = (p.keys ?? []).find((x) => Math.abs(x.t - t) < 1e-6);
    if (!key) return;
    key.ease = k;
    await this.commitKeys(p, (p.keys ?? []).slice());
  }

  private keyValue(p: Place, prop: keyof Omit<AnimProps, "trail">, year: number): number {
    const keys = p.keys ?? [];
    if (keysFor(keys, prop).length) return Number(sampleProp(keys, prop, year) ?? 0);
    const pose = this.host.samplePlace(p, year);
    const v = pose ? (pose as any)[prop] : null;
    return typeof v === "number" ? v : prop === "opacity" ? 1 : prop === "scale" ? 1 : prop === "saturate" ? 1 : 0;
  }

  private async addKey() {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    const y = this.host.getYear();
    if (!p || y == null) { new Notice("先把播放头放到这一场里"); return; }
    const win = this.sceneWin();
    if (y < win.start - 1e-6 || y > win.end + 1e-6) { new Notice("播放头不在本场范围内"); return; }
    const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
    const t = monthSnap(y);
    const existing = (p.keys ?? []).find((k) => Math.abs(k.t - t) < 1e-6);
    let keys = (p.keys ?? []).slice();
    if (existing) {
      (this.sel as any).keyT = existing.t;
      this.render();
      new Notice("这一刻已有帧");
      return;
    }
    const key: PlaceKeyframe = { t, ease: "inOut", props: {} as any };
    if (!keys.length) {
      const pose = this.host.samplePlace(p, t);
      if (pose) for (const [k] of PROPS) if (typeof (pose as any)[k] === "number") (key.props as any)[k] = (pose as any)[k];
    }
    (key.props as any)[prop] = this.keyValue(p, prop, t);
    keys.push(key);
    (this.sel as any).keyT = t;
    this.prop = prop;
    await this.commitKeys(p, keys);
    new Notice(`关键帧 · ${fmtYear(t)}`);
  }

  private async deleteKey() {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    const t = (this.sel as any).keyT;
    if (!p || t == null) return;
    const keys = (p.keys ?? []).filter((k) => Math.abs(k.t - t) > 1e-6);
    (this.sel as any).keyT = undefined;
    await this.commitKeys(p, keys);
  }

  private async setIntervalFromFields(place: Place | null, route: FangyuRoute | null) {
    const fields = Array.from(this.root.querySelectorAll<HTMLInputElement>(".tstrip input"));
    if (fields.length < 2) return;
    const a = parseYearToken(fields[0].value);
    const b = parseYearToken(fields[1].value);
    if (a == null && b == null) { new Notice("至少要写一个年份"); return; }
    const s = a ?? b!;
    const e = b ?? a!;
    if (place) {
      const row = this.rows().find((r) => r.place?.id === place.id);
      if (row) await this.commitInterval(row, s, e);
    } else if (route) {
      const row = this.rows().find((r) => r.route?.path === route.path);
      if (row) await this.commitInterval(row, s, e);
    }
  }

  // ---------- 指针：拖区间 / 拖关键帧 / 拖曲线 / 拖播放头 ----------

  private onPointerDown(ev: PointerEvent) {
    if (ev.button !== 0) return;
    const t = ev.target as HTMLElement;
    if (t.closest("input,textarea,select,.fy-show-resize")) return;
    const ruler = t.closest("[data-ruler]") as HTMLElement | null;
    const chip = t.closest("[data-chip]") as HTMLElement | null;
    if (ruler || chip) {
      const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
      if (rl) this.startScrub(ev, rl);
      return;
    }
    const curve = t.closest(".curve") as HTMLElement | null;
    if (curve) { this.startCurve(ev, curve); return; }
    const kf = t.closest("[data-kf-year]") as HTMLElement | null;
    if (kf) { this.startKfDrag(ev, kf); return; }
    const hd = t.closest("[data-hd]") as HTMLElement | null;
    if (hd) {
      const bar = hd.closest("[data-bar]") as HTMLElement | null;
      if (bar) this.startBarDrag(ev, bar, hd.dataset.hd === "l" ? "start" : "end");
      return;
    }
    const bar = t.closest("[data-bar]") as HTMLElement | null;
    if (bar) { this.startBarDrag(ev, bar, "move"); return; }
  }

  private windowDrag(ev: PointerEvent, move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) {
    ev.preventDefault();
    const m = (e: PointerEvent) => move(e);
    const u = (e: PointerEvent) => {
      window.removeEventListener("pointermove", m);
      window.removeEventListener("pointerup", u);
      up(e);
    };
    window.addEventListener("pointermove", m);
    window.addEventListener("pointerup", u);
  }

  private startScrub(ev: PointerEvent, rl: HTMLElement) {
    const rect = rl.getBoundingClientRect();
    const w = this.viewWin();
    this.host.pause();
    const set = (e: PointerEvent) => {
      const u = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      this.host.setYear(w.start + u * (w.end - w.start));
      this.sync();
    };
    set(ev);
    this.windowDrag(ev, set, () => this.sync());
  }

  private startBarDrag(ev: PointerEvent, bar: HTMLElement, mode: "move" | "start" | "end") {
    const row = this.rowOf(bar.dataset.bar || "");
    if (!row || row.start == null) return;
    ev.stopPropagation();
    const lane = bar.parentElement!;
    const rect = lane.getBoundingClientRect();
    const w = this.viewWin();
    const ppy = rect.width / Math.max(1e-6, w.end - w.start);
    const x0 = ev.clientX;
    const s0 = row.start, e0 = row.end ?? row.start + 0.5;
    let moved = false;
    let curS = s0, curE = e0;
    this.dragging = { kind: mode, x0, ppy, moved, label: "", bar, row, win: w, s0, e0 };
    this.windowDrag(ev, (e) => {
      const dx = e.clientX - x0;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      if (this.dragging) this.dragging.moved = true;
      let ns = s0, ne = e0;
      if (mode === "start") ns = s0 + dx / ppy;
      else if (mode === "end") ne = e0 + dx / ppy;
      else { ns = s0 + dx / ppy; ne = ns + (e0 - s0); }
      if (ne - ns < 1 / 12) { if (mode === "end") ne = ns + 1 / 12; else ns = ne - 1 / 12; }
      const sn = this.snapYear(mode === "move" ? ns : mode === "start" ? ns : ne, row.key);
      if (mode === "move") { const d = sn - ns; ns = sn; ne += d; }
      else if (mode === "start") ns = sn;
      else ne = sn;
      const min = this.data!.allRange.min, max = this.data!.allRange.max;
      ns = clamp(ns, min, max - 1 / 12);
      ne = clamp(ne, ns + 1 / 12, max);
      curS = ns; curE = ne;
      bar.style.left = (Math.max(0, ((ns - w.start) / (w.end - w.start)) * 100)) + "%";
      bar.style.width = (Math.max(0.3, ((Math.min(ne, w.end) - Math.max(ns, w.start)) / (w.end - w.start)) * 100)) + "%";
      const lb = bar.querySelector(".lb");
      if (lb) lb.innerHTML = `${esc(row.name)} <em>${fmtYear(ns)}${ne != null ? "–" + fmtYear(ne) : ""}</em>`;
      this.showGuide(sn, `${row.name} · ${fmtYear(ns)}–${fmtYear(ne)}`);
    }, () => {
      this.hideGuide();
      this.dragging = null;
      if (!moved) { this.selectTrack(row.key); return; }
      this.suppressClick = true;
      void this.commitInterval(row, curS, curE);
    });
  }

  private startKfDrag(ev: PointerEvent, el: HTMLElement) {
    const row = this.rowOf(el.dataset.kfRow || "");
    const p = row?.place;
    if (!p) return;
    const prop = el.dataset.kfProp as keyof Omit<AnimProps, "trail">;
    const t0 = Number(el.dataset.kfYear);
    const key = (p.keys ?? []).find((k) => Math.abs(k.t - t0) < 1e-6);
    if (!key) return;
    ev.stopPropagation();
    this.sel = { kind: "place", id: p.id, prop, keyT: t0 };
    this.prop = prop;
    this.railTab = "insp";
    const lane = el.parentElement!;
    const rect = lane.getBoundingClientRect();
    const win = this.viewWin();
    const ppy = rect.width / Math.max(1e-6, win.end - win.start);
    const keys = keysFor(p.keys, prop);
    const idx = keys.findIndex((k) => Math.abs(k.t - t0) < 1e-6);
    const prev = keys[idx - 1], next = keys[idx + 1];
    const lim = this.sceneWin();
    const x0 = ev.clientX;
    let moved = false;
    let curT = t0;
    this.windowDrag(ev, (e) => {
      const dx = e.clientX - x0;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      const raw = t0 + dx / ppy;
      const lo = Math.max(lim.start, prev ? prev.t + 1 / 12 : win.start);
      const hi = Math.min(lim.end, next ? next.t - 1 / 12 : win.end);
      const sn = this.snapYear(clamp(raw, lo, hi), row.key);
      curT = clamp(monthSnap(sn), lo, hi);
      el.style.left = (Math.max(0, ((curT - win.start) / (win.end - win.start)) * 100)) + "%";
      this.showGuide(curT, `${fmtYear(curT)} · 关键帧`);
    }, () => {
      this.hideGuide();
      if (!moved) { this.render(); return; }
      this.suppressClick = true;
      key.t = curT;
      if (this.sel?.kind === "place") (this.sel as any).keyT = curT;
      void this.commitKeys(p, (p.keys ?? []).slice());
    });
  }

  private startCurve(ev: PointerEvent, graph: HTMLElement) {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    if (!p) return;
    const prop = graph.dataset.prop as keyof Omit<AnimProps, "trail">;
    const win = this.sceneWin();
    const def = propDef(prop);
    const rect = graph.getBoundingClientRect();
    const W = 230, H = 58, PX = 9, PY = 7;
    const padX = (PX / W) * rect.width;
    const usableX = ((W - PX * 2) / W) * rect.width;
    const padY = (PY / H) * rect.height;
    const usableY = ((H - PY * 2) / H) * rect.height;
    const mapX = (cx: number) => win.start + clamp((cx - rect.left - padX) / Math.max(1, usableX), 0, 1) * (win.end - win.start);
    const mapY = (cy: number) => def[2] + (1 - clamp((cy - rect.top - padY) / Math.max(1, usableY), 0, 1)) * (def[3] - def[2]);
    const dot = ev.target as HTMLElement;
    const isDot = dot.classList.contains("gk") || dot.classList.contains("gkh");
    ev.preventDefault();
    ev.stopPropagation();
    if (isDot) {
      const t = Number(dot.dataset.gk);
      const key = (p.keys ?? []).find((k) => Math.abs(k.t - t) < 1e-6);
      if (!key) return;
      this.sel = { kind: "place", id: p.id, prop, keyT: t };
      this.prop = prop;
      const x0 = ev.clientY;
      let moved = false;
      let v = Number((key.props as any)[prop]);
      this.windowDrag(ev, (e) => {
        if (!moved && Math.abs(e.clientY - x0) < 1) return;
        moved = true;
        v = Math.round(clamp(mapY(e.clientY), def[2], def[3]) / def[4]) * def[4];
        const gk = graph.querySelector(`.gk[data-gk="${t}"]`);
        if (gk) gk.setAttribute("cy", String(H - PY - ((v - def[2]) / (def[3] - def[2])) * (H - PY * 2)));
        const val = this.root.querySelector("[data-slval]");
        if (val) val.textContent = v.toFixed(2);
        const vv = this.root.querySelector("[data-val]");
        if (vv) vv.textContent = v.toFixed(2);
      }, () => {
        if (!moved) { this.render(); return; }
        this.suppressClick = true;
        (key.props as any)[prop] = v;
        void this.commitKeys(p, (p.keys ?? []).slice());
      });
      return;
    }
    const year = monthSnap(clamp(mapX(ev.clientX), win.start, win.end));
    const value = Math.round(clamp(mapY(ev.clientY), def[2], def[3]) / def[4]) * def[4];
    const keys = (p.keys ?? []).slice();
    const exist = keys.find((k) => Math.abs(k.t - year) < 1/24);
    if (exist) {
      (exist.props as any)[prop] = value;
      (this.sel as any).keyT = exist.t;
    } else {
      const key: PlaceKeyframe = { t: year, ease: "inOut", props: {} as any };
      if (!keys.length) {
        const pose = this.host.samplePlace(p, year);
        if (pose) for (const [k] of PROPS) if (typeof (pose as any)[k] === "number") (key.props as any)[k] = (pose as any)[k];
      }
      (key.props as any)[prop] = value;
      keys.push(key);
      (this.sel as any).keyT = year;
    }
    this.suppressClick = true;
    void this.commitKeys(p, keys);
  }

  private startResize(ev: PointerEvent) {
    ev.preventDefault();
    ev.stopPropagation();
    const h0 = this.root.getBoundingClientRect().height;
    const y0 = ev.clientY;
    let dirty = false;
    const move = (e: PointerEvent) => {
      if (Math.abs(e.clientY - y0) >= 1) dirty = true;
      this.height = clamp(h0 + (y0 - e.clientY), MIN_SHOW_H, this.maxHeight());
      this.root.style.height = this.height + "px";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (dirty) this.host.saveShowHeight(this.height);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // ---------- 输入 ----------

  private onInput(ev: Event) {
    const t = ev.target as HTMLInputElement;
    if (t.matches("[data-search]")) {
      this.query = t.value;
      this.renderRail();
      const next = this.root.querySelector("[data-search]") as HTMLInputElement | null;
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      return;
    }
    if (t.matches("[data-slider]")) {
      const v = this.root.querySelector("[data-slval]");
      if (v) v.textContent = Number(t.value).toFixed(2);
      const vv = this.root.querySelector("[data-val]");
      if (vv) vv.textContent = Number(t.value).toFixed(2);
    }
  }

  private onChange(ev: Event) {
    const t = ev.target as HTMLInputElement;
    // 幕的字段（16 号批 4b）：改完直接写回 `节奏.幕`
    if (this.sel?.kind === "act") {
      const idx = this.sel.idx;
      if (t.matches("[data-act-name]")) {
        void this.patchAct(idx, { 名称: t.value.trim() });
        return;
      }
      if (t.matches("[data-act-from]") || t.matches("[data-act-to]")) {
        const isFrom = t.matches("[data-act-from]");
        const y = parseYearText(t.value);
        // 认不出来就还原，别把起止改成一个莫名其妙的数
        if (y === undefined || y === null) {
          this.renderRail();
          return;
        }
        void this.patchAct(idx, isFrom ? { 起: y } : { 止: y });
        return;
      }
      if (t.matches("[data-act-tone]")) {
        void this.patchAct(idx, { 色调: t.value });
        return;
      }
      if (t.matches("[data-act-enter]")) {
        void this.patchAct(idx, { 入场: t.value || undefined });
        return;
      }
      if (t.matches("[data-act-focus]")) {
        void this.patchAct(idx, { 聚焦: t.value.trim() || undefined });
        return;
      }
    }
    // 节奏的字段（16 号批 4c）
    if (this.sel?.kind === "tempo") {
      if (t.matches("[data-tempo-rate]")) {
        const v = Number(t.value);
        if (isFinite(v) && v > 0) void this.patchTempo({ 基础速度: v });
        else this.renderRail();
        return;
      }
      if (t.matches("[data-seg-from]") || t.matches("[data-seg-to]") || t.matches("[data-seg-rate]")) {
        const row = t.closest("[data-seg]") as HTMLElement | null;
        const i = Number(row?.dataset.seg ?? -1);
        const segs = (this.data?.tempo?.segments ?? []).map((s) => ({ ...s }));
        if (i < 0 || !segs[i]) return;
        const n = t.matches("[data-seg-rate]") ? Number(t.value) : parseYearText(t.value);
        if (typeof n !== "number" || !isFinite(n)) {
          this.renderRail();
          return;
        }
        if (t.matches("[data-seg-from]")) segs[i].from = n;
        else if (t.matches("[data-seg-to]")) segs[i].to = n;
        else segs[i].rate = n;
        void this.patchTempo({ 分段: segs.map((s) => ({ 起: s.from, 止: s.to, 速度: s.rate })) });
        return;
      }
      if (t.matches("[data-hold-year]") || t.matches("[data-hold-sec]")) {
        const row = t.closest("[data-hold]") as HTMLElement | null;
        const i = Number(row?.dataset.hold ?? -1);
        const holds = (this.data?.tempo?.holds ?? []).map((h) => ({ ...h }));
        if (i < 0 || !holds[i]) return;
        if (t.matches("[data-hold-year]")) {
          const n = parseYearText(t.value);
          if (typeof n !== "number") {
            this.renderRail();
            return;
          }
          holds[i].year = n;
        } else {
          const s = Number(t.value);
          if (!isFinite(s) || s < 0) {
            this.renderRail();
            return;
          }
          holds[i].seconds = s;
        }
        void this.patchTempo({ 停顿: holds.map((h) => ({ 年: h.year, 秒: h.seconds })) });
        return;
      }
    }
    if (t.matches("[data-field]")) {
      const placeId = t.dataset.place;
      const routePath = t.dataset.route;
      const p = placeId ? this.data?.places.find((x) => x.id === placeId) ?? null : null;
      const r = routePath ? this.data?.routes.find((x) => x.path === routePath) ?? null : null;
      void this.setIntervalFromFields(p, r);
      return;
    }
    if (t.matches("[data-slider]") && this.sel?.kind === "place") {
      const p = this.selectedPlace();
      const y = this.host.getYear();
      if (!p || y == null) return;
      const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
      const value = Number(t.value);
      const t0 = monthSnap(y);
      const keys = (p.keys ?? []).slice();
      let key = keys.find((k) => Math.abs(k.t - t0) < 1e-6);
      if (!key) {
        key = { t: t0, ease: "inOut", props: {} as any };
        if (!keys.length) {
          const pose = this.host.samplePlace(p, t0);
          if (pose) for (const [k] of PROPS) if (typeof (pose as any)[k] === "number") (key.props as any)[k] = (pose as any)[k];
        }
        keys.push(key);
      }
      (key.props as any)[prop] = value;
      (this.sel as any).keyT = key.t;
      void this.commitKeys(p, keys);
    }
  }

  // ---------- 拖放素材 ----------

  private onDragStart(ev: DragEvent) {
    const el = (ev.target as HTMLElement).closest("[data-mat]") as HTMLElement | null;
    if (!el) return;
    const val = el.dataset.mat || "";
    const [k, id] = val.split(":");
    const name = el.querySelector(".nm")?.textContent || id;
    this.dragMat = { kind: k === "r" ? "route" : "place", id, name };
    try {
      ev.dataTransfer?.setData("text/plain", val);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copy";
    } catch (e) {}
  }

  private onDragOver(ev: DragEvent) {
    const score = (ev.target as HTMLElement).closest(".fy-show-score");
    if (!score) return;
    const types = ev.dataTransfer?.types;
    if (!types || (!types.includes("text/plain") && !types.includes("Text"))) return;
    ev.preventDefault();
    try { if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy"; } catch (e) {}
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (!rl) return;
    const rect = rl.getBoundingClientRect();
    const win = this.viewWin();
    const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    const y = this.snapYear(win.start + u * (win.end - win.start), "");
    this.showGuide(y, `${this.dragMat?.name || "素材"} · ${fmtYear(y)}`);
  }

  private onDrop(ev: DragEvent) {
    ev.preventDefault();
    const score = (ev.target as HTMLElement).closest(".fy-show-score");
    if (!score) return;
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (!rl) return;
    const raw = (() => { try { return ev.dataTransfer?.getData("text/plain") || ""; } catch (e) { return ""; } })();
    this.hideDrag();
    const rect = rl.getBoundingClientRect();
    const win = this.viewWin();
    const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    const y = this.snapYear(win.start + u * (win.end - win.start), "");
    let row: TrackRow | null = null;
    if (raw.startsWith("p:")) {
      const p = this.data?.places.find((x) => x.id === raw.slice(2));
      if (p) row = this.rows().find((r) => r.place?.id === p.id) ?? null;
    } else if (raw.startsWith("r:")) {
      const r = this.data?.routes.find((x) => x.path === raw.slice(2));
      if (r) row = this.rows().find((x) => x.route?.path === r.path) ?? null;
    } else if (raw) {
      const hit = this.host.resolveMaterial(raw);
      if (hit?.kind === "place") row = this.rows().find((r) => r.place?.id === hit.place.id) ?? null;
      else if (hit?.kind === "route") row = this.rows().find((r) => r.route?.path === hit.route.path) ?? null;
    }
    if (!row) { new Notice("把标点或路线拖到谱面上"); return; }
    const dur = row.start != null ? Math.max(0.5, (row.end ?? row.start + 1) - row.start) : 1.5;
    const all = this.data!.allRange;
    const s = clamp(monthSnap(y), all.min, all.max - dur);
    const e = Math.min(all.max, s + dur);
    if (row.place) this.pickPlace(row.place);
    else if (row.route) this.pickRoute(row.route);
    void this.commitInterval(row, s, e);
    new Notice(`入点 → ${fmtYear(s)}（${row.name}）`);
  }

  private hideDrag() {
    this.dragMat = null;
    this.hideGuide();
  }

  private showGuide(y: number, label: string) {
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const guide = this.root.querySelector("[data-guide]") as HTMLElement | null;
    if (!score || !guide) return;
    const w = this.viewWin();
    const pct = clamp(((y - w.start) / Math.max(1e-6, w.end - w.start)) * 100, 0, 100);
    guide.style.display = "block";
    guide.style.left = `calc(var(--trkw) + (100% - var(--trkw)) * ${(pct / 100).toFixed(6)})`;
    guide.innerHTML = `<span>${esc(label)}</span>`;
  }
  private hideGuide() {
    const guide = this.root.querySelector("[data-guide]") as HTMLElement | null;
    if (guide) { guide.style.display = "none"; guide.innerHTML = ""; }
  }

  private snapYear(raw: number, ignoreKey: string): number {
    if (!this.data) return monthSnap(raw);
    const w = this.viewWin();
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    const px = rl ? rl.getBoundingClientRect().width : 800;
    const tol = 6 / Math.max(1e-6, px / Math.max(1e-6, w.end - w.start));
    const cands: number[] = [];
    for (const a of this.data.tempo?.acts ?? []) cands.push(a.from, a.to);
    for (const e of this.data.events) cands.push(e.year, e.end ?? e.year);
    for (const r of this.rows()) {
      if (r.key === ignoreKey || r.start == null) continue;
      cands.push(r.start, r.end ?? r.start);
    }
    let best: number | null = null;
    let bd = tol;
    for (const c of cands) {
      const d = Math.abs(c - raw);
      if (d < bd) { bd = d; best = c; }
    }
    return best != null ? best : monthSnap(raw);
  }

  // ---------- 同步 ----------

  private sync() {
    if (!this.open || !this.data) return;
    const d = this.data;
    const w = this.viewWin();
    const y = this.host.getYear();
    const pct = y == null ? 0 : clamp(((y - w.start) / Math.max(1e-6, w.end - w.start)) * 100, 0, 100);
    const line = this.root.querySelector("[data-playhead]") as HTMLElement | null;
    if (line) line.style.left = `calc(var(--trkw) + (100% - var(--trkw)) * ${(pct / 100).toFixed(6)})`;
    const chip = this.root.querySelector("[data-chip]") as HTMLElement | null;
    if (chip) {
      chip.textContent = y == null ? "—" : fmtYear(y);
      // 两端夹紧：0%/100% 时章体一半会被 .rl 的 overflow 裁掉，按实测宽度收进来
      const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
      const rlW = rl ? rl.clientWidth : 0;
      if (rlW > 0) {
        this.laneW = rlW;
        const half = Math.min(chip.offsetWidth / 2 + 2, rlW / 2);
        chip.style.left = clamp((pct / 100) * rlW, half, rlW - half) + "px";
      } else chip.style.left = pct + "%";
    }
    const tm = this.tm();
    const sw = this.sceneWin();
    const play = y == null ? 0 : tm.playAt(y) - tm.playAt(sw.start);
    const clock = this.root.querySelector("[data-clock]") as HTMLElement | null;
    if (clock) clock.textContent = fmtClock(play);
    // 年份现在是可编辑框：用户正在里面打字时别去覆盖他
    const yearInput = this.root.querySelector("[data-year-input]") as HTMLInputElement | null;
    if (yearInput && document.activeElement !== yearInput) {
      yearInput.value = y == null ? "" : fmtYear(y);
    }
    const rateEl = this.root.querySelector("[data-rate]") as HTMLElement | null;
    if (rateEl) rateEl.textContent = y == null ? "—" : rateAt(d, y).toFixed(2);
    const tn = this.root.querySelector("[data-temponow]") as HTMLElement | null;
    if (tn) tn.textContent = y == null ? "—" : rateAt(d, y).toFixed(2);
    const playing = this.host.isPlaying();
    const playBtn = this.root.querySelector(".fy-show-transport .play") as HTMLElement | null;
    if (playBtn) playBtn.textContent = playGlyph(playing);
    const camBtn = this.root.querySelector("[data-camfollow]") as HTMLElement | null;
    if (camBtn) camBtn.classList.toggle("on", this.host.getCamFollow());
    const loop = this.host.getLoop();
    const loopBtn = this.root.querySelector("[data-loop]") as HTMLElement | null;
    if (loopBtn) loopBtn.classList.toggle("on", loop);
    const loopWord = this.root.querySelector("[data-loopword]") as HTMLElement | null;
    if (loopWord) loopWord.textContent = loop ? "循环" : "一次";
    const speed = this.root.querySelector("[data-speed]") as HTMLElement | null;
    if (speed) speed.textContent = this.host.getSpeed() + "×";
    const undo = this.root.querySelector("[data-undo]") as HTMLButtonElement | null;
    if (undo) undo.disabled = !this.host.canUndo();
    const redo = this.root.querySelector("[data-redo]") as HTMLButtonElement | null;
    if (redo) redo.disabled = !this.host.canRedo();
    const act = this.actAt(y);
    const an = this.root.querySelector("[data-actnow]") as HTMLElement | null;
    if (an) an.textContent = act?.name ?? "—";
    this.root.querySelectorAll<HTMLElement>("[data-act]").forEach((el) => {
      const a = d.tempo?.acts?.[Number(el.dataset.act)];
      el.classList.toggle("on", !!a && y != null && y >= a.from && y < a.to);
    });
    this.root.querySelectorAll<HTMLElement>("[data-ev]").forEach((el) => {
      const e = d.events.find((x) => x.id === el.dataset.ev);
      el.classList.toggle("on", !!e && y != null && Math.abs(y - e.year) < 0.25);
    });
    const rowMap = new Map(this.rows().map((r) => [r.key, r]));
    this.root.querySelectorAll<HTMLElement>(".bar").forEach((bar) => {
      const row = rowMap.get(bar.dataset.bar || "");
      if (!row || row.start == null) return;
      bar.classList.toggle("live", y != null && y >= row.start && (row.end == null || y <= row.end));
    });
    const tempDot = this.root.querySelector("[data-temponow-dot]") as HTMLElement | null;
    if (tempDot && y != null) {
      // 速率 y 位置在渲染时已算；同步时只挪 x，速率段变化由下一次渲染接
      tempDot.style.left = pct + "%";
    }
    // 检视器里的实时值 / 播放头线
    if (this.sel?.kind === "place") {
      const p = this.selectedPlace();
      if (p) {
        const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
        const v = y == null ? null : this.keyValue(p, prop, y);
        const val = this.root.querySelector("[data-val]") as HTMLElement | null;
        if (val) val.textContent = v == null ? "—" : v.toFixed(2);
        const sv = this.root.querySelector("[data-slval]") as HTMLElement | null;
        if (sv) sv.textContent = v == null ? "—" : v.toFixed(2);
        const slider = this.root.querySelector("[data-slider]") as HTMLInputElement | null;
        if (slider && document.activeElement !== slider && v != null) {
          slider.value = String(clamp(v, Number(slider.min), Number(slider.max)));
        }
        const gp = this.root.querySelector(".curve .gplay") as SVGLineElement | null;
        if (gp) {
          if (y != null && y >= sw.start && y <= sw.end) {
            gp.style.display = "";
            const x = 9 + ((y - sw.start) / Math.max(1e-9, sw.end - sw.start)) * (230 - 18);
            gp.setAttribute("x1", x.toFixed(2));
            gp.setAttribute("x2", x.toFixed(2));
          } else gp.style.display = "none";
        }
      }
    }
    // 镜头当前点
    const camRow = this.root.querySelector('.trk.cam .sub') as HTMLElement | null;
    if (camRow && y != null) {
      const hit = cameraAt(d.camera, y);
      if (hit) camRow.textContent = `CAMERA · ${d.camera.length} 帧 · ${hit.zoom.toFixed(2)}×`;
    }
  }

  private applyPlayhead() {
    this.sync();
    this.scrollSelectedRow();
  }


}


class NewShowModal extends Modal {
  private name = "";
  private folder: string;
  private from: string;
  private to: string;
  private busy = false;

  constructor(
    app: App,
    private opts: {
      defaultFolder: string;
      defaultStart: number;
      defaultEnd: number;
      onSubmit: (v: { name: string; folder: string; start: number; end: number }) => Promise<boolean>;
    }
  ) {
    super(app);
    this.folder = opts.defaultFolder;
    this.from = formatYearShort(opts.defaultStart);
    this.to = formatYearShort(opts.defaultEnd);
  }

  onOpen() {
    const c = this.contentEl;
    c.empty();
    c.addClass("fy-show-new");
    this.titleEl.setText("新建演出");
    const row = (label: string, value: string, ph: string, on: (v: string) => void): HTMLInputElement => {
      const r = c.createDiv({ cls: "f" });
      r.createEl("label", { text: label });
      const input = r.createEl("input", { type: "text" });
      input.value = value;
      input.placeholder = ph;
      input.addEventListener("input", () => on(input.value));
      return input;
    };
    const nameIn = row("名称", "", "例：赤壁 · 火攻", (v) => { this.name = v; });
    setTimeout(() => nameIn.focus(), 0);
    row("素材文件夹", this.folder, "留空 = 根目录（这场能用的标点/路线所在目录）", (v) => { this.folder = v; });
    const years = c.createDiv({ cls: "f years" });
    years.createEl("label", { text: "年段" });
    const fromIn = years.createEl("input", { type: "text" });
    fromIn.value = this.from;
    years.createEl("span", { text: "→" });
    const toIn = years.createEl("input", { type: "text" });
    toIn.value = this.to;
    c.createDiv({ cls: "hint", text: "存在: 年段写进场景笔记，作为这场演出的入点/出点。幕 / 节奏 / 镜头之后在场景笔记 frontmatter 里补。" });
    const bar = c.createDiv({ cls: "bar" });
    const cancel = bar.createEl("button", { text: "取消" });
    cancel.onclick = () => this.close();
    const ok = bar.createEl("button", { cls: "pri", text: "创建并切换" });
    ok.onclick = async () => {
      if (this.busy) return;
      const name = this.name.trim();
      if (!name) { new Notice("给这场演出写个名字"); return; }
      const a = parseYearToken(fromIn.value);
      const b = parseYearToken(toIn.value);
      if (a == null || b == null || b <= a) { new Notice("年段写清楚，例：205 → 209-07"); return; }
      this.busy = true;
      ok.disabled = true;
      const done = await this.opts.onSubmit({ name, folder: this.folder.trim(), start: a, end: b });
      if (done) this.close();
      else { this.busy = false; ok.disabled = false; }
    };
    c.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); ok.click(); }
    });
  }

  onClose() { this.contentEl.empty(); }
}

