/**
 * 打开地图时的「晒图曝光」介绍层。
 *
 * 只有图纸、波前、数据窗和收尾，没有液体 —— 液体与它的爆裂/反相演出
 * 已在预览里被否掉，不进插件。真实地图在幕布后面，波前扫过即显影。
 *
 * 时长：本次会话第一次打开 = 完整版（约 1.7s）；之后新开地图 = 短版（约 0.7s）。
 * 尊重 reduced-motion：直接跳过，不做遮挡。
 */

export interface LoadScreenMeta {
  lat: number;
  lng: number;
  points: number;
  outline: boolean;
  world: boolean;
  online: boolean;
  tiles: number;
}

type LoadMode = "full" | "quick";

let introPlayed = false;

/** 第一次在活动页里打开给完整版；同一会话里再开地图只给短版；reduced-motion 完全跳过。
 *  调试：控制台设 window.__FY_LOAD_MODE = 'full' | 'quick' 可强制模式；
 *  window.__FY_LOAD_SLOW = 4 可把整段演出放慢，便于逐帧看。 */
export function takeLoadMode(active = true): LoadMode | "skip" {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return "skip";
  const forced = (window as unknown as { __FY_LOAD_MODE?: string }).__FY_LOAD_MODE;
  if (forced === "full" || forced === "quick") return forced;
  if (!active) return "skip";
  if (introPlayed) return "quick";
  introPlayed = true;
  return "full";
}

export interface LoadScreenOptions {
  mode: LoadMode;
  meta: () => LoadScreenMeta;
  /** 地图的第一层数据是否已就位；用于把 1.7s 的演出稍微延长到数据到位。 */
  ready?: () => boolean;
  onDone?: () => void;
}

const SYMBOL_OK = "✓";
const SYMBOL_WAIT = "…";

export class LoadingScreen {
  private readonly root: HTMLElement;
  private readonly mode: LoadMode;
  private readonly duration: number;
  private readonly maxDuration: number;
  private startedAt = 0;
  private raf = 0;
  private cleanupTimer = 0;
  private flashTimer = 0;
  private lastMetaAt = 0;
  private finished = false;
  private doneNotified = false;
  private revealed = false;

  private titleEl!: HTMLElement;
  private pctEl!: HTMLElement;
  private latEl!: HTMLElement;
  private lngEl!: HTMLElement;
  private stateLiqEl!: HTMLElement;
  private stateSolEl!: HTMLElement;
  private pointsEl!: HTMLElement;
  private outlineEl!: HTMLElement;
  private worldEl!: HTMLElement;
  private indexEl!: HTMLElement;
  private tilesEl!: HTMLElement;
  private w1FillEl!: HTMLElement;
  private capFillEl!: HTMLElement;

  constructor(private readonly host: HTMLElement, private readonly opts: LoadScreenOptions) {
    this.mode = opts.mode;
    const slow = Math.min(8, Math.max(1, Number((window as unknown as { __FY_LOAD_SLOW?: number }).__FY_LOAD_SLOW) || 1));
    this.duration = (this.mode === "quick" ? 720 : 1700) * slow;
    this.maxDuration = (this.mode === "quick" ? 1200 : 2900) * slow;
    this.root = host.createDiv({ cls: `fy-load is-${this.mode}` });
    this.root.setAttribute("aria-hidden", "true");
    this.root.style.setProperty("--fy-load-dur", `${this.duration}ms`);
    if (host.clientWidth > 0 && host.clientWidth < 560) this.root.addClass("is-narrow");
    host.addClass("is-load-zoom");
    this.build();
  }

  start(): void {
    this.startedAt = performance.now();
    this.syncMeta(true);
    this.raf = requestAnimationFrame(this.tick);
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (this.cleanupTimer) window.clearTimeout(this.cleanupTimer);
    if (this.flashTimer) window.clearTimeout(this.flashTimer);
    this.host.removeClass("is-load-zoom");
    this.host.removeClass("is-load-flash");
    this.root.remove();
    this.notifyDone();
  }

  private notifyDone(): void {
    if (this.doneNotified) return;
    this.doneNotified = true;
    this.opts.onDone?.();
  }

  private readonly tick = (now: number): void => {
    const elapsed = Math.max(0, now - this.startedAt);
    const p = Math.min(1, elapsed / this.duration);

    this.pctEl.setText(`${Math.round(p * 100)}%`);
    this.w1FillEl.style.transform = `scaleX(${p})`;
    this.capFillEl.style.transform = `scaleX(${p})`;

    if (elapsed - this.lastMetaAt > 120) {
      this.lastMetaAt = elapsed;
      this.syncMeta(false);
    }

    if (p >= 0.84 && !this.revealed) {
      this.revealed = true;
      this.root.addClass("is-open");
      this.titleEl.setText("图幅已就位");
      this.stateLiqEl.style.opacity = "0";
      this.stateSolEl.style.opacity = "1";
      this.host.removeClass("is-load-zoom");
      // 一次性的“曝光闪”：只翻画布，不翻数据窗和工具条。短版不闪。
      if (this.mode === "full") {
        this.host.addClass("is-load-flash");
        this.flashTimer = window.setTimeout(() => this.host.removeClass("is-load-flash"), 180);
      }
    }

    const minDone = elapsed >= this.duration;
    const maxDone = elapsed >= this.maxDuration;
    const ready = this.opts.ready ? this.opts.ready() : true;
    if (!this.finished && (maxDone || (minDone && ready))) {
      this.finish();
      return;
    }
    if (!this.finished) this.raf = requestAnimationFrame(this.tick);
  };

  private finish(): void {
    if (this.finished) return;
    this.finished = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.root.addClass("is-open");
    this.root.addClass("is-done");
    this.host.removeClass("is-load-zoom");
    this.notifyDone();
    this.cleanupTimer = window.setTimeout(() => {
      this.root.remove();
      this.host.removeClass("is-load-flash");
    }, 420);
  }

  private syncMeta(force: boolean): void {
    if (!force && this.finished) return;
    const m = this.opts.meta();
    this.latEl.setText(`LAT ${m.lat.toFixed(2)}`);
    this.lngEl.setText(`LON ${m.lng.toFixed(2)}`);
    this.pointsEl.setText(`${m.points} 点`);
    this.outlineEl.setText(m.outline ? SYMBOL_OK : SYMBOL_WAIT);
    this.worldEl.setText(m.online ? (m.tiles > 0 ? SYMBOL_OK : SYMBOL_WAIT) : m.world ? SYMBOL_OK : SYMBOL_WAIT);
    this.indexEl.setText(`${m.points}`);
    this.tilesEl.setText(m.online ? `Z ${m.tiles ? "TILE" : "—"}` : "SHEET");
  }

  private build(): void {
    const root = this.root;

    const veil = root.createDiv({ cls: "fy-load-veil" });
    veil.createDiv({ cls: "fy-load-watermark", text: "方舆" });

    const wave = root.createDiv({ cls: "fy-load-wave" });

    const reticle = root.createDiv({ cls: "fy-load-reticle" });
    reticle.createDiv({ cls: "ring" });
    reticle.createDiv({ cls: "h" });
    reticle.createDiv({ cls: "v" });
    reticle.createSpan({ cls: "lbl", text: "EXPOSING · FY-03" });

    const hud = root.createDiv({ cls: "fy-load-hud" });
    for (const k of ["l1", "r1", "l2", "r2"]) hud.createDiv({ cls: `fy-load-hb ${k}` });

    const w1 = root.createDiv({ cls: "fy-load-win w1" });
    const h1 = w1.createDiv({ cls: "fy-lw-head" });
    h1.createSpan({ text: "GEOM" });
    h1.createEl("em", { text: "FY-03" });
    const b1 = w1.createDiv({ cls: "fy-lw-body" });
    const sphere = b1.createSvg("svg", {
      cls: "fy-lw-sphere",
      attr: { viewBox: "0 0 40 40", fill: "none", stroke: "currentColor", "stroke-width": "0.9" },
    });
    sphere.createSvg("circle", { attr: { cx: "20", cy: "20", r: "15" } });
    sphere.createSvg("ellipse", { attr: { cx: "20", cy: "20", rx: "15", ry: "5" } });
    sphere.createSvg("ellipse", { attr: { cx: "20", cy: "20", rx: "6", ry: "15" } });
    sphere.createSvg("circle", { attr: { cx: "26", cy: "15", r: "1", fill: "currentColor", stroke: "none" } });
    const stats = b1.createDiv({ cls: "fy-lw-stats" });
    this.latEl = stats.createSpan({ text: "LAT 0.00" });
    this.lngEl = stats.createSpan({ text: "LON 0.00" });
    const state = stats.createSpan({ cls: "fy-lw-state" });
    state.createSpan({ text: "STATE " });
    this.stateLiqEl = state.createEl("i", { cls: "liq", text: "显影" });
    this.stateSolEl = state.createEl("b", { cls: "sol", text: "就位" });
    this.stateSolEl.style.opacity = "0";
    const bar = w1.createDiv({ cls: "fy-lw-bar" });
    this.w1FillEl = bar.createDiv({ cls: "fill" });
    const foot = w1.createDiv({ cls: "fy-lw-foot" });
    foot.createSpan({ text: "ORTHO" });
    foot.createSpan({ text: "WGS-84" });

    const w2 = root.createDiv({ cls: "fy-load-win w2" });
    const h2 = w2.createDiv({ cls: "fy-lw-head" });
    h2.createSpan({ text: "TRACE" });
    this.pointsEl = h2.createEl("em", { text: "0 点" });
    const contour = w2.createSvg("svg", {
      cls: "fy-lw-contour",
      attr: { viewBox: "0 0 140 28", fill: "none", stroke: "currentColor", "stroke-width": "0.9" },
    });
    contour.createSvg("path", { attr: { d: "M2 20 C18 8 26 22 42 14 S68 6 84 15 S116 24 138 9" } });
    contour.createSvg("circle", { attr: { cx: "84", cy: "15", r: "2.2", fill: "currentColor", stroke: "none" } });
    const rows = w2.createDiv({ cls: "fy-lw-rows" });
    const row = (label: string) => {
      const r = rows.createDiv({ cls: "fy-lw-row" });
      r.createSpan({ text: label });
      return r.createEl("b", { text: SYMBOL_WAIT });
    };
    this.outlineEl = row("OUTLINE");
    this.worldEl = row("WORLD");
    this.indexEl = row("INDEX");
    this.tilesEl = row("SOURCE");
    const chips = w2.createDiv({ cls: "fy-lw-chips" });
    chips.createSpan({ text: "0.5°" });
    chips.createSpan({ text: "WGS-84" });
    chips.createSpan({ text: "OK" });

    const cap = root.createDiv({ cls: "fy-load-cap" });
    cap.createDiv({ cls: "kicker", text: "PLATE DEVELOPING · FY-03" });
    this.titleEl = cap.createDiv({ cls: "title", text: "晒图 · 底图显影中" });
    const cbar = cap.createDiv({ cls: "bar" });
    cbar.createDiv({ cls: "ruler" });
    this.capFillEl = cbar.createDiv({ cls: "fill" });
    this.capFillEl.style.transform = "scaleX(0)";
    const meta = cap.createDiv({ cls: "meta" });
    this.pctEl = meta.createSpan({ cls: "pct", text: "0%" });
    meta.createSpan({ text: " · 比例 1:12M" });

    root.createDiv({ cls: "fy-load-stamp", text: "曝光完成" });
    root.createDiv({ cls: "fy-load-ring" });
    root.createDiv({ cls: "fy-load-flash" });
    root.createDiv({ cls: "fy-load-speed" });

    // 让 Wave 只作为光线层，不抢 DOM 顺序
    wave.style.zIndex = "1";
    veil.style.zIndex = "0";
    reticle.style.zIndex = "2";
    hud.style.zIndex = "2";
    w1.style.zIndex = "2";
    w2.style.zIndex = "2";
    cap.style.zIndex = "2";
  }
}
