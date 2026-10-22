import { ItemView, MarkdownRenderer, Menu, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { FangyuRoute, Place } from "../index/placeIndex";
import type { CameraKey } from "../scene/types";
import { clamp, easeInOut, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../geo/mercator";
import { deltaLng, lngBoxVisible, visibleWorldCopies, wrapLng } from "../geo/wrap";
import { gcj02ToWgs84 } from "../geo/gcj02";
import { AMAP_PROVIDER, TileLayer } from "./tileLayer";
import { NewPlaceData, NewPlaceModal } from "../ui/newPlaceModal";
import { LEVEL_AVAILABLE, LEVEL_LABELS, OutlineLevels } from "../settings";
import { loadOutline, Outline } from "./outline";
import { drawSouthSeaInset } from "./inset";
import { WorldAdmin1, WorldOutline, loadWorldAdmin1, loadWorldOutline } from "./worldOutline";
import {
  Admin2Data,
  Admin3Province,
  fetchChinaAdmin2,
  fetchChinaAdmin3,
  readAdmin2Cache,
  readAdmin3Cache,
} from "./remoteOutline";
import { drawMarker } from "./marker";
import { desaturate, withAlpha } from "../util/color";
import { sampleCamera } from "./camera";
import { ViewFrame, drawGraticule as paintGraticule, drawProvinceLabels as paintLabels, drawScaleBar as paintScaleBar } from "./overlay";
import {
  GlobeCam,
  GlobeViewMode,
  clipPolylineToDisk,
  globeBoxVisible,
  globeGraticule,
  globeProject,
  globeRadius,
  globeUnproject,
  rotateCamera,
  shouldUseGlobe,
  traceGlobeRing,
} from "./globe";
import { ICON_VIEWBOX, iconForLayer, iconPath } from "./icons";
import { CoordRef } from "../edit/history";
import { DEFAULT_RATE, TimeMap } from "../anim/timeMap";
import { planFrames } from "../anim/frames";
import { canvasPngBytes, dataUrlPngBytes, hashBytes } from "../export/png";
import { PLATE_SERIF, plateFileName, plateLayout, safeFileName, stampNow } from "../export/plate";
import { Player } from "../anim/player";
import { EaseName } from "../anim/ease";
import {
  AnimProps,
  CompiledTrack,
  NEUTRAL,
  blend,
  compileTrack,
  presenceTrack,
  pulseTrack,
  sampleTrack,
} from "../anim/track";
import { formatSpan, formatYear } from "../geo/year";
import type FangyuPlugin from "../main";

export const VIEW_TYPE_FANGYU_MAP = "fangyu-map-view";

const PALETTE = ["#378ADD", "#BA7517", "#1D9E75", "#D4537E", "#7F77DD", "#D85A30", "#0F6E56", "#993C1D"];

/** 消失后留一抹灰影，而不是彻底消失——历史不该被擦掉 */
const GHOST_ALPHA = 0.16;
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];

interface ScreenPoint {
  x: number;
  y: number;
  /** 球模式下背面点 visible=false（平面模式恒 true）。调用方必须跳过不可见点。 */
  visible?: boolean;
}

/** 稳定错峰：同一个 id 每次拿到的偏移一致，导出才可复现 */
function hashId(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class FangyuMapView extends ItemView {
  plugin: FangyuPlugin;

  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private mapWrap!: HTMLElement;
  private sidebarEl!: HTMLElement;
  private layersEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private emptyEl!: HTMLElement;

  private tiles!: TileLayer;

  private center = { lng: 105, lat: 35 };
  private zoom = 4.4;
  private readonly minZoom = 2;
  private readonly maxZoom = 17;

  private hidden = new Set<string>();
  private layerColors = new Map<string, string>();
  private selected: Place | null = null;

  private w = 0;
  private h = 0;
  private dpr = 1;
  private raf = 0;
  private needsDraw = true;
  private ro?: ResizeObserver;
  /** 尺寸巡检：RO 在某些布局变化（收起侧栏）下不报事件，用它兜底 */
  private sizeWatch = 0;
  private baseBtn?: HTMLButtonElement;
  private levelBtns = new Map<keyof OutlineLevels, HTMLButtonElement>();
  /** 世界边界（洲 / 国 两层用），首次需要时才加载 */
  private world: WorldOutline | null = null;
  private worldLoading = false;
  /** 外国一级行政区（聚焦系统的第二级下拉用） */
  private worldAdmin1: WorldAdmin1 | null = null;
  private focusCountrySel?: HTMLSelectElement;
  private focusAdmin1Sel?: HTMLSelectElement;
  /** 市级边界（按需下载，首次约 4MB） */
  private admin2: Admin2Data | null = null;
  private admin2Loading = false;
  /** 县级边界（按需下载，按省分块便于视口裁剪） */
  private admin3: Admin3Province[] | null = null;
  private admin3Loading = false;
  /** 尺寸为 0 时排一次下一帧重试，避免布局未落定时丢掉这次 resize */
  private resizePending = false;

  private dragging = false;
  private moved = false;
  private lastPointer: ScreenPoint = { x: 0, y: 0 };

  private dragMode: "none" | "pan" | "place" = "none";
  private draggingPlace: Place | null = null;
  private dragCoord: { lat: number; lng: number } | null = null;
  private pinned = false;

  private undoBtn?: HTMLButtonElement;
  private redoBtn?: HTMLButtonElement;
  private timeBar?: HTMLElement;
  private timeRange?: HTMLInputElement;
  private timeLabel?: HTMLElement;
  private timeAlive?: HTMLElement;
  /** null = 不限年代 */
  private basemap: "outline" | "online" = "outline";
  private routesEl?: HTMLElement;
  private routeHead?: HTMLElement;
  /** 导出图版时为 true：跳过画布上的出处文字（图版自己画） */
  private renderingPlate = false;
  /** 静态图版：只画当年存世的点，不留鬼影 */
  private stillExport = false;
  /** 逐帧导出时为 true：路线流动相位固定，保证两次导出帧一致 */
  private exportingFrames = false;
  private outline: Outline | null = null;
  private currentWorld = "";
  /** 已加载的底图标识（世界 id + 图片路径）；变了才重新读图 */
  private loadedWorldKey = "";
  private worldImage: ImageBitmap | null = null;
  private year: number | null = null;
  private timeMin = 1400;
  private timeMax = 2026;

  // ---- 动画系统（一期）：统一播放头 ----
  private player: Player | null = null;
  private timeMap: TimeMap | null = null;
  /** place.id → 存在轨道（缓存，索引重建时清空） */
  private trackCache = new Map<string, CompiledTrack>();
  /** place.id → 强调轨道（pulse / flash），与存在轨道混合 */
  private emphasisCache = new Map<string, CompiledTrack>();
  private propsA: AnimProps = { ...NEUTRAL };
  private propsB: AnimProps = { ...NEUTRAL };
  private propsC: AnimProps = { ...NEUTRAL };
  private playBtn?: HTMLButtonElement;
  private speedBtn?: HTMLButtonElement;
  private lastPlaying = false;
  /** 镜头跟随：拖动时间轴/播放时，按 `镜头:` 采样中心与缩放 */
  private cameraFollow = true;
  private cameraBtn?: HTMLButtonElement;
  /** 当前正在播放的「有日期路线」；它借用统一播放头，不再单开 rAF */
  private activeRoute: string | null = null;
  /** inPoint/outPoint 是否由路线播放设置，停止时归还 */
  private routeInOut = false;

  private didFit = false;
  private fitRetries = 0;
  private anim = 0;
  private animGuard = 0;
  private lastTileInfo = { z: 0, drawn: 0, missing: 0 };
  private lastMarkerInfo = { mode: "idle", drawn: 0, clusters: 0, tier: 0, ungrouped: 0 };
  private bubbles: Array<{ x: number; y: number; r: number; key: string; places: Place[] }> = [];
  private lastFit: any = null;
  private interactions = 0;

  constructor(leaf: WorkspaceLeaf, plugin: FangyuPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType() {
    return VIEW_TYPE_FANGYU_MAP;
  }

  getDisplayText() {
    return "方舆地图";
  }

  getIcon() {
    return "map";
  }

  async onOpen() {
    const root = this.contentEl;
    root.empty();
    root.addClass("fangyu-view");

    this.buildToolbar(root);

    const body = root.createDiv({ cls: "fy-body" });
    this.mapWrap = body.createDiv({ cls: "fy-map-wrap" });
    this.canvas = this.mapWrap.createEl("canvas", { cls: "fy-canvas" });
    this.hudEl = this.mapWrap.createDiv({ cls: "fy-hud" });
    this.emptyEl = this.mapWrap.createDiv({ cls: "fy-empty" });
    this.buildTimeBar();

    this.sidebarEl = body.createDiv({ cls: "fy-sidebar" });
    const layerHead = this.sidebarEl.createDiv({ cls: "fy-section-head" });
    layerHead.createSpan({ text: "图层" });
    this.layersEl = this.sidebarEl.createDiv({ cls: "fy-layers" });
    this.routeHead = this.sidebarEl.createDiv({ cls: "fy-section-head is-hidden" });
    this.routeHead.createSpan({ text: "路线" });
    this.routesEl = this.sidebarEl.createDiv({ cls: "fy-routes" });
    this.previewEl = this.sidebarEl.createDiv({ cls: "fy-preview" });

    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      new Notice("方舆：无法创建 Canvas 上下文");
      return;
    }
    this.ctx = ctx;

    this.tiles = new TileLayer(this.app, AMAP_PROVIDER(this.plugin.settings.tileStyle), () =>
      this.invalidate()
    );

    this.center = { ...this.plugin.settings.center };
    this.zoom = this.plugin.settings.zoom;

    this.bindEvents();
    this.registerKeys();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.mapWrap);
    this.registerDomEvent(window, "resize", () => this.resize());
    // 不依赖 RO 的兜底：每 400ms 比对一次容器尺寸。
    // 收起侧栏时 RO 只报了一次（甚至一次不报），画布就一直卡在旧宽度，右侧留一条空白。
    this.sizeWatch = window.setInterval(() => this.ensureSize(), 400);
    this.basemap = this.plugin.settings.basemapMode || "outline";
    this.resize();
    this.refresh();
    // 从 ribbon 打开时插件可能刚启动、索引还是空的：主动建一次，
    // 否则侧栏图层空、地图空白，非得手动切一下底图才会重画
    if (this.plugin.index.places.length === 0) {
      void this.plugin.rebuildIndex();
    }
    if (this.basemap === "outline") void this.ensureOutline();
    if (this.currentWorld) {
      this.fitWorld();
      void this.loadWorldImage();
    }
  }

  /** 只在焦点位于地图视图时接管快捷键，编辑器里的 Ctrl+Z 不受影响 */
  private registerKeys() {
    this.scope.register(["Mod"], "z", () => {
      void this.plugin.undoEdit();
      return false;
    });
    this.scope.register(["Mod"], "y", () => {
      void this.plugin.redoEdit();
      return false;
    });
    this.scope.register(["Mod", "Shift"], "z", () => {
      void this.plugin.redoEdit();
      return false;
    });
    // 播放头快捷键：空格播放/暂停，左右步进 0.1 年（细到月），Shift 步进 1 年
    this.scope.register([], " ", () => {
      this.togglePlay();
      return false;
    });
    this.scope.register([], "ArrowLeft", () => {
      this.stepYear(-0.1);
      return false;
    });
    this.scope.register([], "ArrowRight", () => {
      this.stepYear(0.1);
      return false;
    });
    this.scope.register(["Shift"], "ArrowLeft", () => {
      this.stepYear(-1);
      return false;
    });
    this.scope.register(["Shift"], "ArrowRight", () => {
      this.stepYear(1);
      return false;
    });
  }

  private buildTimeBar() {
    const bar = this.mapWrap.createDiv({ cls: "fy-timebar" });
    this.timeBar = bar;

    const all = bar.createEl("button", { cls: "fy-btn fy-time-all", text: "全部" });
    all.title = "不限年代，显示全部地点";
    all.onclick = () => {
      all.blur();
      this.setYear(null);
    };

    const play = bar.createEl("button", { cls: "fy-btn fy-time-play", text: "▶" });
    this.playBtn = play;
    play.title = "播放 / 暂停（空格）";
    play.onclick = () => {
      play.blur();
      this.togglePlay();
    };

    const prev = bar.createEl("button", { cls: "fy-btn fy-time-step", text: "◀" });
    prev.title = "后退 0.1 年（按住 Shift 退 1 年）";
    prev.onclick = (ev: MouseEvent) => {
      prev.blur();
      this.stepYear(ev.shiftKey ? -1 : -0.1);
    };

    const next = bar.createEl("button", { cls: "fy-btn fy-time-step", text: "▶" });
    next.title = "前进 0.1 年（按住 Shift 进 1 年）";
    next.onclick = (ev: MouseEvent) => {
      next.blur();
      this.stepYear(ev.shiftKey ? 1 : 0.1);
    };

    this.timeRange = bar.createEl("input", { cls: "fy-range", type: "range" });
    this.timeRange.min = "1400";
    this.timeRange.max = "2026";
    this.timeRange.step = "0.1";
    this.timeRange.value = "2026";
    this.timeRange.oninput = () => {
      // 拖动时暂停：拖动本身就是精确检索，再跑动画只会打架
      this.player?.pause();
      this.setYear(Number(this.timeRange!.value));
    };

    this.timeLabel = bar.createDiv({ cls: "fy-year" });

    const sp = bar.createEl("button", { cls: "fy-btn fy-time-speed", text: "1×" });
    this.speedBtn = sp;
    sp.title = "播放倍速";
    sp.onclick = () => {
      sp.blur();
      this.cycleSpeed();
    };

    this.timeAlive = bar.createDiv({ cls: "fy-alive" });
  }

  private yearText(y: number) {
    const s = formatYear(y);
    return /^\d+$/.test(s) ? `${s} 年` : s;
  }

  private syncTimeBar() {
    if (!this.timeLabel || !this.timeAlive) return;
    const places = this.plugin.index.visible(this.hidden);
    const y = this.year;
    this.timeLabel.setText(y == null ? "全部年代" : this.yearText(y));
    if (this.timeRange && y != null) this.timeRange.value = String(y);
    this.playBtn?.setText(this.player?.playing ? "❚❚" : "▶");
    this.playBtn?.toggleClass("is-on", !!this.player?.playing);
    this.speedBtn?.setText(`${this.player?.speed ?? 1}×`);
    if (y == null) {
      this.timeAlive.setText(`${places.length} 个`);
      return;
    }
    let alive = 0;
    for (const p of places) if (this.opacityAt(p, y) > 0.5) alive++;
    this.timeAlive.setText(`当时 ${alive} / ${places.length}`);
  }

  // ---------- 播放头 ----------

  private togglePlay() {
    if (!this.player) return;
    // 无日期的旧路线是另一套时钟；有日期的路线已经并入统一播放头，不动它
    if (this.routePlay) this.stopLegacyPlay();
    if (this.year == null) this.setYear(this.timeMin);

    // 有场景主控时，全局播放默认演这一场：入点=场景起点，出点=场景终点。
    // 只有播放头已经在场景之后才解除，方便查看别的年代。
    const scene = this.plugin.index.sceneRange;
    if (scene && !this.activeRoute && !this.routeInOut) {
      const y = this.year ?? this.timeMin;
      if (y <= scene.end + 1e-9) {
        this.player.inPoint = scene.start;
        this.player.outPoint = scene.end;
        if (y < scene.start) this.setYear(scene.start);
      } else {
        this.player.inPoint = null;
        this.player.outPoint = null;
      }
    }

    this.player.toggle();
    this.syncTimeBar();
    this.renderRoutes();
  }

  private stepYear(d: number) {
    if (!this.player) return;
    this.player.pause();
    const base = this.year ?? this.timeMin;
    const v = Math.round((base + d) * 100) / 100;
    this.setYear(Math.min(this.timeMax, Math.max(this.timeMin, v)));
  }

  private cycleSpeed() {
    if (!this.player) return;
    const i = SPEEDS.indexOf(this.player.speed);
    this.player.setSpeed(SPEEDS[(i + 1) % SPEEDS.length] ?? 1);
    this.syncTimeBar();
  }

  /** 该地点在这一年的不透明度：走动画采样；没有年代数据或不限年代就是 1 */
  private opacityAt(p: Place, y: number | null): number {
    if (y == null) return 1;
    const tr = this.trackFor(p);
    if (!tr) return 1;
    return sampleTrack(tr, y, this.propsC).opacity;
  }

  /** presence 轨道：
   *   - 写了 `关键帧:` → 完全由关键帧接管
   *   - 否则按 `存在:` 生成出现/消失，`动效:` 只调参数
   */
  private trackFor(p: Place): CompiledTrack | null {
    if (!this.timeMap) return null;
    if (p.start == null && !p.keys?.length) return null;
    let tr = this.trackCache.get(p.id);
    if (tr) return tr;

    if (p.keys?.length) {
      tr = compileTrack({
        id: `${p.id}#kf`,
        kind: "presence",
        range: [this.timeMap.min, this.timeMap.max],
        keys: p.keys.map((k) => ({
          t: k.t,
          ease: (k.ease as EaseName) || "inOut",
          props: k.props,
        })),
      });
    } else if (p.start != null) {
      const zero = !!this.player?.reduced;
      const fx = p.fx;
      const prim = (fx?.prim || "").toLowerCase();
      const isPulse = prim === "pulse" || prim === "flash";
      // 错峰：同批出现时按 id 散开，降级时关掉
      const stagger = fx?.stagger && !this.player?.degraded ? hashId(p.id) % fx.stagger : 0;
      const delay = (fx?.delay ?? 0) + stagger;
      const appearDur = isPulse ? undefined : zero ? 0 : fx?.dur;
      tr = presenceTrack(p.id, this.timeMap, p.start, p.end, {
        appear: {
          dur: appearDur,
          delay,
          ease: (fx?.ease as EaseName) || undefined,
          fromScale: prim === "vanish" ? undefined : fx?.scale,
          aura: prim === "appear" ? fx?.aura : undefined,
          lift: fx?.lift,
        },
        vanish: {
          dur: zero ? 0 : undefined,
          toScale: prim === "vanish" ? fx?.scale : undefined,
          saturate: 0.1,
          ghost: zero ? 0.16 : GHOST_ALPHA,
          lift: fx?.lift,
        },
      });
    } else {
      return null;
    }

    this.trackCache.set(p.id, tr);
    return tr;
  }

  /** emphasis 轨道：`动效: 原语: pulse / flash` 的光环爆点。
   *  它不改透明度，只叠光环，所以和 presence 混合而不是覆盖。 */
  private emphasisFor(p: Place): CompiledTrack | null {
    if (!this.timeMap || p.start == null || p.keys?.length) return null;
    if (this.player?.reduced || this.player?.degraded) return null;
    const fx = p.fx;
    const prim = (fx?.prim || "").toLowerCase();
    if (prim !== "pulse" && prim !== "flash") return null;

    let tr = this.emphasisCache.get(p.id);
    if (!tr) {
      const stagger = fx?.stagger && !this.player?.degraded ? hashId(p.id) % fx.stagger : 0;
      const at = p.start + this.timeMap.yearsForMs((fx?.delay ?? 0) + stagger, p.start);
      tr = pulseTrack(p.id, this.timeMap, at, {
        times: prim === "flash" ? 1 : fx?.times ?? 2,
        period: prim === "flash" ? fx?.dur ?? 520 : fx?.period ?? 600,
        aura: fx?.aura ?? (prim === "flash" ? 3.2 : 2.6),
        alpha: prim === "flash" ? 0.9 : 0.6,
      });
      this.emphasisCache.set(p.id, tr);
    }
    return tr;
  }

  private aliveAt(p: Place, y: number): boolean {
    if (p.start == null) return true; // 没写年代 = 视为一直存在
    if (y < p.start) return false;
    if (p.end != null && y > p.end) return false;
    return true;
  }

  /** 根据数据算时间轴范围；一点年代数据都没有就藏起来 */
  private updateTimeBounds() {
    const places = this.plugin.index.places;
    let min = Infinity;
    let max = -Infinity;
    let withTime = 0;
    for (const p of places) {
      if (p.start == null) continue;
      withTime++;
      min = Math.min(min, p.start);
      max = Math.max(max, p.end ?? p.start);
    }
    // 路线自己的日期也纳入时间轴：否则只有路线有日期时时间条不出现
    for (const r of this.plugin.index.routes) {
      if (r.start == null) continue;
      withTime++;
      min = Math.min(min, r.start);
      max = Math.max(max, r.end ?? r.start);
    }
    // 镜头关键帧也可能落在地点年代之外
    for (const c of this.plugin.index.camera) {
      withTime++;
      min = Math.min(min, c.t);
      max = Math.max(max, c.t);
    }
    const hide = withTime === 0;
    this.timeBar?.toggleClass("is-hidden", hide);
    if (hide || !this.timeRange) return;

    min = Math.floor((min - 6) / 10) * 10;
    max = Math.ceil((max + 4) / 10) * 10;
    if (!(max > min)) max = min + 10;
    this.timeMin = min;
    this.timeMax = max;

    // 时间域重建：节奏来自「场景主控」笔记；没有就匀速。
    // 场景有自己的 `存在:` 时，基础速度只作用于这场戏，场景之外回到默认速度。
    const tempo = this.plugin.index.tempo;
    const scene = this.plugin.index.sceneRange;
    let tempoRate = tempo?.rate ?? DEFAULT_RATE;
    let tempoSegments = tempo?.segments;
    if (tempo && scene && scene.end > scene.start) {
      tempoRate = DEFAULT_RATE;
      tempoSegments = [{ from: scene.start, to: scene.end, rate: tempo.rate }, ...(tempo.segments ?? [])];
    }
    this.timeMap = new TimeMap(min, max, {
      rate: tempoRate,
      segments: tempoSegments,
      holds: tempo?.holds,
    });
    this.trackCache.clear();
    this.emphasisCache.clear();
    if (!this.player) {
      this.player = new Player(this.timeMap, max);
      this.player.onFrame = (s) => {
        this.year = s.year;
        this.applyCamera(s.year);
        if (s.playing !== this.lastPlaying) {
          this.lastPlaying = s.playing;
          this.renderRoutes();
        }
        this.syncTimeBar();
        this.invalidate();
      };
    } else {
      this.player.setMap(this.timeMap);
    }

    this.timeRange.min = String(min);
    this.timeRange.max = String(max);
    if (this.year == null) this.timeRange.value = String(max);
    else if (this.year < min || this.year > max) {
      // 换范围（场景切换）后旧年份可能整个落在新时间域之外，
      // 夹到端点会停在"一个点都不活"的死年份，不如退回全部年代
      this.setYear(null);
    }
    else if (this.cameraFollow) this.applyCamera(this.year);
  }

  async onClose() {
    this.ro?.disconnect();
    if (this.sizeWatch) window.clearInterval(this.sizeWatch);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.player?.dispose();
    this.stopPlay();
    this.tiles?.clear();
  }

  // ---------- UI ----------

  private buildToolbar(root: HTMLElement) {
    const bar = root.createDiv({ cls: "fy-toolbar" });

    const worlds = this.plugin.settings.worlds || [];
    if (worlds.length > 0) {
      const sel = bar.createEl("select", { cls: "dropdown fy-world-select" });
      sel.createEl("option", { value: "", text: "真实地理" });
      for (const w of worlds) sel.createEl("option", { value: w.id, text: w.name });
      sel.value = this.currentWorld;
      sel.onchange = () => this.setWorld(sel.value);
    }

    // 简图 / 真实地图合成一个开关：点亮 = 简图（离线轮廓），熄灭 = 在线瓦片
    const baseGroup = bar.createDiv({ cls: "fy-group fy-base-group" });
    const baseBtn = baseGroup.createEl("button", { cls: "fy-btn", text: "简图" });
    baseBtn.dataset.mode = "outline";
    baseBtn.setAttr("aria-label", "简图：离线轮廓绘制；关闭则用在线地图");
    this.baseBtn = baseBtn;
    this.syncBaseBtn();
    baseBtn.onclick = () => {
      this.setBasemap(this.basemap === "outline" ? "online" : "outline");
      this.syncBaseBtn();
    };

    // 详细度：点亮的层级才画边界。缩放交给滚轮/双击，不再占按钮
    const levelGroup = bar.createDiv({ cls: "fy-group fy-level-group" });
    this.levelBtns.clear();
    for (const [key, label, title] of LEVEL_LABELS) {
      const b = levelGroup.createEl("button", { cls: "fy-btn", text: label });
      b.title = LEVEL_AVAILABLE[key] ? title : `${title} —— 尚未内置数据`;
      b.dataset.level = key;
      if (!LEVEL_AVAILABLE[key]) b.addClass("is-disabled"), (b.disabled = true);
      b.onclick = () => {
        const lv = this.plugin.settings.outlineLevels;
        lv[key] = !lv[key];
        void this.plugin.saveSettings();
        this.syncLevelBtns();
        this.invalidate();
      };
      this.levelBtns.set(key, b);
    }
    this.syncLevelBtns();

    // 聚焦：从大到小选一块地域，底图只画它（数据不受影响）
    const focusGroup = bar.createDiv({ cls: "fy-group fy-focus-group" });
    this.focusCountrySel = focusGroup.createEl("select", { cls: "dropdown" });
    this.focusAdmin1Sel = focusGroup.createEl("select", { cls: "dropdown" });
    this.focusCountrySel.onchange = async () => {
      this.plugin.settings.focus = { country: this.focusCountrySel!.value, admin1: "" };
      await this.plugin.saveSettings();
      if (this.focusCountrySel!.value && this.focusCountrySel!.value !== "中国") await this.ensureWorldAdmin1();
      this.syncFocusAdmin1Options();
      this.fitToFocus();
      this.invalidate();
    };
    this.focusAdmin1Sel.onchange = async () => {
      this.plugin.settings.focus.admin1 = this.focusAdmin1Sel!.value;
      await this.plugin.saveSettings();
      this.fitToFocus();
      this.invalidate();
    };
    void this.ensureWorld().then(() => {
      this.syncFocusCountryOptions();
      this.syncFocusAdmin1Options();
    });
    this.focusCountrySel.value = this.plugin.settings.focus.country;

    const spacer = bar.createDiv({ cls: "fy-spacer" });
    spacer.style.flex = "1";

    const mk = (icon: string, title: string, fn: () => void) => {
      const b = bar.createEl("button", { cls: "fy-btn fy-icon-btn" });
      setIcon(b, icon);
      b.title = title;
      b.onclick = fn;
      return b;
    };

    mk("plus", "放大", () => this.zoomBy(0.8));
    mk("minus", "缩小", () => this.zoomBy(-0.8));
    mk("maximize", "缩放到全部地点", () => this.fitAll());
    this.cameraBtn = mk("video", "镜头跟随：播放/拖动时按「镜头:」取景", () => {
      this.cameraFollow = !this.cameraFollow;
      this.cameraBtn?.toggleClass("is-active", this.cameraFollow);
      if (this.cameraFollow && this.year != null) {
        this.applyCamera(this.year);
        this.invalidate();
      }
    });
    this.cameraBtn.toggleClass("is-active", this.cameraFollow);
    this.undoBtn = mk("undo", "撤销坐标修改 (Ctrl+Z)", () => void this.plugin.undoEdit());
    this.redoBtn = mk("redo", "重做坐标修改 (Ctrl+Y)", () => void this.plugin.redoEdit());
    mk("refresh-cw", "重建索引", async () => {
      await this.plugin.rebuildIndex();
      this.didFit = false;
      this.refresh();
      new Notice(`方舆：索引 ${this.plugin.index.stats.total} 个地点`);
    });
    mk("camera", "导出截图", async () => {
      const p = await this.exportSnapshot();
      new Notice("方舆：已导出 " + p);
    });
  }

  // ---------- 数据 ----------

  refresh() {
    // 场景自带底图：每次都从场景推导，不依赖视图存量状态
    // （setState 恢复的 world 会把它冲掉，靠"变了才改"是修不住的）
    const sw = this.plugin.index.sceneWorld;
    const wantWorld = this.plugin.index.scope ? sw?.id ?? "" : this.currentWorld;

    this.currentWorld = wantWorld;
    this.plugin.index.activeWorld = wantWorld;
    const worldKey = `${wantWorld}|${wantWorld && sw ? sw.image ?? "" : ""}`;
    if (worldKey !== this.loadedWorldKey) {
      this.loadedWorldKey = worldKey;
      this.worldImage = null;
      this.didFit = false;
      void this.loadWorldImage();
    }

    // 索引重建后 fx/keys/tempo 可能全变了，轨道缓存必须整体丢弃
    this.trackCache.clear();
    this.emphasisCache.clear();
    this.assignColors();
    this.renderLayers();
    const places = this.plugin.index.visible(this.hidden);
    this.emptyEl.toggleClass("is-visible", places.length === 0);
    if (places.length === 0) {
      this.emptyEl.empty();
      this.emptyEl.createEl("div", { cls: "fy-empty-title", text: "还没有带坐标的笔记" });
      const pre = this.emptyEl.createEl("pre", { cls: "fy-empty-code" });
      pre.setText("---\n类型: 地点\n坐标: 30.9046, 111.2758\n图层: 文化场馆\n存在: 2015..\n---");
      this.emptyEl.createEl("div", {
        cls: "fy-empty-tip",
        text: "在任意笔记的 frontmatter 里加「坐标」，保存后自动上图。",
      });
    }
    if (!this.didFit && places.length > 0) {
      this.didFit = true;
      this.fitAll(false);
    }
    this.renderRoutes();
    this.updateTimeBounds();
    this.syncTimeBar();
    this.updateEditButtons();
    this.invalidate();
  }

  private updateEditButtons() {
    if (this.undoBtn) {
      this.undoBtn.disabled = !this.plugin.history.canUndo;
      this.undoBtn.toggleClass("is-disabled", !this.plugin.history.canUndo);
    }
    if (this.redoBtn) {
      this.redoBtn.disabled = !this.plugin.history.canRedo;
      this.redoBtn.toggleClass("is-disabled", !this.plugin.history.canRedo);
    }
  }

  private assignColors() {
    this.layerColors.clear();
    // 优先用索引统计（按数量排序，稳定）；索引还没就绪时退回按地点出现顺序。
    // 无论哪种，colorOf() 都会给没分到色的图层补一个，避免整张图全灰。
    const names = this.plugin.index.stats.layers.length
      ? this.plugin.index.stats.layers.map((l) => l.name)
      : Array.from(new Set(this.plugin.index.places.map((p) => p.layer)));
    names.forEach((name, i) => this.layerColors.set(name, PALETTE[i % PALETTE.length]));
  }

  private colorOf(layer: string): string {
    let c = this.layerColors.get(layer);
    if (!c) {
      // 视图可能先于索引就绪，这里按需补色，避免整张图全灰
      c = PALETTE[this.layerColors.size % PALETTE.length];
      this.layerColors.set(layer, c);
    }
    return c;
  }

  private renderLayers() {
    this.layersEl.empty();
    const layers = this.plugin.index.stats.layers;
    if (layers.length === 0) {
      this.layersEl.createDiv({ cls: "fy-muted", text: "暂无图层" });
      return;
    }
    for (const l of layers) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      const cb = row.createEl("input", { type: "checkbox" });
      cb.checked = !this.hidden.has(l.name);
      cb.onchange = () => {
        if (cb.checked) this.hidden.delete(l.name);
        else this.hidden.add(l.name);
        this.invalidate();
      };
      const dot = row.createDiv({ cls: "fy-dot" });
      dot.style.background = this.colorOf(l.name);
      row.createSpan({ cls: "fy-layer-name", text: l.name });
      row.createSpan({ cls: "fy-layer-count", text: String(l.count) });
    }
  }

  // ---------- 视图变换 ----------

  private project(p: { gLng: number; gLat: number }): ScreenPoint {
    if (this.globeActive) {
      const g = globeProject(p.gLng, p.gLat, this.globeCam());
      return { x: g.x, y: g.y, visible: g.visible };
    }
    const z = Math.round(this.zoom);
    const scale = Math.pow(2, this.zoom - z);
    // 经度走最短差值：跨 180° 的点贴在日界线另一侧，而不是甩到画面外
    const dx = (deltaLng(this.center.lng, p.gLng) / 360) * TILE * Math.pow(2, z);
    const cy = latToWorldY(this.center.lat, z);
    return {
      x: dx * scale + this.w / 2,
      y: (latToWorldY(p.gLat, z) - cy) * scale + this.h / 2,
      visible: true,
    };
  }

  /**
   * 这一帧画不画球——派生属性，不落状态：
   *  「简图」本身就是球体，缩放到阈值以上自动展成平面（GLOBE_SWITCH_ZOOM）。
   *  在线瓦片与图片世界没有球面形态，恒为平面。设置可强制始终球/始终平。
   */
  private get globeActive(): boolean {
    return shouldUseGlobe(this.zoom, this.plugin.settings.globeView, {
      outlineBasemap: this.basemap === "outline",
      imageWorld: !!this.currentWorld,
    });
  }

  /** 球模式的相机：center/zoom 与平面同语义（R = 256·2^z/2π，中心地面尺度连续） */
  private globeCam(): GlobeCam {
    return { lng: this.center.lng, lat: this.center.lat, zoom: this.zoom, w: this.w, h: this.h };
  }

  private unproject(sx: number, sy: number): { lng: number; lat: number } | null {
    if (this.globeActive) return globeUnproject(sx, sy, this.globeCam());
    const z = Math.round(this.zoom);
    const scale = Math.pow(2, this.zoom - z);
    const cx = lngToWorldX(this.center.lng, z);
    const cy = latToWorldY(this.center.lat, z);
    return {
      lng: wrapLng(worldXToLng(cx + (sx - this.w / 2) / scale, z)),
      lat: worldYToLat(cy + (sy - this.h / 2) / scale, z),
    };
  }

  private zoomBy(d: number) {
    this.animateTo({ ...this.center }, clamp(this.zoom + d, this.minZoom, this.maxZoom), 220);
  }

  /** 视图是否处于激活状态：非激活标签页的 rAF 会被节流，动画会卡死 */
  private isViewActive(): boolean {
    if (document.hidden) return false;
    const leaf = this.containerEl.closest(".workspace-leaf");
    return !leaf || leaf.classList.contains("mod-active");
  }

  animateTo(center: { lng: number; lat: number }, zoom: number, ms: number) {
    // 不可见时 rAF 不跑，动画会卡在第一帧——直接跳过去
    if (!this.isViewActive() || ms <= 0) {
      if (this.anim) cancelAnimationFrame(this.anim);
      this.anim = 0;
      this.center = { lng: wrapLng(center.lng), lat: center.lat };
      this.zoom = zoom;
      this.invalidate();
      this.draw();
      return;
    }
    const from = { ...this.center, zoom: this.zoom };
    // 经度按最短方向插值：从 179 飞到 -179 应该向东跨日界线，而不是向西绕一整圈
    const dLng = deltaLng(from.lng, center.lng);
    const to = { lng: center.lng, lat: center.lat, zoom };
    const t0 = performance.now();
    if (this.anim) cancelAnimationFrame(this.anim);
    if (this.animGuard) window.clearTimeout(this.animGuard);

    const settle = () => {
      if (!this.anim) return;
      cancelAnimationFrame(this.anim);
      this.anim = 0;
      this.center = { lng: wrapLng(to.lng), lat: to.lat };
      this.zoom = to.zoom;
      this.invalidate();
      this.draw();
    };

    const step = () => {
      const t = clamp((performance.now() - t0) / ms, 0, 1);
      const e = easeInOut(t);
      this.center = {
        lng: wrapLng(from.lng + dLng * e),
        lat: from.lat + (to.lat - from.lat) * e,
      };
      this.zoom = from.zoom + (to.zoom - from.zoom) * e;
      this.invalidate();
      if (t < 1) {
        this.anim = requestAnimationFrame(step);
      } else {
        this.anim = 0;
        if (this.animGuard) {
          window.clearTimeout(this.animGuard);
          this.animGuard = 0;
        }
      }
    };
    this.anim = requestAnimationFrame(step);
    // 兜底：rAF 被节流/没有帧时，超时直接落到终点
    this.animGuard = window.setTimeout(settle, ms + 400);
  }

  fitAll(animate = true) {
    const places = this.plugin.index.visible(this.hidden);
    if (this.currentWorld) {
      this.fitWorld();
      return;
    }
    // 有范围（场景）时按范围里的点取景：一个图志不该被整张中国稀释
    if (this.plugin.index.scope && places.length) {
      this.fitToPlaces(places, animate);
      return;
    }
    // 简图模式：整张中国就是画框，不按点位裁
    if (this.basemap === "outline") {
      if (this.outline) {
        // 主图范围不含南海诸岛（走右下角 inset），否则中国只占画面一半
        const b = this.outline.boundsMain ?? this.outline.bounds;
        this.fitRetries = 0;
        this.fitToPlaces(
          [
            { gLat: b.minLat, gLng: b.minLng } as any,
            { gLat: b.maxLat, gLng: b.maxLng } as any,
          ],
          animate
        );
        return;
      }
      // 轮廓还没加载完：等它，别拿点位硬凑——首次打开时序不齐会取到一堆怪坐标
      if (this.fitRetries < 20) {
        this.fitRetries++;
        window.setTimeout(() => this.fitAll(animate), 150);
        return;
      }
    }
    if (places.length === 0) return;
    this.fitToPlaces(places, animate);
  }

  fitToPlaces(places: Place[], animate = true) {
    if (places.length === 0) return;
    let minLat = 90,
      maxLat = -90,
      minLng = 180,
      maxLng = -180;
    for (const p of places) {
      minLat = Math.min(minLat, p.gLat);
      maxLat = Math.max(maxLat, p.gLat);
      minLng = Math.min(minLng, p.gLng);
      maxLng = Math.max(maxLng, p.gLng);
    }
    // 中心取墨卡托中点，不是纬度算术平均：跨度大时两者差好几度，
    // 用算术平均会把北边（黑龙江）顶出画外、南边留一大片海
    const nyOf = (lat: number) => {
      const s = Math.sin((lat * Math.PI) / 180);
      return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    };
    const nyMid = (nyOf(minLat) + nyOf(maxLat)) / 2;
    const centerLat = worldYToLat(nyMid * 256, 0);
    const center = { lng: (minLng + maxLng) / 2, lat: centerLat };
    if (this.w === 0 || this.h === 0) this.resize();
    if (this.w === 0 || this.h === 0) {
      // 布局还没完成，稍后再试（不用 rAF，后台窗口也不受影响）
      window.setTimeout(() => this.fitToPlaces(places, animate), 80);
      return;
    }

    // 求能装下的缩放级别（x/y 都用归一化世界坐标，避免重复缩放）
    const spanLng = Math.max(0.002, maxLng - minLng);
    const zLng = Math.log2((this.w * 0.8) / ((spanLng / 360) * TILE));
    const ny = (lat: number) => {
      const s = Math.sin((lat * Math.PI) / 180);
      return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
    };
    const spanY = Math.abs(ny(maxLat) - ny(minLat));
    const zLat = Math.log2((this.h * 0.75) / (Math.max(0.000002, spanY) * TILE));
    const z = clamp(Math.min(zLng, zLat), this.minZoom, 14);
    this.lastFit = { minLng, maxLng, minLat, maxLat, zLng, zLat, z, w: this.w, h: this.h };

    if (animate) this.animateTo(center, z, 420);
    else {
      this.center = { lng: wrapLng(center.lng), lat: center.lat };
      this.zoom = z;
      this.invalidate();
    }
  }

  // ---------- 路线 ----------

  private routePlay: { path: string; progress: number; raf: number; last: number; dur: number } | null = null;
  private flowRaf = 0;
  private flowPhase = 0;
  /** 被隐藏的路线（按 path） */
  private hiddenRoutes = new Set<string>();

  /** 播放一条路线：有日期就并入统一播放头，没日期才退回独立行进时钟 */
  playRoute(path: string) {
    const r = this.plugin.index.routes.find((x) => x.path === path);
    if (!r || r.stops.length < 2) return;
    this.stopPlay();
    this.player?.pause();

    // 有 start：借用 Player 的 inPoint/outPoint，路线进度由 world year 推出。
    // 这样时间轴、地点动画、路线生长是同一个时钟，拖动时间轴也能看到路线。
    if (r.start != null && this.player && this.timeMap) {
      const end = r.end != null && r.end > r.start ? r.end : r.start + Math.max(1, r.stops.length - 1);
      this.activeRoute = path;
      this.routeInOut = true;
      this.player.inPoint = r.start;
      this.player.outPoint = end;
      this.setYear(r.start);
      this.player.play();
      this.syncTimeBar();
      this.renderRoutes();
      this.invalidate();
      return;
    }

    // 无日期路线：保留旧行为，但明确它不占时间轴
    const dur = Math.max(1400, (r.stops.length - 1) * 900);
    this.routePlay = { path, progress: 0, raf: 0, last: performance.now(), dur };

    const step = () => {
      const st = this.routePlay;
      if (!st) return;
      const now = performance.now();
      st.progress = Math.min(1, st.progress + (now - st.last) / st.dur);
      st.last = now;
      this.invalidate();
      if (st.progress < 1) st.raf = requestAnimationFrame(step);
      else {
        this.routePlay = null;
        this.invalidate();
        this.renderRoutes();
      }
    };
    this.routePlay.raf = requestAnimationFrame(step);
    this.renderRoutes();
  }

  /** 只停无日期的旧行进时钟，不碰统一播放头 */
  private stopLegacyPlay() {
    if (!this.routePlay) return;
    cancelAnimationFrame(this.routePlay.raf);
    this.routePlay = null;
    this.invalidate();
    this.renderRoutes();
  }

  stopPlay() {
    const had = !!this.routePlay || !!this.activeRoute || this.routeInOut;
    if (this.routePlay) {
      cancelAnimationFrame(this.routePlay.raf);
      this.routePlay = null;
    }
    this.activeRoute = null;
    if (this.routeInOut && this.player) {
      this.player.inPoint = null;
      this.player.outPoint = null;
      this.routeInOut = false;
    }
    if (had) {
      this.invalidate();
      this.renderRoutes();
    }
  }

  isPlaying(path: string): boolean {
    if (this.routePlay) return this.routePlay.path === path;
    return this.activeRoute === path && !!this.player?.playing;
  }

  /** 路线在某一年的进度：0 = 起点，1 = 终点 */
  private routeProgress(r: FangyuRoute, y: number | null): number {
    if (r.start == null || y == null) return 0;
    const end = r.end != null && r.end > r.start ? r.end : r.start + 1;
    return clamp((y - r.start) / (end - r.start), 0, 1);
  }

  /** 有「流动」路线时保持一条轻量刷新循环 */
  private ensureFlow() {
    if (this.flowRaf) return;
    if (!this.plugin.index.routes.some((r) => r.flow > 0)) return;
    const step = () => {
      // 标签页在后台就停掉，别空转
      if (document.hidden) {
        this.flowRaf = 0;
        return;
      }
      this.flowPhase = (this.flowPhase + 0.55) % 3600;
      if (this.isViewActive()) this.invalidate();
      this.flowRaf = requestAnimationFrame(step);
    };
    this.flowRaf = requestAnimationFrame(step);
  }

  private stopFlow() {
    if (this.flowRaf) {
      cancelAnimationFrame(this.flowRaf);
      this.flowRaf = 0;
    }
  }

  /** 每段用二次贝塞尔弯一下，curve=0 就是直线 */
  private curveRoute(pts: Array<{ x: number; y: number }>, curve: number) {
    if (curve <= 0.01 || pts.length < 2) return pts;
    const out: Array<{ x: number; y: number }> = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1) {
        out.push(b);
        continue;
      }
      const nx = -dy / len;
      const ny = dx / len;
      const cx = (a.x + b.x) / 2 + nx * len * curve * 0.42;
      const cy = (a.y + b.y) / 2 + ny * len * curve * 0.42;
      const steps = 20;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const u = 1 - t;
        out.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
      }
    }
    return out;
  }

  private applyDash(ctx: CanvasRenderingContext2D, dash: string) {
    switch (dash) {
      case "dashed":
        ctx.setLineDash([9, 6]);
        ctx.lineCap = "butt";
        break;
      case "dotted":
        ctx.setLineDash([1.5, 5]);
        ctx.lineCap = "round";
        break;
      case "dashdot":
        ctx.setLineDash([12, 4, 3, 4]);
        ctx.lineCap = "butt";
        break;
      case "longdash":
        ctx.setLineDash([18, 8]);
        ctx.lineCap = "butt";
        break;
      case "sparse":
        ctx.setLineDash([2, 10]);
        ctx.lineCap = "round";
        break;
      default:
        ctx.setLineDash([]);
        ctx.lineCap = "round";
    }
  }

  private drawArrowHead(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    angle: number,
    color: string,
    size = 7
  ) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.55, size * 0.62);
    ctx.lineTo(-size * 0.55, -size * 0.62);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  private drawRoutes(ctx: CanvasRenderingContext2D) {
    const routes = this.plugin.index.routes.filter((r) => !this.hiddenRoutes.has(r.path));
    if (!routes.length) return;
    if (!this.exportingFrames) this.ensureFlow();

    for (const r of routes) {
      let anchors = r.stops.map((s) => this.project(s));
      // 球模式：丢掉背面的停靠点——横跨球面的路线会断成几截，各自成线
      // （区域路线大多不跨 limb；跨了断线也比穿球画弦直观）
      if (this.globeActive) anchors = anchors.filter((a) => a.visible !== false);
      if (anchors.length < 2) continue;
      const pts = this.curveRoute(anchors, r.curve);
      const isActive = this.activeRoute === r.path;
      const isLegacy = !!this.routePlay && this.routePlay.path === r.path;
      const playing = isActive ? this.routeProgress(r, this.year) : isLegacy ? this.routePlay!.progress : 0;
      // 只有播放头确实落在路线区间内才切到「生长」形态；拖到区间外恢复整条线
      const spanEnd = r.start != null ? (r.end != null && r.end > r.start ? r.end : r.start + 1) : null;
      const inSpan =
        isActive && this.year != null && spanEnd != null && this.year >= r.start! - 1e-9 && this.year <= spanEnd + 1e-9;
      const showProgress = inSpan || isLegacy;

      // 球模式：整条折线裁进球面圆盘——停靠点全在正面也不代表安全，
      // 停得远的段贴着球缘走，贝塞尔鼓包会冲出球面画到纸面上
      const R = globeRadius(this.zoom);
      const clipPaths = (list: Array<{ x: number; y: number }>) =>
        this.globeActive
          ? clipPolylineToDisk(list, this.w / 2, this.h / 2, R)
          : [list];
      const inDisk = (p: { x: number; y: number }) =>
        !this.globeActive ||
        (p.x - this.w / 2) ** 2 + (p.y - this.h / 2) ** 2 <= R * R + 1;
      const strokePaths = (list: Array<Array<{ x: number; y: number }>>) => {
        ctx.beginPath();
        for (const sub of list) {
          if (sub.length < 2) continue;
          ctx.moveTo(sub[0].x, sub[0].y);
          for (let i = 1; i < sub.length; i++) ctx.lineTo(sub[i].x, sub[i].y);
        }
      };

      ctx.save();

      // 底层：整条线
      strokePaths(clipPaths(pts));
      this.applyDash(ctx, r.dash);
      ctx.lineDashOffset = r.flow && !this.exportingFrames ? -this.flowPhase * r.flow : 0;
      ctx.strokeStyle = this.hexA(r.color, showProgress ? 0.22 : r.flow ? 0.62 : 0.68);
      ctx.lineWidth = r.width;
      ctx.stroke();

      // 播放中/拖动到路线区间内：已走过的部分实心覆盖
      if (showProgress && playing > 0.001) {
        const total = pts.length - 1;
        const cut = Math.max(1, Math.floor(total * playing));
        ctx.setLineDash([]);
        strokePaths(clipPaths(pts.slice(0, cut + 1)));
        ctx.strokeStyle = this.hexA(r.color, 0.95);
        ctx.lineWidth = r.width + 0.8;
        ctx.stroke();

        const head = pts[cut];
        if (inDisk(head)) {
          ctx.beginPath();
          ctx.arc(head.x, head.y, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = "#ffffff";
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = r.color;
          ctx.stroke();
        }
      }

      // 箭头（球模式箭头在球面外就不画）
      ctx.setLineDash([]);
      const tail = pts[pts.length - 1];
      const before = pts[pts.length - 2] || pts[0];
      if ((r.arrow === "end" || r.arrow === "both") && inDisk(tail)) {
        this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), this.hexA(r.color, 0.95), 7);
      }
      if ((r.arrow === "both" || r.arrow === "start") && inDisk(pts[0])) {
        const second = pts[1] || tail;
        this.drawArrowHead(ctx, pts[0].x, pts[0].y, Math.atan2(pts[0].y - second.y, pts[0].x - second.x), this.hexA(r.color, 0.95), 7);
      }

      ctx.restore();
    }
  }

  private renderRoutes() {
    const el = this.routesEl;
    if (!el) return;
    const routes = this.plugin.index.routes;
    el.empty();
    this.routeHead?.toggleClass("is-hidden", routes.length === 0);

    for (const r of routes) {
      const row = el.createDiv({ cls: "fy-route-row" });
      if (this.hiddenRoutes.has(r.path)) row.addClass("is-off");

      const cb = row.createEl("input", { type: "checkbox", cls: "fy-route-cb" });
      cb.checked = !this.hiddenRoutes.has(r.path);
      cb.onclick = (ev) => {
        ev.stopPropagation();
        if (cb.checked) this.hiddenRoutes.delete(r.path);
        else this.hiddenRoutes.add(r.path);
        this.renderRoutes();
        this.invalidate();
      };

      const dot = row.createSpan({ cls: "fy-route-dot" });
      dot.style.background = r.color;
      row.createSpan({ cls: "fy-route-name", text: r.name });

      const meta = row.createSpan({ cls: "fy-route-meta" });
      const span = r.start != null ? formatSpan(r.start, r.end) : "无日期 · 行进";
      meta.setText(`${r.style} · ${r.stops.length} 站 · ${span}${r.missing ? ` · 缺 ${r.missing}` : ""}`);

      const btn = row.createEl("button", { cls: "fy-btn fy-route-play" });
      btn.setText(this.isPlaying(r.path) ? "■" : "▶");
      btn.title = this.isPlaying(r.path) ? "停止" : `播放「${r.name}」`;
      btn.onclick = (ev) => {
        ev.stopPropagation();
        if (this.isPlaying(r.path)) this.stopPlay();
        else this.playRoute(r.path);
        this.renderRoutes();
      };

      row.onclick = () => {
        const stops = r.stops;
        if (stops.length) this.fitToPlaces(stops.map((s) => ({ gLat: s.gLat, gLng: s.gLng }) as any));
      };
    }
  }

  // ---------- 渲染 ----------

  invalidate() {
    this.needsDraw = true;
    if (!this.isViewActive()) {
      // 非激活标签页 rAF 不跑，直接同步绘制
      this.needsDraw = false;
      this.draw();
      return;
    }
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      if (this.needsDraw) {
        this.needsDraw = false;
        this.draw();
      }
    });
  }

  /** 容器尺寸变了就重排——不依赖任何事件 */
  private ensureSize() {
    const w = this.mapWrap?.clientWidth ?? 0;
    const h = this.mapWrap?.clientHeight ?? 0;
    if (w > 0 && h > 0 && (w !== this.w || h !== this.h)) this.resize();
  }

  /** Obsidian 调整视图尺寸时会调这个钩子；RO 在某些布局变化下不报，它是真正的兜底 */
  onResize() {
    this.resize();
  }

  private resize() {
    const w = this.mapWrap.clientWidth;
    const h = this.mapWrap.clientHeight;
    if (w <= 0 || h <= 0) {
      // 侧栏收起 / 视图刚打开时布局还没落定，这时不能把旧尺寸当结果留着，
      // 下一帧再量一次（只排一次，避免抖动）
      if (!this.resizePending) {
        this.resizePending = true;
        requestAnimationFrame(() => {
          this.resizePending = false;
          this.resize();
        });
      }
      return;
    }
    this.w = w;
    this.h = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    // 显示尺寸必须和 draw() 用的 w/h 严格一致：
    // 交给 CSS 100% 会让画布被拉伸（窗口比例一变，地图就被压扁）
    this.canvas.style.width = this.w + "px";
    this.canvas.style.height = this.h + "px";
    this.invalidate();
  }

  private draw() {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = "#eeece7";
    ctx.fillRect(0, 0, this.w, this.h);

    if (this.globeActive) {
      // 球模式：整帧地理内容裁进球盘。陆地/经纬网/路线/标记不管因为什么原因
      // （贝塞尔鼓包、陈旧画布、模式切换帧）都漏不出去；球外只留纸面底色，
      // 比例尺与出处角标裁完再画。球体盘和球缘不裁——压在裁切边上会细一半
      const R = globeRadius(this.zoom);
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.fillStyle = "#e8eff5";
      ctx.fill();
      ctx.strokeStyle = "rgba(141,132,116,0.55)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.clip();
      this.drawGlobe(ctx);
      this.drawRoutes(ctx);
      this.drawMarkers(ctx);
      ctx.restore();

      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.drawHud(ctx);
      return;
    }

    if (this.currentWorld) this.drawWorldImage(ctx);
    else if (this.basemap === "online") this.drawTiles(ctx);
    else this.drawOutline(ctx);

    this.drawRoutes(ctx);
    this.drawMarkers(ctx);
    this.drawHud(ctx);
  }

  private drawTiles(ctx: CanvasRenderingContext2D) {
    // 高德不提供 512px 高清瓦片，高分屏改为多取一级再缩半画
    const retinaBoost = this.dpr > 1.1 ? 1 : 0;
    const z = clamp(Math.round(this.zoom) + retinaBoost, 3, 18);
    const scale = Math.pow(2, this.zoom - z);
    const size = TILE * scale;
    const n = Math.pow(2, z);
    const originX = lngToWorldX(this.center.lng, z) - this.w / 2 / scale;
    const originY = latToWorldY(this.center.lat, z) - this.h / 2 / scale;

    const tx0 = Math.floor(originX / TILE);
    const tx1 = Math.floor((originX + this.w / scale) / TILE);
    const ty0 = Math.floor(originY / TILE);
    const ty1 = Math.floor((originY + this.h / scale) / TILE);

    // 动画期间不排新任务，且清掉过期队列，避免快速飞行时队列爆掉
    const allowLoad = !this.anim;
    const wanted = new Set<string>();

    let drawn = 0;
    let missing = 0;

    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = Math.max(0, ty0); ty <= Math.min(n - 1, ty1); ty++) {
        const wx = ((tx % n) + n) % n;
        if (allowLoad) wanted.add(`${z}/${wx}/${ty}`);
        const bmp = this.tiles.get(z, wx, ty, allowLoad);
        const sx = (tx * TILE - originX) * scale;
        const sy = (ty * TILE - originY) * scale;
        if (!bmp) {
          missing++;
          ctx.fillStyle = "#e6e3dc";
          ctx.fillRect(sx, sy, size + 1, size + 1);
          continue;
        }
        ctx.drawImage(bmp, sx, sy, size + 1, size + 1);
        drawn++;
      }
    }
    this.tiles.prune(wanted);
    this.lastTileInfo = { z, drawn, missing };

    // 整屏一张都没加载出来：大概率是断网，给个明确提示，别让人以为插件坏了
    if (drawn === 0 && missing > 0) {
      const text = "底图加载失败 · 检查网络连接";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tw = ctx.measureText(text).width;
      ctx.fillStyle = "rgba(255,255,255,0.86)";
      ctx.fillRect(this.w / 2 - tw / 2 - 14, this.h / 2 - 16, tw + 28, 32);
      ctx.fillStyle = "#8a5a2b";
      ctx.fillText(text, this.w / 2, this.h / 2);
    }
  }

  /** 缩放 → 聚合层级（1=国家/大区，2=省，3=市，0=不聚合） */
  private tierForZoom(z: number): number {
    if (z < 4.0) return 1;
    if (z < 6.6) return 2;
    if (z < 9.5) return 3;
    return 0;
  }

  private seg(p: Place, tier: number): string {
    const parts = (p.hierarchy || "")
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    return parts[tier - 1] || "";
  }

  /** 当前缩放对应的有效层级：这一层没人写就往粗一层退 */
  private effectiveTier(places: Place[]): number {
    let t = this.tierForZoom(this.zoom);
    while (t > 0) {
      if (places.some((p) => this.seg(p, t))) return t;
      t--;
    }
    return 0;
  }

  /** 图片世界：把底图铺在 z=0 的世界平面上，其余渲染逻辑完全复用 */
  private drawWorldImage(ctx: CanvasRenderingContext2D) {
    const z = Math.max(0, Math.min(3, Math.round(this.zoom)));
    const scale = Math.pow(2, this.zoom - z);
    const size = TILE * Math.pow(2, z) * scale;
    const originX = lngToWorldX(this.center.lng, z) - this.w / 2 / scale;
    const originY = latToWorldY(this.center.lat, z) - this.h / 2 / scale;
    const sx = (0 - originX) * scale;
    const sy = (0 - originY) * scale;

    ctx.fillStyle = "#1f1d1a";
    ctx.fillRect(0, 0, this.w, this.h);

    if (this.worldImage) {
      ctx.drawImage(this.worldImage, sx, sy, size, size);
    } else {
      ctx.fillStyle = "#2b2926";
      ctx.fillRect(sx, sy, size, size);
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 10; i++) {
        const gx = sx + (size * i) / 10;
        const gy = sy + (size * i) / 10;
        ctx.beginPath();
        ctx.moveTo(gx, sy);
        ctx.lineTo(gx, sy + size);
        ctx.moveTo(sx, gy);
        ctx.lineTo(sx + size, gy);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("未配置底图 · 在设置里填图片路径", sx + size / 2, sy + size / 2);
    }

    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx, sy, size, size);
    this.lastTileInfo = { z, drawn: this.worldImage ? 1 : 0, missing: 0 };
  }

  /** 简图：陆地、省界、国界、省名、经纬网、比例尺。无道路无注记，不联网 */
  private drawOutline(ctx: CanvasRenderingContext2D) {
    ctx.fillStyle = "#e8eff5";
    ctx.fillRect(0, 0, this.w, this.h);

    const o = this.outline;
    if (!o) {
      void this.ensureOutline();
      ctx.fillStyle = "#8b9098";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("轮廓数据加载中…", this.w / 2, this.h / 2);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }

    const scale = Math.pow(2, this.zoom);
    const ox = this.w / 2 - lngToWorldX(this.center.lng, 0) * scale;
    const oy = this.h / 2 - latToWorldY(this.center.lat, 0) * scale;
    // 水平无缝：视口跨世界边界时，几何按 360° 周期补拷贝。
    // 正常缩放下视口落在一个拷贝内，只画一份，零额外开销
    const copies = visibleWorldCopies(
      lngToWorldX(this.center.lng, 0) - this.w / 2 / scale,
      lngToWorldX(this.center.lng, 0) + this.w / 2 / scale
    );

    // —— 聚焦：底图只画选中的地域（数据笔记不受影响，那是「图志范围」的事）——
    const focus = this.plugin.settings.focus;
    const fc = focus.country;
    const fa = focus.admin1;
    const lv = this.plugin.settings.outlineLevels;

    if (fa) {
      // 聚焦到一级行政区：连国家都不画
      const prov = this.outline?.provinces.find((p) => p.name === fa);
      const foreign = fc && fc !== "中国" ? this.worldAdmin1?.byKey.get(`${fc}/${fa}`) : undefined;
      const path = prov?.path ?? foreign?.path;
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (path) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(path, "evenodd");
          ctx.strokeStyle = "#8d8474";
          ctx.lineWidth = 1.6 / scale;
          ctx.stroke(path);
          // 省内还想看市/县界：裁剪在省的范围里，省外的不会漏出来
          if (lv.admin3 && this.admin3) {
            const pr = this.admin3.find((x) => x.name === fa);
            if (pr) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = "rgba(150,142,126,0.22)";
              ctx.lineWidth = 0.5 / scale;
              ctx.stroke(pr.path);
              ctx.restore();
            }
          }
          if (lv.admin2) {
            if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
            if (this.admin2) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = "rgba(150,142,126,0.3)";
              ctx.lineWidth = 0.8 / scale;
              ctx.stroke(this.admin2.path);
              ctx.restore();
            }
          }
          ctx.restore();
        }
      }
      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }

    if (fc && fc !== "中国") {
      // 聚焦到外国：只画这个国家
      const c = this.world?.byName.get(fc);
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (c) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(c.path, "evenodd");
          ctx.strokeStyle = "#8d8474";
          ctx.lineWidth = 1.6 / scale;
          ctx.stroke(c.path);
          if (lv.admin1 && this.worldAdmin1) {
            ctx.save();
            ctx.clip(c.path, "evenodd");
            ctx.strokeStyle = "rgba(120,113,98,0.55)";
            ctx.lineWidth = 1.1 / scale;
            for (const a of this.worldAdmin1.byKey.values()) {
              if (a.country === fc) ctx.stroke(a.path);
            }
            ctx.restore();
          }
          ctx.restore();
        }
      }
      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }
    // 不聚焦 或 聚焦中国 → 走常规流程（聚焦中国时不画世界其他国家）

    // 全国尺度下：主图裁到 17.5°N，南海诸岛交给右下角小图。
    // 不裁的话同一批岛礁会同时出现在主图和小图里，像重影。
    // 什么时候该有小图：画面足够宽（看得出是全国）且底边已经伸到南海纬度带。
    // 用 zoom 判断不行——A4 竖版图版的 zoom 比屏幕高，但画面同样是全国。
    const pxPerDeg = (256 * Math.pow(2, this.zoom)) / 360;
    const spanLng = this.w / pxPerDeg;
    const bottomLat = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / Math.pow(2, this.zoom), 0);
    const showInset =
      this.plugin.settings.outlineInset !== false &&
      !this.currentWorld &&
      spanLng > 45 &&
      spanLng < 120 && // 世界视角（跨度几百上千度）不裁，否则整条南半球被切掉
      bottomLat < 20 &&
      !fa && // 聚焦到省时不裁不出小图
      // 中国得真在画面里：跨 180° 后用最短差值判断，中心拖到太平洋时不出小图
      lngBoxVisible(this.center.lng, spanLng / 2, [
        o.boundsMain.minLng,
        o.boundsMain.minLat,
        o.boundsMain.maxLng,
        o.boundsMain.maxLat,
      ]);
    const cutY = oy + latToWorldY(17.5, 0) * scale;

    if (showInset) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.w, Math.max(0, Math.min(this.h, cutY)));
      ctx.clip();
    }

    // 详细度全关 = 真正的空白地图：只留底色，点和路线照画
    const lv0 = this.plugin.settings.outlineLevels;
    const anyLevel =
      lv0.continent || lv0.country || lv0.admin1 || lv0.admin2 || lv0.admin3;

    // 世界底：洲（陆地轮廓）与国（国界）。中国另有更精确的一套，画在它上面
    if (!this.currentWorld && !fc && (lv0.continent || lv0.country) && this.zoom <= 7) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        // 视口范围，用来裁剪 176 个国家（经度用最短差值，跨日界线的国家不误裁）
        const halfLng = this.w / 2 / pxPerDeg;
        const zs = Math.pow(2, this.zoom);
        const maxLat = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs, 0);
        const minLat = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs, 0);

        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = "#f8f6f0";
          ctx.fill(wd.land, "evenodd");

          if (lv0.continent) {
            ctx.strokeStyle = "#c9c2b4";
            ctx.lineWidth = 0.9 / scale;
            ctx.stroke(wd.land);
          }
          if (lv0.country) {
            ctx.strokeStyle = "rgba(150,142,126,0.55)";
            ctx.lineWidth = 0.8 / scale;
            for (const c of wd.countries) {
              const [, b, , y2] = c.box;
              if (!lngBoxVisible(this.center.lng, halfLng, c.box)) continue;
              if (y2 < minLat || b > maxLat) continue;
              ctx.stroke(c.path);
            }
          }
          ctx.restore();
        }
      }
    }

    if (anyLevel) {
      // 陆地
      for (const k of copies) {
        ctx.save();
        ctx.translate(ox + k * TILE * scale, oy);
        ctx.scale(scale, scale);
        ctx.lineJoin = "round";
        ctx.fillStyle = "#f8f6f0";
        ctx.fill(o.all, "evenodd");
        ctx.restore();
      }
    }

    if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);

    // 边界：按「详细度」开关决定画哪几层
    for (const k of copies) {
      ctx.save();
      ctx.translate(ox + k * TILE * scale, oy);
      ctx.scale(scale, scale);
      ctx.lineJoin = "round";

      if (lv.admin1) {
        ctx.strokeStyle = "rgba(150,142,126,0.42)";
        ctx.lineWidth = 0.7 / scale;
        for (const p of o.provinces) ctx.stroke(p.path);
      }

      // 县级：按省分块 + 视口裁剪，只画看得见的省
      if (lv.admin3 && this.zoom >= 7) {
        if (!this.admin3 && !this.admin3Loading) void this.ensureAdmin3();
        if (this.admin3) {
          const halfLng3 = this.w / 2 / pxPerDeg;
          const zs3 = Math.pow(2, this.zoom);
          const maxLat3 = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs3, 0);
          const minLat3 = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs3, 0);
          ctx.strokeStyle = "rgba(150,142,126,0.22)";
          ctx.lineWidth = 0.5 / scale;
          for (const pr of this.admin3) {
            const [, b, , y2] = pr.box;
            if (!lngBoxVisible(this.center.lng, halfLng3, pr.box)) continue;
            if (y2 < minLat3 || b > maxLat3) continue;
            ctx.stroke(pr.path);
          }
        }
      }

      // 市级：数据按需下载；缩放小于 5.5 时画了也是糊成一团，直接跳过
      if (lv.admin2 && this.zoom >= 5.5) {
        if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
        if (this.admin2) {
          ctx.strokeStyle = "rgba(150,142,126,0.28)";
          ctx.lineWidth = 0.6 / scale;
          ctx.stroke(this.admin2.path);
        }
      }

      // 海岸线：开「国」时加粗；只开「省」时细描（否则陆地悬空）；全关不画
      if (lv.country) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3.4 / scale;
        ctx.stroke(o.country);
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.7 / scale;
        ctx.stroke(o.country);
      } else if (lv.admin1) {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1 / scale;
        ctx.stroke(o.country);
      }
      ctx.restore();
    }

    if (lv.admin1 && this.plugin.settings.outlineLabels) this.drawProvinceLabels(ctx);

    if (showInset) ctx.restore();

    // 比例尺在裁剪之外，否则会被一起裁掉；画了南海小图就让到右边，别和小图打架
    if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx, showInset);

    // 南海诸岛小图：主图裁掉的部分在这里完整出现（国标要求南海必须在图上）
    if (showInset && lv.country) drawSouthSeaInset(ctx, o, this.w, this.h);

    this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
  }

  /** 球模式：整颗地球（正交投影）。center/zoom 与平面同语义——
   *  R = 256·2^z/2π，相机正下方的地面尺度与 Mercator 一致，第三期做
   *  球↔平面自动过渡时不需要在切换瞬间修正相机。 */
  private drawGlobe(ctx: CanvasRenderingContext2D) {
    const cam = this.globeCam();

    const o = this.outline;
    if (!o) {
      void this.ensureOutline();
      ctx.fillStyle = "#8b9098";
      ctx.font = "13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("轮廓数据加载中…", this.w / 2, this.h / 2);
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }

    const lv = this.plugin.settings.outlineLevels;
    const focus = this.plugin.settings.focus;
    const fc = focus.country;
    const fa = focus.admin1;

    // 聚焦到省：只画它（连国家都不画），与平面模式同一套语义
    if (fa) {
      const prov = o.provinces.find((p) => p.name === fa);
      const foreign = fc && fc !== "中国" ? this.worldAdmin1?.byKey.get(`${fc}/${fa}`) : undefined;
      const rings = prov?.rings ?? foreign?.rings;
      if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);
      if (rings) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of rings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        ctx.stroke();
        ctx.restore();
      }
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }

    // 聚焦到外国：只画这个国家（球上没有「国界单独一份」的预烘焙，逐环保留）
    if (fc && fc !== "中国") {
      const c = this.world?.byName.get(fc);
      if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);
      if (c) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of c.rings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        ctx.stroke();
        if (lv.admin1 && this.worldAdmin1) {
          ctx.strokeStyle = "rgba(120,113,98,0.55)";
          ctx.lineWidth = 1.1;
          for (const a of this.worldAdmin1.byKey.values()) {
            if (a.country !== fc) continue;
            ctx.beginPath();
            for (const ring of a.rings) traceGlobeRing(ctx, ring, cam);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
      this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
      return;
    }

    // 世界陆地（洲/国两级）：zoom 大了中国那套更精确，盖在上面
    if ((lv.continent || lv.country) && this.zoom <= 7) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        ctx.save();
        ctx.fillStyle = "#f8f6f0";
        ctx.beginPath();
        for (const ring of wd.landRings) traceGlobeRing(ctx, ring, cam);
        ctx.fill("evenodd");
        if (lv.continent) {
          ctx.strokeStyle = "#c9c2b4";
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
        if (lv.country) {
          ctx.strokeStyle = "rgba(150,142,126,0.55)";
          ctx.lineWidth = 0.8;
          for (const c of wd.countries) {
            if (!globeBoxVisible(cam, c.box)) continue;
            ctx.beginPath();
            for (const ring of c.rings) traceGlobeRing(ctx, ring, cam);
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // 中国陆地（国界环 evenodd：大陆 + 岛屿 + 南海诸岛）
    if (lv.country || lv.admin1 || lv.admin2 || lv.admin3) {
      ctx.save();
      ctx.fillStyle = "#f8f6f0";
      ctx.beginPath();
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
      ctx.fill("evenodd");
      ctx.restore();
    }

    if (this.plugin.settings.outlineGraticule) this.drawGlobeGraticule(ctx, cam);

    // 省界
    if (lv.admin1) {
      ctx.save();
      ctx.strokeStyle = "rgba(150,142,126,0.42)";
      ctx.lineWidth = 0.7;
      ctx.lineJoin = "round";
      for (const p of o.provinces) {
        ctx.beginPath();
        for (const ring of p.rings) traceGlobeRing(ctx, ring, cam);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 市界：与平面同一缩放门槛（5.5），球面深层缩放也不再缺界
    if (lv.admin2 && this.zoom >= 5.5) {
      if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
      if (this.admin2) {
        ctx.save();
        ctx.strokeStyle = "rgba(150,142,126,0.28)";
        ctx.lineWidth = 0.6;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of this.admin2.rings) traceGlobeRing(ctx, ring, cam);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 海岸线：开「国」加粗，只开「省」细描（陆地不悬空）；全关不画
    if (lv.country || lv.admin1) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.beginPath();
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
      if (lv.country) {
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 3.4;
        ctx.stroke();
        ctx.strokeStyle = "#8d8474";
        ctx.lineWidth = 1.7;
      } else {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1;
      }
      ctx.stroke();
      ctx.restore();
    }

    if (lv.admin1 && this.plugin.settings.outlineLabels) this.drawProvinceLabels(ctx);

    this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
  }

  /** 球面经纬网：与平面那套（直线、10°）不同，按 30° 采样成折线，过地平线自然断开 */
  private drawGlobeGraticule(ctx: CanvasRenderingContext2D, cam: GlobeCam) {
    ctx.save();
    ctx.strokeStyle = "rgba(118,114,102,0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    globeGraticule(ctx, cam);
    ctx.stroke();
    ctx.restore();
  }

  /** 每 10° 一条，极淡 */
  /** 覆盖物都只要「尺寸 + 投影」，实现放 overlay.ts，网页版图志也能复用 */
  private frame(): ViewFrame {
    return {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      project: (lng: number, lat: number) => this.project({ gLng: lng, gLat: lat } as any),
    };
  }

  private drawGraticule(ctx: CanvasRenderingContext2D) {
    paintGraticule(ctx, this.frame());
  }
  /** 省名：按面积从大到小放，放不下就跳过 */
  private drawProvinceLabels(ctx: CanvasRenderingContext2D) {
    const o = this.outline;
    if (!o) return;
    paintLabels(ctx, this.frame(), o.provinces, {
      dim: this.player?.playing ? 0.3 : 1,
      markers: this.plugin.index.visible(this.hidden),
    });
  }
  /** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */
  private drawScaleBar(ctx: CanvasRenderingContext2D, alignRight = false) {
    paintScaleBar(ctx, this.frame(), this.center.lat, alignRight);
  }
  private drawMarkers(ctx: CanvasRenderingContext2D) {
    const places = this.plugin.index.visible(this.hidden);
    this.lastMarkerInfo = {
      mode: places.length ? "idle" : "empty",
      drawn: 0,
      clusters: 0,
      tier: 0,
      ungrouped: 0,
    };
    this.bubbles = [];
    if (places.length === 0) return;

    const tier = this.effectiveTier(places);
    this.lastMarkerInfo.tier = tier;
    // 两种情况不聚合：
    //   播放中——气泡里的数字每帧都在变，跳动比聚合更刺眼
    //   按年代过滤——此时"谁活着谁死了"本身就是信息，一个气泡全吞了
    if (tier === 0 || this.player?.playing || this.year != null) {
      this.lastMarkerInfo.mode = "point";
      for (const p of places) {
        // 静态图版按「当年是否存世」判断，不沿用出现/消失动画：
        // 208 年的事件不该因为「正在淡入」而在 208 年的图版上消失
        if (this.stillExport && this.year != null && !this.aliveAt(p, this.year)) continue;
        this.drawPoint(ctx, p, this.project(p));
      }
      return;
    }
    this.lastMarkerInfo.mode = "group";
    this.drawGroups(ctx, places, tier);
  }

  /** 取该地点在当前 playhead 下的动画属性：presence（透明度/缩放）与 emphasis（光环）混合 */
  private propsFor(p: Place): AnimProps {
    if (this.stillExport) return NEUTRAL; // 图版是全强度静态渲染
    const out = this.propsA;
    const y = this.year;
    if (y == null || !Number.isFinite(y) || !this.timeMap) return blend(out);
    const tr = this.trackFor(p);
    const em = this.emphasisFor(p);
    if (!tr && !em) return blend(out);

    const pres = this.propsB;
    if (tr) sampleTrack(tr, y, pres);
    else Object.assign(pres, NEUTRAL);

    const emph = this.propsC;
    if (em) sampleTrack(em, y, emph);
    else Object.assign(emph, NEUTRAL);

    return blend(out, pres, emph);
  }

  /** 饱和度：1 原色，0 全灰 */
  private satColor(hex: string, sat: number): string {
    return desaturate(hex, sat);
  }

  private drawPoint(ctx: CanvasRenderingContext2D, p: Place, s: ScreenPoint) {
    // 球模式背面点不画（平面模式 visible 恒 true，不受影响）
    if (s.visible === false) return;
    if (s.x < -20 || s.y < -20 || s.x > this.w + 20 || s.y > this.h + 20) return;

    const isDragging = this.draggingPlace && this.draggingPlace.id === p.id && this.dragCoord;
    const dragged = isDragging ? this.project({ gLng: this.dragCoord!.lng, gLat: this.dragCoord!.lat }) : null;
    if (isDragging && (!dragged || dragged.visible === false)) return; // 拖到球背面：松手再处理
    const pos = dragged ?? s;

    const a: AnimProps = this.propsFor(p);
    const alpha = isDragging ? 1 : a.opacity;
    // 已经完全淡出就别画了，省下每帧几十次路径操作
    if (alpha <= 0.004) return;

    // 图标：frontmatter 显式指定的永远生效；按图层推导的受设置开关控制
    const iconName =
      p.icon && iconPath(p.icon) ? p.icon : this.plugin.settings.markerIcons ? iconForLayer(p.layer) : "";

    const drew = drawMarker(ctx, {
      x: pos.x,
      y: pos.y,
      color: desaturate(this.colorOf(p.layer), a.saturate),
      alpha,
      scale: a.scale,
      lift: a.lift,
      aura: a.aura,
      auraAlpha: a.auraAlpha,
      weight: p.weight ?? 1,
      icon: iconName ? iconPath(iconName) : null,
      selected: !!(this.selected && this.selected.id === p.id),
      dragging: !!isDragging,
      auraEnabled: !this.player?.degraded,
    });
    if (drew) this.lastMarkerInfo.drawn++;
  }
  /** 按层级分段聚合：同省的合成一个带名字的气泡 */
  private drawGroups(ctx: CanvasRenderingContext2D, places: Place[], tier: number) {
    const y = this.year;
    const groups = new Map<string, Place[]>();
    const rest: Place[] = [];

    for (const p of places) {
      const k = this.seg(p, tier);
      if (!k) {
        rest.push(p);
        continue;
      }
      const arr = groups.get(k) || [];
      arr.push(p);
      groups.set(k, arr);
    }

    for (const [key, arr] of groups) {
      let sx = 0;
      let sy = 0;
      let nVis = 0;
      for (const p of arr) {
        const s = this.project(p);
        if (s.visible === false) continue; // 球模式背面成员不拉气泡中心
        sx += s.x;
        sy += s.y;
        nVis++;
      }
      if (nVis === 0) continue; // 全组都在背面：不画
      const cx = sx / nVis;
      const cy = sy / nVis;

      if (arr.length === 1) {
        this.drawPoint(ctx, arr[0], { x: cx, y: cy });
        continue;
      }

      // 聚合气泡：按成员的可见度算——全灰影的组不再抢眼，但还看得见
      let op = 0;
      let n = 0;
      const aliveArr: Place[] = [];
      for (const q of arr) {
        const o = this.opacityAt(q, y);
        if (o > op) op = o;
        if (o > 0.5) {
          n++;
          aliveArr.push(q);
        }
      }
      if (op <= 0.004) continue;

      // 主色：取存活数量最多的图层
      const counts = new Map<string, number>();
      for (const p of n > 0 ? aliveArr : arr) counts.set(p.layer, (counts.get(p.layer) || 0) + 1);
      let layer = arr[0].layer;
      let best = 0;
      for (const [k, v] of counts) {
        if (v > best) {
          best = v;
          layer = k;
        }
      }
      const color = this.colorOf(layer);

      const r = Math.min(26, 11 + Math.sqrt(Math.max(1, n)) * 3.2);
      ctx.save();
      ctx.globalAlpha = op;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = n > 0 ? "rgba(255,255,255,0.9)" : "rgba(150,148,142,0.25)";
      ctx.fill();
      ctx.lineWidth = n > 0 ? 1.2 : 1;
      ctx.strokeStyle = n > 0 ? this.hexA(color, 0.9) : "rgba(150,148,142,0.5)";
      ctx.stroke();

      ctx.fillStyle = n > 0 ? color : "rgba(90,90,88,0.75)";
      ctx.font = `600 ${Math.min(12, r * 0.92)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // 有活的报活数；全灭才报总数（之前写成 max，等于永远显示总数）
      ctx.fillText(String(n > 0 ? n : arr.length), cx, cy + 0.5);

      // 组名放在气泡下方，带白色描边保证在任何底图上都读得清
      ctx.font = "500 12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(255,255,255,0.92)";
      ctx.strokeText(key, cx, cy + r + 3);
      ctx.fillStyle = n > 0 ? "#2c2c2a" : "rgba(90,90,88,0.8)";
      ctx.fillText(key, cx, cy + r + 3);
      ctx.restore();

      this.bubbles.push({ x: cx, y: cy, r, key, places: arr });
      this.lastMarkerInfo.drawn++;
    }

    for (const p of rest) this.drawPoint(ctx, p, this.project(p));
    this.lastMarkerInfo.clusters = this.bubbles.length;
    this.lastMarkerInfo.ungrouped = rest.length;
  }

  private drawHud(ctx: CanvasRenderingContext2D) {
    // 逐帧导出：不画角标、不改 DOM，成片更干净
    if (this.exportingFrames) return;
    const n = this.plugin.index.visible(this.hidden).length;
    const yearPart = this.year == null ? "" : ` · ${this.yearText(this.year)}`;
    const t = this.lastTileInfo;
    const offline = t.drawn === 0 && t.missing > 0 ? " · 底图离线" : "";
    const basePart =
      this.currentWorld || this.basemap === "outline"
        ? ""
        : ` · 瓦片 ${t.drawn}/${t.drawn + t.missing}${offline}`;
    this.hudEl.setText(`${n} 个地点${yearPart} · 缩放 ${this.zoom.toFixed(1)}${basePart}`);
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    if (this.renderingPlate) return;
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    const credit = this.currentWorld
      ? `方舆 · ${this.currentWorld}`
      : this.basemap === "outline"
      ? "边界数据 DataV.GeoAtlas · 方舆"
      : "© 高德地图 · 方舆";
    ctx.fillText(credit, 10, this.h - 6);
  }

  private hexA(hex: string, a: number) {
    return withAlpha(hex, a);
  }

  // ---------- 交互 ----------

  private bindEvents() {
    const c = this.canvas;

    c.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const rect = c.getBoundingClientRect();
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);

      this.dragging = true;
      this.moved = false;
      this.lastPointer = { x: ev.clientX, y: ev.clientY };
      this.dragMode = hit ? "place" : "pan";
      this.draggingPlace = hit;
      this.dragCoord = hit ? { lat: hit.gLat, lng: hit.gLng } : null;
      c.setPointerCapture(ev.pointerId);
      c.addClass("is-dragging");
    });

    c.addEventListener("pointermove", (ev: PointerEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;

      if (!this.dragging) {
        // 悬停在标记上时给个抓手提示
        const over = this.hitTest(mx, my);
        c.toggleClass("is-over-marker", !!over);
        return;
      }

      const dx = ev.clientX - this.lastPointer.x;
      const dy = ev.clientY - this.lastPointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.moved = true;
      if (this.moved) this.interactions++;
      this.lastPointer = { x: ev.clientX, y: ev.clientY };

      if (this.dragMode === "place" && this.draggingPlace) {
        // 拖标记：只改临时坐标，松手才写库
        const p = this.unproject(mx, my);
        if (!p) return; // 球模式拖出球面外：没有地理意义，忽略
        this.dragCoord = { lat: p.lat, lng: p.lng };
        this.hudEl.setText(
          `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)} · 松手写回笔记`
        );
        this.invalidate();
        return;
      }

      if (this.globeActive) {
        // 球模式拖拽 = 旋转相机（内容跟手，和平面拖拽同一手感）
        const c = rotateCamera(this.center, dx, dy, globeRadius(this.zoom));
        this.center = { lng: c.lng, lat: c.lat };
        this.invalidate();
        return;
      }

      const z = Math.round(this.zoom);
      const scale = Math.pow(2, this.zoom - z);
      const wx = lngToWorldX(this.center.lng, z) - dx / scale;
      const wy = latToWorldY(this.center.lat, z) - dy / scale;
      // 归一化经度：向东拖过 180° 中心落到 -179°，地图继续而不是撞到边界
      this.center = { lng: wrapLng(worldXToLng(wx, z)), lat: worldYToLat(wy, z) };
      this.invalidate();
    });

    const end = (ev: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;
      c.removeClass("is-dragging");
      try {
        c.releasePointerCapture(ev.pointerId);
      } catch (e) {
        /* ignore */
      }

      if (this.dragMode === "place" && this.draggingPlace && this.dragCoord && this.moved) {
        void this.commitPlaceCoord(this.draggingPlace, this.dragCoord.lat, this.dragCoord.lng);
        this.dragMode = "none";
        this.draggingPlace = null;
        this.dragCoord = null;
        return;
      }

      this.dragMode = "none";
      this.draggingPlace = null;
      this.dragCoord = null;
      if (!this.moved) this.handleClick(ev);
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);

    c.addEventListener("contextmenu", (ev: MouseEvent) => {
      ev.preventDefault();
      const rect = c.getBoundingClientRect();
      const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
      if (!p) return; // 球模式点在球面外：不给菜单
      // 图片世界直接用平面坐标；真实地理反算回 WGS-84，避免显示火星坐标
      let lat = p.lat;
      let lng = p.lng;
      if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);

      const menu = new Menu();
      menu.addItem((i) =>
        i
          .setTitle("在此新建地点")
          .setIcon("map-pin")
          .onClick(() => this.openNewPlaceModal(lat, lng))
      );
      menu.addItem((i) =>
        i
          .setTitle("复制坐标")
          .setIcon("clipboard")
          .onClick(() => {
            void navigator.clipboard.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
            new Notice("已复制坐标");
          })
      );
      menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    });

    c.addEventListener(
      "wheel",
      (ev: WheelEvent) => {
        ev.preventDefault();
        const rect = c.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        const before = this.unproject(mx, my);
        const dz = -ev.deltaY * 0.0022;
        this.interactions++;
        this.zoom = clamp(this.zoom + dz, this.minZoom, this.maxZoom);
        const after = this.unproject(mx, my);
        // 光标下的地理点不动：经度偏移走最短差值，跨日界线缩放不会跳一圈
        // （球模式光标在球面外时 before/after 为 null，跳过校正只缩放）
        if (before && after) {
          this.center = {
            lng: wrapLng(this.center.lng + deltaLng(after.lng, before.lng)),
            lat: this.center.lat + (before.lat - after.lat),
          };
        }
        this.invalidate();
      },
      { passive: false }
    );

    c.addEventListener("dblclick", (ev: MouseEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const p = this.unproject(mx, my);
      if (!p) return; // 球模式双击在球面外：不飞
      this.animateTo(p, clamp(this.zoom + 1.4, this.minZoom, this.maxZoom), 260);
    });
  }

  private hitTest(mx: number, my: number): Place | null {
    if (this.bubbles.length > 0 || this.effectiveTier(this.plugin.index.visible(this.hidden)) > 0) return null;
    const places = this.plugin.index.visible(this.hidden);
    let best: Place | null = null;
    let bestD = 13;
    for (const p of places) {
      const s = this.project(p);
      if (s.visible === false) continue; // 球模式背面点不参与拾取
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private handleClick(ev: PointerEvent) {
    const rect = this.canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;

    // 先判气泡：点省份就钻进去
    const bubble = this.bubbles.find((b) => Math.hypot(b.x - mx, b.y - my) <= b.r + 4);
    if (bubble) {
      this.fitToPlaces(bubble.places);
      return;
    }

    const hit = this.hitTest(mx, my);
    if (!hit && this.pinned) return; // 钉住时点空白不丢预览
    this.select(hit);
  }

  select(p: Place | null) {
    this.selected = p;
    this.invalidate();
    if (!p) {
      this.previewEl.empty();
      return;
    }
    void this.renderPreview(p);
  }

  /** 逐个浏览：飞到下一个地点并选中 */
  private cursor = -1;
  flyNext(): string | null {
    const places = this.plugin.index.visible(this.hidden);
    if (places.length === 0) return null;
    this.cursor = (this.cursor + 1) % places.length;
    const p = places[this.cursor];
    this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(11.5, this.zoom), 460);
    this.select(p);
    return p.title;
  }

  private async renderPreview(p: Place) {
    const el = this.previewEl;
    el.empty();

    const head = el.createDiv({ cls: "fy-preview-head" });
    const dot = head.createDiv({ cls: "fy-dot" });
    dot.style.background = this.colorOf(p.layer);
    head.createSpan({ cls: "fy-preview-title", text: p.label || p.title });

    const chips = el.createDiv({ cls: "fy-chips" });
    chips.createSpan({ cls: "fy-chip", text: p.layer });
    if (p.label && p.label !== p.title) chips.createSpan({ cls: "fy-chip", text: `来自《${p.title}》` });
    if (p.hierarchy) chips.createSpan({ cls: "fy-chip", text: p.hierarchy });
    if (p.start != null) {
      chips.createSpan({ cls: "fy-chip", text: formatSpan(p.start, p.end) });
    }
    chips.createSpan({ cls: "fy-chip fy-chip-mono", text: `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` });
    if (p.crs === "gcj02") chips.createSpan({ cls: "fy-chip", text: "GCJ-02" });
    if (this.year != null) {
      const alive = this.aliveAt(p, this.year);
      chips.createSpan({
        cls: alive ? "fy-chip fy-chip-ok" : "fy-chip fy-chip-dim",
        text: alive ? `${this.yearText(this.year)}时存在` : `${this.yearText(this.year)}时尚不存在`,
      });
    }

    const body = el.createDiv({ cls: "fy-preview-body markdown-rendered" });
    const file = this.app.vault.getAbstractFileByPath(p.path);
    if (file instanceof TFile) {
      const raw = await this.app.vault.cachedRead(file);
      const text = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
      await MarkdownRenderer.render(this.app, text, body, p.path, this);
    }

    const actions = el.createDiv({ cls: "fy-preview-actions" });
    const open = actions.createEl("button", { cls: "fy-btn", text: "打开笔记" });
    open.onclick = () => {
      if (file instanceof TFile) void this.app.workspace.getLeaf(true).openFile(file);
    };
    const focus = actions.createEl("button", { cls: "fy-btn", text: "居中" });
    focus.onclick = () => this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 11), 320);
    const pin = actions.createEl("button", {
      cls: this.pinned ? "fy-btn is-active" : "fy-btn",
      text: this.pinned ? "已钉住" : "钉住",
    });
    pin.onclick = () => {
      this.pinned = !this.pinned;
      pin.setText(this.pinned ? "已钉住" : "钉住");
      pin.toggleClass("is-active", this.pinned);
    };
  }

  // ---------- 编辑 ----------

  private openNewPlaceModal(lat: number, lng: number) {
    const layers = this.plugin.index.stats.layers.map((l) => l.name);
    const coordText = this.currentWorld
      ? `${((lngToWorldX(lng, 0) / TILE) * 100).toFixed(1)}%, ${((latToWorldY(lat, 0) / TILE) * 100).toFixed(1)}%`
      : undefined;
    new NewPlaceModal(this.app, {
      lat,
      lng,
      coordText,
      layers,
      defaultLayer: this.plugin.settings.defaultLayer || layers[0] || "未分类",
      onSubmit: (d) => void this.createPlace(lat, lng, d),
    }).open();
  }

  private async createPlace(lat: number, lng: number, d: NewPlaceData) {
    const folder = (this.plugin.settings.newNoteFolder || "地图场景").replace(/\/$/, "");
    if (folder && !(await this.app.vault.adapter.exists(folder))) {
      await this.app.vault.adapter.mkdir(folder);
    }
    const safe = d.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "未命名地点";
    let path = folder ? `${folder}/${safe}.md` : `${safe}.md`;
    let i = 2;
    while (await this.app.vault.adapter.exists(path)) {
      path = folder ? `${folder}/${safe} ${i++}.md` : `${safe} ${i++}.md`;
    }

    const lines: string[] = ["---", "类型: 地点"];
    if (this.currentWorld) {
      const px = (lngToWorldX(lng, 0) / TILE) * 100;
      const py = (latToWorldY(lat, 0) / TILE) * 100;
      lines.push(`世界: ${this.currentWorld}`, `位置: ${px.toFixed(1)}%, ${py.toFixed(1)}%`);
    } else {
      lines.push(`坐标: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
    }
    lines.push(`图层: ${d.layer}`);
    if (d.hierarchy) lines.push(`层级: ${d.hierarchy}`);
    if (d.exists) lines.push(`存在: ${d.exists}`);
    lines.push("---", "", "");
    await this.app.vault.create(path, lines.join("\n"));

    await new Promise((r) => window.setTimeout(r, 260));
    await this.plugin.rebuildIndex();

    const created = this.plugin.index.places.find((p) => p.path === path);
    if (created) {
      this.select(created);
      this.animateTo({ lng: created.gLng, lat: created.gLat }, Math.max(this.zoom, 12), 320);
    }
    new Notice("已创建：" + path);
  }

  /** 命令面板用：在真实地理与自定义世界之间轮换 */
  cycleWorld() {
    const ids = ["", ...(this.plugin.settings.worlds || []).map((w) => w.id)];
    const i = ids.indexOf(this.currentWorld);
    const next = ids[(i + 1) % ids.length];
    const sel = this.contentEl.querySelector(".fy-world-select") as HTMLSelectElement | null;
    if (sel) sel.value = next;
    this.setWorld(next);
    new Notice("方舆：底图 → " + (next || "真实地理"));
  }

  /** 切换底图世界：空字符串 = 真实地理 */
  setWorld(id: string) {
    this.currentWorld = id;
    this.plugin.index.activeWorld = id;
    this.worldImage = null;
    this.didFit = false;
    this.selected = null;
    this.previewEl.empty();
    this.refresh();
    if (id) this.fitWorld();
    void this.loadWorldImage();
  }

  /** 设置里改底图模式后调用 */
  applyBasemapMode() {
    const next = this.plugin.settings.basemapMode || "outline";
    if (next === this.basemap) {
      // 图面开关变了也要重画
      this.invalidate();
      return;
    }
    this.basemap = next;
    if (next === "outline") void this.ensureOutline();
    this.syncBaseBtn();
    this.invalidate();
  }

  /** 设置面板用：注入/清空市级边界（下载或清缓存后调用） */
  setAdmin2(data: Admin2Data | null) {
    this.admin2 = data;
    this.invalidate();
  }

  /** 设置面板用：注入/清空县级边界 */
  setAdmin3(list: Admin3Province[] | null) {
    this.admin3 = list;
    this.invalidate();
  }

  /** 首次点亮「县」时联网拉一次（约 1 + 34 + 330 次请求），之后走磁盘缓存 */
  private async ensureAdmin3() {
    if (this.admin3 || this.admin3Loading) return;
    this.admin3Loading = true;
    const cached = await readAdmin3Cache(this.app);
    if (cached) {
      this.admin3 = cached;
      this.admin3Loading = false;
      this.invalidate();
      return;
    }
    const n = new Notice("方舆：首次使用县级边界，正在下载（约 10MB，几分钟）…", 0);
    const list = await fetchChinaAdmin3(this.app, (d, t) =>
      n.setMessage(`方舆：下载县级边界 ${d}/${t}`)
    );
    n.hide();
    this.admin3Loading = false;
    if (list) {
      this.admin3 = list;
      this.invalidate();
    } else {
      new Notice("方舆：县级边界下载失败，检查网络后重试");
    }
  }

  /** 首次点亮「市」时联网拉一次，之后走磁盘缓存 */
  async ensureWorldAdmin1ForTest() {
    await this.ensureWorldAdmin1();
  }

  private async ensureAdmin2() {
    if (this.admin2 || this.admin2Loading) return;
    this.admin2Loading = true;
    const cached = await readAdmin2Cache(this.app);
    if (cached) {
      this.admin2 = cached;
      this.admin2Loading = false;
      this.invalidate();
      return;
    }
    const n = new Notice("方舆：首次使用市级边界，正在下载（约 4MB）…", 0);
    const path = await fetchChinaAdmin2(this.app, (d, t) => n.setMessage(`方舆：下载市级边界 ${d}/${t}`));
    n.hide();
    this.admin2Loading = false;
    if (path) {
      this.admin2 = path;
      this.invalidate();
    } else {
      new Notice("方舆：市级边界下载失败，检查网络后重试");
    }
  }

  private async ensureWorld() {
    if (this.world || this.worldLoading) return;
    this.worldLoading = true;
    this.world = await loadWorldOutline(this.app);
    this.worldLoading = false;
    this.invalidate();
  }

  private async ensureOutline() {
    if (this.outline) return;
    this.outline = await loadOutline(this.app);
    if (!this.outline) {
      new Notice("方舆：轮廓数据缺失（data/china-outline.json）");
      this.invalidate();
      return;
    }
    // 轮廓就绪后按中国重新取景（此前 fitAll 拿不到边界）
    if (!this.currentWorld && this.basemap === "outline") this.fitAll(false);
    this.invalidate();
  }

  /** 聚焦第一级：不聚焦 / 中国 / 世界各国 */
  syncFocusCountryOptions() {
    const sel = this.focusCountrySel;
    if (!sel) return;
    sel.empty();
    sel.createEl("option", { value: "", text: "聚焦：全图" });
    sel.createEl("option", { value: "中国", text: "中国" });
    const names = (this.world?.countries || []).map((c) => c.name).sort((a, b) => a.localeCompare(b, "zh"));
    for (const n of names) sel.createEl("option", { value: n, text: n });
    sel.value = this.plugin.settings.focus.country || "";
  }

  /** 聚焦第二级：聚焦国家的一级行政区；不聚焦国家时没有意义 */
  syncFocusAdmin1Options() {
    const sel = this.focusAdmin1Sel;
    if (!sel) return;
    const fc = this.plugin.settings.focus.country;
    sel.empty();
    sel.createEl("option", { value: "", text: fc ? "全部" : "先选国家" });
    if (!fc) {
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    if (fc === "中国") {
      for (const p of this.outline?.provinces || []) sel.createEl("option", { value: p.name, text: p.name });
    } else if (this.worldAdmin1) {
      const names: string[] = [];
      for (const a of this.worldAdmin1.byKey.values()) if (a.country === fc) names.push(a.name);
      names.sort((a, b) => a.localeCompare(b, "zh"));
      for (const n of names) sel.createEl("option", { value: n, text: n });
    }
    sel.value = this.plugin.settings.focus.admin1 || "";
  }

  /** 聚焦变化后取景到对应范围 */
  /** 聚焦变化后取景到对应范围 */
  fitToFocus() {
    const { country, admin1 } = this.plugin.settings.focus;
    const corners = (b: [number, number, number, number]) =>
      this.fitToPlaces(
        [
          { gLat: b[1], gLng: b[0] },
          { gLat: b[3], gLng: b[2] },
        ] as any,
        false
      );
    if (admin1) {
      const p = this.outline?.provinces.find((x) => x.name === admin1);
      if (p) return corners(p.box);
      const a = this.worldAdmin1?.byKey.get(`${country}/${admin1}`);
      if (a) return corners(a.box);
    }
    if (country === "中国") {
      const b = this.outline?.boundsMain;
      if (b) return corners([b.minLng, b.minLat, b.maxLng, b.maxLat]);
    }
    if (country) {
      const c = this.world?.byName.get(country);
      if (c) return corners(c.box);
    }
    this.fitAll(false);
  }

  private async ensureWorldAdmin1() {
    if (this.worldAdmin1) return;
    this.worldAdmin1 = await loadWorldAdmin1(this.app);
    this.syncFocusAdmin1Options();
  }

  /** 详细度按钮的亮灭与设置保持一致 */
  private syncLevelBtns() {
    const lv = this.plugin.settings.outlineLevels;
    for (const [key, b] of this.levelBtns) b.toggleClass("is-active", !!lv[key]);
  }

  /** 简图开关的亮灭与 basemap 保持一致 */
  private syncBaseBtn() {
    this.baseBtn?.toggleClass("is-active", this.basemap === "outline");
  }

  private setBasemap(mode: "outline" | "online") {
    this.basemap = mode;
    this.syncBaseBtn();
    this.plugin.settings.basemapMode = mode;
    void this.plugin.saveSettings();
    if (mode === "outline") void this.ensureOutline();
    this.invalidate();
  }

  /** 图片世界：让整张底图铺满视野 */
  fitWorld() {
    if (this.w === 0 || this.h === 0) this.resize();
    const target = Math.min(this.w, this.h) * 0.92;
    const z = clamp(Math.log2(Math.max(1, target) / TILE), 0, 8);
    this.animateTo({ lng: 0, lat: 0 }, z, 0);
  }

  private async loadWorldImage() {
    if (!this.currentWorld) {
      this.invalidate();
      return;
    }
    // 场景自带底图优先（包里的 `底图.png` 就是这种）；否则回落到插件设置里的世界
    const sw = this.plugin.index.sceneWorld;
    let imagePath: string | null = null;
    if (sw && sw.id === this.currentWorld && sw.image) {
      const dir = sw.source.split("/").slice(0, -1).join("/");
      imagePath = sw.image.includes("/") || !dir ? sw.image : `${dir}/${sw.image}`;
    } else {
      imagePath = this.plugin.settings.worlds.find((w) => w.id === this.currentWorld)?.image ?? null;
    }
    if (!imagePath) {
      this.invalidate();
      return;
    }
    try {
      const buf = await this.app.vault.adapter.readBinary(imagePath);
      this.worldImage = await createImageBitmap(new Blob([buf]));
    } catch (e) {
      new Notice("方舆：底图加载失败 → " + imagePath);
      this.worldImage = null;
    }
    this.invalidate();
  }

  /** 命令面板用的层级跳转 */
  setZoomLevel(z: number) {
    // 视图刚打开时 w 还是 0，先量一次
    if (this.w === 0 || this.h === 0) this.resize();
    // 不再按画布宽度兜底（worldFit）：世界窄于画布时按 360° 周期重复绘制，
    // 缩到「视角：地球」也是无缝的，不会两侧留灰边
    this.animateTo({ ...this.center }, clamp(z, this.minZoom, this.maxZoom), 380);
  }

  /** 按 `镜头:` 采样中心与缩放。没有镜头数据 / 关闭跟随时不动。
   *  只在镜头关键帧覆盖的年份区间内生效：超出后松开镜头，用户可自由查看其它年代。 */
  private applyCamera(y: number) {
    if (!this.cameraFollow) return;
    const hit = sampleCamera(this.plugin.index.camera, y, {
      minZoom: this.minZoom,
      maxZoom: this.maxZoom,
    });
    if (!hit) return;
    this.center = { lng: hit.lng, lat: hit.lat };
    this.zoom = hit.zoom;
  }
  /** 设定时间轴年份（null = 全部年代） */
  setYear(y: number | null) {
    // 用户把播放头拖出路线区间 → 路线播放结束，归还入/出点
    if (y != null && this.routeInOut && this.player) {
      const lo = this.player.inPoint ?? -Infinity;
      const hi = this.player.outPoint ?? Infinity;
      if (y < lo - 1e-9 || y > hi + 1e-9) {
        this.player.pause();
        this.stopPlay();
      }
    }
    if (y == null) this.stopPlay();
    this.year = y;
    if (y != null && this.player) this.player.seek(y, true);
    if (y != null) this.applyCamera(y);
    if (this.timeRange && y != null) this.timeRange.value = String(y);
    this.syncTimeBar();
    this.invalidate();
  }

  private async commitPlaceCoord(p: Place, gLat: number, gLng: number) {
    const file = this.app.vault.getAbstractFileByPath(p.path);
    if (!(file instanceof TFile)) return;

    // 图片世界：换算成底图上的百分比
    if (p.world) {
      const before = await this.app.vault.read(file);
      const px = lngToWorldX(gLng, 0) / TILE;
      const py = latToWorldY(gLat, 0) / TILE;
      const after = rewriteCoord(before, p, 0, 0, { x: px, y: py });
      if (!after) {
        new Notice("方舆：没找到「位置」字段，未写入");
        return;
      }
      await this.app.vault.modify(file, after);
      this.plugin.index.updateLocalWorld(p, px, py);
      this.select(p);
      new Notice(
        `已更新「${p.label || p.title}」：${(px * 100).toFixed(1)}%, ${(py * 100).toFixed(1)}% · Ctrl+Z 可撤销`
      );
      return;
    }

    // 显示坐标是 GCJ-02，按原坐标系写回
    let lat = gLat;
    let lng = gLng;
    if (p.crs === "wgs84") [lng, lat] = gcj02ToWgs84(gLng, gLat);

    const beforeLat = p.lat;
    const beforeLng = p.lng;

    const before = await this.app.vault.read(file);
    const after = rewriteCoord(before, p, lat, lng);
    if (!after) {
      new Notice("方舆：没找到坐标字段，未写入");
      return;
    }
    await this.app.vault.modify(file, after);
    this.plugin.index.updateLocal(p, lat, lng);
    this.plugin.recordEdit({
      path: p.path,
      source: { ...p.source },
      label: p.label,
      title: p.title,
      crs: p.crs,
      lat,
      lng,
      before: { lat: beforeLat, lng: beforeLng },
      after: { lat, lng },
      at: Date.now(),
    });
    this.select(p);
    new Notice(`已更新「${p.label || p.title}」：${lat.toFixed(5)}, ${lng.toFixed(5)} · Ctrl+Z 可撤销`);
  }

  /** 把当前年代的存在清单导出成一篇笔记 */
  async exportNarrative(): Promise<string | null> {
    if (this.year == null) {
      new Notice("方舆：先把时间轴拖到某一年，再导出");
      return null;
    }
    const y = this.year;
    const alive = this.plugin.index
      .visible(this.hidden)
      .filter((p) => this.aliveAt(p, y))
      .sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

    const lines: string[] = [
      "---",
      "标签:",
      "  - 方舆",
      "  - 叙事",
      `年代: ${y}`,
      `生成: ${new Date().toISOString().slice(0, 10)}`,
      "---",
      "",
      `# ${this.yearText(y)} · 当时存在的 ${alive.length} 处`,
      "",
    ];

    if (alive.length === 0) {
      lines.push("（这一年，地图上没有任何地点存在）");
    } else {
      lines.push("| 地点 | 层级 | 存续 | 笔记 |", "|---|---|---|---|");
      for (const p of alive) {
        const span = formatSpan(p.start, p.end) || "—";
        const link = p.path.replace(/\.md$/, "");
        lines.push(`| ${p.label || p.title} | ${p.hierarchy || "—"} | ${span} | [[${link}\\|${p.title}]] |`);
      }
    }
    lines.push("", "> 由方舆按时间轴导出，可直接改动。", "");

    const dir = (this.plugin.settings.screenshotFolder || "工作区").replace(/\/$/, "");
    if (dir && !(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}方舆-${y}年叙事.md`;
    await this.app.vault.adapter.write(path, lines.join("\n"));
    await this.app.workspace.openLinkText(path, "", false);
    return path;
  }

  /**
   * 导出「图版」：留白 + 标题 + 图例 + 出处。
   * 做法是先把地图按图版内框尺寸离屏重绘一遍（2×），而不是把屏幕截图放大。
   */
  async exportPlate(opts: { year?: number; title?: string; dir?: string } = {}): Promise<string> {
    const st = this.plugin.settings;
    // 简图模式：等轮廓就绪，否则图版里只有"加载中"
    // （要在排版之前等：全国图版要不要转横版，取决于当前是不是在看全国）
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) {
      await this.ensureOutline();
    }
    // 全国图版自动横版：中国是横向的，A4 竖版上下会空掉一半。
    // 场景图版仍按用户设置（设定集多为竖版）。
    const national = !this.plugin.index.scope && !this.currentWorld && this.basemap === "outline";
    const { W, H, M, mapX, mapY, mapW, mapH } = plateLayout({
      portrait: national ? false : !st.plateLandscape,
      legend: st.plateLegend,
    });
    // 批量导出按给定年份出图；画完必须还原，不能把屏幕上的时间轴带走
    const year = opts.year ?? this.year;
    const savedYear = this.year;
    if (opts.year !== undefined) this.year = opts.year;

    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(mapW * 2));
    off.height = Math.max(1, Math.round(mapH * 2));
    const octx = off.getContext("2d");
    if (!octx) throw new Error("无法创建离屏画布");

    const saveCtx = this.ctx;
    const saveW = this.w;
    const saveH = this.h;
    const saveDpr = this.dpr;
    const saveCenter = { ...this.center };
    const saveZoom = this.zoom;

    this.ctx = octx;
    this.w = mapW;
    this.h = mapH;
    this.dpr = 2;

    // 图版取景：优先按「全部可见地点」的范围框，这样同一场景的每一张图版
    // 尺度完全一致，横排拼进设定集不会一张大一张小；一个点都没有才退回整张轮廓
    // （轮廓含南海诸岛，纵向会被拉长，画面会空掉一半）。
    // 有范围（场景）时按点取景，一张图版画一个图志；
    // 全库图版按国界取景——按点取景会把新疆、西藏裁在画外，标题还写着「中国」。
    const vis = this.plugin.index.visible(this.hidden);
    if (national && this.outline) {
      const b = this.outline!.boundsMain ?? this.outline!.bounds;
      this.fitToPlaces(
        [
          { gLat: b.minLat, gLng: b.minLng } as any,
          { gLat: b.maxLat, gLng: b.maxLng } as any,
        ],
        false
      );
    } else if (vis.length) {
      this.fitToPlaces(vis, false);
    }

    this.renderingPlate = true;
    this.stillExport = true;
    this.draw();
    this.stillExport = false;
    this.renderingPlate = false;
    this.ctx = saveCtx;
    this.w = saveW;
    this.h = saveH;
    this.dpr = saveDpr;
    this.center = saveCenter;
    this.zoom = saveZoom;
    this.invalidate();

    const plate = document.createElement("canvas");
    plate.width = W;
    plate.height = H;
    const p = plate.getContext("2d");
    if (!p) throw new Error("无法创建图版画布");

    p.fillStyle = "#fbfaf6";
    p.fillRect(0, 0, W, H);
    p.drawImage(off, mapX, mapY, mapW, mapH);
    p.strokeStyle = "#cfc7b8";
    p.lineWidth = 1.5;
    p.strokeRect(mapX + 0.5, mapY + 0.5, mapW - 1, mapH - 1);

    const serif = PLATE_SERIF;
    const title = opts.title || this.currentWorld || "中国";
    p.textAlign = "left";
    p.textBaseline = "alphabetic";
    p.fillStyle = "#2f2b25";
    p.font = `500 54px ${serif}`;
    p.fillText(title, M, M + 62);

    const n = vis.filter((p) => year == null || this.aliveAt(p, year)).length;
    const sub = `${year == null ? "全部年代" : this.yearText(year)} · 存 ${n} 处`;
    p.fillStyle = "#8a8172";
    p.font = `24px ${serif}`;
    p.fillText(sub, M, M + 102);

    p.textAlign = "right";
    p.fillStyle = "#a89f8c";
    p.font = `20px ${serif}`;
    p.fillText("方舆 制", W - M, M + 62);

    if (st.plateLegend) {
      const ly = mapY + mapH + 58;
      p.textAlign = "left";
      p.font = `20px ${serif}`;
      let lx = M;
      for (const [name, color] of this.layerColors) {
        const tw = p.measureText(name).width;
        if (lx + 22 + tw > W - M) break;
        p.fillStyle = color;
        p.beginPath();
        p.arc(lx + 7, ly - 7, 7, 0, Math.PI * 2);
        p.fill();
        p.fillStyle = "#5f5a50";
        p.fillText(name, lx + 22, ly);
        lx += 22 + tw + 34;
      }
    }

    p.textAlign = "left";
    p.fillStyle = "#a89f8c";
    p.font = `17px ${serif}`;
    const credit = this.currentWorld
      ? "底图：自有图片"
      : this.basemap === "outline"
      ? "边界数据：DataV.GeoAtlas"
      : "底图：© 高德地图";
    p.fillText(`${credit} · ${new Date().toISOString().slice(0, 10)}`, M, H - M + 10);

    const buf = dataUrlPngBytes(plate.toDataURL("image/png"));

    const dir = (opts.dir ?? st.screenshotFolder ?? "工作区").replace(/\/$/, "");
    if (dir && !(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}${plateFileName(title, year)}`;
    await this.app.vault.adapter.writeBinary(path, buf.buffer as ArrayBuffer);
    if (opts.year !== undefined) {
      this.year = savedYear;
      this.syncTimeBar();
      this.invalidate();
    }
    return path;
  }

  /**
   * 批量导出图版：同一套版式，只换年份。
   *
   * 年份来自场景笔记的 `图版:`（`[184, 208, 234, 280]` 或 `每20年`）。
   * 版式由 plateLayout 固定，所以一组图拼进设定集时尺度和图例是对齐的。
   */
  async exportPlateBatch(opts: { years?: number[]; title?: string } = {}): Promise<string> {
    const years = opts.years ?? this.plugin.index.plateYears;
    if (!years || !years.length) {
      new Notice("方舆：没有可导出的年份 —— 在场景笔记里写 `图版: [184, 208, 234, 280]` 或 `图版: 每20年`");
      throw new Error("方舆：图版年份为空");
    }
    const src = this.plugin.index.sceneSource || this.plugin.index.plateSource;
    const title = opts.title || (src ? src.split("/").slice(-2, -1)[0] || "图版" : "图版");
    const base = (this.plugin.settings.screenshotFolder || "工作区").replace(/\/$/, "");
    const dir = `${base ? base + "/" : ""}方舆图版-${safeFileName(title)}-${stampNow()}`;

    const saved = this.year;
    let done = 0;
    try {
      for (const y of years) {
        await this.exportPlate({ year: y, title, dir });
        done++;
        this.hudEl?.setText(`图版 ${done}/${years.length} · ${this.yearText(y)}`);
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    } finally {
      this.year = saved;
      this.syncTimeBar();
      this.invalidate();
    }
    new Notice(`方舆：已导出 ${done} 张图版 → ${dir}`);
    return dir;
  }

  // ---------- 导出 ----------

  /**
   * 三期：固定步长导出 PNG 帧序列。
   *
   * 关键约束：
   *   - 时间按 TimeMap 的「播放秒」等步长采样，再映射回世界年（尊重分段速度/停顿）
   *   - 镜头、轨道、路线生长全部由世界年决定；流动相位固定为 0
   *   - 不依赖实时 rAF / Date.now，同一份配置在同一台机器上应得到相同帧
   *   - 在线底图会缺帧，只警告不阻塞；可复现导出请用简图或图片世界
   */
  async exportFrames(
    opts: { fps?: number; width?: number; height?: number; maxFrames?: number } = {}
  ): Promise<string> {
    let map = this.timeMap;
    if (!map) {
      // 视图刚打开、或索引还没就绪时，时间域可能尚未建立（updateTimeBounds 会提前 return）。
      // 导出是从命令面板直接进来的，没有「先动一下时间轴」这个前置动作，所以这里自愈一次。
      await this.plugin.index.rebuild();
      this.refresh();
      map = this.timeMap;
    }
    if (!map) {
      new Notice("方舆：还没有时间轴，先给笔记写 `存在:`");
      throw new Error("方舆：没有可用的时间轴");
    }

    const scene = this.plugin.index.sceneRange;
    const from = this.player?.inPoint ?? scene?.start ?? map.min;
    const to = this.player?.outPoint ?? scene?.end ?? map.max;
    if (!(to > from)) {
      new Notice("方舆：场景入点/出点无效，无法导出");
      throw new Error(`方舆：无效区间 ${from}..${to}`);
    }

    const p0 = map.playAt(from);
    const p1 = map.playAt(to);
    const plan = planFrames(Math.max(0, p1 - p0), opts.fps ?? 24, opts.maxFrames ?? 3600);
    if (plan.capped) {
      const actual = plan.offsets.length > 1 ? (plan.count - 1) / Math.max(1e-9, plan.offsets[plan.count - 1]) : 0;
      new Notice(`方舆：帧数超过上限，已压缩到 ${plan.count} 帧（约 ${actual.toFixed(1)} fps）`);
    }
    if (this.basemap === "online" && !this.currentWorld) {
      new Notice("方舆：在线底图逐帧导出可能缺块；要可复现请先切到简图或图片世界");
    }

    // 等底图资源就绪，避免第一帧是空白
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) await this.ensureOutline();
    if (this.currentWorld && !this.worldImage) await this.loadWorldImage();

    const W = Math.max(320, Math.round(opts.width ?? 1280));
    const H = Math.max(180, Math.round(opts.height ?? 720));

    // 停掉实时循环：导出期间画面只由本方法推进
    if (this.anim) {
      cancelAnimationFrame(this.anim);
      this.anim = 0;
    }
    this.stopFlow();
    this.stopLegacyPlay();
    this.player?.pause();

    const off = document.createElement("canvas");
    off.width = W;
    off.height = H;
    const octx = off.getContext("2d");
    if (!octx) throw new Error("方舆：无法创建离屏画布");

    // 保存现场
    const save = {
      ctx: this.ctx,
      w: this.w,
      h: this.h,
      dpr: this.dpr,
      center: { ...this.center },
      zoom: this.zoom,
      year: this.year,
      selected: this.selected,
      cameraFollow: this.cameraFollow,
      renderingPlate: this.renderingPlate,
      exportingFrames: this.exportingFrames,
      flowPhase: this.flowPhase,
      degraded: !!this.player?.degraded,
      lastFit: this.lastFit,
    };

    const st = this.plugin.settings;
    const base = (st.screenshotFolder || "工作区").replace(/\/$/, "");
    if (base && !(await this.app.vault.adapter.exists(base))) await this.app.vault.adapter.mkdir(base);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const folder = `${base ? base + "/" : ""}方舆帧-${stamp}`;
    if (!(await this.app.vault.adapter.exists(folder))) await this.app.vault.adapter.mkdir(folder);

    const years: number[] = [];
    const hashes: string[] = [];
    let written = 0;

    this.ctx = octx;
    this.w = W;
    this.h = H;
    this.dpr = 1;
    this.selected = null;
    this.cameraFollow = true;
    this.exportingFrames = true;
    this.renderingPlate = true;
    this.flowPhase = 0;
    // 降级是实时性能策略，不该影响成片；导出时一律按完整动效渲染
    if (this.player) this.player.degraded = false;

    try {
      // 取景必须是「由数据决定」，不能继承导出时视图恰好停在哪：
      // 镜头没覆盖整段区间时，先按可见地点做一次确定性的取景，
      // 否则两次导出会因为视图的亚像素漂移而帧帧不同。
      const cam = this.plugin.index.camera;
      const covered =
        cam.length > 0 && from >= cam[0].t - 0.5 && to <= cam[cam.length - 1].t + 0.5;
      if (!covered && !this.currentWorld) {
        const vis = this.plugin.index.visible(this.hidden);
        if (vis.length) this.fitToPlaces(vis, false);
      }

      for (let i = 0; i < plan.count; i++) {
        const year = map.worldAt(p0 + plan.offsets[i]);
        years.push(year);
        this.year = year;
        this.applyCamera(year);
        this.draw();

        const bytes = await canvasPngBytes(off);
        hashes.push(hashBytes(bytes));
        // canvasPngBytes 产出的 buffer 一定由 ArrayBuffer 支撑；TS 的 Uint8Array.buffer
        // 声明成 ArrayBufferLike（含 SharedArrayBuffer），这里按 writeBinary 的签名收窄。
        await this.app.vault.adapter.writeBinary(
          `${folder}/frame-${String(i + 1).padStart(5, "0")}.png`,
          bytes.buffer as ArrayBuffer
        );
        written++;

        if (i % 8 === 0) {
          this.hudEl?.setText(`导出帧 ${i + 1}/${plan.count} · ${Math.round((100 * (i + 1)) / plan.count)}%`);
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }

      const manifest = {
        format: "fangyu-frames/1",
        app: "fangyu",
        version: this.plugin.manifest.version,
        fps: plan.fps,
        stepSeconds: plan.step,
        capped: plan.capped,
        frames: plan.count,
        width: W,
        height: H,
        seconds: plan.offsets[plan.count - 1] ?? 0,
        fromYear: from,
        toYear: to,
        scene: this.plugin.index.sceneSource || null,
        tempoSource: this.plugin.index.tempoSource || null,
        cameraSource: this.plugin.index.cameraSource || null,
        tempo: map.spec,
        camera: this.plugin.index.camera,
        basemap: this.basemap,
        globeMode: this.globeActive,
        globeView: this.plugin.settings.globeView,
        world: this.currentWorld,
        reducedMotion: !!this.player?.reduced,
        hiddenLayers: Array.from(this.hidden),
        hiddenRoutes: Array.from(this.hiddenRoutes),
        frameYears: years.map((y) => Number(y.toFixed(6))),
        frameHashes: hashes,
      };
      await this.app.vault.adapter.write(`${folder}/manifest.json`, JSON.stringify(manifest, null, 2));
    } finally {
      // 恢复现场：屏幕上的地图不能停在导出状态
      this.ctx = save.ctx;
      this.w = save.w;
      this.h = save.h;
      this.dpr = save.dpr;
      this.center = save.center;
      this.zoom = save.zoom;
      this.year = save.year;
      this.selected = save.selected;
      this.cameraFollow = save.cameraFollow;
      this.renderingPlate = save.renderingPlate;
      this.exportingFrames = save.exportingFrames;
      this.flowPhase = save.flowPhase;
      this.lastFit = save.lastFit;
      if (this.player) this.player.degraded = save.degraded;
      this.syncTimeBar();
      this.invalidate();
      this.renderRoutes();
    }

    new Notice(`方舆：已导出 ${written} 帧 → ${folder}`);
    return folder;
  }

  async exportSnapshot(): Promise<string> {
    // 刚创建的视图可能还没布局完，先等一帧拿到尺寸
    if (this.w === 0 || this.h === 0) {
      this.resize();
      if (this.w === 0 || this.h === 0) {
        await new Promise((r) => window.setTimeout(r, 350));
        this.resize();
      }
    }
    // 简图模式：等轮廓数据就绪，否则会导出"加载中"那一帧
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) {
      await this.ensureOutline();
    }

    // 停止动画（动画期间不加载瓦片），先画一帧再等缺块补齐
    if (this.anim) {
      cancelAnimationFrame(this.anim);
      this.anim = 0;
    }
    this.draw();
    const start = performance.now();
    while (
      (this.lastTileInfo.missing > 0 || this.tiles.stats().pending > 0) &&
      performance.now() - start < 12000
    ) {
      await new Promise((r) => window.setTimeout(r, 150));
      this.draw();
    }

    // 还有缺块就再试一轮（高德偶尔会瞬时拒绝）
    if (this.lastTileInfo.missing > 0) {
      this.tiles.retryFailed();
      const start2 = performance.now();
      while (this.lastTileInfo.missing > 0 && performance.now() - start2 < 8000) {
        await new Promise((r) => window.setTimeout(r, 200));
        this.draw();
      }
    }
    this.draw();

    const bytes = dataUrlPngBytes(this.canvas.toDataURL("image/png"));

    const folder = this.plugin.settings.screenshotFolder.replace(/\/$/, "");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const dir = folder || "";
    if (dir && !(await this.app.vault.adapter.exists(dir))) {
      await this.app.vault.adapter.mkdir(dir);
    }
    const path = `${dir ? dir + "/" : ""}方舆截图-${stamp}.png`;
    await this.app.vault.adapter.writeBinary(path, bytes.buffer as ArrayBuffer);

    const diag = {
      at: new Date().toISOString(),
      view: { center: this.center, zoom: this.zoom, size: [this.w, this.h], dpr: this.dpr, globeMode: this.globeActive, globeView: this.plugin.settings.globeView, basemap: this.basemap },
      world: { current: this.currentWorld, active: this.plugin.index.activeWorld, hasImage: !!this.worldImage },
      scene: {
        scope: this.plugin.index.scope?.folder ?? null,
        world: this.plugin.index.sceneWorld,
        source: this.plugin.index.sceneSource || null,
      },
      index: this.plugin.index.stats,
      visible: this.plugin.index.visible(this.hidden).length,
      hiddenLayers: Array.from(this.hidden),
      tiles: { ...this.lastTileInfo, ...this.tiles.stats() },
      markers: this.lastMarkerInfo,
      groups: this.bubbles.map((b) => ({ key: b.key, n: b.places.length })),
      routes: this.plugin.index.routes.map((r) => ({ name: r.name, stops: r.stops.length, missing: r.missing, pts: r.stops.map((s) => [Number(s.gLng.toFixed(3)), Number(s.gLat.toFixed(3))]) })),
      preview: this.selected
        ? {
            path: this.selected.path,
            nodes: this.previewEl.childElementCount,
            imgs: this.previewEl.querySelectorAll("img").length,
            textLen: (this.previewEl.textContent || "").length,
            head: (this.previewEl.textContent || "").slice(0, 160),
          }
        : null,
      selected: this.selected?.path || null,
      lastFit: this.lastFit,
      interactions: this.interactions,
      year: this.year,
      aliveAtYear:
        this.year == null
          ? null
          : this.plugin.index.visible(this.hidden).filter((p) => this.aliveAt(p, this.year!)).length,
      editStack: { undo: this.plugin.history.canUndo, redo: this.plugin.history.canRedo },
      layerColors: Object.fromEntries(this.layerColors),
      canvasTainted: false,
    };
    await this.app.vault.adapter.write(
      `${dir ? dir + "/" : ""}方舆截图-${stamp}.json`,
      JSON.stringify(diag, null, 2)
    );
    return path;
  }

  // ---------- 状态 ----------

  getState() {
    return {
      center: this.center,
      zoom: this.zoom,
      hidden: Array.from(this.hidden),
      year: this.year,
      world: this.currentWorld,
    };
  }

  async setState(state: any) {
    if (!state) return;
    // 有激活场景时场景取景优先：重启/重载恢复布局会把上次的手动视图
    // （例如缩到看洲的世界视图）原样恢复，盖掉场景取景——切换路径
    // （switchScope）切完会重取景，恢复这条路径同样要重取景
    const scopeActive = !!this.plugin.index.scope;
    if (!scopeActive) {
      if (state.center) this.center = state.center;
      if (typeof state.zoom === "number") this.zoom = state.zoom;
    } else {
      this.didFit = false;
    }
    if (Array.isArray(state.hidden)) this.hidden = new Set(state.hidden);
    if (typeof state.world === "string" && state.world !== this.currentWorld) {
      this.setWorld(state.world);
    }
    if (typeof state.year === "number") {
      this.year = state.year;
      if (this.timeRange) this.timeRange.value = String(state.year);
      this.syncTimeBar();
    }
    this.invalidate();
    // 场景激活：年份统一回「全部」（场景可能变过，旧年份未必落在新区间内，
    // 与 switchScope 一致），再让 refresh 的 first-fit 按场景取景
    if (scopeActive) {
      this.setYear(null);
      this.refresh();
    }
  }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 只替换坐标文本，不动其余 frontmatter —— 避免 processFrontMatter 重排字段、
 * 破坏用户手写的多行块（例如 `来源: |-` 里的 URL）。
 */
export function rewriteCoord(
  content: string,
  place: CoordRef,
  lat: number,
  lng: number,
  percent?: { x: number; y: number }
): string | null {
  const coordText = percent
    ? `${(percent.x * 100).toFixed(1)}%, ${(percent.y * 100).toFixed(1)}%`
    : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

  if (place.source.field === "coord") {
    const re = new RegExp(`^(\\s*${escapeRe(place.source.key)}\\s*[:：]\\s*).*$`, "m");
    if (!re.test(content)) return null;
    return content.replace(re, (_m, p1: string) => p1 + coordText);
  }

  const lines = content.split("\n");
  const headRe = new RegExp(`^\\s*${escapeRe(place.source.key)}\\s*[:：]`);
  const headIdx = lines.findIndex((l) => headRe.test(l));
  if (headIdx < 0) return null;

  const label = place.label && place.label !== place.title ? place.label : null;
  const oldCoord = `${place.lat.toFixed(4)}`;

  for (let i = headIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    if (!/^\s*-/.test(line)) break; // 列表结束

    const hitLabel = label ? line.includes(label) : false;
    const hitCoord = line.includes(oldCoord);
    if (!hitLabel && !hitCoord) continue;

    if (line.includes("|")) {
      // 按 | 切段，只替换坐标那一段（第三段可能是年代，不能误伤）
      const segs = line.split("|");
      if (segs.length >= 2) {
        segs[1] = ` ${coordText} `;
        lines[i] = segs.join("|");
      }
    } else {
      lines[i] = line.replace(/-?\d+(?:\.\d+)?\s*[,，]\s*-?\d+(?:\.\d+)?/, coordText);
    }
    return lines.join("\n");
  }
  return null;
}
