/** 历史政区包（P0）：中国战国示意。
 *
 *  数据是**简化示意多边形**，只用于验证「时间 → 关键帧 → 填色/线义」的管线；
 *  不是学术边界，也不用于任何现代政治主张。包由 data/history/*.json 提供，
 *  渲染只读，不写笔记。
 */

export type HistoryKind = "state" | "vassal" | "tribe" | "zhou";
export type HistoryLine = "solid" | "dashed" | "dotted";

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
}

export interface HistoryKeyframe {
  year: number;
  label: string;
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
  note?: string;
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
  version: 1;
  bounds: HistoryBounds;
  range: { from: number; to: number };
  defaultYear: number;
  periods: HistoryPeriod[];
  keyframes: HistoryKeyframe[];
  events?: HistoryEvent[];
  sources?: HistorySource[];
}

const KINDS: HistoryKind[] = ["state", "vassal", "tribe", "zhou"];
const LINES: HistoryLine[] = ["solid", "dashed", "dotted"];

function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isBounds(v: unknown): v is HistoryBounds {
  if (!v || typeof v !== "object") return false;
  const b = v as Partial<HistoryBounds>;
  return finite(b.west) && finite(b.east) && finite(b.south) && finite(b.north) && b.west < b.east && b.south < b.north;
}

function isFeature(v: unknown): v is HistoryFeature {
  if (!v || typeof v !== "object") return false;
  const f = v as Partial<HistoryFeature>;
  if (typeof f.id !== "string" || !f.id) return false;
  if (typeof f.name !== "string" || !f.name) return false;
  if (!KINDS.includes(f.kind as HistoryKind)) return false;
  if (typeof f.color !== "string" || !/^#[0-9a-f]{6}$/i.test(f.color)) return false;
  if (!Array.isArray(f.rings) || f.rings.length === 0) return false;
  for (const ring of f.rings) {
    if (!Array.isArray(ring) || ring.length < 6 || ring.length % 2 !== 0) return false;
    for (const n of ring) if (!finite(n)) return false;
  }
  if (f.label !== undefined) {
    if (!Array.isArray(f.label) || f.label.length !== 2 || !finite(f.label[0]) || !finite(f.label[1])) return false;
  }
  if (f.line !== undefined && !LINES.includes(f.line)) return false;
  return true;
}

export function isHistoryPack(doc: unknown): doc is HistoryPack {
  if (!doc || typeof doc !== "object") return false;
  const p = doc as Partial<HistoryPack>;
  if (p.version !== 1 || typeof p.id !== "string" || typeof p.name !== "string") return false;
  if (!isBounds(p.bounds)) return false;
  if (!p.range || !finite(p.range.from) || !finite(p.range.to) || p.range.from > p.range.to) return false;
  if (!finite(p.defaultYear)) return false;
  if (!Array.isArray(p.periods) || p.periods.length === 0) return false;
  if (!Array.isArray(p.keyframes) || p.keyframes.length === 0) return false;
  for (const k of p.keyframes) {
    if (!k || !finite(k.year) || typeof k.label !== "string" || !Array.isArray(k.features)) return false;
    if (k.features.length === 0 || !k.features.every(isFeature)) return false;
  }
  return true;
}

/** 年份 → 当年生效的关键帧；超出包范围返回 null。 */
export function resolveKeyframe(pack: HistoryPack, year: number): HistoryKeyframe | null {
  if (!finite(year) || year < pack.range.from || year > pack.range.to) return null;
  let best: HistoryKeyframe | null = null;
  for (const k of pack.keyframes) {
    if (k.year <= year && (!best || k.year > best.year)) best = k;
  }
  return best;
}

/** 状态栏/提示用的短年份：-403 → 前403，2026 → 2026。 */
export function historyYearLabel(year: number): string {
  const y = Math.round(year);
  return y < 0 ? `前${-y}` : String(y);
}
