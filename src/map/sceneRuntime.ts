import type { Player } from "../anim/player";
import { exitPoseLive, poseLive } from "../anim/enter";
import type { EnterFx } from "../anim/enter";
import { easeOf } from "../core/anim/ease";
import type { Act, CameraClip } from "../core/scene/types";
import { effectiveRangeAt } from "../show/effectiveRange";
import { countryNe } from "./countryNames";
import { formatYear } from "../core/geo/year";
import type { Place } from "../index/placeIndex";
import { trace } from "../util/diagTrace";
import type { LayerPanel } from "../ui/layerPanel";
import type FangyuPlugin from "../main";
import { playGlyph, type YearField } from "../ui/transport";

const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

/** 场景运行时：播放头（年份/播放/步进）与「幕」的切换、镜头采样。
 *  时间域构建（TimeMap/Player + DOM）仍留在视图；这里只操作已建好的运行时状态。 */
export interface SceneRuntimeHost {
  plugin: FangyuPlugin;
  year: number | null;
  timeMin: number;
  timeMax: number;
  player: Player | null;
  routePlay: { path: string; progress: number } | null;
  activeRoute: string | null;
  routeInOut: boolean;
  cameraFollow: boolean;
  /** 当前播放头命中的运镜片段（已按轨序选优先级） */
  activeCamera(y: number): CameraClip | null;
  minZoom: number;
  maxZoom: number;
  center: { lng: number; lat: number };
  zoom: number;
  timeRange: HTMLInputElement | null;
  /** 可编辑的年份框（16 号批 3：时间条与演出台共用同一个组件） */
  yearField: YearField | null;
  timeAlive: HTMLElement | null;
  /** 区间筛选中的年份文字；有值时年份框显示它，不按单年同步 */
  timeRangeLabel?: string | null;
  playBtn: HTMLButtonElement | null;
  speedBtn: HTMLButtonElement | null;
  tracks: { syncPlayhead(): void } | null;
  activeAct: Act | null;
  actEnter: { at: number; fx: EnterFx; layers: Set<string> } | null;
  actExit: { at: number; layers: Set<string> } | null;
  /** 演出当前要求上场的层（纯屏幕态）。null = 演出没说话，层显隐仍归图层面板 */
  showLayers: Set<string> | null;
  actFxRaf: number;
  stillExport: boolean;
  panel: LayerPanel;
  visiblePlaces(): Place[];
  opacityAt(p: Place, y: number | null): number;
  stopPlay(): void;
  stopLegacyPlay(): void;
  animateTo(center: { lng: number; lat: number }, zoom: number, ms: number): void;
  invalidate(): void;
  isViewActive(): boolean;
  updateStatus(force?: boolean): void;
  /** 游标积木演算：年份一变就跟一次（纯视觉，本体仍是原生滑杆） */
  syncCursorBlocks(): void;
  /** 幕字幕条：年份一变就亮一下，静置后自己收（ms=0 = 立即收起） */
  pokeActBar(ms?: number): void;
}

export class SceneRuntime {
  private storyKey = "";
  private scheduleSig = "";
  private textSig = "";

  constructor(private host: SceneRuntimeHost) {}

  yearText(y: number) {
    const s = formatYear(y);
    return /^\d+$/.test(s) ? `${s} 年` : s;
  }

  syncTimeBar() {
    const timeAlive = this.host.timeAlive;
    if (!timeAlive) return;
    const places = this.host.visiblePlaces();
    const y = this.host.year;
    const rangeLabel = this.host.timeRangeLabel ?? null;
    if (rangeLabel && this.host.yearField) {
      this.host.yearField.el.value = rangeLabel;
      this.host.yearField.el.disabled = true;
    } else {
      this.host.yearField?.sync();
    }
    if (this.host.timeRange) {
      // 全部年代没有年份值：把滑杆停在右端，别让它停在上一年的位置。
      if (y != null) this.host.timeRange.value = String(y);
      else if (this.host.timeRange.value !== this.host.timeRange.max) this.host.timeRange.value = this.host.timeRange.max;
    }
    // 播放键字形两边共用一份，别再各写各的
    this.host.playBtn?.setText(playGlyph(!!this.host.player?.playing));
    this.host.playBtn?.toggleClass("is-on", !!this.host.player?.playing);
    this.host.speedBtn?.setText(`${this.host.player?.speed ?? 1}×`);
    if (y == null) {
      timeAlive.setText(`${places.length} 个`);
      return;
    }
    let alive = 0;
    for (const p of places) if (this.host.opacityAt(p, y) > 0.5) alive++;
    timeAlive.setText(`当时 ${alive} / ${places.length}`);
  }

  togglePlay() {
    if (!this.host.player) return;
    // 无日期的旧路线是另一套时钟；有日期的路线已经并入统一播放头，不动它
    if (this.host.routePlay) this.host.stopLegacyPlay();
    if (this.host.year == null) this.setYear(this.host.timeMin);

    // 有场景主控时，全局播放默认演这一场：入点=场景起点，出点=场景终点。
    // 只有播放头已经在场景之后才解除，方便查看别的年代。
    const scene = this.host.plugin.index.sceneRange;
    if (scene && !this.host.activeRoute && !this.host.routeInOut) {
      const y = this.host.year ?? this.host.timeMin;
      if (y <= scene.end + 1e-9) {
        this.host.player.inPoint = scene.start;
        this.host.player.outPoint = scene.end;
        if (y < scene.start) this.setYear(scene.start);
      } else {
        this.host.player.inPoint = null;
        this.host.player.outPoint = null;
      }
    }

    this.host.player.toggle();
    this.syncTimeBar();
  }

  stepYear(d: number) {
    if (!this.host.player) return;
    this.host.player.pause();
    const base = this.host.year ?? this.host.timeMin;
    const v = Math.round((base + d) * 100) / 100;
    this.setYear(Math.min(this.host.timeMax, Math.max(this.host.timeMin, v)));
  }

  cycleSpeed() {
    if (!this.host.player) return;
    const i = SPEEDS.indexOf(this.host.player.speed);
    this.host.player.setSpeed(SPEEDS[(i + 1) % SPEEDS.length] ?? 1);
    this.syncTimeBar();
  }

  /** 设定时间轴年份（null = 全部年代） */
  setYear(y: number | null) {
    // 用户把播放头拖出路线区间 → 路线播放结束，归还入/出点
    if (y != null && this.host.routeInOut && this.host.player) {
      const lo = this.host.player.inPoint ?? -Infinity;
      const hi = this.host.player.outPoint ?? Infinity;
      if (y < lo - 1e-9 || y > hi + 1e-9) {
        this.host.player.pause();
        this.host.stopPlay();
      }
    }
    if (y == null) this.host.stopPlay();
    this.host.year = y;
    this.host.pokeActBar(y == null ? 0 : 1600);
    this.host.tracks?.syncPlayhead();
    if (y != null && this.host.player) this.host.player.seek(y, true);
    if (y != null) this.applyCamera(y);
    if (this.host.timeRange && y != null) this.host.timeRange.value = String(y);
    // 游标积木：年份一变就跟一次。这是所有路径（拖动 / 播放 / 切场）的共同出口，
    // 放在写 value 之后、syncTimeBar 之前，保证演算读到的滑杆值是新的。
    this.host.syncCursorBlocks();
    // 分镜：镜头关键帧之后再切幕——幕的取景是“这一幕的机位”，覆盖运镜采样
    this.syncAct(y);
    this.syncTimeBar();
    this.host.invalidate();
  }

  /** 按当前播放头命中的运镜片段插值中心与缩放；没有命中就不动。 */
  applyCamera(y: number) {
    const clip = this.host.activeCamera(y);
    if (!clip) return;
    const span = Math.max(1e-9, clip.to - clip.from);
    const u = Math.min(1, Math.max(0, (y - clip.from) / span));
    const e = easeOf(clip.ease)(u);
    this.host.center = {
      lng: clip.start.lng + (clip.end.lng - clip.start.lng) * e,
      lat: clip.start.lat + (clip.end.lat - clip.start.lat) * e,
    };
    this.host.zoom = Math.min(
      this.host.maxZoom,
      Math.max(this.host.minZoom, clip.start.zoom + (clip.end.zoom - clip.start.zoom) * e)
    );
  }

  // ---------- 分镜引擎（2026-10-25 批次②）：播放/拖动进幕区间 = 自动切幕 ----------

  /** 演出记录过期即清（播放/拖动驱动的帧也要走这里，不能只靠自驱 rAF） */
  tickActFx() {
    const nowMs = performance.now();
    if (this.host.actEnter && !poseLive(this.host.actEnter, nowMs)) this.host.actEnter = null;
    if (this.host.actExit && !exitPoseLive(this.host.actExit, nowMs)) this.host.actExit = null;
  }

  /** 演出驱动（③/④）：入场/出场窗口内每帧重绘，结束自停。
   *  失活即停——后台 leaf 的 rAF 不许同步重绘（2026-10-25 卡死根因）；
   *  恢复激活后的下一次 invalidate 会重估姿势，不用补帧 */
  driveActFx() {
    if (this.host.actFxRaf) return;
    const step = () => {
      this.host.actFxRaf = 0;
      if (!this.host.isViewActive()) return;
      const now = performance.now();
      if (this.host.actEnter && !poseLive(this.host.actEnter, now)) this.host.actEnter = null;
      if (this.host.actExit && !exitPoseLive(this.host.actExit, now)) this.host.actExit = null;
      const live = poseLive(this.host.actEnter, now) || exitPoseLive(this.host.actExit, now);
      this.host.invalidate();
      if (live) this.host.actFxRaf = requestAnimationFrame(step);
    };
    this.host.actFxRaf = requestAnimationFrame(step);
  }

  /** 播放头进入文字素材 = 套用它的调度覆盖；没有覆盖就跟随故事默认。
   *  调度只在「合并结果」变化时落地，拖时间不会反复切层/拽镜头。 */
  private syncAct(y: number | null) {
    const idx = this.host.plugin.index;
    if (idx.storyPath !== this.storyKey) {
      this.storyKey = idx.storyPath;
      this.scheduleSig = "";
      this.textSig = "";
      this.host.activeAct = null;
      // 换场 / 熄灭：上一场的上场层覆盖与聚焦覆盖立刻作废，
      // 画面交还图层面板与用户自己的静态聚焦
      this.host.showLayers = null;
      this.host.plugin.setActFocus(null);
    }
    if (!idx.storyPath || y == null) {
      // 演出停止（全部年代）：聚焦覆盖收回，回到演前的静态聚焦
      this.host.plugin.setActFocus(null);
      this.scheduleSig = "";
      return;
    }
    const texts = idx.storyTexts ?? [];
    const ranges = this.host.plugin.showClipRangesOf(this.host.plugin.settings.activeScene);
    const spanOf = (t: { id: string; from: number; to: number }) => {
      const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, ranges);
      return { from: eff.start ?? t.from, to: eff.end ?? t.to };
    };
    const active = texts.filter((t) => {
      const span = spanOf(t);
      return y >= span.from && y < span.to;
    });
    let layers = idx.storySchedule?.layers;
    let focus = idx.storySchedule?.focus;
    let view = idx.storySchedule?.view;
    for (const t of active) {
      if (t.layers?.length) layers = t.layers;
      if (t.focus) focus = t.focus;
      if (t.view) view = t.view;
    }
    const text = active[active.length - 1] ?? null;
    const textSpan = text ? spanOf(text) : null;
    // 状态栏的字幕读数跟着当前文字走（与调度是否变化无关）
    const textSig = `${idx.storyPath}|${text?.id ?? ""}`;
    if (textSig !== this.textSig) {
      this.textSig = textSig;
      this.host.activeAct = text && textSpan
        ? {
            name: text.text,
            from: textSpan.from,
            to: textSpan.to,
            tone: text.tone,
            layers: text.layers,
            focusText: text.focus,
            view: text.view,
            enter: text.enter,
          }
        : null;
    }
    if (!layers?.length && !focus && !view) {
      // 这一幕没有导演指令 = 不接管：聚焦覆盖收回，仍是用户自己的静态聚焦
      this.host.plugin.setActFocus(null);
      this.scheduleSig = "";
      return;
    }
    const sig = JSON.stringify({ layers: layers ?? null, focus: focus ?? null, view: view ?? null });
    if (sig === this.scheduleSig) return;
    this.scheduleSig = sig;
    this.applyAct({
      name: text?.text ?? "",
      from: textSpan?.from ?? this.host.timeMin,
      to: textSpan?.to ?? this.host.timeMax,
      layers,
      focusText: focus,
      view,
      enter: text?.enter,
    });
  }

  /** 幕的层字段 → 层 id（层名优先、id 兜底，运行时映射）。
   *  全没匹配返回 null = 不接管显隐——手滑写错层名会把地图清空，那不如不动 */
  private resolveActLayers(act: Act): string[] | null {
    if (!act.layers?.length) return null;
    const s = this.host.plugin.settings;
    const ids: string[] = [];
    for (const x of act.layers) {
      const hit = s.layers.find((l) => l.name === x || l.id === x);
      if (hit) ids.push(hit.id);
      // 只匹配到一半时宁可不接管：否则没对上层的标点会被整片藏掉。
      // 谱面自己的 keys 仍然会限制画面，不会因此把全库点放出来。
      else return null;
    }
    return ids.length ? ids : null;
  }

  /** 聚焦意图原文 → {country: NE名, admin1}。`中国/湖北省` / `法国` / `法国/巴黎`；空 = 不聚焦 */
  private resolveActFocus(text: string): { country: string; admin1: string } {
    const t = text.trim();
    if (!t) return { country: "", admin1: "" };
    const [c, a] = t.split(/[\/／]/).map((x) => x.trim());
    if (!c) return { country: "", admin1: "" };
    return { country: c === "中国" ? "中国" : countryNe(c), admin1: a ?? "" };
  }

  /** 切幕：层显隐切换（新出现的层记进入场）→ 聚焦 → 镜头缓动到幕取景。
   *  用户 2026-10-25 拍板：拖动滑杆跨幕也切幕、也拽镜头——幕边界即导演接管。 */
  private applyAct(act: Act) {
    const ids = this.resolveActLayers(act);
    if (ids) {
      // 上场层是「临时覆盖」，不改写 settings.layers[].hidden：图层面板的状态原封不动，
      // 熄灭演出就回到用户自己管的那套。点亮期间面板那些控件置灰（见 layerPanel）。
      const before = this.host.showLayers ?? new Set<string>();
      this.host.showLayers = new Set(ids);
      const entered = ids.filter((id) => !before.has(id));
      // 演出只上屏幕：导出（图版）与降级模式下层显隐瞬时切换，可复现优先
      const liveFx = !this.host.stillExport && !this.host.player?.degraded;
      if (entered.length && liveFx) {
        this.host.actEnter = { at: performance.now(), fx: act.enter ?? "fade", layers: new Set(entered) };
      }
      // ④ 退场：这轮被收掉的层——覆盖已落，但出场窗口内 visiblePlaces 豁免，
      // 让它们在画上淡出下沉，窗口过了才真的不画
      const exited = [...before].filter((id) => !ids.includes(id));
      if (exited.length && liveFx) {
        this.host.actExit = { at: performance.now(), layers: new Set(exited) };
      }
      if (liveFx && (entered.length || exited.length)) this.driveActFx();
    } else {
      // 调度里没写层、或层名全没匹配上：不接管显隐，别把地图清空
      this.host.showLayers = null;
    }
    if (act.focusText !== undefined) this.host.plugin.setActFocus(this.resolveActFocus(act.focusText));
    trace("applyAct", `${act.name} enter=${act.enter ?? "-"} layers=${ids ? ids.length : "-"}`);
    // 聚焦是运行期覆盖，不写 settings、不落盘；只走刷新链重取景，
    // **在它之后**再落镜头，幕的取景才是最终权威（2026-10-25 实测：顺序反了
    // 会被刷新链的取景覆盖，幕写的缩放根本落不了地）
    this.host.plugin.refreshViews();
    this.host.panel.renderLayers();
    this.host.updateStatus();
    if (act.view) this.host.animateTo({ lng: act.view.lng, lat: act.view.lat }, act.view.zoom, 420);
    this.host.invalidate();
  }
}
