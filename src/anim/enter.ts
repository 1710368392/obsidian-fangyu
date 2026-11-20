/**
 * 分镜演出层（批次③入场 / ④出场）：切幕时的实时特效。
 *
 * 与 track.ts 的世界年轨道是两套时间轴：切幕发生在「时刻」（播放或拖动跨过幕
 * 边界的那一瞬），演出跟着墙钟走，与播放头无关——所以按 ms 计算，调用方传
 * performance.now()。纯函数，mapView 与单测共用。
 *
 * 演出只上屏幕，不上导出：图版/截图（stillExport）里幕
 * 的层显隐是瞬时切换。观感可以演，数据必须可复现（R6.1 路线配色同一条规矩）。
 */

import { ease } from "../core/anim/ease";
import { clamp } from "../geo/mercator";
import type { AnimProps } from "../core/anim/track";

export type EnterFx = "fade" | "grow" | "flyin" | "slide";

/** 各入场的时长（毫秒）。退场统一短一拍——退场别拖泥带水 */
export const ENTER_DUR: Record<EnterFx, number> = {
  fade: 520,
  grow: 640,
  flyin: 700,
  slide: 700,
};

/** 出场固定走「淡出下沉」，幕语法只定义入场，出场是引擎的礼貌 */
export const EXIT_DUR = 460;

/** 同批错峰上限（毫秒）：同一幕上场的点按 id 稳定散开，不齐刷刷 */
export const ENTER_STAGGER = 150;

/** 出场全程上限（含错峰）：visiblePlaces 的隐藏豁免窗口用 */
export const EXIT_TOTAL = EXIT_DUR + ENTER_STAGGER;

/** 演出姿势：叠加到轨道采样结果上的增量 */
export interface EnterPose {
  /** 0–1 进度（错峰后的局部进度），诊断用 */
  u: number;
  opacity: number;
  scale: number;
  /** 垂直偏移 px（负向上） */
  lift: number;
  /** 水平偏移 px（slide 自左进场用） */
  dx: number;
  aura: number;
  auraAlpha: number;
}

export interface EnterSpec {
  /** 触发时刻（performance.now()） */
  at: number;
  fx: EnterFx;
}

/** 稳定错峰：同一个 id 每次一致（与 mapView 的 hashId 同式） */
export function enterStagger(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % ENTER_STAGGER;
}

/**
 * 入场姿势。返回 null = 已结束，调用方走常态渲染。
 * fade 淡入上浮 / grow 炸开（outBack 过冲 + 光环一波）/ flyin 自上飞入 / slide 自左滑入
 */
export function enterPose(spec: EnterSpec, t: number, id: string): EnterPose | null {
  const dur = ENTER_DUR[spec.fx] ?? ENTER_DUR.fade;
  const raw = (t - spec.at - enterStagger(id)) / dur;
  if (raw >= 1) return null;
  const u = clamp(raw, 0, 1);
  const pose: EnterPose = { u, opacity: 1, scale: 1, lift: 0, dx: 0, aura: 0, auraAlpha: 0 };
  switch (spec.fx) {
    case "grow": {
      const e = ease("outBack", u);
      pose.scale = 0.3 + 0.7 * e;
      pose.opacity = clamp(u * 2.2, 0, 1);
      const bell = u * (1 - u) * 4; // 0→1→0，峰在 u=0.5
      pose.aura = 3.2 * bell;
      pose.auraAlpha = 0.55 * bell;
      break;
    }
    case "flyin": {
      const e = ease("outCubic", u);
      pose.lift = -88 * (1 - e);
      pose.opacity = clamp(u * 2.5, 0, 1);
      pose.scale = 0.92 + 0.08 * e;
      break;
    }
    case "slide": {
      const e = ease("outCubic", u);
      pose.dx = -72 * (1 - e);
      pose.opacity = clamp(u * 2, 0, 1);
      break;
    }
    default: {
      const e = ease("outCubic", u);
      pose.opacity = e;
      pose.lift = -16 * (1 - e);
    }
  }
  return pose;
}

/** 演出窗口此刻是否还活着（含错峰余量）——rAF 驱动与记录清理都用它 */
export function poseLive(spec: EnterSpec | null | undefined, t: number): boolean {
  if (!spec) return false;
  return t - spec.at < (ENTER_DUR[spec.fx] ?? ENTER_DUR.fade) + ENTER_STAGGER;
}

/** 出场记录：只有触发时刻，姿势固定 */
export interface ExitSpec {
  at: number;
}

/** 出场姿势：淡出 + 缩一点 + 下沉。返回 null = 已结束 */
export function exitPose(spec: ExitSpec, t: number, id: string): EnterPose | null {
  const raw = (t - spec.at - enterStagger(id)) / EXIT_DUR;
  if (raw >= 1) return null;
  const u = clamp(raw, 0, 1);
  const e = ease("inOut", u);
  return { u, opacity: 1 - e, scale: 1 - 0.15 * e, lift: 14 * e, dx: 0, aura: 0, auraAlpha: 0 };
}

/** 出场窗口是否还活着 */
export function exitPoseLive(spec: ExitSpec | null | undefined, t: number): boolean {
  return !!spec && t - spec.at < EXIT_TOTAL;
}

/** 演出姿势乘到轨道采样结果上：opacity/scale 相乘、lift 相加、光环取强（与 blend 同哲学）。
 *  dx 不在这里——水平位移只有标记绘制关心，调用方直接改屏幕坐标 */
export function withPose(a: AnimProps, pose: EnterPose | null): AnimProps {
  if (!pose) return a;
  a.opacity *= pose.opacity;
  a.scale *= pose.scale;
  a.lift += pose.lift;
  if (pose.auraAlpha > 0) {
    a.aura = Math.max(a.aura, pose.aura);
    a.auraAlpha = Math.max(a.auraAlpha, pose.auraAlpha);
  }
  return a;
}
