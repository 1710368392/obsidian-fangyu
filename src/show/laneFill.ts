/** 把素材塞进本场轨道的两个纯函数（不碰 Obsidian API）。
 *
 *  - `insertIntoLanes`：属性面板「加入本场」一次加一条；
 *  - `fillLanes`：一键补齐，批量铺进空时间线。
 *
 *  规则（报告里也写）：同轨不重叠；不重复；找轨从指定轨往下走，
 *  都撞车就新开一条，新轨插在末尾空轨（拖拽落点）之前。
 *  `fillLanes` 产出的矩阵最后仍按 `compactLanes` 收口，因此恒有一条尾部空轨
 *  （它就是拖拽落点，不是数据行）；调用方别再自行追加空轨。
 */
import { compactLanes } from "../core/scene/lanes";

export interface LaneSpan {
  start: number | null;
  end: number | null;
}
export type SpanOf = (key: string) => LaneSpan | null;

export interface FillCandidate {
  key: string;
  start: number | null;
  end: number | null;
}
export interface FillPlaced {
  key: string;
  lane: number;
  start: number;
  end: number;
}
export interface FillPlan {
  lanes: string[][];
  placed: FillPlaced[];
  skipped: string[];
}

/** `lane` 指定时只往这一轨补；放不下的另开新轨（不挤进别的已有轨）。 */
export interface FillOptions {
  lane?: number;
}

export interface InsertResult {
  lanes: string[][];
  lane: number;
  created: boolean;
}

/** 没有结束端的素材按半年的小段算，避免和「一直存在」撞成无限长。 */
const OPEN_END = 0.5;

function asInterval(span: LaneSpan | null): { from: number; to: number } | null {
  if (!span || span.start == null) return null;
  const from = span.start;
  const to = span.end == null || span.end <= from ? from + OPEN_END : span.end;
  return { from, to };
}

function collides(a: { from: number; to: number }, b: { from: number; to: number }): boolean {
  return a.from < b.to - 1e-9 && b.from < a.to - 1e-9;
}

function busy(lane: string[], key: string, interval: { from: number; to: number } | null, spanOf: SpanOf): boolean {
  if (!interval) return false;
  for (const k of lane) {
    if (k === key) continue;
    const other = asInterval(spanOf(k));
    if (other && collides(interval, other)) return true;
  }
  return false;
}

/** 一条素材加入本场：从 `targetLane` 往下找第一条空闲轨（不向上绕）。 */
export function insertIntoLanes(
  lanes: string[][],
  key: string,
  span: LaneSpan,
  spanOf: SpanOf,
  targetLane = 0
): InsertResult {
  const copy = lanes.map((lane) => lane.slice());
  const hit = copy.findIndex((lane) => lane.includes(key));
  if (hit >= 0) return { lanes: copy, lane: hit, created: false };
  const interval = asInterval(span);
  const from = Math.max(0, Math.min(Math.floor(targetLane), Math.max(0, copy.length - 1)));
  for (let i = from; i < copy.length; i++) {
    if (!busy(copy[i], key, interval, spanOf)) {
      copy[i].push(key);
      return { lanes: copy, lane: i, created: false };
    }
  }
  const tailEmpty = copy.length > 0 && copy[copy.length - 1].length === 0;
  const at = tailEmpty ? copy.length - 1 : copy.length;
  copy.splice(at, 0, [key]);
  return { lanes: copy, lane: at, created: true };
}

/** 预览一次补齐的落轨结果：预计轨号 / 每轨条数 / 最终轨数。
 *  `totalLanes` 就是 `fillLanes(...).lanes.length`，已含 `compactLanes` 那条
 *  尾部拖拽落点空轨；调用方展示「预计轨数」别再自己数不同轨号。 */
export interface FillPreview {
  plan: FillPlan;
  laneOf: Map<string, number>;
  laneCounts: Map<number, number>;
  /** 落盘后的轨道数（含尾部空轨），与 `fillLanes` 的返回完全同口径 */
  totalLanes: number;
}

export function previewFill(
  base: string[][],
  candidates: FillCandidate[],
  fallback: { start: number; end: number },
  spanOf: SpanOf,
  opts?: FillOptions
): FillPreview {
  const plan = fillLanes(base, candidates, fallback, spanOf, opts);
  const laneOf = new Map<string, number>();
  const laneCounts = new Map<number, number>();
  for (const p of plan.placed) {
    laneOf.set(p.key, p.lane);
    laneCounts.set(p.lane, (laneCounts.get(p.lane) ?? 0) + 1);
  }
  return { plan, laneOf, laneCounts, totalLanes: plan.lanes.length };
}

/** 一键补齐：候选按开始年排序，逐条 first-fit 到已有轨；都满就新开一条。
 *  `opts.lane` 给了就只认这一轨：放不下的一条一律新开轨（不落到别的已占轨）。 */
export function fillLanes(
  base: string[][],
  candidates: FillCandidate[],
  fallback: { start: number; end: number },
  spanOf: SpanOf,
  opts?: FillOptions
): FillPlan {
  const lanes = base.map((lane) => lane.slice());
  while (lanes.length && lanes[lanes.length - 1].length === 0) lanes.pop();
  const fixed = opts?.lane != null ? Math.max(0, Math.floor(opts.lane)) : null;
  while (fixed != null && lanes.length <= fixed) lanes.push([]);
  /** 指定轨模式下，只有这些「本批新开」的轨允许继续接放不下的候选。 */
  const overflowStart = fixed != null ? lanes.length : 0;
  const existing = new Set(lanes.flat());
  const skipped: string[] = [];

  const local = new Map<string, LaneSpan>();
  const items: Array<{ key: string; from: number; to: number }> = [];
  for (const c of candidates) {
    if (existing.has(c.key)) {
      skipped.push(c.key);
      continue;
    }
    const from = c.start == null ? fallback.start : c.start;
    const to = c.end != null && c.end > from ? c.end : c.start == null ? fallback.end : Math.max(fallback.end, from + OPEN_END);
    const span: LaneSpan = { start: from, end: to };
    local.set(c.key, span);
    items.push({ key: c.key, from, to });
  }
  const resolve: SpanOf = (key) => local.get(key) ?? spanOf(key);
  items.sort((a, b) => a.from - b.from || a.key.localeCompare(b.key));

  const placed: FillPlaced[] = [];
  for (const item of items) {
    const interval = { from: item.from, to: item.to };
    let at = -1;
    if (fixed != null) {
      if (!busy(lanes[fixed], item.key, interval, resolve)) at = fixed;
      else {
        for (let i = overflowStart; i < lanes.length; i++) {
          if (!busy(lanes[i], item.key, interval, resolve)) {
            at = i;
            break;
          }
        }
        if (at < 0) {
          lanes.push([]);
          at = lanes.length - 1;
        }
      }
    } else {
      for (let i = 0; i < lanes.length; i++) {
        if (!busy(lanes[i], item.key, interval, resolve)) {
          at = i;
          break;
        }
      }
      if (at < 0) {
        lanes.push([]);
        at = lanes.length - 1;
      }
    }
    lanes[at].push(item.key);
    placed.push({ key: item.key, lane: at, start: item.from, end: item.to });
  }

  return { lanes: compactLanes(lanes), placed, skipped };
}
