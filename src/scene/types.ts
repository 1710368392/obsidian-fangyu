/** 场景级数据的类型定义：动效（L2）、关键帧（L3）、节奏、镜头。
 *
 *  这一层只描述「一篇笔记想怎么演」，不含索引与渲染。S1 的 `范围:` 也会挂在这里。
 */

import type { EaseName } from "../anim/ease";
import type { AnimProps } from "../anim/track";

/** L2：写在笔记 frontmatter 的 `动效:` 下，只改这一条 */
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
