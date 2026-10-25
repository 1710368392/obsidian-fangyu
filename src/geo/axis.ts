/**
 * 拖拽的直线约束（M2/M5 · 手感层）。
 *
 * **模型：从标点原位出发的一条射线。**
 * 拖拽时标记位置 = 标点原位 + 鼠标位移；按 Shift 把位移投影到一条射线上，
 * 射线角度吸附到 45° 的整数倍（8 向）。抓取偏移全程不变，按下那一刻标记不动。
 *
 * 走过的两个坑（都在 2026-10-26 被用户实测打回）：
 *  1. 约束线绑在**标点中心的投影**上 → 位移里混进图钉高度差，方向判反；
 *  2. 改成绑**鼠标按下点** → 等于在按下处造了个十字路口，标记只能贴那条线滑，
 *     而且它的原位跟那条线不重合，一按 Shift 先跳过去。用户原话：
 *     「只允许图标接下来的位置出现在这个十字路口的位置上，而不是真正的直线移动」。
 *
 * 所以现在是「射线」而不是「两根轴」：任何方向都能走直线，不只是横和竖。
 *
 * 纯函数，不碰 DOM —— 便于单测（test/run16.ts）。
 */

/** 射线角度（弧度）；null = 还没定向（死区内或未按 Shift） */
export type RayAngle = number | null;

export interface RayConstraint {
  x: number;
  y: number;
  /** 本次锁定的射线角度；null 表示这一帧没有约束（目标点原样返回） */
  angle: RayAngle;
}

/** 起手死区默认值（像素）。小于它不锁方向，标记老实跟手。 */
export const AXIS_DEADZONE = 5;

/** 8 向：45° = π/4 */
const STEP = Math.PI / 4;

/** 把位移方向吸附到最近的 45° 整数倍（8 向） */
export function snapTo8(dx: number, dy: number): number {
  return Math.round(Math.atan2(dy, dx) / STEP) * STEP;
}

/** 角度转人能读的字：水平 / 垂直 / 45° / 135° … */
export function angleLabel(angle: number): string {
  const deg = (((angle * 180) / Math.PI) % 360 + 360) % 360;
  if (Math.abs(deg) < 0.01 || Math.abs(deg - 180) < 0.01) return "水平";
  if (Math.abs(deg - 90) < 0.01 || Math.abs(deg - 270) < 0.01) return "垂直";
  return `${Math.round(deg)}°`;
}

/**
 * 把 target 相对 origin 的位移投影到 8 向射线上。
 *
 * @param origin 拖拽起点的屏幕坐标（插件里传标点原位）
 * @param target 当前鼠标位置
 * @param prevAngle 本次拖拽已锁定的角度；null = 首次判定
 * @param deadzone 起手死区：首次判定时位移小于它就不锁方向（避免手抖 2px 就把角度定死）
 *
 * 一旦定向，本次拖拽内**不再改角度**——想换方向就松开 Shift 重按。
 * 这条比「实时跟随鼠标方向」更好用：斜着拖到 45° 附近时不会左右乱跳。
 */
export function constrainToRay(
  origin: { x: number; y: number },
  target: { x: number; y: number },
  prevAngle: RayAngle = null,
  deadzone = 0
): RayConstraint {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;

  // 死区只在「还没定向」时生效：已经锁了射线就别松，
  // 否则把鼠标拉回起点附近会让标记重新自由飘一下。
  if (prevAngle === null && deadzone > 0 && Math.hypot(dx, dy) < deadzone) {
    return { x: target.x, y: target.y, angle: null };
  }

  const angle = prevAngle ?? snapTo8(dx, dy);
  // 投影到射线上：只保留沿射线的分量，垂直分量丢掉 → 标记严格走在一条直线上
  const proj = dx * Math.cos(angle) + dy * Math.sin(angle);
  return {
    x: origin.x + proj * Math.cos(angle),
    y: origin.y + proj * Math.sin(angle),
    angle,
  };
}
