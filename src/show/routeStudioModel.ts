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

export interface RouteSkeleton {
  id: string;
  name: string;
  presetId: string;
  fromId: string;
  toId: string;
  viaIds: string[];
  points: RoutePoint[];
  createdAt: number;
}

export interface RouteSkinLayer {
  id: string;
  name: string;
  color: string;
  width: number;
  opacity: number;
  dash: "solid" | "dashed" | "dotted";
  on: boolean;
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
}

export const BUILTIN_PRESETS: RouteBrushPreset[] = [
  { id: "straight", name: "直线", curve: "line", spacing: 28, snapPx: 18, builtin: true },
  { id: "poly", name: "折线", curve: "poly", spacing: 36, snapPx: 18, builtin: true },
  { id: "smooth", name: "平滑", curve: "smooth", spacing: 14, snapPx: 18, builtin: true },
  { id: "ribbon", name: "宽带", curve: "smooth", spacing: 10, snapPx: 22, builtin: true },
];

export function emptyRouteStudio(): RouteStudioData {
  // 默认不开启绘制：Alt+拖拽仍是原来的连线模式，选了预设才进工作台绘制
  return { customPresets: [], skeletons: [], skins: {}, anims: {} };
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

/** 所有 settings 写盘都要过这里：抄一份干净的 routeStudio，去掉仅内存态的 activePreset；
 *  其余字段、其余设置原样保留，仍交给 plugin.saveData 的串行队列。 */
export function studioForSave<T extends object>(settings: T): T {
  const st = (settings as { routeStudio?: RouteStudioData }).routeStudio;
  if (!st || !("activePreset" in st)) return settings;
  const copy: RouteStudioData = { ...st };
  delete copy.activePreset;
  return { ...settings, routeStudio: copy } as T;
}

/** 骨架字段组装（提交字段单一入口，便于锁定 id / 引用 / 采样字段）。 */
export function newRouteSkeleton(o: {
  id: string; fromId: string; toId: string; fromName: string; toName: string;
  presetId: string; points: RoutePoint[]; createdAt: number;
}): RouteSkeleton {
  return {
    id: o.id,
    name: `${o.fromName} → ${o.toName}`,
    presetId: o.presetId,
    fromId: o.fromId,
    toId: o.toId,
    viaIds: [],
    points: o.points,
    createdAt: o.createdAt,
  };
}
