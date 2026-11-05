/**
 * 时间域：把「播放秒」和「世界年」互相映射。
 *
 * 世界年是内容所在的年代（double，支持 184.6 表示年中）；
 * 播放秒是观众感知的节奏。两者之间是分段线性映射：
 *   - 分段速度：某段年代走得快/慢
 *   - 停顿：到某一年停 N 秒（此时世界年不动，播放秒继续走）
 *
 * 精度：播放头用锚点计算 `play = play0 + elapsed * speed`，不做累加，
 * 避免长时间播放产生漂移。
 */

export interface RateSegment {
  /** 起始年（含） */
  from: number;
  /** 结束年（不含） */
  to: number;
  /** 年/秒 */
  rate: number;
}

export interface TimeHold {
  year: number;
  seconds: number;
}

export interface TempoSpec {
  /** 基础速度：年/秒 */
  rate: number;
  segments?: RateSegment[];
  holds?: TimeHold[];
}

interface Node {
  /** 播放秒 */
  p: number;
  /** 世界年 */
  w: number;
}

export const DEFAULT_RATE = 6;

export class TimeMap {
  readonly min: number;
  readonly max: number;
  readonly spec: TempoSpec;
  /** 总时长（秒） */
  duration = 0;

  private nodes: Node[] = [];
  private holds: TimeHold[] = [];

  constructor(min: number, max: number, spec?: Partial<TempoSpec>) {
    this.min = min;
    this.max = max > min ? max : min + 1;
    this.spec = {
      rate: spec?.rate && spec.rate > 0 ? spec.rate : DEFAULT_RATE,
      segments: spec?.segments ?? [],
      holds: spec?.holds ?? [],
    };
    this.holds = this.spec.holds!.filter((h) => h.seconds > 0).sort((a, b) => a.year - b.year);
    this.build();
  }

  private rateAt(year: number): number {
    let r = this.spec.rate;
    for (const s of this.spec.segments ?? []) {
      if (year >= s.from && year < s.to && s.rate > 0) r = s.rate;
    }
    return r;
  }

  private holdAt(year: number): number {
    for (const h of this.holds) if (Math.abs(h.year - year) < 1e-9) return h.seconds;
    return 0;
  }

  private build() {
    const lo = this.min;
    const hi = this.max;
    const bps = new Set<number>([lo, hi]);
    for (const s of this.spec.segments ?? []) {
      if (s.from > lo && s.from < hi) bps.add(s.from);
      if (s.to > lo && s.to < hi) bps.add(s.to);
    }
    for (const h of this.holds) if (h.year > lo && h.year < hi) bps.add(h.year);

    const years = Array.from(bps).sort((a, b) => a - b);
    const nodes: Node[] = [{ p: 0, w: years[0] }];
    let play = 0;
    for (let i = 1; i < years.length; i++) {
      const a = years[i - 1];
      const b = years[i];
      play += (b - a) / this.rateAt((a + b) / 2);
      nodes.push({ p: play, w: b });
      // 停顿：同一年再落一个节点，播放秒前进但世界年不动
      const hd = this.holdAt(b);
      if (hd > 0) {
        play += hd;
        nodes.push({ p: play, w: b });
      }
    }
    this.nodes = nodes;
    this.duration = play;
  }

  /** 播放秒 → 世界年 */
  worldAt(play: number): number {
    const n = this.nodes;
    if (n.length === 0) return this.min;
    if (play <= 0) return n[0].w;
    if (play >= this.duration) return n[n.length - 1].w;
    let lo = 0;
    let hi = n.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (n[mid].p < play) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    const a = n[i - 1] ?? n[0];
    const b = n[i];
    const span = b.p - a.p;
    if (span <= 1e-9) return b.w;
    const u = (play - a.p) / span;
    return a.w + (b.w - a.w) * u;
  }

  /** 世界年 → 播放秒（落在停顿上时取停顿起点） */
  playAt(year: number): number {
    const n = this.nodes;
    if (n.length === 0) return 0;
    if (year <= n[0].w) return 0;
    if (year >= n[n.length - 1].w) return this.duration;
    let lo = 0;
    let hi = n.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (n[mid].w < year) lo = mid + 1;
      else hi = mid;
    }
    const i = lo;
    const b = n[i];
    if (Math.abs(b.w - year) < 1e-9) return b.p;
    const a = n[i - 1] ?? n[0];
    const span = b.w - a.w;
    if (span <= 1e-9) return b.p;
    return a.p + (b.p - a.p) * ((year - a.w) / span);
  }

  /** 把「毫秒时长」换算成世界年跨度：按该年所在分段的速率换算。
   *  这样作者写 420ms，实际占用 420ms × 当地速率 的年跨度，
   *  屏幕观感一致，且导出时是确定值。 */
  yearsForMs(ms: number, atYear: number): number {
    return (Math.max(0, ms) / 1000) * this.rateAt(atYear);
  }

  /** 调试/自检用 */
  get nodeCount() {
    return this.nodes.length;
  }
}
