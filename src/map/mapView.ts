import { ItemView, MarkdownRenderer, Menu, Modal, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { FangyuRoute, Place, ROUTE_PRESETS, routeColorOf } from "../index/placeIndex";
import type { PlaceStyle } from "../index/placeIndex";
import { setSegStyle, spliceStyleBlock } from "../index/styleBlock";
import type { Act, CameraKey, Engagement, EngagementSide, PlaceFx } from "../scene/types";
import { clamp, easeInOut, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../geo/mercator";
import { deltaLng, lngBoxVisible, visibleWorldCopies, wrapLng } from "../geo/wrap";
import { gcj02ToWgs84 } from "../geo/gcj02";
import { gcAngleDeg, gcPointAt } from "../geo/greatcircle";
import { slicePolyline } from "../geo/polyline";
import { AMAP_PROVIDER, TileLayer } from "./tileLayer";
import { NewPlaceData, NewPlaceModal } from "../ui/newPlaceModal";
import { PickPlacesModal } from "../ui/pickPlacesModal";
import { NewIconModal } from "../ui/newIconModal";
import { IconPickerModal } from "../ui/iconPickerModal";
import { moveListBlockItem, setFieldLine } from "../ai/extract";
import { NewRouteModal, SketchStop, routeNoteYaml } from "../ui/newRouteModal";
import { TimeTracks, TrackLayer, fmtInterval } from "../ui/timeTracks";
import { DockLayer, LayerComp, LEVEL_AVAILABLE, LEVEL_LABELS, OutlineLevels } from "../settings";
import { layerMatches, resolveLayerOf } from "./layers";
import { LOD_COUNTRY_PX, LOD_POINT_BUDGET, MIN_COUNTRY_LABEL_PX, MIN_PROVINCE_PX, WORLD_HIRES_HYST, WORLD_HIRES_ZOOM, WORLD_LOD_MAX_ZOOM, ZOOM_LOD } from "./lod";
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
import { countryNe, countryZh } from "./countryNames";
import {
  Admin2Data,
  Admin3Province,
  fetchChinaAdmin2,
  fetchChinaAdmin3,
  readAdmin2Cache,
  readAdmin3Cache,
} from "./remoteOutline";
import { drawMarker } from "./marker";
import { mergeStack, MARKER_BASE } from "./stack";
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
  globeBoxOnScreen,
  globeBoxVisible,
  globeGraticule,
  globeProject,
  globeRadius,
  globeUnproject,
  rotateCamera,
  shouldUseGlobe,
  traceGlobeRing,
} from "./globe";
import { trace } from "../util/diagTrace";
import { ICON_VIEWBOX, customIconList, iconDef, iconForLayer, iconLabel, iconNamesAll, iconPath, setCustomIcons } from "./icons";

/** 幕序号用中文（超过 10 幕退回阿拉伯数字） */
const CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

/** 诊断计数器（卡死排查用）：window.__fyDiag 实时可读。
 *  invalidate/syncDraw = 重绘请求次数与其中走了「非激活同步绘制」的次数；
 *  draw/drawMsMax = 实际绘制次数与单帧最慢耗时（ms）；
 *  resize/resizeZero/onResize/ro = 尺寸相关四条路径的触发次数；
 *  syncPrec = 世界底图换档检查次数，syncPrecLoad = 真正发起异步加载的次数。 */
export const fyDiag: {
  invalidate: number; syncDraw: number; lastSyncDrawAt: number;
  draw: number; drawMsMax: number; lastDrawAt: number;
  resize: number; resizeZero: number; onResize: number; ro: number;
  ensureSize: number;
  syncPrec: number; syncPrecLoad: number;
  refresh: number; setWorld: number; fit: number; animate: number;
} = {
  invalidate: 0, syncDraw: 0, lastSyncDrawAt: 0,
  draw: 0, drawMsMax: 0, lastDrawAt: 0,
  resize: 0, resizeZero: 0, onResize: 0, ro: 0,
  ensureSize: 0,
  syncPrec: 0, syncPrecLoad: 0,
  refresh: 0, setWorld: 0, fit: 0, animate: 0,
};
if (typeof window !== "undefined") (window as any).__fyDiag = fyDiag;
import { CoordRef } from "../edit/history";
import { DEFAULT_RATE, TimeMap } from "../anim/timeMap";
import { planFrames } from "../anim/frames";
import { canvasPngBytes, dataUrlPngBytes, hashBytes } from "../export/png";
import { PLATE_SERIF, plateFileName, plateLayout, safeFileName, stampNow } from "../export/plate";
import { Player } from "../anim/player";
import { EaseName } from "../anim/ease";
import { EnterFx, EnterPose, enterPose, exitPose, poseLive, exitPoseLive, withPose, EXIT_TOTAL } from "../anim/enter";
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
  /** 浮窗宽度（左缘拖把手调）；缺省 264 */
  flyW?: number;
  /** 浮窗内容高度（下缘拖把手调）；缺省自适应 */
  flyH?: number;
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
/** 度 → 弧度（视口粗筛的角距换算用） */
const DEG = Math.PI / 180;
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

/** 图层演出角色（二期图层-路线-播放一体化）的显示文案 */
const LAYER_ROLE_LABEL: Record<NonNullable<DockLayer["role"]>, string> = {
  stage: "盘面",
  event: "事件",
  trace: "轨迹",
  note: "注记",
};
const LAYER_ROLE_BADGE: Record<NonNullable<DockLayer["role"]>, string> = {
  stage: "盘",
  event: "事",
  trace: "迹",
  note: "注",
};
const LAYER_ROLE_DESC: Record<NonNullable<DockLayer["role"]>, string> = {
  stage: "常显背景层，不参与播放动效编排",
  event: "没写动效的点到年份自动爆闪（flash）",
  trace: "挂靠本层的路线跟随播放头生长",
  note: "淡入淡出的辅助信息",
};

/** R3.1 球缘淡出 + R5.1 合并描边：按「国家中心与视线中心夹角」把国家分 5 档，
 *  返回每档的国家环（0 档 = 全隐，留空）。同档合并成一次 stroke——国界 176 国、
 *  外国一级区 71 国，各自从上百次降到 ≤5 次。档差 0.11 alpha，看不出跳变。
 *
 *  keepRing：逐环视口筛（配合 ringBoxes）。俄罗斯一国 1.2 万点，人只看远东时
 *  西伯利亚那几千个环不该跟着进 path——国家级 globeBoxVisible 管不到环。 */
function limbBuckets(
  countries: Array<{
    box: [number, number, number, number];
    centerLng: number;
    latMin: number;
    latMax: number;
    rings: number[][];
    ringBoxes?: number[][];
  }>,
  cam: GlobeCam,
  keepRing?: (box: [number, number, number, number]) => boolean
): number[][][] {
  const out: number[][][] = [[], [], [], [], [], []];
  for (const c of countries) {
    if (!globeBoxVisible(cam, c.box, c.centerLng)) continue;
    const midLat = (c.latMin + c.latMax) / 2;
    const theta = Math.acos(clamp(globeProject(c.centerLng, midLat, cam).z, -1, 1)) * (180 / Math.PI);
    const fade = smoothstep(LIMB_FADE_OUT, LIMB_FADE_IN, theta);
    const bi = Math.round(fade * 5);
    if (bi <= 0) continue;
    if (c.ringBoxes && keepRing) {
      for (let ri = 0; ri < c.rings.length; ri++) {
        if (keepRing(c.ringBoxes[ri] as [number, number, number, number])) out[bi].push(c.rings[ri]);
      }
    } else {
      out[bi].push(...c.rings);
    }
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
  /** 图层面板的顶部属性条（角色 + 不透明度，占 PS 混合模式的位置）——不随列表滚动 */
  private layersTopEl!: HTMLElement;
  /** 图层面板底部图标条（PS 式：fx / 新建 / 引入标点 / 新建标点 / 删除）——不随列表滚动 */
  private layersBarEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private hudEl!: HTMLElement;

  /** PS 式面板 dock：图标栏 + 面板堆栈 */
  /** 顶部状态栏（纯状态显示：视图 / 年份 / 开关 / 选中元素） */
  private statusEl?: HTMLElement;
  /** 状态栏右侧（17 号）：随选中物变身的情境样式条 */
  private statusStylesEl?: HTMLElement;
  /** ⌇ 连线模式：点两个标记建线（Alt 拖线的等价点击版） */
  private connectMode = false;
  /** 栈视图正在拖动的行（批③b）：跨组落点会改归属；多选拖动时 ids = 整个选集 */
  private dragRow: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] } | null = null;
  /** 面板多选（Shift/Ctrl+点击）：行 id 集合（标点 place.id / 路线 path） */
  private panelSelIds = new Set<string>();
  /** 单独查看（用户 2026-10-25）：点项 = 只看它（其他点线全隐），再点一次/Esc 退出 */
  private soloItemId: string | null = null;
  /** 正在行内改名的项（双击进入；place=改笔记名 / route=改「名称」字段） */
  private editingRowId: string | null = null;
  /** 三级展开（16 号点子）：展开的路线（路线行 caret 点开 → 站点/线段交替） */
  private openRouteIds = new Set<string>();
  /** 选中的线段（路线 path + 段序 idx）：状态栏切「线段件」 */
  private segSel: { path: string; idx: number } | null = null;
  /** 多选锚点：Shift 范围选的起点 */
  private panelAnchorId: string | null = null;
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
  /** 地图点选模式（点一个位置回调）：选位置（建标点）/ 选站（连线）共用 */
  private mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null = null;
  private mapPickBarEl: HTMLElement | null = null;
  /** 连线草稿（Alt 从标记拖出）：从哪一点拖、当前鼠标位置 */
  private routeSketch: { from: Place; mouse: { x: number; y: number } | null } | null = null;
  /** 点选建线的草稿站（跨 modal 保存） */
  private sketchStops: SketchStop[] | null = null;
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
  /** 10m 底图在飞标记：syncWorldPrecision 防止每帧重复触发加载 */
  private worldHiresLoading = false;
  /** 10m 上次加载失败的时刻：冷却期内不再重试（否则失败后每帧都会再 parse 一遍 5MB） */
  private worldHiresFailAt = 0;
  /** 110m（回低缩放用）的在飞标记 + 失败冷却 + 已警告标记。
   *  2026-10-25 卡死根因之一：库里缺 world-outline.json 时 else 分支每帧重试，
   *  catch 里 console.error + await 把主线程占满，叠加失活同步重绘 → 全程序无响应 */
  private worldLowLoading = false;
  private worldLowFailAt = 0;
  private worldLowWarned = false;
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
  /** 场景的「幕」（`幕:`）：驱动字幕条与年代色调 */
  private acts: Act[] = [];
  /** 字幕条 DOM（只在这一幕/年份变化时碰，避免每帧写 DOM） */
  private actBarEl: HTMLElement | null = null;
  private actBarKey = "";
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
  /** 分镜（2026-10-25）：当前激活的幕。播放/拖动年份进入某幕年代区间 = 自动切幕 */
  private activeAct: Act | null = null;
  /** 切幕入场记录：at = 触发时刻，fx = 特效名，layers = 本轮新出现的层 id（批次③）。
   *  drawPoint 消费，时长按 fx 定（见 ENTER_DUR）；导出与降级不录不演 */
  private actEnter: { at: number; fx: EnterFx; layers: Set<string> } | null = null;
  /** 切幕出场记录（批次④）：本轮被收掉的层 id——先淡出下沉，窗口过了才真隐藏 */
  private actExit: { at: number; layers: Set<string> } | null = null;
  /** 演出 rAF 句柄：入场/出场窗口内自驱重绘，结束自停 */
  private actFxRaf = 0;
  /** inPoint/outPoint 是否由路线播放设置，停止时归还 */
  private routeInOut = false;

  private didFit = false;
  /** 聚焦取景是否已落到最终位置（数据齐了、镜头定了）——
   *  异步数据到位后要补一次取景，但只补一次，别把用户的镜头拽回去。 */
  private fitSettled = false;
  private fitRetries = 0;
  /** fitToPlaces 等尺寸落定的重试计数（上限见调用处） */
  private fitSizeRetries = 0;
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
    this.buildTracks();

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
    // 视图尺寸变了（窗口缩放 / 侧栏收放）：地图重排，同时把停靠浮窗重新贴回栏上
    this.ro = new ResizeObserver(() => {
      fyDiag.ro++;
      trace("ro");
      this.resize();
      this.syncDockedFlywinsToRail();
    });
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
      // 面板多选/单独查看先清（轻）；再退出连线模式/草稿
      if (this.panelSelIds.size || this.soloItemId || this.segSel) {
        this.panelSelIds.clear();
        this.soloItemId = null;
        this.segSel = null;
        this.renderLayers();
        this.updateStatus(true);
        return false;
      }
      // 点选/连线草稿优先退出（不带走浮窗）
      if (this.connectMode) {
        this.connectMode = false;
        this.updateStatus(true);
      }
      if (this.routeSketch) {
        this.routeSketch = null;
        this.invalidate();
        return false;
      }
      if (this.stopsPick) {
        this.exitStopsPick();
        return false;
      }
      if (this.mapPick) {
        this.exitMapPick();
        return false;
      }
      // Esc 二段式（Ⅳ·S4）：有选中元素时先只取消选择，再按才关浮窗——
      // 否则「想取消选择却把浮窗也关了」。无选中时维持原语义（直接关）
      if (this.selected) {
        this.select(null);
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

  /** 点画布空白处（设置开启时）：所有浮窗让位——钉住的除外 */
  private closeAllFlywins() {
    const s = this.plugin.settings.toolDock;
    let changed = false;
    for (const sl of s.slots) {
      if (sl.open && !sl.pinned) {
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

  /** 时间轴轨道面板（方案 C）：图层=轨道，区间条=笔记的存在区间，拖拽直改 */
  private tracks: TimeTracks | null = null;
  private trkBtn: HTMLElement | null = null;

  private buildTracks() {
    this.tracks = new TimeTracks(this.mapWrap, {
      setYear: (y) => this.setYear(y),
      getYear: () => this.year,
      // 轨道横轴用 timeMap 的数据实际范围（三国库是 25–280，不是默认 1400–2026）
      getRange: () => (this.timeMap
        ? { min: this.timeMap.min, max: this.timeMap.max }
        : { min: this.timeMin, max: this.timeMax }),
      focusPlace: (p) => {
        this.select(p);
        this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 8), 420);
      },
      focusRoute: (path) => {
        const r = this.plugin.index.routes.find((x) => x.path === path);
        if (!r) return;
        this.focusRoutePath(r);
        if (r.stops.length) this.fitToPlaces(r.stops.map((st) => ({ gLat: st.gLat, gLng: st.gLng }) as any));
      },
      focusLayer: (id) => this.focusLayerId(id),
      toggleLayer: (id) => {
        const l = this.plugin.settings.layers.find((x) => x.id === id);
        if (!l) return;
        l.hidden = !l.hidden;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.refreshTracks();
        this.invalidate();
      },
      writeInterval: (path, s, e) => this.writePlaceInterval(path, s, e),
      scheduleRebuild: () => {
        window.clearTimeout(this._trkRebuild);
        this._trkRebuild = window.setTimeout(() => {
          void this.plugin.rebuildIndex().then(() => {
            this.refreshTracks();
            this.invalidate();
          });
        }, 420);
      },
    });
    this.tracks.setVisible(!!this.plugin.settings.showTracks);
    this.trkBtn?.toggleClass("is-active", !!this.plugin.settings.showTracks);

    // 幕字幕条：浮在地图底部，pointer-events:none 不挡操作
    this.actBarEl = this.mapWrap.createDiv({ cls: "fy-actbar is-hidden" });
  }

  private _trkRebuild = 0;

  toggleTracks() {
    const on = !this.tracks?.visible;
    this.plugin.settings.showTracks = on;
    void this.plugin.saveSettings();
    this.tracks?.setVisible(on);
    this.trkBtn?.toggleClass("is-active", on);
    if (on) this.refreshTracks();
  }

  /** 轨道数据：图层 → （层内点 + 挂靠路线）。收起全部年代头也是一层轨道。 */
  private refreshTracks() {
    if (!this.tracks?.visible) return;
    const s = this.plugin.settings;
    const layers: TrackLayer[] = [...s.layers]
      .sort((a, b) => b.order - a.order)
      .map((l) => {
        const places = this.plugin.index.places.filter((p) => this.placeLayer.get(p.id) === l.id);
        const routes = this.plugin.index.routes.filter((r) => r.layer === l.name || (!r.layer && false));
        return {
          id: l.id,
          name: l.name,
          color: l.style.color || this.colorOf(l.filter.type || l.name),
          hidden: l.hidden,
          places,
          routes,
        };
      });
    // 未挂靠的路线进「未收纳路线」虚拟轨道
    const loose = this.plugin.index.routes.filter((r) => !layers.some((l) => l.routes.includes(r)));
    if (loose.length) {
      layers.push({ id: "__loose", name: "路线（未挂靠）", color: "var(--text-muted)", hidden: false, places: [], routes: loose });
    }
    this.tracks.refresh(layers, {
      layerId: this.selectedLayerId,
      routePath: this.selectedRoutePath,
      placeId: this.selected?.id ?? null,
    });
  }

  /** 区间条回写：行级替换「存在:」行（别名键也认），其余字节不动 */
  private async writePlaceInterval(path: string, s: number, e: number): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || !(file instanceof TFile)) return false;
    const before = await this.app.vault.read(file);
    const val = fmtInterval(s, e);
    // 别名键：存在/存续/existed/period/年代
    const re = /^(\s*)(存在|存续|existed|period|年代)\s*[:：]\s*.*$/m;
    const after = re.test(before) ? before.replace(re, (_m, sp: string) => `${sp}存在: ${val}`) : null;
    if (!after || after === before) {
      new Notice("笔记里没找到「存在:」行，无法回写区间");
      return false;
    }
    await this.app.vault.modify(file as TFile, after);
    return true;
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

    // 轨道面板开关（方案 C）：贴着播放控制——年份轴和轨道是同一个时间域的两层皮
    const trk = bar.createEl("button", { cls: "fy-btn fy-time-tracks", text: "▤ 轨道" });
    this.trkBtn = trk;
    trk.title = "时间轴轨道面板：分组=轨道，区间条可拖拽改「存在」";
    trk.onclick = () => {
      trk.blur();
      this.toggleTracks();
    };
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
  /** 点的有效动效：笔记自己的 `动效:` 优先；没写时看所属图层的角色——
   *  event 层默认 flash 爆闪（你库里的「战役」层原本是逐笔记手写动效，
   *  现在层上设一次角色即可）。其它角色没有覆盖样式的默认，行为不变。 */
  private fxOf(p: Place): PlaceFx | undefined {
    if (p.fx) return p.fx;
    const l = this.layerOf(p);
    // 角色控件已撤；这段只为兼容旧档里已经设过 event 的层
    if (l?.role === "event") return { prim: "flash", aura: 3.2, dur: 700 };
    return undefined;
  }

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
      const fx = this.fxOf(p);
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
    const fx = this.fxOf(p);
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
    this.acts = tempo?.acts ?? [];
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
    if (this.actFxRaf) cancelAnimationFrame(this.actFxRaf);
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
  private static readonly TOOLS: Record<string, { icon: string; name: string; defH: number; defFold?: boolean; minH?: number }> = {
    // minH：内容的最小高度。图层板有三条固定结构（顶部条/列表/图标条），
    // 空着也要留出两条标点的位置（PS 同）；其余面板用统一下限
    layers: { icon: "layers", name: "图层", defH: 420, minH: 150 },
    props: { icon: "sliders-horizontal", name: "属性", defH: 300, minH: 140 },
    icons: { icon: "palette", name: "图标库", defH: 320, minH: 160 },
    preview: { icon: "file-text", name: "预览", defH: 380 },
    history: { icon: "history", name: "历史", defH: 300 },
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
    this.statusStylesEl = bar.createDiv({ cls: "fy-status-styles" });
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
          mi.setTitle(this.tracks?.visible ? "隐藏时间轴轨道" : "显示时间轴轨道")
            .setIcon("gantt-chart")
            .onClick(() => this.toggleTracks())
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
      this.selectedRoutePath ?? "", sel ? JSON.stringify(sel.style ?? null) : "",
      this.soloItemId ?? "",
      this.segSel ? `${this.segSel.path}:${this.segSel.idx}` : "",
    ].join("|");
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;
    chips.empty();
    const chip = (txt: string, cls?: string) => chips.createSpan({ cls: "fy-chip" + (cls ? " " + cls : ""), text: txt });
    chip(`视图：${s.basemapMode === "outline" ? "简图" : "在线"} · ${globe}`);
    if (scopeTxt) chip(scopeTxt);
    chip(this.year == null ? "全部年代" : formatYear(this.year));
    if (this.activeAct) chip(`幕：${this.activeAct.name}`, "fy-chip-act");
    if (this.soloItemId) chip("单独查看", "fy-chip-act");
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
    this.renderStatusStyles();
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
    for (const id of known) {
      if (seen.has(id)) continue;
      // 「属性」面板是图层的工作台（PS 的 Layers + Properties），补位时贴着图层槽，
      // 别甩到面板列末尾——老档升级后才找得到
      if (id === "props") {
        // 默认收起：老档升级后不该凭空多出一块浮窗。点底部 fx 或双击图层行才开
        const i = s.slots.findIndex((sl) => sl.tools.includes("layers"));
        const slot = { tools: [id], open: false };
        if (i >= 0) s.slots.splice(i + 1, 0, slot);
        else s.slots.push(slot);
      } else s.slots.push({ tools: [id] });
    }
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
    // 留 6px 让分隔条还能抓到（零宽分隔条的命中区向地图侧扩 6px）
    const panelMax = Math.max(180, bodyW - 6);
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
    let dockedRailL = 0; // 停靠态的栏左缘（mapWrap 坐标）：宽度要按它夹取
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
        // 浮窗锚定在「组内第一个工具」的图标上——组合面板跟整组按钮一体，
        // 切标签不挪窝（Photoshop 式：工具组的选项面板始终从组顶按钮展开）。
        // 原来锚「当前激活工具」，切一个标签面板就往下跳一格（2026-10-24 用户反馈）
        const anchor = rail.querySelector(`.fy-rt[data-slot="${i}"][data-tool="${slot.tools[0]}"]`) as HTMLElement | null;
        const ir = (anchor ?? rail.lastElementChild)!.getBoundingClientRect();
        ix = ir.left - mwr.left;
        iy = ir.top - mwr.top;
        // 吸附：浮窗右缘严格贴住图标栏左缘（无缝），纵向与图标对齐
        dockedRailL = this.railEl!.getBoundingClientRect().left - mwr.left;
        wx = dockedRailL - (slot.flyW ?? 264);
        wy = iy - 4;
      } else {
        // 浮动单元：浮窗贴浮动图标左缘。覆盖层不裁切，只保底 4px
        ix = Math.max(4, slot.fx ?? 80);
        iy = Math.max(4, slot.fy ?? 90);
        slot.fx = ix;
        slot.fy = iy;
        wx = ix - (slot.flyW ?? 264);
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
      win.className = "fy-flywin" + (slot.floating ? " floating" : "") + (slot.pinned ? " is-pinned" : "");
      // 只有本次开合 transition 涉及的槽放淡入（切标签/排序等重渲染不闪）
      if (this.flywinAnimSlot === i) win.classList.add("fy-flyin");
      win.dataset.slot = String(i);
      const wantW = slot.flyW ?? 264;
      // 停靠态：把面板压进「栏左缘以左」的空间里。栏被拖宽时面板跟着收，
      // 而不是原地不动被栏盖住（2026-10-24 用户：按钮和它的面板是一体的）
      const flyW = slot.floating ? wantW : Math.min(wantW, Math.max(160, dockedRailL - 8));
      /** 这块面板内容的最小高度（图层 150 / 属性 140 / 其他 96） */
      const minH = FangyuMapView.TOOLS[active].minH ?? 96;
      win.dataset.wantW = String(wantW);
      win.style.width = flyW + "px";
      win.style.left = Math.max(4, wx) + "px";
      win.style.top = Math.max(4, Math.min(wy, Math.max(4, this.h - 200))) + "px";
      this.wireFlywinResize(win, slot, i, minH);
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
      const pin = tabs.createEl("button", {
        cls: "fy-flypin" + (slot.pinned ? " is-on" : ""),
        attr: { title: slot.pinned ? "已钉住：不被互斥/点空白关闭（点击解除）" : "钉住此浮窗：点别的图标、点画布空白都不收它" },
      });
      setIcon(pin, "pin");
      pin.onclick = (ev) => {
        ev.stopPropagation();
        slot.pinned = !slot.pinned;
        this.saveToolDock();
        this.renderDock();
      };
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
      if (slot.flyH) bodyEl.style.maxHeight = "none";
      if (slot.flyH) bodyEl.style.height = slot.flyH + "px";
      this.renderToolBody(active, bodyEl);
      // 底边拉伸条：无缝的 6px 命中区（没有可见的条/抓手，只有光标变化）。
      // 之前拖不动不是它的问题，是 .fy-flybody 的 flex-basis 盖掉了 height
      const edge = win.createDiv({ cls: "fy-rsz fy-rsz-s", attr: { title: "拖动下缘调整高度；双击回到适应内容" } });
      this.wireFlywinHeight(edge, win, slot, minH);
      this.dockOverlayEl.appendChild(win);
    });
    this.flywinAnimSlot = null;
  }

  /** 浮窗拉伸把手（PS 式）：右缘贴栏、上缘贴按钮——只能往左拖宽、往下拖高。
   *  拖动中直接改 style（左缘随宽联动，右缘恒贴栏），松手存 slot 再重渲染对齐。 */
  private wireFlywinResize(win: HTMLElement, slot: ToolDockSlot, idx: number, minH: number) {
    const mk = (cls: string, dir: "w" | "s" | "sw") => {
      const h = win.createDiv({ cls: `fy-rsz fy-rsz-${cls}` });
      if (dir === "w" || dir === "sw") h.title = "往左拖加宽";
      if (dir === "s" || dir === "sw") h.title = "往下拖加高";
      h.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        h.addClass("on");
        const mwr = this.mapWrap.getBoundingClientRect();
        const railL = this.railEl ? this.railEl.getBoundingClientRect().left - mwr.left : mwr.width;
        const rightEdge = slot.floating
          ? (slot.fx ?? 80)
          : railL; // 浮窗右缘的世界坐标（docked = 栏左缘；floating = 图标 x）
        const w0 = slot.flyW ?? 264;
        const h0 = win.getBoundingClientRect().height;
        const x0 = ev.clientX;
        const y0 = ev.clientY;
        const move = (e: PointerEvent) => {
          if (dir === "w" || dir === "sw") {
            const w = Math.max(220, Math.min(w0 + (x0 - e.clientX), Math.max(230, rightEdge - 8)));
            slot.flyW = Math.round(w);
            win.dataset.wantW = String(slot.flyW); // 同步给「贴栏」逻辑，别用旧的期望宽
            win.style.width = w + "px";
            win.style.left = Math.max(4, rightEdge - w) + "px";
          }
          if (dir === "s" || dir === "sw") {
            // 上限用 overlay 的视口矩形算（原来把 mapWrap.height 和视口 top 混在一起，
            // 某些窗口尺寸下算出的上限比当前高度还小 → 看起来「拉不动」）
            const ovr = this.dockOverlayEl.getBoundingClientRect();
            const top0 = win.getBoundingClientRect().top;
            const tabsH = (win.querySelector(".fy-flytabs") as HTMLElement | null)?.getBoundingClientRect().height ?? 26;
            const maxBody = Math.max(minH, ovr.bottom - top0 - tabsH - 8);
            const hh = Math.max(minH, Math.min(h0 + (e.clientY - y0), maxBody));
            slot.flyH = Math.round(hh);
            const body = win.querySelector(".fy-flybody") as HTMLElement | null;
            if (body) {
              body.style.maxHeight = "none";
              body.style.height = hh + "px";
            }
          }
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          h.removeClass("on");
          this.saveToolDock();
          this.renderDock();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      });
      // 双击底边 = 回到内容高度（auto）
      if (dir === "s" || dir === "sw") {
        h.addEventListener("dblclick", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          delete slot.flyH;
          this.saveToolDock();
          this.renderDock();
        });
        h.title = "往下拖加高；双击回到适应内容";
      }
      return h;
    };
    mk("w", "w");
    void idx;
  }

  /** 浮窗底边拉伸条（在流里的一行）：上下拖动改内容高度，双击回到适应内容。
   *  这条能长多高：到 overlay 底边为止——也就是铺满整个视图。 */
  private wireFlywinHeight(foot: HTMLElement, win: HTMLElement, slot: ToolDockSlot, minH: number) {
    foot.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      foot.addClass("on");
      const body = win.querySelector(".fy-flybody") as HTMLElement | null;
      const h0 = body?.getBoundingClientRect().height ?? win.getBoundingClientRect().height;
      const y0 = ev.clientY;
      const move = (e: PointerEvent) => {
        const ovr = this.dockOverlayEl.getBoundingClientRect();
        const top0 = win.getBoundingClientRect().top;
        const tabsH = (win.querySelector(".fy-flytabs") as HTMLElement | null)?.getBoundingClientRect().height ?? 26;
        const footH = foot.getBoundingClientRect().height || 13;
        const maxBody = Math.max(minH, ovr.bottom - top0 - tabsH - footH - 8);
        const hh = Math.max(minH, Math.min(h0 + (e.clientY - y0), maxBody));
        slot.flyH = Math.round(hh);
        if (body) {
          body.style.maxHeight = "none";
          body.style.height = hh + "px";
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        foot.removeClass("on");
        this.saveToolDock();
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    foot.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      delete slot.flyH;
      this.saveToolDock();
      this.renderDock();
    });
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
    /** 每块面板除内容外的固定开销：resize 条 5 + 边框 2 + 外距 6 */
    const CHROME = 13;
    /** 面板内容的最小高度。PS 里图层板空着也留几条空行的位置，
     *  不会因为没内容（或窗口矮）就缩成一条标题。 */
    const MIN_H = 96;
    // 上下各 6px 内边距不算可用高度
    const avail = Math.max(160, (body.clientHeight || 560) - 12);
    let remaining = avail;
    s.slots.forEach((slot, i) => {
      if (slot.floating) return; // 浮动单元在画布上，不进面板列
      const active = this.slotActive(slot);
      // 下面还有几块面板要各占一条标题：把它们预留出来，最后一块才能吃满整个高度
      const below = s.slots.slice(i + 1).filter((x) => !x.floating).length * (HEAD + CHROME);
      const manual = s.heights[active] != null;
      const want = s.heights[active] ?? FangyuMapView.TOOLS[active].defH;
      // 默认尺寸：给下面几块的标题留位（版面紧凑、不出滚动条）；
      // 用户手动拖过的高度：允许吃满整个剩余空间，代价是下面几块挤到标题/滚动区外
      const roomTight = Math.max(0, remaining - HEAD - CHROME - below);
      const roomFull = Math.max(0, remaining - HEAD - CHROME);
      const room = manual ? roomFull : roomTight;
      const minH = FangyuMapView.TOOLS[active].minH ?? MIN_H;
      // 连最小高度都放不下才收成一条标题；否则至少 minH，最多把剩余空间吃满
      const folded = !slot.open || room < minH;
      const h = folded ? 0 : Math.max(minH, Math.min(want, room));
      const panel = body.createDiv({ cls: "fy-expanel" + (folded ? " is-fold" : "") });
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
      if (!folded) {
        const bodyEl = panel.createDiv({ cls: "fy-toolbody" });
        bodyEl.dataset.tool = active;
        bodyEl.style.height = h + "px";
        this.renderToolBody(active, bodyEl);
        // 拖拽上限给 roomFull：拖到底就是铺满整个面板列（下面几块被挤到标题/滚动区外）
        this.wirePanelResize(panel.createDiv({ cls: "fy-exresize" }), bodyEl, active, h, roomFull, minH);
        remaining -= HEAD + CHROME + h;
      } else {
        // 收起的面板没有 resize 条，只占标题 + 边框 + 外距
        remaining -= HEAD + 8;
      }
    });
  }

  /** 面板底边拖拽调高（记忆到 heights，松手重渲染 → 空间按优先级重新分配）。
   *  minH = 最小内容高度（PS：图层板空着也不缩成一条标题）；
   *  maxH = 这块面板能长的上限（已经扣掉下面几块的标题位）——拖到底就是铺满窗口。 */
  private wirePanelResize(handle: HTMLElement, bodyEl: HTMLElement, toolId: string, baseH: number, maxH: number, minH: number) {
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const move = (e: PointerEvent) => {
        const h = Math.max(minH, Math.min(Math.max(minH, maxH), baseH + (e.clientY - startY)));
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
          // 展开态：想拉多宽拉多宽，最大铺满整个视图（只留 6px 让分隔条可抓）
          const max = Math.max(180, bodyR.width - 6);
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
          // 栏在变宽，停靠浮窗必须同步左移/收窄——否则原地不动被栏压住
          this.syncDockedFlywinsToRail();
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.dividerEl!.classList.remove("on");
        void this.plugin.saveSettings();
        // 松手重排：宽度夹取、面板高度分配都按新宽度重算
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 收起态拖动栏宽时的实时跟随：停靠浮窗的右缘始终贴住图标栏左缘。
   *  只有渲染时才定位的话，拖宽过程中面板会停在原地被栏盖住（用户实测）。
   *  宽度用创建时记下的 wantW 按可用空间夹取，不会因为一次拖窄就把用户的面板宽度改小。 */
  private syncDockedFlywinsToRail() {
    if (!this.railEl) return;
    if (this.plugin.settings.toolDock.mode === "expanded") return;
    const s = this.plugin.settings.toolDock;
    const ovl = this.dockOverlayEl.getBoundingClientRect();
    const railLeft = this.railEl.getBoundingClientRect().left - ovl.left;
    const avail = Math.max(160, railLeft - 8);
    this.dockOverlayEl.querySelectorAll<HTMLElement>(".fy-flywin").forEach((n) => {
      if (n.classList.contains("floating")) return; // 浮动单元不跟栏走
      const want = Number(n.dataset.wantW || 0) || n.getBoundingClientRect().width;
      const w = Math.min(want, avail);
      n.style.width = `${w}px`;
      n.style.left = `${Math.max(4, railLeft - w)}px`;
      // 纵向也钉在「组内第一个图标」上：栏换行/变宽导致图标动了，面板跟着动，
      // 否则一道栏里上下对不齐（按钮和面板是一个整体，两个轴都要粘住）
      const idx = Number(n.dataset.slot);
      const slot = s.slots[idx];
      if (!slot) return;
      const anchor = this.railEl!.querySelector(
        `.fy-rt[data-slot="${idx}"][data-tool="${slot.tools[0]}"]`
      ) as HTMLElement | null;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const top = Math.max(4, Math.min(r.top - ovl.top - 4, Math.max(4, this.h - 200)));
      n.style.top = `${top}px`;
    });
  }

  /** 面板内容：每个工具一份，重渲染即可刷新状态 */
  private renderToolBody(id: string, container: HTMLElement) {
    container.empty();
    container.dataset.tool = id;
    if (id === "layers") {
      // 三段固定结构（PS 式）：顶部属性条 / 可滚层列表 / 底部图标条
      this.layersTopEl = container.createDiv({ cls: "fy-layers-top" });
      this.layersEl = container.createDiv({ cls: "fy-layers" });
      this.layersBarEl = container.createDiv({ cls: "fy-layer-bar" });
      this.renderLayers();
    } else if (id === "props") {
      this.renderPropsBody(container);
    } else if (id === "icons") {
      this.renderIconLib(container);
    } else if (id === "preview") {
      this.previewEl = container.createDiv({ cls: "fy-preview" });
      if (this.selected) void this.renderPreview(this.selected);
      else this.renderPreviewEmpty();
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
    if (id === "layers") this.refreshTracks();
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
      // 钉住的槽不被互斥关掉（Ⅳ·Q-B：钉住 = 抗自动关闭，显式 Esc/✕ 照常）
      if (sl.floating || !sl.open || sl.pinned) return;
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
          // 本来开着：点的是同组另一个成员 = 切标签（面板不关，位置也不动——
          //   组合面板跟整组按钮一体，2026-10-24 用户反馈）；点的是当前工具 = 收起。
          // 本来关着 = 打开并把这个工具设为当前
          if (d.wasOpen) {
            if (d.tool && d.tool !== slot.active) {
              slot.active = d.tool;
              this.lastFlyId = d.tool;
              // 不 markFlywinAnim：切标签不闪淡入
            } else {
              if (this.lastFlyId != null && slot.tools.includes(this.lastFlyId)) this.lastFlyId = null;
            }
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
    fyDiag.refresh++;
    trace("refresh", "", 5); // 带栈：抓「谁在 refresh」（2026-10-25 applyAct 后必现一次，定位触发者）
    // 幕表随场景走：换场景/重建索引后旧激活幕可能已不存在——按 name+from+to
    // 还能在幕表里找到就保留（索引重建不该把进行中的演出状态打掉），找不到才重置
    const acts = this.plugin.index.tempo?.acts ?? [];
    if (this.activeAct && !acts.some((a) => a.name === this.activeAct!.name && a.from === this.activeAct!.from && a.to === this.activeAct!.to)) {
      this.activeAct = null;
    }
    // 轨道面板：索引重建后时间域/层内容都可能变了（首次加载时它先于索引渲染成空态）
    this.refreshTracks();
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
  /** 选中层（PS 式：底部工具条的动作作用于选中层） */
  private selectedLayerId: string | null = null;
  /** 选中路线：与图层选中互斥，属性面板据此切换成路线模式 */
  private selectedRoutePath: string | null = null;
  /** 下一帧渲染后把选中层滚进视野（点地图上的标点时用） */
  private focusLayerScroll = false;
  /** 图层搜索词（会话内，不落盘；只切行的 display，不重建 DOM） */
  private layerFilter = "";
  /** 「没有匹配的图层」提示（搜索过滤为空时显示） */
  private layersNoMatchEl?: HTMLElement;
  /** 正在拖的图层 id（HTML5 拖拽排序） */
  private dragLayerId: string | null = null;
  /** 展开内容清单的层 */
  private openLayerIds = new Set<string>();
  /** 正在行内改名的层（renderLayers 渲染成 input，全选待输入——PS 式） */
  private editingLayerId: string | null = null;
  /** 正在行内改名的复合 id（双击 chip 进入；与 editingLayerId 同一套交互） */
  private editingCompId: string | null = null;

  // ---------- 撤销覆盖（Ctrl+Z/Y）：面板操作以闭包入栈 ----------

  /** 面板操作入撤销栈：undo/redo 各自负责恢复与重放 */
  private pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void) {
    this.plugin.history.pushGeneric({ kind: "generic", label, at: Date.now(), undo, redo });
  }

  /** 影响面板操作的三张设置图快照（层成员含在其中） */
  private settingsSnap(): string {
    const s = this.plugin.settings;
    return JSON.stringify({ stackOrder: s.stackOrder ?? null, rowHidden: s.rowHidden ?? null, layers: s.layers });
  }

  /** 恢复快照并走一遍成员变化收尾（重建索引 + 全量刷新） */
  private restoreSettingsSnap(snap: string) {
    const d = JSON.parse(snap) as {
      stackOrder: Record<string, number> | null;
      rowHidden: Record<string, boolean> | null;
      layers: unknown;
    };
    const s = this.plugin.settings;
    s.stackOrder = d.stackOrder ?? undefined;
    s.rowHidden = d.rowHidden ?? undefined;
    s.layers = d.layers as typeof s.layers;
    this.afterLayerMembershipChange();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 整文件原文写回（撤销/重做闭包用：原始字节就是快照） */
  private async writeRaw(path: string, raw: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    await this.app.vault.modify(f, raw);
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 标点笔记行级补丁：fn 返回 null = 无需改动。label 给了就入撤销栈 */
  private async patchPlaceNote(path: string, fn: (lines: string[]) => string[] | null, label?: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = fn(raw.split(/\r?\n/));
    if (!next) return;
    const after = next.join("\n");
    await this.app.vault.modify(f, after);
    if (label) {
      this.pushOp(
        label,
        () => this.writeRaw(path, raw),
        () => this.writeRaw(path, after)
      );
    }
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.updateStatus(true);
    this.invalidate();
  }

  /** 写标点样式覆盖块（17 号状态栏 / 属性面板共用；null = 删块还原层默认） */
  private writePlaceStyle(p: Place, style: PlaceStyle | null) {
    const what = style ? `改样式 · ${p.label || p.title}` : `还原样式 · ${p.label || p.title}`;
    void this.patchPlaceNote(p.path, (lines) => spliceStyleBlock(lines, style), what);
  }

  /** 状态栏右侧（17 号）：随选中物变身的情境样式条。左状态右样式，互不侵犯。
   *  高频 6–7 件，全量编辑仍归属性面板；<1100px 收成一颗 ⋯（左侧状态永远保得住）。 */
  private renderStatusStyles() {
    const el = this.statusStylesEl;
    if (!el) return;
    el.empty();
    const route = this.selectedRoutePath
      ? this.plugin.index.routes.find((r) => r.path === this.selectedRoutePath) ?? null
      : null;
    const sel = this.selected;
    const narrow = this.w > 0 && this.w < 1100;
    if (narrow) {
      if (sel || route) {
        const b = el.createEl("button", { cls: "fy-btn fy-icon-btn" });
        setIcon(b, "sliders-horizontal");
        b.title = "样式（窄窗已收起，点开属性面板）";
        b.onclick = () => this.revealTool("props");
      }
      return;
    }
    // 多选（Shift/Ctrl）：批量安全件——显隐 + 纯标点时的批量颜色
    if (this.panelSelIds.size > 1) {
      const ids = [...this.panelSelIds];
      const places = ids
        .map((id) => this.plugin.index.places.find((p) => p.id === id))
        .filter((p): p is Place => !!p);
      const hasRoute = ids.length > places.length;
      const hdr = el.createSpan({ cls: "fy-sel-hdr" });
      hdr.createSpan({ text: `多选 · ${ids.length} 项${hasRoute ? "（含连线）" : places.length ? "（标点）" : ""}` });
      el.createSpan({ cls: "fy-style-sep" });
      const hide = el.createSpan({ cls: "fy-style-chip", text: "隐藏" });
      hide.onclick = () => {
        const before = this.settingsSnap();
        const h = (this.plugin.settings.rowHidden ??= {});
        for (const id of ids) h[id] = true;
        const after = this.settingsSnap();
        void this.plugin.saveSettings();
        this.pushOp(`批量隐藏 ${ids.length} 项`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
        this.renderLayers();
        this.invalidate();
      };
      const show = el.createSpan({ cls: "fy-style-chip", text: "显示" });
      show.onclick = () => {
        const before = this.settingsSnap();
        const h = this.plugin.settings.rowHidden ?? {};
        for (const id of ids) delete h[id];
        const after = this.settingsSnap();
        void this.plugin.saveSettings();
        this.pushOp(`批量显示 ${ids.length} 项`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
        this.renderLayers();
        this.invalidate();
      };
      // 定位：取景到所选（点取各自坐标 + 路线取全部站）
      const fit = el.createSpan({ cls: "fy-style-chip", text: "定位" });
      fit.onclick = () => {
        const pts = [
          ...places.map((p) => ({ gLat: p.gLat, gLng: p.gLng })),
          ...ids
            .filter((id) => !places.some((p) => p.id === id))
            .map((id) => this.plugin.index.routes.find((r) => r.path === id))
            .filter((r): r is FangyuRoute => !!r)
            .flatMap((r) => r.stops),
        ];
        if (pts.length) this.fitToPlaces(pts as any);
      };
      // 移动到图层…：路线写「挂靠」、标点走成员表（跨层拖的同款机制批量版）
      const mv = el.createSpan({ cls: "fy-style-chip", text: "移动到图层…" });
      mv.onclick = (ev) => {
        const menu = new Menu();
        if (hasRoute) {
          menu.addItem((mi) => mi.setTitle("不挂靠").setIcon("circle-off").onClick(() => {
            for (const id of ids) {
              if (places.some((p) => p.id === id)) continue;
              void this.writeRouteField(id, ["挂靠", "layer"], null);
            }
            this.renderLayers();
          }));
        }
        for (const l of [...this.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
          menu.addItem((mi) =>
            mi.setTitle(l.name).setIcon("folder").onClick(() => {
              for (const p of places) this.movePlaceToLayer(p, l.name);
              for (const id of ids) {
                if (places.some((p) => p.id === id)) continue;
                void this.writeRouteField(id, ["挂靠", "layer"], l.name);
              }
              this.renderLayers();
            })
          );
        }
        menu.showAtMouseEvent(ev);
      };
      // 纯标点：批量颜色 + 批量大小 + 批量形状（写各自的 样式: 覆盖块）
      if (places.length && !hasRoute) {
        el.createSpan({ cls: "fy-style-sep" });
        const cwid = el.createSpan({ cls: "fy-style-ctl" });
        cwid.createSpan({ cls: "fy-style-k", text: "颜色" });
        const sw = cwid.createSpan({ cls: "fy-style-sw" });
        for (const c of ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a"]) {
          const i = sw.createEl("i", { attr: { style: `background:${c}` } });
          i.onclick = () => {
            for (const p of places) this.writePlaceStyle(p, { ...(p.style ?? {}), color: c });
          };
        }
        const szw = el.createSpan({ cls: "fy-style-ctl" });
        szw.createSpan({ cls: "fy-style-k", text: "大小" });
        const sz = szw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
        sz.value = String(places[0]?.style?.size ?? 7);
        sz.title = "批量设置大小（以滑块当前值为准）";
        sz.onchange = () => {
          for (const p of places) this.writePlaceStyle(p, { ...(p.style ?? {}), size: Number(sz.value) });
        };
        const shw = el.createSpan({ cls: "fy-style-ctl" });
        shw.createSpan({ cls: "fy-style-k", text: "形状" });
        const shseg = shw.createSpan({ cls: "fy-style-seg" });
        for (const [label, val] of [["落点", ""], ["圆", "circle"], ["方", "square"], ["菱", "diamond"], ["三角", "triangle"]] as Array<[string, string]>) {
          const sp = shseg.createSpan({ text: label });
          sp.onclick = () => {
            for (const p of places) {
              const next = { ...(p.style ?? {}) };
              if (val) next.shape = val as PlaceStyle["shape"];
              else delete next.shape;
              this.writePlaceStyle(p, next);
            }
          };
        }
      }
      return;
    }
    // 线段件：选中某一段时优先（比整条路线的样式条更具体）
    if (this.segSel && (!route || this.selectedRoutePath === this.segSel.path)) {
      const segRoute = this.plugin.index.routes.find((r) => r.path === this.segSel!.path);
      if (segRoute && this.segSel.idx < segRoute.stops.length - 1) {
        this.renderSegStyles(el, segRoute, this.segSel.idx);
        return;
      }
      this.segSel = null;
    }
    if (route) {
      this.renderRouteStyles(el, route);
    } else if (sel) {
      this.renderPlaceStyles(el, sel);
    }
  }

  /** 线段件：这一段自己的线型 / 颜色 / 宽 / 流速 —— 写 `线段样式:` 第 idx 项 */
  private renderSegStyles(el: HTMLElement, route: FangyuRoute, idx: number) {
    const a = route.stops[idx];
    const b = route.stops[idx + 1];
    const segSt = route.segStyles?.[idx] ?? {};
    const seg = (patch: Record<string, string | number | null> | null) => {
      void this.patchRouteNote(
        route.path,
        (raw) => {
          const out = setSegStyle(raw.split(/\r?\n/), idx, patch);
          return out ? out.join("\n") : raw;
        },
        `改线段样式 · ${route.name} 第${idx + 1}段`
      );
    };
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const glyph = hdr.createSpan({ cls: "fy-style-line" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 8");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", segSt.color ?? this.routeColor(route));
    path.setAttribute("stroke-width", "2");
    svg.appendChild(path);
    glyph.appendChild(svg);
    hdr.createSpan({ text: `线段 · ${a?.name ?? "?"} → ${b?.name ?? "?"}` });
    el.createSpan({ cls: "fy-style-sep" });

    const dw = el.createSpan({ cls: "fy-style-ctl" });
    dw.createSpan({ cls: "fy-style-k", text: "线型" });
    const seg1 = dw.createSpan({ cls: "fy-style-seg" });
    for (const [label, val] of [["实线", "solid"], ["虚线", "dashed"], ["点线", "dotted"]] as Array<[string, string]>) {
      const sp = seg1.createSpan({ text: label });
      sp.toggleClass("on", (segSt.dash ?? route.dash) === val);
      sp.onclick = () => seg({ 线型: val });
    }
    const cwid = el.createSpan({ cls: "fy-style-ctl" });
    cwid.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cwid.createSpan({ cls: "fy-style-sw" });
    const cur = segSt.color ?? this.routeColor(route);
    for (const c of ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a"]) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.onclick = () => seg({ 颜色: c });
    }
    const wwid = el.createSpan({ cls: "fy-style-ctl" });
    wwid.createSpan({ cls: "fy-style-k", text: "宽" });
    const w = wwid.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "1", max: "5", step: "0.2" } });
    w.value = String(segSt.width ?? route.width ?? 1.6);
    const wv = wwid.createSpan({ cls: "fy-style-val", text: (segSt.width ?? route.width ?? 1.6).toFixed(1) });
    w.onchange = () => {
      wv.textContent = Number(w.value).toFixed(1);
      seg({ 宽: Number(w.value) });
    };
    const fwid = el.createSpan({ cls: "fy-style-ctl" });
    fwid.createSpan({ cls: "fy-style-k", text: "流速" });
    const fv = fwid.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "200", step: "10" } });
    fv.value = String(Math.round((segSt.flow ?? route.flow ?? 0) * 100));
    const fvv = fwid.createSpan({ cls: "fy-style-val", text: String(segSt.flow ?? route.flow ?? 0) });
    fv.onchange = () => {
      fvv.textContent = String(Number(fv.value) / 100);
      seg({ 流动: Number(fv.value) / 100 });
    };
    el.createSpan({ cls: "fy-style-sep" });
    const reset = el.createEl("button", { cls: "fy-btn fy-icon-btn", attr: { "aria-label": "还原为整条样式" } });
    setIcon(reset, "rotate-ccw");
    reset.title = "还原为整条样式（删掉这一段的覆盖）";
    reset.onclick = () => seg(null);
    const more = el.createEl("button", { cls: "fy-style-chip", text: "整条 →" });
    more.title = "去改整条路线的样式";
    more.onclick = () => {
      this.segSel = null;
      this.updateStatus(true);
    };
  }

  /** 选中标点的样式条：颜色 / 形状 / 大小 —— 写笔记 样式: 覆盖块 */
  private renderPlaceStyles(el: HTMLElement, p: Place) {
    const st: PlaceStyle = { ...(p.style ?? {}) };
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const dot = hdr.createSpan({ cls: "fy-sel-dot" });
    dot.style.background = st.color ?? this.colorOfPlace(p);
    hdr.createSpan({ text: `标点 · ${p.label || p.title}` });
    el.createSpan({ cls: "fy-style-sep" });

    // 颜色（层色 = 删覆盖键）
    const cw = el.createSpan({ cls: "fy-style-ctl" });
    cw.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cw.createSpan({ cls: "fy-style-sw" });
    const layerColor = this.layerOf(p)?.style.color;
    const colors = ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a", "#a06a8a", "#8a6a4a"];
    const cur = st.color ?? layerColor ?? "";
    for (const c of colors) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.title = c === layerColor ? `${c}（层默认）` : c;
      i.onclick = () => this.writePlaceStyle(p, { ...st, color: c });
    }

    // 形状
    const shw = el.createSpan({ cls: "fy-style-ctl" });
    shw.createSpan({ cls: "fy-style-k", text: "形状" });
    const seg = shw.createSpan({ cls: "fy-style-seg" });
    const shapes: Array<[string, string]> = [
      ["落点", ""], ["圆", "circle"], ["方", "square"], ["菱", "diamond"], ["三角", "triangle"],
    ];
    for (const [label, val] of shapes) {
      const sp = seg.createSpan({ text: label });
      sp.toggleClass("on", (st.shape ?? "") === val);
      sp.onclick = () => {
        const next = { ...st };
        if (val) next.shape = val as PlaceStyle["shape"];
        else delete next.shape;
        this.writePlaceStyle(p, next);
      };
    }

    // 大小（层默认值起步）
    const szw = el.createSpan({ cls: "fy-style-ctl" });
    szw.createSpan({ cls: "fy-style-k", text: "大小" });
    const sz = szw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
    const baseSize = this.layerOf(p)?.style.size ?? 6;
    sz.value = String(st.size ?? baseSize);
    const szv = szw.createSpan({ cls: "fy-style-val", text: String(st.size ?? baseSize) });
    sz.onchange = () => {
      const v = Number(sz.value);
      szv.textContent = String(v);
      this.writePlaceStyle(p, { ...st, size: v });
    };

    el.createSpan({ cls: "fy-style-sep" });
    const undo = el.createEl("button", { cls: "fy-btn fy-icon-btn", attr: { "aria-label": "还原为层默认" } });
    setIcon(undo, "rotate-ccw");
    undo.title = "还原为层默认（删掉样式覆盖块）";
    undo.onclick = () => this.writePlaceStyle(p, null);
    const more = el.createEl("button", { cls: "fy-style-chip", text: "属性 →" });
    more.onclick = () => this.revealTool("props");
  }

  /** 选中连线的样式条：线型 / 颜色 / 宽 / 箭头 / 曲率 / 流速 —— 写路线笔记字段 */
  private renderRouteStyles(el: HTMLElement, r: FangyuRoute) {
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const glyph = hdr.createSpan({ cls: "fy-style-line" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 8");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", this.routeColor(r));
    path.setAttribute("stroke-width", "2");
    svg.appendChild(path);
    glyph.appendChild(svg);
    hdr.createSpan({ text: `连线 · ${r.name}` });
    el.createSpan({ cls: "fy-style-sep" });

    const field = (keys: string[], value: string | null) => void this.writeRouteField(r.path, keys, value);

    // 线型（高频三档；dashdot/longdash 走属性面板）
    const dw = el.createSpan({ cls: "fy-style-ctl" });
    dw.createSpan({ cls: "fy-style-k", text: "线型" });
    const seg = dw.createSpan({ cls: "fy-style-seg" });
    const dashes: Array<[string, string]> = [["实线", "solid"], ["虚线", "dashed"], ["点线", "dotted"]];
    for (const [label, val] of dashes) {
      const sp = seg.createSpan({ text: label });
      sp.toggleClass("on", (r.dash ?? "solid") === val);
      sp.onclick = () => field(["线型", "dash"], val);
    }

    // 颜色
    const cw = el.createSpan({ cls: "fy-style-ctl" });
    cw.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cw.createSpan({ cls: "fy-style-sw" });
    const cur = this.routeColor(r);
    for (const c of ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a"]) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.onclick = () => field(["路线颜色", "颜色", "color"], c);
    }

    // 宽
    const ww = el.createSpan({ cls: "fy-style-ctl" });
    ww.createSpan({ cls: "fy-style-k", text: "宽" });
    const w = ww.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "1", max: "5", step: "0.2" } });
    w.value = String(r.width ?? 1.6);
    const wv = ww.createSpan({ cls: "fy-style-val", text: (r.width ?? 1.6).toFixed(1) });
    w.onchange = () => {
      wv.textContent = Number(w.value).toFixed(1);
      field(["线宽", "width"], w.value);
    };

    // 箭头
    const aw = el.createSpan({ cls: "fy-style-ctl" });
    aw.createSpan({ cls: "fy-style-k", text: "箭头" });
    const aseg = aw.createSpan({ cls: "fy-style-seg" });
    const arrows: Array<[string, string]> = [["无", "none"], ["终点", "end"], ["双向", "both"], ["起点", "start"]];
    for (const [label, val] of arrows) {
      const sp = aseg.createSpan({ text: label });
      sp.toggleClass("on", (r.arrow ?? "end") === val);
      sp.onclick = () => field(["箭头", "arrow"], val);
    }

    // 曲率（0–60%）
    const cvw = el.createSpan({ cls: "fy-style-ctl" });
    cvw.createSpan({ cls: "fy-style-k", text: "曲率" });
    const cv = cvw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "60", step: "1" } });
    cv.value = String(Math.round((r.curve ?? 0.18) * 100));
    const cvv = cvw.createSpan({ cls: "fy-style-val", text: `${Math.round((r.curve ?? 0.18) * 100)}` });
    cv.onchange = () => {
      cvv.textContent = cv.value;
      field(["曲度", "curve"], String(Number(cv.value) / 100));
    };

    // 流速（0–2）
    const fw = el.createSpan({ cls: "fy-style-ctl" });
    fw.createSpan({ cls: "fy-style-k", text: "流速" });
    const fv = fw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "200", step: "10" } });
    fv.value = String(Math.round((r.flow ?? 0) * 100));
    const fwv = fw.createSpan({ cls: "fy-style-val", text: String(r.flow ?? 0) });
    fw.onchange = () => {
      fwv.textContent = String(Number(fv.value) / 100);
      field(["流动", "flow"], String(Number(fv.value) / 100));
    };

    el.createSpan({ cls: "fy-style-sep" });
    const more = el.createEl("button", { cls: "fy-style-chip", text: "属性 →" });
    more.onclick = () => this.revealTool("props");
  }

  /** 路线行右键 · 挂靠到…：改写路线笔记的「挂靠/分组」字段（16 号栈视图的归属入口） */
  private attachRouteMenu(route: FangyuRoute, ev: MouseEvent) {
    const menu = new Menu();
    menu.addItem((mi) =>
      mi.setTitle("不挂靠").setIcon("circle-off").onClick(() => void this.writeRouteField(route.path, ["挂靠", "layer"], null))
    );
    for (const l of [...this.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      menu.addItem((mi) =>
        mi.setTitle(l.name).setIcon("folder").onClick(() => void this.writeRouteField(route.path, ["挂靠", "layer"], l.name))
      );
    }
    menu.showAtMouseEvent(ev);
  }

  private renderLayers() {    if (!this.layersEl) return;
    this.layersEl.empty();
    this.layersTopEl?.empty();
    this.layersBarEl?.empty();
    // 顶部属性条 = PS 的「混合模式 + 不透明度」；底部图标条 = PS 的 fx/新建/删除。
    // 两条都不在滚动区里（.fy-layers 只滚层列表），所以单独渲染
    this.renderLayersTop();
    this.refreshLayerIndex();
    const s = this.plugin.settings;
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    // 每层点数
    const counts = new Map<string, number>();
    for (const id of this.placeLayer.values()) counts.set(id, (counts.get(id) || 0) + 1);
    // 面板上显示的「条数」按**笔记路径**去重：成员表里的笔记通常同时也是地点，
    // 原来 members.length + places.length 会把同一篇算两遍（25 个战事显示成 50）
    const layerCount = new Map<string, number>();
    const seenPath = new Map<string, Set<string>>();
    const addPath = (lid: string, path: string) => {
      let set = seenPath.get(lid);
      if (!set) {
        set = new Set();
        seenPath.set(lid, set);
      }
      if (set.has(path)) return;
      set.add(path);
      layerCount.set(lid, (layerCount.get(lid) || 0) + 1);
    };
    for (const p of this.plugin.index.places) {
      const lid = this.placeLayer.get(p.id);
      if (lid) addPath(lid, p.path);
    }
    for (const l of layers) for (const m of l.members ?? []) addPath(l.id, m);
    const unowned = this.plugin.index.places.filter((p) => !this.placeLayer.has(p.id)).length;

    if (layers.length === 0 && unowned === 0) {
      this.layersEl.createDiv({ cls: "fy-muted", text: "还没有分组——点左下 ＋ 新建一个（像 PS 一样自建，类型不再自动成层）" });
    }

    for (const l of layers) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      row.dataset.name = l.name.toLowerCase();
      row.toggleClass("is-off", l.hidden);
      // 拖拽排序（PS L1）：层序 = 绘制优先级（B1 上层优先），所以这是有语义的操作
      row.draggable = true;
      row.ondragstart = (ev) => {
        this.dragLayerId = l.id;
        ev.dataTransfer?.setData("text/plain", l.id);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
        row.addClass("is-dragging");
      };
      row.ondragend = () => {
        row.removeClass("is-dragging");
        this.clearDropMarks();
      };
      row.ondragover = (ev) => {
        // 行拖（批③b）优先：落进组顶 = 改归属 + 进栈顶
        if (this.dragRow) {
          if (this.dragRow.layerName !== l.name) {
            ev.preventDefault();
            this.clearDropMarks();
            row.addClass("is-drop-before");
          }
          return;
        }
        if (!this.dragLayerId || this.dragLayerId === l.id) return;
        ev.preventDefault();
        const r = row.getBoundingClientRect();
        const after = ev.clientY - r.top > r.height / 2;
        this.clearDropMarks();
        row.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const dragRow = this.dragRow;
        const dragId = this.dragLayerId;
        this.clearDropMarks();
        if (dragRow) {
          this.dropRowIntoGroup(dragRow, l.name);
          return;
        }
        if (!dragId || dragId === l.id) return;
        const r = row.getBoundingClientRect();
        this.moveLayer(dragId, l.id, ev.clientY - r.top > r.height / 2);
      };
      row.toggleClass("is-sel", this.selectedLayerId === l.id);
      // 双击行空白 = 取景到组内容；双击**名字** = 改名（名字自己的 ondblclick）
      row.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest("button, .fy-layer-caret, .fy-layer-name, .fy-layer-name-input")) return;
        const pts = [
          ...this.plugin.index.places
            .filter((pp) => this.placeLayer.get(pp.id) === l.id)
            .map((pp) => ({ gLat: pp.gLat, gLng: pp.gLng })),
          ...this.routesInGroup(l.name).flatMap((r) => r.stops),
        ];
        if (pts.length) this.fitToPlaces(pts as any);
      };
      const main = row.createDiv({ cls: "fy-layer-main" });

      const eye = main.createEl("button", { cls: "fy-eye fy-icon-btn" });
      setIcon(eye, l.hidden ? "eye-off" : "eye");
      eye.title = l.hidden ? "显示此分组" : "隐藏此分组";
      eye.onclick = (ev) => {
        ev.stopPropagation();
        this.soloLayer = null;
        l.hidden = !l.hidden;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
      };

      // 缩略图（PS 式）：小方块里画这层真实的形状+颜色+大小——纯色点看不出形状
      main.appendChild(this.layerThumb(l));

      // 行内改名（PS 式）：新建即编辑、右键重命名、F2——input 全选，Enter/点外部提交
      if (this.editingLayerId === l.id) {
        const input = main.createEl("input", { cls: "fy-layer-name-input", attr: { type: "text" } });
        input.value = l.name;
        const commit = async (restore: boolean) => {
          const oldName = l.name;
          if (!restore) {
            const nv = input.value.trim();
            if (nv && nv !== l.name) {
              // 重名追加序号，避免两层同名把路线挂靠搞混
              const names = new Set(this.plugin.settings.layers.filter((x) => x.id !== l.id).map((x) => x.name));
              l.name = names.has(nv) ? `${nv} 2` : nv;
            }
          }
          this.editingLayerId = null;
          void this.plugin.saveSettings();
          // 挂靠跟名：层改名后，挂靠在旧名上的路线笔记一起改写
          if (l.name !== oldName) {
            const attached = this.plugin.index.routes.filter((r) => r.layer === oldName);
            const before = this.settingsSnap();
            const raws: Record<string, string> = {};
            for (const r of attached) {
              const f = this.app.vault.getAbstractFileByPath(r.path);
              if (f instanceof TFile) raws[r.path] = await this.app.vault.read(f);
            }
            for (const r of attached) void this.writeRouteField(r.path, ["挂靠", "layer"], l.name);
            const after = this.settingsSnap();
            this.pushOp(
              `重命名图层 → ${l.name}`,
              async () => {
                this.restoreSettingsSnap(before);
                for (const p of Object.keys(raws)) await this.writeRaw(p, raws[p]);
              },
              async () => {
                this.restoreSettingsSnap(after);
                for (const r of attached) void this.writeRouteField(r.path, ["挂靠", "layer"], l.name);
              }
            );
          }
          this.renderLayers();
          this.refreshToolBody("props");
          this.invalidate();
        };
        input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        input.addEventListener("click", (ev) => ev.stopPropagation());
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") commit(false);
          else if (ev.key === "Escape") commit(true);
        });
        // blur 提交延迟一帧挂：focus() 在窗口刚激活/程序化渲染时会抖出一次假 blur
        setTimeout(() => {
          input.addEventListener("blur", () => {
            if (this.editingLayerId === l.id) commit(false);
          });
          input.focus();
          input.select();
        }, 0);
      } else {
        const name = main.createSpan({ cls: "fy-layer-name", text: l.name });
        name.title = "单击选中本层；双击名字改名；双击行空白取景到组内容；右键更多操作";
        // 双击名字 = 直接进入改名（PS 式：双击名字改的是名字，不是打开属性）
        name.ondblclick = (ev) => {
          ev.stopPropagation();
          this.editingLayerId = l.id;
          this.renderLayers();
        };
      }
      const memberN = layerCount.get(l.id) || 0;
      main.createSpan({ cls: "fy-layer-count", text: String(memberN) });
      // 角色徽标从行上拿掉了（2026-10-24 用户反馈太杂）：层行保持 PS 式干净
      // —— 眼睛/色点/名字/计数。角色在展开区（双击名字）设置，智能/成员状态
      // 通过右键菜单与展开区管理
      // 锁定（PS 行右那把锁）：点一下切换。锁定层不参与拾取与拖动
      const lockBtn = main.createEl("button", {
        cls: "fy-icon-btn fy-layer-lockbtn" + (l.locked ? " is-on" : ""),
      });
      setIcon(lockBtn, l.locked ? "lock" : "unlock");
      lockBtn.title = l.locked ? "已锁定：不可选中、不可拖动（点击解锁）" : "锁定此分组（锁定后不参与拾取/拖动）";
      lockBtn.onclick = (ev) => {
        ev.stopPropagation();
        l.locked = !l.locked;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
        this.refreshToolBody("props");
      };

      const solo = main.createEl("button", { cls: "fy-solo fy-icon-btn" });
      setIcon(solo, "crosshair");
      solo.toggleClass("is-active", this.soloLayer === l.id);
      solo.title = this.soloLayer === l.id ? "退出只看此层" : "只看此层";
      solo.onclick = (ev) => {
        ev.stopPropagation();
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

      // 层内容开关（▸）：展开显示层内标点与挂靠路线（点击飞行选中）
      const hasContent = (counts.get(l.id) || 0) > 0 || l.members?.length || this.plugin.index.routes.some((r) => r.layer === l.name);
      if (hasContent) {
        const caret = main.createSpan({ cls: "fy-layer-caret", text: this.openLayerIds.has(l.id) ? "▾" : "▸" });
        caret.onclick = (ev) => {
          ev.stopPropagation();
          if (this.openLayerIds.has(l.id)) this.openLayerIds.delete(l.id);
          else this.openLayerIds.add(l.id);
          this.renderLayers();
        };
        caret.title = "展开层内容（标点 / 路线）";
      }

      // 选中（单击）＝ PS 的高亮层，顶部属性条与「属性」面板跟着换对象；
      // 双击行 = 打开「属性」面板（PS 双击图层开图层样式）
      row.onclick = () => this.focusLayerId(l.id);
      row.ondblclick = (ev) => {
        if ((ev.target as HTMLElement).closest("button, input, select")) return;
        this.selectedLayerId = l.id;
        this.renderLayers();
        this.revealTool("props");
      };
      row.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        this.selectedLayerId = l.id;
        this.renderLayers();
        new Menu()
          .addItem((mi) =>
            mi.setTitle("图层样式…").setIcon("sliders-horizontal").onClick(() => this.revealTool("props"))
          )
          .addItem((mi) =>
            mi.setTitle("重命名图层").setIcon("pencil").onClick(() => this.renameLayerInline(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("引入标点…").setIcon("list-plus").onClick(() => this.importPlacesToLayer(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("在此层创建标点").setIcon("map-pin").onClick(() => this.createPlaceInLayer(l.id))
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle(l.members?.length ? `清空成员表（${l.members.length} 篇）` : "清空成员表").setIcon("eraser").onClick(() => {
              l.members = [];
              void this.plugin.saveSettings();
              this.afterLayerMembershipChange();
            })
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle("删除分组").setIcon("trash-2").onClick(() => {
              const idx = s.layers.indexOf(l);
              if (idx >= 0) s.layers.splice(idx, 1);
              if (this.selectedLayerId === l.id) this.selectedLayerId = null;
              void this.plugin.saveSettings();
              this.afterLayerMembershipChange();
              new Notice(`已删除分组「${l.name}」（标点笔记不受影响）`);
            })
          )
          .showAtMouseEvent(ev);
      });

      // 角色与不透明度不再放在行内展开区——已上移到面板顶部属性条
      // （PS 的混合模式/不透明度位置），行保持「眼睛/锁/缩略图/名/计数」五格

      // 层内容：栈视图（16 号）——标点与路线是同层的两类行，按 z 降序交错列出
      // （上 = 后画 = 压上面，与 drawStack 同一秩源：显式 stackOrder 优先、缺省 legacy 秩）
      if (this.openLayerIds.has(l.id)) {
        // 内容是行的**兄弟**而不是子元素：选中/悬停只染组头一行，不再整组套色
        const content = this.layersEl.createDiv({ cls: "fy-layer-content" });
        const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === l.id);
        const items = this.stackItemsOf(l.name, layerPlaces, this.routesForDraw(this.routesInGroup(l.name)));
        // 面板从上往下显示 = z 降序（栈顶在最上，PS 同款）。
        // 展开先渲染前 60 行防 DOM 爆炸（55 点的层全画没必要）
        const disp = items.slice().reverse();
        const CAP = 60;
        for (let k = 0; k < disp.length; k++) {
          if (k >= CAP) {
            content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: `… 还有 ${disp.length - CAP} 项（收起再展开刷新）` });
            break;
          }
          const it = disp[k];
          this.renderStackChild(content, it.kind, it.ref, it.z, l.name);
        }
        if (!items.length) {
          content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "空层——「引入」收标点，或地图 Alt 连线挂路线" });
        }
      }
    }

    // 未挂靠路线（16 号的「未挂靠」组）：没有层 / 层名已失效的路线
    const loose = this.plugin.index.routes.filter((r) => !r.layer || !s.layers.some((l) => l.name === r.layer));
    if (loose.length) {
      const open = this.openLayerIds.has("__loose");
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      row.dataset.name = "未挂靠";
      const main = row.createDiv({ cls: "fy-layer-main" });
      const caret = main.createSpan({ cls: "fy-layer-caret", text: open ? "▾" : "▸" });
      caret.title = "展开未挂靠的路线（拖进某层 = 挂靠）";
      caret.onclick = (ev) => {
        ev.stopPropagation();
        if (open) this.openLayerIds.delete("__loose");
        else this.openLayerIds.add("__loose");
        this.renderLayers();
      };
      main.createSpan({ cls: "fy-layer-name", text: "未挂靠" });
      main.createSpan({ cls: "fy-layer-count", text: String(loose.length) });
      if (open) {
        const content = this.layersEl.createDiv({ cls: "fy-layer-content" });
        const items = this.stackItemsOf("", [], this.routesForDraw(loose));
        for (const it of items.slice().reverse()) this.renderStackChild(content, it.kind, it.ref, it.z, "");
      }
    }

    // 未收纳：不属于任何层的点（照常画在图上，颜色兜底）——PS 没有这个概念，
    // 地图上点不能消失，给一行虚拟入口 + 一键建层收编
    if (unowned > 0) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row is-unowned" });
      const main = row.createDiv({ cls: "fy-layer-main" });
      main.createSpan({ cls: "fy-layer-name", text: "未收纳" });
      main.createSpan({ cls: "fy-layer-count", text: String(unowned) });
      const btn = main.createEl("button", { cls: "fy-btn fy-btn-mini", text: "建层收编" });
      btn.title = "新建一个分组，把这批点全部收进去";
      btn.onclick = () => {
        const paths = [...new Set(this.plugin.index.places.filter((p) => !this.placeLayer.has(p.id)).map((p) => p.path))];
        this.addLayerWithMembers(paths);
      };
      row.title = "不属于任何分组的标点（新建/未匹配规则的笔记会落在这里）";
    }

    // 搜索过滤为空时的提示（默认隐藏）
    this.layersNoMatchEl = this.layersEl.createDiv({
      cls: "fy-muted fy-layers-nomatch",
      text: "没有匹配的分组",
    });
    this.layersNoMatchEl.style.display = "none";
    this.applyLayerFilter();
    // 从地图/路线面板选过来的：把这一行滚进视野，别让人自己找
    if (this.focusLayerScroll) {
      this.focusLayerScroll = false;
      // 先滚到选中项（比组头更具体），没有再滚到组头
      const item = this.layersEl.querySelector(".fy-layer-item.is-sel") as HTMLElement | null;
      if (item) item.scrollIntoView({ block: "nearest" });
      else {
        const sel = this.layersEl.querySelector(".fy-layer-row.is-sel") as HTMLElement | null;
        sel?.scrollIntoView({ block: "nearest" });
      }
    }

    // 底部图标条（PS 式）：动作作用于选中层
    this.renderLayersBar();
  }

  /** 栈视图行的日期格式（用户 2026-10-25 定）：年-月写 184/03，区间连 - */
  private fmtSpanSlash(start: number | null, end: number | null): string {
    const EPS = 1e-9;
    const MONTHF = 1 / 12;
    const fy = (y: number) => {
      const neg = y < 0;
      const ay = Math.abs(y);
      const whole = Math.floor(ay + EPS);
      const frac = ay - whole;
      if (frac > EPS && frac < 1 - EPS) {
        const mi = Math.round(frac * 12);
        if (mi >= 1 && mi <= 11 && Math.abs(frac - mi * MONTHF) < 1e-5) {
          return `${neg ? "前" : ""}${whole}/${String(mi + 1).padStart(2, "0")}`;
        }
        return `${neg ? "前" : ""}${ay.toFixed(1)}`;
      }
      return `${neg ? "前" : ""}${whole}`;
    };
    if (start == null) return "";
    if (end == null) return `${fy(start)} 起`;
    let e = end;
    const isWhole = (v: number) => v - Math.floor(v + EPS) < EPS;
    const isMonthB = (v: number) => {
      const f = Math.abs(v) - Math.floor(Math.abs(v) + EPS);
      if (f <= EPS || f >= 1 - EPS) return false;
      const mi = Math.round(f * 12);
      return mi >= 1 && mi <= 11 && Math.abs(f - mi * MONTHF) < 1e-5;
    };
    if (e > start && isMonthB(e) && !isWhole(e)) e -= MONTHF;
    const a = fy(start);
    const b = fy(e);
    return a === b ? a : `${a}~${b}`;
  }

  /** 面板行单击的统一语义（用户 2026-10-25，PS 式）：
   *  点项 = 单独看它 + 选中；点别的项 = 换目标；再点被选项 = 取消选中并退出单独查看。
   *  点空白不清选中——取消只有这三条路 + Esc。
   *  高亮原地更新、**不重建面板 DOM**——重建会吃掉第二次点击的 dblclick（行内改名入口）。 */
  private panelItemClick(pr: HTMLElement, id: string, selectFn: () => void) {
    const again = this.panelSelIds.has(id) && this.panelSelIds.size === 1;
    this.panelSelIds.clear();
    this.panelAnchorId = id;
    if (again) {
      if (this.soloItemId === id) this.soloItemId = null;
      if (this.selectedRoutePath === id) {
        this.selectedRoutePath = null;
        this.updateStatus(true);
      } else this.select(null);
      this.layersEl?.querySelectorAll(".fy-layer-item.is-sel").forEach((n) => n.removeClass("is-sel"));
      this.updateStatus(true);
      return;
    }
    this.panelSelIds.add(id);
    this.soloItemId = id; // 点项 = 单独看它
    selectFn();
    this.layersEl?.querySelectorAll(".fy-layer-item.is-sel, .fy-layer-row.is-sel").forEach((n) => n.removeClass("is-sel"));
    pr.addClass("is-sel");
    // 组头面包屑：内容块的.previousElementSibling 就是组头行
    const head = pr.closest(".fy-layer-content")?.previousElementSibling as HTMLElement | null;
    if (head?.classList.contains("fy-layer-row")) head.addClass("is-sel");
    this.updateStatus(true);
  }

  /** 轻选中：不重建面板 DOM（栈视图单击专用，select() 的共享选中会重建） */
  private selectLite(p: Place) {
    this.selected = p;
    this.selectedRoutePath = null;
    this.segSel = null;
    const l = this.layerOf(p);
    if (l) this.selectedLayerId = l.id;
    this.invalidate();
    this.updateStatus(true);
    this.updateCard(null);
    this.refreshToolBody("preview");
  }

  /** 行内改名输入（双击项/组进入）：Enter 提交、Esc 取消、失焦提交 */
  private renderRowNameInput(container: HTMLElement, current: string, commit: (nv: string) => void) {
    const input = container.createEl("input", { cls: "fy-layer-name-input", attr: { type: "text" } });
    input.value = current;
    let done = false;
    const finish = (apply: boolean) => {
      if (done) return;
      done = true;
      this.editingRowId = null;
      this.editingLayerId = null;
      if (apply) {
        const nv = input.value.trim();
        if (nv && nv !== current) commit(nv);
      }
      this.renderLayers();
    };
    input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("dblclick", (ev) => ev.stopPropagation());
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") finish(true);
      else if (ev.key === "Escape") finish(false);
    });
    // blur 延迟一帧挂 + focus 也延迟：程序化渲染瞬间会抖出一次假 blur（层改名同款）
    setTimeout(() => {
      input.addEventListener("blur", () => finish(true));
      input.focus();
      input.select();
    }, 0);
  }

  /** 「发送至图层…」的层清单（含不挂靠）——路线挂靠与标点移动共用 */
  private sendToLayerMenu(menu: Menu, includeDetach: boolean, onPick: (name: string | null) => void) {
    if (includeDetach) {
      menu.addItem((mi) => mi.setTitle("不挂靠").setIcon("circle-off").onClick(() => onPick(null)));
    }
    for (const l of [...this.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      menu.addItem((mi) => mi.setTitle(l.name).setIcon("folder").onClick(() => onPick(l.name)));
    }
  }

  /** 路线「发送至图层」的落点：写笔记挂靠字段（入撤销栈） */
  private attachRouteMenuPick(route: FangyuRoute, name: string | null) {
    const before = this.settingsSnap();
    void this.writeRouteField(route.path, ["挂靠", "layer"], name, `移动 ${route.name} → ${name || "未挂靠"}`).then(() => {
      const after = this.settingsSnap();
      this.pushOp(`移动 ${route.name} → ${name || "未挂靠"}`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
      this.renderLayers();
    });
  }

  /** 删除标点笔记（系统回收站，可恢复）。多地点条目回笔记里删 */
  private async trashPlace(p: Place) {
    if (p.label && p.title && p.label !== p.title) {
      new Notice("多地点条目请在所属笔记的「地点:」列表里删除");
      return;
    }
    const f = this.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) return;
    if (this.soloItemId === p.id) this.soloItemId = null;
    if (this.selected?.id === p.id) this.select(null);
    this.panelSelIds.delete(p.id);
    await this.app.vault.trash(f, true);
    new Notice(`「${p.label || p.title}」已移入系统回收站`);
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 删除路线笔记（系统回收站，可恢复） */
  private async trashRoute(r: FangyuRoute) {
    const f = this.app.vault.getAbstractFileByPath(r.path);
    if (!(f instanceof TFile)) return;
    if (this.selectedRoutePath === r.path) this.selectedRoutePath = null;
    if (this.soloItemId === r.path) this.soloItemId = null;
    this.panelSelIds.delete(r.path);
    await this.app.vault.trash(f, true);
    new Notice(`「${r.name}」已移入系统回收站`);
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 图层缩略图的图标菜单（右键缩略图）：更改 / 恢复默认 */
  private layerIconMenu(l: DockLayer, ev: MouseEvent) {
    new Menu()
      .addItem((mi) =>
        mi.setTitle("更改图标…").setIcon("image").onClick(() => {
          new IconPickerModal(this.app, {
            current: l.icon,
            choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
            onCreate: () =>
              new Promise<{ id: string; name: string } | null>((resolve) => {
                this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
              }),
            onPick: (id) => {
              const before = this.settingsSnap();
              l.icon = id;
              const after = this.settingsSnap();
              void this.plugin.saveSettings();
              this.pushOp(`改图层图标 · ${l.name}`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
              this.renderLayers();
              this.invalidate();
            },
          }).open();
        })
      )
      .addItem((mi) =>
        mi.setTitle("恢复默认图标").setIcon("rotate-ccw").onClick(() => {
          const before = this.settingsSnap();
          delete l.icon;
          const after = this.settingsSnap();
          void this.plugin.saveSettings();
          this.pushOp(`恢复图层图标 · ${l.name}`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
          this.renderLayers();
          this.invalidate();
        })
      )
      .showAtMouseEvent(ev);
  }

  /** Shift（范围）/Ctrl（加·减选）点击 = 多选；返回 true 表示已处理 */
  private panelMultiMaybe(ev: MouseEvent, id: string): boolean {
    if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey) return false;
    if (this.soloItemId) this.soloItemId = null; // 多选是在比着看，退出单独查看
    const order = this.panelRowOrder();
    if (ev.shiftKey && this.panelAnchorId && this.panelAnchorId !== id) {
      const a = order.indexOf(this.panelAnchorId);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        this.panelSelIds.clear();
        for (let i = lo; i <= hi; i++) this.panelSelIds.add(order[i]);
      }
    } else {
      // Ctrl/Cmd：加选 / 减选；加选时单选通道跟手（状态栏可用）
      if (this.panelSelIds.has(id)) {
        this.panelSelIds.delete(id);
      } else {
        this.panelSelIds.add(id);
        this.panelAnchorId = id;
        const place = this.plugin.index.places.find((pp) => pp.id === id);
        const route = place ? null : this.plugin.index.routes.find((r) => r.path === id);
        if (place) this.select(place);
        else if (route) {
          this.selectedRoutePath = route.path;
          this.updateStatus(true);
        }
      }
    }
    this.renderLayers();
    this.updateStatus(true);
    return true;
  }

  /** 当前面板显示序（自上而下）的行 id——Shift 范围选的尺子 */
  private panelRowOrder(): string[] {
    return Array.from(this.layersEl?.querySelectorAll<HTMLElement>(".fy-layer-item[data-id]") ?? [])
      .map((n) => n.dataset.id ?? "")
      .filter(Boolean);
  }

  /** 某一层的栈条目（与 drawStack 同源：显式 stackOrder 优先，缺省 legacy 秩）。
   *  面板显示与拖拽落点计算共用同一份秩——「所见即所叠」的锚点。 */
  private stackItemsOf(layerName: string, layerPlaces: Place[], drawOrder: FangyuRoute[]) {
    const so = this.plugin.settings.stackOrder ?? {};
    const placeIdx = new Map(this.plugin.index.places.map((pp, i) => [pp.id, i]));
    return mergeStack(
      drawOrder,
      layerPlaces,
      (r, i) => so[r.path] ?? i,
      (pp, i) => so[pp.id] ?? MARKER_BASE + (placeIdx.get(pp.id) ?? i)
    );
  }

  /** 栈视图的一行（16 号）：行眼 + 白底缩略图 + 名 + 元信息 + 拖行改序/改归属。
   *  z 传条目自身的栈值（拖拽落点取邻行中点时要用）。 */
  private renderStackChild(container: HTMLElement, kind: 0 | 1, ref: FangyuRoute | Place, z: number, layerName: string) {
    const s = this.plugin.settings;
    const route = kind === 0 ? (ref as FangyuRoute) : null;
    const place = kind === 1 ? (ref as Place) : null;
    const id = route ? route.path : place!.id;
    const rowHidden = !!s.rowHidden?.[id];
    const pr = container.createDiv({ cls: "fy-layer-item" });
    pr.toggleClass("is-off", rowHidden);
    pr.toggleClass("is-sel", this.panelSelIds.has(id));
    pr.dataset.id = id;
    pr.draggable = true;
    const eye = pr.createEl("button", { cls: "fy-eye fy-icon-btn" });
    setIcon(eye, rowHidden ? "eye-off" : "eye");
    eye.title = rowHidden ? "显示此行" : "隐藏此行（只藏这一个，组显隐不受影响）";
    eye.onclick = (ev) => {
      ev.stopPropagation();
      const label = route ? route.name : place!.label || place!.title;
      const before = this.settingsSnap();
      const h = (s.rowHidden ??= {});
      if (h[id]) delete h[id];
      else h[id] = true;
      const after = this.settingsSnap();
      void this.plugin.saveSettings();
      this.pushOp(`${h[id] ? "隐藏" : "显示"} ${label}`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
      this.renderLayers();
      this.invalidate();
    };
    if (route) {
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 8");
      svg.setAttribute("preserveAspectRatio", "none");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", this.routeColor(route));
      path.setAttribute("stroke-width", "1.6");
      svg.appendChild(path);
      glyph.appendChild(svg);
      if (this.editingRowId === id) {
        this.renderRowNameInput(pr, route.name, (nv) => {
          void this.writeRouteField(route.path, ["名称", "name"], nv, `重命名连线`);
        });
      } else {
        const nameEl = pr.createSpan({ cls: "fy-layer-item-name", text: route.name });
        nameEl.title = "双击改名";
        nameEl.ondblclick = (ev) => {
          ev.stopPropagation();
          this.editingRowId = id;
          this.renderLayers();
        };
      }
      // 三级展开 caret（站点/线段交替，16 号点子）
      const rcaret = pr.createSpan({
        cls: "fy-layer-caret",
        text: this.openRouteIds.has(route.path) ? "▾" : "▸",
      });
      rcaret.title = "展开站点与线段";
      rcaret.onclick = (ev) => {
        ev.stopPropagation();
        if (this.openRouteIds.has(route.path)) this.openRouteIds.delete(route.path);
        else this.openRouteIds.add(route.path);
        this.renderLayers();
      };
      const rmeta = pr.createSpan({ cls: "fy-n", text: route.start != null ? this.fmtSpanSlash(route.start, route.end) : "" });
      // 单击 = 单独查看 + 选中（再点一次取消）；双击 = 改名；Shift/Ctrl = 多选/减选
      pr.onclick = (ev) => {
        if (this.panelMultiMaybe(ev, id)) return;
        this.panelItemClick(pr, id, () => {
          if (this.segSel && this.segSel.path !== route.path) this.segSel = null;
          this.selectedRoutePath = route.path;
          const gl = this.plugin.settings.layers.find((l) => l.name === route.layer);
          if (gl) this.selectedLayerId = gl.id;
          this.updateStatus(true);
        });
      };
      // 双击行空白 = 取景全线；双击**名字** = 改名
      pr.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest(".fy-layer-item-name, .fy-layer-name-input")) return;
        if (route.stops.length) this.fitToPlaces(route.stops as any);
      };
      pr.oncontextmenu = (ev) => {
        ev.preventDefault();
        const menu = new Menu();
        menu.addItem((mi) => mi.setTitle("播放此线（单线行进）").setIcon("play").onClick(() => this.playRoute(route.path)));
        if (this.routePlay?.path === route.path) {
          menu.addItem((mi) => mi.setTitle("停止播放").setIcon("square").onClick(() => this.stopLegacyPlay()));
        }
        menu.addItem((mi) =>
          mi.setTitle("发送至图层…").setIcon("corner-down-right").onClick(() => {
            const m = new Menu();
            this.sendToLayerMenu(m, true, (name) => this.attachRouteMenuPick(route, name));
            m.showAtMouseEvent(ev);
          })
        );
        menu.addItem((mi) => mi.setTitle(rowHidden ? "显示此线" : "隐藏此线").setIcon(rowHidden ? "eye" : "eye-off").onClick(() => eye.onclick!(ev)));
        menu.addSeparator();
        menu.addItem((mi) =>
          mi.setTitle("删除（移入系统回收站）").setIcon("trash-2").onClick(() => void this.trashRoute(route))
        );
        menu.showAtMouseEvent(ev);
      };
      // 三级展开（站点 / 线段交替）——内容挂在路线行后面（同级兄弟，缩进更深）
      if (this.openRouteIds.has(route.path)) {
        const sub = container.createDiv({ cls: "fy-layer-content fy-route-stops" });
        for (let i = 0; i < route.stops.length; i++) {
          const stop = route.stops[i];
          const stRow = sub.createDiv({ cls: "fy-layer-item fy-stop-row2" });
          stRow.dataset.stopIdx = String(i);
          stRow.draggable = true;
          const sthumb = stRow.createSpan({ cls: "fy-thumb" });
          const sd = sthumb.createSpan({ cls: "fy-row-pin" });
          sd.style.background = this.routeColor(route);
          stRow.createSpan({ cls: "fy-layer-item-name", text: stop.name });
          if (stop.date) stRow.createSpan({ cls: "fy-n", text: stop.date });
          stRow.title = "拖动调序；点击定位到站";
          stRow.onclick = () => this.animateTo({ lng: stop.gLng, lat: stop.gLat }, Math.max(this.zoom, 8), 420);
          stRow.ondragstart = (ev) => {
            this.dragStopIdx = i;
            ev.dataTransfer?.setData("text/plain", String(i));
            if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
            stRow.addClass("is-dragging");
          };
          stRow.ondragend = () => stRow.removeClass("is-dragging");
          stRow.ondragover = (ev) => {
            if (this.dragStopIdx == null || this.dragStopIdx === i) return;
            ev.preventDefault();
            const r = stRow.getBoundingClientRect();
            this.clearDropMarks();
            stRow.addClass(ev.clientY - r.top > r.height / 2 ? "is-drop-after" : "is-drop-before");
          };
          stRow.ondrop = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const from = this.dragStopIdx;
            this.clearDropMarks();
            if (from == null || from === i) return;
            const r = stRow.getBoundingClientRect();
            const after = ev.clientY - r.top > r.height / 2;
            let to = i + (after ? 1 : 0);
            if (from < to) to -= 1;
            this.dragStopIdx = null;
            this.moveStop(route.path, from, to);
          };
          // 段行（站 i → 站 i+1）：点选进状态栏改该段样式
          if (i + 1 < route.stops.length) {
            const segSt = route.segStyles?.[i] ?? {};
            const segSelNow = this.segSel?.path === route.path && this.segSel.idx === i;
            const segRow = sub.createDiv({ cls: "fy-layer-item fy-seg-row2" });
            segRow.toggleClass("is-sel", segSelNow);
            const g2 = segRow.createSpan({ cls: "fy-thumb" });
            const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            svg2.setAttribute("viewBox", "0 0 16 8");
            svg2.setAttribute("preserveAspectRatio", "none");
            const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
            p2.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
            p2.setAttribute("fill", "none");
            p2.setAttribute("stroke", segSt.color ?? this.routeColor(route));
            p2.setAttribute("stroke-width", "1.6");
            if (segSt.dash && segSt.dash !== "solid") p2.setAttribute("stroke-dasharray", "4 3");
            svg2.appendChild(p2);
            g2.appendChild(svg2);
            segRow.createSpan({ cls: "fy-layer-item-name", text: `${stop.name} → ${route.stops[i + 1].name}` });
            const ov: string[] = [];
            if (segSt.dash) ov.push(segSt.dash === "solid" ? "实线" : segSt.dash === "dotted" ? "点线" : "虚线");
            if (segSt.width != null) ov.push(`宽${segSt.width}`);
            if (segSt.color) ov.push("改色");
            segRow.createSpan({ cls: "fy-n", text: ov.length ? ov.join(" · ") : "跟随整条" });
            segRow.title = "点击选中这一段，状态栏改它的样式";
            segRow.onclick = (ev) => {
              if (this.panelMultiMaybe(ev, `seg:${route.path}:${i}`)) return;
              this.selectedRoutePath = route.path;
              this.segSel = { path: route.path, idx: i };
              this.updateStatus(true);
              this.renderLayers();
            };
          }
        }
        if (route.stops.length < 2) {
          sub.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "站点不足两站——到属性面板里加站" });
        }
      }
    } else {
      const pp = place!;
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      const dot = glyph.createSpan({ cls: "fy-row-pin" });
      dot.style.background = pp.style?.color ?? this.colorOfPlace(pp);
      if (this.editingRowId === id) {
        this.renderRowNameInput(pr, pp.label || pp.title, (nv) => {
          const file = this.app.vault.getAbstractFileByPath(pp.path);
          if (!(file instanceof TFile)) return;
          const clean = nv.replace(/[\\/#^|\[\]]/g, "").trim();
          if (!clean || clean === pp.title) return;
          const dir = file.parent?.path ?? "";
          const target = dir ? `${dir}/${clean}.md` : `${clean}.md`;
          if (this.app.vault.getAbstractFileByPath(target)) {
            new Notice("同名笔记已存在");
            return;
          }
          void this.app.fileManager.renameFile(file, target).then(() => this.plugin.rebuildIndex());
        });
      } else {
        const nameEl = pr.createSpan({ cls: "fy-layer-item-name", text: pp.label || pp.title });
        nameEl.title = pp.label && pp.title && pp.label !== pp.title
          ? "多地点条目：改名请到所属笔记的「地点:」列表"
          : "双击改名";
        nameEl.ondblclick = (ev) => {
          ev.stopPropagation();
          if (pp.label && pp.title && pp.label !== pp.title) {
            new Notice("多地点条目的名字在所属笔记的「地点:」列表里，请到笔记里改");
            return;
          }
          this.editingRowId = id;
          this.selectLite(pp);
          this.renderLayers();
        };
      }
      if (pp.start != null) {
        const spanTxt = this.fmtSpanSlash(pp.start, pp.end);
        const span = pr.createSpan({ cls: "fy-n", text: spanTxt });
        span.title = `存在区间：${spanTxt}（笔记的「存在:」字段）`;
      }
      // 单击 = 单独查看 + 选中（再点一次取消）；双击 = 改名；Shift/Ctrl = 多选/减选
      // 原地高亮不重建 DOM——重建会吃掉第二次点击的 dblclick
      pr.onclick = (ev) => {
        if (this.panelMultiMaybe(ev, id)) return;
        this.panelItemClick(pr, id, () => this.selectLite(pp));
      };
      pr.oncontextmenu = (ev) => {
        ev.preventDefault();
        const menu = new Menu();
        menu.addItem((mi) =>
          mi.setTitle("发送至图层…").setIcon("corner-down-right").onClick(() => {
            const m = new Menu();
            this.sendToLayerMenu(m, false, (name) => {
              if (!name) return;
              const before = this.settingsSnap();
              this.movePlaceToLayer(pp, name);
              const after = this.settingsSnap();
              this.pushOp(`移动 ${pp.label || pp.title} → ${name}`, () => this.restoreSettingsSnap(before), () => this.restoreSettingsSnap(after));
              this.renderLayers();
            });
            m.showAtMouseEvent(ev);
          })
        );
        menu.addItem((mi) => {
          mi.setTitle(rowHidden ? "显示" : "隐藏").setIcon(rowHidden ? "eye" : "eye-off");
          mi.onClick(() => eye.onclick!(ev));
        });
        menu.addSeparator();
        menu.addItem((mi) =>
          mi.setTitle("删除（移入系统回收站）").setIcon("trash-2").onClick(() => void this.trashPlace(pp))
        );
        menu.showAtMouseEvent(ev);
      };
      // 双击行空白 = 定位到点；双击**名字** = 改名（名字自己的 ondblclick）
      pr.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest(".fy-layer-item-name, .fy-layer-name-input")) return;
        this.selectLite(pp);
        this.animateTo({ lng: pp.gLng, lat: pp.gLat }, Math.max(this.zoom, 8), 420);
      };
    }
    // 拖行（批③b）：落下取邻行 z 中点写 stackOrder；跨组落点顺带改归属。
    // 拖的是多选集里的一项 = 整个多选一起拖（PS 同款）
    pr.ondragstart = (ev) => {
      const ids = this.panelSelIds.has(id) && this.panelSelIds.size > 1 ? [...this.panelSelIds] : [id];
      this.dragRow = { kind, id, layerName, label: route ? route.name : place!.label || place!.title, ids };
      ev.dataTransfer?.setData("text/plain", id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
      pr.addClass("is-dragging");
    };
    pr.ondragend = () => {
      pr.removeClass("is-dragging");
      this.dragRow = null;
      this.clearDropMarks();
    };
    pr.ondragover = (ev) => {
      if (!this.dragRow || this.dragRow.id === id) return;
      ev.preventDefault();
      const r = pr.getBoundingClientRect();
      const after = ev.clientY - r.top > r.height / 2;
      this.clearDropMarks();
      pr.addClass(after ? "is-drop-after" : "is-drop-before");
    };
    pr.ondrop = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const drag = this.dragRow;
      this.clearDropMarks();
      if (!drag || drag.id === id) return;
      const r = pr.getBoundingClientRect();
      this.dropRowOn(drag, z, layerName, ev.clientY - r.top > r.height / 2, id);
    };
  }

  /** 行落点：与目标行的显示邻域取 z 中点写 stackOrder；跨组顺带改归属。
   *  面板显示序 = z 降序，落下位置换算回画序的邻域再取中点。 */
  private dropRowOn(
    drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] },
    targetZ: number,
    targetLayerName: string,
    after: boolean,
    targetId: string
  ) {
    if (!targetLayerName && drag.kind === 1) return; // 未挂靠组只收路线
    const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === targetLayerName);
    const disp = this.stackItemsOf(targetLayerName, layerPlaces, this.routesForDraw(this.routesInGroup(targetLayerName))).slice().reverse();
    const ti = disp.findIndex((it) => (it.kind === 0 ? (it.ref as FangyuRoute).path : (it.ref as Place).id) === targetId);
    if (ti < 0) return;
    let z: number;
    if (!after) {
      const above = disp[ti - 1];
      z = above ? (above.z + disp[ti].z) / 2 : disp[0].z + 1;
    } else {
      const below = disp[ti + 1];
      z = below ? (disp[ti].z + below.z) / 2 : disp[disp.length - 1].z - 1;
    }
    this.moveRowsToGroup(drag, targetLayerName);
    const snapBefore = this.settingsSnap();
    const so = (this.plugin.settings.stackOrder ??= {});
    for (const mid of drag.ids) so[mid] = z;
    const snapAfter = this.settingsSnap();
    void this.plugin.saveSettings();
    this.pushOp(`拖动 ${drag.ids.length > 1 ? `${drag.ids.length} 项` : drag.ids.length === 1 ? drag.label : "选区"}`, () => this.restoreSettingsSnap(snapBefore), () => this.restoreSettingsSnap(snapAfter));
    this.renderLayers();
    this.invalidate();
  }

  /** 行落进组头：进该组栈顶（z = 组内最高 + 1；空组 = 标点基线） */
  private dropRowIntoGroup(drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] }, layerName: string) {
    if (!layerName && drag.kind === 1) return;
    const snapBefore = this.settingsSnap();
    this.moveRowsToGroup(drag, layerName);
    const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === layerName);
    const items = this.stackItemsOf(layerName, layerPlaces, this.routesForDraw(this.routesInGroup(layerName)));
    const top = items.length ? Math.max(...items.map((it) => it.z)) : MARKER_BASE - 1;
    const so = (this.plugin.settings.stackOrder ??= {});
    for (const mid of drag.ids) so[mid] = top + 1;
    const snapAfter = this.settingsSnap();
    void this.plugin.saveSettings();
    this.pushOp(`移动 ${drag.ids.length > 1 ? `${drag.ids.length} 项` : drag.ids.length === 1 ? drag.label : "选区"} → ${layerName || "未挂靠"}`, () => this.restoreSettingsSnap(snapBefore), () => this.restoreSettingsSnap(snapAfter));
    this.renderLayers();
    this.invalidate();
  }

  /** 跨组拖的归属半边：路线写笔记「挂靠」，标点走成员表手术（选集内逐个） */
  private moveRowsToGroup(drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] }, layerName: string) {
    for (const mid of drag.ids) {
      if (mid === drag.id && drag.ids.length > 1) continue; // 目标行自己最后统一处理
      const place = this.plugin.index.places.find((pp) => pp.id === mid);
      if (place) this.movePlaceToLayer(place, layerName);
      else void this.writeRouteField(mid, ["挂靠", "layer"], layerName || null);
    }
  }

  /** 标点跨层拖动：目标层 members 收进、源层 members 移除（PS 式收纳）。
   *  若源层靠筛选规则命中该点，规则会继续把它算回去——如实提示。 */
  private movePlaceToLayer(p: Place, targetLayerName: string) {
    const s = this.plugin.settings;
    const dst = s.layers.find((l) => l.name === targetLayerName);
    if (!dst) return;
    const src = this.layerOf(p);
    if (src?.id === dst.id) return;
    let filterBound = false;
    if (src) {
      if (src.members?.length) src.members = src.members.filter((x) => x !== p.path);
      if (layerMatches(src.filter, p, src.members)) filterBound = true;
    }
    dst.members = [...new Set([...(dst.members ?? []), p.path])];
    this.afterLayerMembershipChange();
    if (filterBound) new Notice(`「${p.label || p.title}」仍被「${src!.name}」的筛选规则命中——彻底移出请调整该层规则`);
    else new Notice(`「${p.label || p.title}」已移入「${dst.name}」`);
  }

  /** 搜索过滤：只切行的 display，不重建 DOM（输入框不会失焦）。
   *  「未收纳」是虚拟行，搜索时一并收起。 */
  private applyLayerFilter() {
    const q = this.layerFilter.trim().toLowerCase();
    let shown = 0;
    this.layersEl?.querySelectorAll<HTMLElement>(".fy-layer-row").forEach((row) => {
      if (row.classList.contains("is-unowned")) {
        row.style.display = q ? "none" : "";
        return;
      }
      const hit = !q || (row.dataset.name || "").includes(q);
      row.style.display = hit ? "" : "none";
      if (hit) shown++;
    });
    if (this.layersNoMatchEl) this.layersNoMatchEl.style.display = q && shown === 0 ? "" : "none";
  }

  private clearDropMarks() {
    this.layersEl?.querySelectorAll(".is-drop-before, .is-drop-after").forEach((n) => {
      n.classList.remove("is-drop-before", "is-drop-after");
    });
  }

  /** 拖动排序：把 dragId 插到 targetId 的上/下，然后把整串 order 重写成 10 的步长。
   *  重写而不是插小数，是为了不让 order 越用越碎（旧档里已经有一堆 maxOrder+1）。 */
  private moveLayer(dragId: string, targetId: string, after: boolean) {
    const sorted = [...this.plugin.settings.layers].sort((a, b) => b.order - a.order);
    const from = sorted.findIndex((x) => x.id === dragId);
    if (from < 0) return;
    const [moved] = sorted.splice(from, 1);
    let to = sorted.findIndex((x) => x.id === targetId);
    if (to < 0) return;
    if (after) to += 1;
    sorted.splice(to, 0, moved);
    // 栈顶 order 最大：从上往下递减
    sorted.forEach((l, i) => {
      l.order = (sorted.length - i) * 10;
    });
    // 层序变了 → 点的归属可能换层（B1 上层优先）
    this.afterLayerMembershipChange();
  }

  /** 图层行缩略图（PS 式）：小方块里画这一层真实的形状+颜色+大小。
   *  比纯色点多给出「形状」「大小」两个信息，扫列表时能直接认出层。 */
  private layerThumb(l: DockLayer): HTMLElement {
    const box = document.createElement("div");
    box.className = "fy-layer-thumb fy-layer-thumb-ico";
    // 图层有自己的图标（默认文件夹，右键可换）——不再与成员项共用形状缩略图
    setIcon(box, l.icon || "folder");
    box.title = "图层图标（右键更改）";
    box.oncontextmenu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.layerIconMenu(l, ev);
    };
    return box;
  }

  /** 图层顶部属性条：PS 图层面板顶部的「混合模式 + 不透明度」。
   *  混合模式那一格换成**演出角色**（语义最接近：这层怎么和下面的层合成），
   *  右边是不透明度，作用于选中层；没选中时整条禁用（PS 同）。 */
  private renderLayersTop() {
    const el = this.layersTopEl;
    if (!el) return;
    const s = this.plugin.settings;
    const sel = this.selectedLayerId ? s.layers.find((x) => x.id === this.selectedLayerId) ?? null : null;

    // ① 搜索行（PS 的「类型」筛选那一行）：按名字过滤列表。
    //    不重建 DOM——只切行的 display，输入框才不会每敲一个字就失焦
    const search = el.createDiv({ cls: "fy-layers-search" });
    const sIco = search.createSpan({ cls: "fy-layers-search-ico" });
    setIcon(sIco, "search");
    const input = search.createEl("input", {
      cls: "fy-layers-filter",
      attr: { type: "text", placeholder: "搜索分组", spellcheck: "false" },
    });
    input.value = this.layerFilter;
    input.oninput = () => {
      this.layerFilter = input.value;
      this.applyLayerFilter();
    };
    input.onkeydown = (ev) => {
      ev.stopPropagation();
      if (ev.key === "Escape") {
        this.layerFilter = "";
        input.value = "";
        this.applyLayerFilter();
        input.blur();
      }
    };

    // ② 不透明度那一行（PS 的混合模式槽不再放枚举——动效挪去「属性」面板按参数调）
    const blend = el.createDiv({ cls: "fy-layers-blend" });
    blend.createSpan({ cls: "fy-layers-lbl", text: "不透明" });

    const slider = blend.createEl("input", { type: "range", cls: "fy-layers-op", attr: { min: "0", max: "100" } });
    slider.value = String(Math.round((sel?.alpha ?? 1) * 100));
    slider.disabled = !sel;
    const val = blend.createSpan({ cls: "fy-layers-opval", text: `${Math.round((sel?.alpha ?? 1) * 100)}%` });
    slider.title = sel ? "不透明度（双击恢复 100%）" : "先选中一个分组";
    slider.oninput = () => {
      if (!sel) return;
      sel.alpha = Number(slider.value) / 100;
      val.setText(`${slider.value}%`);
      this.invalidate();
    };
    slider.onchange = () => {
      if (sel) void this.plugin.saveSettings();
    };
    slider.ondblclick = () => {
      if (!sel) return;
      sel.alpha = 1;
      slider.value = "100";
      val.setText("100%");
      void this.plugin.saveSettings();
      this.invalidate();
    };
  }

  /** 图层底部图标条：PS 的 fx / 新建 / 删除 那一排（无文字，靠 tooltip）。
   *  方舆多两个领域动作：引入标点、在此层创建标点。
   *  图标条上方先渲染复合 chips 行（方案 B·P4）——「一键回某个视角」的预设位。 */
  private renderLayersBar() {
    const bar = this.layersBarEl;
    if (!bar) return;
    bar.empty();
    this.renderCompChips(bar);
    const sel = this.selectedLayerId ? this.plugin.settings.layers.find((x) => x.id === this.selectedLayerId) ?? null : null;
    const mk = (icon: string, title: string, fn: () => void, needSel = false) => {
      const b = bar.createEl("button", { cls: "fy-layer-bar-btn", attr: { "aria-label": title } });
      setIcon(b, icon);
      if (needSel && !sel) {
        b.addClass("is-disabled");
        b.title = `${title}（先选中一个分组）`;
      } else {
        b.title = title;
        b.onclick = () => fn();
      }
      return b;
    };
    mk("plus", "新建图层", () => this.addLayer());
    mk("route", "连线模式：在地图上点两个标记建线（Esc 退出）；弹窗建线见原「路线」面板", () => this.enterConnectMode());
    mk("map-pin", "引入标点：把库里已有的标点笔记收进这层", () => this.importPlacesToLayer(this.selectedLayerId!), true);
    mk("file-plus", "在此层新建标点：点地图定位 → 起名，写一篇普通地点笔记", () => this.createPlaceInLayer(this.selectedLayerId!), true);
    bar.createSpan({ cls: "fy-layer-bar-sp" });
    mk("trash-2", "删除图层（只删层，笔记不动）", () => this.deleteLayer(this.selectedLayerId!), true);
  }

  /** 删层：只动 settings.layers，笔记与坐标一律不动 */
  private deleteLayer(id: string) {
    const s = this.plugin.settings;
    const l = s.layers.find((x) => x.id === id);
    if (!l) return;
    const idx = s.layers.indexOf(l);
    if (idx >= 0) s.layers.splice(idx, 1);
    if (this.selectedLayerId === id) this.selectedLayerId = null;
    this.afterLayerMembershipChange();
    new Notice(`已删除分组「${l.name}」（标点笔记不受影响）`);
  }

  /** 打开某个工具面板（不存在就补一个槽位）——双击图层行 = 打开「属性」 */
  private revealTool(id: string) {
    const s = this.plugin.settings.toolDock;
    let slot = s.slots.find((sl) => sl.tools.includes(id));
    if (!slot) {
      slot = { tools: [id] };
      const i = s.slots.findIndex((sl) => sl.tools.includes("layers"));
      if (i >= 0) s.slots.splice(i + 1, 0, slot);
      else s.slots.push(slot);
    }
    slot.open = true;
    slot.active = id;
    // 收起态同屏只允许一个栏内浮窗（与 buildToolDockInner 的不变式一致）：
    // 双击图层行开属性面板时，把别的栏内浮窗关掉，别拼成两块
    if (s.mode !== "expanded") {
      for (const sl of s.slots) if (!sl.floating && sl !== slot) sl.open = false;
    }
    void this.plugin.saveSettings();
    this.renderDock();
  }

  /** 新建地点弹窗的图标候选：内置在前、自定义在后；并给一个「新建图标」回调 */
  private iconOptsForModal() {
    return {
      iconChoices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      onCreateIcon: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
    };
  }

  /** 新建图标（图标库 / 新建地点里的「＋」都走这里）→ 回到新图标的 id */
  private openNewIcon(initialName: string, done: (id: string) => void, onCancel?: () => void) {
    new NewIconModal(this.app, {
      initialName,
      onCancel,
      onSubmit: (d) => {
        const st = this.plugin.settings;
        const id = uid("CI");
        st.customIcons = [...(st.customIcons ?? []), { id, name: d.name, d: d.d, vb: d.vb }];
        setCustomIcons(st.customIcons);
        void this.plugin.saveSettings();
        this.refreshToolBody("icons");
        this.invalidate();
        done(id);
      },
    }).open();
  }

  /** 「图标库」面板：内置 + 自定义，末尾一个「＋」新建；右键自定义图标可删 */
  private renderIconLib(container: HTMLElement) {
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
          const st = this.plugin.settings;
          st.customIcons = (st.customIcons ?? []).filter((c) => c.id !== key);
          setCustomIcons(st.customIcons);
          void this.plugin.saveSettings();
          this.invalidate();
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
  private renderRouteProps(container: HTMLElement, r: FangyuRoute) {
    const head = container.createDiv({ cls: "fy-props-head" });
    const sw = head.createDiv({ cls: "fy-route-swatch" });
    sw.style.background = this.routeColor(r);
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
    for (const l of [...this.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      lsel.createEl("option", { text: l.name, value: l.name });
    }
    if (r.layer && !this.plugin.settings.layers.some((l) => l.name === r.layer)) {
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
        this.dragStopIdx = i;
        ev.dataTransfer?.setData("text/plain", String(i));
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
        el.addClass("is-dragging");
      };
      el.ondragend = () => {
        el.removeClass("is-dragging");
        this.clearStopDropMarks();
      };
      el.ondragover = (ev) => {
        if (this.dragStopIdx == null || this.dragStopIdx === i) return;
        ev.preventDefault();
        const rect = el.getBoundingClientRect();
        const after = ev.clientY - rect.top > rect.height / 2;
        this.clearStopDropMarks();
        el.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      el.ondrop = (ev) => {
        ev.preventDefault();
        const from = this.dragStopIdx;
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

  private dragStopIdx: number | null = null;

  private clearStopDropMarks() {
    this.mapWrap
      .querySelectorAll(".fy-stop-row.is-drop-before, .fy-stop-row.is-drop-after")
      .forEach((n) => n.classList.remove("is-drop-before", "is-drop-after"));
  }

  /** 改路线笔记（行级/块级），改完重建索引并刷新三处 */
  private async patchRouteNote(path: string, fn: (raw: string) => string, label?: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = fn(raw);
    if (next === raw) return;
    await this.app.vault.modify(f, next);
    if (label) this.pushOp(label, () => this.writeRaw(path, raw), () => this.writeRaw(path, next));
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.invalidate();
  }

  private writeRouteField(path: string, keys: string[], value: string | null, label?: string) {
    return this.patchRouteNote(path, (raw) => setFieldLine(raw, keys, value), label ?? `路线 · ${keys[0]}`);
  }

  private moveStop(path: string, from: number, to: number) {
    void this.patchRouteNote(path, (raw) =>
      moveListBlockItem(raw, ["停靠", "途经", "stops", "路线点", "站点"], from, to), "调整站序"
    );
  }

  /** 「属性」面板：选中层的样式工作台（形状/颜色/大小/字号/描边/不透明度）。
   *  单独成面板而不是塞进图层行，是为了让层列表永远保持单行干净（方案 A）。 */
  private renderPropsBody(container: HTMLElement) {
    container.empty();
    // 选中路线时切「路线模式」：外观 + 归属 + 站序（坐标归地图、时间归轨道）
    const r = this.selectedRoutePath
      ? this.plugin.index.routes.find((x) => x.path === this.selectedRoutePath) ?? null
      : null;
    if (r) {
      this.renderRouteProps(container, r);
      return;
    }
    const s = this.plugin.settings;
    const l = this.selectedLayerId ? s.layers.find((x) => x.id === this.selectedLayerId) ?? null : null;
    if (!l) {
      container.createDiv({
        cls: "fy-muted",
        text: "在「分组」里选中一层，这里改它的样式：形状 / 颜色 / 大小 / 字号 / 描边 / 不透明度",
      });
      return;
    }
    const head = container.createDiv({ cls: "fy-props-head" });
    head.appendChild(this.layerThumb(l));
    head.createSpan({ cls: "fy-props-title", text: l.name });

    // 改完统一收口：落盘 + 列表缩略图跟着变 + 画布重绘
    const commit = () => {
      void this.plugin.saveSettings();
      this.renderLayers();
      this.invalidate();
      this.refreshToolBody("props");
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
      this.invalidate();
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
      this.invalidate();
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
      this.invalidate();
    };
    op.onchange = () => commit();
  }

  /** 通用小输入弹窗（新建/重命名图层、命名收编等） */
  private openTinyPrompt(title: string, label: string, initial: string, cb: (v: string) => void) {
    const m = new Modal(this.app);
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
  private enterMapPick(hint: string, cb: (lng: number, lat: number) => void) {
    this.exitMapPick();
    this.mapPick = { hint, cb };
    const bar = this.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    bar.createSpan({ text: `${hint} · 点击地图 · Esc 取消` });
    const cancel = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.exitMapPick();
    this.mapPickBarEl = bar;
    this.canvas.addClass("is-picking");
  }

  private exitMapPick() {
    this.mapPick = null;
    this.mapPickBarEl?.remove();
    this.mapPickBarEl = null;
    this.canvas.removeClass("is-picking");
  }

  /** 新建路线弹窗（Alt 连线 / 面板新建共用）。pickOnMap 模式下完成点选会带着站回来 */
  private openNewRoute(initialStops?: SketchStop[]) {
    this.sketchStops = initialStops ?? [];
    const layerNames = this.plugin.settings.layers.map((l) => l.name);
    const reopen = () => this.openNewRoute();
    new NewRouteModal(this.app, {
      initialStops: this.sketchStops,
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
  private stopsPick = false;

  /** ⌇ 连线模式（16 号底栏工具）：下一次点击两个标记即建线，等价于 Alt 拖线 */
  private enterConnectMode() {
    this.connectMode = !this.connectMode;
    if (this.connectMode) new Notice("连线模式：在地图上点第一个标记（Esc 退出）");
    this.updateStatus(true);
  }

  private enterStopsPick() {
    this.exitMapPick();
    this.stopsPick = true;
    this.sketchStops = this.sketchStops ?? [];
    const bar = this.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    const update = () => bar.querySelector(".fy-pickbar-n")?.setText(String(this.sketchStops?.length ?? 0));
    bar.createSpan({ text: "点选停靠站 · 已选 " });
    bar.createSpan({ cls: "fy-pickbar-n", text: "0" });
    bar.createSpan({ text: " 站 · Esc 结束" });
    const done = bar.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "完成" });
    done.onclick = () => {
      this.exitStopsPick();
      this.openNewRoute(this.sketchStops ?? []);
    };
    this.mapPickBarEl = bar;
    this.canvas.addClass("is-picking");
    update();
    void update;
  }

  private exitStopsPick() {
    this.stopsPick = false;
    this.mapPickBarEl?.remove();
    this.mapPickBarEl = null;
    this.canvas.removeClass("is-picking");
  }

  /** 生成路线笔记（停靠用 [[引用]] / 内联坐标），写盘后重建索引并打开它 */
  private async createRouteNote(d: { name: string; style: string; layer: string; span: string; stops: SketchStop[] }) {
    const folder = (this.plugin.settings.newNoteFolder || "地图场景").replace(/\/$/, "");
    if (folder && !(await this.app.vault.adapter.exists(folder))) {
      await this.app.vault.adapter.mkdir(folder);
    }
    const safe = d.name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 60) || "未命名路线";
    let path = folder ? `${folder}/${safe}.md` : `${safe}.md`;
    let i = 2;
    while (await this.app.vault.adapter.exists(path)) {
      path = folder ? `${folder}/${safe} ${i++}.md` : `${safe} ${i++}.md`;
    }
    await this.app.vault.create(path, routeNoteYaml(d));
    await new Promise((r) => window.setTimeout(r, 260));
    await this.plugin.rebuildIndex();
    this.refreshToolBody("routes");
    this.invalidate();
    new Notice(`已创建路线「${d.name}」（${d.stops.length} 站）`);
  }

  /** PS 式新建（空）图层：直接建出来，名字行内全选待改（默认「新建图层 N」） */
  private addLayer(cb?: (l: DockLayer) => void) {
    const s = this.plugin.settings;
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
    this.selectedLayerId = l.id;
    this.editingLayerId = l.id;
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
    cb?.(l);
  }

  /** 「建层收编」：新建层并直接装成员（名字同样行内可改） */
  private addLayerWithMembers(paths: string[]) {
    const s = this.plugin.settings;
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
    this.selectedLayerId = l.id;
    this.editingLayerId = l.id;
    void this.plugin.saveSettings();
    this.afterLayerMembershipChange();
  }

  private renameLayerInline(id: string) {
    this.editingLayerId = id;
    this.renderLayers();
  }

  // ---------- 右键标点：换层 / 建层 ----------

  /** 右键落在标点上时给的菜单：给它换层，或建一个包含它的新层。
   *  「添加到…」的候选列表是自绘浮层——Obsidian 的 Menu 没有子菜单 API，
   *  所以复用 .menu 的原生外观，hover 时贴在菜单右侧展开。 */
  private showPlaceMenu(p: Place, ev: MouseEvent) {
    const cur = this.layerOf(p);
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
            this.setYear(y);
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
          .onClick(() => void this.trashPlace(p))
      );
    }

    menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    this.wireLayerFlyout(p, menu);
  }

  /** 在右侧新标签打开这颗标点的笔记 */
  private openPlaceNote(p: Place) {
    const f = this.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) {
      new Notice("找不到这篇笔记（可能已被移动或删除）");
      return;
    }
    void this.app.workspace.getLeaf("tab").openFile(f);
  }

  /** 从成员表里摘掉。规则命中的点摘了还会回来，如实提示。 */
  private removeFromLayer(p: Place, l: DockLayer) {
    if (!l.members?.length) return;
    l.members = l.members.filter((x) => x !== p.path);
    this.afterLayerMembershipChange();
    const still = this.layerOf(p);
    if (still?.id === l.id) {
      new Notice(`已从「${l.name}」的成员表移出，但它符合这层的规则，仍然归这里`);
    } else {
      new Notice(`已从「${l.name}」移出`);
    }
  }

  /** 给单个标点选图标 → 行级改写 `图标:`（「无」= 删掉这行，回落到分组推导） */
  private pickIconFor(p: Place) {
    new IconPickerModal(this.app, {
      current: p.icon ?? "",
      choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      onCreate: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
      onPick: (id) => void this.setPlaceIcon(p, id),
    }).open();
  }

  private async setPlaceIcon(p: Place, iconId: string) {
    const f = this.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = setFieldLine(raw, ["图标", "icon"], iconId ? iconId : null);
    if (next !== raw) await this.app.vault.modify(f, next);
    await this.plugin.rebuildIndex();
    this.refresh();
    this.invalidate();
    new Notice(iconId ? `图标已设为「${iconLabel(iconId)}」` : "已改回按分组推导图标");
  }

  /** 摘进正文用的一行：名称 · 年代 · 所属地 · 坐标 · 链接 */
  private copyPlaceLine(p: Place) {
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
  private wireLayerFlyout(p: Place, menu: Menu) {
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
  private buildLayerFlyout(p: Place, onDone: () => void): HTMLElement {
    const s = this.plugin.settings;
    const cur = this.layerOf(p);
    const el = document.createElement("div");
    el.className = "menu fy-layer-flyout";
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    for (const l of layers) {
      const item = el.createDiv({ cls: "menu-item" });
      const dot = item.createDiv({ cls: "fy-fly-dot" });
      dot.style.background = l.style.color || this.colorOf(l.filter.type || l.name);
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
  private assignPlaceToLayer(p: Place, layerId: string) {
    const s = this.plugin.settings;
    const target = s.layers.find((x) => x.id === layerId);
    if (!target) return;
    for (const l of s.layers) {
      if (l.id !== layerId && l.members?.length) l.members = l.members.filter((x) => x !== p.path);
    }
    const mem = new Set(target.members || []);
    mem.add(p.path);
    target.members = [...mem];
    this.afterLayerMembershipChange();
    const now = this.layerOf(p);
    if (now && now.id !== layerId) {
      new Notice(`已记入「${target.name}」，但上层「${now.name}」的规则优先，画面上仍归它`);
    } else {
      new Notice(`已加入分组「${target.name}」`);
    }
  }

  /** 引入已有标点：勾选列表 → members */
  private importPlacesToLayer(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new PickPlacesModal(this.app, {
      layerName: l.name,
      places: this.plugin.index.places,
      already: new Set(l.members ?? []),
      onConfirm: (paths) => {
        l.members = paths;
        void this.plugin.saveSettings();
        this.afterLayerMembershipChange();
        new Notice(`「${l.name}」已收纳 ${paths.length} 篇`);
      },
    }).open();
  }

  /** 在选中层创建标点：先点地图选位置（顶部提示条），再弹新建表单（预填层名），
   *  落盘后把笔记收进 members——新层无规则也立刻能看到这个点。 */
  private createPlaceInLayer(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new Notice("点地图选一个位置（Esc 取消）");
    this.enterMapPick("点选新标点位置", (lng, lat) => {
      const layers = [...new Set([l.name, ...this.plugin.index.stats.layers.map((x) => x.name)])];
      new NewPlaceModal(this.app, {
        lat,
        lng,
        layers,
        defaultLayer: l.name,
        hierarchyLevels: this.hierarchyLevels(),
        ...this.iconOptsForModal(),
        onSubmit: (d) =>
          void this.createPlace(lat, lng, d).then((path) => {
            // 弹窗里现场新建的层，落盘后再把这篇收进成员表
            const ll = this.ensureLayerNamed(d.layer);
            if (!ll) return;
            ll.members = [...new Set([...(ll.members ?? []), path])];
            this.afterLayerMembershipChange();
          }),
      }).open();
    });
  }

  /** 成员/层集合变化后的统一收尾 */
  private afterLayerMembershipChange() {
    this.refreshLayerIndex();
    this.resolveLayers();
    void this.plugin.saveSettings();
    this.renderLayers();
    // 层的增删会换掉「属性」面板的对象（删掉选中层时它要退回空态）
    this.refreshToolBody("props");
    this.invalidate();
  }

  // ---------- 图层栈（方案 B）：迁移 / 归属解析 / 查询 ----------

  /** 解析点→层。2026-10-24 起不再「每个笔记类型自动补层」——图层面板像 PS
   *  一样由用户自建（空面板起步，见 renderLayers 的底部工具条）；旧档已有的
   *  自动层原样保留（向后兼容），但新类型不再自己长出来。 */
  private syncLayers() {
    const s = this.plugin.settings;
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
    this.refreshLayerIndex();
    this.resolveLayers();
  }

  // ---------- 图层复合（方案 B·P4，Ⅲ 2026-10-25） ----------

  /** 抓当前状态为复合内容（不含 id/name）：可见层 + 聚焦 + 年份 + 取景 */
  private captureComp(): LayerComp {
    const s = this.plugin.settings;
    return {
      id: "",
      name: "",
      visible: s.layers.filter((l) => !l.hidden).map((l) => l.id),
      focus: { ...s.focus },
      year: this.year,
      view: { center: { ...this.center }, zoom: this.zoom },
    };
  }

  /** 应用复合的**状态部分**（不碰 UI/通知/年份）——applyComp 与 exportPlate 共用。
   *  animate=true 给交互版（view 飞过去）；导出版传 false（view 直接落位，
   *  导出不能动画——失活路径是同步重绘）。年份由调用方管（导出有独立 year 机制）。 */
  private applyCompState(c: LayerComp, animate = false) {
    const s = this.plugin.settings;
    for (const l of s.layers) l.hidden = !c.visible.includes(l.id);
    s.focus = c.focus ? { ...c.focus } : { country: "", admin1: "" };
    if (c.view) {
      if (animate) this.animateTo(c.view.center, c.view.zoom, 420);
      else {
        this.center = { ...c.view.center };
        this.zoom = c.view.zoom;
      }
    } else {
      this.fitToFocus();
    }
  }

  /** 应用复合：显隐 → 聚焦+取景（飞行动画）→ 年份。
   *  view 优先于 fitToFocus——用户存复合时的画面可能手动调过（缩放/平移），
   *  那才是他要回到的视角；只有没存 view 的老复合才按聚焦取景。 */
  private applyComp(c: LayerComp, opts: { quiet?: boolean } = {}) {
    this.applyCompState(c, true);
    this.setYear(c.year ?? null);
    this.refreshToolBody("focus");
    this.syncTimeBar();
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
    if (!opts.quiet) new Notice(`已切换到复合「${c.name}」`);
  }

  /** 把当前状态存为新复合（名字「复合 N」，双击 chip 改名） */
  private saveCompAs() {
    const s = this.plugin.settings;
    const c = this.captureComp();
    c.id = `comp-${Date.now().toString(36)}`;
    c.name = `复合 ${s.layerComps.length + 1}`;
    s.layerComps.push(c);
    this.editingCompId = c.id; // 创建即改名（与新建图层同流程）
    void this.plugin.saveSettings();
    this.renderLayers();
    new Notice(`已存为复合「${c.name}」——双击改名，以后点它就回到这个视角`);
  }

  /** 用当前状态覆盖一个既有复合 */
  private updateComp(c: LayerComp) {
    const fresh = this.captureComp();
    c.visible = fresh.visible;
    c.focus = fresh.focus;
    c.year = fresh.year;
    c.view = fresh.view;
    void this.plugin.saveSettings();
    this.renderLayers();
    new Notice(`复合「${c.name}」已更新为当前状态`);
  }

  /** 复合 chips 行（图层面板底部、图标条上方）：
   *  点 = 应用；双击 = 改名；右键 = 更新/改名/删除；尾部 ＋ = 存当前状态 */
  private renderCompChips(host: HTMLElement) {
    const s = this.plugin.settings;
    const row = host.createDiv({ cls: "fy-comp-row" });
    row.createSpan({ cls: "fy-comp-lbl", text: "复合" });
    for (const c of s.layerComps) {
      if (this.editingCompId === c.id) {
        const input = row.createEl("input", { cls: "fy-comp-name-input", attr: { type: "text" } });
        input.value = c.name;
        const commit = (restore: boolean) => {
          if (!restore) {
            const nv = input.value.trim();
            if (nv) c.name = nv;
          }
          this.editingCompId = null;
          void this.plugin.saveSettings();
          this.renderLayers();
        };
        input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") commit(false);
          else if (ev.key === "Escape") commit(true);
        });
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0);
        continue;
      }
      const chip = row.createEl("button", {
        cls: "fy-comp-chip",
        text: `${c.name}${c.year != null ? ` · ${Math.round(c.year)}` : ""}`,
        attr: { title: "点我回到这个视角（层显隐 + 聚焦 + 年份 + 取景）" },
      });
      chip.onclick = () => this.applyComp(c);
      chip.ondblclick = (ev) => {
        ev.stopPropagation();
        this.editingCompId = c.id;
        this.renderLayers();
      };
      chip.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        new Menu()
          .addItem((mi) => mi.setTitle("更新为当前状态").setIcon("refresh-cw").onClick(() => this.updateComp(c)))
          .addItem((mi) =>
            mi.setTitle("导出此复合的图版").setIcon("image").onClick(() => void this.exportPlate({ comp: c }))
          )
          .addItem((mi) =>
            mi.setTitle("重命名").setIcon("pencil").onClick(() => {
              this.editingCompId = c.id;
              this.renderLayers();
            })
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle("删除").setIcon("trash-2").onClick(() => {
              const i = s.layerComps.indexOf(c);
              if (i >= 0) s.layerComps.splice(i, 1);
              void this.plugin.saveSettings();
              this.renderLayers();
            })
          )
          .showAtMouseEvent(ev);
      });
    }
    const add = row.createEl("button", {
      cls: "fy-comp-add",
      attr: { title: "存为复合：把当前状态（层显隐 + 聚焦 + 年份 + 取景）存成快照，以后点一下回到这个视角" },
    });
    setIcon(add, "camera");
    add.onclick = () => this.saveCompAs();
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

  /** 这个点所属的层是否隐藏（导出副标题「存 N 处」按画面真实内容过滤用） */
  private layerHiddenOf(p: Place): boolean {
    return this.layerOf(p)?.hidden ?? false;
  }

  private colorOfPlace(p: Place): string {
    return this.layerOf(p)?.style.color || this.colorOf(p.layer);
  }

  private alphaOfPlace(p: Place): number {
    return this.layerOf(p)?.alpha ?? 1;
  }

  /** 当前可见的点：世界过滤之后再按图层隐藏过滤 + 行级眼睛（16 号栈视图）。
   *  出场窗口内（④）刚被收掉的层豁免——那些点还要在画上淡出下沉；
   *  导出（图版/帧序列）不豁免，幕的显隐在导出里是瞬时的 */
  private visiblePlaces(): Place[] {
    const hidden = this.plugin.settings.rowHidden;
    // 单独查看是屏幕态：图版/帧序列导出不受影响（导出永远按层显隐来）
    const solo = this.soloItemId && !this.stillExport && !this.exportingFrames ? this.soloItemId : null;
    const base = this.plugin.index.visible(NO_HIDDEN);
    const exit = this.actExit;
    if (exit && !this.stillExport && !this.exportingFrames && performance.now() - exit.at < EXIT_TOTAL) {
      return base.filter((p) => {
        const l = this.layerOf(p);
        return (!l?.hidden || exit.layers.has(l.id)) && !hidden?.[p.id] && (!solo || p.id === solo);
      });
    }
    return base.filter((p) => !this.layerOf(p)?.hidden && !hidden?.[p.id] && (!solo || p.id === solo));
  }

  /** 陆地环档位：z≥WORLD_LOD_MAX_ZOOM 用全量 10m，以下用屏幕档（landLod）。
   *  球面（drawGlobe）与平面（拼 Path2D）共用同一选择——球↔平面过渡（6.5）
   *  两侧精度必须一致，不然过渡瞬间海岸线会「啪」地变一下。 */
  private landTier(wd: WorldOutline): { rings: number[][]; boxes: number[][] } {
    const hasLod = wd.landLodRings.length === wd.landLodBoxes.length && wd.landLodRings.length > 0;
    return hasLod && this.zoom < WORLD_LOD_MAX_ZOOM
      ? { rings: wd.landLodRings, boxes: wd.landLodBoxes }
      : { rings: wd.landRings, boxes: wd.landBoxes };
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
      el.createDiv({ cls: "fy-muted", text: "还没有修改记录。拖标记改坐标、面板里改样式/归属/排序后，这里可以逐步回退。" });
      return;
    }
    done.forEach((op, i) => {
      const row = el.createDiv({ cls: "fy-history-row" });
      row.createSpan({ cls: "fy-history-idx", text: String(i + 1) });
      row.createSpan({
        cls: "fy-history-name",
        text: "title" in op ? op.label || op.title : op.label,
      });
      if (!("kind" in op)) {
        row.createSpan({
          cls: "fy-history-meta",
          text: `${op.after.lat.toFixed(3)}, ${op.after.lng.toFixed(3)}`,
        });
      }
      row.title = `点击回退到第 ${i + 1} 步之后的状态`;
      row.onclick = () => void this.jumpHistoryBack(i);
    });
    el.createDiv({ cls: "fy-history-now", text: "● 当前状态" });
    future.forEach((op, k) => {
      const row = el.createDiv({ cls: "fy-history-row is-redo" });
      row.createSpan({ cls: "fy-history-idx", text: "↷" });
      row.createSpan({ cls: "fy-history-name", text: "title" in op ? op.label || op.title : op.label });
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
    fyDiag.animate++;
    trace("animateTo", `z=${zoom.toFixed(2)} ms=${ms}`);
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
      if (this.animGuard) {
        window.clearTimeout(this.animGuard);
        this.animGuard = 0;
      }
      this.invalidate();
      // 激活时立即落定；失活时 invalidate 内部已同步画过，再画一遍是白烧
      if (this.isViewActive()) this.draw();
    };

    const step = () => {
      // 视图失活（切走标签页/点开别的文档）时 rAF 在后台 leaf 里仍会跑，
      // 而失活的 invalidate 是同步重绘（35ms 级）——每帧一次会把主线程打满，
      // 整个 Obsidian 无响应（2026-10-25 卡死根因）。直接落到终点、结束循环。
      if (!this.isViewActive()) {
        settle();
        return;
      }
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
    fyDiag.fit++;
    trace("fitToPlaces", `n=${places.length}`);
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
      // 布局还没完成，稍后再试（不用 rAF，后台窗口也不受影响）。
      // 上限 25 次（2s）：视图长期隐藏（侧栏收起/切走）时不能无限转
      if ((this.fitSizeRetries ?? 0) < 25) {
        this.fitSizeRetries = (this.fitSizeRetries ?? 0) + 1;
        window.setTimeout(() => this.fitToPlaces(places, animate), 80);
        return;
      }
      return;
    }
    this.fitSizeRetries = 0;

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
      this.invalidate();
      return;
    }

    // 无日期路线：保留旧行为，但明确它不占时间轴
    const dur = Math.max(1400, (r.stops.length - 1) * 900);
    this.routePlay = { path, progress: 0, raf: 0, last: performance.now(), dur };

    const step = () => {
      const st = this.routePlay;
      if (!st) return;
      // 失活时同步重绘会把主线程打满（同 animateTo）：停掉时钟，进度留在断点
      if (!this.isViewActive()) {
        this.routePlay = null;
        this.invalidate();
        return;
      }
      const now = performance.now();
      st.progress = Math.min(1, st.progress + (now - st.last) / st.dur);
      st.last = now;
      this.invalidate();
      if (st.progress < 1) st.raf = requestAnimationFrame(step);
      else {
        this.routePlay = null;
        this.invalidate();
      }
    };
    this.routePlay.raf = requestAnimationFrame(step);
  }

  /** 只停无日期的旧行进时钟，不碰统一播放头 */
  private stopLegacyPlay() {
    if (!this.routePlay) return;
    cancelAnimationFrame(this.routePlay.raf);
    this.routePlay = null;
    this.invalidate();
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

  /** 路线挂靠的图层（按 图层名 或 类型名 匹配 DockLayer） */
  private dockLayerOfRoute(r: FangyuRoute): DockLayer | null {
    if (!r.layer) return null;
    const ls = this.plugin.settings.layers;
    return ls.find((l) => l.name === r.layer) ?? ls.find((l) => l.filter.type === r.layer) ?? null;
  }

  /** 路线的有效颜色：显式写的 → 挂靠图层色 → 风格预设色 */
  private routeColor(r: FangyuRoute): string {
    if (r.color) return r.color;
    const l = this.dockLayerOfRoute(r);
    if (l) return l.style.color || this.colorOf(l.filter.type || l.name);
    return routeColorOf(r.style);
  }

  /** 路线是否被藏起：面板自己的开关 优先；挂靠图层 hidden 也连带藏（联动即在此） */
  private routeHidden(r: FangyuRoute): boolean {
    if (this.hiddenRoutes.has(r.path)) return true;
    if (this.plugin.settings.rowHidden?.[r.path]) return true;
    const l = this.dockLayerOfRoute(r);
    return !!l && l.hidden;
  }

  /** 交战演出（路线笔记的 `交战:`）：部队沿路径推进 → 会战冲击 → 败方消散。
   *
   *  两条硬约束：
   *  1. 抖动/相位只由**世界年**推导，不碰 performance.now()——否则逐帧导出两次
   *     跑出来的图不一样（帧可复现是路线图定过的）。
   *  2. 图版（静态出图）不画：那是某一年的快照，不该有正在发生的战斗。
   */
  private drawEngagements(ctx: CanvasRenderingContext2D) {
    if (this.stillExport || this.year == null) return;
    const y = this.year;
    // 第 0 方用路线自己的颜色，其余按序取对比色（最多四方，够了）
    const others = ["#7a4fa3", "#4a6b78", "#3f6b47"];
    for (const r of this.plugin.index.routes) {
      if (!r.engagements?.length || this.routeHidden(r)) continue;
      const base = this.routeColor(r);
      for (const eng of r.engagements) {
        eng.sides.forEach((side, i) => {
          const col = i === 0 ? base : others[(i - 1) % others.length];
          this.drawArmy(ctx, side, eng, col, i, eng.sides.length);
        });
        this.drawClash(ctx, eng, r.name);
      }
    }
    void y;
  }

  /** 折线上按弧长比例取位置与朝向 */
  private armyAt(
    pts: Array<{ x: number; y: number; visible?: boolean }>,
    p: number
  ): { pos: { x: number; y: number; visible?: boolean }; ang: number } {
    const segs: number[] = [];
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segs.push(d);
      total += d;
    }
    if (total <= 0 || pts.length < 2) return { pos: pts[0], ang: 0 };
    let L = total * Math.max(0, Math.min(1, p));
    for (let i = 0; i < segs.length; i++) {
      if (L <= segs[i] || i === segs.length - 1) {
        const t = segs[i] > 0 ? Math.min(1, L / segs[i]) : 1;
        const a = pts[i];
        const b = pts[i + 1];
        return {
          pos: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, visible: a.visible && b.visible !== false },
          ang: Math.atan2(b.y - a.y, b.x - a.x),
        };
      }
      L -= segs[i];
    }
    return { pos: pts[pts.length - 1], ang: 0 };
  }

  /** 球面模式：只在球盘内的元素才画 */
  private inDisk(p: { x: number; y: number }): boolean {
    if (!this.globeActive) return true;
    const R = globeRadius(this.zoom);
    return (p.x - this.w / 2) ** 2 + (p.y - this.h / 2) ** 2 <= R * R + 1;
  }

  private drawArmy(
    ctx: CanvasRenderingContext2D,
    side: EngagementSide,
    eng: Engagement,
    color: string,
    idx: number,
    count: number
  ) {
    const y = this.year!;
    if (y < side.start - 1e-6) return;
    const span = Math.max(0.2, side.end - side.start);
    const p = Math.min(1, (y - side.start) / span);
    const done = y >= side.end;
    // 败方在命中后 0.6 年开始消散，2 年内散尽
    const fade =
      side.outcome === "lose"
        ? Math.max(0, 1 - Math.max(0, (y - eng.clash - 0.6) / 2))
        : 1;
    if (fade <= 0.02) return;

    const pts = side.path.map((s) => this.project({ gLat: s.gLat, gLng: s.gLng }));
    if (!pts.length) return;
    const stationary = pts.length === 1; // 只有一个站 = 守军，原地驻扎
    const head = stationary ? pts[0] : this.armyAt(pts, p).pos;
    const ang = stationary ? -Math.PI / 2 : this.armyAt(pts, p).ang;
    if (head.visible === false || !this.inDisk(head)) return;

    // 抖动只用世界年：同一帧导出两次必须一样
    const ph = y * 137.5 + idx * 91.7 + side.name.length * 7.3;
    const shake = done && y < eng.clash + 0.9 ? (1 - (y - eng.clash) / 0.9) * 2.2 : 0;
    const jx = shake ? Math.sin(ph) * shake : 0;
    const jy = shake ? Math.cos(ph * 1.13) * shake : 0;

    // 多方在法线两侧排开，否则汇合后只看得见一支
    const off = (idx - (count - 1) / 2) * 11;
    const HX = head.x + jx + Math.cos(ang + Math.PI / 2) * off;
    const HY = head.y + jy + Math.sin(ang + Math.PI / 2) * off;

    ctx.save();
    ctx.globalAlpha = fade;

    // 尾随兵点：沿路径回退，越靠后越淡。
    // 兵种差异：骑 = 椭圆（像奔马的人列）+ 箭头后两条速度线；水 = 短划（尾迹）
    if (!stationary) {
      const cav = side.kind === "cavalry";
      const navy = side.kind === "navy";
      for (let k = 1; k <= 6; k++) {
        const q = this.armyAt(pts, Math.max(0, p - k * 0.021)).pos;
        if (q.visible === false || !this.inDisk(q)) continue;
        const wob = Math.sin(ph + k * 1.7) * 1.6;
        const nx = Math.cos(ang + Math.PI / 2) * ((k % 2 ? 1 : -1) * (3 + k) * 0.5 + wob);
        const ny = Math.sin(ang + Math.PI / 2) * ((k % 2 ? 1 : -1) * (3 + k) * 0.5 + wob);
        const px = q.x + nx;
        const py = q.y + ny;
        ctx.fillStyle = color;
        ctx.globalAlpha = fade * (0.6 - k * 0.07);
        if (navy) {
          // 尾迹：沿行进方向的短划
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.fillRect(-2.4, -0.6, 4.8, 1.2);
          ctx.restore();
        } else if (cav) {
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.ellipse(0, 0, k > 4 ? 1.6 : 2.2, k > 4 ? 0.9 : 1.2, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.arc(px, py, k > 4 ? 1.2 : 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = fade;

      // 骑兵速度线：箭头后方的两条平行短线，长度随进度轻微呼吸
      if (cav && p < 0.999) {
        const L = 9 + Math.sin(ph * 0.7) * 1.6;
        ctx.save();
        ctx.globalAlpha = fade * 0.55;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        for (const sgn of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(HX - Math.cos(ang) * 7 + Math.cos(ang + Math.PI / 2) * sgn * 4, HY - Math.sin(ang) * 7 + Math.sin(ang + Math.PI / 2) * sgn * 4);
          ctx.lineTo(HX - Math.cos(ang) * (7 + L) + Math.cos(ang + Math.PI / 2) * sgn * 4, HY - Math.sin(ang) * (7 + L) + Math.sin(ang + Math.PI / 2) * sgn * 4);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 箭头本体（骑兵大一号，水军压扁）
    const s = side.kind === "cavalry" ? 8 : side.kind === "navy" ? 6 : 7;
    ctx.save();
    ctx.translate(HX, HY);
    ctx.rotate(ang + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(0, -s);
    ctx.lineTo(s * 0.72, s * 0.75);
    ctx.lineTo(0, s * 0.35);
    ctx.lineTo(-s * 0.72, s * 0.75);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 番号：败方放下面，避免和胜方叠成一片
    ctx.font = "10px sans-serif";
    ctx.textAlign = "center";
    ctx.globalAlpha = fade * 0.9;
    ctx.fillStyle = color;
    ctx.fillText(side.name, HX, HY + (side.outcome === "lose" ? 20 : -13));
    ctx.restore();
  }

  /** 会战冲击：三圈环 + 12 道火星 + 战名 */
  private drawClash(ctx: CanvasRenderingContext2D, eng: Engagement, label: string) {
    const y = this.year!;
    const dt = y - eng.clash;
    if (dt < 0 || dt > 2.6) return;
    const last = eng.sides[eng.sides.length - 1];
    const end = last.path[last.path.length - 1];
    const tgt = this.project({ gLat: end.gLat, gLng: end.gLng });
    if (tgt.visible === false || !this.inDisk(tgt)) return;

    const k = Math.min(1, dt / 1.6);
    for (let i = 0; i < 3; i++) {
      const t = Math.min(1, (dt + i * 0.18) / 1.4);
      if (t >= 1) continue;
      ctx.beginPath();
      ctx.arc(tgt.x, tgt.y, 6 + t * (44 + i * 10), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(176,58,46,${0.55 * (1 - t)})`;
      ctx.lineWidth = 1.6 * (1 - t) + 0.5;
      ctx.stroke();
    }
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.26;
      const sp = 26 + (i % 4) * 9;
      const r0 = 6 + sp * k;
      ctx.beginPath();
      ctx.moveTo(tgt.x + Math.cos(a) * (r0 - 7), tgt.y + Math.sin(a) * (r0 - 7));
      ctx.lineTo(tgt.x + Math.cos(a) * r0, tgt.y + Math.sin(a) * r0);
      ctx.strokeStyle = `rgba(190,72,38,${0.85 * (1 - k)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }
    ctx.font = "500 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = `rgba(122,42,34,${0.95 * (1 - k * 0.7)})`;
    ctx.fillText(label, tgt.x, tgt.y + 28);
  }

  private drawRoutes(ctx: CanvasRenderingContext2D) {
    // z 序：先按分组 order 升序、再按组内 routeOrder 升序——后画的压住先画的
    const routes = this.routesForDraw(this.plugin.index.routes.filter((r) => !this.routeHidden(r)));
    if (!routes.length) return;
    if (!this.exportingFrames) this.ensureFlow();

    for (const r of routes) this.drawOneRoute(ctx, r);
  }

  /** 栈序交错（16 号 PS 结构 · 地基②）：点模式把点线合并成一棵 z 序栈逐行画。
   *  聚合模式（气泡）维持「线先气泡后」——气泡本来就该压线；
   *  点模式下显式 stackOrder（面板拖行写入）绝对优先，缺省秩与旧顺序
   *  逐像素一致（路线整体在下、标点按索引在上），本批不改观感。 */
  private drawStack(ctx: CanvasRenderingContext2D) {
    const places = this.visiblePlaces();
    const tier = this.effectiveTier(places);
    const solo = this.soloItemId && !this.stillExport && !this.exportingFrames ? this.soloItemId : null;
    if (!(solo || tier === 0 || this.player?.playing || this.year != null)) {
      this.drawRoutes(ctx);
      this.drawMarkers(ctx);
      return;
    }
    this.tickActFx();
    const routes = this.routesForDraw(
      this.plugin.index.routes.filter((r) => !this.routeHidden(r) && (!solo || r.path === solo))
    );
    if (routes.length && !this.exportingFrames) this.ensureFlow();
    const so = this.plugin.settings.stackOrder;
    const items = mergeStack(
      routes,
      places,
      (r, i) => so?.[r.path] ?? i,
      (p, i) => so?.[p.id] ?? MARKER_BASE + i
    );
    // 点模式簿记（与 drawMarkers 的点分支同款）：气泡表清空、直方图归零
    this.lastMarkerInfo = {
      mode: places.length ? "idle" : "empty",
      drawn: 0,
      clusters: 0,
      tier: 0,
      ungrouped: 0,
      alphaHist: [0, 0, 0, 0, 0, 0],
    };
    this.bubbles = [];
    for (const it of items) {
      if (it.kind === 0) {
        this.drawOneRoute(ctx, it.ref as FangyuRoute);
      } else {
        const p = it.ref as Place;
        // 静态图版按「当年是否存世」判断（与 drawMarkers 点分支同款）
        if (this.stillExport && this.year != null && !this.aliveAt(p, this.year)) continue;
        this.drawPoint(ctx, p, this.project(p));
      }
    }
  }

  /** 单条路线的完整绘制（衬底/进度/箭头/流动）。独立成函数供栈序交错调用——
   *  批②起点线按 z 穿插，路线不再「整层垫底」。 */
  private drawOneRoute(ctx: CanvasRenderingContext2D, r: FangyuRoute) {
    const rc = this.routeColor(r);
    const allAnchors = r.stops.map((s) => this.project(s));
    let anchors = allAnchors;
    // 球模式：丢掉背面的停靠点——横跨球面的路线会断成几截，各自成线
    // （区域路线大多不跨 limb；跨了断线也比穿球画弦直观）
    if (this.globeActive) anchors = anchors.filter((a) => a.visible !== false);
    if (anchors.length < 2) return;
    const pts = this.routePolyline(r.stops, r.curve, anchors);
    // trace 角色：挂靠本层的路线不用逐条点「▶」——时间轴一选年份就自动
    // 按播放头生长/回退（inSpan 判区间，无日期路线不受影响）
    // 随播放头生长：新字段 routeTrace，兼容旧档的 role: trace
    const rl = this.dockLayerOfRoute(r);
    const traceActive = this.year != null && !!(rl?.routeTrace ?? (rl?.role === "trace"));
    const isActive = this.activeRoute === r.path || traceActive;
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

    const lineAlpha = showProgress ? 0.22 : r.flow ? 0.62 : 0.68;
      // 逐段样式（`线段样式:`）：静态线按段各画各的（缺键回落整条）；
      // 播放生长/拖动预览态退回整条线——进度切片与逐段叠加会互相打架
      const perSeg =
        !showProgress &&
        (r.segStyles?.some((x) => x && (x.dash || x.color || x.width != null || x.flow != null)) ?? false);
      if (!perSeg) {
        // 底层：整条线
        strokePaths(clipPaths(pts));
        this.applyDash(ctx, r.dash);
        ctx.lineDashOffset = r.flow && !this.exportingFrames ? -this.flowPhase * r.flow : 0;
        // R6.3：白色衬底先描一遍——压在密集省界上，线才不会断成虚虚线
        ctx.strokeStyle = "rgba(255,255,255,0.75)";
        ctx.lineWidth = r.width + 2.4;
        ctx.stroke();
        ctx.strokeStyle = this.hexA(rc, lineAlpha);
        ctx.lineWidth = r.width;
        ctx.stroke();
      } else {
        // 逐段：站 i → 站 i+1 用段样式；段在球面背面整段跳过
        for (let i = 0; i + 1 < r.stops.length; i++) {
          const so = r.segStyles![i] ?? {};
          if (this.globeActive && (allAnchors[i].visible === false || allAnchors[i + 1].visible === false)) continue;
          const segPts = this.routePolyline([r.stops[i], r.stops[i + 1]], r.curve, [allAnchors[i], allAnchors[i + 1]]);
          const dash = so.dash ?? r.dash;
          const color = so.color ?? rc;
          const width = so.width ?? r.width;
          const flow = so.flow ?? r.flow;
          for (const sub of clipPaths(segPts)) {
            if (sub.length < 2) continue;
            ctx.beginPath();
            ctx.moveTo(sub[0].x, sub[0].y);
            for (let k = 1; k < sub.length; k++) ctx.lineTo(sub[k].x, sub[k].y);
            this.applyDash(ctx, dash);
            ctx.lineDashOffset = flow && !this.exportingFrames ? -this.flowPhase * flow : 0;
            ctx.strokeStyle = "rgba(255,255,255,0.75)";
            ctx.lineWidth = width + 2.4;
            ctx.stroke();
            ctx.strokeStyle = this.hexA(color, lineAlpha);
            ctx.lineWidth = width;
            ctx.stroke();
          }
        }
      }

    // 播放中/拖动到路线区间内：已走过的部分实心覆盖 + 尾段高亮 + 头部光斑
    if (showProgress && playing > 0.001) {
      ctx.setLineDash([]);
      const walked = slicePolyline(pts, 0, playing);
      // ① 已走过：中饱和，别抢头部的亮度
      if (walked.length > 1) {
        strokePaths(clipPaths(walked));
        ctx.strokeStyle = this.hexA(rc, 0.62);
        ctx.lineWidth = r.width + 0.4;
        ctx.stroke();
      }
      // ② 尾段（最后 18%）：沿线渐变，制造“正在推进”的方向感
      const tail = slicePolyline(walked.length > 1 ? walked : pts, 0.82, 1);
      if (tail.length > 1) {
        const a0 = tail[0];
        const a1 = tail[tail.length - 1];
        const g = ctx.createLinearGradient(a0.x, a0.y, a1.x, a1.y);
        g.addColorStop(0, this.hexA(rc, 0));
        g.addColorStop(1, this.hexA(rc, 1));
        strokePaths(clipPaths(tail));
        ctx.strokeStyle = g;
        ctx.lineWidth = r.width + 1.1;
        ctx.stroke();
      }
      // ③ 头部：径向光斑 + 白芯（只在生长途中，走完就收）
      const head = walked[walked.length - 1];
      if (head && inDisk(head) && playing < 0.999) {
        const R0 = 10 + r.width * 2.4;
        const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, R0);
        glow.addColorStop(0, this.hexA(rc, 0.75));
        glow.addColorStop(0.45, this.hexA(rc, 0.28));
        glow.addColorStop(1, this.hexA(rc, 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(head.x, head.y, R0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(head.x, head.y, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = rc;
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
    const headColor = this.hexA(rc, lineAlpha);
    if ((r.arrow === "end" || r.arrow === "both") && inDisk(tail)) {
      this.drawArrowHead(ctx, tail.x, tail.y, Math.atan2(tail.y - before.y, tail.x - before.x), headColor, headSize);
    }
    if ((r.arrow === "both" || r.arrow === "start") && inDisk(pts[0])) {
      const second = pts[1] || tail;
      this.drawArrowHead(ctx, pts[0].x, pts[0].y, Math.atan2(pts[0].y - second.y, pts[0].x - second.x), headColor, headSize);
    }

    ctx.restore();
  }

  /** 组内显示顺序：routeOrder 大的在上（后画、压住下面的） */
  private routesInGroup(name: string): FangyuRoute[] {
    const order = this.plugin.settings.routeOrder ?? {};
    return this.plugin.index.routes
      .filter((r) => (r.layer ?? "") === name)
      .sort((a, b) => (order[b.path] ?? 0) - (order[a.path] ?? 0));
  }

  /** 绘制顺序：先按挂靠分组的 order 升序（组序小的先画、在下），
   *  同组内再按 routeOrder 升序。升序 = 画得早 = 被压在下面。 */
  private routesForDraw(list: FangyuRoute[]): FangyuRoute[] {
    const order = this.plugin.settings.routeOrder ?? {};
    const layerOrder = new Map(this.plugin.settings.layers.map((l) => [l.name, l.order]));
    return [...list].sort((a, b) => {
      const ga = layerOrder.get(a.layer ?? "") ?? -1e6; // 未挂靠垫底
      const gb = layerOrder.get(b.layer ?? "") ?? -1e6;
      if (ga !== gb) return ga - gb;
      const oa = order[a.path] ?? 0;
      const ob = order[b.path] ?? 0;
      if (oa !== ob) return oa - ob;
      return a.name.localeCompare(b.name);
    });
  }



  // ---------- 渲染 ----------

  invalidate() {
    this.updateStatus();
    this.needsDraw = true;
    if (!this.isViewActive()) {
      // 非激活标签页 rAF 不跑，直接同步绘制
      this.needsDraw = false;
      fyDiag.syncDraw++;
      fyDiag.lastSyncDrawAt = performance.now();
      trace("syncDraw", `zoom=${this.zoom.toFixed(2)}`, 3);
      this.draw();
      return;
    }
    fyDiag.invalidate++;
    trace("invalidate", `zoom=${this.zoom.toFixed(2)}`, 3);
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
    fyDiag.ensureSize++;
    const w = this.mapWrap?.clientWidth ?? 0;
    const h = this.mapWrap?.clientHeight ?? 0;
    if (w > 0 && h > 0 && (w !== this.w || h !== this.h)) this.resize();
  }

  /** Obsidian 调整视图尺寸时会调这个钩子；RO 在某些布局变化下不报，它是真正的兜底 */
  onResize() {
    fyDiag.onResize++;
    trace("onResize");
    this.resize();
    this.syncDockedFlywinsToRail();
  }

  private resize() {
    fyDiag.resize++;
    const w = this.mapWrap.clientWidth;
    const h = this.mapWrap.clientHeight;
    trace("resize", `wh=${w}x${h}`);
    if (w <= 0 || h <= 0) {
      fyDiag.resizeZero++;
      trace("resizeZero");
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
    fyDiag.draw++;
    try {
      this.drawCore();
    } finally {
      this.lastDrawMs = performance.now() - t0;
      fyDiag.lastDrawAt = performance.now();
      if (this.lastDrawMs > fyDiag.drawMsMax) fyDiag.drawMsMax = this.lastDrawMs;
      // 卡片跟着标记走：拖动/缩放每帧重新贴一次，标记转到球背面就自动收
      this.syncCardPosition();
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

    // 世界底图精度随缩放换档（z≥4.8 用 10m，低缩放回 110m）。同步态零开销，
    // 异步切换落地后自己 invalidate 补帧
    void this.syncWorldPrecision();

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
      this.drawStack(ctx);
      ctx.restore();
      this.drawEngagements(ctx);
      this.drawMood(ctx);

      if (this.plugin.settings.outlineScaleBar) this.drawScaleBar(ctx);
      this.drawHud(ctx);
      return;
    }

    if (this.currentWorld) this.drawWorldImage(ctx);
    else if (this.basemap === "online") this.drawTiles(ctx);
    else this.drawOutline(ctx);

    this.drawStack(ctx);
    this.drawEngagements(ctx);
    this.drawMood(ctx);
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

    // 世界底：洲（陆地轮廓）与国（国界）。中国另有更精确的一套，画在它上面。
    // 不设 zoom 上限：z>7 原来整层关掉（默认放大只看中国，外国交给空白），
    // 2026-10-24 用户反馈外国深层缩放「渲染失效」——视口逐环裁剪让深层缩放
    // 只 trace 画得见的几环，10m 底图全程跟着画
    if (!this.currentWorld && !fc && (lv0.continent || lv0.country)) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        // 视口范围，用来裁剪 176 个国家（经度用最短差值，跨日界线的国家不误裁）
        const halfLng = this.w / 2 / pxPerDeg;
        const zs = Math.pow(2, this.zoom);
        const maxLat = worldYToLat(latToWorldY(this.center.lat, 0) - this.h / 2 / zs, 0);
        const minLat = worldYToLat(latToWorldY(this.center.lat, 0) + this.h / 2 / zs, 0);

        // 陆地不再整份 Path2D 每帧 fill（10m 全份 ~12 万点，光走路径就不够快）：
        // 用档位环按视口现场拼一条（可见环只有几千点），所有拷贝共用同一条
        // path——拷贝差异只是 ctx 平移，几何是同一份世界坐标
        const { rings: landRings, boxes: landBoxes } = this.landTier(wd);
        const frameLand = new Path2D();
        if (landBoxes.length === landRings.length) {
          const pxPerDegEq = (256 * Math.pow(2, this.zoom)) / 360;
          for (let i = 0; i < landRings.length; i++) {
            const b = landBoxes[i] as [number, number, number, number];
            if (!lngBoxVisible(this.center.lng, halfLng, b)) continue;
            if (b[3] < minLat || b[1] > maxLat) continue;
            // 亚像素环跳过（同球面：两条边都不可见才跳，短边判会误杀细长岛）
            if (Math.max(b[2] - b[0], b[3] - b[1]) < 8) {
              const latEdge = Math.min(Math.abs(b[1]), Math.abs(b[3]));
              const cosMax = Math.max(0.25, Math.cos(Math.min(88, latEdge) * DEG));
              const pxLng = (b[2] - b[0]) * pxPerDegEq * cosMax;
              const pxLat = (b[3] - b[1]) * pxPerDegEq;
              if (Math.max(pxLng, pxLat) < 1.5) continue;
            }
            const ring = landRings[i];
            for (let j = 0; j * 2 < ring.length; j++) {
              const x = lngToWorldX(ring[j * 2], 0);
              // 南极环有真正的 ±90° 顶点，Mercator 会算出 ±Infinity（见 worldOutline.buildRings）
              const y = latToWorldY(Math.max(-89.9, Math.min(89.9, ring[j * 2 + 1])), 0);
              if (j === 0) frameLand.moveTo(x, y);
              else frameLand.lineTo(x, y);
            }
            frameLand.closePath();
          }
        } else {
          frameLand.addPath(wd.land);
        }

        for (const k of copies) {
          ctx.save();
          ctx.translate(ox + k * TILE * scale, oy);
          ctx.scale(scale, scale);
          ctx.lineJoin = "round";
          ctx.fillStyle = LAND;
          ctx.fill(frameLand, "evenodd");

          if (lv0.continent) {
            // 世界海岸白衬底 + 加粗（同球面）
            ctx.strokeStyle = "rgba(255,255,255,0.85)";
            ctx.lineWidth = 2.1 * this.unit / scale;
            ctx.stroke(frameLand);
            ctx.strokeStyle = COAST_WORLD;
            ctx.lineWidth = 1.2 * this.unit / scale;
            ctx.stroke(frameLand);
          }
          if (lv0.country) {
            ctx.strokeStyle = admin1Border(0.7);
            ctx.lineWidth = 1.3 * this.unit / scale;
            // F2 世界层 LOD（平面）：够宽的国家换 10m 抽稀 Path2D（现成的，几乎免费）。
            // 底图本身已是 10m 时补丁歇菜（与球面同一判据）
            const lodList = (wd.precision ?? 110) <= 10
              ? []
              : this.lodCountries("flat", this.center.lng, halfLng, pxPerDeg, (c) =>
                  this.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
                );
            const lodNames = new Set(lodList.map((c) => c.name));
            for (const c of wd.countries) {
              if (lodNames.has(c.name)) continue;
              // 中国由下面 DataV 分支覆盖（与球面同一跳过理由）
              if (c.name === "China" && this.outline) continue;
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

    // 世界陆地（洲/国两级）：中国那套更精确，盖在上面。不设 zoom 上限——
    // z>7 关掉后外国深层缩放只剩 admin1 描边的悬空岸线（2026-10-24 用户反馈），
    // 视口逐环裁剪让深层缩放的开销可忽略
    if (lv.continent || lv.country) {
      if (!this.world && !this.worldLoading) void this.ensureWorld();
      const wd = this.world;
      if (wd) {
        ctx.save();
        ctx.fillStyle = LAND;
        ctx.beginPath();
        // 陆地环用「屏幕档」（10m 数据带 RDP 0.035 的 landLod，视口内点数少 40–60%），
        // 逐环包围盒先判「在盘面上」再判「在视口内」，视口外/背面的整条跳过；
        // 屏幕上不足 1.5px 的碎岛环也跳（10m 有几千个这样的礁岛，z5 画了看不见）
        const { rings: landRings, boxes: landBoxes } = this.landTier(wd);
        if (landBoxes.length === landRings.length) {
          const pxPerDegEq = (256 * Math.pow(2, this.zoom)) / 360;
          for (let i = 0; i < landRings.length; i++) {
            const b = landBoxes[i] as [number, number, number, number];
            if (!globeBoxOnScreen(cam, b, undefined, this.w, this.h)) continue;
            // 亚像素环跳过：两条边换算到屏幕都不足 1.5px 才跳（取 max——高纬度
            // 细长岛的经度边被 cos 压得很短，纬度边仍有几 px，用短边判会误杀，
            // 「小岛时有时无」的另一半原因就是它）。跨 8° 以上的大环不跳
            if (Math.max(b[2] - b[0], b[3] - b[1]) < 8) {
              const latEdge = Math.min(Math.abs(b[1]), Math.abs(b[3]));
              const cosMax = Math.max(0.25, Math.cos(Math.min(88, latEdge) * DEG));
              const pxLng = (b[2] - b[0]) * pxPerDegEq * cosMax;
              const pxLat = (b[3] - b[1]) * pxPerDegEq;
              if (Math.max(pxLng, pxLat) < 1.5) continue;
            }
            traceGlobeRing(ctx, landRings[i], cam);
          }
        } else {
          for (const ring of landRings) traceGlobeRing(ctx, ring, cam);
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
          // F2 世界层 LOD：够宽的国家改用 10m 抽稀环（见下方补丁），110m 那遍跳过它们。
          // 底图本身已是 10m 时补丁自动歇菜（lodCountryNames 内部判 precision）
          const lodNames = this.lodCountryNames("globe", cam.lng, 90, 0, (c) =>
            this.centerOnScreen(c.centerLng, (c.latMin + c.latMax) / 2)
          );
          // 逐环视口筛：俄罗斯一国 1.2 万点，人只看远东时西伯利亚不进 path
          const keepRing = (b: [number, number, number, number]) =>
            globeBoxOnScreen(cam, b, undefined, this.w, this.h);
          // 中国从世界国界里跳过：10m 中国环上万点，而 DataV 那套（更准）在
          // 下面中国分支一定画它的海岸与国界——画两遍是纯白烧
          const skipChina = this.outline !== null;
          // 球缘淡出（R3.1，国界层）+ 合并描边（R5.1）：176 国 → ≤5 次 stroke
          const buckets = limbBuckets(
            wd.countries.filter((c) => !lodNames.has(c.name) && !(skipChina && c.name === "China")),
            cam,
            keepRing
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
          // 球缘淡出（R3.1）+ 合并描边（R5.1）：71 国 → ≤5 次 stroke；
          // 逐环视口筛：这些环同时是各国的岸线段，视口外的陆上段不进 path
          const buckets = limbBuckets(list, cam, (b) =>
            globeBoxOnScreen(cam, b, undefined, this.w, this.h)
          );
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
    // 不设 zoom 闸门：能见度交给 minAreaPx（面积）+ 宽度门槛 + 碰撞让位，
    // 与中国省名同一套哲学——世界全景下小州自动被面积/宽度滤掉，
    // 大州（西澳大利亚、昆士兰这类）在大陆尺度就该有名字（2026-10-24 用户反馈
    // 「澳大利亚怎么这么空」：原来 zoom<5 一刀切，z4.6 整个大洋洲没有注记）
    if (!this.worldAdmin1) return;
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
    this.tickActFx();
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

  /** 取该地点在当前 playhead 下的动画属性：presence（透明度/缩放）与 emphasis（光环）混合，
   *  再乘上分镜演出姿势（③入场/④出场，墙钟驱动，与播放头无关） */
  private propsFor(p: Place, pose: EnterPose | null = null): AnimProps {
    if (this.stillExport) return NEUTRAL; // 图版是全强度静态渲染
    const out = this.propsA;
    const y = this.year;
    if (y == null || !Number.isFinite(y) || !this.timeMap) return withPose(blend(out), pose);
    const tr = this.trackFor(p);
    const em = this.emphasisFor(p);
    if (!tr && !em) return withPose(blend(out), pose);

    const pres = this.propsB;
    if (tr) sampleTrack(tr, y, pres);
    else Object.assign(pres, NEUTRAL);

    const emph = this.propsC;
    if (em) sampleTrack(em, y, emph);
    else Object.assign(emph, NEUTRAL);

    return withPose(blend(out, pres, emph), pose);
  }

  /** p 当前的演出姿势：所在层在入场/出场窗口内则给出姿势，否则 null */
  private actFxPoseFor(p: Place): EnterPose | null {
    if (this.player?.degraded) return null;
    const id = this.layerOf(p)?.id;
    if (!id) return null;
    if (this.actEnter?.layers.has(id)) return enterPose(this.actEnter, performance.now(), p.id);
    if (this.actExit?.layers.has(id)) return exitPose(this.actExit, performance.now(), p.id);
    return null;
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
    // 分镜演出（③入场/④出场）：水平位移（slide）直接改屏幕坐标，其余走 props 通道
    const pose = this.actFxPoseFor(p);
    let pos = dragged ?? s;
    if (pose?.dx) pos = { ...pos, x: pos.x + pose.dx };

    const a: AnimProps = this.propsFor(p, pose);
    // 标点级样式覆盖（笔记 `样式:` 块）：层样式是默认，笔记说了算
    const st = p.style;
    const baseColor = st?.color ?? this.colorOfPlace(p);
    // 图层不透明度（面板滑杆）× 动画不透明度
    const alpha = (isDragging ? 1 : a.opacity) * this.alphaOfPlace(p);
    // R2.0 灰雾量化：alpha 分桶（进截图 JSON 的 markers.alphaHist），
    // 早退之前先计数——「淡到看不见」的那批也要知道有多少
    const hist = this.lastMarkerInfo.alphaHist;
    hist[alpha < 0.02 ? 0 : alpha < 0.1 ? 1 : alpha < 0.28 ? 2 : alpha < 0.6 ? 3 : alpha < 0.9 ? 4 : 5]++;
    // 已经完全淡出就别画了，省下每帧几十次路径操作（R2.1：阈值 0.004 → 0.02，
    // 淡成 1% 的点本来就看不见，留着只是灰雾）
    if (alpha <= 0.02) return;

    // 涟漪：刚「发生」的点往外扩三圈，6 个世界年内衰减干净。
    // 图版导出是静态渲染，不要这东西（同一个年份出图必须一样）。
    if (!this.stillExport && this.year != null && p.start != null) {
      const age = this.year - p.start;
      if (age >= 0 && age <= 6) {
        const fresh = 1 - age / 6;
        const base = st?.size ?? this.layerOf(p)?.style.size ?? 6;
        const col = baseColor;
        ctx.save();
        for (let k = 0; k < 3; k++) {
          const t = Math.min(1, (age + k * 0.55) / 3.2);
          if (t >= 1) continue;
          const rr = base + 3 + t * (16 + base * 1.6);
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, rr, 0, Math.PI * 2);
          ctx.strokeStyle = this.hexA(col, 0.4 * (1 - t) * (0.35 + fresh * 0.65));
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // 图标：frontmatter 显式指定的永远生效；按图层推导的受设置开关控制
    const layerIcon = this.layerOf(p)?.icon;
    const iconName = p.icon && iconPath(p.icon)
      ? p.icon
      : layerIcon && iconPath(layerIcon)
        ? layerIcon
        : this.plugin.settings.markerIcons
          ? iconForLayer(p.layer)
          : "";

    const drew = drawMarker(ctx, {
      x: pos.x,
      y: pos.y,
      // 层样式优先（方案 B P0）→ 笔记覆盖块说了算（16/17 号大改）；缺省按类型自动配色
      color: desaturate(baseColor, a.saturate),
      alpha,
      // R6.5：球面上标记缩一档——球缘处一个点不该看着像一座城
      scale: a.scale * (this.globeActive ? 0.8 : 1),
      lift: a.lift,
      aura: a.aura,
      auraAlpha: a.auraAlpha,
      weight: p.weight ?? 1,
      shape: st?.shape ?? this.layerOf(p)?.style.shape,
      size: st?.size ?? this.layerOf(p)?.style.size,
      stroke: st?.stroke ?? this.layerOf(p)?.style.stroke,
      icon: iconName ? iconPath(iconName) : null,
      iconVb: iconName ? iconDef(iconName)?.vb : undefined,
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

  /** 连线草稿的橡皮筋：从起点到当前鼠标的虚线 + 端点高亮 */
  private drawRouteSketch(ctx: CanvasRenderingContext2D) {
    if (!this.routeSketch) return;
    const a = this.project(this.routeSketch.from);
    const m = this.routeSketch.mouse ?? a;
    ctx.save();
    ctx.strokeStyle = "rgba(59,130,246,0.9)";
    ctx.lineWidth = 2 * this.unit;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(59,130,246,0.9)";
    ctx.beginPath();
    ctx.arc(a.x, a.y, 4.5 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m.x, m.y, 3 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /** 演出薄雾：① 年代色调（早暖晚冷）② 停顿压暗。
   *  纯后期覆盖层，不参与任何数据计算；图版导出时整段跳过（要中性、要可复现）。 */
  private drawMood(ctx: CanvasRenderingContext2D) {
    // 图版（静态出图）要中性：同一年的图必须一个样。
    // 逐帧导出是动画，薄雾由年份唯一决定，留着不影响可复现。
    if (this.stillExport) return;
    const y = this.year;
    if (y == null || !this.timeMap) return;
    this.syncActBar();

    const hexRgb = (h: string): [number, number, number] | null => {
      const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
      return m ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)] : null;
    };

    let rgb: [number, number, number];
    let alpha = 0.18;
    if (this.acts.length) {
      // 按幕取色；幕开头 3 年内与上一幕过渡（没写色调的幕沿用默认暖→冷）
      let i = this.acts.findIndex((a) => y >= a.from - 1e-9 && y <= a.to + 1e-9);
      if (i < 0) i = Math.max(0, Math.min(this.acts.length - 1, this.acts.filter((a) => a.from <= y).length - 1));
      const cur = this.acts[i];
      const c2 = cur.tone ? hexRgb(cur.tone) : null;
      if (c2) {
        const prev = this.acts[i - 1];
        const c1 = prev?.tone ? hexRgb(prev.tone) : null;
        const t = prev && c1 ? clamp((y - cur.from) / 3, 0, 1) : 1;
        rgb = [
          Math.round(c1![0] + (c2[0] - c1![0]) * t),
          Math.round(c1![1] + (c2[1] - c1![1]) * t),
          Math.round(c1![2] + (c2[2] - c1![2]) * t),
        ];
      } else {
        const span = Math.max(1e-6, this.timeMap.max - this.timeMap.min);
        const t = clamp((y - this.timeMap.min) / span, 0, 1);
        rgb = [
          Math.round(214 + (120 - 214) * t),
          Math.round(168 + (148 - 168) * t),
          Math.round(108 + (186 - 108) * t),
        ];
      }
    } else {
      const span = Math.max(1e-6, this.timeMap.max - this.timeMap.min);
      const t = clamp((y - this.timeMap.min) / span, 0, 1);
      rgb = [
        Math.round(214 + (120 - 214) * t),
        Math.round(168 + (148 - 168) * t),
        Math.round(108 + (186 - 108) * t),
      ];
    }
    ctx.save();
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = alpha;
    ctx.fillStyle = `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.restore();

    // 停顿：压暗一档，给“停一拍”一个呼吸（只在真正播放时）
    const holding = this.timeMap.spec.holds.some((h) => Math.abs(h.year - y) < 0.02);
    if (holding && this.player?.playing) {
      ctx.save();
      ctx.fillStyle = "rgba(38,34,28,0.07)";
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.restore();
    }
  }

  /** 字幕条：当前幕名 + 年代区间。只在幕或年份（取整）变化时写 DOM，
   *  播放时每帧调用也不心疼。 */
  private syncActBar() {
    const el = this.actBarEl;
    if (!el) return;
    if (!this.acts.length || this.year == null) {
      if (!el.hasClass("is-hidden")) el.addClass("is-hidden");
      this.actBarKey = "";
      return;
    }
    const y = this.year;
    let i = this.acts.findIndex((a) => y >= a.from - 1e-9 && y <= a.to + 1e-9);
    if (i < 0) {
      // 幕与幕之间的空档：沿用上一幕（首幕之前用第一幕，末幕之后用最后一幕）
      i = this.acts.filter((a) => a.from <= y).length - 1;
      i = Math.max(0, Math.min(this.acts.length - 1, i));
    }
    const a = this.acts[i];
    const key = `${i}:${Math.round(y)}`;
    if (key === this.actBarKey) return;
    this.actBarKey = key;
    el.empty();
    el.createSpan({ cls: "fy-actbar-no", text: `第${CN[i] ?? i + 1}幕` });
    el.createSpan({ cls: "fy-actbar-name", text: a.name });
    el.createSpan({ cls: "fy-actbar-span", text: `${formatYear(a.from)} – ${formatYear(a.to)}` });
    el.createSpan({ cls: "fy-actbar-year", text: String(Math.round(y)) });
    el.removeClass("is-hidden");
  }

  private drawHud(ctx: CanvasRenderingContext2D) {
    this.drawRouteSketch(ctx);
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

      // Alt（或 ⌇ 连线模式）+ 标记 = 连线草稿（从此点拖到另一标记，松开弹新建路线）
      if (hit && (ev.altKey || this.connectMode)) {
        ev.preventDefault();
        ev.stopPropagation();
        this.connectMode = false;
        this.updateStatus(true);
        this.routeSketch = { from: hit, mouse: null };
        this.invalidate();
        return;
      }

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
      if (this.routeSketch) {
        this.routeSketch.mouse = { x: mx, y: my };
        this.invalidate();
        return;
      }

      if (!this.dragging) {
        // 悬停在标记上时给个抓手提示 + 标点预览卡（frontmatter `预览: 悬停`）
        const over = this.hitTest(mx, my);
        c.toggleClass("is-over-marker", !!over);
        this.updateCard(over);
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
      // 连线草稿收线：松手在另一个标记上 → 新建路线（两站已引用填好）
      if (this.routeSketch) {
        const rect = c.getBoundingClientRect();
        const to = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
        const from = this.routeSketch.from;
        this.routeSketch = null;
        this.invalidate();
        if (to && to.id !== from.id) {
          this.openNewRoute([
            { ref: from.title, label: from.label || from.title },
            { ref: to.title, label: to.label || to.title },
          ]);
        }
        return;
      }
      // 点选建线：标记 = 引用站，空白 = 坐标站
      if (this.stopsPick) {
        const rect = c.getBoundingClientRect();
        const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
        if (hit) {
          this.sketchStops!.push({ ref: hit.title, label: hit.label || hit.title });
        } else {
          const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
          if (p) {
            let lng = p.lng;
            let lat = p.lat;
            if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
            this.sketchStops!.push({ ref: undefined, label: `站${this.sketchStops!.length + 1}`, coord: [lat, lng] });
          }
        }
        const n = this.mapPickBarEl?.querySelector(".fy-pickbar-n");
        if (n) n.setText(String(this.sketchStops!.length));
        return;
      }
      // 地图点选模式（选位置/选站）：单击（没拖动）才触发
      if (this.mapPick) {
        const rect = c.getBoundingClientRect();
        const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
        if (p && !this.moved) {
          const cb = this.mapPick.cb;
          let lng = p.lng;
          let lat = p.lat;
          if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
          this.exitMapPick();
          cb(lng, lat);
        }
        return;
      }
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
      // 右键落在标点上 = 标点菜单（换层 / 建一个含它的新层）；
      // 落在空白处才是地图菜单（在此新建地点 / 复制坐标）
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
      if (hit) {
        this.showPlaceMenu(hit, ev);
        return;
      }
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

  // ---------- 标点预览卡（frontmatter `预览:` / `预览层级:`）----------
  /** 贴在标记上方的一张卡：标题 + 层级/年代 + 笔记开头。
   *  触发：`预览: 悬停` 鼠标压上去；`预览: 常显` 选中后一直挂着。
   *  门槛：`预览层级` 决定缩放到哪一级才显示（国 4 / 省 6.6 / 市 9）。 */
  private mcardEl?: HTMLElement;
  private mcardPlace: Place | null = null;
  private noteExcerpt = new Map<string, string>();

  private previewZoomOk(p: Place): boolean {
    const need = p.previewTier === "国" ? 4 : p.previewTier === "市" ? 9 : 6.6;
    return this.zoom >= need;
  }

  /** 谁该显示：悬停优先级最高，其次是「常显」且正被选中的那个 */
  private updateCard(hovered: Place | null) {
    const pinned =
      this.selected && this.selected.preview === "always" && this.previewZoomOk(this.selected)
        ? this.selected
        : null;
    const target = hovered && hovered.preview === "hover" && this.previewZoomOk(hovered) ? hovered : pinned;
    if (target) this.showCard(target);
    else this.hideCard();
  }

  private showCard(p: Place) {
    const el = this.ensureCard();
    const changed = this.mcardPlace?.path !== p.path || this.mcardPlace?.label !== p.label;
    this.mcardPlace = p;
    el.removeClass("is-hidden");
    if (changed) {
      el.empty();
      el.createDiv({ cls: "fy-mcard-title", text: p.label || p.title });
      const meta = el.createDiv({ cls: "fy-mcard-meta" });
      if (p.hierarchy) meta.createSpan({ text: p.hierarchy });
      const span = formatSpan(p.start, p.end);
      if (span) meta.createSpan({ cls: "fy-mcard-span", text: span });
      const body = el.createDiv({ cls: "fy-mcard-body", text: "…" });
      void this.loadExcerpt(p).then((txt) => {
        if (this.mcardPlace?.path === p.path) body.setText(txt || "（这篇笔记没有正文）");
      });
    }
    this.syncCardPosition();
  }

  private hideCard() {
    this.mcardPlace = null;
    this.mcardEl?.addClass("is-hidden");
  }

  /** 每帧重贴：底边中点压在标记上方 14px，上方放不下就翻到下面，横向夹在视口内 */
  private syncCardPosition() {
    const el = this.mcardEl;
    const p = this.mcardPlace;
    if (!el || !p || el.hasClass("is-hidden")) return;
    const s = this.project(p);
    if (!s || s.visible === false) {
      el.addClass("is-hidden");
      return;
    }
    const w = el.offsetWidth || 232;
    const h = el.offsetHeight || 80;
    const left = clamp(s.x - w / 2, 6, Math.max(6, this.w - w - 6));
    let top = s.y - h - 14;
    if (top < 6) top = s.y + 16;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  private ensureCard(): HTMLElement {
    if (!this.mcardEl) this.mcardEl = this.mapWrap.createDiv({ cls: "fy-mcard is-hidden" });
    return this.mcardEl;
  }

  /** 笔记开头当摘要：剥 frontmatter / 图片嵌入 / 链接语法，取前 160 字 */
  private async loadExcerpt(p: Place): Promise<string> {
    const hit = this.noteExcerpt.get(p.path);
    if (hit != null) return hit;
    let text = "";
    const f = this.app.vault.getAbstractFileByPath(p.path);
    if (f instanceof TFile) {
      try {
        const raw = await this.app.vault.cachedRead(f);
        text = raw
          .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
          .replace(/!\[\[[^\]]*\]\]/g, "")
          .replace(/\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_m, a, b) => (b || a))
          .replace(/^#{1,6}\s*/gm, "")
          .replace(/[*_`>]/g, "")
          .replace(/\n{2,}/g, "\n")
          .trim()
          .slice(0, 160);
      } catch {
        text = "";
      }
    }
    this.noteExcerpt.set(p.path, text);
    return text;
  }

  select(p: Place | null) {
    this.selected = p;
    this.invalidate();
    this.updateStatus();
    this.updateCard(null);
    // 预览浮窗/面板若开着，就地刷新内容
    this.refreshToolBody("preview");
    // 共享选中：点中一个标点 → 分组面板高亮它所在的组、路线面板高亮对应分节。
    // 点空白（p=null）不清分组选中——PS 里选着图层点画布空白，图层不会掉。
    if (p) {
      const l = this.layerOf(p);
      this.selectedRoutePath = null;
      this.updateStatus(true);
      this.selectedLayerId = l?.id ?? null;
      this.focusLayerScroll = true;
      this.renderLayers();
      this.refreshToolBody("props");
      this.refreshTracks();
    }
  }

  /** 选中一个分组：地图 / 分组 / 路线 / 属性 / 轨道 五处一起走 */
  private focusLayerId(id: string | null) {
    this.selectedLayerId = id;
    this.selectedRoutePath = null;
    this.focusLayerScroll = true;
    this.renderLayers();
    this.refreshToolBody("props");
    this.refreshTracks();
  }

  /** 选中一条路线：顺带选中它挂靠的组 */
  private focusRoutePath(r: FangyuRoute) {
    this.selectedRoutePath = r.path;
    const gl = this.plugin.settings.layers.find((l) => l.name === r.layer);
    this.selectedLayerId = gl?.id ?? null;
    this.focusLayerScroll = true;
    this.updateStatus(true);
    this.renderLayers();
    this.refreshToolBody("props");
    this.refreshTracks();
  }

  /** 选中层的名字（给路线面板的分节高亮用） */
  private selectedLayerName(): string {
    const l = this.plugin.settings.layers.find((x) => x.id === this.selectedLayerId);
    return l?.name ?? "";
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
      hierarchyLevels: this.hierarchyLevels(),
      ...this.iconOptsForModal(),
      onSubmit: (d) => {
        if (d.newLayerName) this.ensureLayerNamed(d.newLayerName);
        void this.createPlace(lat, lng, d);
      },
    }).open();
  }

  /** 库里已有的所属地分段（国/省/市），给弹窗做候选。按位置分桶，别串了级 */
  private hierarchyLevels(): [string[], string[], string[]] {
    const bucket: Array<Set<string>> = [new Set(), new Set(), new Set()];
    for (const p of this.plugin.index.places) {
      const parts = (p.hierarchy || "").split("/").map((x) => x.trim());
      parts.forEach((v, i) => {
        if (v && i < 3) bucket[i].add(v);
      });
    }
    return [ [...bucket[0]].sort(), [...bucket[1]].sort(), [...bucket[2]].sort() ];
  }

  /** 按名字取层，没有就建一个空的（弹窗里「＋ 新建图层」走这里） */
  private ensureLayerNamed(name: string): DockLayer | null {
    const s = this.plugin.settings;
    const hit = s.layers.find((l) => l.name === name);
    if (hit) return hit;
    if (!name.trim()) return null;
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
    void this.plugin.saveSettings();
    return l;
  }

  private async createPlace(lat: number, lng: number, d: NewPlaceData): Promise<string> {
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
    lines.push(`分组: ${d.layer}`);
    if (d.hierarchy) lines.push(`层级: ${d.hierarchy}`);
    if (d.exists) lines.push(`存在: ${d.exists}`);
    if (d.icon) lines.push(`图标: ${d.icon}`);
    if (d.preview) {
      lines.push(`预览: ${d.preview === "always" ? "常显" : "悬停"}`);
      lines.push(`预览层级: ${d.previewTier}`);
    }
    lines.push("---");
    // 正文（弹窗里写的描述 + [[引用]]）：有则写进 frontmatter 之后
    const body = (d.content ?? "").replace(/\s+$/, "");
    if (body) lines.push("", body);
    await this.app.vault.create(path, lines.join("\n"));

    await new Promise((r) => window.setTimeout(r, 260));
    await this.plugin.rebuildIndex();

    const created = this.plugin.index.places.find((p) => p.path === path);
    if (created) {
      this.select(created);
      this.animateTo({ lng: created.gLng, lat: created.gLat }, Math.max(this.zoom, 12), 320);
    }
    new Notice("已创建：" + path);
    return path;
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
    fyDiag.setWorld++;
    trace("setWorld", id);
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

  /** 世界底图精度随缩放同步：z≥WORLD_HIRES_ZOOM 换 10m，低于（滞回）回 110m。
   *
   *  每帧调一次，同步时只比较一次 precision，零开销；切换本身是异步加载，
   *  落地后 invalidate 补一帧。图版导出期间跳过——导出自己临时换 10m、
   *  结束时按「屏幕此刻在用什么」还原（见 exportPlate 里的注释）。 */
  private async syncWorldPrecision() {
    fyDiag.syncPrec++;
    trace("syncPrec", `zoom=${this.zoom.toFixed(2)}`);
    if (this.renderingPlate || this.stillExport) return;
    if (this.currentWorld || this.basemap !== "outline") return;
    const want10 = this.zoom >= WORLD_HIRES_ZOOM;
    const have10 = this.world?.precision === 10;
    if (want10 === have10) return;
    fyDiag.syncPrecLoad++;
    trace("syncPrecLoad", `want10=${want10} have10=${have10}`);
    if (want10) {
      if (this.worldHiresLoading) return;
      // 失败冷却 10s：加载失败返回 null 时不能每帧重试
      if (this.worldHiresFailAt && performance.now() - this.worldHiresFailAt < 10000) return;
      this.worldHiresLoading = true;
      try {
        const w10 = await loadWorldOutline(this.app, 10);
        // 等待期间用户可能已经缩回去（滞回下沿），别把 10m 硬塞给低缩放帧
        if (w10 && this.zoom >= WORLD_HIRES_ZOOM - WORLD_HIRES_HYST) {
          this.world = w10;
          this.worldHiresFailAt = 0;
          this.invalidate();
        } else if (!w10) {
          this.worldHiresFailAt = performance.now();
        }
      } finally {
        this.worldHiresLoading = false;
      }
    } else {
      // 缩回低缩放：换回 110m。同样要失败冷却 + 只警告一次——
      // 文件缺失时每帧重试（parse 5MB 的 try/catch）会把主线程拖死
      if (this.worldLowLoading) return;
      if (this.worldLowFailAt && performance.now() - this.worldLowFailAt < 10000) return;
      this.worldLowLoading = true;
      try {
        const w110 = await loadWorldOutline(this.app, 110);
        if (this.zoom < WORLD_HIRES_ZOOM - WORLD_HIRES_HYST && w110) {
          this.world = w110;
          this.worldLowFailAt = 0;
          // 10m 缓存扔掉：常驻会让 GC 抖动（图版导出需要时自己会再要）
          dropWorldOutline(10);
          this.invalidate();
        } else if (!w110) {
          this.worldLowFailAt = performance.now();
          if (!this.worldLowWarned) {
            this.worldLowWarned = true;
            new Notice("方舆：缺少 110m 世界底图（world-outline.json），已保持当前精度");
          }
        }
      } finally {
        this.worldLowLoading = false;
      }
    }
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
    trace("fitToFocus", `country=${this.plugin.settings.focus.country || "-"}`);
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
    this.tracks?.syncPlayhead();
    if (y != null && this.player) this.player.seek(y, true);
    if (y != null) this.applyCamera(y);
    if (this.timeRange && y != null) this.timeRange.value = String(y);
    // 分镜：镜头关键帧之后再切幕——幕的取景是“这一幕的机位”，覆盖运镜采样
    this.syncAct(y);
    this.syncTimeBar();
    this.invalidate();
  }

  // ---------- 分镜引擎（2026-10-25 批次②）：播放/拖动进幕区间 = 自动切幕 ----------

  /** 演出记录过期即清（播放/拖动驱动的帧也要走这里，不能只靠自驱 rAF） */
  private tickActFx() {
    const nowMs = performance.now();
    if (this.actEnter && !poseLive(this.actEnter, nowMs)) this.actEnter = null;
    if (this.actExit && !exitPoseLive(this.actExit, nowMs)) this.actExit = null;
  }

  /** 演出驱动（③/④）：入场/出场窗口内每帧重绘，结束自停。
   *  失活即停——后台 leaf 的 rAF 不许同步重绘（2026-10-25 卡死根因）；
   *  恢复激活后的下一次 invalidate 会重估姿势，不用补帧 */
  private driveActFx() {
    if (this.actFxRaf) return;
    const step = () => {
      this.actFxRaf = 0;
      if (!this.isViewActive()) return;
      const now = performance.now();
      if (this.actEnter && !poseLive(this.actEnter, now)) this.actEnter = null;
      if (this.actExit && !exitPoseLive(this.actExit, now)) this.actExit = null;
      const live = poseLive(this.actEnter, now) || exitPoseLive(this.actExit, now);
      this.invalidate();
      if (live) this.actFxRaf = requestAnimationFrame(step);
    };
    this.actFxRaf = requestAnimationFrame(step);
  }

  /** 找 y 落在哪一幕（区间可重叠，取列表中最后一个 = 后写的优先）。
   *  与当前幕相同 / 无激活幕 / y 为空 = 不动。 */
  private syncAct(y: number | null) {
    const acts = this.plugin.index.tempo?.acts ?? [];
    if (!acts.length || y == null) return;
    let act: Act | null = null;
    for (const a of acts) if (y >= a.from && y < a.to) act = a;
    if (!act || act === this.activeAct) return;
    this.activeAct = act;
    this.applyAct(act);
  }

  /** 幕的层字段 → 层 id（层名优先、id 兜底，运行时映射）。
   *  全没匹配返回 null = 不接管显隐——手滑写错层名会把地图清空，那不如不动 */
  private resolveActLayers(act: Act): string[] | null {
    if (!act.layers?.length) return null;
    const s = this.plugin.settings;
    const ids: string[] = [];
    for (const x of act.layers) {
      const hit = s.layers.find((l) => l.name === x || l.id === x);
      if (hit) ids.push(hit.id);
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
    const s = this.plugin.settings;
    const ids = this.resolveActLayers(act);
    if (ids) {
      const before = new Set(s.layers.filter((l) => !l.hidden).map((l) => l.id));
      for (const l of s.layers) l.hidden = !ids.includes(l.id);
      const entered = ids.filter((id) => !before.has(id));
      // 演出只上屏幕：导出（图版/帧序列）与降级模式下层显隐瞬时切换，可复现优先
      const liveFx = !this.stillExport && !this.exportingFrames && !this.player?.degraded;
      if (entered.length && liveFx) {
        this.actEnter = { at: performance.now(), fx: act.enter ?? "fade", layers: new Set(entered) };
      }
      // ④ 退场：这轮被收掉的层——hidden 已落，但出场窗口内 visiblePlaces 豁免，
      // 让它们在画上淡出下沉，窗口过了才真的不画
      const exited = [...before].filter((id) => !ids.includes(id));
      if (exited.length && liveFx) {
        this.actExit = { at: performance.now(), layers: new Set(exited) };
      }
      if (liveFx && (entered.length || exited.length)) this.driveActFx();
    }
    if (act.focusText !== undefined) s.focus = this.resolveActFocus(act.focusText);
    trace("applyAct", `${act.name} enter=${act.enter ?? "-"}`);
    // 保存 → 视图刷新链（saveSettings → refreshViews → refresh → fitToFocus）会重取景，
    // **在它之后**再落镜头，幕的取景才是最终权威（2026-10-25 实测：顺序反了
    // 会被刷新链的取景覆盖，幕写的缩放根本落不了地）
    void this.plugin.saveSettings();
    this.renderLayers();
    this.updateStatus();
    if (act.view) this.animateTo({ lng: act.view.lng, lat: act.view.lat }, act.view.zoom, 420);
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
  async exportPlate(opts: { year?: number; title?: string; dir?: string; comp?: LayerComp } = {}): Promise<string> {
    const st = this.plugin.settings;
    // 图层复合（Ⅲ-b）：导出前应用复合状态（显隐/聚焦/取景），导完还原——
    // 设定集生产线：批量命令按 comps 循环，每张图 = 一个预设视角
    const comp = opts.comp ?? null;
    let compSnap: { hidden: Map<string, boolean>; focus: { country: string; admin1: string } } | null = null;
    if (comp) {
      compSnap = {
        hidden: new Map(st.layers.map((l) => [l.id, l.hidden])),
        focus: { ...st.focus },
      };
      this.applyCompState(comp);
    }
    // 简图模式：等轮廓就绪，否则图版里只有"加载中"
    // （要在排版之前等：全国图版要不要转横版，取决于当前是不是在看全国）
    if (!this.currentWorld && this.basemap === "outline" && !this.outline) {
      await this.ensureOutline();
    }
    // 全国图版自动横版：中国是横向的，A4 竖版上下会空掉一半。
    // 场景图版仍按用户设置（设定集多为竖版）。
    // 聚焦态不算全国图版——它按用户设置定向（聚焦对象形状各异，见下面取景分支）。
    const focus = this.plugin.settings.focus;
    const hasFocus = !!(focus.country || focus.admin1);
    const national =
      !this.plugin.index.scope && !this.currentWorld && this.basemap === "outline" && !hasFocus;
    const { W, H, M, mapX, mapY, mapW, mapH } = plateLayout({
      portrait: national ? false : !st.plateLandscape,
      legend: st.plateLegend,
    });
    // 批量导出按给定年份出图；画完必须还原，不能把屏幕上的时间轴带走。
    // 复合路径：comp.year ?? null（null = 全部年代，注意 ?? 会把 null 当缺省——这里显式判）
    const year = comp ? comp.year ?? null : opts.year ?? this.year;
    const savedYear = this.year;
    if (comp || opts.year !== undefined) this.year = year;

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
    // 图版换 10m 底图（全量 land，不是屏幕档）。屏幕视图现在 z≥4.8 本来就在
    // 10m 上（syncWorldPrecision），导出直接复用同一份缓存，导完照常还原；
    // 屏幕在 110m 档（低缩放）时导出临时拉起 10m、用完即扔。
    //
    // **还原不能靠 saveWorld**：saveWorld 采集的是「此刻的 this.world」，而导出
    // 过程中 ensureWorld() 可能已经把 10m 写进了 this.world（踩过：导出一次后
    // 屏幕底图永久变成 10m，此后每帧都在 trace 5311 个环）。导出前先把屏幕
    // 正在用的实例存进 screenWorld，导完按它还原（syncWorldPrecision 在导出
    // 期间被 renderingPlate/stillExport 拦住，不会中途改 this.world）。
    const hiRes = await loadWorldOutline(this.app, 10);
    const screenWorld = this.world;
    if (hiRes) this.world = hiRes;

    // 图版取景：优先按「全部可见地点」的范围框，这样同一场景的每一张图版
    // 尺度完全一致，横排拼进设定集不会一张大一张小；一个点都没有才退回整张轮廓
    // （轮廓含南海诸岛，纵向会被拉长，画面会空掉一半）。
    // 有范围（场景）时按点取景，一张图版画一个图志；
    // 全库图版按国界取景——按点取景会把新疆、西藏裁在画外，标题还写着「中国」。
    // **聚焦态（2026-10-25 修）**：聚焦某国/省时图版取景跟随聚焦。原来聚焦态
    // 仍走 national 分支按中国 boundsMain 取景，而聚焦态底图只画聚焦对象——
    // 出来的图版「整幅是海，聚焦对象在画外」（13 号文档记录的缺陷）。
    // fitToFocus 已处理全部聚焦分支：外国=主集群（跨日界/海外属地都对）、
    // 中国省=省界 box、外国一级区=该区 box。
    const vis = this.visiblePlaces();
    if (comp) {
      // 复合路径（Ⅲ-b）：状态已在函数头 applyCompState 应用。取景分两种：
      // 存了 view 的复合 = 直接用它（applyCompState 已落位 center/zoom，那是用户
      // 当时手动调过的画面）；没存 view 的才按聚焦取景（同 hasFocus 分支的数据就绪逻辑）
      if (!comp.view) {
        if (focus.country && focus.country !== "中国") {
          if (!this.world) await this.ensureWorld();
          if (focus.admin1 && focus.admin1 !== "全部" && !this.worldAdmin1) {
            await this.ensureWorldAdmin1();
          }
        } else if (!this.outline) {
          await this.ensureOutline();
        }
        this.fitToFocus();
      }
    } else if (hasFocus) {
      // 数据就绪再取景：fitToFocus 数据没到位会静默 return，取景就留在原处
      if (focus.country && focus.country !== "中国") {
        if (!this.world) await this.ensureWorld();
        if (focus.admin1 && focus.admin1 !== "全部" && !this.worldAdmin1) {
          await this.ensureWorldAdmin1();
        }
      } else if (!this.outline) {
        await this.ensureOutline();
      }
      this.fitToFocus();
    } else if (national && this.outline) {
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
    // 还原屏幕底图：导出前屏幕用的什么就回什么（syncWorldPrecision 每帧会纠偏，
    // 这里直接还原少一次重载）。10m 缓存只在屏幕不在用的时候扔——z≥4.8 的屏幕
    // 本来就该驻在 10m 上，扔了下一帧又得重新 parse 5MB JSON
    if (screenWorld?.precision === 10) {
      this.world = screenWorld;
    } else {
      const restored = await loadWorldOutline(this.app, 110);
      this.world = restored ?? screenWorld;
      dropWorldOutline(10);
    }
    this.center = saveCenter;
    this.zoom = saveZoom;
    // 还原复合前的层显隐与聚焦（相机/年份在上面已还原）——导出是「借状态」，
    // 不能把用户屏幕上的显隐/聚焦带走
    if (compSnap) {
      for (const l of st.layers) l.hidden = compSnap.hidden.get(l.id) ?? false;
      st.focus = compSnap.focus;
      void this.plugin.saveSettings();
    }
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
    // 标题链：用户指定 > 复合名 > 图片世界 > 聚焦对象（国/省）> 中国。
    // 复合名排第二——按 comps 批量导出时每张图的标题就是复合名（设定集分册名）
    const focusName = focus.country
      ? (focus.country === "中国" ? "中国" : countryZh(focus.country)) +
        (focus.admin1 && focus.admin1 !== "全部" ? `·${focus.admin1}` : "")
      : "";
    const title = opts.title || comp?.name || this.currentWorld || focusName || "中国";
    p.textAlign = "left";
    p.textBaseline = "alphabetic";
    p.fillStyle = "#2f2b25";
    p.font = `500 54px ${serif}`;
    p.fillText(title, M, M + 62);

    // 「存 N 处」按**画面上真有的**算：复合路径下隐藏层的点不画，别报进来
    // （图例画的是可见层，副标题报全库存会自相矛盾）
    const n = vis
      .filter((p) => (year == null || this.aliveAt(p, year)) && (!comp || !this.layerHiddenOf(p)))
      .length;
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
    if (comp || opts.year !== undefined) {
      this.year = savedYear;
      this.syncTimeBar();
      this.invalidate();
    }
    return path;
  }

  /**
   * 批量导出图版：两套输入——
   *  `comps: true`（Ⅲ-b）：按 settings.layerComps 循环，每个复合一张图
   *   （标题=复合名、层显隐/聚焦/取景/年份全按复合）——**设定集生产线**；
   *  否则按场景笔记 `图版:` 的年份循环（同一取景只换年代）。
   *
   * 版式由 plateLayout 固定，所以一组图拼进设定集时尺度和图例是对齐的。
   */
  async exportPlateBatch(opts: { years?: number[]; title?: string; comps?: boolean } = {}): Promise<string> {
    if (opts.comps) {
      const cs = this.plugin.settings.layerComps ?? [];
      if (!cs.length) {
        new Notice("方舆：还没有图层复合——在图层面板底部「复合」行点 ＋ 存一个");
        throw new Error("方舆：layerComps 为空");
      }
      const base = (this.plugin.settings.screenshotFolder || "工作区").replace(/\/$/, "");
      const dir = `${base ? base + "/" : ""}方舆图版-${safeFileName(opts.title || "设定集")}-${stampNow()}`;
      const saved = this.year;
      let done = 0;
      try {
        for (const c of cs) {
          await this.exportPlate({ comp: c, dir });
          done++;
          this.hudEl?.setText(`图版 ${done}/${cs.length} · ${c.name}`);
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      } finally {
        this.year = saved;
        this.syncTimeBar();
        this.invalidate();
      }
      new Notice(`方舆：已按 ${done} 个复合导出图版 → ${dir}`);
      return dir;
    }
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
