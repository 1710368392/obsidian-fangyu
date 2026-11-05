/**
 * 拖拽后的「尾巴点击」守卫。
 *
 * 背景：拖动谱面条 / 故事板卡片时，浏览器在 pointerup 之后还会补发一个 click。
 * 那个 click 落在松手位置上，会被当成一次真实点击（例如重新选中条目）。
 * 旧写法是一个全局布尔量 `suppressClick`：拖动一开始就置位，等下一次 click 清掉；
 * 它和「这次 click 属于哪一次交互」无关——如果这次拖动的尾巴 click 没送到
 * （松手点在面板外、渲染把目标节点换掉等），标记就一直挂着，把用户下一次
 * 真正的点击（例如「恢复跟随笔记」）当成尾巴吞掉。
 *
 * 这里的判据是「这一次指针手势到底拖没拖」：
 *   1. 一次 pointerdown 开始一轮手势，记下起点；
 *   2. 手势期间任一轴位移 ≥ DRAG_SLOP_PX 才算拖动；
 *   3. 松手时只有真拖动才留下一枚尾巴（松手位置 + 时间）；
 *   4. 随后的 click 必须同时对上位置与时间才被吞，且只吞一次；
 *   5. 下一次 pointerdown 直接清掉上一轮的尾巴——拖完再点按钮，点的上。
 */

/** 拖动起手阈值：沿用谱面条（startBarDrag）、时间条两端（startBoardSpan）、
 *  关键帧（startKfDrag）已有的 2px 判定；故事板卡片的 7px 是卡片自身的迟滞，
 *  与「这次是不是拖动」这套共享判据无关，指针位移本身早就超过 2px。
 *  任一轴达到 2px 就算拖动：竖直换轨的拖动 dx≈0，不能只看横轴。 */
export const DRAG_SLOP_PX = 2;

/** 尾巴 click 的时间窗：浏览器在同一次 pointerup 的同一个任务里补发 click，
 *  正常远小于 100ms；留到 400ms 只是给慢机器/合成事件兜底。
 *  位置核对才是主判据（见下），所以这个时间窗放宽不会误吞后来的点击。 */
export const TAIL_CLICK_MS = 400;

/** 尾巴 click 的位置容差：click 与 pointerup 用的是同一坐标，正常 0px；
 *  留 4px 吸收高 DPI 下的取整误差。用户点别的按钮，坐标必然差得远。 */
export const TAIL_CLICK_SLOP_PX = 4;

export interface PointerSpot {
  clientX: number;
  clientY: number;
}

export class DragClickGuard {
  private tracking = false;
  private x0 = 0;
  private y0 = 0;
  private armed = false;
  private tail: { x: number; y: number; t: number } | null = null;
  private readonly now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  /** pointerdown：新的一次按下 = 上一轮拖动的尾巴已经过时 */
  begin(ev: PointerSpot): void {
    this.tail = null;
    this.tracking = true;
    this.x0 = ev.clientX;
    this.y0 = ev.clientY;
    this.armed = false;
  }

  /** pointermove：位移达到阈值就把这一轮记成「拖动」 */
  move(ev: PointerSpot): void {
    if (!this.tracking || this.armed) return;
    if (Math.abs(ev.clientX - this.x0) < DRAG_SLOP_PX && Math.abs(ev.clientY - this.y0) < DRAG_SLOP_PX) return;
    this.armed = true;
  }

  /** 交互已经明确按拖动处理（例如演出册长按 340ms 进入排序）：不必再等位移 */
  arm(): void {
    if (this.tracking) this.armed = true;
  }

  /** pointerup：真拖动才留下一枚尾巴 click，等 onClick 来核销 */
  end(ev: PointerSpot): void {
    if (!this.tracking) return;
    this.tracking = false;
    if (this.armed) this.tail = { x: ev.clientX, y: ev.clientY, t: this.now() };
    this.armed = false;
  }

  /** pointercancel / 手势被别处接管：不留下尾巴 */
  cancel(): void {
    this.tracking = false;
    this.armed = false;
    this.tail = null;
  }

  /** onClick 入口：这次 click 是不是刚松手那次拖动的尾巴 */
  consume(ev: PointerSpot): boolean {
    const tail = this.tail;
    if (!tail) return false;
    this.tail = null;
    if (Math.hypot(ev.clientX - tail.x, ev.clientY - tail.y) > TAIL_CLICK_SLOP_PX) return false;
    return this.now() - tail.t <= TAIL_CLICK_MS;
  }

  /** 诊断 / 测试用：现在是否挂着一枚待核销的尾巴 */
  get pending(): boolean {
    return !!this.tail;
  }
}
