import {
  CUBE_FACE_ORDER,
  isCubeManifest,
  pickCubeFaceMeta,
  selectCubeFaces,
  type CubeFace,
  type CubeFaceMeta,
  type CubeLayer,
  type CubeManifest,
} from "./render/cubeTerrain";
import type { GlobeCam } from "./globe";
import { planTileEviction } from "./terrainTiles";

export interface CubeTerrainHost {
  readBinary: (path: string) => Promise<ArrayBuffer>;
  invalidate: () => void;
  onEvict?: (id: string) => void;
}

const MAX_CACHED_FACES = 9;
const CONCURRENT = 3;

export class CubeTerrainStore {
  private manifest: CubeManifest | null = null;
  private images = new Map<string, ImageBitmap>();
  private loading = new Set<string>();
  private failed = new Set<string>();
  private used = new Map<string, number>();
  private currentSizes = new Map<CubeFace, number>();
  private clock = 0;
  private gen = 0;

  constructor(
    private dir: string,
    private host: CubeTerrainHost,
    private decode: (buf: ArrayBuffer) => Promise<ImageBitmap> = (buf) =>
      createImageBitmap(new Blob([buf], { type: "image/webp" })),
    private idPrefix = "cube"
  ) {}

  setManifest(manifest: CubeManifest): void {
    if (!isCubeManifest(manifest)) throw new Error("cube.json 结构不对");
    this.clear();
    this.manifest = manifest;
  }

  clear(): void {
    this.gen++;
    for (const id of this.images.keys()) this.host.onEvict?.(id);
    for (const image of this.images.values()) {
      try {
        image.close();
      } catch {
        /* 已关闭 */
      }
    }
    this.images.clear();
    this.loading.clear();
    this.failed.clear();
    this.used.clear();
    this.currentSizes.clear();
    this.manifest = null;
    this.clock = 0;
  }

  private id(meta: CubeFaceMeta): string {
    return `${this.idPrefix}:${meta.face}:${meta.size}`;
  }

  private lowest(face: CubeFace): CubeFaceMeta | null {
    if (!this.manifest) return null;
    return this.manifest.faces
      .filter((f) => f.face === face)
      .sort((a, b) => a.size - b.size)[0] ?? null;
  }

  hasBaseCoverage(): boolean {
    if (!this.manifest) return false;
    return CUBE_FACE_ORDER.every((face) => {
      const low = this.lowest(face);
      return !!low && this.images.has(this.id(low));
    });
  }

  sync(cam: GlobeCam): void {
    if (!this.manifest) return;
    const wanted = new Map<string, CubeFaceMeta>();
    for (const face of CUBE_FACE_ORDER) {
      const low = this.lowest(face);
      if (low) wanted.set(this.id(low), low);
    }
    for (const meta of selectCubeFaces(this.manifest, cam)) {
      const picked = pickCubeFaceMeta(this.manifest.faces, meta.face, cam.zoom, this.currentSizes.get(meta.face) ?? 0) ?? meta;
      wanted.set(this.id(picked), picked);
      this.currentSizes.set(meta.face, picked.size);
    }
    this.clock++;
    for (const [id, meta] of wanted) {
      this.used.set(id, this.clock);
      if (this.images.has(id)) this.currentSizes.set(meta.face, meta.size);
    }

    const keep = new Set(wanted.keys());
    for (const id of planTileEviction(this.images.keys(), keep, this.used, MAX_CACHED_FACES)) {
      const image = this.images.get(id);
      this.images.delete(id);
      this.host.onEvict?.(id);
      try {
        image?.close();
      } catch {
        /* 已关闭 */
      }
    }

    const queue = [...wanted.values()].sort((a, b) => a.size - b.size || a.face.localeCompare(b.face));
    for (const meta of queue) {
      if (this.loading.size >= CONCURRENT) break;
      const id = this.id(meta);
      if (this.images.has(id) || this.loading.has(id) || this.failed.has(id)) continue;
      this.loading.add(id);
      const gen = this.gen;
      void this.host
        .readBinary(`${this.dir}/cube/${meta.file}`)
        .then((buf) => this.decode(buf))
        .then((image) => {
          if (gen !== this.gen || !this.manifest) {
            try {
              image.close();
            } catch {
              /* 已关闭 */
            }
            return;
          }
          this.images.set(id, image);
          this.host.invalidate();
        })
        .catch((e) => {
          if (gen === this.gen) this.failed.add(id);
          console.warn(`[fangyu] Cube 地形加载失败 ${meta.file}`, e);
        })
        .finally(() => {
          this.loading.delete(id);
        });
    }
  }

  loadedLayers(cam: GlobeCam): CubeLayer[] {
    if (!this.manifest) return [];
    const out: CubeLayer[] = [];
    for (const face of CUBE_FACE_ORDER) {
      const selected = pickCubeFaceMeta(this.manifest.faces, face, cam.zoom, this.currentSizes.get(face) ?? 0);
      const loaded = this.manifest.faces
        .filter((candidate) => candidate.face === face && this.images.has(this.id(candidate)))
        .sort((a, b) => b.size - a.size);
      const meta = selected && this.images.has(this.id(selected)) ? selected : loaded[0] ?? this.lowest(face);
      if (!meta) continue;
      const image = this.images.get(this.id(meta));
      if (!image) continue;
      out.push({ id: this.id(meta), image, meta, alpha: 1, composite: "source-over" });
    }
    return out;
  }

  debug(): unknown {
    return {
      loaded: this.images.size,
      loading: this.loading.size,
      failed: this.failed.size,
      baseReady: this.hasBaseCoverage(),
      ids: [...this.images.keys()],
      sizes: Object.fromEntries(this.currentSizes),
    };
  }
}
