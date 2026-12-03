/** 演出台：基于演出笔记的『演出』编辑器。
 *
 *  故事 = 一场演出；左侧播放列表直接切故事；中间是年谱（文字 / 素材轨 / 镜头）；
 *  文字是普通素材，可拖、可拉长；上场层 / 聚焦 / 取景是演出默认调度 + 文字覆盖。
 *
 *  和旧 TimeTracks 的关系：它把图层镜像成轨道，这里把「素材」变成可编排的轨；
 *  播放、时间域、文字调度、镜头都继续复用 anim/TimeMap + Player + scene/*。
 *  美术语言：B1 总谱（暖纸 / 朱印 / 等宽注记）。
 */
import { App, Menu, Notice, TFile, parseYaml, setIcon } from "obsidian";
import type { Place, FangyuRoute } from "../index/placeIndex";
import type FangyuPlugin from "../main";
import type { CameraClip, PlaceKeyframe, StoryLook, StorySchedule, StorySound, TextMaterial } from "../core/scene/types";
import type { AnimProps } from "../core/anim/track";
import { DEFAULT_RATE, TimeMap } from "../core/anim/timeMap";
import { easeOf } from "../core/anim/ease";
import { formatSpansDisplay, formatYearShort, inSpans, isMultiLife, parseYearToken, spanEnvelope, spansOf, type YearSpan } from "../core/geo/year";
import { keyframeBlockLines, KEYFRAME_KEYS, clearPropKeys, extractPropKeys, mergePropKeys, otherKeyYears, shiftPropKeys, spreadPropKeys, stepKeyYear } from "../show/keyframes";
import { routeStudioOf, type RouteSkeleton } from "../show/routeStudioModel";
import { skeletonKey, skeletonRowInfo, skinKey, animKey } from "../show/routeMaterials";
import { materialYearWindow, parseRouteMaterialKey } from "../show/routeMaterials";
import { appendKeysToLanes } from "../show/routeMaterials";
import { SoundPickerModal } from "./soundPickerModal";
import { TextPromptModal } from "./textPromptModal";
import { ConfirmModal } from "./confirmModal";
import { RangePromptModal } from "./rangePromptModal";
import { soundEntryOf } from "../audio/soundLibrary";
import type { ShowSoundV1 } from "../store/showStore";
// 16 号批 3b：播放控件与年份框和时间条共用同一套
import { parseYearText } from "./transport";
import { bindTermHints, closeTermCard, termHintHTML } from "./termHint";
// 16 号批 4：镜头帧写回演出笔记的 `镜头:`
import { newCameraId, newTextId, setSceneStoryFields, setStoryLook, setStorySchedule, setStorySound, setStoryTimebase } from "../write/storyWrite";
import { ensureFolder } from "../write/noteWrite";
import { parseCameraClips, parseTexts } from "../core/scene/parse";
import { compactLanes, copyLanes, flattenLanes, lanesEqual, parseLanes } from "../core/scene/lanes";
import { fillLanes } from "../show/laneFill";
import { effectiveTexts, type EffectiveText } from "../show/textSpans";
import { fromClipKeys, sampleClipKeys, toClipKeys, type ClipKey } from "../show/clipKeys";
import { buildShowTemplate, type TemplateOutput } from "../show/templates";
import { buildAutoCameras, type AutoCamMode, type AutoCamPoint } from "../show/autoCamera";
import { NewShowWizard } from "./newShowWizard";
import { effectiveRange, effectiveSpans, clipRangeOf, withClipRange } from "../show/effectiveRange";
import { type ClipKeyframeV1, type RangeV1 } from "../core/schema/types";
import { FillPreviewModal, type FillCandidateView } from "./fillModal";
import { DragClickGuard } from "./dragClickGuard";

export interface ShowSceneMeta {
  path: string;
  name: string;
  folder: string;
  mtime: number;
  range?: { start: number; end: number } | null;
  acts?: number;
  texts?: TextMaterial[];
  schedule?: StorySchedule | null;
  /** 固定时基：1 秒 = N 年 */
  timebase?: number | null;
  /** 演出类型（`extensions.type`）：演出册行与头部标签用 */
  type?: string;
  /** 未激活的 .fangyu 包里的故事（点开时才载入包内素材） */
  inactive?: boolean;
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
  /** 运镜片段：普通素材，可拖 / 可换轨 */
  cameras: CameraClip[];
  sceneRange: { start: number; end: number } | null;
  allRange: { min: number; max: number };
  sceneSource: string;
  /** 这场演出谱面里的素材：p:<place id> / r:<route path> / t:<text id>；由 lanes 派生 */
  trackKeys: string[];
  /** 通用轨道：一条轨可以放多条素材；数组顺序 = 从上到下 = 从前往后叠放 */
  lanes: string[][];
  /** 本场显式覆盖区间的片段（key → range）；不在表里 = 跟随素材笔记 */
  clipRanges: Record<string, RangeV1>;
  /** 本场开了时间差分虚影的片段 key；不在集合里 = 不画残影 */
  ghostKeys: Set<string>;
  /** 本场片段级关键帧（key → v1 帧，at 为片段内 0..1）；不在表里 = 用素材自带关键帧 */
  clipKeyframes: Record<string, ClipKeyframeV1[]>;
  /** 锁定的轨道（不能拖/改区间/关键帧） */
  lockedKeys: string[];
  /** 行级隐藏（眼睛）：只认本场片段 `ClipV1.hidden`，与图层面板的 hidden / rowHidden 隔离 */
  clipHidden: Record<string, boolean>;
  /** 当前故事的文字素材（旧 `节奏.幕` 已在索引里折成文字） */
  texts: TextMaterial[];
  /** 演出级默认调度：上场层 / 聚焦 / 取景 */
  schedule: StorySchedule | null;
  /** 固定时基：1 秒 = N 年；这是唯一的播放时间映射 */
  timebase: number | null;
  /** 本场音效（extensions.sounds）：谱面上每条音效一根条 */
  sounds?: ShowSoundV1[];
  /** 故事级画面风格覆盖；null/auto = 全局设置或自动推断 */
  look: StoryLook | null;
  /** 故事级声场覆盖；null/auto = 按演出名自动推断 */
  sound: StorySound | null;
}

export interface ShowHost {
  plugin: FangyuPlugin;
  getData(): ShowData;
  refresh(): void;
  /** 只重绘地图（文字输入时的本地预览，不写盘） */
  redraw(): void;
  /** 让地图上的文字编辑框盯住某条文字素材（null = 收起） */
  setTextTarget(id: string | null): void;
  /** 让画布上的编辑框进入打字态（双击素材） */
  enterTextTarget(): void;
  setYear(y: number | null): void;
  getYear(): number | null;
  isPlaying(): boolean;
  getSpeed(): number;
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
  openNote(path: string): void;
  /** 把右侧工具坞切到「图层」：素材统一从图层面板拖进谱面 */
  revealLayers(): void;
  /** 把右侧工具坞切到「属性」：素材的完整属性在属性面板 */
  revealProps(): void;
  /** 选中落到谱面独有素材（文字 / 运镜 / 调度 / 时基）：地图那边的标点、路线要退选 */
  clearMapSelection(): void;
  /** 演出台的选中变了，属性面板里那块检视器要重画 */
  refreshProps(): void;
  /** 谱面选中变了就刷一次顶部状态栏：「选中了什么」只在那一处报 */
  syncStatus(): void;
  /** 当前视图（拍镜头帧用）：中心 + 缩放 */
  getView(): { lng: number; lat: number; zoom: number };
  /** 按需渲染镜头取景缩略图（不逐帧） */
  renderCameraThumb(center: { lng: number; lat: number }, zoom: number): Promise<string | null>;
  /** 跑一个插件命令（导出这类入口统一收在 ⋯ 里，别再各自摊在面板上） */
  runCommand(id: string): void;
  switchShow(path: string, name: string): Promise<void>;
  createShow(opts: { name: string; folder: string; start: number; end: number }): Promise<{ path: string; name: string } | null>;
  duplicateShow(path: string): Promise<{ path: string; name: string } | null>;
  /** 切换行锁定，进撤销栈（与显隐走同一套设置快照） */
  toggleRowLocked(key: string): void;
  /** 演出笔记的通用撤销项：写回闭包由演出台提供 */
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  /** 整篇原文写回（撤销/重做用） */
  writeRaw(path: string, raw: string): Promise<void>;
  writePlaceInterval(place: Place, start: number, end: number): Promise<boolean>;
  writeRouteInterval(route: FangyuRoute, start: number, end: number): Promise<boolean>;
  /** 只改本场片段区间；null = 恢复跟随笔记。返回 false = 这一场没有演出文件 */
  writeClipRange(key: string, range: { start: number | null; end: number | null } | null): Promise<boolean>;
  /** 只改本场片段的时间差分开关。返回 false = 这一场没有演出文件 */
  writeClipGhost(key: string, on: boolean): Promise<boolean>;
  /** 只改本场片段的显隐（眼睛）。返回 false = 这一场没有演出文件 */
  writeClipHidden(key: string, on: boolean): Promise<boolean>;
  /** 只改本场片段的关键帧；空数组 = 删除。返回 false = 这一场没有演出文件 */
  writeClipKeyframes(key: string, frames: ClipKeyframeV1[]): Promise<boolean>;
  writeKeys(place: Place, keys: PlaceKeyframe[]): Promise<boolean>;
  resolveMaterial(id: string): { kind: "place"; place: Place } | { kind: "route"; route: FangyuRoute } | null;
  samplePlace(p: Place, year: number): AnimProps | null;
  close(): void;
  getShowHeight(): number;
  saveShowHeight(h: number): void;
  /** 演出册（左列）宽度：可拖动，最窄只剩层号 */
  getShowPlWidth(): number;
  saveShowPlWidth(w: number): void;
  /** 长按拖动排序后的完整演出册顺序（演出笔记路径） */
  saveShowOrder(paths: string[]): void;
  app: App;
}

const MIN_SHOW_H = 280;
/** 演出册列宽：拉到最窄只剩层号（01 / 02 / 03），默认 198，上限看谱面还剩多少 */
const PL_MINI_W = 46;
const PL_DEFAULT_W = 198;
const PL_MAX_W = 420;
const ZOOM_MIN = 2;
const STORY_LOOK_OPTS: Array<[StoryLook, string]> = [
  ["auto", "自动（跟随全局）"],
  ["inkFire", "墨火"],
  ["goldStone", "金石"],
  ["river", "江河水师"],
  ["cavalry", "铁骑尘土"],
];
const STORY_SOUND_OPTS: Array<[StorySound, string]> = [
  ["auto", "自动（按演出名）"],
  ["ink", "墨"],
  ["fire", "火"],
  ["river", "河"],
  ["wind", "风"],
  ["stone", "石"],
];
const ZOOM_MAX = 2000;

/** 拖拽落轨提示：目标轨序号，或者明确要求在最上/最下新开一条。 */
interface DropHint {
  preferred?: number;
  create?: "top" | "bottom";
}

/** 拖拽开始时量好的一条轨：谱面里第几条 + 屏幕上的上下边界。
 *  virtual = 这一层还没有真轨道，是面板剩余高度里「假装」出来的空位。 */
interface LaneBand {
  dom: number;
  top: number;
  bottom: number;
  virtual?: boolean;
}

type ShowSel =
  | { kind: "place"; id: string; prop: keyof Omit<AnimProps, "trail">; keyT?: number }
  | { kind: "route"; path: string }
  | { kind: "text"; id: string }
  | { kind: "schedule" }
  | { kind: "camera"; id: string }
  | { kind: "skeleton"; id: string; key: string }
  | { kind: "sound"; id: string }
  | null;

interface TrackRow {
  key: string;
  kind: "place" | "route" | "text" | "camera" | "skeleton" | "sound";
  place?: Place;
  route?: FangyuRoute;
  text?: TextMaterial;
  cam?: CameraClip;
  skeleton?: RouteSkeleton;
  /** 音效条：对应演出文件 extensions.sounds 里的一条 */
  soundCue?: ShowSoundV1;
  /** 骨架类素材的细分标签：皮肤 / 动画（谱面类型名用） */
  materialKindName?: string;
  name: string;
  layerName: string;
  color: string;
  hidden: boolean;
  start: number | null;
  end: number | null;
  /** 存在区间某一端是约数（笔记写「约 / 前后 / c.」）：条目的端把手常驻斜纹 */
  fuzzyS?: boolean;
  fuzzyE?: boolean;
  /** true = 本场片段区间覆盖了素材笔记（条目上会出「覆」标记） */
  overridden?: boolean;
  /** 覆盖时的片段区间；null / 未设 = 跟随素材 */
  clipRange?: { start: number | null; end: number | null } | null;
  /** 多段生命的段表（已按本场片段裁过）；单段时长度 1。只给点用。 */
  spans?: YearSpan[];
  /** 片段整段落在多段生命的空档里：本场不会出现，但条目不删 */
  clipEmpty?: boolean;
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
/** 片段级关键帧可编辑的属性：标点沿用 L3 六值，路线 / 文字各取自己能动的字段 */
const CLIP_PROPS: Record<"place" | "route" | "text", Array<[string, string, number, number, number, string]>> = {
  place: [
    ["opacity", "透明度", 0, 1, 0.01, ""], ["scale", "缩放", 0.5, 1.6, 0.01, "×"],
    ["aura", "光环", 0, 3, 0.05, "×"], ["auraAlpha", "光环透明度", 0, 1, 0.01, ""],
    ["lift", "浮现", -40, 40, 1, "px"], ["saturate", "饱和", 0, 1, 0.01, ""],
  ],
  route: [
    ["opacity", "透明度", 0, 1, 0.01, ""], ["width", "线宽", 0.2, 12, 0.1, "px"],
    ["curve", "曲度", 0, 1, 0.01, ""], ["flow", "流速", 0, 4, 0.1, "×"],
  ],
  text: [
    ["opacity", "透明度", 0, 1, 0.01, ""], ["scale", "缩放", 0.5, 1.6, 0.01, "×"],
    ["x", "横向位移", -1, 1, 0.01, ""], ["y", "纵向位移", -1, 1, 0.01, ""],
  ],
};

const EASES: Array<[string, string]> = [
  ["linear", "线性"],
  ["inOut", "缓入出"],
  ["outCubic", "出立方"],
  ["outBack", "回弹"],
];
const ENTER_LABEL: Record<string, string> = {
  fade: "淡入",
  grow: "放大",
  flyin: "自上飞入",
  slide: "自左滑入",
};

function fmtYear(v: number | null): string {
  return v == null ? "—" : formatYearShort(v);
}
function fmtRange(a: number | null, b: number | null, fuzzyA = false, fuzzyB = false): string {
  if (a == null) return "未设年代";
  const sa = (fuzzyA ? "约" : "") + fmtYear(a);
  if (b == null || Math.abs(a - b) < 1e-6) return sa;
  return `${sa}–${fuzzyB ? "约" : ""}${fmtYear(b)}`;
}
function fmtSpan(a: number, b: number): string {
  return `${fmtYear(a)}–${fmtYear(b)}`;
}
function fmtSecs(s: number): string {
  if (!isFinite(s)) return "—";
  return s < 60 ? s.toFixed(1) + "s" : `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;
}
/** 标尺上的整秒刻度：0:38，负值（视窗落在本场之前）带 − */
function fmtSecTick(s: number): string {
  const neg = s < -1e-6;
  const x = Math.round(Math.abs(s));
  return `${neg ? "−" : ""}${Math.floor(x / 60)}:${pad(x % 60)}`;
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
  const texts = d.texts ?? [];
  if (texts.length) {
    const a = Math.min(...texts.map((x) => x.from));
    const b = Math.max(...texts.map((x) => x.to));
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
  if (lo < hi) return { start: lo, end: hi };
  return { start: d.allRange.min, end: d.allRange.max };
}
function sceneTMOf(d: ShowData): TimeMap {
  const w = sceneWinOf(d);
  return new TimeMap(w.start, w.end, { rate: d.timebase ?? DEFAULT_RATE });
}
export class ShowEditor {
  private root: HTMLElement;
  private host: ShowHost;
  private data: ShowData | null = null;
  private open = false;
  /** 谱面视窗：viewStart 起、viewSpan 跨多少年；默认本场存在区间，可横向平移 */
  private viewStart = 0;
  private viewSpan = 1;
  private lastSceneKey = "";
  private panRaf = 0;
  private zoomRaf = 0;
  private sel: ShowSel = null;
  /** 谱面条上是否显示区间文字（工具栏开关，会话内） */
  private hideSpanLabels = false;
  /** 吸附分类（剪映式开关）：播放头 / 素材端点 / 刻度 */
  private snapOn = { playhead: true, edges: true, grid: true };
  /** 谱面类型聚焦：all = 不过滤 */
  private kindFilter: "all" | "place" | "route" | "text" | "camera" | "skeleton" | "sound" = "all";
  /** 谱面多选的条 key（Shift 点选 / 框选）。sel 仍指向主项，检视器只显示主项。 */
  private multiKeys: string[] = [];
  /** 检视器现在住在工具坞「属性」面板里的那块容器（null = 没挂上） */
  private propsEl: HTMLElement | null = null;
  /** 挂过委托监听的检视容器：同一块容器只挂一次（WeakSet：面板重建掉的文件自动走） */
  private propsWired = new WeakSet<HTMLElement>();
  private prop: keyof Omit<AnimProps, "trail"> = "opacity";
  /** 关键帧复制板：只存当前属性的整组帧，进程内有效，不落盘 */
  private keyClip: { prop: keyof Omit<AnimProps, "trail">; keys: PlaceKeyframe[] } | null = null;
  /** 片段关键帧复制板：与素材级的 keyClip 分开，只存当前属性 */
  private clipKeyClip: { prop: string; keys: ClipKey[] } | null = null;
  /** 片段级关键帧编辑器状态（与素材自带关键帧分开） */
  private clipProp: Record<"place" | "route" | "text", string> = { place: "opacity", route: "opacity", text: "opacity" };
  private clipSelT: number | null = null;
  private height = 540;
  /** 演出册列宽（px）；<= PL_MINI 时收成只剩层号 */
  private plWidth = PL_DEFAULT_W;
  /** 演出册筛选词：只影响左栏显示，不写盘 */
  private plFilter = "";
  private raf = 0;
  private lastActive: string | null = null;  private lastSig = "";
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
    curS?: number;
    curE?: number;
    t0?: number;
    win?: { start: number; end: number };
    guide?: HTMLElement;
  } = null;
  private dragMat: { kind: "place" | "route"; id: string; name: string } | null = null;
  /** 拖拽尾巴 click：按本次手势的位移/时间判定，别再让全局标记吞掉下一次真点击 */
  private clickGuard = new DragClickGuard();
  private guardMove = (ev: PointerEvent) => this.clickGuard.move(ev);
  private guardUp = (ev: PointerEvent) => this.clickGuard.end(ev);
  private guardCancel = () => this.clickGuard.cancel();
  /** 演出册：长按计时 / 拖动排序（与谱面条拖拽分开，互不抢事件） */
  private plPressTimer = 0;
  private plPressRow: HTMLElement | null = null;
  private plPressCleanup: (() => void) | null = null;
  private plDragRow: HTMLElement | null = null;
  private plDragList: HTMLElement | null = null;
  private plGhost: HTMLElement | null = null;
  private plDropRow: HTMLElement | null = null;
  private plDropAfter = false;
  private plDragStart = { x: 0, y: 0 };
  private plDragMove: ((e: PointerEvent) => void) | null = null;
  private plDragUp: ((e: PointerEvent) => void) | null = null;
  private plDragCancel: ((e?: PointerEvent) => void) | null = null;
  /** 拖拽期间来的重绘：先记下，松手后补一次 */
  private renderDeferred = false;
  /** 拖拽中的浮层被重建冲掉时，用它把条重新拎出来 */
  private dragRestore: (() => void) | null = null;
  /** 拖到「假装的轨」上落下来后，把那一层滚进视野 */
  private scrollLaneAfterRender: number | null = null;
  private scrollSel = false;
  private laneW = 900;

  constructor(parent: HTMLElement, host: ShowHost) {
    this.host = host;
    this.height = Math.max(MIN_SHOW_H, Math.round(host.getShowHeight() || 540));
    this.plWidth = clamp(Math.round(host.getShowPlWidth() || PL_DEFAULT_W), PL_MINI_W, PL_MAX_W);
    this.root = parent.createDiv({ cls: "fy-show is-hidden" });
    bindTermHints(this.root);
    this.applyHeight();
    this.root.addEventListener("click", (ev) => this.onClick(ev));
    // 双击谱面上的文字条 = 直接进打字态（与画布上双击一致）；单击仍然只是选中出框
    this.root.addEventListener("dblclick", (ev) => {
      const bar = (ev.target as HTMLElement).closest("[data-bar]") as HTMLElement | null;
      const key = bar?.dataset.bar ?? "";
      if (!key.startsWith("t:")) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.selectTextFromCanvas(key.slice(2), true);
    });
    this.root.addEventListener("dblclick", (ev) => this.onDblClick(ev));
    this.root.addEventListener("pointerdown", (ev) => this.onPointerDown(ev));
    this.root.addEventListener("contextmenu", (ev) => this.onContextMenu(ev));
    // 拖拽尾巴判定：指针位移/松手坐标要跟着整段手势走，不能只看某个元素上的 move
    window.addEventListener("pointermove", this.guardMove, { passive: true, capture: true });
    window.addEventListener("pointerup", this.guardUp, true);
    window.addEventListener("pointercancel", this.guardCancel, true);
    this.root.addEventListener("input", (ev) => this.onInput(ev));
    this.root.addEventListener("change", (ev) => this.onChange(ev));
    this.root.addEventListener("dragstart", (ev) => this.onDragStart(ev));
    this.root.addEventListener("dragover", (ev) => this.onDragOver(ev));
    this.root.addEventListener("dragleave", () => this.hideDrag());
    this.root.addEventListener("drop", (ev) => this.onDrop(ev));
    this.root.addEventListener("dragend", () => this.hideDrag());
    this.root.addEventListener("wheel", (ev) => this.onWheel(ev), { passive: false });
    // 键盘：演出册行 Enter/空格切换；谱面条 Enter/空格选中
    this.root.addEventListener("keydown", (ev) => {
      const t0 = ev.target as HTMLElement;
      if (ev.key === "Escape" && t0.matches("[data-pl-filter]")) {
        ev.preventDefault();
        ev.stopPropagation();
        this.plFilter = "";
        const inp = t0 as HTMLInputElement;
        inp.value = "";
        (inp.closest(".fy-show-filter") as HTMLElement | null)?.addClass("is-empty");
        this.applyPlFilter();
        inp.blur();
        return;
      }
      const typing = !!t0.closest("input,textarea,select,[contenteditable]");
      if (!typing && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "c") {
        ev.preventDefault();
        ev.stopPropagation();
        void this.duplicateSelected();
        return;
      }
      if (!typing && (ev.key === "Delete" || ev.key === "Backspace")) {
        ev.preventDefault();
        ev.stopPropagation();
        void this.deleteSelected();
        return;
      }
      if (!typing && ev.altKey && (ev.key === "ArrowLeft" || ev.key === "ArrowRight")) {
        const row = this.selRow();
        if (row && row.start != null) {
          ev.preventDefault();
          ev.stopPropagation();
          const step = ev.shiftKey ? 0.25 : 1;
          const d = ev.key === "ArrowLeft" ? -step : step;
          void this.commitInterval(row, row.start + d, (row.end ?? row.start + 0.5) + d);
          return;
        }
      }
      if (ev.key !== "Enter" && ev.key !== " ") return;
      const t = ev.target as HTMLElement;
      if (t.closest("input,textarea,select,button")) return;
      const row = t.closest(".row[data-show]") as HTMLElement | null;
      if (row) {
        ev.preventDefault();
        ev.stopPropagation();
        row.click();
        return;
      }
      const bar = t.closest("[data-bar]") as HTMLElement | null;
      if (bar?.dataset.bar) {
        ev.preventDefault();
        ev.stopPropagation();
        this.selectTrack(bar.dataset.bar);
      }
    });
  }

  get visible(): boolean {
    return this.open;
  }

  /** 状态章「退出演出」：不用打开演出台也能熄灭当前演出。 */
  async exitShow(): Promise<void> {
    if (!this.data?.activePath) return;
    await this.switchTo("", "");
  }

  setVisible(on: boolean) {
    if (this.open === on) return;
    this.open = on;
    this.root.toggleClass("is-hidden", !on);
    if (on) {
      this.noteTermHints();
      this.applyHeight();
      this.refresh();
      this.startRaf();
    } else {
      closeTermCard();
      this.stopRaf();
      this.endPlaylistPress(false);
      this.cancelPlaylistDrag();
      // 属性面板里那块检视器是演出台画的：台子收了，它也得跟着退场
      this.host.refreshProps();
    }
  }

  /** 术语小注只轻提示一次：之后 ? 一直在，但不再弹通知打扰。 */
  private noteTermHints(): void {
    const s = this.host.plugin.settings;
    if (s.termHintSeen) return;
    s.termHintSeen = true;
    void this.host.plugin.saveData(s);
    new Notice(
      "术语旁有 ?：时基 / 轨道 / 调度 / 运镜 / 聚焦 / 全部年代，点一下看解释（只提示这一次）",
      6000
    );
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
    this.invalidateRows();
    const next = this.host.getData();
    // 写回在飞：索引回来的可能还是改动前的快照，
    // 这几列以本地为准，否则刚乐观上屏的落点会被打回原位（拖完跳一下就是这个）
    if (this.pendingWrites > 0 && this.data && next.activePath === this.data.activePath) {
      next.lanes = this.data.lanes;
      next.trackKeys = this.data.trackKeys;
      next.texts = this.data.texts;
      next.cameras = this.data.cameras;
      // 标点 / 路线的区间写在各自那篇笔记里，索引要等重建才追上；
      // 不保住本地这两列，写完这一次 refresh 就会把条打回旧位置，重建后再跳回来（闪）
      next.places = this.data.places;
      next.routes = this.data.routes;
      // 覆盖片段刚松手就已经乐观上屏；演出文件还没落盘时别让索引里的旧 range 打回来
      next.clipRanges = this.data.clipRanges;
      next.schedule = this.data.schedule;
      next.timebase = this.data.timebase;
    }
    this.data = next;
    const active = this.data.activePath;
    if (active !== this.lastActive) {
      this.lastActive = active;
      this.sel = null;
      this.host.refreshProps();
        // 全库总览不强行改年份；具体一场演出才把播放头放到开场
      if (this.open && active) this.host.setYear(this.sceneWin().start);
    }
    // 视窗跟着当前场景的 `存在:` 走；场景换了/范围变了就重置到本场，
    // 同一场里的平移（panbar）不会被普通 refresh 冲掉。
    const wv = this.sceneWin();
    const sceneKey = `${active}|${wv.start}|${wv.end}`;
    if (sceneKey !== this.lastSceneKey) {
      this.lastSceneKey = sceneKey;
      this.viewStart = wv.start;
      this.viewSpan = Math.max(1, wv.end - wv.start);
    }
    this.clampViewToContent();
    // 只浏览整包时没有 activePath：这时候 sceneWin 是全库时间域，不能把年份
    // 设成它的起点，否则 184 年才出现的标点会被一上来就过滤掉。
    if (this.open && this.data.activePath && this.host.getYear() == null) {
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
    this.endPlaylistPress(false);
    this.cancelPlaylistDrag();
    window.removeEventListener("pointermove", this.guardMove, true);
    window.removeEventListener("pointerup", this.guardUp, true);
    window.removeEventListener("pointercancel", this.guardCancel, true);
    this.renderDeferred = false;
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
    return { start: this.viewStart, end: this.viewStart + this.viewSpan };
  }

  /** 时间轴内容边界 = 本场存在区间 ∪ 各素材区间（各向外扩一个素材宽度）∪ 镜头帧。
   *  没素材时就是本场区间，滑块铺满、没有可滚的空白。 */
  private contentExtent(): { min: number; max: number } {
    const d = this.data;
    if (!d) return { min: 0, max: 1 };
    const base = this.sceneWin();
    let min = base.start;
    let max = base.end;
    const add = (s: number | null | undefined, e: number | null | undefined, margin = true) => {
      if (s == null || !isFinite(s)) return;
      const be = e == null || !isFinite(e) ? s + 0.5 : e;
      const dur = Math.max(0.5, be - s);
      min = Math.min(min, s - (margin ? dur : 0));
      max = Math.max(max, be + (margin ? dur : 0));
    };
    for (const c of this.rows()) add(c.start, c.end);
    const drag = this.dragging;
    if (drag && drag.curS != null && drag.curE != null) add(drag.curS, drag.curE);
    return { min, max };
  }

  private clampViewToContent(): void {
    const ext = this.contentExtent();
    const span = this.viewSpan;
    if (ext.max - ext.min <= span) this.viewStart = (ext.min + ext.max - span) / 2;
    else this.viewStart = clamp(this.viewStart, ext.min, ext.max - span);
  }

  /** 滑块位置：左 = 看更多年（缩小），右 = 看更细（放大）。
   *  和轨道右侧的「＋」同向——原先按 log(span) 归一化，放大反而往左跑。 */
  private zoomPct(span: number): number {
    const lo = Math.log(ZOOM_MIN);
    const hi = Math.log(ZOOM_MAX);
    const t = clamp(((Math.log(clamp(span, ZOOM_MIN, ZOOM_MAX)) - lo) / (hi - lo)) * 100, 0, 100);
    return 100 - t;
  }

  private spanAtPct(pct: number): number {
    const lo = Math.log(ZOOM_MIN);
    const hi = Math.log(ZOOM_MAX);
    return Math.exp(lo + ((100 - clamp(pct, 0, 100)) / 100) * (hi - lo));
  }

  /** 缩放时保持视窗中心；立即改状态，DOM 下一帧重渲染 */
  private setViewSpan(span: number, center = this.viewStart + this.viewSpan / 2): void {
    this.viewSpan = clamp(span, ZOOM_MIN, ZOOM_MAX);
    this.viewStart = center - this.viewSpan / 2;
    this.clampViewToContent();
    if (this.zoomRaf) return;
    this.zoomRaf = requestAnimationFrame(() => {
      this.zoomRaf = 0;
      this.rerenderScore();
    });
  }

  private zoomBy(factor: number): void {
    this.setViewSpan(this.viewSpan / factor);
  }

  /** 滚轮手势：Ctrl/⌘+滚轮 = 缩放（停着以光标为锚，播放中以播放头为锚）；
   *  Shift+滚轮或触控板横滚 = 横向浏览；普通竖滚不接管，留给轨道纵向滚动。 */
  private onWheel(ev: WheelEvent): void {
    const score = (ev.target as HTMLElement).closest(".fy-show-score") as HTMLElement | null;
    if (!score || !this.data) return;
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    const rect = rl?.getBoundingClientRect();
    if (!rect || rect.width < 8) return;
    const horizontal = Math.abs(ev.deltaX) > Math.abs(ev.deltaY);
    if (ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      const factor = Math.exp(-ev.deltaY * 0.0016);
      this.zoomAt(ev.clientX, this.viewSpan / factor);
      return;
    }
    if (ev.shiftKey || horizontal) {
      ev.preventDefault();
      const px = horizontal ? ev.deltaX : ev.deltaY;
      this.viewStart += (px / rect.width) * this.viewSpan;
      this.clampViewToContent();
      this.scheduleScoreRender();
    }
  }

  /** 缩放锚点：停着看时光标在哪就锚哪（直接Manipulation）；
   *  播放中锚在播放头上，免得缩放一下把正在演的位置甩出画面。 */
  private zoomAt(clientX: number, span: number): void {
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    const rect = rl?.getBoundingClientRect();
    if (!rect) return;
    const w = this.viewWin();
    const old = Math.max(1e-6, w.end - w.start);
    const by = this.host.getYear();
    let frac = clamp((clientX - rect.left) / rect.width, 0, 1);
    if (by != null && this.host.isPlaying()) frac = clamp((by - w.start) / old, 0, 1);
    const next = clamp(span, ZOOM_MIN, ZOOM_MAX);
    this.viewSpan = next;
    this.viewStart = w.start + frac * old - frac * next;
    this.clampViewToContent();
    this.scheduleScoreRender();
  }
  private tm(): TimeMap {
    return this.data ? sceneTMOf(this.data) : new TimeMap(0, 1, {});
  }
  private activeMeta(): ShowSceneMeta | null {
    if (!this.data) return null;
    return this.data.scenes.find((s) => s.path === this.data!.activePath) ?? null;
  }
  private rowsMemo: { data: ShowData; lanes: TrackRow[][] } | null = null;

  /** 一次 pointermove 会把 rowsByLane 用好些遍（吸附、落轨结算、轨号换算、边界）。
   *  数据没换就复用上一份；渲染 / 写回时作废。 */
  private invalidateRows(): void {
    this.rowsMemo = null;
  }

  private rowsByLane(): TrackRow[][] {
    if (!this.data) return [];
    if (this.rowsMemo && this.rowsMemo.data === this.data) return this.rowsMemo.lanes;
    const d = this.data;
    const layerOf = (name: string) => d.layers.find((l) => l.name === name);
    // 通用轨：素材归属只看 `轨道:` 的二维排布，不再按图层分组。
    // 文字天然属于故事；标点/路线仍只接受当前故事文件夹里的素材。
    const ownFolder = d.activePath ? d.activePath.split("/").slice(0, -1).join("/") : "";
    const inOwnFolder = (path: string) => !ownFolder || path.startsWith(ownFolder + "/");
    const pool = new Map<string, TrackRow>();
    for (const t of d.texts ?? []) {
      pool.set("t:" + t.id, {
        key: "t:" + t.id,
        kind: "text",
        text: t,
        name: t.text,
        layerName: "文字",
        color: safeColor(t.tone, "#b08442"),
        hidden: !!d.clipHidden["t:" + t.id],
        start: t.from,
        end: t.to,
        keys: [],
        order: 10000,
      });
    }
    for (const c of d.cameras ?? []) {
      pool.set("c:" + c.id, {
        key: "c:" + c.id,
        kind: "camera",
        cam: c,
        name: c.name || "镜头",
        layerName: "镜头",
        color: "#7f8fae",
        hidden: !!d.clipHidden["c:" + c.id],
        start: c.from,
        end: c.to,
        keys: [],
        order: 10000,
      });
    }
    for (const p of d.places) {
      if (d.activePath && !inOwnFolder(p.path)) continue;
      const l = layerOf(p.layer);
      pool.set("p:" + p.id, {
        key: "p:" + p.id,
        kind: "place",
        place: p,
        name: p.label || p.title,
        layerName: p.layer,
        color: safeColor(l?.color, "#8a8f98"),
        hidden: !!d.clipHidden["p:" + p.id],
        start: p.start,
        end: p.end,
        spans: spansOf(p),
        fuzzyS: !!p.fuzzyStart,
        fuzzyE: !!p.fuzzyEnd,
        keys: this.clipKeysForRow(p),
        order: l ? l.order : -999,
      });
    }
    for (const r of d.routes) {
      if (d.activePath && !inOwnFolder(r.path)) continue;
      const l = layerOf(r.layer || "");
      pool.set("r:" + r.path, {
        key: "r:" + r.path,
        kind: "route",
        route: r,
        name: r.name,
        layerName: r.layer || "未挂靠",
        color: safeColor(r.color || l?.color, "#5b7d8c"),
        hidden: !!d.clipHidden["r:" + r.path],
        start: r.start,
        end: r.end,
        keys: [],
        order: l ? l.order : -998,
      });
    }
    // 骨架：图志级素材，演出只引用 sk:<id>；时间窗与地图同一套年份语义
    const studio = routeStudioOf(this.host.plugin.settings);
    const sceneRange = this.host.plugin.settings.activeScene ? this.host.plugin.index.sceneRange ?? null : null;
    const rangeOfPlace = (id: string) => {
      const p = d.places.find((x) => x.id === id);
      return p && p.start != null && p.end != null ? { start: p.start, end: p.end } : null;
    };
    for (const sk of studio.skeletons) {
      const info = skeletonRowInfo(sk, studio, {
        fromRange: rangeOfPlace(sk.fromId),
        toRange: rangeOfPlace(sk.toId),
        sceneRange,
      });
      pool.set(info.key, {
        key: info.key,
        kind: "skeleton",
        skeleton: sk,
        name: info.name,
        layerName: "骨架",
        color: info.color,
        hidden: !!d.clipHidden[info.key],
        start: info.start,
        end: info.end,
        keys: [],
        order: 0,
      });
      for (const layer of studio.skins[sk.id] ?? []) {
        const k = skinKey(sk.id, layer.id);
        pool.set(k, {
          key: k,
          kind: "skeleton",
          skeleton: sk,
          materialKindName: "皮肤",
          name: `皮肤 · ${layer.name}`,
          layerName: "骨架",
          color: layer.color,
          hidden: !!d.clipHidden[k],
          start: info.start,
          end: info.end,
          keys: [],
          order: 0,
        });
      }
      for (const a of studio.anims[sk.id] ?? []) {
        const k = animKey(sk.id, a.id);
        pool.set(k, {
          key: k,
          kind: "skeleton",
          skeleton: sk,
          materialKindName: "动画",
          name: `动画 · ${a.mode === "travel" ? "点沿线走" : "线生长"}`,
          layerName: "骨架",
          color: info.color,
          hidden: !!d.clipHidden[k],
          start: a.from,
          end: a.to,
          keys: [],
          order: 0,
        });
      }
    }
    // 音效：每条 cue 一根条（key = snd:<id>），跟普通素材一起排轨
    const sw = this.sceneWin();
    const tmDur = this.tm().duration;
    const rate = tmDur > 0 ? (sw.end - sw.start) / tmDur : 1;
    for (const c of d.sounds ?? []) {
      const key = `snd:${c.id}`;
      const entry = soundEntryOf(c.soundId);
      const secs = entry?.seconds ?? 0.6;
      pool.set(key, {
        key,
        kind: "sound",
        soundCue: c,
        name: entry?.name ?? c.soundId,
        layerName: "音效",
        color: "#7a5ea8",
        hidden: false,
        start: c.at,
        end: c.at + Math.max(0.15, secs * rate),
        keys: [],
        order: 0,
      });
    }
    // 片段显式覆盖：谱面条目、属性面板都按「有效区间」显示（与播放/导出同口径）
    for (const row of pool.values()) {
      const range = d.clipRanges[row.key];
      if (!range) continue;
      // 多段生命：片段只裁段，不能把点拉到空档里（单段仍走上限整段替换的老口径）
      if (row.kind === "place" && row.spans && row.spans.length > 1) {
        row.overridden = true;
        row.clipRange = { start: range.start, end: range.end };
        const effSpans = effectiveSpans(row.spans, range);
        if (!effSpans.length) {
          row.clipEmpty = true;   // 条目不删：体检里另有提示，谱面标成空档
          continue;
        }
        const env = spanEnvelope(effSpans);
        row.spans = effSpans;
        row.start = env.start;
        row.end = env.end;
        row.fuzzyS = !!env.fuzzyStart;
        row.fuzzyE = !!env.fuzzyEnd;
        continue;
      }
      const eff = effectiveRange(
        { start: row.start, end: row.end, fuzzyStart: row.fuzzyS, fuzzyEnd: row.fuzzyE },
        range
      );
      row.start = eff.start;
      row.end = eff.end;
      row.fuzzyS = eff.fuzzyStart;
      row.fuzzyE = eff.fuzzyEnd;
      row.overridden = eff.overridden;
      row.clipRange = eff.overridden ? { start: eff.start, end: eff.end } : null;
    }
    const lanes: TrackRow[][] = [];
    for (const lane of d.lanes ?? []) {
      const clips = lane
        .map((key) => pool.get(key))
        .filter((r): r is TrackRow => !!r)
        .sort((a, b) => (a.start ?? 0) - (b.start ?? 0) || a.name.localeCompare(b.name, "zh"));
      lanes.push(clips);   // 空轨照样是一层，谱面要占一行，落位才对得上
    }
    this.rowsMemo = { data: d, lanes };
    return lanes;
  }

  /** 当前所有轨上的素材（拍平），用于选择 / 边界 / 吸附。 */
  private rows(): TrackRow[] {
    return this.rowsByLane().flat();
  }

  /** 当前通用轨（上→下）；一条轨可以有多条素材。 */
  private laneRows(): TrackRow[][] {
    return this.rowsByLane();
  }

  private rowOf(key: string): TrackRow | null {
    return this.rows().find((r) => r.key === key) ?? null;
  }
  /** 素材在 `轨道:` 里的真实轨号（不是渲染出来的第几条——空轨不渲染，两套序号会错位）。 */
  private laneIndexOf(key: string): number {
    return this.laneMatrix().findIndex((lane) => lane.includes(key));
  }

  /** `轨道:` 的层序和谱面渲染出来的行序现在是一比一的（空轨也占一行），
   *  所以轨号可以直接用；越界（拖到下面假装出来的层）返回 -1 让调用方走浮层。 */
  private domLaneIndexOf(rawIdx: number): number {
    const rendered = this.rowsByLane();
    return rawIdx >= 0 && rawIdx < rendered.length ? rawIdx : -1;
  }

  /** 指针命中的那条渲染行 ↔ `轨道:` 里的层号。 */
  private rawLaneOfDom(domIdx: number): number {
    return domIdx;
  }

  private laneIntervals(override?: { key: string; from: number | null; to: number | null }): Map<string, { from: number | null; to: number | null }> {
    const map = new Map<string, { from: number | null; to: number | null }>();
    for (const r of this.rows()) map.set(r.key, { from: r.start, to: r.end });
    if (override) map.set(override.key, { from: override.from, to: override.to });
    return map;
  }

  private clipsOverlap(
    a: { from: number | null; to: number | null } | undefined,
    b: { from: number | null; to: number | null } | undefined
  ): boolean {
    if (!a || !b || a.from == null || b.from == null) return false;
    const ae = a.to ?? a.from + 0.5;
    const be = b.to ?? b.from + 0.5;
    return a.from < be - 1e-9 && b.from < ae - 1e-9;
  }

  private laneHasConflict(
    lanes: string[][],
    laneIdx: number,
    key: string,
    from: number | null,
    to: number | null,
    intervals: Map<string, { from: number | null; to: number | null }>
  ): boolean {
    const interval = { from, to };
    return (lanes[laneIdx] ?? []).some((k) => k !== key && this.clipsOverlap(interval, intervals.get(k)));
  }

  /** 同轨撞时间就找最近的空轨；一条空轨都没有时在最上面新开一条。
   *  返回新的轨道数组（可能与原数组相同）。 */
  private settleLane(key: string, from: number | null, to: number | null, hint?: DropHint): string[][] {
    return this.settleLaneAt(key, from, to, hint).lanes;
  }

  /** 落轨结算，并且回答「素材真正会落到哪」。
   *  `hint` = 拖拽时的目标轨（指针所在轨 / 明确要求新开轨）；
   *  目标轨被占就按就近空轨回退，全都被占就新开。预览和提交共用它，落点才所见即所得。 */
  private settleLaneAt(
    key: string,
    from: number | null,
    to: number | null,
    hint?: DropHint
  ): { lanes: string[][]; index: number; create: "top" | "bottom" | null; virtual: boolean } {
    const base = this.laneMatrix();
    const lanes = base.map((lane) => [...lane]);
    const intervals = this.laneIntervals({ key, from, to });
    const current = lanes.findIndex((lane) => lane.includes(key));
    const strip = () => {
      if (current >= 0) lanes[current] = lanes[current].filter((k) => k !== key);
    };
    const done = (create: "top" | "bottom" | null) => {
      // 轨号按 `轨道:` 原样报（空轨也是一层），预览才指得准谱面上那条轨；
      // virtual = 这一层谱面还没渲染出来，得靠浮层画
      const index = lanes.findIndex((lane) => lane.includes(key));
      const shown = this.root.querySelectorAll(".fy-show-score .trk[data-lane-idx]").length;
      return { lanes, index, create, virtual: index >= shown };
    };

    if (hint?.create === "top") {
      strip();
      lanes.unshift([key]);
      return done("top");
    }
    if (hint?.create === "bottom" || (hint?.preferred != null && hint.preferred >= lanes.length)) {
      // 落到「假装」出来的下面几层：中间补空轨，素材就停在指针那一层
      strip();
      while (lanes.length < (hint?.preferred ?? lanes.length)) lanes.push([]);
      lanes.push([key]);
      return done(null);
    }

    const start = hint?.preferred ?? current;
    if (start >= 0 && !this.laneHasConflict(lanes, start, key, from, to, intervals)) {
      if (current !== start) {
        strip();
        lanes[start].push(key);
      }
      return done(null);
    }

    strip();
    const origin = start >= 0 ? start : 0;
    const n = lanes.length;
    let target = -1;
    for (let dist = 0; dist < Math.max(1, n); dist++) {
      for (const idx of dist === 0 ? [origin] : [origin - dist, origin + dist]) {
        if (idx < 0 || idx >= n || target >= 0) continue;
        if (!this.laneHasConflict(lanes, idx, key, from, to, intervals)) target = idx;
      }
      if (target >= 0) break;
    }
    if (target >= 0) lanes[target].push(key);
    else {
      lanes.unshift([key]);
      return done("top");
    }
    return done(null);
  }

  /** 把一条素材移到指定轨；目标轨时间撞了就拒绝（返回 null）。 */
  private moveToLane(key: string, target: number): string[][] | null {
    const lanes = this.laneMatrix().map((lane) => [...lane]);
    const row = this.rowOf(key);
    if (!row) return null;
    const intervals = this.laneIntervals();
    if (target < 0 || target >= lanes.length) return null;
    if (this.laneHasConflict(lanes, target, key, row.start, row.end, intervals)) return null;
    const cur = lanes.findIndex((lane) => lane.includes(key));
    if (cur === target) return lanes;
    if (cur >= 0) lanes[cur] = lanes[cur].filter((k) => k !== key);
    lanes[target].push(key);
    return lanes;   // 搬空的轨留着，不顺手抹掉一层
  }

  /** 只把轨道排布写进内存（不落盘、不重绘）：和素材时间同一帧生效，
   *  否则写回中间会出现「时间已改、还在旧轨」的跳回帧。 */
  private stageLanes(next: string[][]): void {
    if (!this.data) return;
    const clean = compactLanes(next.map((lane) => lane.filter(Boolean)));
    this.data.lanes = clean;
    this.data.trackKeys = clean.flat();
    this.invalidateRows();
  }

  private storyPath(): string {
    return this.host.getData().activePath || this.data?.activePath || "";
  }

  private async readStoryRaw(path: string): Promise<string | null> {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return null;
    try { return await this.host.app.vault.read(f); } catch { return null; }
  }

  private pushStoryUndo(label: string, path: string, before: string | null, after: string | null, lanes?: { before: string[][]; after: string[][] }): void {
    // 轨道只落 v1：撤销项记「哪场 + 改前改后矩阵」（笔记原文只在同一次操作里真变了才带上）。
    if (lanes) {
      this.host.plugin.pushShowUndo(label, path, lanes.before, lanes.after, { before, after });
      return;
    }
    if (!before || !after || before === after) return;
    this.host.pushOp(label, () => this.host.writeRaw(path, before), () => this.host.writeRaw(path, after));
  }

  /** 关闭 v1：改轨只读（演出笔记 `轨道:` 只作只读回退）。 */
  private lanesLocked(path: string): boolean {
    if (!this.host.plugin.showEditLocked(path)) return false;
    new Notice(
      "方舆：演出数据已关闭，轨道/顺序只读。\n" +
        "可重新开启演出数据；需要把 v1 轨道带回演出笔记时，执行一次性命令「迁移：把演出数据写回演出笔记」。",
      8000
    );
    return true;
  }

  /** 写回轨道矩阵。
   *  `opts.before`：这次操作真正开始前的矩阵。拖动改区间时内存里的矩阵已经先 stage 成新值，
   *  这里必须用调用方留下的旧快照，否则撤销项会拿「改后」和「改后」比，被当成无变化丢掉。
   *  `opts.record=false`：由调用方把轨道回滚附到同一次手势已有的撤销项上（一次操作一条撤销）。 */
  private async writeLanes(
    next: string[][],
    refresh = true,
    label = "改轨道",
    opts?: { before?: string[][]; record?: boolean }
  ): Promise<boolean> {
    const live = this.host.getData();
    const path = live.activePath || this.data?.activePath || "";
    if (!path) return false;
    if (this.lanesLocked(path)) return false;
    const beforeLanes = copyLanes(opts?.before ?? this.laneMatrix());
    // 空轨只保留末尾一条作为落点，其余空轨在保存时清掉
    const clean = compactLanes(next.map((lane) => lane.filter(Boolean)));
    const owner = this.data && this.data.activePath === path ? this.data : null;
    const prev = owner ? { lanes: owner.lanes, keys: owner.trackKeys } : null;
    if (owner) {
      owner.lanes = clean;
      owner.trackKeys = clean.flat();
      this.invalidateRows();
      this.render();
    }
    let ok = false;
    try {
      // 唯一写路径：`方舆/演出/`。v1 开启时缺失映射会先显式登记；v1 关闭时只读，不写笔记。
      ok = (await this.host.plugin.writeStoryLanes(path, clean)) === "v1";
    } catch { ok = false; }
    if (!ok) {
      if (owner && prev) {
        owner.lanes = prev.lanes;
        owner.trackKeys = prev.keys;
        this.invalidateRows();
        this.render();
      }
      new Notice("方舆：轨道写回失败（演出数据可能已关闭，或演出索引尚未就绪）");
      return false;
    }
    if (opts?.record !== false) this.host.plugin.pushShowUndo(label, path, beforeLanes, clean);
    if (refresh) this.host.refresh();
    return true;
  }

  /** 一次上屏 + 一次写回：素材列表与 `轨道:` 分两趟写会触发两次 metadataCache changed，
   *  中间那个「索引还没追上就又改一次」的窗口正是我们被咬过的地方（连改丢编辑、半提交）。
   *  实测合并省掉第二次 processFrontMatter 的全部等待。 */
  private async writeFields(next: { texts?: TextMaterial[]; cameras?: CameraClip[]; lanes?: string[][] }, label = "改演出"): Promise<boolean> {
    const live = this.host.getData();
    const path = live.activePath || this.data?.activePath || "";
    if (!path) return false;
    if (next.lanes && this.lanesLocked(path)) return false;
    const beforeLanes = next.lanes ? this.laneMatrix().map((lane) => [...lane]) : null;
    const before = await this.readStoryRaw(path);
    const idx = this.host.plugin.index;
    const meta = idx.sceneNotes.find((x) => x.path === path);
    const owner = this.data && this.data.activePath === path ? this.data : null;
    const sameStory = idx.storyPath === path;
    const clean = next.lanes ? compactLanes(next.lanes.map((lane) => lane.filter(Boolean))) : null;
    const prev = {
      ownerTexts: owner?.texts, metaTexts: meta?.texts, storyTexts: sameStory ? idx.storyTexts : null,
      ownerCams: owner?.cameras, metaCams: meta?.cameras, storyCams: sameStory ? idx.storyCameras : null,
      ownerLanes: owner?.lanes, ownerKeys: owner?.trackKeys,
    };
    const put = (texts: TextMaterial[] | undefined, cams: CameraClip[] | undefined, lanes: string[][] | null) => {
      if (texts) {
        if (owner) owner.texts = texts;
        if (meta) meta.texts = texts;
        if (sameStory) idx.storyTexts = texts;
      }
      if (cams) {
        if (owner) owner.cameras = cams;
        if (meta) meta.cameras = cams;
        if (sameStory) idx.storyCameras = cams;
      }
      if (lanes && owner) {
        owner.lanes = lanes;
        owner.trackKeys = lanes.flat();
      }
      this.invalidateRows();
    };
    put(next.texts, next.cameras, clean);
    this.render();
    let r: Awaited<ReturnType<typeof setSceneStoryFields>>;
    let laneOk = true;
    try {
      if (clean) {
        // 轨道只写 `方舆/演出/`；文字/运镜仍写笔记（这次写回不碰 `轨道:`）。
        laneOk = (await this.host.plugin.writeStoryLanes(path, clean)) === "v1";
      }
      r = await setSceneStoryFields(this.host.app, path, { texts: next.texts, cameras: next.cameras });
    } catch {
      r = { ok: false, texts: [] };
      laneOk = false;
    }
    if (!r.ok || !laneOk) {
      put(prev.ownerTexts, prev.ownerCams, prev.ownerLanes ? prev.ownerLanes.map((l) => [...l]) : null);
      if (meta && prev.metaTexts) meta.texts = prev.metaTexts;
      if (meta && prev.metaCams) meta.cameras = prev.metaCams;
      if (prev.storyTexts) idx.storyTexts = prev.storyTexts;
      if (prev.storyCams) idx.storyCameras = prev.storyCams;
      this.invalidateRows();
      this.render();
      new Notice("方舆：写回失败（演出数据可能已关闭，或演出笔记没有 frontmatter）");
      return false;
    }
    if (next.texts && r.texts.length !== next.texts.length) {
      put(r.texts, undefined, null);
      this.render();
    }
    this.pushStoryUndo(label, path, before, await this.readStoryRaw(path), beforeLanes && clean ? { before: beforeLanes, after: clean } : undefined);
    return true;
  }

  /** 松手那一帧就把新区间落进内存（含索引里的那一份），画面立刻是最终态。
   *  不这么做的话：释放时视窗会被「落点在视窗外就把视窗带过去」那段挪一下，
   *  而条还按旧区间画 → 先闪到一个错位，等几十毫秒后写回回来再跳第二次。
   *  真正的写回稍后在队列里确认，失败由 writeFields 回滚。 */
  private stageInterval(row: TrackRow, from: number, to: number): void {
    const d = this.data;
    if (!d) return;
    const idx = this.host.plugin.index;
    const meta = idx.sceneNotes.find((x) => x.path === d.activePath);
    if (row.text) {
      const list = d.texts.map((t) => (t.id === row.text!.id ? { ...t, from, to } : t));
      d.texts = list;
      if (meta) meta.texts = list;
      if (idx.storyPath === d.activePath) idx.storyTexts = list;
    } else if (row.cam) {
      const list = d.cameras.map((c) => (c.id === row.cam!.id ? { ...c, from, to } : c));
      d.cameras = list;
      if (meta) meta.cameras = list;
      if (idx.storyPath === d.activePath) idx.storyCameras = list;
    } else if (row.place) {
      row.place.start = from;
      row.place.end = to;
    } else if (row.route) {
      row.route.start = from;
      row.route.end = to;
    }
    this.invalidateRows();
  }

  /** 覆盖片段拖动：只改本场的 `clipRanges`，绝不碰素材笔记的内存副本。
   *  素材区间被改了的话，「恢复跟随笔记」清掉覆盖后会读回那个脏值，
   *  界面直到重建索引（reload）才回到笔记里的真实区间。 */
  private stageClipRange(key: string, from: number, to: number): void {
    const d = this.data;
    if (!d) return;
    d.clipRanges = withClipRange(d.clipRanges, key, from, to);
    this.invalidateRows();
  }

  private selectedText(): TextMaterial | null {
    if (!this.sel || this.sel.kind !== "text" || !this.data) return null;
    return this.data.texts.find((t) => t.id === (this.sel as any).id) ?? null;
  }
  private selectedCamera(): CameraClip | null {
    if (!this.sel || this.sel.kind !== "camera" || !this.data) return null;
    return this.data.cameras.find((c) => c.id === (this.sel as any).id) ?? null;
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
    if (this.sel.kind === "text") return this.rows().find((r) => r.text?.id === (this.sel as any).id) ?? null;
    if (this.sel.kind === "camera") return this.rows().find((r) => r.cam?.id === (this.sel as any).id) ?? null;
    return null;
  }
  /** 当前生效的「1 秒 = N 年」 */
  private timebaseOf(d: ShowData | null = this.data): number {
    return d?.timebase ?? DEFAULT_RATE;
  }
  /** 按当前时间映射折算一段年份的播放秒数 */
  private secSpan(a: number | null | undefined, b: number | null | undefined): number {
    if (a == null || b == null) return 0;
    const tm = this.tm();
    return Math.max(0, tm.playAt(b) - tm.playAt(a));
  }

  // ---------- 渲染 ----------

  private render() {
    // 拖拽中途来的整块重绘先挂起：它会把浮层里的条换回原位的旧节点，
    // 表现就是「本体留在原地，只有虚线框在跟手」
    if (this.dragging || this.plDragRow || this.plPressRow) { this.renderDeferred = true; return; }
    this.invalidateRows();
    if (!this.data) return;
    const d = this.data;
    const idx = Math.max(0, d.scenes.findIndex((s) => s.path === d.activePath));
    const n = d.scenes.length;
    const oldRl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (oldRl && oldRl.clientWidth > 0) this.laneW = oldRl.clientWidth;
    this.root.innerHTML = `${this.headerHTML(d, idx, n)}${this.bodyHTML(d, idx, n)}${this.footHTML(d)}`;
    void this.ensureSoundWaves();
    this.ensureResizeHandle();
    this.bindIcons();
    this.applyPlFilter();
    this.paintMulti();
    this.applyPlayhead();
    this.scrollToShowLane();
    this.repaintProps();
    this.dragRestore?.();
  }

  /** 刚拖出来的那一层如果只露了一半，把它整条滚进视野。 */
  private scrollToShowLane(): void {
    const want = this.scrollLaneAfterRender;
    if (want == null) return;
    this.scrollLaneAfterRender = null;
    requestAnimationFrame(() => {
      const trk = this.root.querySelector(`.fy-show-score .trk[data-lane-idx="${want}"]`) as HTMLElement | null;
      trk?.scrollIntoView({ block: "nearest" });
    });
  }

  /** render() 会重写 innerHTML，把手必须每次补回 */
  private ensureResizeHandle() {
    const rz = this.root.createDiv({ cls: "fy-show-resize" });
    rz.title = "拖动调整演出台高度";
    rz.addEventListener("pointerdown", (ev) => this.startResize(ev));
  }

  /** 身份行：左边「我在哪一场」，中间传输控制，右边全局动作。
   *  编辑条不在这一行——它跟着内容区走。 */
  private async ensureSoundWaves(): Promise<void> {
    const ids = [...new Set((this.data?.sounds ?? []).map((c) => c.soundId))];
    if (!ids.length) return;
    const added = await this.host.plugin.soundLibrary.ensurePeaks(ids);
    if (added) this.rerenderScore();
  }

  private headerHTML(d: ShowData, idx: number, n: number): string {
    const meta = this.activeMeta();
    const w = this.sceneWin();
    const range = fmtSpan(w.start, w.end);
    const texts = d.texts?.length ?? 0;
    const canU = this.host.canUndo();
    const canR = this.host.canRedo();
    // 未选演出时不报时间域：那会退化成全库 -5000–3000，看起来像"这场演出有八千年"
    const note = d.activePath
      ? `${esc(d.activeFolder || "根目录")} · ${range} · ${texts} 条文字${meta?.mtime ? " · " + new Date(meta.mtime).toLocaleDateString("zh-CN") : ""}`
      : "未选演出 · 从左边演出册选一场";
    return `<header class="fy-show-head">
      <div class="fy-show-id">
        <div class="title-row"><h2>${esc(d.activeName || "未选演出")}</h2><button class="tag" data-open-scene ${d.activePath ? "" : "disabled"} title="${d.activePath ? "打开演出笔记（文字 / 时基 / 调度 / 镜头在 frontmatter）" : ""}">${d.activePath ? esc(d.scenes.find((s) => s.path === d.activePath)?.type || "演出") : "未选"}</button><span class="fy-clock" data-clock title="当前时间 / 本场总时长"></span></div>
        <div class="note">${note}</div>
      </div>
      ${this.editLeftHTML(d)}
      ${this.editRightHTML(d)}
      ${this.transportHTML(d)}
      <div class="fy-show-actions">
        <button class="abtn" data-present title="演示模式：藏起工具坞 / 状态栏 / 演出台，只留字幕和播放条">演示</button>
        <button class="abtn" data-undo ${canU ? "" : "disabled"} title="撤销（Ctrl+Z）">↶</button>
        <button class="abtn" data-redo ${canR ? "" : "disabled"} title="重做（Ctrl+Shift+Z）">↷</button>
        <button class="abtn" data-show-more title="导出与更多">⋯</button>
        <button class="abtn text" data-close title="收起演出台">收起</button>
      </div>
    </header>`;
  }

  /** 演出册筛选：只过滤左栏的行，不碰谱面。
   *  输入时不重绘整块（重绘会把焦点冲掉），只切行的 class。 */
  private filterHTML(): string {
    const v = this.plFilter;
    return `<div class="fy-show-filter${v ? "" : " is-empty"}">
      <input class="fin" data-pl-filter type="text" placeholder="筛选演出…" value="${esc(v)}" spellcheck="false" title="按演出名筛选演出册" />
      <button class="fx" data-pl-filter-clear title="清空筛选">×</button>
    </div>`;
  }

  /** 把筛选落到 DOM：行加 is-filtered、册头报「命中 / 总数」、零命中给一句提示。 */
  private applyPlFilter(): void {
    const q = this.plFilter.trim().toLowerCase();
    const rows = Array.from(this.root.querySelectorAll<HTMLElement>(".fy-show-pl .row[data-show]"));
    if (!rows.length) return;
    let shown = 0;
    for (const row of rows) {
      // 名称 + 类型都可搜；路径不参与（都带「地图场景/三国」，会把整册搜成命中）
      const hay = `${row.dataset.showName ?? ""} ${row.dataset.showType ?? ""}`.toLowerCase();
      const hit = !q || hay.includes(q);
      row.toggleClass("is-filtered", !hit);
      if (hit) shown++;
    }
    const n = this.root.querySelector(".fy-show-pl .head .n");
    if (n) n.setText(q ? `${shown}/${rows.length} 场` : `${rows.length} 场演出`);
    const list = this.root.querySelector(".fy-show-pl .list");
    if (!list) return;
    let tip = list.querySelector(".fy-pl-nohit") as HTMLElement | null;
    if (q && shown === 0) {
      if (!tip) {
        tip = list.createDiv({ cls: "fy-pl-nohit" });
        list.insertBefore(tip, list.querySelector(".colophon"));
      }
      tip.setText(`没有匹配「${this.plFilter.trim()}」的演出`);
    } else tip?.remove();
  }

  /** 传输控制：只剩演出台独有的时基。
   *  播放、年份、倍速、循环都交给顶部时间条；整场试演走演出册每行的 ▶。 */
  private transportHTML(d: ShowData): string {
    return `<div class="fy-show-transport">
      <span class="tb-k">1秒=</span><input class="fin tb-inline" data-timebase-input type="number" min="0.1" step="0.1" value="${this.timebaseOf(d).toFixed(2)}" title="固定时基：1 秒 = N 年" /><span class="tb-k">年</span>${termHintHTML("时基")}
    </div>`;
  }

  private bodyHTML(d: ShowData, idx: number, n: number): string {
    return `<div class="fy-show-body">
      ${this.playlistHTML(d, idx, n)}
      <div class="fy-show-split" data-plsplit title="拖动调演出册宽度 · 双击收起 / 展开"></div>
      ${this.scoreHTML(d)}
    </div>`;
  }

  /** 一场故事的年范围：演出册的行、合计时长、空态开演卡共用这一份推导，别各算各的。
   *  `ranges` = 本场片段覆盖表：给了就按有效区间算（演出册跨度与谱面同口径）。 */
  private storySpan(
    s: ShowData["scenes"][number],
    ranges?: Record<string, RangeV1>
  ): { start: number; end: number } | null {
    const texts = this.displayTexts(s, ranges);
    return s.range ?? (texts.length ? { start: Math.min(...texts.map((t) => t.from)), end: Math.max(...texts.map((t) => t.to)) } : null);
  }

  /** 演出册 / 分镜板用：文字按「有效区间」折算；不给覆盖表就原样返回。 */
  private displayTexts(s: { texts?: TextMaterial[] }, ranges?: Record<string, RangeV1>): EffectiveText[] {
    return effectiveTexts(s.texts ?? [], ranges);
  }

  /** 一场的秒数：推不出年范围就返回 0。合计与行显示必须走同一个数（原先
   *  合计只看 `s.range`，行却会用文字层兜底推导 —— 同一场故事两处不同长）。 */
  private storyDurSec(s: ShowData["scenes"][number], ranges?: Record<string, RangeV1>): number {
    const range = this.storySpan(s, ranges);
    if (!range) return 0;
    try {
      return new TimeMap(range.start, range.end, { rate: s.timebase ?? DEFAULT_RATE }).duration;
    } catch (e) {
      return 0;
    }
  }

  private storyDur(s: ShowData["scenes"][number], ranges?: Record<string, RangeV1>): string {
    return this.storySpan(s, ranges) ? fmtSecs(this.storyDurSec(s, ranges)) : "—";
  }

  private playlistHTML(d: ShowData, idx: number, n: number): string {
    const rows = d.scenes.map((s, i) => {
      const active = s.path === d.activePath;
      const ranges = active ? d.clipRanges : undefined;
      const storyTexts = this.displayTexts(s, ranges);
      const range = this.storySpan(s, ranges);
      const dur = this.storyDur(s, ranges);
      const bands = storyTexts.length
        ? storyTexts.map((t) => `<i style="flex:${Math.max(0.2, t.to - t.from)} 1 0;background:${safeColor(t.tone, "#b08442")}"></i>`).join("")
        : `<i style="flex:1 1 0;background:var(--fy-show-line)"></i>`;
      return `<div class="row ${active ? "is-on" : ""}" data-show="${esc(s.path)}" data-show-name="${esc(s.name)}" data-show-type="${esc(s.type || "")}" title="${esc(s.name)} · ${esc(s.folder)} · 长按拖动排序" tabindex="0" role="button" aria-label="${esc(s.name)} · ${esc(s.folder)}">
        <span class="row-type${s.type ? "" : " is-default"}" title="${s.type ? `类型：${esc(s.type)}` : "未设类型（默认显示演出，右键可改）"}">${(s.type || "演出").trim().slice(0, 2).split("").map((c) => `<i>${esc(c)}</i>`).join("")}</span>
        <span class="no">${pad(i + 1)}</span>
        <span class="pl-grip" aria-hidden="true">⠿</span>
        <span class="main">
          <span class="line"><span class="name">${esc(s.name)}</span><span class="dots"></span><span class="time">${dur}</span></span>
          <span class="meta">${range ? fmtSpan(range.start, range.end) : "未写存在"} · ${storyTexts.length} 条文字 · ${esc(s.folder || "根目录")}${s.inactive ? " · 未激活包" : ""}</span>
          <span class="bands">${bands}</span>
        </span>
        <button class="row-more" data-show-menu="${esc(s.path)}" data-show-name="${esc(s.name)}" title="更多：打开 / 复制 / 重命名 / 删除">⋯</button>
        <button class="row-play" data-show-play="${esc(s.path)}" data-show-name="${esc(s.name)}" title="切到这场演出并试演">▶</button>
      </div>`;
    }).join("");
    const total = (() => {
      let t = 0;
      for (const s of d.scenes) t += this.storyDurSec(s);
      return t;
    })();
    const mini = this.plWidth <= PL_MINI_W + 6;
    return `<aside class="fy-show-pl${mini ? " is-mini" : ""}" style="flex:0 0 ${this.plWidth}px">
      <div class="head"><b>演出册</b><span>PLAYBILL</span><span class="n">${n} 场演出</span>${this.filterHTML()}</div>
      <div class="list" title="长按任一行拖动排序">
        ${rows}
        <div class="colophon"><span>本册 ${n} 场演出 · 合计 ${fmtSecs(total)}</span></div>
      </div>
      <button class="new" data-new-show>＋ 新演出</button>
    </aside>`;
  }

  private scoreHTML(d: ShowData): string {
    const w = this.viewWin();
    const rows = this.rowsHTML(d, w);
    // 未选演出：不画标尺 / 滑杆 / 播放头。否则会拿全库 8000 年铺刻度，
    // 41 个主刻度挤进一千像素，标签叠成一条黑带，还让人以为本场真有八千年。
    if (!d.activePath) {
      return `<main class="fy-show-score is-idle">
        <div class="rows" data-rows><div class="inner">${rows}</div></div>
      </main>`;
    }
    const cell = this.rangeTicks(w);
    const by = this.host.getYear();
    const rawPct = by == null ? 0 : ((by - w.start) / Math.max(1e-6, w.end - w.start)) * 100;
    const pct = clamp(rawPct, 0, 100);
    const ext = this.contentExtent();
    const extSpan = Math.max(1e-6, ext.max - ext.min);
    const panLeft = clamp(((this.viewStart - ext.min) / extSpan) * 100, 0, 100);
    const panWidth = Math.max(3, Math.min(100, (this.viewSpan / extSpan) * 100));
    const zoomPct = this.zoomPct(this.viewSpan);
    return `<main class="fy-show-score">
      <div class="ruler"><div class="rl" data-ruler>${cell}<span class="chip" data-chip style="left:${pct}%">${by == null ? "—" : fmtYear(by)}</span></div></div>
      <div class="rows" data-rows><div class="inner">${rows}${d.activePath && !this.rows().length ? `<div class="drop-hint">把素材拖到谱面 · 落点即入点</div>` : ""}</div></div>
      <div class="panbar">
        <div class="pan-track" data-panbar title="拖动 / 点击横向浏览时间轴 · Shift+滚轮平移"><div class="pan-thumb" data-panthumb style="left:${panLeft}%;width:${panWidth}%"></div></div>
      </div>
      <div class="playhead" data-playhead style="left:${pct}%"></div>
      <div class="guide" data-guide></div>
    </main>`;
  }

  private rangeTicks(w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const step = niceStep(span / 5);
    const minor = step / 4;
    const tm = this.tm();
    const sw = this.sceneWin();
    const base = tm.playAt(sw.start);
    let out = "";
    for (let y = Math.ceil(w.start / minor) * minor; y <= w.end + 1e-6; y += minor) {
      if (Math.abs(y / step - Math.round(y / step)) < 1e-6) continue;
      out += `<i class="tick" style="left:${((y - w.start) / span) * 100}%"></i>`;
    }
    for (let y = Math.ceil(w.start / step) * step; y <= w.end + 1e-6; y += step) {
      // 场外的年份不标秒，免得两边全是 0:00 / 总时长
      const sec = y < sw.start - 1e-6 || y > sw.end + 1e-6 ? null : tm.playAt(y) - base;
      out += `<i class="tick major" style="left:${((y - w.start) / span) * 100}%"><span>${fmtYear(y)}<em>${sec == null ? "场外" : `秒 ${fmtSecTick(sec)}`}</em></span></i>`;
    }
    return out;
  }

  /** 多段生命：在条目内部把空档期挖成断口（硬停靠渐变遮罩，位置按窗口可见段折算）。
   *  单段 / 无空档 / 片段落在空档（整条都空）时返回空串，条目样式一字节不变。 */
  private spanMaskStyle(
    r: TrackRow,
    w: { start: number; end: number },
    _span: number,
    _leftPct: number,
    _widthPct: number
  ): string {
    const spans = r.spans;
    if (!spans || spans.length < 2 || r.start == null) return "";
    const end = r.end ?? r.start + 0.5;
    // 条目可能被窗口裁过：断口百分比必须相对「真正露出来的那一截」算，
    // 否则窗口外的空档会把断口位置整体带偏。
    const visA = Math.max(r.start, w.start);
    const visB = Math.min(end, w.end);
    const bw = Math.max(1e-6, visB - visA);
    const stops: string[] = [];
    let cur = 0;
    for (let i = 0; i + 1 < spans.length; i++) {
      const g0 = spans[i].end;
      const g1 = spans[i + 1].start;
      if (g0 == null || g1 == null || !(g1 > g0)) continue;
      const p0 = clamp(((g0 - visA) / bw) * 100, 0, 100);
      const p1 = clamp(((g1 - visA) / bw) * 100, 0, 100);
      if (p1 <= 0 || p0 >= 100 || p1 <= p0) continue;
      if (p0 > cur) stops.push(`#000 ${cur}%`, `#000 ${p0}%`);
      stops.push(`transparent ${p0}%`, `transparent ${p1}%`);
      cur = p1;
    }
    if (!stops.length) return "";
    if (cur < 100) stops.push(`#000 ${cur}%`, `#000 100%`);
    const g = `linear-gradient(90deg, ${stops.join(",")})`;
    return `;-webkit-mask-image:${g};mask-image:${g}`;
  }

  private rowsHTML(d: ShowData, w: { start: number; end: number }): string {
    const span = Math.max(1e-6, w.end - w.start);
    const lanes = this.laneRows();
    const y = this.host.getYear();
    const clipHTML = (r: TrackRow): string => {
      const sel = this.sel && ((this.sel.kind === "place" && r.place?.id === (this.sel as any).id) || (this.sel.kind === "route" && r.route?.path === (this.sel as any).path) || (this.sel.kind === "text" && r.text?.id === (this.sel as any).id) || (this.sel.kind === "camera" && r.cam?.id === (this.sel as any).id) || (this.sel.kind === "skeleton" && r.key === skeletonKey((this.sel as any).id)) || (this.sel.kind === "sound" && r.key === `snd:${(this.sel as any).id}`));
      const live = y != null && (r.spans?.length
        ? inSpans(r.spans, y)
        : r.start != null && y >= r.start && (r.end == null || y <= r.end));
      const locked = this.isLocked(r.key);
      const primary = this.sel && this.sel.kind === "place" && r.place?.id === (this.sel as any).id ? (this.sel as any).prop : "opacity";
      const kfs = r.place ? keysFor(r.keys, primary).filter((k) => k.t >= w.start - 1e-6 && k.t <= w.end + 1e-6) : [];
      const kfHTML = kfs.map((k) => {
        const on = sel && this.sel?.kind === "place" && (this.sel as any).keyT != null && Math.abs((this.sel as any).keyT - k.t) < 1e-6;
        return `<button class="kf ${on ? "on" : ""} ${sel ? "is-sel" : ""}" data-kf-year="${k.t}" data-kf-row="${esc(r.key)}" data-kf-prop="${primary}" style="left:${((k.t - w.start) / span) * 100}%" title="${fmtYear(k.t)} · ${propDef(primary as any)[1]} ${Number((k.props as any)[primary] ?? 0).toFixed(2)}"></button>`;
      }).join("");
      if (r.start == null) {
        return `<button class="undated ${sel ? "on" : ""}" data-row="${esc(r.key)}">＋ 年代</button>`;
      }
      const l = Math.max(0, ((r.start - w.start) / span) * 100);
      const right = Math.min(100, (((r.end ?? r.start + 0.5) - w.start) / span) * 100);
      const widthPct = Math.max(0.3, right - l);
      const spanTxt = r.spans && r.spans.length > 1 ? formatSpansDisplay(r.spans) : fmtRange(r.start, r.end, r.fuzzyS, r.fuzzyE);
      const mask = this.spanMaskStyle(r, w, span, l, widthPct);
      const peaks = r.soundCue ? this.host.plugin.soundLibrary.peaksOf(r.soundCue.soundId) : null;
      const gainScale = Math.min(1, Math.max(0.25, r.soundCue?.gain ?? 1));
      const wave = peaks && peaks.length
        ? `<svg class="wave" viewBox="0 0 100 10" preserveAspectRatio="none"><polyline points="${peaks
            .map((p, i) => `${(i / (peaks.length - 1)) * 100},${5 - p * 4.4 * gainScale}`)
            .join(" ")} ${peaks
            .slice()
            .reverse()
            .map((p, i) => `${100 - (i / (peaks.length - 1)) * 100},${5 + p * 4.4 * gainScale}`)
            .join(" ")}"/></svg>`
        : "";
      const label = (widthPct / 100) * this.laneW > 56
        ? `${esc(r.name)} <em>${spanTxt}</em>${r.cam?.ease
            ? ` <i class="ease-tag">${esc(EASES.find(([k]) => k === r.cam!.ease)?.[1] ?? r.cam.ease)}</i>`
            : ""}`
        : "";
      const kindCls = r.kind === "sound" ? "sound" : r.kind === "route" || r.kind === "skeleton" ? "route" : r.kind === "text" ? "text" : r.kind === "camera" ? "camclip" : "";
      const off = this.kindFilter !== "all" && r.kind !== this.kindFilter ? " is-off" : "";
      // 多段生命：按 spans 画分段块，中间空档保持透明
      const multi = !!(r.spans && r.spans.length > 1 && r.start != null);
      const barTotal = Math.max(1e-6, (r.end ?? r.start!) - (r.start as number));
      const segs = multi
        ? r.spans!.map((sp) => {
            const a = Math.max(r.start as number, w.start);
            const b = Math.min(sp.end ?? (r.end ?? (r.start as number)), w.end);
            if (!(b > a)) return "";
            const left = ((a - (r.start as number)) / barTotal) * 100;
            const width = ((b - a) / barTotal) * 100;
            return `<span class="seg" style="left:${left}%;width:${width}%"></span>`;
          }).join("")
        : "";
      const icon = r.kind === "sound" ? "volume-2" : r.kind === "route" || r.kind === "skeleton" ? "route" : r.kind === "text" ? "type" : r.kind === "camera" ? "video" : "map-pin";
      const kindName = r.materialKindName ?? (r.kind === "sound" ? "音效" : r.kind === "route" ? "路线" : r.kind === "skeleton" ? "骨架" : r.kind === "text" ? "文字" : r.kind === "camera" ? "镜头" : "标点");
      const fzCls = (r.fuzzyS ? " fz-s" : "") + (r.fuzzyE ? " fz-e" : "");
      const cov = r.overridden
        ? `<span class="cov" title="${r.clipEmpty ? "本场片段整段落在空档期，这个点不会出现（打包不折算）" : "本场片段区间覆盖素材笔记（右键可恢复跟随）"}">${r.clipEmpty ? "空" : "覆"}</span>`
        : "";
      return `<div class="bar ${kindCls}${fzCls}${off}${multi ? " multi-span" : ""} ${sel ? "sel" : ""} ${live ? "live" : ""} ${r.hidden ? "dim" : ""} ${locked ? "locked" : ""}" data-bar="${esc(r.key)}" data-start="${r.start}" data-end="${r.end ?? r.start + 0.5}" style="left:${l}%;width:${widthPct}%;--c:${r.color}${mask}" title="${esc(r.name)} · ${kindName} · ${spanTxt}${r.overridden ? "（片段覆盖）" : ""}${r.spans && r.spans.length > 1 ? "（多段生命）" : ""}${r.clipEmpty ? "（片段落在空档）" : ""}${r.fuzzyS || r.fuzzyE ? "（年代不确定）" : ""}" tabindex="0" role="button" aria-label="${esc(r.name)} · ${kindName} · ${spanTxt}">
        ${segs}
        ${wave}
        <button class="clip-eye" data-eye="${esc(r.key)}" data-ico="${r.hidden ? "eye-off" : "eye"}" title="${r.hidden ? "显示这条素材" : "隐藏这条素材"}"></button>
        <span class="clip-thumb" data-ico="${icon}"></span>${cov}<span class="lb">${label}</span><span class="hd l" data-hd="l"></span><span class="hd r" data-hd="r"></span>
      </div>${kfHTML}`;
    };
    let list = "";
    lanes.forEach((clips, laneIdx) => {
      list += `<div class="trk" data-lane-idx="${laneIdx}"><div class="lane" data-lane="${laneIdx}">${clips.map(clipHTML).join("")}</div></div>`;
    });
    // 没选故事和「选了故事但谱面还空」是两件事：前者没有可写 `轨道:` 的地方，
    // 提示要指向「建故事」，别让人往一个写不进去的谱面上拖素材。
    const hasClips = lanes.some((lane) => lane.length > 0);
    if (hasClips) return list;
    if (d.activePath) {
      // 时间线空着：先给一张「补齐」卡（本场范围内尚未上轨的素材，预览后再写）
      return list + `<div class="empty is-card is-fill"><div class="card">
        <span class="k">FILL / 补齐</span>
        <h4>谱面还空着。</h4>
        <p>把本场范围内还没上轨的标点 / 路线一次补齐；同轨不重叠，可先预览再剔除。</p>
        <button class="pri" data-fill-all>预览候选</button>
        <p class="hint">也可以从右侧「图层」把素材拖进谱面。</p>
      </div></div>`;
    }
    // 未选演出：纯空状态说明。选场与新建都是「场与场之间」的事，只在左栏演出册发生，
    // 内容区不复述演出册（不列前几场、不放第二个新建按钮）。
    return (
      list +
      `<div class="empty is-card"><div class="card">
        <span class="k">NEXT / 开演</span>
        <h4>选一场，开演。</h4>
        <p>从左边演出册选一场；谱面会跟着演出出现。要新建，用演出册底部的「＋ 新演出」。</p>
      </div></div>`
    );
  }

  private footHTML(d: ShowData): string {
    const texts = d.texts?.length ?? 0;
    const rows = this.rows();
    const places = rows.filter((r) => r.kind === "place").length;
    const routes = rows.filter((r) => r.kind === "route").length;
    // 未选演出：页脚也不报全库时间域，免得和头部一起说"有八千年"
    const left = d.activePath
      ? `${esc(d.activeName)} · ${fmtSpan(this.sceneWin().start, this.sceneWin().end)} · ${texts} 条文字`
      : "未选演出 · 从左边演出册选一场";
    return `<footer class="fy-show-foot">
      <span>${left}</span>
      <span>${places} 标点 · ${routes} 路线 · ${d.cameras.length} 段运镜${termHintHTML("运镜")}</span>
      <span>本场区间 / 关键帧 / 显隐写回演出文件</span>
    </footer>`;
  }

  private bindIcons(scope?: ParentNode) {
    const root = scope ?? this.root;
    root.querySelectorAll<HTMLElement>("[data-ico]").forEach((el) => {
      const name = el.dataset.ico;
      if (name) setIcon(el, name);
    });
    // 图标按钮没有文字：把 title 同步成无障碍名
    root.querySelectorAll<HTMLElement>("[title]:not([aria-label])").forEach((el) => {
      if (el.title) el.setAttribute("aria-label", el.title);
    });
  }

  // ---------- 剪辑条 / 剪辑浮窗 ----------

  /** 走带下面的剪辑条：只放当前选中对象的常用剪辑动作；完整表单在属性面板。 */
  private editLeftHTML(d: ShowData): string {
    const sel = this.sel;
    const p = sel?.kind === "place" ? this.selectedPlace() : null;
    const r = sel?.kind === "route" ? this.selectedRoute() : null;
    const t = sel?.kind === "text" ? this.selectedText() : null;
    const c = sel?.kind === "camera" ? this.selectedCamera() : null;
    const skRow = sel?.kind === "skeleton" ? this.rowOf(sel.key) : null;
    const has = !!(p || r || t || c || skRow);
    const rowKey = p ? `p:${p.id}` : r ? `r:${r.path}` : t ? `t:${t.id}` : c ? `c:${c.id}` : skRow ? skRow.key : "";
    const locked = has && this.isLocked(rowKey);
    const laneIdx = has ? this.laneIndexOf(rowKey) : -1;
    const canKf = !!p && !locked;
    const canDel = !!(sel?.kind === "place" && (sel as any).keyT != null && !locked);
    const inScore = has && this.rows().some((x) => x.key === rowKey);
    // 分组：素材 | 关键帧 | 行 | 显示
    return `<div class="fy-show-editleft">
      <button class="eb-ico" data-add-text data-ico="type" title="在播放头添加一条文字素材" ${d.activePath ? "" : "disabled"}></button>
      <button class="eb-ico" data-add-cam data-ico="video" title="在播放头添加一段运镜（起景=止景=当前视图）" ${d.activePath ? "" : "disabled"}></button>
      <button class="eb-ico" data-auto-cam data-ico="wand-2" title="一键运镜：选中路线或标点，自动生成 1–3 段镜头" ${(p || r) && d.activePath ? "" : "disabled"}></button>
      <span class="eb-sep"></span>
      <button class="eb-ico" data-add-kf data-ico="plus" title="给选中的标点加关键帧（播放头处）" ${canKf ? "" : "disabled"}></button>
      <button class="eb-ico" data-del-kf data-ico="minus" title="删掉选中的关键帧" ${canDel ? "" : "disabled"}></button>
      <span class="eb-sep"></span>
      <button class="eb-ico ${locked ? "on" : ""}" data-lock="${esc(rowKey)}" data-ico="${locked ? "lock" : "unlock"}" title="${locked ? "解锁" : "锁定：禁止拖拽 / 改区间"}" ${has ? "" : "disabled"}></button>
      <button class="eb-ico" data-lane-up data-ico="chevrons-up" title="上移一层：更靠前（压住下面的轨）" ${laneIdx >= 0 ? "" : "disabled"}></button>
      <button class="eb-ico" data-lane-down data-ico="chevrons-down" title="下移一层：更靠后" ${laneIdx >= 0 ? "" : "disabled"}></button>
      <button class="eb-ico" data-remove-track="${esc(rowKey)}" data-ico="trash-2" title="${t ? "删除这条文字素材" : c ? "删除这段运镜" : "从本场谱面移除（素材笔记不动）"}" ${inScore && !locked ? "" : "disabled"}></button>
      <span class="eb-sep"></span>
      <button class="eb-ico ${this.snapOn.playhead ? "on" : ""}" data-snap="playhead" data-ico="pin" title="吸附播放头"></button>
      <button class="eb-ico ${this.snapOn.edges ? "on" : ""}" data-snap="edges" data-ico="magnet" title="吸附素材端点"></button>
      <button class="eb-ico ${this.snapOn.grid ? "on" : ""}" data-snap="grid" data-ico="hash" title="吸附刻度（整月）"></button>
      <button class="eb-ico ${this.hideSpanLabels ? "on" : ""}" data-toggle-labels data-ico="tags" title="显示/隐藏素材条上的区间文字"></button>
      <select class="eb-kind" data-kind-filter title="只看某一类素材（其他类型淡出且不可点）">
        ${([["all", "全部"], ["place", "标点"], ["route", "路线"], ["text", "文字"], ["camera", "镜头"], ["skeleton", "骨架"], ["sound", "音效"]] as const)
          .map(([v, label]) => `<option value="${v}"${this.kindFilter === v ? " selected" : ""}>${label}</option>`)
          .join("")}
      </select>
    </div>`;
  }

  private editRightHTML(d: ShowData): string {
    const sel = this.sel;
    const text = sel?.kind === "text" ? this.selectedText() : null;
    const cam = sel?.kind === "camera" ? this.selectedCamera() : null;
    const place = sel?.kind === "place" ? this.selectedPlace() : null;
    const route = sel?.kind === "route" ? this.selectedRoute() : null;
    // 回读的是「选中了什么」，不是「当前是哪一场」——标签别再写「演出」。
    // 四类素材都要有文案：原先只写了文字/调度/镜头，标点与路线一律落到「未选演出项」。
    const readout = text
      ? `文字 · ${fmtYear(text.from)}–${fmtYear(text.to)}`
      : cam
      ? `镜头 · ${fmtYear(cam.from)}–${fmtYear(cam.to)}`
      : place
      ? `标点 · ${place.label || place.title}`
      : route
      ? `路线 · ${route.name}`
      : sel?.kind === "skeleton"
      ? `${this.rowOf(sel.key)?.materialKindName || "骨架"} · ${this.rowOf(sel.key)?.name || ""}`
      : sel?.kind === "schedule"
      ? `调度 · ${d.schedule ? "演出默认" : "未设"}`
      : "未选";
    const any = !!(text || cam || place || route || sel);    return `<div class="fy-show-editright">
      <span class="eb-k">选中</span>
      <span class="who ${any ? "" : "is-off"}" title="${esc(readout)}">${text ? `<i class="tx"></i>` : cam ? `<i class="cam"></i>` : ""}${esc(readout)}</span>
      <button class="eb-ico ${sel?.kind === "schedule" ? "on" : ""}" data-open-mode="schedule" data-ico="clapperboard" title="演出级设置：调度 / 画面 / 声场" ${d.activePath ? "" : "disabled"}></button>
    </div>`;
  }

  /** 只刷新剪辑条，不重建谱面（保留滚动位置） */
  private renderRail() {
    if (!this.data) return;
    const d = this.data;
    const el = this.root.querySelector(".fy-show-editleft");
    if (el) el.outerHTML = this.editLeftHTML(d);
    const er = this.root.querySelector(".fy-show-editright");
    if (er) er.outerHTML = this.editRightHTML(d);
    // outerHTML 换进来的是没有图标的空壳：不补一次 setIcon，整组按钮就成了看不见的空盒子，
    // 表现就是「图标有时候消失」。只补这两个容器，别在播放头循环里全量重挂。
    this.root.querySelectorAll(".fy-show-editleft, .fy-show-editright")
      .forEach((n) => this.bindIcons(n));
    this.applyPlayhead();
  }

  /** 演出台独占属性面板的素材：地图那套身份属性里没有它们 */
  private static readonly OWN = new Set(["text", "camera", "schedule"]);
  private ownsProps(): boolean {
    return !!this.open && !!this.sel && ShowEditor.OWN.has(this.sel.kind);
  }

  /** 工具坞「属性」面板问：这块归演出台画吗？归就顺手画掉。 */
  renderPropsInto(container: HTMLElement): boolean {
    if (!this.data || !this.ownsProps()) return false;
    this.paintProps(container, false);
    return true;
  }

  /** 标点 / 路线：地图那边已经铺好身份属性，这里接演出段（时间 / 动画 / 缓动）。
   *  两边必须是同一条素材——谱面选着 A、画布选着 B 时不接，免得一块面板说两件事。
   *  演出段置顶（2026-12-02）：紧跟在素材名之后。原先接在整块面板末尾，要滚一千多像素
   *  才看到「加帧」，用户根本找不到。 */
  appendPropsInto(container: HTMLElement, id: string): void {
    if (!this.data || !this.sel || !this.open) return;
    if (this.sel.kind !== "place" && this.sel.kind !== "route") return;
    const same = this.sel.kind === "place"
      ? this.selectedPlace()?.id === id
      : this.selectedRoute()?.path === id;
    if (!same) return;
    this.paintProps(container, true);
    const box = this.propsEl;
    if (!box || box.parentElement !== container) return;
    const head = container.querySelector(".fy-props-head");
    if (head) head.after(box);
    else container.prepend(box);
  }

  private paintProps(container: HTMLElement, headless: boolean) {
    if (!this.data) return;
    const box = this.propsEl?.isConnected && this.propsEl.parentElement === container
      ? this.propsEl
      : container.createDiv({ cls: "fy-show-rail fy-props-show" });
    this.propsEl = box;
    box.toggleClass("is-part", headless);
    box.innerHTML = `<div class="rbody">${this.inspectorHTML(this.data)}</div>`;
    // 事件委托挂到外层容器而不是这块 box：工作台会把 box 里的 section 搬到页签 / 任务卡，
    // 挂在 box 上的委托会随 box 一起失效（实测加帧、虚影按钮全哑）。
    this.wireProps(container.parentElement ?? container);
    bindTermHints(box);
    this.bindIcons(box);
  }

  /** render() 只重建演出台；挂在工具坞里的检视器要自己跟一帧 */
  private repaintProps() {
    const box = this.propsEl;
    if (!box?.isConnected || !this.data || !this.sel) {
      // 工作台把检视器 nodes 搬进页签后 propsEl 会断开；此时走宿主整块重绘
      if (this.open) this.host.refreshProps();
      return;
    }
    box.innerHTML = `<div class="rbody">${this.inspectorHTML(this.data)}</div>`;
    this.bindIcons(box);
  }

  /** 检视器不在 this.root 底下，事件委托得在它自己身上再挂一份 */
  private wireProps(box: HTMLElement) {
    if (this.propsWired.has(box)) return;
    this.propsWired.add(box);
    box.addEventListener("click", (ev) => this.onClick(ev));
    box.addEventListener("dblclick", (ev) => this.onDblClick(ev));
    box.addEventListener("pointerdown", (ev) => this.onPointerDown(ev));
    box.addEventListener("input", (ev) => this.onInput(ev));
    box.addEventListener("change", (ev) => this.onChange(ev));
  }

  /** 检视器节点的实际宿主：浮窗时代它一直住在 root 里，搬进工具坞后两处都可能 */
  private inspScope(): ParentNode {
    // 工作台把检视器的 section 节点搬到页签里后，原来的 propsEl 会断开；
    // 此时从整个文档找同名控件（同一时刻只有一块检视器），不能退回演出台 root——那会找不到。
    return this.propsEl?.isConnected ? this.propsEl : document;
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
    if (this.sel?.kind === "text") {
      const t = this.selectedText();
      if (t) return this.textInspector(d, t);
    }
    if (this.sel?.kind === "schedule") return this.scheduleInspector(d);
    if (this.sel?.kind === "skeleton") return this.lineInspector(d);
    if (this.sel?.kind === "sound") return this.soundInspector(d);
    if (this.sel?.kind === "camera") {
      const c = this.selectedCamera();
      if (c) return this.cameraInspector(d, c);
    }
    return this.sceneInspector(d);
  }

  private storyLookSoundHTML(d: ShowData): string {
    return `<div class="ins-sec"><div class="k">画面 / 声场</div>
      <div class="frow"><span>画面</span><select class="fin" data-story-look>
        ${STORY_LOOK_OPTS.map(([v, label]) => `<option value="${v}"${(d.look ?? "auto") === v ? " selected" : ""}>${label}</option>`).join("")}
      </select></div>
      <div class="frow"><span>声场</span><select class="fin" data-story-sound>
        ${STORY_SOUND_OPTS.map(([v, label]) => `<option value="${v}"${(d.sound ?? "auto") === v ? " selected" : ""}>${label}</option>`).join("")}
      </select></div>
      <div class="tiny">只覆盖这一场；自动 = 按演出名与素材推断。写回演出笔记的 <code>画面:</code> / <code>声场:</code>。</div>
    </div>`;
  }

  /** 谱面上的线素材：骨架 / 皮肤 / 动画三种行共用一块检视器。 */
  private lineInspector(d: ShowData): string {
    const sel = this.sel as { kind: "skeleton"; id: string; key: string };
    const studio = routeStudioOf(this.host.plugin.settings);
    const parsed = parseRouteMaterialKey(sel.key);
    const sk = studio.skeletons.find((s) => s.id === (parsed?.skeletonId ?? sel.id));
    if (!sk) return this.sceneInspector(d);
    const row = this.rowOf(sel.key);
    const win = this.materialWindow(sel.key);
    const layer = parsed?.kind === "skin" ? (studio.skins[sk.id] ?? []).find((l) => l.id === parsed.childId) ?? null : null;
    const anim = parsed?.kind === "anim" ? (studio.anims[sk.id] ?? []).find((a) => a.id === parsed.childId) ?? null : null;
    const kindName = parsed?.kind === "skin" ? "皮肤" : parsed?.kind === "anim" ? "动画" : "骨架";
    const show = this.host.plugin.settings.activeScene;
    const lanes = show ? this.host.plugin.showLanesOf(show) : null;
    const inShow = new Set((lanes ?? []).flat()).has(sel.key);
    const detail = layer
      ? `<div class="kv"><span>颜色</span><b><i class="sw" style="background:${esc(layer.color)}"></i>${esc(layer.color)}</b></div>
         <div class="kv"><span>线宽 / 透明度</span><b>${layer.width}px / ${Math.round(layer.opacity * 100)}%</b></div>
         <div class="kv"><span>线型 / 箭头</span><b>${layer.dash} / ${layer.arrow ?? "none"}</b></div>`
      : anim
      ? `<div class="kv"><span>模式</span><b>${anim.mode === "travel" ? "点沿线走" : "线生长"}</b></div>
         <div class="kv"><span>起止</span><b>${fmtRange(anim.from, anim.to, false, false)}</b></div>`
      : `<div class="kv"><span>采样点 / 途经</span><b>${sk.points.length} / ${sk.viaIds.length}</b></div>
         <div class="kv"><span>皮肤 / 动画</span><b>${(studio.skins[sk.id] ?? []).length} / ${(studio.anims[sk.id] ?? []).length}</b></div>`;
    return `<div class="insp">
      <div class="ins-head"><span class="code">LINE</span><div class="title">
        <div class="nm">${esc(row?.name || sk.name)}</div>
        <div class="kind">${kindName} · ${fmtRange(win.start, win.end, false, false)}</div></div></div>
      <div class="ins-sec"><div class="k">${kindName} · ${esc(sk.name)}</div>
        ${detail}
        <div class="kv"><span>本场</span><b>${inShow ? "已加入" : "未加入"}</b></div>
        <div class="btns">
          <button class="b" data-line-show="${esc(sel.key)}" data-on="${inShow}">${inShow ? "移出本场" : "加入本场"}</button>
          <button class="b" data-line-draw="${esc(sk.id)}">在绘制页打开</button>
        </div>
        <div class="tiny">骨架是独立的线素材；皮肤与动画也可以单独入台。拖动谱面条可改本场区间。</div>
      </div>
      ${row ? this.clipRangeHTML(d, row.key) : ""}
      ${parsed?.kind === "skeleton" ? this.skeletonKfHTML(sk.id, sel.key) : ""}
    </div>`;
  }

  private soundSectionHTML(d: ShowData): string {
    const cues = d.activePath ? this.host.plugin.showSoundsOf(d.activePath) : [];
    const rows = cues.map((c) => {
      const e = soundEntryOf(c.soundId);
      return `<div class="kv"><span>${fmtYear(c.at)} · ${esc(e?.name || c.soundId)}</span>
        <b><button class="b" data-sound-preview="${esc(c.soundId)}">试听</button>
        <button class="b" data-sound-del="${esc(c.id)}">删</button></b></div>`;
    }).join("");
    return `<div class="ins-sec"><div class="k">音效 <span class="r">${cues.length} 条</span></div>
      ${rows || `<div class="tiny">还没有音效：把播放头停在要响的年份，再从音效库选一条。</div>`}
      <div class="btns"><button class="b" data-sound-add ${d.activePath ? "" : "disabled"}>＋ 在播放头加音效</button></div>
      <div class="tiny">音效只存本场（演出文件 extensions.sounds），不影响素材笔记与其他场。</div>
    </div>`;
  }

  /** 音效增删：一次操作一条撤销。 */
  private async commitSounds(mutate: (list: ShowSoundV1[]) => ShowSoundV1[]): Promise<void> {
    const path = this.data?.activePath;
    if (!path) return;
    const before = this.host.plugin.showSoundsOf(path);
    const after = mutate(before.map((c) => ({ ...c })));
    const lanesBefore = this.host.plugin.showLanesOf(path) ?? [];
    const beforeIds = new Set(before.map((c) => c.id));
    const afterIds = new Set(after.map((c) => c.id));
    const added = after.filter((c) => !beforeIds.has(c.id)).map((c) => `snd:${c.id}`);
    const removed = new Set(before.filter((c) => !afterIds.has(c.id)).map((c) => `snd:${c.id}`));
    let lanesAfter = lanesBefore.map((l) => [...l]);
    // 新音效单独开一条轨：不跟已有长条同轨重叠，波形才看得见
    if (added.length) lanesAfter.push(...added.map((k) => [k]));
    if (removed.size) lanesAfter = lanesAfter.map((l) => l.filter((k) => !removed.has(k)));
    const lanesChanged = JSON.stringify(lanesAfter) !== JSON.stringify(lanesBefore);
    const ok = await this.host.plugin.writeStorySounds(path, after);
    if (!ok) {
      new Notice("音效写入失败（演出文件可能不可写）");
      return;
    }
    if (lanesChanged) await this.host.plugin.writeStoryLanes(path, lanesAfter);
    this.host.plugin.history.pushGeneric({
      kind: "generic",
      label: "改本场音效",
      at: Date.now(),
      undo: async () => {
        await this.host.plugin.writeStorySounds(path, before);
        if (lanesChanged) await this.host.plugin.writeStoryLanes(path, lanesBefore);
      },
      redo: async () => {
        await this.host.plugin.writeStorySounds(path, after);
        if (lanesChanged) await this.host.plugin.writeStoryLanes(path, lanesAfter);
      },
    });
    this.repaintProps();
    this.host.refresh();
  }

  /** 音效条检视：名称 / 年份 / 试听 / 删除。 */
  private soundInspector(d: ShowData): string {
    const id = (this.sel as { kind: "sound"; id: string }).id;
    const cue = (d.sounds ?? []).find((c) => c.id === id);
    if (!cue) return this.sceneInspector(d);
    const e = soundEntryOf(cue.soundId);
    return `<div class="insp">
      <div class="ins-head"><span class="code">SND</span><div class="title"><div class="nm">${esc(e?.name || cue.soundId)}</div><div class="kind">音效 · ${fmtYear(cue.at)}</div></div></div>
      <div class="ins-sec"><div class="k">本场音效</div>
        <div class="kv"><span>年份</span><b><input class="fin" data-sound-at="${esc(cue.id)}" type="text" value="${esc(fmtYear(cue.at))}" style="width:70px" /></b></div>
        <div class="kv"><span>音量</span><b><input class="fin" data-sound-gain="${esc(cue.id)}" type="range" min="0" max="2" step="0.05" value="${cue.gain ?? 1}" style="width:90px" /> ${Math.round((cue.gain ?? 1) * 100)}%</b></div>
        <div class="btns"><button class="b" data-sound-preview="${esc(cue.soundId)}">试听</button><button class="b" data-sound-del="${esc(cue.id)}">删除</button></div>
        <div class="tiny">音效是独立素材条，不占用文字/镜头轨。</div>
      </div>
    </div>`;
  }

  /** 骨架本场关键帧（透明度/线宽倍率）。 */
  private skeletonKfHTML(skId: string, key: string): string {
    const frames = this.skFrames(key);
    const y = this.host.getYear();
    const win = this.materialWindow(key);
    const cur = y != null && win.start != null && win.end != null
      ? this.sampleSkFrames(frames, y, { start: win.start, end: win.end })
      : { opacity: 1, scale: 1, grow: 1 };
    return `<div class="ins-sec"><div class="k">本场关键帧 <span class="r">${frames.length} 帧</span></div>
      <div class="kv"><span>透明度</span><b><input class="fin" data-skf-op type="number" min="0" max="1" step="0.05" value="${cur.opacity}" style="width:64px" /></b></div>
      <div class="kv"><span>线宽×</span><b><input class="fin" data-skf-width type="number" min="0.2" max="4" step="0.1" value="${cur.scale}" style="width:64px" /></b></div>
      <div class="kv"><span>生长</span><b><input class="fin" data-skf-grow type="number" min="0" max="1" step="0.05" value="${cur.grow}" style="width:64px" /></b></div>
      <div class="btns">
        <button class="b" data-skf-write="${esc(key)}" ${y == null ? "disabled" : ""}>写入播放头</button>
        <button class="b" data-skf-del="${esc(key)}">删当前帧</button>
        <button class="b" data-skf-clear="${esc(key)}">清空</button>
      </div>
      <div class="tiny">只作用于这条骨架的本场；生长 0–1 = 沿线画到哪里。</div>
    </div>`;
  }

  private skFrames(key: string): ClipKeyframeV1[] {
    const active = this.host.plugin.settings.activeScene;
    if (!active) return [];
    return (this.host.plugin.showClipKeyframesOf(active)[key] ?? []).slice().sort((a, b) => a.at - b.at);
  }

  private sampleSkFrames(frames: ClipKeyframeV1[], y: number, win: { start: number; end: number }): { opacity: number; scale: number; grow: number } {
    const readGrow = (f?: ClipKeyframeV1 | null) => {
      const g = f?.extensions?.grow;
      return typeof g === "number" && Number.isFinite(g) ? Math.max(0, Math.min(1, g)) : 1;
    };
    if (!frames.length) return { opacity: 1, scale: 1, grow: 1 };
    const at = clamp((y - win.start) / Math.max(1e-6, win.end - win.start), 0, 1);
    let prev: ClipKeyframeV1 | null = null;
    let next: ClipKeyframeV1 | null = null;
    for (const f of frames) {
      if (f.at <= at) prev = f;
      if (f.at >= at) { next = f; break; }
    }
    if (!prev) return { opacity: next?.opacity ?? 1, scale: next?.scale ?? 1, grow: readGrow(next) };
    if (!next) return { opacity: prev.opacity ?? 1, scale: prev.scale ?? 1, grow: readGrow(prev) };
    const t = next.at > prev.at ? (at - prev.at) / (next.at - prev.at) : 0;
    return {
      opacity: (prev.opacity ?? 1) + ((next.opacity ?? 1) - (prev.opacity ?? 1)) * t,
      scale: (prev.scale ?? 1) + ((next.scale ?? 1) - (prev.scale ?? 1)) * t,
      grow: readGrow(prev) + (readGrow(next) - readGrow(prev)) * t,
    };
  }

  private skfWrite(key: string): void {
    const y = this.host.getYear();
    if (y == null) { new Notice("先把播放头停在一个年份"); return; }
    const win = this.materialWindow(key);
    if (win.start == null || win.end == null) { new Notice("这条骨架还没有年份窗，先给它设区间"); return; }
    const scope = this.inspScope() as ParentNode;
    const op = Number((scope.querySelector("[data-skf-op]") as HTMLInputElement | null)?.value ?? 1);
    const sc = Number((scope.querySelector("[data-skf-width]") as HTMLInputElement | null)?.value ?? 1);
    const grow = Number((scope.querySelector("[data-skf-grow]") as HTMLInputElement | null)?.value ?? 1);
    const at = clamp((y - win.start) / Math.max(1e-6, win.end - win.start), 0, 1);
    const frames = this.skFrames(key).filter((f) => Math.abs(f.at - at) > 1e-4);
    frames.push({
      at,
      opacity: Number.isFinite(op) ? op : 1,
      scale: Number.isFinite(sc) ? sc : 1,
      easing: "linear",
      extensions: { grow: Number.isFinite(grow) ? Math.max(0, Math.min(1, grow)) : 1 },
    });
    frames.sort((a, b) => a.at - b.at);
    void this.host.writeClipKeyframes(key, frames).then((ok) => {
      if (!ok) new Notice("骨架关键帧写入失败");
      this.repaintProps();
      this.host.refresh();
    });
  }

  private skfDelete(key: string): void {
    const y = this.host.getYear();
    const win = this.materialWindow(key);
    if (y == null || win.start == null || win.end == null) return;
    const at = clamp((y - win.start) / Math.max(1e-6, win.end - win.start), 0, 1);
    const frames = this.skFrames(key).filter((f) => Math.abs(f.at - at) > 1e-4);
    void this.host.writeClipKeyframes(key, frames).then(() => { this.repaintProps(); this.host.refresh(); });
  }

  private skfClear(key: string): void {
    void this.host.writeClipKeyframes(key, []).then(() => { this.repaintProps(); this.host.refresh(); });
  }

  private sceneInspector(d: ShowData): string {    const w = this.sceneWin();
    const texts = d.texts?.length ?? 0;
    return `<div class="insp">
      <div class="ins-head"><span class="code">SHOW</span><div class="title"><div class="nm">${esc(d.activeName || "未选演出")}</div><div class="kind">${d.activePath ? esc(d.activeFolder || "根目录") : "未选演出 · 点演出册底部「+ 新演出」"} · ${fmtSpan(w.start, w.end)}</div></div></div>
      <div class="ins-sec"><div class="k">这一场演出</div>
        <div class="kv"><span>文字</span><b>${texts}</b></div>
        <div class="kv"><span>时基 ${termHintHTML("时基")}</span><b>1秒=${this.timebaseOf(d).toFixed(2)}年</b></div>
        <div class="kv"><span>总时长</span><b>${fmtSecs(this.tm().duration)}</b></div>
        <div class="kv"><span>运镜 ${termHintHTML("运镜")}</span><b>${d.cameras.length}</b></div>
        <div class="kv"><span>素材</span><b>${d.places.length} 标点 / ${d.routes.length} 路线</b></div>
      </div>
      ${this.storyLookSoundHTML(d)}
      ${this.soundSectionHTML(d)}
      <div class="ins-sec"><div class="k">怎么改</div>
        <div class="tips">· 文字就是普通素材：在谱面上拖、放、拉长；内容 / 位置 / 样式在检视里改。<br>· 上场层 / 聚焦 / 取景是演出默认（调度），每条文字可以单独覆盖。<br>· 关键帧写回标点笔记的 <code>关键帧:</code>；区间写回 <code>存在:</code>。</div>
        <div class="btns"><button class="b" data-open-scene ${d.activePath ? "" : "disabled"}>打开演出笔记</button></div>
      </div>
      <div class="ins-sec last"><div class="k">来源</div><div class="src">${esc(d.sceneSource || "—")}</div></div>
    </div>`;
  }

  /** 本场片段区间：显示有效起止 + 「覆盖 / 恢复跟随笔记」。
   *  只在谱面上（在轨）的素材才有片段；覆盖说明要克制，一行状态 + 一颗按钮。 */
  private clipRangeHTML(d: ShowData, key: string): string {
    const row = this.rows().find((r) => r.key === key);
    if (!row) return "";
    const has = !!row.overridden;
    return `<div class="ins-sec"><div class="k">本场区间 <span class="r">${has ? "已覆盖" : "跟随笔记"}</span></div>
      <div class="kv"><span>有效</span><b>${fmtRange(row.start, row.end, row.fuzzyS, row.fuzzyE)}</b></div>
      <div class="tiny">${has ? "这一场用片段区间；素材笔记改日期不会影响它。" : "跟随素材笔记；改的是笔记的 <code>存在:</code>。"}</div>
      <div class="btns">${has
        ? `<button class="b" data-clip-follow="${esc(key)}">恢复跟随笔记</button>`
        : `<button class="b" data-clip-override="${esc(key)}" ${row.start == null ? "disabled" : ""}>用当前区间覆盖本场</button>`}</div>
    </div>`;
  }

  /** 本场时间差分虚影：只影响这一条素材，其他素材不受牵连。 */
  private clipGhostHTML(d: ShowData, key: string): string {
    const on = d.ghostKeys.has(key);
    return `<div class="ins-sec"><div class="k">时间差分 <span class="r">${on ? "开" : "关"}</span></div>
      <div class="tiny">开着时，这条素材在消失的那一年会留一圈朱砂虚线作对照。</div>
      <div class="btns"><button class="b" data-clip-ghost="${esc(key)}" data-on="${on}">${on ? "关闭虚影" : "开启虚影"}</button></div>
    </div>`;
  }

  private placeInspector(d: ShowData, p: Place): string {
    // rows() 每次都是新对象，别用 indexOf(row) 算序号——永远是 -1（会显示 PL-00）
    const all = this.rows();
    const idx = all.findIndex((r) => r.place?.id === p.id) + 1;
    const row = idx > 0 ? all[idx - 1] : null;
    const sel = this.sel as { kind: "place"; id: string; prop: keyof Omit<AnimProps, "trail">; keyT?: number };
    const prop = sel.prop || "opacity";
    const def = propDef(prop);
    const keys = this.placeKeysForEdit(p);
    const legacyKeys = !this.data?.clipKeyframes["p:" + p.id]?.length ? (p.keys ?? []).length : 0;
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
      <div class="ins-head"><span class="code">PL-${pad(idx)}</span><div class="title"><div class="nm">${esc(p.label || p.title)}</div><div class="kind">${esc(p.layer)} · ${fmtRange(row?.start ?? p.start, row?.end ?? p.end, row?.fuzzyS ?? p.fuzzyStart, row?.fuzzyE ?? p.fuzzyEnd)}${row?.overridden ? " · 片段覆盖" : ""}${hasKeys ? " · 关键帧接管" : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">时间 <span class="r">存在 / 年</span></div>
        <div class="tstrip">
          <span>起</span><input data-field="start" data-place="${esc(p.id)}" value="${(row?.start ?? p.start) == null ? "" : fmtYear((row?.start ?? p.start) as number)}" placeholder="未设">
          <span class="arr">→</span><span>止</span><input data-field="end" data-place="${esc(p.id)}" value="${(row?.end ?? p.end) == null ? "" : fmtYear((row?.end ?? p.end) as number)}" placeholder="未设">
          <span class="dur">${row?.start != null ? `${Math.max(0, (row.end ?? row.start) - row.start).toFixed(2)} 年 · ${fmtSecs(this.secSpan(row.start, row.end ?? row.start))}` : ""}</span>
        </div>
        <div class="tiny">${row?.overridden ? "本场片段覆盖中：改这里的日子只动这一场。" : "区间只写笔记；"}<b>${hasKeys ? "有关键帧时，透明度/缩放的接管会盖过存在区间。" : ""}</b></div>
      </div>
      ${this.clipRangeHTML(d, "p:" + p.id)}
      ${this.clipGhostHTML(d, "p:" + p.id)}
      <div class="ins-sec"><div class="k">本场关键帧 <span class="r">${kfN} 帧 · ${def[1]}${hasKeys ? "" : " · 自动"}</span></div>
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
        <div class="btns"><button class="b" data-kf-step="-1" ${this.canStepKey(-1) ? "" : "disabled"} title="跳到本属性上一帧">‹ 帧</button><button class="b" data-kf-step="1" ${this.canStepKey(1) ? "" : "disabled"} title="跳到本属性下一帧">帧 ›</button><button class="b" data-kf-copy ${kfN ? "" : "disabled"} title="复制本属性的全部帧">复制帧</button><button class="b" data-kf-paste ${this.keyClip ? "" : "disabled"} title="贴到当前标点，按年份合并">粘贴帧</button></div>
        <div class="btns kfbatch"><button class="b" data-kf-clear ${kfN ? "" : "disabled"} title="清空本属性所有帧">全清</button><span class="kfshift">移<input data-kf-delta type="number" step="0.1" min="0.1" value="1" title="每次平移的年数">年</span><button class="b" data-kf-shift="-1" ${kfN ? "" : "disabled"} title="整组前移">‹移</button><button class="b" data-kf-shift="1" ${kfN ? "" : "disabled"} title="整组后移">移›</button><button class="b" data-kf-spread ${kfN >= 3 ? "" : "disabled"} title="在首尾之间等距重排">等距</button></div>
        <div class="tiny">${selKey ? `${fmtYear(selKey.t)} · ${def[1]} ${Number((selKey.props as any)[prop] ?? 0).toFixed(2)} · ${EASES.find((e) => e[0] === (selKey.ease || "inOut"))?.[1] ?? ""}` : "拖菱形改时间 · 曲线点改值 · 点空白加帧"}</div>
        ${legacyKeys ? `<div class="tiny">当前显示标点笔记里的 ${legacyKeys} 帧（所有场共享，只读回退）；在这里一动就转为仅本场生效。</div>` : `<div class="tiny">本场片段帧：只作用于这一场，不影响其他演出。</div>`}
      </div>
      <div class="ins-sec last"><div class="btns"><button class="b" data-auto-cam>一键运镜</button><button class="b" data-focus-place>定位</button><button class="b" data-open-note="${esc(p.path)}">打开笔记</button><button class="b" data-hide-row="${esc("p:" + p.id)}">${d.clipHidden["p:" + p.id] ? "显示" : "隐藏"}这一行</button></div></div>
    </div>`;
  }

  private routeInspector(d: ShowData, r: FangyuRoute): string {
    const idx = this.rows().findIndex((x) => x.route?.path === r.path) + 1;
    const row = this.rows().find((x) => x.route?.path === r.path) ?? null;
    const from = row?.start ?? r.start;
    const to = row?.end ?? r.end;
    return `<div class="insp">
      <div class="ins-head"><span class="code">RT-${pad(idx)}</span><div class="title"><div class="nm">${esc(r.name)}</div><div class="kind">路线 · ${esc(r.layer || "未挂靠")} · ${fmtRange(from, to)}${row?.overridden ? " · 片段覆盖" : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">时间 <span class="r">存在 / 年</span></div>
        <div class="tstrip"><span>起</span><input data-field="start" data-route="${esc(r.path)}" value="${from == null ? "" : fmtYear(from)}" placeholder="未设"><span class="arr">→</span><span>止</span><input data-field="end" data-route="${esc(r.path)}" value="${to == null ? "" : fmtYear(to)}" placeholder="未设"><span class="dur">${from != null ? fmtSecs(this.secSpan(from, to ?? from)) : ""}</span></div>
        <div class="tiny">${row?.overridden ? "本场片段覆盖中：改这里的日子只动这一场。" : "写回路线笔记 / 路线册的 <code>存在:</code>。"}</div>
      </div>
      ${this.clipRangeHTML(d, "r:" + r.path)}
      ${this.clipGhostHTML(d, "r:" + r.path)}
      <div class="ins-sec"><div class="k">路线</div>
        <div class="kv"><span>站点</span><b>${r.stops.length}${r.missing ? `（缺 ${r.missing}）` : ""}</b></div>
        <div class="kv"><span>风格</span><b>${esc(r.style || "—")}</b></div>
        <div class="kv"><span>交战</span><b>${r.engagements?.length ?? 0}</b></div>
        <div class="kv"><span>笔刷</span><b>${esc(r.brushId || "—")}</b></div>
      </div>
      ${this.clipKfSectionHTML()}
      <div class="ins-sec last"><div class="btns"><button class="b" data-auto-cam>一键运镜</button><button class="b pri" data-open-route="${esc(r.path)}">在路线工作室打开</button><button class="b" data-focus-route>定位</button><button class="b" data-open-note="${esc(r.bookPath || r.legacyPath || r.path)}">打开笔记</button></div><div class="tiny">路线的行进/尾迹是自动的；这里先改存在区间。</div></div>
    </div>`;
  }

  /** 文字检视：内容 / 时间 / 位置 / 样式 / 入场 / 调度覆盖。全部即时写回 `文字:`。 */
  private textInspector(d: ShowData, t: TextMaterial): string {
    const idx = this.rows().findIndex((r) => r.text?.id === t.id) + 1;
    const picked = new Set(t.layers ?? []);
    const chips = d.layers
      .map((l) => `<button class="chip ${picked.has(l.name) ? "on" : ""}" data-text-layer="${esc(l.name)}">${esc(l.name)}</button>`)
      .join("");
    const ENTERS: Array<[string, string]> = [
      ["", "无"],
      ["fade", "淡入"],
      ["grow", "放大"],
      ["flyin", "自上飞入"],
      ["slide", "自左滑入"],
    ];
    const enterOpts = ENTERS.map(([v, label]) => `<option value="${v}"${(t.enter ?? "") === v ? " selected" : ""}>${label}</option>`).join("");
    const map = t.space === "map";
    const xLabel = map ? "经" : "横";
    const yLabel = map ? "纬" : "纵";
    const defFocus = d.schedule?.focus ? `默认：${d.schedule.focus}` : "不接管";
    const defLayers = d.schedule?.layers?.length ? `默认：${d.schedule.layers.join(" / ")}` : "默认不接管";
    const row = this.rows().find((x) => x.text?.id === t.id) ?? null;
    const from = row?.start ?? t.from;
    const to = row?.end ?? t.to;
    return `<div class="insp">
      <div class="ins-head"><span class="code">TX-${pad(idx)}</span><div class="title"><div class="nm">${esc(t.text)}</div><div class="kind">文字 · ${fmtYear(from)}–${fmtYear(to)}${row?.overridden ? " · 片段覆盖" : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">内容</div>
        <textarea class="fin tx-body" data-text-body rows="2">${esc(t.text)}</textarea>
        <div class="frow"><span>对齐</span><select class="fin" data-text-align>
          <option value="left"${t.align === "left" ? " selected" : ""}>左</option>
          <option value="center"${t.align === "center" ? " selected" : ""}>中</option>
          <option value="right"${t.align === "right" ? " selected" : ""}>右</option>
        </select></div>
        <div class="frow"><span>字号</span><input class="fin" type="number" min="0.4" max="4" step="0.05" data-text-size value="${t.size}" /><span class="tiny">倍</span></div>
        <div class="frow"><span>颜色</span><input class="fin" type="color" data-text-color value="${safeColor(t.color, "#3a342b")}" /></div>
      </div>
      <div class="ins-sec"><div class="k">时间 <span class="r">可拖条带 / 改这里</span></div>
        <div class="tstrip">
          <span>起</span><input data-text-from value="${fmtYear(from)}"><span class="arr">→</span><span>止</span><input data-text-to value="${fmtYear(to)}">
          <span class="dur">${Math.max(0, to - from).toFixed(2)} 年 · ${fmtSecs(this.secSpan(from, to))}</span>
        </div>
        <div class="tiny">按当前时基 1 秒 = ${this.timebaseOf(d).toFixed(2)} 年折算。${row?.overridden ? "本场片段覆盖中。" : ""}</div>
      </div>
      ${this.clipRangeHTML(d, "t:" + t.id)}
      <div class="ins-sec"><div class="k">锚定位置</div>
        <div class="frow"><span>锚定</span><select class="fin" data-text-space>
          <option value="screen"${!map ? " selected" : ""}>屏幕</option>
          <option value="map"${map ? " selected" : ""}>地图</option>
        </select></div>
        <div class="frow"><span>${xLabel}</span><input class="fin" type="number" step="0.01" data-text-x value="${map ? t.x.toFixed(4) : t.x.toFixed(3)}" /><span>${yLabel}</span><input class="fin" type="number" step="0.01" data-text-y value="${map ? t.y.toFixed(4) : t.y.toFixed(3)}" /></div>
        <div class="btns"><button class="b" data-text-center>${map ? "用当前视图中心" : "回到下方居中"}</button></div>
        <div class="tiny">${map ? "地图锚定：纬度 / 经度，跟着图一起走。" : "屏幕锚定：横 / 纵都是 0–1 的画面比例。"}</div>
      </div>
      <div class="ins-sec"><div class="k">入场 / 纸色</div>
        <div class="frow"><span>入场</span><select class="fin" data-text-enter>${enterOpts}</select></div>
        <div class="frow"><span>色调</span><input class="fin" type="color" data-text-tone value="${safeColor(t.tone, "#d8b98a")}" /><button class="b" data-text-toneclear ${t.tone ? "" : "disabled"}>清掉</button></div>
        <div class="tiny">色调给年代上色；入场按播放头进入区间时演。</div>
      </div>
      <div class="ins-sec"><div class="k">调度覆盖 ${termHintHTML("调度")} <span class="r">${picked.size ? picked.size + " 层" : defLayers}</span></div>
        <div class="chips">${chips || `<div class="rail-empty">还没有图层</div>`}</div>
        <div class="tiny">勾上的层在这条文字期间上场；不勾 = 跟随演出默认。</div>
        <label class="frow"><span>聚焦</span><input class="fin" data-text-focus value="${esc(t.focus || "")}" placeholder="${esc(defFocus)}" /></label>
        <div class="btns"><button class="b" data-text-cam>用当前视图</button>${t.view ? `<button class="b" data-text-camclear>清掉取景</button>` : ""}</div>
        <div class="tiny">${t.view ? `覆盖取景 ${t.view.lat.toFixed(3)}, ${t.view.lng.toFixed(3)} · ${t.view.zoom.toFixed(2)}×` : "没有取景覆盖：跟随演出默认（或不动镜头）"}</div>
      </div>
      ${this.clipKfSectionHTML()}
      <div class="ins-sec last"><div class="btns"><button class="b" data-deselect>取消选中</button><button class="b" data-text-del>删掉这条文字</button></div></div>
    </div>`;
  }

  /** 演出默认调度：播放时先落这一份，再按文字覆盖。 */
  private scheduleInspector(d: ShowData): string {
    const s = d.schedule;
    const picked = new Set(s?.layers ?? []);
    const chips = d.layers
      .map((l) => `<button class="chip ${picked.has(l.name) ? "on" : ""}" data-schedule-layer="${esc(l.name)}">${esc(l.name)}</button>`)
      .join("");
    return `<div class="insp">
      <div class="ins-head"><span class="code">CUE</span><div class="title"><div class="nm">调度${termHintHTML("调度")}</div><div class="kind">演出默认 · 文字可覆盖</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec"><div class="k">上场层 <span class="r">${picked.size ? picked.size + " 层" : "不接管"}</span></div>
        <div class="chips">${chips || `<div class="rail-empty">还没有图层</div>`}</div>
        <div class="tiny">播放头停在这一场里时，默认只上这些层；一条文字勾了层就按文字来。</div>
      </div>
      <div class="ins-sec"><div class="k">聚焦 / 取景</div>
        <label class="frow"><span>聚焦${termHintHTML("聚焦")}</span><input class="fin" data-schedule-focus value="${esc(s?.focus || "")}" placeholder="中国/湖北省" /></label>
        <div class="btns"><button class="b" data-schedule-cam>用当前视图</button>${s?.view ? `<button class="b" data-schedule-camclear>清掉取景</button>` : ""}</div>
        <div class="tiny">${s?.view ? `取景 ${s.view.lat.toFixed(3)}, ${s.view.lng.toFixed(3)} · ${s.view.zoom.toFixed(2)}×` : "没有取景：不接管镜头"}</div>
      </div>
      ${this.storyLookSoundHTML(d)}
      <div class="ins-sec last"><div class="tiny">写回演出笔记的 <code>调度:</code>。这是演出级默认，不是一条文字。</div></div>
    </div>`;
  }

  private async fillCamThumbs(c: CameraClip): Promise<void> {
    const scope = this.inspScope() as ParentNode;
    const box = (which: "start" | "end") => scope.querySelector(`[data-cam-thumb='${which}']`) as HTMLElement | null;
    const btn = scope.querySelector("[data-cam-preview]") as HTMLButtonElement | null;
    const cacheKey = (which: "start" | "end") => {
      const v = which === "start" ? c.start : c.end;
      return `${c.id}:${which}:${v.lng.toFixed(4)},${v.lat.toFixed(4)},${v.zoom.toFixed(2)}`;
    };
    const paint = (which: "start" | "end", url: string | null) => {
      const el = box(which);
      if (!el) return;
      if (url) {
        el.setText("");
        el.style.backgroundImage = `url(${url})`;
        el.addClass("has-img");
      } else {
        el.setText("生成失败，点按钮重试");
        el.removeClass("has-img");
        el.style.backgroundImage = "";
      }
    };
    const cachedA = this.camThumbCache.get(cacheKey("start"));
    const cachedB = this.camThumbCache.get(cacheKey("end"));
    if (cachedA) paint("start", cachedA);
    if (cachedB) paint("end", cachedB);
    if (cachedA && cachedB) return;

    if (btn) { btn.disabled = true; btn.setText("正在生成…"); }
    try {
      // 必须顺序渲染：renderMapFrame 会临时改写宿主的 ctx / 尺寸 / 相机，并行会互相踩
      const a = cachedA ?? await this.host.renderCameraThumb({ lng: c.start.lng, lat: c.start.lat }, c.start.zoom);
      const b = cachedB ?? await this.host.renderCameraThumb({ lng: c.end.lng, lat: c.end.lat }, c.end.zoom);
      if (a) { this.camThumbCache.set(cacheKey("start"), a); paint("start", a); }
      else paint("start", null);
      if (b) { this.camThumbCache.set(cacheKey("end"), b); paint("end", b); }
      else paint("end", null);
      if (!a || !b) {
        console.warn("[fangyu] 取景预览生成失败", { start: !!a, end: !!b });
        new Notice("取景预览生成失败：可看控制台，或稍后重试", 6000);
      }
    } finally {
      if (btn) { btn.disabled = false; btn.setText("生成取景预览"); }
    }
  }

  private camThumbCache = new Map<string, string>();

  private cameraInspector(d: ShowData, c: CameraClip): string {
    const idx = this.rows().findIndex((r) => r.cam?.id === c.id) + 1;
    const row = this.rows().find((r) => r.cam?.id === c.id) ?? null;
    const from = row?.start ?? c.from;
    const to = row?.end ?? c.to;
    const easeOpts = EASES.map(([k, label]) => `<option value="${k}"${(c.ease || "inOut") === k ? " selected" : ""}>${label}</option>`).join("");
    const thumb = (which: "start" | "end") => {
      const v = which === "start" ? c.start : c.end;
      const url = this.camThumbCache.get(`${c.id}:${which}:${v.lng.toFixed(4)},${v.lat.toFixed(4)},${v.zoom.toFixed(2)}`);
      return url
        ? `<div class="cam-thumb has-img" data-cam-thumb="${which}" style="background-image:url(${url})"></div>`
        : `<div class="cam-thumb" data-cam-thumb="${which}">未生成</div>`;
    };
    const viewText = (v: { lat: number; lng: number; zoom: number }) => `${v.lat.toFixed(3)}, ${v.lng.toFixed(3)} · ${v.zoom.toFixed(2)}×`;
    return `<div class="insp">
      <div class="ins-head"><span class="code">CAM-${pad(idx)}</span><div class="title"><div class="nm">${esc(c.name || "镜头")}</div><div class="kind">运镜${termHintHTML("运镜")} · ${fmtYear(from)}–${fmtYear(to)}${row?.overridden ? " · 片段覆盖" : ""}</div></div><button class="x" data-deselect title="收起">×</button></div>
      <div class="ins-sec">
        <label class="frow"><span>名称</span><input class="fin" data-cam-name value="${esc(c.name || "")}" placeholder="镜头" /></label>
      </div>
      <div class="ins-sec"><div class="k">时间 <span class="r">可拖条带 / 改这里</span></div>
        <div class="tstrip"><span>起</span><input data-cam-from value="${fmtYear(from)}"><span class="arr">→</span><span>止</span><input data-cam-to value="${fmtYear(to)}"><span class="dur">${Math.max(0, to - from).toFixed(2)} 年 · ${fmtSecs(this.secSpan(from, to))}</span></div>
        <div class="tiny">${row?.overridden ? "本场片段覆盖中：改这里的日子只动这一场。" : ""}</div>
      </div>
      ${this.clipRangeHTML(d, "c:" + c.id)}
      <div class="ins-sec"><div class="k">起景</div>
        <div class="tiny">${viewText(c.start)}</div>
        <div class="btns"><button class="b" data-cam-set="start">用当前视图设起景</button></div>
      </div>
      <div class="ins-sec"><div class="k">止景</div>
        <div class="tiny">${viewText(c.end)}</div>
        <div class="btns"><button class="b" data-cam-set="end">用当前视图设止景</button></div>
      </div>
      <div class="ins-sec"><div class="k">取景预览</div>
        <div class="cam-thumbs">
          <figure>${thumb("start")}<figcaption>起</figcaption></figure>
          <figure>${thumb("end")}<figcaption>止</figcaption></figure>
        </div>
        <div class="btns"><button class="b" data-cam-preview>生成取景预览</button></div>
        <div class="tiny">按需渲染两张小图，不参与逐帧绘制。首次生成会加载高清底图，稍等。</div>
      </div>
      <div class="ins-sec"><div class="k">缓动</div>
        <select class="fin" data-cam-ease>${easeOpts}</select>
        <div class="tiny">播放时镜头在起景、止景之间按这个曲线推拉。</div>
      </div>
      <div class="ins-sec last"><div class="btns"><button class="b" data-cam-delete>删除这段运镜</button></div></div>
    </div>`;
  }

  /** 索引重建有防抖（150ms），`host.getData()` 可能还是上一次的快照。
   *  同一个故事就以编辑器手里的副本为准——否则连改两条素材时，
   *  后一次写回会把整列 `文字:` / `运镜:` / `轨道:` 覆盖成旧值（编辑丢失）。 */
  private adoptLive(live: ShowData): void {
    if (!this.data || live.activePath !== this.data.activePath) this.data = live;
  }

  private fmOf(path: string): Record<string, unknown> | null {
    if (!path) return null;
    const f = this.host.app.vault.getAbstractFileByPath(path);
    return f instanceof TFile ? this.host.app.metadataCache.getFileCache(f)?.frontmatter ?? null : null;
  }

  /** 索引重建的那一瞬间 `meta` 可能是空的，直接拿它写回会把这次的改动静默丢掉。
   *  所以整列写回前按「本地副本 → 索引 → 笔记本身」找最新的一份。 */
  private pickTexts(live: ShowData): TextMaterial[] {
    const local = this.data?.texts ?? [];
    if (local.length) return local;
    const fromLive = live.texts ?? [];
    if (fromLive.length) return fromLive;
    return parseTexts(this.fmOf(live.activePath || "")?.["文字"]) ?? [];
  }
  private pickCameras(live: ShowData): CameraClip[] {
    const local = this.data?.cameras ?? [];
    if (local.length) return local;
    const fromLive = live.cameras ?? [];
    if (fromLive.length) return fromLive;
    return parseCameraClips(this.fmOf(live.activePath || "")?.["运镜"]) ?? [];
  }
  /** 轨道矩阵同理：拿到空矩阵就写回，等于把整张轨道表抹掉。 */
  private laneMatrix(): string[][] {
    const local = this.data?.lanes ?? [];
    if (local.length) return local;
    const path = this.data?.activePath || "";
    // 空矩阵可能是「这场演出真的没有轨」；v1 有记录时不能回退读笔记，否则会复活旧轨道。
    const v1 = path ? this.host.plugin.showLanesOf(path) : null;
    if (v1) return v1;
    return parseLanes(this.fmOf(path)?.["轨道"]);
  }

  private writeChain: Promise<unknown> = Promise.resolve();
  /** 在飞的写回数量：这段时间里索引可能拿着旧快照回来 refresh，会把刚上屏的排布打回去 */
  private pendingWrites = 0;

  /** 演出笔记的「读—改—整列写回」必须一次只跑一个：
   *  前一次还没落盘时后一次拿到的是旧快照，会把前一次覆盖掉（连拖两条必踩）。
   *  事务内部请直调 xxxNow，不要再经过队列。 */
  private queue<T>(task: () => Promise<T>): Promise<T> {
    // 入队时盯死目标笔记：队列是串行的，前面一长串写回 + 索引重建能把这条任务推到几秒后，
    // 那会儿用户可能已经从演出册切到另一场了。届时 live 和本地副本会一起变成新故事，
    // 「路径对得上」的自检形同虚设，改动会落到别人的笔记上。
    const want = this.data?.activePath ?? this.host.getData().activePath ?? null;
    const run = async () => {
      if (want && (this.host.getData().activePath ?? null) !== want) {
        new Notice("方舆：演出台已经切场，这次改动没有写进笔记");
        this.render();
        return undefined as T;
      }
      this.pendingWrites++;
      try {
        // 兜底：万一某次 processFrontMatter 挂住（等不到 changed 事件），
        // 十秒后放行，否则整条写回队列永久堵死，演出台就再也拖不动了
        return await Promise.race([
          task(),
          new Promise<T>((_, rej) => setTimeout(() => rej(new Error("写回超时")), 10000)),
        ]);
      } finally {
        this.pendingWrites--;
      }
    };
    const next = this.writeChain.then(run, run);
    this.writeChain = next.then((): void => undefined, (): void => undefined);
    return next;
  }

  private async commitInterval(row: TrackRow, start: number, end: number, drop?: DropHint, orig?: { from: number; to: number }): Promise<void> {
    try {
      await this.queue(() => this.applyIntervalNow(row, start, end, drop));
    } catch (e) {
      // 拖拽路径已经乐观落位过，写回失败要把内存里的区间退回去，否则画面和笔记不一致
      if (orig) {
        if (row.overridden) this.stageClipRange(row.key, orig.from, orig.to);
        else this.stageInterval(row, orig.from, orig.to);
      }
      new Notice(`方舆：这次改动没写进笔记（${String((e as Error).message || e)}），已保留画面上的结果`);
      this.render();
    }
  }
  private async patchText(id: string, patch: Partial<TextMaterial>, drop?: DropHint): Promise<void> {
    try { await this.queue(() => this.patchTextNow(id, patch, drop)); }
    catch (e) { new Notice(`方舆：文字改动没写进笔记（${String((e as Error).message || e)}）`); this.render(); }
  }
  private async patchCamera(id: string, patch: Partial<CameraClip>, drop?: DropHint): Promise<void> {
    try { await this.queue(() => this.patchCameraNow(id, patch, drop)); }
    catch (e) { new Notice(`方舆：运镜改动没写进笔记（${String((e as Error).message || e)}）`); this.render(); }
  }
  private async addText(): Promise<void> {
    try { await this.queue(() => this.addTextNow()); } catch (e) { new Notice(`方舆：加文字没写进笔记（${String((e as Error).message || e)}）`); }
  }
  private async addCameraClip(): Promise<void> {
    try { await this.queue(() => this.addCameraClipNow()); } catch (e) { new Notice(`方舆：加运镜没写进笔记（${String((e as Error).message || e)}）`); }
  }
  private async deleteText(id: string): Promise<void> {
    try { await this.queue(() => this.deleteTextNow(id)); } catch (e) { new Notice(`方舆：删文字没写进笔记（${String((e as Error).message || e)}）`); }
  }
  private async deleteCamera(id: string): Promise<void> {
    try { await this.queue(() => this.deleteCameraNow(id)); } catch (e) { new Notice(`方舆：删运镜没写进笔记（${String((e as Error).message || e)}）`); }
  }
  private async moveSelectedLane(dir: -1 | 1): Promise<void> {
    try { await this.queue(() => this.moveSelectedLaneNow(dir)); }
    catch (e) { new Notice(`方舆：移动轨道没写进笔记（${String((e as Error).message || e)}）`); }
  }
  private async addTrack(key: string, from: number | null, to: number | null): Promise<boolean> {
    try { return await this.queue(() => this.addTrackNow(key, from, to)); }
    catch (e) { new Notice(`方舆：加素材没写进笔记（${String((e as Error).message || e)}）`); return false; }
  }
  private async removeTrack(key: string): Promise<void> {
    try { await this.queue(() => this.removeTrackNow(key)); }
    catch (e) { new Notice(`方舆：移除素材没写进笔记（${String((e as Error).message || e)}）`); }
  }

  private async patchCameraNow(id: string, patch: Partial<CameraClip>, drop?: DropHint) {
    if (this.isLocked("c:" + id)) { new Notice("轨道已锁定：先解锁再改运镜"); return; }
    const live = this.host.getData();
    if (!this.data || live.activePath !== this.data.activePath) return;
    const cams = this.pickCameras(live);
    const cur = cams.find((c) => c.id === id);
    if (!cur) return;
    const next = cams.map((c) => (c.id === id ? { ...c, ...patch } : c));
    const from = patch.from ?? cur.from;
    const to = patch.to ?? cur.to;
    const nextLanes = this.settleLane("c:" + id, from, to, drop);
    const laneChanged = !lanesEqual(nextLanes, this.data.lanes ?? []);
    if (!(await this.writeFields({ cameras: next, lanes: laneChanged ? nextLanes : undefined }, "改运镜"))) return;
    this.host.refresh();
    this.render();
  }

  /** 在播放头加一段运镜：起景=止景=当前视图，区间默认故事长度的一小段。 */
  private async addCameraClipNow() {
    const live = this.host.getData();
    if (!live.activePath) { new Notice("先在演出册里选一场演出"); return; }
    this.adoptLive(live);
    const cams = this.pickCameras(live);
    const w = sceneWinOf(live);
    const y = clamp(this.host.getYear() ?? w.start, w.start, w.end);
    const dur = clamp((w.end - w.start) * 0.15, 4, 30);
    const v = this.host.getView();
    const c: CameraClip = {
      id: newCameraId(cams),
      name: "镜头",
      from: y,
      to: y + dur,
      start: { lat: v.lat, lng: v.lng, zoom: v.zoom },
      end: { lat: v.lat, lng: v.lng, zoom: v.zoom },
      ease: "inOut",
    };
    const nextLanes = this.settleLane("c:" + c.id, c.from, c.to);
    if (!(await this.writeFields({ cameras: [...cams, c], lanes: nextLanes }, "加运镜"))) return;
    this.sel = { kind: "camera", id: c.id };
    this.host.clearMapSelection();
    this.host.revealProps();
    this.host.refresh();
    this.render();
    new Notice(`已加一段运镜 · ${fmtYear(c.from)}–${fmtYear(c.to)}`);
  }

  /** 一键运镜入口：选中路线/标点后给三种镜头语言，实际生成走同一套写回。 */
  private openAutoCamMenu(ev: MouseEvent): void {
    const p = this.selectedPlace();
    const r = this.selectedRoute();
    if (!p && !r) {
      new Notice("先选中一条路线或一个标点，再点一键运镜");
      return;
    }
    const routeReady = !!r && (r.stops?.length ?? 0) >= 2;
    const menu = new Menu();
    menu.addItem((i) =>
      i
        .setTitle(routeReady ? "跟随路线 · 分段推进" : "跟随路线（先选一条有多站的路线）")
        .setIcon("route")
        .setDisabled(!routeReady)
        .onClick(() => void this.autoCameras("follow"))
    );
    menu.addItem((i) =>
      i
        .setTitle("扫过点位 · 一镜")
        .setIcon("move")
        .onClick(() => void this.autoCameras("sweep"))
    );
    menu.addItem((i) =>
      i
        .setTitle("固定图幅 · 一镜")
        .setIcon("frame")
        .onClick(() => void this.autoCameras("fixed"))
    );
    menu.showAtMouseEvent(ev);
  }

  private async autoCameras(mode: AutoCamMode): Promise<void> {
    if (!this.data?.activePath) { new Notice("先在演出册里选一场演出"); return; }
    const r = this.selectedRoute();
    const p = this.selectedPlace();
    const sw = this.sceneWin();
    const points: AutoCamPoint[] = [];
    let a = sw.start;
    let b = sw.end;
    if (r) {
      for (const s of r.stops ?? []) points.push({ lat: s.gLat, lng: s.gLng, t: s.year ?? null, name: s.name });
      a = r.start ?? sw.start;
      b = r.end ?? sw.end;
    } else if (p) {
      points.push({ lat: p.gLat, lng: p.gLng, t: p.start ?? null, name: p.label || p.title });
      a = p.start ?? sw.start;
      b = p.end ?? sw.end;
    } else {
      new Notice("先选中一条路线或一个标点，再点一键运镜");
      return;
    }
    a = clamp(a, sw.start, sw.end);
    b = clamp(b, sw.start, sw.end);
    if (!(b - a > 0.1)) { a = sw.start; b = sw.end; }
    if (!(b - a > 1e-6)) { new Notice("这一场没有时间范围：先写演出笔记的 存在:"); return; }
    try {
      await this.queue(() => this.autoCamerasNow(mode, a, b, points));
    } catch (e) {
      new Notice(`方舆：自动运镜没写进笔记（${String((e as Error).message || e)}）`);
      this.render();
    }
  }

  private async autoCamerasNow(mode: AutoCamMode, start: number, end: number, points: AutoCamPoint[]): Promise<void> {
    const live = this.host.getData();
    if (!this.data || live.activePath !== this.data.activePath) return;
    const built = buildAutoCameras({ mode, start, end, points });
    if (!built.length) { new Notice("这条素材没有可用坐标，生成不了运镜"); return; }
    const current = this.pickCameras(live);
    const pool = [...current];
    const added: CameraClip[] = [];
    for (const c of built) {
      const id = newCameraId(pool);
      const cam = { ...c, id };
      pool.push(cam);
      added.push(cam);
    }
    const lanes = this.laneMatrix().map((lane) => [...lane]);
    for (const c of added) lanes.push([`c:${c.id}`]);
    if (!(await this.writeFields({ cameras: [...current, ...added], lanes }, "一键运镜"))) return;
    this.sel = { kind: "camera", id: added[0].id };
    this.host.clearMapSelection();
    this.host.revealProps();
    this.host.refresh();
    this.render();
    this.host.setYear(added[0].from);
    this.host.playWindow(added[0].from, added[0].to);
    new Notice(`已生成 ${added.length} 段运镜 · 正在预览（Ctrl+Z 撤销）`, 4200);
  }

  private async deleteCameraNow(id: string) {
    if (this.isLocked("c:" + id)) { new Notice("轨道已锁定：先解锁再删运镜"); return; }
    const live = this.host.getData();
    if (!live.activePath) return;
    if (this.data && live.activePath !== this.data.activePath) return;
    this.adoptLive(live);
    const cams = this.pickCameras(live);
    const c = cams.find((x) => x.id === id);
    if (!c) return;
    const nextLanes = this.laneMatrix().map((lane) => lane.filter((k) => k !== "c:" + id));
    if (!(await this.writeFields({ cameras: cams.filter((x) => x.id !== id), lanes: nextLanes }, "删运镜"))) return;
    this.sel = null;
    this.host.refreshProps();
    this.host.refresh();
    this.render();
  }

  private async patchTextNow(id: string, patch: Partial<TextMaterial>, drop?: DropHint) {    if (this.isLocked("t:" + id)) { new Notice("轨道已锁定：先解锁再改文字"); return; }
    const live = this.host.getData();
    if (!this.data || live.activePath !== this.data.activePath) return;
    const texts = this.pickTexts(live);
    const cur = texts.find((t) => t.id === id);
    if (!cur) return;
    const next = texts.map((t) => (t.id === id ? { ...t, ...patch } : t));
    const from = patch.from ?? cur.from;
    const to = patch.to ?? cur.to;
    const nextLanes = this.settleLane("t:" + id, from, to, drop);
    const laneChanged = !lanesEqual(nextLanes, this.data.lanes ?? []);
    if (!(await this.writeFields({ texts: next, lanes: laneChanged ? nextLanes : undefined }, "改文字"))) return;
    this.host.refresh();
  }

  /** 在播放头加一条文字；区间默认给故事长度的一小段，后面随便拖。 */
  private async addTextNow() {
    const live = this.host.getData();
    if (!live.activePath) { new Notice("先在演出册里选一场演出"); return; }
    this.adoptLive(live);
    const texts = this.pickTexts(live);
    const w = sceneWinOf(live);
    const y = clamp(this.host.getYear() ?? w.start, w.start, w.end);
    const dur = clamp((w.end - w.start) * 0.06, 1, 8);
    const t: TextMaterial = {
      id: newTextId(texts),
      text: "新文字",
      from: y,
      to: y + dur,
      space: "screen",
      x: 0.5,
      y: 0.86,
      size: 1,
      align: "center",
      enter: "fade",
    };
    const nextLanes = this.settleLane("t:" + t.id, t.from, t.to);
    if (!(await this.writeFields({ texts: [...texts, t], lanes: nextLanes }, "加文字"))) return;
    this.sel = { kind: "text", id: t.id };
    this.host.clearMapSelection();
    this.host.revealProps();
    this.host.refresh();
    this.render();
    new Notice(`已加一条文字 · ${fmtYear(t.from)}–${fmtYear(t.to)}`);
  }

  private async deleteTextNow(id: string) {
    if (this.isLocked("t:" + id)) { new Notice("轨道已锁定：先解锁再删文字"); return; }
    const live = this.host.getData();
    if (!live.activePath) return;
    if (this.data && live.activePath !== this.data.activePath) return;
    this.adoptLive(live);
    const texts = this.pickTexts(live);
    const t = texts.find((x) => x.id === id);
    if (!t) return;
    const nextLanes = this.laneMatrix().map((lane) => lane.filter((k) => k !== "t:" + id));
    if (!(await this.writeFields({ texts: texts.filter((x) => x.id !== id), lanes: nextLanes }, "删文字"))) return;
    if (this.sel?.kind === "text" && (this.sel as any).id === id) this.sel = null;
    this.host.refreshProps();
    this.host.refresh();
    this.render();
  }

  /** 改固定时基：1 秒 = N 年 */
  /** 改固定时基：1 秒 = N 年。走 queue，和文字/轨道写回串行。 */
  private async patchTimebase(n: number) {
    await this.queue(async () => {
      const path = this.storyPath();
      if (!path) return;
      const before = await this.readStoryRaw(path);
      try {
        if (!(await setStoryTimebase(this.host.app, path, n))) throw new Error("演出笔记没有 frontmatter");
      } catch (e) {
        new Notice(`方舆：时基写回失败（${String((e as Error).message || e)}）`);
        return;
      }
      if (this.data?.activePath === path) this.data.timebase = n;
      const meta = this.host.plugin.index.sceneNotes.find((x) => x.path === path);
      if (meta) meta.timebase = n;
      if (this.host.plugin.index.storyPath === path) this.host.plugin.index.storyTimebase = n;
      this.pushStoryUndo("改时基", path, before, await this.readStoryRaw(path));
      this.host.refresh();
      this.render();
      new Notice(`时基：1 秒 = ${n} 年（全场约 ${fmtSecs(this.tm().duration)}）`);
    });
  }

  /** 选中片段上下移一层；越过最上/最下就新开一轨。 */
  private async moveSelectedLaneNow(dir: -1 | 1) {
    const row = this.selRow();
    if (!row) return;
    if (this.isLocked(row.key)) { new Notice("轨道已锁定：先解锁再移层"); return; }
    const lanes = this.laneMatrix().map((lane) => [...lane]);
    const cur = this.laneIndexOf(row.key);
    if (cur < 0) return;
    const target = cur + dir;
    let next: string[][];
    if (target < 0 || target >= lanes.length) {
      const cleaned = lanes.map((lane) => lane.filter((k) => k !== row.key));
      next = target < 0 ? [[row.key], ...cleaned] : [...cleaned, [row.key]];
    } else {
      const moved = this.moveToLane(row.key, target);
      if (!moved) { new Notice("目标轨这个时间已经被占了"); return; }
      next = moved;
    }
    await this.writeLanes(next, true, "移动轨道");
  }

  private async patchSchedule(patch: Partial<StorySchedule>) {
    await this.queue(async () => {
      const path = this.storyPath();
      if (!path) return;
      const base = this.host.getData().schedule ?? this.data?.schedule ?? {};
      const next: StorySchedule = { ...base, ...patch };
      if (!next.layers?.length) delete next.layers;
      if (!next.focus) delete next.focus;
      if (!next.view) delete next.view;
      const before = await this.readStoryRaw(path);
      try {
        if (!(await setStorySchedule(this.host.app, path, next))) throw new Error("演出笔记没有 frontmatter");
      } catch (e) {
        new Notice(`方舆：调度写回失败（${String((e as Error).message || e)}）`);
        return;
      }
      const clean = Object.keys(next).length ? next : null;
      if (this.data?.activePath === path) this.data.schedule = clean;
      const meta = this.host.plugin.index.sceneNotes.find((x) => x.path === path);
      if (meta) meta.schedule = clean;
      if (this.host.plugin.index.storyPath === path) this.host.plugin.index.storySchedule = clean;
      this.pushStoryUndo("改调度", path, before, await this.readStoryRaw(path));
      this.render();
    });
  }

  /** 故事级画面风格：只写这一场；auto = 删字段回全局/自动推断。 */
  private async patchStoryLook(value: StoryLook) {
    await this.queue(async () => {
      const path = this.storyPath();
      if (!path) return;
      const before = await this.readStoryRaw(path);
      try {
        if (!(await setStoryLook(this.host.app, path, value === "auto" ? null : value))) {
          throw new Error("演出笔记没有 frontmatter");
        }
      } catch (e) {
        new Notice(`方舆：画面风格写回失败（${String((e as Error).message || e)}）`);
        return;
      }
      const clean = value === "auto" ? null : value;
      if (this.data?.activePath === path) this.data.look = clean;
      const meta = this.host.plugin.index.sceneNotes.find((x) => x.path === path);
      if (meta) meta.look = clean;
      if (this.host.plugin.index.storyPath === path) this.host.plugin.index.storyLook = clean;
      this.pushStoryUndo("改画面风格", path, before, await this.readStoryRaw(path));
      this.host.refresh();
    });
  }

  /** 故事级声场：只写这一场；auto = 删字段回自动推断。 */
  private async patchStorySound(value: StorySound) {
    await this.queue(async () => {
      const path = this.storyPath();
      if (!path) return;
      const before = await this.readStoryRaw(path);
      try {
        if (!(await setStorySound(this.host.app, path, value === "auto" ? null : value))) {
          throw new Error("演出笔记没有 frontmatter");
        }
      } catch (e) {
        new Notice(`方舆：声场写回失败（${String((e as Error).message || e)}）`);
        return;
      }
      const clean = value === "auto" ? null : value;
      if (this.data?.activePath === path) this.data.sound = clean;
      const meta = this.host.plugin.index.sceneNotes.find((x) => x.path === path);
      if (meta) meta.sound = clean;
      if (this.host.plugin.index.storyPath === path) this.host.plugin.index.storySound = clean;
      this.pushStoryUndo("改声场", path, before, await this.readStoryRaw(path));
      this.host.refresh();
    });
  }

  private curveHTML(p: Place, prop: keyof Omit<AnimProps, "trail">, selKey: PlaceKeyframe | null, curYear: number): string {
    const win = this.sceneWin();
    const def = propDef(prop);
    const keys = keysFor(this.placeKeysForEdit(p), prop).filter((k) => k.t >= win.start - 1e-6 && k.t <= win.end + 1e-6);
    const W = 230, H = 58, PX = 9, PY = 7;
    const xOf = (y: number) => PX + ((y - win.start) / Math.max(1e-9, win.end - win.start)) * (W - PX * 2);
    const yOf = (v: number) => H - PY - clamp((v - def[2]) / Math.max(1e-9, def[3] - def[2]), 0, 1) * (H - PY * 2);
    let dPath = "";
    const flat = keys.length ? null : (this.host.samplePlace(p, curYear) as any)?.[prop] ?? def[2];
    const n = 44;
    for (let i = 0; i <= n; i++) {
      const yy = win.start + ((win.end - win.start) * i) / n;
      const v = keys.length ? sampleProp(this.placeKeysForEdit(p), prop, yy) : flat;
      const vv = v == null ? def[2] : v;
      dPath += (i ? "L" : "M") + xOf(yy).toFixed(2) + " " + yOf(vv).toFixed(2);
    }
    const area = `${dPath} L${xOf(win.end).toFixed(2)} ${H - PY} L${xOf(win.start).toFixed(2)} ${H - PY} Z`;
    const dots = keys.map((k) => {
      const on = selKey && Math.abs(selKey.t - k.t) < 1e-6;
      const cx = xOf(k.t).toFixed(2), cy = yOf((k.props as any)[prop]).toFixed(2);
      return `<circle class="gk ${on ? "on" : ""}" data-gk="${k.t}" cx="${cx}" cy="${cy}" r="3.1"></circle><circle class="gkh" data-gk="${k.t}" cx="${cx}" cy="${cy}" r="7"></circle>`;
    }).join("");
    // 其他属性的帧只画淡线，不抢当前属性的曲线；鼠标停上去能看出是哪几属性
    const ghosts = otherKeyYears(this.placeKeysForEdit(p), prop)
      .filter((o) => o.t >= win.start - 1e-6 && o.t <= win.end + 1e-6)
      .map((o) => {
        const names = o.props.map((x) => PROP_MAP.get(x as keyof Omit<AnimProps, "trail">)?.[1] ?? x).join(" / ");
        return `<line class="gother" x1="${xOf(o.t).toFixed(2)}" y1="${PY}" x2="${xOf(o.t).toFixed(2)}" y2="${H - PY}"><title>${esc(names)} · ${fmtYear(o.t)}</title></line>`;
      })
      .join("");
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
        ${ghosts}${playLine}${dots}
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

  /** 谱面 → 地图 → 谱面 是一圈共享选中：发起方自己那一次通知要吞掉，
   *  否则 pickPlace 刚写进去的 keyT（选中的关键帧）会被回推的那一下抹平。 */
  private echo = false;

  /** 地图上点中一个标点：演出台的选中跟着走。不回推地图，它本来就是发起方。 */
  pickPlaceFromMap(p: Place): void {
    if (this.echo) return;
    this.prop = this.sel?.kind === "place" && (this.sel as any).id === p.id ? this.prop : "opacity";
    this.sel = { kind: "place", id: p.id, prop: this.prop };
    this.scrollSel = true;
    this.renderIfOpen();
  }

  pickRouteFromMap(r: FangyuRoute): void {
    if (this.echo) return;
    this.sel = { kind: "route", path: r.path };
    this.scrollSel = true;
    this.renderIfOpen();
  }

  /** 台子收起时只记选中，不重建那块看不见的谱面 DOM */
  private renderIfOpen() {
    if (this.open) this.render();
  }

  private pickPlace(p: Place, prop?: keyof Omit<AnimProps, "trail">, keyT?: number) {
    this.prop = prop ?? (this.sel?.kind === "place" && (this.sel as any).id === p.id ? this.prop : "opacity");
    this.sel = { kind: "place", id: p.id, prop: this.prop, keyT };
    this.echo = true;
    try { this.host.selectPlace(p); } finally { this.echo = false; }
    this.scrollSel = true;
    this.render();
  }
  private pickRoute(r: FangyuRoute) {
    this.sel = { kind: "route", path: r.path };
    this.echo = true;
    try { this.host.selectRoute(r); } finally { this.echo = false; }
    this.scrollSel = true;
    this.render();
  }
  private pickText(t: TextMaterial, seek = false) {
    this.sel = { kind: "text", id: t.id };
    this.host.clearMapSelection();
    this.scrollSel = true;
    if (seek) { this.host.pause(); this.host.setYear(t.from); }
    this.render();
  }
  private pickCamera(id: string) {
    this.sel = { kind: "camera", id };
    this.host.clearMapSelection();
    this.scrollSel = true;
    this.render();
  }
  /** 调度这类「整场设置」：不指着某条素材，但同样要把属性面板占下来 */
  private pickSchedule() {
    this.sel = { kind: "schedule" };
    this.host.clearMapSelection();
    this.host.revealProps();
    this.render();
  }
  /** 画布上的文字编辑框盯住当前选中的文字素材；换选 / 取消就收起。
   *  播放指针是「当前画面」的唯一标准：指针不在这条素材的区间里，选中也不许把它召唤到画面上。
   *  去重键必须带上故事路径——素材 id 是 t1/t2 这种短号，两场演出必然撞车；
   *  只按 id 去重的话，切场时不会重推目标，旧框拿着上一场的 size 继续活着，
   *  下一次失焦就把改动写进了新故事的笔记里。 */
  private lastTextTarget: string | null | undefined;
  private syncTextTarget(): void {
    const id = this.sel?.kind === "text" ? this.sel.id : null;
    const y = this.host.getYear();
    const t = id ? (this.data?.texts ?? []).find((x) => x.id === id) : null;
    const shown = t && y != null && y >= t.from && y < t.to ? t.id : null;
    const key = shown ? `${this.data?.activePath ?? ""}|${shown}` : null;
    if (key === this.lastTextTarget) return;
    this.lastTextTarget = key;
    this.host.setTextTarget(shown);
  }

  /** 这份谱面当前的成员（`p:<id>` / `r:<path>` / `t:<id>` / `c:<id>`）。
   *  地图用它判「点亮期间该不该画这个素材」——不在谱面里就不画。 */
  scoreKeys(): string[] {
    return this.data?.trackKeys ?? [];
  }

  /** 顶部状态栏的「选中」章用它补位并染色：文字 / 镜头在图上没有对应元素，路线只在这里有行。
   *  颜色直接取谱面那条的 `--c`，所以章色 = 条色。标点由地图那侧报（它带层名和坐标）。 */
  selectionTint(): { text: string; color: string } | null {
    const sel = this.sel;
    if (!sel) return null;
    const key =
      sel.kind === "route" ? `r:${(sel as any).path}` :
      sel.kind === "text" ? `t:${(sel as any).id}` :
      sel.kind === "camera" ? `c:${(sel as any).id}` : "";
    const color = key ? this.rowOf(key)?.color ?? "" : "";
    if (sel.kind === "route") {
      const r = this.selectedRoute();
      return r ? { text: `路线 · ${r.name}`, color } : null;
    }
    if (sel.kind === "text") {
      const t = this.selectedText();
      return t ? { text: `文字 · ${t.text} · ${fmtYear(t.from)}–${fmtYear(t.to)}`, color } : null;
    }
    if (sel.kind === "camera") {
      const c = this.selectedCamera();
      return c ? { text: `镜头 · ${c.name || "镜头"} · ${fmtYear(c.from)}–${fmtYear(c.to)}`, color } : null;
    }
    return null;
  }

  /** 画布上点 / 双击文字素材：点＝选中出框，edit=true（双击）＝直接进打字态。
   *  指针不在它区间里时画布本来就没画它，也就点不到——播放指针是显示的第一标准。 */
  selectTextFromCanvas(id: string, edit = false): void {
    const t = (this.data?.texts ?? []).find((x) => x.id === id);
    if (!t) return;
    this.pickText(t);
    this.sync();
    this.host.syncStatus();
    if (edit) this.host.enterTextTarget();
  }

  /** 画布点了空白：退出选中，编辑框随之收起。
   *  只换属性面板内容，**不替用户翻页签**——在「图层」页点空白退选，页签该留在图层。 */
  clearSelectionFromCanvas(): void {
    if (!this.sel) return;
    this.sel = null;
    this.render();
    this.host.refreshProps();
    this.host.syncStatus();
  }

  /** 画布自己收了编辑框（Esc / 丢弃）：清掉去重标记，否则再点同一条不会出框。 */
  noteTextTargetGone(): void {
    this.lastTextTarget = undefined;
  }

  /** 画布编辑框的写回入口：和演出台自己的改动走同一条队列。 */
  applyCanvasTextEdit(id: string, patch: Partial<TextMaterial>): Promise<void> {
    return this.patchText(id, patch).catch((e: Error) => {
      new Notice(`方舆：文字改动没写进笔记（${String(e?.message || e)}），画面上先保留`);
      this.render();
    });
  }

  private selectTrack(key: string, ev?: MouseEvent) {
    const row = this.rowOf(key);
    if (!row) return;
    if (ev?.shiftKey) {
      const i = this.multiKeys.indexOf(key);
      if (i >= 0) this.multiKeys.splice(i, 1);
      else this.multiKeys.push(key);
    } else {
      this.multiKeys = [key];
    }
    if (row.text) {
      this.pickText(row.text);
    } else if (row.cam) {
      this.pickCamera(row.cam.id);
    } else if (row.place) {
      this.pickPlace(row.place);
      if (row.place.start != null && (this.host.getYear() == null || this.host.getYear()! < row.place.start || this.host.getYear()! > (row.place.end ?? row.place.start))) {
        this.host.setYear(row.place.start);
      }
    } else if (row.route) {
      this.pickRoute(row.route);
      if (row.route.start != null && this.host.getYear() == null) this.host.setYear(row.route.start);
    } else if (row.kind === "sound" && row.soundCue) {
      this.sel = { kind: "sound", id: row.soundCue.id };
    }
    this.sync();
    this.host.syncStatus();
    this.paintMulti();
  }

  private selectedKeys(): string[] {
    if (this.multiKeys.length) return this.multiKeys.slice();
    const row = this.selRow();
    return row ? [row.key] : [];
  }

  /** Delete：焦点在谱面就删条（含多选）；焦点在画布时地图自己的 Delete 仍删路线站点 */
  private async deleteSelected(): Promise<void> {
    const keys = this.selectedKeys();
    if (!keys.length) return;
    for (const key of keys) await this.removeTrack(key);
    this.multiKeys = [];
    new Notice(`已从本场移除 ${keys.length} 条素材`);
  }

  /** Ctrl+C：复制选中条，区间与片段关键帧一起带过去。
   *  只复制演出自有素材（文字 / 运镜）；标点 / 路线是素材引用，不在这条链上复制。 */
  private async duplicateSelected(): Promise<void> {
    const keys = this.selectedKeys();
    if (!keys.length) return;
    let done = 0;
    for (const key of keys) {
      if (!key.startsWith("t:")) continue;
      const live = this.host.getData();
      if (!live.activePath || (this.data && live.activePath !== this.data.activePath)) continue;
      this.adoptLive(live);
      const texts = this.pickTexts(live);
      const src = texts.find((x) => x.id === key.slice(2));
      if (!src) continue;
      const copy: TextMaterial = { ...src, id: newTextId(texts), text: `${src.text} 副本` };
      const nextLanes = this.settleLane("t:" + copy.id, copy.from, copy.to);
      if (!(await this.writeFields({ texts: [...texts, copy], lanes: nextLanes }, "复制文字"))) continue;
      const range = this.data?.clipRanges[key];
      if (range) await this.host.writeClipRange("t:" + copy.id, range);
      const frames = this.data?.clipKeyframes[key];
      if (frames?.length) await this.host.writeClipKeyframes("t:" + copy.id, frames);
      this.sel = { kind: "text", id: copy.id };
      this.multiKeys = ["t:" + copy.id];
      done++;
    }
    const skipped = keys.length - done;
    if (!done) this.multiKeys = [];
    this.host.refresh();
    this.render();
    new Notice(skipped
      ? `已复制 ${done} 条文字；${skipped} 条是素材引用（标点 / 路线），不能在本场复制`
      : `已复制 ${done} 条（含区间与关键帧）`);
  }

  /** 多选只是视觉状态：条加 outline，单条时清掉 */
  private paintMulti(): void {
    const set = new Set(this.multiKeys);
    for (const el of Array.from(this.root.querySelectorAll<HTMLElement>(".fy-show-score .bar[data-bar]"))) {
      el.toggleClass("is-multisel", set.has(el.dataset.bar ?? ""));
    }
    const who = this.root.querySelector(".fy-show-editright .who");
    if (who && this.multiKeys.length > 1) {
      who.textContent = `选中 · ${this.multiKeys.length} 项`;
      who.setAttribute("title", "谱面多选：Delete 删除，Ctrl+C 复制");
    }
  }

  private scrollSelectedRow() {
    if (!this.scrollSel) return;
    this.scrollSel = false;
    const row = this.selRow();
    if (!row) return;
    const rowsEl = this.root.querySelector(".fy-show-score .rows") as HTMLElement | null;
    if (!rowsEl) return;
    const bar = rowsEl.querySelector(`.bar[data-bar="${CSS.escape(row.key)}"]`) as HTMLElement | null;
    const trk = bar?.closest(".trk") as HTMLElement | null;
    if (!trk) return;
    const top = trk.offsetTop;
    if (top < rowsEl.scrollTop) rowsEl.scrollTop = top;
    else if (top + trk.offsetHeight > rowsEl.scrollTop + rowsEl.clientHeight) rowsEl.scrollTop = top + trk.offsetHeight - rowsEl.clientHeight;
    this.host.revealProps();
    this.host.refreshProps();
    this.host.syncStatus();
  }

  // ---------- 点击 ----------

  /** 演出册右键菜单。行尾的 ⋯ 默认 opacity:0，只在悬停时出现，很容易被当成没有删除功能；
   *  右键整行给同一组动作，且这里直接提供「试演」与「删除」。 */
  private onContextMenu(ev: MouseEvent) {
    const target = ev.target as HTMLElement;
    // 谱面：素材条 / 轨道空白处
    const inScore = target.closest(".fy-show-score") as HTMLElement | null;
    if (inScore) {
      ev.preventDefault();
      ev.stopPropagation();
      const bar = target.closest(".bar[data-bar]") as HTMLElement | null;
      const lane = target.closest(".lane[data-lane]") as HTMLElement | null;
      const barKey = bar?.dataset.bar ?? "";
      if (barKey && !this.multiKeys.includes(barKey)) this.selectKeysForBatch([barKey]);
      const keys = barKey ? this.multiKeys.slice() : [];
      const menu = new Menu();
      if (lane) {
        menu.addItem((i) => i.setTitle("全选本轨").setIcon("list").onClick(() => {
          const ks = Array.from(lane.querySelectorAll<HTMLElement>("[data-bar]")).map((el) => el.dataset.bar!).filter(Boolean);
          this.selectKeysForBatch(ks);
        }));
      }
      if (keys.length) {
        menu.addItem((i) => i.setTitle(`复制所选（${keys.length}）`).setIcon("copy").onClick(() => void this.duplicateSelected()));
        menu.addItem((i) => i.setTitle(`锁定所选（${keys.length}）`).setIcon("lock").onClick(() => {
          for (const k of keys) if (!this.isLocked(k)) this.toggleLock(k);
        }));
        menu.addItem((i) => i.setTitle(`解锁所选（${keys.length}）`).setIcon("unlock").onClick(() => {
          for (const k of keys) if (this.isLocked(k)) this.toggleLock(k);
        }));
        menu.addItem((i) => i.setTitle(`批量改区间…（${keys.length}）`).setIcon("calendar").onClick(() => this.openBatchRange(keys)));
        const allHidden = keys.every((k) => !!this.data?.clipHidden[k]);
        menu.addItem((i) => i.setTitle(allHidden ? `显示所选（${keys.length}）` : `隐藏所选（${keys.length}）`).setIcon(allHidden ? "eye" : "eye-off").onClick(() => void this.setSelectedHidden(keys, !allHidden)));
        menu.addItem((i) => i.setTitle(`在播放头左切（删左留右）`).setIcon("scissors").onClick(() => void this.cutSelectedAtPlayhead("left")));
        menu.addItem((i) => i.setTitle(`在播放头右切（删右留左）`).setIcon("scissors").onClick(() => void this.cutSelectedAtPlayhead("right")));
        menu.addItem((i) => i.setTitle(`从谱面移除所选（${keys.length}）`).setIcon("trash-2").onClick(() => void this.removeTracks(keys)));
      }
      menu.addItem((i) => i.setTitle("清空选择").setIcon("x").onClick(() => {
        this.multiKeys = [];
        this.sel = null;
        this.paintMulti();
        this.render();
      }));
      menu.showAtMouseEvent(ev);
      return;
    }
    // 演出册：行右键
    const row = target.closest(".fy-show-pl .list .row[data-show]") as HTMLElement | null;
    if (!row) return;
    ev.preventDefault();
    ev.stopPropagation();
    const path = row.dataset.show ?? "";
    if (!path) return;
    this.showSceneMenu(path, row.dataset.showName || "", ev);
  }

  /** 演出册统一菜单：⋯ 按钮与右键共用，避免两处内容不一致。 */
  private showSceneMenu(path: string, name: string, ev: MouseEvent) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle("打开演出笔记").setIcon("file-text").onClick(() => this.host.openNote(path)));
    menu.addItem((i) => i.setTitle("试演这一场").setIcon("play").onClick(() => void this.playScene(path, name)));
    menu.addItem((i) => i.setTitle("复制一场演出").setIcon("copy").onClick(() => void this.duplicateScene(path)));
    menu.addItem((i) => i.setTitle("类型…").setIcon("tag").onClick(() => void this.editShowType(path)));
    menu.addSeparator();
    menu.addItem((i) => i.setTitle("重命名演出").setIcon("pencil").onClick(() => void this.renameShow(path)));
    menu.addItem((i) => i.setTitle("删除演出（移入回收站）").setIcon("trash-2").onClick(() => void this.deleteShow(path)));
    menu.showAtMouseEvent(ev);
  }

  /** 批量选择：把谱面上的若干条设为多选，主项取第一条。 */
  private selectKeysForBatch(keys: string[]): void {
    const uniq = [...new Set(keys.filter(Boolean))];
    this.multiKeys = uniq;
    const row = uniq.length ? this.rowOf(uniq[0]) : null;
    if (row?.place) this.sel = { kind: "place", id: row.place.id, prop: "opacity" };
    else if (row?.route) this.sel = { kind: "route", path: row.route.path };
    else if (row?.text) this.sel = { kind: "text", id: row.text.id };
    else if (row?.cam) this.sel = { kind: "camera", id: row.cam.id };
    else if (row?.skeleton) this.sel = { kind: "skeleton", id: row.skeleton.id, key: row.key };
    else this.sel = null;
    this.paintMulti();
    this.render();
    this.host.syncStatus();
  }

  /** 播放头处切分：左切删左留右，右切删右留左；一次一条撤销。 */
  private async cutSelectedAtPlayhead(side: "left" | "right"): Promise<void> {
    const path = this.data?.activePath;
    const y = this.host.getYear();
    if (!path) return;
    if (y == null) { new Notice("先把播放头停在切点"); return; }
    const keys = (this.multiKeys.length ? this.multiKeys : (this.selRow()?.key ? [this.selRow()!.key] : []))
      .filter((k) => !this.isLocked(k));
    const rows = keys.map((k) => this.rowOf(k)).filter((r): r is TrackRow => !!r && r.start != null);
    const hits = rows.filter((r) => y > (r.start as number) + 1e-6 && y < (r.end ?? (r.start as number) + 0.5) - 1e-6);
    if (!hits.length) { new Notice("播放头不在所选素材的区间内"); return; }
    const ranges = this.host.plugin.showClipRangesOf(path);
    const before = new Map(hits.map((r) => [r.key, ranges.get(r.key) ?? null]));
    for (const r of hits) {
      const start = side === "left" ? y : (r.start as number);
      const end = side === "left" ? (r.end as number) : y;
      await this.host.writeClipRange(r.key, { start, end });
    }
    const after = this.host.plugin.showClipRangesOf(path);
    this.host.plugin.history.pushGeneric({
      kind: "generic",
      label: side === "left" ? `左切（${hits.length}）` : `右切（${hits.length}）`,
      at: Date.now(),
      undo: async () => {
        for (const [k, rr] of before) await this.host.writeClipRange(k, rr ? { start: rr.start, end: rr.end } : null);
      },
      redo: async () => {
        for (const r of hits) {
          const rr = after.get(r.key);
          await this.host.writeClipRange(r.key, rr ? { start: rr.start, end: rr.end } : null);
        }
      },
    });
    this.host.refresh();
    this.rerenderScore();
    new Notice(`${side === "left" ? "左切" : "右切"}完成：${hits.length} 条`);
  }

  private async removeTracks(keys: string[]): Promise<void> {
    for (const k of keys) await this.removeTrack(k);
  }

  /** 批量改区间：预填所选的最小起 / 最大止，应用后一条撤销。 */
  private openBatchRange(keys: string[]): void {
    const rows = keys.map((k) => this.rowOf(k)).filter((r): r is TrackRow => !!r);
    if (!rows.length) return;
    const starts = rows.map((r) => r.start).filter((n): n is number => n != null);
    const ends = rows.map((r) => r.end).filter((n): n is number => n != null);
    new RangePromptModal(this.host.app, {
      start: starts.length ? Math.min(...starts) : null,
      end: ends.length ? Math.max(...ends) : null,
      count: rows.length,
      onSubmit: (a, b) => void this.applyBatchRange(rows, a, b),
    }).open();
  }

  private async applyBatchRange(rows: TrackRow[], start: number, end: number): Promise<void> {
    const path = this.data?.activePath;
    if (!path) return;
    const before = new Map(rows.map((r) => [r.key, this.host.plugin.showClipRangesOf(path).get(r.key) ?? null]));
    for (const r of rows) await this.host.writeClipRange(r.key, { start, end });
    const after = this.host.plugin.showClipRangesOf(path);
    this.host.plugin.history.pushGeneric({
      kind: "generic",
      label: `批量改区间（${rows.length}）`,
      at: Date.now(),
      undo: async () => {
        for (const [k, rr] of before) await this.host.writeClipRange(k, rr ? { start: rr.start, end: rr.end } : null);
      },
      redo: async () => {
        for (const r of rows) {
          const rr = after.get(r.key);
          await this.host.writeClipRange(r.key, rr ? { start: rr.start, end: rr.end } : null);
        }
      },
    });
    this.host.refresh();
    this.rerenderScore();
    new Notice(`已把 ${rows.length} 条改到 ${formatYearShort(start)}–${formatYearShort(end)}`);
  }

  /** 批量隐藏 / 显示：一次操作一条撤销。 */
  private async setSelectedHidden(keys: string[], on: boolean): Promise<void> {
    if (!keys.length) return;
    const before = new Map(keys.map((k) => [k, !!this.data?.clipHidden[k]]));
    for (const k of keys) await this.host.writeClipHidden(k, on);
    this.host.plugin.history.pushGeneric({
      kind: "generic",
      label: on ? `隐藏所选（${keys.length}）` : `显示所选（${keys.length}）`,
      at: Date.now(),
      undo: async () => {
        for (const [k, b] of before) await this.host.writeClipHidden(k, b);
      },
      redo: async () => {
        for (const k of keys) await this.host.writeClipHidden(k, on);
      },
    });
    this.host.refresh();
    this.rerenderScore();
  }

  private onClick(ev: MouseEvent) {
    const t = ev.target as HTMLElement;
    if (t.closest("input,textarea,select")) return;
    if (this.clickGuard.consume(ev)) return;
    if (t.closest("[data-toggle-labels]")) {
      this.hideSpanLabels = !this.hideSpanLabels;
      this.root.toggleClass("hide-span-labels", this.hideSpanLabels);
      this.renderRail();
      return;
    }
    const snapBtn = t.closest("[data-snap]") as HTMLElement | null;
    if (snapBtn) {
      const k = snapBtn.dataset.snap as "playhead" | "edges" | "grid";
      this.snapOn[k] = !this.snapOn[k];
      this.renderRail();
      return;
    }
    const laneEl = t.closest(".fy-show-score .lane[data-lane]") as HTMLElement | null;
    if (laneEl && !t.closest("[data-bar]") && (ev.shiftKey || ev.detail >= 2)) {
      ev.preventDefault();
      ev.stopPropagation();
      this.selectKeysForBatch(Array.from(laneEl.querySelectorAll<HTMLElement>("[data-bar]")).map((el) => el.dataset.bar!).filter(Boolean));
      return;
    }
    const lineShow = t.closest("[data-line-show]") as HTMLElement | null;
    if (lineShow) {
      const on = lineShow.dataset.on === "true";
      void this.host.plugin.toggleShowMaterial(lineShow.dataset.lineShow!, !on).then((ok) => {
        if (!ok) return;
        this.repaintProps();
        this.rerenderScore();
      });
      return;
    }
    const lineDraw = t.closest("[data-line-draw]") as HTMLElement | null;
    if (lineDraw) {
      const studio = routeStudioOf(this.host.plugin.settings);
      studio.activeSkeleton = lineDraw.dataset.lineDraw!;
      this.host.plugin.settings.routeStudioTab = "draw";
      const appWithCommands = this.host.plugin.app as unknown as {
        commands?: { executeCommandById: (id: string) => unknown };
      };
      appWithCommands.commands?.executeCommandById("fangyu:open-route-studio");
      return;
    }
    const skfWrite = t.closest("[data-skf-write]") as HTMLElement | null;
    if (skfWrite) { this.skfWrite(skfWrite.dataset.skfWrite!); return; }
    const skfDel = t.closest("[data-skf-del]") as HTMLElement | null;
    if (skfDel) { this.skfDelete(skfDel.dataset.skfDel!); return; }
    const skfClear = t.closest("[data-skf-clear]") as HTMLElement | null;
    if (skfClear) { this.skfClear(skfClear.dataset.skfClear!); return; }
    const sndAdd = t.closest("[data-sound-add]") as HTMLElement | null;
    if (sndAdd) {
      const at = this.host.getYear() ?? this.sceneWin().start;
      new SoundPickerModal(this.host.plugin.app, {
        onPreview: (id) => void this.host.plugin.soundLibrary.play(id, 1),
        onPick: (id) => void this.commitSounds((list) =>
          [...list, { id: `snd_${Date.now().toString(36)}`, at, soundId: id, gain: 1 }]
            .sort((a, b) => a.at - b.at)
        ),
      }).open();
      return;
    }
    const sndPlay = t.closest("[data-sound-preview]") as HTMLElement | null;
    if (sndPlay) {
      void this.host.plugin.soundLibrary.play(sndPlay.dataset.soundPreview!, 1);
      return;
    }
    const sndDel = t.closest("[data-sound-del]") as HTMLElement | null;
    if (sndDel) {
      void this.commitSounds((list) => list.filter((c) => c.id !== sndDel.dataset.soundDel));
      return;
    }
    const clr = t.closest("[data-pl-filter-clear]") as HTMLElement | null;
    if (clr) {
      this.plFilter = "";
      const box = clr.closest(".fy-show-filter") as HTMLElement | null;
      const inp = box?.querySelector("[data-pl-filter]") as HTMLInputElement | null;
      if (inp) { inp.value = ""; inp.focus(); }
      box?.addClass("is-empty");
      this.applyPlFilter();
      return;
    }
    const d = this.data;
    if (!d) return;
    if (t.closest("[data-fill-all]")) { this.openFillPreview(); return; }
    const ghostBtn = t.closest("[data-clip-ghost]") as HTMLElement | null;
    if (ghostBtn) {
      void this.setClipGhost(ghostBtn.dataset.clipGhost!, ghostBtn.dataset.on !== "true");
      return;
    }
    const followBtn = t.closest("[data-clip-follow]") as HTMLElement | null;
    if (followBtn) { void this.setClipOverride(followBtn.dataset.clipFollow!, null); return; }
    const overrideBtn = t.closest("[data-clip-override]") as HTMLElement | null;
    if (overrideBtn) {
      const row = this.rows().find((r) => r.key === overrideBtn.dataset.clipOverride);
      if (row && row.start != null) {
        void this.setClipOverride(row.key, { start: row.start, end: row.end ?? row.start + 0.5 });
      }
      return;
    }
    // 文字 / 调度的按钮
    if (this.sel?.kind === "text") {
      const text = this.selectedText();
      if (text) {
        const layerBtn = t.closest("[data-text-layer]") as HTMLElement | null;
        if (layerBtn) {
          const name = layerBtn.dataset.textLayer!;
          const cur = new Set<string>(text.layers ?? []);
          if (cur.has(name)) cur.delete(name);
          else cur.add(name);
          void this.patchText(text.id, { layers: cur.size ? Array.from(cur) : undefined });
          return;
        }
        if (t.closest("[data-text-cam]")) {
          const v = this.host.getView();
          void this.patchText(text.id, { view: { lat: v.lat, lng: v.lng, zoom: v.zoom } });
          return;
        }
        if (t.closest("[data-text-camclear]")) { void this.patchText(text.id, { view: undefined }); return; }
        if (t.closest("[data-text-center]")) {
          if (text.space === "map") {
            const v = this.host.getView();
            void this.patchText(text.id, { x: v.lng, y: v.lat });
          } else void this.patchText(text.id, { x: 0.5, y: 0.86 });
          return;
        }
        if (t.closest("[data-text-toneclear]")) { void this.patchText(text.id, { tone: undefined }); return; }
        if (t.closest("[data-text-del]")) { void this.deleteText(text.id); return; }
      }
    }
    if (this.sel?.kind === "schedule") {
      const schedule = this.data?.schedule ?? {};
      const layerBtn = t.closest("[data-schedule-layer]") as HTMLElement | null;
      if (layerBtn) {
        const name = layerBtn.dataset.scheduleLayer!;
        const cur = new Set<string>(schedule.layers ?? []);
        if (cur.has(name)) cur.delete(name);
        else cur.add(name);
        void this.patchSchedule({ layers: cur.size ? Array.from(cur) : undefined });
        return;
      }
      if (t.closest("[data-schedule-cam]")) {
        const v = this.host.getView();
        void this.patchSchedule({ view: { lat: v.lat, lng: v.lng, zoom: v.zoom } });
        return;
      }
      if (t.closest("[data-schedule-camclear]")) { void this.patchSchedule({ view: undefined }); return; }
    }
    if (t.closest("[data-add-text]")) { void this.addText(); return; }
    if (t.closest("[data-add-cam]")) { void this.addCameraClip(); return; }
    if (t.closest("[data-cam-delete]")) { const c = this.selectedCamera(); if (c) void this.deleteCamera(c.id); return; }
    if (t.closest("[data-cam-preview]")) {
      const c = this.selectedCamera();
      if (c) void this.fillCamThumbs(c);
      return;
    }
    const camSet = t.closest("[data-cam-set]") as HTMLElement | null;
    if (camSet) {
      const c = this.selectedCamera();
      if (c) {
        const v = this.host.getView();
        void this.patchCamera(c.id, camSet.dataset.camSet === "end" ? { end: { lat: v.lat, lng: v.lng, zoom: v.zoom } } : { start: { lat: v.lat, lng: v.lng, zoom: v.zoom } });
      }
      return;
    }
    if (t.closest("[data-lane-up]")) { void this.moveSelectedLane(-1); return; }
    if (t.closest("[data-lane-down]")) { void this.moveSelectedLane(1); return; }
    if (t.closest("[data-present]")) { this.host.runCommand("show-mode"); return; }
    if (t.closest("[data-undo]")) { void this.host.undo(); return; }
    if (t.closest("[data-redo]")) { void this.host.redo(); return; }
    // 导出与更多（16 号批 5）：截图 / 图版不再各摊一块，统一从这个 ⋯ 进
    if (t.closest("[data-show-more]")) {
      ev.stopPropagation();
      const menu = new Menu();
      menu.addItem((i) =>
        i.setTitle("导出当前截图").setIcon("camera").onClick(() => this.host.runCommand("export-screenshot"))
      );
      menu.addItem((i) =>
        i.setTitle("导出图版（A4）").setIcon("file-image").onClick(() => this.host.runCommand("export-plate"))
      );
      menu.showAtMouseEvent(ev);
      return;
    }
    if (t.closest("[data-close]")) { this.host.close(); return; }
    if (t.closest("[data-open-scene]")) { if (d.activePath) this.host.openNote(d.activePath); return; }

    const more = t.closest("[data-show-menu]") as HTMLElement | null;
    if (more) {
      ev.stopPropagation();
      this.showSceneMenu(more.dataset.showMenu!, more.dataset.showName || "", ev);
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
      const p = showRow.dataset.show ?? "";
      // 已经点亮的那行再点一次 = 熄灭（回到未选演出）；▶ 按钮走 playScene，不受这条影响
      if (p && this.data && p === this.data.activePath) { void this.switchTo("", ""); return; }
      void this.switchTo(p, showRow.dataset.showName || "");
      return;
    }
    if (t.closest("[data-new-show]")) { this.openNewScene(); return; }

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
    const eye = t.closest("[data-eye]") as HTMLElement | null;
    if (eye) { void this.setClipHidden(eye.dataset.eye!, !this.data?.clipHidden[eye.dataset.eye!]); return; }
    const lock = t.closest("[data-lock]") as HTMLElement | null;
    if (lock) { this.toggleLock(lock.dataset.lock!); return; }

    const zbtn = t.closest("[data-zoomdir]") as HTMLElement | null;
    if (zbtn) {
      this.zoomBy(Number(zbtn.dataset.zoomdir) > 0 ? 1.35 : 1 / 1.35);
      return;
    }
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

    const rowEl = t.closest("[data-row]") as HTMLElement | null;
    if (rowEl) { this.selectTrack(rowEl.dataset.row!, ev); return; }
    const bar = t.closest("[data-bar]") as HTMLElement | null;
    if (bar) { this.selectTrack(bar.dataset.bar!, ev); return; }

    if (t.closest("[data-deselect]")) {
      this.sel = null;
      this.render();
      this.host.refreshProps();
      this.host.syncStatus();
      return;
    }
    const openMode = t.closest("[data-open-mode]") as HTMLElement | null;
    if (openMode) {
      const k = openMode.dataset.openMode;
      if (k === "schedule") { this.pickSchedule(); return; }
      else return;
    }
    const removeTrack = t.closest("[data-remove-track]") as HTMLElement | null;
    if (removeTrack) { void this.removeTrack(removeTrack.dataset.removeTrack!); return; }
    const prop = t.closest("[data-prop]") as HTMLElement | null;
    if (prop) {
      if (this.sel?.kind === "place") {
        const p = this.selectedPlace();
        if (p) {
          this.prop = prop.dataset.prop as any;
          (this.sel as any).prop = this.prop;
          const at = (this.sel as any).keyT;
          if (at != null && !keysFor(this.placeKeysForEdit(p), this.prop).some((k) => Math.abs(k.t - at) < 1e-6)) (this.sel as any).keyT = undefined;
          this.render();
        }
      }
      return;
    }
    const ease = t.closest("[data-ease]") as HTMLElement | null;
    if (ease) { void this.setEase(ease.dataset.ease!); return; }
    if (t.closest("[data-add-kf]")) { void this.addKey(); return; }
    if (t.closest("[data-del-kf]")) { void this.deleteKey(); return; }
    const kfStep = t.closest("[data-kf-step]") as HTMLElement | null;
    if (kfStep) { this.stepKey(Number(kfStep.dataset.kfStep) > 0 ? 1 : -1); return; }
    if (t.closest("[data-kf-copy]")) { this.copyKeys(); return; }
    if (t.closest("[data-kf-paste]")) { void this.pasteKeys(); return; }
    if (t.closest("[data-kf-clear]")) { void this.clearKeys(); return; }
    const kfShift = t.closest("[data-kf-shift]") as HTMLElement | null;
    if (kfShift) { void this.shiftKeys(Number(kfShift.dataset.kfShift) > 0 ? 1 : -1); return; }
    if (t.closest("[data-kf-spread]")) { void this.spreadKeys(); return; }
    const clipPropBtn = t.closest("[data-clip-prop]") as HTMLElement | null;
    if (clipPropBtn) {
      const k = this.clipKfTarget();
      if (k) { this.clipProp[k.kind] = clipPropBtn.dataset.clipProp ?? "opacity"; this.clipSelT = null; this.repaintProps(); }
      return;
    }
    if (t.closest("[data-clip-kf-add]")) { void this.clipAddKey(); return; }
    if (t.closest("[data-clip-kf-del]")) { void this.clipDelKey(); return; }
    const clipStep = t.closest("[data-clip-kf-step]") as HTMLElement | null;
    if (clipStep) { this.clipStepKey(Number(clipStep.dataset.clipStep) > 0 ? 1 : -1); return; }
    if (t.closest("[data-clip-kf-copy]")) { this.clipCopyKeys(); return; }
    if (t.closest("[data-clip-kf-paste]")) { void this.clipPasteKeys(); return; }
    if (t.closest("[data-clip-kf-clear]")) { void this.clipClearKeys(); return; }
    const clipShift = t.closest("[data-clip-kf-shift]") as HTMLElement | null;
    if (clipShift) { void this.clipShiftKeys(Number(clipShift.dataset.clipShift) > 0 ? 1 : -1); return; }
    if (t.closest("[data-clip-kf-spread]")) { void this.clipSpreadKeys(); return; }
    const clipJump = t.closest("[data-clip-kf-jump]") as HTMLElement | null;
    if (clipJump) {
      const v = Number(clipJump.dataset.clipKfJump);
      if (Number.isFinite(v)) {
        this.clipSelT = v;
        this.host.pause();
        this.host.setYear(v);
        this.sync();
        this.repaintProps();
      }
      return;
    }
    if (t.closest("[data-auto-cam]")) { ev.stopPropagation(); this.openAutoCamMenu(ev); return; }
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
    if (hide) { void this.setClipHidden(hide.dataset.hideRow!, !this.data?.clipHidden[hide.dataset.hideRow!]); return; }
  }

  private onDblClick(ev: MouseEvent) {
    const t = ev.target as HTMLElement;
    if (t.closest("[data-plsplit]")) { this.togglePlMini(); return; }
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
        this.sel = null;
        this.refresh();
        this.host.refreshProps();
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

  private async duplicateScene(fromPath?: string) {
    const from = fromPath ?? this.data?.activePath ?? "";
    // 撤销要回到「复制前正在看的那场」，不是被复制的那场（两者可以不同）
    const prev = this.data?.activePath ?? "";
    const prevName = this.data?.activeName ?? "";
    const res = await this.host.duplicateShow(from);
    if (!res) return;
    await this.host.plugin.rebuildIndex();
    this.host.refresh();
    await this.switchTo(res.path, res.name);
    // 撤销：删副本（数据 + 笔记），切回原场；重做：按原文重建再复制一次数据
    const raw = await this.readStoryRaw(res.path);
    const app = this.host.app;
    this.host.pushOp(
      `复制演出「${res.name}」`,
      async () => {
        await this.host.plugin.dropShowData(res.path);
        const f = app.vault.getAbstractFileByPath(res.path);
        if (f instanceof TFile) await app.vault.trash(f, true);
        await this.host.plugin.rebuildIndex();
        this.host.refresh();
        if (prev) await this.host.switchShow(prev, prevName);
      },
      async () => {
        if (raw && !app.vault.getAbstractFileByPath(res.path)) await app.vault.create(res.path, raw);
        await this.host.plugin.duplicateShowData(from, res.path, res.name);
        await this.host.plugin.rebuildIndex();
        this.host.refresh();
        await this.host.switchShow(res.path, res.name);
      }
    );
    new Notice("已复制一场演出：" + res.name);
  }

  /** 故事改名：只改演出笔记的 `名称:`，路径不动。 */
  private renameShow(path: string): void {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const current = this.data?.scenes.find((s) => s.path === path)?.name || f.basename;
    new TextPromptModal(this.host.app, {
      title: "重命名演出",
      label: "名称",
      value: current,
      onSubmit: (name) => {
        if (!name || name === current) return;
        void this.applyShowRename(path, name);
      },
    }).open();
  }

  private async applyShowRename(path: string, name: string) {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const before = await this.readStoryRaw(path);
    try {
      await this.host.app.fileManager.processFrontMatter(f, (data) => { data["名称"] = name; });
    } catch (e) {
      new Notice(`方舆：演出改名失败（${String((e as Error).message || e)}）`);
      return;
    }
    await this.host.plugin.rebuildIndex();
    this.pushStoryUndo("重命名演出", path, before, await this.readStoryRaw(path));
    this.host.refresh();
    this.render();
    new Notice(`演出已改名：${name}`);
  }

  /** 删除故事：移入系统回收站；删的是演出笔记本身，不是素材。
   *  入撤销栈：撤销 = 用原文重建笔记，重做 = 再删一次。 */
  private deleteShow(path: string): void {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const name = this.data?.scenes.find((s) => s.path === path)?.name || f.basename;
    new ConfirmModal(this.host.app, {
      title: "删除演出",
      body: `删除演出「${name}」？会移入系统回收站，可用 Ctrl+Z 撤销。`,
      confirmText: "删除",
      danger: true,
      onConfirm: () => void this.doDeleteShow(path, name),
    }).open();
  }

  private async doDeleteShow(path: string, name: string) {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.host.app.vault.read(f);
    const wasActive = this.data?.activePath === path;
    await this.trashShowFile(path);
    if (wasActive) {
      const next = this.host.plugin.index.sceneNotes[0];
      if (next) await this.host.switchShow(next.path, next.name);
      else await this.host.switchShow("", "");
    }
    this.host.refresh();
    this.host.pushOp(
      `删除演出「${name}」`,
      async () => {
        await this.restoreShowFile(path, raw);
        if (wasActive) await this.host.switchShow(path, name);
      },
      async () => { await this.trashShowFile(path); }
    );
    new Notice(`已删除演出「${name}」（回收站可恢复，Ctrl+Z 撤销）`);
  }

  /** 真删文件：回收站 + 重建索引。不在这里切场，切场由调用方决定。 */
  private async trashShowFile(path: string) {
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    await this.host.app.vault.trash(f, true);
    await this.host.plugin.rebuildIndex();
    this.host.refresh();
  }

  /** 撤销删除：按原文重建笔记（目录可能已空，先补建），再重建索引。 */
  private async restoreShowFile(path: string, raw: string) {
    if (this.host.app.vault.getAbstractFileByPath(path)) return;
    await ensureFolder(this.host.app, path.split("/").slice(0, -1).join("/"));
    await this.host.app.vault.create(path, raw);
    await this.host.plugin.rebuildIndex();
    this.host.refresh();
  }

  private editShowType(path: string): void {
    const cur = this.host.plugin.showTypeOf(path);
    new TextPromptModal(this.host.app, {
      title: "演出类型",
      label: "类型",
      value: cur,
      placeholder: "战役 / 事件 / 水战 / 都邑…",
      onSubmit: (v) => void this.applyShowType(path, v),
    }).open();
  }

  private async applyShowType(path: string, type: string): Promise<void> {
    const ok = await this.host.plugin.writeStoryType(path, type.trim());
    if (ok) {
      new Notice(type.trim() ? `类型改为「${type.trim()}」` : "已清空类型");
      this.host.refresh();
    } else {
      new Notice("类型写入失败（演出文件可能不可写）");
    }
  }

  private openNewScene() {
    const w = this.sceneWin();
    const n = (this.data?.scenes.length ?? 0) + 1;
    const CN = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    const defaultName = `演出${CN[n - 1] ?? n}`;
    const idx = this.host.plugin.index;
    const scenes = this.data?.scenes ?? [];
    const folders = [...new Set([
      ...idx.places.map((p) => p.path.split("/").slice(0, -1).join("/")),
      ...idx.routes.map((r) => r.path.split("/").slice(0, -1).join("/")),
    ].filter(Boolean))].sort();
    const modal = new NewShowWizard(this.host.app, {
      defaultName,
      defaultFolder: this.data?.activeFolder || "",
      defaultStart: w.start,
      defaultEnd: w.end,
      places: idx.places,
      routes: idx.routes,
      folders,
      existingNames: scenes.map((s) => s.name),
      shows: scenes.map((s) => ({ path: s.path, name: s.name })),
      onSubmit: async (v) => {
        const res = await this.host.createShow({ name: v.name, folder: v.folder, start: v.start, end: v.end });
        if (!res) return false;
        if (v.copyFrom) {
          // 复制现有演出：先搬 方舆/演出/ 那一半（轨道/区间/关键帧/章节），再补笔记里的文字/运镜/时基/画面/声场
          await this.host.plugin.duplicateShowData(v.copyFrom, res.path, v.name);
          const src = this.host.app.vault.getAbstractFileByPath(v.copyFrom);
          if (src instanceof TFile) {
            const raw = await this.host.app.vault.read(src);
            const fmText = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1] ?? "";
            let fm: Record<string, unknown> = {};
            try { fm = (parseYaml(fmText) ?? {}) as Record<string, unknown>; } catch { fm = {}; }
            const texts = Array.isArray(fm["文字"]) ? (fm["文字"] as never[]) : [];
            const cameras = Array.isArray(fm["运镜"]) ? (fm["运镜"] as never[]) : [];
            if (texts.length || cameras.length) {
              await setSceneStoryFields(this.host.app, res.path, { texts: texts as never, cameras: cameras as never });
            }
            const tb = Number(fm["时基"]);
            if (Number.isFinite(tb) && tb > 0) await setStoryTimebase(this.host.app, res.path, tb);
            if (typeof fm["画面"] === "string") await setStoryLook(this.host.app, res.path, fm["画面"] as never);
            if (typeof fm["声场"] === "string") await setStorySound(this.host.app, res.path, fm["声场"] as never);
          }
        } else if (v.template !== "blank") {
          const tpl = buildShowTemplate({
            id: v.template,
            start: v.start,
            end: v.end,
            places: v.places,
            routes: v.routes,
          });
          await this.applyTemplate(res.path, tpl);
        }
        if (v.type) await this.host.plugin.writeStoryType(res.path, v.type);
        await this.switchTo(res.path, res.name);
        // 新建链路上索引/时间域还在重建；切场等待可能先于时间域完成。
        // 明确把播放头放到故事起点，别让新故事停在「全部年代」。
        this.host.setYear(v.start);
        return true;
      },
    });
    modal.open();
  }

  /** 把模板的第一版写进刚建好的故事。索引/元数据缓存可能还没认出新笔记，先等一小会儿；
   *  写失败不回滚文件——故事已经建好了，留空总比丢掉用户刚输入的名字强。 */
  private async applyTemplate(path: string, tpl: TemplateOutput): Promise<void> {
    const app = this.host.app;
    const f = app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    if (tpl.lanes.length && this.lanesLocked(path)) return;
    const beforeRaw = await this.readStoryRaw(path);
    const beforeLanes = this.host.plugin.showLanesOf(path) ?? [];
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && !app.metadataCache.getFileCache(f)?.frontmatter) {
      await new Promise((r) => setTimeout(r, 80));
    }
    try {
      // 轨道只写 `方舆/演出/`；文字/运镜始终写笔记。
      if (tpl.lanes.length) {
        if ((await this.host.plugin.writeStoryLanes(path, tpl.lanes)) !== "v1") throw new Error("轨道写入失败");
      }
      if (tpl.texts.length || tpl.cameras.length) {
        const r = await setSceneStoryFields(app, path, { texts: tpl.texts, cameras: tpl.cameras });
        if (!r.ok) throw new Error("素材写入失败");
      }
      await setStoryTimebase(app, path, tpl.timebase);
      if (tpl.look !== "auto") await setStoryLook(app, path, tpl.look);
      if (tpl.sound !== "auto") await setStorySound(app, path, tpl.sound);
      if (tpl.schedule) await setStorySchedule(app, path, tpl.schedule);
      this.pushStoryUndo("套模板", path, beforeRaw, await this.readStoryRaw(path), tpl.lanes.length ? { before: beforeLanes, after: tpl.lanes } : undefined);
    } catch (e) {
      new Notice(`模板没有完全写进笔记：${String((e as Error).message || e)}`);
    }
  }

  // ---------- 写回 ----------

  /** 谱面条上的菱形：优先本场片段帧，没有才用素材笔记的。
   *  不走 clipKfTarget()——那会调 rows()，在这里会绕回来。 */
  private clipKeysForRow(p: Place): PlaceKeyframe[] {
    const key = "p:" + p.id;
    const frames = this.data?.clipKeyframes[key];
    if (!frames?.length) return p.keys ?? [];
    const cr = this.data?.clipRanges[key];
    const s = cr?.start ?? p.start ?? 0;
    const e = cr?.end ?? p.end ?? s + 1;
    return toClipKeys(frames, s, e).map((k) => ({
      t: k.t,
      ease: k.ease,
      props: { ...k.props } as PlaceKeyframe["props"],
    }));
  }

  /** 检视器里读到的标点帧：优先本场片段，片段无帧时只读回退到标点笔记。
   *  回退只为让老画面不突变；一旦用户编辑，commitKeys 就写到片段上。 */
  private placeKeysForEdit(p: Place): PlaceKeyframe[] {
    const t = this.clipKfTarget();
    if (!t) return p.keys ?? [];
    const clip = this.clipKfKeys(t.key, t.start, t.end);
    if (!clip.length) return p.keys ?? [];
    return clip.map((k) => ({ t: k.t, ease: k.ease, props: { ...k.props } as PlaceKeyframe["props"] }));
  }

  private async commitKeys(p: Place, keys: PlaceKeyframe[]) {
    if (this.isLocked("p:" + p.id)) { new Notice("轨道已锁定：先解锁再改关键帧"); this.host.refresh(); return; }
    const sorted = keys.slice().sort((a, b) => a.t - b.t);
    const prev = p.keys;
    p.keys = sorted;
    this.render();
    // 唯一写入口：片段级。素材级 `关键帧:` 不再被修改，只在片段无帧时提供只读回退。
    const t = this.clipKfTarget();
    const ok = t
      ? await this.host.writeClipKeyframes(
          t.key,
          fromClipKeys(sorted.map((k) => ({ t: k.t, ease: k.ease, props: { ...(k.props ?? {}) } as Record<string, number> })), t.start, t.end)
        )
      : await this.host.writeKeys(p, sorted);
    if (!ok) {
      p.keys = prev;
      new Notice("关键帧写回失败：演出数据可能未开启");
    }
    this.host.refresh();
  }

  private async applyIntervalNow(row: TrackRow, start: number, end: number, drop?: DropHint) {
    if (this.isLocked(row.key)) { new Notice("轨道已锁定：先解锁再改区间"); this.host.refresh(); return; }
    // 多段生命只做读取链路：拖动改区间会把这串段压成单段，必须拒绝并说清去哪改。
    if (row.place && isMultiLife(row.place)) {
      new Notice("这个点有多段生命，请到笔记里改");
      this.render();
      this.host.refresh();
      return;
    }
    const s = this.quantEdge(Math.min(start, end), row.key);
    const e = this.quantEdge(Math.max(start, end), row.key);
    if (e - s < 1 / 12) { this.render(); return; }
    // 片段已显式覆盖：拖动只改这一场的片段区间，素材笔记不动
    if (row.overridden) { await this.commitOverriddenInterval(row, s, e, drop); return; }
    if (row.text) {
      const text = row.text;
      await this.patchTextNow(text.id, { from: s, to: e }, drop);
      return;
    }
    if (row.cam) {
      await this.patchCameraNow(row.cam.id, { from: s, to: e }, drop);
      return;
    }
    // stage 会替换 this.data.lanes，所以这里必须先留一份和现场脱钩的旧快照
    const prevLanes = copyLanes(this.laneMatrix());
    const nextLanes = this.settleLane(row.key, s, e, drop);
    const laneChanged = !lanesEqual(nextLanes, prevLanes);
    if (laneChanged) this.stageLanes(nextLanes);   // 时间和轨道同一帧生效，再慢慢落盘
    const history = this.host.plugin.history;
    const opBefore = history.peekUndo();
    if (row.place) {
      const p = row.place;
      const ps = p.start, pe = p.end;
      p.start = s; p.end = e;
      this.invalidateRows();
      this.render();
      const ok = await this.host.writePlaceInterval(p, s, e);
      if (!ok) {
        p.start = ps; p.end = pe;
        if (laneChanged) this.stageLanes(prevLanes);
        this.invalidateRows();
        new Notice("存在区间写回失败：笔记里没有 frontmatter");
        this.host.refresh();
        return;
      }
    } else if (row.route) {
      const r = row.route;
      const rs = r.start, re = r.end;
      r.start = s; r.end = e;
      this.invalidateRows();
      this.render();
      const ok = await this.host.writeRouteInterval(r, s, e);
      if (!ok) {
        r.start = rs; r.end = re;
        if (laneChanged) this.stageLanes(prevLanes);
        this.invalidateRows();
        new Notice("路线区间写回失败");
        this.host.refresh();
        return;
      }
    }
    if (laneChanged) {
      const storyPath = this.storyPath();
      const clean = compactLanes(nextLanes.map((lane) => lane.filter(Boolean)));
      const wrote = await this.writeLanes(nextLanes, false, "改轨道", { before: prevLanes, record: false });
      const opAfter = history.peekUndo();
      if (wrote && opAfter && opAfter !== opBefore) {
        // 同一次拖动改了「区间 + 轨道结构」：附到区间那条撤销上，一次操作仍只占一条
        history.attachLast(
          () => this.host.plugin.restoreShowLanes(storyPath, copyLanes(prevLanes)),
          () => this.host.plugin.restoreShowLanes(storyPath, copyLanes(clean))
        );
      } else if (wrote) {
        this.host.plugin.pushShowUndo("改轨道", storyPath, prevLanes, clean);
      }
    }
    this.host.refresh();
  }

  private async setEase(k: string) {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    if (p && this.isLocked("p:" + p.id)) { new Notice("轨道已锁定：先解锁再改缓动"); return; }
    const t = (this.sel as any).keyT;
    if (!p || t == null) return;
    const key = this.placeKeysForEdit(p).find((x) => Math.abs(x.t - t) < 1e-6);
    if (!key) return;
    key.ease = k;
    await this.commitKeys(p, this.placeKeysForEdit(p).slice());
  }

  /** 已覆盖的片段：改的是 `ClipV1.range`，不碰素材笔记；轨道结构变了也算同一条撤销。 */
  private async commitOverriddenInterval(row: TrackRow, s: number, e: number, drop?: DropHint) {
    const storyPath = this.storyPath();
    const prevLanes = copyLanes(this.laneMatrix());
    const nextLanes = this.settleLane(row.key, s, e, drop);
    const laneChanged = !lanesEqual(nextLanes, prevLanes);
    if (laneChanged) this.stageLanes(nextLanes);
    const before = row.clipRange ?? { start: row.start, end: row.end };
    const ok = await this.host.writeClipRange(row.key, { start: s, end: e });
    if (!ok) {
      if (laneChanged) this.stageLanes(prevLanes);
      // 松手时乐观写进内存的覆盖区间也要退回去，别让失败值留在下一次重算里
      if (this.data) {
        this.data.clipRanges = {
          ...this.data.clipRanges,
          [row.key]: { start: before.start, end: before.end },
        };
      }
      new Notice("片段区间写回失败（这一场还没有演出文件）");
      this.host.refresh();
      return;
    }
    if (laneChanged) await this.writeLanes(nextLanes, false, "改轨道", { before: prevLanes });
    const restore = async (range: { start: number | null; end: number | null } | null, lanes: string[][]) => {
      await this.host.writeClipRange(row.key, range);
      if (laneChanged) await this.host.plugin.restoreShowLanes(storyPath, copyLanes(lanes));
      this.host.refresh();
    };
    this.host.pushOp(
      "改片段区间",
      () => restore(before ? { start: before.start, end: before.end } : null, prevLanes),
      () => restore({ start: s, end: e }, copyLanes(nextLanes))
    );
    this.host.refresh();
  }

  /** 时间差分开关：写演出文件，进撤销栈。 */
  private async setClipGhost(key: string, on: boolean) {
    const d = this.data;
    if (!d) return;
    const ok = await this.host.writeClipGhost(key, on);
    if (!ok) {
      new Notice("差分开关写回失败（这一场还没有演出文件）");
      return;
    }
    if (d.ghostKeys.has(key) !== on) {
      const next = new Set(d.ghostKeys);
      if (on) next.add(key); else next.delete(key);
      d.ghostKeys = next;
    }
    this.host.pushOp(
      on ? "开时间差分" : "关时间差分",
      async () => { await this.host.writeClipGhost(key, !on); this.host.refresh(); this.host.refreshProps(); },
      async () => { await this.host.writeClipGhost(key, on); this.host.refresh(); this.host.refreshProps(); }
    );
    this.host.refresh();
    this.host.refreshProps();
  }

  /** 素材眼睛：只写本场片段的隐藏，进撤销栈；图层面板的 hidden / rowHidden 不参与。 */
  private async setClipHidden(key: string, on: boolean) {
    const d = this.data;
    if (!d) return;
    const ok = await this.host.writeClipHidden(key, on);
    if (!ok) {
      new Notice("显隐写回失败（这一场还没有演出文件）");
      return;
    }
    if (!!d.clipHidden[key] !== on) {
      const next = { ...d.clipHidden };
      if (on) next[key] = true;
      else delete next[key];
      d.clipHidden = next;
    }
    this.host.pushOp(
      on ? "隐藏本场素材" : "显示本场素材",
      async () => { await this.host.writeClipHidden(key, !on); this.host.refresh(); this.host.refreshProps(); },
      async () => { await this.host.writeClipHidden(key, on); this.host.refresh(); this.host.refreshProps(); }
    );
    this.host.refresh();
    this.host.refreshProps();
  }

  /** 片段覆盖 / 恢复跟随笔记：写演出文件，进撤销栈。 */
  private async setClipOverride(key: string, range: { start: number | null; end: number | null } | null) {
    const d = this.data;
    if (!d) return;
    const before = d.clipRanges[key] ?? null;
    const after = range ? clipRangeOf(range.start, range.end) : null;
    const ok = await this.host.writeClipRange(key, after ? { start: after.start, end: after.end } : null);
    if (!ok) {
      new Notice("片段区间写回失败（这一场还没有演出文件）");
      return;
    }
    const restore = async (r: RangeV1 | null) => {
      await this.host.writeClipRange(key, r ? { start: r.start, end: r.end } : null);
      this.host.refresh();
      this.host.refreshProps();
    };
    this.host.pushOp(after ? "片段区间覆盖" : "恢复跟随笔记", () => restore(before), () => restore(after));
    this.host.refresh();
    // 属性页的「本场」行也写着覆盖状态，跟着一起换，别等重新选中
    this.host.refreshProps();
  }

  /** 一键补齐：预览候选 → 按 first-fit 铺进空谱面，整批只占一条撤销。 */
  private openFillPreview() {
    const d = this.data;
    if (!d) return;
    const pool = this.candidatesForFill(d);
    if (!pool.length) {
      new Notice("本场范围内没有可补齐的素材。");
      return;
    }
    new FillPreviewModal(this.host.app, {
      fallback: this.fillFallback(d),
      candidates: pool,
      baseLanes: d.lanes,
      rangeOf: (key) => this.candidateSpan(key, d),
      onSubmit: (keys, pick) => { void this.applyFill(keys, pick); },
    }).open();
  }

  /** 候选：本场目录里、本场区间内、且还没上轨的标点 / 路线。 */
  private candidatesForFill(d: ShowData): FillCandidateView[] {
    const keys = new Set(flattenLanes(d.lanes));
    const own = (path: string) => !d.activeFolder || path.startsWith(d.activeFolder + "/");
    const out: FillCandidateView[] = [];
    const win = d.sceneRange;
    const inWin = (from: number | null, to: number | null) =>
      !win || from == null || (from <= win.end + 1e-6 && (to ?? from) >= win.start - 1e-6);
    for (const p of d.places) {
      const key = "p:" + p.id;
      if (keys.has(key) || !own(p.path)) continue;
      const eff = effectiveRange(p, d.clipRanges[key]);
      if (!inWin(eff.start, eff.end)) continue;
      out.push({ key, kind: "place", name: p.label || p.title, start: eff.start, end: eff.end, layer: p.layer });
    }
    for (const r of d.routes) {
      const key = "r:" + r.path;
      if (keys.has(key) || !own(r.path)) continue;
      const eff = effectiveRange(r, d.clipRanges[key]);
      if (!inWin(eff.start, eff.end)) continue;
      out.push({ key, kind: "route", name: r.name, start: eff.start, end: eff.end, layer: r.layer });
    }
    out.sort((a, b) => (a.start ?? 1e9) - (b.start ?? 1e9) || a.name.localeCompare(b.name));
    return out;
  }

  private fillFallback(d: ShowData): { start: number; end: number } {
    if (d.sceneRange) return d.sceneRange;
    return { start: d.allRange.min, end: d.allRange.max };
  }

  private candidateSpan(key: string, d: ShowData): { start: number | null; end: number | null } | null {
    if (key.startsWith("p:")) {
      const p = d.places.find((x) => "p:" + x.id === key);
      if (p) return effectiveRange(p, d.clipRanges[key]);
    }
    if (key.startsWith("r:")) {
      const r = d.routes.find((x) => "r:" + x.path === key);
      if (r) return effectiveRange(r, d.clipRanges[key]);
    }
    return null;
  }

  private async applyFill(keys: string[], pick?: { lane: number }) {
    const d = this.data;
    if (!d || !keys.length) return;
    const spanOf = (key: string) => this.candidateSpan(key, d);
    const spans = keys.map((key) => {
      const span = spanOf(key);
      return { key, start: span?.start ?? null, end: span?.end ?? null };
    });
    const plan = fillLanes(d.lanes, spans, this.fillFallback(d), spanOf, pick);
    if (!plan.placed.length) {
      new Notice("这些素材都已经在本场谱面上。");
      return;
    }
    const before = copyLanes(this.laneMatrix());
    const after = compactLanes(plan.lanes.map((lane) => lane.filter(Boolean)));
    this.stageLanes(after);
    const wrote = await this.writeLanes(after, false, "一键补齐", { before, record: false });
    if (!wrote) {
      this.stageLanes(before);
      new Notice("一键补齐没有写进演出文件。");
      this.host.refresh();
      return;
    }
    this.host.plugin.pushShowUndo(`一键补齐 · ${plan.placed.length} 条`, this.storyPath(), before, after);
    new Notice(`已补齐 ${plan.placed.length} 条${plan.skipped.length ? `，跳过 ${plan.skipped.length} 条已在谱面` : ""}（可整体撤回）`);
    this.host.refresh();
  }

  private keyValue(p: Place, prop: keyof Omit<AnimProps, "trail">, year: number): number {
    const keys = this.placeKeysForEdit(p);
    if (keysFor(keys, prop).length) return Number(sampleProp(keys, prop, year) ?? 0);
    const pose = this.host.samplePlace(p, year);
    const v = pose ? (pose as any)[prop] : null;
    return typeof v === "number" ? v : prop === "opacity" ? 1 : prop === "scale" ? 1 : prop === "saturate" ? 1 : 0;
  }

  private async addKey() {
    if (this.sel?.kind !== "place") return;
    const p = this.selectedPlace();
    if (p && this.isLocked("p:" + p.id)) { new Notice("轨道已锁定：先解锁再加关键帧"); return; }
    const y = this.host.getYear();
    if (!p || y == null) { new Notice("先把播放头放到这一场里"); return; }
    const win = this.sceneWin();
    if (y < win.start - 1e-6 || y > win.end + 1e-6) { new Notice("播放头不在本场范围内"); return; }
    const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
    const t = monthSnap(y);
    const existing = this.placeKeysForEdit(p).find((k) => Math.abs(k.t - t) < 1e-6);
    let keys = this.placeKeysForEdit(p).slice();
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
    if (p && this.isLocked("p:" + p.id)) { new Notice("轨道已锁定：先解锁再删关键帧"); return; }
    const t = (this.sel as any).keyT;
    if (!p || t == null) return;
    const keys = this.placeKeysForEdit(p).filter((k) => Math.abs(k.t - t) > 1e-6);
    (this.sel as any).keyT = undefined;
    await this.commitKeys(p, keys);
  }

  /** 当前选中标点；顺便把 prop 从 sel 同步回实例，避免按钮读到旧属性 */
  /** 当前选中素材对应的片段（v1 关键帧按 key 存在演出文件里） */
  private clipKfTarget(): { key: string; kind: "place" | "route" | "text"; start: number; end: number } | null {
    const s = this.sel;
    let key = "";
    let kind: "place" | "route" | "text" | null = null;
    if (s?.kind === "place") { key = "p:" + s.id; kind = "place"; }
    else if (s?.kind === "route") { key = "r:" + s.path; kind = "route"; }
    else if (s?.kind === "text") { key = "t:" + s.id; kind = "text"; }
    if (!kind) return null;
    const row = this.rows().find((r) => r.key === key) ?? null;
    const w = this.sceneWin();
    return { key, kind, start: row?.start ?? w.start, end: row?.end ?? w.end };
  }

  private clipKfKeys(key: string, start: number, end: number): ClipKey[] {
    return toClipKeys(this.data?.clipKeyframes[key], start, end);
  }

  private clipKfSectionHTML(): string {
    const t = this.clipKfTarget();
    if (!t) return "";
    const frames = this.clipKfKeys(t.key, t.start, t.end);
    const prop = this.clipProp[t.kind];
    const def = CLIP_PROPS[t.kind].find((p) => p[0] === prop) ?? CLIP_PROPS[t.kind][0];
    const y = this.host.getYear();
    const val = (y == null ? null : sampleClipKeys(frames, y, prop)) ?? def[2];
    const tabs = CLIP_PROPS[t.kind]
      .map(([p, label]) => `<button class="prop ${p === prop ? "on" : ""}" data-clip-prop="${p}">${label}</button>`)
      .join("");
    const own = frames.filter((f) => f.props[prop] != null);
    const list = own.length
      ? own.map((f) => `<button class="chip ${this.clipSelT != null && Math.abs(this.clipSelT - f.t) < 1e-6 ? "on" : ""}" data-clip-kf-jump="${f.t}">${fmtYear(f.t)} · ${f.props[prop]}</button>`).join("")
      : "本场还没有片段关键帧；加帧后只作用于这一场。";
    return `<div class="ins-sec"><div class="k">本场关键帧 <span class="r">CLIP · ${frames.length} 帧</span></div>
      <div class="props">${tabs}</div>
      <div class="vrow"><span>播放头</span><b data-clip-val>${val.toFixed(2)}</b><span class="u">${def[5]}</span></div>
      <div class="slider"><input type="range" data-clip-slider min="${def[2]}" max="${def[3]}" step="${def[4]}" value="${clamp(val, def[2], def[3])}"><span data-clip-slval>${val.toFixed(2)}</span></div>
      <div class="btns"><button class="b pri" data-clip-kf-add>＋ 加帧</button><button class="b" data-clip-kf-del ${this.clipSelT == null ? "disabled" : ""}>删帧</button><button class="b" data-clip-kf-step="-1">‹帧</button><button class="b" data-clip-kf-step="1">帧›</button></div>
      <div class="btns"><button class="b" data-clip-kf-copy ${own.length ? "" : "disabled"} title="复制本属性的全部帧">复制帧</button><button class="b" data-clip-kf-paste ${this.clipKeyClip ? "" : "disabled"} title="按年份合并到本属性">粘贴帧</button><button class="b" data-clip-kf-clear ${own.length ? "" : "disabled"} title="清空本属性所有帧">全清</button></div>
      <div class="btns kfbatch"><button class="b" data-clip-kf-shift="-1" ${own.length ? "" : "disabled"} title="整组前移">‹移</button><span class="kfshift">移<input data-clip-kf-delta type="number" step="0.1" min="0.1" value="1" title="每次平移的年数">年</span><button class="b" data-clip-kf-shift="1" ${own.length ? "" : "disabled"} title="整组后移">移›</button><button class="b" data-clip-kf-spread ${own.length >= 3 ? "" : "disabled"} title="在首尾之间等距重排">等距</button></div>
      <div class="btns clipframes">${list}</div>
    </div>`;
  }

  private async writeClipFrames(t: { key: string; start: number; end: number }, frames: ClipKey[]): Promise<boolean> {
    const ok = await this.host.writeClipKeyframes(t.key, fromClipKeys(frames, t.start, t.end));
    if (!ok) { new Notice("片段关键帧写回失败：演出数据可能未开启"); return false; }
    this.host.refresh();
    this.host.refreshProps();
    return true;
  }

  private clipSliderValue(): number {
    const input = this.root.querySelector("[data-clip-slider]") as HTMLInputElement | null;
    return input ? Number(input.value) : 0;
  }

  private async clipAddKey(): Promise<void> {
    const t = this.clipKfTarget();
    const y = this.host.getYear();
    if (!t || y == null) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再加帧"); return; }
    const at = monthSnap(y);
    const frames = this.clipKfKeys(t.key, t.start, t.end);
    const prop = this.clipProp[t.kind];
    const exist = frames.find((f) => Math.abs(f.t - at) < 1e-6);
    if (exist) { exist.props[prop] = this.clipSliderValue(); }
    else frames.push({ t: at, ease: "inOut", props: { [prop]: this.clipSliderValue() } });
    this.clipSelT = at;
    await this.writeClipFrames(t, frames);
  }

  private async clipDelKey(): Promise<void> {
    const t = this.clipKfTarget();
    if (!t || this.clipSelT == null) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再删帧"); return; }
    const frames = this.clipKfKeys(t.key, t.start, t.end)
      .filter((f) => Math.abs(f.t - this.clipSelT!) > 1e-6);
    this.clipSelT = null;
    await this.writeClipFrames(t, frames);
  }

  private clipStepKey(dir: -1 | 1): void {
    const t = this.clipKfTarget();
    const y = this.host.getYear();
    if (!t || y == null) return;
    const prop = this.clipProp[t.kind];
    const years = this.clipKfKeys(t.key, t.start, t.end)
      .filter((f) => f.props[prop] != null)
      .map((f) => f.t)
      .sort((a, b) => a - b);
    const hit = dir > 0 ? years.find((v) => v > y + 1e-6) : years.filter((v) => v < y - 1e-6).pop();
    if (hit == null) return;
    this.clipSelT = hit;
    this.host.pause();
    this.host.setYear(hit);
    this.sync();
    this.repaintProps();
  }

  /** 片段帧的整组编辑：与素材级 keyframes.ts 同语义，只是数据换成 ClipKey[]。 */
  private clipCopyKeys(): void {
    const t = this.clipKfTarget();
    if (!t) return;
    const prop = this.clipProp[t.kind];
    const keys = this.clipKfKeys(t.key, t.start, t.end)
      .filter((f) => f.props[prop] != null)
      .map((f) => ({ t: f.t, ease: f.ease, props: { [prop]: f.props[prop] } }));
    if (!keys.length) return;
    this.clipKeyClip = { prop, keys };
    new Notice(`已复制 ${keys.length} 帧（${prop}）`);
    this.repaintProps();
  }

  private async clipPasteKeys(): Promise<void> {
    const t = this.clipKfTarget();
    const clip = this.clipKeyClip;
    if (!t || !clip) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再贴帧"); return; }
    const prop = this.clipProp[t.kind];
    const frames = this.clipKfKeys(t.key, t.start, t.end);
    for (const k of clip.keys) {
      const at = clamp(k.t, t.start, t.end);
      const hit = frames.find((f) => Math.abs(f.t - at) < 1e-6);
      if (hit) hit.props[prop] = k.props[clip.prop] ?? 0;
      else frames.push({ t: at, ease: k.ease, props: { [prop]: k.props[clip.prop] ?? 0 } });
    }
    this.clipSelT = null;
    await this.writeClipFrames(t, frames);
  }

  private async clipClearKeys(): Promise<void> {
    const t = this.clipKfTarget();
    if (!t) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再清帧"); return; }
    const prop = this.clipProp[t.kind];
    const frames = this.clipKfKeys(t.key, t.start, t.end).filter((f) => f.props[prop] == null);
    this.clipSelT = null;
    await this.writeClipFrames(t, frames);
  }

  private async clipShiftKeys(dir: -1 | 1): Promise<void> {
    const t = this.clipKfTarget();
    if (!t) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再平移"); return; }
    const input = this.inspScope().querySelector("[data-clip-kf-delta]") as HTMLInputElement | null;
    const d = Math.max(0.01, Number(input?.value ?? 1));
    const prop = this.clipProp[t.kind];
    const frames = this.clipKfKeys(t.key, t.start, t.end);
    let n = 0;
    for (const f of frames) {
      if (f.props[prop] == null) continue;
      f.t = clamp(f.t + dir * d, t.start, t.end);
      n++;
    }
    if (n) await this.writeClipFrames(t, frames);
  }

  private async clipSpreadKeys(): Promise<void> {
    const t = this.clipKfTarget();
    if (!t) return;
    if (this.isLocked(t.key)) { new Notice("轨道已锁定：先解锁再等距"); return; }
    const prop = this.clipProp[t.kind];
    const frames = this.clipKfKeys(t.key, t.start, t.end);
    const own = frames.filter((f) => f.props[prop] != null).sort((a, b) => a.t - b.t);
    if (own.length < 3) return;
    const a = own[0].t;
    const b = own[own.length - 1].t;
    own.forEach((f, i) => { f.t = a + ((b - a) * i) / (own.length - 1); });
    await this.writeClipFrames(t, frames);
  }

  private kfTarget(): { p: Place; prop: keyof Omit<AnimProps, "trail"> } | null {
    if (this.sel?.kind !== "place") return null;
    const p = this.selectedPlace();
    if (!p) return null;
    const prop = (this.sel as any).prop ?? this.prop;
    this.prop = prop;
    return { p, prop };
  }

  private canStepKey(dir: -1 | 1): boolean {
    const t = this.kfTarget();
    const y = this.host.getYear();
    if (!t || y == null) return false;
    return stepKeyYear(this.placeKeysForEdit(t.p), t.prop, y, dir) != null;
  }

  private stepKey(dir: -1 | 1): void {
    const t = this.kfTarget();
    const y = this.host.getYear();
    if (!t || y == null) return;
    const at = stepKeyYear(this.placeKeysForEdit(t.p), t.prop, y, dir);
    if (at == null) return;
    this.host.pause();
    this.host.setYear(at);
    (this.sel as any).keyT = at;
    this.sync();
    this.repaintProps();
  }

  private copyKeys(): void {
    const t = this.kfTarget();
    if (!t) return;
    const keys = extractPropKeys(this.placeKeysForEdit(t.p), t.prop);
    if (!keys.length) { new Notice("这个属性还没有帧"); return; }
    this.keyClip = { prop: t.prop, keys };
    this.repaintProps();
    new Notice(`已复制 ${keys.length} 帧 · ${propDef(t.prop)[1]}（贴到别的标点即可）`);
  }

  private async pasteKeys(): Promise<void> {
    const clip = this.keyClip;
    const t = this.kfTarget();
    if (!clip || !t) return;
    if (this.isLocked("p:" + t.p.id)) { new Notice("轨道已锁定：先解锁再贴帧"); return; }
    this.prop = clip.prop;
    (this.sel as any).prop = clip.prop;
    (this.sel as any).keyT = undefined;
    await this.commitKeys(t.p, mergePropKeys(this.placeKeysForEdit(t.p), clip.keys, clip.prop));
    new Notice(`已贴 ${clip.keys.length} 帧 · ${propDef(clip.prop)[1]}`);
  }

  private async clearKeys(): Promise<void> {
    const t = this.kfTarget();
    if (!t) return;
    if (this.isLocked("p:" + t.p.id)) { new Notice("轨道已锁定：先解锁再清帧"); return; }
    (this.sel as any).keyT = undefined;
    await this.commitKeys(t.p, clearPropKeys(this.placeKeysForEdit(t.p), t.prop));
    new Notice(`已清空 ${propDef(t.prop)[1]} 的全部帧`);
  }

  private async shiftKeys(dir: -1 | 1): Promise<void> {
    const t = this.kfTarget();
    if (!t) return;
    if (this.isLocked("p:" + t.p.id)) { new Notice("轨道已锁定：先解锁再移帧"); return; }
    const input = this.root.querySelector("[data-kf-delta]") as HTMLInputElement | null;
    const raw = input ? Number(input.value) : 1;
    const delta = Number.isFinite(raw) && raw > 0 ? raw * dir : dir;
    await this.commitKeys(t.p, shiftPropKeys(this.placeKeysForEdit(t.p), t.prop, delta));
    new Notice(`${propDef(t.prop)[1]} 整体${dir > 0 ? "后" : "前"}移 ${Math.abs(delta)} 年`);
  }

  private async spreadKeys(): Promise<void> {
    const t = this.kfTarget();
    if (!t) return;
    if (this.isLocked("p:" + t.p.id)) { new Notice("轨道已锁定：先解锁再重排"); return; }
    await this.commitKeys(t.p, spreadPropKeys(this.placeKeysForEdit(t.p), t.prop));
    new Notice(`${propDef(t.prop)[1]} 已在首尾间等距重排`);
  }

  private async setIntervalFromFields(place: Place | null, route: FangyuRoute | null, anchor?: HTMLElement) {
    // 剪辑条和属性面板里都可能有起止输入：只读触发这一组，别串到另一组
    const strip = anchor?.closest(".tstrip") ?? this.root.querySelector(".tstrip");
    const fields = strip ? Array.from(strip.querySelectorAll<HTMLInputElement>("input")) : [];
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
    // 任何一次新的按下都作废上一轮的尾巴（真实 click 只会在本次按下之前派发）
    this.clickGuard.cancel();
    const t = ev.target as HTMLElement;
    if (t.closest("input,textarea,select,.fy-show-resize")) return;
    if (t.closest("[data-eye]")) { ev.stopPropagation(); return; }
    const plRow = t.closest(".fy-show-pl .list .row[data-show]") as HTMLElement | null;
    if (plRow && !t.closest(".row-play,.row-more")) {
      this.startPlaylistPress(ev, plRow);
      return;
    }
    const split = t.closest("[data-plsplit]") as HTMLElement | null;
    if (split) { this.startPlResize(ev); return; }
    const zt = t.closest("[data-zoomtrack]") as HTMLElement | null;
    if (zt) { this.startZoomDrag(ev, zt); return; }
    const pan = t.closest("[data-panbar]") as HTMLElement | null;
    if (pan) { this.startPan(ev, pan); return; }
    const ruler = t.closest("[data-ruler]") as HTMLElement | null;
    const chip = t.closest("[data-chip]") as HTMLElement | null;
    if (ruler || chip) {
      const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
      if (rl) this.startScrub(ev, rl);
      return;
    }
    // Shift：在条上只做加选（不进入拖拽）；在空白处拉框多选
    if (ev.shiftKey && t.closest("[data-bar]")) { ev.preventDefault(); return; }
    if (ev.shiftKey && t.closest(".fy-show-score .rows")) { this.startMarquee(ev); return; }
    const curve = t.closest(".curve") as HTMLElement | null;
    if (curve) { this.startCurve(ev, curve); return; }
    const kf = t.closest("[data-kf-year]") as HTMLElement | null;
    if (kf) { this.startKfDrag(ev, kf); return; }
    const hd = t.closest("[data-hd]") as HTMLElement | null;
    if (hd) {
      const bar = hd.closest("[data-bar]") as HTMLElement | null;
      if (bar) {
        const row = this.rowOf(bar.dataset.bar || "");
        if (row?.kind === "sound") { this.selectTrack(row.key); return; }
        this.startBarDrag(ev, bar, hd.dataset.hd === "l" ? "start" : "end");
      }
      return;
    }
    const bar = t.closest("[data-bar]") as HTMLElement | null;
    if (bar) {
      const row = this.rowOf(bar.dataset.bar || "");
      if (row?.kind === "sound") { this.startSoundDrag(ev, row); return; }
      this.startBarDrag(ev, bar, "move");
      return;
    }
  }

  /** Shift + 谱面空白处拖拽：框选条（中心落在框内即选中）。 */
  private startMarquee(ev: PointerEvent): void {
    ev.preventDefault();
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    if (!score) return;
    const box = score.getBoundingClientRect();
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    const m = document.createElement("div");
    m.className = "fy-marquee";
    score.appendChild(m);
    const place = (x: number, y: number) => {
      m.style.left = Math.min(x, x0) - box.left + "px";
      m.style.top = Math.min(y, y0) - box.top + "px";
      m.style.width = Math.abs(x - x0) + "px";
      m.style.height = Math.abs(y - y0) + "px";
    };
    place(x0, y0);
    const move = (e: PointerEvent) => place(e.clientX, e.clientY);
    const up = (e: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      m.remove();
      const l = Math.min(x0, e.clientX), r = Math.max(x0, e.clientX);
      const t = Math.min(y0, e.clientY), b = Math.max(y0, e.clientY);
      if (r - l < 4 || b - t < 4) return;
      const keys: string[] = [];
      for (const el of Array.from(this.root.querySelectorAll<HTMLElement>(".fy-show-score .bar[data-bar]"))) {
        const br = el.getBoundingClientRect();
        const cx = br.left + br.width / 2, cy = br.top + br.height / 2;
        if (cx >= l && cx <= r && cy >= t && cy <= b) keys.push(el.dataset.bar ?? "");
      }
      if (!keys.length) return;
      this.selectTrack(keys[keys.length - 1]);
      this.multiKeys = keys;
      this.paintMulti();
      new Notice(`已框选 ${keys.length} 条素材`);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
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

  // ---------- 演出册：长按拖动排序 ----------

  /** 按下先等 340ms；期间移动超过 8px 就当成普通点击/滚动，不进入拖拽。 */
  private startPlaylistPress(ev: PointerEvent, row: HTMLElement) {
    if (this.plDragRow || this.plPressTimer) return;
    if (!this.data || this.data.scenes.length < 2) return;
    const sx = ev.clientX;
    const sy = ev.clientY;
    const cleanup = () => {
      if (this.plPressTimer) {
        window.clearTimeout(this.plPressTimer);
        this.plPressTimer = 0;
      }
      window.removeEventListener("pointermove", earlyMove);
      window.removeEventListener("pointerup", earlyUp);
      window.removeEventListener("pointercancel", earlyCancel);
      if (this.plPressRow === row) this.plPressRow = null;
      if (this.plPressCleanup === cleanup) this.plPressCleanup = null;
    };
    const earlyMove = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - sx, e.clientY - sy) > 8) this.endPlaylistPress(true);
    };
    const earlyUp = () => this.endPlaylistPress(true);
    const earlyCancel = () => this.endPlaylistPress(true);
    this.plPressRow = row;
    this.plPressCleanup = cleanup;
    window.addEventListener("pointermove", earlyMove, { passive: true });
    window.addEventListener("pointerup", earlyUp, { once: true });
    window.addEventListener("pointercancel", earlyCancel, { once: true });
    this.plPressTimer = window.setTimeout(() => {
      if (this.plPressRow !== row) return;
      cleanup();
      if (!row.isConnected) return;
      this.beginPlaylistDrag(row, sx, sy);
    }, 340);
  }

  private endPlaylistPress(flush: boolean) {
    const had = !!this.plPressRow;
    this.plPressCleanup?.();
    if (flush && had) window.setTimeout(() => this.flushDeferredRender(), 0);
  }

  private flushDeferredRender() {
    if (!this.renderDeferred || this.dragging || this.plDragRow) return;
    this.renderDeferred = false;
    this.render();
  }

  private beginPlaylistDrag(row: HTMLElement, x: number, y: number) {
    if (this.plDragRow || !this.data) return;
    const list = row.closest(".fy-show-pl .list") as HTMLElement | null;
    if (!list) return;
    const rows = Array.from(list.querySelectorAll<HTMLElement>(".row[data-show]"));
    if (rows.length < 2) return;
    const rect = row.getBoundingClientRect();
    const ghost = row.cloneNode(true) as HTMLElement;
    ghost.classList.remove("is-on", "is-drop-before", "is-drop-after", "is-drag-src");
    ghost.classList.add("fy-show-pl-ghost");
    ghost.querySelectorAll(".row-play,.row-more,.pl-grip").forEach((n) => n.remove());
    ghost.style.width = rect.width + "px";
    ghost.style.height = rect.height + "px";
    ghost.style.left = rect.left + "px";
    ghost.style.top = rect.top + "px";
    list.appendChild(ghost);
    row.classList.add("is-drag-src");
    list.classList.add("is-sorting");
    // 长按本身就是一次明确的排序交互：松手那下 click 不算「点这一行切演出」。
    // 起点用按下时的坐标：长按期间位移超过 8px 早就被 earlyMove 取消了，这里没动过
    this.clickGuard.begin({ clientX: x, clientY: y });
    this.clickGuard.arm();
    this.plDragRow = row;
    this.plDragList = list;
    this.plGhost = ghost;
    this.plDropRow = null;
    this.plDropAfter = false;
    this.plDragStart = { x, y };

    const move = (e: PointerEvent) => {
      e.preventDefault();
      ghost.style.transform = `translate3d(${e.clientX - x}px, ${e.clientY - y}px, 0)`;
      const target = this.playlistDropTarget(e.clientY, list, row);
      this.plDropRow = target?.row ?? null;
      this.plDropAfter = target?.after ?? false;
      this.paintPlaylistDrop();
      const lr = list.getBoundingClientRect();
      if (e.clientY < lr.top + 24) list.scrollTop -= 9;
      else if (e.clientY > lr.bottom - 24) list.scrollTop += 9;
    };
    const up = () => this.finishPlaylistDrag();
    const cancel = () => this.cancelPlaylistDrag();
    this.plDragMove = move;
    this.plDragUp = up;
    this.plDragCancel = cancel;
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", cancel, { once: true });
  }

  private playlistDropTarget(y: number, list: HTMLElement, source: HTMLElement): { row: HTMLElement; after: boolean } | null {
    const rows = Array.from(list.querySelectorAll<HTMLElement>(".row[data-show]")).filter(
      (el) => el !== source && !el.classList.contains("fy-show-pl-ghost")
    );
    let best: { row: HTMLElement; after: boolean } | null = null;
    for (const el of rows) {
      const r = el.getBoundingClientRect();
      if (y < r.top + r.height / 2) {
        best = { row: el, after: false };
        break;
      }
      best = { row: el, after: true };
    }
    return best;
  }

  private paintPlaylistDrop() {
    const list = this.plDragList;
    if (!list) return;
    for (const el of Array.from(list.querySelectorAll<HTMLElement>(".row[data-show]"))) {
      el.classList.remove("is-drop-before", "is-drop-after");
    }
    this.plDropRow?.classList.add(this.plDropAfter ? "is-drop-after" : "is-drop-before");
  }

  private finishPlaylistDrag() {
    const row = this.plDragRow;
    const target = this.plDropRow;
    const after = this.plDropAfter;
    if (!row || !this.data) {
      this.cleanupPlaylistDrag();
      return;
    }
    const src = row.dataset.show ?? "";
    const targetPath = target?.dataset.show ?? "";
    const current = this.data.scenes.map((s) => s.path);
    const next = current.filter((p) => p !== src);
    const ti = targetPath ? next.indexOf(targetPath) : -1;
    // 只长按没移动（没有落点）= 取消排序；不能把行追加到末尾。
    if (!targetPath || ti < 0) {
      this.cleanupPlaylistDrag();
      window.setTimeout(() => this.flushDeferredRender(), 0);
      return;
    }
    next.splice(ti + (after ? 1 : 0), 0, src);
    const changed = next.join("\n") !== current.join("\n");
    this.cleanupPlaylistDrag();
    if (changed) {
      this.host.saveShowOrder(next);
      this.renderDeferred = false;
      this.refresh();
    } else {
      window.setTimeout(() => this.flushDeferredRender(), 0);
    }
  }

  private cancelPlaylistDrag() {
    this.cleanupPlaylistDrag();
    window.setTimeout(() => this.flushDeferredRender(), 0);
  }

  private cleanupPlaylistDrag() {
    if (this.plDragMove) window.removeEventListener("pointermove", this.plDragMove);
    if (this.plDragUp) window.removeEventListener("pointerup", this.plDragUp);
    if (this.plDragCancel) window.removeEventListener("pointercancel", this.plDragCancel);
    this.plDragMove = null;
    this.plDragUp = null;
    this.plDragCancel = null;
    this.plGhost?.remove();
    this.plGhost = null;
    this.plDragRow?.classList.remove("is-drag-src");
    this.plDragList?.classList.remove("is-sorting");
    if (this.plDragList) {
      for (const el of Array.from(this.plDragList.querySelectorAll<HTMLElement>(".row[data-show]"))) {
        el.classList.remove("is-drop-before", "is-drop-after");
      }
    }
    this.plDragRow = null;
    this.plDragList = null;
    this.plDropRow = null;
    this.plDropAfter = false;
  }

  /** 缩放滑块：拖 thumb → 改 viewSpan（对数刻度），中心保持 */
  private startZoomDrag(ev: PointerEvent, track: HTMLElement) {
    const rect = track.getBoundingClientRect();
    const apply = (clientX: number) => {
      const u = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
      this.setViewSpan(this.spanAtPct(u * 100));
    };
    apply(ev.clientX);
    this.windowDrag(ev, (e) => apply(e.clientX), () => this.sync());
  }

  /** 横向滑块：拖 thumb / 点轨道 → 平移 viewStart；滚动条本身随 score 重渲染 */
  private startPan(ev: PointerEvent, track: HTMLElement) {
    const d = this.data;
    if (!d) return;
    const rect = track.getBoundingClientRect();
    const ext = this.contentExtent();
    const extSpan = Math.max(1e-6, ext.max - ext.min);
    const thumb = track.querySelector("[data-panthumb]") as HTMLElement | null;
    const tr = thumb?.getBoundingClientRect();
    const onThumb = !!(ev.target as HTMLElement).closest("[data-panthumb]");
    const grab = onThumb && tr ? ev.clientX - tr.left : (tr?.width ?? 30) / 2;
    const apply = (clientX: number) => {
      const u = clamp((clientX - grab - rect.left) / Math.max(1, rect.width), 0, 1);
      this.viewStart = ext.min + u * extSpan;
      this.clampViewToContent();
      this.scheduleScoreRender();
    };
    apply(ev.clientX);
    this.windowDrag(ev, (e) => apply(e.clientX), () => this.sync());
  }

  private scheduleScoreRender() {
    if (this.panRaf) return;
    this.panRaf = requestAnimationFrame(() => {
      this.panRaf = 0;
      this.rerenderScore();
    });
  }

  private rerenderScore() {
    if (!this.data) return;
    const old = this.root.querySelector(".fy-show-score");
    if (!old) return;
    const rows = old.querySelector(".rows") as HTMLElement | null;
    const scroll = rows?.scrollTop || 0;
    const wrap = document.createElement("div");
    wrap.innerHTML = this.scoreHTML(this.data);
    const next = wrap.firstElementChild;
    if (!next) return;
    old.replaceWith(next);
    const rows2 = next.querySelector(".rows") as HTMLElement | null;
    if (rows2) rows2.scrollTop = scroll;
    this.bindIcons();
    this.sync();
    this.dragRestore?.();   // 缩放/平移滑块会在拖拽中途重建谱面
  }

  /** 只按当前视窗重摆已有节点（标尺重建，条/关键帧改 left/width）。
   *  拖拽滚屏时用它，别整块重建谱面——重建会把正在拖的条换成新节点，
   *  条会闪回原位、落点虚影也会跟着掉一帧，手感就是从这里来的。 */
  private refreshPositions(): void {
    const w = this.viewWin();
    const span = Math.max(1e-6, w.end - w.start);
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (rl) {
      const chip = rl.querySelector("[data-chip]");
      rl.innerHTML = this.rangeTicks(w) + (chip ? chip.outerHTML : "");
    }
    this.root.querySelectorAll<HTMLElement>(".fy-show-score .bar[data-bar]:not(.dragging)").forEach((el) => {
      const s = parseFloat(el.dataset.start || "");
      if (!isFinite(s)) return;
      const e = parseFloat(el.dataset.end || "");
      const l = Math.max(0, ((s - w.start) / span) * 100);
      const r = Math.min(100, ((isFinite(e) ? e : s + 0.5) - w.start) / span * 100);
      el.style.left = l + "%";
      el.style.width = Math.max(0.3, r - l) + "%";
    });
    this.root.querySelectorAll<HTMLElement>(".fy-show-score .kf[data-kf-year]").forEach((el) => {
      const t = parseFloat(el.dataset.kfYear || "");
      if (isFinite(t)) el.style.left = ((t - w.start) / span) * 100 + "%";
    });
    this.sync();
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

  /** 音效条拖动：只改年份（at），不碰片段区间；松手写回并可撤销。 */
  private startSoundDrag(ev: PointerEvent, row: TrackRow): void {
    const cue = row.soundCue;
    if (!cue) return;
    ev.stopPropagation();
    this.clickGuard.begin(ev);
    const barEl = this.root.querySelector(`.fy-show-score .bar[data-bar="${CSS.escape(row.key)}"]`) as HTMLElement | null;
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (!barEl || !rl) return;
    const rect = rl.getBoundingClientRect();
    const win = this.viewWin();
    const ppy = rect.width / Math.max(1e-6, win.end - win.start);
    const x0 = ev.clientX;
    let at = cue.at;
    let moved = false;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - x0;
      if (!moved && Math.abs(dx) < 2) return;
      moved = true;
      at = this.snapYear(cue.at + dx / ppy, row.key);
      barEl.style.left = `${((at - win.start) / Math.max(1e-6, win.end - win.start)) * 100}%`;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (!moved) { this.selectTrack(row.key); return; }
      void this.commitSoundAt(cue.id, at);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  }

  private async commitSoundAt(id: string, at: number): Promise<void> {
    const path = this.data?.activePath;
    if (!path) return;
    const before = this.host.plugin.showSoundsOf(path);
    const after = before.map((c) => c.id === id ? { ...c, at } : c).sort((a, b) => a.at - b.at);
    const ok = await this.host.plugin.writeStorySounds(path, after);
    if (!ok) { new Notice("音效写入失败，已回退"); this.rerenderScore(); return; }
    this.host.plugin.history.pushGeneric({
      kind: "generic",
      label: "移动音效",
      at: Date.now(),
      undo: async () => { await this.host.plugin.writeStorySounds(path, before); },
      redo: async () => { await this.host.plugin.writeStorySounds(path, after); },
    });
    this.host.refresh();
    this.rerenderScore();
  }

  private startBarDrag(ev: PointerEvent, bar: HTMLElement, mode: "move" | "start" | "end") {
    const row0 = this.rowOf(bar.dataset.bar || "");
    if (row0 && this.isLocked(row0.key)) { new Notice("轨道已锁定：先解锁再拖"); return; }
    const row = this.rowOf(bar.dataset.bar || "");
    if (!row || row.start == null) return;
    ev.stopPropagation();
    this.clickGuard.begin(ev);
    const lane = bar.parentElement!;
    const rect = lane.getBoundingClientRect();
    // 每帧量一次轨道边界（一帧一次计算，成本可忽略）：拖出边界不再插占位轨，
    // 轨道不会因为预览而自己挤位，量到的就是用户看到的
    const bandsOf = (): LaneBand[] => {
      const out: LaneBand[] = Array.from(this.root.querySelectorAll<HTMLElement>(".fy-show-score .trk[data-lane-idx]")).map((el) => {
        const r = el.getBoundingClientRect();
        return { dom: Number(el.dataset.laneIdx), top: r.top, bottom: r.bottom };
      });
      const rows = this.root.querySelector(".fy-show-score .rows") as HTMLElement | null;
      if (!rows || !out.length) return out;
      // 面板拉得高 = 能看见更多层：下面没排满的空位也当成「假装的轨」，哪怕只露出一条边
      const rowH = Math.max(8, out[0].bottom - out[0].top);
      const visible = rows.getBoundingClientRect().bottom;
      for (let top = out[out.length - 1].bottom; top < visible - 2; top += rowH) {
        out.push({ dom: out.length, top, bottom: top + rowH, virtual: true });
      }
      return out;
    };
    const w0 = this.viewWin();
    const ppy = rect.width / Math.max(1e-6, w0.end - w0.start);
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const scoreBox = score?.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const laneLeft0 = rect.left - (scoreBox?.left ?? 0);   // 轨道区相对谱面盒子的左边
    const top0 = barBox.top - (scoreBox?.top ?? 0);        // 起手时条的上沿
    const dur0 = (row.end ?? row.start + 0.5) - row.start;
    const MIN_DUR = 1 / 12;
    let s0 = row.start, e0 = row.end ?? row.start + 0.5;
    let barEl = bar;
    let moved = false;
    let curS = s0, curE = e0;
    let invalidDrop = false;
    let lastX = ev.clientX;
    let lastY = ev.clientY;
    let hint: DropHint | null = null;
    let land: { index: number; create: "top" | "bottom" | null; virtual: boolean } | null = null;
    let raf = 0;
    let layer: HTMLElement | null = null;

    /** 把条拎进浮层：上下自由跟手（跟剪映一样），不再吸附到某一行的格子里。 */
    const scoreEl = () => this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const ensureFloat = () => {
      const sc = scoreEl();
      if (mode !== "move" || layer || !sc) return;
      layer = document.createElement("div");
      layer.className = "drag-layer";
      sc.appendChild(layer);
      layer.appendChild(barEl);
      barEl.classList.add("dragging");
    };
    const putBack = () => {
      if (!layer) return;
      const home = this.laneElAtRaw(this.laneIndexOf(row.key));
      if (home) home.appendChild(barEl);
      barEl.classList.remove("dragging", "is-collide");
      barEl.style.top = "";
      barEl.style.left = "";
      barEl.style.width = "";
      barEl.style.position = "";
      layer.remove();
      layer = null;
    };

    /** 一帧只画东西，不写盘：条体位置、标签、吸附线、落位框 */
    const paint = () => {
      const win = this.viewWin();
      const span = Math.max(1e-6, win.end - win.start);
      barEl.classList.add("dragging");
      if (layer) {
        // 横向按时间算（吸附要看得见），纵向完全跟手
        barEl.style.left = Math.round(laneLeft0 + (curS - win.start) * ppy) + "px";
        barEl.style.width = Math.max(3, Math.round((curE - curS) * ppy)) + "px";
        barEl.style.top = Math.round(top0 + (lastY - y0)) + "px";
      } else {
        const l = Math.max(0, ((curS - win.start) / span) * 100);
        const r = Math.min(100, ((curE - win.start) / span) * 100);
        barEl.style.left = l + "%";
        barEl.style.width = Math.max(0.3, r - l) + "%";
      }
      const lb = barEl.querySelector(".lb");
      if (lb) lb.innerHTML = `${esc(row.name)} <em>${fmtYear(curS)}–${fmtYear(curE)}</em>`;
      this.showGuide(curS, `${row.name} · ${fmtYear(curS)}–${fmtYear(curE)}`);
      if (mode !== "move") return;
      land = this.settleLaneAt(row.key, curS, curE, hint ?? undefined);
      this.paintLanding(land, curS, curE, row);
    };

    /** 谱面被重建（缩放/平移滑块、上一条写回迟到）时，把条重新拎进新的浮层。 */
    this.dragRestore = () => {
      if (mode !== "move" || !this.dragging) return;
      const fresh = this.root.querySelector(`.fy-show-score .bar[data-bar="${CSS.escape(row.key)}"]:not(.ghost)`) as HTMLElement | null;
      if (!fresh) return;
      barEl = fresh;
      layer = null;
      ensureFloat();
      paint();
      if (this.dragging) this.dragging.bar = barEl;
    };

    /** 自动滚屏：rAF 驱动，速度跟指针进入热区的深度成比例。
     *  平移视窗时把素材区间一起平移，素材才钉在指针下、时间轴从它下面滚过去。 */
    const panFrame = () => {
      raf = 0;
      if (!this.dragging || !moved) return;
      const edge = 44;
      const rel = lastX - rect.left;
      const dir = rel < edge ? -1 : rel > rect.width - edge ? 1 : 0;
      if (!dir) return;
      const depth = Math.max(0, dir < 0 ? rel : rect.width - rel);
      const years = (12 * Math.max(0.2, 1 - depth / edge)) / Math.max(1e-6, ppy);
      const before = this.viewStart;
      this.viewStart += dir * years;
      this.clampViewToContent();
      const shift = this.viewStart - before;
      if (!shift) return;
      s0 += shift; e0 += shift; curS += shift; curE += shift;
      if (this.dragging) { this.dragging.curS = curS; this.dragging.curE = curE; }
      this.refreshPositions();
      paint();
    };

    this.dragging = { kind: mode, x0, ppy, moved, label: "", bar: barEl, row, win: w0, s0, e0, curS, curE };
    /** 一次移动的全部计算：吸附 → 落轨结算 → 画。 */
    const applyMove = (e: PointerEvent) => {
      const dx = e.clientX - x0;
      const dy = e.clientY - y0;
      // 换轨是纯上下拖：起手判定不能只看 x，否则竖直拖动会被当成「没动」
      if (!moved && Math.abs(dx) < 2 && (mode !== "move" || Math.abs(dy) < 2)) return;
      moved = true;
      lastX = e.clientX;
      lastY = e.clientY;
      if (this.dragging) this.dragging.moved = true;
      ensureFloat();
      let ns = s0, ne = e0;
      if (mode === "start") ns = s0 + dx / ppy;
      else if (mode === "end") ne = e0 + dx / ppy;
      else { ns = s0 + dx / ppy; ne = ns + dur0; }

      if (mode === "move") {
        // 起止两边一起投票，谁近吸谁，整段跟着平移，长度不变
        const d = this.snapEdges(ns, ne, row.key);
        if (d != null) { ns += d; ne += d; }
        else { ns = monthSnap(ns); ne = ns + dur0; }
        if (ne - ns < MIN_DUR) ns = ne - MIN_DUR;
      } else {
        if (ne - ns < MIN_DUR) { if (mode === "end") ne = ns + MIN_DUR; else ns = ne - MIN_DUR; }
        if (mode === "start") ns = this.snapYear(ns, row.key);
        else ne = this.snapYear(ne, row.key);
        // 裁剪不许压到同轨邻居（撞轨换轨在裁剪时很意外）
        const lim = this.trimLimit(row, mode);
        ns = clamp(ns, lim.lo, (row.end ?? e0) - MIN_DUR);
        ne = clamp(ne, (row.start ?? s0) + MIN_DUR, lim.hi);
      }

      curS = ns; curE = ne;
      if (this.dragging) { this.dragging.curS = curS; this.dragging.curE = curE; }
      if (mode === "move") {
        hint = this.laneDropAt(lastY, bandsOf());
        const r = this.resolveLaneConflict(row, curS, curE, hint, e.clientX, ppy);
        curS = r.s;
        curE = r.e;
        invalidDrop = !r.valid;
        if (this.dragging) { this.dragging.curS = curS; this.dragging.curE = curE; }
        barEl.classList.toggle("is-collide", !r.valid);
      }
      paint();
      if (!raf) raf = requestAnimationFrame(panFrame);
    };
    // 鼠标一帧能报好几次，算一次就够：多算的那几次就是「跟不上手」的来源
    let moveRaf = 0;
    let pending: PointerEvent | null = null;
    this.windowDrag(ev, (e) => {
      pending = e;
      if (moveRaf) return;
      moveRaf = requestAnimationFrame(() => {
        moveRaf = 0;
        const p = pending;
        pending = null;
        if (p) applyMove(p);
      });
    }, (e) => {
      if (moveRaf) { cancelAnimationFrame(moveRaf); moveRaf = 0; }
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      applyMove(e); // 以松手那一点为准，别差一帧
      this.hideGuide();
      putBack();
      this.clearLanding();
      this.dragging = null;
      this.dragRestore = null;
      if (invalidDrop) {
        barEl.classList.remove("is-collide");
        this.render();
        new Notice("落点与已有素材重叠过多（>12px 或 >条宽 20%），已弹回原位");
        return;
      }
      // 乐观落位要在任何重排之前：否则这一帧的条是「旧区间 × 新视窗」，闪一下再跳
      // s0/e0 就是拖拽起点那一刻的区间（声明后没人改过），比再读一次 row 更准：
      // row 是索引里的活对象，中途重排过就可能已经不是「原来那个位置」了
      const orig = { from: s0, to: e0 };
      // 覆盖片段只动本场区间；普通片段才动素材笔记（含内存里的那份）
      if (moved) {
        if (row.overridden) this.stageClipRange(row.key, curS, curE);
        else this.stageInterval(row, curS, curE);
      }
      if (this.renderDeferred) { this.renderDeferred = false; this.render(); }
      if (!moved) { this.selectTrack(row.key); return; }
      // 落点在视窗外面：把视窗带过去，不然条会变成贴在边缘的 3px 细条，
      // 用户既看不见也再抓不到（表现为「拖完东西消失了」）
      const vw = this.viewWin();
      const vspan = Math.max(1, this.viewSpan);
      if (curE < vw.start || curS > vw.end) {
        this.viewStart = curS < vw.start ? curS - vspan * 0.15 : curE - vspan * 0.85;
        this.clampViewToContent();
        this.rerenderScore();
      }
      let drop: DropHint | undefined;
      if (mode === "move" && land) {
        drop = land.create ? { create: land.create } : { preferred: land.index };
        if (land.virtual) this.scrollLaneAfterRender = land.index;
      }
      void this.commitInterval(row, curS, curE, drop, moved ? orig : undefined);
    });
  }

  /** 把图层面板里的素材加进当前故事谱面（写回演出笔记的 `轨道:`）。
   *  只接受当前演出笔记所在文件夹里的素材；落点时间决定进哪条轨（撞了就换空轨）。 */
  private async addTrackNow(key: string, from: number | null, to: number | null): Promise<boolean> {
    const d = this.data;
    if (!d?.activePath) {
      new Notice("先在演出册里选一场演出");
      return false;
    }
    const own = d.activePath.split("/").slice(0, -1).join("/");
    // 线素材（骨架/皮肤/动画）属于图志，不受「只收当前演出文件夹」限制
    const isLine = key.startsWith("sk:") || key.startsWith("skin:") || key.startsWith("anim:");
    if (!isLine) {
      const path = key.startsWith("p:")
        ? d.places.find((x) => "p:" + x.id === key)?.path ?? ""
        : key.startsWith("r:")
        ? key.slice(2)
        : "";
      if (!path) {
        new Notice("找不到这条素材");
        return false;
      }
      if (!path.startsWith(own + "/")) {
        new Notice("只接受当前演出文件夹里的素材");
        return false;
      }
    }
    if (d.trackKeys.includes(key)) return true;
    const next = this.settleLane(key, from, to);
    const ok = await this.writeLanes(next, false, "加入素材");
    if (!ok) return false;
    this.render();
    return true;
  }

  /** 从当前演出谱面移除一条素材；文字是故事自己的素材，走删除。 */
  private async removeTrackNow(key: string): Promise<void> {
    const d = this.data;
    if (!d?.activePath) return;
    if (this.isLocked(key)) { new Notice("轨道已锁定：先解锁再移除"); return; }
    if (key.startsWith("t:")) { await this.deleteTextNow(key.slice(2)); return; }
    if (key.startsWith("c:")) { await this.deleteCameraNow(key.slice(2)); return; }
    const next = (d.lanes ?? []).map((lane) => lane.filter((k) => k !== key)).filter((lane) => lane.length);
    const ok = await this.writeLanes(next, true, "移出谱面");
    if (!ok) return;
    this.sel = null;
    this.render();
    new Notice("已从谱面移除；素材本身还在图层面板里");
  }

  private isLocked(key: string): boolean {
    return !!key && !!this.data?.lockedKeys.includes(key);
  }

  private toggleLock(key: string): void {
    if (!this.data?.activePath || !key) return;
    this.host.toggleRowLocked(key);
  }

  private startKfDrag(ev: PointerEvent, el: HTMLElement) {
    const row = this.rowOf(el.dataset.kfRow || "");
    if (row && this.isLocked(row.key)) { new Notice("轨道已锁定：先解锁再拖关键帧"); return; }
    const p = row?.place;
    if (!p) return;
    const prop = el.dataset.kfProp as keyof Omit<AnimProps, "trail">;
    const t0 = Number(el.dataset.kfYear);
    const key = this.placeKeysForEdit(p).find((k) => Math.abs(k.t - t0) < 1e-6);
    if (!key) return;
    ev.stopPropagation();
    this.clickGuard.begin(ev);
    this.sel = { kind: "place", id: p.id, prop, keyT: t0 };
    this.prop = prop;
    const lane = el.parentElement!;
    const rect = lane.getBoundingClientRect();
    const win = this.viewWin();
    const ppy = rect.width / Math.max(1e-6, win.end - win.start);
    const keys = keysFor(this.placeKeysForEdit(p), prop);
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
      key.t = curT;
      if (this.sel?.kind === "place") (this.sel as any).keyT = curT;
      void this.commitKeys(p, this.placeKeysForEdit(p).slice());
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
    this.clickGuard.begin(ev);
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
        (key.props as any)[prop] = v;
        void this.commitKeys(p, this.placeKeysForEdit(p).slice());
      });
      return;
    }
    const year = monthSnap(clamp(mapX(ev.clientX), win.start, win.end));
    const value = Math.round(clamp(mapY(ev.clientY), def[2], def[3]) / def[4]) * def[4];
    const keys = this.placeKeysForEdit(p).slice();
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
    // 这一下已经按「点空白加帧」处理完了：同一次手势的 click 别再走一遍 onClick
    this.clickGuard.arm();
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

  /** 演出册列宽：只改 flex-basis，不重建 DOM（谱面是按百分比摆的，自动跟着变） */
  private setPlWidth(w: number): void {
    this.plWidth = clamp(Math.round(w), PL_MINI_W, PL_MAX_W);
    const pl = this.root.querySelector(".fy-show-pl") as HTMLElement | null;
    if (!pl) return;
    pl.style.flex = `0 0 ${this.plWidth}px`;
    pl.classList.toggle("is-mini", this.plWidth <= PL_MINI_W + 6);
  }

  private startPlResize(ev: PointerEvent): void {
    ev.preventDefault();
    ev.stopPropagation();
    const x0 = ev.clientX;
    const w0 = this.plWidth;
    const body = this.root.querySelector(".fy-show-body") as HTMLElement | null;
    const room = (body?.getBoundingClientRect().width ?? 900) - 300;   // 给谱面至少留 300px
    const hi = Math.max(PL_MINI_W + 40, Math.min(PL_MAX_W, room));
    let dirty = false;
    this.windowDrag(ev, (e) => {
      if (Math.abs(e.clientX - x0) >= 1) dirty = true;
      this.setPlWidth(clamp(w0 + (e.clientX - x0), PL_MINI_W, hi));
    }, () => {
      if (dirty) this.host.saveShowPlWidth(this.plWidth);
    });
  }

  /** 双击分界线：在「只剩层号」和默认宽度之间来回切。 */
  private togglePlMini(): void {
    const mini = this.plWidth <= PL_MINI_W + 6;
    this.setPlWidth(mini ? PL_DEFAULT_W : PL_MINI_W);
    this.host.saveShowPlWidth(this.plWidth);
  }

  // ---------- 输入 ----------

  private onInput(ev: Event) {
    const t = ev.target as HTMLInputElement;
    if (t.matches("[data-pl-filter]")) {
      this.plFilter = t.value;
      (t.closest(".fy-show-filter") as HTMLElement | null)?.toggleClass("is-empty", !t.value);
      this.applyPlFilter();
      return;
    }
    if (t.matches("[data-clip-slider]")) {
      const label = this.root.querySelector("[data-clip-slval]") as HTMLElement | null;
      if (label) label.textContent = Number(t.value).toFixed(2);
      return;
    }
    if (t.matches("[data-search]")) {
      this.renderRail();
      const next = this.root.querySelector("[data-search]") as HTMLInputElement | null;
      if (next) { next.focus(); next.setSelectionRange(next.value.length, next.value.length); }
      return;
    }
    if (t.matches("[data-slider]")) {
      // 滑杆和它的读数在同一个检视器里，而检视器可能住在工具坞的属性面板
      const scope = (t.closest(".fy-show-rail") as HTMLElement) ?? this.root;
      const v = scope.querySelector("[data-slval]");
      if (v) v.textContent = Number(t.value).toFixed(2);
      const vv = scope.querySelector("[data-val]");
      if (vv) vv.textContent = Number(t.value).toFixed(2);
      return;
    }
    // 文字输入：先在内存里改，地图跟着重绘；失焦/change 才真正写回笔记。
    if (this.sel?.kind === "text" && this.data) {
      const text = this.selectedText();
      if (!text) return;
      if (t.matches("[data-text-body]")) {
        const v = t.value.trim();
        if (!v) return;
        text.text = v;
        this.previewText(text);
        return;
      }
      if (t.matches("[data-text-from]") || t.matches("[data-text-to]")) {
        const y = parseYearText(t.value);
        if (y === undefined || y === null) return;
        const from = t.matches("[data-text-from]") ? y : text.from;
        const to = t.matches("[data-text-to]") ? y : text.to;
        if (to - from < 1 / 12) return;
        text.from = from;
        text.to = to;
        this.previewText(text);
      }
    }
  }

  private previewText(text: TextMaterial): void {
    const d = this.data;
    if (!d) return;
    d.texts = d.texts.map((x) => (x.id === text.id ? text : x));
    const idx = this.host.plugin.index;
    if (idx.storyPath === d.activePath) {
      const cur = idx.storyTexts.find((x) => x.id === text.id);
      if (cur) Object.assign(cur, text);
    }
    this.host.redraw();
  }

  private onChange(ev: Event) {
    const t = ev.target as HTMLInputElement;
    if (t instanceof HTMLSelectElement && t.dataset.kindFilter !== undefined) {
      this.kindFilter = t.value as typeof this.kindFilter;
      this.rerenderScore();
      return;
    }
    if (t.dataset.soundAt) {
      const v = parseYearText(t.value);
      if (v == null || v === undefined) { this.repaintProps(); return; }
      const id = t.dataset.soundAt;
      void this.commitSounds((list) => list.map((c) => c.id === id ? { ...c, at: v } : c).sort((a, b) => a.at - b.at));
      return;
    }
    if (t.dataset.soundGain) {
      const id = t.dataset.soundGain;
      const g = Number(t.value);
      void this.commitSounds((list) => list.map((c) => c.id === id ? { ...c, gain: g } : c));
      return;
    }
    const d = this.data;
    if (t.matches("[data-clip-slider]")) {
      const k = this.clipKfTarget();
      const y = this.host.getYear();
      if (!k || y == null) return;
      const at = monthSnap(y);
      const frames = this.clipKfKeys(k.key, k.start, k.end);
      const exist = frames.find((f) => Math.abs(f.t - at) < 1e-6);
      if (!exist) return;
      exist.props[this.clipProp[k.kind]] = Number(t.value);
      void this.writeClipFrames(k, frames);
      return;
    }
    if (t.matches("[data-timebase-input]")) {
      const n = Number(t.value);
      if (!isFinite(n) || n <= 0) { this.renderRail(); return; }
      void this.patchTimebase(n);
      return;
    }
    // 运镜片段：名称 / 起止 / 缓动
    if (this.sel?.kind === "camera" && d) {
      const c = this.selectedCamera();
      if (c) {
        if (t.matches("[data-cam-name]")) { void this.patchCamera(c.id, { name: t.value.trim() || "镜头" }); return; }
        if (t.matches("[data-cam-from]") || t.matches("[data-cam-to]")) {
          const y = parseYearText(t.value);
          if (y === undefined || y === null) { this.renderRail(); return; }
          const from = t.matches("[data-cam-from]") ? y : c.from;
          const to = t.matches("[data-cam-to]") ? y : c.to;
          if (to - from < 1 / 12) { new Notice("运镜止年要在起年之后"); this.renderRail(); return; }
          void this.patchCamera(c.id, { from, to });
          return;
        }
        if (t.matches("[data-cam-ease]")) { void this.patchCamera(c.id, { ease: t.value }); return; }
      }
    }
    // 文字：改完直接写回 `文字:`
    if (this.sel?.kind === "text" && d) {
      const text = this.selectedText();
      if (text) {
        if (t.matches("[data-text-body]")) {
          const v = t.value.trim();
          if (!v) { this.renderRail(); return; }
          void this.patchText(text.id, { text: v });
          return;
        }
        if (t.matches("[data-text-from]") || t.matches("[data-text-to]")) {
          const y = parseYearText(t.value);
          if (y === undefined || y === null) { this.renderRail(); return; }
          const from = t.matches("[data-text-from]") ? y : text.from;
          const to = t.matches("[data-text-to]") ? y : text.to;
          if (to - from < 1 / 12) { new Notice("文字止年要在起年之后"); this.renderRail(); return; }
          void this.patchText(text.id, { from, to });
          return;
        }
        if (t.matches("[data-text-size]")) {
          const v = Number(t.value);
          if (!isFinite(v) || v <= 0) { this.renderRail(); return; }
          void this.patchText(text.id, { size: clamp(v, 0.4, 4) });
          return;
        }
        if (t.matches("[data-text-color]")) { void this.patchText(text.id, { color: t.value }); return; }
        if (t.matches("[data-text-tone]")) { void this.patchText(text.id, { tone: t.value }); return; }
        if (t.matches("[data-text-align]")) { void this.patchText(text.id, { align: t.value as TextMaterial["align"] }); return; }
        if (t.matches("[data-text-enter]")) { void this.patchText(text.id, { enter: (t.value || undefined) as TextMaterial["enter"] }); return; }
        if (t.matches("[data-text-space]")) {
          if (t.value === "map") {
            const v = this.host.getView();
            void this.patchText(text.id, { space: "map", x: v.lng, y: v.lat });
          } else void this.patchText(text.id, { space: "screen", x: 0.5, y: 0.86 });
          return;
        }
        if (t.matches("[data-text-x]") || t.matches("[data-text-y]")) {
          const v = Number(t.value);
          if (!isFinite(v)) { this.renderRail(); return; }
          void this.patchText(text.id, t.matches("[data-text-x]") ? { x: v } : { y: v });
          return;
        }
        if (t.matches("[data-text-focus]")) { void this.patchText(text.id, { focus: t.value.trim() || undefined }); return; }
      }
    }
    // 故事级画面 / 声场覆盖
    if (t.matches("[data-story-look]")) {
      void this.patchStoryLook(t.value as StoryLook);
      return;
    }
    if (t.matches("[data-story-sound]")) {
      void this.patchStorySound(t.value as StorySound);
      return;
    }
    // 演出默认调度
    if (this.sel?.kind === "schedule") {
      if (t.matches("[data-schedule-focus]")) {
        void this.patchSchedule({ focus: t.value.trim() || undefined });
        return;
      }
    }
    if (t.matches("[data-field]")) {
      const placeId = t.dataset.place;
      const routePath = t.dataset.route;
      const p = placeId ? this.data?.places.find((x) => x.id === placeId) ?? null : null;
      const r = routePath ? this.data?.routes.find((x) => x.path === routePath) ?? null : null;
      void this.setIntervalFromFields(p, r, t as HTMLElement);
      return;
    }
    if (t.matches("[data-slider]") && this.sel?.kind === "place") {
      const p = this.selectedPlace();
      const y = this.host.getYear();
      if (!p || y == null) return;
      const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
      const value = Number(t.value);
      const t0 = monthSnap(y);
      const keys = this.placeKeysForEdit(p).slice();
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
    const score = (ev.target as HTMLElement).closest(".fy-show-score") as HTMLElement | null;
    if (!score) return;
    const types = ev.dataTransfer?.types;
    if (!types || (!types.includes("text/plain") && !types.includes("Text") && !types.includes("application/x-fangyu-material"))) return;
    ev.preventDefault();
    score.classList.add("is-drop-target");
    try { if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy"; } catch (e) {}
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (!rl) return;
    const rect = rl.getBoundingClientRect();
    const win = this.viewWin();
    const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    const y = this.snapYear(win.start + u * (win.end - win.start), "");
    this.showGuide(y, `${this.dragMat?.name || "素材"} · ${fmtYear(y)}`);
  }

  private async onDrop(ev: DragEvent) {
    ev.preventDefault();
    const score = (ev.target as HTMLElement).closest(".fy-show-score");
    if (!score) return;
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    if (!rl) return;
    const raw = (() => {
      try {
        return (
          ev.dataTransfer?.getData("application/x-fangyu-material") ||
          ev.dataTransfer?.getData("text/plain") ||
          ""
        );
      } catch (e) {
        return "";
      }
    })();
    this.hideDrag();
    const rect = rl.getBoundingClientRect();
    const win = this.viewWin();
    const u = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
    const y = this.snapYear(win.start + u * (win.end - win.start), "");

    // “线”整组拖入：骨架 + 皮肤 + 动画一起（= 复制一整组到本场）
    const multi = (() => {
      try {
        const s = ev.dataTransfer?.getData("application/x-fangyu-lines") || "";
        return s ? JSON.parse(s) : null;
      } catch { return null; }
    })();
    const multiKeys: string[] = Array.isArray(multi?.keys)
      ? multi.keys.filter((k: unknown): k is string => typeof k === "string")
      : [];
    if (multiKeys.length) {
      let added = 0;
      for (const k of multiKeys) {
        const w = this.materialWindow(k);
        const s0 = w.start ?? monthSnap(y);
        const e0 = w.end ?? s0 + 1.5;
        if (await this.addTrack(k, s0, e0)) added++;
      }
      if (added) new Notice(`已加入 ${added} 条线素材（骨架 / 皮肤 / 动画）`);
      return;
    }
    const findRow = (key: string): TrackRow | null => {
      if (key.startsWith("p:")) {
        const p = this.data?.places.find((x) => x.id === key.slice(2));
        return p ? this.rows().find((r) => r.place?.id === p.id) ?? null : null;
      }
      if (key.startsWith("r:")) {
        const r = this.data?.routes.find((x) => x.path === key.slice(2));
        return r ? this.rows().find((x) => x.route?.path === r.path) ?? null : null;
      }
      const hit = raw ? this.host.resolveMaterial(raw) : null;
      if (hit?.kind === "place") return this.rows().find((r) => r.place?.id === hit.place.id) ?? null;
      if (hit?.kind === "route") return this.rows().find((r) => r.route?.path === hit.route.path) ?? null;
      return this.rows().find((r) => r.key === key) ?? null;
    };
    let key = raw;
    if (key && !key.startsWith("p:") && !key.startsWith("r:")) {
      const hit = this.host.resolveMaterial(key);
      if (hit?.kind === "place") key = "p:" + hit.place.id;
      else if (hit?.kind === "route") key = "r:" + hit.route.path;
    }
    const placeMat = key.startsWith("p:") ? this.data?.places.find((x) => "p:" + x.id === key) ?? null : null;
    const routeMat = key.startsWith("r:") ? this.data?.routes.find((x) => "r:" + x.path === key) ?? null : null;
    const lineWin = this.materialWindow(key);
    const matStart = placeMat?.start ?? routeMat?.start ?? lineWin.start;
    const matEnd = placeMat?.end ?? routeMat?.end ?? lineWin.end;
    const dur = matStart != null ? Math.max(0.5, (matEnd ?? matStart + 1) - matStart) : 1.5;
    const s = monthSnap(y);
    const e = s + dur;
    let row = findRow(key);
    if (!row && key) {
      const ok = await this.addTrack(key, s, e);
      if (!ok) return;
      row = findRow(key);
    }
    if (!row) { new Notice("把标点、路线或线素材拖到谱面上"); return; }
    // 时间轴边界由素材自己撑开：落点在哪就写哪，不再用 allRange 卡住
    if (row.place) this.pickPlace(row.place);
    else if (row.route) this.pickRoute(row.route);
    else if (row.kind === "skeleton" && row.skeleton) this.sel = { kind: "skeleton", id: row.skeleton.id, key: row.key };
    void this.commitInterval(row, s, e);
    new Notice(`入点 → ${fmtYear(s)}（${row.name}）`);
  }

  /** 线素材的时间窗：动画用自己的起止年，骨架/皮肤用骨架年份窗。 */
  private materialWindow(key: string): { start: number | null; end: number | null } {
    const studio = routeStudioOf(this.host.plugin.settings);
    const parsed = parseRouteMaterialKey(key);
    const sk = parsed ? studio.skeletons.find((s) => s.id === parsed.skeletonId) : null;
    if (!sk) return { start: null, end: null };
    const rangeOf = (id: string) => {
      const p = this.data?.places.find((x) => x.id === id);
      return p && p.start != null && p.end != null ? { start: p.start, end: p.end } : null;
    };
    return materialYearWindow(studio, key, {
      fromRange: rangeOf(sk.fromId),
      toRange: rangeOf(sk.toId),
      sceneRange: this.host.plugin.settings.activeScene ? this.host.plugin.index.sceneRange ?? null : null,
    });
  }

  private hideDrag() {
    this.dragMat = null;
    this.hideGuide();
    this.root.querySelectorAll(".fy-show-score.is-drop-target").forEach((el) => el.classList.remove("is-drop-target"));
  }

  private showGuide(y: number, label: string) {
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const guide = this.root.querySelector("[data-guide]") as HTMLElement | null;
    if (!score || !guide) return;
    const w = this.viewWin();
    const pct = clamp(((y - w.start) / Math.max(1e-6, w.end - w.start)) * 100, 0, 100);
    guide.style.display = "block";
    guide.style.left = `${pct}%`;
    guide.innerHTML = `<span>${esc(label)}</span>`;
  }
  private hideGuide() {
    const guide = this.root.querySelector("[data-guide]") as HTMLElement | null;
    if (guide) { guide.style.display = "none"; guide.innerHTML = ""; }
  }

  /** 吸附容差按像素算（6px），所以无论缩放到什么比例，手感都一样。 */
  private snapTolerance(): number {
    const w = this.viewWin();
    const rl = this.root.querySelector(".fy-show-score .rl") as HTMLElement | null;
    const px = rl ? rl.getBoundingClientRect().width : 800;
    return 6 / Math.max(1e-6, px / Math.max(1e-6, w.end - w.start));
  }

  /** 吸附候选年份：其它片段两端、播放头。 */
  /** 提交时的量化：拖拽吸附给的精确边（贴着别的素材 / 播放头）原样保留，其余才圆到月格。
   *  一律 monthSnap 会把贴死的边往回挪小半个月：用「头」去接别人的「尾」时就落进邻居区间，
   *  松手被换轨；而落点预览用的是吸附值，所以看着明明接上了。反向（尾接首）是往外让，
   *  只会留条缝，不冲突——这就是两个方向手感不一样的原因。 */
  private quantEdge(v: number, exceptKey: string): number {
    for (const c of this.snapCandidates(exceptKey)) if (Math.abs(v - c) < 1e-6) return c;
    return monthSnap(v);
  }

  private snapCandidates(ignoreKey: string): number[] {
    const cands: number[] = [];
    if (this.data && this.snapOn.edges) {
      for (const r of this.rows()) {
        if (r.key === ignoreKey || r.start == null) continue;
        cands.push(r.start, r.end ?? r.start);
      }
    }
    const y = this.host.getYear();
    if (y != null && this.snapOn.playhead) cands.push(y);
    return cands;
  }

  private snapYear(raw: number, ignoreKey: string): number {
    if (!this.data) return monthSnap(raw);
    const tol = this.snapTolerance();
    let best: number | null = null;
    let bd = tol;
    for (const c of this.snapCandidates(ignoreKey)) {
      const d = Math.abs(c - raw);
      if (d < bd) { bd = d; best = c; }
    }
    return best != null ? best : this.snapOn.grid ? monthSnap(raw) : raw;
  }

  /** 两边一起投票：起止哪个边离吸附点最近就吸哪个，片段长度不变。
   *  这样能把一个条「顶」到后面那条的起点上，而不只是对齐它的头。 */
  private snapEdges(start: number, end: number, ignoreKey: string): number | null {
    const tol = this.snapTolerance();
    let best: number | null = null;
    let bd = tol;
    const cands = this.snapCandidates(ignoreKey);
    for (const edge of [start, end]) {
      for (const c of cands) {
        const d = Math.abs(c - edge);
        if (d < bd) { bd = d; best = c - edge; }
      }
    }
    return best;
  }

  // ---------- 拖拽落点预览 ----------

  /** 指针 y → 目标轨：落在某轨上=进该轨；明显越出上/下边界=在那一头新开一条。
   *  bands 由调用方每帧量一次传进来——预览不改动轨道布局，量到的就是看到的，
   *  不会出现「拖过去又弹回来」。 */
  private laneDropAt(clientY: number, bands: LaneBand[]): DropHint | null {
    if (!bands.length) return { create: "bottom" };
    const hit = bands.find((b) => clientY >= b.top && clientY <= b.bottom);
    if (hit) return { preferred: this.rawLaneOfDom(hit.dom) };
    const first = bands[0];
    const half = Math.max(14, (first.bottom - first.top) / 2);
    if (clientY < first.top) return clientY < first.top - half ? { create: "top" } : { preferred: this.rawLaneOfDom(first.dom) };
    const last = bands[bands.length - 1];
    return clientY > last.bottom + half ? { create: "bottom" } : { preferred: this.rawLaneOfDom(last.dom) };
  }

  /** `轨道:` 层号 → 谱面上那条轨的 .lane；还没建出来的层用浮层临时画一条。 */
  private laneElAtRaw(rawIdx: number): HTMLElement | null {
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const dom = this.domLaneIndexOf(rawIdx);
    if (dom >= 0) return (score?.querySelector(`.trk[data-lane-idx="${dom}"] .lane`) as HTMLElement | null) ?? null;
    return this.virtualLaneEl(rawIdx);
  }

  /** 「假装的轨」：绝对定位浮在面板下方的空位上。不占布局，所以不会把下面的轨挤走。 */
  private virtualLaneEl(rawIdx: number): HTMLElement | null {
    const inner = this.root.querySelector(".fy-show-score .rows .inner") as HTMLElement | null;
    if (!inner) return null;
    const real = Array.from(inner.querySelectorAll<HTMLElement>(".trk[data-lane-idx]"));
    if (!real.length) return null;
    const first = real[0].getBoundingClientRect();
    const rowH = Math.max(8, first.height);
    const trk = document.createElement("div");
    trk.className = "trk virtual";
    trk.style.cssText = `position:absolute;left:0;right:0;top:${first.top - inner.getBoundingClientRect().top + rawIdx * rowH}px;height:${rowH}px`;
    trk.innerHTML = `<div class="lane"></div>`;
    inner.appendChild(trk);
    return trk.firstElementChild as HTMLElement;
  }

  /** 最上 / 最下那条已渲染的轨：拖出边界时条就挂在这儿，靠角标说明「松手会新开一条轨」。
   *  不插占位轨——那会把下面所有轨挤走，命中区和画面从此对不上，就是「拖过去又弹回来」。 */
  private edgeLane(which: "top" | "bottom"): HTMLElement | null {
    const score = this.root.querySelector(".fy-show-score") as HTMLElement | null;
    const trks: Element[] | NodeListOf<Element> = score?.querySelectorAll(".trk[data-lane-idx]") ?? [];
    if (!trks.length) return null;
    const trk = which === "top" ? trks[0] : trks[trks.length - 1];
    return (trk.querySelector(".lane") as HTMLElement | null) ?? null;
  }

  /** 撤掉拖拽期间的临时层（落位框 / 高亮 / 新轨角标 / 假装轨）。条在浮层里，不受影响。 */
  private clearLanding(): void {
    this.root.querySelectorAll(".fy-show-score .trk.virtual").forEach((el) => el.remove());
    this.root.querySelectorAll(".fy-show-score .bar.ghost").forEach((el) => el.remove());
    this.root.querySelectorAll(".fy-show-score .trk.drop-on").forEach((el) => el.classList.remove("drop-on"));
    this.root.querySelectorAll(".fy-show-score .trk.will-new").forEach((el) => el.classList.remove("will-new", "will-new-top", "will-new-bottom"));
  }

  /** 落位框：条拎在浮层里跟着手自由走，框单独说「松手会落到哪一层、哪段时间」。
   *  框永远画在手那条轨之外——跟剪映一样，即使落点就是当前这层，也要给个准星。 */
  /** 换轨撞到已有条：重叠 >12px 才判冲突。指针在阻挡条左半 → 贴到它之前；
   *  右半 → 贴到它之后。贴完仍撞别的条就不合法，松手弹回原位。 */
  private resolveLaneConflict(
    row: TrackRow, s: number, e: number, hint: DropHint | null, clientX: number, ppy: number
  ): { s: number; e: number; valid: boolean } {
    if (!hint || hint.create || hint.preferred == null) return { s, e, valid: true };
    const lane = hint.preferred;
    const others = this.rows().filter((r) => r.key !== row.key && r.start != null && this.laneIndexOf(r.key) === lane);
    // 12px 绝对阈值管大条；20% 相对阈值管小条（10px 的条叠 4px 也算撞）。
    // 两者是「或」：有效阈值 = min(12px, 被拖条宽度 × 20%)。
    const barPx = Math.max(1, (e - s) * ppy);
    const tol = Math.min(12, barPx * 0.2) / Math.max(1e-6, ppy);
    const hit = (a: number, b: number, r: TrackRow) => {
      const rs = r.start!;
      return Math.min(b, r.end ?? rs) - Math.max(a, rs) > tol;
    };
    const blockers = others.filter((r) => hit(s, e, r));
    if (!blockers.length) return { s, e, valid: true };
    const b = blockers[0];
    const bs = b.start!;
    const el = this.root.querySelector<HTMLElement>(`[data-bar="${CSS.escape(b.key)}"]`);
    const br = el?.getBoundingClientRect();
    const before = br ? clientX < br.left + br.width / 2 : s < bs;
    const dur = e - s;
    const ns = before ? bs - dur : (b.end ?? bs);
    const ne = ns + dur;
    const valid = !others.some((r) => r.key !== b.key && hit(ns, ne, r));
    return { s: ns, e: ne, valid };
  }

  private paintLanding(land: { index: number; create: "top" | "bottom" | null }, from: number, to: number, row: TrackRow): void {
    this.clearLanding();
    const n = this.laneMatrix().length;
    const lane = land.create === "top" ? this.edgeLane("top") : this.laneElAtRaw(land.create === "bottom" ? n : land.index);
    if (!lane) return;
    const trk = lane.closest(".trk");
    trk?.classList.add("drop-on");
    if (land.create === "top") trk?.classList.add("will-new", "will-new-top");
    const w = this.viewWin();
    const span = Math.max(1e-6, w.end - w.start);
    const l = Math.max(0, ((from - w.start) / span) * 100);
    const r = Math.min(100, ((to - w.start) / span) * 100);
    const box = document.createElement("div");
    box.className = "bar ghost";
    box.style.left = l + "%";
    box.style.width = Math.max(0.3, r - l) + "%";
    box.style.setProperty("--c", row.color);
    box.innerHTML = `<span class="lb">${esc(row.name)} <em>${fmtYear(from)}–${fmtYear(to)}</em></span>`;
    lane.appendChild(box);
  }

  /** 裁剪不许压到同轨邻居：邻居边界就是手柄的行程上限（撞轨换轨在裁剪时很意外）。 */
  private trimLimit(row: TrackRow, mode: "start" | "end"): { lo: number; hi: number } {
    const out = { lo: -Infinity, hi: Infinity };
    const idx = this.laneIndexOf(row.key);
    if (idx < 0 || row.start == null) return out;
    const e0 = row.end ?? row.start + 0.5;
    for (const k of this.laneMatrix()[idx] ?? []) {
      if (k === row.key) continue;
      const other = this.rowOf(k);
      if (!other || other.start == null) continue;
      const oe = other.end ?? other.start + 0.5;
      if (mode === "start" && oe <= row.start + 1e-9) out.lo = Math.max(out.lo, oe);
      if (mode === "end" && other.start >= e0 - 1e-9) out.hi = Math.min(out.hi, other.start);
    }
    return out;
  }

  // ---------- 同步 ----------

  private sync() {
    if (!this.open || !this.data) return;
    this.syncTextTarget();
    const d = this.data;
    const w = this.viewWin();
    const sw = this.sceneWin();
    const y = this.host.getYear();
    const raw = y == null ? 0 : ((y - w.start) / Math.max(1e-6, w.end - w.start)) * 100;
    const inView = raw >= -1e-6 && raw <= 100 + 1e-6;
    const pct = clamp(raw, 0, 100);
    const line = this.root.querySelector("[data-playhead]") as HTMLElement | null;
    if (line) {
      line.style.display = inView ? "" : "none";
      line.style.left = `${pct}%`;
    }
    const chip = this.root.querySelector("[data-chip]") as HTMLElement | null;
    const clock = this.root.querySelector("[data-clock]") as HTMLElement | null;
    if (clock) {
      const tm = sceneTMOf(d);
      const dur = tm.duration;
      const rate = dur > 0 ? (sw.end - sw.start) / dur : 0;
      const elapsed = y == null || rate <= 0 ? 0 : clamp((y - sw.start) / rate, 0, dur);
      clock.setText(`${fmtSecs(elapsed)} / ${fmtSecs(dur)}`);
    }
    if (chip) {
      chip.style.display = inView ? "" : "none";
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
    const tbInput = this.root.querySelector("[data-timebase-input]") as HTMLInputElement | null;
    if (tbInput && document.activeElement !== tbInput) tbInput.value = this.timebaseOf(d).toFixed(2);
    const undo = this.root.querySelector("[data-undo]") as HTMLButtonElement | null;
    if (undo) undo.disabled = !this.host.canUndo();
    const redo = this.root.querySelector("[data-redo]") as HTMLButtonElement | null;
    if (redo) redo.disabled = !this.host.canRedo();
    const rowMap = new Map(this.rows().map((r) => [r.key, r]));
    this.root.querySelectorAll<HTMLElement>(".bar").forEach((bar) => {
      const row = rowMap.get(bar.dataset.bar || "");
      if (!row || row.start == null) return;
      bar.classList.toggle("live", y != null && y >= row.start && (row.end == null || y <= row.end));
    });
    // 检视器里的实时值 / 播放头线（它住在工具坞的属性面板里，不在演出台内）
    if (this.sel?.kind === "place") {
      const p = this.selectedPlace();
      if (p) {
        const insp = this.inspScope();
        const prop = (this.sel as any).prop as keyof Omit<AnimProps, "trail">;
        const v = y == null ? null : this.keyValue(p, prop, y);
        const val = insp.querySelector("[data-val]") as HTMLElement | null;
        if (val) val.textContent = v == null ? "—" : v.toFixed(2);
        const sv = insp.querySelector("[data-slval]") as HTMLElement | null;
        if (sv) sv.textContent = v == null ? "—" : v.toFixed(2);
        const slider = insp.querySelector("[data-slider]") as HTMLInputElement | null;
        if (slider && document.activeElement !== slider && v != null) {
          slider.value = String(clamp(v, Number(slider.min), Number(slider.max)));
        }
        const gp = insp.querySelector(".curve .gplay") as SVGLineElement | null;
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
  }

  private applyPlayhead() {
    this.sync();
    this.scrollSelectedRow();
  }


}


