/** 历史政区包（v2）：中国历代 + 世界粗粒度示意。
 *
 *  数据是**简化示意多边形**，只用于「时间 → 关键帧 → 填色/线义」；
 *  不是学术边界，也不用于任何现代政治主张。包由 data/history/*.json 提供，
 *  渲染只读，不写笔记。
 */

export type HistoryScope = "cn" | "world";
export type HistoryKind = "state" | "vassal" | "tribe" | "zhou" | "region";
/** 线义：实控 / 藩属 / 部落 / 名义归属（点划线） */
export type HistoryLine = "solid" | "dashed" | "dotted" | "dashdot";

/** 关键帧的变化类型：播放时可跳过 none，残影只看真正变了的帧。 */
export type HistoryChange = "expand" | "shrink" | "split" | "merge" | "rename" | "none";

/** 同一要素在一帧有效期内的改名分段（from 含、to 不含；省略 = 无界）。 */
export interface HistoryNameSpan {
  name: string;
  from?: number;
  to?: number;
}

export interface HistoryBounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

export interface HistoryFeature {
  id: string;
  name: string;
  kind: HistoryKind;
  color: string;
  /** 每环是扁平的 [lng, lat, ...] */
  rings: number[][];
  /** 政权名的落点 [lng, lat] */
  label?: [number, number];
  line?: HistoryLine;
  /** 同一要素随年份改名（如唐→周→唐）；不影响几何与 id。 */
  names?: HistoryNameSpan[];
}

export interface HistoryKeyframe {
  year: number;
  label: string;
  /** 有效截止年（含）；超过后不再沿用这一帧。 */
  until?: number;
  /** 阶段名（如「盛唐」），历史面板显示用。 */
  stage?: string;
  /** 本帧相对上一帧的变化类型；缺省按 unknown 处理，不跳过。 */
  change?: HistoryChange;
  /** 本帧出处；只展示，不参与渲染。 */
  sources?: HistorySource[];
  features: HistoryFeature[];
}

export interface HistoryPeriod {
  name: string;
  from: number;
  to: number;
}

export interface HistoryEvent {
  year: number;
  title: string;
  text?: string;
  /** 可选：Obsidian 笔记路径；存在则点击打开。 */
  note?: string;
}

export interface HistoryLegendEntry {
  line: HistoryLine;
  label: string;
}

export interface HistorySource {
  name: string;
  license: string;
  url?: string;
  note?: string;
}

export interface HistoryPack {
  id: string;
  name: string;
  version: 1 | 2;
  scope?: HistoryScope;
  bounds: HistoryBounds;
  range: { from: number; to: number };
  defaultYear: number;
  periods: HistoryPeriod[];
  keyframes: HistoryKeyframe[];
  legend?: HistoryLegendEntry[];
  events?: HistoryEvent[];
  sources?: HistorySource[];
}

const SCOPES: HistoryScope[] = ["cn", "world"];
const KINDS: HistoryKind[] = ["state", "vassal", "tribe", "zhou", "region"];
const LINES: HistoryLine[] = ["solid", "dashed", "dotted", "dashdot"];
const CHANGES: HistoryChange[] = ["expand", "shrink", "split", "merge", "rename", "none"];

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isBounds(v: unknown): v is HistoryBounds {
  if (!v || typeof v !== "object") return false;
  const b = v as Partial<HistoryBounds>;
  return finite(b.west) && finite(b.east) && finite(b.south) && finite(b.north) && b.west < b.east && b.south < b.north;
}

function isSource(v: unknown): v is HistorySource {
  if (!v || typeof v !== "object") return false;
  const s = v as Partial<HistorySource>;
  if (typeof s.name !== "string" || !s.name) return false;
  if (typeof s.license !== "string" || !s.license) return false;
  if (s.url !== undefined && typeof s.url !== "string") return false;
  if (s.note !== undefined && typeof s.note !== "string") return false;
  return true;
}

function isNameSpan(v: unknown): v is HistoryNameSpan {
  if (!v || typeof v !== "object") return false;
  const n = v as Partial<HistoryNameSpan>;
  if (typeof n.name !== "string" || !n.name) return false;
  if (n.from !== undefined && !finite(n.from)) return false;
  if (n.to !== undefined && !finite(n.to)) return false;
  if (n.from !== undefined && n.to !== undefined && n.from > n.to) return false;
  return true;
}

function isFeature(v: unknown): v is HistoryFeature {
  if (!v || typeof v !== "object") return false;
  const f = v as Partial<HistoryFeature>;
  if (typeof f.id !== "string" || !f.id) return false;
  if (typeof f.name !== "string" || !f.name) return false;
  if (!KINDS.includes(f.kind as HistoryKind)) return false;
  if (typeof f.color !== "string" || !/^#[0-9a-f]{6}$/i.test(f.color)) return false;
  if (!Array.isArray(f.rings)) return false;
  // region 可以只给名字与落点（rings 为空），用于还没画边界的州 / 道 / 路；
  // 其他要素必须有环，否则画不出政权面。
  if (f.kind !== "region" && f.rings.length === 0) return false;
  if (f.kind === "region" && !f.label) return false;
  for (const ring of f.rings) {
    if (!Array.isArray(ring) || ring.length < 6 || ring.length % 2 !== 0) return false;
    for (const n of ring) if (!finite(n)) return false;
  }
  if (f.label !== undefined) {
    if (!Array.isArray(f.label) || f.label.length !== 2 || !finite(f.label[0]) || !finite(f.label[1])) return false;
  }
  if (f.line !== undefined && !LINES.includes(f.line)) return false;
  if (f.names !== undefined) {
    if (!Array.isArray(f.names) || !f.names.every(isNameSpan)) return false;
  }
  return true;
}

export function isHistoryPack(doc: unknown): doc is HistoryPack {
  if (!doc || typeof doc !== "object") return false;
  const p = doc as Partial<HistoryPack>;
  if (p.version !== 1 && p.version !== 2) return false;
  if (typeof p.id !== "string" || typeof p.name !== "string") return false;
  if (p.scope !== undefined && !SCOPES.includes(p.scope)) return false;
  if (!isBounds(p.bounds)) return false;
  if (!p.range || !finite(p.range.from) || !finite(p.range.to) || p.range.from > p.range.to) return false;
  if (!finite(p.defaultYear)) return false;
  if (!Array.isArray(p.periods) || p.periods.length === 0) return false;
  for (const per of p.periods) {
    if (!per || typeof per.name !== "string" || !finite(per.from) || !finite(per.to) || per.from > per.to) return false;
  }
  if (!Array.isArray(p.keyframes) || p.keyframes.length === 0) return false;
  for (const k of p.keyframes) {
    if (!k || !finite(k.year) || typeof k.label !== "string" || !Array.isArray(k.features)) return false;
    if (k.until !== undefined && !finite(k.until)) return false;
    if (k.stage !== undefined && typeof k.stage !== "string") return false;
    if (k.change !== undefined && !CHANGES.includes(k.change)) return false;
    if (k.sources !== undefined && (!Array.isArray(k.sources) || !k.sources.every(isSource))) return false;
    if (k.features.length === 0 || !k.features.every(isFeature)) return false;
  }
  if (p.legend !== undefined) {
    if (!Array.isArray(p.legend)) return false;
    for (const l of p.legend) {
      if (!l || !LINES.includes(l.line) || typeof l.label !== "string") return false;
    }
  }
  if (p.events !== undefined) {
    if (!Array.isArray(p.events)) return false;
    for (const e of p.events) {
      if (!e || !finite(e.year) || typeof e.title !== "string") return false;
      if (e.text !== undefined && typeof e.text !== "string") return false;
      if (e.note !== undefined && typeof e.note !== "string") return false;
    }
  }
  return true;
}

export function historyScopeOf(pack: HistoryPack): HistoryScope {
  return pack.scope ?? "cn";
}

/** 年份 → 当年生效的关键帧；超出包范围、或超过该帧 until 返回 null。 */
export function resolveKeyframe(pack: HistoryPack, year: number): HistoryKeyframe | null {
  if (!finite(year) || year < pack.range.from || year > pack.range.to) return null;
  let best: HistoryKeyframe | null = null;
  for (const k of pack.keyframes) {
    if (k.year <= year && (!best || k.year > best.year)) best = k;
  }
  if (!best) return null;
  if (best.until !== undefined && year > best.until) return null;
  return best;
}

/** 当前生效帧的索引；无帧返回 -1。 */
export function frameIndex(pack: HistoryPack, year: number): number {
  const kf = resolveKeyframe(pack, year);
  return kf ? pack.keyframes.findIndex((k) => k.year === kf.year) : -1;
}

/** 播放起点：年份正好在关键帧上就用它，否则取下一帧；没有下一帧返回 -1。
 *
 *  `frameIndex` 对两帧之间的年份返回 -1；历史播放如果直接拿它找起点，
 *  用户把轨道拖到「前500」这种非关键帧年份后按播放，会立刻停住。
 */
export function playStartIndex(pack: HistoryPack, year: number): number {
  const exact = pack.keyframes.findIndex((k) => k.year === year);
  if (exact >= 0) return exact;
  return pack.keyframes.findIndex((k) => k.year > year);
}

/** 循环取下一关键帧（到末尾回第一帧）。 */
export function nextKeyframe(pack: HistoryPack, year: number): HistoryKeyframe {
  const kfs = pack.keyframes;
  let i = frameIndex(pack, year);
  if (i < 0) {
    // 落在第一个关键帧之前，或落在 until 之后：按年份找最近的后一帧
    i = kfs.findIndex((k) => k.year >= year);
    if (i < 0) i = kfs.length - 1;
    else return kfs[i];
  }
  return kfs[(i + 1) % kfs.length];
}

/** 循环取上一关键帧（到开头回最后一帧）。 */
export function prevKeyframe(pack: HistoryPack, year: number): HistoryKeyframe {
  const kfs = pack.keyframes;
  let i = frameIndex(pack, year);
  if (i < 0) {
    i = kfs.length - 1;
    for (let j = kfs.length - 1; j >= 0; j--) {
      if (kfs[j].year <= year) {
        i = j;
        break;
      }
    }
    return kfs[i];
  }
  return kfs[(i - 1 + kfs.length) % kfs.length];
}

/** 当前年份所在时期；不在任何时期返回 null。 */
export function periodAt(pack: HistoryPack, year: number): HistoryPeriod | null {
  for (const p of pack.periods) {
    if (year >= p.from && year <= p.to) return p;
  }
  return null;
}

/** 把年份夹进包范围并取整。 */
export function clampHistoryYear(pack: HistoryPack, year: number): number {
  return Math.round(Math.min(pack.range.to, Math.max(pack.range.from, year)));
}

export const PERIOD_STRIP_MIN_SHARE = 0.02;

export interface PeriodSegment {
  /** 起止年份（含） */
  from: number;
  to: number;
  /** 在带上的位置，0..1 */
  start: number;
  end: number;
  /** 时期名；空段 = 两个时期之间的空档 */
  period?: string;
}

export interface PeriodScale {
  segments: PeriodSegment[];
  /** 年份 → 带上位置（0..1） */
  progressOf(year: number): number;
  /** 带上位置（0..1） → 年份（四舍五入） */
  yearAt(t: number): number;
}

/** 时期带的「按时期长短分宽」比例尺。
 *
 *  规则：每个时期先垫一份固定权重，保证至少占 `minShare` 的带宽；
 *  垫完之后剩余的宽度按实际年数分。空档（两个时期之间没有时期的年份）
 *  不垫，按实际年数走。这样五代十国这种 52 年的短时期也能点中，
 *  而汉、唐这类长时期仍然明显更宽。
 *
 *  只影响时期带的几何，不改变历史年份本身，也不改任何笔记。
 */
export function buildPeriodScale(pack: HistoryPack, minShare = PERIOD_STRIP_MIN_SHARE): PeriodScale {
  const rangeFrom = Math.round(pack.range.from);
  const rangeTo = Math.round(pack.range.to);
  const periods = pack.periods
    .map((p) => ({
      name: p.name,
      from: Math.max(rangeFrom, Math.round(p.from)),
      to: Math.min(rangeTo, Math.round(p.to)),
    }))
    .filter((p) => p.to >= p.from)
    .sort((a, b) => a.from - b.from);

  const raw: Array<{ from: number; to: number; span: number; period?: string }> = [];
  let cursor = rangeFrom;
  for (const p of periods) {
    // 时期重叠时从后一段里削掉，保证时期带不叠；数据正常时不会走到这里。
    const from = Math.max(p.from, cursor);
    if (from > cursor) raw.push({ from: cursor, to: from - 1, span: from - cursor });
    if (p.to >= from) {
      raw.push({ from, to: p.to, span: p.to - from, period: p.name });
      cursor = p.to + 1;
    }
  }
  if (cursor <= rangeTo) raw.push({ from: cursor, to: rangeTo, span: rangeTo - cursor });

  const periodCount = raw.filter((s) => s.period !== undefined).length;
  const totalSpan = raw.reduce((a, s) => a + Math.max(0, s.span), 0);
  let boost = 0;
  if (periodCount > 0 && minShare > 0) {
    // 设 boost 为每个时期额外垫的年数权重，使最短的时期也占 minShare：
    // boost / (totalSpan + periodCount * boost) = minShare
    const denom = 1 - minShare * periodCount;
    boost = denom > 1e-6 ? (minShare * totalSpan) / denom : totalSpan / Math.max(1, periodCount);
  }
  const weights = raw.map((s) => Math.max(0, s.span) + (s.period !== undefined ? boost : 0));
  const total = weights.reduce((a, b) => a + b, 0);

  const segments: PeriodSegment[] = [];
  let acc = 0;
  raw.forEach((s, i) => {
    const w = total > 0 ? weights[i] / total : raw.length > 0 ? 1 / raw.length : 0;
    segments.push({ ...s, start: acc, end: acc + w });
    acc += w;
  });

  const progressOf = (year: number): number => {
    if (!Number.isFinite(year)) return 0;
    const y = Math.round(year);
    if (y <= rangeFrom) return 0;
    if (y >= rangeTo) return 1;
    for (const s of segments) {
      if (y <= s.to) {
        const span = s.to - s.from;
        if (span <= 0) return s.start;
        return s.start + ((y - s.from) / span) * (s.end - s.start);
      }
    }
    return 1;
  };

  const yearAt = (t: number): number => {
    const p = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
    for (const s of segments) {
      if (p <= s.end) {
        const w = s.end - s.start;
        if (w <= 1e-9) return Math.round(s.from);
        const local = (p - s.start) / w;
        return Math.round(s.from + local * (s.to - s.from));
      }
    }
    return rangeTo;
  };

  return { segments, progressOf, yearAt };
}


/** 时期带上的第一个关键帧年份：没有帧返回 null（近现代这类还没补数据的时期）。
 *
 *  点时期带只跳「这个时期里真实存在的第一帧」；没有帧就不假装有，
 *  由调用方给出提示，避免跳到上一朝代的帧却显示成新时期。
 */
export function keyframeYearForPeriod(pack: HistoryPack, period: HistoryPeriod): number | null {
  const inPeriod = pack.keyframes.find((k) => k.year >= period.from && k.year <= period.to);
  return inPeriod ? inPeriod.year : null;
}

/** 状态栏/提示用的短年份：-403 → 前403，2026 → 2026。 */
export function historyYearLabel(year: number): string {
  const y = Math.round(year);
  return y < 0 ? `前${-y}` : String(y);
}

/** 要素在指定年份的显示名：names 命中就用分段名，否则回落 name。
 *  区间语义：from 含、to 不含；省略端点表示无界。 */
export function historyFeatureNameAt(f: HistoryFeature, year: number): string {
  if (!f.names?.length || !finite(year)) return f.name;
  for (const n of f.names) {
    if (n.from !== undefined && year < n.from) continue;
    if (n.to !== undefined && year >= n.to) continue;
    return n.name;
  }
  return f.name;
}

/** 两帧之间按 feature id 粗判出的差异；changed 返回的是**旧帧**的要素，
 *  残影需要旧几何，新增要素不需要残影。 */
export interface HistoryFrameDiff {
  added: HistoryFeature[];
  removed: HistoryFeature[];
  changed: HistoryFeature[];
}

function sameRings(a: number[][], b: number[][]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i];
    const rb = b[i];
    if (ra.length !== rb.length) return false;
    for (let j = 0; j < ra.length; j++) if (ra[j] !== rb[j]) return false;
  }
  return true;
}

/** 帧差异：id 消失=removed，id 新增=added，同 id 但环变了=changed（给旧几何）。
 *  名字/颜色变化不算几何变化，不出残影。 */
export function diffKeyframes(prev: HistoryKeyframe, next: HistoryKeyframe): HistoryFrameDiff {
  const prevById = new Map(prev.features.map((f) => [f.id, f]));
  const nextById = new Map(next.features.map((f) => [f.id, f]));
  const added: HistoryFeature[] = [];
  const removed: HistoryFeature[] = [];
  const changed: HistoryFeature[] = [];
  for (const f of next.features) if (!prevById.has(f.id)) added.push(f);
  for (const f of prev.features) {
    const n = nextById.get(f.id);
    if (!n) removed.push(f);
    else if (!sameRings(f.rings, n.rings)) changed.push(f);
  }
  return { added, removed, changed };
}

/** 残影要画的旧要素：消失的 + 形状变化的。 */
export function ghostFeaturesOf(diff: HistoryFrameDiff): HistoryFeature[] {
  return [...diff.removed, ...diff.changed];
}
