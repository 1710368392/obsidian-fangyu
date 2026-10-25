/**
 * 屏幕坐标主轴约束（M2/M5 · 手感层）。
 *
 * 拖标记时按住 Shift，把位移锁到水平或垂直主轴——PS / Figma 里的老习惯：
 * 想把一个点挪到正东边，不希望手一抖偏出半度。
 *
 * 两个设计取舍（都是被手感逼出来的）：
 *  1. **基准用「标点中心的屏幕坐标」**，不用鼠标按下点。手指常压在图钉边缘，
 *     拿边缘当基准，一按 Shift 点会先跳一下。
 *  2. **轴带滞回**（1.5×）：没有滞回时，位移在 45° 附近抖动会让轴每帧来回切，
 *     拖起来像抽筋。已锁水平后，纵向要明显更大（1.5 倍）才允许切到垂直。
 *     这也让「拖到一半按下 Shift」立刻有稳定结果，而不是先猜一下方向。
 *
 * 纯函数，不碰 DOM —— 便于单测（test/run16.ts）。
 */

export type ConstrainAxis = "h" | "v" | null;

export interface AxisConstraint {
  x: number;
  y: number;
  /** 锁定到的轴：h 水平 / v 垂直 */
  axis: ConstrainAxis;
}

/** 换轴的门槛倍数：纵向位移要超过横向 1.5 倍才从水平切到垂直（反之亦然） */
export const AXIS_HYSTERESIS = 1.5;

/**
 * 把 target 相对 origin 的位移约束到主轴。
 * @param origin 拖拽起点（**鼠标按下的位置**，不是标点中心——图钉图形在针尖上方，
 *               拿标点中心当基准，一按住就带着几十像素的垂直偏移，轴会判反）
 * @param target 当前鼠标位置
 * @param prev   上一次锁定的轴；传 null 表示首次判定
 * @param deadzone 起手死区（像素）：首次判定时位移小于它就不锁轴，
 *                 直接返回 target 原样。手抖 1–2px 就把轴锁死，后面要拖很远才能改，
 *                 手感会变成「卡住 → 猛一下跳过去」。
 */
export function constrainToAxis(
  origin: { x: number; y: number },
  target: { x: number; y: number },
  prev: ConstrainAxis = null,
  deadzone = 0
): AxisConstraint {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);

  // 死区只在「还没定过轴」时生效：已经锁了轴就别松，
  // 否则把鼠标拉回起点附近会让标记重新自由飘一下。
  if (prev === null && deadzone > 0 && ax < deadzone && ay < deadzone) {
    return { x: target.x, y: target.y, axis: null };
  }

  let axis: ConstrainAxis;
  if (prev === "h") {
    axis = ay > ax * AXIS_HYSTERESIS ? "v" : "h";
  } else if (prev === "v") {
    axis = ax > ay * AXIS_HYSTERESIS ? "h" : "v";
  } else {
    axis = ax >= ay ? "h" : "v";
  }

  return axis === "h"
    ? { x: target.x, y: origin.y, axis: "h" }
    : { x: origin.x, y: target.y, axis: "v" };
}

/** 起手死区默认值（像素）。小于它不锁轴，标记老老实实跟手。 */
export const AXIS_DEADZONE = 5;
