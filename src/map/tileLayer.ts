import { App, requestUrl } from "obsidian";

export interface TileProvider {
  id: string;
  name: string;
  attribution: string;
  url(z: number, x: number, y: number): string;
}

/** 高德栅格（无需 key，GCJ-02） */
export const AMAP_PROVIDER = (style: string): TileProvider => ({
  id: "amap-" + style,
  name: "高德栅格",
  attribution: "© 高德地图",
  url: (z, x, y) =>
    `https://webrd0${((x + y) % 4) + 1}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${style}&x=${x}&y=${y}&z=${z}`,
});

interface Job {
  z: number;
  x: number;
  y: number;
  k: string;
}

/**
 * 瓦片层：内存 + 磁盘两层缓存。
 * 内存：LRU 420 张 ImageBitmap，关掉 Obsidian 就没了。
 * 磁盘：把下过的瓦片写进设置里的目录，下次离线也能看。
 * 并发上限 + 失败退避：高德会限制突发请求，实测不限流时会大量 403。
 */
export class TileLayer {
  private cache = new Map<string, ImageBitmap>();
  private queued = new Set<string>();
  private activeKeys = new Set<string>();
  private failCount = new Map<string, number>();
  private queue: Job[] = [];
  private active = 0;
  private capacity = 420;
  private maxConcurrent = 4;
  private retryAfter = new Map<string, number>();

  /** 磁盘缓存 */
  private diskTried = new Set<string>();
  private diskDirs = new Set<string>();
  private diskFolder = "";
  private diskCount = 0;
  private diskBytes = 0;
  private metaTimer = 0;

  private listeners = new Set<() => void>();

  constructor(private app: App, private provider: TileProvider) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private notify() {
    for (const fn of Array.from(this.listeners)) {
      try {
        fn();
      } catch (e) {
        /* ignore */
      }
    }
  }

  setProvider(p: TileProvider) {
    if (p.id === this.provider.id) return;
    this.provider = p;
    this.clearMemory();
    this.notify();
  }

  // ---------- 磁盘缓存 ----------

  /** 设定缓存目录（库内相对路径，空字符串 = 关闭） */
  async setDiskFolder(folder: string) {
    const clean = normalizeFolder(folder);
    if (clean === this.diskFolder) return;
    this.diskFolder = clean;
    this.diskTried.clear();
    this.diskDirs.clear();
    this.diskCount = 0;
    this.diskBytes = 0;
    if (clean) await this.loadMeta();
    this.notify();
  }

  private get metaPath() {
    return `${this.diskFolder}/meta.json`;
  }

  private tilePath(k: string) {
    const [z, x, y] = k.split("/");
    return `${this.diskFolder}/${this.provider.id}/${z}/${x}_${y}.png`;
  }

  private async loadMeta() {
    try {
      const raw = await this.app.vault.adapter.read(this.metaPath);
      const m = JSON.parse(raw);
      this.diskCount = Number(m.count) || 0;
      this.diskBytes = Number(m.bytes) || 0;
    } catch (e) {
      this.diskCount = 0;
      this.diskBytes = 0;
    }
    this.notify();
  }

  private scheduleMetaSave() {
    if (this.metaTimer) window.clearTimeout(this.metaTimer);
    this.metaTimer = window.setTimeout(() => void this.saveMeta(), 2000);
  }

  private async saveMeta() {
    this.metaTimer = 0;
    if (!this.diskFolder) return;
    try {
      await this.ensureDir(this.metaPath);
      await this.app.vault.adapter.write(
        this.metaPath,
        JSON.stringify({ count: this.diskCount, bytes: this.diskBytes, at: Date.now() })
      );
    } catch (e) {
      /* 缓存写失败不影响使用 */
    }
  }

  private async ensureDir(filePath: string) {
    const dir = filePath.slice(0, filePath.lastIndexOf("/"));
    if (!dir || this.diskDirs.has(dir)) return;
    try {
      if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
      this.diskDirs.add(dir);
    } catch (e) {
      /* ignore */
    }
  }

  /** 从磁盘捞：命中就进内存，未命中才走网络 */
  private async warmFromDisk(k: string, z: number, x: number, y: number, allowLoad: boolean) {
    try {
      const buf = await this.app.vault.adapter.readBinary(this.tilePath(k));
      const bmp = await createImageBitmap(new Blob([buf]));
      this.put(k, bmp);
      this.notify();
    } catch (e) {
      if (allowLoad) this.enqueue(z, x, y, k);
    }
  }

  private async saveToDisk(k: string, buf: ArrayBuffer) {
    try {
      const path = this.tilePath(k);
      await this.ensureDir(path);
      await this.app.vault.adapter.writeBinary(path, buf);
      this.diskCount++;
      this.diskBytes += buf.byteLength;
      this.scheduleMetaSave();
    } catch (e) {
      /* ignore */
    }
  }

  async clearDisk() {
    if (!this.diskFolder) return;
    try {
      if (await this.app.vault.adapter.exists(this.diskFolder)) {
        await this.app.vault.adapter.rmdir(this.diskFolder, true);
      }
    } catch (e) {
      /* ignore */
    }
    this.diskTried.clear();
    this.diskDirs.clear();
    this.diskCount = 0;
    this.diskBytes = 0;
    this.notify();
  }

  // ---------- 取瓦片 ----------

  private key(z: number, x: number, y: number) {
    return `${z}/${x}/${y}`;
  }

  get(z: number, x: number, y: number, allowLoad = true): ImageBitmap | null {
    const k = this.key(z, x, y);
    const hit = this.cache.get(k);
    if (hit) {
      this.cache.delete(k);
      this.cache.set(k, hit);
      return hit;
    }

    // 先问磁盘（异步，这一帧先用占位）
    if (this.diskFolder && !this.diskTried.has(k)) {
      this.diskTried.add(k);
      void this.warmFromDisk(k, z, x, y, allowLoad);
      return null;
    }

    if (allowLoad) this.enqueue(z, x, y, k);
    return null;
  }

  private enqueue(z: number, x: number, y: number, k: string) {
    if (
      this.queued.has(k) ||
      (this.failCount.get(k) || 0) >= 3 ||
      performance.now() < (this.retryAfter.get(k) || 0)
    ) {
      return;
    }
    this.queued.add(k);
    this.queue.push({ z, x, y, k });
    if (this.queue.length > 120) this.queue.splice(0, this.queue.length - 120);
    this.pump();
  }

  /** 只保留当前视野需要的排队任务（动画期间传空集合可清空队列） */
  prune(keep: Set<string>) {
    if (this.queue.length === 0) return;
    this.queue = this.queue.filter((j) => keep.has(j.k));
    const alive = new Set<string>(this.activeKeys);
    for (const j of this.queue) alive.add(j.k);
    for (const k of Array.from(this.queued)) if (!alive.has(k)) this.queued.delete(k);
  }

  private pump() {
    while (this.active < this.maxConcurrent && this.queue.length > 0) {
      const job = this.queue.shift() as Job;
      this.active++;
      this.activeKeys.add(job.k);
      void this.load(job.z, job.x, job.y, job.k).finally(() => {
        this.active--;
        this.activeKeys.delete(job.k);
        this.queued.delete(job.k);
        this.pump();
      });
    }
  }

  private async load(z: number, x: number, y: number, k: string) {
    try {
      const res = await requestUrl({ url: this.provider.url(z, x, y) });
      if (res.status !== 200 || res.arrayBuffer.byteLength < 200) throw new Error("bad tile");
      if (this.diskFolder) void this.saveToDisk(k, res.arrayBuffer);
      const blob = new Blob([res.arrayBuffer], { type: "image/png" });
      const bmp = await createImageBitmap(blob);
      this.put(k, bmp);
      this.notify();
    } catch (e) {
      const n = (this.failCount.get(k) || 0) + 1;
      this.failCount.set(k, n);
      // 指数退避，避免被限流后立刻重试
      this.retryAfter.set(k, performance.now() + Math.min(4000, 300 * Math.pow(2, n - 1)));
    }
  }

  private put(k: string, bmp: ImageBitmap) {
    this.cache.set(k, bmp);
    while (this.cache.size > this.capacity) {
      const oldest = this.cache.keys().next().value as string;
      const old = this.cache.get(oldest);
      this.cache.delete(oldest);
      old?.close?.();
    }
  }

  /** 清掉失败计数，让缺块重新排队（导出前用） */
  retryFailed() {
    this.failCount.clear();
    this.retryAfter.clear();
    this.diskTried.clear();
  }

  clearMemory() {
    for (const bmp of this.cache.values()) bmp.close?.();
    this.cache.clear();
    this.queue.length = 0;
    this.queued.clear();
    this.activeKeys.clear();
    this.failCount.clear();
    this.retryAfter.clear();
  }

  stats() {
    return {
      cached: this.cache.size,
      pending: this.queue.length + this.active,
      failed: this.failCount.size,
      disk: { enabled: !!this.diskFolder, count: this.diskCount, bytes: this.diskBytes },
    };
  }
}

/** 规整缓存目录：只允许库内相对路径，挡掉绝对路径和 .. */
export function normalizeFolder(folder: string): string {
  const raw = (folder || "").trim().replace(/\\/g, "/");
  if (!raw) return "";
  if (/^[a-zA-Z]:/.test(raw) || raw.startsWith("/")) return "";
  const parts = raw.split("/").filter((p) => p && p !== ".");
  if (parts.some((p) => p === "..")) return "";
  return parts.join("/");
}
