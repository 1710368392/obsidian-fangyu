import { App, TFile } from "obsidian";
import { wgs84ToGcj02 } from "../geo/gcj02";
import { worldXToLng, worldYToLat } from "../geo/mercator";
import { EaseName } from "../core/anim/ease";
import type { AnimProps } from "../core/anim/track";
import type { RouteBranchV1 } from "../core/schema/types";
import { parseYearRange, parseYearToken, parseExistSpans, YearSpan, type ExistSegmentIssue } from "../core/geo/year";
import { datedTableOf, type DatedTextTable } from "./datedText";
import { parsePlaceEffects } from "./placeEffects";
import type { PlaceEffect } from "../core/scene/types";
import { coordIssue, looksSwapped, parseCoord, parsePercentPair } from "../core/geo/coord";
import { toStr } from "../core/util/str";
import { EARTH_PATH, inspectEarthText, applyEarthPoints } from "../store/earthStore";
import type { EarthIssue } from "../store/earthValidate";
import { snapshotOf, type EarthSnapshot } from "../store/earthGuard";
import { readAtlasDoc, type AtlasEntry } from "../store/atlasStore";
import {
  CAMERA_KEYS,
  CAMERA_CLIP_KEYS,
  FX_KEYS,
  KEYFRAME_KEYS,
  SCENE_TYPE_KEYS,
  SCHEDULE_KEYS,
  TEMPO_KEYS,
  TEXT_KEYS,
  TIMEBASE_KEYS,
  STORY_LOOK_KEYS,
  STORY_SOUND_KEYS,
  parseCamera,
  parseCameraClips,
  parseFx,
  parseKeyframes,
  parsePlateYears,
  parseSceneWorld,
  parseSchedule,
  parseTempo,
  parseTexts,
  parseTimebase,
  parseStoryLook,
  parseStorySound,
  textsFromActs,
} from "../core/scene/parse";
import { electPreferred, pickScene } from "../scene/elect";
import {
  RouteArrow as BrushArrow,
  RouteArrowShape,
  RouteBrushSpec,
  RouteDash as BrushDash,
  RouteFlowMode,
  RouteTexture,
  ROUTE_BRUSH_DEFAULTS,
  routeBrushById,
} from "./routeBrushes";
import { isRouteBookFrontmatter, routeBookItemToRaw, routeItemId } from "./routeBook";
import { parseEngagements, type EngagementDraft } from "./engagements";
import type {
  CameraClip,
  Engagement,
  EngagementSide,
  PlaceFx,
  PlaceKeyframe,
  TempoData,
  CameraKey,
  RawCameraKey,
  StoryLook,
  StorySchedule,
  StorySound,
  TextMaterial,
} from "../core/scene/types";

/** 老路线笔记体系（`FangyuRoute`，站点写在笔记里那种）已全面停用。
 *  2026-12-03 用户拍板：**线只认骨架**——骨架是本体，皮肤和动画叠在上面。
 *  开关放在索引这一层，下游（画布 / 图层面板 / 演出台 / 时间轴 / 反向引用）
 *  拿到的就是「没有路线」，不用逐处打补丁。
 *  解析与渲染代码暂时保留：等「交战 / 带日期站点 / 线段样式 / 单线播放」
 *  搬进骨架并验证无误后，再整段删除。 */
export const ROUTES_RETIRED = true;

export interface Place {
  /** 唯一 id：`笔记路径#文件内序号`。不能带全库计数——新增一条笔记会让所有
   *  演出谱面的 `p:` 引用集体漂移（2026-10-30 修）。 */
  id: string;
  /** 旧版 id（`笔记路径#全库计数`）：只用于兼容已经写进 `轨道:` 的引用 */
  legacyIds?: string[];
  path: string;
  title: string;
  /** 显示名：列表项自己的名字 / 单点的顶层 `名称:`，都没有则回落文件名 */
  label: string;
  /** 顶层 `名称:` 原文（只有单地点才有；空 = 未写，显示回落文件名）。
   *  这是「点的名字」，与文件名无关——2026-11-07 名称与笔记名分开。 */
  name?: string;
  /** 按年代写死的名字表（`名称沿革:`）。没写 / 没命中 / 年份未定都回退 `label`。
   *  只执行用户写下的规则，不自动推导任何名字。 */
  nameChronicle?: DatedTextTable;
  /** 按年代写死的出处表（`出处沿革:`），沿革卡按同一年份取出处。 */
  sourceChronicle?: DatedTextTable;
  /** WGS-84 真值 */
  lat: number;
  lng: number;
  /** 渲染用 GCJ-02 */
  gLat: number;
  gLng: number;
  layer: string;
  hierarchy: string;
  /** 原始坐标的坐标系：wgs84（默认）、gcj02（直接抄自高德/腾讯地图）或 none（图片世界百分比） */
  crs: string;
  /** 存在区间包络（首段起点 / 末段终点；年，可为负=公元前；null 表示未填）。
   *  多段生命时真正的窗口在 `spans`，这里只作路线、时间轴等「要一个总区间」的地方用。 */
  start: number | null;
  end: number | null;
  /** 多段生命（`存在: 45..190；220..534`）：规范化后的段表，已排序并做并集合并。
   *  单段笔记同样是长度 1 的数组；没有 `spans` 的老对象按 start/end 兜底。 */
  spans?: YearSpan[];
  /** `存在:` 这一端带「约 / 前后 / c.」——年代本身不确定，绘制与统计仍按数值走，只是别再当精确边界（2026-11-01 模糊年代） */
  fuzzyStart?: boolean;
  /** 同上，落在终点 */
  fuzzyEnd?: boolean;
  tags: string[];
  mtime: number;
  /** 笔记创建时间：栈视图/绘制的稳定序依据——改笔记不跳序（用户 2026-10-25） */
  ctime: number;
  /** 图片世界：为空表示真实地理 */
  world?: string;
  /** 图片世界内的归一化位置（0..1，相对底图） */
  px?: number;
  py?: number;
  /** 图标名（frontmatter 覆盖），空则按图层推导 */
  icon?: string;
  /** 标点级样式覆盖（frontmatter `样式:` 块）：层样式是默认，笔记覆盖层。
   *  2026-10-25 随图层面板大改新增（16/17 号样张），状态栏的样式编辑写回这里。 */
  style?: PlaceStyle;
  /** 标点预览：hover 悬停显示 / always 选中后常显；缺省不预览 */
  preview?: "hover" | "always";
  /** 显式稳定 id（frontmatter `标识:`）：写了就用它当 Place.id，
   *  旧的路径#序号收进 legacyIds，保证已有演出 p: 引用继续认得（2026-12-03 A2）。 */
  uid?: string;
  /** 坐标精度（米，frontmatter `坐标精度:`）：>0 表示「约在这一带」，
   *  渲染时按精度淡出/画范围圈；没写 = 精确点（2026-12-03 A1）。 */
  coordPrecision?: number;
  /** 坐标来源（frontmatter `坐标来源:`）：自由文本，记录自写 / 导入 / 推测（A1）。 */
  coordSource?: string;
  /** 重要度：手动 权重 > 内链数 + 体量 */
  weight: number;
  /** 记下坐标来自哪个字段，便于拖拽后精确回写 */
  source: { key: string; field: "coord" | "list"; index: number };
  /** 动画 L2：单条覆盖（动效:）；没有显式 `特效:` 时作为一条全时段效果使用 */
  fx?: PlaceFx;
  /** 特效子层（2026-12-04 A）：每条有 id / 开关 / 时间窗 / 参数，挂在点上、不进演出轨 */
  effects?: PlaceEffect[];
  /** 动画 L3：显式关键帧（关键帧:）。写了就完全接管 */
  keys?: PlaceKeyframe[];
}

/** 一条多段 `存在:` 的非法段记录（体检页定位用）。 */
export interface ExistIssue {
  /** 笔记路径 */
  path: string;
  /** 1 基段号（原文顺序） */
  index: number;
  /** 该段原文 */
  segment: string;
  reason: string;
}

/** 一个读不出来的坐标（体检页定位用；不是「没有坐标」，而是写错了）。 */
export interface PlaceCoordIssue {
  /** 笔记路径 */
  path: string;
  /** `地点:` 列表的原文项序号；顶层坐标 / 图片世界位置为 -1 */
  index: number;
  /** 原始字段值（诊断原文） */
  raw: string;
  /** 读不出两个数 / 有数但越界 / 疑似经纬颠倒（已自动按经度在前读入） */
  reason: "unparsable" | "out-of-range" | "swapped";
}

// 字段只认中文主键（2026-12-03 用户 C3：删老别名）。旧笔记里的英文别名不再解析。
export const PLACE_COORD_KEYS = ["坐标", "经纬度"];
export const PLACE_LAYER_KEYS = ["图层", "分组", "类别"];
export const PLACE_NAME_KEYS = ["名称"];
export const PLACE_HIERARCHY_KEYS = ["层级", "归属"];
export const PLACE_EXIST_KEYS = ["存在", "存续"];
export const PLACE_ICON_KEYS = ["图标"];
export const PLACE_WEIGHT_KEYS = ["权重"];
export const PLACE_PREVIEW_KEYS = ["预览"];
export const PLACE_STYLE_KEYS = ["样式"];
export const PLACE_CRS_KEYS = ["坐标系"];
export const PLACE_UID_KEYS = ["标识"];
export const PLACE_PRECISION_KEYS = ["坐标精度"];
export const PLACE_SOURCE_KEYS = ["坐标来源"];
const WORLD_KEYS = ["世界"];
const POS_KEYS = ["位置"];
const PLACES_KEYS = ["地点", "多处"];
const LAYER_KEYS = PLACE_LAYER_KEYS;
/** 单点的显示名；只作用于单地点，多地点仍以 `地点:` 列表项名为准 */
const NAME_KEYS = PLACE_NAME_KEYS;
const HIERARCHY_KEYS = PLACE_HIERARCHY_KEYS;
const EXIST_KEYS = PLACE_EXIST_KEYS;
const PLATE_KEYS = ["图版"];
/** 图注：印在图版地图下方的一句说明（2026-10-26） */
const CAPTION_KEYS = ["图注"];
/** 图号：`图版编号: 3` → 图版上用「图 3-1」「图 3-2」 */
const PLATE_NO_KEYS = ["图版编号", "图号"];
const SCOPE_KEYS = ["范围"];
const BASEMAP_KEYS = ["底图", "地图图片"];
const FALLBACK_LAYER = "未分类";

function pick(fm: Record<string, any>, keys: string[]): any {
  for (const k of keys) {
    const v = fm[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
}

/** 同时返回命中的键名，回写时要用 */
function pickWithKey(fm: Record<string, any>, keys: string[]): { key: string; value: any } | null {
  for (const k of keys) {
    const v = fm[k];
    if (v !== undefined && v !== null && v !== "") return { key: k, value: v };
  }
  return null;
}

/** 解析存在区间：1406 / 1406.. / 2019..2024 / 1406-1420 / -221..1912 / 1937-08..1937-11 */
export function parseInterval(
  v: any,
  openEndBare = false
): YearSpan {
  return parseYearRange(v, openEndBare);
}


/** 站点三态：真实地点 / 仅内联坐标 / 缺失（原文有这一站，但解析不到地点） */
export type RouteStopKind = "place" | "coord" | "missing";

/** 原文「停靠」数组的一项在内存里的只读镜像。
 *  缺失站也保留一条（带原始序号），只为显示与定位，不参与路线几何，也不回写笔记。 */
export interface RouteStopSlot {
  kind: RouteStopKind;
  /** 原文 stops 数组里的序号（0 基）；缺失站也占位，避免后面各站错位 */
  srcIndex: number;
  name: string;
  /** 原文写法（缺失站展示用） */
  raw?: string;
  date?: string;
  note?: string;
  placeId?: string;
}

/** 原文停靠全表的只读镜像：优先用索引里的 `stopSlots`（含缺失站与 srcIndex），
 *  老数据没带时按已解析站降级（序号即数组下标）。
 *  所有站点写操作都用它定位「原文第几项」，不要拿 `stops` 的数组下标去写。 */
export function routeStopSlots(route: { stops: RouteStop[]; stopSlots?: RouteStopSlot[] }): RouteStopSlot[] {
  if (route.stopSlots?.length) return route.stopSlots;
  return route.stops.map((st, i) => ({
    kind: st.kind,
    srcIndex: Number.isFinite(st.srcIndex) ? st.srcIndex : i,
    name: st.name,
    date: st.date,
    placeId: st.placeId,
  }));
}

export interface RouteStop {
  name: string;
  world?: string;
  /** 原始日期写法（展示用） */
  date?: string;
  /** 解析后的世界年（月份会落到月初） */
  year?: number | null;
  note?: string;
  lat: number;
  lng: number;
  gLat: number;
  gLng: number;
  placeId?: string;
  /** 三态标记（进 stops 的只会是 place / coord） */
  kind: RouteStopKind;
  /** 原文 stops 数组里的序号（0 基，含缺失站） */
  srcIndex: number;
}

export type RouteDash = BrushDash;
export type RouteArrow = BrushArrow;
export type { RouteArrowShape, RouteFlowMode, RouteTexture, RouteBrushSpec };

/** 线段级样式覆盖（frontmatter `线段样式:` 列表，按序对应 站i→站i+1）。
 *  缺的键回落整条路线的样式——「哪段路不一样」就只写哪段。 */
export interface RouteSegStyle {
  dash?: RouteDash;
  dashPattern?: number[];
  color?: string;
  width?: number;
  flow?: number;
  flowMode?: RouteFlowMode;
  arrow?: RouteArrow;
  arrowShape?: RouteArrowShape;
  arrowSpacing?: number;
  texture?: RouteTexture;
  taper?: number;
  opacity?: number;
  casing?: boolean;
  glow?: number;
  label?: boolean;
  stopMarks?: boolean;
}

const SEG_DASH: Record<string, RouteDash> = {
  solid: "solid", 实线: "solid",
  dashed: "dashed", 虚线: "dashed",
  dotted: "dotted", 点线: "dotted",
  dashdot: "dashdot", 点划: "dashdot", 点划线: "dashdot",
  longdash: "longdash", 长虚线: "longdash",
  sparse: "sparse", 疏虚线: "sparse", 疏点: "sparse",
  custom: "custom", 自定义: "custom", 断线: "custom",
};

function numOrUndef(v: any): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return isFinite(n) ? n : undefined;
}

function boolOrUndef(v: any): boolean | undefined {
  if (v === true || v === false) return v;
  if (v === undefined || v === null || v === "") return undefined;
  const s = String(v).trim().toLowerCase();
  if (/^(是|true|yes|开|on|1)$/.test(s)) return true;
  if (/^(否|false|no|关|off|0)$/.test(s)) return false;
  return undefined;
}

function dashPatternOf(v: any): number[] | undefined {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) && !String(v).trim()) return undefined;
  const arr = Array.isArray(v) ? v.map(Number) : String(v).split(/[\s,]+/).map(Number);
  const clean = arr.filter((n) => Number.isFinite(n) && n >= 0);
  return clean.length ? clean.map((n) => Math.min(200, n)) : undefined;
}

function arrowShapeOf(v: any): RouteArrowShape | undefined {
  const s = toStr(v).toLowerCase();
  if (!s) return undefined;
  if (/燕尾|barb/.test(s)) return "barb";
  if (/空心|open|chevron/.test(s)) return "open";
  if (/沿线|repeat/.test(s)) return "repeat";
  if (/三角|tri|箭头/.test(s)) return "tri";
  return undefined;
}

function arrowOf(v: any): RouteArrow | undefined {
  const s = toStr(v).toLowerCase();
  if (!s) return undefined;
  if (/无|none/.test(s)) return "none";
  if (/双向|both/.test(s)) return "both";
  if (/起点|start/.test(s)) return "start";
  if (/终点|end/.test(s)) return "end";
  return undefined;
}

function flowModeOf(v: any): RouteFlowMode | undefined {
  const s = toStr(v).toLowerCase();
  if (!s) return undefined;
  if (/粒子|particle/.test(s)) return "particles";
  if (/脉冲|pulse/.test(s)) return "pulse";
  if (/无|none/.test(s)) return "none";
  if (/虚线|dash/.test(s)) return "dash";
  return undefined;
}

function textureOf(v: any): RouteTexture | undefined {
  const s = toStr(v).toLowerCase();
  if (!s) return undefined;
  if (/枕木|rail/.test(s)) return "rail";
  if (/航迹|wake/.test(s)) return "wake";
  if (/足迹|foot/.test(s)) return "foot";
  if (/火星|ember|fire/.test(s)) return "ember";
  if (/无|none/.test(s)) return "none";
  return undefined;
}

/** 解析 `线段样式:` 列表（Obsidian YAML 产物）。非法键丢弃，缺键回落整条路线。 */
export function parseSegStyles(raw: unknown): RouteSegStyle[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: RouteSegStyle[] = [];
  let any = false;
  const num = (v: any, min: number, max: number) => {
    const n = numOrUndef(v);
    return n == null ? undefined : Math.max(min, Math.min(max, n));
  };
  for (const item of raw) {
    if (!item || typeof item !== "object") {
      out.push({});
      continue;
    }
    const m = item as Record<string, unknown>;
    const seg: RouteSegStyle = {};
    const dash = SEG_DASH[toStr(m["线型"] ?? m["dash"]).toLowerCase()];
    if (dash) seg.dash = dash;
    const pattern = dashPatternOf(m["线型图案"] ?? m["dashPattern"]);
    if (seg.dash === "custom") seg.dashPattern = pattern ?? [10, 4];
    else if (pattern) seg.dashPattern = pattern;
    const color = toStr(m["颜色"] ?? m["color"]);
    if (color && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) seg.color = color;
    const width = num(m["宽"] ?? m["width"] ?? m["线宽"], 0.6, 8);
    if (width != null) seg.width = width;
    const flow = num(m["流动"] ?? m["flow"], 0, 3);
    if (flow != null) seg.flow = flow;
    const flowMode = flowModeOf(m["流动方式"] ?? m["flowMode"]);
    if (flowMode) seg.flowMode = flowMode;
    const arrow = arrowOf(m["箭头"] ?? m["arrow"]);
    if (arrow) seg.arrow = arrow;
    const arrowShape = arrowShapeOf(m["箭头形状"] ?? m["arrowShape"]);
    if (arrowShape) seg.arrowShape = arrowShape;
    const spacing = num(m["箭头间距"] ?? m["arrowSpacing"], 0, 160);
    if (spacing != null) seg.arrowSpacing = spacing;
    const texture = textureOf(m["纹理"] ?? m["texture"]);
    if (texture) seg.texture = texture;
    const taper = num(m["锥度"] ?? m["taper"], 0, 0.9);
    if (taper != null) seg.taper = taper;
    const opacity = num(m["透明度"] ?? m["opacity"], 0, 1);
    if (opacity != null) seg.opacity = opacity;
    const casing = boolOrUndef(m["衬底"] ?? m["casing"]);
    if (casing != null) seg.casing = casing;
    const glow = num(m["发光"] ?? m["glow"], 0, 20);
    if (glow != null) seg.glow = glow;
    const label = boolOrUndef(m["标签"] ?? m["label"]);
    if (label != null) seg.label = label;
    const stopMarks = boolOrUndef(m["站点标记"] ?? m["stopMarks"]);
    if (stopMarks != null) seg.stopMarks = stopMarks;
    out.push(seg);
    if (Object.keys(seg).length) any = true;
  }
  return any ? out : undefined;
}

export interface FangyuRoute {
  path: string;
  title: string;
  name: string;
  /** 图片世界 id；空 = 真实地理 */
  world?: string;
  /** 显式写的颜色；没写时渲染端按「挂靠图层色 → 风格预设色」取 */
  color?: string;
  stops: RouteStop[];
  /** 有几站没解析到 */
  missing: number;
  /** 原文站点全表（含缺失站，按原始序号）；只读，用于三态徽标 */
  stopSlots?: RouteStopSlot[];
  /** 稳定路线 id（旧路线 = 笔记路径；路线册路线 = 册路径#id） */
  id: string;
  /** 路线册路径；旧单路线笔记为空 */
  bookPath?: string;
  /** 旧单路线笔记路径；路线册路线为空 */
  legacyPath?: string;
  /** 引用的路线笔刷 id */
  brushId?: string;
  /** 只记录用户显式覆盖的字段（UI 用来画继承点） */
  brushOverrides?: Partial<RouteBrushSpec>;
  /** 风格预设：行军 / 航行 / 关系 / 影响（语义兜底，不替代笔刷） */
  style: string;
  /** 曲度 0–1，0 是直线 */
  curve: number;
  dash: RouteDash;
  dashPattern?: number[];
  arrow: RouteArrow;
  arrowShape?: RouteArrowShape;
  arrowSpacing?: number;
  /** 流动速度倍数，0 = 不动 */
  flow: number;
  flowMode?: RouteFlowMode;
  texture?: RouteTexture;
  taper?: number;
  opacity?: number;
  casing?: boolean;
  glow?: number;
  label?: boolean;
  stopMarks?: boolean;
  /** 线宽 */
  width: number;
  /** 存在区间（年）：有了它，路线才跟着播放头生长 */
  start: number | null;
  end: number | null;
  /** 交战演出（`交战:`）：军队推进 + 会战冲击 + 败方消散 */
  engagements?: Engagement[];
  /** 挂靠的图层名（`挂靠:`）：路线的显隐/颜色默认跟随那个图层 */
  layer?: string;
  /** 线段级样式覆盖（`线段样式:` 列表，第 i 项 = 站 i → 站 i+1 那一段） */
  segStyles?: RouteSegStyle[];
  /** 留位：路线分叉。与 `ShowV1.routeBranches` 同形（`RouteBranchV1[]`）。
   *  形状 = 「从主线第 `fromStopIndex` 站分出去，走 `branchKey` 这条支线」；
   *  当前 frontmatter 没有对应写法，索引不解析、不校验、任何渲染与采样都不读它。 */
  routeBranches?: RouteBranchV1[];
}

export interface PlaceEntry {
  name?: string;
  /** 列表项自己的年代名字表；写了就赢过文件顶层同名字段。 */
  nameChronicle?: DatedTextTable;
  sourceChronicle?: DatedTextTable;
  coord: [number, number];
  layer?: string;
  hierarchy?: string;
  interval: YearSpan;
  /** 多段生命时该条目自己的段表（`地点:` 里也可以写 `名称 | 坐标 | 45..190；220..534`） */
  spans?: YearSpan[];
  /** 该条在 `地点:` 原文数组里的序号（**坏项也占号**）。
   *  写回、拖拽、删除都按它定位，不能用「解析成功后的压缩序号」。 */
  rawIndex?: number;
  /** 点级覆盖：写了就赢过文件顶层同名字段，没写才继承。 */
  weight?: number;
  icon?: string;
  style?: PlaceStyle;
  preview?: "always" | "hover";
  /** 条目的坐标精度/来源（A1）：覆盖文件顶层同名字段 */
  coordPrecision?: number;
  coordSource?: string;
  /** 这一条自己的坐标系解释；没写则跟文件顶层 `坐标系:`。 */
  gcj?: boolean;
}

/** 标点级样式覆盖（frontmatter `样式:` 块）。层样式是默认，笔记覆盖层——
 *  与「内容永远来自笔记」同原则，打包天然带走。
 *  键名中英双认：颜色/color、形状/shape、大小/size、描边/stroke、图标/icon、
 *  透明度/opacity、字号/labelSize。 */
export interface PlaceStyle {
  color?: string;
  shape?: "circle" | "square" | "diamond" | "triangle";
  size?: number;
  /** 层样式默认画外圈描边；false = 光板 */
  stroke?: boolean;
  icon?: string;
  /** 点级透明度 0–1：**与图层 alpha 相乘**，不是覆盖图层 */
  opacity?: number;
  /** 点级名字字号 px；未写 = 沿用权重公式（LABEL.sizeBase + sizePerWeight × 权重） */
  labelSize?: number;
  /** 点级名字开关：false = 这个点不露名字（选中/悬停仍强制出）。
   *  没写 = 沿用权重自动分配，旧笔记行为不变。 */
  showLabel?: boolean;
  /** 点级名字档位（B2）：auto 沿用权重；always 一定显示；never 永不显示；
   *  selected 仅选中/悬停显示。优先于 showLabel 与自动权重判断。 */
  labelMode?: "auto" | "always" | "never" | "selected";
  /** 点级名字浓度 0–1：乘在自动浓度之上；没写 = 不额外压淡。 */
  labelAlpha?: number;
  /** 点级偏好锚位：先试这里，撞了再按右→左→下→上兜底。 */
  labelAnchor?: "right" | "left" | "bottom" | "top";
}

const SHAPE_CN: Record<string, "circle" | "square" | "diamond" | "triangle"> = {
  圆: "circle", 圆形: "circle", circle: "circle",
  方: "square", 方形: "square", square: "square",
  菱: "diamond", 菱形: "diamond", diamond: "diamond",
  三角: "triangle", 三角形: "triangle", triangle: "triangle",
};

/** 解析 `样式:` 块（Obsidian 的 YAML 解析产物）。非法值逐键丢弃，宁可回落层默认
 *  也不渲染出怪东西；「落点/默认」= 不覆盖形状。全空返回 undefined。 */
export function parsePlaceStyle(raw: unknown): PlaceStyle | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const fm = raw as Record<string, unknown>;
  const out: PlaceStyle = {};
  const color = toStr(fm["颜色"]);
  if (color && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)) out.color = color;
  const shape = SHAPE_CN[toStr(fm["形状"]).toLowerCase()] ?? undefined;
  if (shape) out.shape = shape;
  const size = Number(fm["大小"]);
  if (isFinite(size) && size > 0) out.size = Math.max(3, Math.min(24, size));
  const stroke = fm["描边"];
  if (stroke === true || /^(是|true|开)$/i.test(String(stroke))) out.stroke = true;
  if (stroke === false || /^(否|false|关)$/i.test(String(stroke))) out.stroke = false;
  const icon = toStr(fm["图标"]);
  if (icon) out.icon = icon;
  const opacity = Number(fm["透明度"]);
  if (isFinite(opacity)) out.opacity = Math.max(0, Math.min(1, opacity));
  // 与 LABEL.sizeMin / sizeMaxPoint 同档；解析端先钳，写端也钳一次
  const label = Number(fm["字号"]);
  if (isFinite(label)) out.labelSize = Math.max(8, Math.min(24, label));
  const show = fm["显示名字"];
  if (show === true || /^(是|true|开)$/i.test(String(show))) out.showLabel = true;
  if (show === false || /^(否|false|关)$/i.test(String(show))) out.showLabel = false;
  const mode = toStr(fm["名字显示"]).trim();
  if (mode === "自动" || mode === "auto") out.labelMode = "auto";
  else if (mode === "常显" || mode === "always") out.labelMode = "always";
  else if (mode === "隐藏" || mode === "never") out.labelMode = "never";
  else if (mode === "选中" || mode === "selected") out.labelMode = "selected";
  const la = Number(fm["名字透明度"]);
  if (isFinite(la)) out.labelAlpha = Math.max(0, Math.min(1, la));
  const anchorRaw = toStr(fm["名字锚位"]).toLowerCase();
  const ANCHOR_CN: Record<string, "right" | "left" | "bottom" | "top"> = {
    右: "right", 左: "left", 下: "bottom", 上: "top",
    right: "right", left: "left", bottom: "bottom", top: "top",
  };
  const anchor = ANCHOR_CN[anchorRaw];
  if (anchor) out.labelAnchor = anchor;
  return Object.keys(out).length ? out : undefined;
}

/** 解析「地点」列表：支持 "名称 | 30.1, 111.2"、对象 {名称, 坐标, 图层}。
 *  读不出来的项单独记一下（带**原文序号**），体检页才能定位到是哪一条。 */
function parsePlaceList(v: any): {
  entries: PlaceEntry[];
  issues: Array<{ index: number; raw: string; reason: PlaceCoordIssue["reason"] }>;
} {
  const entries: PlaceEntry[] = [];
  const issues: Array<{ index: number; raw: string; reason: PlaceCoordIssue["reason"] }> = [];
  if (!Array.isArray(v)) return { entries, issues };

  for (let i = 0; i < v.length; i++) {
    const raw = v[i];
    if (raw == null) continue;

    if (typeof raw === "string") {
      const s = raw.trim();
      let name = "";
      let coordRaw = s;
      let interval: YearSpan = { start: null, end: null };
      let spans: YearSpan[] | undefined;
      let hierarchy = "";
      if (s.includes("|")) {
        const parts = s.split("|").map((x) => x.trim());
        name = parts[0];
        coordRaw = parts[1] || "";
        // 第三段可选：存在区间；第四段可选：层级
        if (parts[2]) {
          const ex = parseExistSpans(parts[2], true);
          interval = ex.envelope;
          spans = ex.spans;
        }
        if (parts[3]) hierarchy = parts[3];
      } else {
        const m = s.match(/^(.*?)[\s：:]+(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
        if (m) {
          name = m[1].trim();
          coordRaw = `${m[2]},${m[3]}`;
        }
      }
      const c = parseCoord(coordRaw);
      if (c) {
        // 能读通但第一个数超 ±90：是「经度在前」救回来的，记一条提示，解析结果照用
        if (looksSwapped(coordRaw)) issues.push({ index: i, raw: coordRaw || s, reason: "swapped" });
        entries.push({ name, coord: c, interval, spans, hierarchy: hierarchy || undefined, rawIndex: i });
      } else {
        issues.push({ index: i, raw: coordRaw || s, reason: coordIssue(coordRaw) ?? "unparsable" });
      }
      continue;
    }

    if (typeof raw === "object") {
      const coordRaw = pick(raw, PLACE_COORD_KEYS);
      const c = parseCoord(coordRaw);
      if (!c) {
        issues.push({
          index: i,
          raw: coordRaw == null ? "（未写坐标）" : String(coordRaw),
          reason: coordIssue(coordRaw) ?? "unparsable",
        });
        continue;
      }
      if (looksSwapped(coordRaw)) issues.push({ index: i, raw: String(coordRaw), reason: "swapped" });
      const styleRaw = pick(raw, PLACE_STYLE_KEYS);
      const style = typeof styleRaw === "object" && styleRaw ? parsePlaceStyle(styleRaw) : undefined;
      const weightRaw = Number(pick(raw, PLACE_WEIGHT_KEYS));
      const weight = isFinite(weightRaw) && weightRaw > 0 ? weightRaw : undefined;
      const pvRaw = toStr(pick(raw, PLACE_PREVIEW_KEYS));
      const preview = /常显/i.test(pvRaw) ? "always" : /悬停/i.test(pvRaw) ? "hover" : undefined;
      const precisionRaw = Number(pick(raw, PLACE_PRECISION_KEYS));
      const coordPrecision = isFinite(precisionRaw) && precisionRaw > 0 ? precisionRaw : undefined;
      const coordSource = toStr(pick(raw, PLACE_SOURCE_KEYS)) || undefined;
      const crsRaw = toStr(pick(raw, PLACE_CRS_KEYS));
      const gcj = /gcj|火星|高德|腾讯|amap|tencent/i.test(crsRaw) ? true : /wgs|84/i.test(crsRaw) ? false : undefined;
      const layer = pick(raw, PLACE_LAYER_KEYS);
      const ex = parseExistSpans(pick(raw, PLACE_EXIST_KEYS), true);
      entries.push({
        name: toStr(pick(raw, PLACE_NAME_KEYS)),
        nameChronicle: datedTableOf(pick(raw, ["名称沿革", "nameChronicle"])),
        sourceChronicle: datedTableOf(pick(raw, ["出处沿革", "sourceChronicle"])),
        coord: c,
        layer: layer ? toStr(layer) : undefined,
        hierarchy: toStr(pick(raw, PLACE_HIERARCHY_KEYS)) || undefined,
        interval: ex.envelope,
        spans: ex.spans,
        rawIndex: i,
        weight,
        icon: toStr(pick(raw, PLACE_ICON_KEYS)) || undefined,
        style,
        preview,
        coordPrecision,
        coordSource,
        gcj,
      });
    }
  }
  return { entries, issues };
}


export interface IndexStats {
  total: number;
  layers: { name: string; count: number }[];
  skipped: number;
  lastBuildMs: number;
}

/**
 * 路线配色按**风格族**取，不按数组下标轮询。
 *
 *  为什么不能按下标：下标法下新增/删除一条路线笔记，后面所有路线的颜色都会变——
 *  同一份资料前后两次导出的图版颜色不一致，违反「导出可复现」红线。
 *  按风格族取色：颜色只由 `风格:` 决定，增删路线不影响别人，且颜色自带语义
 *  （褐=行军、青=交通、紫=人文、灰绿=关系）。族内区分靠 dash/width/箭头，
 *  那是预设里逐项定好的。frontmatter 写了 `路线颜色:` 的永远优先。
 */
const ROUTE_STYLE_GROUP: Record<string, string> = {
  行军: "行进", 急行: "行进", 进攻: "行进", 撤退: "行进", 合围: "行进", 对峙: "行进", 补给: "行进",
  驿道: "交通", 铁路: "交通", 航线: "交通", 水路: "交通", 商路: "交通",
  迁徙: "人文", 朝圣: "人文", 巡幸: "人文", 传承: "人文",
  关系: "关系", 影响: "关系",
};
const ROUTE_GROUP_COLOR: Record<string, string> = {
  行进: "#8c6d4f", // 暖褐：陆上推进
  交通: "#5b7d8c", // 青：道路与运输
  人文: "#7d6b8c", // 紫：人口与文化流动
  关系: "#6d8c6b", // 灰绿：非实体的关联
};
/** 未知风格按「行进」兜底（与 preset 的兜底一致）。
 *  渲染端也要用（路线色 = 显式色 → 挂靠图层色 → 风格色），导出。 */
export function routeColorOf(style: string): string {
  return ROUTE_GROUP_COLOR[ROUTE_STYLE_GROUP[style] ?? "行进"];
}

export interface RoutePreset {
  curve: number;
  dash: RouteDash;
  arrow: RouteArrow;
  flow: number;
  width: number;
  /** 中文说明，用于设置面板与文档 */
  desc: string;
}

/**
 * 风格预设。四组：行进 / 交通 / 人文 / 关系。
 * 曲度越大越像大圆弧；flow 是虚线流动速度倍数。
 */
export const ROUTE_PRESETS: Record<string, RoutePreset> = {
  // —— 行进 ——
  行军: { curve: 0.18, dash: "solid", arrow: "end", flow: 0, width: 1.6, desc: "陆路推进，实线带终点箭头" },
  急行: { curve: 0.1, dash: "dashed", arrow: "end", flow: 1.6, width: 1.8, desc: "长途奔袭，虚线快流" },
  进攻: { curve: 0.06, dash: "solid", arrow: "end", flow: 0, width: 2.3, desc: "正面进攻，粗直" },
  撤退: { curve: 0.22, dash: "dashed", arrow: "start", flow: 0, width: 1.6, desc: "箭头指向起点，表示撤出" },
  合围: { curve: 0.35, dash: "solid", arrow: "both", flow: 0, width: 1.7, desc: "包抄合围，双向箭头" },
  对峙: { curve: 0.05, dash: "solid", arrow: "both", flow: 0, width: 1.3, desc: "两军对垒，短而直" },
  补给: { curve: 0.2, dash: "dashed", arrow: "end", flow: 0.8, width: 1.2, desc: "后勤线，细虚线慢流" },

  // —— 交通 ——
  驿道: { curve: 0.12, dash: "dashdot", arrow: "end", flow: 1.2, width: 1.4, desc: "传信驿路，点划线" },
  铁路: { curve: 0.08, dash: "longdash", arrow: "none", flow: 0.6, width: 1.6, desc: "铁道，长虚线无箭头" },
  航线: { curve: 0.72, dash: "dotted", arrow: "end", flow: 1.8, width: 1.4, desc: "空中航线，大弧点线" },
  水路: { curve: 0.28, dash: "solid", arrow: "none", flow: 0, width: 2, desc: "河道运河，粗实线无箭头" },
  商路: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.4, desc: "双向贸易，点线" },

  // —— 人文 ——
  迁徙: { curve: 0.55, dash: "dashed", arrow: "end", flow: 0.6, width: 2.2, desc: "人口迁移，粗弧线慢流" },
  朝圣: { curve: 0.32, dash: "sparse", arrow: "end", flow: 0.4, width: 1.5, desc: "朝圣路，稀疏长点" },
  巡幸: { curve: 0.26, dash: "dashed", arrow: "both", flow: 0, width: 1.5, desc: "往返巡游" },
  传承: { curve: 0.4, dash: "dashed", arrow: "end", flow: 0, width: 1.4, desc: "文化传播，弧线虚线" },

  // —— 关系 ——
  关系: { curve: 0.3, dash: "dotted", arrow: "both", flow: 0, width: 1.3, desc: "两地关联，点线双向" },
  影响: { curve: 0.42, dash: "dashed", arrow: "none", flow: 0, width: 1.2, desc: "影响所及，无箭头" },
};
const ROUTE_NAME_KEYS = ["路线", "route"];
const STOPS_KEYS = ["停靠", "途经", "stops", "路线点", "站点"];
/** 路线挂靠图层：写了它，路线的颜色/显隐默认跟随那个图层 */
const ROUTE_LAYER_KEYS = ["挂靠", "分组", "group", "图层", "layer"];

/** `交战:` 的解析与回写在 index/engagements.ts（编排器与索引共用同一份格式） */

export class PlaceIndex {
  /** 图数据只读接线（P0-1 第 6 步第一批）：默认关，关时代码路径与改动前完全一致。 */
  private useEarthData = false;
  /** 最近一次读到的图数据快照，写侧带去比对才能发现外部改动。 */
  earthSnapshot: EarthSnapshot | null = null;
  /** 最近一次图数据校验的结论：有 error 说明已回退笔记，状态栏据此提示一次。 */
  earthIssues: EarthIssue[] = [];
  /** 一篇笔记多个点：earth 一个 note 只能放一个点，这些点继续走笔记解析。 */
  earthMultiPointNotes: string[] = [];
  setEarthDataEnabled(on: boolean) {
    this.useEarthData = on;
  }

  places: Place[] = [];
  routes: FangyuRoute[] = [];
  /** 多段 `存在:` 里读不懂的段（裸年 / 中间段缺端 / 起止颠倒…）。
   *  只用于体检页定位提示；解析仍按「非法段丢弃、其余照常生效」处理。 */
  existIssues: ExistIssue[] = [];
  /** `坐标:` / `地点:` 里读不出来的坐标（含越界）。这些点不会上图，
   *  但必须让用户知道是哪一篇、哪一条，而不是无声消失。 */
  placeIssues: PlaceCoordIssue[] = [];
  /** 场景主控笔记的 `节奏:`；null = 没写，用默认匀速 */
  tempo: TempoData | null = null;
  tempoSource = "";
  /** 当前生效的范围（来自激活场景笔记的 `范围:`，缺省用它所在目录）；null = 全库 */
  scope: { folder: string; source: string } | null = null;
  /** 当前图志成员表；null = 旧目录 scope 兼容模式。 */
  atlas: AtlasEntry | null = null;
  /** 当前图志的图片底图世界；null = 真实地理。 */
  atlasWorld: { id: string; image: string } | null = null;
  /** 过滤前的全库地点，供范围外笔记显式导入时判断是否已有点。 */
  allPlaces: Place[] = [];
  /** 过滤前的全库路线，供图志列表显示真实路线数。 */
  allRoutes: FangyuRoute[] = [];
  /** 激活场景自带的底图世界（手绘平面图等）；null = 真实地理 */
  sceneWorld: { id: string; image: string | null; source: string } | null = null;
  /** 库里所有 `类型: 场景/故事` 的笔记，供切换用 */
  sceneNotes: Array<{
    path: string;
    name: string;
    folder: string;
    mtime: number;
    /** 场景笔记自己的 `存在:`：演出范围；没写时为空 */
    range?: { start: number; end: number } | null;
    /** 这一场自己写的幕数（旧字段，只作兼容统计） */
    acts?: number;
    /** 这一场自己的节奏（不是选举出来的那份） */
    tempo?: TempoData | null;
    /** 这一场的故事级默认调度（`调度:`） */
    schedule?: StorySchedule | null;
    /** 固定时基：1 秒 = N 年 */
    timebase?: number | null;
    /** 运镜片段（`运镜:`） */
    cameras?: CameraClip[];
    /** 故事级画面风格（`画面:`）；null/缺省 = 自动 */
    look?: StoryLook | null;
    /** 故事级声场（`声场:`）；null/缺省 = 自动 */
    sound?: StorySound | null;
    /** 文字素材（`文字:`）；旧 `节奏.幕` 在读取时已折成文字 */
    texts?: TextMaterial[];
    /** 未激活的 .fangyu 包里的故事：只列出来供切换，不参与当前图志索引 */
    inactive?: boolean;
  }> = [];
  /** 场景笔记里的 `图版:`：批量导出图版用的年份列表 */
  plateYears: number[] | null = null;
  plateSource = "";
  /** 场景笔记里的 `图注:`：印在图版地图下方的一句说明 */
  plateCaption = "";
  /** `图注:` 写成分年份对象时的表：`{184: "...", 208: "...", 默认: "..."}` */
  plateCaptions: Record<string, string> = {};
  /** 场景笔记里的 `图版编号:`：图版上标「图 3-1」「图 3-2」的章节号 */
  plateNo: number | null = null;
  /** 场景主控笔记自己的 `存在:`：全局播放时当默认入点/出点，让一场戏能自动停 */
  sceneRange: { start: number; end: number } | null = null;
  sceneSource = "";
  /** 当前激活故事的文字素材 + 默认调度（运行时按播放头取覆盖） */
  storyTexts: TextMaterial[] = [];
  storySchedule: StorySchedule | null = null;
  /** 当前激活故事的运镜片段 */
  storyCameras: CameraClip[] = [];
  /** 当前激活故事的固定时基：1 秒 = N 年；null = 走旧节奏 */
  storyTimebase: number | null = null;
  /** 当前激活故事的画面风格 / 声场覆盖；null = 自动 */
  storyLook: StoryLook | null = null;
  storySound: StorySound | null = null;
  storyPath = "";
  /** 最近一次 rebuild 的 activeScene；scheduleRebuild 续用它，避免笔记改动把图志范围打回全库 */
  private activeScenePath = "";
  private browseScopePath = "";
  private atlasIdPath = "";
  /** 场景主控笔记的 `镜头:`，已解析成世界坐标 */
  camera: CameraKey[] = [];
  cameraSource = "";
  /** 当前展示的世界（空字符串 = 真实地理） */
  activeWorld = "";
  stats: IndexStats = { total: 0, layers: [], skipped: 0, lastBuildMs: 0 };
  private timer: number | null = null;

  constructor(private app: App) {}

  async rebuild(opts: { activeScene?: string; browseScope?: string; atlasId?: string } = {}): Promise<IndexStats> {
    const activeScene = opts.activeScene ?? "";
    const browseScope = (opts.browseScope ?? "").replace(/\/$/, "");
    const atlasId = opts.atlasId ?? "";
    this.activeScenePath = activeScene;
    this.browseScopePath = browseScope;
    this.atlasIdPath = atlasId;
    const t0 = performance.now();
    const files = this.app.vault.getMarkdownFiles();
    const out: Place[] = [];

    // 反向链接数：一次遍历所有文件的内链
    const backlinks = new Map<string, number>();
    for (const f of files) {
      const c = this.app.metadataCache.getFileCache(f);
      for (const l of c?.links || []) {
        const dest = this.app.metadataCache.getFirstLinkpathDest(l.link, f.path);
        if (dest) backlinks.set(dest.path, (backlinks.get(dest.path) || 0) + 1);
      }
    }
    let curWeight = 1;
    let curIcon = "";
    let curPreview: "hover" | "always" | undefined;
    /** A2：顶层 `标识:` = 显式稳定 id；A1：坐标精度（米）/来源 */
    let curUid: string | undefined;
    let curPrecision: number | undefined;
    let curSource: string | undefined;
    /** 已用掉的 uid，重复写了不当身份用（避免两个点互相顶掉演出引用） */
    const usedUids = new Set<string>();
    const rawRoutes: Array<{
      path: string;
      title: string;
      name: string;
      stops: any[];
      world?: string;
      id?: string;
      bookPath?: string;
      legacyPath?: string;
      brushId?: string;
      style?: string;
      curve?: number;
      dash?: string;
      dashPattern?: number[];
      arrow?: string;
      arrowShape?: string;
      arrowSpacing?: number;
      flow?: number;
      flowMode?: string;
      texture?: string;
      taper?: number;
      opacity?: number;
      casing?: boolean;
      glow?: number;
      label?: boolean;
      stopMarks?: boolean;
      width?: number;
      color?: string;
      layer?: string;
      segStyles?: RouteSegStyle[];
      start?: number | null;
      end?: number | null;
      engagements?: EngagementDraft[];
    }> = [];
    let skipped = 0;
    /** 读不出来的坐标：路径 + 列表项序号 + 原文 + 原因，体检页逐条报。 */
    const coordIssues: PlaceCoordIssue[] = [];
    /** 多段 `存在:` 的非法段：路径 + 段号 + 原文，rebuild 完交给体检页。 */
    const existIssues: ExistIssue[] = [];
    const tempoCandidates: Array<{ tempo: TempoData; source: string; mtime: number; scene: boolean }> = [];
    const cameraCandidates: Array<{ keys: RawCameraKey[]; source: string; mtime: number; scene: boolean }> = [];
    const sceneCandidates: Array<{ start: number; end: number; source: string; mtime: number }> = [];
    const sceneNotes: Array<{
      path: string;
      name: string;
      folder: string;
      mtime: number;
      range?: { start: number; end: number } | null;
      acts?: number;
      tempo?: TempoData | null;
      schedule?: StorySchedule | null;
      timebase?: number | null;
      cameras?: CameraClip[];
      look?: StoryLook | null;
      sound?: StorySound | null;
      texts?: TextMaterial[];
      inactive?: boolean;
    }> = [];
    // 只浏览图志：范围先落在 browseScope；点亮故事时由故事自己的 `范围:` 覆盖
    let activeScope: { folder: string; source: string } | null = browseScope
      ? { folder: browseScope, source: "" }
      : null;
    let activeWorld: { id: string; image: string | null; source: string } | null = null;
    const plateCandidates: Array<{
      raw: any;
      range: { start: number; end: number } | null;
      source: string;
      mtime: number;
      scene: boolean;
    }> = [];
    /** 图注与图号：与 `图版:` 同一套选举规则（场景笔记优先 → 最近修改） */
    const captionCandidates: Array<{
      raw: string | Record<string, string>;
      source: string;
      mtime: number;
      scene: boolean;
    }> = [];
    const plateNoCandidates: Array<{ raw: number; source: string; mtime: number; scene: boolean }> = [];

    // 地图包是导出物/导入物：里面的副本不该和原库重复计数，
    // 但**正在使用的那个包**要正常索引，否则切不过去
    const packRootOf = (path: string): string | null => {
      const i = path.indexOf(".fangyu/");
      return i < 0 ? null : path.slice(0, i + ".fangyu".length);
    };
    // 浏览模式没有激活故事，也要让所在包参与索引，否则一熄灭演出整个包就“消失”
    const activePack =
      packRootOf(activeScene) ||
      (browseScope ? packRootOf(browseScope.replace(/\/$/, "") + "/__scope.md") : null);

    for (const file of files) {
      const pack = packRootOf(file.path);
      const cache = this.app.metadataCache.getFileCache(file);
      const fm = cache?.frontmatter;
      if (!fm) continue;
      // 文件内序号：id 只跟这篇笔记自己的字段顺序走，跟库里别的笔记无关
      let filePlaceSeq = 0;

      const tags: string[] = Array.isArray(fm.tags)
        ? fm.tags.map((t: any) => String(t))
        : fm.tag
        ? [String(fm.tag)]
        : Array.isArray(cache?.tags)
        ? cache.tags.map((t) => t.tag.replace(/^#/, ""))
        : [];

      // 坐标系：默认 WGS-84；若用户直接抄的是高德/腾讯上的坐标，本身已是 GCJ-02，不能再转
      const crsRaw = String(pick(fm, ["坐标系", "crs", "coord_system"]) || "wgs84").toLowerCase();
      const isGcj = /gcj|火星|高德|腾讯|amap|tencent/.test(crsRaw);
      const baseLayer = toStr(pick(fm, LAYER_KEYS)) || deriveLayer(tags) || FALLBACK_LAYER;
      // 单点显示名：顶层 `名称:`（多地点只在列表项里认名字，这里不掺和）
      const baseName = toStr(pick(fm, NAME_KEYS));
      // 年代名字表：文件级默认，列表项里写了同名表就覆盖这一条。
      const nameChronicle = datedTableOf(pick(fm, ["名称沿革", "nameChronicle"]));
      const sourceChronicle = datedTableOf(pick(fm, ["出处沿革", "sourceChronicle"]));
      const baseExist = parseExistSpans(pick(fm, EXIST_KEYS), true);
      const baseIv = baseExist.envelope;
      const baseSpans: YearSpan[] = baseExist.spans.length
        ? baseExist.spans
        : [{ start: baseIv.start, end: baseIv.end }];
      if (baseExist.issues.length) {
        for (const it of baseExist.issues) {
          existIssues.push({ path: file.path, index: it.index, segment: it.segment, reason: it.reason });
        }
      }
      const baseHierarchy = toStr(pick(fm, HIERARCHY_KEYS));

      // 节奏 / 镜头：只认「场景主控」笔记（类型: 场景）。
      // 没有场景笔记时，取最近修改的带该字段的笔记——不再跨文件合并，导出才能复现。
      const typeStr = toStr(pick(fm, SCENE_TYPE_KEYS));
      const isScene = /场景|故事|scene|story/i.test(typeStr);
      if (isScene) {
        const ownFolder = file.path.split("/").slice(0, -1).join("/");
        const rawScope = toStr(pick(fm, SCOPE_KEYS)).replace(/\/$/, "");
        const folder = rawScope || ownFolder;
        sceneNotes.push({
          path: file.path,
          name: toStr(pick(fm, ["名称", "name"])) || file.basename,
          folder,
          mtime: file.stat.mtime,
        });
        if (activeScene && file.path === activeScene) {
          activeScope = { folder, source: file.path };
          const w = parseSceneWorld(pick(fm, WORLD_KEYS), pick(fm, BASEMAP_KEYS));
          if (w) activeWorld = { ...w, source: file.path };
        }
      }
      // 未激活的包：故事只进「演出册 / 切换列表」，包内标点路线不混进当前图志。
      // 这样解压进来的包不激活也能看见入口，点了再走 switchScope 正式接管。
      if (pack && pack !== activePack) {
        if (isScene) {
          const entry = sceneNotes[sceneNotes.length - 1];
          if (entry && entry.path === file.path) {
            const tp0 = parseTempo(pick(fm, TEMPO_KEYS));
            entry.range = baseIv.start != null ? { start: baseIv.start, end: baseIv.end ?? baseIv.start } : null;
            entry.tempo = tp0 ?? null;
            entry.acts = tp0?.acts?.length ?? 0;
            entry.texts = parseTexts(pick(fm, TEXT_KEYS)) ?? textsFromActs(tp0?.acts);
            entry.schedule = parseSchedule(pick(fm, SCHEDULE_KEYS)) ?? null;
            entry.timebase = parseTimebase(pick(fm, TIMEBASE_KEYS));
            entry.cameras = parseCameraClips(pick(fm, CAMERA_CLIP_KEYS)) ?? [];
            entry.look = parseStoryLook(pick(fm, STORY_LOOK_KEYS));
            entry.sound = parseStorySound(pick(fm, STORY_SOUND_KEYS));
            entry.inactive = true;
          }
        }
        continue;
      }
      if (isScene && baseIv.start != null) {
        sceneCandidates.push({
          start: baseIv.start,
          end: baseIv.end ?? baseIv.start,
          source: file.path,
          mtime: file.stat.mtime,
        });
      }
      const tp = parseTempo(pick(fm, TEMPO_KEYS));
      if (tp) tempoCandidates.push({ tempo: tp, source: file.path, mtime: file.stat.mtime, scene: isScene });
      // 给演出台用：每场自己的范围/节奏/文字（选举结果只给当前激活场景用）
      if (isScene) {
        const entry = sceneNotes[sceneNotes.length - 1];
        if (entry && entry.path === file.path) {
          entry.range = baseIv.start != null ? { start: baseIv.start, end: baseIv.end ?? baseIv.start } : null;
          entry.tempo = tp ?? null;
          entry.acts = tp?.acts?.length ?? 0;
          // 文字是新模型；老笔记只有 `节奏.幕`，读时折成文字素材（写回时再摘掉旧字段）
          entry.texts = parseTexts(pick(fm, TEXT_KEYS)) ?? textsFromActs(tp?.acts);
          entry.schedule = parseSchedule(pick(fm, SCHEDULE_KEYS)) ?? null;
          entry.timebase = parseTimebase(pick(fm, TIMEBASE_KEYS));
          entry.cameras = parseCameraClips(pick(fm, CAMERA_CLIP_KEYS)) ?? [];
          entry.look = parseStoryLook(pick(fm, STORY_LOOK_KEYS));
          entry.sound = parseStorySound(pick(fm, STORY_SOUND_KEYS));
        }
      }
      const cam = parseCamera(pick(fm, CAMERA_KEYS));
      if (cam) cameraCandidates.push({ keys: cam, source: file.path, mtime: file.stat.mtime, scene: isScene });
      const plateRaw = pick(fm, PLATE_KEYS);
      if (plateRaw != null) {
        plateCandidates.push({
          raw: plateRaw,
          range:
            baseIv.start != null
              ? { start: baseIv.start, end: baseIv.end ?? baseIv.start }
              : null,
          source: file.path,
          mtime: file.stat.mtime,
          scene: isScene,
        });
      }

      const capRaw = pick(fm, CAPTION_KEYS);
      if (capRaw != null) {
        // `图注:` 支持两种写法：一句话（共用），或按年份分开的对象
        if (typeof capRaw === "object") {
          const map: Record<string, string> = {};
          for (const [k, v] of Object.entries(capRaw as Record<string, unknown>)) {
            const txt = v == null ? "" : String(v).trim();
            if (txt) map[String(k).trim()] = txt;
          }
          if (Object.keys(map).length) {
            captionCandidates.push({ raw: map, source: file.path, mtime: file.stat.mtime, scene: isScene });
          }
        } else if (String(capRaw).trim()) {
          captionCandidates.push({
            raw: String(capRaw).trim(),
            source: file.path,
            mtime: file.stat.mtime,
            scene: isScene,
          });
        }
      }
      const noRaw = pick(fm, PLATE_NO_KEYS);
      if (noRaw != null && isFinite(Number(noRaw))) {
        plateNoCandidates.push({
          raw: Number(noRaw),
          source: file.path,
          mtime: file.stat.mtime,
          scene: isScene,
        });
      }

      const fx = parseFx(pick(fm, FX_KEYS));
      // A：显式 `特效:` 列表优先；没写就回落到旧的 `动效:` 单条（渲染端再转一条全时段效果）
      const effects = parsePlaceEffects(pick(fm, ["特效"]));
      const kfs = parseKeyframes(pick(fm, KEYFRAME_KEYS));

      const manual = Number(pick(fm, PLACE_WEIGHT_KEYS));
      if (isFinite(manual) && manual > 0) curWeight = manual;
      else {
        const inl = backlinks.get(file.path) || 0;
        const kb = file.stat.size / 1024;
        curWeight = 1 + Math.log10(1 + inl) * 1.1 + Math.log10(1 + kb / 2) * 0.55;
      }
      curIcon = toStr(pick(fm, PLACE_ICON_KEYS));
      // 标点级样式覆盖块（样式:）：图标键优先于顶层「图标:」——更具体的写法赢
      const curStyle = parsePlaceStyle(pick(fm, PLACE_STYLE_KEYS));
      // 预览：`预览: 悬停|常显`（C1：起显层级已删，渲染从未使用）
      const pvRaw = toStr(pick(fm, PLACE_PREVIEW_KEYS));
      curPreview = /常显/i.test(pvRaw) ? "always" : /悬停/i.test(pvRaw) ? "hover" : undefined;
      // A2 显式稳定 id：同一库里重复写了就不当身份用，避免两个点互相顶掉引用
      const uidRaw = toStr(pick(fm, PLACE_UID_KEYS)).trim();
      curUid = uidRaw || undefined;
      // A1 坐标精度 / 来源
      const precisionRaw = Number(pick(fm, PLACE_PRECISION_KEYS));
      curPrecision = isFinite(precisionRaw) && precisionRaw > 0 ? precisionRaw : undefined;
      curSource = toStr(pick(fm, PLACE_SOURCE_KEYS)) || undefined;

      // 路线数据：路线册（一条册多线）优先；旧单路线笔记继续兼容。
      // 路线册用一个稳定的 id 做身份；旧笔记用笔记路径做 id，避免已有设置键失效。
      const bookRaw = fm["路线"];
      const mergedInto = pick(fm, ["路线已并入", "并入路线册", "routeMerged"]);
      if (isRouteBookFrontmatter(fm) && Array.isArray(bookRaw)) {
        const used = new Set<string>();
        bookRaw.forEach((item: any, idx: number) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return;
          const baseId = routeItemId(item) || `r${idx + 1}`;
          let id = baseId;
          let n = 2;
          while (used.has(id)) id = `${baseId}-${n++}`;
          used.add(id);
          const raw = routeBookItemToRaw(item, id, file.path, file.basename, idx);
          if (!raw) return;
          const exist = parseInterval(raw.exist, true);
          const explicitStart = numOrUndef(raw.start);
          const explicitEnd = numOrUndef(raw.end);
          raw.start = explicitStart ?? exist.start;
          raw.end = explicitEnd ?? exist.end;
          raw.segStyles = parseSegStyles(raw.segStyles);
          raw.engagements = parseEngagements(raw.engagements);
          raw.curve = numOrUndef(raw.curve);
          raw.dashPattern = dashPatternOf(raw.dashPattern);
          raw.arrowSpacing = numOrUndef(raw.arrowSpacing);
          raw.flow = numOrUndef(raw.flow);
          raw.taper = numOrUndef(raw.taper);
          raw.opacity = numOrUndef(raw.opacity);
          raw.glow = numOrUndef(raw.glow);
          raw.width = numOrUndef(raw.width);
          raw.casing = boolOrUndef(raw.casing);
          raw.label = boolOrUndef(raw.label);
          raw.stopMarks = boolOrUndef(raw.stopMarks);
          raw.arrow = arrowOf(raw.arrow);
          raw.arrowShape = arrowShapeOf(raw.arrowShape);
          raw.flowMode = flowModeOf(raw.flowMode);
          raw.texture = textureOf(raw.texture);
          raw.color = toStr(raw.color) || undefined;
          raw.layer = toStr(raw.layer) || undefined;
          raw.style = toStr(raw.style) || undefined;
          raw.brushId = toStr(raw.brushId) || undefined;
          rawRoutes.push(raw as any);
        });
      } else {
        const routeName = toStr(pick(fm, ROUTE_NAME_KEYS));
        const rawStops = pick(fm, STOPS_KEYS);
        if (routeName && Array.isArray(rawStops) && !mergedInto) {
          rawRoutes.push({
            path: file.path,
            title: file.basename,
            name: routeName,
            stops: rawStops,
            world: toStr(pick(fm, ["世界", "world"])) || undefined,
            id: file.path,
            legacyPath: file.path,
            segStyles: parseSegStyles(fm["线段样式"] ?? fm["segStyles"]),
            style: toStr(pick(fm, ["风格", "style"])) || undefined,
            brushId: toStr(pick(fm, ["笔刷", "brush"])) || undefined,
            curve: numOrUndef(pick(fm, ["曲度", "curve"])),
            dash: toStr(pick(fm, ["线型", "dash"])) || undefined,
            dashPattern: dashPatternOf(pick(fm, ["线型图案", "dashPattern"])),
            arrow: toStr(pick(fm, ["箭头", "arrow"])) || undefined,
            arrowShape: toStr(pick(fm, ["箭头形状", "arrowShape"])) || undefined,
            arrowSpacing: numOrUndef(pick(fm, ["箭头间距", "arrowSpacing"])),
            flow: numOrUndef(pick(fm, ["流动", "flow"])),
            flowMode: toStr(pick(fm, ["流动方式", "flowMode"])) || undefined,
            texture: toStr(pick(fm, ["纹理", "texture"])) || undefined,
            taper: numOrUndef(pick(fm, ["锥度", "taper"])),
            opacity: numOrUndef(pick(fm, ["透明度", "opacity"])),
            casing: boolOrUndef(pick(fm, ["衬底", "casing"])),
            glow: numOrUndef(pick(fm, ["发光", "glow"])),
            label: boolOrUndef(pick(fm, ["标签", "label"])),
            stopMarks: boolOrUndef(pick(fm, ["站点标记", "stopMarks"])),
            width: numOrUndef(pick(fm, ["线宽", "width"])),
            color: toStr(pick(fm, ["路线颜色", "颜色", "color"])) || undefined,
            layer: toStr(pick(fm, ROUTE_LAYER_KEYS)) || undefined,
            start: baseIv.start,
            end: baseIv.end,
            engagements: parseEngagements(pick(fm, ["交战", "engagement"])),
          });
        }
      }

      const push = (
        coord: [number, number],
        label: string,
        layer?: string,
        iv?: YearSpan,
        src?: { key: string; field: "coord" | "list"; index: number },
        hierarchy?: string,
        ivSpans?: YearSpan[],
        item?: PlaceEntry
      ) => {
        const [lat, lng] = coord;
        // 点级 `坐标系:` 赢过文件顶层：同一篇里可以混 WGS84 与高德坐标。
        const gcj = item?.gcj ?? isGcj;
        const [gLng, gLat] = gcj ? [lng, lat] : wgs84ToGcj02(lng, lat);
        // 点级样式按键覆盖文件级；图标优先级：点样式 > 点图标 > 文件样式 > 文件图标。
        const style = item?.style ? { ...curStyle, ...item.style } : curStyle;
        const icon = item?.style?.icon ?? item?.icon ?? curStyle?.icon ?? (curIcon || undefined);
        const pathId = `${file.path}#${filePlaceSeq++}`;
        // A2：显式 `标识:` 当身份；旧的路径#序号进 legacyIds，谱面老引用照常认。
        // 一篇多点时只有第一条吃到 uid，其余仍用路径#序号（uid 是「这个点」的标识）。
        const useUid = curUid && !usedUids.has(curUid) ? curUid : undefined;
        const stableId = useUid ?? pathId;
        if (useUid) usedUids.add(useUid);
        // 旧版 id 带全库计数：只做读取兼容，写回轨道时会换成 stableId
        const legacyId = `${file.path}#${out.length}`;
        const legacyIds = [...new Set([pathId, legacyId].filter((x) => x !== stableId))];
        out.push({
          id: stableId,
          uid: useUid,
          legacyIds: legacyIds.length ? legacyIds : undefined,
          path: file.path,
          title: file.basename,
          label: label || file.basename,
          // 顶层 `名称:` 只给单地点（列表项的 src.field === "list"）
          name: src?.field === "coord" && baseName ? baseName : undefined,
          nameChronicle: item?.nameChronicle ?? nameChronicle,
          sourceChronicle: item?.sourceChronicle ?? sourceChronicle,
          lat,
          lng,
          gLat,
          gLng,
          layer: layer || baseLayer,
          hierarchy: hierarchy || baseHierarchy,
          crs: gcj ? "gcj02" : "wgs84",
          start: iv ? iv.start : baseIv.start,
          end: iv ? iv.end : baseIv.end,
          spans: ivSpans && ivSpans.length ? ivSpans : iv ? [iv] : baseSpans,
          fuzzyStart: (iv ? iv.fuzzyStart : baseIv.fuzzyStart) || undefined,
          fuzzyEnd: (iv ? iv.fuzzyEnd : baseIv.fuzzyEnd) || undefined,
          tags,
          mtime: file.stat.mtime,
          ctime: file.stat.ctime,
          weight: item?.weight ?? curWeight,
          coordPrecision: item?.coordPrecision ?? curPrecision,
          coordSource: item?.coordSource ?? curSource,
          icon,
          style,
          preview: item?.preview ?? curPreview,
          fx,
          effects,
          keys: kfs,
          source: src || { key: "坐标", field: "coord", index: -1 },
        });
      };

      let any = false;

      // 图片世界：世界 + 位置
      const worldName = toStr(pick(fm, WORLD_KEYS));
      if (worldName) {
        const posRaw = pick(fm, POS_KEYS);
        const pos = parsePercentPair(posRaw);
        if (pos) {
          const [px, py] = pos;
          // 用 z=0 的世界平面当图片世界坐标系，渲染层直接复用
          out.push({
            id: `${file.path}#w`,
            path: file.path,
            title: file.basename,
            label: baseName || file.basename,
            name: baseName || undefined,
            nameChronicle,
            sourceChronicle,
            lat: worldYToLat(py * 256, 0),
            lng: worldXToLng(px * 256, 0),
            gLat: worldYToLat(py * 256, 0),
            gLng: worldXToLng(px * 256, 0),
            layer: baseLayer,
            hierarchy: baseHierarchy,
            crs: "none",
            start: baseIv.start,
            end: baseIv.end,
            spans: baseSpans,
            fuzzyStart: baseIv.fuzzyStart || undefined,
            fuzzyEnd: baseIv.fuzzyEnd || undefined,
            tags,
            mtime: file.stat.mtime,
            ctime: file.stat.ctime,
            world: worldName,
            px,
            py,
            weight: curWeight,
            coordPrecision: curPrecision,
            coordSource: curSource,
            icon: curStyle?.icon ?? (curIcon || undefined),
            style: curStyle,
            preview: curPreview,
            fx,
            effects,
            keys: kfs,
            source: { key: "位置", field: "coord", index: -1 },
          });
          any = true;
        } else {
          skipped++;
          coordIssues.push({
            path: file.path,
            index: -1,
            raw: posRaw == null ? "（未写位置）" : String(posRaw),
            reason: "unparsable",
          });
        }
      }

      // 单一坐标
      const coordHit = pickWithKey(fm, PLACE_COORD_KEYS);
      if (coordHit) {
        const coord = parseCoord(coordHit.value);
        if (coord) {
          if (looksSwapped(coordHit.value)) {
            coordIssues.push({ path: file.path, index: -1, raw: String(coordHit.value), reason: "swapped" });
          }
          push(coord, baseName, undefined, undefined, { key: coordHit.key, field: "coord", index: -1 });
          any = true;
        } else {
          skipped++;
          coordIssues.push({
            path: file.path,
            index: -1,
            raw: String(coordHit.value),
            reason: coordIssue(coordHit.value) ?? "unparsable",
          });
        }
      }

      // 多地点列表
      const listHit = pickWithKey(fm, PLACES_KEYS);
      if (listHit) {
        const parsed = parsePlaceList(listHit.value);
        parsed.entries.forEach((item, i) => {
          push(item.coord, item.name || "", item.layer, item.interval, {
            key: listHit.key,
            field: "list",
            // 原文序号：坏项也占号，写回 / 拖拽 / 删除都按它定位
            index: item.rawIndex ?? i,
          }, item.hierarchy, item.spans, item);
          any = true;
        });
        for (const it of parsed.issues) {
          skipped++;
          coordIssues.push({ path: file.path, index: it.index, raw: it.raw, reason: it.reason });
        }
      }

      if (!any) continue;
    }

    this.allPlaces = [...out];
    this.allRoutes = resolveRoutes(rawRoutes, out);
    const atlasDoc = await readAtlasDoc(this.app);
    const atlas = atlasDoc?.atlases.find((a) => a.id === atlasId && a.membershipReady) ?? null;
    this.atlas = atlas;
    this.atlasWorld = atlas?.image ? { id: atlas.image.id, image: atlas.image.path } : null;
    if (atlas?.source === "library") {
      // 系统「地球壹号」动态扫描全库，但只呈现真实地理点线。
      out.splice(0, out.length, ...out.filter((p) => !p.world));
      rawRoutes.splice(0, rawRoutes.length, ...rawRoutes.filter((r) => !r.world));
    } else if (atlas) {
      const placePaths = new Set(atlas.placePaths);
      const routePaths = new Set(atlas.routePaths);
      const world = atlas.image?.id ?? "";
      out.splice(0, out.length, ...out.filter((p) => placePaths.has(p.path) && (p.world || "") === world));
      rawRoutes.splice(
        0,
        rawRoutes.length,
        ...rawRoutes.filter((r) => routePaths.has(r.bookPath ?? r.path) && (r.world || "") === world)
      );
    } else if (activeScope) {
      const prefix = activeScope.folder + "/";
      out.splice(0, out.length, ...out.filter((p) => p.path.startsWith(prefix)));
      rawRoutes.splice(0, rawRoutes.length, ...rawRoutes.filter((r) => r.path.startsWith(prefix)));
    }
    this.scope = atlas?.source === "library" ? null : atlas
      ? { folder: atlas.defaultFolder ?? atlas.legacyScope ?? activeScope?.folder ?? "", source: "atlas" }
      : activeScope;
    this.sceneWorld = activeWorld;
    this.sceneNotes = sceneNotes;
    const activeStory = activeScene ? sceneNotes.find((x) => x.path === activeScene) ?? null : null;
    this.storyPath = activeStory?.path ?? "";
    this.storyTexts = activeStory?.texts ?? [];
    this.storySchedule = activeStory?.schedule ?? null;
    this.storyTimebase = activeStory?.timebase ?? null;
    this.storyCameras = activeStory?.cameras ?? [];
    this.storyLook = activeStory?.look ?? null;
    this.storySound = activeStory?.sound ?? null;

    // 创建序（ctime 升序）：栈视图/绘制的稳定秩——「排序从生成时就注定」，
    // 改笔记只动 mtime 不动 ctime，所以编辑不会让项跳来跳去（用户 2026-10-25）
    out.sort((a, b) => a.ctime - b.ctime || (a.path + a.id).localeCompare(b.path + b.id));
    // 图数据只读接线：只覆盖 points[] 对应的点位；文件缺失 / 解析失败一律回退笔记索引。
    // 路线 / 演出 / 故事仍走下面的旧路径，本批完全不碰写侧与笔记。
    if (this.useEarthData) {
      try {
        const earthText = await this.app.vault.adapter.read(EARTH_PATH);
        const earthStat = await this.app.vault.adapter.stat(EARTH_PATH);
        const inspected = inspectEarthText(earthText);
        this.earthIssues = inspected.issues;
        const doc = inspected.doc;
        if (doc?.points?.length && earthStat) {
          // 只有校验通过、真正拿来覆盖时才记快照；否则写侧也必须回退笔记，
          // 不然会出现「读侧用笔记、写侧改图数据」的半迁移状态。
          this.earthSnapshot = snapshotOf({ text: earthText, mtime: earthStat.mtime });
          const applied = applyEarthPoints(out, doc.points);
          out.splice(0, out.length, ...applied.places);
          this.earthMultiPointNotes = applied.multiPointNotes;
        } else {
          this.earthSnapshot = null;
          this.earthMultiPointNotes = [];
        }
      } catch {
        // 读不到就当图数据不存在，保持旧行为，不抛错、不写盘
        this.earthSnapshot = null;
        this.earthIssues = [];
        this.earthMultiPointNotes = [];
      }
    } else {
      this.earthSnapshot = null;
      this.earthIssues = [];
      this.earthMultiPointNotes = [];
    }
    this.places = out;
    // 老路线笔记体系已全面停用（2026-12-03 用户拍板）：线只认骨架（骨架 + 皮肤 + 动画）。
    // 开关放在索引这一层，下游（画布 / 图层面板 / 演出台素材 / 时间轴 / 反向引用）
    // 看到的就是「没有路线」，不必逐处打补丁。解析代码先留着——
    // 等「交战 / 带日期站点 / 线段样式」搬进骨架、确认无用后再整段删。
    this.routes = ROUTES_RETIRED ? [] : resolveRoutes(rawRoutes, out);
    this.existIssues = existIssues;
    this.placeIssues = coordIssues;

    // 场景配置的选举规则在 scene/elect.ts：带 `类型: 场景` 的优先 → 最近修改 → 路径定序
    const onlyActive = <T extends { source: string }>(arr: T[]): T[] =>
      activeScope ? arr.filter((x) => x.source === activeScope!.source) : arr;
    const scene = pickScene(
      onlyActive(tempoCandidates),
      onlyActive(cameraCandidates),
      onlyActive(sceneCandidates),
      (raw) => resolveCamera(raw, out)
    );
    this.tempo = scene.tempo;
    this.tempoSource = scene.tempoSource;
    this.camera = scene.camera;
    this.cameraSource = scene.cameraSource;
    this.sceneRange = scene.sceneRange;
    const plateBest = electPreferred(plateCandidates);
    this.plateYears = plateBest
      ? parsePlateYears(plateBest.raw, plateBest.range ?? scene.sceneRange)
      : null;
    this.plateSource = plateBest?.source ?? "";
    const capBest = electPreferred(onlyActive(captionCandidates));
    if (typeof capBest?.raw === "string") {
      this.plateCaption = capBest.raw;
      this.plateCaptions = {};
    } else if (capBest && typeof capBest.raw === "object") {
      this.plateCaption = "";
      this.plateCaptions = capBest.raw;
    } else {
      this.plateCaption = "";
      this.plateCaptions = {};
    }
    const noBest = electPreferred(onlyActive(plateNoCandidates));
    this.plateNo = noBest?.raw ?? null;
    this.sceneSource = scene.sceneSource;

    const counts = new Map<string, number>();
    for (const p of out) counts.set(p.layer, (counts.get(p.layer) || 0) + 1);

    this.stats = {
      total: out.length,
      layers: Array.from(counts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
      skipped,
      lastBuildMs: Math.round(performance.now() - t0),
    };
    return this.stats;
  }

  /** 笔记改动后延迟重建，避免频繁扫描 */
  scheduleRebuild(onDone?: () => void, delay = 150) {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      this.timer = null;
      await this.rebuild({
        activeScene: this.activeScenePath,
        browseScope: this.browseScopePath,
        atlasId: this.atlasIdPath,
      });
      onDone?.();
    }, delay);
  }

  visible(hidden: Set<string>): Place[] {
    const w = this.activeWorld;
    return this.places.filter((p) => (p.world || "") === w && !hidden.has(p.layer));
  }

  /** 图片世界的拖拽写回 */
  updateLocalWorld(p: Place, px: number, py: number) {
    p.px = px;
    p.py = py;
    p.lat = p.gLat = worldYToLat(py * 256, 0);
    p.lng = p.gLng = worldXToLng(px * 256, 0);
  }

  /** 拖拽写库后同步内存，避免等重建导致的跳回 */
  updateLocal(p: Place, lat: number, lng: number) {
    p.lat = lat;
    p.lng = lng;
    const [gLng, gLat] = p.crs === "gcj02" ? [lng, lat] : wgs84ToGcj02(lng, lat);
    p.gLng = gLng;
    p.gLat = gLat;
  }

  find(path: string): Place | undefined {
    return this.places.find((p) => p.path === path);
  }
}

/** 没填图层时，用标签猜一个（P0 的轻量规则） */
function deriveLayer(tags: string[]): string | null {
  const known = ["官方建筑", "文化场馆", "宝藏餐馆", "个人足迹", "历史事件"];
  for (const t of tags) {
    const hit = known.find((k) => t === k || t.includes(k));
    if (hit) return hit;
  }
  return null;
}

/** 原文站点的一项转成可展示文本（缺失站只用于展示/定位，不回写）。 */
export function rawStopText(raw: unknown): string {
  if (typeof raw === "string") return raw;
  if (raw && typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    for (const k of ["名称", "name", "地点", "链接", "link", "引用", "ref"]) {
      const v = o[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    try {
      return JSON.stringify(raw);
    } catch {
      return String(raw);
    }
  }
  return String(raw);
}

/** 缺站占位：保留原文与原始序号，只读。 */
export function missingStopSlot(raw: unknown, srcIndex: number): RouteStopSlot {
  const text = rawStopText(raw);
  return { kind: "missing", srcIndex, name: text.trim() || "（空站）", raw: text };
}

/** 停靠站：名字或 [[笔记引用]]，`|` 后可带日期/备注/内联坐标 */
export interface ParsedStop {
  name: string;
  date?: string;
  note?: string;
  /** `[[笔记]]` / `[[笔记#地点]]` / `[[笔记|别名]]` 引用——精确解析，不走模糊匹配 */
  ref?: { target: string; sub?: string; alias?: string };
  /** 内联坐标站（`名字 | 30.1, 111.2`）：不查索引，直接落点（地图上点空白处连线用） */
  coord?: [number, number];
  /** 图片世界内联坐标（`名字 | 31%, 67%`） */
  percent?: [number, number];
}

/** 解析 `[[...]]` 引用体：路径/名、#子地点、|别名 */
function parseWikiRef(body: string): { target: string; sub?: string; alias?: string } | null {
  const m = body.match(/^(.+?)(?:#(.+?))?(?:\|(.+))?$/);
  if (!m || !m[1]) return null;
  return { target: m[1].trim(), sub: m[2]?.trim() || undefined, alias: m[3]?.trim() || undefined };
}

function parseStop(raw: any): ParsedStop | null {
  // 字符串：`[[引用]]` | `名字`，第二段日期，第三段备注。
  // 引用是明确意图：解析失败按缺站报告，绝不做「名字像就算了」的模糊兜底
  const parseStr = (s0: string): ParsedStop | null => {
    // wikilink 先整体提出：`[[江陵|别名]]` 的 `|` 是引用语法，不能当分段符拆
    const whole = s0.trim().match(/^\[\[(.+?)\]\](?:\s*\|\s*(.*))?$/);
    if (whole) {
      const ref = parseWikiRef(whole[1]);
      if (!ref) return null;
      const rest = (whole[2] || "").split("|").map((x) => x.trim()).filter(Boolean);
      return { name: ref.alias || ref.sub || ref.target.split("/").pop() || ref.target, ref, date: rest[0] || undefined, note: rest[1] || undefined };
    }
    const parts = s0.split("|").map((x) => x.trim());
    if (!parts[0]) return null;
    // 第二段是「数字, 数字」→ 内联坐标站（不查索引）；否则按日期/备注
    const cm = parts[1]?.match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
    if (cm) return { name: parts[0], coord: [Number(cm[1]), Number(cm[2])], note: parts[2] || undefined };
    const pm = parts[1]?.match(/^(-?\d+(?:\.\d+)?)\s*%\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*%$/);
    if (pm) return { name: parts[0], percent: [Number(pm[1]) / 100, Number(pm[2]) / 100], note: parts[2] || undefined };
    return { name: parts[0], date: parts[1] || undefined, note: parts[2] || undefined };
  };
  if (typeof raw === "string") return parseStr(raw);
  if (raw && typeof raw === "object") {
    // 对象形式：链接/引用 是 wikilink；名称/地点 也可以是 wikilink（顺手兼容）
    const linkRaw = raw.链接 ?? raw.link ?? raw.引用 ?? raw.ref ?? raw.名称 ?? raw.name ?? raw.地点;
    const link = typeof linkRaw === "string" ? linkRaw.trim() : "";
    if (!link) return null;
    const parsed = parseStr(link);
    if (!parsed) return null;
    if (parsed.ref) {
      return {
        ...parsed,
        date: toStr(raw.日期 ?? raw.date) || parsed.date,
        note: toStr(raw.备注 ?? raw.note) || parsed.note,
      };
    }
    const coordRaw = toStr(raw.坐标 ?? raw.coord);
    const cm = coordRaw.match(/^(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)$/);
    if (cm) {
      return { name: link, coord: [Number(cm[1]), Number(cm[2])], date: toStr(raw.日期 ?? raw.date) || undefined, note: toStr(raw.备注 ?? raw.note) || undefined };
    }
    const pm = coordRaw.match(/^(-?\d+(?:\.\d+)?)\s*%\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*%$/);
    if (pm) {
      return { name: link, percent: [Number(pm[1]) / 100, Number(pm[2]) / 100], date: toStr(raw.日期 ?? raw.date) || undefined, note: toStr(raw.备注 ?? raw.note) || undefined };
    }
    return {
      name: link,
      date: toStr(raw.日期 ?? raw.date) || undefined,
      note: toStr(raw.备注 ?? raw.note) || undefined,
    };
  }
  return null;
}

/** 把「停靠/途经」里的名字解析到已有地点上（导出供单测：test/run7.ts）。
 *
 *  两种停靠写法，两种解析策略：
 *  - `[[笔记]]` 引用：精确解析（完整路径 / 文件名 / 去「01-」前缀名 / `#子地点`），
 *    解析不到按缺站报告——引用的意义就是「绑定那篇笔记」，模糊兜底会把错误
 *    静默掉（改名/删笔记后路线还在画，但画的是别的城市）。
 *    引用站的时刻：逐站日期 > 笔记的存在区间起点（站「在该地存在的年代」入线）。
 *  - 裸名字：照旧精确名 → 去括号 → 子串兜底（宽松，向后兼容）。 */
export function resolveRoutes(
  raws: Array<{
    path: string;
    title: string;
    name: string;
    stops: any[];
    world?: string;
    id?: string;
    bookPath?: string;
    legacyPath?: string;
    brushId?: string;
    style?: string;
    curve?: number;
    dash?: string;
    dashPattern?: number[];
    arrow?: string;
    arrowShape?: string;
    arrowSpacing?: number;
    flow?: number;
    flowMode?: string;
    texture?: string;
    taper?: number;
    opacity?: number;
    casing?: boolean;
    glow?: number;
    label?: boolean;
    stopMarks?: boolean;
    width?: number;
    color?: string;
    layer?: string;
    segStyles?: RouteSegStyle[];
    start?: number | null;
    end?: number | null;
    engagements?: EngagementDraft[];
  }>,
  places: Place[]
): FangyuRoute[] {
  const byName = new Map<string, Place>();
  const byPath = new Map<string, Place[]>();
  const byBase = new Map<string, Place[]>();
  for (const p of places) {
    if (p.label && !byName.has(p.label)) byName.set(p.label, p);
    if (!byName.has(p.title)) byName.set(p.title, p);
    const base = (p.path.replace(/\.md$/, "").split("/").pop() || "").trim();
    if (base && !byName.has(base)) byName.set(base, p);
    // 「01-北京大学」也要能用「北京大学」引用
    const bare = base.replace(/^\d+[-_.、\s]*/, "").trim();
    if (bare && !byName.has(bare)) byName.set(bare, p);
    // 引用解析用的两个索引：完整路径 / 文件名（一笔记多地点 → 多条，#子地点用）
    const noExt = p.path.replace(/\.md$/, "");
    if (!byPath.has(noExt)) byPath.set(noExt, []);
    byPath.get(noExt)!.push(p);
    for (const key of [base, bare]) {
      if (!key) continue;
      if (!byBase.has(key)) byBase.set(key, []);
      if (!byBase.get(key)!.includes(p)) byBase.get(key)!.push(p);
    }
  }

  /** `[[target]]` / `[[target#sub]]` → Place。精确匹配，失败返回 null */
  const resolveRef = (target: string, sub?: string): Place | null => {
    const candidates =
      byPath.get(target) ??
      byBase.get(target) ??
      byBase.get(target.replace(/^\d+[-_.、\s]*/, "").trim()) ??
      null;
    if (!candidates || !candidates.length) return null;
    if (sub) return candidates.find((p) => p.label === sub) ?? null;
    // 一篇多地点的笔记不带 #子地点：取权重最高那条（主地点）
    return candidates.reduce((a, b) => (b.weight > a.weight ? b : a));
  };

  const out: FangyuRoute[] = [];
  raws.forEach((r, i) => {
    const stops: RouteStop[] = [];
    const slots: RouteStopSlot[] = [];
    let missing = 0;
    for (let srcIndex = 0; srcIndex < r.stops.length; srcIndex++) {
      const raw = r.stops[srcIndex];
      const st = parseStop(raw);
      if (!st) {
        missing++;
        slots.push(missingStopSlot(raw, srcIndex));
        continue;
      }
      if (st.percent) {
        if (!r.world) {
          missing++;
          slots.push(missingStopSlot(raw, srcIndex));
          continue;
        }
        const [px, py] = st.percent;
        const lat = worldYToLat(py * 256, 0);
        const lng = worldXToLng(px * 256, 0);
        const stop: RouteStop = {
          name: st.name,
          world: r.world,
          date: st.date,
          year: st.date ? parseYearToken(st.date, false) : null,
          note: st.note,
          lat,
          lng,
          gLat: lat,
          gLng: lng,
          kind: "coord",
          srcIndex,
        };
        stops.push(stop);
        slots.push({ kind: "coord", srcIndex, name: st.name, raw: rawStopText(raw), date: st.date, note: st.note });
        continue;
      }
      // 内联坐标站：没有笔记，直接落点（WGS-84 输入，同 Place 一致转 GCJ）
      if (st.coord) {
        if (r.world) {
          missing++;
          slots.push(missingStopSlot(raw, srcIndex));
          continue;
        }
        const [gLng, gLat] = wgs84ToGcj02(st.coord[1], st.coord[0]);
        const stop: RouteStop = {
          name: st.name,
          date: st.date,
          year: st.date ? parseYearToken(st.date, false) : null,
          note: st.note,
          lat: st.coord[0],
          lng: st.coord[1],
          gLat,
          gLng,
          kind: "coord",
          srcIndex,
        };
        stops.push(stop);
        slots.push({ kind: "coord", srcIndex, name: st.name, raw: rawStopText(raw), date: st.date, note: st.note });
        continue;
      }
      let hit: Place | undefined;
      if (st.ref) {
        hit = resolveRef(st.ref.target, st.ref.sub) ?? undefined;
        if (!hit) {
          missing++;
          slots.push(missingStopSlot(raw, srcIndex));
          continue;
        }
      } else {
        const bare = st.name.replace(/[（(].*?[)）]/g, "").trim();
        hit = byName.get(st.name) || byName.get(bare);
        if (!hit) {
          // 兜底：站名是某个地点名的一部分（「秭归」→「秭归北坨隧道」），取最短的那个
          let best: Place | null = null;
          let bestLen = Infinity;
          for (const p of places) {
            for (const cand of [p.label, p.title]) {
              if (cand && cand.length > st.name.length && cand.includes(st.name) && cand.length < bestLen) {
                best = p;
                bestLen = cand.length;
              }
            }
          }
          hit = best || undefined;
        }
        if (!hit) {
          missing++;
          slots.push(missingStopSlot(raw, srcIndex));
          continue;
        }
      }
      // 引用站没写逐站日期时继承笔记的存在起点：路线时间能从笔记推导，
      // 不必每站手抄日期（显式日期仍然优先）
      const fallbackYear = st.ref && !st.date ? hit.start : null;
      const stop: RouteStop = {
        name: st.name,
        date: st.date,
        year: st.date
          ? parseYearToken(st.date, false)
          : fallbackYear != null && isFinite(fallbackYear)
            ? fallbackYear
            : null,
        note: st.note,
        lat: hit.lat,
        lng: hit.lng,
        gLat: hit.gLat,
        gLng: hit.gLng,
        placeId: hit.id,
        kind: "place",
        srcIndex,
      };
      stops.push(stop);
      slots.push({
        kind: "place",
        srcIndex,
        name: st.name,
        raw: rawStopText(raw),
        date: st.date,
        note: st.note,
        placeId: hit.id,
      });
    }
    // 有 ≥2 站才画线；但**只写 `交战:` 的路线也要保留**——它的意义全在演出上
    if (stops.length >= 2 || ((r as any).engagements?.length ?? 0) > 0) {
      const style = toStr((r as any).style) || "行军";
      const preset = ROUTE_PRESETS[style] || ROUTE_PRESETS["行军"];
      const brushId = toStr((r as any).brushId) || undefined;
      const brush = routeBrushById(brushId);
      const baseSpec: RouteBrushSpec = brush
        ? { ...ROUTE_BRUSH_DEFAULTS, ...brush.spec }
        : {
            ...ROUTE_BRUSH_DEFAULTS,
            curve: preset.curve,
            dash: preset.dash,
            arrow: preset.arrow,
            flow: preset.flow,
            width: preset.width,
            color: "auto",
            label: false,
            stopMarks: true,
          };
      const overrides: Partial<RouteBrushSpec> = {};
      const setOv = <K extends keyof RouteBrushSpec>(key: K, value: RouteBrushSpec[K] | undefined) => {
        if (value !== undefined && value !== null && value !== "") overrides[key] = value;
      };
      const dashOverride = SEG_DASH[toStr((r as any).dash).toLowerCase()];
      setOv("dash", dashOverride);
      setOv("dashPattern", dashPatternOf((r as any).dashPattern));
      setOv("curve", numOrUndef((r as any).curve));
      setOv("width", numOrUndef((r as any).width));
      setOv("flow", numOrUndef((r as any).flow));
      setOv("taper", numOrUndef((r as any).taper));
      setOv("opacity", numOrUndef((r as any).opacity));
      setOv("glow", numOrUndef((r as any).glow));
      setOv("arrowSpacing", numOrUndef((r as any).arrowSpacing));
      setOv("arrow", arrowOf((r as any).arrow));
      setOv("arrowShape", arrowShapeOf((r as any).arrowShape));
      setOv("flowMode", flowModeOf((r as any).flowMode));
      setOv("texture", textureOf((r as any).texture));
      setOv("casing", boolOrUndef((r as any).casing));
      setOv("label", boolOrUndef((r as any).label));
      setOv("stopMarks", boolOrUndef((r as any).stopMarks));
      const explicitColor = toStr((r as any).color) || undefined;
      if (explicitColor) setOv("color", explicitColor);
      const spec: RouteBrushSpec = { ...baseSpec, ...overrides };

      // 路线时间：笔记自己的「存在」优先；否则用首末站日期。
      // 只写了一站日期时，按站数补一个跨度，避免路线瞬间走完。
      const years = stops.map((s) => s.year).filter((y): y is number => y != null && isFinite(y));
      const derivedStart = years.length ? Math.min(...years) : null;
      const derivedEnd = years.length ? Math.max(...years) : null;
      let start = (r as any).start ?? derivedStart;
      let end = (r as any).end ?? derivedEnd;
      if (start != null && (end == null || end <= start)) end = start + Math.max(1, stops.length - 1);
      // 交战：把每方的站名解析成坐标（站名支持 `站名@lat,lng` 内联）
      const engagements: Engagement[] = [];
      for (const eng of (r as any).engagements ?? []) {
        const sides: EngagementSide[] = [];
        for (const side of eng.sides ?? []) {
          const path: EngagementSide["path"] = [];
          for (const stn of side.path ?? []) {
            const inline = /^(.*?)@\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)$/.exec(stn);
            if (inline) {
              const la = parseFloat(inline[2]);
              const lo = parseFloat(inline[3]);
              const [gLng, gLat] = wgs84ToGcj02(lo, la);
              path.push({ name: inline[1] || stn, lat: la, lng: lo, gLat, gLng });
              continue;
            }
            const bare = stn.replace(/[（(].*?[)）]/g, "").trim();
            // 与「途经」同一套匹配：精确 → 去括号 → 站名是某个地点名的一部分（取最短的那个）。
            // 不然「官渡」配不上「官渡之战」，整方军队会被静默丢掉
            let hit = byName.get(stn) || byName.get(bare);
            if (!hit) {
              let best: Place | null = null;
              let bestLen = Infinity;
              for (const p of places) {
                for (const cand of [p.label, p.title]) {
                  if (cand && cand.length > stn.length && cand.includes(stn) && cand.length < bestLen) {
                    best = p;
                    bestLen = cand.length;
                  }
                }
              }
              hit = best || undefined;
            }
            if (hit) {
              path.push({ name: hit.label || stn, lat: hit.lat, lng: hit.lng, gLat: hit.gLat, gLng: hit.gLng });
              continue;
            }
            // 配不上任何地点笔记时，退一步用**本路线自己的站**：内联坐标站
            // （`甲 | 34.0, 109.0`）不是地点，但战事常常就跑在这条路线的站上
            const own = stops.find((s) => s.name === stn || s.name === bare);
            if (own && Number.isFinite(own.lat) && Number.isFinite(own.lng)) {
              path.push({ name: own.name, lat: own.lat, lng: own.lng, gLat: own.gLat, gLng: own.gLng });
            }
          }
          if (path.length) sides.push({ ...side, path });
        }
        if (sides.length) {
          engagements.push({ sides, clash: Math.max(...sides.map((s) => Math.max(s.end, s.start))) });
        }
      }

      out.push({
        path: r.path,
        id: toStr((r as any).id) || r.path,
        bookPath: toStr((r as any).bookPath) || undefined,
        legacyPath: toStr((r as any).legacyPath) || undefined,
        title: r.title,
        name: r.name,
        world: toStr((r as any).world) || undefined,
        brushId,
        brushOverrides: Object.keys(overrides).length ? overrides : undefined,
        color: explicitColor,
        engagements: engagements.length ? engagements : undefined,
        stops,
        missing,
        stopSlots: slots.length ? slots : undefined,
        style,
        segStyles: (r as any).segStyles,
        curve: spec.curve,
        dash: spec.dash,
        dashPattern: spec.dashPattern,
        arrow: spec.arrow,
        arrowShape: spec.arrowShape,
        arrowSpacing: spec.arrowSpacing,
        flow: spec.flow,
        flowMode: spec.flowMode,
        texture: spec.texture,
        taper: spec.taper,
        opacity: spec.opacity,
        casing: spec.casing,
        glow: spec.glow,
        label: spec.label,
        stopMarks: spec.stopMarks,
        width: spec.width,
        start,
        end,
        layer: toStr((r as any).layer) || undefined,
      });
    }
  });
  return out;
}

/** 把镜头的「层级」解析成该层级下所有地点的包围盒中心。 */
function resolveCamera(raw: RawCameraKey[], places: Place[]): CameraKey[] {
  const out: CameraKey[] = [];
  for (const k of raw) {
    let lng = k.lng;
    let lat = k.lat;
    let zoom = k.zoom;

    if ((lng == null || lat == null) && k.hierarchy) {
      const hits = places.filter((p) => {
        const h = p.hierarchy || "";
        return h === k.hierarchy || h.startsWith(`${k.hierarchy}/`);
      });
      if (!hits.length) continue;
      let minLng = Infinity;
      let maxLng = -Infinity;
      let minLat = Infinity;
      let maxLat = -Infinity;
      for (const p of hits) {
        minLng = Math.min(minLng, p.lng);
        maxLng = Math.max(maxLng, p.lng);
        minLat = Math.min(minLat, p.lat);
        maxLat = Math.max(maxLat, p.lat);
      }
      lng = (minLng + maxLng) / 2;
      lat = (minLat + maxLat) / 2;
      if (zoom == null) {
        const span = Math.max(maxLng - minLng, (maxLat - minLat) * 1.4, 0.02);
        zoom = Math.max(3, Math.min(12, Math.log2(320 / span)));
      }
    }

    if (lng == null || lat == null) continue;
    out.push({ t: k.t, lng, lat, zoom: zoom ?? 6, ease: k.ease });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
