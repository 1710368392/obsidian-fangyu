/** 路线笔刷库：路线外观的可复用「笔刷」。
 *
 *  与旧的 `风格` 预设的关系：
 *  - `风格` 仍是语义（行军 / 驿道 / 迁徙……），决定颜色族与默认语义；
 *  - `笔刷` 是视觉参数包，决定线怎么画。路线可只写笔刷，也可在路线/线段上覆盖字段。
 *  - 没写笔刷的旧路线继续走 ROUTE_PRESETS，视觉不变。
 */

export type RouteDash =
  | "solid"
  | "dashed"
  | "dotted"
  | "dashdot"
  | "longdash"
  | "sparse"
  | "custom";

export type RouteArrow = "end" | "start" | "both" | "none";
export type RouteArrowShape = "tri" | "barb" | "open" | "repeat";
export type RouteFlowMode = "dash" | "particles" | "pulse" | "none";
export type RouteTexture = "none" | "rail" | "wake" | "foot" | "ember";

/** 一条路线可解析的完整视觉参数。字段名刻意与旧路线 frontmatter 对齐。 */
export interface RouteBrushSpec {
  /** `auto` = 跟随路线颜色 / 图层颜色 / 风格族色 */
  color: string | "auto";
  dash: RouteDash;
  dashPattern: number[];
  width: number;
  curve: number;
  /** 0–0.6：越靠终点越细 */
  taper: number;
  opacity: number;
  /** 纸色衬底，压在省界上防断线 */
  casing: boolean;
  glow: number;
  arrow: RouteArrow;
  arrowShape: RouteArrowShape;
  /** 沿线重复箭头的间距；0 = 只在端点画 */
  arrowSpacing: number;
  flow: number;
  flowMode: RouteFlowMode;
  texture: RouteTexture;
  /** 沿线题名 */
  label: boolean;
  /** 选中路线时画编号站点手柄 */
  stopMarks: boolean;
}

export interface RouteBrush {
  id: string;
  name: string;
  group: string;
  builtin: boolean;
  spec: RouteBrushSpec;
}

export const ROUTE_BRUSH_GROUPS = ["行军", "交通", "人文", "关系", "自定义"] as const;
export const DEFAULT_ROUTE_BRUSH_ID = "march";

export const ROUTE_BRUSH_DEFAULTS: RouteBrushSpec = {
  color: "auto",
  dash: "solid",
  dashPattern: [10, 4],
  width: 2.2,
  curve: 0.18,
  taper: 0,
  opacity: 1,
  casing: true,
  glow: 0,
  arrow: "end",
  arrowShape: "tri",
  arrowSpacing: 0,
  flow: 0,
  flowMode: "dash",
  texture: "none",
  label: false,
  stopMarks: true,
};

const b = (spec: Partial<RouteBrushSpec>): RouteBrushSpec => ({ ...ROUTE_BRUSH_DEFAULTS, ...spec });

export const BUILTIN_ROUTE_BRUSHES: RouteBrush[] = [
  {
    id: "march", name: "行军·墨褐", group: "行军", builtin: true,
    spec: b({ color: "#8c6d4f", dash: "solid", width: 2.2, curve: 0.18, arrow: "end", arrowShape: "tri", casing: true, flow: 0.35, flowMode: "dash", label: true }),
  },
  {
    id: "sprint", name: "急行·飞白", group: "行军", builtin: true,
    spec: b({ color: "#a8895a", dash: "dashed", width: 2.0, curve: 0.12, arrow: "end", arrowShape: "open", flow: 1.4, taper: 0.18, glow: 1, label: true }),
  },
  {
    id: "encircle", name: "合围·双锋", group: "行军", builtin: true,
    spec: b({ color: "#b0563f", dash: "solid", width: 2.0, curve: 0.36, arrow: "both", arrowShape: "barb", flow: 0.2, glow: 1, label: true }),
  },
  {
    id: "ambush", name: "伏击·断线", group: "行军", builtin: true,
    spec: b({ color: "#6d6a5e", dash: "custom", dashPattern: [2, 7], width: 1.4, curve: 0.26, arrow: "end", arrowShape: "tri", casing: false, flow: 0.5, label: false }),
  },
  {
    id: "post", name: "驿传·点划", group: "交通", builtin: true,
    spec: b({ color: "#5b7d8c", dash: "dashdot", width: 1.8, curve: 0.14, arrow: "none", flow: 0.9, label: true }),
  },
  {
    id: "canal", name: "漕运·水痕", group: "交通", builtin: true,
    spec: b({ color: "#4f7b83", dash: "solid", width: 3.0, curve: 0.24, arrow: "none", flow: 0.4, texture: "wake", glow: 2, label: true }),
  },
  {
    id: "trade", name: "商旅·疏点", group: "交通", builtin: true,
    spec: b({ color: "#a8895a", dash: "dotted", width: 1.5, curve: 0.3, arrow: "both", arrowShape: "open", flow: 0.2, label: false }),
  },
  {
    id: "migrate", name: "迁徙·长弧", group: "人文", builtin: true,
    spec: b({ color: "#7d6b8c", dash: "dashed", width: 2.8, curve: 0.55, arrow: "end", arrowShape: "tri", flow: 0.35, taper: 0.28, glow: 1, label: true }),
  },
  {
    id: "pilgrim", name: "朝圣·香灰", group: "人文", builtin: true,
    spec: b({ color: "#7d8b7a", dash: "sparse", width: 1.4, curve: 0.34, arrow: "end", arrowShape: "open", casing: false, flow: 0.25, glow: 2, label: false }),
  },
  {
    id: "relation", name: "关系·虚界", group: "关系", builtin: true,
    spec: b({ color: "#6d8c6b", dash: "dotted", width: 1.2, curve: 0.32, arrow: "both", arrowShape: "open", casing: false, flow: 0, label: false }),
  },
  {
    id: "fire", name: "赤壁火线", group: "自定义", builtin: true,
    spec: b({ color: "#b04a35", dash: "custom", dashPattern: [10, 4], width: 2.6, curve: 0.2, arrow: "end", arrowShape: "barb", flow: 1.8, glow: 6, texture: "ember", label: true }),
  },
  {
    id: "night", name: "夜袭·星屑", group: "自定义", builtin: true,
    spec: b({ color: "#3e5f7b", dash: "dashed", width: 1.6, curve: 0.4, arrow: "end", arrowShape: "tri", flow: 1.2, flowMode: "particles", glow: 4, label: false }),
  },
];

let customBrushes = new Map<string, RouteBrush>();

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

const DASHES: readonly RouteDash[] = ["solid", "dashed", "dotted", "dashdot", "longdash", "sparse", "custom"];
const ARROWS: readonly RouteArrow[] = ["end", "start", "both", "none"];
const ARROW_SHAPES: readonly RouteArrowShape[] = ["tri", "barb", "open", "repeat"];
const FLOW_MODES: readonly RouteFlowMode[] = ["dash", "particles", "pulse", "none"];
const TEXTURES: readonly RouteTexture[] = ["none", "rail", "wake", "foot", "ember"];

/** 把任意来源（data.json / 导入的 JSON / 手写）的 spec 夹回可渲染范围。
 *  目的不是纠错，是**挡毒**：一个 width: 1e6 或 dash: {} 能让整张图重绘抛错。 */
export function sanitizeRouteBrushSpec(raw: unknown): RouteBrushSpec {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const d = ROUTE_BRUSH_DEFAULTS;
  const pattern = Array.isArray(o.dashPattern)
    ? o.dashPattern.slice(0, 8).map((n: unknown) => clamp(n, 0, 200, d.dashPattern[0])).filter((n: number) => n > 0)
    : [];
  return {
    color: safeBrushColor(o.color) ?? d.color,
    dash: oneOf(o.dash, DASHES, d.dash),
    dashPattern: pattern.length ? pattern : [...d.dashPattern],
    width: clamp(o.width, 0.2, 24, d.width),
    curve: clamp(o.curve, 0, 2, d.curve),
    taper: clamp(o.taper, 0, 0.9, d.taper),
    opacity: clamp(o.opacity, 0.05, 1, d.opacity),
    casing: typeof o.casing === "boolean" ? o.casing : d.casing,
    glow: clamp(o.glow, 0, 24, d.glow),
    arrow: oneOf(o.arrow, ARROWS, d.arrow),
    arrowShape: oneOf(o.arrowShape, ARROW_SHAPES, d.arrowShape),
    arrowSpacing: clamp(o.arrowSpacing, 0, 240, d.arrowSpacing),
    flow: clamp(o.flow, 0, 6, d.flow),
    flowMode: oneOf(o.flowMode, FLOW_MODES, d.flowMode),
    texture: oneOf(o.texture, TEXTURES, d.texture),
    label: typeof o.label === "boolean" ? o.label : d.label,
    stopMarks: typeof o.stopMarks === "boolean" ? o.stopMarks : d.stopMarks,
  };
}

/** 一条笔刷的完整校验；缺 id/name/spec 直接判废（返回 null）。 */
export function sanitizeRouteBrush(raw: unknown): RouteBrush | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, any>) : null;
  if (!o) return null;
  const id = String(o.id ?? "").trim();
  const name = String(o.name ?? "").trim();
  if (!id || !name || !o.spec || typeof o.spec !== "object") return null;
  return {
    id,
    name,
    group: String(o.group ?? "").trim() || "自定义",
    builtin: false,
    spec: sanitizeRouteBrushSpec(o.spec),
  };
}

/** 列表校验：丢废条目、按 id 去重（后写的覆盖先写的）。 */
export function sanitizeRouteBrushList(list: unknown): RouteBrush[] {
  if (!Array.isArray(list)) return [];
  const out = new Map<string, RouteBrush>();
  for (const raw of list) {
    const b = sanitizeRouteBrush(raw);
    if (b) out.set(b.id, b);
  }
  return [...out.values()];
}

/** 启动时/设置变更后把用户笔刷灌进注册表；同名 id 以用户笔刷为准。 */
export function setCustomRouteBrushes(list: RouteBrush[] | undefined): void {
  customBrushes = new Map();
  for (const item of sanitizeRouteBrushList(list)) {
    customBrushes.set(item.id, item);
  }
}

export function customRouteBrushList(): RouteBrush[] {
  return [...customBrushes.values()];
}

export function allRouteBrushes(): RouteBrush[] {
  return [...BUILTIN_ROUTE_BRUSHES, ...customBrushes.values()];
}

export function routeBrushById(id: string | undefined): RouteBrush | null {
  if (!id) return null;
  return customBrushes.get(id) ?? BUILTIN_ROUTE_BRUSHES.find((x) => x.id === id) ?? null;
}

export function routeBrushSpec(
  brushId: string | undefined,
  overrides?: Partial<RouteBrushSpec> | null
): RouteBrushSpec | null {
  const brush = routeBrushById(brushId);
  if (!brush) return null;
  const out: RouteBrushSpec = { ...ROUTE_BRUSH_DEFAULTS, ...brush.spec };
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (v !== undefined && v !== null) (out as any)[k] = v;
    }
  }
  return out;
}

/** 新建自定义笔刷（UI 用；不落盘，调用方负责 saveSettings）。
 *  spec 走同一套消毒：来源可能是手写笔记里解析出来的值，不能假定它可渲染。 */
export function makeRouteBrush(name: string, spec: RouteBrushSpec): RouteBrush {
  return {
    id: "RB" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: name.trim() || "自定义笔刷",
    group: "自定义",
    builtin: false,
    spec: sanitizeRouteBrushSpec(spec),
  };
}

/** 把 CSS/canvas 允许的颜色值夹一下，避免笔刷库把任意字符串写进路线笔记 */
export function safeBrushColor(v: unknown): string | "auto" | null {
  const s = String(v ?? "").trim();
  if (!s || s === "auto" || /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return s || "auto";
  return null;
}

const STYLE_BRUSH: Record<string, string> = {
  行军: "march", 急行: "sprint", 进攻: "encircle", 合围: "encircle", 撤退: "sprint",
  驿道: "post", 铁路: "post", 航线: "post", 水路: "canal", 商路: "trade",
  迁徙: "migrate", 朝圣: "pilgrim", 巡幸: "migrate", 传承: "pilgrim",
  关系: "relation", 影响: "relation",
};

/** 语义风格 → 新建路线的默认笔刷。用户之后可以在路线工作室里换。 */
export function brushForStyle(style: string | undefined): string {
  return STYLE_BRUSH[style || ""] ?? DEFAULT_ROUTE_BRUSH_ID;
}
