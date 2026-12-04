import { ItemView, MarkdownRenderer, Menu, Modal, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";
import { FangyuRoute, Place, ROUTE_PRESETS, routeColorOf, routeStopSlots } from "../index/placeIndex";
import { clashOf, parseEngagements } from "../index/engagements";
import { isShadowRoute, shadowRoutesOf } from "../show/routeShadow";
import { textAtYear } from "../index/datedText";
import { nameInTimeline } from "../index/placeTimeline";
import { activeEffectOf, effectsOfPlace, fxOfEffect } from "../index/placeEffects";
import { routeBrushById } from "../index/routeBrushes";
import type { PlaceStyle } from "../index/placeIndex";
import { setSegStyle } from "../index/styleBlock";
import type { PlaceAppearanceOp } from "../write/placeAppearance";
import { writePlaceAppearance, applyPlaceAppearance } from "../write/placeAppearance";
import { writeEarthPoints, readEarthSnapshot, parseEarthBody } from "../store/earthWriter";
import { EARTH_PATH } from "../store/earthStore";
import { createNoteBackup } from "../store/noteBackup";
import { formatTagField } from "../index/placeFieldsEdit";
import { effectFieldLines } from "../index/placeEffects";
import type { Act, CameraClip, Engagement, EngagementSide, PlaceFx, PlaceKeyframe } from "../core/scene/types";
import type { DeepLinkCenter } from "../core/deepLink";
import { clamp, easeInOut, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../geo/mercator";
import { deltaLng, wrapLng } from "../geo/wrap";
import { gcj02ToWgs84, wgs84ToGcj02 } from "../geo/gcj02";
import { gcAngleDeg, gcPointAt } from "../geo/greatcircle";
import { slicePolyline } from "../geo/polyline";
// 16 号批 3：播放控件与年份框的共用组件（时间条与演出台头部同源）
import { buildYearField, type YearField } from "../ui/transport";
import { AMAP_PROVIDER, TileLayer } from "./tileLayer";
import { NewPlaceData } from "../ui/newPlaceModal";
import { PickPlacesModal } from "../ui/pickPlacesModal";
import { startNewPlaceFlow, type NewPlaceFlowHost } from "../ui/newPlaceFlow";
import { patchListItemField, setTopField } from "../batch/patchNotes";
import { NewIconModal } from "../ui/newIconModal";
import { IconPickerModal } from "../ui/iconPickerModal";
import { moveListBlockItem, setFieldBlock, setFieldLine } from "../ai/extract";
import {
  createNote,
  ensureFolder,
  joinNotePath,
  patchNote,
  placeNoteLines,
  safeNoteName,
  showNoteLines,
  uniqueNotePath,
  writeNoteRaw,
  yamlQuote,
  type PatchOutcome,
} from "../write/noteWrite";
import { NewRouteModal, SketchStop, routeNoteYaml } from "../ui/newRouteModal";
import { fmtInterval } from "../ui/timeTracks";
import { ShowEditor, ShowData, ShowLayerInfo } from "../ui/showEditor";
import { TextEditOverlay } from "../ui/textEditOverlay";
import type { TextMaterial } from "../core/scene/types";
import { keyframeBlockLines, KEYFRAME_KEYS } from "../show/keyframes";
import { sampleClipKeys, toClipKeys } from "../show/clipKeys";
import { newSkeletonId } from "../show/routeHealth";
import { routeMaterialVisibility, showGatesSkeletons, skeletonKey } from "../show/routeMaterials";
import {
  activeDrawPreset, anchorsOf, captureVias, cloneStudio, defaultAnimWindow, defaultSkins, drawPathVisible, emptyRouteStudio,
  enterRouteDraw, exitRouteDraw, inYearWindow, nearestSnapIndex, newRouteSkeleton, presetOf,
  replaceStudio, routeStudioOf, sampledByCurve, shapedByCurve, skeletonYearWindow, snapVias, studioForSave,
  stripStaleDrawPreset, withSketchEndpoints, type RoutePoint, type RouteSkeleton, type RouteStudioData,
} from "../show/routeStudioModel";
import { layoutText, textPaintOf } from "../show/textLayout";
import { parseLanes } from "../core/scene/lanes";
import { checkHealth, type HealthItem, type HealthReport } from "../show/health";
import { buildAuditReport } from "../show/auditReport";
import { buildAgentIndex } from "../show/agentIndex";
import { HealthModal } from "../ui/healthModal";
import { AtlasSwitcherModal } from "../ui/atlasSwitcher";
import { AtlasEditorModal } from "../ui/atlasEditor";
import { SYSTEM_ATLAS_ID } from "../store/atlasStore";
import {
  DockLayer,
  LEVEL_AVAILABLE,
  LEVEL_LABELS,
  type ViewBookmark,
} from "../settings";
import { BookmarkManagerModal, BookmarkNameModal } from "../ui/bookmarkModal";
import { isRouteLocked, layerMatches, resolveLayerOf, routeLayerOf } from "./layers";
import { BOUNDARY_PREFETCH_ZOOM, LOD_COUNTRY_PX, LOD_POINT_BUDGET, MIN_COUNTRY_LABEL_PX, WORLD_LOD_MAX_ZOOM, ZOOM_LOD, boundaryLevelsAt, boundaryTierAt, landPrecision, terrainComfortFactor, terrainDetailAlpha } from "./lod";
import {
  GRID_COARSE,
  GRID_FINE,
  LAND,
  PAPER,
  RIM,
  SEA,
  applyPaletteTheme,
  labelText,
  paletteTheme,
} from "./palette";
import { lineUnit } from "./units";
import { advanceFlowPhase, bboxOnScreen, flowShouldRun } from "./flowGate";
import { loadOutline, Outline } from "./outline";
import { WorldAdmin1, WorldAdmin1Area, WorldAdmin1Country, WorldOutline, admin1AreaPath, loadWorldAdmin1, loadWorldOutline } from "./worldOutline";
import { SmallCountry, loadSmallCountries } from "./smallCountries";
import { FOREIGN_ADMIN2_MAX_COUNTRIES, FOREIGN_ADMIN2_MIN_COUNTRY_PX, WorldAdmin2, loadWorldAdmin2 } from "./worldAdmin2";
import { visibleAdmin1Countries } from "./admin1";
import { countryZh } from "./countryNames";
import { Admin2Data, Admin3Block, AdminUnit, loadChinaAdmin2, loadChinaAdmin3 } from "./remoteOutline";
import { mergeStack, MARKER_BASE } from "./stack";
import { withAlpha } from "../util/color";
import {
  GlobeCam,
  clipPolylineToDisk,
  globeBoxOnScreen,
  globeProject,
  globeRadius,
  globeUnproject,
  shouldUseGlobe,
  traceGlobeRing,
} from "./globe";
import {
  GLOBE_CAMERA_DISTANCE,
  anchorOrientation,
  basisFromQuaternion,
  orientationFromGeo,
  projectionScale,
  qNormalize,
  qSlerp,
  rollOrientation,
  trackballRotate,
  vectorGeo,
  type GlobeQuaternion,
} from "./globeOrientation";
import { trace } from "../util/diagTrace";
import { customIconList, iconDef, iconLabel, iconNamesAll, setCustomIcons } from "./icons";
import { renderGlobe } from "./render/globeRender";
import { renderFlat } from "./render/flatRender";
import { renderTiles, renderWorldImage, tierForZoom, tierForZoomBiased } from "./render/tiles";
import {
  LabelRenderCtx,
  renderChinaAdmin2Labels,
  renderChinaAdmin3Labels,
  renderCountryLabels,
  renderForeignLabels,
  renderGraticule,
  renderProvinceLabels,
  renderRegionLabels,
  renderScaleBar,
  renderWorldForeignAdmin2Labels,
  renderWorldForeignLabels,
} from "./render/labels";
import { scaleBarMetrics } from "./overlay";
import { MarksRenderCtx, markerIconName, renderMarkers, renderPoint } from "./render/marks";
import {
  PlaceLabel,
  PlaceLabelCtx,
  paintPlaceLabels,
  planPlaceLabels,
} from "./render/placeLabels";
import { MarkerFeedback } from "./feedback";
import { FEEDBACK, HOVER_RING_RATIO, MARKER, SPIDER, markerGeometry, markerTierFor, type FeedbackLevel } from "./markerSpec";
import { StatusBar, StatusBarModel } from "../ui/statusBar";
import { GlobeRollControls } from "./globeRollControls";
import { FocusModal } from "../ui/focusModal";
import { ToolDock } from "../ui/toolDock";
import { LoadingScreen, takeLoadMode } from "../ui/loadingScreen";
import { FirstRunTour } from "../ui/firstRunTour";
import type { DockHost } from "../ui/toolDock";
import { StyleBarCtx, renderStyleBar, renderMultiActions } from "../ui/styleBar";
import { LayerPanel, LayerPanelHost } from "../ui/layerPanel";
import { PropsPanel, PropsPanelHost, type PlaceFieldEdit } from "../ui/propsPanel";
import { LAYER_PALETTE, LAYER_PALETTE_BLUEPRINT } from "../ui/palette";
import {
  RoutesRenderCtx,
  RoutesScreenPoint,
  buildRouteGeometry,
  buildRouteScreenPoints,
  renderEngagements,
  renderRoute,
  renderRoutes,
} from "./render/routes";
import { VisibleCache, type VisibleKey } from "./render/visibleCache";
import { subsOf } from "./render/routeClip";
import { drawRouteFlow, drawRouteTexture } from "./render/routeEffects";
import { ghostPlaces, ghostRoutes } from "./render/timeGhost";
import { isTerrainSetMeta, isTerrainTileSet, type TerrainLayer } from "./render/terrain";
import { isCubeManifest, type GlobeTerrainLayer } from "./render/cubeTerrain";
import { CubeTerrainStore } from "./cubeTerrainTiles";
import {
  TerrainTileStore,
  pickTerrainDensity,
  terrainDensity,
  tileFade,
  type TerrainTileSource,
} from "./terrainTiles";
import { terrainPackSources } from "./terrainPack";
import { releaseTerrainGLBase, releaseTerrainGLTile } from "./render/globeTerrainGL";
import { oceanFillStyle } from "./render/ocean";
import { insetRect } from "./inset";
import {
  buildPeriodScale,
  clampHistoryYear,
  periodAt,
  diffKeyframes,
  ghostFeaturesOf,
  historyFeatureNameAt,
  historyScopeOf,
  historyYearLabel,
  isHistoryPack,
  keyframeYearForPeriod,
  nextKeyframe,
  playStartIndex,
  prevKeyframe,
  resolveKeyframe,
  type HistoryFeature,
  type HistoryKeyframe,
  type HistoryPack,
  type HistoryScope,
} from "../history/pack";
import { maskStrokesFor, pushMaskPoint, sanitizeMasks, type HistoryMaskStroke } from "../history/mask";
import { HistoryColorModal } from "../ui/historyColors";
import { openHistoryEvents } from "../ui/historyEvents";
import { Interaction, InteractionHost } from "./interaction";
import { SceneRuntime, SceneRuntimeHost } from "./sceneRuntime";
import { compactLanes, flattenLanes, normalizeLaneKeys, normalizeStoryLanes } from "../core/scene/lanes";
import { showClipRanges } from "../store/showStore";
import { clipRangeOf, effectiveRange, effectiveRangeAt, effectiveSpans } from "../show/effectiveRange";
import type { RangeV1 } from "../core/schema/types";
import { Exporters, ExportHost } from "../export/exporters";
import { ShowAudio, SOUND_KIND_PRIORITY, type AmbienceKind, type SoundCue, type SoundCueKind } from "../audio/showAudio";
import { buildFxPlan, type FxPlan } from "./fx";
import type { FxHost, PixiFx } from "./pixiFx";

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
  /** 流动循环真正的 rAF 回调次数：门控测试就靠它看「有没有空转」 */
  flowTick: number;
} = {
  invalidate: 0, syncDraw: 0, lastSyncDrawAt: 0,
  draw: 0, drawMsMax: 0, lastDrawAt: 0,
  resize: 0, resizeZero: 0, onResize: 0, ro: 0,
  ensureSize: 0,
  syncPrec: 0, syncPrecLoad: 0,
  refresh: 0, setWorld: 0, fit: 0, animate: 0,
  flowTick: 0,
};
if (typeof window !== "undefined") (window as any).__fyDiag = fyDiag;
import { rewriteCoord } from "../index/coordWrite";
import { writePlaceCoord, writePlaceFields, writePlaceLook, readEarthLook, lookFromOp, findEarthPointId, ensureEarthPointForPlace } from "../write/placeCoordWrite";
import { earthPointForNewPlace } from "../store/earthStore";
import { ensureEarthPointForNote } from "../store/earthWriter";
import { DEFAULT_RATE, TimeMap } from "../core/anim/timeMap";
import { Player } from "../anim/player";
import { EaseName } from "../core/anim/ease";
import { EnterFx, EnterPose, enterPose, exitPose, withPose, EXIT_TOTAL } from "../anim/enter";
import {
  AnimProps,
  CompiledTrack,
  NEUTRAL,
  blend,
  compileTrack,
  presenceTrack,
  presenceTrackSpans,
  pulseTrack,
  sampleTrack,
} from "../core/anim/track";
import { aliveInSpans, formatSpan, formatYear, formatYearShort, inSpans, isMultiLife, parseExistSpans, spanEnvelope, type YearSpan } from "../core/geo/year";
import type FangyuPlugin from "../main";

export const VIEW_TYPE_FANGYU_MAP = "fangyu-map-view";

/** 当前图层配色：屏幕固定使用蓝图配色，旧图版兼容 classic。 */
const layerPalette = () => {
  const t = paletteTheme();
  return t === "blueprint" ? LAYER_PALETTE_BLUEPRINT : LAYER_PALETTE;
};

/** 消失后留一抹灰影，而不是彻底消失——历史不该被擦掉 */
const GHOST_ALPHA = 0.16;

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
/** 图层面板悬停隔离时，非目标层的透明度 */
const HOVER_DIM = 0.2;

/** 游标积木：沙漏阶梯几何（真实 px，与 styles.css 的 .fy-timebar-axis clip-path 同一组数）。
 *  X/Y 为累计端点；改阶梯必须两处同步。 */
const CURSOR_BLK_ROWS = 18;
const CURSOR_BLK_W = 5;
const CURSOR_AXIS_H = 19;
/** 积木行覆盖游标本体（18px 高，在 19px 轴里上下各留 0.5px），不是覆盖整条轴 */
const CURSOR_BLK_TOP = 0.5;
const CURSOR_STAIR_X = [0, 4, 7.52, 10.53, 12.98, 14.84, 15.98, 15.98];
const CURSOR_STAIR_Y = [0, 2.96, 5.25, 6.93, 8.05, 8.68, 8.92, 10.08];

/** 某一行 y 中心处，沙漏阶梯的内收宽度。上下两半镜像，腰部最深。 */
function cursorStairInset(y: number): number {
  const x = CURSOR_STAIR_X;
  const ys = CURSOR_STAIR_Y;
  const n = x.length - 1;
  if (y <= ys[1]) return x[0];
  for (let i = 1; i < n; i++) if (y <= ys[i + 1]) return x[i];
  const yy = CURSOR_AXIS_H - y;
  for (let i = 0; i < n; i++) if (yy <= ys[i + 1]) return x[i];
  return x[n - 1];
}

/** 两控件组贴近时的最小间距：0 = 刚好贴边 */
const TIME_GROUP_GAP = 0;

/** 两组贴边时的内缩（px）：控件组外缘与画框内缘的距离。
 *  以前这里是写死的横移量（left -14 / right -1），按当时字号和按钮宽度算的，
 *  字体或按钮一变就偏；现在由 snapTimeGroupsToEdges() 按画框实时算。 */
const TIME_GROUP_EDGE_INSET = 6;

/** 年份框测宽用的离屏 canvas（复用，避免每次同步都 new） */
let fitYearFieldCanvasCache: HTMLCanvasElement | null = null;
function fitYearFieldCanvas(): HTMLCanvasElement {
  if (!fitYearFieldCanvasCache) fitYearFieldCanvasCache = document.createElement("canvas");
  return fitYearFieldCanvasCache;
}

/** 错峰延迟：腰部先卡、两端后卡；离腰部越远越晚，最多 96ms */
function cursorStaggerDelay(i: number): number {
  const mid = (CURSOR_BLK_ROWS - 1) / 2;
  return Math.round((Math.abs(i - mid) / mid) * 96);
}

export interface MapDeepLinkTarget {
  year?: number | null;
  place?: Place | null;
  center?: DeepLinkCenter | null;
  zoom?: number | null;
}

export class FangyuMapView extends ItemView {
  plugin: FangyuPlugin;

  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private mapWrap!: HTMLElement;
  private layersEl!: HTMLElement;
  /** 图层面板的顶部属性条（角色 + 不透明度，占 PS 混合模式的位置）——不随列表滚动 */
  private layersTopEl!: HTMLElement;
  /** 图层面板底部图标条（PS 式：fx / 新建 / 引入标点 / 新建标点 / 删除）——不随列表滚动 */
  private layersBarEl!: HTMLElement;
  private previewEl!: HTMLElement;
  private hudEl!: HTMLElement;
  private hudScaleEl!: HTMLElement;
  private hudScaleTrack!: HTMLElement;
  private hudScaleLabel!: HTMLElement;
  private globeRollControls?: GlobeRollControls;
  private hudZoomEl!: HTMLElement;
  private hudMsgEl!: HTMLElement;
  /** 拖动/导出时的临时读数；有值时整块 HUD 换成消息，松开/结束后还原 */
  private hudMsg: string | null = null;
  private hudScaleW = "";
  private hudScaleText = "";
  private hudZoomText = "";
  private loadScreen?: LoadingScreen;

  /** PS 式面板 dock：图标栏 + 面板堆栈 */
  /** 顶部状态栏（纯状态显示：视图 / 年份 / 开关 / 选中元素） */
  private statusBar?: StatusBar;
  /** 连线/点选模式下悬停的标记：画布候选环 + 顶部提示条都读它 */
  private hoverPlace: Place | null = null;
  /** 标点交互反馈（悬停/按下两条渐变轨）。onFrame 只要 invalidate 就够——
   *  进度自己会在一帧帧里走完，走完就停 rAF。 */
  private feedback = new MarkerFeedback(() => this.invalidate());
  /** 聚合态散开：当前摊开的那一组的段名（null = 没有）。
   *  位置不存这里——每帧由渲染侧算好写进 spiderItems，命中与注记都读它。 */
  private spiderKey: string | null = null;
  private spiderItems: Array<{ place: Place; x: number; y: number }> = [];
  /** 连线草稿/绘制态提示条（顶部；不参与点击） */
  private connectBarEl?: HTMLElement;
  private connectBarKey = "";
  /** 面板多选（Shift/Ctrl+点击）：行 id 集合（标点 place.id / 路线 path） */
  private panelSelIds = new Set<string>();
  /** 单独查看（用户 2026-10-25）：点项 = 只看它（其他点线全隐），再点一次/Esc 退出 */
  private soloItemId: string | null = null;
  /** 选中的线段（路线 path + 段序 idx）：状态栏切「线段件」 */
  private segSel: { path: string; idx: number } | null = null;
  /** 历史面板主体 */
  private historyEl?: HTMLElement;
  private tiles!: TileLayer;

  private center = { lng: 105, lat: 35 };
  private orientation: GlobeQuaternion = orientationFromGeo(105, 35);
  private zoom = 4.4;
  private readonly minZoom = 2;
  private readonly maxZoom = 17;

  private layerColors = new Map<string, string>();
  /** 点 → 所属图层 id（resolveLayers 算好，B1 上层优先） */
  private placeLayer = new Map<string, string>();
  /** 图层 id → 图层对象（settings.layers 快查） */
  private layerById = new Map<string, DockLayer>();
  /** 可见点集合的按键缓存：每帧至少三处调用，输入不变就复用（键见 visibleCache.ts） */
  private visCache = new VisibleCache<Place[]>();
  /** 点→层归属的版本号：改图层规则/成员/顺序会重算 placeLayer，但 settings.layers
   *  的引用和 hidden 位可能都没变——单独记一个计数，避免缓存漏失效 */
  private layerEpoch = 0;
  /** 本次会话自动补的层（面板「新」角标；不落盘——重载后层已存在，不会再补） */
  /** 地图点选模式（点一个位置回调）：选位置（建标点）/ 选站（连线）共用 */
  private mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null = null;
  private mapPickBarEl: HTMLElement | null = null;
  /** 连线草稿（Alt 从标记拖出）：从哪一点拖、当前鼠标位置 */
  private routeSketch: {
    from: Place;
    mouse: { x: number; y: number } | null;
    points?: { x: number; y: number }[];
    presetId?: string;
    drawMode?: boolean;
  } | null = null;
  /** 点选建线的草稿站（跨 modal 保存） */
  private sketchStops: SketchStop[] | null = null;
  /** 连线选站模式（面板/命令进入，Esc 退出） */
  private stopsPick = false;
  /** 索引/层结构指纹：变了才重算归属 */
  private layersStamp = "";
  private selected: Place | null = null;
  /** 新建标点流程的候选坐标（WGS-84 真值）：只在内存里画，确认前零落盘 */
  private pendingSpot: { lng: number; lat: number } | null = null;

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
  /** 经纬网当前不透明度 0..1：向目标渐强渐弱，不落状态（重开视图直接到目标值） */
  private gridFade = 0;
  /** 强调线的呼吸相位（度） */
  private gridPhase = 0;
  private gridRaf = 0;
  /** 世界边界（洲 / 国 两层用），首次需要时才加载 */
  private world: WorldOutline | null = null;
  private worldLoading = false;
  /** 110m 缺收的小国注记兜底（G1）：和世界边界一样首次需要时才读 */
  private smallCountries: SmallCountry[] | null = null;
  private smallCountriesLoading = false;
  /** 世界轮廓的在飞 promise：让 await 能等到真正落地（见 ensureWorld） */
  private worldPromise: Promise<WorldOutline | null> | null = null;
  /** 10m 底图在飞标记：syncWorldPrecision 防止每帧重复触发加载 */
  private worldHiresLoading = false;
  private worldHiresPrefetchLoading = false;
  /** 10m 上次加载失败的时刻：冷却期内不再重试（否则失败后每帧都会再 parse 一遍 5MB） */
  private worldHiresFailAt = 0;
  /** 110m（回低缩放用）的在飞标记 + 失败冷却 + 已警告标记。
   *  2026-10-25 卡死根因之一：库里缺 world-outline.json 时 else 分支每帧重试，
   *  catch 里 console.error + await 把主线程占满，叠加失活同步重绘 → 全程序无响应 */
  private worldLowLoading = false;
  private worldLowPrefetchLoading = false;
  private worldLowFailAt = 0;
  private worldLowWarned = false;
  private boundaryPrefetchQueue: Array<() => Promise<void> | void> = [];
  private boundaryPrefetchKeys = new Set<string>();
  private boundaryPrefetchRunning = false;
  private boundaryPrefetchTimer = 0;
  /** 外国一级行政区（聚焦系统的第二级下拉用） */
  private worldAdmin1: WorldAdmin1 | null = null;
  /** 一级行政区数据正在加载（防止每帧重复触发加载） */
  private worldAdmin1Loading = false;
  /** 市级边界（按需下载，首次约 4MB） */
  private admin2: Admin2Data | null = null;
  private admin2Loading = false;
  /** 县级边界（按需下载，按省分块便于视口裁剪） */
  private admin3: Admin3Block[] | null = null;
  /** 区县注记用的扁平表（加载时按面积降序排一次，省掉每帧 sort） */
  private admin3Units: AdminUnit[] | null = null;
  private admin3Loading = false;
  /** 尺寸为 0 时排一次下一帧重试，避免布局未落定时丢掉这次 resize */
  private resizePending = false;
  /** 布局就绪前不量尺寸：Obsidian 刚开视图时 clientHeight 会先报 3573/6656/9739 这种假值 */
  private layoutReady = false;

  private dragging = false;
  private moved = false;
  private lastPointer: ScreenPoint = { x: 0, y: 0 };

  private dragMode: "none" | "pan" | "place" | "box" = "none";
  private draggingPlace: Place | null = null;
  private dragCoord: { lat: number; lng: number } | null = null;

  private timeBar?: HTMLElement;
  private timeRange?: HTMLInputElement;
  /** 可编辑的年份框（16 号批 3：时间条与演出台共用同一个组件） */
  private yearField?: YearField;
  private timeAlive?: HTMLElement;
  /** 区间筛选：只看这一段年份里出现过的素材；null = 关 */
  private timeFilter: { start: number; end: number } | null = null;
  private rangeWrap?: HTMLElement;
  private rangeBand?: HTMLElement;
  private rangeA?: HTMLElement;
  private rangeB?: HTMLElement;
  private rangeBtn?: HTMLButtonElement;
  /** null = 不限年代 */
  private basemap: "outline" | "online" = "outline";
  /** 导出图版时为 true：跳过画布上的出处文字（图版自己画） */
  private renderingPlate = false;
  /** 静态图版：只画当年存世的点，不留鬼影 */
  private stillExport = false;
  /** 逐帧导出时为 true：路线流动相位固定，保证两次导出帧一致 */
  private outline: Outline | null = null;
  private currentWorld = "";
  /** 已加载的底图标识（世界 id + 图片路径）；变了才重新读图 */
  private loadedWorldKey = "";
  private worldImage: ImageBitmap | null = null;
  /** 临时底图四层开关：只存当前视图内存，不写设置。 */
  private debugBaseLayers = { paper: true, sea: true, land: true, terrain: true };
  /** 地形晕渲：本地预烘焙图像 + 元数据；加载失败保持 null，退回简图 */
  private terrainLayers: TerrainLayer[] | null = null;
  private terrainLoading: Promise<boolean> | null = null;
  /** 地形分块：按球面视野懒加载，z7/z9 高清补丁 */
  private terrainTiles: TerrainTileStore | null = null;
  private terrainTileLoading: Promise<void> | null = null;
  private terrainTileGen = 0;
  private terrainCube: CubeTerrainStore | null = null;
  private terrainCubeLoading: Promise<void> | null = null;
  private terrainCubeGen = 0;
  private terrainCubeActive = false;
  private terrainCubeFailed = false;
  /** 历史政区包：中国 / 世界，各自记住年份 */
  private historyPacks: Record<string, HistoryPack> = {};
  private historyMissing: string[] = [];
  private historyLoading: Promise<boolean> | null = null;
  private historyFailed = false;
  private historyYears: Record<string, number> = {};
  /** 滑杆底下垫的时期色带（只显示，不抢拖动；总长与滑杆一致） */
  private periodUnderlay?: HTMLElement;
  private periodUnderlayKey = "";
  /** 时间轴单独一层：滑杆与色带落在状态栏下的页边缝里，按钮仍留在 fy-timebar */
  private timeAxis?: HTMLElement;
  /** 按钮行的两个控件组：左组靠左、右组靠右，中间断开；可横向拖动、互不越过 */
  private timeLeft?: HTMLElement;
  private timeRight?: HTMLElement;
  /** 控件组位置写盘的防抖定时器（拖动/夹取后 260ms 落一次 settings） */
  private timeGroupSaveTimer = 0;
  /** true = 没被用户锁定过，跟着画框贴边（宽度一变就重算）；false = 用 settings 里锁下的位移 */
  private timeGroupsAuto = true;
  /** 时期名浮层：与游标层同级、层级更高，让名字盖过游标；色带留在 axis 内（游标之下） */
  private periodNames?: HTMLElement;
  /** 游标积木层：挂在裁切层之外、按行演算卡位；纯视觉，不抢鼠标 */
  private cursorBlocks?: HTMLElement;
  private cursorBlks: HTMLElement[] = [];
  /** 每行上一帧的卡住状态与错峰动画计时器：只在状态切换时启用动画 */
  private cursorBlkStuck: boolean[] = [];
  private cursorBlkTimers: number[] = [];
  private historyPlayTimer = 0;
  /** 涂抹蒙版 */
  private historyPaintOn = false;
  private historyPaintColor = "#c0392b";
  private historyPaintWidth = 28;
  private historyPaintStroke: HistoryMaskStroke | null = null;
  private historyPaintLayer?: HTMLElement;
  private historyMaskBar?: HTMLElement;
  /** 切帧残影：旧疆域虚线短促淡出，相机一动立即作废 */
  private historyGhost: { features: HistoryFeature[]; startedAt: number; camKey: string } | null = null;
  private historyGhostRaf = 0;
  private lastHistoryFrameRef: { packId: string; year: number } | null = null;
  /** 上一次应用的地形开关，设置页切换时决定是否重新取景 */
  private terrainOnLast = false;
  private year: number | null = null;
  private timeMin = 1400;
  private timeMax = 2026;
  /** 本次视图是否已经从 settings.lastUserYear 恢复过；只在打开时恢复一次 */
  private yearRestored = false;
  /** 已经把播放头落到本场开场的演出路径（重载后纠正 3000 用，一场只做一次） */
  private sceneYearSeeded = "";
  /** 年份记忆的防抖保存（拖滑杆时不要每个像素写一次 data.json） */
  private userYearSaveTimer = 0;

  // ---- 动画系统（一期）：统一播放头 ----
  private player: Player | null = null;
  /** 演出音效：程序化合成；只在播放故事时出声 */
  private audio?: ShowAudio;
  /** 本场音效的上一帧年份：只在正向跨过事件年时触发。 */
  private lastShowSoundYear: number | null = null;
  private timeMap: TimeMap | null = null;
  /** 文字素材（旧 `幕:`）：驱动字幕条与年代色调 */
  private acts: Act[] = [];
  /** 当前故事的通用轨（上→下）。轨序同时决定地图绘制层级。 */
  private storyLanes: string[][] = [];
  /** 当前故事里被片段显式覆盖的区间（key → range）；播放/绘制与谱面同口径。 */
  private storyClipRanges: Map<string, RangeV1> = new Map();
  private storyClipRangesSig = "";
  /** 字幕条 DOM（这一幕/年份变化时才碰；不常驻——静置 1.6s 自己收） */
  private actBarEl: HTMLElement | null = null;
  private actBarKey = "";
  private actBarUntil = 0;
  private actBarTimer = 0;
  /** place.id → 存在轨道（缓存，索引重建时清空） */
  private trackCache = new Map<string, CompiledTrack>();
  /** place.id → 强调轨道（pulse / flash），与存在轨道混合 */
  private emphasisCache = new Map<string, CompiledTrack>();
  private propsA: AnimProps = { ...NEUTRAL };
  private propsB: AnimProps = { ...NEUTRAL };
  private propsC: AnimProps = { ...NEUTRAL };
  private playBtn?: HTMLButtonElement;
  private speedBtn?: HTMLButtonElement;
  private loopBtn?: HTMLButtonElement;

  private fx?: PixiFx;
  private fxCanvas?: HTMLCanvasElement;
  private fxLoading = false;
  private fxClosed = false;
  private fxPlan: FxPlan | null = null;
  private lastPlaying = false;
  /** 镜头跟随：拖动时间轴/播放时，按 `镜头:` 采样中心与缩放 */
  private cameraFollow = true;
  /** 当前正在播放的「有日期路线」；它借用统一播放头，不再单开 rAF */
  private activeRoute: string | null = null;
  /** 当前激活的文字素材（播放头落在哪条文字里） */
  private activeAct: Act | null = null;
  /** 切幕入场记录：at = 触发时刻，fx = 特效名，layers = 本轮新出现的层 id（批次③）。
   *  drawPoint 消费，时长按 fx 定（见 ENTER_DUR）；导出与降级不录不演 */
  private actEnter: { at: number; fx: EnterFx; layers: Set<string> } | null = null;
  /** 切幕出场记录（批次④）：本轮被收掉的层 id——先淡出下沉，窗口过了才真隐藏 */
  private actExit: { at: number; layers: Set<string> } | null = null;
  /** 点亮演出时的上场层覆盖（纯屏幕态）。null = 演出没说话，层显隐仍归图层面板 */
  private showLayers: Set<string> | null = null;
  /** 首次使用的三步教练层 */
  private tour?: FirstRunTour;
  private tourClosed = false;
  /** 这一帧画在图上的文字素材命中框（CSS 像素，按叠放顺序，最后一个是顶层）。
   *  画布点击要能点到文字本身，就得知道它画在哪。 */
  private textHits: { id: string; x: number; y: number; w: number; h: number }[] = [];
  /** 演出 rAF 句柄：入场/出场窗口内自驱重绘，结束自停 */
  private actFxRaf = 0;
  /** inPoint/outPoint 是否由路线播放设置，停止时归还 */
  private routeInOut = false;

  private didFit = false;
  /** 本次会话第一次开图：加载页期间固定在世界视图，不按聚焦自动放大。
   *  用户 2026-10-30：重开 Obsidian 第一次打开方舆，应该先看到完整地球/地图。 */
  private introWorld = false;
  /** 聚焦取景是否已落到最终位置（数据齐了、镜头定了）——
   *  异步数据到位后要补一次取景，但只补一次，别把用户的镜头拽回去。 */
  private fitSettled = false;
  private fitRetries = 0;
  /** fitToPlaces 等尺寸落定的重试计数（上限见调用处） */
  private fitSizeRetries = 0;
  private anim = 0;
  private animGuard = 0;
  private lastTileInfo = { z: 0, drawn: 0, missing: 0 };
  /** 连续一张瓦片都没画出来的起始时刻；持续一小段才显示「加载失败」，
   *  避免快速缩放/切底图时先闪一下错误提示，半秒后瓦片又正常出来。 */
  private tileEmptySince = 0;
  private tileErrorTimer = 0;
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
  private lastLabelInfo = { provinces: 0, cities: 0, counties: 0, foreign: 0 };
  /** R5.2 拖拽降级：旋转球体期间只画陆地/国界/标记，松手补一帧全量 */
  private rotating = false;
  /** 诊断：最近一帧的 LOD 名单（截图 JSON 的 lod 字段） */
  private lastLodInfo: Array<{ n: string; pts: number }> = [];
  /** 注记共享占位表：国名 → 中国省名 → 外国一级区名，后来的避开先来的 */
  private labelPlaced: Array<[number, number, number, number]> = [];
  /** 本帧的标点名字计划（底图注记之前规划、标点画完之后落笔，两遍共用一份） */
  private placeLabelPlan: PlaceLabel[] = [];
  /** 外国二级区：全球视图按可见国家懒加载，LRU 保留最近 6 国。 */
  private worldAdmin2 = new Map<string, WorldAdmin2>();
  private worldAdmin2Loading = new Set<string>();
  private worldAdmin2Failed = new Set<string>();
  private foreignAdmin2FallbackUntil = 0;
  private frameForeignAdmin2Countries: WorldAdmin1Country[] = [];
  private bubbles: Array<{ x: number; y: number; r: number; key: string; places: Place[] }> = [];
  /** 本帧可见点快照（drawStack 开头建立）：站点标记门控与标点渲染共用同一份可见集合 */
  private framePlaces: Place[] = [];
  /** framePlaces 的 id 索引，首次查询时才建：没有站点标记的图不必付这份开销 */
  private framePlacesById: Map<string, Place> | null = null;
  private lastFit: any = null;
  private interactions = 0;
  /** 时间条上两枚回正按钮的长按计时器（指针被按钮捕获，松手必定收到 up）。 */
  private timeRollDelay = 0;
  private timeRollRepeat = 0;

  private stopTimeRoll(): void {
    if (this.timeRollDelay) { window.clearTimeout(this.timeRollDelay); this.timeRollDelay = 0; }
    if (this.timeRollRepeat) { window.clearInterval(this.timeRollRepeat); this.timeRollRepeat = 0; }
  }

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
    // 旧 data.json 里若残留 activePreset，打开视图就剥掉——它不该跨会话劫持 Alt。
    // 同时完成「全局一份」到「按图志一份」的首次迁移。
    stripStaleDrawPreset(routeStudioOf(this.plugin.settings));
    const root = this.contentEl;
    root.empty();
    root.addClass("fangyu-view");

    this.buildStatusBar(root);

    const body = root.createDiv({ cls: "fy-body" });
    // 图纸装饰层（2026-10-26）：装订孔 / 图框 / 水印 / 角标 / 修订章 / 铅笔批注。
    // 全部 pointer-events:none —— 只是纸上的痕，不参与任何交互与命中测试。
    this.buildSheetDecor(root);
    this.mapWrap = body.createDiv({ cls: "fy-map-wrap" });
    this.canvas = this.mapWrap.createEl("canvas", { cls: "fy-canvas" });
    // 演出画面特效的透明叠加层：只在第一次点亮故事时加载 Pixi，
    // 浏览地图 / 全库视图不创建 WebGL 上下文。
    this.fxCanvas = this.mapWrap.createEl("canvas", { cls: "fy-fx-canvas" });
    // 让视图容器拿到焦点：Obsidian 只在这个 view 持有焦点时才把它注册在
    // `this.scope` 上的键位（Ctrl+Z / Ctrl+Y / 空格 / 方向键）设为活动作用域。
    // canvas 本身不可聚焦，拖完标记焦点还留在别处 → Ctrl+Z 完全没反应。
    root.setAttr("tabindex", "-1");
    this.canvas.addEventListener("pointerdown", () => {
      root.focus({ preventScroll: true });
    });
    // 球外信息层（2026-10-26）：地球缩小后画面四周是大片空白，
    // 正好放图纸信息——四角角注、竖排图名、边缘参数。全部 pointer-events:none。
    this.buildMarginDecor();
    this.hudEl = this.mapWrap.createDiv({ cls: "fy-hud" });
    // HUD = 缩放（左）+ 像素点分隔 + 比例尺（右，线 + 数字跟在条形右侧）；
    // 比例尺固定预留 190px 给换档，缩放不跟着漂。
    this.hudZoomEl = this.hudEl.createSpan({ cls: "fy-hud-zoom" });
    this.hudEl.createSpan({ cls: "fy-hud-dot" });
    this.hudScaleEl = this.hudEl.createDiv({ cls: "fy-hud-scale" });
    this.hudScaleTrack = this.hudScaleEl.createDiv({ cls: "fy-scale-track" });
    this.hudScaleLabel = this.hudScaleEl.createSpan({ cls: "fy-scale-label" });
    // 拖动坐标 / 导出进度沿用旧 HUD 的位置，显示时把比例尺那块让出来
    this.hudMsgEl = this.mapWrap.createDiv({ cls: "fy-hud fy-hud-msg" });
    this.globeRollControls = new GlobeRollControls(this.mapWrap, {
      state: () => ({
        globeActive: this.globeActive,
        w: this.w,
        h: this.h,
        zoom: this.zoom,
        exporting: this.stillExport,
      }),
      rollFrame: (deltaDegrees) => this.applyGlobeRollFrame(deltaDegrees),
    });
    this.buildTimeBar();
    this.buildTracks();
    this.buildRouteEditBar();
    this.buildConnectBar();

    // 右侧工具坞：分隔条 + 可展开面板 + 图标仓库（悬浮工具条浮在画布上）
    this.panel = new LayerPanel(this.layerPanelHost());
    this.propsPanel = new PropsPanel(this.propsPanelHost());
    this.dock = new ToolDock(this.dockHost(), body);
    this.interaction = new Interaction(this.interactionHost());
    this.sceneRuntime = new SceneRuntime(this.sceneRuntimeHost());
    this.exporters = new Exporters(this.exportHost());
    this.audio = new ShowAudio();
    this.audio.setVolume(this.plugin.settings.soundVolume ?? 0.45);
    if (this.plugin.settings.soundEnabled === false) this.audio.setEnabled(false);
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
    this.ensureGrid();

    this.tiles = new TileLayer(this.app, AMAP_PROVIDER(this.plugin.settings.tileStyle), () =>
      this.invalidate()
    );

    this.setCenter({ ...this.plugin.settings.center });
    this.zoom = this.plugin.settings.zoom;

    this.bindEvents();
    this.registerKeys();
    // 屏幕固定使用一套图纸配色，不跟随 Obsidian 的明暗外观。
    this.syncScreenPalette();
    // 左侧原生 ribbon：只在方舆地图激活时收起，切走立刻恢复。
    // **不能整个 display:none** —— 左上角那个展开/收起按钮在 ribbon 里，
    // 删了就没法把侧栏展开了，所以只隐藏图标组，按钮留成浮动。
    const syncChrome = (leaf: WorkspaceLeaf | null) => {
      // 菜单/浮窗收起的瞬间 activeLeaf 可能是 null（比如按 Esc 关菜单），
      // 这时地图页其实还在前台——不能把隐藏态摘掉，否则原生 ribbon 会闪回来。
      if (!leaf) return;
      document.body.toggleClass("fy-map-active", leaf.view === this);
    };
    syncChrome(this.app.workspace.activeLeaf ?? null);
    this.registerEvent(this.app.workspace.on("active-leaf-change", (leaf) => syncChrome(leaf)));
    this.registerEvent(
      this.app.workspace.on("layout-change", () => syncChrome(this.app.workspace.activeLeaf ?? null))
    );
    this.register(() => document.body.removeClass("fy-map-active"));
    // 键盘 scope 只在「view 持有焦点」时生效（官方：hotkeys for when the view is in focus）。
    // 实测打开地图后 document.activeElement 是 <body>、viewFocused=false —— 于是 Ctrl+Z /
    // 空格 / 方向键全都没反应，很容易被当成「撤销坏了」。
    // 两条路一起兜：切回本视图时主动拿焦点；点画布时也拿（见 onOpen 的 canvas 监听）。
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (leaf !== this.leaf) return;
        // 别在这里再判断 activeLeaf —— 那是内部 API，拿到的引用不一定相等，
        // 判断失败就静默不聚焦（踩过：焦点一直留在 body）
        window.setTimeout(() => this.contentEl.focus({ preventScroll: true }), 0);
      })
    );
    // 首次打开：只有在「谁都没焦点」时才主动拿，避免抢走正在编辑器里打的字
    window.setTimeout(() => {
      const ae = document.activeElement;
      if (!ae || ae === document.body) this.contentEl.focus({ preventScroll: true });
    }, 150);
    // 调试入口：控制台 __fangyuLayerReport() 看每层匹配多少点、被上层覆盖多少
    (window as any).__fangyuLayerReport = () => this.layerReport();
    (window as any).__fangyuFx = () => this.fxReport();
    // 视图尺寸变了（窗口缩放 / 侧栏收放）：地图重排，同时把停靠浮窗重新贴回栏上
    this.ro = new ResizeObserver(() => {
      fyDiag.ro++;
      trace("ro");
      this.resize();
      this.dock!.syncDockedFlywinsToRail();
    });
    this.ro.observe(this.mapWrap);
    this.registerDomEvent(window, "resize", () => this.resize());
    // 流动循环的门控唤醒/停摆：窗口失焦或隐藏就停，回来再起——相位原样保留。
    this.registerDomEvent(window, "blur", () => this.stopFlow());
    this.registerDomEvent(window, "focus", () => this.flowSync());
    this.registerDomEvent(document, "visibilitychange", () => this.flowSync());
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.flowSync()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.flowSync()));
    // 不依赖 RO 的兜底：每 400ms 比对一次容器尺寸。
    // 收起侧栏时 RO 只报了一次（甚至一次不报），画布就一直卡在旧宽度，右侧留一条空白。
    this.sizeWatch = window.setInterval(() => this.ensureSize(), 400);
    this.basemap = this.plugin.settings.basemapMode || "outline";
    // onLayoutReady 在「插件重载 + 视图已在」时不一定再发一次；尺寸就绪轮询兜底。
    this.app.workspace.onLayoutReady(() => this.waitForLayout());
    this.waitForLayout();
    // 从 ribbon 打开时插件可能刚启动、索引还是空的：主动建一次，
    // 否则侧栏图层空、地图空白，非得手动切一下底图才会重画
    if (this.plugin.index.places.length === 0) {
      void this.plugin.rebuildIndex();
    }
    if (this.basemap === "outline") void this.ensureOutline();
    this.terrainOnLast = this.basemap === "outline" && !!this.plugin.settings.terrainRelief && !this.currentWorld;
    if (this.terrainOnLast) {
      void this.ensureTerrain().then((ok) => {
        if (!ok) this.disableTerrain("地形数据缺失（data/terrain/layers.json），已回到简图");
        else this.invalidate();
      });
    }
    if (this.plugin.settings.historyLayer) void this.ensureHistory();
    if (this.currentWorld) {
      this.fitWorld();
      void this.loadWorldImage();
    }

    // 开图介绍：纸面曝光 + 波前 + 数据窗，无液体。
    // 只在本次会话第一次「活动打开」时给完整版，后续新开地图给短版。
    const loadMode = takeLoadMode(this.app.workspace.activeLeaf === this.leaf);
    if (loadMode === "full") {
      // 完整版加载页给整个地球/世界做底，别一上来就被聚焦取景放大到局部；
      // 加载完成后也不再自动 fit，用户先看到全图，再自己决定往哪儿看。
      this.introWorld = true;
      this.didFit = true;
      this.fitWorldView();
    }
    if (loadMode !== "skip") {
      this.hudEl.addClass("is-load-hidden");
      this.loadScreen = new LoadingScreen(this.mapWrap, {
        mode: loadMode,
        meta: () => ({
          lat: this.center.lat,
          lng: this.center.lng,
          points: this.plugin.index.places.length,
          outline: !!this.outline,
          world: this.currentWorld ? !!this.worldImage : true,
          online: this.basemap === "online",
          tiles: this.lastTileInfo.drawn,
        }),
        ready: () => {
          if (this.currentWorld) return !!this.worldImage;
          if (this.basemap === "online") return this.lastTileInfo.drawn > 0;
          return !!this.outline || this.plugin.index.places.length > 0;
        },
        onDone: () => {
          this.hudEl?.removeClass("is-load-hidden");
          this.introWorld = false;
          this.invalidate();
        },
      });
      this.loadScreen.start();
    }
    // 三步上手：等预置包弹窗/浏览器的 modal 都关掉后再出现，避免叠两层
    if (this.plugin.settings.firstRunTourSeen !== true) {
      window.setTimeout(() => this.maybeShowFirstRunTour(), loadMode === "skip" ? 1600 : 4200);
    }
  }

  /** 首次使用的三步教练层。只在布局就绪、没有 modal / 加载页 / 演出台时出现；
   *  预置包弹窗还开着就等它关，避免两层弹层叠在一起。 */
  private maybeShowFirstRunTour(attempt = 0): void {
    if (this.tourClosed || this.tour || this.plugin.settings.firstRunTourSeen === true) return;
    if (!this.layoutReady || document.querySelector(".fy-load") || document.querySelector(".modal")) {
      if (attempt < 20) window.setTimeout(() => this.maybeShowFirstRunTour(attempt + 1), 1200);
      return;
    }
    // 演出台打开时时间条是隐藏的，等用户收起再教更容易看懂
    if (this.plugin.settings.showTracks) {
      if (attempt < 20) window.setTimeout(() => this.maybeShowFirstRunTour(attempt + 1), 1200);
      return;
    }
    const rectOf = (sel: string) => {
      const el = this.mapWrap?.querySelector(sel) as HTMLElement | null;
      if (!el || !el.isConnected) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { left: r.left, top: r.top, width: r.width, height: r.height };
    };
    const markerRect = () => {
      const cr = this.canvas?.getBoundingClientRect();
      if (!cr) return null;
      const first = this.visiblePlaces()[0];
      const sp = first ? this.project(first) : null;
      if (sp && sp.visible !== false) {
        return { left: cr.left + sp.x - 16, top: cr.top + sp.y - 16, width: 32, height: 32 };
      }
      return { left: cr.left + cr.width / 2 - 40, top: cr.top + cr.height / 2 - 40, width: 80, height: 80 };
    };
    const bubbleRect = () => {
      const cr = this.canvas?.getBoundingClientRect();
      const b = this.bubbles[0];
      if (!cr || !b) return null;
      const pad = 8;
      return { left: cr.left + b.x - b.r - pad, top: cr.top + b.y - b.r - pad, width: (b.r + pad) * 2, height: (b.r + pad) * 2 };
    };
    const hasPlaces = this.visiblePlaces().length > 0;
    const grouped = this.bubbles.length > 0;
    this.tour = new FirstRunTour({
      parent: this.mapWrap!,
      steps: [
        {
          kicker: "FIRST LOOK · 先看年代",
          title: "拖年份，看谁会消失",
          body: "拖时间条或直接输入年份；点「全部」回到不限年代。灰掉/淡掉的是当年不存在的地点。",
          rect: () => rectOf(".fy-timebar"),
          placement: "bottom",
        },
        {
          kicker: "FIRST LOOK · 点亮一场演出",
          title: "点「演出台」，选一场按播放",
          body: "演出册里点一场就进入演出态：字幕、路线、镜头和音效会跟着年份走。再点当前行可熄灭。",
          rect: () => rectOf(".fy-time-tracks") ?? rectOf(".fy-timebar"),
          placement: "bottom",
        },
        {
          kicker: "FIRST LOOK · 留下你的第一笔",
          title: grouped ? "点开聚簇，找到具体地点" : hasPlaces ? "拖动一个标点" : "右键空白，新建第一个地点",
          body: grouped
            ? "低缩放时多个点会合成气泡；点一下钻进去，放大后就能拖动标点。"
            : hasPlaces
              ? "拖动任意标点改坐标；Ctrl+Z 撤销。点开它还能看笔记、路线和年代。"
              : "右键地图空白 →「在此新建地点」，或者从 ⋯ 菜单导入《三国》素材包先逛一圈。",
          rect: grouped ? bubbleRect : markerRect,
          placement: "bottom",
        },
      ],
      onDone: () => {
        this.plugin.settings.firstRunTourSeen = true;
        void this.plugin.saveData(this.plugin.settings);
        this.tour = undefined;
        this.invalidate();
      },
    });
  }

  /** 只在焦点位于地图视图时接管快捷键，编辑器里的 Ctrl+Z 不受影响 */
  /** 球外信息层：地球缩小后四周的空白正好当图纸的边注区。
   *  四角各一块信息，全部 pointer-events:none —— 球放大时会压过来，但那时也不该看边注。 */
  private buildMarginDecor() {
    const wrap = this.mapWrap;
    const d = wrap.createDiv({ cls: "fy-margin-deco" });
    d.setAttr("aria-hidden", "true");

    // 左上：图幅号
    const tl = d.createDiv({ cls: "fy-md tl" });
    tl.createDiv({ cls: "l1", text: "SHEET 01 / 04" });
    tl.createDiv({ cls: "l2", text: "FY-03 · REV B" });

    // 右上：参数表
    const tr = d.createDiv({ cls: "fy-md tr" });
    for (const [k, v] of [
      ["PLATE", "FY-03"],
      ["SCALE", "1:12M"],
      ["PROJ", "ORTHO"],
      ["CRS", "WGS-84"],
    ]) {
      const r = tr.createDiv({ cls: "row" });
      r.createSpan({ cls: "k", text: k });
      r.createSpan({ cls: "v", text: v });
    }

    // 左中竖排图名已撤（2026-12-01）：当前图志名由顶栏图名章显示，不再重复。

    // 右下：迷你图签
    const br = d.createDiv({ cls: "fy-md br" });
    br.createDiv({ cls: "l1", text: "方舆 · CARTOGRAPHIC WORKBENCH" });
    br.createDiv({ cls: "l2", text: "2026.10.26" });
  }

  /** 图纸外壳：把视图做成一张被装订过、折过、盖过章的图纸。
   *  元素全部 aria-hidden + pointer-events:none，纯视觉层。 */
  private buildSheetDecor(root: HTMLElement) {
    const deco = root.createDiv({ cls: "fy-decor" });
    deco.setAttr("aria-hidden", "true");

    deco.createDiv({ cls: "fy-decor-watermark", text: "方舆" });
    deco.createDiv({ cls: "fy-decor-frame" });
    deco.createDiv({ cls: "fy-decor-binding" });
    for (const k of ["tl", "tr", "br", "bl"]) {
      const c = deco.createDiv({ cls: `fy-decor-corner ${k}` });
      c.createEl("i");
      c.createEl("i");
    }
    deco.createDiv({ cls: "fy-decor-stamp", text: "REV B" });

    // 铅笔批注：像制图中途随手记的两笔（位置固定，不压住地图中部）
    const note = (text: string, left: string, top: string, rot: string) => {
      const n = deco.createDiv({ cls: "fy-decor-pencil", text });
      n.setCssStyles({ left, top, transform: `rotate(${rot})` });
    };
    note("此处界桩待核", "58%", "14%", "-2.4deg");
    note("赤壁之战 →", "12%", "52%", "-3.6deg");

    // 侧栏开关：**不用 Obsidian 原生那个按钮**。
    // 它在 ribbon 里，浮动到标题栏后总被标签栏压住（Electron 拖动区 + 层叠上下文），
    // 改成自己建一个挂 body 最上层的按钮，直接调内置命令。
    const toggle = document.createElement("button");
    toggle.className = "fy-ribbon-toggle";
    toggle.setAttribute("aria-label", "展开 / 收起左侧栏");
    setIcon(toggle, "sidebar-left");
    toggle.addEventListener("click", (ev) => {
      ev.stopPropagation();
      // app.commands 没在 d.ts 的 App 类型里，但它一直在（Obsidian 内部 API）
      (this.app as unknown as { commands?: { executeCommandById(id: string): unknown } }).commands?.executeCommandById(
        "app:toggle-left-sidebar"
      );
    });
    document.body.appendChild(toggle);
    this.register(() => toggle.remove());
  }

  /** 焦点是否在输入控件里——是的话键盘交给它自己（否则在改名框里按 Ctrl+Z
   *  会撤销地图坐标而不是撤销刚打的字）。 */
  private isTyping(): boolean {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return false;
    return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable;
  }

  /** 键盘上下文：这次按键该由地图处理吗？
   *   - 焦点在输入框 → 不接管（改名框里的 Ctrl+Z 是撤销文字）
   *   - 焦点在本视图内 → 接管
   *   - 焦点在 body（**常见**：拖完标记、点过画布之后 Obsidian 会把焦点丢回 body）
   *     → 只要地图是当前活动页签就接管
   *
   *  为什么不用 view.scope：官方文档写明它只在「view is in focus」时生效，
   *  而实测打开地图后 `document.activeElement` 一直是 body、`viewFocused=false`
   *  （REST 调命令不会真正激活 UI 焦点），于是注册在 scope 上的键位全是死的。
   */
  private keyContextActive(): boolean {
    if (this.isTyping()) return false;
    const ae = document.activeElement as HTMLElement | null;
    if (ae && ae !== document.body) return this.containerEl.contains(ae);
    return this.app.workspace.getLeavesOfType("fangyu-map-view")[0] === this.leaf;
  }

  private registerKeys() {
    // 键位走 document 冒泡，不走 scope（理由见 keyContextActive 的注释）
    this.registerDomEvent(document, "keydown", (ev: KeyboardEvent) => {
      if (!this.keyContextActive()) return;
      const mod = ev.ctrlKey || ev.metaKey;
      const key = ev.key;
      const lower = key.length === 1 ? key.toLowerCase() : key;
      let handled = true;

      if (mod && !ev.shiftKey && lower === "z") {
        void this.plugin.undoEdit();
      } else if (mod && !ev.shiftKey && lower === "y") {
        void this.plugin.redoEdit();
      } else if (mod && ev.shiftKey && lower === "z") {
        void this.plugin.redoEdit();
      } else if (!mod && !ev.altKey && key === " ") {
        // 播放头：空格播放/暂停
        this.togglePlay();
      } else if (!mod && key === "ArrowLeft") {
        this.stepYear(ev.shiftKey ? -1 : -0.1); // Shift = 整年，否则 0.1 年（细到月）
      } else if (!mod && key === "ArrowRight") {
        this.stepYear(ev.shiftKey ? 1 : 0.1);
      } else if (!mod && (key === "Delete" || key === "Backspace") && this.selectedRoutePath && this.selectedRouteStop != null) {
        void this.deleteSelectedRouteStop();
      } else if (key === "Escape") {
        handled = this.handleEscape();
      } else {
        handled = false;
      }

      if (handled) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });
  }

  /** Esc：取消进行中的工具拖拽（结构改动随 undo 闭包还原）；没拖拽就逐层退出。
   *  返回 true = 这次 Esc 被消费掉了。 */
  private handleEscape(): boolean {
    // 演出模式：Esc 第一下就退出来，别先去清选中（16 号批 5）
    if (this.showMode) {
      this.toggleShowMode(false);
      return true;
    }
    if (this.historyPaintOn) {
      void this.toggleHistoryPaint();
      return true;
    }
    if (this.dock!.toolDrag) {
      this.cancelToolDrag();
      return true;
    }
    // 面板多选/单独查看先清（轻）；再退出连线草稿/绘制态
    if (this.panelSelIds.size || this.soloItemId || this.segSel) {
      this.panelSelIds.clear();
      this.soloItemId = null;
      this.segSel = null;
      this.panel!.renderLayers();
      this.updateStatus(true);
      return true;
    }
    // 点选/连线草稿优先退出（不带走浮窗）
    if (this.routeAddMode) {
      this.exitRouteAddMode();
      return true;
    }
    if (this.routeStopDrag) {
      const d = this.routeStopDrag;
      this.routeStopDrag = null;
      this.canvas.removeClass("is-dragging-route-stop");
      if (d.place && d.origPlace) {
        d.place.lat = d.origPlace.lat;
        d.place.lng = d.origPlace.lng;
        d.place.gLat = d.origPlace.gLat;
        d.place.gLng = d.origPlace.gLng;
      }
      void this.plugin.rebuildIndex().then(() => {
        const r = this.plugin.index.routes.find((x) => x.path === d.path);
        if (r) {
          this.selectedRoutePath = r.path;
          this.selectedRouteStop = d.index;
        }
        this.syncRouteEditBar();
        this.invalidate();
      });
      this.invalidate();
      return true;
    }
    if (this.routeSketch) {
      this.interaction?.cancelRouteSketch();
      return true;
    }
    // 绘制态没有草稿时，Esc = 显式退出绘制（不是再起一笔）
    if (activeDrawPreset()) {
      this.exitRouteDrawMode();
      return true;
    }
    if (this.stopsPick) {
      this.propsPanel!.exitStopsPick();
      return true;
    }
    if (this.mapPick) {
      this.propsPanel!.exitMapPick();
      return true;
    }
    // Esc 二段式（Ⅳ·S4）：有选中元素时先只取消选择，再按才关浮窗——
    // 否则「想取消选择却把浮窗也关了」。无选中时维持原语义（直接关）
    if (this.selectedRoutePath) {
      this.clearRouteSelection();
      return true;
    }
    if (this.selected) {
      this.select(null);
      return true;
    }
    this.dock!.closeTopmostFlywin();
    return true;
  }

  /** Esc 取消拖拽：调用来源挂的 undo 还原 settings，再清拖动视觉、重渲染归位。
   *  标记拖动不归这里管（「中途反悔直接拖回去」是既有设计，见 04-使用说明）。 */
  private cancelToolDrag() {
    const d = this.dock!.toolDrag;
    if (!d) return;
    this.dock!.toolDrag = null;
    d.undo?.();
    d.el.classList.remove("dragging");
    d.el.style.pointerEvents = "";
    if (d.kind === "rail") {
      d.el.style.transform = "";
      d.el.style.zIndex = "";
    }
    this.dock!.clearDragUi();
    this.dock!.renderDock();
  }

  /** 演出台：场景 = 一场演出；左侧播放列表 / 年谱 / 素材架 / 关键帧。
   *  旧 TimeTracks 的图层镜像逻辑已撤；播放/时间域/幕/镜头/事件继续走同一套运行时。 */
  private tracks: ShowEditor | null = null;
  private trkBtn: HTMLElement | null = null;

  private buildTracks() {
    this.tracks = new ShowEditor(this.mapWrap, {
      plugin: this.plugin,
      getData: () => this.buildShowData(),
      refresh: () => this.refreshTracks(),
      setTextTarget: (id) => this.setTextTarget(id),
      enterTextTarget: () => this.enterTextTarget(),
      setYear: (y) => { if (this.sceneRuntime) this.setYear(y); else this.year = y; },
      getYear: () => this.year,
      isPlaying: () => !!this.player?.playing,
      getSpeed: () => this.player?.speed ?? 1,
      togglePlay: () => this.togglePlay(),
      stepYear: (d) => this.stepYear(d),
      cycleSpeed: () => this.cycleSpeed(),
      toggleLoop: () => this.toggleLoop(),
      // 镜头跟随（16 号批 1 从取景面板挪出来，批 3b 落到演出台头部）
      getCamFollow: () => this.cameraFollow,
      toggleCameraFollow: () => {
        this.toggleCameraFollow();
        this.updateStatus();
      },
      // 声音 / 特效开关只在顶部状态栏；演出台不再摆同名按钮
      // 拍镜头帧要读当前视图（16 号批 4）
      getView: () => ({ lng: this.center.lng, lat: this.center.lat, zoom: this.zoom }),
      renderCameraThumb: (center, zoom) => this.exporters ? this.exporters.renderThumb(center, zoom) : Promise.resolve(null),
      // 导出入口收在演出台的 ⋯ 里（16 号批 5），实际执行仍是那几个命令
      // Obsidian 的 commands 不在 App 的公开类型里，但运行时一直在——这里只是转调
      runCommand: (id: string) => void (this.app as any).commands?.executeCommandById?.(`fangyu:${id}`),
      playWindow: (a, b) => this.playShowWindow(a, b),
      pause: () => {
        this.player?.pause();
        this.syncTimeBar();
        this.tracks?.syncPlayhead();
        this.invalidate();
      },
      canUndo: () => this.plugin.history.undoEntries().length > 0,
      canRedo: () => this.plugin.history.redoEntries().length > 0,
      undo: async () => { await this.plugin.undoEdit(); this.refreshTracks(); this.invalidate(); },
      redo: async () => { await this.plugin.redoEdit(); this.refreshTracks(); this.invalidate(); },
      selectPlace: (p) => this.select(p),
      selectRoute: (r) => this.focusRoutePath(r),
      focusPlace: (p) => {
        this.select(p);
        this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 8), 420);
      },
      focusRoute: (r) => {
        this.focusRoutePath(r);
        if (r.stops.length) this.fitToPlaces(r.stops.map((st) => ({ gLat: st.gLat, gLng: st.gLng }) as any));
      },
      openRouteStudio: (path) => {
        const r = this.plugin.index.routes.find((x) => x.path === path || x.id === path);
        if (r) this.focusRoutePath(r);
        this.openRouteStudio();
      },
      openNote: (path) => this.openNoteFile(path),
      revealLayers: () => this.dock?.revealTool("layers"),
      revealProps: () => this.dock?.revealTool("props"),
      redraw: () => this.invalidate(),
      refreshProps: () => this.dock?.refreshToolBody("props"),
      pushOp: (label, undo, redo) => this.pushOp(label, undo, redo),
      writeRaw: (path, raw) => this.writeRaw(path, raw),
      clearMapSelection: () => this.clearMapSelection(),
      syncStatus: () => this.updateStatus(),
      switchShow: async (path, name) => this.switchShowTo(path, name),
      createShow: (opts) => this.createShowNote(opts),
      duplicateShow: (path) => this.duplicateShowNote(path),
      toggleRowLocked: (key) => this.toggleShowRowLocked(key),
      writePlaceInterval: (p, a, b) => this.writePlaceIntervalOp(p, a, b),
      writeRouteInterval: (r, a, b) => this.propsPanel ? this.propsPanel.writeRouteInterval(r, a, b) : Promise.resolve(false),
      writeClipRange: async (key, range) => {
        const active = this.plugin.settings.activeScene;
        if (!active) return false;
        const ok = await this.plugin.writeStoryClipRange(
          active,
          key,
          range ? clipRangeOf(range.start, range.end) : null
        );
        if (!ok) return false;
        // 覆盖变了：地图轨道（含缓存）、特效、声场、谱面都要按新有效区间重算
        this.syncStoryLanes();
        this.syncFx();
        this.syncAudio();
        this.invalidate();
        if (this.tracks?.visible) this.tracks.refresh();
        return true;
      },
      writeClipGhost: async (key, on) => {
        const active = this.plugin.settings.activeScene;
        if (!active) return false;
        const ok = await this.plugin.writeStoryClipGhost(active, key, on);
        if (ok) this.invalidate();
        return ok;
      },
      writeClipHidden: async (key, on) => {
        const active = this.plugin.settings.activeScene;
        if (!active) return false;
        const ok = await this.plugin.writeStoryClipHidden(active, key, on);
        if (ok) {
          this.invalidate();
          if (this.tracks?.visible) this.tracks.refresh();
        }
        return ok;
      },
      writeClipKeyframes: async (key, frames) => {
        const active = this.plugin.settings.activeScene;
        if (!active) return false;
        const ok = await this.plugin.writeStoryClipKeyframes(active, key, frames);
        if (ok) this.invalidate();
        return ok;
      },
      writeKeys: (p, keys) => this.writePlaceKeys(p, keys),
      resolveMaterial: (id) => {
        const places = this.plugin.index.places;
        let p = places.find((x) => x.id === id) ?? places.find((x) => x.legacyIds?.includes(id));
        if (!p && id.includes("#")) {
          // 旧轨道里存的是「路径#全库计数」：路径本身没变，按路径回查
          const path = id.slice(0, id.lastIndexOf("#"));
          const cands = places.filter((x) => x.path === path);
          if (cands.length === 1) p = cands[0];
        }
        if (p) return { kind: "place", place: p };
        const r = this.plugin.index.routes.find((x) => x.path === id || x.id === id);
        if (r) return { kind: "route", route: r };
        return null;
      },
      samplePlace: (p, year) => this.samplePlaceAnim(p, year),
      close: () => this.closeShow(),
      getShowHeight: () => this.plugin.settings.showHeight ?? 540,
      // 只写盘，不走 saveSettings 的全局 refreshViews——拖动结束不该重建所有视图
      saveShowHeight: (h) => {
        this.plugin.settings.showHeight = Math.round(h);
        void this.plugin.saveData(this.plugin.settings);
      },
      getShowPlWidth: () => this.plugin.settings.showPlWidth ?? 198,
      saveShowPlWidth: (w) => {
        this.plugin.settings.showPlWidth = Math.round(w);
        void this.plugin.saveData(this.plugin.settings);
      },
      saveShowOrder: (paths) => {
        if (this.plugin.showEditLocked()) {
          new Notice(
            "方舆：演出数据已关闭，演出册顺序只读。\n" +
              "可重新开启演出数据；需要把 v1 轨道带回演出笔记时，执行一次性命令「迁移：把演出数据写回演出笔记」。",
            8000
          );
          return;
        }
        const before = this.plugin.currentShowOrderPaths();
        // 顺序的唯一权威是 `方舆/演出/index.json`；settings.showOrder 只作旧库只读兜底，不再写入。
        void this.plugin.saveShowOrder(paths);
        // 拖动一次 = 一条撤销项：只回滚索引顺序。
        this.plugin.pushShowOrderUndo("拖动演出顺序", before, paths);
      },
      app: this.app,
    });
    this.tracks.setVisible(!!this.plugin.settings.showTracks);
    this.trkBtn?.toggleClass("is-active", !!this.plugin.settings.showTracks);
    this.syncTimeBarVisibility();

    // 幕字幕条：浮在地图底部，pointer-events:none 不挡操作
    this.actBarEl = this.mapWrap.createDiv({ cls: "fy-actbar is-hidden" });
  }

  private _trkRebuild = 0;

  /** 切场 / 熄灭（演出台与属性面板「引用 → 跳到演出」共用）。
   *  不走 plugin.switchScope 的全局 refreshViews：那条链在当前球体视图里会卡在取景/刷新中间态。 */
  async switchShowTo(path: string, name?: string): Promise<void> {
    // 切场即退出绘制态：画笔只属于当前会话/当前场，不跟着演出走
    this.exitRouteDrawMode();
    try {
      const prev = this.plugin.settings.activeScene;
      if (path) this.clearTimeFilter();
      this.plugin.settings.activeScene = path;
      // 演出只引用当前图志素材；切场与熄灭都不改图志、素材目录或成员。
      if (!path && prev) this.plugin.setActFocus(null);
      const atlasId = this.plugin.settings.activeAtlasId || SYSTEM_ATLAS_ID;
      this.plugin.settings.activeAtlasId = atlasId;
      // 切场 / 熄灭：上一场的上场层覆盖立刻作废，画面交还图层管理
      this.showLayers = null;
      // 直接写盘：saveSettings 会顺带触发全局 refreshViews，那条链在当前球体视图会卡住
      await this.plugin.saveData(this.plugin.settings);
      await this.plugin.index.rebuild({
        activeScene: path,
        browseScope: this.plugin.settings.browseScope,
        atlasId,
      });
      if (await this.plugin.ensureAtlasForCurrentContext()) {
        await this.plugin.index.rebuild({
          activeScene: path,
          browseScope: this.plugin.settings.browseScope,
          atlasId: this.plugin.settings.activeAtlasId,
        });
      }
      this.plugin.applyActiveAtlasVisual();
      this.updateTimeBounds();
      this.refresh();
      // 熄灭 = 浏览全部素材，不该停在演出的最后一年；年份归 null 才会显示全部存世态。
      if (!path) this.setYear(null);
      this.invalidate();
      if (this.plugin.index.places.length) this.fitToPlaces(this.plugin.index.places, false);
      else if (this.plugin.index.atlasWorld) this.fitWorld();
      else this.fitAll(false);
      this.updateStatus(true);
      new Notice(
        path
          ? `方舆：演出 → ${name || path.split("/").pop()}`
          : `方舆：演出已熄灭 · 浏览「${this.plugin.settings.browseScopeName || "全部"}」`
      );
    } catch (e) {
      console.error("[fangyu] 演出台切场失败", e);
      this.refresh();
      this.invalidate();
    }
  }

  /** 属性面板引用列表 → 跳到某一场演出：切场后打开演出台（轨道由演出台按素材 key 定位）。 */
  async openShowRef(storyPath: string): Promise<void> {
    await this.switchShowTo(storyPath);
    this.openShowEditor();
  }

  /** 行政反查（只读）：坐标落在哪个省 / 哪个国家；边界没加载或落海 → 空串，界面整行不显示。 */
  adminAreaOf(p: Place): string {
    if (p.world) return "";
    const inRing = (rings: number[][], lng: number, lat: number): boolean => {
      let inside = false;
      for (const ring of rings || []) {
        if (!Array.isArray(ring) || ring.length < 6) continue;
        let hit = false;
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
          const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
          if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit;
        }
        if (hit) inside = !inside;
      }
      return inside;
    };
    for (const q of this.outline?.provinces ?? []) {
      const [a, b, c, d] = q.box;
      if (p.gLng < a || p.gLng > c || p.gLat < b || p.gLat > d) continue;
      if (inRing(q.rings, p.gLng, p.gLat)) return q.name;
    }
    for (const k of this.world?.countries ?? []) {
      const [a, b, c, d] = k.box;
      if (p.gLng < a || p.gLng > c || p.gLat < b || p.gLat > d) continue;
      if (inRing(k.rings, p.gLng, p.gLat)) return countryZh(k.name);
    }
    return "";
  }

  /** 路线编辑已并入属性面板：选中的路线在「属性」里改。 */
  openRouteStudio() {
    this.dock?.revealTool("props");
    this.dock?.refreshToolBody("props");
  }

  /** 骨架 / 皮肤 / 动画的构造入口，独立于路线属性。 */
  openRouteDraw() {
    this.dock?.revealTool("draw");
    this.dock?.refreshToolBody("draw");
  }

  /** 打开演出台（素材包导入后直接落到演出册；不靠用户再找入口） */
  openShowEditor() {
    this.plugin.settings.showTracks = true;
    void this.plugin.saveData(this.plugin.settings);
    this.tracks?.setVisible(true);
    this.trkBtn?.addClass("is-active");
    this.syncTimeBarVisibility();
    this.refreshTracks();
  }

  toggleTracks() {
    const on = !this.tracks?.visible;
    this.plugin.settings.showTracks = on;
    void this.plugin.saveSettings();
    this.tracks?.setVisible(on);
    this.trkBtn?.toggleClass("is-active", on);
    this.syncTimeBarVisibility();
    if (on) this.refreshTracks();
  }

  /** 数据健康检查：只读扫描索引、故事轨道和图层成员表。 */
  openHealthCheck() {
    new HealthModal(this.app, {
      report: this.buildHealthReport(),
      onRecheck: () => this.buildHealthReport(),
      onLocate: (item) => this.locateHealth(item),
      onFix: (item) => this.fixHealth(item),
    }).open();
  }

  /** 数据审计：把同一份只读体检结果写成稳定 JSON，交给 tools/audit-fangyu.mjs 对比基线。 */
  async exportAuditReport(): Promise<void> {
    const report = this.buildHealthReport();
    const doc = buildAuditReport(report, { pluginVersion: this.plugin.manifest.version });
    const folder = "方舆/审计";
    const path = `${folder}/health.json`;
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    await this.app.vault.adapter.write(path, JSON.stringify(doc, null, 2));
    new Notice(`方舆：审计报告 → ${path}（${doc.counts.error} 错 / ${doc.counts.warn} 警 / ${doc.counts.info} 提示）`);
  }

  /** Agent 索引：把当前图志压成只读 JSON，供外部 Agent 与 tools/agent-query.mjs 查询。
   *  只含库内相对路径；不写笔记、不改演出数据、不联网。 */
  async exportAgentIndex(): Promise<void> {
    const idx = this.plugin.index;
    const active = idx.storyPath ? idx.sceneNotes.find((n) => n.path === idx.storyPath) : undefined;
    const doc = buildAgentIndex(
      {
        places: idx.places,
        routes: idx.routes,
        stories: idx.sceneNotes.map((n) => ({
          path: n.path,
          name: n.name,
          range: n.range ?? null,
          timebase: n.timebase ?? null,
          inactive: n.inactive,
          layers: n.schedule?.layers,
          texts: n.texts ?? [],
          cameras: n.cameras ?? [],
        })),
        layers: this.plugin.settings.layers.map((l) => l.name),
      },
      {
        pluginVersion: this.plugin.manifest.version,
        activeStory: active ? { name: active.name, note: active.path } : null,
      }
    );
    const folder = "方舆/agent";
    const path = `${folder}/index.json`;
    if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
    await this.app.vault.adapter.write(path, JSON.stringify(doc, null, 2));
    new Notice(
      `方舆：Agent 索引 → ${path}（${doc.counts.places} 点 / ${doc.counts.routes} 路线 / ${doc.counts.stories} 场演出）`
    );
  }

  private buildHealthReport(): HealthReport {
    const idx = this.plugin.index;
    const scenes = idx.sceneNotes.map((n) => {
      let lanes: string[][] = [];
      if (!n.inactive) {
        const v1 = this.plugin.showLanesOf(n.path);
        if (v1) lanes = v1;
        else {
          const f = this.app.vault.getAbstractFileByPath(n.path);
          const fm = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter : null;
          lanes = parseLanes(fm?.["轨道"] ?? fm?.tracks);
        }
      }
      return {
        path: n.path,
        name: n.name,
        range: n.range ?? null,
        timebase: n.timebase ?? null,
        texts: n.texts ?? [],
        cameras: n.cameras ?? [],
        lanes,
        clipRanges: n.inactive ? undefined : Object.fromEntries(this.plugin.showClipRangesOf(n.path)),
        inactive: n.inactive,
      };
    });
    return checkHealth({
      places: idx.places,
      routes: idx.routes,
      scenes,
      layers: this.plugin.settings.layers.map((l) => ({ id: l.id, name: l.name, members: l.members })),
      memberExists: (p) => !!this.app.vault.getAbstractFileByPath(p),
      existIssues: idx.existIssues,
      placeIssues: idx.placeIssues,
      // 同一篇笔记的多个点共享文件级规则表：按 路径+字段+序号 去重，别报 N 遍
      chronicleIssues: (() => {
        const seen = new Set<string>();
        const out: Array<{
          path: string;
          field: "名称沿革" | "出处沿革";
          index: number;
          segment: string;
          reason: string;
        }> = [];
        for (const p of idx.places) {
          for (const [field, table] of [
            ["名称沿革", p.nameChronicle],
            ["出处沿革", p.sourceChronicle],
          ] as const) {
            for (const it of table?.issues ?? []) {
              const key = `${p.path}|${field}|${it.index}`;
              if (seen.has(key)) continue;
              seen.add(key);
              out.push({ path: p.path, field, index: it.index, segment: it.segment, reason: it.reason });
            }
          }
        }
        return out;
      })(),
    });
  }

  /** 健康页的「修复」只做一件确定的事：把成员表里已经指向不存在文件的路径摘掉。
   *  不碰演出 `p:` / `clip.id`，也不碰笔记正文。 */
  private fixHealth(item: HealthItem) {
    if (item.fix?.kind !== "remove-stale-members") return;
    const layer = this.plugin.settings.layers.find(
      (l) => l.id === item.fix!.layerId || l.name === item.fix!.layerId
    );
    if (!layer?.members?.length) return;
    const before = layer.members.slice();
    layer.members = before.filter((m) => !m || this.app.vault.getAbstractFileByPath(m));
    if (layer.members.length === before.length) return;
    const layerId = layer.id;
    /** 撤销/重做时重新按 id 找层：期间 settings.layers 可能被别的操作整组替换。 */
    const applyMembers = async (members: string[]) => {
      const l = this.plugin.settings.layers.find((x) => x.id === layerId);
      if (!l) return;
      l.members = members.slice();
      await this.plugin.saveSettings();
      this.afterLayerMembershipChange();
    };
    this.pushOp(
      `清理失效成员 · ${layer.name}`,
      () => applyMembers(before),
      () => applyMembers(before.filter((m) => !m || this.app.vault.getAbstractFileByPath(m)))
    );
    this.afterLayerMembershipChange();
  }

  private locateHealth(item: HealthItem) {
    const idx = this.plugin.index;
    if (item.kind === "layer") {
      this.dock?.revealTool("layers");
      return;
    }
    if (item.kind === "pack") {
      this.plugin.openPresetBrowser();
      return;
    }
    if (item.kind === "route") {
      const r = idx.routes.find((x) => x.path === item.ref || x.id === item.ref || x.path === item.path);
      if (r) {
        this.focusRoutePath(r);
        if (r.stops.length) this.fitToPlaces(r.stops.map((st) => ({ gLat: st.gLat, gLng: st.gLng }) as any));
        return;
      }
    }
    if (item.kind === "place" || item.kind === "coord") {
      const p = idx.places.find((x) => x.id === item.ref) ?? idx.places.find((x) => x.path === item.path);
      if (p) {
        this.select(p);
        this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 8), 420);
        return;
      }
    }
    if (item.path) {
      const f = this.app.vault.getAbstractFileByPath(item.path);
      if (f instanceof TFile) {
        this.openNoteFile(item.path);
        return;
      }
    }
    new Notice("这条问题没有可定位的笔记");
  }

  /** 命令面板入口：打开/关闭区间筛选。 */
  toggleTimeRange(): void {
    this.toggleTimeFilter();
  }

  // ---------- 视图书签 ----------

  viewBookmarks(): Array<{ id: string; name: string; sub: string }> {
    const list = this.plugin.settings.viewBookmarks ?? [];
    return list.map((b) => ({ id: b.id, name: b.name, sub: this.bookmarkSub(b) }));
  }

  private bookmarkSub(b: ViewBookmark): string {
    const span = b.range
      ? `${formatYearShort(b.range.start)}–${formatYearShort(b.range.end)}`
      : b.year == null
      ? "全部年代"
      : formatYearShort(b.year);
    const focus = [b.focus?.country, b.focus?.admin1].filter(Boolean).join(" / ") || "全世界";
    return `${span} · ${focus}`;
  }

  saveViewBookmark(): void {
    if (this.plugin.settings.activeScene || this.showMode) {
      new Notice("演出 / 演示中不能存视图书签：先退出演出");
      return;
    }
    const n = (this.plugin.settings.viewBookmarks ?? []).length + 1;
    const modal = new BookmarkNameModal(this.app, {
      defaultName: `书签 ${n}`,
      onSubmit: async (name) => {
        const bm: ViewBookmark = {
          id: `bm${Date.now().toString(36)}`,
          name,
          center: { lng: this.center.lng, lat: this.center.lat },
          zoom: this.zoom,
          year: this.timeFilter ? null : this.year,
          range: this.timeFilter ? { ...this.timeFilter } : null,
          focus: { ...this.plugin.settings.focus },
          hiddenLayers: this.plugin.settings.layers.filter((l) => l.hidden).map((l) => l.id),
          at: Date.now(),
        };
        const list = [...(this.plugin.settings.viewBookmarks ?? []), bm];
        this.plugin.settings.viewBookmarks = list.slice(-50);
        await this.plugin.saveData(this.plugin.settings);
        new Notice(`已保存视图书签：${name}`, 3200);
        return true;
      },
    });
    modal.open();
  }

  applyViewBookmark(id: string): void {
    if (this.plugin.settings.activeScene || this.showMode) {
      new Notice("演出 / 演示中不能跳视图书签：先退出演出");
      return;
    }
    const b = (this.plugin.settings.viewBookmarks ?? []).find((x) => x.id === id);
    if (!b) { new Notice("书签已不存在"); return; }
    const s = this.plugin.settings;
    this.setCenter({ lng: Number(b.center.lng), lat: Number(b.center.lat) });
    this.zoom = Number(b.zoom);
    s.focus = { country: b.focus?.country ?? "", admin1: b.focus?.admin1 ?? "" };
    const hidden = new Set(b.hiddenLayers ?? []);
    for (const l of s.layers) l.hidden = hidden.has(l.id);
    this.refreshLayerIndex();
    this.resolveLayers();
    this.dock?.renderDock();
    this.dock?.refreshToolBody("layers");
    void this.plugin.saveData(s);
    this.player?.pause();
    if (b.range && b.range.end - b.range.start >= 0.1) {
      this.timeFilter = { start: b.range.start, end: b.range.end };
      this.year = null;
      this.sceneRuntime?.setYear(null);
      this.syncTimeFilterUI();
    } else {
      this.setYear(b.year ?? null);
    }
    this.invalidate();
    this.updateStatus(true);
    new Notice(`已回到书签：${b.name}`, 2600);
  }

  manageViewBookmarks(): void {
    new BookmarkManagerModal(this.app, {
      items: this.viewBookmarks(),
      onApply: (id) => this.applyViewBookmark(id),
      onDelete: async (id) => {
        const s = this.plugin.settings;
        s.viewBookmarks = (s.viewBookmarks ?? []).filter((b) => b.id !== id);
        await this.plugin.saveData(s);
        return this.viewBookmarks();
      },
    }).open();
  }

  /** 时间条与演出台头部是同一套控件，同屏只留一套（16 号批 3b）。
   *  演出台开着就把时间条收起来，否则屏幕上有两份播放键、两个年份框。
   *  例外：演出模式里时间条反过来要露出来，它就是那条「迷你播放条」。 */
  private syncTimeBarVisibility() {
    const hidden = !this.showMode && !!this.tracks?.visible;
    this.timeBar?.toggleClass("is-hidden", hidden);
    this.cursorBlocks?.toggleClass("is-hidden", hidden);
  }

  /** 边界总开关；具体级别由缩放自动决定。 */
  toggleOutline(): void {
    this.plugin.settings.outlineEnabled = !this.plugin.settings.outlineEnabled;
    void this.plugin.saveSettings();
    this.invalidate();
    this.updateStatus(true);
  }

  /** 球面经纬网开关：顶栏「经纬网」章用（图面面板那组 2026-10-28 撤了） */
  toggleGraticule(): void {
    const s = this.plugin.settings;
    s.globeGraticule = !s.globeGraticule;
    void this.plugin.saveSettings();
    this.ensureGrid();
    if (this.gridFade <= 0.004) this.invalidate();
  }

  /** 底图地名总开关；国/省/市/县随缩放自动交接。 */
  toggleLabels(): void {
    this.plugin.settings.outlineLabels = !this.plugin.settings.outlineLabels;
    void this.plugin.saveSettings();
    if (this.plugin.settings.outlineLabels) void this.ensureSmallCountries();
    this.invalidate();
    this.updateStatus(true);
  }

  /** 标点名字上图开关：顶栏「名字」章用（视图类，不动数据） */
  togglePlaceLabels(): void {
    const s = this.plugin.settings;
    s.placeLabels = !s.placeLabels;
    void this.plugin.saveSettings();
    // 章上的「开/关」是状态模型的一部分，不重算就会停在旧字（真机验出来过一次）
    this.updateStatus(true);
    this.invalidate();
  }

  /** 聚焦选择器：顶栏「聚焦」章打开（原「图面」面板里的聚焦组，2026-10-28 搬出） */
  openFocusPicker(): void {
    void this.ensureWorld().then(() => {
      new FocusModal(this.app, {
        focus: () => ({ ...this.plugin.settings.focus }),
        countries: () => this.focusCountryOptions(),
        admin1Options: (country) => this.focusAdmin1Options(country),
        admin1Ready: (country) => this.focusAdmin1Ready(country),
        ensureAdmin1: (country) => this.ensureFocusAdmin1(country),
        apply: (focus) => this.applyFocus(focus),
      }).open();
    });
  }

  private focusCountryOptions(): Array<{ value: string; label: string }> {
    const rows = (this.world?.countries || []).map((c) => ({
      value: c.name,
      label: countryZh(c.name),
    }));
    if (!rows.some((r) => r.value === "中国")) rows.push({ value: "中国", label: "中国" });
    const seen = new Set<string>();
    return rows
      .sort((a, b) => a.label.localeCompare(b.label, "zh"))
      .filter((r) => (seen.has(r.value) ? false : (seen.add(r.value), true)));
  }

  private focusAdmin1Options(country: string): Array<{ value: string; label: string }> {
    if (country === "中国") {
      return (this.outline?.provinces || []).map((p) => ({ value: p.name, label: p.name }));
    }
    const c = this.worldAdmin1?.byCountry.get(country);
    return (c?.areas || []).map((a) => ({
      value: a.name,
      label: a.zh ? (a.type ? `${a.zh}（${a.type}）` : a.zh) : a.name,
    }));
  }

  private focusAdmin1Ready(country: string): boolean {
    // 中国：省界由简图数据提供，通常已在；外国：世界行政区数据加载完才算就绪
    // （数据集在但没有这个国家也算就绪，否则选择器会一直转圈）
    return country === "中国" ? true : !!this.worldAdmin1;
  }

  private async ensureFocusAdmin1(country: string): Promise<void> {
    if (!country || country === "中国" || this.worldAdmin1) return;
    await this.ensureWorldAdmin1();
  }

  private applyFocus(focus: { country: string; admin1: string }): void {
    this.plugin.settings.focus = { country: focus.country, admin1: focus.admin1 };
    void this.plugin.saveSettings();
    this.fitToFocus();
    this.invalidate();
    this.updateStatus(true);
  }

  /** 演出模式 2.0：藏起工具坞 / 状态栏 / 演出台，只留字幕、时间条和演示 HUD。
   *  Esc 退出（见 handleEscape 的第一条）；退出恢复进入前的年份 / 聚焦 / 区间。 */
  private showMode = false;
  private showModeSnapshot: {
    year: number | null;
    focus: { country: string; admin1: string };
    activeScene: string;
    range: { start: number; end: number } | null;
  } | null = null;
  private presentHud?: HTMLElement;
  private presentLabel?: HTMLElement;
  private presentDots?: HTMLElement;
  private presentPrev?: HTMLButtonElement;
  private presentNext?: HTMLButtonElement;
  private presentPlay?: HTMLButtonElement;
  private presentTimer = 0;

  toggleShowMode(on = !this.showMode) {
    if (on === this.showMode) return;
    if (on) {
      const snap = {
        year: this.year,
        focus: { ...this.plugin.settings.focus },
        activeScene: this.plugin.settings.activeScene,
        range: this.timeFilter ? { ...this.timeFilter } : null,
      };
      if (this.timeFilter) this.clearTimeFilter();
      this.showModeSnapshot = snap;
      this.showMode = true;
      this.contentEl.addClass("is-showmode");
      this.syncTimeBarVisibility();
      this.buildPresentHud();
      const scene = this.plugin.index.sceneRange;
      if (snap.activeScene && scene) {
        this.setYear(scene.start);
        this.playShowWindow(scene.start, scene.end);
      }
      this.updateStatus(true);
      this.syncPresentHud();
      this.presentTimer = window.setInterval(() => this.syncPresentHud(), 250);
      new Notice("方舆：演示模式 · Esc 退出", 2800);
      return;
    }
    this.player?.pause();
    if (this.presentTimer) { window.clearInterval(this.presentTimer); this.presentTimer = 0; }
    this.showMode = false;
    this.contentEl.removeClass("is-showmode");
    this.presentHud?.remove();
    this.presentHud = undefined;
    this.presentLabel = undefined;
    this.presentDots = undefined;
    this.presentPrev = undefined;
    this.presentNext = undefined;
    this.presentPlay = undefined;
    this.syncTimeBarVisibility();
    const snap = this.showModeSnapshot;
    this.showModeSnapshot = null;
    if (snap) {
      this.plugin.settings.focus = { ...snap.focus };
      if (snap.range) {
        this.year = null;
        this.sceneRuntime?.setYear(null);
        this.timeFilter = { ...snap.range };
        this.syncTimeFilterUI();
      } else {
        this.setYear(snap.year);
      }
      void this.plugin.saveData(this.plugin.settings);
    }
    this.invalidate();
    this.updateStatus(true);
    new Notice("方舆：已退出演示模式", 2000);
  }

  private presentationChapters(): TextMaterial[] {
    if (!this.plugin.settings.activeScene) return [];
    return (this.plugin.index.storyTexts ?? []).slice().sort((a, b) => a.from - b.from || a.to - b.to);
  }

  private currentChapterIndex(texts: TextMaterial[]): number {
    const y = this.year;
    if (y == null) return -1;
    let idx = -1;
    for (let i = 0; i < texts.length; i++) {
      if (texts[i].from <= y + 1e-6) idx = i;
    }
    return idx;
  }

  private buildPresentHud(): void {
    this.presentHud?.remove();
    const hud = this.mapWrap.createDiv({ cls: "fy-present-hud" });
    this.presentHud = hud;
    const left = hud.createDiv({ cls: "ph-left" });
    left.createSpan({ cls: "ph-k", text: "演示" });
    this.presentLabel = left.createSpan({ cls: "ph-ch", text: "自由浏览" });
    const mid = hud.createDiv({ cls: "ph-mid" });
    this.presentPrev = mid.createEl("button", { cls: "ph-btn", text: "‹ 上一章" });
    this.presentPlay = mid.createEl("button", { cls: "ph-btn play", text: "▶" });
    this.presentNext = mid.createEl("button", { cls: "ph-btn", text: "下一章 ›" });
    this.presentPrev.setAttribute("aria-label", "上一章");
    this.presentNext.setAttribute("aria-label", "下一章");
    this.presentPlay.setAttribute("aria-label", "播放或暂停");
    this.presentPrev.dataset.fyHint = "上一章";
    this.presentNext.dataset.fyHint = "下一章";
    this.presentPlay.dataset.fyHint = "播放 / 暂停";
    this.presentDots = mid.createDiv({ cls: "ph-dots" });
    this.presentPrev.onclick = () => this.presentationMove(-1);
    this.presentNext.onclick = () => this.presentationMove(1);
    this.presentPlay.onclick = () => this.togglePlay();
    const right = hud.createDiv({ cls: "ph-right" });
    const volWrap = right.createDiv({ cls: "ph-vol" });
    volWrap.createSpan({ text: "声" });
    const vol = volWrap.createEl("input", { type: "range", cls: "ph-volume" });
    vol.min = "0";
    vol.max = "1";
    vol.step = "0.01";
    vol.value = String(this.plugin.settings.soundVolume ?? 0.45);
    vol.setAttribute("aria-label", "演示音量");
    vol.dataset.fyHint = "演示音量";
    vol.addEventListener("input", () => {
      this.plugin.settings.soundVolume = Number(vol.value);
      this.audio?.setVolume(this.plugin.settings.soundVolume);
    });
    vol.addEventListener("change", () => void this.plugin.saveData(this.plugin.settings));
    const exit = right.createEl("button", { cls: "ph-exit", text: "退出 · Esc" });
    exit.setAttribute("aria-label", "退出演示模式");
    exit.dataset.fyHint = "退出演示";
    exit.onclick = () => this.toggleShowMode(false);
  }

  private presentationMove(dir: -1 | 1): void {
    const texts = this.presentationChapters();
    if (!texts.length) return;
    const idx = this.currentChapterIndex(texts);
    const next = idx < 0 ? (dir > 0 ? 0 : 0) : Math.max(0, Math.min(texts.length - 1, idx + dir));
    this.presentationJump(texts[next].from);
  }

  private presentationJump(year: number): void {
    const scene = this.plugin.index.sceneRange;
    if (this.player) {
      this.player.inPoint = scene?.start ?? this.timeMin;
      this.player.outPoint = scene?.end ?? this.timeMax;
    }
    this.setYear(year);
    this.invalidate();
    this.syncPresentHud();
  }

  private syncPresentHud(): void {
    if (!this.showMode || !this.presentHud) return;
    const texts = this.presentationChapters();
    if (this.presentPlay) {
      this.presentPlay.textContent = this.player?.playing ? "❚❚" : "▶";
      this.presentPlay.setAttribute("aria-label", this.player?.playing ? "暂停" : "播放");
    }
    if (!texts.length) {
      if (this.presentLabel) this.presentLabel.setText("自由浏览");
      if (this.presentPrev) this.presentPrev.style.display = "none";
      if (this.presentNext) this.presentNext.style.display = "none";
      if (this.presentPlay) this.presentPlay.style.display = "none";
      if (this.presentDots) this.presentDots.empty();
      return;
    }
    if (this.presentPrev) this.presentPrev.style.display = "";
    if (this.presentNext) this.presentNext.style.display = "";
    if (this.presentPlay) this.presentPlay.style.display = "";
    const idx = this.currentChapterIndex(texts);
    const shown = idx < 0 ? texts[0] : texts[idx];
    if (this.presentLabel) {
      this.presentLabel.setText(
        idx < 0 ? `序 · 共 ${texts.length} 章` : `第 ${idx + 1} / ${texts.length} 章 · ${shown.text}`
      );
    }
    if (this.presentPrev) this.presentPrev.disabled = idx <= 0;
    if (this.presentNext) this.presentNext.disabled = idx >= texts.length - 1;
    if (this.presentDots) {
      const dots = this.presentDots;
      if (dots.childElementCount !== texts.length) {
        dots.empty();
        texts.forEach((t, i) => {
          const d = dots.createEl("button", { cls: "ph-dot" });
          d.title = t.text;
          d.setAttribute("aria-label", `跳到第 ${i + 1} 章：${t.text}`);
          d.onclick = () => this.presentationJump(texts[i].from);
        });
      }
      Array.from(dots.children).forEach((el, i) => {
        el.classList.toggle("on", i === idx);
        el.classList.toggle("done", i < idx);
      });
    }
  }

  private refreshTracks() {
    if (!this.tracks?.visible) return;
    this.tracks.refresh();
    // 轨道编辑（拖素材/改区间）落盘后，地图的谱面成员与特效计划要跟上；
    // 只刷演出台会让画面继续用上一版轨道。
    this.syncStoryLanes();
    this.syncFx();
    this.syncAudio();
  }

  /** 当前故事的通用轨：优先读 `方舆/演出/`（v1），没有记录再回退笔记 `轨道:`。
   *  文字素材没写进轨道就自动打包到顶部。 */
  private syncStoryLanes() {
    const active = this.plugin.settings.activeScene;
    if (!active) {
      this.storyLanes = [];
      this.setStoryClipRanges(new Map());
      return;
    }
    const v1 = this.plugin.showLanesOf(active);
    const f = this.app.vault.getAbstractFileByPath(active);
    const fm = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter : null;
    const raw = v1 ?? fm?.["轨道"] ?? fm?.tracks;
    this.storyLanes = compactLanes(
      normalizeLaneKeys(
        normalizeStoryLanes(raw, this.plugin.index.storyTexts ?? [], this.plugin.index.storyCameras ?? []),
        this.plugin.index.places
      )
    );
    this.setStoryClipRanges(this.plugin.showClipRangesOf(active));
  }

  /** 片段覆盖变了：丢掉按 place.id 缓存的轨道，下一帧按有效区间重新编译。 */
  private setStoryClipRanges(next: Map<string, RangeV1>) {
    const sig = JSON.stringify(Array.from(next));
    if (sig === this.storyClipRangesSig) return;
    this.storyClipRangesSig = sig;
    this.storyClipRanges = next;
    this.trackCache.clear();
    this.emphasisCache.clear();
  }

  private buildShowData(): ShowData {
    const idx = this.plugin.index;
    const s = this.plugin.settings;
    const active = s.activeScene || "";
    const meta = idx.sceneNotes.find((x) => x.path === active) || null;
    const fallbackName = active ? active.split("/").pop()!.replace(/\.md$/i, "") : "未选演出";
    const sceneFile = active ? this.app.vault.getAbstractFileByPath(active) : null;
    const sceneFm = sceneFile instanceof TFile
      ? this.app.metadataCache.getFileCache(sceneFile)?.frontmatter
      : null;
    // 谱面素材优先来自 `方舆/演出/`（v1）；没有记录才回退场景笔记的 `轨道:`。
    const rawTracks = (active ? this.plugin.showLanesOf(active) : null) ?? sceneFm?.["轨道"] ?? sceneFm?.tracks;
    // 谱面素材只认这场演出的轨道。没选故事 = 谱面是空的：演出台播的是故事，
    // 标点 / 路线是随时可建的静态素材，把它们各铺一轨凑成「全库总谱」既播不了也写不回（轨道: 没地方落）。
    const lanes = active
      ? compactLanes(normalizeLaneKeys(normalizeStoryLanes(rawTracks, meta?.texts ?? [], meta?.cameras ?? []), idx.places))
      : [];
    const trackKeys = flattenLanes(lanes);
    // 轨道锁是编辑视图状态，和 rowHidden 一样放 settings：
    // 写场景笔记 frontmatter 会触发索引重建 + metadataCache 竞态，拖锁时整页会卡。
    const lockedKeys = Object.keys(s.rowLocked ?? {}).filter((k) => !!s.rowLocked?.[k]);
    const layers: ShowLayerInfo[] = [...s.layers]
      .sort((a, b) => b.order - a.order)
      .map((l) => ({
        id: l.id,
        name: l.name,
        color: l.style.color || this.colorOf(l.filter.type || l.name),
        hidden: !!l.hidden,
        order: l.order,
      }));
    const allRange = this.timeMap
      ? { min: this.timeMap.min, max: this.timeMap.max }
      : { min: this.timeMin, max: this.timeMax };
    // 演出册顺序只认用户拖出来的 `showOrder` + 路径兜底；**当前点亮哪一场不参与排序**。
    // 以前 active 排 0，点一下故事就把它顶到 01，整册编号跟着跳，长按排序也无从谈起。
    const customOrder = s.showOrder ?? {};
    const scenes = idx.sceneNotes.slice().sort((a, b) => {
      // v1 开启时顺序的权威在 index.json；settings.showOrder 只作为旧读法的兜底。
      const ra = this.plugin.showRankOf(a.path);
      const rb = this.plugin.showRankOf(b.path);
      if (ra != null || rb != null) {
        if (ra == null) return 1;
        if (rb == null) return -1;
        if (ra !== rb) return ra - rb;
      }
      const oa = customOrder[a.path];
      const ob = customOrder[b.path];
      if (oa != null || ob != null) {
        if (oa == null) return 1;
        if (ob == null) return -1;
        if (oa !== ob) return oa - ob;
      }
      return a.path.localeCompare(b.path, "zh");
    }).map((n) => ({ ...n, type: this.plugin.showTypeOf(n.path) }));
    return {
      activePath: active,
      activeName: meta?.name || fallbackName,
      activeFolder: meta?.folder || (active ? active.split("/").slice(0, -1).join("/") : ""),
      scenes,
      places: idx.places,
      routes: idx.routes,
      layers,
      cameras: meta?.cameras ?? [],
      sceneRange: idx.sceneRange,
      allRange,
      sceneSource: active ? idx.sceneSource : "",
      trackKeys,
      lanes,
      clipRanges: active ? Object.fromEntries(this.plugin.showClipRangesOf(active)) : {},
      ghostKeys: active ? this.plugin.showClipGhostsOf(active) : new Set(),
      clipKeyframes: active ? this.plugin.showClipKeyframesOf(active) : {},
      lockedKeys,
      clipHidden: active ? this.plugin.showClipHiddenOf(active) : {},
      texts: meta?.texts ?? [],
      sounds: active ? this.plugin.showSoundsOf(active) : [],
      schedule: meta?.schedule ?? null,
      timebase: meta?.timebase ?? null,
      look: idx.storyLook,
      sound: idx.storySound,
    };
  }

  /** 演出台的播放：入/出点用这一场的窗口，播放器仍是全局 Player */
  private playShowWindow(start: number, end: number) {
    const player = this.player;
    if (!player) return;
    if (player.playing) player.pause();
    if (this.plugin.settings.soundEnabled !== false) void this.audio?.unlock();
    if (this.year == null || this.year < start || this.year >= end) this.setYear(start);
    player.inPoint = start;
    player.outPoint = end;
    this.sceneRuntime?.togglePlay();
    player.inPoint = start;
    player.outPoint = end;
    this.syncTimeBar();
    this.tracks?.syncPlayhead();
    this.invalidate();
  }

  private async writePlaceIntervalOp(p: Place, a: number, b: number): Promise<boolean> {
    const r = await patchNote(this.app, p.path, (raw) =>
      setFieldLine(raw, ["存在", "存续", "existed", "period", "年代"], fmtInterval(a, b))
    );
    if (!r.ok) return false;
    if (!r.changed) return true;
    this.pushOp(
      `改存在区间 · ${p.label || p.title}`,
      () => this.writeRaw(p.path, r.before),
      () => this.writeRaw(p.path, r.after)
    );
    // 不在这里 await rebuildIndex()：它带着 refreshViews 整条链，站在演出台的写回队列里等，
    // 表现就是松手后 pendingWrites 挂几秒、最后弹一句「没写进笔记」（其实已经写了）。
    // Place 对象是索引里那一份（buildShowData 直接给 idx.places），改完即生效；
    // vault.modify 触发的 metadataCache.changed 会在防抖后重建一次，值是一样的。
    this.trackCache.clear();
    this.emphasisCache.clear();
    this.panel?.renderLayers();
    this.updateStatus(true);
    this.invalidate();
    return true;
  }

  private async writePlaceKeys(p: Place, keys: PlaceKeyframe[]): Promise<boolean> {
    const lines = keyframeBlockLines(keys);
    const r = await patchNote(this.app, p.path, (raw) =>
      setFieldBlock(raw, KEYFRAME_KEYS, lines.length ? lines : null)
    );
    if (!r.ok) return false;
    if (!r.changed) return true;
    this.pushOp(
      `改关键帧 · ${p.label || p.title}`,
      () => this.writeRaw(p.path, r.before),
      () => this.writeRaw(p.path, r.after)
    );
    // 同上：关键帧改完对象已生效，重建交给 changed 事件的防抖，别站在写回队列里等
    this.trackCache.clear();
    this.emphasisCache.clear();
    this.panel?.renderLayers();
    this.updateStatus(true);
    this.invalidate();
    return true;
  }

  private samplePlaceAnim(p: Place, year: number) {
    if (!this.timeMap) return null;
    const prev = this.year;
    this.year = year;
    const out = this.propsFor(p, null);
    this.year = prev;
    return {
      opacity: out.opacity,
      scale: out.scale,
      aura: out.aura,
      auraAlpha: out.auraAlpha,
      lift: out.lift,
      saturate: out.saturate,
      trail: out.trail,
    };
  }

  /** 行锁定切换：与显隐走同一套设置快照 + 撤销栈，误锁可 Ctrl+Z */
  private toggleShowRowLocked(key: string) {
    const s = this.plugin.settings;
    const before = this.settingsSnap();
    const m = (s.rowLocked ??= {});
    const on = !m[key];
    if (on) m[key] = true;
    else delete m[key];
    const after = this.settingsSnap();
    void this.plugin.saveSettings();
    this.panel?.renderLayers();
    this.pushOp(
      `${on ? "锁定" : "解锁"}演出行`,
      () => this.restoreSettingsSnap(before),
      () => this.restoreSettingsSnap(after)
    );
    this.invalidate();
    this.refreshTracks();
  }

  private closeShow() {
    this.plugin.settings.showTracks = false;
    void this.plugin.saveSettings();
    this.tracks?.setVisible(false);
    this.trkBtn?.removeClass("is-active");
    this.syncTimeBarVisibility();
  }

  private openNoteFile(path: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
    else new Notice("方舆：找不到笔记 " + path);
  }

  private async createShowNote(opts: { name: string; folder: string; start: number; end: number }): Promise<{ path: string; name: string } | null> {
    const name = safeNoteName(opts.name, { sub: "-", trim: true, fallback: "" });
    if (!name) { new Notice("方舆：演出名不能为空"); return null; }
    const folder = opts.folder.trim().replace(/^\/+|\/+$/g, "");
    const path = joinNotePath(folder, name + ".md");
    // 先查重再建目录：撞名时不该顺手留下一个空文件夹
    if (this.app.vault.getAbstractFileByPath(path)) { new Notice("方舆：同名笔记已存在"); return null; }
    await ensureFolder(this.app, folder);
    const text = showNoteLines({ name, folder, existed: fmtInterval(opts.start, opts.end) }).join("\n");
    if (!(await createNote(this.app, path, text))) { new Notice("方舆：同名笔记已存在"); return null; }
    // 显式登记：新建演出才建 `方舆/演出/` 文件；复制/改名不自动新建。
    await this.plugin.adoptShow(path, name);
    return { path, name };
  }

  private async duplicateShowNote(active: string): Promise<{ path: string; name: string } | null> {
    if (!active) { new Notice("方舆：先切到一场演出再复制"); return null; }
    const f = this.app.vault.getAbstractFileByPath(active);
    if (!(f instanceof TFile)) return null;
    const raw = await this.app.vault.read(f);
    const dir = active.includes("/") ? active.slice(0, active.lastIndexOf("/") + 1) : "";
    const name = f.basename + " 副本";
    const path = await uniqueNotePath((p) => !!this.app.vault.getAbstractFileByPath(p), dir, name);
    const text = setFieldLine(raw, ["名称", "name"], yamlQuote(name));
    if (!(await createNote(this.app, path, text))) return null;
    // 浅复制：笔记带文字/运镜/调度/时基，演出数据带轨道/区间/关键帧/章节。
    // 少了这一半，复制出来的场次只有字幕没有谱面（v1 的轨道不在笔记里）。
    const ok = await this.plugin.duplicateShowData(active, path, name);
    if (!ok) new Notice("方舆：演出笔记已复制，但谱面数据没跟过去（原场可能还没有 v1 数据）", 4000);
    return { path, name };
  }

  private buildTimeBar() {
    // 轴条先建：必须挂在 .fy-body 上，不能挂 mapWrap——mapWrap 是 overflow:hidden，
    // 轴条要占用顶部页边的 16px 缝，挂里面会被直接裁掉（2026-12-01 第一次部署踩过）。
    const axisHost = this.mapWrap.parentElement ?? this.mapWrap;
    const axis = axisHost.createDiv({ cls: "fy-timebar-axis" });
    this.timeAxis = axis;

    // 时期名浮层：axis 的兄弟、z-index 6（高于游标层 5）。用与 axis 内完全相同的几何
    // （left/right/top/height + band 的 left/width）定位，保证名字位置零偏移。
    const periodNames = axisHost.createDiv({ cls: "fy-period-names" });
    this.periodNames = periodNames;

    // 游标积木层：必须是 axis 的兄弟、挂在裁切层之外，否则会被阶梯一起裁掉。
    // 每行一块，初始隐藏；syncTimeBar 里按行演算卡位。
    const blocks = axisHost.createDiv({ cls: "fy-cursor-blocks" });
    this.cursorBlocks = blocks;
    this.cursorBlks = [];
    this.cursorBlkStuck = [];
    this.cursorBlkTimers = [];
    for (let i = 0; i < CURSOR_BLK_ROWS; i++) {
      const b = blocks.createDiv({ cls: "fy-cursor-blk" });
      // 高度多给 1px：让相邻块重叠，抹掉亚像素渲染留下的缝（常态要看着是一根无缝游标）。
      b.style.height = `${18 / CURSOR_BLK_ROWS + 1}px`;
      b.style.top = `${CURSOR_BLK_TOP + (i * 18) / CURSOR_BLK_ROWS}px`;
      // 过渡默认关闭：跟手移动零延迟。只有卡住/松开的那一帧才短暂开启错峰动画。
      this.cursorBlks.push(b);
    }

    const bar = this.mapWrap.createDiv({ cls: "fy-timebar" });
    this.timeBar = bar;

    // 两控件组：左组靠左、右组靠右，中间用 margin-left:auto 断开，不加连接元素。
    const leftGroup = bar.createDiv({ cls: "fy-time-left" });
    const rightGroup = bar.createDiv({ cls: "fy-time-right" });
    this.timeLeft = leftGroup;
    this.timeRight = rightGroup;
    // 位置：拖过就用 settings 里锁下的位移；没拖过先落 0，
    // 等布局稳下来由 snapTimeGroupsToEdges() 按画框实际宽度现算贴边。
    // 用 transform 而不是 padding，避免把中间的时间滑杆一起拉长。
    const savedX = this.plugin.settings.timeGroupX;
    const locked = Number.isFinite(savedX?.left) && Number.isFinite(savedX?.right);
    this.timeGroupsAuto = !locked;
    const lx0 = locked ? Number(savedX!.left) : 0;
    const rx0 = locked ? Number(savedX!.right) : 0;
    leftGroup.dataset.dragX = String(lx0);
    leftGroup.style.transform = `translateX(${lx0}px)`;
    rightGroup.dataset.dragX = String(rx0);
    rightGroup.style.transform = `translateX(${rx0}px)`;

    // 左组 ① 后退：双 chevron，上层蓝 / 下层黑（错位叠放）
    const prev = leftGroup.createEl("button", { cls: "fy-btn fy-time-step fy-time-step-ico" });
    this.setStepDoubleIcon(prev, "left");
    prev.title = "后退 0.1 年（按住 Shift 退 1 年）";
    prev.dataset.fyHint = "后退 0.1 年";
    prev.onclick = (ev: MouseEvent) => {
      prev.blur();
      this.stepYear(ev.shiftKey ? -1 : -0.1);
    };

    // 左组 ② 年份框
    this.yearField = buildYearField(
      leftGroup,
      { getYear: () => this.year, setYear: (y) => { this.setYear(y); this.markUserYear(y); } },
      "fy-time-year"
    );

    // 左组 ③ 前进：双 chevron，上层蓝 / 下层黑
    const next = leftGroup.createEl("button", { cls: "fy-btn fy-time-step fy-time-step-ico" });
    this.setStepDoubleIcon(next, "right");
    next.title = "前进 0.1 年（按住 Shift 进 1 年）";
    next.dataset.fyHint = "前进 0.1 年";
    next.onclick = (ev: MouseEvent) => {
      next.blur();
      this.stepYear(ev.shiftKey ? 1 : 0.1);
    };

    // 左组 ④ 播放倍速
    const sp = leftGroup.createEl("button", { cls: "fy-btn fy-time-speed", text: "1×" });
    this.speedBtn = sp;
    sp.title = "播放倍速";
    sp.dataset.fyHint = "播放倍速";
    sp.onclick = () => {
      sp.blur();
      this.cycleSpeed();
    };

    // 左组 ⑤ 循环：原先只在演出台头部，收起演出台就没有入口，挪到倍速后面
    const loop = leftGroup.createEl("button", { cls: "fy-btn fy-time-loop", text: "LOOP" });
    this.loopBtn = loop;
    loop.title = "循环播放";
    loop.dataset.fyHint = "循环播放";
    loop.onclick = () => {
      loop.blur();
      this.toggleLoop();
    };

    // 左组 ⑥ 播放
    const play = leftGroup.createEl("button", { cls: "fy-btn fy-time-play", text: "▶" });
    this.playBtn = play;
    play.title = "播放 / 暂停（空格）";
    play.dataset.fyHint = "播放 / 暂停";
    play.onclick = () => {
      play.blur();
      this.togglePlay();
    };

    // 右组 ① 区间
    const rangeBtn = rightGroup.createEl("button", { cls: "fy-btn fy-time-rangebtn", text: "区间" });
    this.rangeBtn = rangeBtn;
    rangeBtn.title = "只看一段年份：打开后拖时间条两端的把手";
    rangeBtn.dataset.fyHint = "区间筛选";
    rangeBtn.onclick = () => {
      rangeBtn.blur();
      this.toggleTimeFilter();
    };

    this.rangeWrap = axis.createDiv({ cls: "fy-range-wrap" });
    // 色带是滑杆的底图：先建、垫在 input 下面；左右各内缩半个游标宽（2.5px），
    // 让游标中心与色带两端严格对齐。只显示，pointer-events: none。
    this.periodUnderlay = this.rangeWrap.createDiv({ cls: "fy-period-underlay is-hidden" });
    this.timeRange = this.rangeWrap.createEl("input", { cls: "fy-range", type: "range" });
    this.timeRange.min = "-5000";
    this.timeRange.max = "3000";
    this.timeRange.step = "0.1";
    this.timeRange.value = "3000";
    this.rangeBand = this.rangeWrap.createDiv({ cls: "fy-range-band" });
    this.rangeA = this.rangeWrap.createDiv({ cls: "fy-range-handle a" });
    this.rangeB = this.rangeWrap.createDiv({ cls: "fy-range-handle b" });
    this.rangeA.tabIndex = 0;
    this.rangeB.tabIndex = 0;
    this.wireRangeHandle(this.rangeA, "a");
    this.wireRangeHandle(this.rangeB, "b");

    // 历史政区播放已从时间条撤下（2026-12-01）：功能保留在命令面板，留待后续重做。
    // toggleHistoryPlay / historyPlayTimer 不动，命令面板仍可调用。

    // 右组 ② 演出台
    const trk = rightGroup.createEl("button", { cls: "fy-btn fy-time-tracks", text: "▤ 演出台" });
    this.trkBtn = trk;
    trk.title = "演出台：演出册 · 素材 / 时基 / 关键帧";
    trk.dataset.fyHint = "演出台";
    trk.onclick = () => {
      trk.blur();
      this.toggleTracks();
    };

    // 右组 ③ / ④ 球面回正：紧跟「演出台」，单击 15°，长按连续旋转。
    // 原「地球设置」浮窗已撤；Ctrl+滚轮每条 10° 的快捷键仍保留。
    const rollBtn = (dir: -1 | 1, glyph: string, label: string) => {
      const b = rightGroup.createEl("button", { cls: "fy-btn fy-time-roll", text: glyph });
      b.title = `${label}回正 15°；长按连续旋转（仅球体模式）`;
      b.dataset.fyHint = `${label}回正`;
      let held = false;
      b.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        try { b.setPointerCapture(ev.pointerId); } catch {}
        held = false;
        this.stopTimeRoll();
        this.timeRollDelay = window.setTimeout(() => {
          held = true;
          this.rollGlobe(dir, 3.6);
          this.timeRollRepeat = window.setInterval(() => this.rollGlobe(dir, 3.6), 100);
        }, 180);
      });
      b.addEventListener("pointerup", () => {
        const wasHeld = held;
        this.stopTimeRoll();
        if (!wasHeld) this.rollGlobe(dir, 15);
      });
      b.addEventListener("pointercancel", () => this.stopTimeRoll());
      b.addEventListener("lostpointercapture", () => this.stopTimeRoll());
    };
    rollBtn(1, "↺", "逆时针");
    rollBtn(-1, "↻", "顺时针");

    this.timeRange.oninput = () => {
      // 拖动时暂停：拖动本身就是精确检索，再跑动画只会打架
      this.player?.pause();
      const y = Number(this.timeRange!.value);
      this.setYear(y);
      this.markUserYear(y);
    };

    // 时间差分已从时间条撤下（2026-12-01）：改为演出台里按素材单独开关，
    // 存在 clip.extensions.ghost。纯浏览态不提供差分。

    // 声音 / 特效开关不再在时间条上重复：顶部状态栏是唯一按钮入口

    // 右组 ③ 状态文字
    this.timeAlive = rightGroup.createDiv({ cls: "fy-alive" });
    this.timeRange.setAttribute("aria-label", "年份播放头");
    this.yearField?.el.setAttribute("aria-label", "年份");
    if (this.yearField) this.yearField.el.dataset.fyHint = "输入年份";
    bar.querySelectorAll<HTMLElement>("[title]:not([aria-label])").forEach((el) => {
      if (el.title) el.setAttribute("aria-label", el.title);
    });

    this.wireTimeGroupDrag(leftGroup, rightGroup);
  }

  /** 双尖角步进图标：两个 chevron 并排（« / »）——前面蓝、后面黑。
   *  单个 SVG 内两条 path，分别上色；不用 setIcon 以便分层。 */
  private setStepDoubleIcon(btn: HTMLElement, dir: "left" | "right") {
    btn.empty();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", "fy-step-arrow");
    const paths = dir === "left"
      ? { over: "M11 17 6 12 11 7", under: "M18 17 13 12 18 7" }   // «：左尖蓝、右尖黑
      : { under: "M6 17 11 12 6 7", over: "M13 17 18 12 13 7" };  // »：左尖黑、右尖蓝
    for (const layer of ["under", "over"] as const) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", paths[layer]);
      path.setAttribute("class", layer);
      svg.appendChild(path);
    }
    btn.appendChild(svg);
  }

  /** 控件组拖动的左右边界：左 = .fy-map-wrap 左缘（地图绘图区左边，
   *  不能用 .fy-body 左缘——它有 42px padding，会把控件推出裁剪区）；
   *  右 = .fy-toolrail 左缘（侧边栏左缘）。两组仍互不越过。
   *  位移存在 transform 里；松手 / 夹取后写 settings.timeGroupX，重启后从这里恢复。 */
  private timeGroupBounds(): { lo: number; hi: number } | null {
    const body = this.mapWrap?.parentElement;
    if (!body) return null;
    // 左边界取地图绘图区左缘：body 有 42px padding，用 body.left 会把控件
    // 推出 mapWrap 的 overflow 裁剪区（后退按钮会被裁掉）。
    const lo = this.mapWrap.getBoundingClientRect().left;
    const rail = body.querySelector<HTMLElement>(".fy-toolrail");
    const hi = rail && rail.style.display !== "none"
      ? rail.getBoundingClientRect().left
      : body.getBoundingClientRect().right;
    return { lo, hi };
  }
  private wireTimeGroupDrag(left: HTMLElement, right: HTMLElement) {
    const groups = [left, right] as const;
    for (const g of groups) {
      g.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        // 年份框要能选中输入，不当拖动把手
        if ((ev.target as HTMLElement).closest("input")) return;
        const bar = this.timeBar;
        if (!bar) return;

        // 关键：按下不 preventDefault，纯点击照常触发组内按钮。
        // 只有横向位移超过阈值才判定为拖动，这时才禁用组内命中。
        const other = g === left ? right : left;
        const startX = ev.clientX;
        let lastX = ev.clientX;
        let dragStarted = false;

        const move = (e: PointerEvent) => {
          if (!dragStarted) {
            if (Math.abs(e.clientX - startX) < 4) return;
            dragStarted = true;
            g.classList.add("is-dragging");
            g.setPointerCapture(e.pointerId);
          }
          const bounds = this.timeGroupBounds();
          if (!bounds) return;
          const delta = e.clientX - lastX;
          lastX = e.clientX;

          const cur = g.getBoundingClientRect();
          const w = cur.width;
          const o = other.getBoundingClientRect();
          const GAP = TIME_GROUP_GAP;

          // 边界取视图左缘 / 侧边栏左缘，不是 timebar 的 margin 内缘。
          let want = cur.left + delta;
          if (g === left) {
            want = Math.max(bounds.lo, Math.min(want, o.left - GAP - w));
          } else {
            want = Math.max(o.right + GAP, Math.min(want, bounds.hi - w));
          }
          const tx = (Number(g.dataset.dragX ?? "0")) + (want - cur.left);
          g.dataset.dragX = String(tx);
          g.style.transform = `translateX(${tx}px)`;
        };
        const up = () => {
          if (dragStarted) {
            g.releasePointerCapture?.(ev.pointerId);
            // 松手即锁定：拖到哪记到哪，下次打开停在这里（想回贴边用命令「恢复默认位置」）
            this.timeGroupsAuto = false;
            this.saveTimeGroupX();
          }
          g.classList.remove("is-dragging");
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          window.removeEventListener("pointercancel", up);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
        window.addEventListener("pointercancel", up);
      });
    }
  }

  private yearText(y: number) {
    return this.sceneRuntime!.yearText(y);
  }

  // ---------- 区间筛选 ----------

  private canFilterTime(): boolean {
    return !this.plugin.settings.activeScene && !this.showMode;
  }

  /** 本场演出的年份范围：演出本身就是一段区间，播放时它就是"点亮的区间"。
   *  读 `sceneNotes[].range`（演出笔记的 `存在:`），没有就返回 null。 */
  private sceneRange(): { start: number; end: number } | null {
    const path = this.plugin.settings.activeScene;
    if (!path) return null;
    const note = this.plugin.index.sceneNotes.find((n) => n.path === path);
    const r = note?.range;
    if (!r || !Number.isFinite(r.start) || !Number.isFinite(r.end)) return null;
    return { start: r.start, end: r.end };
  }

  private activeRange(): { start: number; end: number } | null {
    return this.canFilterTime() ? this.timeFilter : null;
  }

  private itemInRange(item: { start?: number | null; end?: number | null }, range: { start: number; end: number }): boolean {
    const s = item.start;
    if (s == null || !Number.isFinite(s)) return true;
    const e = item.end == null || !Number.isFinite(item.end) ? s : item.end;
    return s <= range.end + 1e-9 && e >= range.start - 1e-9;
  }

  private toggleTimeFilter(): void {
    if (this.timeFilter) { this.clearTimeFilter(); return; }
    const locked = this.sceneRange();
    if (locked) {
      // 演出进行中：区间由本场起止年份决定，不给手动开关（那会变成第二个时间真源）
      new Notice(`区间已由本场演出锁定：${formatYearShort(locked.start)}–${formatYearShort(locked.end)}；手动筛选只在未点亮演出时可用`, 3200);
      return;
    }
    if (!this.canFilterTime()) {
      new Notice("演出 / 演示中不能按区间浏览：先退出演出");
      return;
    }
    const sug = this.suggestTimeRange();
    if (!sug) return;
    this.player?.pause();
    this.year = null;
    this.timeFilter = sug;
    this.syncTimeFilterUI();
    this.invalidate();
    this.updateStatus(true);
  }

  private clearTimeFilter(): void {
    if (!this.timeFilter) return;
    this.timeFilter = null;
    this.syncTimeFilterUI();
    this.invalidate();
    this.updateStatus(true);
  }

  /** 默认区间：有播放头就用它前后 10 年；否则用素材年份的 10%–90% 分位，避开极端长区间。 */
  private suggestTimeRange(): { start: number; end: number } | null {
    if (!(this.timeMax > this.timeMin)) return null;
    if (this.year != null) {
      const start = Math.max(this.timeMin, Math.round((this.year - 10) * 12) / 12);
      const end = Math.min(this.timeMax, Math.round((this.year + 10) * 12) / 12);
      return end > start ? { start, end } : { start: this.timeMin, end: this.timeMax };
    }
    const starts: number[] = [];
    const ends: number[] = [];
    for (const p of this.plugin.index.places) {
      if (p.start == null || !Number.isFinite(p.start)) continue;
      starts.push(p.start);
      ends.push(p.end ?? p.start);
    }
    for (const r of this.plugin.index.routes) {
      if (r.start == null || !Number.isFinite(r.start)) continue;
      starts.push(r.start);
      ends.push(r.end ?? r.start);
    }
    if (starts.length < 4) return { start: this.timeMin, end: this.timeMax };
    starts.sort((a, b) => a - b);
    ends.sort((a, b) => a - b);
    const q = (arr: number[], p: number) => arr[Math.max(0, Math.min(arr.length - 1, Math.floor((arr.length - 1) * p)))];
    const start = Math.max(this.timeMin, Math.round(q(starts, 0.25) * 12) / 12);
    const end = Math.min(this.timeMax, Math.round(q(ends, 0.75) * 12) / 12);
    return end - start >= 0.1 ? { start, end } : { start: this.timeMin, end: this.timeMax };
  }

  private wireRangeHandle(el: HTMLElement | undefined, which: "a" | "b"): void {
    if (!el) return;
    el.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const wrap = this.rangeWrap;
      if (!wrap || !this.timeFilter) return;
      const rect = wrap.getBoundingClientRect();
      const move = (e: PointerEvent) => {
        if (!this.timeFilter) return;
        const span = Math.max(1e-6, this.timeMax - this.timeMin);
        const v = this.timeMin + clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1) * span;
        const snap = Math.round(v * 12) / 12;
        if (which === "a") this.timeFilter.start = Math.min(snap, this.timeFilter.end - 0.1);
        else this.timeFilter.end = Math.max(snap, this.timeFilter.start + 0.1);
        this.syncTimeFilterUI();
        this.invalidate();
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        this.updateStatus(true);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });
    el.addEventListener("keydown", (ev) => {
      if (!this.timeFilter) return;
      const dir = ev.key === "ArrowLeft" || ev.key === "ArrowDown" ? -1 : ev.key === "ArrowRight" || ev.key === "ArrowUp" ? 1 : 0;
      if (!dir) return;
      ev.preventDefault();
      ev.stopPropagation();
      const step = ev.shiftKey ? 10 : 1;
      if (which === "a") this.timeFilter.start = Math.min(this.timeFilter.start + dir * step, this.timeFilter.end - 0.1);
      else this.timeFilter.end = Math.max(this.timeFilter.end + dir * step, this.timeFilter.start + 0.1);
      this.syncTimeFilterUI();
      this.invalidate();
      this.updateStatus(true);
    });
  }

  private syncTimeFilterUI(): void {
    const on = !!this.timeFilter;
    // 演出中：区间按钮常亮但锁住——"区间 = 本场起止年份"，不让人手动再开一个
    const locked = this.sceneRange();
    this.timeBar?.toggleClass("is-ranging", on);
    this.rangeBtn?.setText("区间");
    this.rangeBtn?.setAttribute("aria-pressed", String(on || !!locked));
    this.rangeBtn?.toggleClass("is-on", on || !!locked);
    this.rangeBtn?.toggleClass("is-locked", !!locked);
    if (this.rangeBtn) {
      this.rangeBtn.disabled = false;
      this.rangeBtn.title = locked
        ? `区间 = 本场演出 ${formatYearShort(locked.start)}–${formatYearShort(locked.end)}（由演出决定，编辑时不可手动开关）`
        : "只看一段年份：打开后拖时间条两端的把手";
    }
    if (this.timeRange) this.timeRange.disabled = on;
    if (this.yearField) this.yearField.el.disabled = on;
    if (!this.rangeWrap) return;
    const show = on ? "block" : "none";
    if (this.rangeBand) this.rangeBand.style.display = show;
    if (this.rangeA) this.rangeA.style.display = show;
    if (this.rangeB) this.rangeB.style.display = show;
    if (!this.timeFilter) return;
    const span = Math.max(1e-6, this.timeMax - this.timeMin);
    const pct = (v: number) => clamp(((v - this.timeMin) / span) * 100, 0, 100);
    const a = pct(this.timeFilter.start);
    const b = pct(this.timeFilter.end);
    for (const [el, label, value] of [
      [this.rangeA, "区间开始", this.timeFilter.start],
      [this.rangeB, "区间结束", this.timeFilter.end],
    ] as Array<[HTMLElement | undefined, string, number]>) {
      if (!el) continue;
      el.setAttribute("role", "slider");
      el.setAttribute("aria-label", label);
      el.setAttribute("aria-valuemin", String(this.timeMin));
      el.setAttribute("aria-valuemax", String(this.timeMax));
      el.setAttribute("aria-valuetext", formatYearShort(value));
    }
    if (this.rangeBtn) this.rangeBtn.title = `区间：${formatYearShort(this.timeFilter.start)}–${formatYearShort(this.timeFilter.end)}（点一下关闭）`;
    if (this.rangeBand) {
      this.rangeBand.style.left = `${a}%`;
      this.rangeBand.style.width = `${Math.max(0.4, b - a)}%`;
    }
    if (this.rangeA) {
      this.rangeA.style.left = `${a}%`;
      this.rangeA.title = `区间开始：${formatYearShort(this.timeFilter.start)}`;
      this.rangeA.setAttribute("aria-valuenow", String(this.timeFilter.start));
    }
    if (this.rangeB) {
      this.rangeB.style.left = `${b}%`;
      this.rangeB.title = `区间结束：${formatYearShort(this.timeFilter.end)}`;
      this.rangeB.setAttribute("aria-valuenow", String(this.timeFilter.end));
    }
    this.sceneRuntime?.syncTimeBar();
  }

  /** 游标逐行卡位：一行能到的最左位置 = 该行阶梯内收 + 半个块宽。
   *  游标中心比它还靠左就卡住，否则跟着本体走。腰部最深所以先卡；
   *  往回走时腰部最后松开，归位是同一规则的逆过程。纯视觉，不改本体位置。 */
  private syncCursorBlocks() {
    const blocks = this.cursorBlocks;
    const range = this.timeRange;
    const axis = this.timeAxis;
    if (!blocks || !range || !axis) return;
    const w = axis.clientWidth;
    if (w <= 0) return;

    const min = Number(range.min);
    const max = Number(range.max);
    const ratio = max > min ? clamp((Number(range.value) - min) / (max - min), 0, 1) : 1;
    const center = ratio * w;
    const onLeft = center < w / 2;

    // 积木层画的是整根游标：卡住的行钉在边界，没卡住的行继续跟着本体走，
    // 每一行都始终可见。原生 thumb 全程隐去，避免同屏出现两套游标。
    for (let i = 0; i < this.cursorBlks.length; i++) {
      const blk = this.cursorBlks[i];
      const y = CURSOR_BLK_TOP + ((i + 0.5) * (18 / CURSOR_BLK_ROWS));
      const bound = cursorStairInset(y) + CURSOR_BLK_W / 2;
      const isStuck = onLeft ? center < bound : center > w - bound;
      const target = isStuck ? (onLeft ? bound : w - bound) : center;

      // 只有卡住状态发生翻转的那一帧才开过渡 + 错峰；其余帧（含跟手移动）零延迟。
      // 否则每行延迟不同，游标还没到阶梯就会散成梳子。
      if (this.cursorBlkStuck[i] !== isStuck) {
        const delay = cursorStaggerDelay(i);
        blk.style.transition = `transform 120ms ease ${delay}ms`;
        const prev = this.cursorBlkTimers[i];
        if (prev) window.clearTimeout(prev);
        this.cursorBlkTimers[i] = window.setTimeout(() => {
          blk.style.transition = "none";
          this.cursorBlkTimers[i] = 0;
        }, 120 + delay + 20);
        this.cursorBlkStuck[i] = isStuck;
      }
      blk.style.transform = `translateX(${(target - CURSOR_BLK_W / 2).toFixed(2)}px)`;
    }
    axis.classList.add("is-splitting");
  }

  private syncTimeBar() {
    this.syncCursorBlocks();
    // 视图半加载（onLoad 中途出错留下一个没有运行时的实例）时，演出台的切场会经过这里；
    // 断言炸掉的话切场整条链静默失败，演出册点了没反应。
    this.sceneRuntime?.syncTimeBar();
    this.syncLoopBtn();
    this.syncTimeFilterUI();
    this.fitYearField();
    this.syncPresentHud();
  }

  /** 年份框宽度自适应：88px 为下限，内容变长就扩宽；扩宽后把右控件组往右推开。
   *  用 canvas 按输入框实际字体测量文本，避免 scrollWidth 在 text-align:center 下不准。 */
  private fitYearField() {
    const inp = this.yearField?.el;
    if (!inp) return;
    // 用户正在输入时不改宽度，否则光标跳动
    if (document.activeElement === inp) return;
    const text = inp.value || inp.placeholder || "";
    const cs = getComputedStyle(inp);
    const canvas = fitYearFieldCanvas();
    const ctx = canvas.getContext("2d");
    if (!ctx) { inp.style.width = ""; this.clampTimeGroups(); return; }
    ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const need = Math.ceil(ctx.measureText(text).width)
      + (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0)
      + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0) + 2;
    const w = Math.max(88, need);
    const target = `${w}px`;
    if (inp.style.width !== target) {
      inp.style.width = target;
      // 左组变宽：把紧贴的右组往右推（clampTimeGroups 会在重叠时推开后一组）
      this.clampTimeGroups();
    }
  }

  // ---------- 播放头 ----------

  private togglePlay() {
    if (this.timeFilter) {
      const start = this.timeFilter.start;
      this.clearTimeFilter();
      this.setYear(start);
    }
    if (this.plugin.settings.soundEnabled !== false) void this.audio?.unlock();
    this.sceneRuntime!.togglePlay();
  }

  /** 状态栏 / 命令面板 / 设置页共用：切换声音并立即生效（无需重建索引） */
  toggleSound(): void {
    const on = this.plugin.settings.soundEnabled === false;
    this.plugin.settings.soundEnabled = on;
    void this.plugin.saveData(this.plugin.settings);
    this.audio?.setEnabled(on);
    if (on) {
      void this.audio?.unlock();
      this.audio?.seek(this.year);
    }
    this.syncTimeBar();
    this.updateStatus(true);
  }

  /** 从当前谱面派生音效事件；只保留演出轨里的标点/路线 */
  private buildSoundCues(): SoundCue[] {
    if (!this.plugin.settings.activeScene) return [];
    const laneKeys = new Set(this.storyLanes.flat());
    const restrict = laneKeys.size > 0;
    const out: SoundCue[] = [];
    for (const p of this.plugin.index.places) {
      const eff = this.effectivePlaceRange(p);
      if (eff.start == null) continue;
      if (restrict && !laneKeys.has(`p:${p.id}`)) continue;
      const l = String(p.layer ?? "");
      const kind: SoundCueKind = /战|役|battle/i.test(l) ? "battle" : /关|隘|pass/i.test(l) ? "pass" : "city";
      out.push({ at: eff.start, kind, priority: SOUND_KIND_PRIORITY[kind], label: p.label });
    }
    for (const r of this.plugin.index.routes) {
      if (this.routeHidden(r)) continue;
      if (restrict && !laneKeys.has(`r:${r.path}`)) continue;
      const blob = `${r.name} ${r.style} ${r.layer ?? ""} ${r.brushId ?? ""}`;
      const navy = /水|江|河|湖|海|船|航|吴|赤壁|灭吴/i.test(blob);
      const eff = effectiveRangeAt(`r:${r.path}`, r, this.storyClipRanges);
      if (eff.start != null) {
        const kind: SoundCueKind = navy ? "navy" : "route";
        out.push({ at: eff.start, kind, priority: SOUND_KIND_PRIORITY[kind], label: r.name });
      }
      for (const e of r.engagements ?? []) {
        out.push({ at: e.clash, kind: "clash", priority: SOUND_KIND_PRIORITY.clash, label: r.name });
      }
    }
    // 线的交战事件（新表）：事件引用线，不属于线本体
    const studioForCues = routeStudioOf(this.plugin.settings);
    for (const sk of studioForCues.skeletons) {
      const lines = studioForCues.engagements?.[sk.id];
      if (!lines?.length) continue;
      if (restrict && !laneKeys.has(skeletonKey(sk.id))) continue;
      const clash = clashOf(parseEngagements(lines));
      if (clash != null) out.push({ at: clash, kind: "clash", priority: SOUND_KIND_PRIORITY.clash, label: sk.name });
    }
    const texts = this.plugin.index.storyTexts ?? [];
    if (texts.length) {
      const first = Math.min(...texts.map((t) => t.from));
      out.push({ at: first, kind: "title", priority: SOUND_KIND_PRIORITY.title, label: "开场" });
    }
    out.sort((a, b) => a.at - b.at || b.priority - a.priority);
    const seen = new Set<string>();
    const dedup: SoundCue[] = [];
    for (const c of out) {
      const key = `${c.at}:${c.kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      dedup.push(c);
      if (dedup.length >= 240) break;
    }
    return dedup;
  }

  private activeShowName(): string {
    const path = this.plugin.settings.activeScene;
    if (!path) return "";
    const meta = this.plugin.index.sceneNotes.find((n) => n.path === path);
    return meta?.name || path.split("/").pop()?.replace(/\.md$/i, "") || "";
  }

  private soundAmbience(): AmbienceKind {
    if (!this.plugin.settings.activeScene) return "ink";
    // 故事自己写了 `声场:` 就优先，否则按演出名自动匹配。
    const custom = this.plugin.index.storySound;
    if (custom && custom !== "auto") return custom;
    const k = `${this.activeShowName()} ${this.plugin.settings.activeScene}`;
    if (/赤壁|水|江|河|湖|海|船|吴/i.test(k)) return "river";
    if (/五丈原|北伐|山|关/i.test(k)) return "wind";
    if (/官渡|夜|火|黄巾/i.test(k)) return "fire";
    if (/都邑|称帝|受禅|陵|归晋|三分|魏|晋/i.test(k)) return "stone";
    return "ink";
  }

  private syncAudio(): void {
    if (!this.audio) return;
    const on = this.plugin.settings.soundEnabled !== false;
    this.audio.setEnabled(on);
    this.audio.setVolume(this.plugin.settings.soundVolume ?? 0.45);
    this.audio.configure(this.buildSoundCues(), this.soundAmbience(), this.activeShowName());
  }

  /** 本场音效：播放时正向跨过年份才响；拖动/跳年不补播。 */
  private tickShowSounds(year: number | null, playing: boolean): void {
    const path = this.plugin.settings.activeScene;
    if (!path || !playing || year == null) {
      this.lastShowSoundYear = year;
      return;
    }
    const prev = this.lastShowSoundYear;
    this.lastShowSoundYear = year;
    if (prev == null) return;
    let from = prev;
    if (year < prev) {
      // 循环回到开头：重放起点附近的音效；手动跳年不补播
      if (!this.player?.loop) return;
      from = year - 1e-6;
    }
    if (year <= from) return;
    for (const c of this.plugin.showSoundsOf(path)) {
      if (c.at > from && c.at <= year) void this.plugin.soundLibrary.play(c.soundId, c.gain ?? 1);
    }
  }

  /** 画面特效：点亮故事才加载 Pixi；谱面/风格/强度变了只重建计划，不重开渲染器。 */
  private syncFx(): void {
    const active = this.plugin.settings.activeScene;
    const on = this.plugin.settings.fxEnabled !== false;
    if (!active) {
      this.fxPlan = null;
      this.fx?.setEnabled(false);
      this.fx?.clearPlan();
      return;
    }
    if (!on) {
      this.fxPlan = null;
      this.fx?.setEnabled(false);
      return;
    }
    this.fx?.setEnabled(true);
    this.fx?.setIntensity(this.plugin.settings.fxIntensity ?? 1);
    void this.ensureFx();
    const plan = this.buildFxPlan();
    this.fxPlan = plan;
    this.fx?.setPlan(plan);
  }

  private buildFxPlan(): FxPlan {
    const active = this.plugin.settings.activeScene;
    // 演出台编辑轨道后 `storyLanes` 可能还没重读；`scoreKeys()` 是编辑器的即时谱面。
    // 两者取并集，新拖进去的素材立刻有特效。
    const keys = [...new Set([...flattenLanes(this.storyLanes), ...(this.tracks?.scoreKeys() ?? [])])];
    return buildFxPlan({
      storyPath: active,
      storyName: this.activeShowName(),
      range: this.plugin.index.sceneRange,
      lanes: [keys],
      places: this.plugin.index.places,
      // 影子路线一起进：线的交战也能触发会战冲击/兵力推进特效
      routes: this.engagementRoutes(),
      ranges: Object.fromEntries(this.storyClipRanges),
      colorOfPlace: (p) => this.colorOfPlace(p),
      colorOfRoute: (r) => this.routeColor(r),
      // 故事自己写了 `画面:` 就优先，否则回全局设置/自动推断。
      styleOverride: this.plugin.index.storyLook ?? this.plugin.settings.fxStyle ?? "auto",
    });
  }

  private async ensureFx(): Promise<void> {
    if (this.fx || this.fxLoading || this.fxClosed || !this.fxCanvas) return;
    this.fxLoading = true;
    try {
      const { PixiFx } = await import("./pixiFx");
      if (this.fxClosed || this.fx) return;
      const fx = new PixiFx(this.fxHost(), this.fxCanvas);
      this.fx = fx;
      await fx.start();
      if (this.fxClosed) {
        fx.destroy();
        this.fx = undefined;
        return;
      }
      this.syncFx();
    } catch (e) {
      console.warn("[fangyu] 画面特效加载失败，地图继续走 Canvas", e);
    } finally {
      this.fxLoading = false;
    }
  }

  private fxHost(): FxHost {
    const v = this;
    return {
      get w() { return v.w; },
      get h() { return v.h; },
      get dpr() { return v.dpr; },
      get year() { return v.year; },
      get playing() { return !!v.player?.playing; },
      get stillExport() { return v.stillExport; },
      project: (p) => v.project(p),
      routeScreenPoints: (r) => v.routeScreenPoints(r),
      pointInGlobe: (x, y) => v.pointInGlobe(x, y),
      yearsForMs: (ms, at) => (v.timeMap ? v.timeMap.yearsForMs(ms, at) : 0.001),
      isViewActive: () => v.isViewActive(),
      visiblePlaces: () => v.visiblePlaces(),
      routeHidden: (r) => v.routeHidden(r),
      propsFor: (p) => v.propsFor(p),
      selectedId: () => v.selected?.id ?? null,
    };
  }

  /** 状态栏 / 命令面板 / 设置页共用：切换画面特效并立即生效 */
  toggleFx(): void {
    const on = this.plugin.settings.fxEnabled === false;
    this.plugin.settings.fxEnabled = on;
    void this.plugin.saveData(this.plugin.settings);
    if (!on) this.fx?.setEnabled(false);
    else this.syncFx();
    this.syncTimeBar();
    this.updateStatus(true);
  }

  fxReport(): Record<string, unknown> {
    return this.fx?.report() ?? {
      ready: false,
      failed: false,
      enabled: this.plugin.settings.fxEnabled !== false,
      style: null,
      plan: this.fxPlan?.id ?? null,
      places: this.fxPlan?.places.length ?? 0,
      routes: this.fxPlan?.routes.length ?? 0,
      events: this.fxPlan?.events.length ?? 0,
      particles: 0,
      size: [this.w, this.h],
      visible: false,
    };
  }

  private stepYear(d: number) {
    if (this.timeFilter) this.clearTimeFilter();
    this.sceneRuntime!.stepYear(d);
    this.markUserYear(this.year);
  }

  /** 记住“用户手选”的年份；播放/切场/熄灭等自动变化不走这里。
   *  拖滑杆时防抖 350ms 再写盘，避免每移动一像素写一次 data.json。 */
  private markUserYear(y: number | null) {
    this.plugin.settings.lastUserYear = y;
    if (this.userYearSaveTimer) window.clearTimeout(this.userYearSaveTimer);
    this.userYearSaveTimer = window.setTimeout(() => {
      this.userYearSaveTimer = 0;
      void this.plugin.saveData(this.plugin.settings);
    }, 350);
  }

  private cycleSpeed() {
    this.sceneRuntime!.cycleSpeed();
  }

  /** 循环开关：时间条与演出台共用一条路径（演出台头部那颗已挪到时间条） */
  private toggleLoop() {
    if (!this.player) return;
    this.player.loop = !this.player.loop;
    this.syncTimeBar();
    this.tracks?.syncPlayhead();
  }

  private syncLoopBtn() {
    const on = !!this.player?.loop;
    // 用设计系统里的 is-active：`.fy-btn.is-active` 已经定义好反白，避免再写一套覆盖不掉的样式
    this.loopBtn?.toggleClass("is-active", on);
    this.loopBtn?.setAttribute("aria-pressed", on ? "true" : "false");
  }

  /** 该地点在这一年的不透明度：走动画采样；没有年代数据或不限年代就是 1 */
  private opacityAt(p: Place, y: number | null): number {
    if (y == null) return 1;
    const tr = this.trackFor(p);
    if (!tr) return 1;
    const v = sampleTrack(tr, y, this.propsC).opacity;
    // 关键帧「完全接管」presence：多段生命时仍只在段内生效，空档期强制 0（不保持最后一帧）
    if (isMultiLife(p) && p.keys?.length && !inSpans(this.effectivePlaceSpans(p), y)) return 0;
    return v;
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

  /** 点的「有效区间」：本场片段覆盖优先，否则跟随笔记。全库/其它场次没有片段 → 原样。 */
  private effectivePlaceRange(p: Place) {
    return effectiveRangeAt(`p:${p.id}`, p, this.storyClipRanges);
  }

  /** 点的有效窗口列表（多段生命的规范形态）。
   *  单段仍走老口径（片段整段替换）；多段才取「片段 ∩ 生命期并集」。 */
  private effectivePlaceSpans(p: Place): YearSpan[] {
    const eff = this.effectivePlaceRange(p);
    if (!isMultiLife(p)) return [eff];
    if (!eff.overridden) return p.spans!;
    return effectiveSpans(p.spans!, {
      start: eff.start,
      end: eff.end,
      fuzzyStart: eff.fuzzyStart,
      fuzzyEnd: eff.fuzzyEnd,
    });
  }

  private trackFor(p: Place): CompiledTrack | null {
    if (!this.timeMap) return null;
    const multi = isMultiLife(p);
    const effSpans = multi ? this.effectivePlaceSpans(p) : null;
    const eff = multi ? spanEnvelope(effSpans!) : this.effectivePlaceRange(p);
    if (!multi && eff.start == null && !p.keys?.length) return null;
    let tr = this.trackCache.get(p.id);
    if (tr) return tr;

    if (p.keys?.length) {
      tr = compileTrack({
        id: `${p.id}#kf`,
        kind: "presence",
        // 片段覆盖时把可见窗口夹到覆盖区间；关键帧本身不跟着改编
        range: [eff.start ?? this.timeMap.min, eff.end ?? this.timeMap.max],
        keys: p.keys.map((k) => ({
          t: k.t,
          ease: (k.ease as EaseName) || "inOut",
          props: k.props,
        })),
      });
    } else if (multi) {
      if (!effSpans!.length) {
        // 片段整段落在空档里：这一段演出里这个点从不出现
        tr = compileTrack({
          id: `${p.id}#gap`,
          kind: "presence",
          range: [this.timeMap.min, this.timeMap.max],
          keys: [{ t: this.timeMap.min, props: { opacity: 0, scale: 1 } }],
        });
      } else {
        tr = presenceTrackSpans(p.id, this.timeMap, effSpans!, this.presenceOpts(p, effSpans![0]?.start ?? this.year));
      }
    } else if (eff.start != null) {
      tr = presenceTrack(p.id, this.timeMap, eff.start, eff.end, this.presenceOpts(p, eff.start));
    } else {
      return null;
    }

    this.trackCache.set(p.id, tr);
    return tr;
  }

  /** 当前生效的特效子层：显式 `特效:` 列表按通道选一条（同通道后写覆盖先写），
   *  没写列表时把旧 `动效:` 当一条全时段效果。层角色的默认 flash 只在完全没有特效时兜底。 */
  private channelFx(p: Place, channel: "presence" | "emphasis" | "motion", at: number | null): PlaceFx | undefined {
    const effects = effectsOfPlace(p);
    const hit = activeEffectOf(effects, channel, at);
    if (hit) return fxOfEffect(hit);
    if (effects.length) return undefined; // 显式列表存在但没有命中 = 这一通道本帧不出效果
    return channel === "motion" ? undefined : this.fxOf(p);
  }

  /** 出现 / 消失的动效参数（单段与多段共用；多段只在轨道生成方式上不同）。 */
  private presenceOpts(p: Place, at: number | null = null) {
    const zero = !!this.player?.reduced;
    const fx = this.channelFx(p, "presence", at) ?? {};
    // motion 通道只叠 lift / scale / stagger，不抢 presence 的 prim / aura
    const motion = this.channelFx(p, "motion", at) ?? {};
    const prim = (fx.prim || "").toLowerCase();
    const isPulse = prim === "pulse" || prim === "flash";
    // 错峰：同批出现时按 id 散开，降级时关掉
    const staggerRaw = motion.stagger ?? fx.stagger;
    const stagger = staggerRaw && !this.player?.degraded ? hashId(p.id) % staggerRaw : 0;
    const delay = (fx.delay ?? 0) + stagger;
    const appearDur = isPulse ? undefined : zero ? 0 : fx.dur;
    return {
      appear: {
        dur: appearDur,
        delay,
        ease: (fx.ease as EaseName) || undefined,
        fromScale: prim === "vanish" ? undefined : motion.scale ?? fx.scale,
        aura: prim === "appear" ? fx.aura : undefined,
        lift: motion.lift ?? fx.lift,
      },
      vanish: {
        dur: zero ? 0 : undefined,
        toScale: prim === "vanish" ? motion.scale ?? fx.scale : undefined,
        saturate: 0.1,
        ghost: zero ? 0.16 : GHOST_ALPHA,
        lift: motion.lift ?? fx.lift,
      },
    };
  }

  /** emphasis 轨道：`特效:` 里 pulse / flash 子层的光环爆点。
   *  它不改透明度，只叠光环，所以和 presence 混合而不是覆盖。
   *  显式特效列表存在时，关键帧不再吞掉 emphasis——片段关键帧在最后覆盖同名属性。 */
  private emphasisFor(p: Place): CompiledTrack | null {
    const eff = this.effectivePlaceRange(p);
    if (!this.timeMap || eff.start == null) return null;
    if (this.player?.reduced || this.player?.degraded) return null;
    const effects = effectsOfPlace(p);
    if (!effects.length && p.keys?.length) return null;
    const hit = activeEffectOf(effects, "emphasis", this.year);
    const fx = hit ? fxOfEffect(hit) : !effects.length ? this.fxOf(p) : undefined;
    const prim = (fx?.prim || "").toLowerCase();
    if (prim !== "pulse" && prim !== "flash") return null;

    const key = `${p.id}|${hit?.id ?? "legacy"}`;
    let tr = this.emphasisCache.get(key);
    if (!tr) {
      const stagger = fx?.stagger && !this.player?.degraded ? hashId(p.id) % fx.stagger : 0;
      // 显式特效写了「起」就以「起」为爆点年；没写就跟随点自己的出现年。
      const base = hit?.start ?? eff.start;
      const at = base + this.timeMap.yearsForMs((fx?.delay ?? 0) + stagger, base);
      tr = pulseTrack(key, this.timeMap, at, {
        times: prim === "flash" ? 1 : fx?.times ?? 2,
        period: prim === "flash" ? fx?.dur ?? 520 : fx?.period ?? 600,
        aura: fx?.aura ?? (prim === "flash" ? 3.2 : 2.6),
        alpha: prim === "flash" ? 0.9 : 0.6,
      });
      this.emphasisCache.set(key, tr);
    }
    return tr;
  }

  private aliveAt(p: Place, y: number): boolean {
    if (isMultiLife(p)) {
      const spans = this.effectivePlaceSpans(p);
      return spans.length > 0 && inSpans(spans, y);
    }
    const eff = this.effectivePlaceRange(p);
    // 没写年代（起止都空）= 视为一直存在；只写了止（`..1945`）按时段末尾截断
    if (eff.start == null) return eff.end == null || y <= eff.end;
    if (y < eff.start) return false;
    if (eff.end != null && y > eff.end) return false;
    return true;
  }

  /** 根据数据算时间轴范围；一点年代数据都没有就藏起来 */
  private updateTimeBounds() {
    const places = this.plugin.index.places;
    let min = Infinity;
    let max = -Infinity;
    let withTime = 0;
    for (const p of places) {
      const eff = this.effectivePlaceRange(p);
      if (eff.start == null) continue;
      withTime++;
      min = Math.min(min, eff.start);
      max = Math.max(max, eff.end ?? eff.start);
    }
    // 路线自己的日期也纳入时间轴：否则只有路线有日期时时间条不出现
    for (const r of this.plugin.index.routes) {
      const eff = effectiveRangeAt(`r:${r.path}`, r, this.storyClipRanges);
      if (eff.start == null) continue;
      withTime++;
      min = Math.min(min, eff.start);
      max = Math.max(max, eff.end ?? eff.start);
    }
    // 镜头关键帧也可能落在地点年代之外
    for (const c of this.plugin.index.camera) {
      withTime++;
      min = Math.min(min, c.t);
      max = Math.max(max, c.t);
    }
    // 文字素材也是时间轴内容：一个只有文字的故事也得有年份可播
    for (const t of this.plugin.index.storyTexts ?? []) {
      const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, this.storyClipRanges);
      withTime++;
      min = Math.min(min, eff.start ?? t.from);
      max = Math.max(max, eff.end ?? t.to);
    }
    // 时间轴量程：有历史包时固定用包的范围（中国包 -5000..3000），
    // 色带和滑杆共用同一个 min/max，保证总长与刻度一致。
    const hist = this.historyPackNow();
    const hide = withTime === 0 && !hist;
    this.timeBar?.toggleClass("is-hidden", hide);
    if (hide || !this.timeRange) return;

    if (hist) {
      min = hist.range.from;
      max = hist.range.to;
    } else {
      min = Math.floor((min - 6) / 10) * 10;
      max = Math.ceil((max + 4) / 10) * 10;
      if (!(max > min)) max = min + 10;
    }
    this.timeMin = min;
    this.timeMax = max;
    if (this.timeFilter) {
      const s = clamp(this.timeFilter.start, min, max);
      const e = clamp(this.timeFilter.end, min, max);
      if (e - s >= 0.1) this.timeFilter = { start: s, end: e };
      else this.timeFilter = null;
      this.syncTimeFilterUI();
    }

    // 时间域重建：固定时基是唯一映射（1 秒 = N 年）；没写时基用默认速率
    const fixed = this.plugin.index.storyTimebase ?? DEFAULT_RATE;
    this.acts = (this.plugin.index.storyTexts ?? []).map((t) => {
      const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, this.storyClipRanges);
      return {
        name: t.text,
        from: eff.start ?? t.from,
        to: eff.end ?? t.to,
        tone: t.tone,
        layers: t.layers,
        focusText: t.focus,
        view: t.view,
        enter: t.enter,
      };
    });
    this.timeMap = new TimeMap(min, max, { rate: fixed });
    this.trackCache.clear();
    this.emphasisCache.clear();
    if (!this.player) {
      this.player = new Player(this.timeMap, max);
      this.player.onFrame = (s) => {
        // 全部年代（year == null）时，播放器 setMap 的初始化帧不能把年份写成 max，
        // 否则首屏 / 刚导入素材包时所有历史标点都会被过滤掉。
        if (this.year != null || s.playing) {
          this.year = s.year;
          this.applyCamera(s.year);
        }
        if (s.playing !== this.lastPlaying) {
          this.lastPlaying = s.playing;
          // 暂停后再亮 1.2s 让用户看清停在哪一幕，然后收掉
          if (!s.playing) this.pokeActBar(1200);
        }
        this.audio?.update(s.year, s.playing);
        this.tickShowSounds(s.year, s.playing);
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
    else this.applyCamera(this.year);

    // 打开视图时恢复年份：有本场演出就从开场起（上次年份必须落在本场范围内），
    // 没有演出才恢复“用户最后一次手选年份”。只在本次视图第一次建时间域时执行。
    if (!this.yearRestored) {
      this.yearRestored = true;
      const scene = this.sceneRange();
      const pref = this.plugin.settings.lastUserYear;
      if (scene) {
        this.setYear(typeof pref === "number" && pref >= scene.start && pref <= scene.end ? pref : scene.start);
      } else if (!this.plugin.settings.activeScene) {
        if (typeof pref === "number" && pref >= min && pref <= max) this.setYear(pref);
      }
    }
  }

  async onClose() {
    exitRouteDraw();
    this.globeRollControls?.dispose();
    this.globeRollControls = undefined;
    this.loadScreen?.dispose();
    this.loadScreen = undefined;
    this.hudEl?.removeClass("is-load-hidden");
    this.ro?.disconnect();
    if (this.sizeWatch) window.clearInterval(this.sizeWatch);
    if (this.boundaryPrefetchTimer) window.clearTimeout(this.boundaryPrefetchTimer);
    this.boundaryPrefetchTimer = 0;
    this.boundaryPrefetchQueue.length = 0;
    this.boundaryPrefetchKeys.clear();
    if (this.raf) cancelAnimationFrame(this.raf);
    if (this.historyGhostRaf) cancelAnimationFrame(this.historyGhostRaf);
    this.historyGhostRaf = 0;
    this.historyGhost = null;
    if (this.actFxRaf) cancelAnimationFrame(this.actFxRaf);
    if (this.actBarTimer) window.clearTimeout(this.actBarTimer);
    if (this.userYearSaveTimer) {
      window.clearTimeout(this.userYearSaveTimer);
      this.userYearSaveTimer = 0;
      void this.plugin.saveData(this.plugin.settings);
    }
    this.stopGrid();
    this.stopFlow();
    this.player?.dispose();
    this.audio?.dispose();
    this.audio = undefined;
    this.fxClosed = true;
    this.fx?.destroy();
    this.fx = undefined;
    this.fxPlan = null;
    this.tourClosed = true;
    this.tour?.destroy();
    this.tour = undefined;
    this.tracks?.destroy();
    this.stopPlay();
    if (this.historyPlayTimer) window.clearInterval(this.historyPlayTimer);
    this.historyPlayTimer = 0;
    this.terrainLayers = null;
    this.terrainTiles?.clear();
    this.terrainCube?.clear();
    this.feedback.dispose();
    this.clearTileErrorState();
    // 调试全局随视图一起撤，避免关掉地图后还指着已销毁的视图
    if ((window as any).__fangyuLayerReport) delete (window as any).__fangyuLayerReport;
  }

  // ---------- UI：顶部状态栏 + 右侧工具坞 ----------

  /** defH = 展开模式默认内容高度；defFold = 展开模式默认折叠（点标题展开，内容滚动浏览）。
   *  展开模式的面板堆叠顺序（未手动排序时）按 defH 由高到低 = 展示优先级 */
  /** 顶部状态栏：实现搬到 ui/statusBar.ts，这里只提供模型快照与动作。 */
  /** 右侧工具坞：实现搬到 ui/toolDock.ts */
  private dock?: ToolDock;
  /** 图层面板：实现搬到 ui/layerPanel.ts */
  private panel?: LayerPanel;
  /** 属性面板 / 图标库 / 建点建线弹窗：实现搬到 ui/propsPanel.ts */
  private propsPanel?: PropsPanel;
  /** 画布交互 + 预览卡 + 预览面板：实现搬到 map/interaction.ts */
  private interaction?: Interaction;
  /** 播放头（年份/播放/步进）与「幕」：实现搬到 map/sceneRuntime.ts */
  private sceneRuntime?: SceneRuntime;
  /** 导出图版/截图与状态序列化：实现搬到 export/exporters.ts */
  private exporters?: Exporters;

  private buildStatusBar(root: HTMLElement) {
    this.statusBar = new StatusBar(root, {
      model: () => this.statusModel(),
      toggleOutline: () => this.toggleOutline(),
      setBasemap: (mode) => this.setBasemap(mode),
      toggleTerrainRelief: () => void this.toggleTerrainRelief(),
      readout: (clientX, clientY, target) => this.readout(clientX, clientY, target),
      toggleGraticule: () => this.toggleGraticule(),
      toggleLabels: () => this.toggleLabels(),
      togglePlaceLabels: () => this.togglePlaceLabels(),
      toggleSound: () => this.toggleSound(),
      toggleFx: () => this.toggleFx(),
      openFocusPicker: () => this.openFocusPicker(),
      worlds: () => (this.plugin.settings.worlds ?? []).map((w) => ({ id: w.id, name: w.name })),
      currentWorld: () => this.currentWorld,
      worldSwitchLocked: () => !!this.plugin.index.atlasWorld || this.plugin.index.atlas?.source === "library",
      setWorld: (id) => this.setWorld(id),
      openSettings: () => {
        const setting = (this.app as unknown as { setting?: { open(): void; openTabById(id: string): void } }).setting;
        setting?.open();
        setting?.openTabById(this.plugin.manifest.id);
      },
      openAtlasSwitcher: () => void this.openAtlasSwitcher(),
      rebuildIndex: async () => {
        await this.plugin.rebuildIndex();
        this.didFit = false;
        this.refresh();
        new Notice(`方舆：索引 ${this.plugin.index.stats.total} 个地点`);
      },
      resetFocus: async () => {
        this.plugin.settings.focus = { country: "", admin1: "" };
        await this.plugin.saveSettings();
        this.fitToFocus();
        this.invalidate();
      },
      exitShow: () => void this.tracks?.exitShow(),
      runCommand: (id) => void (this.app as any).commands?.executeCommandById?.(`fangyu:${id}`),
      tracksVisible: () => !!this.tracks?.visible,
      toggleTracks: () => this.toggleTracks(),
      splitRight: () => {
        (this.app as unknown as { commands: { executeCommandById: (id: string) => void } }).commands.executeCommandById(
          "workspace:split-vertical"
        );
      },
      checkData: () => this.openHealthCheck(),
      saveBookmark: () => this.saveViewBookmark(),
      bookmarks: () => this.viewBookmarks(),
      applyBookmark: (id) => this.applyViewBookmark(id),
      manageBookmarks: () => this.manageViewBookmarks(),
      renderStyles: () => this.renderStatusStyles(),
    });
  }

  private async openAtlasSwitcher(): Promise<void> {
    const items = await this.plugin.listAtlases();
    const counts: Record<string, { places: number; routes: number }> = {};
    for (const atlas of items) {
      const world = atlas.image?.id ?? "";
      const placePaths = new Set(atlas.placePaths);
      const routePaths = new Set(atlas.routePaths);
      counts[atlas.id] = {
        places: this.plugin.index.allPlaces.filter(
          (p) => (p.world || "") === world && (atlas.source === "library" || placePaths.has(p.path))
        ).length,
        routes: this.plugin.index.allRoutes.filter(
          (r) => (r.world || "") === world && (atlas.source === "library" || routePaths.has(r.bookPath ?? r.path))
        ).length,
      };
    }
    new AtlasSwitcherModal(
      this.app,
      items,
      this.plugin.settings.activeAtlasId ?? "",
      counts,
      (id) => this.plugin.switchAtlas(id),
      () => this.openAtlasEditor(null),
      () => this.plugin.openPresetBrowser(),
      (atlas) => this.openAtlasEditor(atlas),
      (atlas) => {
        if (!window.confirm(`删除图志「${atlas.name}」？只删除图志条目，不删除笔记和原图片。`)) return Promise.resolve(false);
        return this.plugin.deleteAtlas(atlas.id);
      }
    ).open();
  }

  private openAtlasEditor(atlas: import("../store/atlasStore").AtlasEntry | null): void {
    new AtlasEditorModal(this.app, atlas, (result) =>
      atlas
        ? this.plugin.updateAtlas(atlas.id, result.name, result.imagePath, result.scopePaths, result.defaultFolder)
        : this.plugin.createAtlas(result.name, result.imagePath, result.scopePaths ?? [], result.defaultFolder)
    ).open();
  }

  /** 顶栏首位读数：时间轴报时期+年份；图面按悬停对象报名字，最后才退回坐标。 */
  private readout(clientX: number, clientY: number, target: HTMLElement | null): string {
    if (!target) return "";
    if (
      target.closest(
        ".fy-timebar-axis, .fy-timebar, .fy-period-names, .fy-period-underlay, .fy-cursor-blocks, .fy-range-wrap"
      )
    ) {
      const range = this.timeRange;
      const min = Number(range?.min ?? this.timeMin);
      const max = Number(range?.max ?? this.timeMax);
      const rect = range?.getBoundingClientRect();
      const year = rect && rect.width > 0
        ? min + clamp((clientX - rect.left) / rect.width, 0, 1) * (max - min)
        : this.year;
      if (year == null) return "时间轴：全部年代";
      const pack = this.historyPackNow();
      const period = pack ? periodAt(pack, year)?.name : null;
      const y = formatYearShort(year);
      return period ? `${period} · ${y}` : y;
    }
    if (!this.canvas || !target.closest(".fy-map-wrap, .fy-canvas")) return "";
    const rect = this.canvas.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;

    // 南海小图是 canvas 画的：按其几何框单独识别，别报成主图坐标。
    if (!this.globeActive && !this.currentWorld && this.plugin.settings.outlineInset !== false) {
      const box = insetRect(this.w, this.h);
      if (mx >= box.x && mx <= box.x + box.w && my >= box.y && my <= box.y + box.h) {
        return "南海诸岛（南海小图）";
      }
    }

    const geo = this.unproject(mx, my);
    if (!geo) return "";
    let { lng, lat } = geo;
    // 屏幕坐标是 GCJ-02；笔记与 earth.yaml 内部统一 WGS-84，读数跟着数据口径走。
    if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(lng, lat);
    const coord = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lng).toFixed(2)}°${lng >= 0 ? "E" : "W"}`;

    // 悬停优先级：标点 → 文字素材 → 聚合气泡 → 路线 → 历史疆域 → 裸坐标。
    const hover = this.hoverPlace;
    if (hover) {
      const name = textAtYear(hover.nameChronicle, this.year, hover.label || hover.title);
      return `${name} [${hover.layer}] · ${coord}`;
    }
    const textId = this.textHitAt(mx, my);
    if (textId) {
      const t = (this.plugin.index.storyTexts ?? []).find((x) => x.id === textId);
      return t ? `文字：${t.text}` : "文字素材";
    }
    const bubble = this.bubbleAt(mx, my);
    if (bubble) return `${bubble.key} · ${bubble.places.length} 个地点`;
    const route = this.routeAt(mx, my);
    if (route) return `路线：${route.name || route.title} [${route.layer ?? "路线"}] · ${coord}`;
    const feature = this.historyFeatureAt(mx, my);
    if (feature) return `疆域：${historyFeatureNameAt(feature, this.historyYearOf(this.historyPackNow()!))}`;
    return coord;
  }

  /** 当前帧历史疆域下，光标落在哪个要素上：先看政权名落点，再看面。 */
  private historyFeatureAt(mx: number, my: number): HistoryFeature | null {
    const pack = this.historyPackNow();
    if (!pack) return null;
    const kf: HistoryKeyframe | null = resolveKeyframe(pack, this.historyYearOf(pack));
    if (!kf) return null;
    for (const f of kf.features) {
      if (!f.label) continue;
      const s = this.project({ gLng: f.label[0], gLat: f.label[1] });
      if (s.visible !== false && Math.hypot(s.x - mx, s.y - my) <= 28) return f;
    }
    for (const f of kf.features) {
      const ring = f.rings[0];
      if (!ring || ring.length < 6) continue;
      let inside = false;
      for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i++) {
        const ax = this.project({ gLng: ring[i * 2], gLat: ring[i * 2 + 1] });
        const bx = this.project({ gLng: ring[j * 2], gLat: ring[j * 2 + 1] });
        if ((ax.y > my) !== (bx.y > my) && mx < ((bx.x - ax.x) * (my - ax.y)) / (bx.y - ax.y) + ax.x) {
          inside = !inside;
        }
      }
      if (inside) return f;
    }
    return null;
  }

  private statusModel(): StatusBarModel {
    const s = this.plugin.settings;
    const lv = boundaryLevelsAt(this.zoom, s.outlineEnabled);
    const lvOn = boundaryTierAt(this.zoom, s.outlineEnabled);
    // 演出幕的聚焦是运行期覆盖，状态栏显示「实际生效」的那一份
    const focusNow = this.plugin.effectiveFocus;
    const focusTxt = focusNow.country
      ? `聚焦：${countryZh(focusNow.country)}${focusNow.admin1 && focusNow.admin1 !== "全部" ? "·" + focusNow.admin1 : ""}`
      : "";
    // 左上角固定显示当前图志；演出名由模式章单独表达。
    const activeScene = this.plugin.settings.activeScene
      ? this.plugin.index.sceneNotes.find((n) => n.path === this.plugin.settings.activeScene)
      : undefined;
    const showTxt = this.plugin.index.atlas?.name || activeScene?.name || (s.browseScope ? s.browseScopeName || "浏览图志" : "");
    // 模式章：演出/演示优先，否则浏览 + 当前年份（含“全部年代”）
    const inShow = !!s.activeScene;
    const modeKind: "browse" | "show" | "present" = this.showMode ? "present" : inShow ? "show" : "browse";
    const rangeText = this.timeFilter
      ? `${formatYearShort(this.timeFilter.start)}–${formatYearShort(this.timeFilter.end)}`
      : null;
    const modeText = this.showMode
      ? "演示中"
      : inShow
      ? `演出 · ${this.activeShowName()}`
      : `浏览 · ${rangeText ?? (this.year == null ? "全部年代" : this.yearText(this.year))}`;
    const sel = this.selected;
    // 谱面选中的文字 / 镜头 / 路线在图上没有对应元素，由演出台报过来；地图自己的选中优先。
    // 颜色沿用谱面条那一套（标点 = 所在层色），章色和条色是同一个东西。
    const tint = this.tracks?.selectionTint() ?? null;
    const hex = (v: unknown) => (/^#[0-9a-f]{3,8}$/i.test(String(v ?? "")) ? String(v) : "");
    // 层色走画图层自己那套：显式 style.color 优先，否则按类型/名字取调色板（和图上画的同一个）
    const layerColor = (name: string) => {
      const l = this.plugin.settings.layers.find((x) => x.name === name || x.id === name);
      return hex(l?.style?.color || this.colorOf(l?.filter?.type || name));
    };
    let selTxt = "未选中元素";
    let selColor = "";
    if (sel) {
      selTxt = `选中：${sel.label || sel.title} [${sel.layer}] · ${sel.lat.toFixed(2)}, ${sel.lng.toFixed(2)}`;
      selColor = layerColor(sel.layer);
    } else if (tint) {
      selTxt = `选中：${tint.text}`;
      selColor = hex(tint.color);
    }
    // 非球体只有两种情况：图世界、在线底图（瓦片是平铺的 Mercator）
    const globe = this.currentWorld ? "图世界" : this.globeActive ? "球体" : "在线";
    return {
      basemapMode: s.basemapMode,
      terrainRelief: this.basemap === "outline" && !!s.terrainRelief,
      globe,
      showText: showTxt,
      activeActName: this.activeAct?.name ?? null,
      solo: !!this.soloItemId,
      graticule: s.globeGraticule,
      labelsOn: s.outlineLabels,
      outlineEnabled: s.outlineEnabled,
      placeLabels: s.placeLabels,
      soundOn: s.soundEnabled !== false,
      fxOn: s.fxEnabled !== false,
      levelText: lvOn,
      focusText: focusTxt,
      modeText,
      modeKind,
      canExitShow: inShow,
      focusClearable: !inShow && !!(focusNow.country || focusNow.admin1),
      selectedText: selTxt,
      selectedColor: selColor,
      selectedStyleJson: sel ? JSON.stringify(sel.style ?? null) : "",
      selectedRoutePath: this.selectedRoutePath ?? "",
      segKey: this.segSel ? `${this.segSel.path}:${this.segSel.idx}` : "",
    };
  }

  private updateStatus(force = false) {
    this.statusBar?.update(force);
    this.renderPeriodUnderlay();
    this.syncRouteEditBar();
  }

  /** 时期带：时间条上缘的薄带，中国 / 世界共用同一份时期数据。
   *
   *  只负责「现在是哪个时期」和「点一段跳到那一帧」；没有关键帧的时期
   *  半透明并给出提示，不假装有数据。世界包以后补内容即可，不需要改这里。
   */
  /** 滑杆底下的时期色带：只显示、不抢鼠标；总长与滑杆一致，按当前年份亮当前段。
   *
   *  色带不是独立控件：拖动仍由滑杆负责，这里只更新 is-current。
   *  量程取当前历史包（中国包 -5000..3000），与滑杆的 min/max 保持一致。
   */
  private renderPeriodUnderlay(): void {
    const underlay = this.periodUnderlay;
    if (!underlay) return;
    const pack = this.historyPackNow();
    const on = !!pack && !!this.plugin.settings.historyLayer;
    underlay.toggleClass("is-hidden", !on);
    this.periodNames?.toggleClass("is-hidden", !on);
    if (!on || !pack) {
      if (this.periodUnderlayKey) {
        underlay.empty();
        this.periodNames?.empty();
        this.periodUnderlayKey = "";
      }
      return;
    }

    const key = `${pack.id}|${pack.periods.length}|${this.timeMin}|${this.timeMax}`;
    if (key !== this.periodUnderlayKey) {
      this.periodUnderlayKey = key;
      // 色带必须和滑杆同一把尺：纯线性按年份切，不做短时期保底。
      // 短时期会很窄，这是粗调轴的本分；精细定位以后交给侧边的微调轴。
      const scale = buildPeriodScale(pack, 0);
      underlay.empty();
      this.periodNames?.empty();
      const shortName: Record<string, string> = { 五代十国: "五代", 晋南北朝: "南北朝" };
      for (const p of pack.periods) {
        const seg = scale.segments.find((s) => s.period === p.name);
        if (!seg) continue;
        const width = (seg.end - seg.start) * 100;
        const leftPct = `${seg.start * 100}%`;
        const widthPct = `${Math.max(0.2, width)}%`;
        const band = underlay.createDiv({ cls: "fy-period-band" });
        band.dataset.period = p.name;
        band.dataset.from = String(p.from);
        band.dataset.to = String(p.to);
        band.style.left = leftPct;
        band.style.width = widthPct;
        const label = shortName[p.name] ?? p.name;
        if (keyframeYearForPeriod(pack, p) == null) band.addClass("is-empty");
        band.title = `${p.name} ${historyYearLabel(p.from)}..${historyYearLabel(p.to)}`;

        // 名字画在浮层：同构 band（同 left/width），位置与原来完全一致。
        const nameBand = this.periodNames?.createDiv({ cls: "fy-period-name-band" });
        if (nameBand) {
          nameBand.style.left = leftPct;
          nameBand.style.width = widthPct;
          const nameEl = nameBand.createSpan({ cls: "fy-period-name", text: label });
          nameEl.dataset.from = String(p.from);
          nameEl.dataset.to = String(p.to);
        }
      }
    }

    // 只改当前段，不重建 DOM：拖动时每帧都走这里，17 个 class 很便宜。
    const year = this.year;
    underlay.querySelectorAll<HTMLElement>(".fy-period-band").forEach((band) => {
      const from = Number(band.dataset.from);
      const to = Number(band.dataset.to);
      band.toggleClass("is-current", year != null && year >= from && year <= to);
    });
    this.periodNames?.querySelectorAll<HTMLElement>(".fy-period-name").forEach((el) => {
      const from = Number(el.dataset.from);
      const to = Number(el.dataset.to);
      el.classList.toggle("is-current", year != null && year >= from && year <= to);
    });
  }

  /** 状态栏右侧情境样式条：实现搬到 ui/styleBar.ts。 */
  private renderStatusStyles() {
    const el = this.statusBar?.stylesEl;
    if (!el) return;
    renderStyleBar(el, this.styleBarCtx());
  }

  private styleBarCtx(): StyleBarCtx {
    const v = this;
    return {
      el: v.statusBar!.stylesEl!,
      w: v.w,
      plugin: v.plugin,
      selected: v.selected,
      selectedRoutePath: v.selectedRoutePath,
      get segSel() { return v.segSel; },
      setSegSel: (x) => { v.segSel = x; },
      panelSelIds: v.panelSelIds,
      routeColor: (r) => v.routeColor(r),
      layerOf: (place) => v.layerOf(place),
      colorOfPlace: (place) => v.colorOfPlace(place),
      writePlaceStyle: (place, st) => { void v.writePlaceStyle(place, st); },
      writePlaceStyleMany: (ps, mk, lb) => { void v.writePlaceStyleMany(ps, mk, lb); },
      writeRouteField: (path, keys, value, label) => v.writeRouteField(path, keys, value, label),
      writeSegStyle: (path, idx, patch, label) => v.propsPanel!.writeSegStyle(path, idx, patch, label),
      pushOp: (label, undo, redo) => v.pushOp(label, undo, redo),
      settingsSnap: () => v.settingsSnap(),
      restoreSettingsSnap: (snap) => v.restoreSettingsSnap(snap),
      movePlaceToLayer: (place, name) => v.panel!.movePlaceToLayer(place, name),
      fitToPlaces: (pts) => v.fitToPlaces(pts as any),
      renderLayers: () => v.panel!.renderLayers(),
      invalidate: () => v.invalidate(),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      revealTool: (id) => v.dock!.revealTool(id),
    };
  }

  /** 属性面板 / 图标库 / 新建层与标点菜单的 host 适配层。 */
  private propsPanelHost(): PropsPanelHost {
    const v = this;
    return {
      plugin: v.plugin,
      app: v.app,
      component: v, // 渲染笔记正文用（mapView 自己是 Component，别再包一层）
      // 属性面板是「谁被点到就显示谁」：文字/运镜/调度/时基只有演出台认，
      // 标点和路线则是地图铺身份、演出台在后面接演出段
      renderShowProps: (c) => !!v.tracks?.renderPropsInto(c),
      appendShowProps: (c, id) => v.tracks?.appendPropsInto(c, id),
      canvas: v.canvas,
      mapWrap: v.mapWrap,
      get dock() { return v.dock!; },
      get panel() { return v.panel!; },
      get selectedLayerId() { return v.selectedLayerId; },
      set selectedLayerId(x: string | null) { v.selectedLayerId = x; },
      get selectedRoutePath() { return v.selectedRoutePath; },
      set selectedRoutePath(x: string | null) { v.selectedRoutePath = x; },
      get selected() { return v.selected; },
      set selected(x: Place | null) { v.selected = x; },
      selectedIds: () => [...v.panelSelIds],
      renderMultiActions: (el, ids) => v.renderMultiActionsIn(el, ids),
      get zoom() { return v.zoom; },
      colorOfPlace: (p) => v.colorOfPlace(p),
      animateTo: (c, z, ms) => v.animateTo(c, z, ms),
      enterRouteDrawMode: (id) => v.enterRouteDrawMode(id),
      exitRouteDrawMode: () => v.exitRouteDrawMode(),
      get currentWorld() { return v.currentWorld; },
      get mapPick() { return v.mapPick; },
      set mapPick(x: { hint: string; cb: (lng: number, lat: number) => void } | null) { v.mapPick = x; },
      get mapPickBarEl() { return v.mapPickBarEl; },
      set mapPickBarEl(x: HTMLElement | null) { v.mapPickBarEl = x; },
      get sketchStops() { return v.sketchStops; },
      set sketchStops(x: SketchStop[] | null) { v.sketchStops = x; },
      get stopsPick() { return v.stopsPick; },
      set stopsPick(x: boolean) { v.stopsPick = x; },
      afterLayerMembershipChange: () => v.afterLayerMembershipChange(),
      colorOf: (name) => v.colorOf(name),
      createPlace: (lat, lng, d) => v.createPlace(lat, lng, d),
      ensureLayerNamed: (name) => v.ensureLayerNamed(name),
      newPlaceLayerChoices: () => v.newPlaceLayerChoices(),
      startNewPlaceFlow: (o) => v.startNewPlaceFlow(o),
      hierarchyLevels: () => v.hierarchyLevels(),
      invalidate: () => v.invalidate(),
      layerOf: (p) => v.layerOf(p),
      writePlaceField: (p, op) => v.writePlaceField(p, op),
      writePlaceStyle: (p, st) => v.writePlaceStyle(p, st),
      adminAreaOf: (p) => v.adminAreaOf(p),
      openShowRef: (storyPath) => void v.openShowRef(storyPath),
      pushOp: (label, undo, redo) => v.pushOp(label, undo, redo),
      refresh: () => v.refresh(),
      routeColor: (r) => v.routeColor(r),
      routeLocked: (r) => v.routeLocked(r),
      beginRouteInsertAt: (at) => v.beginRouteInsertAt(at),
      setYear: (y) => v.setYear(y),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      focusRouteByPath: (path) => {
        if (!path) {
          v.clearRouteSelection();
          return;
        }
        const r = v.plugin.index.routes.find((x) => x.path === path);
        if (r) v.focusRoutePath(r);
      },
      refreshTracks: () => v.refreshTracks(),
      writeRaw: (path, raw) => v.writeRaw(path, raw),
    };
  }

  private dockLayerOfRoute(r: FangyuRoute): DockLayer | null {
    return routeLayerOf(this.plugin.settings.layers, r.layer);
  }

  /** 路线的有效颜色：显式写的 → 笔刷色 → 挂靠图层色 → 风格预设色 */
  /** 交战渲染用的路线全集：真路线 + 有战事的线（影子路线）。
   *  影子对象不写盘、不进索引，只为复用老路线的交战绘制。 */
  private engagementRoutes(): FangyuRoute[] {
    return [...this.plugin.index.routes, ...shadowRoutesOf(this.plugin.settings, this.plugin.index.places)];
  }

  private routeColor(r: FangyuRoute): string {
    let color = routeColorOf(r.style);
    if (r.color) color = r.color;
    else {
      const brush = routeBrushById(r.brushId);
      if (brush && brush.spec.color !== "auto") color = brush.spec.color;
      else {
        const l = this.dockLayerOfRoute(r);
        if (l) color = l.style.color || this.colorOf(l.filter.type || l.name);
      }
    }
    return color;
  }

  /** 路线是否被藏起：面板自己的开关 优先；挂靠图层 hidden 也连带藏（联动即在此）。
   *  演出接管期间改判：不在谱面里 = 不画；调度说了层 = 按上场层，面板那套让位。 */
  private routeHidden(r: FangyuRoute): boolean {
    const hold = this.showHold();
    if (hold) {
      // 影子路线的 path 本身已是 sk: key；真路线才补 r: 前缀
      const key = isShadowRoute(r) ? r.path : `r:${r.path}`;
      if (!hold.keys.has(key)) return true;
      if (hold.hidden.has(key)) return true;
      if (!hold.layers) return false;
      const l = this.dockLayerOfRoute(r);
      return !!l && !hold.layers.has(l.id);
    }
    const range = this.activeRange();
    if (range && !this.itemInRange(r, range)) return true;
    if (this.hiddenRoutes.has(r.path)) return true;
    if (this.plugin.settings.rowHidden?.[r.path]) return true;
    const l = this.dockLayerOfRoute(r);
    return !!l && l.hidden;
  }

  /** 挂靠图层锁定：和标记一致，不参与拾取/拖动，但面板里的样式改动照旧能改 */
  private routeLocked(r: FangyuRoute): boolean {
    return isRouteLocked(this.plugin.settings.layers, r.layer);
  }

  /** 锁定提示统一走这里；返回 true 表示调用方应当放弃本次操作。 */
  private warnRouteLocked(r: FangyuRoute): boolean {
    if (!this.routeLocked(r)) return false;
    new Notice(`挂靠图层「${this.dockLayerOfRoute(r)?.name ?? r.layer}」已锁定：在图层面板点锁后再改这条路线`);
    return true;
  }

  /** 交战演出（路线笔记的 `交战:`）：部队沿路径推进 → 会战冲击 → 败方消散。
   *
   *  两条硬约束：
   *  1. 抖动/相位只由**世界年**推导，不碰 performance.now()——否则逐帧导出两次
   *     跑出来的图不一样（帧可复现是路线图定过的）。
   *  2. 图版（静态出图）不画：那是某一年的快照，不该有正在发生的战斗。
   */
  /** 路线渲染上下文：状态留在视图，几何与画笔在 render/routes.ts。 */
  private routeGeometry(r: FangyuRoute, anchors: RoutesScreenPoint[], curve = r.curve) {
    // curve 参与缓存键：片段关键帧按年变化时必须重新生成几何
    const cam = `${this.orientationKey()}|${this.zoom}|${this.w}|${this.h}|${this.globeActive ? 1 : 0}|${curve}`;
    const hit = this.routeGeomCache.get(r.path);
    if (hit && hit.r === r && hit.cam === cam && hit.n === anchors.length) return hit;
    const geom = buildRouteGeometry(r.stops, curve, anchors, (pt) => this.project(pt));
    const entry = { r, cam, n: anchors.length, pts: geom.pts, stopAt: geom.stopAt };
    this.routeGeomCache.set(r.path, entry);
    return entry;
  }

  private routesCtx(): RoutesRenderCtx {
    const v = this;
    return {
      get plugin() { return v.plugin; },
      get w() { return v.w; },
      get h() { return v.h; },
      get zoom() { return v.zoom; },
      get globeActive() { return v.globeActive; },
      get year() { return v.year; },
      get activeRoute() { return v.activeRoute; },
      get routePlay() { return v.routePlay; },
      get stillExport() { return v.stillExport; },
      get flowPhase() { return v.flowPhase; },
      get hiddenRoutes() { return v.hiddenRoutes; },
      project: (pt) => v.project(pt as any),
      routeGeometry: (r, anchors, curve) => v.routeGeometry(r, anchors, curve),
      routeColor: (r) => v.routeColor(r),
      routeHidden: (r) => v.routeHidden(r),
      routeHoverDim: (r) => v.routeHoverDim(r),
      dockLayerOfRoute: (r) => v.dockLayerOfRoute(r),
      routeProgress: (r, y) => v.routeProgress(r, y),
      routeRange: (r) => effectiveRangeAt(`r:${r.path}`, r, v.storyClipRanges),
      routeClipStyle: (r) => {
        const eff = effectiveRangeAt(`r:${r.path}`, r, v.storyClipRanges);
        return v.clipAnimOf("r:" + r.path, v.year ?? 0, eff.start ?? r.start, eff.end ?? r.end, ["opacity", "width", "flow", "curve"]);
      },
      routesForDraw: (list) => v.routesForDraw(list),
      engagementRoutes: () => v.engagementRoutes(),
      colorOf: (name) => v.colorOf(name),
      hexA: (hex, a) => v.hexA(hex, a),
      ensureFlow: () => v.ensureFlow(),
      stopMarkerVisible: (stop) => v.stopMarkerVisible(stop),
    };
  }

  /** 站点标记门控：这一站此刻**没有可见标点**时才画标记，避免标记压在标点底盘上。
   *  口径与标点渲染同源，逐条对应 renderMarkers / renderPoint 里的闸：
   *   1. 无 placeId / 查不到点（内联坐标站、缺站）→ 没有标点；
   *   2. 不在本帧 visiblePlaces()（图层隐藏、行级眼睛、单独查看、范围过滤、演出接管）→ 没有标点；
   *   3. 图版导出且当年不存世（renderMarkers 点分支的 aliveAt 闸）→ 没有标点；
   *   4. 球背或屏幕越界（renderPoint 的两道早退）→ 没有标点；
   *   5. 不透明度 ≤ MARKER.skipAlpha（renderPoint 的淡出早退）→ 没有标点。
   *  聚合气泡态不复刻分组：气泡就是这批点的可见表示，按「有可见标点」处理。
   *  「被别的绘制盖住但本身仍在画」仍算可见——这里只判在不在画，不查遮挡像素。 */
  private stopMarkerVisible(stop: { placeId?: string }): boolean {
    const id = stop.placeId;
    if (!id) return false;
    if (!this.framePlacesById) {
      this.framePlacesById = new Map(this.framePlaces.map((p) => [p.id, p]));
    }
    const p = this.framePlacesById.get(id);
    if (!p) return false;
    if (this.stillExport && this.year != null && !this.aliveAt(p, this.year)) return false;
    const s = this.project(p);
    if (s.visible === false) return false;
    if (s.x < -20 || s.y < -20 || s.x > this.w + 20 || s.y > this.h + 20) return false;
    const a = this.propsFor(p, this.actFxPoseFor(p));
    return a.opacity * this.alphaOfPlace(p) > MARKER.skipAlpha;
  }

  /** 路线字段写回 / 路线块改写：实现随属性面板搬到 ui/propsPanel.ts。 */
  private writeRouteField(path: string, keys: string[], value: string | null, label?: string) {
    return this.propsPanel!.writeRouteField(path, keys, value, label);
  }
  private patchRouteNote(path: string, fn: (raw: string) => string, label?: string) {
    return this.propsPanel!.patchRouteNote(path, fn, label);
  }

  /** 图层面板的 host 适配层：共享选区字段用 getter/setter 转发。 */
  private layerPanelHost(): LayerPanelHost {
    const v = this;
    return {
      plugin: v.plugin,
      app: v.app,
      get year() { return v.year; },
      get dock() { return v.dock!; },
      get selected() { return v.selected; },
      set selected(x: Place | null) { v.selected = x; },
      get soloItemId() { return v.soloItemId; },
      set soloItemId(x: string | null) { v.soloItemId = x; },
      get segSel() { return v.segSel; },
      set segSel(x: { path: string; idx: number } | null) { v.segSel = x; },
      get selectedLayerId() { return v.selectedLayerId; },
      set selectedLayerId(x: string | null) { v.selectedLayerId = x; },
      get selectedRoutePath() { return v.selectedRoutePath; },
      set selectedRoutePath(x: string | null) { v.selectedRoutePath = x; },
      get panelSelIds() { return v.panelSelIds; },
      get placeLayer() { return v.placeLayer; },
      get routePlay() { return v.routePlay; },
      get layersEl() { return v.layersEl; },
      get layersTopEl() { return v.layersTopEl; },
      get layersBarEl() { return v.layersBarEl; },
      get focusLayerScroll() { return v.focusLayerScroll; },
      set focusLayerScroll(x: boolean) { v.focusLayerScroll = x; },
      get zoom() { return v.zoom; },
      addLayer: (cb) => v.propsPanel!.addLayer(cb),
      addLayerWithMembers: (paths) => v.propsPanel!.addLayerWithMembers(paths),
      afterLayerMembershipChange: () => v.afterLayerMembershipChange(),
      animateTo: (c, z, ms) => v.animateTo(c, z, ms),
      colorOfPlace: (p) => v.colorOfPlace(p),
      createPlaceInLayer: (id) => v.propsPanel!.createPlaceInLayer(id),
      exitShow: () => { void v.tracks?.exitShow(); },
      fitToPlaces: (pts) => v.fitToPlaces(pts as any),
      focusLayerId: (id) => v.focusLayerId(id),
      hoverLayer: (id) => v.setHoverLayer(id),
      importPlacesToLayer: (id) => v.propsPanel!.importPlacesToLayer(id),
      invalidate: () => v.invalidate(),
      layerOf: (p) => v.layerOf(p),
      moveStop: (path, from, to) => v.propsPanel!.moveStop(path, from, to),
      deleteRoute: (route) => v.propsPanel!.deleteBookRoute(route),
      openNewIcon: (name, done, onCancel) => v.propsPanel!.openNewIcon(name, done, onCancel),
      playRoute: (path) => v.playRoute(path),
      pushOp: (label, undo, redo) => v.pushOp(label, undo, redo),
      refreshLayerIndex: () => v.refreshLayerIndex(),
      restoreSettingsSnap: (snap) => v.restoreSettingsSnap(snap),
      routeColor: (r) => v.routeColor(r),
      routesForDraw: (list) => v.routesForDraw(list),
      routesInGroup: (name) => v.routesInGroup(name),
      select: (p, opts) => v.select(p, opts),
      selectRouteFromMap: (r, opts) => v.selectRouteFromMap(r, opts),
      onMapPlaceSelect: (p) => v.tracks?.pickPlaceFromMap(p),
      settingsSnap: () => v.settingsSnap(),
      stopLegacyPlay: () => v.stopLegacyPlay(),
      updateCard: (p) => v.updateCard(p),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      writeRaw: (path, raw) => v.writeRaw(path, raw),
      writeRouteField: (path, keys, value, label) => v.writeRouteField(path, keys, value, label),
      renameLayerInline: (id) => v.propsPanel!.renameLayerInline(id),
    };
  }

  /** 工具坞的 host 适配层：只暴露 DockHost 声明过的成员，
   *  字段用 getter/setter 转发，避免把整个视图的私有状态开放出去。 */
  private dockHost(): DockHost {
    const v = this;
    return {
      get plugin() { return v.plugin; },
      get contentEl() { return v.contentEl; },
      get mapWrap() { return v.mapWrap; },
      get w() { return v.w; },
      get h() { return v.h; },
      get selected() { return v.selected; },
      get layersEl() { return v.layersEl; },
      set layersEl(x: HTMLElement | undefined) { v.layersEl = x!; },
      get layersTopEl() { return v.layersTopEl; },
      set layersTopEl(x: HTMLElement | undefined) { v.layersTopEl = x!; },
      get layersBarEl() { return v.layersBarEl; },
      set layersBarEl(x: HTMLElement | undefined) { v.layersBarEl = x!; },
      get previewEl() { return v.previewEl; },
      set previewEl(x: HTMLElement | undefined) { v.previewEl = x!; },
      get historyEl() { return v.historyEl; },
      set historyEl(x: HTMLElement | undefined) { v.historyEl = x!; },
      invalidate: () => v.invalidate(),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      exportSnapshot: () => v.exportSnapshot(),
      fitAll: (animate?: boolean) => v.fitAll(animate),
      refreshTracks: () => v.refreshTracks(),
      renderLayers: () => v.panel!.renderLayers(),
      renderPreview: (p) => v.renderPreview(p),
      renderPreviewEmpty: () => v.renderPreviewEmpty(),
      renderPropsBody: (container) => v.propsPanel!.renderPropsBody(container),
      renderRouteDraw: (container) => v.propsPanel!.renderRouteDraw(container),
      renderHistory: () => v.renderHistory(),
      applyCamera: (y) => v.applyCamera(y),
      zoomBy: (d) => v.zoomBy(d),
    };
  }

  /** 交互模块的 host 适配层：指针状态与选区留在视图，字段用 getter/setter 转发。 */
  private interactionHost(): InteractionHost {
    const v = this;
    return {
      plugin: v.plugin,
      app: v.app,
      component: v,
      get canvas() { return v.canvas; },
      get mapWrap() { return v.mapWrap; },
      setHudMessage: (m) => v.setHudMessage(m),
      get panel() { return v.panel!; },
      get propsPanel() { return v.propsPanel!; },
      get dock() { return v.dock!; },
      get w() { return v.w; },
      get h() { return v.h; },
      get zoom() { return v.zoom; },
      set zoom(x: number) { v.zoom = x; },
      minZoom: v.minZoom,
      maxZoom: v.maxZoom,
      get center() { return v.center; },
      set center(x: { lng: number; lat: number }) { v.setCenter(x); },
      rotateGlobe: (dx, dy) => v.rotateGlobe(dx, dy),
      rollGlobe: (direction, degrees) => v.rollGlobe(direction, degrees),
      anchorGlobe: (before, after) => v.anchorGlobe(before, after),
      get year() { return v.year; },
      get currentWorld() { return v.currentWorld; },
      get globeActive() { return v.globeActive; },
      get selected() { return v.selected; },
      set selected(x: Place | null) { v.selected = x; },
      get previewEl() { return v.previewEl; },
      get bubbles() { return v.bubbles; },
      get dragging() { return v.dragging; },
      set dragging(x: boolean) { v.dragging = x; },
      get moved() { return v.moved; },
      set moved(x: boolean) { v.moved = x; },
      get lastPointer() { return v.lastPointer; },
      set lastPointer(x: ScreenPoint) { v.lastPointer = x; },
      get dragMode() { return v.dragMode; },
      set dragMode(x: "none" | "pan" | "place" | "box") { v.dragMode = x; },
      get draggingPlace() { return v.draggingPlace; },
      set draggingPlace(x: Place | null) { v.draggingPlace = x; },
      get dragCoord() { return v.dragCoord; },
      set dragCoord(x: { lat: number; lng: number } | null) { v.dragCoord = x; },
      boxSelect: (ids: string[]) => v.boxSelectPlaces(ids),
      get rotating() { return v.rotating; },
      set rotating(x: boolean) { v.rotating = x; },
      get interactions() { return v.interactions; },
      set interactions(x: number) { v.interactions = x; },
      get hoverPlace() { return v.hoverPlace; },
      set hoverPlace(x: Place | null) { v.hoverPlace = x; },
      // 交互反馈两条轨（悬停/按下）。档位是 off 时 MarkerFeedback 自己会吞掉。
      markerHover: (x) => v.feedback.setHover(x?.id ?? null),
      markerPress: (x) => v.feedback.setPress(x?.id ?? null),
      toggleSpiderAt: (mx, my) => v.toggleSpiderAt(mx, my),
      spiderPlaceAt: (mx, my) => v.spiderPlaceAt(mx, my),
      collapseSpider: () => v.collapseSpider(),
      get spiderKey() { return v.spiderKey; },
      get routeSketch() { return v.routeSketch; },
      set routeSketch(x: any) { v.routeSketch = x; },
      commitRouteSketch: (from, to, points, presetId) => v.commitRouteSketch(from, to, points, presetId),
      snapRouteTargetAt: (mx, my, radius) => v.snapRouteTargetAt(mx, my, radius),
      get stopsPick() { return v.stopsPick; },
      set stopsPick(x: boolean) { v.stopsPick = x; },
      get sketchStops() { return v.sketchStops; },
      set sketchStops(x: SketchStop[] | null) { v.sketchStops = x; },
      get mapPick() { return v.mapPick; },
      set mapPick(x: { hint: string; cb: (lng: number, lat: number) => void } | null) { v.mapPick = x; },
      get mapPickBarEl() { return v.mapPickBarEl; },
      set mapPickBarEl(x: HTMLElement | null) { v.mapPickBarEl = x; },
      get selectedLayerId() { return v.selectedLayerId; },
      set selectedLayerId(x: string | null) { v.selectedLayerId = x; },
      get selectedRoutePath() { return v.selectedRoutePath; },
      set selectedRoutePath(x: string | null) { v.selectedRoutePath = x; },
      get routeAddMode() { return v.routeAddMode; },
      routeAt: (mx, my) => v.routeAt(mx, my),
      textHitAt: (mx, my) => v.textHitAt(mx, my),
      onTextCanvasClick: (id, edit) => v.tracks?.selectTextFromCanvas(id, edit),
      onCanvasBlankClick: () => v.tracks?.clearSelectionFromCanvas(),
      onMapPlaceSelect: (p) => v.tracks?.pickPlaceFromMap(p),
      onMapRouteSelect: (r) => v.tracks?.pickRouteFromMap(r),
      selectRouteFromMap: (r) => v.selectRouteFromMap(r),
      clearRouteSelection: () => v.clearRouteSelection(),
      routeStopHit: (mx, my) => v.routeStopAt(mx, my),
      beginRouteStopDrag: (hit, mx, my) => v.beginRouteStopDrag(hit.route, hit.index, mx, my),
      isRouteStopDragging: () => !!v.routeStopDrag,
      moveRouteStop: (mx, my) => v.moveRouteStop(mx, my),
      endRouteStopDrag: () => void v.endRouteStopDrag(),
      addRouteStopAt: (mx, my, hit) => void v.addRouteStopAt(mx, my, hit),
      routeAddPlaceAt: (mx, my) => v.placeAtScreenForAdd(mx, my),
      get focusLayerScroll() { return v.focusLayerScroll; },
      set focusLayerScroll(x: boolean) { v.focusLayerScroll = x; },
      unproject: (sx, sy) => v.unproject(sx, sy),
      project: (pt) => v.project(pt),
      visiblePlaces: () => v.visiblePlaces(),
      effectiveTier: (places) => v.actualMarkerTier(places),
      markerHitRadius: (p) => v.markerHitRadius(p),
      markerInteractive: (p) => v.markerInteractive(p),
      layerOf: (p) => v.layerOf(p),
      invalidate: () => v.invalidate(),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      animateTo: (center, zoom, ms) => v.animateTo(center, zoom, ms),
      fitToPlaces: (places, animate) => v.fitToPlaces(places, animate),
      commitPlaceCoord: (p, lat, lng) => v.commitPlaceCoord(p, lat, lng),
      openNewPlaceModal: (lat, lng) => v.openNewPlaceModal(lat, lng),
      refreshTracks: () => v.refreshTracks(),
      aliveAt: (p, y) => v.aliveAt(p, y),
      yearText: (y) => v.yearText(y),
      colorOf: (layer) => v.colorOf(layer),
    };
  }

  /** 场景运行时的 host 适配层：播放器与时间轴 DOM 留在视图，调度逻辑在 map/sceneRuntime.ts。 */
  private sceneRuntimeHost(): SceneRuntimeHost {
    const v = this;
    return {
      plugin: v.plugin,
      get year() { return v.year; },
      set year(x: number | null) { v.year = x; },
      get timeMin() { return v.timeMin; },
      get timeMax() { return v.timeMax; },
      get player() { return v.player; },
      get routePlay() { return v.routePlay; },
      get activeRoute() { return v.activeRoute; },
      get routeInOut() { return v.routeInOut; },
      set routeInOut(x: boolean) { v.routeInOut = x; },
      get cameraFollow() { return v.cameraFollow; },
      activeCamera: (y) => v.activeCameraClip(y),
      minZoom: v.minZoom,
      maxZoom: v.maxZoom,
      get center() { return v.center; },
      set center(x: { lng: number; lat: number }) { v.setCenter(x); },
      get zoom() { return v.zoom; },
      set zoom(x: number) { v.zoom = x; },
      get timeRange() { return v.timeRange ?? null; },
      get yearField() { return v.yearField ?? null; },
      get timeAlive() { return v.timeAlive ?? null; },
      get timeRangeLabel() {
        const f = v.timeFilter;
        return f ? `${formatYearShort(f.start)}–${formatYearShort(f.end)}` : null;
      },
      get playBtn() { return v.playBtn ?? null; },
      get speedBtn() { return v.speedBtn ?? null; },
      get tracks() { return v.tracks; },
      get activeAct() { return v.activeAct; },
      set activeAct(x: Act | null) { v.activeAct = x; },
      get actEnter() { return v.actEnter; },
      set actEnter(x: { at: number; fx: EnterFx; layers: Set<string> } | null) { v.actEnter = x; },
      get actExit() { return v.actExit; },
      set actExit(x: { at: number; layers: Set<string> } | null) { v.actExit = x; },
      get showLayers() { return v.showLayers; },
      set showLayers(x: Set<string> | null) { v.showLayers = x; },
      get actFxRaf() { return v.actFxRaf; },
      set actFxRaf(x: number) { v.actFxRaf = x; },
      get stillExport() { return v.stillExport; },
      get panel() { return v.panel!; },
      visiblePlaces: () => v.visiblePlaces(),
      opacityAt: (p, y) => v.opacityAt(p, y),
      stopPlay: () => v.stopPlay(),
      stopLegacyPlay: () => v.stopLegacyPlay(),
      animateTo: (center, zoom, ms) => v.animateTo(center, zoom, ms),
      invalidate: () => v.invalidate(),
      isViewActive: () => v.isViewActive(),
      updateStatus: (force?: boolean) => v.updateStatus(force),
      syncCursorBlocks: () => v.syncCursorBlocks(),
      pokeActBar: (ms?: number) => v.pokeActBar(ms),
    };
  }

  /** 导出模块的 host 适配层：尺寸/画布/底图会被导出临时改写，全部实时读写（getter/setter）。 */
  private exportHost(): ExportHost {
    const v = this;
    return {
      plugin: v.plugin,
      app: v.app,
      get canvas() { return v.canvas; },
      get ctx() { return v.ctx; },
      set ctx(x: CanvasRenderingContext2D) { v.ctx = x; },
      get w() { return v.w; },
      set w(x: number) { v.w = x; },
      get h() { return v.h; },
      set h(x: number) { v.h = x; },
      get dpr() { return v.dpr; },
      set dpr(x: number) { v.dpr = x; },
      get center() { return v.center; },
      set center(x: { lng: number; lat: number }) { v.setCenter(x); },
      getGlobeOrientation: () => v.getGlobeOrientation(),
      setGlobeOrientation: (q) => v.setGlobeOrientation(q),
      setGlobeCenter: (center) => v.setGlobeCenter(center),
      get zoom() { return v.zoom; },
      set zoom(x: number) { v.zoom = x; },
      get year() { return v.year; },
      set year(x: number | null) { v.year = x; },
      get selected() { return v.selected; },
      set selected(x: Place | null) { v.selected = x; },
      get cameraFollow() { return v.cameraFollow; },
      set cameraFollow(x: boolean) { v.cameraFollow = x; },
      get renderingPlate() { return v.renderingPlate; },
      set renderingPlate(x: boolean) { v.renderingPlate = x; },
      get stillExport() { return v.stillExport; },
      set stillExport(x: boolean) { v.stillExport = x; },
      get flowPhase() { return v.flowPhase; },
      set flowPhase(x: number) { v.flowPhase = x; },
      get lastFit() { return v.lastFit; },
      set lastFit(x: any) { v.lastFit = x; },
      get player() { return v.player; },
      get anim() { return v.anim; },
      set anim(x: number) { v.anim = x; },
      get tiles() { return v.tiles; },
      get lastTileInfo() { return v.lastTileInfo; },
      get lastMarkerInfo() { return v.lastMarkerInfo; },
      get lastLabelInfo() { return v.lastLabelInfo; },
      get lastDrawMs() { return v.lastDrawMs; },
      get lastLodInfo() { return v.lastLodInfo; },
      get bubbles() { return v.bubbles; },
      get previewEl() { return v.previewEl; },
      setHudMessage: (m) => v.setHudMessage(m),
      get interactions() { return v.interactions; },
      get hiddenRoutes() { return v.hiddenRoutes; },
      get layerColors() { return v.layerColors; },
      refreshLayerColors: () => v.assignColors(),
      get currentWorld() { return v.currentWorld; },
      get basemap() { return v.basemap; },
      get globeActive() { return v.globeActive; },
      get outline() { return v.outline; },
      get world() { return v.world; },
      set world(x: WorldOutline | null) { v.world = x; },
      get worldAdmin1() { return v.worldAdmin1; },
      get worldImage() { return v.worldImage; },
      get timeMap() { return v.timeMap; },
      get timeRange() { return v.timeRange ?? null; },
      get didFit() { return v.didFit; },
      set didFit(x: boolean) { v.didFit = x; },
      get panel() { return v.panel!; },
      resize: () => v.resize(),
      draw: () => v.draw(),
      awaitTerrainReady: (timeoutMs) => v.awaitTerrainReady(timeoutMs),
      invalidate: () => v.invalidate(),
      syncTimeBar: () => v.syncTimeBar(),
      ensureOutline: () => v.ensureOutline(),
      ensureWorld: () => v.ensureWorld(),
      ensureWorldAdmin1: () => v.ensureWorldAdmin1(),
      loadWorldImage: () => v.loadWorldImage(),
      fitToFocus: () => v.fitToFocus(),
      fitToPlaces: (places, animate) => v.fitToPlaces(places, animate),
      applyCamera: (y) => v.applyCamera(y),
      setYear: (y) => v.setYear(y),
      syncHistoryToYear: (y) => v.syncHistoryToYear(y),
      historyYearsSnapshot: () => v.historyYearsSnapshot(),
      restoreHistoryYears: (snap) => v.restoreHistoryYears(snap),
      visiblePlaces: () => v.visiblePlaces(),
      narrativePlaces: () => v.narrativePlaces(),
      aliveAt: (p, y) => v.aliveAt(p, y),
      placeRange: (p) => v.effectivePlaceRange(p),
      yearText: (y) => v.yearText(y),
      hiddenLayerNames: () => v.hiddenLayerNames(),
      stopFlow: () => v.stopFlow(),
      stopLegacyPlay: () => v.stopLegacyPlay(),
      refresh: () => v.refresh(),
      refreshLayerIndex: () => v.refreshLayerIndex(),
      resolveLayers: () => v.resolveLayers(),
      setWorld: (id) => v.setWorld(id),
    };
  }

  // ---------- 数据 ----------

  refresh() {
    fyDiag.refresh++;
    trace("refresh", "", 5); // 带栈：抓「谁在 refresh」（2026-10-25 applyAct 后必现一次，定位触发者）
    // 插件重载 / 索引首次就绪：时间域初始化会把 year 设成 max（3000），
    // 有本场演出时要把播放头拉回开场，否则一打开就停在时间轴末端。
    // 每场只纠正一次；用户在范围内的选择不覆盖。
    const sc = this.sceneRange();
    if (sc && this.sceneYearSeeded !== this.plugin.settings.activeScene) {
      this.sceneYearSeeded = this.plugin.settings.activeScene;
      const y = this.year;
      if (y == null || y > sc.end + 1e-6 || y < sc.start - 1e-6) this.setYear(sc.start);
    } else if (!this.plugin.settings.activeScene) {
      this.sceneYearSeeded = "";
    }
    // 文字表随故事走：换故事/重建索引后旧激活文字可能已不存在——按 name+from+to
    // 还能在表里找到就保留（索引重建不该把进行中的演出状态打掉），找不到才重置
    const texts = this.plugin.index.storyTexts ?? [];
    if (this.activeAct && !texts.some((t) => t.text === this.activeAct!.name && t.from === this.activeAct!.from && t.to === this.activeAct!.to)) {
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
      this.panel!.renderLayers();
    }
    // 设置面板改过开关：渐强渐弱要跟上
    this.ensureGrid();
    // 图志图片底图优先；旧场景底图仅作兼容回退。
    const aw = this.plugin.index.atlasWorld;
    const sw = this.plugin.index.sceneWorld;
    const wantWorld = aw?.id ?? (
      this.plugin.index.atlas?.source === "library"
        ? ""
        : this.plugin.index.scope
        ? sw?.id ?? ""
        : this.currentWorld
    );
    const worldImage = aw?.image ?? (sw && sw.id === wantWorld ? sw.image ?? "" : "");

    this.currentWorld = wantWorld;
    this.plugin.index.activeWorld = wantWorld;
    const worldKey = `${wantWorld}|${worldImage}`;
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
    this.panel!.renderLayers();
    this.syncStoryLanes();
    this.syncAudio();
    this.syncFx();
    // 空状态卡片已移除（用户 2026-10-24）：visiblePlaces()===0 只代表「当前世界/
    // 图层过滤后没点」——关卡全隐、场景为空都会走到这里，弹「还没有带坐标的笔记」
    // 是误判；真正没数据时状态栏的计数已经说明问题
    const places = this.visiblePlaces();
    if (!this.didFit && places.length > 0 && !this.introWorld) {
      this.didFit = true;
      this.fitDefaultView();
    }
    this.updateTimeBounds();
    this.syncTimeBar();
    this.renderHistory();
    this.rebindSelection();
    this.invalidate();
  }

  /** 索引重建后 Place 对象全部换新：按 id 重新绑定当前选中。
   *  写盘 / 撤销 / 重做都会重建索引，不重绑的话属性面板和状态栏会一直拿旧值；
   *  外部改名或删除后 id 找不回来 → 退选，避免继续按旧路径写盘。 */
  private rebindSelection() {
    const cur = this.selected;
    if (!cur) return;
    const next = this.plugin.index.places.find((p) => p.id === cur.id) ?? null;
    if (next === cur) return;
    this.selected = next;
    this.interaction?.updateCard(null);
    if (!next) this.panel?.clearItemSelection();
    this.dock?.refreshToolBody("props");
    this.updateStatus(true);
  }

  /** 屏幕固定使用图纸配色，不随 Obsidian 外观切换。 */
  private syncScreenPalette() {
    if (paletteTheme() === "blueprint") return;
    applyPaletteTheme("blueprint");
    this.assignColors();
    this.panel?.renderLayers();
    this.invalidate();
  }

  private assignColors() {
    this.layerColors.clear();
    // 优先用索引统计（按数量排序，稳定）；索引还没就绪时退回按地点出现顺序。
    // 无论哪种，colorOf() 都会给没分到色的图层补一个，避免整张图全灰。
    const names = this.plugin.index.stats.layers.length
      ? this.plugin.index.stats.layers.map((l) => l.name)
      : Array.from(new Set(this.plugin.index.places.map((p) => p.layer)));
    const pal = layerPalette();
    names.forEach((name, i) => this.layerColors.set(name, pal[i % pal.length]));
  }

  private colorOf(layer: string): string {
    let c = this.layerColors.get(layer);
    if (!c) {
      // 视图可能先于索引就绪，这里按需补色，避免整张图全灰
      const pal = layerPalette();
      c = pal[this.layerColors.size % pal.length];
      this.layerColors.set(layer, c);
    }
    return c;
  }

  // ---------- 面板内容 ----------

  /** 图层面板：按**图层栈**渲染（上=栈顶），状态全部落在 settings.layers 里（可复现） */
  /** 选中层（PS 式：底部工具条的动作作用于选中层） */
  private selectedLayerId: string | null = null;
  /** 图层面板悬停隔离：只影响渲染，不进设置、不写盘 */
  private hoverLayerId: string | null = null;
  /** 选中路线：与图层选中互斥，属性面板据此切换成路线模式 */
  private selectedRoutePath: string | null = null;
  /** 选中路线上的第几站（**原文停靠序号 srcIndex**，缺失站也占一行）；只用于编辑，不落到笔记 */
  private selectedRouteStop: number | null = null;
  /** 加站模式：下一次地图点击是「加一站」，不是拖动/选中 */
  private routeAddMode = false;
  /** 加站的落点：null = 追加到尾部；数字 = 插到原文停靠第 N 项之前（路线册才有这个能力） */
  private routeAddInsertAt: number | null = null;
  /** 站点手柄拖动：只在内存里预览，松手才写库（index 也是原文停靠序号） */
  private routeStopDrag:
    | {
        path: string;
        index: number;
        moved: boolean;
        inline: boolean;
        start: { x: number; y: number };
        place?: Place;
        origPlace?: { lat: number; lng: number; gLat: number; gLng: number };
        finalG?: { lat: number; lng: number };
        finalW?: { lat: number; lng: number };
      }
    | null = null;
  private routeEditBar?: HTMLElement;
  private routeEditNameEl?: HTMLElement;
  private routeEditAddEl?: HTMLButtonElement;
  private routeEditDelEl?: HTMLButtonElement;
  private routeEditLockEl?: HTMLButtonElement;
  private routeEditHintEl?: HTMLElement;
  private routeEditKey = "";
  private routeEditPath = "";
  /** 下一帧渲染后把选中层滚进视野（点地图上的标点时用） */
  private focusLayerScroll = false;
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
    this.panel!.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 整文件原文写回（撤销/重做闭包用：原始字节就是快照）+ 视图收尾 */
  private async writeRaw(path: string, raw: string) {
    if (!(await writeNoteRaw(this.app, path, raw))) return;
    this.plugin.touchRecentNote(path);
    await this.plugin.rebuildIndex();
    this.panel!.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 标点外观补丁：走唯一入口 write/placeAppearance.ts。label 给了就入撤销栈 */
  private async patchPlaceAppearance(path: string, op: PlaceAppearanceOp, label?: string) {
    const target = this.plugin.index.places.find((x) => x.path === path);
    if (target && this.earthWritable(target)) {
      // 样式：图数据模式下只改 earth.yaml 的 look 块，笔记样式块不动。
      // look 是一整块，所以先把现有 look 读出来再按操作合并，绝不整块覆盖。
      let beforeLook = await readEarthLook(this.app, path, this.plugin.index.earthSnapshot);
      if (beforeLook === undefined) {
        // 新点还没进图数据：先补一条，再写样式；补不上就明确失败，不假装成功。
        if (!(await this.ensureEarth(target))) {
          new Notice("方舆：这个点不在图数据里，补点失败，样式未写入");
          return;
        }
        beforeLook = await readEarthLook(this.app, path, this.plugin.index.earthSnapshot);
      }
      if (beforeLook === undefined) {
        new Notice("方舆：图数据里找不到这个点，样式未写入");
        return;
      }
      const afterLook = lookFromOp(beforeLook ?? {}, op as unknown as Parameters<typeof lookFromOp>[1]);
      const applyLook = async (v: Record<string, unknown> | null) => {
        const fresh = await writePlaceLook(this.app, path, v, this.plugin.index.earthSnapshot);
        if (fresh) this.plugin.index.earthSnapshot = fresh;
        return !!fresh;
      };
      if (!(await applyLook(afterLook))) {
        new Notice("方舆：样式没写进图数据，未改动");
        return;
      }
      this.plugin.touchRecentNote(path);
      if (label) {
        this.pushOp(
          label,
          async () => { await applyLook(beforeLook ?? null); },
          async () => { await applyLook(afterLook); }
        );
      }
      await this.plugin.rebuildIndex();
      this.panel!.renderLayers();
      this.dock!.refreshToolBody("props");
      this.updateStatus(true);
      this.invalidate();
      return;
    }
    const r = await writePlaceAppearance(this.app, path, op);
    if (!r.ok || r.reason === "patch-null") return;
    if (r.changed) this.plugin.touchRecentNote(path);
    if (r.changed && label) {
      this.pushOp(label, () => this.writeRaw(path, r.before), () => this.writeRaw(path, r.after));
    }
    await this.plugin.rebuildIndex();
    this.panel!.renderLayers();
    this.dock!.refreshToolBody("props");
    this.updateStatus(true);
    this.invalidate();
  }

  /** 这个点能不能写图数据：开关开、文件可用、且不是多地点笔记。
   *  多地点笔记在 earth 里没有第二把钥匙，继续走笔记路径。 */
  private earthWritable(p: Place): boolean {
    if (p.world) return false; // 图片世界不在地球图数据里
    if (this.plugin.settings.useEarthData !== true) return false;
    if (!this.plugin.index.earthSnapshot) return false;
    return this.plugin.index.places.filter((x) => x.path === p.path).length <= 1;
  }

  /** 图数据里没有这个点就先补一条；返回 false = 没补成（调用方回退笔记）。 */
  private async ensureEarth(p: Place): Promise<boolean> {
    const r = await ensureEarthPointForPlace(this.app, p, this.plugin.index.earthSnapshot);
    if (r.snapshot) this.plugin.index.earthSnapshot = r.snapshot;
    return !!r.snapshot;
  }

  /** 标点身份字段的唯一写入口（属性面板 / 状态栏共用）：
   *  一次改动 = 一次 patchNote + 一条撤销项。返回 false = 没写成（已出 Notice），
   *  调用方负责把界面上刚改的值退回去。
   *  分组是特例：笔记 `图层:` 与成员表必须一起改，撤销也一起回滚。 */
  async writePlaceField(p: Place, op: PlaceFieldEdit): Promise<boolean> {
    const label = p.label || p.title;
    const fail = (msg: string) => {
      new Notice(`方舆：${msg}`, 6000);
      return false;
    };
    const done = async () => {
      this.plugin.touchRecentNote(p.path);
      await this.plugin.rebuildIndex();
      this.panel!.renderLayers();
      this.dock!.refreshToolBody("props");
      this.updateStatus(true);
      this.invalidate();
    };

    if (op.kind === "layer") {
      const dst = this.plugin.settings.layers.find((l) => l.name === op.name);
      if (!dst) return fail("找不到目标图层，未改动");
      if (this.earthWritable(p)) {
        // 图数据模式：earth 的 group 是图层真源；成员表仍在 settings，两边一起改。
        const src = this.layerOf(p);
        if (src?.id === dst.id) return true;
        const beforeSnap = this.settingsSnap();
        const beforeGroup = p.layer || null;
        const applyGroup = async (name: string | null) => {
          if (!(await this.ensureEarth(p))) return false;
          const fresh = await writePlaceFields(this.app, p.path, { group: name }, this.plugin.index.earthSnapshot);
          if (fresh) this.plugin.index.earthSnapshot = fresh;
          return !!fresh;
        };
        if (!(await applyGroup(op.name))) return fail("图数据写入失败，未改动图层");
        if (src) src.members = (src.members ?? []).filter((m) => m !== p.path);
        dst.members = [...new Set([...(dst.members ?? []), p.path])];
        p.layer = op.name;
        const afterSnap = this.settingsSnap();
        this.pushOp(
          `改图层 · ${label}`,
          async () => {
            await applyGroup(beforeGroup);
            this.restoreSettingsSnap(beforeSnap);
          },
          async () => {
            await applyGroup(op.name);
            this.restoreSettingsSnap(afterSnap);
          }
        );
        this.afterLayerMembershipChange();
        await done();
        new Notice(`「${label}」已移入「${op.name}」`);
        return true;
      }
      if (p.source.field === "list") {
        // 多地点条目：成员表按路径存，整篇归属一层；只有不在任何成员表时才能逐条写 `图层:`
        const owner = this.plugin.settings.layers.find((l) => (l.members ?? []).includes(p.path));
        if (owner) {
          return fail(`整篇笔记已在「${owner.name}」成员表里，图层按整篇归属；请在图层面板移动整篇笔记`);
        }
        let blocked = "";
        const r = await patchNote(this.app, p.path, (raw) => {
          const res = patchListItemField(raw, p.source.key, p.source.index, "layer", op.name);
          if (res.blocked) {
            blocked = res.blocked;
            return null;
          }
          return res.raw;
        });
        if (blocked) return fail(blocked);
        if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未改动");
        if (r.changed) {
          this.pushOp(`改图层 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
        }
        await done();
        new Notice(`「${label}」的图层已改为「${op.name}」（只这一条）`);
        return true;
      }
      const src = this.layerOf(p);
      if (src?.id === dst.id) return true;
      const beforeSnap = this.settingsSnap();
      const r = await patchNote(this.app, p.path, (raw) =>
        setTopField(raw, ["图层", "分组", "类别"], op.name)
      );
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未改动");
      // 两边一起改：只写字段不挪成员表，层里就查不到这个点
      if (src) src.members = (src.members ?? []).filter((m) => m !== p.path);
      dst.members = [...new Set([...(dst.members ?? []), p.path])];
      const afterSnap = this.settingsSnap();
      this.pushOp(
        `改图层 · ${label}`,
        async () => {
          this.restoreSettingsSnap(beforeSnap);
          if (r.changed) await this.writeRaw(p.path, r.before);
        },
        async () => {
          this.restoreSettingsSnap(afterSnap);
          if (r.changed) await this.writeRaw(p.path, r.after);
        }
      );
      this.afterLayerMembershipChange();
      await done();
      new Notice(`「${label}」已移入「${op.name}」`);
      return true;
    }

    if (op.kind === "icon") {
      if (this.earthWritable(p)) {
        // 图标在图数据里是 look.icon，优先级高于笔记顶层 `图标:`；必须写 earth 才生效。
        await this.patchPlaceAppearance(p.path, { kind: "icon", icon: op.icon }, `改图标 · ${label}`);
        return true;
      }
      const r = await writePlaceAppearance(this.app, p.path, { kind: "icon", icon: op.icon });
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，图标未写入");
      if (r.changed) {
        this.pushOp(
          `改图标 · ${label}`,
          () => this.writeRaw(p.path, r.before),
          () => this.writeRaw(p.path, r.after)
        );
      }
      await done();
      return true;
    }

    if (op.kind === "exists" && op.value) {
      const parsed = parseExistSpans(op.value, false);
      if (parsed.issues.length || !parsed.spans.length) {
        return fail(`「${op.value}」读不出年份，未写入（可写：1937..1945 / 1937.. / ..1945）`);
      }
    }

    if (this.earthWritable(p) && op.kind === "exists") {
      // 年代：图数据模式下写入与撤销都改 earth.yaml 的 span。
      // 单段写 [a, b]，多段写 [[a,b],[c,d]]；与笔记里的多段生命是同一语义。
      const parsed = parseExistSpans(op.value ?? "", false);
      if (parsed.issues.length || !parsed.spans.length) {
        return fail(`「${op.value}」读不出年份，未写入（可写：1937..1945 / 1937.. / ..1945）`);
      }
      const toYaml = (segs: Array<{ start: number | null; end: number | null }>) =>
        segs.length === 1 ? [segs[0].start, segs[0].end] : segs.map((x) => [x.start, x.end]);
      const beforeYaml = toYaml(p.spans?.length ? p.spans : [{ start: p.start, end: p.end }]);
      const afterYaml = toYaml(parsed.spans);
      const applySpan = async (v: unknown) => {
        if (!(await this.ensureEarth(p))) return false;
        const fresh = await writePlaceFields(this.app, p.path, { span: v }, this.plugin.index.earthSnapshot);
        if (!fresh) return false;
        this.plugin.index.earthSnapshot = fresh;
        // 同写内存，撤销 / 重做后视图和盘上保持一致，不用等索引重建
        const arr = v as Array<number | null> | Array<Array<number | null>>;
        const segs = Array.isArray(arr[0])
          ? (arr as Array<Array<number | null>>).map((x) => ({ start: x[0], end: x[1] }))
          : [{ start: (arr as Array<number | null>)[0], end: (arr as Array<number | null>)[1] }];
        p.spans = segs;
        p.start = segs[0].start;
        p.end = segs[segs.length - 1].end;
        return true;
      };
      if (await applySpan(afterYaml)) {
        this.pushOp(
          `改存在 · ${label}`,
          async () => { await applySpan(beforeYaml); },
          async () => { await applySpan(afterYaml); }
        );
        await done();
        return true;
      }
      new Notice("方舆：图数据写入失败，本次改回写笔记");
    }

    if ((op.kind === "hierarchy" || op.kind === "exists") && p.source.field === "list") {
      const what = op.kind === "hierarchy" ? `改层级 · ${label}` : `改存在 · ${label}`;
      let blocked = "";
      const r = await patchNote(this.app, p.path, (raw) => {
        const res = patchListItemField(raw, p.source.key, p.source.index, op.kind as "hierarchy" | "exists", op.value);
        if (res.blocked) {
          blocked = res.blocked;
          return null;
        }
        return res.raw;
      });
      if (blocked) return fail(blocked);
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(what, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    if (this.earthWritable(p) && op.kind === "name") {
      // 名称：图数据模式下写 earth.yaml 的 name（空 = 未命名，显示回落文件名）。
      // earth.yaml 一个点一条，多地点条目也不区分顶层 / 列表项。
      const beforeName = p.name ?? "";
      const afterName = (op.value ?? "").trim();
      const applyName = async (v: string) => {
        if (!(await this.ensureEarth(p))) return false;
        const fresh = await writePlaceFields(
          this.app,
          p.path,
          { name: v ? v : null },
          this.plugin.index.earthSnapshot
        );
        if (!fresh) return false;
        this.plugin.index.earthSnapshot = fresh;
        p.name = v || undefined;
        p.label = v || p.title;
        return true;
      };
      if (await applyName(afterName)) {
        this.pushOp(
          op.value ? `改名称 · ${label}` : `清空名称 · ${label}`,
          async () => { await applyName(beforeName); },
          async () => { await applyName(afterName); }
        );
        await done();
        return true;
      }
      new Notice("方舆：图数据写入失败，本次改回写笔记");
    }

    // 多地点条目改名：写条目内 `名称`（不是顶层 `名称:`，那会改到同篇别的点）
    if (op.kind === "name" && p.source.field === "list") {
      const v = (op.value ?? "").trim();
      if (!v) return fail("列表项名称不能为空，未改动");
      let blocked = "";
      const r = await patchNote(this.app, p.path, (raw) => {
        const res = patchListItemField(raw, p.source.key, p.source.index, "name", v);
        if (res.blocked) {
          blocked = res.blocked;
          return null;
        }
        return res.raw;
      });
      if (blocked) return fail(blocked);
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未改动");
      if (!r.changed) return true;
      this.pushOp(`改名称 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      await done();
      new Notice(`「${label}」已改名为「${v}」（只这一条）`);
      return true;
    }

    // 权重：顶层 `权重:` / 列表项条目内权重（1–3 的整数，属性面板已拦非法值）
    if (op.kind === "weight") {
      if (this.earthWritable(p)) {
        // 权重：图数据模式下写入与撤销都只改 earth.yaml 的 weight。
        const beforeWeight = p.weight;
        const afterWeight = Number(op.value);
        const applyWeight = async (v: number) => {
          if (!(await this.ensureEarth(p))) return false;
          const fresh = await writePlaceFields(this.app, p.path, { weight: v }, this.plugin.index.earthSnapshot);
          if (fresh) this.plugin.index.earthSnapshot = fresh;
          return !!fresh;
        };
        if (await applyWeight(afterWeight)) {
          this.pushOp(
            `改权重 · ${label}`,
            async () => { await applyWeight(beforeWeight); },
            async () => { await applyWeight(afterWeight); }
          );
          await done();
          return true;
        }
        new Notice("方舆：图数据写入失败，本次改回写笔记");
      }
      const text = String(op.value);
      if (p.source.field === "list") {
        let blocked = "";
        const r = await patchNote(this.app, p.path, (raw) => {
          const res = patchListItemField(raw, p.source.key, p.source.index, "weight", text);
          if (res.blocked) {
            blocked = res.blocked;
            return null;
          }
          return res.raw;
        });
        if (blocked) return fail(blocked);
        if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
        if (r.changed) {
          this.pushOp(`改权重 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
        }
        await done();
        return true;
      }
      const r = await patchNote(this.app, p.path, (raw) => setTopField(raw, ["权重", "weight"], text));
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改权重 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    // 5 标签编辑：只改 frontmatter `tags`，不碰正文里的 #标签。
    if (op.kind === "tags") {
      await createNoteBackup(this.app, [p.path], `改标签前 · ${label}`);
      const text = formatTagField(op.value);
      const r = await patchNote(this.app, p.path, (raw) => setTopField(raw, ["tags"], text));
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改标签 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    // A 特效子层：整组写 `特效:` 列表；写前留底、一次撤销。
    if (op.kind === "effects") {
      await createNoteBackup(this.app, [p.path], `改特效前 · ${label}`);
      const lines = effectFieldLines(op.value);
      const r = await patchNote(this.app, p.path, (raw) => setFieldBlock(raw, ["特效"], lines.length ? lines : null));
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改特效 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      this.trackCache.clear();
      this.emphasisCache.clear();
      await done();
      return true;
    }

    // 1 沿革编辑：两个字段一次写盘、一次撤销；写前留一份磁盘备份。
    if (op.kind === "chronicles") {
      await createNoteBackup(this.app, [p.path], `改沿革前 · ${label}`);
      const r = await patchNote(this.app, p.path, (raw) => {
        // 保留原写法：原本是 YAML 列表就继续写列表，原本是标量就写标量；
        // 只换规则内容，不把用户的排版洗成另一种。
        const writeDated = (content: string, key: string, value: string | null): string => {
          const line = content.split(/\r?\n/).find((l) => new RegExp(`^\\s*${key}\\s*[:：]`).test(l));
          if (value == null) return setFieldBlock(content, [key], null);
          const wasBlock = !!line && /^\s*[^:]+:\s*$/.test(line);
          if (wasBlock) return setFieldBlock(content, [key], value.split("；").map((s) => `  - ${s}`));
          return setTopField(content, [key], value);
        };
        let next = writeDated(raw, "名称沿革", op.name);
        next = writeDated(next, "出处沿革", op.source);
        return next;
      });
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改沿革 · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    // A1/A2：标识 / 坐标精度 / 坐标来源——写在笔记顶层，不进 earth.yaml。
    // 多地点条目的这三个字段作用于顶层，属性面板里有提示。
    if (op.kind === "uid" || op.kind === "coordPrecision" || op.kind === "coordSource") {
      const cfg = op.kind === "uid"
        ? { keys: ["标识"], text: op.value || null, what: "稳定标识" }
        : op.kind === "coordPrecision"
          ? { keys: ["坐标精度"], text: op.value == null ? null : String(op.value), what: "坐标精度" }
          : { keys: ["坐标来源"], text: op.value || null, what: "坐标来源" };
      const r = await patchNote(this.app, p.path, (raw) => setTopField(raw, cfg.keys, cfg.text));
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改${cfg.what} · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    // 笔记卡片（`预览:`）：earth.yaml 不管这个字段，只写笔记；
    // 单地点写顶层，多地点笔记写进目标条目（写顶层会被条目自己的值盖住）。
    if (op.kind === "preview") {
      const text = op.value === "always" ? "常显" : op.value === "hover" ? "悬停" : null;
      const field = "preview";
      const keys = ["预览"];
      const what = "预览";
      let blocked = "";
      const r = await patchNote(this.app, p.path, (raw) => {
        if (p.source.field === "list") {
          const res = patchListItemField(raw, p.source.key, p.source.index, field, text);
          if (res.blocked) {
            blocked = res.blocked;
            return null;
          }
          return res.raw;
        }
        return setTopField(raw, keys, text);
      });
      if (blocked) return fail(blocked);
      if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
      if (r.changed) {
        this.pushOp(`改${what} · ${label}`, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
      }
      await done();
      return true;
    }

    if (this.earthWritable(p) && op.kind === "hierarchy") {
      // 层级：图数据模式下写入与撤销都只改 earth.yaml 的 where，笔记原文不动。
      // 多地点条目在 earth.yaml 里同样是一个独立 point，所以不区分顶层 / 列表项。
      const beforeWhere: unknown = p.hierarchy;
      const afterWhere: unknown = op.value ?? null;
      const applyWhere = async (v: unknown) => {
        if (!(await this.ensureEarth(p))) return false;
        const fresh = await writePlaceFields(this.app, p.path, { where: v }, this.plugin.index.earthSnapshot);
        if (fresh) this.plugin.index.earthSnapshot = fresh;
        return !!fresh;
      };
      if (await applyWhere(afterWhere)) {
        this.pushOp(
          `改层级 · ${label}`,
          async () => { await applyWhere(beforeWhere); },
          async () => { await applyWhere(afterWhere); }
        );
        await done();
        return true;
      }
      new Notice("方舆：图数据写入失败，本次改回写笔记");
    }

    if (op.kind === "coord" && this.earthWritable(p)) {
      // 属性面板的坐标 op：写入与撤销都走图数据，不碰笔记原文。
      const beforeLat = p.lat;
      const beforeLng = p.lng;
      const apply = async (a: number, b: number) => {
        if (!(await this.ensureEarth(p))) return false;
        const fresh = await writePlaceCoord(this.app, p.path, a, b, this.plugin.index.earthSnapshot);
        if (fresh) this.plugin.index.earthSnapshot = fresh;
        return !!fresh;
      };
      if (await apply(op.lat, op.lng)) {
        this.pushOp(
          `改坐标 · ${label}`,
          async () => { await apply(beforeLat, beforeLng); },
          async () => { await apply(op.lat, op.lng); }
        );
        await done();
        return true;
      }
      new Notice("方舆：图数据写入失败，本次改回写笔记");
    }

    let what = "";
    let fn: (raw: string) => string | null;
    if (op.kind === "name") {
      what = op.value ? `改名称 · ${label}` : `清空名称 · ${label}`;
      fn = (raw) => setTopField(raw, ["名称"], op.value);
    } else if (op.kind === "hierarchy") {
      what = `改层级 · ${label}`;
      fn = (raw) => setTopField(raw, ["层级", "归属"], op.value);
    } else if (op.kind === "exists") {
      what = `改存在 · ${label}`;
      fn = (raw) => setTopField(raw, ["存在", "存续"], op.value);
    } else if (op.kind === "coord") {
      what = `改坐标 · ${label}`;
      fn = (raw) => rewriteCoord(raw, p, op.lat, op.lng);
    } else {
      return false;
    }
    const r = await patchNote(this.app, p.path, fn);
    if (r.reason === "no-file") return fail("笔记文件不存在或已被删除，未写入");
    if (r.reason === "patch-null") return fail("找不到要改的字段行，未写入");
    if (r.changed) {
      this.pushOp(what, () => this.writeRaw(p.path, r.before), () => this.writeRaw(p.path, r.after));
    }
    await done();
    return true;
  }

  /** 写标点样式覆盖块（17 号状态栏 / 属性面板共用；null = 删块还原层默认） */
  private writePlaceStyle(p: Place, style: PlaceStyle | null) {
    const what = style ? `改样式 · ${p.label || p.title}` : `还原样式 · ${p.label || p.title}`;
    void this.patchPlaceAppearance(p.path, { kind: "replace", style }, what);
  }

  /** 多选批量样式：整批一次写入 + **一条**撤销（2026-11-11 用户反馈：多选改颜色撤一次只回一个点）。
   *  两条路径都不逐个 pushOp：图数据模式一次写多点 look；笔记模式先算好每篇改后原文再一次写盘。 */
  async writePlaceStyleMany(
    places: Place[],
    makeStyle: (p: Place) => PlaceStyle | null,
    label: string
  ): Promise<void> {
    if (!places.length) return;

    if (this.plugin.earthMode && places.every((p) => this.earthWritable(p))) {
      // 缺点的先补上；补不上就跳过，绝不假装写入。
      for (const p of places) {
        const snap = this.plugin.index.earthSnapshot;
        if (snap && !findEarthPointId(parseEarthBody(snap.text), p.path)) await this.ensureEarth(p);
      }
      const snap = this.plugin.index.earthSnapshot;
      if (!snap) {
        new Notice("方舆：找不到图数据文件，样式未写入");
        return;
      }
      const doc = parseEarthBody(snap.text);
      const changes: Record<string, Record<string, unknown>> = {};
      for (const p of places) {
        const id = findEarthPointId(doc, p.path);
        if (!id) continue;
        const st = makeStyle(p);
        if (!st) {
          changes[id] = { look: null };
          continue;
        }
        const point = doc.points.find((x) => x.id === id) as Record<string, unknown> | undefined;
        const cur = (point?.look && typeof point.look === "object" ? point.look : {}) as Record<string, unknown>;
        changes[id] = { look: { ...cur, ...(st as unknown as Record<string, unknown>) } };
      }
      if (!Object.keys(changes).length) return;
      const beforeText = snap.text;
      const res = await writeEarthPoints(this.app, changes, snap);
      if (!res?.wrote) {
        new Notice("方舆：样式没写进图数据，未改动");
        return;
      }
      const fresh = await readEarthSnapshot(this.app);
      if (fresh) this.plugin.index.earthSnapshot = fresh;
      const afterText = fresh?.text ?? "";
      this.plugin.history.pushGeneric({
        kind: "generic",
        label,
        at: Date.now(),
        undo: async () => {
          await this.app.vault.adapter.write(EARTH_PATH, beforeText);
          await this.plugin.rebuildIndex();
          this.invalidate();
        },
        redo: async () => {
          await this.app.vault.adapter.write(EARTH_PATH, afterText);
          await this.plugin.rebuildIndex();
          this.invalidate();
        },
      });
      await this.plugin.rebuildIndex();
      this.panel?.renderLayers();
      this.dock?.refreshToolBody("props");
      this.updateStatus(true);
      this.invalidate();
      return;
    }

    // 笔记路径：逐篇算好改后原文，全部写完后只入一条撤销
    const cases: Array<{ path: string; before: string; after: string }> = [];
    for (const p of places) {
      try {
        const before = await this.app.vault.adapter.read(p.path);
        const after = applyPlaceAppearance(before, { kind: "replace", style: makeStyle(p) });
        if (after && after !== before) cases.push({ path: p.path, before, after });
      } catch {
        // 单篇读不到就跳过，不影响其它点
      }
    }
    if (!cases.length) return;
    for (const c of cases) await this.app.vault.adapter.write(c.path, c.after);
    this.plugin.history.pushGeneric({
      kind: "generic",
      label,
      at: Date.now(),
      undo: async () => {
        for (const c of cases) await this.app.vault.adapter.write(c.path, c.before);
        await this.plugin.rebuildIndex();
        this.invalidate();
      },
      redo: async () => {
        for (const c of cases) await this.app.vault.adapter.write(c.path, c.after);
        await this.plugin.rebuildIndex();
        this.invalidate();
      },
    });
    await this.plugin.rebuildIndex();
    this.panel?.renderLayers();
    this.dock?.refreshToolBody("props");
    this.updateStatus(true);
    this.invalidate();
  }

  /** 状态栏右侧（17 号）：随选中物变身的情境样式条。左状态右样式，互不侵犯。
   *  高频 6–7 件，全量编辑仍归属性面板；<1100px 收成一颗 ⋯（左侧状态永远保得住）。 */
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

  private afterLayerMembershipChange() {
    this.refreshLayerIndex();
    this.resolveLayers();
    void this.plugin.saveSettings();
    this.panel!.renderLayers();
    // 层的增删会换掉「属性」面板的对象（删掉选中层时它要退回空态）
    this.dock!.refreshToolBody("props");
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
    this.layerEpoch++;
  }

  /** 点 → 图层：B1 上层优先（order 大的先），一个点只归一层、只画一次 */
  private resolveLayers() {
    this.placeLayer.clear();
    for (const p of this.plugin.index.places) {
      const l = resolveLayerOf(this.plugin.settings.layers, p);
      if (l) this.placeLayer.set(p.id, l.id);
    }
    this.layerEpoch++;
  }

  /** 隐藏的图层名（序列化/截图 JSON 用；兼容老格式的「类型名」） */
  private hiddenLayerNames(): string[] {
    return this.plugin.settings.layers.filter((l) => l.hidden).map((l) => l.name);
  }

  private layerOf(p: Place): DockLayer | null {
    const id = this.placeLayer.get(p.id);
    return id ? this.layerById.get(id) ?? null : null;
  }

  /** 点亮一场演出 = 画面归它说话。返回 null 表示没接管（未选演出 / 熄灭态）。
   *  纯屏幕态：不改 `settings.layers`、不改笔记，熄灭即原样还回图层管理。
   *  `keys` = 这份谱面里的素材；`layers` = 调度当前要求上场的层（null = 调度没说话）。 */
  private showHold(): { keys: Set<string>; layers: Set<string> | null; hidden: Set<string> } | null {
    const active = this.plugin.settings.activeScene || "";
    if (!active) return null;
    // 演出台收起时 `tracks.scoreKeys()` 还是空的（面板没渲染过）,但谱面成员
    // 仍然在 `storyLanes` 里。两处取并集：点亮故事后关掉演出台，标点/路线
    // 不该整张图消失。
    const keys = new Set<string>(flattenLanes(this.storyLanes));
    for (const k of this.tracks?.scoreKeys() ?? []) keys.add(k);
    // 素材眼睛只认本场片段的 hidden；图层面板那套在接管期间不参与。
    const hidden = new Set(Object.keys(this.plugin.showClipHiddenOf(active)));
    return { keys, layers: this.showLayers, hidden };
  }

  /** 这个点所属的层是否隐藏（导出副标题「存 N 处」按画面真实内容过滤用） */
  private layerHiddenOf(p: Place): boolean {
    const hold = this.showHold();
    if (hold) return hold.layers ? !hold.layers.has(this.layerOf(p)?.id ?? "") : false;
    return this.layerOf(p)?.hidden ?? false;
  }

  private colorOfPlace(p: Place): string {
    return this.layerOf(p)?.style.color || this.colorOf(p.layer);
  }

  private alphaOfPlace(p: Place): number {
    // 接管期间图层不透明度让位：淡入淡出由素材自己的关键帧 opacity 说话（opacityAt）
    // 点级透明度与图层 alpha **相乘**，不是覆盖：两者都生效
    const own = p.style?.opacity ?? 1;
    const base = this.showHold() ? own : own * (this.layerOf(p)?.alpha ?? 1);
    if (!this.hoverLayerId) return base;
    return base * (this.layerOf(p)?.id === this.hoverLayerId ? 1 : HOVER_DIM);
  }

  /** 路线跟随悬停层：目标层保持，其他层压暗。 */
  private routeHoverDim(r: FangyuRoute): number {
    if (!this.hoverLayerId) return 1;
    return this.dockLayerOfRoute(r)?.id === this.hoverLayerId ? 1 : HOVER_DIM;
  }

  /** 叙事导出用的点：只看图层显隐与行级眼睛，不看当前故事接管了哪些素材。
   *  故事激活时 visiblePlaces() 只剩谱面里的点，直接拿来导出会把章节清单清空。 */
  private narrativePlaces(): Place[] {
    const hidden = new Set(this.hiddenLayerNames());
    const rowHidden = this.plugin.settings.rowHidden ?? {};
    return this.plugin.index
      .visible(hidden)
      .filter((p) => !this.layerOf(p)?.hidden && !rowHidden[p.id]);
  }

  /** 当前可见的点：世界过滤之后再按图层隐藏过滤 + 行级眼睛（16 号栈视图）。
   *  出场窗口内（④）刚被收掉的层豁免——那些点还要在画上淡出下沉；
   *  导出（图版）不豁免，幕的显隐在导出里是瞬时的 */
  private visiblePlaces(): Place[] {
    const idx = this.plugin.index;
    const s = this.plugin.settings;
    const fxLive = !this.stillExport;
    const exit = fxLive && this.actExit && performance.now() - this.actExit.at < EXIT_TOTAL ? this.actExit : null;
    const hold = this.showHold();
    const range = this.activeRange();
    const hidden = s.rowHidden;
    const solo = this.soloItemId && fxLive ? this.soloItemId : null;
    // 键覆盖所有能改变可见性的状态；就地改写的输入压成内容串（见 visibleCache.ts）
    const key: VisibleKey = {
      places: idx.places,
      world: idx.activeWorld,
      exportMode: this.stillExport,
      solo,
      rangeStart: range ? range.start : null,
      rangeEnd: range ? range.end : null,
      scene: s.activeScene || "",
      holdKeys: hold ? [...hold.keys].sort().join("\u0001") : "",
      holdLayers: hold && hold.layers ? [...hold.layers].sort().join("\u0001") : "",
      holdHidden: hold ? [...hold.hidden].sort().join("\u0001") : "",
      exit: exit ? exit.at + "|" + [...exit.layers].sort().join("\u0001") : "",
      layersRef: s.layers,
      layerHidden: s.layers.map((l) => (l.hidden ? "1" : "0")).join(""),
      layerEpoch: this.layerEpoch,
      rowHiddenRef: hidden,
      rowKeys: hidden ? Object.keys(hidden).join("\u0001") : "",
    };
    return this.visCache.get(key, () => {
      const base = idx.visible(NO_HIDDEN);
      if (hold) {
        // 演出独占画面：只画这份谱面里的点；调度说了层就再按上场层过滤。
        // 逐素材眼睛（rowHidden）与单独查看（solo）在接管期间不生效。
        return base.filter((p) => {
          if (!hold.keys.has("p:" + p.id)) return false;
          if (!hold.layers) return true;
          const id = this.layerOf(p)?.id ?? "";
          return hold.layers.has(id) || !!exit?.layers.has(id);
        });
      }
      if (exit) {
        return base.filter((p) => {
          const l = this.layerOf(p);
          return (
            (!l?.hidden || exit.layers.has(l.id)) &&
            !hidden?.[p.id] &&
            (!solo || p.id === solo) &&
            (!range || this.itemInRange(p, range))
          );
        });
      }
      return base.filter(
        (p) =>
          !this.layerOf(p)?.hidden &&
          !hidden?.[p.id] &&
          (!solo || p.id === solo) &&
          (!range || this.itemInRange(p, range))
      );
    });
  }

  /** 陆地环档位：z≥WORLD_LOD_MAX_ZOOM 用全量 10m，以下用屏幕档（landLod）。
   *  球面（drawGlobe）与平面（拼 Path2D）共用同一选择——球↔平面过渡（6.5）
   *  两侧精度必须一致，不然过渡瞬间海岸线会「啪」地变一下。 */
  private landTier(wd: WorldOutline): { rings: number[][]; boxes: number[][]; strokeRings: number[][]; strokeBoxes: number[][] } {
    const hasLod = wd.landLodRings.length === wd.landLodBoxes.length && wd.landLodRings.length > 0;
    return hasLod && this.zoom < WORLD_LOD_MAX_ZOOM
      ? {
          rings: wd.landLodRings,
          boxes: wd.landLodBoxes,
          strokeRings: wd.landLodStrokeRings,
          strokeBoxes: wd.landLodStrokeBoxes,
        }
      : {
          rings: wd.landRings,
          boxes: wd.landBoxes,
          strokeRings: wd.landStrokeRings,
          strokeBoxes: wd.landStrokeBoxes,
        };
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

  /** 历史栈变化时由插件调用：重画右侧历史面板。 */
  refreshHistory() {
    this.renderHistory();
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
   *  「简图」恒为球体（2026-10-28 起去掉自动/平面切换）。
   *  在线瓦片与图片世界没有球面形态，恒为平面。
   */
  private get globeActive(): boolean {
    return shouldUseGlobe(this.zoom, this.plugin.settings.globeView, {
      outlineBasemap: this.basemap === "outline",
      imageWorld: !!this.currentWorld,
    });
  }

  private syncCenterFromOrientation(): void {
    this.center = vectorGeo(basisFromQuaternion(this.orientation).forward);
  }

  private setCenter(center: { lng: number; lat: number }): void {
    this.orientation = orientationFromGeo(wrapLng(center.lng), Math.max(-90, Math.min(90, center.lat)));
    this.syncCenterFromOrientation();
  }

  rotateGlobe(dx: number, dy: number): void {
    this.orientation = trackballRotate(this.orientation, dx, dy, globeRadius(this.zoom));
    this.syncCenterFromOrientation();
  }

  rollGlobe(direction: -1 | 1, degrees = 5): void {
    if (!this.globeActive) return;
    if (this.globeRollControls) this.globeRollControls.rotate(direction, degrees);
    else this.applyGlobeRollFrame(direction * degrees);
  }

  applyGlobeRollFrame(deltaDegrees: number): void {
    if (!this.globeActive || Math.abs(deltaDegrees) < 0.0001) return;
    const direction: -1 | 1 = deltaDegrees >= 0 ? 1 : -1;
    this.orientation = rollOrientation(this.orientation, direction, (Math.abs(deltaDegrees) * Math.PI) / 180);
    this.syncCenterFromOrientation();
    this.invalidate();
  }

  anchorGlobe(before: { lng: number; lat: number }, after: { lng: number; lat: number }): void {
    this.orientation = anchorOrientation(this.orientation, before, after);
    this.syncCenterFromOrientation();
  }

  getGlobeOrientation(): GlobeQuaternion {
    return { ...this.orientation };
  }

  setGlobeOrientation(orientation: GlobeQuaternion): void {
    this.orientation = qNormalize(orientation);
    this.syncCenterFromOrientation();
  }

  setGlobeCenter(center: { lng: number; lat: number }): void {
    this.setCenter(center);
  }

  private orientationKey(): string {
    const q = this.orientation;
    return `${q.x.toFixed(5)},${q.y.toFixed(5)},${q.z.toFixed(5)},${q.w.toFixed(5)}`;
  }

  /** 球模式的相机：orientation 是唯一朝向真源，center 仅供 UI/存档派生。 */
  private globeCam(): GlobeCam {
    return {
      lng: this.center.lng,
      lat: this.center.lat,
      zoom: this.zoom,
      w: this.w,
      h: this.h,
      orientation: this.orientation,
      perspective: GLOBE_CAMERA_DISTANCE,
    };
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
      this.setCenter(center);
      this.zoom = zoom;
      this.invalidate();
      this.draw();
      return;
    }
    const from = { ...this.center, zoom: this.zoom };
    const fromQ = this.orientation;
    const toQ = orientationFromGeo(wrapLng(center.lng), Math.max(-90, Math.min(90, center.lat)));
    const to = { lng: center.lng, lat: center.lat, zoom };
    const t0 = performance.now();
    if (this.anim) cancelAnimationFrame(this.anim);
    if (this.animGuard) window.clearTimeout(this.animGuard);

    const settle = () => {
      if (!this.anim) return;
      cancelAnimationFrame(this.anim);
      this.anim = 0;
      this.orientation = toQ;
      this.syncCenterFromOrientation();
      this.zoom = to.zoom;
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
      this.orientation = qSlerp(fromQ, toQ, e);
      this.syncCenterFromOrientation();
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

  /** 镜头跟随开关（16 号计划批 1：取景面板下架后，这个动作的唯一入口是命令）。
   *  打开的瞬间按当前年取一次景——否则要点一下时间轴才看得出变化。 */
  toggleCameraFollow(): boolean {
    this.cameraFollow = !this.cameraFollow;
    if (this.cameraFollow && this.year != null) {
      this.applyCamera(this.year);
      this.invalidate();
    }
    return this.cameraFollow;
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
      this.setCenter(center);
      this.zoom = z;
      this.invalidate();
    }
  }

  // ---------- 路线 ----------

  private routePlay: { path: string; lineKey?: string; progress: number; raf: number; last: number; dur: number } | null = null;
  private flowRaf = 0;
  private flowPhase = 0;
  /** 被隐藏的路线（按 path） */
  private hiddenRoutes = new Set<string>();
  /** 路线屏幕几何缓存：同一机位（含画布尺寸与球面）下复用。
   *  索引重建会换新路线对象，键里的引用比较自然失配；流动动画不动相机，命中率最高。 */
  private routeGeomCache = new Map<
    string,
    { r: FangyuRoute; cam: string; n: number; pts: RoutesScreenPoint[]; stopAt: number[] }
  >();

  /** 骨架投影缓存：同一机位（含画布尺寸与球面姿态）下直接复用。
   *  键带点数与首尾坐标，骨架被截断/替换会自然失配。 */
  private routeSkeletonCache = new Map<string, { cam: string; pts: { x: number; y: number }[] }>();

  /** 片段关键帧采样缓存：一帧内同一片段可能被文字/路线/命中反复问到。
   *  写盘时插件 keyframeRev 自增，下一帧自动失效。 */
  private clipAnimSig = "";
  private clipAnimCache = new Map<string, Record<string, number>>();

  /** 独立行进时钟的公共步进入口（老路线 / 无日期的线共用） */
  private startLegacyClock(path: string, dur: number, lineKey?: string): void {
    this.routePlay = { path, lineKey, progress: 0, raf: 0, last: performance.now(), dur };
    const step = () => {
      const st = this.routePlay;
      if (!st) return;
      if (!this.isViewActive()) { this.routePlay = null; this.invalidate(); return; }
      const now = performance.now();
      st.progress = Math.min(1, st.progress + (now - st.last) / st.dur);
      st.last = now;
      this.invalidate();
      if (st.progress < 1) st.raf = requestAnimationFrame(step);
      else { this.routePlay = null; this.invalidate(); }
    };
    this.routePlay.raf = requestAnimationFrame(step);
  }

  /** 播放一条路线或一条线（sk:id）：有日期走统一播放头，没日期走独立行进时钟 */
  playRoute(path: string) {
    this.stopPlay();
    this.player?.pause();
    if (path.startsWith("sk:")) {
      const skId = path.slice(3);
      const studio = routeStudioOf(this.plugin.settings);
      const sk = studio.skeletons.find((x) => x.id === skId);
      if (!sk) return;
      const win = this.routeYearWindowOf(sk);
      const clips = studio.anims[skId] ?? [];
      const aFrom = clips.length ? Math.max(clips[0].from, win?.start ?? -Infinity) : (win?.start ?? null);
      const aTo = clips.length ? Math.min(clips[0].to, win?.end ?? Infinity) : (win?.end ?? null);
      if (aFrom != null && aTo != null && aTo > aFrom && this.player && this.timeMap) {
        // 有日期：借统一时钟，动画按年份自然推进
        this.activeRoute = path;
        this.routeInOut = true;
        this.player.inPoint = aFrom;
        this.player.outPoint = aTo;
        this.setYear(aFrom);
        this.player.play();
        this.syncTimeBar();
        this.invalidate();
        return;
      }
      this.startLegacyClock(path, Math.max(1400, sk.points.length * 120), skeletonKey(skId));
      return;
    }
    const r = this.plugin.index.routes.find((x) => x.path === path);
    if (!r || r.stops.length < 2) return;

    // 有 start：借用 Player 的 inPoint/outPoint，路线进度由 world year 推出。
    // 这样时间轴、地点动画、路线生长是同一个时钟，拖动时间轴也能看到路线。
    const eff = effectiveRangeAt(`r:${r.path}`, r, this.storyClipRanges);
    if (eff.start != null && this.player && this.timeMap) {
      const end = eff.end != null && eff.end > eff.start ? eff.end : eff.start + Math.max(1, r.stops.length - 1);
      this.activeRoute = path;
      this.routeInOut = true;
      this.player.inPoint = eff.start;
      this.player.outPoint = end;
      this.setYear(eff.start);
      this.player.play();
      this.syncTimeBar();
      this.invalidate();
      return;
    }

    // 无日期路线：保留旧行为，但明确它不占时间轴
    this.startLegacyClock(path, Math.max(1400, (r.stops.length - 1) * 900));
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
    const eff = effectiveRangeAt(`r:${r.path}`, r, this.storyClipRanges);
    if (eff.start == null || y == null) return 0;
    const end = eff.end != null && eff.end > eff.start ? eff.end : eff.start + 1;
    return clamp((y - eff.start) / (end - eff.start), 0, 1);
  }

  /** 有「流动」路线时保持一条轻量刷新循环。
   *
   *  门控（flowGate）：只有**真的会被看见**的流动才跑——
   *    - 至少一条 `flow > 0`、未被隐藏（图层/行级/演出接管/范围过滤）的路线；
   *    - 该路线的投影包围盒落在画布内（允许 32px 余量，不做精确裁剪）；
   *    - 画布可见：容器在文档里、本标签页在前台、窗口聚焦、未暂停。
   *  全图不可见（窗口失焦 / 隐藏 / 切走）时停掉 rAF；回来时按上次相位继续，
   *  用真实经过时间推进（上限 100ms/帧），相位不丢也不跳大步。
   *  多条路线共用这一条循环；逐帧导出由导出器冻结相位。 */
  private ensureFlow() {
    if (this.flowRaf) return;
    if (!this.plugin.index.routes.some((r) => r.flow > 0)) return;
    let last = performance.now();
    const step = () => {
      // 视图已销毁 / 标签页在后台 / 窗口失焦 → 停掉循环，别空转（回来重新起）
      if (!this.flowCanvasVisible()) {
        this.flowRaf = 0;
        return;
      }
      // 没有一条「看得见」的流动 → 循环整个停下；下次绘制/切回前台再唤醒
      if (!this.flowShouldTick()) {
        this.flowRaf = 0;
        return;
      }
      const now = performance.now();
      const dt = now - last;
      last = now;
      this.flowPhase = advanceFlowPhase(this.flowPhase, dt);
      fyDiag.flowTick++;
      this.invalidate();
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

  /** 从「看不见」回到「看得见」时唤醒循环（切回标签页 / 窗口重新聚焦 / 图层重开）。
   *  相位原样保留，`last` 在 ensureFlow 里重置为当前时刻，所以不会跳一大步。 */
  private flowWake() {
    if (this.flowRaf) return;
    if (!this.flowCanvasVisible()) return;
    if (!this.flowShouldTick()) return;
    this.ensureFlow();
  }

  /** 焦点 / 可见性 / 标签页变化后的同步：不该跑就停，该跑就起。 */
  private flowSync() {
    if (this.flowRaf && !this.flowCanvasVisible()) {
      this.stopFlow();
      return;
    }
    this.flowWake();
  }

  /** 画布本身是否该跑：容器在文档里、标签页在前台、窗口聚焦、不是逐帧导出。
   *  单独抽出来给 ensureFlow / flowWake / flowShouldTick 共用——失焦后任何一次
   *  重绘都从这条路径重启，只看 `document.hidden` 会漏掉「窗口失焦但没隐藏」。 */
  private flowCanvasVisible(): boolean {
    return this.containerEl.isConnected && !document.hidden && document.hasFocus() && this.isViewActive();
  }

  /** 门控判定：有没有「真的会被看见」的流动路线。visiblePlaces 的图层/行级/
   *  演出接管/范围过滤过滤会把标点藏掉，但路线不跟着 visiblePlaces 走，
   *  所以要单独按 routeHidden + 投影包围盒过一遍。 */
  private flowShouldTick(): boolean {
    const active = this.flowCanvasVisible() && !this.stillExport;
    const routes: Array<{ flow: number; hidden: boolean; onScreen: boolean }> = [];
    for (const r of this.plugin.index.routes) {
      if (!(r.flow > 0)) continue;
      const hidden = this.routeHidden(r);
      routes.push({ flow: r.flow, hidden, onScreen: hidden ? false : this.flowBBoxOnScreen(r) });
    }
    return flowShouldRun(routes, { active, paused: false });
  }

  /** 路线投影包围盒（含手柄半径）是否落进画布（加 32px 边距，不做精确裁剪）。 */
  private flowBBoxOnScreen(r: FangyuRoute): boolean {
    if (!r.stops.length) return false;
    const pts = r.stops.map((st) => this.project({ gLng: st.gLng, gLat: st.gLat }));
    if (pts.every((p) => p.visible === false)) return false;
    return bboxOnScreen(pts, this.w, this.h);
  }

  /**
   * 经纬网与省名两个开关共用的渐强渐弱循环 + 经纬网强调线的呼吸。
   * 开关瞬间 ease 到目标（~420ms），都到位后循环只推进相位、按 ~24fps 重绘，
   * 不跟满帧跑；两个都关且淡出到位就自己停。导出逐帧时相位冻结，保证可复现。
   */
  private ensureGrid() {
    if (this.gridRaf) return;
    const s = this.plugin.settings;
    // 只有经纬网开着或淡入淡出还没到位时才需要循环。
    const animating = Math.abs((s.globeGraticule ? 1 : 0) - this.gridFade) > 0.004;
    if (!s.globeGraticule && !animating) return;
    let last = performance.now();
    let painted = last;
    const step = (now: number) => {
      if (document.hidden) {
        this.gridRaf = 0;
        return;
      }
      const g = this.plugin.settings.globeGraticule ? 1 : 0;
      const dt = Math.min(120, now - last);
      last = now;
      const k = 1 - Math.pow(0.002, dt / 420);
      this.gridFade += (g - this.gridFade) * k;
      if (g > 0) this.gridPhase = (this.gridPhase + (dt / 16.67) * 7.5) % 3600;
      const moving = Math.abs(g - this.gridFade) > 0.01;
      if (now - painted > (moving ? 0 : 1000 / 24)) {
        painted = now;
        if (this.isViewActive()) this.invalidate();
      }
      if (g <= 0 && this.gridFade <= 0.004) {
        this.gridFade = 0;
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
  if (this.stillExport) return 0.9;
  if (this.player?.reduced) return 0.9;
  return 0.84 + 0.16 * (0.5 + 0.5 * Math.sin((this.gridPhase * Math.PI) / 180));
  }

  /** 每段用二次贝塞尔弯一下，curve=0 就是直线 */
  /** 路线折线（R6.4 / C3）：相邻两站球面角距 > 5° 走大圆——步长 ≤2° 逐点投影，
   *  长线（西安→敦煌 1600km）贴着地表走，不再"浮在空中的直线"；
   *  短程保持屏幕贝塞尔（`风格:` 那套曲度预设继续有效）。
   *  `fallback` 是已经投影过的锚点（球模式已按可见性筛过站），
   *  站数对不上时退回老算法，绝不画错。 */
  /** 路线 / 交战渲染：实现搬到 render/routes.ts。 */
  private drawRoutes(ctx: CanvasRenderingContext2D) {
    renderRoutes(ctx, this.routesCtx());
  }
  private drawEngagements(ctx: CanvasRenderingContext2D) {
    renderEngagements(ctx, this.routesCtx());
  }

  private drawStack(ctx: CanvasRenderingContext2D) {
    const places = this.visiblePlaces();
    // 本帧可见点快照：站点标记门控直接查这份，不再自己重算一遍可见性
    this.framePlaces = places;
    this.framePlacesById = null;
    const tier = this.actualMarkerTier(places);
    const solo = this.soloItemId && !this.stillExport ? this.soloItemId : null;
    if (!(solo || tier === 0)) {
      this.drawRoutes(ctx);
      this.drawMarkers(ctx);
      return;
    }
    this.tickActFx();
    const routes = this.routesForDraw(
      this.plugin.index.routes.filter((r) => !this.routeHidden(r) && (!solo || r.path === solo))
    );
    if (routes.length) this.ensureFlow();
    const so = this.plugin.settings.stackOrder;
    // 轨序优先：在时间轴上的标点/路线按所在轨叠放（上轨压住下轨）。
    const laneZ = this.laneZMap();
    const items = mergeStack(
      routes,
      places,
      (r, i) => laneZ.get("r:" + r.path) ?? so?.[r.path] ?? i,
      (p, i) => laneZ.get("p:" + p.id) ?? so?.[p.id] ?? MARKER_BASE + i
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
    this.drawTimeGhosts(ctx);
  }

  /** 上一年还在、今年消失的点/路线：朱砂虚线叠在最上层作对照。
   *  只对当前演出里显式开了差分的素材生效；纯浏览态没有演出 → 不画。只读。 */
  private drawTimeGhosts(ctx: CanvasRenderingContext2D): void {
    const active = this.plugin.settings.activeScene;
    if (this.stillExport || !active || this.year == null) return;
    const ghostKeys = this.plugin.showClipGhostsOf(active);
    if (!ghostKeys.size) return;
    const y = this.year;
    const hidden = new Set(this.hiddenLayerNames());
    const rowHidden = this.plugin.settings.rowHidden ?? {};
    const places = this.plugin.index
      .visible(hidden)
      .filter((p) => ghostKeys.has("p:" + p.id) && !this.layerOf(p)?.hidden && !rowHidden[p.id]);
    const gone = ghostPlaces(places, (p, year) => this.aliveAt(p, year), y);
    const goneRoutes = ghostRoutes(
      this.plugin.index.routes.filter(
        (r) =>
          ghostKeys.has("r:" + r.path) &&
          !this.hiddenRoutes.has(r.path) &&
          !rowHidden[r.path] &&
          !this.dockLayerOfRoute(r)?.hidden
      ),
      y
    );
    if (!gone.length && !goneRoutes.length) return;

    const color = "#b04a35";
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    // 点：虚线环 + 极淡底，大小随权重轻微变化
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3.5, 3]);
    for (const p of gone) {
      const s = this.project(p);
      if (s.visible === false) continue;
      if (s.x < -16 || s.y < -16 || s.x > this.w + 16 || s.y > this.h + 16) continue;
      const r = 5 + Math.min(3, Math.max(0, p.weight)) * 1.1;
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.globalAlpha = 0.09;
      ctx.fill();
      ctx.globalAlpha = 0.78;
      ctx.stroke();
    }
    // 路线：沿站点的虚线折线
    ctx.globalAlpha = 0.62;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 5]);
    for (const r of goneRoutes) {
      const pts = r.stops
        .map((s) => this.project({ gLat: s.gLat, gLng: s.gLng }))
        .filter((s) => s.visible !== false);
      if (pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 单条路线的完整绘制（衬底/进度/箭头/流动）。独立成函数供栈序交错调用——
   *  批②起点线按 z 穿插，路线不再「整层垫底」。 */
  private drawOneRoute(ctx: CanvasRenderingContext2D, r: FangyuRoute) {
    renderRoute(ctx, this.routesCtx(), r);
  }

  /** 轨序 → z 值：上轨（数组靠前）z 更大，画得晚、压在上面。
   *  只覆盖真正进了轨道的素材；没进轨的仍按原图层/栈序。 */
  private laneZMap(): Map<string, number> {
    const map = new Map<string, number>();
    const n = this.storyLanes.length;
    this.storyLanes.forEach((lane, i) => {
      const z = 2e9 + (n - i) * 1000;
      for (const key of lane) map.set(key, z);
    });
    return map;
  }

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
    return list
      .filter((r) => (r.world || "") === (this.plugin.index.activeWorld || ""))
      .sort((a, b) => {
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

  /** 外部（命令 / 包导入 / 笔记恢复）改完骨架后，刷新属性 / 绘制并重画一帧。 */
  refreshRoutePanels() {
    this.dock?.refreshToolBody("routes");
    this.dock?.refreshToolBody("props");
    this.dock?.refreshToolBody("draw");
    this.invalidate();
  }

  invalidate() {
    this.textOverlay?.sync();   // 地图动了，画布上的编辑框也得跟着动
    this.globeRollControls?.sync();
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

  /** 等容器量到非零尺寸再首次 resize；onLayoutReady 不是每次都会发，最多等 5s */
  private waitForLayout(tries = 0): void {
    if (this.layoutReady || !this.containerEl.isConnected) return;
    const { w, h } = this.measureSize();
    if (w <= 0 || h <= 0) {
      if (tries < 100) window.setTimeout(() => this.waitForLayout(tries + 1), 50);
      return;
    }
    this.layoutReady = true;
    this.resize();
    this.refresh();
    if (this.introWorld) this.fitWorldView();
  }

  /** 量容器尺寸：夹到窗口内，布局未稳时的假高度不参与分配 */
  private measureSize(): { w: number; h: number } {
    const maxW = Math.max(1, window.innerWidth);
    const maxH = Math.max(1, window.innerHeight);
    return {
      w: Math.min(this.mapWrap?.clientWidth ?? 0, maxW),
      h: Math.min(this.mapWrap?.clientHeight ?? 0, maxH),
    };
  }

  /** 容器尺寸变了就重排——不依赖任何事件 */
  private ensureSize() {
    fyDiag.ensureSize++;
    if (!this.layoutReady) return;
    const { w, h } = this.measureSize();
    if (w > 0 && h > 0 && (w !== this.w || h !== this.h)) this.resize();
  }

  /** Obsidian 调整视图尺寸时会调这个钩子；RO 在某些布局变化下不报，它是真正的兜底 */
  onResize() {
    fyDiag.onResize++;
    trace("onResize");
    this.resize();
    // 贴边态由 resize 里的 snapTimeGroupsToEdges 接管；只有锁定过才需要额外夹取
    if (!this.timeGroupsAuto) this.clampTimeGroups();
    this.dock!.syncDockedFlywinsToRail();
  }

  /** resize 后把两组夹回容器两端范围内，且互不重叠。`save=false` 用于贴边重排后的兜底夹取：
   *  贴边是按画框现算的，不该把它当成「用户锁定的位置」写进设置。 */
  private clampTimeGroups(save = true) {
    const left = this.timeLeft, right = this.timeRight;
    if (!left || !right) return;
    const bounds = this.timeGroupBounds();
    if (!bounds) return;
    const GAP = TIME_GROUP_GAP;
    let changed = false;
    const apply = (g: HTMLElement, lo: number, hi: number) => {
      const cur = g.getBoundingClientRect();
      const want = Math.max(lo, Math.min(cur.left, hi));
      // 亚像素抖动不算位移，避免每次 resize 都写一次设置
      if (Math.abs(want - cur.left) < 0.5) return;
      const tx = (Number(g.dataset.dragX ?? "0")) + (want - cur.left);
      g.dataset.dragX = String(tx);
      g.style.transform = `translateX(${tx}px)`;
      changed = true;
    };
    const lw = left.getBoundingClientRect().width;
    const rw = right.getBoundingClientRect().width;
    apply(left, bounds.lo, Math.max(bounds.lo, bounds.hi - rw - GAP - lw));
    apply(right, Math.max(bounds.lo, left.getBoundingClientRect().right + GAP), Math.max(bounds.lo, bounds.hi - rw));
    // 夹取改了位置也要记住：否则窗口先窄后宽，用户原本拖到右边的那一组会停在夹取后的位置
    if (changed && save) this.saveTimeGroupX();
  }

  /** 没锁过位置时按画框实际宽度贴边：左组左缘 = 画框左缘 + 6px，右组右缘 = 画框右缘 − 6px。
   *  不再用写死的 `-14 / -1`——那组数是照当时字号和按钮宽度算的，字体或按钮一变就偏。
   *  每次 resize 都重算，窗口变宽变窄都保持贴边。 */
  private snapTimeGroupsToEdges() {
    const left = this.timeLeft, right = this.timeRight;
    if (!left || !right) return;
    const bounds = this.timeGroupBounds();
    if (!bounds) return;
    const INSET = TIME_GROUP_EDGE_INSET;
    const lw = left.getBoundingClientRect().width;
    const rw = right.getBoundingClientRect().width;
    if (lw <= 0 || rw <= 0) return; // 还没排完，等下一次 resize
    const lcur = left.getBoundingClientRect();
    const ltx = (Number(left.dataset.dragX ?? "0")) + (bounds.lo + INSET - lcur.left);
    left.dataset.dragX = String(ltx);
    left.style.transform = `translateX(${ltx}px)`;
    const rcur = right.getBoundingClientRect();
    const rtx = (Number(right.dataset.dragX ?? "0")) + (bounds.hi - INSET - rw - rcur.left);
    right.dataset.dragX = String(rtx);
    right.style.transform = `translateX(${rtx}px)`;
    // 窄窗口下两组可能撞上：夹一次，但不写盘
    this.clampTimeGroups(false);
  }

  /** 恢复贴边（命令入口）：清掉锁定态并按当前画框重排一次。设置由调用方负责保存。 */
  resetTimeGroupPosition() {
    this.timeGroupsAuto = true;
    if (this.timeGroupSaveTimer) window.clearTimeout(this.timeGroupSaveTimer);
    this.timeGroupSaveTimer = 0;
    const left = this.timeLeft, right = this.timeRight;
    for (const g of [left, right]) {
      if (!g) continue;
      g.dataset.dragX = "0";
      g.style.transform = "translateX(0px)";
    }
    this.snapTimeGroupsToEdges();
  }

  /** 把左右组的 translateX 记进设置（防抖 260ms）。
   *  位置只在 transform 里，不记就重启回默认——这是「每次重开都要重拖」的根因。 */
  private saveTimeGroupX() {
    if (this.timeGroupSaveTimer) window.clearTimeout(this.timeGroupSaveTimer);
    this.timeGroupSaveTimer = window.setTimeout(() => {
      this.timeGroupSaveTimer = 0;
      const left = this.timeLeft, right = this.timeRight;
      if (!left || !right) return;
      const lx = Number(left.dataset.dragX ?? "0");
      const rx = Number(right.dataset.dragX ?? "0");
      if (!Number.isFinite(lx) || !Number.isFinite(rx)) return;
      const round = (v: number) => Math.round(v * 10) / 10;
      const cur = this.plugin.settings.timeGroupX;
      if (cur && Math.abs(cur.left - lx) < 0.5 && Math.abs(cur.right - rx) < 0.5) return;
      this.plugin.settings.timeGroupX = { left: round(lx), right: round(rx) };
      void this.plugin.saveSettings();
    }, 260);
  }

  private resize() {
    fyDiag.resize++;
    if (!this.layoutReady) return;
    const { w, h } = this.measureSize();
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
    // 窗口变矮时把演出台夹回地图内；高度偏好仍留在 settings 里，窗口变大后会恢复
    this.tracks?.resize();
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2.5);
    // 尺寸与 dpr 都没变就别重设 canvas：canvas.width 赋值会清空画布，
    // 无谓地多一次全量重绘（onResize 在收起侧栏等布局事件里会打空枪）
    if (nextDpr === this.dpr && this.canvas.width === Math.round(w * nextDpr) && this.canvas.height === Math.round(h * nextDpr)) {
      return;
    }
    this.dpr = nextDpr;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.fx?.resize(this.w, this.h, this.dpr);
    // 显示尺寸必须和 draw() 用的 w/h 严格一致：
    // 交给 CSS 100% 会让画布被拉伸（窗口比例一变，地图就被压扁）
    this.canvas.style.width = this.w + "px";
    this.canvas.style.height = this.h + "px";
    this.invalidate();
    // 浮动单元（拖出栏外的槽位）别被窗口变化甩出画布：位置以 settings 为准，纠回界内。
    // （早年这里选择器写的是 .fy-floatbar——改名 .fy-floaticon 后成了死代码，
    //  浮窗实际根本不回收，与 07 文档「resize 会把越界浮窗收回来」不符，本次一并修）
    // 拖拽进行中整段跳过：夹取会改 settings、还会 renderDock 把手里那个图标节点换掉，
    // 于是图标停在原地、只有面板跟着光标走 —— 就是「拖动接触工具栏后分离」（2026-10-27 用户反馈）。
    // 拖拽本身已经把 fx/fy 夹在画布内，松手后再统一归一。
    if (!this.dock!.toolDrag) {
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
        this.dock!.saveToolDock();
        this.dock!.renderDock();
      }
    }
    // 控件组：没锁过就跟着画框贴边（宽度一变就重算），锁过就只做越界夹取
    if (this.timeGroupsAuto) this.snapTimeGroupsToEdges();
    else this.clampTimeGroups();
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

  /** 纸面网格：细格 22 + 粗格 110。画在球之前，所以球自己会把它盖住——
   *  球缩小时四周露出的就是这张格子纸，而不是一片空白。 */
  private drawPaperGrid(ctx: CanvasRenderingContext2D) {
    const w = this.w;
    const h = this.h;
    const F = 22;
    const C = 110;
    ctx.save();
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = GRID_FINE;
    ctx.beginPath();
    for (let x = 0; x <= w; x += F) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
    }
    for (let y = 0; y <= h; y += F) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(w, Math.round(y) + 0.5);
    }
    ctx.stroke();

    ctx.lineWidth = 0.6;
    ctx.strokeStyle = GRID_COARSE;
    ctx.beginPath();
    for (let x = 0; x <= w; x += C) {
      ctx.moveTo(Math.round(x) + 0.5, 0);
      ctx.lineTo(Math.round(x) + 0.5, h);
    }
    for (let y = 0; y <= h; y += C) {
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(w, Math.round(y) + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawCore() {
    const ctx = this.ctx;
    if (!ctx || this.w === 0) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.debugBaseLayers.paper) {
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, this.w, this.h);
      // 纸上的网格（球后面那一层）：一次 stroke 画完所有线，别逐条 beginPath
      this.drawPaperGrid(ctx);
    } else {
      ctx.clearRect(0, 0, this.w, this.h);
    }
    // 注记计数与占位表每帧清零（在 globe/flat 里画注记时再填）
    this.lastLabelInfo = { provinces: 0, cities: 0, counties: 0, foreign: 0 };
    this.labelPlaced = [];
    this.frameForeignAdmin2Countries = this.visibleForeignAdmin2Countries();
    if (!this.anim) {
      for (const c of this.frameForeignAdmin2Countries) this.ensureWorldAdmin2(c.name);
    }
    // 标点名字**先占位**：用户数据要赢过装饰注记，所以顺序是 名字 → 国名 → 省名
    this.planPlaceLabels();

    // 世界底图精度随缩放换档（z≥4.8 用 10m，低缩放回 110m）。同步态零开销，
    // 异步切换落地后自己 invalidate 补帧
    void this.syncWorldPrecision();
    this.prefetchBoundaryData();
    // 小国兜底注记（G1）：110m 没收录的小国至少有点和名字，首次读一次小文件
    if (this.plugin.settings.outlineLabels) void this.ensureSmallCountries();

    if (this.globeActive) {
      // 球模式：整帧地理内容裁进球盘。陆地/经纬网/路线/标记不管因为什么原因
      // （贝塞尔鼓包、陈旧画布、模式切换帧）都漏不出去；球外只留纸面底色，
      // 比例尺与出处角标裁完再画。球体盘和球缘不裁——压在裁切边上会细一半
      const R = globeRadius(this.zoom);
      // 球缘外的大气层（G2）：两圈极淡的灰青，在纸面上把球「托」起来。
      // 画在落影之前、球盘之外，不参与球面裁切，也不压暗陆地。
      {
        const cx = this.w / 2;
        const cy = this.h / 2;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, R + 3.5 * this.unit, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(128,148,152,0.08)";
        ctx.lineWidth = 5 * this.unit;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, R + 9 * this.unit, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(128,148,152,0.04)";
        ctx.lineWidth = 6 * this.unit;
        ctx.stroke();
        ctx.restore();
      }
      // 球盘底色 + 落影（R1.2）：影子画在 clip 之前、落在外缘纸面上，把球从
      // 纸面「抬起来」。不能带进 clip 里那层——否则陆地也带影子
      if (this.debugBaseLayers.sea) {
        ctx.save();
        ctx.shadowColor = "rgba(70,62,50,0.15)";
        ctx.shadowBlur = 16 * this.unit;
        ctx.shadowOffsetY = 5 * this.unit;
        ctx.beginPath();
        ctx.arc(this.w / 2, this.h / 2, R, 0, Math.PI * 2);
        ctx.fillStyle = oceanFillStyle(ctx, SEA);
        ctx.fill();
        ctx.restore();
      }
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
      // 工作台骨架独立一层：drawStack 在聚合态会提前 return，挂它尾部会整层漏画。
      this.drawRouteSkeletons(ctx);
      // 名字跟着标点一起裁进球盘：贴着球缘的点，名字不该伸到纸面上去
      this.drawPlaceLabels(ctx);
      this.drawPendingSpot(ctx);
      ctx.restore();
      this.drawEngagements(ctx);
      this.drawMood(ctx);
      this.drawRouteEditOverlay(ctx);
      this.drawStoryTexts(ctx);

      this.drawHud(ctx);
      return;
    }

    if (this.currentWorld) this.drawWorldImage(ctx);
    else if (this.basemap === "online") this.drawTiles(ctx);
    else this.drawOutline(ctx);

    this.drawStack(ctx);
    this.drawRouteSkeletons(ctx);
    this.drawPlaceLabels(ctx);
    this.drawPendingSpot(ctx);
    this.drawEngagements(ctx);
    this.drawMood(ctx);
    this.drawRouteEditOverlay(ctx);
    this.drawStoryTexts(ctx);
    this.drawHud(ctx);
  }

  /** 在线瓦片：实现搬到 render/tiles.ts */
  private drawTiles(ctx: CanvasRenderingContext2D) {
    renderTiles(ctx, {
      w: this.w,
      h: this.h,
      dpr: this.dpr,
      zoom: this.zoom,
      center: this.center,
      anim: this.anim,
      tiles: this.tiles,
      showError: !this.anim && this.tileErrorVisible(),
      reportTile: (z, drawn, missing) => {
        this.lastTileInfo = { z, drawn, missing };
        if (drawn > 0 || missing === 0 || this.anim) {
          this.tileEmptySince = 0;
          if (this.tileErrorTimer) {
            window.clearTimeout(this.tileErrorTimer);
            this.tileErrorTimer = 0;
          }
          return;
        }
        if (!this.tileEmptySince) {
          this.tileEmptySince = performance.now();
          // 没瓦片时没有 onLoad 来触发重绘：自己补一帧，让错误提示延迟出现
          this.tileErrorTimer = window.setTimeout(() => {
            this.tileErrorTimer = 0;
            this.invalidate();
          }, 900);
        }
      },
    });
  }

  /** 空瓦片持续超过 800ms 才算「真失败」；快速缩放时先给瓦片加载留缓冲 */
  private tileErrorVisible(): boolean {
    return this.tileEmptySince > 0 && performance.now() - this.tileEmptySince >= 800;
  }

  /** 切底图/关视图时清掉瓦片空屏计时，别让上一次的错误状态带到下一次 */
  private clearTileErrorState(): void {
    this.tileEmptySince = 0;
    if (this.tileErrorTimer) {
      window.clearTimeout(this.tileErrorTimer);
      this.tileErrorTimer = 0;
    }
  }

  /** 图片世界：实现搬到 render/tiles.ts */
  private drawWorldImage(ctx: CanvasRenderingContext2D) {
    renderWorldImage(ctx, {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      center: this.center,
      worldImage: this.worldImage,
      reportTile: (z, drawn, missing) => {
        this.lastTileInfo = { z, drawn, missing };
      },
    });
  }

  /** 简图：实现搬到 render/flatRender.ts，这里只装当前帧上下文。 */
  private drawOutline(ctx: CanvasRenderingContext2D) {
    this.syncTerrainTiles();
    const historyGhost = this.historyGhostView();
    renderFlat(ctx, {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      unit: this.unit,
      center: this.center,
      outline: this.outline,
      currentWorld: this.currentWorld,
      world: this.world,
      worldLoading: this.worldLoading,
      worldAdmin1: this.worldAdmin1,
      worldAdmin1Loading: this.worldAdmin1Loading,
      worldAdmin2: this.worldAdmin2,
      foreignAdmin2Countries: this.frameForeignAdmin2Countries,
      foreignAdmin2BudgetOk: this.foreignAdmin2BudgetOk(),
      admin2: this.admin2,
      admin2Loading: this.admin2Loading,
      admin3: this.admin3,
      admin3Loading: this.admin3Loading,
      levels: boundaryLevelsAt(this.zoom, this.plugin.settings.outlineEnabled),
      focus: this.plugin.effectiveFocus,
      landOn: this.debugBaseLayers.land,
      seaOn: this.debugBaseLayers.sea,
      rotating: this.rotating,
      graticuleOn: this.plugin.settings.outlineGraticule,
      scaleBarOn: this.plugin.settings.outlineScaleBar,
      labelsOn: this.plugin.settings.outlineLabels,
      insetOn: this.plugin.settings.outlineInset !== false,
      terrain: this.debugBaseLayers.terrain ? (this.terrainSet() ?? []).filter((l): l is TerrainLayer => "version" in l.meta) : null,
      water: null,
      history: this.historyKeyframe(),
      historyYear: this.historyPackNow() ? this.historyYearOf(this.historyPackNow()!) : null,
      historyMask: this.historyMaskStrokes(),
      historyGhost: historyGhost?.features ?? null,
      historyGhostAlpha: historyGhost?.alpha ?? 1,
      historyLegend: this.historyPackNow()?.legend,
      ensureOutline: () => void this.ensureOutline(),
      ensureWorld: () => void this.ensureWorld(),
      ensureWorldAdmin1: () => void this.ensureWorldAdmin1(),
      ensureWorldAdmin2: (country) => this.ensureWorldAdmin2(country),
      ensureAdmin2: () => void this.ensureAdmin2(),
      ensureAdmin3: () => void this.ensureAdmin3(),
      landTier: (wd) => this.landTier(wd),
      lodCountries: (mode, centerLng, halfLng, pxPerDeg, onScreen) =>
        this.lodCountries(mode, centerLng, halfLng, pxPerDeg, onScreen),
      centerOnScreen: (lng, lat) => this.centerOnScreen(lng, lat),
      foreignArea: (country, areaName) => this.foreignArea(country, areaName),
      drawGraticule: (c) => this.drawGraticule(c),
      drawScaleBar: (c, alignRight) => this.drawScaleBar(c, alignRight),
      drawCountryLabels: (c, only) => this.drawCountryLabels(c, only),
      drawRegionLabels: (c) => this.drawRegionLabels(c),
      drawProvinceLabels: (c) => this.drawProvinceLabels(c),
      drawChinaAdmin2Labels: (c) => this.drawChinaAdmin2Labels(c),
      drawChinaAdmin3Labels: (c) => this.drawChinaAdmin3Labels(c),
      drawForeignLabels: (c, areas) => this.drawForeignLabels(c, areas),
      drawWorldForeignLabels: (c) => this.drawWorldForeignLabels(c),
      drawWorldForeignAdmin2Labels: (c) => this.drawWorldForeignAdmin2Labels(c),
      reportTile: (z, drawn, missing) => {
        this.lastTileInfo = { z, drawn, missing };
      },
    });
  }

  async awaitTerrainReady(timeoutMs = 12000): Promise<boolean> {
    if (this.basemap !== "outline" || this.currentWorld || !this.plugin.settings.terrainRelief || !this.debugBaseLayers.terrain) return true;
    if (!this.terrainLayers && !(await this.ensureTerrain())) return false;
    if (this.globeActive) await Promise.all([this.ensureTerrainCube(), this.ensureTerrainTiles()]);
    else await this.ensureTerrainTiles();
    const start = performance.now();
    let lastKey = "";
    let stable = 0;
    while (performance.now() - start < timeoutMs) {
      this.syncTerrainTiles();
      this.draw();
      const tiles = this.terrainTiles?.debug() as { loading?: number } | undefined;
      const cube = this.terrainCube?.debug() as { loading?: number; baseReady?: boolean } | undefined;
      const loading = (tiles?.loading ?? 0) + (cube?.loading ?? 0);
      const cubeReady = !this.globeActive || !!cube?.baseReady;
      const active = (this.debugTerrain() as { active?: Array<{ face?: string | null; size?: number | null; file?: string | null }> }).active ?? [];
      const key = JSON.stringify(active.map((l) => [l.face, l.size, l.file]));
      if (loading === 0 && cubeReady) {
        stable = key === lastKey ? stable + 1 : 0;
        lastKey = key;
        if (stable >= 1) return true;
      } else {
        stable = 0;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    }
    return false;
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
    let t = tierForZoomBiased(this.zoom, this.plugin.settings.markerTierBias ?? 0);
    while (t > 0) {
      if (places.some((p) => this.seg(p, t))) return t;
      t--;
    }
    return 0;
  }

  /** 绘制、命中、框选和名字计划共用的实际聚合档。 */
  private actualMarkerTier(places: Place[]): number {
    const solo = this.soloItemId && !this.stillExport ? this.soloItemId : null;
    if (solo) return 0;
    return markerTierFor(this.effectiveTier(places), !!this.player?.playing, this.year);
  }

  /** 球模式渲染：整颗地球（正交投影）。实现搬到 render/globeRender.ts，
   *  这里只负责把当前帧状态装成只读上下文。 */
  private drawGlobe(ctx: CanvasRenderingContext2D) {
    this.syncTerrainTiles();
    const historyGhost = this.historyGhostView();
    renderGlobe(ctx, {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      unit: this.unit,
      cam: this.globeCam(),
      outline: this.outline,
      world: this.world,
      worldLoading: this.worldLoading,
      worldAdmin1: this.worldAdmin1,
      worldAdmin1Loading: this.worldAdmin1Loading,
      worldAdmin2: this.worldAdmin2,
      foreignAdmin2Countries: this.frameForeignAdmin2Countries,
      foreignAdmin2BudgetOk: this.foreignAdmin2BudgetOk(),
      admin2: this.admin2,
      admin2Loading: this.admin2Loading,
      admin3: this.admin3,
      admin3Loading: this.admin3Loading,
      levels: boundaryLevelsAt(this.zoom, this.plugin.settings.outlineEnabled),
      focus: this.plugin.effectiveFocus,
      landOn: this.debugBaseLayers.land,
      terrain: this.debugBaseLayers.terrain ? this.terrainSet() : null,
      water: null,
      history: this.historyKeyframe(),
      historyYear: this.historyPackNow() ? this.historyYearOf(this.historyPackNow()!) : null,
      historyMask: this.historyMaskStrokes(),
      historyGhost: historyGhost?.features ?? null,
      historyGhostAlpha: historyGhost?.alpha ?? 1,
      historyLegend: this.historyPackNow()?.legend,
      refineTerrain: () => this.invalidate(),
      labelsOn: this.plugin.settings.outlineLabels,
      rotating: this.rotating,
      animating: !!this.anim,
      gridFade: this.gridFade,
      gridBreath: this.gridBreath(),
      ensureOutline: () => void this.ensureOutline(),
      ensureWorld: () => void this.ensureWorld(),
      ensureWorldAdmin1: () => void this.ensureWorldAdmin1(),
      ensureWorldAdmin2: (country) => this.ensureWorldAdmin2(country),
      ensureAdmin2: () => void this.ensureAdmin2(),
      ensureAdmin3: () => void this.ensureAdmin3(),
      landTier: (wd) => this.landTier(wd),
      lodCountryNames: (mode, centerLng, halfLng, pxPerDeg, onScreen) =>
        this.lodCountryNames(mode, centerLng, halfLng, pxPerDeg, onScreen),
      centerOnScreen: (lng, lat) => this.centerOnScreen(lng, lat),
      foreignArea: (country, areaName) => this.foreignArea(country, areaName),
      drawCountryLabels: (c, only) => this.drawCountryLabels(c, only),
      drawRegionLabels: (c) => this.drawRegionLabels(c),
      drawProvinceLabels: (c) => this.drawProvinceLabels(c),
      drawChinaAdmin2Labels: (c) => this.drawChinaAdmin2Labels(c),
      drawChinaAdmin3Labels: (c) => this.drawChinaAdmin3Labels(c),
      drawForeignLabels: (c, areas) => this.drawForeignLabels(c, areas),
      drawWorldForeignLabels: (c) => this.drawWorldForeignLabels(c),
      drawWorldForeignAdmin2Labels: (c) => this.drawWorldForeignAdmin2Labels(c),
      reportTile: (z, drawn, missing) => {
        this.lastTileInfo = { z, drawn, missing };
      },
    });
  }

  /** 外国二级区：全球视图按可见国家懒加载，最多 3 个在飞、LRU 6 国。 */
  private ensureWorldAdmin2(country: string) {
    if (this.worldAdmin2.has(country) || this.worldAdmin2Loading.has(country) || this.worldAdmin2Failed.has(country)) return;
    if (this.worldAdmin2Loading.size >= 2) return;
    this.worldAdmin2Loading.add(country);
    void loadWorldAdmin2(this.app, country).then((w) => {
      this.worldAdmin2Loading.delete(country);
      if (!w) {
        this.worldAdmin2Failed.add(country);
        return;
      }
      this.worldAdmin2.delete(country);
      this.worldAdmin2.set(country, w);
      while (this.worldAdmin2.size > 6) {
        const oldest = this.worldAdmin2.keys().next().value as string | undefined;
        if (!oldest) break;
        this.worldAdmin2.delete(oldest);
      }
      this.invalidate();
    }).catch(() => {
      this.worldAdmin2Loading.delete(country);
      this.worldAdmin2Failed.add(country);
    });
  }

  private foreignAdmin2BudgetOk(): boolean {
    if (this.rotating) return true;
    if (this.lastDrawMs > 24) this.foreignAdmin2FallbackUntil = performance.now() + 1200;
    return performance.now() >= this.foreignAdmin2FallbackUntil;
  }

  private visibleForeignAdmin2Countries(): WorldAdmin1Country[] {
    if (!this.plugin.settings.outlineEnabled || this.zoom < 7.3 || !this.worldAdmin1 || !this.foreignAdmin2BudgetOk()) return [];
    const pxPerDeg = this.screenPxPerDeg();
    const mode = this.globeActive ? "globe" : "flat";
    const halfLng = this.globeActive ? 90 : this.w / 2 / pxPerDeg;
    return visibleAdmin1Countries(this.worldAdmin1, mode, {
      centerLng: this.globeActive ? this.globeCam().lng : this.center.lng,
      halfLng,
      zoom: this.zoom,
      pxPerDeg,
    }, FOREIGN_ADMIN2_MIN_COUNTRY_PX).slice(0, FOREIGN_ADMIN2_MAX_COUNTRIES);
  }

  /** 注记 / 经纬网 / 比例尺：实现搬到 render/labels.ts，这里只装当前帧上下文。 */
  private labelCtx(): LabelRenderCtx {
    const globe = this.globeActive;
    return {
      w: this.w,
      h: this.h,
      zoom: this.zoom,
      centerLat: this.center.lat,
      viewLng: globe ? this.globeCam().lng : this.center.lng,
      globeActive: globe,
      outline: this.outline,
      world: this.world,
      worldAdmin1: this.worldAdmin1,
      worldAdmin2: this.worldAdmin2,
      foreignAdmin2Countries: this.frameForeignAdmin2Countries,
      foreignAdmin2BudgetOk: this.foreignAdmin2BudgetOk(),
      smallCountries: this.smallCountries,
      admin2Units: this.admin2?.units ?? null,
      admin3Units: this.admin3Units,
      dim: this.player?.playing ? 0.3 : 1,
      labelMix: 0,
      placed: this.labelPlaced,
      markers: this.visiblePlaces(),
      labelInfo: this.lastLabelInfo,
      project: (lng, lat) => this.project({ gLng: lng, gLat: lat }),
      centerOnScreen: (lng, lat) => this.centerOnScreen(lng, lat),
    };
  }

  /** 标点名字的当帧上下文。占位表就是注记那张，所以名字会挤掉省位、
   *  省名不会压住名字（顺序见 drawCore：先规划名字，再画底图注记）。 */
  private placeLabelCtx(placed: Array<[number, number, number, number]>): PlaceLabelCtx {
    const places = this.visiblePlaces().filter(
      (p) => !this.stillExport || this.year == null || this.aliveAt(p, this.year)
    );
    return {
      w: this.w,
      h: this.h,
      globeActive: this.globeActive,
      playing: !!this.player?.playing,
      degraded: !!this.player?.degraded,
      tier: this.actualMarkerTier(places),
      selectedId: this.stillExport ? null : this.selected?.id ?? null,
      hoverId: this.stillExport ? null : this.feedback.hoverId,
      visiblePlaces: () => places,
      opacityOf: (p) => this.opacityAt(p, this.year) * this.alphaOfPlace(p),
      // A4：名字 / 出处 / 存在统一走「标点时间线」这一处查询；
      // 没写 / 没命中 / 年份未定一律钉死默认名。
      labelOf: (p) => nameInTimeline(p, this.year, p.label || p.title),
      // 笔记 `样式:字号` > 图层「点名字号」 > 权重公式（返回 undefined 即走公式）
      labelSizeOf: (p) => p.style?.labelSize ?? this.layerOf(p)?.style.pointLabelSize,
      markerFootprintOf: (p) => this.markerFootprint(p),
      // 散开的成员画在摊开位而不是地理位，注记必须跟着画在摊开位
      project: (pt) => {
        if (this.stillExport) return this.project(pt);
        const id = (pt as Place).id;
        if (id && this.draggingPlace?.id === id && this.dragCoord) {
          return this.project({ gLng: this.dragCoord.lng, gLat: this.dragCoord.lat });
        }
        const sp = id ? this.spiderItems.find((it) => it.place.id === id) : null;
        const s = sp ? { x: sp.x, y: sp.y, visible: true } : this.project(pt);
        const pose = this.actFxPoseFor(pt as Place);
        return pose ? { x: s.x + pose.dx, y: s.y + pose.lift, visible: s.visible } : s;
      },
      placed,
      spiderIds: this.stillExport ? null : this.spiderIds(),
    };
  }

  /** 本帧真被散开的成员 id 集合（渲染侧写的 spiderItems 才是真相） */
  private spiderIds(): Set<string> | null {
    if (!this.spiderKey || !this.spiderItems.length) return null;
    const out = new Set<string>();
    for (const it of this.spiderItems) out.add(it.place.id);
    return out;
  }

  /** 点气泡 = 摊开这一组；再点中心或点别处 = 收回去。 */
  toggleSpiderAt(mx: number, my: number): boolean {
    const b = this.bubbleAt(mx, my);
    if (!b) return false;
    this.spiderKey = this.spiderKey === b.key ? null : b.key;
    // 注记计划在**每帧开头**跑，读的是上一帧写回的摊开位置：所以摊开这一下
    // 要补一帧，否则名字要等到下一次重绘才出现（真机验出来过一次）。
    this.invalidate();
    requestAnimationFrame(() => this.invalidate());
    return true;
  }

  /** 点空白处收回。只在真摊开过时重绘一帧，别每次点空白都脏一次画布。 */
  collapseSpider(): void {
    if (!this.spiderKey) return;
    this.spiderKey = null;
    this.spiderItems.length = 0; // 收回之后别拿旧位置去命中
    this.invalidate();
  }

  /** 命中气泡（圆心与半径都来自上一帧的渲染结果，不自己算第二遍） */
  bubbleAt(mx: number, my: number): { key: string; places: Place[] } | null {
    let best: { key: string; places: Place[] } | null = null;
    let bestD = Infinity;
    for (const b of this.bubbles) {
      const d = Math.hypot(b.x - mx, b.y - my);
      if (d <= b.r + 4 && d < bestD) {
        bestD = d;
        best = { key: b.key, places: b.places };
      }
    }
    return best;
  }

  private markerFeedbackGrow(place: Place): number {
    const level = this.currentFeedbackLevel();
    if (level === "off") return 0;
    const fb = this.feedback.of(place.id);
    const spec = FEEDBACK[level];
    return fb.hover * spec.grow + fb.press * spec.press;
  }

  private markerOuterRadius(place: Place): number {
    const layer = this.layerOf(place);
    const selected = !this.stillExport && this.selected?.id === place.id;
    const dragging = !this.stillExport && this.draggingPlace?.id === place.id && !!this.dragCoord;
    const icon = markerIconName(place, layer, this.plugin.settings.markerIcons);
    return markerGeometry(
      place.weight ?? 1,
      place.style?.size ?? layer?.style.size,
      this.globeActive ? MARKER.globeScale : 1,
      selected || dragging ? MARKER.stateGrow : 0,
      this.markerFeedbackGrow(place),
      !!icon
    ).outerR;
  }

  private markerInteractive(place: Place): boolean {
    return this.opacityAt(place, this.year) * this.alphaOfPlace(place) > MARKER.skipAlpha;
  }

  private markerHitRadius(place: Place): number {
    return Math.max(12, this.markerOuterRadius(place) + 4);
  }

  private markerFootprint(place: Place): number {
    let ring = 0;
    if (!this.stillExport && (this.selected?.id === place.id || (this.draggingPlace?.id === place.id && this.dragCoord))) {
      ring = MARKER.stateRingGap;
    } else if (!this.stillExport) {
      const level = this.currentFeedbackLevel();
      if (level !== "off") {
        const fb = this.feedback.of(place.id);
        if (fb.hover > 0 || fb.press > 0) ring = MARKER.stateRingGap * HOVER_RING_RATIO;
      }
    }
    return this.markerOuterRadius(place) + ring;
  }

  /** 散开态里点成员：命中半径比散点态小（它们本来就摊得很开） */
  spiderPlaceAt(mx: number, my: number): Place | null {
    let best: Place | null = null;
    let bestD = Infinity;
    for (const it of this.spiderItems) {
      if (this.layerOf(it.place)?.locked || !this.markerInteractive(it.place)) continue;
      const d = Math.hypot(it.x - mx, it.y - my);
      const lim = this.markerOuterRadius(it.place) + SPIDER.hitPad;
      if (d <= lim && d < bestD) {
        bestD = d;
        best = it.place;
      }
    }
    return best;
  }

  /** 量字宽用主画布同一个 ctx——字体族必须和落笔时一致，否则占位框与真字对不上。
   *  ctx 不在（还没建画布）时按字数粗估，宁可留宽也别压字。 */
  private readonly fontMeasure = {
    width: (text: string, size: number): number => {
      const ctx = this.ctx;
      if (!ctx) return text.length * size * 0.72;
      ctx.save();
      ctx.font = `500 ${size}px system-ui, sans-serif`;
      const px = ctx.measureText(text).width;
      ctx.restore();
      return px;
    },
  };

  private planPlaceLabels(): void {
    if (!this.plugin.settings.placeLabels) {
      this.placeLabelPlan = [];
      return;
    }
    this.placeLabelPlan = planPlaceLabels(this.placeLabelCtx(this.labelPlaced), this.fontMeasure);
  }

  private drawPlaceLabels(ctx: CanvasRenderingContext2D): void {
    paintPlaceLabels(ctx, this.placeLabelPlan);
  }

  private drawGraticule(ctx: CanvasRenderingContext2D) {
    renderGraticule(ctx, this.labelCtx());
  }
  private drawRegionLabels(ctx: CanvasRenderingContext2D) {
    renderRegionLabels(ctx, this.labelCtx());
  }
  private drawProvinceLabels(ctx: CanvasRenderingContext2D) {
    renderProvinceLabels(ctx, this.labelCtx());
  }
  private drawChinaAdmin2Labels(ctx: CanvasRenderingContext2D) {
    // z≥9 不画市界，但市名还要淡出；这里也负责触发离线包加载
    if (!this.admin2 && !this.admin2Loading) void this.ensureAdmin2();
    renderChinaAdmin2Labels(ctx, this.labelCtx());
  }
  private drawChinaAdmin3Labels(ctx: CanvasRenderingContext2D) {
    if (!this.admin3 && !this.admin3Loading) void this.ensureAdmin3();
    renderChinaAdmin3Labels(ctx, this.labelCtx());
  }
  private drawCountryLabels(ctx: CanvasRenderingContext2D, only?: string) {
    renderCountryLabels(ctx, this.labelCtx(), only);
  }
  private drawForeignLabels(ctx: CanvasRenderingContext2D, areas: WorldAdmin1Area[]) {
    renderForeignLabels(ctx, this.labelCtx(), areas);
  }
  private drawWorldForeignLabels(ctx: CanvasRenderingContext2D) {
    renderWorldForeignLabels(ctx, this.labelCtx());
  }
  private drawWorldForeignAdmin2Labels(ctx: CanvasRenderingContext2D) {
    renderWorldForeignAdmin2Labels(ctx, this.labelCtx());
  }
  /** 左下角比例尺，长度取 1/2/5 ×10ⁿ 公里 */
  private drawScaleBar(ctx: CanvasRenderingContext2D, alignRight = false) {
    renderScaleBar(ctx, this.labelCtx(), alignRight);
  }

  /** 标点 / 聚合气泡：实现搬到 render/marks.ts，这里只把状态与轨道采样喂过去。 */
  /** 反馈档现读设置（设置页改完立刻生效），图版导出态永远关；
   *  换档时顺手把进度轨抹平，别留半截环在画面上。 */
  private currentFeedbackLevel(): FeedbackLevel {
    const lvl: FeedbackLevel = this.stillExport ? "off" : this.plugin.settings.markerFeedback;
    if (lvl !== this.feedback.level) this.feedback.setLevel(lvl);
    return lvl;
  }

  private marksCtx(): MarksRenderCtx {
    return {
      w: this.w,
      h: this.h,
      unit: this.unit,
      year: this.year,
      globeActive: this.globeActive,
      stillExport: this.stillExport,
      playing: !!this.player?.playing,
      degraded: !!this.player?.degraded,
      markerIcons: this.plugin.settings.markerIcons,
      selectedId: this.stillExport ? null : this.selected?.id ?? null,
      draggingPlaceId: this.stillExport ? null : this.draggingPlace?.id ?? null,
      dragCoord: this.stillExport ? null : this.dragCoord,
      // 档位每帧现读（设置页改完立刻生效）；图版导出态永远关。
      // setLevel 只在真的换档时做事，写在 ctx 构造里是为了省掉一个订阅
      feedbackLevel: this.currentFeedbackLevel(),
      feedbackFor: (place) => this.feedback.of(place.id),
      bubbles: this.bubbles,
      spiderKey: this.stillExport ? null : this.spiderKey,
      spiderOut: this.spiderItems,
      markerInfo: this.lastMarkerInfo,
      visiblePlaces: () => this.visiblePlaces(),
      effectiveTier: (places) => this.actualMarkerTier(places),
      seg: (place, tier) => this.seg(place, tier),
      opacityAt: (place, y) => this.opacityAt(place, y),
      aliveAt: (place, y) => this.aliveAt(place, y),
      propsFor: (place, pose) => this.propsFor(place, pose),
      actFxPoseFor: (place) => this.stillExport ? null : this.actFxPoseFor(place),
      project: (pt) => this.project(pt),
      layerOf: (place) => this.layerOf(place),
      colorOfPlace: (place) => this.colorOfPlace(place),
      alphaOfPlace: (place) => this.alphaOfPlace(place),
      tickActFx: () => this.tickActFx(),
      drawPoint: (c, place, screen) => this.drawPoint(c, place, screen),
    };
  }

  private drawMarkers(ctx: CanvasRenderingContext2D) {
    renderMarkers(ctx, this.marksCtx());
  }

  /** 取该地点在当前 playhead 下的动画属性：presence（透明度/缩放）与 emphasis（光环）混合，
   *  再乘上分镜演出姿势（③入场/④出场，墙钟驱动，与播放头无关） */
  /** 本场片段关键帧（v1 clip.keyframes）在给定年的采样值。
   *  只作用于当前演出，不改素材笔记——这是片段级与素材级关键帧的分界。 */
  private clipAnimOf(
    key: string,
    year: number,
    start: number | null,
    end: number | null,
    props: string[]
  ): Record<string, number> {
    const out: Record<string, number> = {};
    const active = this.plugin.settings.activeScene;
    if (!active || !Number.isFinite(year)) return out;
    const sig = `${active}|${year}|${this.plugin.keyframeRev}`;
    if (sig !== this.clipAnimSig) {
      this.clipAnimSig = sig;
      this.clipAnimCache.clear();
    }
    const ck = `${key}|${start}|${end}|${props.join(",")}`;
    const hit = this.clipAnimCache.get(ck);
    if (hit) return hit;
    const frames = this.plugin.showClipKeyframesOf(active)[key];
    if (!frames?.length) {
      this.clipAnimCache.set(ck, out);
      return out;
    }
    const s = start ?? year;
    const e = end == null || end <= s ? s + 1 : end;
    const keys = toClipKeys(frames, s, e);
    for (const prop of props) {
      const v = sampleClipKeys(keys, year, prop);
      if (v != null) out[prop] = v;
    }
    this.clipAnimCache.set(ck, out);
    return out;
  }

  private propsFor(p: Place, pose: EnterPose | null = null): AnimProps {
    if (this.stillExport) return NEUTRAL; // 图版是全强度静态渲染
    const out = this.propsA;
    const y = this.year;
    if (y == null || !Number.isFinite(y) || !this.timeMap) return withPose(blend(out), pose);
    const tr = this.trackFor(p);
    const em = this.emphasisFor(p);
    if (!tr && !em) return withPose(blend(out), pose);

    const pres = this.propsB;
    if (tr) {
      sampleTrack(tr, y, pres);
      // 关键帧接管 presence 时，多段生命仍只在段内生效：空档期不保持关键帧的最后一帧
      if (isMultiLife(p) && p.keys?.length && !inSpans(this.effectivePlaceSpans(p), y)) pres.opacity = 0;
    } else Object.assign(pres, NEUTRAL);

    const emph = this.propsC;
    if (em) sampleTrack(em, y, emph);
    else Object.assign(emph, NEUTRAL);

    const blended = blend(out, pres, emph);
    // 片段级关键帧最后盖上：一场一套，不会串到别的演出
    const clip = this.clipAnimOf(
      "p:" + p.id,
      y,
      p.start,
      p.end,
      ["opacity", "scale", "aura", "auraAlpha", "lift", "saturate"]
    );
    if (Object.keys(clip).length) Object.assign(blended, clip);
    return withPose(blended, pose);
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

  private drawPoint(ctx: CanvasRenderingContext2D, p: Place, s: ScreenPoint) {
    renderPoint(ctx, this.marksCtx(), p, s);
  }

  /** 连线草稿的橡皮筋：从起点到当前鼠标的虚线 + 端点高亮 */
  /** 骨架的有效年份窗：两端素材存在区间优先，其次本场区间；都没有 = 常显。 */
  /** 骨架本场关键帧：透明度 / 线宽倍率，按年份线性插值。 */
  private skeletonKfAt(
    key: string,
    y: number | null,
    win: { start: number; end: number } | null
  ): { opacity: number; scale: number; grow: number } {
    const active = this.plugin.settings.activeScene;
    if (!active || y == null) return { opacity: 1, scale: 1, grow: 1 };
    const frames = this.plugin.showClipKeyframesOf(active)[key];
    if (!frames?.length) return { opacity: 1, scale: 1, grow: 1 };
    const range = this.storyClipRanges.get(key);
    const start = range?.start ?? win?.start;
    const end = range?.end ?? win?.end;
    if (start == null || end == null || end <= start) return { opacity: 1, scale: 1, grow: 1 };
    const at = Math.min(1, Math.max(0, (y - start) / (end - start)));
    let prev: (typeof frames)[number] | null = null;
    let next: (typeof frames)[number] | null = null;
    for (const f of frames) {
      if (f.at <= at) prev = f;
      if (f.at >= at) { next = f; break; }
    }
    const readGrow = (f?: (typeof frames)[number] | null) => {
      const g = f?.extensions?.grow;
      return typeof g === "number" && Number.isFinite(g) ? Math.max(0, Math.min(1, g)) : 1;
    };
    if (!prev) return { opacity: next?.opacity ?? 1, scale: next?.scale ?? 1, grow: readGrow(next) };
    if (!next) return { opacity: prev.opacity ?? 1, scale: prev.scale ?? 1, grow: readGrow(prev) };
    const t = next.at > prev.at ? (at - prev.at) / (next.at - prev.at) : 0;
    return {
      opacity: (prev.opacity ?? 1) + ((next.opacity ?? 1) - (prev.opacity ?? 1)) * t,
      scale: (prev.scale ?? 1) + ((next.scale ?? 1) - (prev.scale ?? 1)) * t,
      grow: readGrow(prev) + (readGrow(next) - readGrow(prev)) * t,
    };
  }

  /** 按长度比例截断折线（生长关键帧用）。 */
  private truncatePolyline(pts: { x: number; y: number }[], ratio: number): { x: number; y: number }[] {
    if (ratio >= 0.999 || pts.length < 2) return pts;
    if (ratio <= 0) return [pts[0], pts[0]];
    let total = 0;
    const seg: number[] = [];
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      seg.push(d);
      total += d;
    }
    let left = total * ratio;
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const d = seg[i - 1];
      if (left >= d) { out.push(pts[i]); left -= d; continue; }
      const t = d <= 0 ? 0 : left / d;
      out.push({
        x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
        y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
      });
      break;
    }
    return out.length >= 2 ? out : [pts[0], pts[0]];
  }

  private routeYearWindowOf(sk: RouteSkeleton) {
    const rangeOf = (id: string) => {
      const p = this.plugin.index.places.find((x) => x.id === id);
      return p && p.start != null && p.end != null ? { start: p.start, end: p.end } : null;
    };
    // 站点自带日期优先：一条线自己说清哪年到哪年，不必借两端标点的存在区间
    const anchors = sk.anchors ?? [];
    const years = anchors.map((a) => a.year).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (years.length) {
      return { start: Math.min(...years), end: Math.max(...years) };
    }
    return skeletonYearWindow({
      fromRange: rangeOf(sk.fromId),
      toRange: rangeOf(sk.toId),
      // 没有点亮演出时，索引里的本场区间可能是上一场的残留，不能拿来藏骨架
      sceneRange: this.plugin.settings.activeScene ? this.plugin.index.sceneRange ?? null : null,
    });
  }

  /** 撤销/重做回填：按当前图志找同一份对象，原地替换后落盘重画。 */
  private restoreRouteStudio(snap: RouteStudioData): void {
    replaceStudio(routeStudioOf(this.plugin.settings), snap);
    void this.plugin.saveData(studioForSave(this.plugin.settings));
    this.dock?.refreshToolBody("routes");
    this.dock?.refreshToolBody("props");
    this.dock?.refreshToolBody("draw");
    this.invalidate();
  }

  /** 一层皮肤：衷底 → 主笔（可锥度）→ 箭头；颜色 / 透明度 / 线型都来自层数据。 */
  /** 线的站点标记：每个锚点一个小圆点（与老路线同一视觉：衬底 + 实心）。
   *  该站若有可见标点，让位给标点本身，不再叠一个点。 */
  private drawSkeletonStopMarks(
    ctx: CanvasRenderingContext2D,
    sk: RouteSkeleton,
    skin: { color: string; width: number },
    alpha: number
  ): void {
    const u = this.unit;
    const rad = Math.max(1.6, Math.min(5.6, (1.15 + skin.width * 0.75) * 0.9)) * u;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    for (const a of anchorsOf(sk)) {
      if (a.kind === "missing") continue;
      const p = a.placeId ? this.plugin.index.places.find((x) => x.id === a.placeId) : null;
      if (p && this.stopMarkerVisible({ placeId: p.id })) continue;
      const sp = p ? this.project(p) : a.kind === "coord" && Number.isFinite(a.lat) && Number.isFinite(a.lng)
        ? this.project({ gLat: a.lat!, gLng: a.lng! })
        : null;
      if (!sp || sp.visible === false) continue;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, rad + 1, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(246,241,231,0.92)";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, rad, 0, Math.PI * 2);
      ctx.fillStyle = skin.color;
      ctx.fill();
    }
    ctx.restore();
  }

  /** 线的名字：贴在线中点上方，带一层浅色衬底保证可读。 */
  private drawSkeletonLabel(
    ctx: CanvasRenderingContext2D,
    sk: RouteSkeleton,
    pts: { x: number; y: number }[],
    skin: { color: string },
    alpha: number
  ): void {
    if (pts.length < 2) return;
    const mid = pts[Math.floor(pts.length / 2)];
    const u = this.unit;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.font = `${12 * u}px -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const text = sk.name;
    const w = ctx.measureText(text).width;
    const padX = 4 * u;
    const h = 16 * u;
    ctx.fillStyle = "rgba(246,241,231,0.9)";
    ctx.beginPath();
    ctx.rect(mid.x - w / 2 - padX, mid.y - h - 4 * u, w + padX * 2, h);
    ctx.fill();
    ctx.fillStyle = skin.color;
    ctx.fillText(text, mid.x, mid.y - 5 * u);
    ctx.restore();
  }

  private drawRouteSkin(
    ctx: CanvasRenderingContext2D,
    pts: { x: number; y: number }[],
    layer: {
      on: boolean; color: string; width: number; opacity: number; dash: string;
      arrow?: string; taper?: number; casing?: number; glow?: number;
      flow?: number; flowMode?: string; texture?: string;
    },
    span?: { from: number; to: number }
  ): void {
    if (!layer.on || pts.length < 2) return;
    const u = this.unit;
    const w = Math.max(0.5, layer.width) * u;
    const iFrom = clamp(Math.floor(span?.from ?? 0), 0, pts.length - 2);
    const iTo = clamp(Math.ceil(span?.to ?? pts.length - 1), iFrom + 1, pts.length - 1);
    const slice = iFrom === 0 && iTo === pts.length - 1 ? pts : pts.slice(iFrom, iTo + 1);
    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.strokeStyle = layer.color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const traceAll = (i0: number, i1: number) => {
      ctx.beginPath();
      ctx.moveTo(pts[i0].x, pts[i0].y);
      for (let i = i0 + 1; i <= i1; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    };
    if (layer.casing && layer.casing > 0) {
      ctx.save();
      ctx.globalAlpha = layer.opacity * 0.28;
      ctx.lineWidth = w + layer.casing * u * 2;
      ctx.setLineDash([]);
      traceAll(iFrom, iTo);
      ctx.restore();
    }
    if (layer.glow && layer.glow > 0) {
      ctx.shadowColor = layer.color;
      ctx.shadowBlur = 8 * u * layer.glow;
    }
    const dash = layer.dash === "dashed" ? [6 * u, 4 * u]
      : layer.dash === "dotted" ? [1.5 * u, 3 * u] : [];
    const taper = layer.taper ?? 0;
    if (taper > 0) {
      // 分段变宽：每段单独描边，宽度从 w 线性收到末端；虚线只在段内生效
      const chunks = Math.min(24, slice.length - 1);
      const per = (slice.length - 1) / chunks;
      for (let c = 0; c < chunks; c++) {
        const a = iFrom + Math.floor(c * per);
        const b = Math.min(iTo, iFrom + Math.floor((c + 1) * per));
        if (b <= a) continue;
        ctx.lineWidth = w * (1 - 0.8 * taper * ((c + 0.5) / chunks));
        ctx.setLineDash(dash);
        traceAll(a, b);
      }
    } else {
      ctx.lineWidth = w;
      ctx.setLineDash(dash);
      traceAll(iFrom, iTo);
    }
    ctx.setLineDash([]);
    if (layer.arrow === "end" || layer.arrow === "along") {
      this.drawRouteArrows(ctx, slice, layer.color, layer.width, layer.arrow);
    }
    // 流动与纹理：与老路线共用同一套实现（routeEffects）
    if ((layer.flow && layer.flow > 0) || (layer.texture && layer.texture !== "none")) {
      const subs = subsOf(slice);
      const fx = {
        flowPhase: this.flowPhase,
        hexA: (hex: string, a: number) => this.hexA(hex, a),
        // 骨架的屏幕点已按可见性过滤过，这里不再二次判球背
        visible: () => true,
      };
      const fxStyle = {
        color: layer.color, width: layer.width, dash: layer.dash,
        flow: layer.flow, flowMode: layer.flowMode, texture: layer.texture,
      };
      drawRouteTexture(ctx, subs, fxStyle, layer.opacity, fx);
      drawRouteFlow(ctx, subs, fxStyle, layer.opacity, fx);
    }
    ctx.restore();
  }

  /** 箭头：末端一个，或沿线每 64px 一个。 */
  private drawRouteArrows(
    ctx: CanvasRenderingContext2D,
    pts: { x: number; y: number }[],
    color: string,
    width: number,
    mode: "end" | "along"
  ): void {
    const u = this.unit;
    const size = Math.max(5, width * 3.2) * u;
    const paint = (x: number, y: number, angle: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-size, size * 0.5);
      ctx.lineTo(-size, -size * 0.5);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };
    const angleAt = (i: number) => Math.atan2(pts[i].y - pts[i - 1].y, pts[i].x - pts[i - 1].x);
    if (mode === "end") {
      paint(pts[pts.length - 1].x, pts[pts.length - 1].y, angleAt(pts.length - 1));
      return;
    }
    let next = 64 * u;
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (d <= 0) continue;
      while (acc + d >= next) {
        const t = (next - acc) / d;
        paint(
          pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
          pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t,
          angleAt(i)
        );
        next += 64 * u;
      }
      acc += d;
    }
  }

  /** 骨架采样点 → 屏幕点（带缓存）：同一机位不重投，键含点数与首尾坐标。 */
  private routeSkeletonScreen(sk: RouteSkeleton): { x: number; y: number }[] {
    const first = sk.points[0];
    const last = sk.points[sk.points.length - 1];
    const cam = `${this.orientationKey()}|${this.zoom}|${this.w}|${this.h}|${this.globeActive ? 1 : 0}`;
    const key = `${sk.id}:${sk.points.length}:${first?.lng ?? 0},${first?.lat ?? 0}:${last?.lng ?? 0},${last?.lat ?? 0}`;
    const hit = this.routeSkeletonCache.get(key);
    if (hit && hit.cam === cam) return hit.pts;
    const pts = sk.points
      .map((p) => this.project({ gLng: p.lng, gLat: p.lat }))
      .filter((s): s is { x: number; y: number } => !!s && s.visible !== false);
    this.routeSkeletonCache.set(key, { cam, pts });
    while (this.routeSkeletonCache.size > 64) {
      const oldest = this.routeSkeletonCache.keys().next().value;
      if (oldest === undefined) break;
      this.routeSkeletonCache.delete(oldest);
    }
    return pts;
  }

  /** 路线工作台的骨架叠层：多层皮肤 + 两种动画（点沿线走 / 线生长）。
   *  骨架/皮肤属于图面数据，图版导出也画；动画走点是一次性播放态，导出时跳过。 */
  private drawRouteSkeletons(ctx: CanvasRenderingContext2D): void {
    const studio = routeStudioOf(this.plugin.settings);
    if (!studio.skeletons.length) return;
    const y = this.year;
    // 演出接管：谱面里出现过 sk: 才隔离；没加过骨架的老演出不受影响
    const gates = showGatesSkeletons(this.storyLanes);
    const hold = gates ? this.showHold() : null;
    for (const [skIndex, sk] of studio.skeletons.entries()) {
      // 非演出态：骨架随挂靠图层的眼睛走；演出接管时由素材 key 门禁决定，图层不插手。
      if (!hold && sk.layerId && this.plugin.settings.layers.find((l) => l.id === sk.layerId)?.hidden) continue;
      // 骨架 / 皮肤 / 动画都是独立素材：各画各自加进本场的那部分
      const vis = routeMaterialVisibility(studio, sk, hold);
      if (!vis.draw) continue;
      // 年份语义：骨架只在两端素材存在区间（没有就看本场区间）内出现
      const win = this.routeYearWindowOf(sk);
      if (!inYearWindow(y, win)) continue;
      const kfKey = skeletonKey(sk.id);
      const kf = this.skeletonKfAt(kfKey, y, win);
      const raw = this.routeSkeletonScreen(sk);
      if (raw.length < 2) continue;
      // viaIds 真正参与渲染：途经点按当前投影吸到最近采样点上，线必须穿过标点
      const vias = sk.viaIds
        .map((id) => this.plugin.index.places.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map((p) => this.project(p))
        .filter((s): s is { x: number; y: number } => !!s && s.visible !== false);
      const traced = snapVias(raw, vias, 28 * this.unit);
      // 预设 curve 真正参与渲染：平滑预设走一次切角，直线/折线原样画。
      const pts = shapedByCurve(traced, presetOf(studio, sk.presetId).curve);
      const trace = (until: number) => {
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < Math.min(pts.length, until + 1); i++) ctx.lineTo(pts[i].x, pts[i].y);
      };
      const anchorCount = Math.max(2, (sk.anchors ?? anchorsOf(sk)).length);
      const segCount = anchorCount - 1;
      for (const layer of vis.skins) {
        const drawPts = kf.grow < 0.999 ? this.truncatePolyline(pts, kf.grow) : pts;
        // 段作用域：第 i 段按采样点等分到对应区间（锚点段 → 采样段近似）
        const span = layer.segment != null && segCount > 0 && layer.segment < segCount
          ? { from: (layer.segment / segCount) * (drawPts.length - 1), to: ((layer.segment + 1) / segCount) * (drawPts.length - 1) }
          : undefined;
        this.drawRouteSkin(ctx, drawPts, {
          ...layer,
          opacity: layer.opacity * kf.opacity,
          width: layer.width * kf.scale,
        }, span);
      }
      // 站点标记与线名：取第一条开启对应开关的皮肤层作样式来源
      const markSkin = vis.skins.find((l) => l.stopMarks) ?? vis.skins.find((l) => l.label);
      if (markSkin?.stopMarks) this.drawSkeletonStopMarks(ctx, sk, markSkin, kf.opacity);
      if (markSkin?.label) this.drawSkeletonLabel(ctx, sk, pts, markSkin, kf.opacity);
      // 骨架标号：只给骨架编号，与图层面板的骨架行序号一致
      if (this.plugin.settings.lineNumbering === true && pts.length) {
        const no = String(skIndex + 1);
        const p0 = pts[0];
        const u = this.unit;
        ctx.save();
        ctx.font = `${11 * u}px ui-monospace, SFMono-Regular, Menlo, monospace`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        const w = Math.max(16 * u, ctx.measureText(no).width + 10 * u);
        const boxH = 15 * u;
        ctx.fillStyle = "rgba(246,241,231,0.92)";
        ctx.strokeStyle = "rgba(27,63,160,0.85)";
        ctx.lineWidth = Math.max(0.8, 1 * u);
        ctx.beginPath();
        ctx.rect(p0.x - w / 2, p0.y - boxH / 2, w, boxH);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#1b3fa0";
        ctx.fillText(no, p0.x, p0.y);
        ctx.restore();
      }
      if (this.stillExport) continue;
      const playProgress = this.routePlay?.lineKey === skeletonKey(sk.id) ? this.routePlay.progress : null;
      // 无动画段的线被点播：用 grow 画一条进度线，保证播放有可见反馈
      if (playProgress != null && !vis.anims.length && pts.length > 1) {
        ctx.save();
        ctx.strokeStyle = "#b04a35";
        ctx.lineWidth = 3 * this.unit;
        let left = pts.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0) * playProgress;
        ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length && left > 0; i++) {
          const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
          if (left >= d) { ctx.lineTo(pts[i].x, pts[i].y); left -= d; }
          else { const t = d <= 0 ? 0 : left / d; ctx.lineTo(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t); left = 0; }
        }
        ctx.stroke(); ctx.restore();
      }
      for (const a of vis.anims) {
        const clipR = this.storyClipRanges.get(skeletonKey(sk.id));
        const aFrom = clipR && clipR.start != null ? Math.max(a.from, clipR.start) : a.from;
        const aTo = clipR && clipR.end != null ? Math.min(a.to, clipR.end) : a.to;
        // 无日期的线被点播时，独立时钟的进度直接喂给动画；否则按年份推
        const rp = this.routePlay;
        const liveU = rp?.lineKey === skeletonKey(sk.id) ? rp.progress : null;
        if (liveU == null && (y == null || y < aFrom || y > aTo)) continue;
        const u = liveU ?? clamp((y! - aFrom) / Math.max(1e-6, aTo - aFrom), 0, 1);
        const seg: number[] = [];
        let total = 0;
        for (let i = 1; i < pts.length; i++) {
          const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
          seg.push(d); total += d;
        }
        if (total <= 0) continue;
        ctx.save();
        if (a.mode === "grow") {
          ctx.strokeStyle = "#b04a35";
          ctx.lineWidth = 3 * this.unit;
          let left = total * u;
          ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length && left > 0; i++) {
            const d = seg[i - 1];
            if (left >= d) { ctx.lineTo(pts[i].x, pts[i].y); left -= d; }
            else {
              const t = left / d;
              ctx.lineTo(pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
                pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t);
              left = 0;
            }
          }
          ctx.stroke();
        } else {
          let left = total * u;
          let at = pts[0];
          for (let i = 1; i < pts.length; i++) {
            const d = seg[i - 1];
            if (left <= d) {
              const t = d <= 0 ? 0 : left / d;
              at = { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
                y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
              break;
            }
            left -= d; at = pts[i];
          }
          ctx.fillStyle = "#b04a35";
          ctx.beginPath(); ctx.arc(at.x, at.y, 4.5 * this.unit, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    }
  }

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
    const curve = presetOf(routeStudioOf(this.plugin.settings), this.routeSketch.presetId).curve;
    const pts = shapedByCurve(this.routeSketch.points ?? [], curve);
    for (const p of pts) ctx.lineTo(p.x, p.y);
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
    // 收进局部量：this.timeMap 的收窄跨不过下面那些闭包，用 this 会在 5023 处重新变成可空
    const tm = this.timeMap;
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
        // 第一幕没有上一幕色调：直接落在本幕色上（原来 c1! 在 t=1 时仍解引用 null）
        const from = c1 ?? c2;
        rgb = [
          Math.round(from[0] + (c2[0] - from[0]) * t),
          Math.round(from[1] + (c2[1] - from[1]) * t),
          Math.round(from[2] + (c2[2] - from[2]) * t),
        ];
      } else {
        const span = Math.max(1e-6, tm.max - tm.min);
        const t = clamp((y - tm.min) / span, 0, 1);
        rgb = [
          Math.round(214 + (120 - 214) * t),
          Math.round(168 + (148 - 168) * t),
          Math.round(108 + (186 - 108) * t),
        ];
      }
    } else {
      const span = Math.max(1e-6, tm.max - tm.min);
      const t = clamp((y - tm.min) / span, 0, 1);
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
    // spec.holds 在 TimeMap 构造里恒为数组（TempoSpec 的字段是可选输入形状），
    // 与 timeMap.ts 里 spec.holds! 同一口径
    const holding = tm.spec.holds!.some((h) => Math.abs(h.year - y) < 0.02);
    if (holding && this.player?.playing) {
      ctx.save();
      ctx.fillStyle = "rgba(38,34,28,0.07)";
      ctx.fillRect(0, 0, this.w, this.h);
      ctx.restore();
    }
  }

  /** 让幕字幕条亮一下：年份一变就调用，静置 ms 后自己收（ms=0 立即收起） */
  private pokeActBar(ms = 1600) {
    if (this.actBarTimer) {
      window.clearTimeout(this.actBarTimer);
      this.actBarTimer = 0;
    }
    if (ms <= 0) {
      this.actBarUntil = 0;
      this.actBarEl?.addClass("is-hidden");
      this.actBarKey = "";
      return;
    }
    this.actBarUntil = performance.now() + ms;
    this.actBarTimer = window.setTimeout(() => {
      this.actBarTimer = 0;
      this.actBarUntil = 0;
      if (this.player?.playing) return; // 播放中由 syncActBar 常显
      this.actBarEl?.addClass("is-hidden");
      this.actBarKey = "";
    }, ms + 20);
  }

  /** 字幕条：当前幕名 + 年代区间。只在幕或年份（取整）变化时写 DOM。
   *  显示条件：正在播放，或年份刚变过（拖动/步进/点轨道）——静置后自己收，不常驻。 */
  private syncActBar() {
    const el = this.actBarEl;
    if (!el) return;
    const show = !!this.acts.length && this.year != null && (!!this.player?.playing || performance.now() < this.actBarUntil);
    if (!show) {
      if (!el.hasClass("is-hidden")) el.addClass("is-hidden");
      this.actBarKey = "";
      return;
    }
    const y = this.year!;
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
    el.createSpan({ cls: "fy-actbar-no", text: "文字" });
    el.createSpan({ cls: "fy-actbar-name", text: a.name });
    el.createSpan({ cls: "fy-actbar-span", text: `${formatYear(a.from)} – ${formatYear(a.to)}` });
    el.createSpan({ cls: "fy-actbar-year", text: String(Math.round(y)) });
    el.removeClass("is-hidden");
  }

  /** HUD 只留比例尺 + 缩放；比例尺宽度随缩放换档，160px 的预留区由 CSS 固定 */
  private updateHud(): void {
    if (this.hudMsg) return;
    const zoomText = `缩放 ${this.zoom.toFixed(1)}`;
    if (zoomText !== this.hudZoomText) {
      this.hudZoomText = zoomText;
      this.hudZoomEl.setText(zoomText);
    }
    const on = this.plugin.settings.outlineScaleBar;
    this.hudScaleEl.toggleClass("is-off", !on);
    const m = on
      ? scaleBarMetrics({ w: this.w, h: this.h, zoom: this.zoom }, this.center.lat)
      : null;
    this.hudScaleEl.toggleClass("is-empty", on && !m);
    if (!m) return;
    const w = `${m.px.toFixed(1)}px`;
    if (w !== this.hudScaleW) {
      this.hudScaleW = w;
      this.hudScaleTrack.style.width = w;
    }
    const label = `${m.km.toLocaleString()} 公里`;
    if (label !== this.hudScaleText) {
      this.hudScaleText = label;
      this.hudScaleLabel.setText(label);
    }
  }

  /** 临时读数（拖标点 / 导出进度）：占 HUD 的位，正常比例尺+缩放先让开 */
  setHudMessage(msg: string | null): void {
    this.hudMsg = msg;
    if (msg) {
      if (msg !== this.hudMsgEl.textContent) this.hudMsgEl.setText(msg);
      this.hudEl.addClass("has-msg");
      this.hudMsgEl.addClass("is-on");
    } else {
      this.hudEl.removeClass("has-msg");
      this.hudMsgEl.removeClass("is-on");
      this.updateHud();
    }
  }

  /** 故事文字层：屏幕锚定（0..1 画面比例）或地图锚定（经/纬），
   *  按播放头进入/离开区间淡入淡出。画在 HUD 之前，导出与截图同一条管线。 */
  /** 正在画布上编辑的那条文字素材：它改由 DOM 编辑框画，画布跳过，免得重影。 */
  editingTextId: string | null = null;
  textOverlay: TextEditOverlay | null = null;
  private overlayCaptureOn = false;

  /** 屏幕锚定文字可用的画布高度：演出台盖住下半截时，0.86 这种默认位置
   *  要落在看得见的地图上（导出时不扣，成片用整幅画布）。 */
  textUsableH(): number {
    if (this.stillExport) return this.h;
    const showEl = this.mapWrap?.querySelector(".fy-show:not(.is-hidden)") as HTMLElement | null;
    if (!showEl || !this.canvas) return this.h;
    const cr = this.canvas.getBoundingClientRect();
    const sr = showEl.getBoundingClientRect();
    const inset = Math.max(0, Math.min(this.h, sr.top - cr.top));
    return inset > 0 ? Math.max(120, inset) : this.h;
  }

  /** 演出台选中 / 取消选中一条文字素材时调用：画布上给出可点的轮廓。 */
  /** 画布坐标落在哪条文字素材上（后画的在上层，所以倒着找） */
  textHitAt(mx: number, my: number): string | null {
    for (let i = this.textHits.length - 1; i >= 0; i--) {
      const b = this.textHits[i];
      if (mx >= b.x && mx <= b.x + b.w && my >= b.y && my <= b.y + b.h) return b.id;
    }
    return null;
  }

  /** 双击素材 = 进打字态 */
  enterTextTarget(): void {
    this.textOverlay?.enter();
  }

  setTextTarget(id: string | null): void {
    const list = this.plugin.index.storyTexts ?? [];
    const t = id ? list.find((x) => x.id === id) ?? null : null;
    if (!t) {
      this.textOverlay?.close(true);
      this.textOverlay = null;
      this.editingTextId = null;
      this.invalidate();
      return;
    }
    if (!this.textOverlay) this.textOverlay = this.makeTextOverlay();
    this.editingTextId = t.id;
    this.textOverlay.select(t);
    this.invalidate();
  }

  private makeTextOverlay(): TextEditOverlay {
    const v = this;
    if (!this.overlayCaptureOn && this.mapWrap) {
      this.overlayCaptureOn = true;
      // 捕获阶段先问编辑框：它接了就别再去动地图
      this.mapWrap.addEventListener("pointerdown", (ev) => {
        if (v.textOverlay?.onPointerDown(ev)) ev.stopPropagation();
      }, true);
    }
    return new TextEditOverlay({
      container: () => v.mapWrap,
      offset: () => {
        const cr = v.canvas?.getBoundingClientRect();
        const wr = v.mapWrap?.getBoundingClientRect();
        return cr && wr ? { x: cr.left - wr.left, y: cr.top - wr.top } : { x: 0, y: 0 };
      },
      anchorOf: (t) => (t.space === "map" ? v.project({ gLng: t.x, gLat: t.y }) : { x: t.x * v.w, y: t.y * v.textUsableH() }),
      unanchor: (t, x, y) => {
        if (t.space === "map") {
          const g = v.unproject(x, y);
          return g ? { x: g.lng, y: g.lat } : { x: t.x, y: t.y };
        }
        const h = v.textUsableH();
        return { x: clamp(x / Math.max(1, v.w), 0, 1), y: clamp(y / Math.max(1, h), 0, 1) };
      },
      unit: () => v.unit,
      // 贴字（没写框宽）不折行：折行只由显式换行或「框宽」决定，跟画布那侧同一条规则，
      // 所以放大到超出窗口也还是同一行——编辑看到的和成片里对得上。
      autoWidth: () => Number.POSITIVE_INFINITY,
      preview: (t) => {
        const list = v.plugin.index.storyTexts ?? [];
        const i = list.findIndex((x) => x.id === t.id);
        if (i >= 0) list[i] = t;
        v.invalidate();
      },
      commit: (t) => {
        void v.commitTextFromCanvas(t);
      },
      redraw: () => {
        // 框已经不在了（Esc / 丢弃）就把「编辑中」的标记清掉，否则画布会一直跳过这条文字；
        // 同时通知演出台清掉去重标记，不然再点同一条永远出不了框。
        if (!this.textOverlay?.active) {
          this.editingTextId = null;
          this.tracks?.noteTextTargetGone();
        }
        v.invalidate();
      },
    });
  }

  /** 编辑框松手 / 失焦：走演出台那条写回队列，别另起一套改文件的路。 */
  private async commitTextFromCanvas(t: TextMaterial): Promise<void> {
    const patch: Partial<TextMaterial> = { text: t.text, x: t.x, y: t.y, size: t.size, w: t.w };
    await this.tracks?.applyCanvasTextEdit(t.id, patch);
  }

  private drawStoryTexts(ctx: CanvasRenderingContext2D) {
    const y = this.year;
    if (y == null) return;
    const texts = this.plugin.index.storyTexts ?? [];
    if (!texts.length) return;
    const effOf = (t: TextMaterial) => effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, this.storyClipRanges);
    const active = texts.filter((t) => {
      const e = effOf(t);
      const from = e.start ?? t.from;
      const to = e.end ?? t.to;
      return y >= from && y < to;
    });
    if (!active.length) return;
    // 文字按轨序叠放：下轨先画，上轨后画（压在上面）；同轨按时间顺序。
    const laneOf = new Map<string, number>();
    this.storyLanes.forEach((lane, i) => lane.forEach((key) => laneOf.set(key, i)));
    active.sort((a, b) => {
      const la = laneOf.get("t:" + a.id) ?? -1;
      const lb = laneOf.get("t:" + b.id) ?? -1;
      const ea = effOf(a);
      const eb = effOf(b);
      return la - lb || (ea.start ?? a.from) - (eb.start ?? b.from);
    });
    const u = this.unit;
    const hiddenRows = this.plugin.settings.rowHidden;
    // 演出台展开时画布下半截被它盖住：屏幕锚点按「看得见的地图」算（见 textUsableH）
    const usableH = this.textUsableH();
    this.textHits = [];
    for (const t of active) {
      if (hiddenRows?.["t:" + t.id]) continue;
      if (t.id === this.editingTextId) continue;
      const p = t.space === "map" ? this.project({ gLng: t.x, gLat: t.y }) : { x: t.x * this.w, y: t.y * usableH, visible: true };
      if (!p.visible) continue;
      const eff = effOf(t);
      const from = eff.start ?? t.from;
      const to = eff.end ?? t.to;
      const dur = Math.max(0.3, Math.min(1.5, (to - from) * 0.25));
      const smooth = (n: number) => n * n * (3 - 2 * n);
      // 淡入从 from 之前就开始：播放头正好停在起点时文字已经是全显，
      // 不会出现「拖到这条文字上却看不见」的编辑错觉。
      const ain = smooth(clamp((y - (from - dur)) / dur, 0, 1));
      const aout = smooth(clamp((to - y) / dur, 0, 1));
      let alpha = Math.min(ain, aout);
      // 本场片段关键帧在入场/出场之后叠加，只作用于这一场
      const clipAnim = this.clipAnimOf("t:" + t.id, y, from, to, ["opacity", "scale", "x", "y"]);
      if (clipAnim.opacity != null) alpha *= clipAnim.opacity;
      if (alpha <= 0.01) continue;
      // 图上锚点（map space）仍按世界宽度折行；屏幕锚点贴字不折行，交给 `框宽` 管
      const autoW = t.space === "map" ? Math.min(this.w * 0.6, 360 * u) : Number.POSITIVE_INFINITY;
      const paint = textPaintOf(t, u, autoW, "#2f2920");
      ctx.save();
      ctx.font = `${paint.italic ? "italic " : ""}${paint.weight} ${paint.fontPx.toFixed(1)}px ${paint.fontCss}`;
      if (paint.trackPx && "letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${paint.trackPx}px`;
      const measure = (s: string) => ctx.measureText(s).width;
      const lines = layoutText(t.text, paint, measure);
      const totalH = paint.lineH * lines.length;
      // 记一份命中框：入场动画的位移/缩放是转瞬的，框按稳定位置算
      {
        let hw = 0;
        for (const l of lines) hw = Math.max(hw, measure(l));
        hw = Math.min(paint.maxW, Math.max(12, hw));
        const hx = paint.align === "left" ? p.x : paint.align === "right" ? p.x - hw : p.x - hw / 2;
        this.textHits.push({ id: t.id, x: hx, y: p.y - totalH / 2, w: hw, h: totalH });
      }
      let sc = 1;
      let dx = 0;
      let dy = 0;
      if (t.enter === "grow") sc = 0.82 + 0.18 * ain;
      else if (t.enter === "flyin") dy = -(1 - ain) * 20 * u;
      else if (t.enter === "slide") dx = -(1 - ain) * 30 * u;
      if (clipAnim.scale != null) sc *= clipAnim.scale;
      // x / y 是屏幕比例位移（0 = 不动），与入场位移叠加
      if (clipAnim.x != null) dx += clipAnim.x * this.w;
      if (clipAnim.y != null) dy += clipAnim.y * usableH;
      ctx.globalAlpha = alpha * paint.opacity;
      ctx.translate(p.x + dx, p.y + dy);
      if (sc !== 1) ctx.scale(sc, sc);
      ctx.textAlign = paint.align;
      ctx.textBaseline = "middle";
      ctx.lineJoin = "round";
      if (paint.bg) {
        // 底衬：按对齐方向铺开一块，行高 + 一点内边距
        const pad = Math.max(3, paint.fontPx * 0.18);
        let bw = 0;
        for (const l of lines) bw = Math.max(bw, measure(l));
        bw = Math.min(paint.maxW, bw) + pad * 2;
        ctx.fillStyle = paint.bg;
        const bx = paint.align === "left" ? -pad : paint.align === "right" ? -bw + pad : -bw / 2;
        ctx.fillRect(bx, -totalH / 2 - pad * 0.6, bw, totalH + pad * 1.2);
      }
      if (paint.shadow) {
        ctx.shadowColor = paint.shadow.color;
        ctx.shadowBlur = paint.shadow.blur;
        ctx.shadowOffsetX = paint.shadow.x;
        ctx.shadowOffsetY = paint.shadow.y;
      }
      const halo = t.stroke
        ? { color: t.stroke.color, width: Math.max(0, paint.stroke?.width ?? 0) }
        : { color: "rgba(247,241,227,0.9)", width: Math.max(2.4, paint.fontPx * 0.17) };
      if (halo.width > 0) {
        ctx.lineWidth = halo.width;
        ctx.strokeStyle = halo.color;
        lines.forEach((line, i) => ctx.strokeText(line, 0, -totalH / 2 + paint.lineH * (i + 0.5)));
      }
      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = paint.fill;
      lines.forEach((line, i) => ctx.fillText(line, 0, -totalH / 2 + paint.lineH * (i + 0.5)));
      ctx.restore();
    }
  }

  private drawHud(ctx: CanvasRenderingContext2D) {
    this.drawRouteSketch(ctx);
    this.drawConnectHover(ctx);
    this.syncConnectBar();
    this.updateHud();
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
    this.interaction!.bindEvents();
  }

  select(p: Place | null, opts?: { fromPanel?: boolean }) {
    this.interaction!.select(p, opts);
  }

  /** 快速跳转：选中标点并飞到一个可读缩放；已经在更近处就不拉远。 */
  jumpToPlace(p: Place) {
    this.select(p);
    const z = Math.max(this.zoom, Math.min(9, this.maxZoom));
    this.animateTo({ lng: p.gLng, lat: p.gLat }, z, 320);
  }

  /** 当前视图的可复制状态：只放年份 / 选中点 / 镜头，不放笔记正文。 */
  deepLinkState() {
    const p = this.selected;
    return {
      year: this.timeFilter ? null : this.year,
      place: p ? p.label || p.title : null,
      path: p ? p.path : null,
      center: { lng: this.center.lng, lat: this.center.lat },
      zoom: this.zoom,
    };
  }

  /** 应用深链：年份先落，再落镜头与选中；返回 false = 视图还没装配好。 */
  applyDeepLink(target: MapDeepLinkTarget): boolean {
    if (!this.sceneRuntime || !this.interaction) return false;
    if (target.year !== undefined) this.setYear(target.year);
    const hasCam =
      !!target.center || (typeof target.zoom === "number" && Number.isFinite(target.zoom));
    if (target.center) {
      this.setCenter({ lng: target.center.lng, lat: target.center.lat });
      this.didFit = true;
    }
    if (typeof target.zoom === "number" && Number.isFinite(target.zoom)) {
      this.zoom = clamp(target.zoom, this.minZoom, this.maxZoom);
      this.didFit = true;
    }
    if (target.place) {
      if (hasCam) this.select(target.place);
      else this.jumpToPlace(target.place);
    }
    if (hasCam && !target.place) this.didFit = true;
    this.updateStatus(true);
    this.invalidate();
    return true;
  }

  /** 快速跳转：选中路线并把整条线装进视野。 */
  jumpToRoute(r: FangyuRoute) {
    this.selectRouteFromMap(r);
    if (r.stops.length) this.fitToPlaces(r.stops.map((st) => ({ gLat: st.gLat, gLng: st.gLng }) as any), true);
  }

  /** 演出台选中了地图不认的素材（文字 / 运镜 / 调度 / 时基）：地图这边退选。
   *  绕开 interaction.select —— 那条路会回推演出台，把刚选上的文字又顶掉。 */
  private clearMapSelection() {
    this.selected = null;
    this.selectedRoutePath = null;
    this.interaction?.updateCard(null);
    this.invalidate();
    this.updateStatus();
    this.dock?.refreshToolBody("props");
  }

  updateCard(p: Place | null) {
    this.interaction!.updateCard(p);
  }

  flyNext() {
    return this.interaction!.flyNext();
  }

  private focusLayerId(id: string | null) {
    this.interaction!.focusLayerId(id);
  }

  /** 图层面板悬停：只改渲染态，移开即恢复；不改任何用户数据。 */
  private setHoverLayer(id: string | null) {
    if (this.hoverLayerId === id) return;
    this.hoverLayerId = id;
    this.invalidate();
  }

  private focusRoutePath(r: FangyuRoute, opts?: { fromPanel?: boolean }) {
    this.selectedRouteStop = null;
    this.routeAddMode = false;
    this.selected = null;
    this.updateCard(null);
    this.canvas.removeClass("is-route-adding");
    this.interaction!.focusRoutePath(r, opts);
    this.syncRouteEditBar();
  }

  // ---------- 路线编辑闭环：地图选中线 → 站点手柄 → 增删/拖坐标 ----------

  private selectedRouteObj(): FangyuRoute | null {
    if (!this.selectedRoutePath) return null;
    return this.plugin.index.routes.find((r) => r.path === this.selectedRoutePath) ?? null;
  }

  /** 与渲染端共用的大圆/曲度几何；球模式背面站先滤掉，和画线一致。 */
  private routeScreenPoints(r: FangyuRoute): ScreenPoint[] {
    const all = r.stops.map((s) => this.project(s));
    const anchors = this.globeActive ? all.filter((a) => a.visible !== false) : all;
    if (anchors.length < 2) return [];
    // 命中侧跟渲染侧用同一份曲度，否则片段关键帧一改就点不中
    const style = this.routesCtx().routeClipStyle?.(r) ?? {};
    const curve = typeof style.curve === "number" ? style.curve : r.curve;
    return buildRouteScreenPoints(r.stops, curve, anchors, (pt) => this.project(pt));
  }

  private pointInGlobe(x: number, y: number): boolean {
    if (!this.globeActive) return true;
    const R = globeRadius(this.zoom);
    return (x - this.w / 2) ** 2 + (y - this.h / 2) ** 2 <= R * R + 1;
  }

  private routeAt(mx: number, my: number): FangyuRoute | null {
    const routes = this.routesForDraw(
      this.plugin.index.routes.filter((r) => !this.routeHidden(r) && !this.routeLocked(r))
    );
    // 后画的在线上面：倒序找，优先选中看得见的那条
    for (let k = routes.length - 1; k >= 0; k--) {
      const r = routes[k];
      if (r.stops.length < 2) continue;
      const pts = this.routeScreenPoints(r);
      const threshold = Math.max(7, r.width + 4);
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        if (this.globeActive && (a.visible === false || b.visible === false)) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len2 = dx * dx + dy * dy;
        let t = len2 > 0 ? ((mx - a.x) * dx + (my - a.y) * dy) / len2 : 0;
        t = Math.max(0, Math.min(1, t));
        const cx = a.x + dx * t;
        const cy = a.y + dy * t;
        if (Math.hypot(cx - mx, cy - my) > threshold) continue;
        if (this.globeActive && !this.pointInGlobe(cx, cy)) continue;
        return r;
      }
    }
    return null;
  }

  /** 只在已选中路线时命中站点手柄；返回**原文停靠序号**（srcIndex，缺失站也占一行）。 */
  private routeStopAt(mx: number, my: number): { route: FangyuRoute; index: number } | null {
    const r = this.selectedRouteObj();
    if (!r || this.routeLocked(r)) return null;
    let best = 11;
    let out: { route: FangyuRoute; index: number } | null = null;
    r.stops.forEach((st) => {
      const p = this.project(st);
      if (p.visible === false) return;
      if (this.globeActive && !this.pointInGlobe(p.x, p.y)) return;
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < best) {
        best = d;
        out = { route: r, index: st.srcIndex };
      }
    });
    return out;
  }

  private selectRouteFromMap(r: FangyuRoute, opts?: { fromPanel?: boolean }) {
    this.focusRoutePath(r, opts);
    this.updateStatus(true);
    this.invalidate();
  }

  /** 左键框选：框内标点进多选（集合就是图层页那一份 panelSelIds，
   *  状态栏与样式条照旧按多选走）。单选通道仍指向最后框住的那个，属性页不空。 */
  private boxSelectPlaces(ids: string[]) {
    const places = ids
      .map((id) => this.plugin.index.places.find((p) => p.id === id))
      .filter((p): p is Place => !!p);
    if (!places.length) return;
    // fromPanel：跳过 revealPlaceRow，否则它会把刚填好的多选集合清成一个
    this.select(places[places.length - 1], { fromPanel: true });
    this.panelSelIds.clear();
    for (const p of places) this.panelSelIds.add(p.id);
    this.panel?.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 属性面板多选批量块：与状态栏样式条共用 ui/styleBar.ts 的同一份实现。 */
  private renderMultiActionsIn(el: HTMLElement, ids: string[]) {
    const v = this;
    renderMultiActions(
      el,
      {
        plugin: v.plugin,
        settingsSnap: () => v.settingsSnap(),
        restoreSettingsSnap: (snap) => v.restoreSettingsSnap(snap),
        pushOp: (label, undo, redo) => v.pushOp(label, undo, redo),
        movePlaceToLayer: (place, name) => v.panel!.movePlaceToLayer(place, name),
        writeRouteField: (path, keys, value, label) => v.writeRouteField(path, keys, value, label),
        fitToPlaces: (pts) => v.fitToPlaces(pts as any),
        renderLayers: () => v.panel!.renderLayers(),
        invalidate: () => v.invalidate(),
      },
      ids
    );
  }

  private clearRouteSelection() {
    if (!this.selectedRoutePath && !this.routeAddMode && this.selectedRouteStop == null) return;
    this.selectedRoutePath = null;
    this.selectedRouteStop = null;
    this.routeAddMode = false;
    this.routeStopDrag = null;
    this.canvas.removeClass("is-route-adding");
    this.canvas.removeClass("is-dragging-route-stop");
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.panel?.renderLayers();
    this.dock?.refreshToolBody("props");
    this.dock?.refreshToolBody("routes");
    this.refreshTracks();
    this.invalidate();
  }

  /** 工作台绘制收线：屏幕轨迹 → 世界坐标骨架，写进设置并刷新绘制面板。 */
  private commitRouteSketch(
    from: Place, to: Place, points: { x: number; y: number }[], presetId: string
  ): boolean {
    const s = this.plugin.settings;
    const studio = routeStudioOf(s);
    const before = cloneStudio(studio);
    const a = this.project(from);
    const b = this.project(to);
    if (a.visible === false || b.visible === false) {
      new Notice("两端标记在球体背面，未生成骨架");
      return false;
    }
    // 起点/终点钉在命中标记的投影中心；curve 参与采样，背面样本一律拒绝。
    const screen = sampledByCurve(withSketchEndpoints(points, a, b), presetOf(studio, presetId).curve);
    const geo: RoutePoint[] = [];
    const flags: boolean[] = [];
    for (const p of screen) {
      const g = this.unproject(p.x, p.y);
      if (!g) { new Notice("轨迹落在球面外，未生成骨架"); return false; }
      const surf = this.project({ gLng: g.lng, gLat: g.lat });
      if (surf.visible === false) { new Notice("轨迹跨过球体背面，未生成骨架"); return false; }
      geo.push(g);
      flags.push(true);
    }
    if (!drawPathVisible(flags)) { new Notice("骨架采样点不足，未生成骨架"); return false; }
    // 途经点：沿线抓取附近标点（两端除外），按沿线顺序去重
    const cands = this.visiblePlaces()
      .map((p) => ({ id: p.id, ...this.project(p) }))
      .filter((c) => c.visible !== false);
    const viaIds = captureVias(screen, cands, presetOf(studio, presetId).snapPx + 6 * this.unit, [from.id, to.id]);
    const now = Date.now();
    const sk: RouteSkeleton = newRouteSkeleton({
      id: newSkeletonId(),
      fromId: from.id,
      toId: to.id,
      fromName: from.label || from.title,
      toName: to.label || to.title,
      presetId,
      // 归属按起点标点所在层；起点未收纳则留空，落进图层面板的「未挂靠线」虚拟行。
      layerId: this.placeLayer.get(from.id) || undefined,
      points: geo,
      createdAt: now,
      viaIds,
      // 站点清单：起点 → 途经 → 终点，日期留给战事迁移/手工补录
      anchors: [
        { id: `a_${from.id}`, kind: "place", name: from.label || from.title, placeId: from.id },
        ...viaIds.map((id) => {
          const p = this.plugin.index.places.find((x) => x.id === id);
          return { id: `a_${id}`, kind: "place" as const, name: p?.label || p?.title || id, placeId: id };
        }),
        { id: `a_${to.id}`, kind: "place", name: to.label || to.title, placeId: to.id },
      ],
    });
    studio.skeletons.push(sk);
    studio.skins[sk.id] = defaultSkins();
    studio.anims[sk.id] = [];
    studio.activeSkeleton = sk.id;
    const after = cloneStudio(studio);
    // activePreset 是会话态：走同一个 saveData 串行队列，但不落到 data.json。
    void this.plugin.saveData(studioForSave(s));
    this.pushOp(`绘制骨架「${sk.name}」`, () => this.restoreRouteStudio(before), () => this.restoreRouteStudio(after));
    this.dock?.refreshToolBody("routes");
    this.dock?.refreshToolBody("props");
    this.invalidate();
    new Notice(`已生成骨架「${sk.name}」· ${geo.length} 个采样点${viaIds.length ? ` · 途经 ${viaIds.length} 站` : ""}`);
    return true;
  }

  /** 从「绘制」工具选画笔：只进内存态，绝不写盘——下次打开地图仍是默认直线拖拽。 */
  private enterRouteDrawMode(presetId: string): void {
    const studio = routeStudioOf(this.plugin.settings);
    stripStaleDrawPreset(studio);
    enterRouteDraw(presetId);
    this.connectBarKey = "";
    this.updateStatus(true);
    this.dock?.refreshToolBody("draw");
    this.invalidate();
  }

  /** 显式退出绘制态：Esc / 面板按钮 / 关面板 / 切场共用。草稿按取消处理，不提交。 */
  private exitRouteDrawMode(): void {
    const drawing = !!activeDrawPreset();
    this.interaction?.cancelRouteSketch();
    if (!drawing) return;
    exitRouteDraw();
    this.hoverPlace = null;
    this.feedback.setHover(null);
    this.setHudMessage(null);
    this.connectBarKey = "";
    this.updateStatus(true);
    this.dock?.refreshToolBody("draw");
    this.invalidate();
  }

  /** 绘制态按预设 snapPx 吸附终点；普通 Alt 不经过这里。 */
  private snapRouteTargetAt(mx: number, my: number, radius: number): Place | null {
    if (this.textHitAt(mx, my)) return null;
    const places = this.visiblePlaces();
    if (this.actualMarkerTier(places) > 0) return this.spiderPlaceAt(mx, my);
    const cands = places
      .filter((p) => !this.layerOf(p)?.locked && this.markerInteractive(p))
      .map((p) => ({ place: p, ...this.project(p) }))
      .filter((s) => s.visible !== false);
    const i = nearestSnapIndex(cands, mx, my, radius);
    return i < 0 ? null : cands[i].place;
  }

  /** 绘制面板还开着吗（浮窗 / 展开面板）：关掉面板就退出绘制态。 */
  private routePanelVisible(): boolean {
    const nodes = this.contentEl.querySelectorAll<HTMLElement>(
      '.fy-flybody[data-tool="draw"], .fy-toolbody[data-tool="draw"]'
    );
    for (const n of Array.from(nodes)) {
      const host = n.closest<HTMLElement>(".fy-flywin, .fy-dockpanel");
      if (host && window.getComputedStyle(host).display === "none") continue;
      const r = n.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
    }
    return false;
  }

  private buildConnectBar() {
    this.connectBarEl = this.mapWrap.createDiv({ cls: "fy-connectbar is-hidden" });
    this.connectBarEl.setAttr("aria-live", "polite");
  }

  /** 连线提示条：Alt 草稿 / 绘制态期间显示；悬停时换成「松手连到…」 */
  private syncConnectBar() {
    const el = this.connectBarEl;
    if (!el) return;
    const presetId = activeDrawPreset();
    if (presetId && !this.routePanelVisible()) {
      // 关掉路线面板（或切到别的工具）就退出，绘制态不脱离面板偷偷留着
      this.exitRouteDrawMode();
      return;
    }
    const sketch = this.routeSketch;
    if (!sketch && !presetId) {
      if (!el.hasClass("is-hidden")) el.addClass("is-hidden");
      this.connectBarKey = "";
      return;
    }
    const p = this.hoverPlace;
    const name = p ? p.label || p.title : "";
    let key: string;
    let msg: string;
    if (sketch && presetId) {
      key = p && p.id !== sketch.from.id ? "draw-target" : "draw-drag";
      msg = p && p.id !== sketch.from.id
        ? `松手生成骨架到「${name}」· Esc 取消`
        : "绘制中：拖到另一个标点松手 · Esc 取消（不提交）";
    } else if (sketch) {
      if (p && p.id !== sketch.from.id) {
        key = "target";
        msg = `连到「${name}」`;
      } else if (p) {
        key = "source";
        msg = `「${name}」· 拖到第二个标记`;
      } else {
        key = "drag";
        msg = "拖到第二个标记上松手 · Esc 取消";
      }
    } else {
      // 绘制态：只有选了画笔才会走到这里（点击式连线入口已删）
      const preset = presetOf(routeStudioOf(this.plugin.settings), presetId!);
      key = "draw";
      msg = `绘制态「${preset.name}」· 按住标点起笔 · Esc 退出绘制`;
    }
    const cacheKey = (presetId ? "d:" : "s:") + (presetId ?? "") + key + msg;
    if (cacheKey === this.connectBarKey) return;
    this.connectBarKey = cacheKey;
    const chip = presetId
      ? sketch ? "绘制中" : "绘制态"
      : key === "target"
      ? "松手"
      : key === "source"
      ? "起点"
      : "连线";
    el.empty();
    el.createSpan({ cls: "k", text: chip });
    el.createSpan({ text: msg });
    el.removeClass("is-hidden");
  }

  /** 连线/点选模式下的候选标记：画布环 + 贴着标记的小标签。
   *  比预览卡更贴近手指——用户看一眼就知道「这一下按/松会作用在谁身上」。 */
  private drawConnectHover(ctx: CanvasRenderingContext2D) {
    if (this.stillExport) return;
    if (!(this.routeSketch || this.stopsPick || this.routeAddMode)) return;
    const p = this.hoverPlace;
    if (!p) return;
    const s = this.project(p);
    if (!s || s.visible === false) return;
    const from = this.routeSketch?.from;
    const isSource = !!(from && from.id === p.id);
    const isTarget = !!from && !isSource;
    const u = this.unit;
    const r = 12 * u;
    ctx.save();
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.lineWidth = (isTarget ? 2.4 : 1.8) * u;
    ctx.strokeStyle = isTarget ? "rgba(27,63,160,0.95)" : "rgba(27,63,160,0.7)";
    if (!isTarget) ctx.setLineDash([4 * u, 3 * u]);
    ctx.stroke();
    ctx.setLineDash([]);
    if (isTarget) {
      // 目标再加一圈外晕：一眼分清「起点」与「要连过去的点」
      ctx.beginPath();
      ctx.arc(s.x, s.y, r + 4.5 * u, 0, Math.PI * 2);
      ctx.lineWidth = 1.1 * u;
      ctx.strokeStyle = "rgba(27,63,160,0.3)";
      ctx.stroke();
    }
    const name = p.label || p.title;
    const text = isSource
      ? `起点「${name}」`
      : isTarget
      ? `松手连到「${name}」`
      : this.stopsPick
      ? `点击把「${name}」设为停靠站`
      : this.routeAddMode
      ? `点击把「${name}」加为站点`
      : `按住「${name}」起线`;
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const tw = ctx.measureText(text).width;
    const padX = 6;
    const bh = 20;
    const bx = clamp(s.x - (tw + padX * 2) / 2, 4, Math.max(4, this.w - tw - padX * 2 - 4));
    const by = Math.max(4, s.y - r - bh - 6);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.fillRect(bx, by, tw + padX * 2, bh);
    ctx.strokeStyle = "rgba(27,63,160,0.75)";
    ctx.lineWidth = 1;
    ctx.strokeRect(bx + 0.5, by + 0.5, tw + padX * 2 - 1, bh - 1);
    ctx.fillStyle = "rgba(27,63,160,0.95)";
    ctx.fillText(text, bx + padX, by + bh / 2 + 0.5);
    ctx.restore();
  }

  private buildRouteEditBar() {
    const bar = this.mapWrap.createDiv({ cls: "fy-route-editbar is-hidden" });
    this.routeEditBar = bar;
    this.routeEditNameEl = bar.createSpan({ cls: "n" });
    const lock = bar.createEl("button", { cls: "fy-route-edit-lock is-hidden", text: "🔒 挂靠图层已锁定 · 解锁" });
    lock.dataset.fyHint = "解锁挂靠图层";
    this.routeEditLockEl = lock;
    lock.onclick = () => {
      lock.blur();
      const r = this.selectedRouteObj();
      const l = r ? this.dockLayerOfRoute(r) : null;
      if (!l) return;
      l.locked = false;
      void this.plugin.saveSettings();
      this.panel?.renderLayers();
      this.dock?.refreshToolBody("routes");
      this.dock?.refreshToolBody("props");
      this.syncRouteEditBar();
      this.invalidate();
      new Notice(`图层「${l.name}」已解锁`);
    };
    this.routeEditAddEl = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 加站" });
    this.routeEditAddEl.dataset.fyHint = "在路线上加站";
    this.routeEditAddEl.onclick = () => {
      this.routeEditAddEl?.blur();
      this.toggleRouteAddMode();
    };
    this.routeEditDelEl = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删站" });
    this.routeEditDelEl.dataset.fyHint = "删除选中站点";
    this.routeEditDelEl.onclick = () => {
      this.routeEditDelEl?.blur();
      void this.deleteSelectedRouteStop();
    };
    const exit = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "退出" });
    exit.dataset.fyHint = "退出路线编辑";
    exit.onclick = () => {
      exit.blur();
      this.clearRouteSelection();
    };
    this.routeEditHintEl = bar.createSpan({ cls: "hint", text: "拖动站点改坐标 · Del 删站 · Esc 退出" });
  }

  /** 状态栏/选中变化时只改一次 DOM；播放时每帧也不会抖。 */
  private syncRouteEditBar() {
    const bar = this.routeEditBar;
    if (!bar) return;
    const r = this.selectedRouteObj();
    if (!r) {
      if (!bar.hasClass("is-hidden")) bar.addClass("is-hidden");
      this.routeEditKey = "";
      this.routeEditPath = "";
      if (!r && this.routeAddMode) {
        this.routeAddMode = false;
        this.canvas.removeClass("is-route-adding");
      }
      if (!r) this.selectedRouteStop = null;
      return;
    }
    if (this.routeEditPath !== r.path) {
      this.routeEditPath = r.path;
      this.selectedRouteStop = null;
      this.routeAddMode = false;
      this.canvas.removeClass("is-route-adding");
    }
    const slots = routeStopSlots(r);
    const key = [r.path, slots.length, this.selectedRouteStop, this.routeAddMode, this.routeAddInsertAt, r.missing, this.routeLocked(r)].join("|");
    if (key === this.routeEditKey) return;
    this.routeEditKey = key;
    bar.removeClass("is-hidden");
    bar.toggleClass("is-adding", this.routeAddMode);
    bar.toggleClass("is-locked", this.routeLocked(r));
    const missing = r.missing ? ` · 缺 ${r.missing}` : "";
    this.routeEditNameEl?.setText(`${r.name} · ${slots.length} 站${missing}`);
    const locked = this.routeLocked(r);
    this.routeEditLockEl?.toggleClass("is-hidden", !locked);
    if (this.routeEditHintEl) {
      this.routeEditHintEl.setText(
        locked
          ? "锁定期间不能拖站 / 加删站 · 点「解锁」恢复"
          : this.routeAddInsertAt != null
            ? `点击标记或空白，插到第 ${this.routeAddInsertAt + 1} 位 · Esc 取消`
            : "拖动站点改坐标 · Del 删站 · Esc 退出"
      );
    }
    if (locked && this.routeAddMode) {
      // 就地退出加站：syncRouteEditBar 里不能再调 exitRouteAddMode（它会回调回来）
      this.routeAddMode = false;
      this.routeAddInsertAt = null;
      this.canvas.removeClass("is-route-adding");
    }
    if (this.routeEditAddEl) {
      this.routeEditAddEl.setText(
        this.routeAddMode ? (this.routeAddInsertAt != null ? "取消插站" : "取消加站") : "＋ 加站"
      );
      this.routeEditAddEl.disabled = r.missing > 0 || locked;
    }
    if (this.routeEditDelEl) {
      // 选中态存的是原文停靠序号；缺失站可以删（删掉那条原文），已解析站仍要留够 2 站
      const slot = this.selectedRouteStop != null ? slots.find((s) => s.srcIndex === this.selectedRouteStop) : undefined;
      const can = !locked && !this.routeAddMode && slot != null && (slot.kind === "missing" || r.stops.length > 2);
      this.routeEditDelEl.disabled = !can;
      this.routeEditDelEl.setText(slot ? `删第 ${slot.srcIndex + 1} 站` : "删站");
    }
  }

  private toggleRouteAddMode() {
    const r = this.selectedRouteObj();
    if (!r) return;
    if (this.warnRouteLocked(r)) return;
    if (r.missing > 0) {
      new Notice("这条路线有缺站，先在笔记里修好再编辑");
      return;
    }
    this.routeAddMode = !this.routeAddMode;
    this.routeAddInsertAt = null;
    this.canvas.toggleClass("is-route-adding", this.routeAddMode);
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
    if (this.routeAddMode) new Notice("点击标记（引用站）或空白（坐标站）追加一站；Esc 取消");
  }

  /** 从属性面板「在此段插站」进来：进入加站模式，但落点是原文停靠第 at 项之前（srcIndex）。
   *  插站要同步挪逐段样式的索引，旧笔记路线做不到，先挡在面板层。 */
  private beginRouteInsertAt(at: number) {
    const r = this.selectedRouteObj();
    if (!r) return;
    if (this.warnRouteLocked(r)) return;
    if (!r.bookPath) {
      new Notice("旧「一条一篇」的路线只能尾部加站：按段插入请先整理进路线册");
      return;
    }
    if (r.missing > 0) {
      new Notice("这条路线有缺站，先在笔记里修好再编辑");
      return;
    }
    this.routeAddMode = true;
    this.routeAddInsertAt = at;
    this.canvas.addClass("is-route-adding");
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
    new Notice(`点击标记或空白，把这一站插到第 ${at + 1} 位；Esc 取消`);
  }

  private exitRouteAddMode() {
    if (!this.routeAddMode) return;
    this.routeAddMode = false;
    this.routeAddInsertAt = null;
    this.canvas.removeClass("is-route-adding");
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 加站用的标记命中：不受 aggregate tier 限制（那是普通选取/拖拽的门槛）。
   *  只尊重可见性、锁定层和球面正面。 */
  private placeAtScreenForAdd(mx: number, my: number): Place | null {
    let best: Place | null = null;
    let bestD = 13;
    for (const p of this.visiblePlaces()) {
      if (this.layerOf(p)?.locked) continue;
      const s = this.project(p);
      if (s.visible === false) continue;
      if (this.globeActive && !this.pointInGlobe(s.x, s.y)) continue;
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private stopRefValue(place: Place): string {
    const target = place.path.replace(/\.md$/i, "");
    const many = this.plugin.index.places.filter((p) => p.path === place.path).length > 1;
    return many && place.label ? `[[${target}#${place.label}]]` : `[[${target}]]`;
  }

  private async addRouteStopAt(mx: number, my: number, hit: Place | null) {
    const r = this.selectedRouteObj();
    if (!r || !this.routeAddMode) return;
    const at = this.routeAddInsertAt;
    if (r.missing > 0) {
      this.exitRouteAddMode();
      new Notice("这条路线有缺站，先在笔记里修好再加站");
      return;
    }
    let value = "";
    let label = "";
    if (hit) {
      value = this.stopRefValue(hit);
      label = hit.label || hit.title;
    } else {
      const p = this.unproject(mx, my);
      if (!p) {
        this.exitRouteAddMode();
        return;
      }
      if (this.currentWorld) {
        this.exitRouteAddMode();
        new Notice("图片世界暂不支持坐标站；请点到已有标记上");
        return;
      }
      const [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
      value = `新站${at != null ? at + 1 : routeStopSlots(r).length + 1} | ${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      label = "坐标站";
    }
    const oldCount = routeStopSlots(r).length;
    const path = r.path;
    const ok = await this.propsPanel!.addRouteStop(r, value, at != null ? "路线插站" : "路线加站", at);
    this.exitRouteAddMode();
    if (!ok) {
      new Notice("加站失败：这一站的停靠列表格式不支持编辑");
      return;
    }
    this.selectedRoutePath = path;
    // at 是原文停靠序号；追加时新站落在原文末尾（序号 = 旧行数）
    this.selectedRouteStop = at != null ? Math.min(at, oldCount) : oldCount;
    this.panel?.renderLayers();
    this.dock?.refreshToolBody("props");
    this.dock?.refreshToolBody("routes");
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
    new Notice(`${at != null ? "已插入" : "已加"}一站：${label}`);
  }

  private async deleteSelectedRouteStop() {
    const r = this.selectedRouteObj();
    const srcIndex = this.selectedRouteStop;
    if (!r || srcIndex == null) return;
    if (this.warnRouteLocked(r)) return;
    const slot = routeStopSlots(r).find((s) => s.srcIndex === srcIndex);
    if (!slot) return;
    // 缺失站不参与几何：删它就是删掉那条原文（用户主动清坏站），不增不减其它序号
    if (slot.kind !== "missing" && r.stops.length <= 2) {
      new Notice("路线至少保留 2 站");
      return;
    }
    const path = r.path;
    const name = slot.kind === "missing" ? slot.raw ?? slot.name : slot.name;
    const ok = await this.propsPanel!.removeRouteStop(r, srcIndex, "路线删站");
    if (!ok) {
      new Notice("删站失败：这一站的停靠列表格式不支持编辑");
      return;
    }
    this.selectedRoutePath = path;
    this.selectedRouteStop = null;
    this.panel?.renderLayers();
    this.dock?.refreshToolBody("props");
    this.dock?.refreshToolBody("routes");
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
    new Notice(`已删站：${name} · Ctrl+Z 可撤销`);
  }

  private beginRouteStopDrag(r: FangyuRoute, srcIndex: number, mx: number, my: number) {
    // 选中态用原文停靠序号；缺失站没有坐标，不参与地图拖动
    const st = r.stops.find((s) => s.srcIndex === srcIndex);
    if (!st) return;
    const place = st.placeId ? this.plugin.index.places.find((p) => p.id === st.placeId) : undefined;
    if (!place && this.currentWorld) {
      new Notice("图片世界暂不支持拖动坐标站");
      return;
    }
    this.selectedRoutePath = r.path;
    this.selectedRouteStop = srcIndex;
    this.routeAddMode = false;
    this.canvas.removeClass("is-route-adding");
    this.canvas.addClass("is-dragging-route-stop");
    this.routeStopDrag = {
      path: r.path,
      index: srcIndex,
      moved: false,
      inline: !place,
      start: { x: mx, y: my },
      place,
      origPlace: place ? { lat: place.lat, lng: place.lng, gLat: place.gLat, gLng: place.gLng } : undefined,
    };
    this.syncRouteEditBar();
    this.invalidate();
  }

  private moveRouteStop(mx: number, my: number) {
    const d = this.routeStopDrag;
    if (!d) return;
    if (!d.moved && Math.hypot(mx - d.start.x, my - d.start.y) < 2.5) return;
    const p = this.unproject(mx, my);
    if (!p) return;
    const r = this.plugin.index.routes.find((x) => x.path === d.path);
    const st = r?.stops.find((s) => s.srcIndex === d.index);
    if (!r || !st) return;
    let wLat = p.lat;
    let wLng = p.lng;
    if (!this.currentWorld) [wLng, wLat] = gcj02ToWgs84(p.lng, p.lat);
    d.moved = true;
    d.finalG = { lat: p.lat, lng: p.lng };
    d.finalW = { lat: wLat, lng: wLng };
    if (!d.place) {
      st.gLat = p.lat;
      st.gLng = p.lng;
      st.lat = wLat;
      st.lng = wLng;
    } else {
      // 引用站：拖动的是「那个地点」；所有引用同一地点的路线站一起预览
      const place = d.place;
      place.lat = wLat;
      place.lng = wLng;
      place.gLat = p.lat;
      place.gLng = p.lng;
      for (const route of this.plugin.index.routes) {
        for (const s of route.stops) {
          if (s.placeId !== place.id) continue;
          s.lat = wLat;
          s.lng = wLng;
          s.gLat = p.lat;
          s.gLng = p.lng;
        }
      }
    }
    this.invalidate();
  }

  private async endRouteStopDrag() {
    const d = this.routeStopDrag;
    if (!d) return;
    this.routeStopDrag = null;
    this.canvas.removeClass("is-dragging-route-stop");
    if (!d.moved) {
      this.syncRouteEditBar();
      this.invalidate();
      return;
    }
    if (!d.place) {
      const r = this.plugin.index.routes.find((x) => x.path === d.path);
      const st = r?.stops.find((s) => s.srcIndex === d.index);
      if (!r || !st) return;
      const lat = st.lat;
      const lng = st.lng;
      // d.index 是原文停靠序号：只改内联坐标那一行
      const ok = await this.propsPanel!.updateRouteStopCoord(r, d.index, lat, lng, "移动路线站");
      if (!ok) {
        await this.plugin.rebuildIndex();
        new Notice("移动失败：这一站不是内联坐标写法，或路线册格式不支持");
      }
      this.selectedRoutePath = d.path;
      this.selectedRouteStop = d.index;
      this.dock?.refreshToolBody("routes");
      this.syncRouteEditBar();
      this.updateStatus(true);
      this.invalidate();
      return;
    }
    // 引用站：先把内存恢复成拖动前的值，让 commitPlaceCoord 的撤销记录拿到正确 before
    const place = d.place;
    if (d.origPlace) {
      place.lat = d.origPlace.lat;
      place.lng = d.origPlace.lng;
      place.gLat = d.origPlace.gLat;
      place.gLng = d.origPlace.gLng;
    }
    if (!d.finalG) return;
    await this.commitPlaceCoord(place, d.finalG.lat, d.finalG.lng);
    await this.plugin.rebuildIndex();
    const route = this.plugin.index.routes.find((x) => x.path === d.path);
    if (!route) {
      this.clearRouteSelection();
      return;
    }
    this.selected = null;
    this.interaction!.select(null);
    this.focusRoutePath(route);
    this.selectedRouteStop = d.index;
    this.syncRouteEditBar();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 选中路线的完整高亮 + 站点手柄；只在屏幕上画，不进导出。 */
  private drawRouteEditOverlay(ctx: CanvasRenderingContext2D) {
    if (this.stillExport) return;
    const r = this.selectedRouteObj();
    if (!r) return;
    const pts = this.routeScreenPoints(r);
    if (pts.length < 2) return;
    const color = this.routeColor(r);
    const locked = this.routeLocked(r);
    ctx.save();
    if (this.globeActive) {
      ctx.beginPath();
      ctx.arc(this.w / 2, this.h / 2, globeRadius(this.zoom), 0, Math.PI * 2);
      ctx.clip();
    }
    // 衬底 + 虚线高亮：线本身不变色，只加一层选中光
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    ctx.strokeStyle = this.hexA(color, 0.16);
    ctx.lineWidth = r.width + 11;
    ctx.stroke();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = this.hexA(color, 0.85);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);

    // 锁定层不给手柄：看起来能拖却拖不动，比不画更糟
    if (locked) {
      ctx.restore();
      return;
    }
    r.stops.forEach((st) => {
      const p = this.project(st);
      if (p.visible === false) return;
      if (this.globeActive && !this.pointInGlobe(p.x, p.y)) return;
      const selected = this.selectedRouteStop === st.srcIndex;
      const size = selected ? 7 : 5.2;
      ctx.beginPath();
      if (st.placeId) ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      else ctx.rect(p.x - size, p.y - size, size * 2, size * 2);
      ctx.fillStyle = selected ? color : "rgba(255,255,255,0.96)";
      ctx.strokeStyle = selected ? "#ffffff" : color;
      ctx.lineWidth = selected ? 2 : 1.5;
      ctx.fill();
      ctx.stroke();
      if (selected) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }
      ctx.font = "9px 'JetBrains Mono', ui-monospace, Consolas, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillStyle = this.hexA(color, 0.9);
      ctx.fillText(String(st.srcIndex + 1), p.x + 8, p.y - 7);
    });
    ctx.restore();
  }

  private renderPreviewEmpty() {
    this.interaction!.renderPreviewEmpty();
  }

  private renderPreview(p: Place) {
    return this.interaction!.renderPreview(p);
  }

  /** 预览卡每帧重贴：DOM 与定位逻辑在交互模块，绘制循环只负责触发 */
  private syncCardPosition() {
    // draw() 会在 onLoad 的早期就被触发（演出台 setVisible -> refresh -> invalidate），
    // 那时 interaction 还没构造；这里断言炸掉会让整个视图停在半加载状态：
    // 没有画布上下文、没有工具坞，地图就是一片空白。
    this.interaction?.syncCardPosition();
  }

  // ---------- 编辑 ----------

  private openNewPlaceModal(lat: number, lng: number) {
    // 右键已经带了位置：进同一套三步流程，位置作为候选（仍然零写入，确认才落盘）
    this.startNewPlaceFlow({ seed: { lng, lat } });
  }

  /** 新建标点弹窗的「分组」选项与预选值：两者只从设置里的层栈取，没有层栈才回落
   *  旧的分组名。预选值保证在这份列表里——否则用户会看到一个下拉里选不到的当前值。 */
  newPlaceLayerChoices(): { names: string[]; pick: string } {
    const named = this.plugin.settings.layers.map((l) => l.name.trim()).filter(Boolean);
    const names = named.length ? named : this.plugin.index.stats.layers.map((l) => l.name);
    const want = (this.plugin.settings.defaultLayer || "").trim();
    return { names, pick: want && names.includes(want) ? want : names[0] || want || "未分类" };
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
    // 普通图志用显式 defaultFolder（空串 = 库根）；系统全库图志沿用插件新建目录。
    const folder = (
      this.plugin.index.atlas
        ? this.plugin.index.atlas.defaultFolder ?? this.plugin.settings.newNoteFolder ?? "地图场景"
        : this.plugin.index.scope?.folder || this.plugin.settings.newNoteFolder || "地图场景"
    ).replace(/\/$/, "");
    const safe = safeNoteName(d.name, { max: 60, fallback: "未命名地点" });

    const coord = this.currentWorld
      ? `${((lngToWorldX(lng, 0) / TILE) * 100).toFixed(1)}%, ${((latToWorldY(lat, 0) / TILE) * 100).toFixed(1)}%`
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const lines = placeNoteLines({
      layer: d.layer,
      coord,
      world: this.currentWorld || undefined,
      hierarchy: d.hierarchy,
      exists: d.exists,
      icon: d.icon,
    });

    // 写盘失败必须出声：createNote 同名不覆盖会返回 false；两轮之间可能有并发抢名。
    let path = "";
    try {
      await ensureFolder(this.app, folder);
      for (let attempt = 0; attempt < 2 && !path; attempt++) {
        const candidate = await uniqueNotePath((p) => this.app.vault.adapter.exists(p), folder, safe);
        if (await createNote(this.app, candidate, lines.join("\n"))) path = candidate;
      }
    } catch (e) {
      new Notice(`方舆：新建失败——${(e as Error)?.message || String(e)}`, 6000);
      return "";
    }
    if (!path) {
      new Notice(`方舆：新建失败——「${folder}」下的同名笔记已存在，未覆盖`, 6000);
      return "";
    }

    // 新笔记收进目标层 + 重建 + 选中：与「已有笔记注入」共用同一段收尾。
    // 图数据模式先把点补进 earth.yaml，否则重建时它不在图数据里，仍会回退笔记。
    if (this.plugin.settings.useEarthData === true && !this.currentWorld) {
      if (!(await this.syncNewPlaceToEarth(path, lat, lng, d))) {
        new Notice("方舆：图数据没写进去，本次先以笔记字段兜底；可用「图数据：把缺失的标点补进 earth.yaml」补上", 9000);
      }
    }
    return this.finishPlace(path, d.layer, true);
  }

  /** 新标点 / 已有笔记注入的共用收尾：补成员表 → 重建索引 → 选中并飞过去。
   *  只有 members 制的层需要补（规则型层由规则自己收）；含「弹窗里当场新建」的层。 */
  private async finishPlace(path: string, layerName: string, created: boolean): Promise<string> {
    this.plugin.touchRecentNote(path);
    if (!(await this.plugin.addAtlasMember("place", path))) {
      new Notice("方舆：笔记已写入，但图志素材成员保存失败；请检查「方舆/图志.yaml」", 9000);
    }
    const layer = this.ensureLayerNamed(layerName);
    const f = (layer?.filter ?? {}) as { type?: string; tag?: string; dir?: string };
    const membersBased = !!layer && !f.type && !f.tag && !f.dir;
    const membershipChanged = !!layer && membersBased && !(layer.members ?? []).includes(path);
    if (membershipChanged) {
      layer!.members = [...(layer!.members ?? []), path];
      // 先落盘：即使后面的重建失败，成员表也已经保住，下次重建就能归层。
      void this.plugin.saveSettings();
    }

    try {
      await new Promise((r) => window.setTimeout(r, 260));
      await this.plugin.rebuildIndex();
      if (membershipChanged) this.afterLayerMembershipChange();
    } catch (e) {
      new Notice(`方舆：${created ? "笔记已创建" : "笔记已写入"}，但地图刷新失败——${(e as Error)?.message || String(e)}`, 6000);
      this.clearPendingSpot();
      return path;
    }

    this.clearPendingSpot();
    const places = this.plugin.index.places.filter((p) => p.path === path);
    const hit = created ? places[0] : places[places.length - 1];
    if (hit) {
      this.select(hit);
      this.animateTo({ lng: hit.gLng, lat: hit.gLat }, Math.max(this.zoom, 12), 320);
      new Notice((created ? "已创建：" : "已收录：") + path);
    } else {
      new Notice(
        created
          ? `方舆：笔记已创建，但索引暂未收录——${path}（稍后会自动重建）`
          : `方舆：笔记已写入，但它不在当前图志范围内，地图暂时收不进来——${path}`,
        6000
      );
    }
    return path;
  }

  /* ── 新建标点三步流程（来源 → 地图候选点 → 确认落盘） ───────────────── */

  /** 三个入口（地图右键、分组页 file-plus、分组行右键）都走这里。
   *  右键已经带了位置时用 seed：跳过点选，但候选点仍画出来、确认前零写入。 */
  startNewPlaceFlow(opts: { defaultLayer?: string; seed?: { lng: number; lat: number } } = {}) {
    // 右键/工具坞已经带了位置：先画候选点（仍未落盘），再走「选来源 → 确认」
    if (opts.seed) {
      this.pendingSpot = { lng: opts.seed.lng, lat: opts.seed.lat };
      this.invalidate();
    }
    startNewPlaceFlow(this.newPlaceFlowHost(), opts);
  }

  private newPlaceFlowHost(): NewPlaceFlowHost {
    const v = this;
    return {
      app: v.app,
      layerNames: () => v.newPlaceLayerChoices().names,
      defaultLayer: () => v.newPlaceLayerChoices().pick,
      hierarchyLevels: () => v.hierarchyLevels(),
      recentMode: () => v.plugin.settings.newPlaceRecentMode ?? "mixed",
      recentRecords: () => v.plugin.settings.newPlaceRecentNotes ?? [],
      scopePaths: () =>
        v.plugin.index.atlas?.source === "library" ? null : v.plugin.index.atlas?.scopePaths ?? null,
      touchRecentNote: (path) => v.plugin.touchRecentNote(path),
      iconOpts: () => v.propsPanel!.iconOptsForModal(),
      noteInfo: (file) => {
        const places = v.plugin.index.allPlaces.filter(
          (p) => p.path === file.path && (p.world || "") === (v.currentWorld || "")
        );
        const fm = (v.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
        return {
          title: file.basename,
          placeCount: places.length,
          hasTopCoord: places.some((p) => p.source.field === "coord"),
          layer: String(fm["图层"] ?? fm["分组"] ?? "").trim(),
        };
      },
      pickMapPoint: (hint, onPoint) => v.pickMapPoint(hint, onPoint),
      clearPending: () => v.clearPendingSpot(),
      createPlace: (lat, lng, d) => v.createPlace(lat, lng, d),
      injectPlace: (file, lat, lng, d, replace) => v.injectPlaceIntoNote(file, lat, lng, d, replace),
      // 迁移复用拖动坐标那条写回链：只改坐标，保留撤销与图数据真源，不碰其它字段。
      migratePlace: async (file, lat, lng) => {
        const places = v.plugin.index.allPlaces.filter(
          (p) => p.path === file.path && (p.world || "") === (v.currentWorld || "")
        );
        const target = places.find((p) => p.source.field === "coord") ?? places[places.length - 1];
        if (!target) {
          new Notice("方舆：找不到可迁移的坐标行，未写入", 6000);
          v.clearPendingSpot();
          return false;
        }
        await v.commitPlaceCoord(target, lat, lng);
        v.clearPendingSpot();
        return true;
      },
    };
  }

  /** 进入地图点选：选中的一瞬间只把坐标记成候选（并画出来），不写任何东西。
   *  点选模式的公共退出（Esc）仍由 propsPanel.exitMapPick 处理。 */
  private pickMapPoint(hint: string, onPoint: (lng: number, lat: number) => void) {
    this.clearPendingSpot();
    this.propsPanel!.exitMapPick();
    this.mapPick = {
      hint,
      cb: (lng, lat) => {
        this.pendingSpot = { lng, lat };
        this.invalidate();
        onPoint(lng, lat);
      },
    };
    this.mapPickBarEl?.remove();
    const bar = this.dock!.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    bar.createSpan({ text: `${hint} · 点击地图 · Esc 取消` });
    const cancel = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => {
      this.propsPanel!.exitMapPick();
      this.clearPendingSpot();
    };
    this.mapPickBarEl = bar;
    this.canvas.addClass("is-picking");
    this.updateStatus(true);
  }

  private clearPendingSpot() {
    if (!this.pendingSpot) return;
    this.pendingSpot = null;
    this.invalidate();
  }

  /** 候选点：一颗空心环 + 十字，画在点层之上；不进索引、不写盘 */
  private drawPendingSpot(ctx: CanvasRenderingContext2D) {
    if (!this.pendingSpot || this.stillExport) return;
    const { lng, lat } = this.pendingSpot;
    const s = this.currentWorld
      ? this.project({ gLng: lng, gLat: lat })
      : this.project({ gLng: wgs84ToGcj02(lng, lat)[0], gLat: wgs84ToGcj02(lng, lat)[1] });
    if (s.visible === false) return;
    const r = 9 * this.unit;
    ctx.save();
    ctx.strokeStyle = "#e0574c";
    ctx.lineWidth = 2 * this.unit;
    ctx.beginPath();
    ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - r * 1.6, s.y);
    ctx.lineTo(s.x - r * 0.5, s.y);
    ctx.moveTo(s.x + r * 0.5, s.y);
    ctx.lineTo(s.x + r * 1.6, s.y);
    ctx.moveTo(s.x, s.y - r * 1.6);
    ctx.lineTo(s.x, s.y - r * 0.5);
    ctx.moveTo(s.x, s.y + r * 0.5);
    ctx.lineTo(s.x, s.y + r * 1.6);
    ctx.stroke();
    ctx.restore();
  }

  /** 把坐标/图层等缺字段注入一篇已有笔记，再走共用收尾 */
  private async injectPlaceIntoNote(
    file: TFile,
    lat: number,
    lng: number,
    d: NewPlaceData,
    replace: boolean
  ): Promise<boolean> {
    const places = this.plugin.index.allPlaces.filter(
      (p) => p.path === file.path && (p.world || "") === (this.currentWorld || "")
    );
    const target = places.find((p) => p.source.field === "coord") ?? places[places.length - 1];
    if (replace && !target) {
      new Notice("方舆：找不到可覆盖的坐标行，未写入", 6000);
      return false;
    }

    const pct = { x: lngToWorldX(lng, 0) / TILE, y: latToWorldY(lat, 0) / TILE };
    const coord = this.currentWorld
      ? `${(pct.x * 100).toFixed(1)}%, ${(pct.y * 100).toFixed(1)}%`
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const fm = (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
    // 按原文判断键在不在：metadataCache 可能是旧值，靠它决定「缺不缺」会写出重复键
    const topHas = (text: string, keys: string[]) =>
      keys.some((k) => new RegExp(`^${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:：]`, "m").test(text));
    let coordWritten = false;
    let rewriteFailed = false;
    let outcome: PatchOutcome | null = null;

    try {
      outcome = await patchNote(this.app, file.path, (raw) => {
        let next = raw;
        if (replace && target) {
          const r = rewriteCoord(next, target, lat, lng, this.currentWorld ? pct : undefined);
          if (r == null) {
            rewriteFailed = true;
            return raw;
          }
          next = r;
          coordWritten = true;
        } else if (this.currentWorld) {
          // 显式导入到图片图志：写「世界 + 位置」，不碰笔记原来的地球坐标。
          next = setTopField(next, ["世界"], this.currentWorld);
          next = setTopField(next, ["位置"], coord);
          coordWritten = true;
        } else if (!topHas(next, ["坐标", "经纬度"])) {
          next = setTopField(next, ["坐标"], coord);
          coordWritten = true;
        }
        if (!topHas(next, ["图层", "分组", "group", "类别", "layer", "category"])) {
          next = setTopField(next, ["图层"], d.layer);
        }
        if (!topHas(next, ["层级"]) && d.hierarchy) next = setTopField(next, ["层级"], d.hierarchy);
        if (!topHas(next, ["存在"]) && d.exists) next = setTopField(next, ["存在"], d.exists);
        if (!topHas(next, ["图标"]) && d.icon) next = setTopField(next, ["图标"], d.icon);
        // `预览:` 不再写（老笔记里的照旧能读，不做迁移）
        return next;
      });
    } catch (e) {
      new Notice(`方舆：写入失败——${(e as Error)?.message || String(e)}`, 6000);
      return false;
    }

    // 写盘事务自己报的失败原因比「没有可写字段」准确得多
    if (!outcome.ok) {
      new Notice("方舆：写入失败——笔记文件不存在或已被删除", 6000);
      return false;
    }
    if (rewriteFailed) {
      new Notice("方舆：找不到可覆盖的坐标行，未写入", 6000);
      this.clearPendingSpot();
      return false;
    }
    if (!coordWritten) {
      new Notice("方舆：这篇笔记已有坐标与图层，没有可写入的新字段", 6000);
      this.clearPendingSpot();
      return false;
    }
    const layer = String(fm["图层"] ?? fm["分组"] ?? d.layer).trim() || d.layer;
    // 图数据模式：笔记里的旧字段仍写（兜底），同时把点补进 earth.yaml。
    // 一篇笔记多个点时 earth 的 note 唯一键装不下，明确跳过并提示。
    if (this.plugin.settings.useEarthData === true && !this.currentWorld) {
      if (places.length > 1) {
        new Notice("方舆：这篇笔记有多个点，图数据一个笔记只能放一个点；本次继续以笔记为准", 8000);
      } else if (!(await this.syncNewPlaceToEarth(file.path, lat, lng, d))) {
        new Notice("方舆：图数据没写进去，本次先以笔记字段兜底；可用「图数据：把缺失的标点补进 earth.yaml」补上", 9000);
      }
    }
    await this.finishPlace(file.path, layer, false);
    return true;
  }

  /** 新建 / 注入后把点同步进 earth.yaml：没有就追加，有就更新 at / 图层 / 层级 / 年代 / 图标。
   *  `lat/lng` 是地图显示坐标（GCJ-02），图数据层由 earthPointForNewPlace 转 WGS-84。 */
  private async syncNewPlaceToEarth(
    path: string,
    lat: number,
    lng: number,
    d: NewPlaceData
  ): Promise<boolean> {
    const snap = this.plugin.index.earthSnapshot;
    if (!snap) return false;
    const doc = parseEarthBody(snap.text);
    const ids = (Array.isArray(doc.points) ? doc.points : [])
      .map((p) => (typeof p?.id === "string" ? p.id : ""))
      .filter(Boolean);
    const point = earthPointForNewPlace({
      path,
      lat,
      lng,
      layer: d.layer,
      hierarchy: d.hierarchy,
      exists: d.exists,
      icon: d.icon,
      existingIds: ids,
    });
    const res = await ensureEarthPointForNote(
      this.app,
      {
        note: path,
        point,
        // 已有点只更新用户这次明确填了的字段，避免把原有年代 / 层级 / 样式清空。
        fields: {
          at: point.at,
          ...(d.layer ? { group: d.layer } : {}),
          ...(d.hierarchy ? { where: d.hierarchy } : {}),
          ...(d.exists ? { span: point.span } : {}),
          ...(d.icon ? { look: point.look } : {}),
        },
      },
      snap
    );
    if (!res.snapshot) return false;
    this.plugin.index.earthSnapshot = res.snapshot;
    return true;
  }


  /** 命令面板用：在真实地理与自定义世界之间轮换 */
  cycleWorld() {
    if (this.plugin.index.atlasWorld || this.plugin.index.atlas?.source === "library") return;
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
    if (this.plugin.index.atlasWorld && id !== this.plugin.index.atlasWorld.id) return;
    if (this.plugin.index.atlas?.source === "library" && id !== "") return;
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

  /** 加载本地地形晕渲图层；失败返回 false，由调用方退回简图。 */
  private async ensureTerrain(): Promise<boolean> {
    if (this.terrainLayers?.length) return true;
    if (this.terrainLoading) return this.terrainLoading;
    this.terrainLoading = (async () => {
      try {
        const dir = `${this.app.vault.configDir}/plugins/fangyu/data/terrain`;
        const raw = await this.app.vault.adapter.read(`${dir}/layers.json`);
        const set: unknown = JSON.parse(raw);
        if (!isTerrainSetMeta(set)) throw new Error("layers.json 结构不对");
        const loaded: TerrainLayer[] = [];
        for (const meta of set.layers) {
          const buf = await this.app.vault.adapter.readBinary(`${dir}/${meta.file}`);
          const image = await createImageBitmap(new Blob([buf], { type: "image/webp" }));
          loaded.push(
            meta.wrap
              ? { id: `base:${meta.file}`, image, meta, alpha: 0.95, composite: "multiply" }
              : { id: `base:${meta.file}`, image, meta, alpha: 0.92, composite: "source-over" }
          );
        }
        this.terrainLayers = loaded;
        void this.ensureTerrainTiles();
        void this.ensureTerrainCube();
        return true;
      } catch (e) {
        console.warn("[fangyu] 地形数据加载失败", e);
        this.terrainLayers = null;
        return false;
      } finally {
        this.terrainLoading = null;
        this.invalidate();
      }
    })();
    return this.terrainLoading;
  }

  /** Cube 地形：六面体投影，南极中心只加载 -Y 面，不再同时抢一圈 Mercator 扇区。 */
  private async ensureTerrainCube(): Promise<void> {
    if (this.terrainCube) return;
    if (this.terrainCubeFailed) return;
    if (this.terrainCubeLoading) return this.terrainCubeLoading;
    const gen = ++this.terrainCubeGen;
    this.terrainCubeLoading = (async () => {
      const dir = `${this.app.vault.configDir}/plugins/fangyu/data/terrain`;
      try {
        const raw = await this.app.vault.adapter.read(`${dir}/cube.json`);
        const doc: unknown = JSON.parse(raw);
        if (!isCubeManifest(doc)) throw new Error("cube.json 结构不对");
        if (gen !== this.terrainCubeGen) return;
        this.terrainCube = new CubeTerrainStore(dir, {
          readBinary: (p) => this.app.vault.adapter.readBinary(p),
          invalidate: () => this.invalidate(),
          onEvict: (id) => releaseTerrainGLTile(id),
        });
        this.terrainCube.setManifest(doc);
        this.terrainTileGen++;
        this.terrainTiles?.clear();
        this.terrainTiles = null;
        this.terrainTileLoading = null;
        this.invalidate();
      } catch (e) {
        console.warn("[fangyu] Cube 地形清单缺失或损坏，保持旧地形", e);
        this.terrainCubeFailed = true;
      }
    })();
    try {
      await this.terrainCubeLoading;
    } finally {
      this.terrainCubeLoading = null;
    }
  }

  private clearBaseTerrainImages(): void {
    for (const layer of this.terrainLayers ?? []) {
      if (layer.id) releaseTerrainGLBase(layer.id);
      try { (layer.image as ImageBitmap).close?.(); } catch { /* 已关闭 */ }
    }
    this.terrainLayers = null;
  }

  /** 读取地形分块清单（内置 + 用户安装包）；失败时静默只用现有三档。 */
  private async ensureTerrainTiles(): Promise<void> {
    if (this.terrainTiles) return;
    if (this.terrainTileLoading) return this.terrainTileLoading;
    const gen = ++this.terrainTileGen;
    this.terrainTileLoading = (async () => {
      const dir = `${this.app.vault.configDir}/plugins/fangyu/data/terrain`;
      const sources: TerrainTileSource[] = [];
      try {
        const raw = await this.app.vault.adapter.read(`${dir}/tiles.json`);
        const doc: unknown = JSON.parse(raw);
        if (!isTerrainTileSet(doc)) throw new Error("tiles.json 结构不对");
        const tiles = this.terrainCubeActive
          ? doc.tiles.filter((t) => {
              const group = String((t as typeof t & { group?: string }).group || "");
              return !group.startsWith("world-z") || group === "world-z7" || group.startsWith("world-z8");
            })
          : doc.tiles;
        sources.push({ dir, tiles });
      } catch (e) {
        console.warn("[fangyu] 地形分块清单缺失或损坏，保持现有三档", e);
      }
      try {
        sources.push(...(await terrainPackSources(this.app)));
      } catch (e) {
        console.warn("[fangyu] 读取已安装地形包失败", e);
      }
      if (gen !== this.terrainTileGen) return;
      this.terrainTiles = new TerrainTileStore({
        readBinary: (p) => this.app.vault.adapter.readBinary(p),
        invalidate: () => this.invalidate(),
        onEvict: (id) => releaseTerrainGLTile(id),
      });
      this.terrainTiles.setSources(sources);
      // 清单读完要再画一帧，否则这一帧停在「有 refs、没加载」的状态
      this.invalidate();
    })();
    try {
      await this.terrainTileLoading;
    } finally {
      this.terrainTileLoading = null;
    }
  }

  /** 每帧按球面相机刷新可见瓦片；加载完成会 invalidate 下一帧补画。 */
  private syncTerrainTiles(): void {
    if (this.plugin.settings.terrainRelief === false || this.plugin.settings.terrainTiles === false) return;
    if (this.basemap !== "outline" || this.currentWorld) return;
    if (this.globeActive) {
      if (!this.terrainCube) void this.ensureTerrainCube();
      else this.terrainCube.sync(this.globeCam());
    }
    const cubeActive = this.globeActive && (this.terrainCube?.hasBaseCoverage() ?? false);
    if (cubeActive !== this.terrainCubeActive) {
      this.terrainCubeActive = cubeActive;
      this.terrainTileGen++;
      this.terrainTiles?.clear();
      this.terrainTiles = null;
      this.terrainTileLoading = null;
    }
    if (!this.terrainTiles) {
      void this.ensureTerrainTiles();
      return;
    }
    // preferPxPerDeg 必须和 terrainSet() 的 pick 同源：队列里先加载的那层，
    // 就是这一帧真正要画的那层，否则拖动时它永远慢半拍。
    this.terrainTiles.sync(
      this.globeCam(),
      this.w,
      this.h,
      !this.rotating,
      this.screenPxPerDeg() * 0.85,
      cubeActive ? new Set(["world-z7", "china-z9"]) : undefined
    );
  }

  /** 安装/卸载地形包后：丢掉全部瓦片与 GL 纹理，下一帧按新清单重读。 */
  refreshTerrainTiles(): void {
    this.terrainTileGen++;
    this.terrainTiles?.clear();
    this.terrainTiles = null;
    this.terrainTileLoading = null;
    this.terrainCubeGen++;
    this.terrainCube?.clear();
    this.terrainCube = null;
    this.terrainCubeLoading = null;
    this.terrainCubeActive = false;
    this.terrainCubeFailed = false;
    this.invalidate();
  }

  /** 调试：把历史年份直接拨到某一年（截图验证用）。 */
  debugSetYear(year: number): void {
    const pack = this.historyPackNow();
    if (!pack) return;
    this.historyYears[pack.id] = year;
    this.invalidate();
  }

  /** 调试：直接跳到指定经纬/缩放（截图定位用，命令里触发）。 */
  debugJump(lng: number, lat: number, zoom: number): void {
    this.setCenter({ lng, lat });
    this.zoom = Math.max(1, Math.min(14, zoom));
    this.invalidate();
  }

  /** 屏幕每度对应多少像素：平面按 Mercator，球面按可见半球直径。 */
  private screenPxPerDeg(): number {
    if (this.globeActive) {
      const cam = this.globeCam();
      return (2 * globeRadius(cam.zoom)) / 180 * projectionScale(1, cam.perspective ?? 0);
    }
    return (256 * Math.pow(2, this.zoom)) / 360;
  }

  /** 图层自身的像素密度（px/度）：宽 ÷ 经度跨度，与瓦片选档共用。 */
  private layerPxPerDeg(l: TerrainLayer): number {
    return terrainDensity(l.meta);
  }

  /** 当前主题下的地形图层。
   *
   *  不按写死的 minZoom/maxZoom 分档（那正是「阶梯」的来源），改成按密度自动匹配：
   *  ① 全球打底层（wrap）永远留，负责海洋、极地与最低缩放的底色；
   *  ② 其余层按**自身像素密度**分组，挑「刚好不低于屏幕需求」的那一组；
   *  ③ 同一密度里瓦片优先于整层（瓦片按视锥懒加载，覆盖更广、不会整块出现）；
   *  ④ 过采样超过 10 倍就不用细节层——那是球很小的时候，world 打底已够。
   */
  private terrainSet(): GlobeTerrainLayer[] | null {
    const theme = paletteTheme();
    const factor = theme === "classic" ? 0.94 : 0.46;
    const strength = this.plugin.settings.terrainStrength ?? "normal";
    const mul = strength === "soft" ? 0.78 : strength === "strong" ? 1.28 : 1;
    const comfort = terrainComfortFactor(this.zoom);
    const legacyTiles = this.plugin.settings.terrainTiles === false ? [] : this.terrainTiles?.loadedLayers() ?? [];

    if (this.globeActive && this.terrainCube?.hasBaseCoverage()) {
      const cube = this.terrainCube.loadedLayers(this.globeCam());
      const regional = legacyTiles.filter((l) => {
        const group = String(l.meta.group ?? "");
        return group === "world-z7" || group.startsWith("world-z8") || group.startsWith("china-z") || !!l.meta.pack;
      });
      return [...cube, ...regional].map((l) => {
        if ("face" in l.meta) return { ...l, alpha: 1 };
        const fade = "version" in l.meta && l.meta.tile ? tileFade(this.zoom, l.meta) : 1;
        return {
          ...l,
          alpha: Math.max(0, Math.min(1, 0.92 * mul * fade * comfort)),
        };
      });
    }

    const base = this.terrainLayers ?? [];
    if (!base.length && !legacyTiles.length) return null;
    const all = [...base, ...legacyTiles];
    const globals = all.filter((l) => l.meta.wrap);

    // 屏幕需求（留 15% 余量，避免正好卡在门槛上来回跳）
    const need = this.screenPxPerDeg() * 0.85;
    const groups = new Map<number, TerrainLayer[]>();
    for (const l of all) {
      if (l.meta.wrap) continue;
      const d = this.layerPxPerDeg(l);
      if (d <= 0) continue;
      const arr = groups.get(d);
      if (arr) arr.push(l);
      else groups.set(d, [l]);
    }
    // 同密度里瓦片优先：有了全球瓦片，亚洲 relief / 中国补丁这类整层就不必再叠
    for (const [d, arr] of groups) {
      if (arr.some((l) => l.meta.tile)) groups.set(d, arr.filter((l) => l.meta.tile));
    }

    const pick = pickTerrainDensity(need, groups.keys());
    const detail = pick != null ? groups.get(pick) ?? [] : [];

    return [...globals, ...detail].map((l) => {
      if (l.meta.tile) {
        return { ...l, alpha: Math.max(0, Math.min(1, 0.92 * mul * tileFade(this.zoom, l.meta) * comfort)) };
      }
      const themeFactor = l.meta.wrap ? factor : 1;
      return {
        ...l,
        alpha: Math.max(0, Math.min(1, (l.alpha ?? 0.6) * themeFactor * mul * comfort)),
      };
    });
  }

  /** 诊断：当前缩放实际参与绘制的地形层（排查补丁不生效）。 */
  debugTerrain(): unknown {
    return {
      zoom: this.zoom,
      cube: this.terrainCube?.debug() ?? null,
      tiles: this.terrainTiles?.debug() ?? null,
      loaded: (this.terrainLayers ?? []).map((l) => ({
        file: (l.meta as unknown as { file?: string }).file ?? null,
        zoom: l.meta.zoom,
        minZoom: l.meta.minZoom ?? null,
        alpha: l.alpha ?? null,
      })),
      active: (this.terrainSet() ?? []).map((l) => ({
        file: "file" in l.meta ? l.meta.file : null,
        face: "face" in l.meta ? l.meta.face : null,
        size: "size" in l.meta ? l.meta.size : null,
        zoom: "zoom" in l.meta ? l.meta.zoom : null,
        minZoom: l.meta.minZoom ?? null,
        alpha: l.alpha ?? null,
        composite: l.composite ?? null,
      })),
    };
  }

  private disableTerrain(msg: string): void {
    this.terrainOnLast = false;
    this.plugin.settings.terrainRelief = false;
    void this.plugin.saveSettings();
    this.clearBaseTerrainImages();
    this.refreshTerrainTiles();
    new Notice(`方舆：${msg}`);
    this.invalidate();
  }

  /** 加载历史政区包：中国 + 世界，任一成功即可用。失败返回 false。 */
  private async ensureHistory(): Promise<boolean> {
    if (this.historyPacks.cn || this.historyPacks.world) return true;
    if (this.historyFailed) return false;
    if (this.historyLoading) return this.historyLoading;
    this.historyLoading = (async () => {
      const dir = `${this.app.vault.configDir}/plugins/fangyu/data/history`;
      const files: Array<[string, string]> = [
        ["cn", "china.json"],
        ["world", "world.json"],
      ];
      const missing: string[] = [];
      for (const [key, file] of files) {
        try {
          const raw = await this.app.vault.adapter.read(`${dir}/${file}`);
          const doc: unknown = JSON.parse(raw);
          if (!isHistoryPack(doc)) throw new Error("结构不对");
          this.historyPacks[key] = doc;
          if (this.historyYears[doc.id] == null) this.historyYears[doc.id] = doc.defaultYear;
        } catch (e) {
          missing.push(file);
          console.warn(`[fangyu] 历史政区包 ${file} 加载失败`, e);
        }
      }
      this.historyMissing = missing;
      const ok = !!this.historyPacks.cn || !!this.historyPacks.world;
      if (!ok) this.historyFailed = true;
      else if (missing.length) console.warn("[fangyu] 历史政区包部分缺失", missing);
      return ok;
    })();
    try {
      return await this.historyLoading;
    } finally {
      this.historyLoading = null;
      this.invalidate();
      this.updateStatus(true);
    }
  }

  /** 当前视野应使用中国包还是世界包。 */
  private historyScopeNow(): HistoryScope {
    const mode = this.plugin.settings.historyScope ?? "auto";
    if (mode === "cn" || mode === "world") return mode;
    if (this.zoom <= 2.4) return "world";
    const b = this.historyPacks.cn?.bounds ?? { west: 70, east: 135, south: 15, north: 55 };
    return this.center.lng >= b.west &&
      this.center.lng <= b.east &&
      this.center.lat >= b.south &&
      this.center.lat <= b.north
      ? "cn"
      : "world";
  }

  /** 当前范围对应的历史包；历史层关时返回 null。 */
  private historyPackNow(): HistoryPack | null {
    if (!this.plugin.settings.historyLayer) return null;
    if (!this.historyPacks.cn && !this.historyPacks.world) {
      void this.ensureHistory();
      return null;
    }
    const scope = this.historyScopeNow();
    const pack = this.historyPacks[scope] ?? this.historyPacks.cn ?? this.historyPacks.world ?? null;
    if (pack && this.historyYears[pack.id] == null) this.historyYears[pack.id] = pack.defaultYear;
    return pack;
  }

  private historyYearOf(pack: HistoryPack): number {
    let y = this.historyYears[pack.id];
    if (y == null) {
      y = pack.defaultYear;
      this.historyYears[pack.id] = y;
    }
    return y;
  }

  /** 当前帧要画的关键帧；应用用户配色覆盖。 */
  private historyKeyframe(): HistoryKeyframe | null {
    const pack = this.historyPackNow();
    if (!pack) {
      this.historyGhost = null;
      this.lastHistoryFrameRef = null;
      return null;
    }
    const year = this.historyYearOf(pack);
    // 超出数据范围：古代政权面就不该再画了。拨到 2026 还盖着清朝疆域，
    // 比没有更糟——这时应该让现代国界 / 省界 / 国名接管。
    const last = pack.keyframes[pack.keyframes.length - 1];
    if (last && year > last.year) {
      this.historyGhost = null;
      this.lastHistoryFrameRef = null;
      return null;
    }
    const kf = resolveKeyframe(pack, year);
    if (!kf) {
      this.historyGhost = null;
      this.lastHistoryFrameRef = null;
      return null;
    }
    this.noteHistoryFrame(pack, kf);
    const overrides = this.plugin.settings.historyColors;
    if (!overrides) return kf;
    let changed = false;
    const features = kf.features.map((f) => {
      const c = overrides[`${pack.id}:${f.id}`];
      if (c && /^#[0-9a-f]{6}$/i.test(c)) {
        changed = true;
        return { ...f, color: c };
      }
      return f;
    });
    return changed ? { ...kf, features } : kf;
  }

  /** 相机指纹：残影是屏幕空间的，相机一动就不再有效。 */
  private historyCamKey(): string {
    if (this.globeActive) {
      const c = this.globeCam();
      return `g:${c.lng.toFixed(3)}:${c.lat.toFixed(3)}:${c.zoom.toFixed(3)}:${this.w}x${this.h}`;
    }
    return `f:${this.orientationKey()}:${this.zoom.toFixed(3)}:${this.w}x${this.h}`;
  }

  /** 切帧时取旧帧的消失/变形要素，短暂画成朱砂虚线。 */
  private noteHistoryFrame(pack: HistoryPack, kf: HistoryKeyframe): void {
    const prev = this.lastHistoryFrameRef;
    if (!prev || prev.packId !== pack.id) {
      this.lastHistoryFrameRef = { packId: pack.id, year: kf.year };
      this.historyGhost = null;
      return;
    }
    if (prev.year === kf.year) return;
    const oldKf = resolveKeyframe(pack, prev.year);
    this.lastHistoryFrameRef = { packId: pack.id, year: kf.year };
    if (!oldKf || this.plugin.settings.historyGhost === false) return;
    const features = ghostFeaturesOf(diffKeyframes(oldKf, kf));
    if (!features.length) return;
    this.historyGhost = { features, startedAt: performance.now(), camKey: this.historyCamKey() };
    this.scheduleHistoryGhostFrame();
  }

  private scheduleHistoryGhostFrame(): void {
    if (this.historyGhostRaf) return;
    this.historyGhostRaf = requestAnimationFrame(() => {
      this.historyGhostRaf = 0;
      if (this.historyGhost) this.invalidate();
    });
  }

  /** 当前残影与透明度；过期或相机移动就作废。 */
  private historyGhostView(): { features: HistoryFeature[]; alpha: number } | null {
    const g = this.historyGhost;
    if (!g) return null;
    const age = performance.now() - g.startedAt;
    if (age >= 900 || g.camKey !== this.historyCamKey()) {
      this.historyGhost = null;
      return null;
    }
    this.scheduleHistoryGhostFrame();
    return { features: g.features, alpha: 1 - age / 900 };
  }

  /** 当前帧的用户蒙版（含正在拖的临时笔画）。 */
  private historyMaskStrokes(): HistoryMaskStroke[] {
    const pack = this.historyPackNow();
    if (!pack) return [];
    const list = maskStrokesFor(this.plugin.settings.historyMasks, pack.id, this.historyYearOf(pack));
    return this.historyPaintStroke ? [...list, this.historyPaintStroke] : list;
  }

  /** 当前帧覆盖到下一关键帧之间的事件数。 */
  private historyEventCount(pack: HistoryPack, year: number): number {
    const kf = resolveKeyframe(pack, year);
    if (!kf || !pack.events?.length) return 0;
    const i = pack.keyframes.findIndex((k) => k.year === kf.year);
    const end = pack.keyframes[i + 1]?.year ?? (kf.until ?? pack.range.to) + 1;
    return pack.events.filter((e) => e.year >= kf.year && e.year < end).length;
  }

  toggleDebugBaseLayer(layer: "paper" | "sea" | "land" | "terrain"): void {
    this.debugBaseLayers[layer] = !this.debugBaseLayers[layer];
    this.invalidate();
    this.updateStatus(true);
  }

  /** 命令/设置入口：开关历史政区层；打开时把镜头带到当前范围的包。 */
  async toggleHistoryLayer(): Promise<void> {
    const next = !this.plugin.settings.historyLayer;
    this.plugin.settings.historyLayer = next;
    await this.plugin.saveSettings();
    if (next) {
      if (this.basemap !== "outline") this.setBasemap("outline");
      this.historyFailed = false;
      const ok = await this.ensureHistory();
      if (!ok) {
        this.plugin.settings.historyLayer = false;
        await this.plugin.saveSettings();
        new Notice("方舆：历史政区包缺失（data/history/china.json 或 world.json）");
        this.invalidate();
        this.updateStatus(true);
        return;
      }
      const scope = this.historyScopeNow();
      const pack = this.historyPacks[scope] ?? this.historyPacks.cn ?? this.historyPacks.world;
      if (!pack) return;
      this.historyYears[pack.id] = pack.defaultYear;
      const kf = resolveKeyframe(pack, pack.defaultYear);
      new Notice(`方舆：历史政区 → 开（${scope === "cn" ? "中国" : "世界"} · ${kf?.label ?? pack.name}）`);
      const b = pack.bounds;
      this.animateTo(
        { lng: (b.west + b.east) / 2, lat: (b.south + b.north) / 2 },
        scope === "cn" ? 5.2 : 2.2,
        320
      );
    } else {
      new Notice("方舆：历史政区 → 关");
    }
    this.invalidate();
    this.updateStatus(true);
  }

  /** 顶栏「史」章：循环到下一 / 上一关键帧。 */
  cycleHistoryYear(direction = 1, quiet = false): void {
    const pack = this.historyPackNow();
    if (!pack) {
      void this.ensureHistory();
      return;
    }
    const kf = direction >= 0 ? nextKeyframe(pack, this.historyYearOf(pack)) : prevKeyframe(pack, this.historyYearOf(pack));
    // 一条时间轴：历史跳帧也把主年份带过去，游标与色带不会各停一处。
    this.historyYears[pack.id] = kf.year;
    this.setYear(kf.year);
    if (!quiet) new Notice(`方舆：历史政区 → ${kf.label}`);
    this.updateStatus(true);
  }

  /** 中国 / 世界 / 自动 三档循环。 */
  cycleHistoryScope(): void {
    const order: Array<"auto" | "cn" | "world"> = ["auto", "cn", "world"];
    const cur = this.plugin.settings.historyScope ?? "auto";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.plugin.settings.historyScope = next;
    void this.plugin.saveSettings();
    void this.ensureHistory().then(() => {
      this.invalidate();
      this.updateStatus(true);
    });
    new Notice(`方舆：历史范围 → ${next === "auto" ? "自动（随视野）" : next === "cn" ? "中国" : "世界"}`);
  }

  /** 外部入口：设定历史年份。 */
  setHistoryYear(year: number, quiet = false): void {
    const pack = this.historyPackNow();
    if (!pack) return;
    const y = clampHistoryYear(pack, year);
    this.historyYears[pack.id] = y;
    this.setYear(y);
    if (!quiet) new Notice(`方舆：历史政区 → ${historyYearLabel(y)}`);
    this.updateStatus(true);
  }

  toggleHistoryPlay(): void {
    if (this.historyPlayTimer) {
      this.stopHistoryPlay();
      return;
    }
    const pack = this.historyPackNow();
    if (!pack) return;
    const start = playStartIndex(pack, this.historyYearOf(pack));
    if (start < 0 || start >= pack.keyframes.length - 1) {
      this.stopHistoryPlay();
      return;
    }
    // 用户可能把轨道拖到了两帧之间；播放从下一帧起步，而不是立刻停住。
    if (pack.keyframes[start].year !== this.historyYearOf(pack)) {
      const y = pack.keyframes[start].year;
      this.historyYears[pack.id] = y;
      this.setYear(y);
    }
    this.historyPlayTimer = window.setInterval(() => {
      const p = this.historyPackNow();
      if (!p) {
        this.stopHistoryPlay();
        return;
      }
      const i = playStartIndex(p, this.historyYearOf(p));
      if (i < 0 || i >= p.keyframes.length - 1) {
        this.stopHistoryPlay();
        return;
      }
      this.cycleHistoryYear(1, true);
    }, 900);
    this.updateStatus(true);
  }

  private stopHistoryPlay(): void {
    if (this.historyPlayTimer) {
      window.clearInterval(this.historyPlayTimer);
      this.historyPlayTimer = 0;
    }
    this.updateStatus(true);
  }

  // ---------- 自由涂抹蒙版 ----------

  private paintPoint(ev: PointerEvent): { lng: number; lat: number } | null {
    const c = this.canvas;
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return this.unproject(ev.clientX - r.left, ev.clientY - r.top);
  }

  private paintRadiusDeg(): number {
    const px = this.historyPaintWidth;
    if (this.globeActive) {
      const radius = (256 * Math.pow(2, this.zoom)) / (2 * Math.PI);
      return px / (this.unit * radius * (Math.PI / 180));
    }
    return px / (this.unit * (256 / 360) * Math.pow(2, this.zoom));
  }

  private ensurePaintLayer(): HTMLElement {
    if (this.historyPaintLayer) return this.historyPaintLayer;
    const el = this.mapWrap.createDiv({ cls: "fy-history-paint is-hidden" });
    el.addEventListener("pointerdown", (ev) => {
      if (!this.historyPaintOn || ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      const p = this.paintPoint(ev);
      if (!p) return;
      this.historyPaintStroke = {
        color: this.historyPaintColor,
        width: clamp(this.paintRadiusDeg(), 0.02, 3),
        pts: [p.lng, p.lat],
      };
      this.invalidate();
    });
    el.addEventListener("pointermove", (ev) => {
      if (!this.historyPaintOn || !this.historyPaintStroke) return;
      const p = this.paintPoint(ev);
      if (!p) return;
      if (pushMaskPoint(this.historyPaintStroke.pts, p.lng, p.lat, this.paintRadiusDeg() * 0.22)) this.invalidate();
    });
    const end = () => this.commitPaintStroke();
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    this.historyPaintLayer = el;
    return el;
  }

  private commitPaintStroke(): void {
    const stroke = this.historyPaintStroke;
    if (!stroke) return;
    this.historyPaintStroke = null;
    if (stroke.pts.length < 2) return;
    const pack = this.historyPackNow();
    if (!pack) return;
    const y = String(Math.round(this.historyYearOf(pack)));
    const masks = this.plugin.settings.historyMasks ?? {};
    masks[pack.id] ??= {};
    masks[pack.id][y] ??= [];
    masks[pack.id][y].push(stroke);
    if (masks[pack.id][y].length > 40) masks[pack.id][y].splice(0, masks[pack.id][y].length - 40);
    this.plugin.settings.historyMasks = sanitizeMasks(masks);
    void this.plugin.saveSettings();
    this.invalidate();
  }

  private ensureMaskBar(): HTMLElement {
    if (this.historyMaskBar) return this.historyMaskBar;
    const bar = this.mapWrap.createDiv({ cls: "fy-maskbar is-hidden" });
    bar.createSpan({ cls: "fy-mb-title", text: "历史蒙版" });
    const colors = ["#c0392b", "#d68910", "#7d8f3f", "#2e8b6f", "#3d6fa5", "#7b5ea7", "#a0522d", "#5b5b5b"];
    const wrap = bar.createDiv({ cls: "fy-mb-colors" });
    const swatches: HTMLElement[] = [];
    const pick = (c: string) => {
      this.historyPaintColor = c;
      swatches.forEach((s) => s.toggleClass("is-active", s.getAttr("data-color") === c));
    };
    for (const c of colors) {
      const s = wrap.createEl("button", { cls: "fy-mb-swatch" });
      s.style.background = c;
      s.setAttr("data-color", c);
      s.title = c;
      s.dataset.fyHint = `疆域笔刷：${c}`;
      s.onclick = () => pick(c);
      swatches.push(s);
    }
    pick(this.historyPaintColor);
    const size = bar.createEl("input", { cls: "fy-mb-size", type: "range" });
    size.min = "8";
    size.max = "80";
    size.value = String(this.historyPaintWidth);
    size.title = "笔刷大小";
    size.dataset.fyHint = "笔刷大小";
    size.oninput = () => {
      this.historyPaintWidth = Number(size.value) || 28;
    };
    const undo = bar.createEl("button", { cls: "fy-btn", text: "撤销" });
    undo.dataset.fyHint = "撤销上一笔";
    undo.onclick = () => this.undoMaskStroke();
    const clear = bar.createEl("button", { cls: "fy-btn", text: "清除本帧" });
    clear.dataset.fyHint = "清除本帧笔迹";
    clear.onclick = () => this.clearMaskFrame();
    const done = bar.createEl("button", { cls: "fy-btn", text: "完成" });
    done.dataset.fyHint = "完成绘制";
    done.onclick = () => void this.toggleHistoryPaint();
    this.historyMaskBar = bar;
    return bar;
  }

  private undoMaskStroke(): void {
    const pack = this.historyPackNow();
    if (!pack) return;
    const masks = this.plugin.settings.historyMasks;
    const y = String(Math.round(this.historyYearOf(pack)));
    const list = masks?.[pack.id]?.[y];
    if (!list?.length) return;
    list.pop();
    if (!list.length) delete masks![pack.id][y];
    void this.plugin.saveSettings();
    this.invalidate();
  }

  clearMaskFrame(): void {
    const pack = this.historyPackNow();
    if (!pack) return;
    const masks = this.plugin.settings.historyMasks;
    const y = String(Math.round(this.historyYearOf(pack)));
    if (masks?.[pack.id]?.[y]) {
      delete masks[pack.id][y];
      void this.plugin.saveSettings();
      this.invalidate();
    }
  }

  async toggleHistoryPaint(): Promise<void> {
    if (!this.plugin.settings.historyLayer) {
      await this.toggleHistoryLayer();
      if (!this.plugin.settings.historyLayer) return;
    }
    const ok = await this.ensureHistory();
    if (!ok) return;
    this.historyPaintOn = !this.historyPaintOn;
    this.ensurePaintLayer().toggleClass("is-hidden", !this.historyPaintOn);
    this.ensureMaskBar().toggleClass("is-hidden", !this.historyPaintOn);
    if (!this.historyPaintOn) this.historyPaintStroke = null;
    this.invalidate();
    new Notice(this.historyPaintOn ? "历史蒙版：在图上按住拖动涂抹（Esc 或「完成」退出）" : "历史蒙版：已退出涂抹");
  }

  openHistoryColors(): void {
    const pack = this.historyPackNow();
    if (!pack) {
      new Notice("方舆：先开启历史政区");
      return;
    }
    const kf = resolveKeyframe(pack, this.historyYearOf(pack));
    if (!kf) {
      new Notice("方舆：这一年份没有历史政权可配色");
      return;
    }
    const overrides = this.plugin.settings.historyColors ?? {};
    new HistoryColorModal(this.app, {
      title: `${pack.name} · ${kf.label}`,
      features: kf.features.map((f) => ({
        id: f.id,
        name: f.name,
        color: overrides[`${pack.id}:${f.id}`] ?? f.color,
      })),
      onChange: (id, color) => {
        const key = `${pack.id}:${id}`;
        this.plugin.settings.historyColors ??= {};
        if (color) this.plugin.settings.historyColors[key] = color;
        else delete this.plugin.settings.historyColors[key];
        void this.plugin.saveSettings();
        this.invalidate();
        this.updateStatus(true);
      },
      onClear: () => {
        const colors = this.plugin.settings.historyColors;
        if (!colors) return;
        for (const k of Object.keys(colors)) if (k.startsWith(`${pack.id}:`)) delete colors[k];
        void this.plugin.saveSettings();
        this.invalidate();
        this.updateStatus(true);
      },
    }).open();
  }

  openHistoryEvents(): void {
    const pack = this.historyPackNow();
    if (!pack) {
      new Notice("方舆：先开启历史政区");
      return;
    }
    openHistoryEvents(this.app, pack, this.historyYearOf(pack), (e) => this.setHistoryYear(e.year, true));
  }

  /** 顶栏「地形」章 / 命令入口：开启后需要图像就绪，并把镜头收回到中国。 */
  async toggleTerrainRelief(): Promise<void> {
    const next = !this.plugin.settings.terrainRelief;
    this.plugin.settings.terrainRelief = next;
    await this.plugin.saveSettings();
    if (next) {
      if (this.basemap !== "outline") this.setBasemap("outline");
      const ok = await this.ensureTerrain();
      if (!ok) {
        this.disableTerrain("地形数据缺失（data/terrain/layers.json），已回到简图");
        return;
      }
      this.terrainOnLast = true;
      new Notice("方舆：地形晕渲 → 开");
    } else {
      this.terrainOnLast = false;
      // 关掉要真关：terrainSet() 是从 this.terrainLayers 与瓦片缓存里取层的，
      // 只把开关置 false 不丢缓存的话，这一帧还会照原样把地形画回来
      //（2026-11-24 实测：关「地形」后整幅画面几乎无变化，diff 均值 0.02）。
      this.clearBaseTerrainImages();
      this.refreshTerrainTiles();
      new Notice("方舆：地形晕渲 → 关");
    }
    this.invalidate();
    this.updateStatus(true);
  }

  /** 设置里改底图模式后调用 */
  applyBasemapMode() {
    const next = this.plugin.settings.basemapMode || "outline";
    if (next === this.basemap) {
      // 图面开关变了也要重画
      this.invalidate();
    } else {
      this.basemap = next;
      if (next === "outline") void this.ensureOutline();
      this.invalidate();
    }
    const want = this.basemap === "outline" && !!this.plugin.settings.terrainRelief && !this.currentWorld;
    if (want !== this.terrainOnLast) {
      this.terrainOnLast = want;
      if (want) {
        void this.ensureTerrain().then((ok) => {
          if (!ok) this.disableTerrain("地形数据缺失（data/terrain/layers.json），已回到简图");
        });
      }
    }
    if (want) void this.ensureTerrain();
  }

  /** 首次点亮「县」时读内置离线包，之后常驻内存 */
  private async ensureAdmin3() {
    if (this.admin3 || this.admin3Loading) return;
    this.admin3Loading = true;
    const list = await loadChinaAdmin3(this.app);
    this.admin3Loading = false;
    if (list) {
      this.admin3 = list;
      const units: AdminUnit[] = [];
      for (const block of list) for (const u of block.units) units.push(u);
      units.sort((a, b) => b.weight - a.weight);
      this.admin3Units = units;
      this.invalidate();
    } else {
      new Notice("方舆：内置区县数据缺失（data/china-admin3.json）");
    }
  }

  /** 测试用：预热世界一级区（只读本地包） */
  async ensureWorldAdmin1ForTest() {
    await this.ensureWorldAdmin1();
  }

  private async ensureAdmin2() {
    if (this.admin2 || this.admin2Loading) return;
    this.admin2Loading = true;
    const data = await loadChinaAdmin2(this.app);
    this.admin2Loading = false;
    if (data) {
      this.admin2 = data;
      this.invalidate();
    } else {
      new Notice("方舆：内置市级数据缺失（data/china-admin2.json）");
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

  /** 小国注记兜底（G1）：只读一次，失败不影响其他注记 */
  private async ensureSmallCountries() {
    if (this.smallCountries || this.smallCountriesLoading) return;
    this.smallCountriesLoading = true;
    const list = await loadSmallCountries(this.app);
    this.smallCountriesLoading = false;
    if (list) {
      this.smallCountries = list;
      this.invalidate();
    }
  }

  private queueBoundaryPrefetch(key: string, run: () => Promise<void> | void): void {
    if (this.boundaryPrefetchKeys.has(key)) return;
    this.boundaryPrefetchKeys.add(key);
    this.boundaryPrefetchQueue.push(run);
    this.pumpBoundaryPrefetch();
  }

  private pumpBoundaryPrefetch(): void {
    if (this.boundaryPrefetchRunning || this.boundaryPrefetchTimer || !this.boundaryPrefetchQueue.length) return;
    const wait = this.anim || this.renderingPlate || this.stillExport || !this.isViewActive() ? 120 : 0;
    this.boundaryPrefetchTimer = window.setTimeout(() => {
      this.boundaryPrefetchTimer = 0;
      if (this.anim || this.renderingPlate || this.stillExport || !this.isViewActive()) {
        this.pumpBoundaryPrefetch();
        return;
      }
      const job = this.boundaryPrefetchQueue.shift();
      if (!job) return;
      this.boundaryPrefetchRunning = true;
      void Promise.resolve().then(job).catch(() => {}).finally(() => {
        this.boundaryPrefetchRunning = false;
        this.pumpBoundaryPrefetch();
      });
    }, wait);
  }

  /** 边界数据提前一级预热：串行执行，缩放动画期间让出主线程。 */
  private prefetchBoundaryData(): void {
    if (!this.plugin.settings.outlineEnabled || this.currentWorld || this.basemap !== "outline") return;
    if (this.renderingPlate || this.stillExport) return;
    if (this.zoom >= BOUNDARY_PREFETCH_ZOOM.admin1) this.queueBoundaryPrefetch("admin1", () => this.ensureWorldAdmin1());
    if (this.zoom >= BOUNDARY_PREFETCH_ZOOM.admin2) this.queueBoundaryPrefetch("admin2", () => this.ensureAdmin2());
    if (this.zoom >= BOUNDARY_PREFETCH_ZOOM.admin3) this.queueBoundaryPrefetch("admin3", () => this.ensureAdmin3());
    if (this.zoom >= BOUNDARY_PREFETCH_ZOOM.world10 && this.world?.precision !== 10 && !this.worldHiresLoading && !this.worldHiresPrefetchLoading) {
      this.queueBoundaryPrefetch("world10", async () => {
        if (this.world?.precision === 10 || this.worldHiresLoading || this.worldHiresPrefetchLoading) return;
        this.worldHiresPrefetchLoading = true;
        try {
          await loadWorldOutline(this.app, 10);
        } finally {
          this.worldHiresPrefetchLoading = false;
        }
      });
    }
    if (this.zoom <= BOUNDARY_PREFETCH_ZOOM.world110 && this.world?.precision !== 110 && !this.worldLowLoading && !this.worldLowPrefetchLoading) {
      this.queueBoundaryPrefetch("world110", async () => {
        if (this.world?.precision === 110 || this.worldLowLoading || this.worldLowPrefetchLoading) return;
        this.worldLowPrefetchLoading = true;
        try {
          await loadWorldOutline(this.app, 110);
        } finally {
          this.worldLowPrefetchLoading = false;
        }
      });
    }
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
    if (this.anim) return;
    if (this.currentWorld || this.basemap !== "outline") return;
    const want10 = landPrecision(this.zoom, this.world?.precision === 10 ? 10 : 110) === 10;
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
        if (w10 && landPrecision(this.zoom, 10) === 10) {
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
        if (landPrecision(this.zoom, 110) === 110 && w110) {
          this.world = w110;
          this.worldLowFailAt = 0;
          // 保留 10m 缓存，快速来回缩放时不再重复 parse。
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

  /** 聚焦变化后取景到对应范围 */
  fitToFocus() {
    const focus = this.plugin.effectiveFocus;
    trace("fitToFocus", `country=${focus.country || "-"}`);
    const { country, admin1 } = focus;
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

  /** 不聚焦 = 显示全世界：球模式整球入画，在线底图 / 图片世界铺满墨卡托 */
  fitWorldView() {
    if (this.basemap !== "outline" || this.currentWorld) {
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
    const f = this.plugin.effectiveFocus;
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
    const f = this.plugin.effectiveFocus;
    if (!f.country) return true;
    if (!this.world) return false;
    if (f.admin1 && f.country !== "中国" && !this.worldAdmin1) return false;
    return true;
  }

  private async ensureWorldAdmin1() {
    if (this.worldAdmin1 || this.worldAdmin1Loading) return;
    this.worldAdmin1Loading = true;
    try {
      this.worldAdmin1 = await loadWorldAdmin1(this.app);
      // 数据到位必须补一帧：一级区界与注记都靠它，没有 invalidate 时要等用户
      // 下一次平移/缩放才长出来（G1 实测：交叉淡入偶尔整段空白）
      if (this.worldAdmin1) this.invalidate();
      // 聚焦指向某个外国时，取景要等 world（国界包围盒）和 admin1（省包围盒）都到位。
      // 数据晚到一步，取景就早跑一步，结果落在全世界——这里补一次。
      const f = this.plugin.effectiveFocus;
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

  /** 设置里改了以后调用：起渐强渐弱并重画 */
  applyGraticuleSetting() {
    this.ensureGrid();
    this.invalidate();
  }

  private setBasemap(mode: "outline" | "online") {
    this.basemap = mode;
    this.plugin.settings.basemapMode = mode;
    void this.plugin.saveSettings();
    this.clearTileErrorState();
    if (mode === "outline") void this.ensureOutline();
    const wantTerrain = mode === "outline" && !!this.plugin.settings.terrainRelief;
    this.terrainOnLast = wantTerrain;
    if (wantTerrain) {
      void this.ensureTerrain().then((ok) => {
        if (!ok) this.disableTerrain("地形数据缺失（data/terrain/layers.json），已回到简图");
      });
    }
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
    // 图志图片底图优先；否则回落到场景底图或插件世界库。
    const aw = this.plugin.index.atlasWorld;
    const sw = this.plugin.index.sceneWorld;
    let imagePath: string | null = aw?.image ?? null;
    if (!imagePath && sw && sw.id === this.currentWorld && sw.image) {
      const dir = sw.source.split("/").slice(0, -1).join("/");
      imagePath = sw.image.includes("/") || !dir ? sw.image : `${dir}/${sw.image}`;
    }
    if (!imagePath) {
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

  /** 设定时间轴年份（null = 全部年代）——播放头与幕的实现搬到 map/sceneRuntime.ts */
  setYear(y: number | null) {
    if (this.timeFilter) this.clearTimeFilter();
    this.sceneRuntime!.setYear(y);
    this.audio?.seek(y);
    // 历史年份跟随主时间轴（演出 / 播放 / 拖动都走这里）；超出包的年份不动历史层
    if (y != null && this.plugin.settings.historyLayer && this.plugin.settings.historyFollowYear !== false) {
      const pack = this.historyPackNow();
      if (pack && y >= pack.range.from && y <= pack.range.to) {
        this.historyYears[pack.id] = clampHistoryYear(pack, y);
        this.updateStatus();
      }
    }
  }

  /** 批量图版：历史层临时对齐到这一张的年份（导出后由调用方还原）。 */
  syncHistoryToYear(y: number | null): void {
    if (y == null) return;
    const pack = this.historyPackNow();
    if (!pack || y < pack.range.from || y > pack.range.to) return;
    this.historyYears[pack.id] = clampHistoryYear(pack, y);
  }

  historyYearsSnapshot(): Record<string, number> {
    return { ...this.historyYears };
  }

  restoreHistoryYears(snapshot: Record<string, number>): void {
    this.historyYears = { ...snapshot };
  }

  private applyCamera(y: number) {
    this.sceneRuntime!.applyCamera(y);
  }

  /** 播放头命中的运镜片段：同一年有多个时，取轨序最靠上的一条。
   *  被眼睛隐藏的片段不接管。 */
  private activeCameraClip(y: number): CameraClip | null {
    const clips = this.plugin.index.storyCameras ?? [];
    const effOf = (c: CameraClip) =>
      effectiveRangeAt(`c:${c.id}`, { start: c.from, end: c.to }, this.storyClipRanges);
    const active = clips.filter((c) => {
      if (this.plugin.settings.rowHidden?.["c:" + c.id]) return false;
      const e = effOf(c);
      return y >= (e.start ?? c.from) && y < (e.end ?? c.to);
    });
    if (!active.length) return null;
    const lane = new Map<string, number>();
    this.storyLanes.forEach((items, i) => items.forEach((key) => lane.set(key, i)));
    active.sort(
      (a, b) =>
        (lane.get("c:" + a.id) ?? 1e9) - (lane.get("c:" + b.id) ?? 1e9) ||
        (effOf(b).start ?? b.from) - (effOf(a).start ?? a.from)
    );
    return active[0];
  }

  private tickActFx() {
    this.sceneRuntime!.tickActFx();
  }

  private async commitPlaceCoord(p: Place, gLat: number, gLng: number) {
    // 图片世界：换算成底图上的百分比
    if (p.world) {
      const px = lngToWorldX(gLng, 0) / TILE;
      const py = latToWorldY(gLat, 0) / TILE;
      const r = await patchNote(this.app, p.path, (raw) => rewriteCoord(raw, p, 0, 0, { x: px, y: py }));
      if (!r.ok) return;
      if (r.reason === "patch-null") {
        new Notice("方舆：没找到「位置」字段，未写入");
        return;
      }
      this.plugin.index.updateLocalWorld(p, px, py);
      this.plugin.touchRecentNote(p.path);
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

    let earthWrote = false;
    if (this.earthWritable(p)) {
      // 图数据模式：坐标写进 方舆/earth.yaml，笔记 frontmatter 一个字不动。
      // 点不在图数据里就先补一条；补/写失败则回退笔记，保证拖完一定落地。
      if (await this.ensureEarth(p)) {
        const fresh = await writePlaceCoord(this.app, p.path, lat, lng, this.plugin.index.earthSnapshot);
        if (fresh) {
          this.plugin.index.earthSnapshot = fresh;
          earthWrote = true;
        }
      }
      if (!earthWrote) new Notice("方舆：图数据写入失败，本次改回写笔记");
    }
    if (!earthWrote) {
      const r = await patchNote(this.app, p.path, (raw) => rewriteCoord(raw, p, lat, lng));
      if (!r.ok) return;
      if (r.reason === "patch-null") {
        new Notice("方舆：没找到坐标字段，未写入");
        return;
      }
    }
    this.plugin.index.updateLocal(p, lat, lng);
    this.plugin.touchRecentNote(p.path);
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

  /** 导出图版/截图与状态序列化：实现搬到 export/exporters.ts */
  async exportNarrative() {
    return this.exporters!.exportNarrative();
  }

  async exportPlate(opts: { year?: number; title?: string; dir?: string } = {}) {
    return this.exporters!.exportPlate(opts);
  }

  async exportPlateBatch(opts: { years?: number[]; title?: string; source?: "manual" | "chapters" } = {}) {
    return this.exporters!.exportPlateBatch(opts);
  }

  async exportPlateSheet(opts: { years?: number[]; title?: string; dir?: string } = {}) {
    return this.exporters!.exportPlateSheet(opts);
  }

  async exportSnapshot() {
    return this.exporters!.exportSnapshot();
  }

  getState() {
    return this.exporters!.getState();
  }

  async setState(state: any) {
    return this.exporters!.setState(state);
  }

}
