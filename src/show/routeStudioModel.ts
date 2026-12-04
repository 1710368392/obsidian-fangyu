/** 路线工作台模型（方案 B）：骨架 / 皮肤 / 动画三层。
 *
 *  存在插件设置里（按库隔离），不碰路线笔记的 frontmatter——旧路线继续可读，
 *  新绘制的骨架是独立对象，之后要迁进路线册只需换一层存储。
 */

export type RouteCurve = "line" | "poly" | "smooth";

export interface RouteBrushPreset {
  id: string;
  name: string;
  curve: RouteCurve;
  /** 采样间距（px）：越小越贴合手绘，越大越平滑 */
  spacing: number;
  /** 终点吸附半径（px） */
  snapPx: number;
  builtin?: boolean;
}

export interface RoutePoint {
  lng: number;
  lat: number;
}

/** 线上的站点：有顺序、有名字、可带日期与备注。
 *  kind=place 的 placeId 指向地点笔记；coord 用内联坐标；missing 只留原文占位。 */
export interface RouteAnchor {
  id: string;
  kind: "place" | "coord" | "missing";
  name: string;
  placeId?: string;
  lat?: number;
  lng?: number;
  /** 原文日期写法（展示用） */
  date?: string;
  /** 解析后的世界年 */
  year?: number | null;
  note?: string;
}

export interface RouteSkeleton {
  id: string;
  name: string;
  presetId: string;
  /** 挂靠图层的 id：按起点标点 fromId 所在层归属；空 = 起点未收纳（虚拟行可见） */
  layerId?: string;
  fromId: string;
  toId: string;
  viaIds: string[];
  points: RoutePoint[];
  createdAt: number;
  /** 站点清单（新模型）。旧骨架没有此字段时，读侧从 fromId/toId/viaIds 派生。 */
  anchors?: RouteAnchor[];
  /** 迁移来源：老路线笔记 path。用于一次性迁移去重，不参与渲染。 */
  migratedFrom?: string;
}

export interface RouteSkinLayer {
  id: string;
  name: string;
  color: string;
  width: number;
  opacity: number;
  dash: "solid" | "dashed" | "dotted";
  on: boolean;
  /** 箭头：末端一个 / 沿线重复 / 不画 */
  arrow?: "none" | "end" | "along";
  /** 锥度 0–1：0 = 等宽，1 = 末端收成尖 */
  taper?: number;
  /** 衬底加宽（px）：>0 时先画一层更宽的淡色底，让线从底图上跳出来 */
  casing?: number;
  /** 发光 0–1 */
  glow?: number;
  /** 段作用域：第 i 段 = 锚点 i → i+1；空 = 整条线都画 */
  segment?: number;
  /** 流速（老路线迁移字段）：0 = 静止，>0 沿箭头方向流动 */
  flow?: number;
  /** 流动方式（对齐老路线的 RouteFlowMode） */
  flowMode?: "dash" | "particles" | "pulse";
  /** 纹理（对齐老路线的 RouteTexture） */
  texture?: "rail" | "wake" | "foot" | "ember";
  /** 是否在线上画标签 */
  label?: boolean;
  /** 是否画站点标记 */
  stopMarks?: boolean;
}

export type RouteAnimMode = "travel" | "grow";

export interface RouteAnimClip {
  id: string;
  mode: RouteAnimMode;
  from: number;
  to: number;
}

export interface RouteStudioData {
  customPresets: RouteBrushPreset[];
  skeletons: RouteSkeleton[];
  skins: Record<string, RouteSkinLayer[]>;
  anims: Record<string, RouteAnimClip[]>;
  /** 当前选中的骨架 id（仅 UI 状态，写盘便于下次打开接着改） */
  activeSkeleton?: string;
  /** 当前绘制预设 */
  activePreset?: string;
  /** 交战事件表（按线 id）：一条线承载的多场交战，存 `交战:` DSL 字符串数组。
   *  概念上事件引用线、不属于线；与骨架分开存，便于独立增删。 */
  engagements?: Record<string, string[]>;
}

export const BUILTIN_PRESETS: RouteBrushPreset[] = [
  { id: "straight", name: "直线", curve: "line", spacing: 28, snapPx: 18, builtin: true },
  { id: "poly", name: "折线", curve: "poly", spacing: 36, snapPx: 18, builtin: true },
  { id: "smooth", name: "平滑", curve: "smooth", spacing: 14, snapPx: 18, builtin: true },
  { id: "ribbon", name: "宽带", curve: "smooth", spacing: 10, snapPx: 22, builtin: true },
];

export function emptyRouteStudio(): RouteStudioData {
  // 默认不开启绘制：Alt+拖拽走默认直线预设，选了画笔才进自由绘制
  return { customPresets: [], skeletons: [], skins: {}, anims: {}, engagements: {} };
}

/** 每个图志一份工作台数据：换图志不串台，删图志不影响别家。 */
export type RouteStudioMap = Record<string, RouteStudioData>;

/** 与 atlasStore.SYSTEM_ATLAS_ID 同值；模型层不 import 存储层，避免把 js-yaml 带进测试。 */
export const DEFAULT_ATLAS_ID = "atlas_system_earth";

const finite = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const clampNum = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const strOr = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** 读盘/换版本的单一消毒入口：坏字段丢掉、数字夹进有意义范围、id 必填。
 *  缺 skins/anims 的骨架补默认皮肤，避免「画得出来但改不了」。 */
export function normalizeRouteStudio(raw: unknown): RouteStudioData {
  const src = rec(raw);
  const presets: RouteBrushPreset[] = [];
  for (const item of Array.isArray(src.customPresets) ? src.customPresets : []) {
    const p = rec(item);
    const id = strOr(p.id);
    if (!id || id.startsWith("preset_builtin")) continue;
    const curve = p.curve === "line" || p.curve === "poly" || p.curve === "smooth" ? p.curve : "smooth";
    presets.push({
      id,
      name: strOr(p.name, "自定义笔刷"),
      curve,
      spacing: clampNum(finite(p.spacing, 14), 4, 120),
      snapPx: clampNum(finite(p.snapPx, 18), 0, 80),
    });
  }
  const skeletons: RouteSkeleton[] = [];
  for (const item of Array.isArray(src.skeletons) ? src.skeletons : []) {
    const s = rec(item);
    const id = strOr(s.id);
    const points: RoutePoint[] = [];
    for (const p of Array.isArray(s.points) ? s.points : []) {
      const q = rec(p);
      if (typeof q.lng === "number" && Number.isFinite(q.lng) && typeof q.lat === "number" && Number.isFinite(q.lat)) {
        points.push({ lng: q.lng, lat: q.lat });
      }
    }
    if (!id || points.length < 2) continue;
    const anchors: RouteAnchor[] = [];
    for (const item of Array.isArray(s.anchors) ? s.anchors : []) {
      const a = rec(item);
      const aid = strOr(a.id);
      const name = strOr(a.name);
      if (!aid || !name) continue;
      const kind = a.kind === "coord" || a.kind === "missing" ? a.kind : "place";
      const yearNum = a.year === null || a.year === undefined || a.year === "" ? null : finite(a.year, NaN);
      anchors.push({
        id: aid,
        kind,
        name,
        placeId: strOr(a.placeId) || undefined,
        lat: typeof a.lat === "number" && Number.isFinite(a.lat) ? a.lat : undefined,
        lng: typeof a.lng === "number" && Number.isFinite(a.lng) ? a.lng : undefined,
        date: strOr(a.date) || undefined,
        year: Number.isFinite(yearNum) ? yearNum : null,
        note: strOr(a.note) || undefined,
      });
    }
    skeletons.push({
      id,
      name: strOr(s.name, "未命名骨架"),
      presetId: strOr(s.presetId, "smooth"),
      layerId: strOr(s.layerId) || undefined,
      fromId: strOr(s.fromId),
      toId: strOr(s.toId),
      viaIds: (Array.isArray(s.viaIds) ? s.viaIds : []).filter((v): v is string => typeof v === "string" && !!v),
      points,
      createdAt: finite(s.createdAt, 0),
      anchors: anchors.length ? anchors : undefined,
      migratedFrom: strOr(s.migratedFrom) || undefined,
    });
  }
  const skins: Record<string, RouteSkinLayer[]> = {};
  const rawSkins = rec(src.skins);
  for (const sk of skeletons) {
    const list: RouteSkinLayer[] = [];
    for (const item of Array.isArray(rawSkins[sk.id]) ? (rawSkins[sk.id] as unknown[]) : []) {
      const l = rec(item);
      const id = strOr(l.id);
      if (!id) continue;
      list.push({
        id,
        name: strOr(l.name, "皮肤层"),
        color: /^#[0-9a-f]{6}$/i.test(strOr(l.color)) ? strOr(l.color) : "#1b3fa0",
        width: clampNum(finite(l.width, 2.4), 0.5, 16),
        opacity: clampNum(finite(l.opacity, 1), 0, 1),
        dash: l.dash === "dashed" || l.dash === "dotted" ? l.dash : "solid",
        on: l.on !== false,
        arrow: l.arrow === "end" || l.arrow === "along" ? l.arrow : "none",
        taper: clampNum(finite(l.taper, 0), 0, 1),
        casing: clampNum(finite(l.casing, 0), 0, 8),
        glow: clampNum(finite(l.glow, 0), 0, 1),
        segment: Number.isFinite(l.segment) && Number(l.segment) >= 0 ? Math.floor(Number(l.segment)) : undefined,
        flow: typeof l.flow === "number" && Number.isFinite(l.flow) && l.flow > 0 ? clampNum(l.flow, 0, 10) : undefined,
        flowMode: l.flowMode === "dash" || l.flowMode === "particles" || l.flowMode === "pulse" ? l.flowMode : undefined,
        texture: l.texture === "rail" || l.texture === "wake" || l.texture === "foot" || l.texture === "ember" ? l.texture : undefined,
        label: l.label === true ? true : undefined,
        stopMarks: l.stopMarks === true ? true : undefined,
      });
    }
    skins[sk.id] = list.length ? list : defaultSkins();
  }
  const anims: Record<string, RouteAnimClip[]> = {};
  const rawAnims = rec(src.anims);
  for (const sk of skeletons) {
    const list: RouteAnimClip[] = [];
    for (const item of Array.isArray(rawAnims[sk.id]) ? (rawAnims[sk.id] as unknown[]) : []) {
      const a = rec(item);
      const id = strOr(a.id);
      if (!id) continue;
      const from = finite(a.from, 0);
      const to = finite(a.to, from + 1);
      list.push({
        id,
        mode: a.mode === "grow" ? "grow" : "travel",
        from: Math.min(from, to),
        to: Math.max(from, to),
      });
    }
    anims[sk.id] = list;
  }
  const engagements: Record<string, string[]> = {};
  const rawEng = rec(src.engagements);
  for (const sk of skeletons) {
    const list: unknown[] = Array.isArray(rawEng[sk.id]) ? (rawEng[sk.id] as unknown[]) : [];
    const clean = list.filter((v): v is string => typeof v === "string" && !!v.trim());
    if (clean.length) engagements[sk.id] = clean;
  }
  const activeSkeleton = strOr(src.activeSkeleton);
  return {
    customPresets: presets,
    skeletons,
    skins,
    anims,
    engagements,
    activeSkeleton: skeletons.some((s) => s.id === activeSkeleton) ? activeSkeleton : skeletons[0]?.id,
  };
}

/** 当前图志的工作台数据（唯一的取用入口）。
 *  旧数据只有一份全局 `routeStudio`：第一次被读时迁到当时的图志，随后各图志互不可见。 */
export function routeStudioOf(settings: {
  activeAtlasId?: string;
  routeStudio?: RouteStudioData;
  routeStudios?: RouteStudioMap;
}): RouteStudioData {
  const map = settings.routeStudios ?? (settings.routeStudios = {});
  const id = settings.activeAtlasId || DEFAULT_ATLAS_ID;
  const existing = map[id];
  if (existing) {
    stripStaleDrawPreset(existing);
    return existing;
  }
  const migrated = normalizeRouteStudio(settings.routeStudio);
  delete settings.routeStudio;
  map[id] = migrated;
  return migrated;
}

/** 指定图志的工作台数据（导入/恢复用；不会迁移旧字段）。 */
export function studioForAtlas(settings: {
  routeStudios?: RouteStudioMap;
}, atlasId: string): RouteStudioData {
  const map = settings.routeStudios ?? (settings.routeStudios = {});
  const id = atlasId || DEFAULT_ATLAS_ID;
  return map[id] ?? (map[id] = emptyRouteStudio());
}

/** 插件启动时把已落盘的所有图志数据过一遍消毒器（幂等；没变化就不写盘）。 */
export function normalizeRouteStudios(settings: {
  routeStudio?: RouteStudioData;
  routeStudios?: RouteStudioMap;
}): boolean {
  let changed = false;
  if (settings.routeStudios) {
    const next: RouteStudioMap = {};
    for (const [id, value] of Object.entries(settings.routeStudios)) {
      const norm = normalizeRouteStudio(value);
      next[id] = norm;
      if (JSON.stringify(norm) !== JSON.stringify(value)) changed = true;
    }
    if (changed) settings.routeStudios = next;
  }
  if (settings.routeStudio) {
    const norm = normalizeRouteStudio(settings.routeStudio);
    if (JSON.stringify(norm) !== JSON.stringify(settings.routeStudio)) changed = true;
    settings.routeStudio = norm;
  }
  return changed;
}

/** 撤销快照：深拷贝 + 原地回填（保留外部持有的对象引用）。 */
export function cloneStudio(d: RouteStudioData): RouteStudioData {
  return JSON.parse(JSON.stringify(d)) as RouteStudioData;
}

export function replaceStudio(target: RouteStudioData, snapshot: RouteStudioData): void {
  for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k];
  Object.assign(target, cloneStudio(snapshot));
}

export function allPresets(d: RouteStudioData | undefined): RouteBrushPreset[] {
  return [...BUILTIN_PRESETS, ...(d?.customPresets ?? [])];
}

export function presetOf(d: RouteStudioData | undefined, id: string | undefined): RouteBrushPreset {
  return allPresets(d).find((p) => p.id === id) ?? BUILTIN_PRESETS[2];
}

export function defaultSkins(): RouteSkinLayer[] {
  return [{
    id: "base", name: "主笔", color: "#1b3fa0", width: 2.4, opacity: 1, dash: "solid", on: true,
  }];
}

/* ── 路线工作台 B 第一版 P0：可纯函数化的采样 / 端点 / 取消 / 写盘规则 ──
 * 这些函数不碰 DOM、不碰 settings 单例，供交互层与渲染层共用，并由 test/run120 锁行为。 */

export interface StudioScreenPoint { x: number; y: number; }

const near = (a: StudioScreenPoint, b: StudioScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y) <= 0.01;

/** 起终点以「命中的标点投影中心」为准，不取按下/松手的像素。
 *  采样轨迹可能为空或只有一个点，都要保证首尾落在两端标点上。 */
export function withSketchEndpoints<T extends StudioScreenPoint>(pts: T[], start: T, end: T): T[] {
  if (pts.length === 0) return near(start, end) ? [start] : [start, end];
  const out: T[] = [start];
  for (let i = 1; i < pts.length - 1; i++) {
    if (!near(pts[i], out[out.length - 1])) out.push(pts[i]);
  }
  if (!near(end, out[out.length - 1])) out.push(end);
  else out[out.length - 1] = end; // 命中点的投影值优先于采样值（哪怕只差几像素）
  return out;
}

/** 采样侧读 curve：直线只留两端（中间点全丢），折线/平滑保留手绘采样点。 */
export function sampledByCurve<T extends StudioScreenPoint>(pts: T[], curve: RouteCurve): T[] {
  if (curve === "line") return pts.length ? [pts[0], pts[pts.length - 1]] : [];
  return pts.slice();
}

/** 渲染侧读 curve：smooth 用一次 Chaikin 切角把折线变成平滑曲线，line/poly 原样。
 *  首尾点永不移动——骨架两端必须钉在标点中心。 */
export function shapedByCurve<T extends StudioScreenPoint>(pts: T[], curve: RouteCurve): T[] {
  if (curve !== "smooth" || pts.length < 3) return pts.slice();
  const out: T[] = [pts[0]];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    out.push({ ...a, x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 } as T);
    out.push({ ...a, x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 } as T);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** snapPx 真正生效：返回吸附半径内最近候选的索引，-1 = 不吸附。 */
export function nearestSnapIndex<T extends StudioScreenPoint>(cands: T[], x: number, y: number, snapPx: number): number {
  const r = Number.isFinite(snapPx) && snapPx > 0 ? snapPx : 12;
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < cands.length; i++) {
    const d = Math.hypot(cands[i].x - x, cands[i].y - y);
    if (d <= r && d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** 球模式：任一样本投影到背面（visible=false）就拒绝提交，避免断线/空骨架。 */
export function drawPathVisible(flags: boolean[]): boolean {
  return flags.length >= 2 && flags.every((f) => f);
}

/** 收线判定：pointercancel / 没命中终点 / 非绘制态一律不提交。 */
export function canCommitSketch(o: { cancelled: boolean; hasTarget: boolean; drawMode: boolean }): boolean {
  return !o.cancelled && o.hasTarget && o.drawMode;
}

/** activePreset 只活在当前会话内存：不写进 settings，杜绝跨会话残留与静默劫持 Alt。 */
let sessionDrawPreset: string | undefined;
export function enterRouteDraw(id: string): void { sessionDrawPreset = id; }
export function exitRouteDraw(): void { sessionDrawPreset = undefined; }
export function activeDrawPreset(): string | undefined { return sessionDrawPreset; }

/** 旧数据里可能已经有 activePreset：读到就剥掉，后续写盘也会被 studioForSave 清掉。 */
export function stripStaleDrawPreset(studio: RouteStudioData): void { delete studio.activePreset; }

/** 所有 settings 写盘都要过这里：抄一份干净的 routeStudio / routeStudios，去掉仅内存态的
 *  activePreset；其余字段、其余设置原样保留，仍交给 plugin.saveData 的串行队列。 */
export function studioForSave<T extends object>(settings: T): T {
  const src = settings as { routeStudio?: RouteStudioData; routeStudios?: RouteStudioMap };
  const legacy = src.routeStudio;
  const map = src.routeStudios;
  const legacyDirty = !!legacy && "activePreset" in legacy;
  const mapDirty = !!map && Object.values(map).some((s) => !!s && "activePreset" in s);
  if (!legacyDirty && !mapDirty) return settings;
  const copy = { ...settings } as { routeStudio?: RouteStudioData; routeStudios?: RouteStudioMap };
  if (legacyDirty && legacy) {
    const clean: RouteStudioData = { ...legacy };
    delete clean.activePreset;
    copy.routeStudio = clean;
  }
  if (mapDirty && map) {
    const clean: RouteStudioMap = {};
    for (const [id, studio] of Object.entries(map)) {
      if (!studio) continue;
      const item: RouteStudioData = { ...studio };
      delete item.activePreset;
      clean[id] = item;
    }
    copy.routeStudios = clean;
  }
  return copy as T;
}

/** 读侧统一入口：旧骨架没有 anchors 时，按 from / via / to 顺序派生只读站点。
 *  派生的站点没有日期，也不会写回——只在编辑/展示时临时补出来。 */
export function anchorsOf(sk: RouteSkeleton): RouteAnchor[] {
  if (sk.anchors?.length) return sk.anchors;
  const out: RouteAnchor[] = [];
  const push = (id: string, name: string) => {
    if (!id) return;
    out.push({ id: `a_${id}`, kind: "place", name, placeId: id });
  };
  push(sk.fromId, sk.fromId);
  for (const v of sk.viaIds) push(v, v);
  push(sk.toId, sk.toId);
  return out;
}

export function newRouteAnchor(o: {
  id: string; name: string; kind?: RouteAnchor["kind"]; placeId?: string;
  lat?: number; lng?: number; date?: string; year?: number | null; note?: string;
}): RouteAnchor {
  return {
    id: o.id,
    name: o.name,
    kind: o.kind ?? "place",
    placeId: o.placeId || undefined,
    lat: o.lat,
    lng: o.lng,
    date: o.date || undefined,
    year: o.year ?? null,
    note: o.note || undefined,
  };
}

/** 骨架字段组装（提交字段单一入口，便于锁定 id / 引用 / 采样字段）。 */
export function newRouteSkeleton(o: {
  id: string; fromId: string; toId: string; fromName: string; toName: string;
  presetId: string; points: RoutePoint[]; createdAt: number; viaIds?: string[];
  layerId?: string; anchors?: RouteAnchor[];
}): RouteSkeleton {
  return {
    id: o.id,
    name: `${o.fromName} → ${o.toName}`,
    presetId: o.presetId,
    layerId: o.layerId || undefined,
    fromId: o.fromId,
    toId: o.toId,
    viaIds: o.viaIds ? [...o.viaIds] : [],
    points: o.points,
    createdAt: o.createdAt,
    anchors: o.anchors?.length ? o.anchors : undefined,
  };
}

/* ── 年份语义：骨架与动画由素材存在区间 / 本场年份驱动 ──
 * 旧默认 0–10 在真实年代（如 200 年）下永远不触发，等于没有动画。 */

export interface YearRange { start: number; end: number; }

const validRange = (r?: YearRange | null): YearRange | null => {
  if (!r || !Number.isFinite(r.start) || !Number.isFinite(r.end)) return null;
  return r.start <= r.end ? { start: r.start, end: r.end } : { start: r.end, end: r.start };
};

/** 骨架的有效年份窗：先取两端素材存在区间的交集（没有交集就取并集），
 *  再看本场区间；三者都没有就返回 null = 不按年份裁剪（常显）。 */
export function skeletonYearWindow(o: {
  fromRange?: YearRange | null;
  toRange?: YearRange | null;
  sceneRange?: YearRange | null;
}): YearRange | null {
  const a = validRange(o.fromRange);
  const b = validRange(o.toRange);
  if (a && b) {
    const s = Math.max(a.start, b.start);
    const e = Math.min(a.end, b.end);
    return s <= e
      ? { start: s, end: e }
      : { start: Math.min(a.start, b.start), end: Math.max(a.end, b.end) };
  }
  return a ?? b ?? validRange(o.sceneRange);
}

/** 新建动画段的默认时间窗：素材区间 → 本场区间 → 当前年份（+30 年），不再回落到 0–10。 */
export function defaultAnimWindow(o: {
  fromRange?: YearRange | null;
  toRange?: YearRange | null;
  sceneRange?: YearRange | null;
  currentYear?: number | null;
}): YearRange {
  const win = skeletonYearWindow(o);
  if (win) return win;
  const y = typeof o.currentYear === "number" && Number.isFinite(o.currentYear) ? o.currentYear : 1;
  return { start: y, end: y + 30 };
}

/** 年份落在窗内才画（窗为 null = 常显；年份为 null = 未选年代，也常显）。 */
export function inYearWindow(year: number | null | undefined, win: YearRange | null): boolean {
  if (year == null || !win) return true;
  return year >= win.start && year <= win.end;
}

/* ── 途经点（viaIds）：采样时抓取、渲染时吸附，保证线真的穿过标点 ── */

export interface ViaCandidate extends StudioScreenPoint { id: string; }

/** 提交时从轨迹附近抓取途经标点（按沿线顺序去重，两端点不算途经）。 */
export function captureVias<T extends StudioScreenPoint>(
  pts: T[], cands: ViaCandidate[], snapPx: number, exclude: string[] = []
): string[] {
  if (!pts.length || !cands.length) return [];
  const r = Number.isFinite(snapPx) && snapPx > 0 ? snapPx : 12;
  const skip = new Set(exclude);
  const hits: Array<{ id: string; at: number; d: number }> = [];
  for (const c of cands) {
    if (skip.has(c.id)) continue;
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - c.x, pts[i].y - c.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0 && bestD <= r) hits.push({ id: c.id, at: best, d: bestD });
  }
  hits.sort((a, b) => a.at - b.at || a.d - b.d);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of hits) {
    if (seen.has(h.id)) continue;
    seen.add(h.id);
    out.push(h.id);
  }
  return out;
}

/** 渲染/导出前把轨迹吸到途经点上：按顺序找最近的采样点替换。
 *  途经点离路径超过 snapPx 就不动它（留给「重吸附」，不凭空扭曲几何）。 */
export function snapVias<T extends StudioScreenPoint>(pts: T[], vias: T[], snapPx = 24): T[] {
  if (!pts.length || !vias.length) return pts.slice();
  const out = pts.slice();
  let from = 0;
  for (const v of vias) {
    let best = -1;
    let bestD = Infinity;
    for (let i = from; i < out.length; i++) {
      const d = Math.hypot(out[i].x - v.x, out[i].y - v.y);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best < 0 || bestD > snapPx) continue;
    out[best] = { ...out[best], x: v.x, y: v.y };
    from = best;
  }
  return out;
}

/* ── 皮肤风格预设：一键把“线”变成不同类型的图面元素 ── */

export interface RouteSkinPreset {
  id: string;
  name: string;
  hint: string;
  layers: Array<Omit<RouteSkinLayer, "id" | "on">>;
}

export const SKIN_PRESETS: RouteSkinPreset[] = [
  {
    id: "march", name: "行军·实线", hint: "深靖蓝实线 + 末端箭头",
    layers: [{ name: "行军", color: "#1b3fa0", width: 2.2, opacity: 1, dash: "solid", arrow: "end" }],
  },
  {
    id: "canal", name: "漬运·虚线", hint: "青灰虚线 + 沿线箭头",
    layers: [{ name: "漬运", color: "#2f6f8f", width: 2, opacity: 0.95, dash: "dashed", arrow: "along" }],
  },
  {
    id: "post", name: "驿道·点线", hint: "騙马褐点线，最轻",
    layers: [{ name: "驿道", color: "#6b5a3e", width: 1.8, opacity: 0.9, dash: "dotted" }],
  },
  {
    id: "border", name: "疆界·衷底", hint: "衷煽红粗线 + 淡色衷底",
    layers: [{ name: "疆界", color: "#7a2f2a", width: 2.4, opacity: 1, dash: "solid", casing: 3 }],
  },
  {
    id: "beacon", name: "烽火·发光", hint: "朱砂发光，适合交战 / 紧急",
    layers: [{ name: "烽火", color: "#b04a35", width: 2, opacity: 1, dash: "solid", glow: 0.8 }],
  },
  {
    id: "ink", name: "墨线·细", hint: "极细墨线，不抢底图",
    layers: [{ name: "墨线", color: "#2b2b2b", width: 1.2, opacity: 0.75, dash: "solid", taper: 0.5 }],
  },
];

/** 套用风格预设：每条预设生成一套新 id 的皮肤层，不覆盖其他骨架。 */
export function skinLayersFromPreset(presetId: string): RouteSkinLayer[] {
  const p = SKIN_PRESETS.find((x) => x.id === presetId) ?? SKIN_PRESETS[0];
  const stamp = Date.now().toString(36);
  return p.layers.map((l, i) => ({ ...l, id: `skin_${p.id}_${stamp}_${i}`, on: true }));
}
