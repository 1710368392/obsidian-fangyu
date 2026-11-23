/** 地形分块：球面可见性筛选、淡入淡出、懒加载与 LRU。
 *
 *  为什么按块：z7 全球一张要 32768²、z9 中国一张要 131072px 宽，单张图片
 *  既超过 Canvas 限制也吃光内存。这里把地形切成 2048² 的小块，只加载球面
 *  当前视野附近的几块，其余留在磁盘。
 */
import { globeRadius, type GlobeCam } from "./globe";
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

/** 选出当前球面视野附近的块，按由近到远排序。 */
export function selectTerrainTiles(
  refs: TerrainTileRef[],
  cam: GlobeCam,
  w: number,
  h: number,
  cap = 8
): TerrainTileRef[] {
  // 预取一圈：按视野半径的 15% 外扩（至少 2°），拖动时边缘不空白
  const viewDeg = globeViewRadiusDeg(cam, w, h);
  const view = viewDeg + Math.max(2, viewDeg * 0.15);
  const hits: Array<{ ref: TerrainTileRef; d: number }> = [];
  for (const ref of refs) {
    const m = ref.meta;
    const min = m.minZoom ?? 0;
    const max = m.maxZoom ?? 99;
    // 提前一点点预取，但透明度仍由 tileFade 控制
    if (cam.zoom < min - 0.05 || cam.zoom > max + 0.1) continue;
    const d = nearestTileAngle(cam, m.bounds);
    if (d > view + tileHalfDiagonal(m.bounds)) continue;
    hits.push({ ref, d });
  }
  hits.sort((a, b) => a.d - b.d);
  return hits.slice(0, Math.max(1, cap)).map((x) => x.ref);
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

/** 同时在册的瓦片上限。4 只够当前视野；换档后旧块立刻被淘汰，
 *  来回缩放要重新解码 + 上传（一块 2048² ≈ 16MB，肉眼可见的卡）。
 *  6 = 当前档 4 块 + 上一档留 2 块兜底，显存约 96MB。 */
const MAX_TILES = 6;
const CONCURRENT = 2;

/** 瓦片运行期缓存：只解码可见块，失败不重试，淘汰即释放。 */
export class TerrainTileStore {
  private refs: TerrainTileRef[] = [];
  private images = new Map<string, ImageBitmap>();
  private loading = new Set<string>();
  private failed = new Set<string>();
  private used = new Map<string, number>();
  private clock = 0;
  private gen = 0;

  constructor(
    private host: TerrainTileHost,
    private decode: (buf: ArrayBuffer) => Promise<ImageBitmap> = (buf) =>
      createImageBitmap(new Blob([buf], { type: "image/webp" }))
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
    this.loading.clear();
    this.failed.clear();
    this.used.clear();
    this.refs = [];
    this.clock = 0;
  }

  loadedLayers(): TerrainLayer[] {
    const out: TerrainLayer[] = [];
    for (const ref of this.refs) {
      const image = this.images.get(ref.id);
      if (!image) continue;
      out.push({ id: ref.id, image, meta: ref.meta, alpha: 0.92, composite: "source-over" });
    }
    out.sort((a, b) => (a.meta.zoom ?? 0) - (b.meta.zoom ?? 0));
    return out;
  }

  /** 每帧调用：标记可见、淘汰离屏、补载缺失（最多并发 2）。 */
  sync(cam: GlobeCam, w: number, h: number): void {
    if (!this.refs.length) return;
    const visible = selectTerrainTiles(this.refs, cam, w, h, MAX_TILES);
    const visibleIds = new Set(visible.map((r) => r.id));
    this.clock++;
    for (const r of visible) this.used.set(r.id, this.clock);

    for (const id of planTileEviction(this.images.keys(), visibleIds, this.used, MAX_TILES)) {
      const img = this.images.get(id);
      this.images.delete(id);
      this.host.onEvict?.(id);
      try {
        img?.close();
      } catch {
        /* 已关闭 */
      }
    }

    let started = 0;
    for (const ref of visible) {
      if (started >= CONCURRENT) break;
      if (this.images.has(ref.id) || this.loading.has(ref.id) || this.failed.has(ref.id)) continue;
      this.loading.add(ref.id);
      started++;
      const gen = this.gen;
      void this.host
        .readBinary(`${ref.dir}/tiles/${ref.meta.file}`)
        .then((buf) => this.decode(buf))
        .then((image) => {
          if (gen !== this.gen) {
            try {
              image.close();
            } catch {
              /* 已关闭 */
            }
            return;
          }
          this.images.set(ref.id, image);
          this.host.invalidate();
        })
        .catch((e) => {
          if (gen === this.gen) this.failed.add(ref.id);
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
    };
  }
}
