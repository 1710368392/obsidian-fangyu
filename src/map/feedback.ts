/** 标点交互反馈的两条渐变轨（悬停 / 按下）。
 *
 *  为什么不是 CSS：画布上的标记每帧重画，CSS 管不到它；`AnimProps` 那七个通道是给
 *  演出用的（存在/强调/位移），拿它做鼠标反馈会把演出数据和交互状态混成一份。
 *  所以这里单独一条轨：**只有 id 与 0..1 进度**，画什么由 `markerSpec.FEEDBACK` 决定。
 *
 *  进快出慢（`FEEDBACK_MS`）：划过一排点时，淡出比淡入慢一点才不闪。
 *  没有东西在动就停 rAF——空转是这个项目明确要防的（2026-10-25 卡死根因那一类）。
 */
import { FEEDBACK_MS, type FeedbackLevel } from "./markerSpec";

export interface FeedbackTrack {
  hover: number;
  press: number;
}

const IDLE: FeedbackTrack = { hover: 0, press: 0 };

export class MarkerFeedback {
  level: FeedbackLevel = "subtle";
  hoverId: string | null = null;
  pressId: string | null = null;
  private hover = new Map<string, number>();
  private press = new Map<string, number>();
  private raf = 0;
  private last = 0;

  constructor(private readonly onFrame: () => void) {}

  /** 关掉反馈档时把已有进度一次抹平，别留半截环 */
  setLevel(next: FeedbackLevel): void {
    this.level = next;
    if (next === "off") {
      this.hoverId = null;
      this.pressId = null;
      this.hover.clear();
      this.press.clear();
      this.stop();
    }
  }

  setHover(id: string | null): void {
    const next = this.level === "off" ? null : id;
    if (this.hoverId === next) return;
    this.hoverId = next;
    this.kick();
  }

  setPress(id: string | null): void {
    const next = this.level === "off" ? null : id;
    if (this.pressId === next) return;
    this.pressId = next;
    this.kick();
  }

  /** 谁也不在反馈态里（渲染侧可以完全跳过这条计算） */
  get quiet(): boolean {
    return !this.hoverId && !this.pressId && this.hover.size === 0 && this.press.size === 0;
  }

  of(id: string): FeedbackTrack {
    if (this.quiet) return IDLE;
    return { hover: this.hover.get(id) ?? 0, press: this.press.get(id) ?? 0 };
  }

  /** 一帧一帧把进度推向目标；返回是否还在动 */
  advance(dt: number): boolean {
    const rising = dt / FEEDBACK_MS.in;
    const falling = dt / FEEDBACK_MS.out;
    const step = (map: Map<string, number>, target: string | null): boolean => {
      let moving = false;
      if (target && (map.get(target) ?? 0) < 1) {
        const v = Math.min(1, (map.get(target) ?? 0) + rising);
        map.set(target, v);
        if (v < 1) moving = true;
      }
      for (const [id, v] of map) {
        if (id === target) continue;
        const nv = v - falling;
        if (nv <= 0) map.delete(id);
        else {
          map.set(id, nv);
          moving = true;
        }
      }
      return moving;
    };
    const hm = step(this.hover, this.hoverId);
    const pm = step(this.press, this.pressId);
    return hm || pm;
  }

  private kick(): void {
    if (this.raf || this.level === "off") return;
    this.last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.max(1, now - this.last);
      this.last = now;
      const moving = this.advance(dt);
      this.onFrame();
      if (moving || this.hoverId || this.pressId) this.raf = requestAnimationFrame(tick);
      else {
        this.raf = 0;
        this.onFrame();
      }
    };
    this.raf = requestAnimationFrame(tick);
  }

  private stop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  /** 视图销毁时必须调，否则 rAF 会拽着已离屏的视图不放 */
  dispose(): void {
    this.stop();
    this.hover.clear();
    this.press.clear();
  }
}
