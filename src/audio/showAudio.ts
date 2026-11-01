/**
 * 演出音效：跟世界年播放头走的事件音 + 环境床。
 *
 * 不依赖外部音频文件：第一版全部用 Tone.js 程序化合成，离线、无版权负担。
 * 以后要换真实采样，只换这里的 triggerCue / ambience 节点，不动演出数据。
 */

export type SoundCueKind = "city" | "battle" | "pass" | "route" | "navy" | "clash" | "title";
export type AmbienceKind = "ink" | "fire" | "river" | "wind" | "stone";

export interface SoundCue {
  /** 世界年 */
  at: number;
  kind: SoundCueKind;
  /** 同一年多个事件时只留最高优先级的两个 */
  priority: number;
  label?: string;
}

const CUES_PRIORITY: Record<SoundCueKind, number> = {
  clash: 100,
  title: 95,
  battle: 80,
  pass: 60,
  navy: 70,
  route: 65,
  city: 45
};

const AMB: Record<AmbienceKind, { noise: "pink" | "brown" | "white"; freq: number; level: number; lfo: number }> = {
  ink: { noise: "pink", freq: 380, level: .055, lfo: .055 },
  fire: { noise: "brown", freq: 760, level: .075, lfo: .09 },
  river: { noise: "brown", freq: 520, level: .085, lfo: .07 },
  wind: { noise: "pink", freq: 900, level: .060, lfo: .12 },
  stone: { noise: "pink", freq: 260, level: .040, lfo: .035 }
};

type ToneModule = typeof import("tone");

export class ShowAudio {
  private T: ToneModule | null = null;
  private ready = false;
  private unlocking: Promise<void> | null = null;
  private enabled = true;
  private volume = .55;
  private playing = false;
  private lastYear: number | null = null;
  private cues: SoundCue[] = [];
  private ambience: AmbienceKind = "ink";
  private story = "";
  private signature = "";
  private triggers = 0;
  private errors = 0;

  private master: any = null;
  private verb: any = null;
  private sfx: any = null;
  private amb: any = null;
  private noise: any = null;
  private filter: any = null;
  private lfo: any = null;
  private drum: any = null;
  private metal: any = null;
  private gong: any = null;
  private noiseFx: any = null;
  private paper: any = null;
  private fxFilter: any = null;
  private paperFilter: any = null;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) {
      this.fadeOut();
      return;
    }
    if (this.ready) {
      this.master.gain.rampTo(this.volume, .18);
      if (this.playing && this.story) this.amb.gain.rampTo(this.ambLevel(), .4);
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    if (!this.ready) return;
    this.master.gain.rampTo(this.enabled ? this.volume : 0, .2);
    if (this.playing) this.amb.gain.rampTo(this.ambLevel(), .3);
  }

  /** 切演出/重建索引后重新配事件表；相同签名不重置，避免每次 refresh 都切环境床 */
  configure(cues: SoundCue[], ambience: AmbienceKind, story: string): void {
    const sig = `${ambience}|${story}|${cues.map((c) => `${c.at}:${c.kind}:${c.priority}`).join(",")}`;
    if (sig === this.signature) return;
    this.signature = sig;
    this.cues = [...cues].sort((a, b) => a.at - b.at || b.priority - a.priority);
    this.ambience = ambience;
    this.story = story;
    this.lastYear = null;
    if (this.ready) this.applyAmbience();
  }

  /** 用户拖动/跳年：不补播过去的事件，避免拖动时一连串爆音 */
  seek(year: number | null): void {
    this.lastYear = year;
  }

  /** 播放头每帧调一次；只在正向越过事件年时触发 */
  update(year: number | null, playing: boolean): void {
    if (!this.ready) return;
    const started = playing && !this.playing;
    if (playing !== this.playing) {
      this.playing = playing;
      if (this.amb) this.amb.gain.rampTo(playing && this.enabled && this.story ? this.ambLevel() : 0, .45);
    }
    if (!this.enabled || year == null || !playing || !this.story) {
      this.lastYear = year;
      if (this.amb && (!this.story || !playing)) this.amb.gain.rampTo(0, .45);
      return;
    }
    // 从故事起点按播放：补一声章节钟，避免开头只有环境床
    if (started && this.lastYear === year) {
      const title = this.cues.find((c) => c.at === year && c.kind === "title");
      if (title) this.triggerCue(title, this.T!.now() + .01);
    }
    if (this.lastYear == null) {
      this.lastYear = year;
      return;
    }
    const span = year - this.lastYear;
    // 大幅跳年（拖动/场景切到远处）不补播，直接把游标推过去
    if (span <= 0 || span > 2) {
      this.lastYear = year;
      return;
    }
    if (this.cues.length) {
      const hits = this.cues
        .filter((c) => c.at > this.lastYear! && c.at <= year)
        .sort((a, b) => b.priority - a.priority)
        .slice(0, 2);
      let i = 0;
      for (const c of hits) this.triggerCue(c, this.T!.now() + .01 + i++ * .06);
    }
    this.lastYear = year;
  }

  async unlock(): Promise<void> {
    if (this.ready || !this.enabled) return;
    if (this.unlocking) return this.unlocking;
    this.unlocking = (async () => {
      const T = await import("tone");
      await T.start();
      this.T = T;
      this.build();
      this.ready = true;
      this.master.gain.value = this.volume;
      this.applyAmbience();
    })();
    try {
      await this.unlocking;
    } catch (e) {
      console.warn("[fangyu] 音效初始化失败", e);
    } finally {
      this.unlocking = null;
    }
  }

  debug() {
    return {
      ready: this.ready,
      enabled: this.enabled,
      state: this.T ? this.T.getContext().state : "not-started",
      volume: this.volume,
      playing: this.playing,
      lastYear: this.lastYear,
      cues: this.cues.length,
      ambience: this.ambience,
      story: this.story,
      triggers: this.triggers,
      errors: this.errors
    };
  }

  dispose(): void {
    try { this.noise?.stop(); } catch (e) { /* ignore */ }
    for (const n of [this.lfo, this.noise, this.filter, this.amb, this.sfx, this.verb, this.master,
      this.drum, this.metal, this.gong, this.noiseFx, this.paper, this.fxFilter, this.paperFilter]) {
      try { n?.dispose?.(); } catch (e) { /* ignore */ }
    }
    this.master = this.verb = this.sfx = this.amb = this.noise = this.filter = this.lfo = null;
    this.drum = this.metal = this.gong = this.noiseFx = this.paper = this.fxFilter = this.paperFilter = null;
    this.ready = false;
    this.playing = false;
    this.lastYear = null;
    this.signature = "";
    this.T = null;
  }

  private build(): void {
    const T = this.T!;
    this.master = new T.Gain(0).toDestination();
    this.verb = new T.Freeverb({ roomSize: .74, dampening: 2800, wet: .2 }).connect(this.master);

    this.sfx = new T.Gain(1).connect(this.verb);
    this.amb = new T.Gain(0).connect(this.verb);

    this.noise = new T.Noise("pink").start();
    this.filter = new T.Filter({ type: "lowpass", frequency: 420, Q: .5 }).connect(this.amb);
    this.noise.connect(this.filter);
    this.lfo = new T.LFO(.055, 240, 760).start();
    this.lfo.connect(this.filter.frequency);

    this.fxFilter = new T.Filter({ type: "bandpass", frequency: 1400, Q: .8 }).connect(this.sfx);
    this.paperFilter = new T.Filter({ type: "highpass", frequency: 1200 }).connect(this.sfx);

    this.drum = new T.MembraneSynth({
      pitchDecay: .035, octaves: 6, oscillator: { type: "sine" },
      envelope: { attack: .001, decay: .32, sustain: 0, release: .4 }
    }).connect(this.sfx);
    this.drum.volume.value = -13;

    this.metal = new T.MetalSynth({
      harmonicity: 4.2, modulationIndex: 18, resonance: 2800, octaves: 1.2,
      envelope: { attack: .001, decay: .22, release: .18 }
    }).connect(this.sfx);
    this.metal.volume.value = -21;

    this.gong = new T.FMSynth({
      harmonicity: 2.01, modulationIndex: 9,
      envelope: { attack: .006, decay: 1.7, sustain: 0, release: 2.2 },
      modulationEnvelope: { attack: .01, decay: 1.1, sustain: 0, release: 1.2 }
    }).connect(this.sfx);
    this.gong.volume.value = -16;

    this.noiseFx = new T.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: .003, decay: .3, sustain: 0, release: .18 }
    }).connect(this.fxFilter);
    this.noiseFx.volume.value = -19;

    this.paper = new T.NoiseSynth({
      noise: { type: "white" },
      envelope: { attack: .001, decay: .10, sustain: 0, release: .08 }
    }).connect(this.paperFilter);
    this.paper.volume.value = -27;
  }

  private applyAmbience(): void {
    if (!this.ready) return;
    const cfg = AMB[this.ambience];
    try { this.noise.type = cfg.noise; } catch (e) { /* ignore */ }
    // 这些 Signal 接在 LFO/滤波器上，部分 Tone 版本对 rampTo 的区间校验会报 [0,0]；
    // 环境床换档不需要毫秒级平滑，直接写 value 最稳。
    this.filter.frequency.value = cfg.freq;
    this.lfo.frequency.value = cfg.lfo;
    if (this.playing && this.enabled && this.story) this.amb.gain.rampTo(this.ambLevel(), .8);
    else this.amb.gain.rampTo(0, .8);
  }

  private ambLevel(): number {
    return Math.min(.12, AMB[this.ambience].level * (this.volume / .55));
  }

  private fadeOut(): void {
    try { this.master?.gain.rampTo(0, .2); } catch (e) { /* ignore */ }
    try { this.amb?.gain.rampTo(0, .2); } catch (e) { /* ignore */ }
  }

  private triggerCue(cue: SoundCue, time: number): void {
    if (!this.T || !this.ready) return;
    this.triggers++;
    try {
      switch (cue.kind) {
        case "city":
          this.metal.triggerAttackRelease("C5", "32n", time, .55);
          this.drum.triggerAttackRelease("G2", "32n", time, .5);
          this.paper.triggerAttackRelease(.06, time, .35);
          break;
        case "battle":
          this.drum.triggerAttackRelease("C2", "8n", time, .85);
          this.metal.triggerAttackRelease("G4", "16n", time + .02, .65);
          this.noiseFx.triggerAttackRelease(.18, time, .5);
          break;
        case "pass":
          this.metal.triggerAttackRelease("A5", "32n", time, .5);
          this.paper.triggerAttackRelease(.09, time, .3);
          break;
        case "route":
          this.drum.triggerAttackRelease("G2", "8n", time, .65);
          this.drum.triggerAttackRelease("G2", "8n", time + .13, .45);
          break;
        case "navy":
          this.noiseFx.triggerAttackRelease(.55, time, .55);
          this.drum.triggerAttackRelease("F2", "8n", time, .5);
          break;
        case "clash":
          this.drum.triggerAttackRelease("C2", "4n", time, .9);
          this.metal.triggerAttackRelease("G4", "8n", time + .02, .8);
          this.noiseFx.triggerAttackRelease(.32, time, .6);
          this.gong.triggerAttackRelease("C3", "8n", time + .06, .35);
          break;
        case "title":
          this.gong.triggerAttackRelease("C3", "2n", time, .6);
          break;
      }
    } catch (e) {
      this.errors++;
      console.warn("[fangyu] 音效触发失败", cue.kind, e);
    }
  }
}

export const SOUND_KIND_PRIORITY = CUES_PRIORITY;
