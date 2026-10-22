/**
 * 固定步长帧计划：导出与测试共用。
 *
 * 导出的时间轴不是「每帧加 1/fps 秒」这么简单：TimeMap 里有分段速度和停顿，
 * 所以这里只负责产出「播放秒偏移」，由调用方用 worldAt 映射回世界年。
 * 这样同一份配置在任意机器上得到同一串世界年，帧序列才可复现。
 */

export interface FramePlan {
  /** 实际使用的 fps（整数） */
  fps: number;
  /** 帧数（含首尾） */
  count: number;
  /** 帧间隔（播放秒）；被上限压缩时会大于 1/fps */
  step: number;
  /** 每帧相对起点的播放秒 */
  offsets: number[];
  /** 是否因 maxFrames 被压缩（此时实际帧率低于请求值） */
  capped: boolean;
}

export function planFrames(seconds: number, fps: number, maxFrames = 3600): FramePlan {
  const safeFps = Math.max(1, Math.min(120, Math.round(fps) || 24));
  const span = Math.max(0, seconds);
  let count = Math.max(1, Math.round(span * safeFps) + 1);
  let step = 1 / safeFps;
  let capped = false;

  if (count > maxFrames) {
    count = Math.max(2, Math.floor(maxFrames));
    step = span / (count - 1);
    capped = true;
  }

  const offsets = new Array<number>(count);
  for (let i = 0; i < count; i++) offsets[i] = Math.min(span, i * step);

  return { fps: safeFps, count, step, offsets, capped };
}
