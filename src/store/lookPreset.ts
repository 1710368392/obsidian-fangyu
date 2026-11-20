/** 图志外观 preset（2026-11-14 立项 Ⅱ-a，见 docs/03-路线图 §3.2）
 *
 *  只搬「长相」：图层样式、层图标、层不透明度。
 *  不搬：`filter` / `members`（数据类，换个库就对不上）、`placeLabels` / `feedback`
 *  （视图类，23 号 §八#7 拍过「不放数据文件」）。
 *
 *  Ⅱ-a 的语义是「导出 → 换台机器 / 给朋友 → 导入套用」：按**层名**匹配现有层，
 *  覆盖 style / icon / alpha，其余字段原样保留。不做「preset < 图层 < 点」的三层
 *  优先级合流——那是 Ⅱ-b，要动渲染侧。
 */

import type { App } from "obsidian";
import type { DockLayer } from "../settings";

export const LOOK_PATH = "方舆/look.preset.json";

export interface LookLayer {
  name: string;
  style?: DockLayer["style"];
  icon?: string;
  alpha?: number;
}

export interface LookPreset {
  format: "fangyu-look/1";
  schema: 1;
  exportedAt?: string;
  layers: LookLayer[];
}

const SHAPES = new Set(["circle", "square", "diamond", "triangle"]);

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** 从现有图层里抽外观；顺序按栈序（大在前），方便人读。 */
export function buildLookPreset(layers: DockLayer[], now = new Date()): LookPreset {
  const list = [...layers].sort((a, b) => b.order - a.order);
  const out: LookLayer[] = [];
  for (const l of list) {
    const item: LookLayer = { name: l.name };
    if (l.style && Object.keys(l.style).length) item.style = clone(l.style);
    if (l.icon) item.icon = l.icon;
    if (typeof l.alpha === "number" && l.alpha !== 1) item.alpha = l.alpha;
    if (item.style || item.icon || item.alpha !== undefined) out.push(item);
  }
  return { format: "fangyu-look/1", schema: 1, exportedAt: now.toISOString(), layers: out };
}

/** 套用：按层名匹配，只覆盖外观三项；filter / members / hidden 等原样保留。 */
export function applyLookPreset(
  layers: DockLayer[],
  preset: LookPreset
): { layers: DockLayer[]; applied: string[]; skipped: string[] } {
  const byName = new Map(preset.layers.map((x) => [x.name, x]));
  const applied: string[] = [];
  const used = new Set<string>();

  const next = layers.map((l) => {
    const item = byName.get(l.name);
    if (!item) return l;
    used.add(l.name);
    applied.push(l.name);
    const merged: DockLayer = { ...l };
    if (item.style) merged.style = { ...l.style, ...clone(item.style) };
    if (item.icon !== undefined) merged.icon = item.icon;
    if (item.alpha !== undefined) merged.alpha = item.alpha;
    return merged;
  });

  const skipped = preset.layers.filter((x) => !used.has(x.name)).map((x) => x.name);
  return { layers: next, applied, skipped };
}

/** 解析并做基本消毒：不认识的东西丢掉，别把坏 style 灌进设置。 */
export function parseLookPreset(text: string): { preset: LookPreset | null; error?: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { preset: null, error: "不是合法 JSON" };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { preset: null, error: "顶层不是对象" };
  const doc = raw as Record<string, unknown>;
  if (doc.format !== "fangyu-look/1") return { preset: null, error: `format 应为 fangyu-look/1，实际 ${String(doc.format)}` };
  if (doc.schema !== 1) return { preset: null, error: `schema 应为 1，实际 ${String(doc.schema)}` };
  if (!Array.isArray(doc.layers)) return { preset: null, error: "layers 不是数组" };

  const layers: LookLayer[] = [];
  for (const item of doc.layers) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    if (typeof o.name !== "string" || !o.name) continue;
    const layer: LookLayer = { name: o.name };
    if (o.style && typeof o.style === "object" && !Array.isArray(o.style)) {
      const s = o.style as Record<string, unknown>;
      const style: DockLayer["style"] = {};
      if (typeof s.color === "string") style.color = s.color;
      if (typeof s.shape === "string" && SHAPES.has(s.shape)) style.shape = s.shape as DockLayer["style"]["shape"];
      if (typeof s.size === "number" && Number.isFinite(s.size)) style.size = s.size;
      if (typeof s.stroke === "boolean") style.stroke = s.stroke;
      if (typeof s.labelSize === "number" && Number.isFinite(s.labelSize)) style.labelSize = s.labelSize;
      if (typeof s.pointLabelSize === "number" && Number.isFinite(s.pointLabelSize)) style.pointLabelSize = s.pointLabelSize;
      if (Object.keys(style).length) layer.style = style;
    }
    if (typeof o.icon === "string") layer.icon = o.icon;
    if (typeof o.alpha === "number" && Number.isFinite(o.alpha)) layer.alpha = Math.min(1, Math.max(0, o.alpha));
    layers.push(layer);
  }
  return { preset: { format: "fangyu-look/1", schema: 1, layers }, error: undefined };
}

export function serializeLookPreset(preset: LookPreset): string {
  return JSON.stringify(preset, null, 2) + "\n";
}

/** 读 `<库根>/方舆/look.preset.json`；不存在返回 error 而不是抛错。 */
export async function readLookPreset(app: App): Promise<{ preset: LookPreset | null; error?: string }> {
  try {
    const text = await app.vault.adapter.read(LOOK_PATH);
    return parseLookPreset(text);
  } catch {
    return { preset: null, error: `读不到 ${LOOK_PATH}` };
  }
}

export async function writeLookPreset(app: App, preset: LookPreset): Promise<boolean> {
  try {
    await app.vault.adapter.write(LOOK_PATH, serializeLookPreset(preset));
    return true;
  } catch {
    return false;
  }
}
