import { ItemView, MarkdownRenderer, Menu, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { FangyuRoute, Place } from "../index/placeIndex";
import type { CameraKey } from "../scene/types";
import { clamp, easeInOut, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../geo/mercator";
import { deltaLng, lngBoxVisible, visibleWorldCopies, wrapLng } from "../geo/wrap";
import { gcj02ToWgs84 } from "../geo/gcj02";
import { gcAngleDeg, gcPointAt } from "../geo/greatcircle";
import { AMAP_PROVIDER, TileLayer } from "./tileLayer";
import { NewPlaceData, NewPlaceModal } from "../ui/newPlaceModal";
import { DockLayer, LEVEL_AVAILABLE, LEVEL_LABELS, OutlineLevels } from "../settings";
import { ensureTypeLayers, reorderAutoLayers, resolveLayerOf } from "./layers";
import { LOD_COUNTRY_PX, LOD_POINT_BUDGET, MIN_COUNTRY_LABEL_PX, MIN_PROVINCE_PX, ZOOM_LOD } from "./lod";
import {
  BORDER_ADMIN1,
  BORDER_ADMIN2,
  COAST_CN,
  COAST_WORLD,
  LAND,
  PAPER,
  RIM,
  SEA,
  admin1Border,
} from "./palette";
import { lineUnit } from "./units";
import { loadOutline, Outline } from "./outline";
import { drawSouthSeaInset } from "./inset";
import { WorldAdmin1, WorldAdmin1Area, WorldAdmin1Country, WorldOutline, admin1AreaPath, dropWorldOutline, loadWorldAdmin1, loadWorldOutline } from "./worldOutline";
import { WorldAdmin2, loadWorldAdmin2 } from "./worldAdmin2";
import { visibleAdmin1Countries } from "./admin1";
import { countryZh } from "./countryNames";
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
import {
  ViewFrame,
  CountryLabelItem,
  drawCountryLabels as paintCountryLabels,
  drawForeignLabels as paintForeignLabels,
  drawGraticule as paintGraticule,
  drawProvinceLabels as paintLabels,
  drawScaleBar as paintScaleBar,
} from "./overlay";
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

/** 工具坞槽位：一个槽位 = 一个工具，或多个粘合成组的工具（组内共享浮窗/面板，顶部标签切换）。
 *  open 是两种形态共享的开关状态：收起形态 = 浮窗显示；展开形态 = 内容展开（否则只剩标题条）。
 *  fx/fy 是收起形态特有的浮窗位置；heights（在 toolDock 上）是展开形态特有的面板高度。 */
export type ToolDockSlot = {
  tools: string[];
  open?: boolean;
  active?: string;
  /** 槽位脱离图标栏自由浮动（fx/fy = 浮动图标位置，浮窗永远贴其左缘） */
  floating?: boolean;
  fx?: number;
  fy?: number;
};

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

/** 图层栈（方案 B）：空集合，留给 index.visible 的历史签名 */
const NO_HIDDEN: Set<string> = new Set();
const uid = (prefix: string) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
/** smoothstep：edge0 > edge1 时是反向区间 */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** 球缘淡出的两道角（度）：≤45° 全显、≥75° 全隐。
 *  原计划写 56/82——按「欧洲正好贴在 82°」设计；实测相机在 111°E 时欧洲大头在
 *  71–77°，82° 才隐等于几乎没隐（欧洲区暗像素只降 12%）。45/75 让肩部（欧洲、
 *  中东边缘）干净收掉，而印度 30.6°、东南亚 24°、日本 22° 仍全显。 */
const LIMB_FADE_IN = 45;
const LIMB_FADE_OUT = 75;

/** R3.1 球缘淡出 + R5.1 合并描边：按「国家中心与视线中心夹角」把国家分 5 档，
 *  返回每档的国家环（0 档 = 全隐，留空）。同档合并成一次 stroke——国界 176 国、
 *  外国一级区 71 国，各自从上百次降到 ≤5 次。档差 0.11 alpha，看不出跳变。 */
function limbBuckets(
  countries: Array<{
    box: [number, number, number, number];
    centerLng: number;
    latMin: number;
    latMax: number;
    rings: number[][];
  }>,
  cam: GlobeCam
): number[][][] {
  const out: number[][][] = [[], [], [], [], [], []];
  for (const c of countries) {
    if (!globeBoxVisible(cam, c.box, c.centerLng)) continue;
    const midLat = (c.latMin + c.latMax) / 2;
    const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
    const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
    const bi = Math.round(fade * 5);
    if (bi <= 0) continue;
    out[bi].push(...c.rings);
  }
  return out;
}

export class FangyuMapView extends ItemView {
  plugin: FangyuPlugin;

  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private mapWrap!: HTMLElement;
  /** 浮动图标/浮窗的宿主层：覆盖整个右侧区域（含图标栏），**不受 mapWrap 的 overflow 裁切**，
   *  这样浮动单元才能被拖到工具栏上方自由移动（2026-10-24 用户要求） */
  private dockOverlayEl!: HTMLElement;
  private layersEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private hudEl!: HTMLElement;

  /** PS 式面板 dock：图标栏 + 面板堆栈 */
  /** 顶部状态栏（纯状态显示：视图 / 年份 / 开关 / 选中元素） */
  private statusEl?: HTMLElement;
  private lastStatusKey = "";
  /** 右侧工具坞：图标仓库（收起）/ 文字面板堆叠（展开）/ 分隔条 + 内容浮窗 */
  private railEl?: HTMLElement;
  private dockPanelEl?: HTMLElement;
  private dockHeadEl?: HTMLElement;
  private panelBodyEl?: HTMLElement;
  private dividerEl?: HTMLElement;
  /** 工具坞拖拽状态机：slot=收起模式槽图标；exhead=展开模式面板标题条；flywin=拖动浮窗 */
  private toolDrag: {
    kind: "rail" | "float" | "exhead";
    el: HTMLElement;
    idx?: number;
    /** rail：拖的具体工具（一个图标 = 一个工具，组是图标紧挨的那一段） */
    tool?: string;
    /** 按下那一瞬间，被按的槽是不是开着——按下会先全关，单击时靠它还原「开/关」语义 */
    wasOpen?: boolean;
    slot?: ToolDockSlot;
    sx: number;
    sy: number;
    moved: boolean;
    /** flywin：抓取点在浮窗内的偏移 */
    gx?: number;
    gy?: number;
    /** 拖动中记录的粘合目标槽位索引（up 时先读它再清高亮，顺序不能反） */
    mergeIdx?: number;
    /** rail：拖动中算出的落位计划（并入哪个组第几位 / 组内排序 / 独立成组），up 时执行 */
    dropPlan?: { kind: "merge" | "reorder" | "new" | "none"; slotIdx?: number; index?: number; boundary?: number; flat?: number };
    /** Esc 取消时的还原闭包——只有动过 settings 结构的来源才挂
     *  （脱离/剥离改了 slots，位置拖动只改 fx/fy；没挂 = 纯视觉拖动，清样式即可） */
    undo?: () => void;
  } | null = null;
  private slotCaret: HTMLElement | null = null;
  /** 并入预告的「光环」：罩住目标整组的一圈描边+辉光（对标 PS，2026-10-24 用户要求） */
  private mergeHaloEl: HTMLElement | null = null;
  private exCaret: HTMLElement | null = null;
  private mergeSlotEl: HTMLElement | null = null;
  /** 栏内图标连点两次的记录（双击 = 进展开模式定位该工具的面板，见 onToolDragUp） */
  private lastRailClick: { idx: number; tool?: string; t: number } | null = null;
  /** 本次 renderCollapsedDock 要给哪个槽的浮窗放淡入动画（只有开合 transition 才放，
   *  切标签/排序等全量重渲染不放——否则每次交互所有浮窗都闪一遍）。渲染后即清。 */
  private flywinAnimSlot: number | null = null;
  /** 当前显示浮窗的激活工具 id（吸附浮窗同屏一个；脱离浮窗各自持久） */
  private lastFlyId: string | null = null;
  /** 历史面板主体 */
  private historyEl?: HTMLElement;
  /** 只看此层：当前 solo 的图层 id（P1 面板用） */
  private soloLayer: string | null = null;

  private tiles!: TileLayer;

  private center = { lng: 105, lat: 35 };
  private zoom = 4.4;
  private readonly minZoom = 2;
  private readonly maxZoom = 17;

  private layerColors = new Map<string, string>();
  /** 点 → 所属图层 id（resolveLayers 算好，B1 上层优先） */
  private placeLayer = new Map<string, string>();
  /** 图层 id → 图层对象（settings.layers 快查） */
  private layerById = new Map<string, DockLayer>();
  /** 本次会话自动补的层（面板「新」角标；不落盘——重载后层已存在，不会再补） */
  private newLayerIds = new Set<string>();
  /** 索引/层结构指纹：变了才重算归属 */
  private layersStamp = "";
  private selected: Place | null = null;

  private w = 0;
  private h = 0;
  private dpr = 1;
  /** 线宽单位（R0.3）：地图内容的线宽都乘它，900px 窗口与 2071px 图版粗细等比。
   *  图版导出时 this.w 已被换成图版宽度，这里自动跟着走。 */
  private get unit(): number {
    return lineUnit(this.w);
  }
  private raf = 0;
  private needsDraw = true;
  private ro?: ResizeObserver;
  /** 尺寸巡检：RO 在某些布局变化（收起侧栏）下不报事件，用它兜底 */
  private sizeWatch = 0;
  /** 省名分层混合度 0..1：0 = 完全分层（小盘省随缩放淡入），1 = 不分层（全量）。
   *  与 gridFade 共用同一个缓动循环，开关时渐强渐弱地走过去。 */
  private labelMix = 0;
  /** 经纬网当前不透明度 0..1：向目标渐强渐弱，不落状态（重开视图直接到目标值） */
  private gridFade = 0;
  /** 强调线的呼吸相位（度） */
  private gridPhase = 0;
  private gridRaf = 0;
  /** 世界边界（洲 / 国 两层用），首次需要时才加载 */
  private world: WorldOutline | null = null;
  private worldLoading = false;
  /** 世界轮廓的在飞 promise：让 await 能等到真正落地（见 ensureWorld） */
  private worldPromise: Promise<WorldOutline | null> | null = null;
  /** 外国一级行政区（聚焦系统的第二级下拉用） */
  private worldAdmin1: WorldAdmin1 | null = null;
  /** 一级行政区数据正在加载（防止每帧重复触发加载） */
  private worldAdmin1Loading = false;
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

  private timeBar?: HTMLElement;
  private timeRange?: HTMLInputElement;
  private timeLabel?: HTMLElement;
  private timeAlive?: HTMLElement;
  /** null = 不限年代 */
  private basemap: "outline" | "online" = "outline";
  private routesEl?: HTMLElement;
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
  /** 当前正在播放的「有日期路线」；它借用统一播放头，不再单开 rAF */
  private activeRoute: string | null = null;
  /** inPoint/outPoint 是否由路线播放设置，停止时归还 */
  private routeInOut = false;

  private didFit = false;
  /** 聚焦取景是否已落到最终位置（数据齐了、镜头定了）——
   *  异步数据到位后要补一次取景，但只补一次，别把用户的镜头拽回去。 */
  private fitSettled = false;
  private fitRetries = 0;
  private anim = 0;
  private animGuard = 0;
  private lastTileInfo = { z: 0, drawn: 0, missing: 0 };
  private lastMarkerInfo = {
    mode: "idle",
    drawn: 0,
    clusters: 0,
    tier: 0,
    ungrouped: 0,
    /** alpha 直方图（R2.0 灰雾量化）：[0,.02) [.02,.1) [.1,.28) [.28,.6) [.6,.9) [.9,1] */
    alphaHist: [0, 0, 0, 0, 0, 0],
  };
  /** 每帧实际画出的注记数（R2 验收指标：省名数量不许回退） */
  private lastLabelInfo = { provinces: 0, foreign: 0 };
  /** R5.2 拖拽降级：旋转球体期间只画陆地/国界/标记，松手补一帧全量 */
  private rotating = false;
  /** 诊断：最近一帧的 LOD 名单（截图 JSON 的 lod 字段） */
  private lastLodInfo: Array<{ n: string; pts: number }> = [];
  /** 注记共享占位表：国名 → 中国省名 → 外国一级区名，后来的避开先来的 */
  private labelPlaced: Array<[number, number, number, number]> = [];
  /** 外国二级区（admin-2）：聚焦某国时按需读盘，只缓存最近用到的国家 */
  private worldAdmin2: WorldAdmin2 | null = null;
  private worldAdmin2For = "";
  private worldAdmin2Loading = false;
  /** R5.1 平面省界合并路径（按 outline 对象缓存，换库自动重建） */
  private mergedProvincePath: Path2D | null = null;
  private mergedProvinceSrc: Outline | null = null;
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

    this.buildStatusBar(root);

    const body = root.createDiv({ cls: "fy-body" });
    this.mapWrap = body.createDiv({ cls: "fy-map-wrap" });
    this.canvas = this.mapWrap.createEl("canvas", { cls: "fy-canvas" });
    this.hudEl = this.mapWrap.createDiv({ cls: "fy-hud" });

    this.buildTimeBar();

    // 右侧工具坞：分隔条 + 可展开面板 + 图标仓库（悬浮工具条浮在画布上）
    this.dividerEl = body.createDiv({ cls: "fy-dock-divider" });
    this.dividerEl.style.display = "none";
    this.dockPanelEl = body.createDiv({ cls: "fy-dockpanel" });
    this.dockPanelEl.style.display = "none";
    this.dockHeadEl = this.dockPanelEl.createDiv({ cls: "fy-dockhead" });
    this.panelBodyEl = this.dockPanelEl.createDiv({ cls: "fy-dockbody" });
    this.railEl = body.createDiv({ cls: "fy-toolrail" });
    this.dockOverlayEl = body.createDiv({ cls: "fy-dock-overlay" });
    this.buildToolDock();
    this.wireDivider();
    this.wireToolDrag();
    // 隐藏本叶子的 view-header（返回/前进 + 笔记标题 + 更多选项 那行）
    // —— 状态栏与 ⋯ 菜单已接管其职责；切到别的页签不受影响
    const viewHeader = (this as unknown as { headerEl?: HTMLElement }).headerEl
      ?? this.containerEl?.querySelector(":scope > .view-header");
    (viewHeader as HTMLElement | null)?.addClass("fy-hide-viewheader");

    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      new Notice("方舆：无法创建 Canvas 上下文");
      return;
    }
    this.ctx = ctx;

    // 视图刚建好就把两个淡入值补到目标（不用等用户点一下）
    if (this.plugin.settings.globeGraticule) this.gridFade = 1;
    this.labelMix = this.plugin.settings.provinceLabelTiers ? 0 : 1;
    this.ensureGrid();

    this.tiles = new TileLayer(this.app, AMAP_PROVIDER(this.plugin.settings.tileStyle), () =>
      this.invalidate()
    );

    this.center = { ...this.plugin.settings.center };
    this.zoom = this.plugin.settings.zoom;

    this.bindEvents();
    this.registerKeys();
    // 调试入口：控制台 __fangyuLayerReport() 看每层匹配多少点、被上层覆盖多少
    (window as any).__fangyuLayerReport = () => this.layerReport();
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
    // Esc：取消进行中的工具拖拽（结构改动随 undo 闭包还原）；没拖拽就关最上层浮窗
    this.scope.register([], "Escape", () => {
      if (this.toolDrag) {
        this.cancelToolDrag();
        return false;
      }
      this.closeTopmostFlywin();
      return false;
    });
  }

  /** Esc 取消拖拽：调用来源挂的 undo 还原 settings，再清拖动视觉、重渲染归位。
   *  标记拖动不归这里管（「中途反悔直接拖回去」是既有设计，见 04-使用说明）。 */
  private cancelToolDrag() {
    const d = this.toolDrag;
    if (!d) return;
    this.toolDrag = null;
    d.undo?.();
    d.el.classList.remove("dragging");
    d.el.style.pointerEvents = "";
    if (d.kind === "rail") {
      d.el.style.transform = "";
      d.el.style.zIndex = "";
    }
    this.clearDragUi();
    this.renderDock();
  }

  /** Esc 关浮窗：先关栏内当前显示的吸附浮窗（lastFlyId），再关最后面的浮动单元 */
  private closeTopmostFlywin() {
    const s = this.plugin.settings.toolDock;
    let target: ToolDockSlot | null = null;
    if (this.lastFlyId != null) {
      target = s.slots.find((sl) => !sl.floating && sl.open && sl.tools.includes(this.lastFlyId!)) ?? null;
    }
    if (!target) {
      for (let i = s.slots.length - 1; i >= 0; i--) {
        if (s.slots[i].open) {
          target = s.slots[i];
          break;
        }
      }
    }
    if (!target) return;
    target.open = false;
    if (this.lastFlyId != null && target.tools.includes(this.lastFlyId)) this.lastFlyId = null;
    this.saveToolDock();
    this.renderDock();
  }

  /** 点画布空白处（设置开启时）：所有浮窗让位 */
  private closeAllFlywins() {
    const s = this.plugin.settings.toolDock;
    let changed = false;
    for (const sl of s.slots) {
      if (sl.open) {
        sl.open = false;
        changed = true;
      }
    }
    if (!changed) return;
    this.lastFlyId = null;
    this.saveToolDock();
    this.renderDock();
  }

  /** 记下「本次渲染给哪个槽的浮窗放淡入」——在 open 由 false 转 true 的处置位，
   *  紧邻 renderDock 之前调用；renderCollapsedDock 消费后即清 */
  private markFlywinAnim(slot: ToolDockSlot) {
    this.flywinAnimSlot = this.plugin.settings.toolDock.slots.indexOf(slot);
  }

  /** 展开模式里把某个槽的面板滚到可见（双击栏内图标进展开态后定位用） */
  private scrollPanelIntoView(idx: number) {
    const panel = this.panelBodyEl?.querySelector(`.fy-expanel[data-slot="${idx}"]`) as HTMLElement | null;
    panel?.scrollIntoView({ block: "nearest" });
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
    const places = this.visiblePlaces();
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
    this.stopGrid();
    this.player?.dispose();
    this.stopPlay();
    this.tiles?.clear();
    // 调试全局随视图一起撤，避免关掉地图后还指着已销毁的视图
    if ((window as any).__fangyuLayerReport) delete (window as any).__fangyuLayerReport;
  }

  // ---------- UI：顶部状态栏 + 右侧工具坞 ----------

  /** defH = 展开模式默认内容高度；defFold = 展开模式默认折叠（点标题展开，内容滚动浏览）。
   *  展开模式的面板堆叠顺序（未手动排序时）按 defH 由高到低 = 展示优先级 */
  private static readonly TOOLS: Record<string, { icon: string; name: string; defH: number; defFold?: boolean }> = {
    layers: { icon: "layers", name: "图层", defH: 420 },
    preview: { icon: "file-text", name: "预览", defH: 380 },
    history: { icon: "history", name: "历史", defH: 300 },
    routes: { icon: "route", name: "路线", defH: 220, defFold: true },
    focus: { icon: "crosshair", name: "聚焦", defH: 200 },
    levels: { icon: "mountain", name: "详细度", defH: 180 },
    basemap: { icon: "map", name: "底图", defH: 170 },
    view: { icon: "maximize", name: "取景", defH: 150 },
    grid: { icon: "globe", name: "经纬网", defH: 130 },
    labels: { icon: "tags", name: "省名", defH: 130 },
  };
  /** 顶部状态栏：纯状态显示（视图 / 年份 / 开关 / 聚焦 / 选中元素）+ 右端低频动作 */
  private buildStatusBar(root: HTMLElement) {
    const bar = root.createDiv({ cls: "fy-statusbar" });
    bar.createDiv({ cls: "fy-status-chips" });
    this.statusEl = bar;
    const kebab = bar.createEl("button", { cls: "fy-btn fy-icon-btn fy-status-more" });
    setIcon(kebab, "more-vertical");
    kebab.title = "更多";
    kebab.onclick = (ev) => {
      new Menu()
        .addItem((mi) =>
          mi.setTitle("重建索引").setIcon("refresh-cw").onClick(async () => {
            await this.plugin.rebuildIndex();
            this.didFit = false;
            this.refresh();
            new Notice(`方舆：索引 ${this.plugin.index.stats.total} 个地点`);
          })
        )
        .addItem((mi) =>
          mi.setTitle("聚焦：重置为全世界").setIcon("globe").onClick(async () => {
            this.plugin.settings.focus = { country: "", admin1: "" };
            await this.plugin.saveSettings();
            this.refreshToolBody("focus");
            this.fitToFocus();
            this.invalidate();
          })
        )
        .addItem((mi) =>
          mi.setTitle("向右分屏").setIcon("split-square-horizontal").onClick(() => {
            (this.app as unknown as { commands: { executeCommandById: (id: string) => void } }).commands.executeCommandById(
              "workspace:split-vertical"
            );
          })
        )
        .showAtMouseEvent(ev);
    };
    this.updateStatus(true);
  }




  /** 状态章只在这一处重建：内容没变就不动 DOM（draw 每帧都会调，靠 key 缓存挡掉） */
  private updateStatus(force = false) {
    if (!this.statusEl) return;
    const chips = this.statusEl.querySelector(".fy-status-chips") as HTMLElement | null;
    if (!chips) return;
    const s = this.plugin.settings;
    const lvName: Record<keyof OutlineLevels, string> = {
      continent: "洲", country: "国", admin1: "省", admin2: "市", admin3: "县",
    };
    const lvOn = (["continent", "country", "admin1", "admin2", "admin3"] as const)
      .filter((k) => s.outlineLevels[k])
      .map((k) => lvName[k])
      .join("");
    const focusTxt = s.focus.country
      ? `聚焦：${countryZh(s.focus.country)}${s.focus.admin1 && s.focus.admin1 !== "全部" ? "·" + s.focus.admin1 : ""}`
      : "";
    const scopeTxt = this.plugin.index.scope
      ? `场景：${this.plugin.index.scope.folder.split("/").filter(Boolean).pop() ?? ""}`
      : "";
    const sel = this.selected;
    const selTxt = sel
      ? `选中：${sel.label || sel.title} [${sel.layer}] · ${sel.lat.toFixed(2)}, ${sel.lng.toFixed(2)}`
      : "未选中元素";
    const globe = this.currentWorld ? "图世界" : this.globeActive ? "球体" : "平面";
    const count = this.visiblePlaces().length;
    const key = [
      s.basemapMode, globe, scopeTxt, this.year, count,
      s.globeGraticule, s.provinceLabelTiers, lvOn, focusTxt, selTxt,
    ].join("|");
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    chips.empty();
    const chip = (txt: string, cls?: string) => chips.createSpan({ cls: "fy-chip" + (cls ? " " + cls : ""), text: txt });
    chip(`视图：${s.basemapMode === "outline" ? "简图" : "在线"} · ${globe}`);
    if (scopeTxt) chip(scopeTxt);
    chip(this.year == null ? "全部年代" : formatYear(this.year));
    chip(`${count} 个地点`);
    if (s.globeGraticule) chip("经纬网 开");
    if (s.provinceLabelTiers) chip("省名 开");
    if (lvOn) chip("边界：" + lvOn);
    if (focusTxt) chip(focusTxt);
    chip(selTxt, sel ? "fy-chip-sel" : "fy-chip-dim");
    // 窄窗溢出：放不下的 chip 收进「⋯」（保底保留首个「视图」与末尾「选中」）。
    // clientWidth 为 0 = 还没布局（onOpen 首次调用），这时不判断，等 resize 的强制刷新
    const chipEls = Array.from(chips.querySelectorAll<HTMLElement>(".fy-chip"));
    if (chipEls.length > 2 && chips.clientWidth > 0 && chips.scrollWidth > chips.clientWidth + 1) {
      const hidden: string[] = [];
      for (let i = chipEls.length - 2; i >= 1; i--) {
        if (chips.scrollWidth <= chips.clientWidth + 1) break;
        hidden.unshift(chipEls[i].textContent || "");
        chipEls[i].remove();
      }
      if (hidden.length) {
        const more = chips.createSpan({ cls: "fy-chip fy-chip-more", text: "⋯" });
        more.title = `状态栏放不下，已折叠 ${hidden.length} 项`;
        chips.insertBefore(more, chipEls[chipEls.length - 1]);
        more.onclick = (ev) => {
          const menu = new Menu();
          for (const t of hidden) menu.addItem((mi) => mi.setTitle(t).setDisabled(true));
          menu.showAtMouseEvent(ev);
        };
      }
    }
  }

  /** 右侧工具坞：填图标仓库 + 恢复悬浮工具条（坞体元素在 onOpen 里创建） */
  private buildToolDock() {
    try {
      this.buildToolDockInner();
    } catch (e) {
      // 诊断期：坞构建失败不能把整个视图拖死（onOpen 后续的 bindEvents/resize 都要活）。
      // 错误弹 Notice——窗口右上角能截到。定位到根因后这段保留为兜底。
      new Notice("方舆：坞构建失败 " + (e instanceof Error ? e.message : String(e)));
      console.error("[fangyu] buildToolDock failed", e);
    }
  }

  private buildToolDockInner() {
    const s = this.plugin.settings.toolDock;
    const known = Object.keys(FangyuMapView.TOOLS);
    // 规范化槽位：过滤未知工具、去重（同一工具只归一个槽）、补齐缺失
    s.slots = (s.slots || []).filter(
      (sl) => sl && Array.isArray(sl.tools) && sl.tools.length && sl.tools.every((t) => known.includes(t))
    );
    const seen = new Set<string>();
    for (const sl of s.slots) sl.tools = sl.tools.filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
    for (const id of known) if (!seen.has(id)) s.slots.push({ tools: [id] });
    // 稳定分区：停靠槽在前（栏内/面板列的顺序），浮动槽一律挪到尾部。
    // 不变式：面板列/图标栏只渲染停靠槽 → 「列里的插位下标」=「slots 下标」，
    // 浮动单元在展开态也能直接拖回列里停靠（2026-10-23 用户实拍反馈：展开态不该把
    // 散出去的浮动单元一网打尽收回，见 09-PS对标清单 / 08 P1d）
    const docked = s.slots.filter((sl) => !sl.floating);
    const floats = s.slots.filter((sl) => sl.floating);
    s.slots = [...docked, ...floats];
    if (s.mode !== "expanded") s.mode = "collapsed";
    // 不变式：收起态同屏只允许一个**栏内**浮窗（浮动的各管各的）。
    // 早先拖动并入会把目标组也打开，和原已开的拼成两个面板（2026-10-24 用户反馈）
    if (s.mode === "collapsed") {
      let opened = false;
      for (const sl of s.slots) {
        if (sl.floating) continue;
        if (sl.open) {
          if (opened) sl.open = false;
          else opened = true;
        }
      }
    }
    // 钳制与 divider/CSS 对齐；展开态上限跟随窗口（拖动时再按实时宽度收），
    // 收起态上限 220（够显出工具名）
    s.panelW = Math.min(2000, Math.max(180, s.panelW || 300));
    s.railW = Math.min(220, Math.max(46, s.railW ?? 46));
    if (!s.heights) s.heights = {};
    this.lastFlyId = null;
    // 两态共享的 open：从未动过的槽按 defFold 给默认（defFold 工具默认收起），用户动过的不碰
    for (const sl of s.slots) {
      if (sl.open === undefined) sl.open = !FangyuMapView.TOOLS[this.slotActive(sl)].defFold;
    }
    this.renderDock();
    void this.ensureWorld().then(() => {
      this.refreshToolBody("focus");
      const fc0 = this.plugin.settings.focus.country;
      if (fc0 && fc0 !== "中国") void this.ensureWorldAdmin1();
    });
  }

  private slotActive(slot: ToolDockSlot): string {
    return slot.active && slot.tools.includes(slot.active) ? slot.active : slot.tools[0];
  }

  /** 按模式渲染整个工具坞：收起 = 图标栏 + 浮窗；展开 = 停靠槽的面板列。
   *  **浮动单元跨形态保留**：进展开态只收走停靠槽的浮窗（它们变成面板），
   *  浮动单元（图标+浮窗）原样留在画布上——PS 的浮动面板也是拖出去就自己浮着，
   *  不因为坞展开而被收回（2026-10-23 用户实拍反馈） */
  private renderDock() {
    const s = this.plugin.settings.toolDock;
    const expanded = s.mode === "expanded";
    // 两种形态都能拖宽：展开态 = 面板区宽度（最大铺满视图），收起态 = 图标栏宽度
    // （≥92px 显示工具名，对标 PS 的可调宽面板栏）
    const bodyW = this.mapWrap.parentElement?.clientWidth ?? this.w;
    const panelMax = Math.max(180, bodyW - 16);
    const panelW = Math.min(panelMax, Math.max(180, s.panelW || 300));
    this.dockPanelEl!.style.flex = `0 0 ${panelW}px`;
    const railW = Math.min(220, Math.max(46, s.railW ?? 46));
    this.railEl!.style.width = `${railW}px`;
    this.railEl!.style.flex = `0 0 ${railW}px`;
    this.railEl!.classList.toggle("is-wide", railW >= 92);
    this.railEl!.style.display = expanded ? "none" : "flex";
    this.dockPanelEl!.style.display = expanded ? "flex" : "none";
    // 分隔条两态都在：展开态调面板宽度，收起态调图标栏宽度
    this.dividerEl!.style.display = "";
    if (expanded) {
      // 只收走停靠槽的浮窗（.floating 是浮动单元的，留着）；收起态则由
      // renderCollapsedDock 全量重建（含浮动单元）
      this.dockOverlayEl.querySelectorAll(".fy-flywin:not(.floating)").forEach((n) => n.remove());
      this.renderExpandedPanels();
    } else {
      this.dockOverlayEl.querySelectorAll(".fy-flywin, .fy-floaticon").forEach((n) => n.remove());
      this.renderCollapsedDock();
    }
  }

  /** 收起模式：图标栏（栏内槽位）+ 浮动单元（拖出栏外的槽位：图标+浮窗一体）+ 浮窗。
   *  浮窗**永远紧贴它的按钮左缘**：栏内 = 贴图标栏；浮动 = 贴浮动图标。 */
  /** 组间分隔：一条向下垂的圆弧（中间实、向两端渐隐）。
   *  用 SVG 画弧 + CSS mask 做两端淡出——直线换成弧线是用户 2026-10-24 的要求 */
  private makeRailSep(): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "fy-rail-sep");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "5");
    svg.setAttribute("viewBox", "0 0 46 5");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M 1.2 1.1 Q 23 4.4 45 1.2");
    path.setAttribute("fill", "none");
    // 比 border 重一档：用 text-muted 混透明，弧线才看得清（用户 2026-10-24「表现再重一点」）
    path.setAttribute("stroke", "color-mix(in srgb, var(--text-muted) 70%, transparent)");
    path.setAttribute("stroke-width", "1.3");
    path.setAttribute("stroke-linecap", "round");
    svg.appendChild(path);
    return svg;
  }

  private renderCollapsedDock() {
    const s = this.plugin.settings.toolDock;
    const rail = this.railEl!;
    rail.empty();
    this.dockOverlayEl.querySelectorAll(".fy-flywin, .fy-floaticon").forEach((n) => n.remove());
    const expand = rail.createEl("button", { cls: "fy-rt fy-railmode" });
    setIcon(expand, "chevrons-left");
    expand.title = "展开为面板模式（文字按钮 + 面板堆叠）";
    expand.onclick = () => {
      s.mode = "expanded";
      this.lastFlyId = null;
      void this.plugin.saveSettings();
      this.renderDock();
    };
    const mwr = this.mapWrap.getBoundingClientRect();
    s.slots.forEach((slot, i) => {
      const active = this.slotActive(slot);
      let ix = 0;
      let iy = 0;
      let wx = 0;
      let wy = 0;
      if (!slot.floating) {
        // 组与组之间一条割断线（PS 工具栏式）：第一个停靠组前不加线
        if (rail.querySelector(".fy-rt:not(.fy-railmode)")) rail.appendChild(this.makeRailSep());
        // 一个工具一个图标、全部常显；同组图标紧挨、组间有线——不用数字徽标。
        // is-cur 只给「浮窗正开着的那一组」的当前工具：否则每组都常亮，
        // 10 个图标 8 个灰底（2026-10-23 用户反馈「很多按钮常态就是灰色」）
        for (const tid of slot.tools) {
          const t = document.createElement("div");
          t.className = "fy-rt" + (slot.open && tid === active ? " is-cur" : "");
          t.dataset.slot = String(i);
          t.dataset.tool = tid;
          setIcon(t, FangyuMapView.TOOLS[tid].icon);
          // 宽栏（≥92px）时图标右侧显示工具名——对标 PS 的可调宽面板栏
          t.createSpan({ cls: "fy-rt-name", text: FangyuMapView.TOOLS[tid].name });
          t.title =
            FangyuMapView.TOOLS[tid].name +
            (slot.tools.length > 1
              ? `（同组：${slot.tools.map((x) => FangyuMapView.TOOLS[x].name).join(" / ")}）`
              : "") +
            " · 点击弹出浮窗；拖到别的图标上并入那一组，拖到空位独立成组，拖出栏 = 脱离成浮动单元";
          rail.appendChild(t);
        }
        // 浮窗以「当前激活工具」的图标为锚点
        const anchor = rail.querySelector(`.fy-rt[data-slot="${i}"][data-tool="${active}"]`) as HTMLElement | null;
        const ir = (anchor ?? rail.lastElementChild)!.getBoundingClientRect();
        ix = ir.left - mwr.left;
        iy = ir.top - mwr.top;
        // 吸附：浮窗右缘严格贴住图标栏左缘（无缝），纵向与图标对齐
        wx = this.railEl!.getBoundingClientRect().left - mwr.left - 264;
        wy = iy - 4;
      } else {
        // 浮动单元：浮窗贴浮动图标左缘。覆盖层不裁切，只保底 4px
        ix = Math.max(4, slot.fx ?? 80);
        iy = Math.max(4, slot.fy ?? 90);
        slot.fx = ix;
        slot.fy = iy;
        wx = ix - 264;
        wy = iy - 4;
      }
      // 浮动图标先挂出来：浮窗关着它也必须在（点它才能再打开）。
      // 早先这块在 open 检查之后——浮动槽一关浮窗就图标带浮窗全消失，
      // 工具既不在栏内也不在画布上，直接失联（2026-10-23 修）
      if (slot.floating) {
        const fi = document.createElement("div");
        fi.className = "fy-rt fy-floaticon";
        fi.dataset.slot = String(i);
        setIcon(fi, FangyuMapView.TOOLS[active].icon);
        fi.title = "点它开/关浮窗；拖动移动；拖回工具栏插回";
        // 位置就是 fx/fy 本身（拖拽时也是这个值）——曾经写 +266，重渲染会让图标
        // 往右跳 266px 和浮窗脱开（浮窗在 fx-264，本应贴图标左缘）
        fi.style.left = ix + "px";
        fi.style.top = iy + "px";
        this.dockOverlayEl.appendChild(fi);
      }
      if (!slot.open) return;
      const win = document.createElement("div");
      win.className = "fy-flywin" + (slot.floating ? " floating" : "");
      // 只有本次开合 transition 涉及的槽放淡入（切标签/排序等重渲染不闪）
      if (this.flywinAnimSlot === i) win.classList.add("fy-flyin");
      win.dataset.slot = String(i);
      win.style.left = Math.max(4, wx) + "px";
      win.style.top = Math.max(4, Math.min(wy, Math.max(4, this.h - 200))) + "px";
      const tabs = win.createDiv({ cls: "fy-flytabs" + (slot.tools.length === 1 ? " is-single" : "") });
      for (const tid of slot.tools) {
        const tab = tabs.createEl("button", {
          cls: "fy-flytab" + (tid === active ? " on" : ""),
          text: FangyuMapView.TOOLS[tid].name,
        });
        tab.dataset.tool = tid;
        // 多工具 = 组（标签切换 + 拖标签剥离）；单工具 = 标题栏（拖它 = 拆成浮动单元）
        tab.title =
          slot.tools.length > 1
            ? "点击切换；按住拖出去 = 剥离成独立单元"
            : "按住拖出去 = 拆成浮动单元（拖回右栏归队）";
        tab.onclick = () => {
          if (!tab.isConnected) return; // 拖动剥离后原标签已离场
          slot.active = tid;
          this.lastFlyId = tid;
          this.saveToolDock();
          this.renderDock();
        };
        this.wireFlyTab(win, slot, tab, tid);
      }
      const close = tabs.createSpan({ cls: "fy-flyclose", text: "✕" });
      close.title = "关闭浮窗（两种形态共享开/关状态）";
      close.onclick = () => {
        slot.open = false;
        if (this.lastFlyId != null && slot.tools.includes(this.lastFlyId)) this.lastFlyId = null;
        this.saveToolDock();
        this.renderDock();
      };
      const bodyEl = win.createDiv({ cls: "fy-flybody" });
      bodyEl.dataset.tool = active;
      this.renderToolBody(active, bodyEl);
      this.dockOverlayEl.appendChild(win);
    });
    this.flywinAnimSlot = null;
  }

  /** 展开模式：**只渲染停靠槽**的面板堆叠。贪心分配高度——顶部优先完整展示，放不下的保底成标题条。
   *  浮动单元不进列（它们以图标+浮窗形态留在画布上，可随时拖回列里停靠） */
  private renderExpandedPanels() {
    const s = this.plugin.settings.toolDock;
    this.dockHeadEl!.empty();
    this.dockHeadEl!.createSpan({ cls: "fy-docktitle", text: "面板" });
    const collapseBtn = this.dockHeadEl!.createSpan({ cls: "fy-dockclose", text: "»" });
    collapseBtn.title = "收起为图标模式";
    collapseBtn.onclick = () => {
      s.mode = "collapsed";
      this.lastFlyId = null;
      void this.plugin.saveSettings();
      this.renderDock();
    };
    const body = this.panelBodyEl!;
    body.empty();
    const HEAD = 30;
    const avail = Math.max(160, body.clientHeight || 560);
    let remaining = avail;
    s.slots.forEach((slot, i) => {
      if (slot.floating) return; // 浮动单元在画布上，不进面板列
      const active = this.slotActive(slot);
      const folded = !slot.open;
      const hDef = s.heights[active] ?? FangyuMapView.TOOLS[active].defH;
      const fits = !folded && remaining >= HEAD + hDef;
      const panel = body.createDiv({ cls: "fy-expanel" + (folded || !fits ? " is-fold" : "") });
      panel.dataset.slot = String(i);
      const head = panel.createDiv({ cls: "fy-exhead" });
      if (slot.tools.length > 1) {
        // 组：标题条就是切换标签
        for (const tid of slot.tools) {
          const tab = head.createEl("button", {
            cls: "fy-extab" + (tid === active ? " on" : ""),
            text: FangyuMapView.TOOLS[tid].name,
          });
          tab.onclick = () => {
            slot.active = tid;
            this.saveToolDock();
            this.renderDock();
          };
        }
      } else {
        head.createSpan({ cls: "fy-exhead-title", text: FangyuMapView.TOOLS[active].name });
      }
      if (!folded && fits) {
        const bodyEl = panel.createDiv({ cls: "fy-toolbody" });
        bodyEl.dataset.tool = active;
        bodyEl.style.height = hDef + "px";
        this.renderToolBody(active, bodyEl);
        this.wirePanelResize(panel.createDiv({ cls: "fy-exresize" }), bodyEl, active, hDef);
        remaining -= HEAD + hDef;
      } else {
        remaining -= HEAD;
      }
    });
  }

  /** 面板底边拖拽调高（记忆到 heights，松手重渲染 → 空间按优先级重新分配） */
  private wirePanelResize(handle: HTMLElement, bodyEl: HTMLElement, toolId: string, baseH: number) {
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const move = (e: PointerEvent) => {
        const h = Math.max(80, Math.min(900, baseH + (e.clientY - startY)));
        this.plugin.settings.toolDock.heights[toolId] = h;
        bodyEl.style.height = h + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.saveToolDock();
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 浮窗顶部标签：点击切换；按住拖出 = 剥离成独立浮动单元（图标+浮窗一体，跟手），
   *  拖回栏内插回，落到别的浮动单元上 = 组合并（由 float 拖拽分支处理） */
  private wireFlyTab(win: HTMLElement, slot: ToolDockSlot, tab: HTMLElement, tid: string) {
    tab.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const sx = ev.clientX;
      const sy = ev.clientY;
      let detached = false;
      const move = (e: PointerEvent) => {
        if (detached) return;
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 8) return;
        detached = true;
        const st = this.plugin.settings.toolDock;
        const idx = st.slots.indexOf(slot);
        if (idx < 0) return;
        // 留底：Esc 取消剥离时把工具还回原来的组（连同 active 与槽位序）
        const fromTools = slot.tools.slice();
        const fromActive = slot.active;
        slot.tools = slot.tools.filter((x) => x !== tid);
        if (slot.active === tid) slot.active = slot.tools[0];
        const mwr = this.mapWrap.getBoundingClientRect();
        const ns: ToolDockSlot = {
          tools: [tid],
          open: true,
          active: tid,
          floating: true,
          fx: e.clientX - mwr.left - 17,
          fy: e.clientY - mwr.top - 17,
        };
        st.slots.push(ns); // 浮动槽一律在尾部（不变式）
        if (slot.tools.length === 0) st.slots.splice(idx, 1);
        this.saveToolDock();
        this.markFlywinAnim(ns);
        this.renderDock();
        const fi = this.dockOverlayEl.querySelector(`.fy-floaticon[data-slot="${st.slots.indexOf(ns)}"]`) as HTMLElement | null;
        if (fi) {
          this.toolDrag = {
            kind: "float",
            el: fi,
            idx: st.slots.indexOf(ns),
            slot: ns,
            sx: e.clientX,
            sy: e.clientY,
            moved: true,
            gx: 17,
            gy: 17,
            undo: () => {
              const i = st.slots.indexOf(ns);
              if (i >= 0) st.slots.splice(i, 1);
              slot.tools = fromTools;
              slot.active = fromActive;
              if (!st.slots.includes(slot)) st.slots.splice(Math.min(idx, st.slots.length), 0, slot);
            },
          };
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 分隔条拖动 = 分屏式拉开/收窄面板 */
  private wireDivider() {
    const s = this.plugin.settings.toolDock;
    this.dividerEl!.title = "拖动调整宽度（展开=面板宽度，收起=图标栏宽度）；双击恢复默认";
    this.dividerEl!.addEventListener("dblclick", () => {
      if (s.mode === "expanded") s.panelW = 300;
      else s.railW = 46;
      void this.plugin.saveSettings();
      this.renderDock();
    });
    this.dividerEl!.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.dividerEl!.classList.add("on");
      const expanded = s.mode === "expanded";
      const move = (e: PointerEvent) => {
        const bodyR = this.mapWrap.parentElement!.getBoundingClientRect();
        if (expanded) {
          // 展开态：想拉多宽拉多宽，最大铺满整个视图（留 16px 给分隔条）
          const max = Math.max(180, bodyR.width - 16);
          const w = Math.min(max, Math.max(180, bodyR.right - e.clientX));
          s.panelW = w;
          this.dockPanelEl!.style.flex = `0 0 ${w}px`;
        } else {
          // 收起态：46（图标一点点余量）~ 220（够显工具名）
          const w = Math.min(220, Math.max(46, bodyR.right - e.clientX));
          s.railW = w;
          this.railEl!.style.width = `${w}px`;
          this.railEl!.style.flex = `0 0 ${w}px`;
          this.railEl!.classList.toggle("is-wide", w >= 92);
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.dividerEl!.classList.remove("on");
        void this.plugin.saveSettings();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 面板内容：每个工具一份，重渲染即可刷新状态 */
  private renderToolBody(id: string, container: HTMLElement) {
    container.empty();
    container.dataset.tool = id;
    if (id === "layers") {
      this.layersEl = container.createDiv({ cls: "fy-layers" });
      this.renderLayers();
    } else if (id === "preview") {
      this.previewEl = container.createDiv({ cls: "fy-preview" });
      if (this.selected) void this.renderPreview(this.selected);
      else this.renderPreviewEmpty();
    } else if (id === "routes") {
      this.routesEl = container.createDiv({ cls: "fy-routes" });
      this.renderRoutes();
    } else if (id === "history") {
      const row = container.createDiv({ cls: "fy-history-btns" });
      const undo = row.createEl("button", { cls: "fy-btn", text: "↶ 撤销" });
      undo.disabled = !this.plugin.history.canUndo;
      undo.onclick = () => void this.plugin.undoEdit();
      const redo = row.createEl("button", { cls: "fy-btn", text: "重做 ↷" });
      redo.disabled = !this.plugin.history.canRedo;
      redo.onclick = () => void this.plugin.redoEdit();
      this.historyEl = container.createDiv({ cls: "fy-history" });
      this.renderHistory();
    } else if (id === "basemap") {
      this.buildBasemapBody(container);
    } else if (id === "grid") {
      this.buildSwitchBody(container, "grid", "球面经纬网", "常规网格 + 赤道 / 本初子午线 / 180° 经线 / 南北极（球体模式）");
    } else if (id === "labels") {
      this.buildSwitchBody(container, "labels", "省名分层显示", "大盘省常显，小盘省随缩放淡入");
    } else if (id === "levels") {
      this.buildLevelsBody(container);
    } else if (id === "focus") {
      this.buildFocusBody(container);
    } else if (id === "view") {
      this.buildViewBody(container);
    }
  }

  /** 该工具的所有打开宿主（浮窗 / 展开面板）就地重渲染 */
  private refreshToolBody(id: string) {
    this.mapWrap.querySelectorAll(`.fy-flybody[data-tool="${id}"]`).forEach((el) => this.renderToolBody(id, el as HTMLElement));
    this.dockPanelEl?.querySelectorAll(`.fy-toolbody[data-tool="${id}"]`).forEach((el) => this.renderToolBody(id, el as HTMLElement));
    this.updateStatus();
  }

  private buildSwitchBody(container: HTMLElement, id: "grid" | "labels", name: string, desc: string) {
    const s = this.plugin.settings;
    const on = id === "grid" ? s.globeGraticule : s.provinceLabelTiers;
    const row = container.createDiv({ cls: "fy-optrow" });
    row.createSpan({ text: name });
    const sw = row.createDiv({ cls: "fy-switch" + (on ? " on" : "") });
    sw.onclick = () => {
      if (id === "grid") {
        s.globeGraticule = !s.globeGraticule;
        void this.plugin.saveSettings();
        this.syncGridBtn();
        this.ensureGrid();
        if (this.gridFade <= 0.004) this.invalidate();
      } else {
        s.provinceLabelTiers = !s.provinceLabelTiers;
        void this.plugin.saveSettings();
        this.syncLabelBtn();
        this.ensureGrid();
        if (this.labelMix <= 0.004) this.invalidate();
      }
    };
    container.createDiv({ cls: "fy-muted", text: desc });
  }

  private buildLevelsBody(container: HTMLElement) {
    container.createDiv({ cls: "fy-muted", text: "点亮的层级才画边界：" });
    const wrap = container.createDiv({ cls: "fy-lvwrap" });
    for (const [key, label, title] of LEVEL_LABELS) {
      const b = wrap.createEl("button", { cls: "fy-lvbtn", text: label });
      b.dataset.lv = key;
      b.toggleClass("on", this.plugin.settings.outlineLevels[key]);
      b.title = LEVEL_AVAILABLE[key] ? title : `${title} —— 尚未内置数据`;
      if (!LEVEL_AVAILABLE[key]) b.disabled = true;
      b.onclick = () => {
        const lv: OutlineLevels = this.plugin.settings.outlineLevels;
        lv[key] = !lv[key];
        void this.plugin.saveSettings();
        this.syncLevelBtns();
        this.invalidate();
      };
    }
  }

  private buildBasemapBody(container: HTMLElement) {
    const s = this.plugin.settings;
    const worlds = s.worlds || [];
    if (worlds.length > 0) {
      const rowW = container.createDiv({ cls: "fy-optrow" });
      rowW.createSpan({ text: "世界" });
      const selW = rowW.createEl("select", { cls: "dropdown" });
      selW.createEl("option", { value: "", text: "真实地理" });
      for (const w of worlds) selW.createEl("option", { value: w.id, text: w.name });
      selW.value = this.currentWorld;
      selW.onchange = () => this.setWorld(selW.value);
    }
    const rowB = container.createDiv({ cls: "fy-optrow" });
    rowB.createSpan({ text: "底图" });
    const seg = rowB.createDiv({ cls: "fy-seg" });
    const mkSeg = (mode: "outline" | "online", label: string, title: string) => {
      const b = seg.createEl("button", { cls: "fy-btn", text: label });
      b.toggleClass("on", this.basemap === mode);
      b.title = title;
      b.onclick = () => {
        this.setBasemap(mode);
        this.syncBaseBtn();
      };
    };
    mkSeg("outline", "简图", "离线轮廓绘制（球体）");
    mkSeg("online", "在线", "高德瓦片（需网络，无球面）");
    const rowG = container.createDiv({ cls: "fy-optrow" });
    rowG.createSpan({ text: "球体视图" });
    const gv = rowG.createEl("select", { cls: "dropdown" });
    for (const [v, label] of [["auto", "自动"], ["globe", "始终球体"], ["flat", "始终平面"]] as const) {
      gv.createEl("option", { value: v, text: label });
    }
    gv.value = s.globeView;
    gv.onchange = () => {
      s.globeView = gv.value as GlobeViewMode;
      void this.plugin.saveSettings();
      this.invalidate();
      this.updateStatus();
    };
    container.createDiv({ cls: "fy-muted", text: "自动：缩放低于 6.5 画成球体，以上展成平面（简图才有球面）" });
  }

  private buildFocusBody(container: HTMLElement) {
    const s = this.plugin.settings;
    const row1 = container.createDiv({ cls: "fy-optrow" });
    row1.createSpan({ text: "国家" });
    const sel = row1.createEl("select", { cls: "dropdown" });
    sel.createEl("option", { value: "", text: "全世界（不聚焦）" });
    sel.createEl("option", { value: "中国", text: "中国" });
    const names = (this.world?.countries || [])
      .map((c) => ({ value: c.name, label: countryZh(c.name) }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh"));
    for (const { value, label } of names) sel.createEl("option", { value, text: label });
    sel.value = s.focus.country || "";
    sel.onchange = async () => {
      s.focus = { country: sel.value, admin1: "" };
      await this.plugin.saveSettings();
      if (sel.value && sel.value !== "中国") await this.ensureWorldAdmin1();
      this.renderToolBody("focus", container);
      this.fitToFocus();
      this.invalidate();
      this.updateStatus();
    };
    if (s.focus.country) {
      const row2 = container.createDiv({ cls: "fy-optrow" });
      row2.createSpan({ text: "一级行政区" });
      const sel2 = row2.createEl("select", { cls: "dropdown" });
      sel2.createEl("option", { value: "", text: "全部" });
      if (s.focus.country === "中国") {
        for (const p of this.outline?.provinces || []) sel2.createEl("option", { value: p.name, text: p.name });
      } else if (this.worldAdmin1) {
        // 外国：列出该国全部一级区，显示中文名 + 类型（State / Province / Governorate…）
        const c = this.worldAdmin1.byCountry.get(s.focus.country);
        for (const a of c?.areas || []) {
          const label = a.zh ? (a.type ? `${a.zh}（${a.type}）` : a.zh) : a.name;
          sel2.createEl("option", { value: a.name, text: label });
        }
      }
      sel2.value = s.focus.admin1 || "";
      sel2.onchange = async () => {
        s.focus.admin1 = sel2.value;
        await this.plugin.saveSettings();
        this.fitToFocus();
        this.invalidate();
        this.updateStatus();
      };
      if (s.focus.country !== "中国" && !this.worldAdmin1) {
        void this.ensureWorldAdmin1().then(() => this.refreshToolBody("focus"));
      }
    }
    container.createDiv({ cls: "fy-muted", text: "聚焦后底图只画选中地域（数据笔记不受影响）" });
  }

  private buildViewBody(container: HTMLElement) {
    const wrap = container.createDiv({ cls: "fy-lvwrap" });
    const mk = (label: string, title: string, fn: () => void) => {
      const b = wrap.createEl("button", { cls: "fy-btn", text: label });
      b.title = title;
      b.onclick = fn;
      return b;
    };
    mk("＋ 放大", "放大一级", () => this.zoomBy(0.8));
    mk("－ 缩小", "缩小一级", () => this.zoomBy(-0.8));
    mk("⛶ 全部地点", "缩放到全部地点", () => this.fitAll());
    const cam = mk(
      this.cameraFollow ? "🎥 镜头跟随：开" : "🎥 镜头跟随：关",
      "播放/拖动时间轴时按「镜头:」取景",
      () => {
        this.cameraFollow = !this.cameraFollow;
        cam.setText(this.cameraFollow ? "🎥 镜头跟随：开" : "🎥 镜头跟随：关");
        cam.toggleClass("on", this.cameraFollow);
        if (this.cameraFollow && this.year != null) {
          this.applyCamera(this.year);
          this.invalidate();
        }
      }
    );
    cam.toggleClass("on", this.cameraFollow);
    mk("📷 导出截图", "导出当前地图截图", async () => {
      const p = await this.exportSnapshot();
      new Notice("方舆：已导出 " + p);
    });
  }

  // ---------- 工具坞拖拽状态机 ----------
  // 落点规则：放到空位 = 排序（不粘合）；落到别的工具/标题上 = 粘合成组

  private clearDragUi() {
    if (this.slotCaret) {
      this.slotCaret.remove();
      this.slotCaret = null;
    }
    if (this.exCaret) {
      this.exCaret.remove();
      this.exCaret = null;
    }
    if (this.mergeHaloEl) {
      this.mergeHaloEl.remove();
      this.mergeHaloEl = null;
    }
    // 并入反馈可能点亮整组图标/整块面板（多元素），统一在视图根里清
    this.contentEl.querySelectorAll(".merge-hot").forEach((el) => el.classList.remove("merge-hot"));
    this.mergeSlotEl = null;
  }

  private saveToolDock() {
    void this.plugin.saveSettings();
  }

  /** 按下图标的**那一刹那**就把所有栏内浮窗收掉：拖动时旁边不留竞品面板。
   *  只改 open 并直接摘掉浮窗 DOM，不整栏重渲染——重渲染会把正被按的图标节点换掉。
   *  单击的「开/关」语义由 callers 用 wasOpen 还原（见 onToolDragUp）。
   *  （用户 2026-10-24 的方案） */
  private closeAllDockedFlywins() {
    const s = this.plugin.settings.toolDock;
    let closed = false;
    s.slots.forEach((sl, i) => {
      if (sl.floating || !sl.open) return;
      sl.open = false;
      closed = true;
      this.dockOverlayEl.querySelectorAll(`.fy-flywin[data-slot="${i}"]`).forEach((n) => n.remove());
    });
    if (closed) this.saveToolDock();
  }

  private wireToolDrag() {
    // 来源一：栏内工具图标（一个图标 = 一个工具；拖拽在工具粒度上做排序/并入组/脱离）
    this.railEl!.addEventListener("pointerdown", (ev) => {
      const rt = (ev.target as HTMLElement).closest(".fy-rt:not(.fy-railmode)") as HTMLElement | null;
      if (!rt) return;
      if (ev.button !== 0) return; // 右键留给上下文菜单（P2）
      ev.preventDefault();
      const idx0 = Number(rt.dataset.slot);
      const wasOpen = !!this.plugin.settings.toolDock.slots[idx0]?.open;
      this.closeAllDockedFlywins();
      this.toolDrag = {
        kind: "rail",
        el: rt,
        idx: idx0,
        tool: rt.dataset.tool,
        wasOpen,
        sx: ev.clientX,
        sy: ev.clientY,
        moved: false,
      };
    });
    // 来源二：浮动单元的图标（移动 / 拖回栏插入）。图标住在覆盖层里，监听必须挂覆盖层
    this.dockOverlayEl.addEventListener("pointerdown", (ev) => {
      const fi = (ev.target as HTMLElement).closest(".fy-floaticon") as HTMLElement | null;
      if (!fi) return;
      if (ev.button !== 0) return;
      ev.preventDefault();
      this.closeAllDockedFlywins();
      const r = fi.getBoundingClientRect();
      const idx = Number(fi.dataset.slot);
      const slot0 = this.plugin.settings.toolDock.slots[idx];
      // Esc 取消 = 回到拖动前位置（move 里直接改的是 slot.fx/fy，得留原值）
      const ox = slot0?.fx;
      const oy = slot0?.fy;
      this.toolDrag = {
        kind: "float",
        el: fi,
        idx,
        slot: slot0,
        sx: ev.clientX,
        sy: ev.clientY,
        moved: false,
        gx: ev.clientX - r.left,
        gy: ev.clientY - r.top,
        undo: slot0
          ? () => {
              if (ox != null) slot0.fx = ox;
              if (oy != null) slot0.fy = oy;
            }
          : undefined,
      };
    });
    // 来源三：展开模式的面板标题条（排序 / 粘合 / 点击开合）
    this.panelBodyEl!.addEventListener("pointerdown", (ev) => {
      const head = (ev.target as HTMLElement).closest(".fy-exhead") as HTMLElement | null;
      if (!head || (ev.target as HTMLElement).closest("button")) return;
      const panel = head.closest(".fy-expanel") as HTMLElement | null;
      if (!panel) return;
      ev.preventDefault();
      this.toolDrag = { kind: "exhead", el: panel, idx: Number(panel.dataset.slot), sx: ev.clientX, sy: ev.clientY, moved: false };
    });
    window.addEventListener("pointermove", (ev) => this.onToolDragMove(ev));
    window.addEventListener("pointerup", (ev) => this.onToolDragUp(ev));
  }

  /** 栏内工具拖出：这个工具转成只含它的浮动单元（同组的其他工具留在栏内），继续跟手 */
  private detachToolToFloat(d: { idx?: number; tool?: string }, ev: PointerEvent) {
    const s = this.plugin.settings.toolDock;
    const slot = s.slots[d.idx!];
    const tool = d.tool;
    if (!slot || !tool || !slot.tools.includes(tool)) return null;
    this.takeTool(d.idx!, tool);
    const mwr = this.mapWrap.getBoundingClientRect();
    const ns: ToolDockSlot = {
      tools: [tool],
      open: true,
      active: tool,
      floating: true,
      fx: ev.clientX - mwr.left - 17,
      fy: ev.clientY - mwr.top - 17,
    };
    s.slots.push(ns); // 浮动槽在尾部（不变式）
    this.saveToolDock();
    this.renderDock();
    const fi = this.dockOverlayEl.querySelector(`.fy-floaticon[data-slot="${s.slots.indexOf(ns)}"]`) as HTMLElement | null;
    return fi;
  }

  /** 从槽里摘掉一个工具；槽空了就删槽。返回被删槽的索引（没删返回 -1） */
  private takeTool(slotIdx: number, tool: string): number {
    const s = this.plugin.settings.toolDock;
    const slot = s.slots[slotIdx];
    if (!slot || !slot.tools.includes(tool)) return -1;
    slot.tools = slot.tools.filter((x) => x !== tool);
    if (slot.active === tool) slot.active = slot.tools[0];
    if (slot.tools.length === 0) {
      const i = s.slots.indexOf(slot);
      if (i >= 0) {
        s.slots.splice(i, 1);
        return i;
      }
    }
    return -1;
  }

  /** 光标上方最近的图标属于哪个停靠槽（新槽插到它后面） */
  private slotAboveCursor(clientY: number): ToolDockSlot | null {
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    let found: ToolDockSlot | null = null;
    for (const el of icons) {
      const r = el.getBoundingClientRect();
      if (clientY > r.top + r.height / 2) {
        const sl = this.plugin.settings.toolDock.slots[Number(el.dataset.slot)];
        if (sl) found = sl;
      }
    }
    return found;
  }

  private onToolDragMove(ev: PointerEvent) {
    const d = this.toolDrag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 5) return;
      d.moved = true;
      d.el.classList.add("dragging");
      d.el.style.pointerEvents = "none";
    }
    const s = this.plugin.settings.toolDock;

    if (d.kind === "float") {
      const slot = s.slots[d.idx!];
      if (!slot) return;
      const mwr = this.mapWrap.getBoundingClientRect();
      // 现在挂在覆盖层里、不再被 mapWrap 裁切，可以自由拖到工具栏上方
      // （只在最外侧留 4px，别让它整个跑出视图）
      slot.fx = Math.max(4, ev.clientX - mwr.left - (d.gx ?? 0));
      slot.fy = Math.max(4, ev.clientY - mwr.top - (d.gy ?? 0));
      d.el.style.left = slot.fx + "px";
      d.el.style.top = slot.fy + "px";
      // 浮窗贴着图标左缘跟动
      const win = this.dockOverlayEl.querySelector(`.fy-flywin[data-slot="${d.idx}"]`) as HTMLElement | null;
      if (win) {
        win.style.left = Math.max(4, slot.fx! - 264) + "px";
        win.style.top = Math.max(4, slot.fy! - 4) + "px";
      }
      // 拖回栏内：插位线；压在别的浮动单元上：粘合预览
      this.clearDragUi();
      const rr = this.railEl!.getBoundingClientRect();
      const railVisible = this.railEl!.style.display !== "none";
      if (railVisible && ev.clientX > rr.left - 10 && ev.clientY > rr.top - 8 && ev.clientY < rr.bottom + 8) {
        // 浮动单元拖回栏：插位线画在光标上方那个图标所属组之后
        const anchor = this.slotAboveCursor(ev.clientY);
        const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
        let flat = icons.length;
        if (anchor) {
          const lastOfAnchor = icons.map((el, i) => ({ el, i })).filter(({ el }) => this.plugin.settings.toolDock.slots[Number(el.dataset.slot)] === anchor).pop();
          if (lastOfAnchor) flat = lastOfAnchor.i + 1;
        } else flat = 0;
        this.showRailCaret(flat);
        return;
      }
      // 展开态：栏子藏着，拖到面板列上 = 停靠回去（插位线落在列里）
      if (!railVisible) {
        const pr = this.dockPanelEl!.getBoundingClientRect();
        if (ev.clientX > pr.left - 10 && ev.clientX < pr.right + 10 && ev.clientY > pr.top - 8 && ev.clientY < pr.bottom + 8) {
          this.showExCaret(ev.clientY);
          return;
        }
      }
      const others = (Array.from(this.dockOverlayEl.querySelectorAll(".fy-floaticon")) as HTMLElement[]).filter(
        (f) => Number(f.dataset.slot) !== d.idx
      );
      const overF = others.find((f) => {
        const r = f.getBoundingClientRect();
        return ev.clientX > r.left - 4 && ev.clientX < r.right + 4 && ev.clientY > r.top - 4 && ev.clientY < r.bottom + 4;
      });
      if (overF) {
        this.mergeSlotEl = overF;
        overF.classList.add("merge-hot");
        d.mergeIdx = Number(overF.dataset.slot);
      } else {
        d.mergeIdx = undefined;
      }
      return;
    }

    if (d.kind === "rail") {
      const rr = this.railEl!.getBoundingClientRect();
      const inRail = ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      this.clearDragUi();
      // 拖动中只画落点，不做任何转换：落点在栏内 = 插入线/整组高亮；
      // 落点在栏外 = 什么都不画，松手时才脱离成浮动单元（早先这里是「拖出即转浮动+跟手」，
      // 会拖出一团影子、还会在途中就改 slots（2026-10-24 用户反馈「一直跟随太奇怪」）
      if (inRail) {
        const plan = this.planRailDrop(ev.clientY);
        d.dropPlan = plan;
        this.showRailPlan(plan);
      }
      return;
    }

    if (d.kind === "exhead") {
      this.clearDragUi();
      const heads = (Array.from(this.panelBodyEl!.querySelectorAll(".fy-exhead")) as HTMLElement[]).filter(
        (h) => Number((h.closest(".fy-expanel") as HTMLElement).dataset.slot) !== d.idx
      );
      const over = heads.find((h) => {
        const r = h.getBoundingClientRect();
        return ev.clientY > r.top - 4 && ev.clientY < r.bottom + 4;
      });
      if (over) {
        // 并入反馈 = 整块面板高亮（对标 PS：拖组落到组上时整块亮框）
        const panel = over.closest(".fy-expanel") as HTMLElement;
        this.mergeSlotEl = panel;
        panel.classList.add("merge-hot");
        d.mergeIdx = Number(panel.dataset.slot);
      } else {
        d.mergeIdx = undefined;
        if (ev.clientX > this.mapWrap.getBoundingClientRect().right - 70) {
          this.showExCaret(ev.clientY);
        }
      }
      return;
    }
  }

  private onToolDragUp(ev: PointerEvent) {
    const d = this.toolDrag;
    if (!d) return;
    this.toolDrag = null;
    const mergeIdx = d.mergeIdx; // ⚠️ 必须在 clearDragUi 之前取（它会清掉 mergeSlotEl）
    this.clearDragUi();
    const s = this.plugin.settings.toolDock;

    if (!d.moved) {
      // 点击（未拖动）
      if (d.kind === "rail") {
        const slot = s.slots[d.idx!];
        if (slot) {
          // 双击（350ms 内再点同一图标）= 进展开模式并把该工具的面板展开、滚到可见；
          // 单击仍是开/关浮窗。open 是两态共享状态，双击不会留下「闪一下浮窗」的中间态
          const now = Date.now();
          const isDbl =
            !!this.lastRailClick &&
            this.lastRailClick.idx === d.idx! &&
            this.lastRailClick.tool === d.tool &&
            now - this.lastRailClick.t < 350;
          if (isDbl) {
            this.lastRailClick = null;
            slot.open = true;
            s.mode = "expanded";
            this.ensureExpandedFit(slot);
            this.lastFlyId = this.slotActive(slot);
            this.saveToolDock();
            this.renderDock();
            this.scrollPanelIntoView(d.idx!);
            return;
          }
          this.lastRailClick = { idx: d.idx!, tool: d.tool, t: now };
          // 按下那一刻已经全关了（closeAllDockedFlywins），所以开/关语义看 wasOpen：
          // 本来开着 = 这次单击是"收起"；本来关着 = 打开并把这个工具设为当前
          if (d.wasOpen) {
            if (this.lastFlyId != null && slot.tools.includes(this.lastFlyId)) this.lastFlyId = null;
          } else {
            if (d.tool) slot.active = d.tool;
            slot.open = true;
            this.markFlywinAnim(slot);
            this.lastFlyId = d.tool ?? this.slotActive(slot);
          }
          this.saveToolDock();
          this.renderDock();
        }
      } else if (d.kind === "float") {
        const slot = s.slots[d.idx!];
        if (slot) {
          // 点浮动图标 = 开/关它的浮窗（浮窗永远贴着图标）
          slot.open = !slot.open;
          if (slot.open) this.markFlywinAnim(slot);
          this.saveToolDock();
          this.renderDock();
        }
      } else if (d.kind === "exhead") {
        const slot = s.slots[d.idx!];
        if (slot) {
          slot.open = !slot.open;
          if (slot.open) {
            this.ensureExpandedFit(slot);
            this.markFlywinAnim(slot);
            this.lastFlyId = this.slotActive(slot);
          }
          this.saveToolDock();
          this.renderDock();
        }
      }
      return;
    }
    d.el.classList.remove("dragging");
    d.el.style.pointerEvents = "";

    if (d.kind === "rail") {
      d.el.style.transform = "";
      d.el.style.zIndex = "";
      const rr = this.railEl!.getBoundingClientRect();
      const inRail = ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      const src = s.slots[d.idx!];
      const tool = d.tool;
      if (!src || !tool || !src.tools.includes(tool)) return;
      if (!inRail) {
        // 落到画布上（move 里通常已转成 float 拖拽，这里兜底）：脱离成只含它的浮动单元
        this.takeTool(d.idx!, tool);
        const mwr = this.mapWrap.getBoundingClientRect();
        const ns: ToolDockSlot = {
          tools: [tool],
          open: true,
          active: tool,
          floating: true,
          fx: ev.clientX - mwr.left - 17,
          fy: ev.clientY - mwr.top - 17,
        };
        s.slots.push(ns);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // 按最终光标位置重算计划（拖动中缓存的 dropPlan 可能停在旧位置）
      const plan = this.planRailDrop(ev.clientY, d);
      if (!plan || plan.kind === "none") return; // 落回原组/无效：什么都不动
      if (plan.kind === "merge") {
        // 并入：插在第几位由落点决定（图标上半=之前、下半=之后）
        const target = s.slots[plan.slotIdx!];
        if (!target || target === src) return;
        const at = Math.max(0, Math.min(plan.index ?? target.tools.length, target.tools.length));
        this.takeTool(d.idx!, tool);
        target.tools.splice(at, 0, tool);
        // 不自动开浮窗：整理坞时弹面板很干扰，还会和已开的拼成两个（用户 2026-10-24 反馈）
        target.active = tool;
        this.markFlywinAnim(target);
        this.lastFlyId = tool;
        this.saveToolDock();
        this.renderDock();
        new Notice(`方舆：已并入一组（共 ${target.tools.length} 个工具，第 ${at + 1} 位）`);
        return;
      }
      if (plan.kind === "reorder") {
        // 组内排序
        const slot = s.slots[plan.slotIdx!];
        if (!slot || slot !== src) return;
        const from = slot.tools.indexOf(tool);
        if (from < 0) return;
        let to = Math.max(0, Math.min(plan.index ?? from, slot.tools.length));
        slot.tools.splice(from, 1);
        if (to > from) to--;
        slot.tools.splice(Math.max(0, Math.min(to, slot.tools.length)), 0, tool);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // new：这个工具独立成一组，插在边界处（原本就在组里 = 从组里拆出来）
      const wasSingle = src.tools.length === 1;
      const srcIdx = s.slots.indexOf(src);
      let at = Math.max(0, plan.boundary ?? 0);
      if (wasSingle && srcIdx >= 0 && srcIdx < at) at--;
      this.takeTool(d.idx!, tool);
      const ns: ToolDockSlot = { tools: [tool], open: false, active: tool };
      s.slots.splice(Math.max(0, Math.min(at, s.slots.length)), 0, ns);
      this.lastFlyId = tool;
      this.saveToolDock();
      this.renderDock();
      return;
    }

    if (d.kind === "float") {
      const slot = s.slots[d.idx!];
      if (!slot) return;
      const rr = this.railEl!.getBoundingClientRect();
      const railVisible = this.railEl!.style.display !== "none";
      const overRail =
        railVisible && ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      if (overRail) {
        // 拖回栏：插在光标上方那个图标所属组之后（工具图标一格一个，插位按组算）
        const anchor = this.slotAboveCursor(ev.clientY);
        const idx = anchor ? s.slots.indexOf(anchor) + 1 : 0;
        slot.floating = false;
        slot.fx = undefined;
        slot.fy = undefined;
        const i = s.slots.indexOf(slot);
        if (i >= 0) s.slots.splice(i, 1);
        s.slots.splice(Math.min(idx, s.slots.length), 0, slot);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // 展开态：拖进面板列 = 停靠成列中的一节（插位下标即 slots 下标：停靠槽是前缀）
      if (!railVisible) {
        const pr = this.dockPanelEl!.getBoundingClientRect();
        if (ev.clientX > pr.left - 10 && ev.clientX < pr.right + 10 && ev.clientY > pr.top - 8 && ev.clientY < pr.bottom + 8) {
          const idx = this.exInsertIndex(ev.clientY);
          slot.floating = false;
          slot.fx = undefined;
          slot.fy = undefined;
          const i = s.slots.indexOf(slot);
          if (i >= 0) s.slots.splice(i, 1);
          s.slots.splice(Math.min(idx, s.slots.length), 0, slot);
          this.saveToolDock();
          this.renderDock();
          new Notice("方舆：已停靠进面板列");
          return;
        }
      }
      if (mergeIdx !== undefined) {
        // 落在别的浮动单元上：组组合并（tools 拼接，保留目标开合状态）
        const target = s.slots[mergeIdx];
        if (target && target !== slot) {
          target.tools = [...target.tools, ...slot.tools];
          if (slot.open) {
            target.open = true;
            this.markFlywinAnim(target);
            this.lastFlyId = this.slotActive(target);
          }
          const i = s.slots.indexOf(slot);
          if (i >= 0) s.slots.splice(i, 1);
          this.saveToolDock();
          this.renderDock();
          new Notice(`方舆：已粘合成组（${target.tools.length} 个工具）`);
        }
        return;
      }
      this.saveToolDock(); // 位置记忆
      return;
    }

    if (d.kind === "exhead") {
      const src = s.slots[d.idx!];
      if (!src) return;
      if (mergeIdx !== undefined && mergeIdx !== d.idx) {
        // 落在别的标题条上：粘合成组
        const target = s.slots[mergeIdx];
        if (target && target !== src) {
          target.tools = [...target.tools, ...src.tools];
          const j = s.slots.indexOf(src);
          if (j >= 0) s.slots.splice(j, 1);
          this.saveToolDock();
          this.renderDock();
          new Notice(`方舆：已粘合成组（${target.tools.length} 个工具，标题条可切换）`);
        }
        return;
      }
      // 面板间隙：排序
      const idx = this.exInsertIndex(ev.clientY);
      const i = s.slots.indexOf(src);
      if (i >= 0) {
        s.slots.splice(i, 1);
        s.slots.splice(Math.min(idx > i ? idx - 1 : idx, s.slots.length), 0, src);
      }
      this.saveToolDock();
      this.renderDock();
      return;
    }
  }

  /** 展开形态：打开 slot 后保证放得下——放不下就自下而上关闭其他已打开面板（保底标题条） */
  private ensureExpandedFit(slot: ToolDockSlot) {
    const st = this.plugin.settings.toolDock;
    const body = this.panelBodyEl;
    const HEAD = 30;
    const avail = Math.max(160, (body && body.clientHeight) || 560);
    const need = (sl: ToolDockSlot) =>
      HEAD + (st.heights[this.slotActive(sl)] ?? FangyuMapView.TOOLS[this.slotActive(sl)].defH);
    let guard = 60;
    while (guard-- > 0) {
      let total = 0;
      // 只算停靠槽：浮动单元的画布浮窗不占面板列的高度预算
      for (const sl of st.slots) if (!sl.floating && sl.open) total += need(sl);
      if (total <= avail) break;
      const openIdx = st.slots.map((sl, i) => (!sl.floating && sl.open && sl !== slot ? i : -1)).filter((i) => i >= 0);
      if (openIdx.length === 0) break;
      st.slots[openIdx[openIdx.length - 1]].open = false; // 最底部的先关
    }
  }

  /** 收起态落位计划：光标处应该发生什么 + 插入线画在哪。
   *  用户 2026-10-24 定的规则：并入的顺序跟落点走（图标上半区=插在前面、下半区=插在后面）；
   *  同组内部拖动 = 组内排序；跨组之间的空位 = 独立成组 */
  private planRailDrop(clientY: number, d = this.toolDrag): {
    kind: "merge" | "reorder" | "new" | "none";
    slotIdx?: number;
    index?: number;
    boundary?: number;
    flat?: number;
  } {
    if (!d || d.kind !== "rail" || d.tool == null) return { kind: "none" };
    const s = this.plugin.settings.toolDock;
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    if (!icons.length) return { kind: "none" };
    // 1) 光标真的落在某个图标框里（±2px 容差）：并入它所在的组，
    //    插在它前（上半区）或后（下半区）。**组首图标的上半区也算并入 index 0**——
    //    早先只判「上下邻同组」，落在组首上半区会退化成"独立成组"（2026-10-24 修）
    for (let i = 0; i < icons.length; i++) {
      const el = icons[i];
      const r = el.getBoundingClientRect();
      if (clientY >= r.top - 2 && clientY <= r.bottom + 2) {
        const si = Number(el.dataset.slot);
        const slot = s.slots[si];
        if (!slot) break;
        const local = Math.max(0, slot.tools.indexOf(el.dataset.tool!));
        const upper = clientY < r.top + r.height / 2;
        const idx = upper ? local : local + 1;
        const flat = i + (upper ? 0 : 1);
        if (si === d.idx) return { kind: "reorder", slotIdx: si, index: idx, flat };
        return { kind: "merge", slotIdx: si, index: idx, flat };
      }
    }
    // 2) 落在图标之间的空位：同组内部 = 组内排序；跨组 = 独立成组
    let flat = icons.length;
    for (let i = 0; i < icons.length; i++) {
      const r = icons[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        flat = i;
        break;
      }
    }
    const above = flat > 0 ? icons[flat - 1] : null;
    const below = flat < icons.length ? icons[flat] : null;
    if (above && below && above.dataset.slot === below.dataset.slot) {
      const si = Number(below.dataset.slot);
      const slot = s.slots[si];
      if (slot) {
        const localIdx = Math.max(0, slot.tools.indexOf(below.dataset.tool!));
        if (si === d.idx) return { kind: "reorder", slotIdx: si, index: localIdx, flat };
        return { kind: "merge", slotIdx: si, index: localIdx, flat };
      }
    }
    return { kind: "new", boundary: above ? Number(above.dataset.slot) + 1 : 0, flat };
  }

  /** 按落位计划画反馈：并入 = 整组高亮；插入线 = 覆盖式细线（不挤开任何图标） */
  private showRailPlan(plan: { kind: string; slotIdx?: number; flat?: number }) {
    if (plan.kind === "none" || plan.flat == null) return;
    if (plan.kind === "merge" && plan.slotIdx != null) this.showMergeHalo(plan.slotIdx);
    this.showRailCaret(plan.flat);
  }

  /** 并入光环：罩住目标组的**整段图标**（一个圆角框+辉光），不像素级给每个图标描边——
   *  对标 PS 拖面板落到组上时「整组亮起一圈」的预告 */
  private showMergeHalo(slotIdx: number) {
    const icons = Array.from(this.railEl!.querySelectorAll(`.fy-rt[data-slot="${slotIdx}"]`)) as HTMLElement[];
    if (!icons.length) return;
    const railR = this.railEl!.getBoundingClientRect();
    const top = icons[0].getBoundingClientRect().top - railR.top;
    const bottom = icons[icons.length - 1].getBoundingClientRect().bottom - railR.top;
    if (!this.mergeHaloEl || this.mergeHaloEl.parentNode !== this.railEl) {
      this.mergeHaloEl = document.createElement("div");
      this.mergeHaloEl.className = "fy-merge-halo";
      this.railEl!.appendChild(this.mergeHaloEl);
    }
    this.mergeHaloEl.style.top = `${Math.max(0, top - 3)}px`;
    this.mergeHaloEl.style.height = `${bottom - top + 6}px`;
  }

  /** 插入线：绝对定位覆盖在图标之间，不参与 flex 流（不挤开图标） */
  private showRailCaret(flatIdx: number) {
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    const railR = this.railEl!.getBoundingClientRect();
    const r0 = flatIdx > 0 ? icons[flatIdx - 1]?.getBoundingClientRect() : null;
    const r1 = flatIdx < icons.length ? icons[flatIdx]?.getBoundingClientRect() : null;
    let y: number | null = null;
    if (r0 && r1) y = (r0.bottom + r1.top) / 2 - railR.top;
    else if (r0) y = r0.bottom + 5 - railR.top;
    else if (r1) y = r1.top - 5 - railR.top;
    if (y == null) return;
    if (!this.slotCaret || this.slotCaret.parentNode !== this.railEl) {
      this.slotCaret = document.createElement("div");
      this.slotCaret.className = "fy-rt-caret";
      this.railEl!.appendChild(this.slotCaret);
    }
    this.slotCaret.style.top = `${Math.max(0, y - 1.5)}px`;
  }

  private exInsertIndex(clientY: number): number {
    const panels = Array.from(this.panelBodyEl!.querySelectorAll(".fy-expanel")) as HTMLElement[];
    for (let i = 0; i < panels.length; i++) {
      const r = panels[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return i;
    }
    return panels.length;
  }

  /** 展开态插入线：绝对定位覆盖在面板之间，不挤开面板（对标 PS 拖组时的蓝线） */
  private showExCaret(clientY: number) {
    const panels = Array.from(this.panelBodyEl!.querySelectorAll(".fy-expanel")) as HTMLElement[];
    const bodyR = this.panelBodyEl!.getBoundingClientRect();
    let idx = panels.length;
    for (let i = 0; i < panels.length; i++) {
      const r = panels[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        idx = i;
        break;
      }
    }
    const r0 = idx > 0 ? panels[idx - 1]?.getBoundingClientRect() : null;
    const r1 = idx < panels.length ? panels[idx]?.getBoundingClientRect() : null;
    let y: number | null = null;
    if (r0 && r1) y = (r0.bottom + r1.top) / 2 - bodyR.top;
    else if (r0) y = r0.bottom + 4 - bodyR.top;
    else if (r1) y = r1.top - 4 - bodyR.top;
    if (y == null) return;
    if (!this.exCaret || this.exCaret.parentNode !== this.panelBodyEl) {
      this.exCaret = document.createElement("div");
      this.exCaret.className = "fy-excaret";
      this.panelBodyEl!.appendChild(this.exCaret);
    }
    this.exCaret.style.top = `${Math.max(0, y - 1.5)}px`;
  }
  // ---------- 数据 ----------

  refresh() {
    // 图层栈：索引/层结构变了才重算「点→层」归属（每次 refresh 都算会白烧 CPU）。
    // 指纹必须含 order + filter——P1 拖排序会改赢家（B1 上层优先），只数个数不够
    const stamp = `${this.plugin.index.stats.layers.map((l) => `${l.name}:${l.count}`).join("|")}#${this.plugin.settings.layers
      .map((l) => `${l.order}:${JSON.stringify(l.filter)}`)
      .join(",")}`;
    if (stamp !== this.layersStamp) {
      this.layersStamp = stamp;
      this.syncLayers();
      this.renderLayers();
    }
    // 设置面板改过开关：按钮状态与渐强渐弱要跟上
    this.syncGridBtn();
    this.syncLabelBtn();
    this.ensureGrid();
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
    // 空状态卡片已移除（用户 2026-10-24）：visiblePlaces()===0 只代表「当前世界/
    // 图层过滤后没点」——关卡全隐、场景为空都会走到这里，弹「还没有带坐标的笔记」
    // 是误判；真正没数据时状态栏的计数已经说明问题
    const places = this.visiblePlaces();
    if (!this.didFit && places.length > 0) {
      this.didFit = true;
      this.fitDefaultView();
    }
    this.renderRoutes();
    this.updateTimeBounds();
    this.syncTimeBar();
    this.renderHistory();
    this.invalidate();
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

  // ---------- 面板内容 ----------

  /** 图层面板：按**图层栈**渲染（上=栈顶），状态全部落在 settings.layers 里（可复现） */
  private renderLayers() {
    if (!this.layersEl) return;
    this.layersEl.empty();
    this.refreshLayerIndex();
    const s = this.plugin.settings;
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    if (layers.length === 0) {
      this.layersEl.createDiv({ cls: "fy-muted", text: "暂无图层（类型笔记建好后会自动出现）" });
      return;
    }
    // 每层点数
    const counts = new Map<string, number>();
    for (const id of this.placeLayer.values()) counts.set(id, (counts.get(id) || 0) + 1);

    for (const l of layers) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      row.toggleClass("is-off", l.hidden);
      const main = row.createDiv({ cls: "fy-layer-main" });

      const eye = main.createEl("button", { cls: "fy-eye fy-icon-btn" });
      setIcon(eye, l.hidden ? "eye-off" : "eye");
      eye.title = l.hidden ? "显示此图层" : "隐藏此图层";
      eye.onclick = () => {
        this.newLayerIds.delete(l.id);
        this.soloLayer = null;
        l.hidden = !l.hidden;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
      };

      const dot = main.createDiv({ cls: "fy-dot" });
      dot.style.background = l.style.color || this.colorOf(l.filter.type || l.name);

      const name = main.createSpan({ cls: "fy-layer-name", text: l.name });
      name.title = "点击展开样式（不透明度）";
      main.createSpan({ cls: "fy-layer-count", text: String(counts.get(l.id) || 0) });

      // 新类型自动补的层：打个「新」角标，避免写完笔记却看不见（点一下即消）
      if (this.newLayerIds.has(l.id)) {
        const badge = main.createSpan({ cls: "fy-layer-new", text: "新" });
        badge.title = "新类型自动补的层（点本行任意处取消标记）";
      }
      // 锁定态指示（切换锁的 UI 在 P1 右键菜单；这里先让状态可见）
      if (l.locked) {
        const lock = main.createEl("span", { cls: "fy-layer-lock" });
        setIcon(lock, "lock");
        lock.title = "已锁定：不可选中、不可拖动";
      }

      const solo = main.createEl("button", { cls: "fy-solo fy-icon-btn" });
      setIcon(solo, "crosshair");
      solo.toggleClass("is-active", this.soloLayer === l.id);
      solo.title = this.soloLayer === l.id ? "退出只看此层" : "只看此层";
      solo.onclick = () => {
        if (this.soloLayer === l.id) {
          this.soloLayer = null;
          for (const x of s.layers) x.hidden = false;
        } else {
          this.soloLayer = l.id;
          for (const x of s.layers) x.hidden = x.id !== l.id;
        }
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
      };

      // 不透明度：点名字展开
      const extra = row.createDiv({ cls: "fy-layer-extra is-hidden" });
      name.onclick = () => {
        this.newLayerIds.delete(l.id);
        extra.toggleClass("is-hidden", !extra.hasClass("is-hidden"));
      };
      const op = l.alpha;
      const slider = extra.createEl("input", { type: "range", cls: "fy-layer-slider" });
      slider.min = "0";
      slider.max = "100";
      slider.value = String(Math.round(op * 100));
      const val = extra.createSpan({ cls: "fy-layer-op", text: `${Math.round(op * 100)}%` });
      slider.oninput = () => {
        l.alpha = Number(slider.value) / 100;
        val.setText(`${slider.value}%`);
        void this.plugin.saveSettings();
        this.invalidate();
      };
      slider.title = "双击恢复 100%";
      slider.ondblclick = () => {
        slider.value = "100";
        if (slider.oninput) slider.oninput(new Event("input"));
      };
    }
  }

  // ---------- 图层栈（方案 B）：迁移 / 归属解析 / 查询 ----------

  /** 确保每个笔记类型都有图层认领（新类型自动补到栈顶）；再解析点→层 */
  private syncLayers() {
    const s = this.plugin.settings;
    // 兼容回填：auto 字段是后加的，早期迁移出来的层没有它。在用户还能自建层
    // （P1）之前，「纯类型 + 名字与类型相同 + 默认样式」的层一律视为迁移层，
    // 让下面的自愈重排能铺到旧档（P1 自建层会显式 auto: false，不受影响）
    for (const l of s.layers) {
      if (
        l.auto === undefined &&
        l.filter.type &&
        !l.filter.tag &&
        !l.filter.dir &&
        l.name === l.filter.type &&
        Object.keys(l.style).length === 0 &&
        l.alpha === 1
      ) {
        l.auto = true;
      }
    }
    const types = this.plugin.index.stats.layers.map((l) => l.name);
    const added = ensureTypeLayers(s.layers, types, () => uid("L"));
    // 「新」标记：避免写完新类型却看不见（层出现在栈顶但用户没注意到）。
    // 运行时集合、不落盘——重载后层已存在，不会再补，标记自然消失
    for (const id of added) this.newLayerIds.add(id);
    // 自愈：早期迁移弄反的 order 归位（只动 auto 层，幂等）
    const reordered = reorderAutoLayers(s.layers, types);
    this.refreshLayerIndex();
    this.resolveLayers();
    if (added.length || reordered) void this.plugin.saveSettings();
  }

  /** F2 世界层 LOD 名单：够宽（≥ LOD_COUNTRY_PX=150px）且可见的外国，
   *  按屏幕宽度取前 MAX_LOD_COUNTRIES 个（点数预算的硬闸）。低于 ZOOM_LOD 不启用。 */
  private lodCountries(
    mode: "flat" | "globe",
    centerLng: number,
    halfLng: number,
    pxPerDeg: number,
    onScreen: (c: WorldAdmin1Country) => boolean
  ): WorldAdmin1Country[] {
    if (this.zoom < ZOOM_LOD || !this.worldAdmin1 || this.rotating) return [];
    const out: WorldAdmin1Country[] = [];
    let budget = LOD_POINT_BUDGET;
    for (const c of visibleAdmin1Countries(
      this.worldAdmin1,
      mode,
      { centerLng, halfLng, zoom: this.zoom, pxPerDeg },
      LOD_COUNTRY_PX
    )) {
      // 「经度窗口可见」不等于「在屏幕上」——不筛的话美国/澳洲/南极会按宽度
      // 排在前面，把点数预算吃光，真正在画面中央的日本反而挤不进来
      if (!onScreen(c)) continue;
      if (c.midPts > budget) continue;
      budget -= c.midPts;
      out.push(c);
    }
    this.lastLodInfo = out.map((c) => ({ n: c.name, pts: c.midPts }));
    return out;
  }

  /** 国家中心是否真的落在视口里（LOD 预算按「最显眼」排序，不能被半个盒子在
   *  正面半球的国家骗到——阿拉斯加、澳洲、南极的盒子都"可见"，但人不在画面里）。 */
  private centerOnScreen(lng: number, lat: number): boolean {
    const s = this.project({ gLng: lng, gLat: lat });
    if (s.visible === false) return false;
    return s.x >= 0 && s.x <= this.w && s.y >= 0 && s.y <= this.h;
  }

  private lodCountryNames(
    mode: "flat" | "globe",
    centerLng: number,
    halfLng: number,
    pxPerDeg: number,
    onScreen: (c: WorldAdmin1Country) => boolean
  ): Set<string> {
    // 底图已经是 10m（precision ≤ 10）时不需要 LOD 补丁——110m 的帽子摘了。
    // 注意是「≤」：110m 底图 precision=110，写成 >= 会把 LOD 永久关掉（踩过）
    if ((this.world?.precision ?? 110) <= 10) return new Set();
    return new Set(this.lodCountries(mode, centerLng, halfLng, pxPerDeg, onScreen).map((c) => c.name));
  }

  private refreshLayerIndex() {
    this.layerById.clear();
    for (const l of this.plugin.settings.layers) this.layerById.set(l.id, l);
  }

  /** 点 → 图层：B1 上层优先（order 大的先），一个点只归一层、只画一次 */
  private resolveLayers() {
    this.placeLayer.clear();
    for (const p of this.plugin.index.places) {
      const l = resolveLayerOf(this.plugin.settings.layers, p);
      if (l) this.placeLayer.set(p.id, l.id);
    }
  }

  /** 隐藏的图层名（序列化/截图 JSON 用；兼容老格式的「类型名」） */
  private hiddenLayerNames(): string[] {
    return this.plugin.settings.layers.filter((l) => l.hidden).map((l) => l.name);
  }

  private layerOf(p: Place): DockLayer | null {
    const id = this.placeLayer.get(p.id);
    return id ? this.layerById.get(id) ?? null : null;
  }

  private colorOfPlace(p: Place): string {
    return this.layerOf(p)?.style.color || this.colorOf(p.layer);
  }

  private alphaOfPlace(p: Place): number {
    return this.layerOf(p)?.alpha ?? 1;
  }

  /** 当前可见的点：世界过滤之后再按图层隐藏过滤 */
  private visiblePlaces(): Place[] {
    return this.plugin.index.visible(NO_HIDDEN).filter((p) => !this.layerOf(p)?.hidden);
  }

  /** 调试用：图层匹配报告（控制台 `__fangyuLayerReport()`） */
  layerReport() {
    const rows = [...this.plugin.settings.layers]
      .sort((a, b) => b.order - a.order)
      .map((l) => ({
        层: l.name,
        order: l.order,
        过滤: JSON.stringify(l.filter),
        点数: [...this.placeLayer.values()].filter((id) => id === l.id).length,
        可见: !l.hidden,
        锁定: l.locked,
        透明度: l.alpha,
        样式: JSON.stringify(l.style),
      }));
    console.table(rows);
    return rows;
  }

  private renderHistory() {
    const el = this.historyEl;
    if (!el) return;
    el.empty();
    const done = this.plugin.history.undoEntries(); // 旧 → 新
    const future = this.plugin.history.redoEntries(); // next-to-redo 在前
    if (!done.length && !future.length) {
      el.createDiv({ cls: "fy-muted", text: "还没有坐标修改。拖动标记改坐标后，这里可以逐步回退。" });
      return;
    }
    done.forEach((op, i) => {
      const row = el.createDiv({ cls: "fy-history-row" });
      row.createSpan({ cls: "fy-history-idx", text: String(i + 1) });
      row.createSpan({ cls: "fy-history-name", text: op.label || op.title });
      row.createSpan({
        cls: "fy-history-meta",
        text: `${op.after.lat.toFixed(3)}, ${op.after.lng.toFixed(3)}`,
      });
      row.title = `点击回退到第 ${i + 1} 步之后的状态`;
      row.onclick = () => void this.jumpHistoryBack(i);
    });
    el.createDiv({ cls: "fy-history-now", text: "● 当前状态" });
    future.forEach((op, k) => {
      const row = el.createDiv({ cls: "fy-history-row is-redo" });
      row.createSpan({ cls: "fy-history-idx", text: "↷" });
      row.createSpan({ cls: "fy-history-name", text: op.label || op.title });
      row.title = `点击连做 ${k + 1} 步重做到这里`;
      row.onclick = () => void this.jumpHistoryForward(k);
    });
  }

  /** 回退到第 i 步（0 基）之后：把之后的步骤逐个撤销 */
  private async jumpHistoryBack(i: number) {
    const n = this.plugin.history.undoEntries().length - 1 - i;
    for (let k = 0; k < n; k++) await this.plugin.undoEdit();
  }

  /** 连做 (k+1) 次重做，落到 future 的第 k 步 */
  private async jumpHistoryForward(k: number) {
    for (let n = 0; n <= k; n++) await this.plugin.redoEdit();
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
      this.syncGridBtn();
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
      this.syncGridBtn();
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
        // 正常跑完的落定路径：跨过球↔平面阈值时按钮的可用状态要跟上
        this.syncGridBtn();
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
    const places = this.visiblePlaces();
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

  /**
   * 经纬网与省名两个开关共用的渐强渐弱循环 + 经纬网强调线的呼吸。
   * 开关瞬间 ease 到目标（~420ms），都到位后循环只推进相位、按 ~24fps 重绘，
   * 不跟满帧跑；两个都关且淡出到位就自己停。导出逐帧时相位冻结，保证可复现。
   */
  private ensureGrid() {
    if (this.gridRaf) return;
    const s = this.plugin.settings;
    // 只有「经纬网开着（要呼吸）」或「两个淡入淡出还没到位」才需要循环
    const animating =
      Math.abs((s.globeGraticule ? 1 : 0) - this.gridFade) > 0.004 ||
      Math.abs((s.provinceLabelTiers ? 0 : 1) - this.labelMix) > 0.004;
    if (!s.globeGraticule && !animating) return;
    let last = performance.now();
    let painted = last;
    const step = (now: number) => {
      if (document.hidden) {
        this.gridRaf = 0;
        return;
      }
      const g = this.plugin.settings.globeGraticule ? 1 : 0;
      const l = this.plugin.settings.provinceLabelTiers ? 0 : 1;
      const dt = Math.min(120, now - last);
      last = now;
      // 帧率无关的指数逼近：420ms 内走完 99.8%
      const k = 1 - Math.pow(0.002, dt / 420);
      this.gridFade += (g - this.gridFade) * k;
      this.labelMix += (l - this.labelMix) * k;
      if (g > 0) this.gridPhase = (this.gridPhase + (dt / 16.67) * 7.5) % 3600;
      // 呼吸期间 24fps 足够；淡入淡出期间跟满帧才顺
      const moving = Math.abs(g - this.gridFade) > 0.01 || Math.abs(l - this.labelMix) > 0.01;
      if (now - painted > (moving ? 0 : 1000 / 24)) {
        painted = now;
        if (this.isViewActive()) this.invalidate();
      }
      if (
        g <= 0 &&
        this.gridFade <= 0.004 &&
        Math.abs(l - this.labelMix) <= 0.004
      ) {
        this.gridFade = 0;
        this.labelMix = l;
        this.gridRaf = 0;
        return;
      }
      this.gridRaf = requestAnimationFrame(step);
    };
    this.gridRaf = requestAnimationFrame(step);
  }

  private stopGrid() {
    if (this.gridRaf) {
      cancelAnimationFrame(this.gridRaf);
      this.gridRaf = 0;
    }
    this.gridFade = 0;
  }

/** 强调线的呼吸系数：8s 一个来回，幅度很小，只让锚点线「活着」不抢戏。
   *  导出/图版期间相位冻结（可复现），系统开了「减少动态」就取中间值不动。 */
private gridBreath(): number {
  if (this.exportingFrames || this.stillExport) return 0.9;
  if (this.player?.reduced) return 0.9;
  return 0.84 + 0.16 * (0.5 + 0.5 * Math.sin((this.gridPhase * Math.PI) / 180));
  }

  /** 每段用二次贝塞尔弯一下，curve=0 就是直线 */
  /** 路线折线（R6.4 / C3）：相邻两站球面角距 > 5° 走大圆——步长 ≤2° 逐点投影，
   *  长线（西安→敦煌 1600km）贴着地表走，不再"浮在空中的直线"；
   *  短程保持屏幕贝塞尔（`风格:` 那套曲度预设继续有效）。
   *  `fallback` 是已经投影过的锚点（球模式已按可见性筛过站），
   *  站数对不上时退回老算法，绝不画错。 */
  private routePolyline(
    stops: Array<{ gLat: number; gLng: number }>,
    curve: number,
    fallback: Array<{ x: number; y: number }>
  ): Array<{ x: number; y: number }> {
    if (stops.length < 2 || fallback.length !== stops.length) return this.curveRoute(fallback, curve);
    const out: Array<{ x: number; y: number }> = [this.project(stops[0])];
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1];
      const b = stops[i];
      const ang = gcAngleDeg(a.gLat, a.gLng, b.gLat, b.gLng);
      if (ang > 5) {
        const n = Math.max(2, Math.ceil(ang / 2));
        for (let k = 1; k <= n; k++) {
          const q = gcPointAt(a.gLat, a.gLng, b.gLat, b.gLng, k / n);
          out.push(this.project({ gLng: q.lng, gLat: q.lat }));
        }
      } else {
        const seg = this.curveRoute([this.project(a), this.project(b)], curve);
        for (let k = 1; k < seg.length; k++) out.push(seg[k]);
      }
    }
    return out;
  }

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
      const pts = this.routePolyline(r.stops, r.curve, anchors);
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
      const lineAlpha = showProgress ? 0.22 : r.flow ? 0.62 : 0.68;
      // R6.3：白色衬底先描一遍——压在密集省界上，线才不会断成虚虚线
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = r.width + 2.4;
      ctx.stroke();
      ctx.strokeStyle = this.hexA(r.color, lineAlpha);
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
      // R6.2：箭头尺寸随线宽（原来写死 7，粗线细头看着像两根东西），
      // 填充 alpha 与线一致
      const headSize = 5 + r.width * 2.2;
      const headColor = this.hexA(r.color, lineAlpha);
      if ((r.arrow === "end" || r.arrow === "both") && inDisk(tail)) {
        this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), headColor, headSize);
      }
      if ((r.arrow === "both" || r.arrow === "start") && inDisk(pts[0])) {
        const second = pts[1] || tail;
        this.drawArrowHead(ctx, pts[0].x, pts[0].y, Math.atan2(pts[0].y - second.y, pts[0].x - second.x), headColor, headSize);
      }

      ctx.restore();
    }
  }

  private renderRoutes() {
    const el = this.routesEl;
    if (!el) return;
    const routes = this.plugin.index.routes;
    el.empty();
    if (routes.length === 0) {
      el.createDiv({ cls: "fy-muted", text: "暂无路线" });
      return;
    }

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
    this.updateStatus();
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
    // 浮动单元（拖出栏外的槽位）别被窗口变化甩出画布：位置以 settings 为准，纠回界内。
    // （早年这里选择器写的是 .fy-floatbar——改名 .fy-floaticon 后成了死代码，
    //  浮窗实际根本不回收，与 07 文档「resize 会把越界浮窗收回来」不符，本次一并修）
    const dock = this.plugin.settings.toolDock;
    let floatClamped = false;
    for (const sl of dock.slots) {
      if (!sl.floating || sl.fx == null || sl.fy == null) continue;
      const nx = Math.max(4, Math.min(sl.fx, Math.max(4, this.w - 40)));
      const ny = Math.max(4, Math.min(sl.fy, Math.max(4, this.h - 40)));
      if (nx !== sl.fx || ny !== sl.fy) {
        sl.fx = nx;
        sl.fy = ny;
        floatClamped = true;
      }
    }
    if (floatClamped) {
      this.saveToolDock();
      this.renderDock();
    }
    // 状态章按新宽度重新评估要不要把 chip 收进 ⋯（宽度变了但内容 key 可能没变）
    this.updateStatus(true);
  }

  /** 帧时（R5 仪表）：draw() 的耗时，进截图 JSON 的 drawMs */
  private lastDrawMs = 0;

  private draw() {
    const t0 = performance.now();
    try {
      this.drawCore();
    } finally {
      this.lastDrawMs = performance.now() - t0;
    }
  }

  private drawCore() {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.w, this.h);
    // 注记计数与占位表每帧清零（在 globe/flat 里画注记时再填）
    this.lastLabelInfo = { provinces: 0, foreign: 0 };
    this.labelPlaced = [];

    if (this.globeActive) {
      // 球模式：整帧地理内容裁进球盘。陆地/经纬网/路线/标记不管因为什么原因
      // （贝塞尔鼓包、陈旧画布、模式切换帧）都漏不出去；球外只留纸面底色，
      // 比例尺与出处角标裁完再画。球体盘和球缘不裁——压在裁切边上会细一半
      const R = globeRadius(this.zoom);
      // 球盘底色 + 落影（R1.2）：影子画在 clip 之前、落在外缘纸面上，把球从
      // 纸面「抬起来」。不能带进 clip 里那层——否则陆地也带影子
      ctx.save();
      ctx.shadowColor = "rgba(70,62,50,0.18)";
      ctx.shadowBlur = 18 * this.unit;
      ctx.shadowOffsetY = 6 * this.unit;
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.fillStyle = SEA;
      ctx.fill();
      ctx.restore();
      // 球缘那圈灰线单独描（不带影子）
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
      ctx.strokeStyle = RIM;
      ctx.lineWidth = 1.2 * this.unit;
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
    ctx.fillStyle = SEA;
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
      const foreignArea = fc && fc !== "中国" ? this.foreignArea(fc, fa) : undefined;
      const path = prov?.path ?? foreignArea?.path;
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (path) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = LAND;
          ctx.fill(path, "evenodd");
          ctx.strokeStyle = COAST_CN;
          ctx.lineWidth = 1.6 * this.unit / scale;
          ctx.stroke(path);
          // 省内还想看市/县界：裁剪在省的范围里，省外的不会漏出来
          if (lv.admin3 && this.admin3) {
            const pr = this.admin3.find((x) => x.name === fa);
            if (pr) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = admin1Border(0.22);
              ctx.lineWidth = 0.5 * this.unit / scale;
              ctx.stroke(pr.path);
              ctx.restore();
            }
          }
          if (lv.admin2) {
            if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
            if (this.admin2) {
              ctx.save();
              ctx.clip(path, "evenodd");
              ctx.strokeStyle = admin1Border(0.3);
              ctx.lineWidth = 0.8 * this.unit / scale;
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
      // F2 LOD：聚焦时优先用该国 admin-1 的 10m 环做国土（填充 + 轮廓都细一档），
      // 不再拿 110m 国家环凑合——数据没到位才退回 110m
      if (!this.worldAdmin1 && !this.worldAdmin1Loading) void this.ensureWorldAdmin1();
      const fc1 = this.worldAdmin1?.byCountry.get(fc);
      const shell = fc1?.areas?.length ? fc1.path : c?.path;
      if (this.plugin.settings.outlineGraticule) this.drawGraticule(ctx);
      if (c && shell) {
        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          // 国土填充与最外那圈国界分开受开关管（同球模式，见那边注释）：
          // 关「国」= 不画最外层那圈线；两级全关 = 空白地图
          if (lv.country || lv.admin1) {
            ctx.fillStyle = LAND;
            ctx.fill(shell, "evenodd");
            if (lv.country) {
              ctx.strokeStyle = COAST_CN;
              ctx.lineWidth = 1.6 * this.unit / scale;
              ctx.stroke(shell);
            }
          }
          if (fc1 && lv.admin1) {
            ctx.save();
            ctx.clip(shell, "evenodd");
            ctx.strokeStyle = "rgba(120,113,98,0.55)";
            ctx.lineWidth = 1.1 * this.unit / scale;
            ctx.stroke(fc1.path);
            ctx.restore();
          }
          // 外国二级区：平面走合并 Path2D，一次 stroke
          if (lv.admin2 && this.zoom >= 5.5) {
            this.ensureWorldAdmin2(fc);
            const a2 = this.worldAdmin2For === fc ? this.worldAdmin2 : null;
            if (a2) {
              ctx.save();
              ctx.clip(shell, "evenodd");
              ctx.strokeStyle = BORDER_ADMIN2;
              ctx.lineWidth = 0.6 * this.unit / scale;
              ctx.stroke(a2.path);
              ctx.restore();
            }
          }
          ctx.restore();
        }
        // 外国一级区中文注记（F5）：屏幕空间，copies 循环外画一次；
        // 与一级区内界同受「省」开关管，再受「省名」开关管
        if (fc1 && this.plugin.settings.outlineLabels) this.drawForeignLabels(ctx, fc1.areas);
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
          ctx.fillStyle = LAND;
          ctx.fill(wd.land, "evenodd");

          if (lv0.continent) {
            // 世界海岸白衬底 + 加粗（同球面）
            ctx.strokeStyle = "rgba(255,255,255,0.85)";
            ctx.lineWidth = 2.1 * this.unit / scale;
            ctx.stroke(wd.land);
            ctx.strokeStyle = COAST_WORLD;
            ctx.lineWidth = 1.2 * this.unit / scale;
            ctx.stroke(wd.land);
          }
          if (lv0.country) {
            ctx.strokeStyle = admin1Border(0.7);
            ctx.lineWidth = 1.3 * this.unit / scale;
            // F2 世界层 LOD（平面）：够宽的国家换 10m 抽稀 Path2D（现成的，几乎免费）
            const lodList = this.lodCountries("flat", this.center.lng, halfLng, pxPerDeg, (c) =>
              this.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
            );
            const lodNames = new Set(lodList.map((c) => c.name));
            for (const c of wd.countries) {
              if (lodNames.has(c.name)) continue;
              const [, b, , y2] = c.box;
              if (!lngBoxVisible(this.center.lng, halfLng, c.box)) continue;
              if (y2 < minLat || b > maxLat) continue;
              ctx.strokeStyle = "rgba(255,255,255,0.8)";
              ctx.lineWidth = 1.9 * this.unit / scale;
              ctx.stroke(c.path);
              ctx.strokeStyle = BORDER_ADMIN1;
              ctx.lineWidth = 1.3 * this.unit / scale;
              ctx.stroke(c.path);
            }
            for (const c of lodList) {
              ctx.fillStyle = LAND;
              ctx.fill(c.midPath, "evenodd");
              if (lv0.country) {
                ctx.strokeStyle = "rgba(255,255,255,0.8)";
                ctx.lineWidth = 1.9 * this.unit / scale;
                ctx.stroke(c.midPath);
                ctx.strokeStyle = admin1Border(0.7);
                ctx.lineWidth = 1.3 * this.unit / scale;
                ctx.stroke(c.midPath);
              }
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
        ctx.fillStyle = LAND;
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
        ctx.strokeStyle = BORDER_ADMIN1;
        ctx.lineWidth = 0.85 * this.unit / scale;
        // R5.1：合并成一条 Path2D（34 → 1 次 stroke），按 outline 对象缓存
        if (this.mergedProvinceSrc !== o) {
          const mp = new Path2D();
          for (const p of o.provinces) mp.addPath(p.path);
          this.mergedProvincePath = mp;
          this.mergedProvinceSrc = o;
        }
        ctx.stroke(this.mergedProvincePath!);
      }

      // 外国一级区界：不用手动聚焦——一国在画面上够大就自动画。
      // 门槛见 MIN_COUNTRY_PX：世界全景只有大国够格，放大后更多国家「长出来」。
      if (lv.admin1 && !fc && this.zoom <= 12) {
        if (!this.worldAdmin1 && !this.worldAdmin1Loading) void this.ensureWorldAdmin1();
        if (this.worldAdmin1) {
          const halfLng = this.w / 2 / pxPerDeg;
          const list = visibleAdmin1Countries(this.worldAdmin1, "flat", {
            centerLng: this.center.lng,
            halfLng,
            zoom: this.zoom,
            pxPerDeg,
          });
          if (list.length) {
            ctx.strokeStyle = BORDER_ADMIN1;
            ctx.lineWidth = 0.85 * this.unit / scale;
            for (const c of list) ctx.stroke(c.path);
          }
        }
      }

      // 县级：按省分块 + 视口裁剪，只画看得见的省
      if (lv.admin3 && this.zoom >= 7 && !this.rotating) {
        if (!this.admin3 && !this.admin3Loading) void this.ensureAdmin3();
        if (this.admin3) {
          const halfLng3 = this.w / 2 / pxPerDeg;
          const zs3 = Math.pow(2, this.zoom);
          const maxLat3 = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs3, 0);
          const minLat3 = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs3, 0);
          ctx.strokeStyle = admin1Border(0.22);
          ctx.lineWidth = 0.5 * this.unit / scale;
          for (const pr of this.admin3) {
            const [, b, , y2] = pr.box;
            if (!lngBoxVisible(this.center.lng, halfLng3, pr.box)) continue;
            if (y2 < minLat3 || b > maxLat3) continue;
            // 分层（对齐外国判宽那套）：省在画面上窄于 MIN_PROVINCE_PX，县界画了也是一团糊
            if ((pr.box[2] - pr.box[0]) * pxPerDeg < MIN_PROVINCE_PX) continue;
            ctx.stroke(pr.path);
          }
        }
      }

      // 市级：数据按需下载；缩放小于 5.5 时画了也是糊成一团，直接跳过
      if (lv.admin2 && this.zoom >= 5.5) {
        if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
        if (this.admin2) {
          ctx.strokeStyle = BORDER_ADMIN2;
          ctx.lineWidth = 0.6 * this.unit / scale;
          ctx.stroke(this.admin2.path);
        }
      }

      // 海岸线：开「国」时加粗；只开「省」时细描（否则陆地悬空）；全关不画
      if (lv.country) {
        // 中国海岸：白衬底 3.4→2.6、线 1.7→1.5（R4.2 收敛）——
        // 强调靠颜色深浅，不靠粗细硬压；与外国海岸 1.0 在 1.0–1.5 汇合
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2.6 * this.unit / scale;
        ctx.stroke(o.country);
        ctx.strokeStyle = COAST_CN;
        ctx.lineWidth = 1.5 * this.unit / scale;
        ctx.stroke(o.country);
      } else if (lv.admin1) {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1 * this.unit / scale;
        ctx.stroke(o.country);
      }
      ctx.restore();
    }

    if (this.plugin.settings.outlineLabels) {
      this.drawCountryLabels(ctx);
      if (lv.admin1) this.drawProvinceLabels(ctx);
      if (lv.admin1 && !fc) this.drawWorldForeignLabels(ctx);
    }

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
      const foreignArea = fc && fc !== "中国" ? this.foreignArea(fc, fa) : undefined;
      const rings = prov?.rings ?? foreignArea?.area.rings;
      if (rings) {
        ctx.save();
        ctx.fillStyle = LAND;
        ctx.strokeStyle = COAST_CN;
        ctx.lineWidth = 1.6 * this.unit;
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
      // F2 LOD：聚焦时优先用该国 admin-1 的 10m 环（填充与轮廓都细一档），
      // 数据没到位才退回 110m 国家环
      if (!this.worldAdmin1 && !this.worldAdmin1Loading) void this.ensureWorldAdmin1();
      const fc1 = this.worldAdmin1?.byCountry.get(fc);
      const shell = fc1?.areas?.length ? fc1.rings : c?.rings;
      if (c && shell) {
        ctx.save();
        ctx.lineJoin = "round";
        // 国土填充与最外那圈国界分开受开关管（用户 2026-10-24 的需求：法国最外层
        // 那层直来直去的线想关掉）——关「国」= 不画国界；两级全关 = 空白地图
        if (lv.country || lv.admin1) {
          ctx.fillStyle = LAND;
          ctx.beginPath();
          for (const ring of shell) traceGlobeRing(ctx, ring, cam);
          ctx.fill("evenodd");
          if (lv.country) {
            ctx.strokeStyle = COAST_CN;
            ctx.lineWidth = 1.6 * this.unit;
            // 只描外轮廓：内界随后由一级区那一遍用更轻的线盖上去
            ctx.stroke();
          }
        }
        if (fc1 && lv.admin1) {
          // 一级区内界裁在国土里画：沿岸区的环就是海岸线，不裁的话国界上会
          // 有一圈完整的细线，「关国」也关不干净——裁掉外半圈，最多剩一道细影
          ctx.save();
          ctx.beginPath();
          for (const ring of shell) traceGlobeRing(ctx, ring, cam);
          ctx.clip();
          ctx.beginPath();
          for (const ring of fc1.rings) traceGlobeRing(ctx, ring, cam);
          ctx.strokeStyle = "rgba(120,113,98,0.55)";
          ctx.lineWidth = 1.1 * this.unit;
          ctx.stroke();
          ctx.restore();
        }
        // 外国二级区（admin-2）：与中国「市」同一套门槛（z≥5.5）与样式
        if (lv.admin2 && this.zoom >= 5.5) {
          this.ensureWorldAdmin2(fc);
          const a2 = this.worldAdmin2For === fc ? this.worldAdmin2 : null;
          if (a2) {
            ctx.save();
            ctx.beginPath();
            for (const ring of shell) traceGlobeRing(ctx, ring, cam);
            ctx.clip();
            ctx.beginPath();
            for (const ring of a2.rings) traceGlobeRing(ctx, ring, cam);
            ctx.strokeStyle = BORDER_ADMIN2;
            ctx.lineWidth = 0.6 * this.unit;
            ctx.stroke();
            ctx.restore();
          }
        }
        ctx.restore();
        // 注记：国名（只标聚焦的这国——邻居的陆地没画，名字会飘在空处）→ 一级区名
        if (this.plugin.settings.outlineLabels) {
          this.drawCountryLabels(ctx, countryZh(fc));
          if (fc1 && lv.admin1) this.drawForeignLabels(ctx, fc1.areas);
        }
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
        ctx.fillStyle = LAND;
        ctx.beginPath();
        // 10m 底图有 5000+ 环 / 7.9 万点，全 trace 一帧要 90ms 量级；
        // 逐环包围盒把视口外的整条跳过（110m 只有 128 环，不需要这层）
        if (wd.landBoxes.length === wd.landRings.length) {
          for (let i = 0; i < wd.landRings.length; i++) {
            const b = wd.landBoxes[i];
            if (!globeBoxVisible(cam, b as [number, number, number, number], (b[0] + b[2]) / 2)) continue;
            traceGlobeRing(ctx, wd.landRings[i], cam);
          }
        } else {
          for (const ring of wd.landRings) traceGlobeRing(ctx, ring, cam);
        }
        ctx.fill("evenodd");
        if (lv.continent) {
          // 世界海岸：和中国同一套「贴纸」待遇，细一档（R4.3 + 2026-10-24 加粗）
          ctx.strokeStyle = "rgba(255,255,255,0.85)";
          ctx.lineWidth = 2.1 * this.unit;
          ctx.stroke();
          ctx.strokeStyle = COAST_WORLD;
          ctx.lineWidth = 1.2 * this.unit;
          ctx.stroke();
        }
        if (lv.country) {
          ctx.lineWidth = 0.9 * this.unit;
          // F2 世界层 LOD：够宽的国家改用 10m 抽稀环（见下方补丁），110m 那遍跳过它们
          const lodNames = this.lodCountryNames("globe", cam.lng, 90, 0, (c) =>
            this.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
          );
          // 球缘淡出（R3.1，国界层）+ 合并描边（R5.1）：176 国 → ≤5 次 stroke
          const buckets = limbBuckets(
            wd.countries.filter((c) => !lodNames.has(c.name)),
            cam
          );
          for (let i = 1; i < buckets.length; i++) {
            if (!buckets[i].length) continue;
            ctx.beginPath();
            for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
            // 白衬底（和中国同一套「贴纸」做法，细一档）：压在经纬网/外国内部界上不发虚
            ctx.strokeStyle = "rgba(255,255,255,0.8)";
            ctx.lineWidth = 1.9 * this.unit;
            ctx.stroke();
            ctx.strokeStyle = admin1Border((0.7 * i) / 5);
            ctx.lineWidth = 1.3 * this.unit;
            ctx.stroke();
          }
          // 10m 补丁：填充盖住 110m 海岸线，再描真实轮廓（球缘淡出档位同 110m 那套）
          if (lodNames.size && this.worldAdmin1) {
            for (const c of this.worldAdmin1.countries) {
              if (!lodNames.has(c.name)) continue;
              const midLat = (c.latMin + c.latMax) / 2;
              const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
              const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
              if (fade <= 0.02) continue;
              ctx.fillStyle = LAND;
              ctx.beginPath();
              for (const ring of c.midRings) traceGlobeRing(ctx, ring, cam);
              ctx.fill("evenodd");
              // 轮廓：在同一条 path 上描（不重复 trace）。这里是 110m 那遍跳过 LOD 国家
              // 之后的替代品——不加这段，LOD 国家的国界就只剩省层那条细线，「全覆盖」断档
              if (lv.country) {
                ctx.strokeStyle = "rgba(255,255,255,0.8)";
                ctx.lineWidth = 1.9 * this.unit;
                ctx.stroke();
                ctx.strokeStyle = admin1Border(0.7 * fade);
                ctx.lineWidth = 1.3 * this.unit;
                ctx.stroke();
              }
            }
          }
        }
        ctx.restore();
      }
    }

    // 中国陆地（国界环 evenodd：大陆 + 岛屿 + 南海诸岛）
    if (lv.country || lv.admin1 || lv.admin2 || lv.admin3) {
      ctx.save();
      ctx.fillStyle = LAND;
      ctx.beginPath();
      for (const ring of o.countryRings) traceGlobeRing(ctx, ring, cam);
      ctx.fill("evenodd");
      ctx.restore();
    }

    // 经纬网：压在陆地之上、边界之下，边界与标记始终清晰
    if (this.gridFade > 0.004) globeGraticule(ctx, cam, this.gridFade, 0.4, this.gridBreath(), this.unit);

    // 省界（R5.2 拖拽中先不画：松手一帧内补回全量）
    if (lv.admin1 && !this.rotating) {
      ctx.save();
      ctx.strokeStyle = BORDER_ADMIN1;
      ctx.lineWidth = 0.85 * this.unit;
      ctx.lineJoin = "round";
      // R5.1：34 个省的环进同一条 path，一次 stroke
      ctx.beginPath();
      for (const p of o.provinces) {
        for (const ring of p.rings) traceGlobeRing(ctx, ring, cam);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 外国一级区界：与平面同一套门槛——一国在球面上够宽才画它的内部界。
    // 球面用投影后的横向跨度算：R·cos(lat)·Δλ 就是那一段经度在屏幕上的弧长。
    if (lv.admin1 && !fc && !this.rotating) {
      if (!this.worldAdmin1 && !this.worldAdmin1Loading) void this.ensureWorldAdmin1();
      if (this.worldAdmin1) {
        // 球面上任一时刻最多看到 ±90° 经度
        const list = visibleAdmin1Countries(this.worldAdmin1, "globe", {
          centerLng: cam.lng,
          halfLng: 90,
          zoom: this.zoom,
        });
        if (list.length) {
          ctx.save();
          ctx.lineWidth = 0.85 * this.unit;
          ctx.lineJoin = "round";
          // 球缘淡出（R3.1）+ 合并描边（R5.1）：71 国 → ≤5 次 stroke
          const buckets = limbBuckets(list, cam);
          for (let i = 1; i < buckets.length; i++) {
            if (!buckets[i].length) continue;
            ctx.strokeStyle = admin1Border((0.55 * i) / 5);
            ctx.beginPath();
            for (const ring of buckets[i]) traceGlobeRing(ctx, ring, cam);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 市界：与平面同一缩放门槛（5.5），球面深层缩放也不再缺界
    if (lv.admin2 && this.zoom >= 5.5 && !this.rotating) {
      if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
      if (this.admin2) {
        ctx.save();
        ctx.strokeStyle = BORDER_ADMIN2;
        ctx.lineWidth = 0.6 * this.unit;
        ctx.lineJoin = "round";
        ctx.beginPath();
        for (const ring of this.admin2.rings) traceGlobeRing(ctx, ring, cam);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 县界（球面，⑥）：与平面同一缩放门槛；逐省按屏幕宽度分层——省窄于
    // MIN_PROVINCE_PX 时县界画了也是一团糊。数据在按需缓存里就有坐标环，
    // 2026-10-24 起 Admin3Province 保留 rings，球面才画得了（原先只有 Path2D）
    if (lv.admin3 && this.zoom >= 7 && !this.rotating) {
      if (!this.admin3 && !this.admin3Loading) void this.ensureAdmin3();
      if (this.admin3) {
        ctx.save();
        ctx.strokeStyle = admin1Border(0.22);
        ctx.lineWidth = 0.5 * this.unit;
        ctx.lineJoin = "round";
        ctx.beginPath();
        const R = globeRadius(this.zoom);
        for (const pr of this.admin3) {
          if (!globeBoxVisible(cam, pr.box, (pr.box[0] + pr.box[2]) / 2)) continue;
          const midLat = (pr.box[1] + pr.box[3]) / 2;
          const wpx = (((pr.box[2] - pr.box[0]) * Math.PI) / 180) * R * Math.cos((midLat * Math.PI) / 180);
          if (wpx < MIN_PROVINCE_PX) continue;
          // 省中心不在屏上就不 trace：大片省（内蒙/新疆）的 bbox 很容易「碰巧可见」，
          // 一 trace 就是几万个县界顶点（实测 z7.2 全开 136ms，加这条后大幅回落）
          if (!this.centerOnScreen((pr.box[0] + pr.box[2]) / 2, midLat)) continue;
          for (const ring of pr.rings) traceGlobeRing(ctx, ring, cam);
        }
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
        ctx.lineWidth = 2.6 * this.unit;
        ctx.stroke();
        ctx.strokeStyle = COAST_CN;
        ctx.lineWidth = 1.5 * this.unit;
      } else {
        ctx.strokeStyle = "#a49b8b";
        ctx.lineWidth = 1.1 * this.unit;
      }
      ctx.stroke();
      ctx.restore();
    }

    // 球缘内侧渐暗（R1.3）：径向渐变把球面边缘压暗一档——它同时是「大气」，
    // 也是球缘糊成格子布的第一道解药（R3 还会按国家淡出）。画在 clip 内，
    // fillRect 铺满画布但被球盘裁住，所以只压在球面边缘那一圈
    {
      const R = globeRadius(this.zoom);
      const g = ctx.createRadialGradient(this.w / 2, this.h / 2, R * 0.84, this.w / 2, this.h / 2, R);
      g.addColorStop(0, "rgba(96,110,126,0)");
      g.addColorStop(1, "rgba(96,110,126,0.16)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // 注记三层（占位优先级：国名 → 中国省名 → 外国一级区名）
    if (this.plugin.settings.outlineLabels && !this.rotating) {
      this.drawCountryLabels(ctx);
      if (lv.admin1) this.drawProvinceLabels(ctx);
      if (lv.admin1 && !fc) this.drawWorldForeignLabels(ctx);
    }

    this.lastTileInfo = { z: this.zoom, drawn: 1, missing: 0 };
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
    this.lastLabelInfo.provinces = paintLabels(ctx, this.frame(), o.provinces, {
      dim: this.player?.playing ? 0.3 : 1,
      markers: this.visiblePlaces(),
      tierMix: this.labelMix,
      placed: this.labelPlaced,
    });
  }

  /** 国名注记（③）：中国 + 够宽的在屏外国，锚在各自主集群中心 */
  private countryLabelItems(): CountryLabelItem[] {
    const out: CountryLabelItem[] = [];
    const pxPerDeg = (256 * Math.pow(2, this.zoom)) / 360;
    const cosAt = (lat: number) => (this.globeActive ? Math.cos((lat * Math.PI) / 180) : 1);
    const b = this.outline?.boundsMain;
    if (b) {
      const midLat = (b.minLat + b.maxLat) / 2;
      const spanLng = b.maxLng - b.minLng;
      out.push({
        zh: "中国",
        lng: (b.minLng + b.maxLng) / 2,
        lat: midLat,
        wpx: spanLng * pxPerDeg * cosAt(midLat),
      });
    }
    const wd = this.world;
    if (wd) {
      for (const c of wd.countries) {
        const midLat = (c.latMin + c.latMax) / 2;
        const wpx = c.halfSpanLng * 2 * pxPerDeg * cosAt(midLat);
        if (wpx < MIN_COUNTRY_LABEL_PX) continue;
        out.push({ zh: countryZh(c.name), lng: c.centerLng, lat: midLat, wpx });
      }
    }
    return out;
  }

  private drawCountryLabels(ctx: CanvasRenderingContext2D, only?: string) {
    const items = only
      ? this.countryLabelItems().filter((x) => x.zh === only)
      : this.countryLabelItems();
    if (!items.length) return;
    paintCountryLabels(ctx, this.frame(), items, {
      dim: this.player?.playing ? 0.3 : 1,
      markers: this.visiblePlaces(),
      placed: this.labelPlaced,
      minPx: MIN_COUNTRY_LABEL_PX,
    });
  }

  /** 外国二级区：聚焦某国时按需读盘（随插件包分发，不联网），到位后重绘一帧 */
  private ensureWorldAdmin2(country: string) {
    if (this.worldAdmin2For === country && (this.worldAdmin2 || this.worldAdmin2Loading)) return;
    if (this.worldAdmin2Loading) return;
    this.worldAdmin2For = country;
    this.worldAdmin2 = null;
    this.worldAdmin2Loading = true;
    void loadWorldAdmin2(this.app, country).then((w) => {
      this.worldAdmin2Loading = false;
      if (this.worldAdmin2For !== country) return; // 期间又换了国家，丢弃
      this.worldAdmin2 = w;
      if (w) this.invalidate();
    });
  }

  /** 外国一级区中文注记（F5）：聚焦某国时画全部；世界视图画够宽国家的（新增） */
  private drawForeignLabels(ctx: CanvasRenderingContext2D, areas: WorldAdmin1Area[]) {
    this.lastLabelInfo.foreign = paintForeignLabels(ctx, this.frame(), areas, {
      dim: this.player?.playing ? 0.3 : 1,
      markers: this.visiblePlaces(),
      placed: this.labelPlaced,
    });
  }

  /** 世界视图的外国一级区名：只取「够宽且中心在屏」的国家，排在中国省名之后占位。
   *  **z≥5 才出现**——z4.6 时一屏有 130 个区名，整个画面变字墙；那一步只标国名。 */
  private drawWorldForeignLabels(ctx: CanvasRenderingContext2D) {
    if (!this.worldAdmin1 || this.zoom < 5) return;
    const pxPerDeg = (256 * Math.pow(2, this.zoom)) / 360;
    const cam = this.globeActive ? this.globeCam() : null;
    const list = visibleAdmin1Countries(
      this.worldAdmin1,
      this.globeActive ? "globe" : "flat",
      {
        centerLng: cam ? cam.lng : this.center.lng,
        halfLng: cam ? 90 : this.w / 2 / pxPerDeg,
        zoom: this.zoom,
        pxPerDeg,
      }
    );
    const areas: WorldAdmin1Area[] = [];
    for (const c of list) {
      if (!this.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)) continue;
      for (const a of c.areas) areas.push(a);
    }
    if (areas.length) {
      this.lastLabelInfo.foreign = paintForeignLabels(ctx, this.frame(), areas, {
        dim: this.player?.playing ? 0.3 : 1,
        markers: this.visiblePlaces(),
        placed: this.labelPlaced,
        minAreaPx: 70,
        size: 11,
      });
    }
  }
  /** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */
  private drawScaleBar(ctx: CanvasRenderingContext2D, alignRight = false) {
    paintScaleBar(ctx, this.frame(), this.center.lat, alignRight);
  }
  private drawMarkers(ctx: CanvasRenderingContext2D) {
    const places = this.visiblePlaces();
    this.lastMarkerInfo = {
      mode: places.length ? "idle" : "empty",
      drawn: 0,
      clusters: 0,
      tier: 0,
      ungrouped: 0,
      alphaHist: [0, 0, 0, 0, 0, 0],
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
    // 图层不透明度（面板滑杆）× 动画不透明度
    const alpha = (isDragging ? 1 : a.opacity) * this.alphaOfPlace(p);
    // R2.0 灰雾量化：alpha 分桶（进截图 JSON 的 markers.alphaHist），
    // 早退之前先计数——「淡到看不见」的那批也要知道有多少
    const hist = this.lastMarkerInfo.alphaHist;
    hist[alpha < 0.02 ? 0 : alpha < 0.1 ? 1 : alpha < 0.28 ? 2 : alpha < 0.6 ? 3 : alpha < 0.9 ? 4 : 5]++;
    // 已经完全淡出就别画了，省下每帧几十次路径操作（R2.1：阈值 0.004 → 0.02，
    // 淡成 1% 的点本来就看不见，留着只是灰雾）
    if (alpha <= 0.02) return;

    // 图标：frontmatter 显式指定的永远生效；按图层推导的受设置开关控制
    const iconName =
      p.icon && iconPath(p.icon) ? p.icon : this.plugin.settings.markerIcons ? iconForLayer(p.layer) : "";

    const drew = drawMarker(ctx, {
      x: pos.x,
      y: pos.y,
      // 层样式优先（方案 B P0：颜色从层取，缺省才按类型自动配色）
      color: desaturate(this.colorOfPlace(p), a.saturate),
      alpha,
      // R6.5：球面上标记缩一档——球缘处一个点不该看着像一座城
      scale: a.scale * (this.globeActive ? 0.8 : 1),
      lift: a.lift,
      aura: a.aura,
      auraAlpha: a.auraAlpha,
      weight: p.weight ?? 1,
      shape: this.layerOf(p)?.style.shape,
      size: this.layerOf(p)?.style.size,
      stroke: this.layerOf(p)?.style.stroke,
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

      // 主色：取存活数量最多的图层；样式从该层的一个代表点取（方案 B P0）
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
      const rep = (n > 0 ? aliveArr : arr).find((p) => p.layer === layer) ?? arr[0];
      const color = this.colorOfPlace(rep);
      // 气泡透明度也吃 dominant 层的 alpha（与散点同一套「从层取」规则）
      const layerAlpha = this.alphaOfPlace(rep);

      const r = Math.min(26, 11 + Math.sqrt(Math.max(1, n)) * 3.2);
      ctx.save();
      ctx.globalAlpha = op * layerAlpha;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = n > 0 ? "rgba(255,255,255,0.9)" : "rgba(150,148,142,0.25)";
      ctx.fill();
      ctx.lineWidth = (n > 0 ? 1.2 : 1) * this.unit;
      ctx.strokeStyle = n > 0 ? this.hexA(color, 0.9) : "rgba(150,148,142,0.5)";
      ctx.stroke();

      ctx.fillStyle = n > 0 ? color : "rgba(90,90,88,0.75)";
      ctx.font = `600 ${Math.min(12, r * 0.92)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      // 有活的报活数；全灭才报总数（之前写成 max，等于永远显示总数）
      ctx.fillText(String(n > 0 ? n : arr.length), cx, cy + 0.5);

      // 组名放在气泡下方，带白色描边保证在任何底图上都读得清；字号吃层的 labelSize
      const labelSize = this.layerOf(rep)?.style.labelSize ?? 12;
      ctx.font = `500 ${labelSize}px system-ui, sans-serif`;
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
    const n = this.visiblePlaces().length;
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

      // 点画布空白 = 完成一次交互：按设置让浮窗让位（Q2 拍板默认不关，设置里可开）
      if (!hit && this.plugin.settings.closeFlywinOnCanvasClick) this.closeAllFlywins();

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
        this.rotating = true; // R5.2：拖拽降级，松手补全量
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
      this.rotating = false; // R5.2：松手那一帧就把一级区/省界/省名补回来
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
      // R5.2：松手必重绘一帧——否则画布停在降级帧上，一级区/省界/省名要等
      // 下一次交互才补回来
      this.invalidate();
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
        this.syncGridBtn();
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
    if (this.bubbles.length > 0 || this.effectiveTier(this.visiblePlaces()) > 0) return null;
    const places = this.visiblePlaces();
    let best: Place | null = null;
    let bestD = 13;
    for (const p of places) {
      // 锁定图层不参与拾取（P0 先接上语义，右键菜单在 P1）
      if (this.layerOf(p)?.locked) continue;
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
    this.updateStatus();
    // 预览浮窗/面板若开着，就地刷新内容
    this.refreshToolBody("preview");
  }


  /** 逐个浏览：飞到下一个地点并选中 */
  private cursor = -1;
  flyNext(): string | null {
    const places = this.visiblePlaces();
    if (places.length === 0) return null;
    this.cursor = (this.cursor + 1) % places.length;
    const p = places[this.cursor];
    this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(11.5, this.zoom), 460);
    this.select(p);
    return p.title;
  }

  /** 预览面板的空态（面板没打开时 previewEl 未挂载，直接跳过） */
  private renderPreviewEmpty() {
    if (!this.previewEl) return;
    this.previewEl.empty();
    this.previewEl.createDiv({ cls: "fy-muted", text: "点击地图上的点，这里显示详情" });
  }

  private async renderPreview(p: Place) {
    const el = this.previewEl;
    if (!el) return;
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
    this.renderPreviewEmpty();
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

  /** 世界陆地/国界。返回的 promise 一直等到数据真正落地——导出要靠它，
   *  「已在加载中」不能当成「已就绪」，否则截图会静悄悄丢掉境外全部陆地。 */
  private async ensureWorld() {
    if (this.world) return;
    if (!this.worldPromise) {
      this.worldLoading = true;
      this.worldPromise = loadWorldOutline(this.app).then((w) => {
        this.world = w;
        this.worldLoading = false;
        // 聚焦到外国国家时，取景要用 world 里的国界包围盒。
        // world 是异步到的：取景若跑在它前面，匹配不到就落到「全世界」。
        // 这里数据到位后补一次取景。
        if (w && !this.currentWorld && this.basemap === "outline" && this.focusDataReady()) {
          this.fitToFocus();
          this.fitSettled = true;
        }
        this.invalidate();
        return w;
      });
    }
    await this.worldPromise;
  }

  private async ensureOutline() {
    if (this.outline) return;
    this.outline = await loadOutline(this.app);
    if (!this.outline) {
      new Notice("方舆：轮廓数据缺失（data/china-outline.json）");
      this.invalidate();
      return;
    }
    // 轮廓就绪后重新取景（此前聚焦中国/省份可能拿不到边界，先落在了全世界）
    // 聚焦外国时还要等 world / admin1 都到位，否则匹配不到国界还是落在全世界
    if (!this.currentWorld && this.basemap === "outline" && this.focusDataReady()) {
      this.fitToFocus();
      this.fitSettled = true;
    }
    this.invalidate();
  }

  /** 聚焦第一级变化后：就地重渲染聚焦面板（面板构建器自己拉最新数据） */
  syncFocusCountryOptions() {
    this.refreshToolBody("focus");
  }

  /** 聚焦第二级变化后：就地重渲染聚焦面板 */
  syncFocusAdmin1Options() {
    this.refreshToolBody("focus");
  }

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
      const a = this.worldAdmin1 ? this.foreignArea(country, admin1) : null;
      if (a) return corners(a.area.box);
      // 外国的一级区：数据没到位就等，别落到「全世界」——等到了会补取景
      if (country && country !== "中国") return;
    }
    if (country === "中国") {
      const b = this.outline?.boundsMain;
      if (b) return corners([b.minLng, b.minLat, b.maxLng, b.maxLat]);
    }
    if (country) {
      const c = this.world?.byName.get(country);
      if (c) {
        // 一律用「主集群」：圆周中心 ± 半宽 + 主集群纬度范围。一个表示解两种坑——
        // ① 跨 ±180° 的国家（俄罗斯、斐济）box 是 [-180,180]，取角点等于全世界；
        // ② 有海外属地的国家（法国 = 本土 + 法属圭亚那，美国 = 本土 + 阿拉斯加）
        //    盒子中心被拖到洋里——2026-10-24 实测聚焦法国，取景中心落在大西洋
        //    (-22.5°E, 29.5°N)。主集群只认本土，中心/半宽/纬度全都对。
        return corners([c.centerLng - c.halfSpanLng, c.latMin, c.centerLng + c.halfSpanLng, c.latMax]);
      }
      // 国界数据没到位，同样等
      return;
    }
    // 不聚焦 = 显示全世界
    this.fitWorldView();
  }

  /** 不聚焦 = 显示全世界：球模式整球入画，平面模式铺满世界地图 */
  fitWorldView() {
    if (this.basemap !== "outline" || this.currentWorld || this.plugin.settings.globeView === "flat") {
      // 在线瓦片 / 图片世界 / 强制平面：按世界经纬范围取景（墨卡托 ±85°）
      this.fitToPlaces(
        [
          { gLat: -85, gLng: -180 },
          { gLat: 85, gLng: 180 },
        ] as any,
        false
      );
      return;
    }
    // 简图即球体：R = 256·2^z / 2π，整球（直径 2R）放进较短边，留 5% 边距。
    // 中心保持不动——球没有「世界中心」，转到哪儿都是全世界
    const z = clamp(Math.log2((Math.min(this.w, this.h) * 0.95 * Math.PI) / 256), this.minZoom, this.maxZoom);
    this.zoom = z;
    this.invalidate();
  }

  /** 图志的默认取景：图片世界与场景范围照旧走 fitAll，真实地理下按聚焦（不聚焦 = 全世界）
   *
   *  聚焦优先于场景范围：聚焦是用户显式圈定要看的地方，
   *  场景范围管的是「哪些数据参与」，不该把底图取景也一并接管。
   *  （原来 scene 存在时直接走 fitAll，导致聚焦到外国时取景仍落在场景中心）
   *
   *  数据到位后会补一次取景（world / admin1 都是异步加载的，先到先取景会落空）。
   *  只补一次：用户已经开始拖了，别把镜头拽回去。 */
  fitDefaultView() {
    if (this.currentWorld) {
      this.fitAll(false);
      return;
    }
    const f = this.plugin.settings.focus;
    if (f.country) {
      this.fitToFocus();
      this.fitSettled = true;
      return;
    }
    if (this.plugin.index.scope) {
      this.fitAll(false);
      this.fitSettled = true;
      return;
    }
    this.fitToFocus();
    this.fitSettled = true;
  }

  /** 聚焦目标的数据是否已就绪（world / admin1）——没就绪就等到了再取景 */
  private focusDataReady(): boolean {
    const f = this.plugin.settings.focus;
    if (!f.country) return true;
    if (!this.world) return false;
    if (f.admin1 && f.country !== "中国" && !this.worldAdmin1) return false;
    return true;
  }

  private async ensureWorldAdmin1() {
    if (this.worldAdmin1) return;
    this.worldAdmin1Loading = true;
    try {
      this.worldAdmin1 = await loadWorldAdmin1(this.app);
      this.syncFocusAdmin1Options();
      // 聚焦指向某个外国时，取景要等 world（国界包围盒）和 admin1（省包围盒）都到位。
      // 数据晚到一步，取景就早跑一步，结果落在全世界——这里补一次。
      const f = this.plugin.settings.focus;
      if (this.worldAdmin1 && f.country && f.country !== "中国") {
        if (!this.world) await this.ensureWorld();
        if (this.focusDataReady()) {
          this.fitToFocus();
          this.fitSettled = true;
        }
      }
    } finally {
      this.worldAdmin1Loading = false;
    }
  }

  /** 外国某个一级区（聚焦到它时用） */
  private foreignArea(country: string, areaName: string) {
    if (!this.worldAdmin1) return null;
    return admin1AreaPath(this.worldAdmin1, country, areaName);
  }

  /** 详细度面板开着就重渲染（亮灭由面板自身状态表达） */
  private syncLevelBtns() {
    this.refreshToolBody("levels");
  }

  /** 底图面板开着就重渲染（简图/在线分段按钮状态） */
  private syncBaseBtn() {
    this.refreshToolBody("basemap");
  }

  /** 设置里改了以后调用：同步按钮状态并起渐强渐弱 */
  applyGraticuleSetting() {
    this.syncGridBtn();
    this.syncLabelBtn();
    this.ensureGrid();
    this.invalidate();
  }

  /** 省名面板开着就重渲染 */
  private syncLabelBtn() {
    this.refreshToolBody("labels");
  }

  /** 经纬网面板开着就重渲染 */
  private syncGridBtn() {
    this.refreshToolBody("grid");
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
    const alive = this.visiblePlaces()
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
    // 图版倍率（R4.1）：原来固定 2 倍只当超采样，最后缩回 1× → 2263×1600 ≈ 194dpi，
    // 对 A4 横版不够。现在倍率直接决定成品尺寸（2 → 4526×3200 ≈ 388dpi）
    const S = clamp(st.plateScale ?? 2, 1, 3);
    off.width = Math.max(1, Math.round(mapW * S));
    off.height = Math.max(1, Math.round(mapH * S));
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
    this.dpr = S;
    // 图版换 10m 底图：只在图版导出这一次离屏渲染里换，屏幕视图仍是 110m。
    // 2026-10-24 打开：数据管线的 bug 已定位并修掉（tools/build-world10m.mjs 的
    // thin() 原本按「下标均匀抽样」，把渤海这种凹湾的湾壁整段抹平 → 海被判成陆）。
    // 改成按弧长抽样后 24 个地海探针全部判对，体积不变（2.88MB）。
    //
    // **还原必须回到 110m 槽，不能靠 saveWorld**：saveWorld 采集的是「此刻的
    // this.world」，而导出过程中 ensureWorld() 可能已经把 10m 写进了 this.world
    // （踩过：导出一次后屏幕底图永久变成 10m，此后每帧都在 trace 5311 个环）。
    // 所以这里显式向 110m 槽要回实例，而不是拿 saveWorld 顶上。
    const hiRes = await loadWorldOutline(this.app, 10);
    const screenWorld = this.world;
    if (hiRes) this.world = hiRes;

    // 图版取景：优先按「全部可见地点」的范围框，这样同一场景的每一张图版
    // 尺度完全一致，横排拼进设定集不会一张大一张小；一个点都没有才退回整张轮廓
    // （轮廓含南海诸岛，纵向会被拉长，画面会空掉一半）。
    // 有范围（场景）时按点取景，一张图版画一个图志；
    // 全库图版按国界取景——按点取景会把新疆、西藏裁在画外，标题还写着「中国」。
    const vis = this.visiblePlaces();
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
    // 还原屏幕底图：向 110m 槽要实例（不靠 saveWorld —— 它可能已经是 10m）。
    // 10m 用完即扔：常驻会让 GC 抖动（实测帧时 15ms → 50–100ms）。
    const restored = await loadWorldOutline(this.app, 110);
    this.world = restored ?? screenWorld;
    dropWorldOutline(10);
    this.center = saveCenter;
    this.zoom = saveZoom;
    this.invalidate();

    const plate = document.createElement("canvas");
    plate.width = Math.round(W * S);
    plate.height = Math.round(H * S);
    const p = plate.getContext("2d");
    if (!p) throw new Error("无法创建图版画布");
    // 之后所有绘制照旧用 CSS px 坐标，由这一层缩放落到设备像素
    p.scale(S, S);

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
    await this.awaitBasemap();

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
        const vis = this.visiblePlaces();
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
        hiddenLayers: this.hiddenLayerNames(),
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

  /**
   * 导出前等底图数据就绪。等中国轮廓不够——世界陆地（world-outline.json，
   * 近 1MB）也是异步的，没就绪就导出会静悄悄丢掉境外全部陆地与国界。
   */
  private async awaitBasemap() {
    if (this.currentWorld) {
      if (!this.worldImage) await this.loadWorldImage();
      return;
    }
    if (this.basemap !== "outline") return;
    if (!this.outline) await this.ensureOutline();
    const lv = this.plugin.settings.outlineLevels;
    if (lv.continent || lv.country) await this.ensureWorld();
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
    await this.awaitBasemap();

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
      visible: this.visiblePlaces().length,
      hiddenLayers: this.hiddenLayerNames(),
      tiles: { ...this.lastTileInfo, ...this.tiles.stats() },
      markers: this.lastMarkerInfo,
      labels: { ...this.lastLabelInfo },
      drawMs: Math.round(this.lastDrawMs * 10) / 10,
      lod: this.lastLodInfo,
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
          : this.visiblePlaces().filter((p) => this.aliveAt(p, this.year!)).length,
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
      hidden: this.hiddenLayerNames(),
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
    if (Array.isArray(state.hidden)) {
      const want = new Set(state.hidden as string[]);
      for (const l of this.plugin.settings.layers) l.hidden = want.has(l.name) || (!!l.filter.type && want.has(l.filter.type));
      this.refreshLayerIndex();
      this.resolveLayers();
      this.renderLayers();
      void this.plugin.saveSettings();
    }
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
