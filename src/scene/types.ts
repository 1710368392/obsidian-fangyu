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
export interface TempoData {
  /** 基础速度：年/秒 */
  rate: number;
  segments: { from: number; to: number; rate: number }[];
  holds: { year: number; seconds: number }[];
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
