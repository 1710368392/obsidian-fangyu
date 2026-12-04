/** 场景级数据的类型定义：动效（L2）、关键帧（L3）、节奏、镜头。
 *
 *  这一层只描述「一篇笔记想怎么演」，不含索引与渲染。S1 的 `范围:` 也会挂在这里。
 */

import type { EaseName } from "../anim/ease";
import type { AnimProps } from "../anim/track";

/** 故事级画面风格覆盖；auto = 跟随全局设置/自动推断。 */
export type StoryLook = "auto" | "inkFire" | "goldStone" | "river" | "cavalry";
/** 故事级声场覆盖；auto = 跟随故事名自动推断。 */
export type StorySound = "auto" | "ink" | "fire" | "river" | "wind" | "stone";

/** L2：写在笔记 frontmatter 的 `动效:` 下，只改这一条 */
/** 标点特效子层（2026-12-04 A）：挂在点上的一条可开关、可定时段的效果。
 *  与骨架的皮肤 / 动画同构：属于点，不进演出轨；笔记 `特效:` 列表是它的真源。 */
export interface PlaceEffect {
  /** 稳定 id（同一点内唯一） */
  id: string;
  /** 显示名，缺省由原语生成 */
  name?: string;
  /** 是否生效，缺省 true */
  on?: boolean;
  /** 原语：appear / vanish / pulse / flash / motion */
  prim?: string;
  /** 生效窗口（世界年）；null = 不限 */
  start: number | null;
  end: number | null;
  /** 参数与旧 `动效:` 同一套 */
  dur?: number;
  delay?: number;
  ease?: string;
  aura?: number;
  times?: number;
  period?: number;
  lift?: number;
  scale?: number;
  stagger?: number;
}

export interface PlaceFx {
  /** 原语：appear / vanish / pulse / flash */
  prim?: string;
  /** 毫秒 */
  dur?: number;
  /** 毫秒 */
  delay?: number;
  ease?: string;
  /** 光环峰值倍率（pulse / flash） */
  aura?: number;
  /** pulse 次数 */
  times?: number;
  /** pulse 单周期毫秒 */
  period?: number;
  /** 浮现位移 px */
  lift?: number;
  /** 缩放：appear 当起始缩放，vanish 当终止缩放 */
  scale?: number;
  /** 同批错峰毫秒 */
  stagger?: number;
}

/** L3：写了 `关键帧:` 就完全接管，不再自动生成。
 *  只覆盖样式属性；位置/行进属于 motion 轨道，不放在这里。 */
export interface PlaceKeyframe {
  /** 世界年，可小数（184.6 ≈ 184 年 7 月） */
  t: number;
  ease?: string;
  props: Partial<Omit<AnimProps, "trail">>;
}

/** 场景级节奏：分段速度 + 停顿。只认一篇「场景主控」笔记，避免顺序不确定。 */
/** 一幕：把「节奏 / 镜头 / 停顿」收敛成一个章节概念。
 *
 *  2026-10-25 升级为完整分镜语法（原为纯纸色分段）：加 层/聚焦/取景/入场，
 *  播放头进入 [起,止) = 自动切幕（层显隐切换 + 入场特效 + 镜头缓动到取景）。 */
export interface Act {
  name: string;
  from: number;
  to: number;
  /** 这一幕的纸色（hex）；相邻幕之间渐变，用来给年代上色 */
  tone?: string;
  /** 分镜：这一幕上场的层。**层名优先、id 兜底**——存原文（层改名不失效，
   *  运行时用当前 settings.layers 匹配；旧幕没这字段 = 不接管显隐） */
  layers?: string[];
  /** 聚焦意图原文（`中国/湖北省` 或 `法国` 或 `法国/巴黎`）；空 = 不聚焦。
   *  存原文同理——运行时解析成 {country: NE名, admin1}（"中国"特判） */
  focusText?: string;
  /** 取景：中心（lat,lng）+ 缩放。没有 = 这幕不接管镜头 */
  view?: { lat: number; lng: number; zoom: number };
  /** 入场特效：fade（淡入上浮）/ grow（炸开弹出）/ flyin（自上飞入）/ slide（自左滑入） */
  enter?: "fade" | "grow" | "flyin" | "slide";
}

/** 文字素材：故事里的一条字幕 / 标题。
 *
 *  2026-10-28 起「幕」不再是独立对象：一个幕就是一条带调度覆盖的文字素材。
 *  文字和标点、路线一样是普通素材——有自己的区间，可在谱面上拖、放、拉长；
 *  内容/位置/样式都只是它的属性，不预设层级。 */
export interface TextMaterial {
  id: string;
  text: string;
  from: number;
  to: number;
  /** 锚定方式：屏幕坐标（0..1）或地图坐标（x=经度, y=纬度） */
  space: "screen" | "map";
  x: number;
  y: number;
  /** 字号倍率，1 = 默认 */
  size: number;
  color?: string;
  align: "left" | "center" | "right";
  /** 入场：fade 淡入 / grow 放大 / flyin 自上飞入 / slide 自左滑入 */
  enter?: "fade" | "grow" | "flyin" | "slide";
  /** 年代色调（旧幕的「色调」原样落在这里） */
  tone?: string;
  /** 以下三项是调度覆盖：写了才接管，没写就跟随故事默认 */
  layers?: string[];
  focus?: string;
  view?: { lat: number; lng: number; zoom: number };
  // ---------- 样式（画布与画布上的编辑框共用同一份排版） ----------
  /** 框宽（px @1×）：文字按它折行；不写 = 按画面宽度自动 */
  w?: number;
  /** 字体预设：图纸宋体 / 黑体 / 等宽 */
  font?: "serif" | "sans" | "mono";
  /** 字重（400 / 500 / 600 / 700）；不写 = 按字号推 */
  weight?: number;
  italic?: boolean;
  /** 行距倍数，默认 1.36 */
  lineGap?: number;
  /** 字距（px @1×），默认 0 */
  trackGap?: number;
  /** 不透明度 0..1，默认 1 */
  opacity?: number;
  /** 描边：宽度 px @1× */
  stroke?: { color: string; width: number };
  /** 阴影：模糊 px @1× + 偏移 */
  shadow?: { color: string; blur: number; x: number; y: number };
  /** 文字底衬色（半透明色块） */
  bg?: string;
}

/** 故事级默认调度：上场层 / 聚焦 / 取景。
 *  播放头进入某条文字素材时，素材自己的覆盖字段优先。 */
export interface StorySchedule {
  layers?: string[];
  focus?: string;
  view?: { lat: number; lng: number; zoom: number };
}

export interface TempoData {
  /** 基础速度：年/秒 */
  rate: number;
  segments: { from: number; to: number; rate: number }[];
  holds: { year: number; seconds: number }[];
  /** 幕（`幕:`）：有它就没必要再手抄 `分段` */
  acts: Act[];
}

/** 场景级镜头：某一年看向哪里、缩放多少。 */
export interface CameraKey {
  t: number;
  lng: number;
  lat: number;
  zoom: number;
  ease?: EaseName;
}

/** 运镜片段：普通素材，一段从起景运到止景的镜头。 */
export interface CameraView {
  lat: number;
  lng: number;
  zoom: number;
}

export interface CameraClip {
  id: string;
  name?: string;
  from: number;
  to: number;
  start: CameraView;
  end: CameraView;
  ease?: string;
}

/** 解析镜头：年 / 中心 / 层级 / 缩放 / 缓动。
 *  层级会在 places 建好后解析成包围盒中心；这里只保留原始意图。 */
export interface RawCameraKey {
  t: number;
  lng?: number;
  lat?: number;
  hierarchy?: string;
  zoom?: number;
  ease?: EaseName;
}

export interface RawCamera {
  keys: RawCameraKey[];
  source: string;
  mtime: number;
}

/** 交战演出的一方：一支军队沿路径推进，最后与另一方在某处会战 */
export interface EngagementSide {
  name: string;
  /** 途经站（已解析成坐标） */
  path: Array<{ name: string; lat: number; lng: number; gLat: number; gLng: number }>;
  /** 出发年（世界年，小数 = 月份） */
  start: number;
  /** 抵达年 */
  end: number;
  outcome?: "win" | "lose" | "draw";
  /** 兵种：骑（速度线 + 拉长兵点）/ 步（默认）/ 水（尾迹虚线） */
  kind?: "cavalry" | "infantry" | "navy";
}

/** 一场交战：多方在同一处会战（`交战:` 的一个列表项） */
export interface Engagement {
  sides: EngagementSide[];
  /** 命中年：默认取各方抵达年的最大者 */
  clash: number;
}
