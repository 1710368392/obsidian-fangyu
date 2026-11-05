/** 方舆 v1 数据格式：类型定义（本轮只做骨架，不接运行时）。
 *
 *  v1 把演出数据从故事笔记 frontmatter 搬到库里专用数据目录，
 *  但为了让旧库照常可读，所有读取都会先归一成 `UnifiedShow`：
 *  - `schemaVersion: 0` = 旧格式（故事笔记 `轨道:`，只读兼容）
 *  - `schemaVersion: 1` = 新格式（`方舆/演出/`）
 *
 *  这里只定义「数据长什么样」，不定义「谁在什么时候写」；
 *  留位字段（面、分支、嵌套轨、片段关键帧、片段区间）只保形，不消费。
 */

export type SchemaVersion = 0 | 1;

/** `素材 key` 的命名空间。p=标点，r=路线，t=文字，c=运镜。
 *  f=面（留位），b=分支（留位）。 */
export type MaterialNamespace = "p" | "r" | "t" | "c" | "f" | "b";

/** 素材 key 统一写成 `命名空间:标识`；标识内部可以再出现冒号（例如 `p:路径#序号`）。 */
export type MaterialKey = `${MaterialNamespace}:${string}`;

export const IMPLEMENTED_MATERIAL_NAMESPACES: readonly MaterialNamespace[] = ["p", "r", "t", "c"];
export const RESERVED_MATERIAL_NAMESPACES: readonly MaterialNamespace[] = ["f", "b"];

/** 世界年区间。fuzzy 标记沿用现有 `存在:` 的「约 / 前后」语义。 */
export interface RangeV1 {
  start: number | null;
  end: number | null;
  fuzzyStart?: boolean;
  fuzzyEnd?: boolean;
}

/** 时基：固定「1 秒 = N 年」。留 `mode` 是为了以后能加别的时基而不改字段名。 */
export interface TimebaseV1 {
  mode: "fixed";
  secondsPerYear: number;
}

/** 片段级逐帧关键帧：留位，不实现。`at` 是片段内的归一化位置 0..1。 */
export interface ClipKeyframeV1 {
  at: number;
  opacity?: number;
  scale?: number;
  x?: number;
  y?: number;
  easing?: string;
  extensions?: Record<string, unknown>;
}

/** 一个片段 = 一条素材在一条轨上的一次出场。
 *
 *  `range: null` 表示「继承素材自身区间」。v1 先允许写区间，但读取端本轮不消费；
 *  迁移生成的旧数据一律写 null，避免凭空造出片段区间。
 */
export interface ClipV1 {
  id: string;
  key: MaterialKey;
  range?: RangeV1 | null;
  hidden?: boolean;
  /** 留位：片段级逐帧关键帧。 */
  keyframes?: ClipKeyframeV1[];
  extensions?: Record<string, unknown>;
}

/** 一条轨道。数组顺序就是轨序（上→下）。
 *  `nested` 是留位：嵌套轨；本轮不消费、不递归渲染。 */
export interface LaneV1 {
  id: string;
  name?: string;
  clips: ClipV1[];
  hidden?: boolean;
  nested?: LaneV1[];
  extensions?: Record<string, unknown>;
}

/** 显式章节。旧格式没有这个字段，读取端归一为空数组。 */
export interface ChapterV1 {
  id: string;
  title?: string;
  range: RangeV1;
  textKey?: MaterialKey;
  laneId?: string;
  extensions?: Record<string, unknown>;
}

/** 留位：面的几何。环按外环/洞分开；不写进渲染与命中测试。 */
export interface FaceCoordV1 {
  lng: number;
  lat: number;
}

export interface FaceRingV1 {
  points: FaceCoordV1[];
}

export interface FaceGeometryV1 {
  id: string;
  key?: MaterialKey;
  name?: string;
  rings: FaceRingV1[];
  holes?: FaceRingV1[];
  extensions?: Record<string, unknown>;
}

/** 留位：路线分支。语义 = 从 `fromStopIndex` 站分出去，走 `branchKey`。 */
export interface RouteBranchV1 {
  id: string;
  routeKey: MaterialKey;
  fromStopIndex: number;
  branchKey: MaterialKey;
  label?: string;
  extensions?: Record<string, unknown>;
}

/** 点的时间表达：已支持单区间与多段；多段是真实需求，不只是留位。 */
export interface TimeSegmentV1 {
  id: string;
  range: RangeV1;
  label?: string;
}

export type LifeTimeV1 =
  | { mode: "single"; range: RangeV1 }
  | { mode: "segments"; segments: TimeSegmentV1[] };

/** AI 接口占位：只定义形状，不发请求、不写结果。 */
export interface AiNarrativeHookV1 {
  enabled: boolean;
  provider?: string;
  model?: string;
  prompt?: string;
  sourceKeys?: MaterialKey[];
  targetLaneId?: string;
}

export interface AiMusicHookV1 {
  enabled: boolean;
  provider?: string;
  model?: string;
  prompt?: string;
  mood?: string;
  targetLaneId?: string;
}

export interface AiHooksV1 {
  narrative?: AiNarrativeHookV1;
  music?: AiMusicHookV1;
}

/** 新格式：一场演出的完整数据。 */
export interface ShowV1 {
  schemaVersion: 1;
  kind: "fangyu.show";
  /** 稳定 id；文件名由它派生，不直接等于故事路径。 */
  id: string;
  /** 来源故事笔记路径；用于回溯，也用于迁移时防止重复导入。 */
  storyPath: string;
  name: string;
  /** null = 沿用插件设置里的默认时基，不把默认值写死进演出数据。 */
  timebase: TimebaseV1 | null;
  range: RangeV1 | null;
  lanes: LaneV1[];
  chapters?: ChapterV1[];
  /** 留位：面的几何。 */
  faces?: FaceGeometryV1[];
  /** 留位：路线分支。 */
  routeBranches?: RouteBranchV1[];
  /** 留位：AI 生成叙事 / 配乐接口。 */
  ai?: AiHooksV1 | null;
  /** 未消化的实验字段；读取时原样保留，不参与行为。 */
  extensions?: Record<string, unknown>;
}

/** 新格式：演出顺序的唯一权威。
 *
 *  只存「顺序 + 必要映射 + 诊断信息」，不存演出内容：
 *  - `showOrder`：顺序唯一权威；
 *  - `storyMap`：故事路径 → 演出 id，改名时更新，之后不再靠哈希重算；
 *  - `revision` / `updatedAt`：多设备诊断，不带内容。 */
export interface ShowIndexV1 {
  schemaVersion: 1;
  kind: "fangyu.show-index";
  showOrder: string[];
  /** 故事笔记路径（统一用 `/`）→ 演出 id。这是 id 持久化的落点。 */
  storyMap?: Record<string, string>;
  /** 每次写索引递增；用于发现「远端回退」或「同版本分叉」。 */
  revision?: number;
  updatedAt?: string;
  extensions?: Record<string, unknown>;
}

/** 已读到的演出文件的最小引用：只够回收 id 与做索引诊断，不含内容。 */
export interface ShowRefV1 {
  id: string;
  storyPath?: string;
}

/** 演出 id 解析结果。
 *  `suspectedOrphan` = 索引里没有该路径的映射，id 只能补算——调用方必须报告，不能静默当新演出。 */
export interface ShowIdResolution {
  id: string;
  source: "map" | "show-file" | "derived";
  suspectedOrphan: boolean;
  storyPath: string;
}

/** 旧格式的归一快照（v0）：只供迁移与兼容读取，不是磁盘文件格式。 */
export interface LegacyShowSnapshotV0 {
  schemaVersion: 0;
  storyPath: string;
  name: string;
  order: number | null;
  timebaseSecondsPerYear: number | null;
  range: RangeV1 | null;
  /** 故事笔记 `轨道:` 的原始二维结构（空轨保留）。 */
  lanes: string[][];
}

/** 新旧格式统一后的内存模型。读取端只看这个，不关心来源。 */
export interface UnifiedShow {
  schemaVersion: SchemaVersion;
  sourceFormat: "legacy" | "v1";
  id: string;
  storyPath: string;
  name: string;
  order: number | null;
  timebase: TimebaseV1 | null;
  range: RangeV1 | null;
  lanes: LaneV1[];
  chapters: ChapterV1[];
  faces: FaceGeometryV1[];
  routeBranches: RouteBranchV1[];
  ai: AiHooksV1 | null;
  /** v1 未消化的实验字段；旧格式为空。读取端原样保留，不参与行为。 */
  extensions?: Record<string, unknown>;
}

/** 数据目录（相对库根）。用户侧不暴露为笔记。 */
export const SHOW_DATA_DIR = "方舆/演出";
export const SHOW_INDEX_PATH = `${SHOW_DATA_DIR}/index.json`;

/** 单场演出文件路径：id 经过 URL 编码，避免 `/`、空格和中文直接进文件名。 */
export function showFileRelPath(id: string): string {
  return `${SHOW_DATA_DIR}/${encodeURIComponent(id)}.json`;
}

/** 把多段生命折平成区间数组；单段也返回一项，方便后续统一消费。 */
export function lifeTimeSegments(t: LifeTimeV1): RangeV1[] {
  return t.mode === "single" ? [t.range] : t.segments.map((s) => s.range);
}
