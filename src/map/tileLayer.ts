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
 * 瓦片层：用 Obsidian 的 requestUrl 取图（绕过 CORS），转 Blob → ImageBitmap。
 * 好处：canvas 不会被跨域污染，可 toDataURL 导出截图。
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

  constructor(
    private app: App,
    private provider: TileProvider,
    private onLoad: () => void
  ) {}

  setProvider(p: TileProvider) {
    this.provider = p;
    this.clear();
  }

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
    if (
      allowLoad &&
      !this.queued.has(k) &&
      (this.failCount.get(k) || 0) < 3 &&
      performance.now() >= (this.retryAfter.get(k) || 0)
    ) {
      this.queued.add(k);
      this.queue.push({ z, x, y, k });
      // 队列上限，防止动画/快速拖动时无限堆积
      if (this.queue.length > 120) this.queue.splice(0, this.queue.length - 120);
      this.pump();
    }
    return null;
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
      const blob = new Blob([res.arrayBuffer], { type: "image/png" });
      const bmp = await createImageBitmap(blob);
      this.cache.set(k, bmp);
      while (this.cache.size > this.capacity) {
        const oldest = this.cache.keys().next().value as string;
        this.cache.delete(oldest);
      }
      this.onLoad();
    } catch (e) {
      const n = (this.failCount.get(k) || 0) + 1;
      this.failCount.set(k, n);
      // 指数退避，避免被限流后立刻重试
      this.retryAfter.set(k, performance.now() + Math.min(4000, 300 * Math.pow(2, n - 1)));
    }
  }

  /** 清掉失败计数，让缺块重新排队（导出前用） */
  retryFailed() {
    this.failCount.clear();
    this.retryAfter.clear();
  }

  clear() {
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
    };
  }
}
