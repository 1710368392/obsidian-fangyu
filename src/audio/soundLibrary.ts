/** 音效库：分类收纳采样文件，按需解码播放。
 *
 *  资源放在插件目录 `data/audio/`（随部署同步），运行时用 fs 读入、WebAudio 解码；
 *  以后换真实录音只要覆盖同名文件或改 manifest，不动演出数据与界面。
 */

import { readFileSync, existsSync } from "fs";
import path from "path";

export interface SoundEntry {
  id: string;
  name: string;
  category: string;
  file: string;
  /** 采样时长（秒）：谱面音效条按它算宽度 */
  seconds?: number;
  /** 相对增益，默认 1 */
  gain?: number;
  loop?: boolean;
}

export const SOUND_CATEGORIES = ["都邑", "交战", "关隘", "水战", "会战", "开场", "环境"] as const;

export const SOUND_LIBRARY: SoundEntry[] = [
  { id: "city", name: "都邑钟声", category: "都邑", file: "city.wav", gain: 0.9, seconds: 1.6 },
  { id: "battle", name: "战鼓", category: "交战", file: "battle.wav", gain: 1, seconds: 1.2 },
  { id: "clash", name: "兵刃相接", category: "交战", file: "clash.wav", gain: 0.9, seconds: 1.0 },
  { id: "pass", name: "关隘号角", category: "关隘", file: "pass.wav", gain: 0.85, seconds: 1.1 },
  { id: "navy", name: "水战", category: "水战", file: "navy.wav", gain: 0.9, seconds: 1.4 },
  { id: "title", name: "开场锣", category: "开场", file: "title.wav", gain: 0.9, seconds: 2.6 },
  { id: "paper", name: "纸页", category: "环境", file: "paper.wav", gain: 0.6, seconds: 1.8 },
  { id: "wind", name: "风", category: "环境", file: "wind.wav", gain: 0.5, loop: true, seconds: 4 },
  { id: "fire", name: "火", category: "环境", file: "fire.wav", gain: 0.5, loop: true, seconds: 4 },
  { id: "river", name: "江", category: "环境", file: "river.wav", gain: 0.5, loop: true, seconds: 4 },
  { id: "stone", name: "殿石", category: "环境", file: "stone.wav", gain: 0.45, loop: true, seconds: 4 },
];

export function soundEntryOf(id: string): SoundEntry | null {
  return SOUND_LIBRARY.find((s) => s.id === id) ?? null;
}

export function soundsByCategory(category: string): SoundEntry[] {
  return SOUND_LIBRARY.filter((s) => s.category === category);
}

export class SoundLibrary {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private peaks = new Map<string, number[]>();
  private volume = 0.45;

  constructor(private baseDir: string) {}

  /** 用户手势里调用；返回是否可用。 */
  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const Ctor = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
        if (!Ctor) return false;
        this.ctx = new Ctor();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -12;
        comp.knee.value = 12;
        comp.ratio.value = 6;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(comp);
        comp.connect(this.ctx.destination);
      }
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return this.ctx.state === "running";
    } catch {
      return false;
    }
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
  }

  async loadAll(): Promise<number> {
    let n = 0;
    for (const s of SOUND_LIBRARY) {
      if (await this.loadOne(s.id)) n++;
    }
    return n;
  }

  private async loadOne(id: string): Promise<boolean> {
    if (this.buffers.has(id)) return true;
    const entry = soundEntryOf(id);
    if (!entry || !this.ctx) return false;
    const file = path.join(this.baseDir, entry.file);
    if (!existsSync(file)) return false;
    try {
      const raw = readFileSync(file);
      const buf = await this.ctx.decodeAudioData(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
      this.buffers.set(id, buf);
      return true;
    } catch {
      return false;
    }
  }

  isReady(id?: string): boolean {
    return id ? this.buffers.has(id) : this.buffers.size > 0;
  }

  /** 预先解码并算好波形峰值（首次会建立 AudioContext，但不需要用户手势）。
   *  返回 true = 至少新增了一条，调用方可以据此重绘。 */
  async ensurePeaks(ids: string[]): Promise<boolean> {
    let added = false;
    for (const id of ids) {
      if (!id || this.peaks.has(id)) continue;
      try {
        if (!(await this.unlock())) continue;
        if (!(await this.loadOne(id))) continue;
        const buf = this.buffers.get(id);
        if (!buf) continue;
        const n = 48;
        const ch = buf.getChannelData(0);
        const step = Math.max(1, Math.floor(ch.length / n));
        const raw: number[] = [];
        for (let i = 0; i < n; i++) {
          let m = 0;
          const s = i * step;
          for (let j = 0; j < step && s + j < ch.length; j++) m = Math.max(m, Math.abs(ch[s + j]));
          raw.push(m);
        }
        const max = Math.max(...raw, 1e-6);
        this.peaks.set(id, raw.map((v) => v / max));
        added = true;
      } catch {
        /* 单条失败不影响其他 */
      }
    }
    return added;
  }

  /** 已算好的峰值；没算过返回 null（谱面先画空条，算完重绘）。 */
  peaksOf(id: string): number[] | null {
    return this.peaks.get(id) ?? null;
  }

  /** 播放一次；返回是否真的发声。 */
  async play(id: string, gain = 1): Promise<boolean> {
    if (!(await this.unlock())) return false;
    if (!(await this.loadOne(id))) return false;
    const ctx = this.ctx;
    const master = this.master;
    const buffer = this.buffers.get(id);
    const entry = soundEntryOf(id);
    if (!ctx || !master || !buffer) return false;
    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      const g = ctx.createGain();
      g.gain.value = Math.max(0, Math.min(2, gain)) * (entry?.gain ?? 1);
      src.connect(g);
      g.connect(master);
      src.start();
      return true;
    } catch {
      return false;
    }
  }

  dispose(): void {
    try { void this.ctx?.close(); } catch { /* ignore */ }
    this.ctx = null;
    this.master = null;
    this.buffers.clear();
    this.peaks.clear();
  }
}
