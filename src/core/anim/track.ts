import { EaseName, ease } from "./ease";
import { TimeMap } from "./timeMap";

const PROP_KEYS = [
  "opacity",
  "scale",
  "aura",
  "auraAlpha",
  "lift",
  "saturate",
  "trail",
] as const;

export type PropKey = (typeof PROP_KEYS)[number];

export interface AnimProps {
  /** 0–1 */
  opacity: number;
  /** 0.5–1.6 */
  scale: number;
  /** 光环半径倍率，0 = 无 */
  aura: number;
  /** 光环透明度 */
  auraAlpha: number;
  /** 垂直偏移（px），负值向上 */
  lift: number;
  /** 0 灰 / 1 原色 */
  saturate: number;
  /** 尾迹长度 0–1（行进用） */
  trail: number;
}

export const NEUTRAL: AnimProps = {
  opacity: 1,
  scale: 1,
  aura: 0,
  auraAlpha: 0,
  lift: 0,
  saturate: 1,
  trail: 0,
};

export type TrackKind = "presence" | "motion" | "emphasis" | "camera";

export interface Keyframe {
  /** 世界年 */
  t: number;
  /** 缓动：作用于「进入这一帧」的插值 */
  ease?: EaseName;
  props: Partial<AnimProps>;
}

export interface Track {
  id: string;
  kind: TrackKind;
  range: [number, number];
  keys: Keyframe[];
  /** 同批错峰（毫秒） */
  stagger?: number;
}

/** 每个属性各自的密钥序列：这样某一帧没写的属性会从最近的定义帧插值，
 *  而不是被中间帧截断。 */
interface PropCurve {
  t: number[];
  v: number[];
  ease: EaseName[];
  /** 游标缓存：播放时 t 单调递增，避免每帧二分 */
  cur: number;
}

export interface CompiledTrack {
  id: string;
  kind: TrackKind;
  range: [number, number];
  curves: Record<PropKey, PropCurve>;
}

function pushCurve(c: PropCurve, t: number, v: number, e: EaseName) {
  // 同一时刻重复定义：后者覆盖
  if (c.t.length && Math.abs(c.t[c.t.length - 1] - t) < 1e-9) {
    c.v[c.v.length - 1] = v;
    c.ease[c.ease.length - 1] = e;
    return;
  }
  // 关键帧必须按时间升序；乱序就插入
  let i = c.t.length;
  while (i > 0 && c.t[i - 1] > t) i--;
  c.t.splice(i, 0, t);
  c.v.splice(i, 0, v);
  c.ease.splice(i, 0, e);
}

export function compileTrack(tr: Track): CompiledTrack {
  const keys = tr.keys.slice().sort((a, b) => a.t - b.t);
  const curves = {} as Record<PropKey, PropCurve>;
  for (const p of PROP_KEYS) {
    const c: PropCurve = { t: [], v: [], ease: [], cur: 0 };
    for (const k of keys) {
      const v = (k.props as any)[p];
      if (v === undefined || v === null || Number.isNaN(v)) continue;
      pushCurve(c, k.t, Number(v), k.ease ?? "linear");
    }
    // 一个都没定义 → 常量（取中性值）；只定义一次 → 全程保持该值
    if (c.t.length === 0) {
      c.t.push(-Infinity, Infinity);
      c.v.push(NEUTRAL[p], NEUTRAL[p]);
      c.ease.push("linear", "linear");
    } else if (c.t.length === 1) {
      c.t.push(Infinity);
      c.v.push(c.v[0]);
      c.ease.push("linear");
    }
    curves[p] = c;
  }
  return { id: tr.id, kind: tr.kind, range: tr.range, curves };
}

function sampleCurve(c: PropCurve, t: number): number {
  const n = c.t.length;
  if (n === 0) return 0;
  if (t <= c.t[0]) return c.v[0];
  if (t >= c.t[n - 1]) return c.v[n - 1];

  // 游标：只前进/后退到覆盖 t 的区间
  let i = c.cur;
  if (i >= n - 1) i = n - 2;
  if (i < 0) i = 0;
  while (i < n - 2 && c.t[i + 1] <= t) i++;
  while (i > 0 && c.t[i] > t) i--;
  c.cur = i;

  const t0 = c.t[i];
  const t1 = c.t[i + 1];
  const span = t1 - t0;
  if (!(span > 0) || !isFinite(span)) return c.v[i + 1];
  const u = (t - t0) / span;
  const v0 = c.v[i];
  return v0 + (c.v[i + 1] - v0) * ease(c.ease[i + 1], u);
}

/** 值域约束：超界会让 canvas 直接忽略赋值（globalAlpha 尤甚），必须在采样处夹紧 */
const CLAMP: Partial<Record<PropKey, [number, number]>> = {
  opacity: [0, 1],
  saturate: [0, 1],
  auraAlpha: [0, 1],
};

export function sampleTrack(ct: CompiledTrack, t: number, out?: AnimProps): AnimProps {
  const o = out ?? ({ ...NEUTRAL } as AnimProps);
  // NaN 会污染整条曲线（比较全为 false，插值算出 NaN），统一当成「最早之前」
  const tt = Number.isFinite(t) ? t : -Infinity;
  for (const p of PROP_KEYS) {
    let v = sampleCurve(ct.curves[p], tt);
    const c = CLAMP[p];
    if (c) v = v < c[0] ? c[0] : v > c[1] ? c[1] : v;
    (o as any)[p] = v;
  }
  return o;
}

// ---------- 原语：参数化的关键帧生成器 ----------

export interface AppearOpts {
  /** 毫秒 */
  dur?: number;
  /** 毫秒 */
  delay?: number;
  ease?: EaseName;
  fromScale?: number;
  /** 光环峰值半径倍率 */
  aura?: number;
  /** 浮现位移 px（负值向上） */
  lift?: number;
}

export interface VanishOpts {
  dur?: number;
  delay?: number;
  ease?: EaseName;
  toScale?: number;
  /** 终止饱和度 */
  saturate?: number;
  /** 收尾不透明度：0 = 彻底消失；给一个正值就留一抹灰影 */
  ghost?: number;
  /** 下沉位移 px（正值向下） */
  lift?: number;
}

export interface PulseOpts {
  times?: number;
  /** 单周期毫秒 */
  period?: number;
  delay?: number;
  /** 光环峰值倍率 */
  aura?: number;
  alpha?: number;
}

const DEF = {
  appear: { dur: 420, fromScale: 0.7, aura: 2.2 },
  vanish: { dur: 520, toScale: 0.85, saturate: 0 },
  pulse: { times: 2, period: 600, aura: 2.6, alpha: 0.6 },
};

/** 出现：淡入 + 弹一下 + 光环扩散后消失 */
function appearKeys(t0: number, map: TimeMap, o: AppearOpts = {}): Keyframe[] {
  const delay = map.yearsForMs(o.delay ?? 0, t0);
  const t = t0 + delay;
  const dur = map.yearsForMs(o.dur ?? DEF.appear.dur, t);
  const from = o.fromScale ?? DEF.appear.fromScale;
  const peak = o.aura ?? DEF.appear.aura;
  const e = o.ease ?? "outBack";
  const lift = o.lift ?? 0;
  if (dur <= 0)
    return [{ t, ease: "linear", props: { opacity: 1, scale: 1, aura: 0, auraAlpha: 0, lift: 0 } }];
  return [
    { t, ease: "linear", props: { opacity: 0, scale: from, aura: 0, auraAlpha: 0.85, saturate: 1, lift } },
    { t: t + dur * 0.45, ease: "outCubic", props: { aura: peak, auraAlpha: 0.5, lift: lift * 0.35 } },
    { t: t + dur, ease: e, props: { opacity: 1, scale: 1, aura: peak * 1.18, auraAlpha: 0, lift: 0 } },
  ];
}

/** 消失：淡出 + 褪色 + 缩小（可选留一抹灰影） */
function vanishKeys(t0: number, map: TimeMap, o: VanishOpts = {}): Keyframe[] {
  const delay = map.yearsForMs(o.delay ?? 0, t0);
  const t = t0 + delay;
  const dur = map.yearsForMs(o.dur ?? DEF.vanish.dur, t);
  const to = o.toScale ?? DEF.vanish.toScale;
  const sat = o.saturate ?? DEF.vanish.saturate;
  const endOp = Math.max(0, o.ghost ?? 0);
  const e = o.ease ?? "inOut";
  const lift = o.lift ?? 0;
  if (dur <= 0)
    return [{ t, ease: "linear", props: { opacity: endOp, scale: to, saturate: sat, lift } }];
  return [
    { t, ease: "linear", props: { opacity: 1, scale: 1, saturate: 1, lift: 0 } },
    { t: t + dur, ease: e, props: { opacity: endOp, scale: to, saturate: sat, aura: 0, auraAlpha: 0, lift } },
  ];
}

/** 脉冲：光环呼吸 N 下（事件爆点用） */
function pulseKeys(t0: number, map: TimeMap, o: PulseOpts = {}): Keyframe[] {
  const times = Math.max(1, Math.round(o.times ?? DEF.pulse.times));
  const period = map.yearsForMs(o.period ?? DEF.pulse.period, t0);
  const peak = o.aura ?? DEF.pulse.aura;
  const alpha = o.alpha ?? DEF.pulse.alpha;
  if (period <= 0) return [];
  const keys: Keyframe[] = [];
  for (let i = 0; i < times; i++) {
    // 让第一个峰值落在 t0：停顿停在事件年时，光环正好最亮
    const b = t0 - period * 0.5 + i * period;
    keys.push({ t: b, ease: "linear", props: { aura: 0, auraAlpha: alpha } });
    keys.push({ t: b + period * 0.5, ease: "outCubic", props: { aura: peak, auraAlpha: alpha * 0.55 } });
    keys.push({ t: b + period, ease: "linear", props: { aura: peak * 1.15, auraAlpha: 0 } });
  }
  return keys;
}

/** presence 轨道：start 出现、（有 end 时）end 消失
 *  消失窗口从 max(end, 出现结束) 起算——`存在: 208..208` 这种单年事件，
 *  得先让它立起来再淡出，不能出现和消失挤在同一帧互相抵消。 */
export function presenceTrack(
  id: string,
  map: TimeMap,
  start: number | null,
  end: number | null,
  o: { appear?: AppearOpts; vanish?: VanishOpts } = {}
): CompiledTrack {
  if (start == null) {
    // 没写年代 = 一直存在
    return compileTrack({
      id,
      kind: "presence",
      range: [map.min, map.max],
      keys: [{ t: map.min, props: { opacity: 1, scale: 1 } }],
    });
  }
  const appearDur = map.yearsForMs(o.appear?.dur ?? DEF.appear.dur, start);
  // 出现提前起跑：年份到达时已经立满。
  // 原来从 start 才开始淡入，一撞上「停顿卡在事件年」就整段停在透明度 0，
  // 观众看到的是一张空图（208 年停 1.2 秒，赤壁却还没出现）。
  const appearFrom = Math.max(map.min, start - appearDur);
  const keys: Keyframe[] = [];
  if (appearFrom > map.min) {
    keys.push({
      t: map.min,
      props: { opacity: 0, scale: o.appear?.fromScale ?? DEF.appear.fromScale, aura: 0, auraAlpha: 0 },
    });
  }
  keys.push(...appearKeys(appearFrom, map, o.appear));
  if (end != null) {
    // 出现既然在 start 就结束，消失从 max(end, start) 起算即可，
    // 单年事件（208..208）当帧仍然是满强度，随后才淡出
    keys.push(...vanishKeys(Math.max(end, start), map, o.vanish));
  }
  const range: [number, number] = [map.min, map.max];
  return compileTrack({ id, kind: "presence", range, keys });
}

/** 多段生命的 presence 轨道：每段各自出现 / 消失，空档期完全不在场。
 *
 *  单段（`spans.length <= 1`）直接转给 `presenceTrack`，输出与旧版逐字节一致。
 *  多段时：
 *   - 非末段消失到透明度 0（不留灰影，空档里不能有残留）；
 *   - 消失窗口压缩到下一段起点之前，避免和下一段的淡入重叠；
 *   - 下一段的淡入从上一段消失结束之后起跑，空档本体保持 0。 */
export function presenceTrackSpans(
  id: string,
  map: TimeMap,
  spans: Array<{ start: number | null; end: number | null }>,
  o: { appear?: AppearOpts; vanish?: VanishOpts } = {}
): CompiledTrack {
  const live = spans.filter((s) => s.start != null) as Array<{ start: number; end: number | null }>;
  if (!live.length) {
    return compileTrack({
      id,
      kind: "presence",
      range: [map.min, map.max],
      keys: [{ t: map.min, props: { opacity: 1, scale: 1 } }],
    });
  }
  if (live.length === 1) return presenceTrack(id, map, live[0].start, live[0].end, o);

  const keys: Keyframe[] = [];
  let prevVanishEnd: number | null = null;
  for (let i = 0; i < live.length; i++) {
    const s = live[i];
    const last = i === live.length - 1;
    const appearDur = map.yearsForMs(o.appear?.dur ?? DEF.appear.dur, s.start);
    let appearFrom = Math.max(map.min, s.start - appearDur);
    if (prevVanishEnd != null) appearFrom = Math.max(appearFrom, prevVanishEnd);
    if (i === 0 && appearFrom > map.min) {
      keys.push({
        t: map.min,
        props: { opacity: 0, scale: o.appear?.fromScale ?? DEF.appear.fromScale, aura: 0, auraAlpha: 0 },
      });
    }
    keys.push(...appearKeys(appearFrom, map, o.appear));

    let vanishEnd: number | null = null;
    if (s.end != null) {
      const from = Math.max(s.end, s.start);
      const vo: VanishOpts = { ...(o.vanish ?? {}) };
      if (!last) vo.ghost = 0;
      const delayY = map.yearsForMs(vo.delay ?? 0, from);
      const vStart = from + delayY;
      let durY = map.yearsForMs(vo.dur ?? DEF.vanish.dur, vStart);
      const nextStart = last ? null : live[i + 1].start;
      if (nextStart != null) durY = Math.min(durY, Math.max(0, nextStart - vStart));
      const rate = map.yearsForMs(1000, vStart);
      vo.dur = rate > 0 ? (durY / rate) * 1000 : 0;
      keys.push(...vanishKeys(from, map, vo));
      vanishEnd = vStart + durY;
    }
    prevVanishEnd = vanishEnd;
  }
  return compileTrack({ id, kind: "presence", range: [map.min, map.max], keys });
}

/** emphasis 轨道：在某一年来一次脉冲 */
export function pulseTrack(id: string, map: TimeMap, year: number, o: PulseOpts = {}): CompiledTrack {
  const keys = pulseKeys(year, map, o);
  return compileTrack({ id, kind: "emphasis", range: [map.min, map.max], keys: keys.length ? keys : [{ t: year, props: { aura: 0, auraAlpha: 0 } }] });
}

/** 多条轨道叠加：presence 给透明度、emphasis 给光环，互不覆盖 */
export function blend(out: AnimProps, ...srcs: AnimProps[]): AnimProps {
  const o = out;
  o.opacity = 1;
  o.scale = 1;
  o.aura = 0;
  o.auraAlpha = 0;
  o.lift = 0;
  o.saturate = 1;
  o.trail = 0;
  for (const s of srcs) {
    o.opacity *= s.opacity;
    o.scale *= s.scale;
    o.lift += s.lift;
    o.saturate *= s.saturate;
    o.trail = Math.max(o.trail, s.trail);
    // 光环取最强的一个，而不是相乘（乘积会两败俱伤）
    if (s.auraAlpha > 0 && s.aura * s.auraAlpha > o.aura * o.auraAlpha) {
      o.aura = s.aura;
      o.auraAlpha = s.auraAlpha;
    }
  }
  return o;
}
