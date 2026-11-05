/** 路线「流动」特效的常驻刷新门控（纯函数，便于单测）。
 *
 *  事故形态：只要索引里存在一条 `flow > 0` 的路线，视图就起一个永不停止的 rAF，
 *  每帧重投影、重建折线并整图重绘——不管那条线是否被图层/行级眼睛藏起来、
 *  是否被演出接管到别的场次、是否早已滚出视口、标签页是否还在前台。
 *  这是地图里最大的一笔无谓开销。
 *
 *  这里只回答两件事：这一次循环该不该跑（`flowShouldRun`）、
 *  一帧该把相位推进多少（`advanceFlowPhase`）。
 *  判定输入里的 `hidden` 由视图的 routeHidden 统一给出——图层隐藏、行级隐藏、
 *  演出接管不在本场、范围过滤都已经在里面，避免两套口径漂移。
 */

export interface FlowRouteState {
  /** 流动速度倍数；0 = 这条线不流动 */
  flow: number;
  /** 当前是否被藏起来（图层隐藏 / 行级隐藏 / 演出接管不在本场 / 范围过滤） */
  hidden: boolean;
  /** 投影后的包围盒是否与画布相交（允许少量边距，不要求精确裁剪） */
  onScreen: boolean;
}

export interface FlowViewState {
  /** 画布当前可见：容器在文档里、标签页在前台、窗口有焦点 */
  active: boolean;
  /** 明确暂停（如逐帧导出由导出器自己推进相位） */
  paused: boolean;
}

/** 每秒相位推进量。旧版是「每帧 +0.55」，按 60Hz 折算 = 33/秒；
 *  改成按真实时间推进后，60Hz 下的观感与旧版一致，换高刷屏也不会加速。 */
export const FLOW_PHASE_PER_SEC = 33;

/** 单帧最多推进的毫秒数。卡顿/长帧之后不追帧，避免相位一下子跳一大步。 */
export const FLOW_MAX_STEP_MS = 100;

/** 处（视觉上）会流动的路线至少一条，且画布可见、未暂停 → 才值得跑循环。 */
export function flowShouldRun(routes: FlowRouteState[], view: FlowViewState): boolean {
  if (!view.active || view.paused) return false;
  return routes.some((r) => r.flow > 0 && !r.hidden && r.onScreen);
}

/** 按真实经过时间推进相位（0..3600 循环）。与帧率无关：
 *  同一个总时长拆成 1 帧 / 2 帧 / 4 帧，结果一致（每步都不超过上限时）。 */
export function advanceFlowPhase(phase: number, dtMs: number): number {
  if (!Number.isFinite(dtMs) || dtMs <= 0) return phase;
  const dt = Math.min(dtMs, FLOW_MAX_STEP_MS);
  return (phase + (dt * FLOW_PHASE_PER_SEC) / 1000) % 3600;
}

/** 投影点包围盒是否与画布相交（margin 给虚线/辉光留一点余量，不做精确裁剪）。 */
export function bboxOnScreen(
  pts: ReadonlyArray<{ x: number; y: number }>,
  w: number,
  h: number,
  margin = 32
): boolean {
  if (!pts.length) return false;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return maxX >= -margin && minX <= w + margin && maxY >= -margin && minY <= h + margin;
}
