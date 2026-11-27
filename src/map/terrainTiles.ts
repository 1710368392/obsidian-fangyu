/** 地形分块：球面可见性筛选、淡入淡出、懒加载与 LRU。
 *
 *  为什么按块：z7 全球一张要 32768²、z9 中国一张要 131072px 宽，单张图片
 *  既超过 Canvas 限制也吃光内存。这里把地形切成 2048² 的小块，只加载球面
 *  当前视野附近的几块，其余留在磁盘。
 */
import { globeProject, globeRadius, type GlobeCam } from "./globe";
import type { TerrainLayer, TerrainMeta, TerrainTileMeta } from "./render/terrain";

const R2D = 180 / Math.PI;

/** 一块瓦片的数据来源：dir 下的 tiles/<file>。 */
export interface TerrainTileSource {
  /** 插件 data 目录或 user-terrain 包目录（相对 adapter 根） */
  dir: string;
  pack?: string;
  tiles: TerrainTileMeta[];
}

export interface TerrainTileRef {
  id: string;
  dir: string;
  pack?: string;
  meta: TerrainTileMeta;
}

export interface TerrainTileHost {
  readBinary(path: string): Promise<ArrayBuffer>;
  invalidate(): void;
  /** 瓦片被淘汰时通知渲染层释放 GL 纹理 */
  onEvict?(id: string): void;
}

function ramp(from: number, to: number, z: number): number {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return z >= to ? 1 : 0;
  const t = Math.max(0, Math.min(1, (z - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function angularDeg(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const p1 = lat1 / R2D;
  const p2 = lat2 / R2D;
  const dp = p2 - p1;
  let dl = (lng2 - lng1) / R2D;
  if (dl > Math.PI) dl -= Math.PI * 2;
  if (dl < -Math.PI) dl += Math.PI * 2;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(a))) * R2D;
}

/** 相机到矩形最近点的球面角距（度）。 */
export function nearestTileAngle(cam: { lng: number; lat: number }, bounds: TerrainMeta["bounds"]): number {
  if (!bounds) return 0;
  const lng = Math.min(bounds.east, Math.max(bounds.west, cam.lng));
  const lat = Math.min(bounds.north, Math.max(bounds.south, cam.lat));
  return angularDeg(cam.lng, cam.lat, lng, lat);
}

/** 矩形对角线的半角（度），用于给可见范围留一点余量。 */
export function tileHalfDiagonal(bounds: TerrainMeta["bounds"]): number {
  if (!bounds) return 0;
  return angularDeg(bounds.west, bounds.north, bounds.east, bounds.south) / 2;
}

/** 球面屏幕半对角线对应的视角半径（度）。 */
export function globeViewRadiusDeg(cam: GlobeCam, w: number, h: number): number {
  const r = Math.max(1, globeRadius(cam.zoom));
  return (Math.atan2(Math.hypot(w, h) / 2, r) * 180) / Math.PI;
}

/** 瓦片在当前缩放下的透明度：minZoom 后 0.6 档淡入，maxZoom 前 1.2 档淡出。 */
export function tileFade(zoom: number, meta: TerrainMeta): number {
  const inFrom = meta.minZoom ?? -Infinity;
  const inTo = Number.isFinite(inFrom) ? inFrom + 0.6 : -Infinity;
  const outTo = meta.maxZoom ?? Infinity;
  const outFrom = Number.isFinite(outTo) ? outTo - 1.2 : Infinity;
  return ramp(inFrom, inTo, zoom) * (1 - ramp(outFrom, outTo, zoom));
}

function refId(pack: string | undefined, file: string): string {
  return `tile:${pack || "builtin"}:${file}`;
}

export function tileSourceRefs(source: TerrainTileSource): TerrainTileRef[] {
  return source.tiles.map((meta) => ({
    id: refId(source.pack, meta.file),
    dir: source.dir,
    pack: source.pack,
    meta,
  }));
}

/** 与绘制端完全一致的地形像素密度；0.25 px/° 一档。 */
export function terrainDensity(meta: TerrainMeta): number {
  const b = meta.bounds;
  const span = b ? b.east - b.west : 0;
  return span > 0 ? Math.round((meta.width / span) * 4) / 4 : 0;
}

/** 取「密度刚好够」的最小档；只有需求低于可用密度十倍时才完全不画。 */
export function pickTerrainDensity(need: number, densities: Iterable<number>): number | undefined {
  const keys = [...new Set(densities)]
    .filter((d) => Number.isFinite(d) && d > 0)
    .sort((a, b) => a - b);
  if (!keys.length) return undefined;
  let pick = keys.find((k) => k >= need);
  if (pick == null) pick = keys[keys.length - 1];
  return pick > need * 10 ? undefined : pick;
}

/** 瓦片可见投影的最大弦长；用于决定解码边长，不改变地理层级。 */
export function tileProjectedDiameter(meta: TerrainMeta, cam: GlobeCam, w: number, h: number): number {
  const b = meta.bounds;
  if (!b || w <= 0 || h <= 0) return 0;
  const lngs = [b.west, (b.west + b.east) / 2, b.east];
  const lats = [b.south, (b.south + b.north) / 2, b.north];
  const points: Array<{ x: number; y: number }> = [];
  for (const lng of lngs) {
    for (const lat of lats) {
      const p = globeProject(lng, lat, cam);
      if (p.z > 0) points.push(p);
    }
  }
  let diameter = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      diameter = Math.max(diameter, Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y));
    }
  }
  return diameter;
}

function pow2Ceil(value: number): number {
  return 2 ** Math.ceil(Math.log2(Math.max(1, value)));
}

/** 2 的幂解码尺寸；±15% 滞回避免相机轻微移动时反复解码。 */
export function tileDecodeSide(meta: TerrainMeta, cam: GlobeCam, w: number, h: number, current = 0): number {
  const sourceSide = Math.max(1, Math.max(meta.width, meta.height));
  const minSide = Math.min(256, sourceSide);
  const maxSide = Math.min(2048, sourceSide);
  const needed = tileProjectedDiameter(meta, cam, w, h) * 1.5;
  const quantized = Math.max(minSide, Math.min(maxSide, pow2Ceil(needed)));
  if (!current) return quantized;
  if (quantized === current) return current;
  if (quantized > current && needed <= current * 1.15) return current;
  if (quantized < current && needed >= current * 0.85) return current;
  return quantized;
}

export function tileDecodeSize(
  meta: TerrainMeta,
  cam: GlobeCam,
  w: number,
  h: number,
  current = 0
): { width: number; height: number } {
  const side = tileDecodeSide(meta, cam, w, h, current);
  const scale = side / Math.max(1, Math.max(meta.width, meta.height));
  return {
    width: Math.max(1, Math.round(meta.width * scale)),
    height: Math.max(1, Math.round(meta.height * scale)),
  };
}

/** 选出当前球面视野附近的块，按「该先加载谁」排序。
 *
 *  当前绘制密度层永远全量返回：南极所有经线汇聚，z6  southern row 需要
 *  8 块、z7 需要 16 块，固定数量上限会把视野切成扇形空洞。其它密度最多
 *  预取最近两块，仅用于换档时提前解码，不参与当前帧绘制。
 */
export function selectTerrainTiles(
  refs: TerrainTileRef[],
  cam: GlobeCam,
  w: number,
  h: number,
  preferPxPerDeg = 0,
  requiredGroups: ReadonlySet<string> = new Set(),
  activeOut?: Set<string>
): TerrainTileRef[] {
  const viewDeg = globeViewRadiusDeg(cam, w, h);
  const view = viewDeg + Math.max(2, viewDeg * 0.15);
  const groups = new Map<number, Array<{ ref: TerrainTileRef; d: number }>>();
  for (const ref of refs) {
    const m = ref.meta;
    const min = m.minZoom ?? 0;
    const max = m.maxZoom ?? 99;
    if (cam.zoom < min - 0.05 || cam.zoom > max + 0.1) continue;
    const d = nearestTileAngle(cam, m.bounds);
    if (d > view + tileHalfDiagonal(m.bounds)) continue;
    const density = terrainDensity(m);
    if (!density) continue;
    const arr = groups.get(density);
    const hit = { ref, d };
    if (arr) arr.push(hit);
    else groups.set(density, [hit]);
  }
  const densities = [...groups.keys()];
  const active = new Set<number>();
  const preferred = preferPxPerDeg > 0 ? pickTerrainDensity(preferPxPerDeg, densities) : densities.at(-1);
  if (preferred != null) active.add(preferred);
  for (const [density, hits] of groups) {
    if (hits.some((hit) => requiredGroups.has(hit.ref.meta.group ?? ""))) active.add(density);
  }
  if (!active.size && densities.length) active.add(densities[densities.length - 1]);
  activeOut?.clear();
  for (const density of active) {
    for (const hit of groups.get(density)!) activeOut?.add(hit.ref.id);
  }

  const out: TerrainTileRef[] = [];
  const seen = new Set<string>();
  for (const density of [...active].sort((a, b) => a - b)) {
    for (const hit of groups.get(density)!.sort((a, b) => a.d - b.d)) {
      if (seen.has(hit.ref.id)) continue;
      seen.add(hit.ref.id);
      out.push(hit.ref);
    }
  }
  for (const density of densities.sort((a, b) => b - a)) {
    if (active.has(density)) continue;
    const prefetch = groups.get(density)!.sort((a, b) => a.d - b.d).slice(0, 2);
    for (const hit of prefetch) {
      if (seen.has(hit.ref.id)) continue;
      seen.add(hit.ref.id);
      out.push(hit.ref);
    }
  }
  return out;
}

/** 从已加载集合里挑出要淘汰的 id：优先淘汰不可见、最久未用。 */
export function planTileEviction(
  loaded: Iterable<string>,
  visible: Set<string>,
  used: Map<string, number>,
  maxTiles: number
): string[] {
  const ids = [...loaded];
  let excess = ids.length - maxTiles;
  if (excess <= 0) return [];
  const victims = ids
    .filter((id) => !visible.has(id))
    .sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0));
  return victims.slice(0, excess);
}

/** 拖动过程中的保留上限；当前可见层不受它限制，只淘汰更早的预取块。 */
const DRAG_TILES = 32;
const CONCURRENT = 3;

/** 瓦片运行期缓存：只解码可见块，失败不重试，淘汰即释放。 */
export class TerrainTileStore {
  private refs: TerrainTileRef[] = [];
  private images = new Map<string, ImageBitmap>();
  private sides = new Map<string, number>();
  private desiredSides = new Map<string, number>();
  private loading = new Set<string>();
  private failed = new Set<string>();
  private used = new Map<string, number>();
  private activeIds = new Set<string>();
  private lastVisible = new Set<string>();
  private clock = 0;
  private gen = 0;

  constructor(
    private host: TerrainTileHost,
    private decode: (buf: ArrayBuffer, width: number, height: number) => Promise<ImageBitmap> = (buf, width, height) =>
      createImageBitmap(new Blob([buf], { type: "image/webp" }), {
        resizeWidth: width,
        resizeHeight: height,
        resizeQuality: "high",
      })
  ) {}

  setSources(sources: TerrainTileSource[]): void {
    this.clear();
    this.refs = sources.flatMap((s) => tileSourceRefs(s));
  }

  clear(): void {
    this.gen++;
    for (const id of this.images.keys()) this.host.onEvict?.(id);
    for (const img of this.images.values()) {
      try {
        img.close();
      } catch {
        /* 已关闭 */
      }
    }
    this.images.clear();
    this.sides.clear();
    this.desiredSides.clear();
    this.loading.clear();
    this.failed.clear();
    this.used.clear();
    this.activeIds.clear();
    this.lastVisible.clear();
    this.refs = [];
    this.clock = 0;
  }

  loadedLayers(): TerrainLayer[] {
    const out: TerrainLayer[] = [];
    for (const ref of this.refs) {
      if (!this.activeIds.has(ref.id)) continue;
      const image = this.images.get(ref.id);
      if (!image) continue;
      out.push({ id: ref.id, image, meta: ref.meta, alpha: 0.92, composite: "source-over" });
    }
    out.sort((a, b) => (a.meta.zoom ?? 0) - (b.meta.zoom ?? 0));
    return out;
  }

  sync(cam: GlobeCam, w: number, h: number, allowEvict = true, preferPxPerDeg = 0, requiredGroups: ReadonlySet<string> = new Set()): void {
    if (!this.refs.length) return;
    const visible = selectTerrainTiles(this.refs, cam, w, h, preferPxPerDeg, requiredGroups, this.activeIds);
    const visibleIds = new Set(visible.map((r) => r.id));
    const retained = allowEvict
      ? visibleIds
      : new Set([...visibleIds, ...this.lastVisible]);
    this.lastVisible = visibleIds;
    this.clock++;
    for (const r of visible) {
      this.used.set(r.id, this.clock);
      this.desiredSides.set(r.id, tileDecodeSide(r.meta, cam, w, h, this.sides.get(r.id) ?? 0));
    }
    for (const id of this.desiredSides.keys()) {
      if (!retained.has(id)) this.desiredSides.delete(id);
    }

    for (const id of planTileEviction(this.images.keys(), retained, this.used, allowEvict ? 0 : DRAG_TILES)) {
      const img = this.images.get(id);
      this.images.delete(id);
      this.sides.delete(id);
      this.desiredSides.delete(id);
      this.host.onEvict?.(id);
      try {
        img?.close();
      } catch {
        /* 已关闭 */
      }
    }

    for (const ref of visible) {
      if (this.loading.size >= CONCURRENT) break;
      const currentSide = this.sides.get(ref.id) ?? 0;
      const side = this.desiredSides.get(ref.id) ?? tileDecodeSide(ref.meta, cam, w, h, currentSide);
      const size = tileDecodeSize(ref.meta, cam, w, h, currentSide);
      if (this.images.has(ref.id) && currentSide === side) continue;
      if (this.loading.has(ref.id) || this.failed.has(ref.id)) continue;
      this.loading.add(ref.id);
      const gen = this.gen;
      void this.host
        .readBinary(`${ref.dir}/tiles/${ref.meta.file}`)
        .then((buf) => this.decode(buf, size.width, size.height))
        .then((image) => {
          if (gen !== this.gen || this.desiredSides.get(ref.id) !== side) {
            try {
              image.close();
            } catch {
              /* 已关闭 */
            }
            if (gen === this.gen) this.host.invalidate();
            return;
          }
          const old = this.images.get(ref.id);
          if (old) {
            this.host.onEvict?.(ref.id);
            try {
              old.close();
            } catch {
              /* 已关闭 */
            }
          }
          this.images.set(ref.id, image);
          this.sides.set(ref.id, side);
          this.host.invalidate();
        })
        .catch((e) => {
          if (gen === this.gen && this.desiredSides.get(ref.id) === side && !this.images.has(ref.id)) {
            this.failed.add(ref.id);
          }
          console.warn(`[fangyu] 地形瓦片加载失败 ${ref.meta.file}`, e);
        })
        .finally(() => {
          this.loading.delete(ref.id);
        });
    }
  }

  debug(): unknown {
    return {
      refs: this.refs.length,
      loaded: this.images.size,
      loading: this.loading.size,
      failed: this.failed.size,
      ids: [...this.images.keys()],
      sides: Object.fromEntries(this.sides),
    };
  }
}
