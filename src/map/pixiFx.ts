/** 演出画面特效的屏幕叠加层（Pixi 8）。
 *
 *  它铺在地图 canvas 之上、HUD / 时间条之下，pointer-events:none：
 *  - 只做「加光」的事：路线辉光 / 行军彗尾 / 标点光环 / 交锋破阵 / 纸面氛围；
 *  - 位置全部走 FangyuMapView 的 project()，不自己维护地图/相机；
 *  - 时间全部走世界年，暂停、拖动时间轴、逐帧都停在同一画面上；
 *  - 图版 / 截图导出时整体隐藏（导出画布不带屏幕叠层）。 */

import {
  Application,
  Container,
  Graphics,
  Sprite,
  Text,
  Texture,
  TilingSprite,
} from "pixi.js";
import { AdvancedBloomFilter } from "pixi-filters";
import type { FangyuRoute, Place } from "../index/placeIndex";
import { cssColorToInt, FX_STYLES, lightenHex, type FxEvent, type FxPlan, type FxStyleSpec } from "./fx";

const TAU = Math.PI * 2;
const FONT_SERIF = '"Songti SC","STSong","SimSun","Noto Serif SC",serif';

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const fract = (v: number) => v - Math.floor(v);
const easeOut = (u: number) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);

function darkenColor(c: number, k: number): number {
  const f = clamp(1 - k, 0, 1);
  return (Math.round(((c >> 16) & 255) * f) << 16) | (Math.round(((c >> 8) & 255) * f) << 8) | Math.round((c & 255) * f);
}

function mixColor(a: number, b: number, t: number): number {
  const k = clamp(t, 0, 1);
  const ar = (a >> 16) & 255;
  const ag = (a >> 8) & 255;
  const ab = a & 255;
  const br = (b >> 16) & 255;
  const bg = (b >> 8) & 255;
  const bb = b & 255;
  return (
    (Math.round(ar + (br - ar) * k) << 16) |
    (Math.round(ag + (bg - ag) * k) << 8) |
    Math.round(ab + (bb - ab) * k)
  );
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas2d(w: number, h: number): { c: HTMLCanvasElement; x: CanvasRenderingContext2D } {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, x: c.getContext("2d")! };
}

function radialTexture(size: number, inner: number, outer: number): Texture {
  const { c, x } = canvas2d(size, size);
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(255,255,255,${inner})`);
  g.addColorStop(0.42, `rgba(255,255,255,${inner * 0.55})`);
  g.addColorStop(1, `rgba(255,255,255,${outer})`);
  x.fillStyle = g;
  x.fillRect(0, 0, size, size);
  return Texture.from(c);
}

function rayTexture(): Texture {
  const { c, x } = canvas2d(256, 256);
  x.translate(128, 128);
  x.globalCompositeOperation = "lighter";
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * TAU + 0.1;
    const len = 50 + (i % 5) * 21;
    const g = x.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
    g.addColorStop(0, "rgba(255,255,255,.8)");
    g.addColorStop(0.55, "rgba(255,255,255,.18)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    x.strokeStyle = g;
    x.lineWidth = 1.6 + (i % 3) * 0.9;
    x.beginPath();
    x.moveTo(Math.cos(a) * 4, Math.sin(a) * 4);
    x.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    x.stroke();
  }
  return Texture.from(c);
}

function grainTexture(): Texture {
  const { c, x } = canvas2d(180, 180);
  const img = x.createImageData(180, 180);
  const r = rng(771);
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 60 + r() * 160;
    img.data[i] = v;
    img.data[i + 1] = v * 0.93;
    img.data[i + 2] = v * 0.8;
    img.data[i + 3] = 18 + r() * 26;
  }
  x.putImageData(img, 0, 0);
  return Texture.from(c);
}

function arrowTexture(): Texture {
  const { c, x } = canvas2d(64, 64);
  x.translate(32, 34);
  x.fillStyle = "#fff";
  x.beginPath();
  x.moveTo(0, -24);
  x.lineTo(16, 18);
  x.lineTo(0, 8);
  x.lineTo(-16, 18);
  x.closePath();
  x.fill();
  return Texture.from(c);
}

function vignetteTexture(): Texture {
  const { c, x } = canvas2d(800, 600);
  const g = x.createRadialGradient(400, 300, 180, 400, 300, 520);
  g.addColorStop(0, "rgba(36,24,14,0)");
  g.addColorStop(0.7, "rgba(36,24,14,0.035)");
  g.addColorStop(1, "rgba(36,24,14,0.22)");
  x.fillStyle = g;
  x.fillRect(0, 0, 800, 600);
  return Texture.from(c);
}

let TEX: {
  dot: Texture;
  soft: Texture;
  ray: Texture;
  arrow: Texture;
  grain: Texture;
  vignette: Texture;
} | null = null;

function textures() {
  if (!TEX) {
    TEX = {
      dot: radialTexture(48, 1, 0),
      soft: radialTexture(160, 0.55, 0),
      ray: rayTexture(),
      arrow: arrowTexture(),
      grain: grainTexture(),
      vignette: vignetteTexture(),
    };
  }
  return TEX;
}

type Pt = { x: number; y: number; visible?: boolean };

export interface FxHost {
  readonly w: number;
  readonly h: number;
  readonly dpr: number;
  readonly year: number | null;
  readonly playing: boolean;
  readonly stillExport: boolean;
  readonly dark: boolean;
  project(p: { gLng: number; gLat: number }): Pt;
  routeScreenPoints(r: FangyuRoute): Pt[];
  pointInGlobe(x: number, y: number): boolean;
  yearsForMs(ms: number, atYear: number): number;
  isViewActive(): boolean;
  visiblePlaces(): Place[];
  routeHidden(r: FangyuRoute): boolean;
  propsFor(p: Place): { opacity: number; scale: number };
  selectedId(): string | null;
}

interface ParticleSpec {
  birth: number;
  life: number;
  angle: number;
  speed: number;
  gravity: number;
  size: number;
  smoke: boolean;
  tint: number;
}

interface GlyphView {
  ev: FxEvent;
  text: Text;
}

interface AuraView {
  placeId: string;
  sprite: Sprite;
}

export class PixiFx {
  private host: FxHost;
  private canvas: HTMLCanvasElement;
  private app?: Application;
  private ready = false;
  private failed = false;
  private destroyed = false;
  private enabled = true;
  private intensity = 1;
  private plan?: FxPlan;
  private appliedPlanId = "";
  private style: FxStyleSpec = FX_STYLES.inkFire;

  private root?: Container;
  private fxRoot?: Container;
  private screenRoot?: Container;
  private glowG?: Graphics;
  private ringG?: Graphics;
  private particleLayer?: Container;
  private glyphLayer?: Container;
  private auraLayer?: Container;
  private auraViews: AuraView[] = [];
  private glyphs: GlyphView[] = [];
  private particles: Sprite[] = [];
  private used = 0;
  private motes: Sprite[] = [];
  private moteSeeds: Array<{ x: number; y: number; ph: number }> = [];
  private vignette?: Sprite;
  private grain?: TilingSprite;
  private flash?: Sprite;
  private eventSpecs = new Map<string, ParticleSpec[]>();
  private lastW = 0;
  private lastH = 0;
  private lastRes = 0;
  private lastDark: boolean | null = null;
  private clock = 0;
  private lastTick = 0;
  private reportedError = false;

  constructor(host: FxHost, canvas: HTMLCanvasElement) {
    this.host = host;
    this.canvas = canvas;
    this.canvas.className = "fy-fx-canvas";
    this.canvas.setAttribute("aria-hidden", "true");
  }

  async start(): Promise<void> {
    if (this.destroyed) return;
    try {
      const app = new Application();
      await app.init({
        canvas: this.canvas,
        width: Math.max(1, this.host.w),
        height: Math.max(1, this.host.h),
        backgroundAlpha: 0,
        antialias: true,
        resolution: Math.min(2, Math.max(1, this.host.dpr || 1)),
        autoDensity: true,
        preference: "webgl",
        powerPreference: "high-performance",
      });
      if (this.destroyed) {
        app.destroy({ removeView: false }, { children: true });
        return;
      }
      this.app = app;
      this.buildStage();
      this.resize(this.host.w, this.host.h, this.host.dpr);
      app.ticker.maxFPS = 40;
      app.ticker.add(this.tick);
      this.ready = true;
      // 计划可能早于渲染器就绪就下发（refresh 先于异步 init 完成）；
      // 那时 glyph / aura / 粒子规格都无处可建，必须在这里补建一次。
      if (this.plan) this.applyPlan(this.plan);
    } catch (e) {
      this.failed = true;
      if (!this.reportedError) {
        this.reportedError = true;
        console.warn("[fangyu] 画面特效叠加层启动失败，已回退到纯 Canvas", e);
      }
    }
  }

  private buildStage(): void {
    const app = this.app;
    if (!app) return;
    const tex = textures();
    this.root = new Container();
    this.auraLayer = new Container();
    this.fxRoot = new Container();
    this.screenRoot = new Container();
    this.glowG = new Graphics();
    this.ringG = new Graphics();
    this.particleLayer = new Container();
    this.glyphLayer = new Container();
    this.fxRoot.addChild(this.glowG, this.ringG, this.auraLayer, this.particleLayer, this.glyphLayer);
    this.fxRoot.filters = [
      new AdvancedBloomFilter({ threshold: 0.32, bloomScale: 0.82, brightness: 1, blur: 7, quality: 2 }),
    ];

    this.vignette = new Sprite(tex.vignette);
    this.vignette.anchor.set(0.5);
    this.grain = new TilingSprite({ texture: tex.grain, width: 1, height: 1 });
    this.grain.alpha = 0.32;
    this.flash = new Sprite(tex.soft);
    this.flash.anchor.set(0.5);
    this.flash.tint = 0xffdfae;
    this.flash.alpha = 0;
    this.flash.blendMode = "add";
    this.screenRoot.addChild(this.vignette, this.grain, this.flash);

    for (let i = 0; i < 380; i++) {
      const sp = new Sprite(tex.dot);
      sp.anchor.set(0.5);
      sp.visible = false;
      this.particleLayer.addChild(sp);
      this.particles.push(sp);
    }
    const mr = rng(9001);
    for (let i = 0; i < 64; i++) {
      const sp = new Sprite(i % 3 === 0 ? tex.soft : tex.dot);
      sp.anchor.set(0.5);
      sp.visible = false;
      this.screenRoot.addChild(sp);
      this.motes.push(sp);
      this.moteSeeds.push({ x: mr(), y: mr(), ph: mr() * TAU });
    }

    this.root.addChild(this.fxRoot, this.screenRoot);
    this.root.visible = false;
    app.stage.addChild(this.root);
  }

  resize(w: number, h: number, dpr: number): void {
    const app = this.app;
    if (!app) return;
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    const res = Math.min(2, Math.max(1, dpr || 1));
    if (w === this.lastW && h === this.lastH && res === this.lastRes) return;
    this.lastW = w;
    this.lastH = h;
    this.lastRes = res;
    app.renderer.resize(w, h, res);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    if (this.vignette) {
      this.vignette.position.set(w / 2, h / 2);
      this.vignette.width = w;
      this.vignette.height = h;
    }
    if (this.grain) {
      this.grain.width = w;
      this.grain.height = h;
    }
    if (this.flash) {
      this.flash.position.set(w / 2, h / 2);
      this.flash.width = w * 1.45;
      this.flash.height = h * 1.45;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.hideAll();
  }

  setIntensity(v: number): void {
    this.intensity = clamp(Number.isFinite(v) ? v : 1, 0.15, 1.8);
  }

  /** 熄灭演出 / 离开故事：把字形、光环、事件规格一起丢掉，别让旧场的对象挂着。 */
  clearPlan(): void {
    this.plan = undefined;
    this.appliedPlanId = "";
    for (const g of this.glyphs) {
      g.text.removeFromParent();
      g.text.destroy();
    }
    this.glyphs = [];
    for (const a of this.auraViews) {
      a.sprite.removeFromParent();
      a.sprite.destroy();
    }
    this.auraViews = [];
    this.eventSpecs.clear();
    this.hideAll();
  }

  setPlan(plan: FxPlan): void {
    if (this.plan?.id === plan.id && this.appliedPlanId === plan.id) return;
    this.plan = plan;
    this.style = FX_STYLES[plan.style] ?? FX_STYLES.inkFire;
    if (!this.ready) return;
    this.applyPlan(plan);
  }

  private applyPlan(plan: FxPlan): void {
    this.style = FX_STYLES[plan.style] ?? FX_STYLES.inkFire;
    this.buildGlyphs();
    this.buildAuras();
    this.buildEventSpecs();
    this.appliedPlanId = plan.id;
  }

  private buildGlyphs(): void {
    if (!this.glyphLayer) return;
    for (const g of this.glyphs) {
      g.text.removeFromParent();
      g.text.destroy();
    }
    this.glyphs = [];
    const plan = this.plan;
    if (!plan) return;
    for (const ev of plan.events) {
      if (ev.kind !== "clash" || !ev.glyph) continue;
      const text = new Text({
        text: ev.glyph,
        resolution: 2,
        style: {
          fontFamily: FONT_SERIF,
          fontSize: 88,
          fontWeight: "700",
          fill: cssColorToInt(this.style.accent),
          align: "center",
          letterSpacing: 2,
          stroke: { color: cssColorToInt(this.style.paper), width: 1.5 },
        },
      });
      text.anchor.set(0.5);
      text.visible = false;
      this.glyphLayer.addChild(text);
      this.glyphs.push({ ev, text });
    }
  }

  private buildAuras(): void {
    if (!this.auraLayer) return;
    for (const a of this.auraViews) {
      a.sprite.removeFromParent();
      a.sprite.destroy();
    }
    this.auraViews = [];
    const plan = this.plan;
    if (!plan) return;
    const tex = textures();
    for (const p of plan.places) {
      const sp = new Sprite(tex.soft);
      sp.anchor.set(0.5);
      sp.blendMode = "add";
      sp.visible = false;
      this.auraLayer.addChild(sp);
      this.auraViews.push({ placeId: p.place.id, sprite: sp });
    }
  }

  private buildEventSpecs(): void {
    this.eventSpecs.clear();
    const plan = this.plan;
    if (!plan) return;
    for (const ev of plan.events) {
      const r = rng(ev.seed || 1);
      const specs: ParticleSpec[] = [];
      const count =
        ev.kind === "clash"
          ? Math.round(26 + ev.strength * 26)
          : ev.kind === "spawn"
            ? Math.round(7 + ev.strength * 9)
            : 8;
      for (let i = 0; i < count; i++) {
        const a = r() * TAU;
        const fire = ev.kind === "clash" && (plan.style === "inkFire" || ev.glyph === "火");
        const smoke = ev.kind === "spawn" ? r() < 0.34 : r() < 0.18;
        const speed =
          ev.kind === "clash"
            ? (fire ? 70 : 45) + r() * (fire ? 230 : 150)
            : ev.kind === "spawn"
              ? 18 + r() * 55
              : 30 + r() * 45;
        const tint =
          ev.kind === "clash"
            ? smoke
              ? cssColorToInt(plan.style === "river" ? this.style.water : this.style.ink)
              : r() < 0.55
                ? cssColorToInt(this.style.accent2)
                : cssColorToInt(this.style.accent)
            : plan.style === "goldStone"
              ? cssColorToInt(this.style.gold)
              : r() < 0.5
                ? cssColorToInt(this.style.accent2)
                : cssColorToInt(this.style.accent);
        specs.push({
          birth: r() * (ev.kind === "clash" ? 0.42 : 0.3),
          life: (smoke ? 1.3 : 0.55) + r() * (smoke ? 1.2 : 0.85),
          angle: a,
          speed,
          gravity: smoke ? -26 : 42,
          size: (smoke ? 10 : 2.4) + r() * (smoke ? 18 : 6),
          smoke,
          tint: fire && !smoke ? (r() < 0.55 ? 0xf0b25e : 0xd9773a) : tint,
        });
      }
      this.eventSpecs.set(ev.key, specs);
    }
  }

  private hideAll(): void {
    if (this.root) this.root.visible = false;
  }

  private tick = (): void => {
    if (!this.ready || this.destroyed || !this.app) return;
    if (!this.enabled) {
      this.hideAll();
      return;
    }
    const host = this.host;
    if (host.stillExport) {
      this.hideAll();
      return;
    }
    const year = host.year;
    const plan = this.plan;
    if (year == null || !plan || (!plan.places.length && !plan.routes.length)) {
      this.hideAll();
      return;
    }
    if (!host.isViewActive()) {
      this.hideAll();
      return;
    }
    const now = performance.now() / 1000;
    const dt = this.lastTick ? Math.min(0.2, now - this.lastTick) : 0;
    this.lastTick = now;
    this.clock += dt;

    const w = host.w;
    const h = host.h;
    if (w !== this.lastW || h !== this.lastH) this.resize(w, h, host.dpr);

    if (!this.root) return;
    this.root.visible = true;
    this.syncTheme();

    const ui = clamp(Math.min(w, h) / 900, 0.58, 1.35);
    const dark = host.dark;
    this.render(year, now, ui, dark);
  };

  /** 彩色柔光：浅色纸面用 normal 才压得住色相，深色底用 add 才发光。
   *  全用 add 会让浅色主题的辉光变成一层白雾。 */
  private glowBlend(): "add" | "normal" {
    return this.host.dark ? "add" : "normal";
  }

  private syncTheme(): void {
    const dark = this.host.dark;
    if (dark === this.lastDark) return;
    this.lastDark = dark;
    const glyphFill = cssColorToInt(dark ? lightenHex(this.style.accent2, 0.28) : this.style.accent2);
    for (const g of this.glyphs) g.text.style.fill = glyphFill;
    if (this.vignette) this.vignette.alpha = dark ? 0.34 : 0.46;
  }

  private render(year: number, now: number, ui: number, dark: boolean): void {
    if (!this.glowG || !this.ringG) return;
    this.glowG.clear();
    this.ringG.clear();
    this.glowG.blendMode = dark ? "add" : "normal";
    this.ringG.blendMode = dark ? "add" : "normal";
    this.used = 0;
    if (this.flash) this.flash.alpha = 0;

    const visible = new Set(this.host.visiblePlaces().map((p) => p.id));
    for (const g of this.glyphs) g.text.visible = false;
    this.drawRoutes(year, now, ui);
    this.drawPlaces(year, now, ui, visible);
    this.drawEvents(year, now, ui, dark, visible);
    this.drawMotes(now);
    this.hideUnusedParticles();
    if (this.grain) this.grain.tilePosition.set(now * 13, now * 9);
    if (this.vignette) this.vignette.alpha = dark ? 0.34 : 0.46;
  }

  // ---------- 路线 ----------

  private drawRoutes(year: number, now: number, ui: number): void {
    const plan = this.plan!;
    const host = this.host;
    for (let ri = 0; ri < plan.routes.length; ri++) {
      const pr = plan.routes[ri];
      const r = pr.route;
      if (host.routeHidden(r)) continue;
      const start = pr.start ?? plan.from;
      const end = pr.end ?? start + 1;
      if (year < start - 1e-6) continue;
      const progress = pr.start == null ? 1 : clamp((year - start) / Math.max(1e-6, end - start), 0, 1);
      const pts = host.routeScreenPoints(r);
      if (pts.length < 2) continue;
      const runs = this.clipRoute(pts, progress);
      if (!runs.length) continue;

      const growing = pr.start != null && year <= end + host.yearsForMs(1, end);
      const settle = year > end + host.yearsForMs(3600, end) ? 0.62 : 1;
      const base = clamp(this.intensity, 0.2, 1.7) * settle;
      const width = Math.max(1.2, pr.width);
      const accent = cssColorToInt(this.style.accent2);
      const routeColor = mixColor(pr.color, accent, 0.58);

      for (const run of runs) {
        if (run.length < 2) continue;
        // 生长中 Canvas 只画走过的段；FX 这条实线就是路线本体，必须画实。
        // 抵达后 Canvas 会补完整路线，FX 退回成一层薄辉光。
        this.stroke(run, width * 3.4 + 14 * ui, routeColor, (growing ? 0.22 : 0.14) * base);
        this.stroke(run, width * 1.15 + 1.6, routeColor, (growing ? 0.9 : 0.16) * base);
        this.stroke(run, width * 1.6 + 3.6 * ui, accent, (growing ? 0.4 : 0.14) * base);
        if (run.length > 3) {
          const tail = run.slice(Math.max(0, Math.floor(run.length * 0.8)));
          this.stroke(tail, width * 2.4 + 8 * ui, accent, (growing ? 0.34 : 0.14) * base);
        }
      }

      // 沿线流动的光点：给静态路线一点「活气」
      const head = this.routeAt(pts, progress);
      const flowCount = pr.kind === "navy" ? 3 : 2;
      for (let i = 0; i < flowCount; i++) {
        const u = fract(now * 0.16 + i / flowCount + ri * 0.13) * Math.max(0.001, progress);
        const at = this.routeAt(pts, u);
        if (!at || at.visible === false) continue;
        this.emit(textures().soft, at.x, at.y, (12 + width * 3) * ui, accent, 0.42 * base, this.glowBlend());
        this.emit(textures().dot, at.x, at.y, (3.2 + width) * ui, 0xfff0d0, 0.55 * base, "add");
      }

      if (!head || head.visible === false) continue;
      // 军锋：光核 + 呼吸环
      const pulse = 0.83 + 0.17 * Math.sin(now * 4.1 + ri * 1.7);
      const core = (18 + width * 4) * ui * pulse;
      this.emit(textures().soft, head.x, head.y, core * 3.2, routeColor, 0.46 * base, this.glowBlend());
      this.emit(textures().soft, head.x, head.y, core * 1.5, accent, 0.6 * base, this.glowBlend());
      this.emit(textures().dot, head.x, head.y, core * 0.72, 0xfff4dc, 0.95 * base, "add");
      if (growing) {
        const arrowTint = this.host.dark ? 0xfff4dc : mixColor(darkenColor(routeColor, 0.55), accent, 0.25);
        this.emit(textures().arrow, head.x, head.y, (12 + width * 2.4) * ui, arrowTint, 0.9 * base, this.glowBlend(), head.angle + Math.PI / 2);
      }
      this.ringG!.circle(head.x, head.y, core * 0.82).stroke({
        color: accent,
        width: 1.8,
        alpha: 0.65 * base,
      });
      this.ringG!.circle(head.x, head.y, core * 0.82 + fract(now * 0.55 + ri * 0.21) * 24 * ui).stroke({
        color: routeColor,
        width: 1.1,
        alpha: 0.32 * base,
      });
      this.routeTrail(pts, progress, head, pr.kind, routeColor, accent, ui, now, ri, base);
    }
  }

  private routeTrail(
    pts: Pt[],
    progress: number,
    head: Pt,
    kind: "army" | "navy" | "cavalry",
    routeColor: number,
    accent: number,
    ui: number,
    now: number,
    seed: number,
    base: number
  ): void {
    const n = kind === "cavalry" ? 6 : kind === "navy" ? 5 : 4;
    for (let i = 0; i < n; i++) {
      const back = progress - (i + 1) * 0.011;
      if (back <= 0) break;
      const at = this.routeAt(pts, back);
      if (!at || at.visible === false) continue;
      const wob = Math.sin(now * 6 + i * 2.1 + seed) * 4 * ui;
      const x = at.x + wob;
      const y = at.y + Math.cos(now * 5.2 + i) * 3 * ui;
      if (kind === "navy") {
        this.emit(textures().soft, x, y, (8 + i * 2.4) * ui, cssColorToInt(this.style.water), 0.22 * base, this.glowBlend());
      } else if (kind === "cavalry") {
        this.emit(textures().soft, x, y, (14 + i * 4) * ui, accent, 0.16 * base, this.glowBlend());
      } else {
        this.emit(textures().dot, x, y, (2.6 + i * 0.6) * ui, i % 2 ? accent : routeColor, 0.6 * base, "add");
      }
    }
    if (kind === "navy") {
      // 水师：船头两道短划尾迹
      this.stroke(
        [
          { x: head.x - 18 * ui, y: head.y + 6 * ui },
          { x: head.x - 4 * ui, y: head.y + 2 * ui },
        ],
        1.1 * ui,
        cssColorToInt(this.style.water),
        0.24 * base
      );
      this.stroke(
        [
          { x: head.x - 16 * ui, y: head.y - 8 * ui },
          { x: head.x - 5 * ui, y: head.y - 3 * ui },
        ],
        1.1 * ui,
        cssColorToInt(this.style.water),
        0.18 * base
      );
    }
  }

  private clipRoute(pts: Pt[], progress: number): Pt[][] {
    const out: Pt[][] = [];
    let cur: Pt[] = [];
    let acc = 0;
    let total = 0;
    const lens: number[] = [];
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      lens.push(d);
      total += d;
    }
    if (total <= 0.001) return out;
    const flush = () => {
      if (cur.length >= 2) out.push(cur);
      cur = [];
    };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const len = lens[i - 1];
      const r0 = acc / total;
      const r1 = (acc + len) / total;
      acc += len;
      if (a.visible === false || b.visible === false) {
        flush();
        continue;
      }
      if (r0 >= progress - 1e-7) break;
      if (!cur.length) cur.push(a);
      if (r1 <= progress + 1e-7) {
        cur.push(b);
      } else {
        const t = clamp((progress - r0) / Math.max(1e-9, r1 - r0), 0, 1);
        cur.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, visible: true });
        flush();
        break;
      }
    }
    flush();
    return out;
  }

  private routeAt(pts: Pt[], ratio: number): (Pt & { angle: number }) | null {
    if (pts.length < 2) return null;
    const total = pts.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);
    if (total <= 0.001) return { ...pts[0], angle: 0 };
    let target = clamp(ratio, 0, 1) * total;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (target <= d || i === pts.length - 1) {
        const t = d > 0 ? clamp(target / d, 0, 1) : 0;
        return {
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          visible: a.visible !== false && b.visible !== false,
          angle: Math.atan2(b.y - a.y, b.x - a.x),
        };
      }
      target -= d;
    }
    return { ...pts[pts.length - 1], angle: 0 };
  }

  private stroke(pts: Pt[], width: number, color: number, alpha: number): void {
    if (!this.glowG || pts.length < 2 || alpha <= 0.003) return;
    const g = this.glowG;
    g.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
    g.stroke({ width, color, alpha: clamp(alpha, 0, 1), cap: "round", join: "round" });
  }

  // ---------- 标点 ----------

  private drawPlaces(year: number, now: number, ui: number, visible: Set<string>): void {
    const plan = this.plan!;
    const host = this.host;
    const selected = host.selectedId();
    for (let i = 0; i < plan.places.length; i++) {
      const fp = plan.places[i];
      const view = this.auraViews[i];
      if (!view || !visible.has(fp.place.id)) {
        if (view) view.sprite.visible = false;
        continue;
      }
      const p = fp.place;
      const s = host.project({ gLng: p.gLng, gLat: p.gLat });
      if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || s.visible === false || !host.pointInGlobe(s.x, s.y)) {
        view.sprite.visible = false;
        continue;
      }
      // 会战窗口内让破阵独占画面：同一个点上再叠标点光环与断续环，
      // 颜色会糊成一团（尤其浅色纸面）。窗口过后光环照常回来。
      const clashNear = plan.events.some(
        (ev) =>
          ev.kind === "clash" &&
          Math.abs(ev.gLng - p.gLng) <= 0.75 &&
          Math.abs(ev.gLat - p.gLat) <= 0.75 &&
          year >= ev.at &&
          year - ev.at <= host.yearsForMs(2200, ev.at)
      );
      if (clashNear) {
        view.sprite.visible = false;
        continue;
      }
      const props = host.propsFor(p);
      const opacity = clamp(props.opacity, 0, 1);
      if (opacity < 0.02) {
        view.sprite.visible = false;
        continue;
      }
      const kindSize = fp.kind === "battle" ? 72 : fp.kind === "capital" ? 66 : fp.kind === "pass" ? 58 : 46;
      const base = kindSize * ui * clamp(props.scale || 1, 0.35, 1.8);
      const breath = 0.88 + 0.12 * Math.sin(now * 1.7 + i * 2.3);
      const isSel = selected === p.id;
      const accent = cssColorToInt(this.style.accent2);
      const dark = host.dark;
      const alpha =
        (fp.kind === "battle" ? 0.17 : fp.kind === "capital" ? 0.15 : fp.kind === "pass" ? 0.13 : 0.09) *
        opacity *
        this.intensity *
        breath *
        (isSel ? 1.9 : 1) *
        (dark ? 1.15 : 0.72);
      view.sprite.visible = true;
      view.sprite.position.set(s.x, s.y);
      view.sprite.width = base * (dark ? 2.3 : 1.8);
      view.sprite.height = base * (dark ? 2.3 : 1.8);
      view.sprite.tint = isSel ? accent : mixColor(fp.color, accent, 0.5);
      view.sprite.alpha = clamp(alpha, 0, 0.72);
      view.sprite.blendMode = this.glowBlend();

      // 断续的瞄准环：比整圈更轻，不会和会战圆环叠成靶心
      const ring = base * 0.46;
      for (let k = 0; k < 3; k++) {
        const a0 = now * 0.12 + (k / 3) * TAU + p.id.length * 0.07;
        // 必须先 moveTo 到弧起点：Graphics.arc 会从当前点连一条线过去，
        // 否则第一段弧会从 (0,0) 拉出一条贯穿全屏的斜线（踩过）。
        this.ringG!.moveTo(s.x + Math.cos(a0) * ring, s.y + Math.sin(a0) * ring);
        this.ringG!.arc(s.x, s.y, ring, a0, a0 + 1.15).stroke({
          color: accent,
          width: 1.2,
          alpha: (dark ? 0.3 : 0.22) * opacity * this.intensity,
        });
      }
    }
  }

  // ---------- 事件 ----------

  private drawEvents(year: number, now: number, ui: number, dark: boolean, visible: Set<string>): void {
    const plan = this.plan!;
    const host = this.host;
    for (const ev of plan.events) {
      if (ev.placeId && !visible.has(ev.placeId)) continue;
      if (ev.routePath) {
        const pr = plan.routes.find((x) => x.route.path === ev.routePath);
        if (pr && host.routeHidden(pr.route)) continue;
      }
      const dt = year - ev.at;
      if (dt < 0) continue;
      const seconds = ev.kind === "clash" ? 2.2 : ev.kind === "spawn" ? 1.05 : 0.8;
      const win = host.yearsForMs(seconds * 1000, ev.at);
      if (dt > win) continue;
      const s = host.project({ gLng: ev.gLng, gLat: ev.gLat });
      if (!Number.isFinite(s.x) || !Number.isFinite(s.y) || s.visible === false || !host.pointInGlobe(s.x, s.y)) continue;
      const k = clamp(dt / Math.max(1e-9, win), 0, 1);
      if (ev.kind === "clash") this.drawClash(ev, s, k, now, seconds, ui, dark);
      else this.drawSoftEvent(ev, s, k, seconds, ui);
    }
  }

  private drawClash(ev: FxEvent, s: Pt, k: number, now: number, seconds: number, ui: number, dark: boolean): void {
    const strength = clamp(ev.strength, 0.3, 1.6);
    // 赤壁这类「水战里的火攻」：水色氛围 + 橙红破阵，别让火字也变成青色。
    const fire = ev.glyph === "火";
    const accent = fire ? 0xe6a05e : cssColorToInt(this.style.accent2);
    const hot = fire ? 0xf0b25e : cssColorToInt(this.style.gold);
    const rayTint = fire ? 0xe08a48 : cssColorToInt(this.style.accent2);
    const fade = Math.pow(1 - k, 1.35);

    const soft = dark ? (170 + k * 110) : (120 + k * 80);
    this.emit(textures().soft, s.x, s.y, soft * strength * ui, accent, (dark ? 0.34 : 0.24) * fade * this.intensity, this.glowBlend());
    this.emit(textures().ray, s.x, s.y, soft * 1.25 * strength * ui, rayTint, (dark ? 0.32 : 0.22) * fade * this.intensity, this.glowBlend());
    this.emit(textures().dot, s.x, s.y, (18 + k * 16) * ui, 0xfff4dd, (dark ? 0.75 : 0.55) * fade * this.intensity, "add");

    for (let i = 0; i < 2; i++) {
      const q = clamp(k * 1.06 - i * 0.18, 0, 1);
      if (q <= 0 || q >= 1) continue;
      const rr = (20 + q * 112 * strength) * ui;
      this.ringG!.circle(s.x, s.y, rr).stroke({
        color: i === 0 ? hot : accent,
        width: 3.2 * (1 - q) + 0.6,
        alpha: 0.68 * (1 - q) * this.intensity,
      });
    }

    // 闪光只在前 0.14 秒
    if (this.flash) {
      const fw = 0.14 / seconds;
      if (k < fw) {
        const f = (1 - k / fw) * 0.32 * clamp(strength, 0.5, 1.5);
        this.flash.alpha = Math.max(this.flash.alpha, f);
      }
    }

    const specs = this.eventSpecs.get(ev.key) ?? [];
    const age = k * seconds;
    for (const sp of specs) {
      const a = age - sp.birth;
      if (a < 0 || a > sp.life) continue;
      const u = a / sp.life;
      const x = s.x + Math.cos(sp.angle) * sp.speed * a;
      const y = s.y + Math.sin(sp.angle) * sp.speed * a + 0.5 * sp.gravity * a * a;
      const tex = sp.smoke ? textures().soft : textures().dot;
      const alpha = (sp.smoke ? 0.28 : 0.95) * (1 - u) * this.intensity;
      const size = sp.size * ui * (sp.smoke ? 2.6 : 1 + u * 0.35);
      this.emit(tex, x, y, size, sp.tint, alpha, sp.smoke ? "normal" : this.glowBlend());
    }

    const gv = this.glyphs.find((g) => g.ev === ev);
    if (gv) {
      gv.text.visible = true;
      gv.text.position.set(s.x, s.y - 138 * ui);
      gv.text.scale.set(ui * (0.82 + easeOut(k) * 0.26));
      gv.text.alpha = fade * 0.62 * this.intensity;
      const baseFill = fire ? "#c05a2c" : this.style.accent;
      gv.text.style.fill = cssColorToInt(dark ? lightenHex(baseFill, 0.38) : baseFill);
    }
  }

  private drawSoftEvent(ev: FxEvent, s: Pt, k: number, seconds: number, ui: number): void {
    const fade = 1 - k;
    const strong = clamp(ev.strength, 0.3, 1.4);
    if (ev.kind === "launch") {
      this.emit(textures().soft, s.x, s.y, (36 + k * 54) * ui, cssColorToInt(this.style.accent2), 0.4 * fade * this.intensity, this.glowBlend());
      this.ringG!.circle(s.x, s.y, (8 + k * 44) * ui).stroke({
        color: cssColorToInt(this.style.accent2),
        width: 1.6 * fade + 0.3,
        alpha: 0.55 * fade * this.intensity,
      });
    } else {
      this.emit(textures().soft, s.x, s.y, (46 + k * 56 * strong) * ui, cssColorToInt(this.style.accent2), 0.36 * fade * this.intensity, this.glowBlend());
      this.ringG!.circle(s.x, s.y, (12 + k * 66 * strong) * ui).stroke({
        color: cssColorToInt(this.style.accent2),
        width: 2.4 * fade + 0.5,
        alpha: 0.62 * fade * this.intensity,
      });
    }
    const specs = this.eventSpecs.get(ev.key) ?? [];
    const age = k * seconds;
    for (const sp of specs) {
      const a = age - sp.birth;
      if (a < 0 || a > sp.life) continue;
      const u = a / sp.life;
      const x = s.x + Math.cos(sp.angle) * sp.speed * a;
      const y = s.y + Math.sin(sp.angle) * sp.speed * a + 0.5 * sp.gravity * a * a;
      this.emit(textures().dot, x, y, sp.size * ui * 0.9, sp.tint, 0.8 * (1 - u) * this.intensity, this.glowBlend());
    }
  }

  // ---------- 屏幕氛围 ----------

  private drawMotes(now: number): void {
    const style = this.style;
    const w = this.lastW;
    const h = this.lastH;
    const dark = this.host.dark;
    for (let i = 0; i < this.motes.length; i++) {
      const sp = this.motes[i];
      const seed = this.moteSeeds[i] ?? { x: 0.5, y: 0.5, ph: 0 };
      const bx = seed.x;
      const by = seed.y;
      const ph = seed.ph;
      sp.visible = true;
      if (style.key === "river") {
        const y = fract(by + now * (0.045 + (i % 7) * 0.005));
        sp.texture = textures().dot;
        sp.position.set((bx * w + Math.sin(now * 0.25 + ph) * 18 + w) % w, y * h);
        sp.width = 1.1;
        sp.height = 13 + (i % 5) * 4;
        sp.tint = cssColorToInt(style.water);
        sp.alpha = (dark ? 0.16 : 0.16) * this.intensity;
        sp.blendMode = this.glowBlend();
      } else if (style.key === "goldStone") {
        sp.texture = textures().dot;
        const x = (bx * w + Math.sin(now * 0.22 + ph) * 26 + w) % w;
        const y = fract(by - now * 0.01 + 1) * h;
        sp.position.set(x, y);
        sp.width = 1.6 + (i % 4) * 0.6;
        sp.height = sp.width;
        sp.tint = cssColorToInt(style.gold);
        sp.alpha = (dark ? 0.2 : 0.2) * this.intensity;
        sp.blendMode = this.glowBlend();
      } else if (style.key === "cavalry") {
        sp.texture = textures().soft;
        const x = fract(bx + now * 0.012 + i * 0.001) * w;
        const y = (by * h + Math.sin(now * 0.4 + ph) * 20 + h) % h;
        sp.position.set(x, y);
        const size = 12 + (i % 6) * 5;
        sp.width = size * 1.8;
        sp.height = size * 0.9;
        sp.tint = cssColorToInt(style.accent2);
        sp.alpha = (dark ? 0.07 : 0.05) * this.intensity;
        sp.blendMode = "normal";
      } else {
        sp.texture = textures().dot;
        const x = (bx * w + Math.sin(now * 0.35 + ph) * 28 + w) % w;
        const y = fract(by - now * (0.018 + (i % 5) * 0.002) + 1) * h;
        sp.position.set(x, y);
        sp.width = 1.8 + (i % 5) * 0.6;
        sp.height = sp.width;
        sp.tint = i % 3 === 0 ? cssColorToInt(style.gold) : cssColorToInt(style.accent2);
        sp.alpha = (dark ? 0.2 : 0.22) * this.intensity;
        sp.blendMode = this.glowBlend();
      }
    }
  }

  // ---------- 粒子池 ----------

  private emit(
    texture: Texture,
    x: number,
    y: number,
    size: number,
    tint: number,
    alpha: number,
    blend: "add" | "normal",
    rotation = 0
  ): void {
    if (this.used >= this.particles.length || alpha <= 0.002 || size <= 0.2) return;
    const sp = this.particles[this.used++];
    sp.texture = texture;
    sp.visible = true;
    sp.position.set(x, y);
    sp.width = Math.max(0.5, size);
    sp.height = Math.max(0.5, size);
    sp.tint = tint;
    sp.alpha = clamp(alpha, 0, 1);
    sp.blendMode = blend;
    sp.rotation = rotation;
  }

  private hideUnusedParticles(): void {
    for (let i = this.used; i < this.particles.length; i++) {
      if (this.particles[i].visible) this.particles[i].visible = false;
    }
  }

  report(): Record<string, unknown> {
    const p = this.plan;
    return {
      ready: this.ready,
      failed: this.failed,
      enabled: this.enabled,
      style: p?.style ?? null,
      plan: p?.id ?? null,
      places: p?.places.length ?? 0,
      routes: p?.routes.length ?? 0,
      events: p?.events.length ?? 0,
      particles: this.used,
      size: [this.lastW, this.lastH],
      visible: !!this.root?.visible,
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.app) {
      this.app.ticker.remove(this.tick);
      this.app.destroy({ removeView: false }, { children: true });
      this.app = undefined;
    }
    this.canvas.remove();
    this.ready = false;
  }
}
