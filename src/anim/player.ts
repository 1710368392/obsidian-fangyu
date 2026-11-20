import { TimeMap } from "../core/anim/timeMap";

export type PlayerState = {
  year: number;
  playing: boolean;
  /** 播放进度 0–1（按播放秒算，含停顿，和年代不是线性关系） */
  progress: number;
};

/**
 * 统一播放头。
 *
 * 所有动画（地点出现/消失、路线行进、事件脉冲）都读同一个 playhead，
 * 不再各自开 rAF——这样拖动时间轴时整幅画面是同一个时刻的切片。
 *
 * 精度：播放秒由锚点算出 `play = play0 + (now - t0)/1000 * speed`，
 * 不做 `t += dt` 累加，长时间播放不会漂移。
 */
export class Player {
  map: TimeMap;
  /** 当前世界年 */
  year: number;
  playing = false;
  /** 倍速：0.25 / 0.5 / 1 / 2 / 4 / 8 */
  speed = 1;
  loop = false;
  /** 入点/出点（世界年），null = 不限 */
  inPoint: number | null = null;
  outPoint: number | null = null;

  /** 降低动效：所有时长归零，只做状态切换 */
  reduced = false;
  /** 性能降级：连续低帧率时关光环、关错峰 */
  degraded = false;

  onFrame?: (s: PlayerState) => void;

  private raf = 0;
  private anchorPlay = 0;
  private anchorMs = 0;
  private lastMs = 0;
  private lowFrames = 0;
  private lowSince = 0;

  constructor(map: TimeMap, year?: number) {
    this.map = map;
    this.year = year ?? map.min;
    this.detectReduced();
  }

  private detectReduced() {
    try {
      const m = window.matchMedia?.("(prefers-reduced-motion: reduce)");
      this.reduced = !!m?.matches;
    } catch {
      this.reduced = false;
    }
  }

  setMap(map: TimeMap) {
    const wasPlaying = this.playing;
    this.pause();
    this.map = map;
    this.year = this.clampYear(this.year);
    this.reanchor();
    if (wasPlaying) this.play();
    this.emit();
  }

  private lo(): number {
    return this.inPoint ?? this.map.min;
  }
  private hi(): number {
    return this.outPoint ?? this.map.max;
  }

  private clampYear(y: number): number {
    const lo = this.lo();
    const hi = this.hi();
    return Math.min(hi, Math.max(lo, y));
  }

  private reanchor() {
    this.anchorPlay = this.map.playAt(this.year);
    this.anchorMs = performance.now();
    this.lastMs = this.anchorMs;
  }

  seek(year: number, silent = false) {
    this.year = this.clampYear(year);
    if (this.playing) this.reanchor();
    if (!silent) this.emit();
  }

  /** 步进：delta 为世界年，可小数（0.1 = 约一个月） */
  step(delta: number) {
    this.pause();
    this.seek(Math.round((this.year + delta) * 100) / 100);
  }

  play() {
    if (this.playing) return;
    // 停在出点上再按播放 → 从头（入点）开始
    if (this.year >= this.hi() - 1e-9) this.year = this.lo();
    this.playing = true;
    this.reanchor();
    this.lowFrames = 0;
    this.lowSince = performance.now();
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.emit();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  setSpeed(s: number) {
    // 变速时重新锚定，否则会跳
    const was = this.playing;
    if (was) {
      this.year = this.currentYear();
      this.pause();
    }
    this.speed = s;
    if (was) this.play();
    else this.emit();
  }

  /** 按当前锚点算出此刻的世界年 */
  private currentYear(): number {
    if (!this.playing) return this.year;
    const el = (performance.now() - this.anchorMs) / 1000;
    return this.map.worldAt(this.anchorPlay + el * this.speed);
  }

  private tick = () => {
    if (!this.playing) return;
    // 标签页不可见时 rAF 会被节流：直接停掉，回来再由调用方恢复
    if (document.hidden) {
      this.pause();
      return;
    }
    const now = performance.now();
    const dt = now - this.lastMs;
    this.lastMs = now;

    // 连续 3 秒低于 40fps → 降级
    if (dt > 25) {
      if (this.lowSince === 0) this.lowSince = now;
      this.lowFrames++;
      if (!this.degraded && now - this.lowSince > 3000) this.degraded = true;
    } else if (dt < 20) {
      this.lowSince = 0;
      this.lowFrames = 0;
    }

    const y = this.currentYear();
    const hi = this.hi();
    if (y >= hi - 1e-9) {
      if (this.loop) {
        this.year = this.lo();
        this.reanchor();
        this.emit();
        this.raf = requestAnimationFrame(this.tick);
        return;
      }
      this.year = hi;
      this.playing = false;
      this.raf = 0;
      this.emit();
      return;
    }
    this.year = y;
    this.emit();
    this.raf = requestAnimationFrame(this.tick);
  };

  private emit() {
    this.onFrame?.({
      year: this.year,
      playing: this.playing,
      progress: this.map.duration > 0 ? this.map.playAt(this.year) / this.map.duration : 0,
    });
  }

  /** 视图关闭 / 不可见时调用 */
  dispose() {
    this.pause();
  }
}
