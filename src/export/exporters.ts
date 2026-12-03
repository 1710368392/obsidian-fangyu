import { Notice } from "obsidian";
import type { App } from "obsidian";
import type { Place } from "../index/placeIndex";
import type { Player } from "../anim/player";
import type { TimeMap } from "../core/anim/timeMap";
import type { Outline } from "../map/outline";
import type { WorldAdmin1, WorldOutline } from "../map/worldOutline";
import { dropWorldOutline, loadWorldOutline } from "../map/worldOutline";
import type { TileLayer } from "../map/tileLayer";
import type { MarkerInfo } from "../map/render/marks";
import type { LayerPanel } from "../ui/layerPanel";
import { clamp } from "../geo/mercator";
import { applyPaletteTheme } from "../map/palette";
import { effectiveRangeAt } from "../show/effectiveRange";
import { globeRadius } from "../map/globe";
import { boundaryLevelsAt } from "../map/lod";
import type { GlobeQuaternion } from "../map/globeOrientation";
import { formatSpan } from "../core/geo/year";
import { countryZh } from "../map/countryNames";
import { canvasPngBytes, dataUrlPngBytes } from "./png";
import { buildNarrativeMarkdown, type NarrativeChapter, type NarrativePlace } from "./narrative";
import {
  PLATE_SERIF,
  captionForYear,
  ellipsize,
  figureLabel,
  niceScaleKm,
  plateFileName,
  plateLayout,
  platePalette,
  safeFileName,
  sheetLayout,
  stampNow,
  type PlateTheme,
} from "./plate";
import {
  PLATE_INSET,
  drawBlueprintFrame,
  drawBlueprintLegend,
  drawBlueprintMasthead,
  drawBlueprintTitleBlock,
  drawBlueprintZones,
  drawCompassRose,
  drawLegend,
  drawPlateNorth,
  drawPlateScaleBar,
  drawRulerScaleBar,
  layoutLegend,
  plateGfxFont,
  scaleBarMaxPx,
} from "./plateGfx";
import type FangyuPlugin from "../main";

export interface ExportBubble {
  x: number;
  y: number;
  r: number;
  key: string;
  places: Place[];
}

export interface TileInfo {
  z: number;
  drawn: number;
  missing: number;
}

export interface LabelInfo {
  provinces: number;
  cities: number;
  counties: number;
  foreign: number;
}

/** 导出 / 状态序列化的 host：尺寸、画布、底图、播放器都可能在导出期间被临时改写，
 *  所以全部用 getter/setter 实时读写，**不能缓存快照**。 */
export interface ExportHost {
  plugin: FangyuPlugin;
  app: App;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  dpr: number;
  center: { lng: number; lat: number };
  zoom: number;
  getGlobeOrientation(): GlobeQuaternion;
  setGlobeOrientation(orientation: GlobeQuaternion): void;
  setGlobeCenter(center: { lng: number; lat: number }): void;
  year: number | null;
  selected: Place | null;
  cameraFollow: boolean;
  renderingPlate: boolean;
  stillExport: boolean;
  flowPhase: number;
  lastFit: any;
  player: Player | null;
  anim: number;
  tiles: TileLayer;
  lastTileInfo: TileInfo;
  lastMarkerInfo: MarkerInfo;
  lastLabelInfo: LabelInfo;
  lastDrawMs: number;
  lastLodInfo: Array<{ n: string; pts: number }>;
  bubbles: ExportBubble[];
  /** 预览面板没打开时未挂载（undefined） */
  previewEl: HTMLElement | undefined;
  setHudMessage(msg: string | null): void;
  interactions: number;
  hiddenRoutes: Set<string>;
  layerColors: Map<string, string>;
  /** 重算图层配色：图面主题切换后必须调，否则颜色停在上一套 */
  refreshLayerColors(): void;
  currentWorld: string;
  basemap: "outline" | "online";
  globeActive: boolean;
  outline: Outline | null;
  world: WorldOutline | null;
  worldAdmin1: WorldAdmin1 | null;
  worldImage: ImageBitmap | null;
  timeMap: TimeMap | null;
  timeRange: HTMLInputElement | null;
  didFit: boolean;
  panel: LayerPanel;
  resize(): void;
  draw(): void;
  awaitTerrainReady(timeoutMs?: number): Promise<boolean>;
  invalidate(): void;
  syncTimeBar(): void;
  ensureOutline(): Promise<void>;
  ensureWorld(): Promise<void>;
  ensureWorldAdmin1(): Promise<void>;
  loadWorldImage(): Promise<void>;
  fitToFocus(): void;
  fitToPlaces(places: Place[], animate?: boolean): void;
  applyCamera(y: number): void;
  setYear(y: number | null): void;
  /** 批量图版：把历史年份临时对齐到这一张的年份（不写设置） */
  syncHistoryToYear(y: number | null): void;
  historyYearsSnapshot(): Record<string, number>;
  restoreHistoryYears(snapshot: Record<string, number>): void;
  visiblePlaces(): Place[];
  /** 不做演出接管过滤的可见点：叙事导出要列「这一年在场的地点」，不能只看谱面素材 */
  narrativePlaces(): Place[];
  aliveAt(p: Place, y: number): boolean;
  /** 标点在本场的有效区间（片段覆盖优先；导出与图注同口径） */
  placeRange(p: Place): { start: number | null; end: number | null };
  yearText(y: number): string;
  hiddenLayerNames(): string[];
  stopFlow(): void;
  stopLegacyPlay(): void;
  refresh(): void;
  refreshLayerIndex(): void;
  resolveLayers(): void;
  setWorld(id: string): void;
}

/** 本场章节年份：演出文字素材的起年去重升序。只读内存，不碰笔记。 */
export function chapterYearsFrom(texts: Array<{ from: number }>): number[] {
  const out: number[] = [];
  for (const t of texts) {
    if (!Number.isFinite(t.from)) continue;
    if (!out.includes(t.from)) out.push(t.from);
  }
  return out.sort((a, b) => a - b);
}

export class Exporters {
  constructor(private host: ExportHost) {}

  /** 叙事笔记 2.0：有演出文字就按章节导出，没有就退回当前年代单章。 */
  async exportNarrative(): Promise<string | null> {
    const idx = this.host.plugin.index;
    const storyPath = idx.storyPath;
    const ranges = this.host.plugin.showClipRangesOf(storyPath);
    const texts = (idx.storyTexts ?? [])
      .map((t) => {
        const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, ranges);
        return { ...t, from: eff.start ?? t.from, to: eff.end ?? t.to };
      })
      .filter((t) => Number.isFinite(t.from))
      .sort((a, b) => a.from - b.from || a.to - b.to);

    const fallbackYear = this.host.year ?? (texts.length ? texts[texts.length - 1].from : null);
    if (fallbackYear == null) {
      new Notice("方舆：先把时间轴拖到某一年，或点亮一场有文字的演出，再导出");
      return null;
    }

    const placesAt = (year: number): NarrativePlace[] =>
      this.host
        .narrativePlaces()
        .filter((p) => this.host.aliveAt(p, year))
        .map((p) => {
          const eff = this.host.placeRange(p);
          return {
            name: p.label || p.title,
            path: p.path,
            hierarchy: p.hierarchy,
            span: formatSpan(eff.start, eff.end) || "—",
            weight: p.weight,
          };
        });

    const chapters: NarrativeChapter[] = texts.map((t) => ({
      year: t.from,
      text: t.text,
      view: t.view ?? null,
      places: placesAt(t.from),
    }));
    const y = this.host.year ?? (chapters.length ? chapters[chapters.length - 1].year : fallbackYear);
    const storyName = storyPath ? storyPath.split("/").pop()?.replace(/\.md$/i, "") ?? "" : "";
    const md = buildNarrativeMarkdown({
      year: y,
      storyName,
      chapters,
      currentPlaces: placesAt(y),
    });

    const dir = (this.host.plugin.settings.screenshotFolder || "工作区").replace(/\/$/, "");
    if (dir && !(await this.host.app.vault.adapter.exists(dir))) await this.host.app.vault.adapter.mkdir(dir);
    const name = storyName ? `方舆-${safeFileName(storyName)}-叙事.md` : `方舆-${y}年叙事.md`;
    const path = `${dir ? dir + "/" : ""}${name}`;
    await this.host.app.vault.adapter.write(path, md);
    await this.host.app.workspace.openLinkText(path, "", false);
    return path;
  }

  /** 屏幕固定使用图纸配色，导出结束后还原到它。 */
  private screenPalette(): "blueprint" {
    return "blueprint";
  }

  /** 图版页脚的出处行：底图来源 */
  private creditLine(): string {
    return this.host.currentWorld
      ? "底图：自有图片"
      : this.host.basemap === "outline"
      ? "边界数据：DataV.GeoAtlas"
      : "底图：© 高德地图";
  }

  /**
   * 把地图按目标尺寸离屏重绘一遍，返回画布与这一帧的相机参数。
   *
   * 只负责「取景 + draw + 还原」，不画标题/图例/图注 —— 单张图版与多图拼版都调它，
   * 两者才会用同一套取景与底图规则（10m 底图、聚焦、全国取景）。
   *
   * fit：
   *   keep     不动相机（拼版里除第一格外都用它，整页同尺度）
   *   focus    跟随聚焦对象
   *   national 按中国国界
   *   points   按全部可见地点
   *
   * **不还原 center/zoom**：拼版要靠第一格的取景喂给后面几格，由调用方负责还原。
   */
  private async renderMapFrame(opts: {
    mapW: number;
    mapH: number;
    S: number;
    year: number | null;
    fit: "keep" | "focus" | "national" | "points";
    /** 显式指定相机（拼版第 2 格起用它，保证整页同尺度） */
    cam?: { center: { lng: number; lat: number }; zoom: number } | null;
    /** 保留 10m 缓存不扔（拼版循环用）：每格重新 parse 5.7MB JSON 是主要耗时 */
    keepHiResCache?: boolean;
    /** 图面配色：blueprint = 技术图纸（海淡蓝 / 陆近白 / 界线全蓝） */
    palette?: "classic" | "blueprint";
  }): Promise<{
    canvas: HTMLCanvasElement;
    zoom: number;
    centerLat: number;
    globe: boolean;
    cam: { center: { lng: number; lat: number }; zoom: number };
  }> {
    const focus = this.host.plugin.effectiveFocus;
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(opts.mapW * opts.S));
    off.height = Math.max(1, Math.round(opts.mapH * opts.S));
    const octx = off.getContext("2d");
    if (!octx) throw new Error("无法创建离屏画布");

    const saveCtx = this.host.ctx;
    const saveW = this.host.w;
    const saveH = this.host.h;
    const saveDpr = this.host.dpr;
    const saveYear = this.host.year;
    const saveZoom = this.host.zoom;
    const saveOrientation = this.host.getGlobeOrientation();

    // 图面配色（2026-10-26）：蓝图模式下海/陆/界线/注记全换成一个蓝的深浅，
    // 图层色也换成八档蓝阶 —— 依赖图面主题的还有 layerColors 缓存，必须重算
    const paletteMode = opts.palette ?? "classic";
    applyPaletteTheme(paletteMode);
    this.host.refreshLayerColors();

    this.host.ctx = octx;
    this.host.w = opts.mapW;
    this.host.h = opts.mapH;
    this.host.dpr = opts.S;
    if (opts.year !== saveYear) this.host.year = opts.year;

    // 图版换 10m 底图（全量 land，不是屏幕档）。**还原不能靠 saveWorld**：
    // 导出过程中 ensureWorld() 可能已经把 10m 写进 this.world（踩过：导出一次后
    // 屏幕底图永久变成 10m，此后每帧 trace 5311 个环）。导出前先存屏幕正在用的实例。
    const hiRes = await loadWorldOutline(this.host.app, 10);
    const screenWorld = this.host.world;
    if (hiRes) this.host.world = hiRes;

    try {
      if (opts.cam) {
        this.host.setGlobeCenter(opts.cam.center);
        this.host.zoom = opts.cam.zoom;
      } else if (opts.fit === "focus") {
        // 数据就绪再取景：fitToFocus 数据没到位会静默 return，取景就留在原处
        if (focus.country && focus.country !== "中国") {
          if (!this.host.world) await this.host.ensureWorld();
          if (focus.admin1 && focus.admin1 !== "全部" && !this.host.worldAdmin1) {
            await this.host.ensureWorldAdmin1();
          }
        } else if (!this.host.outline) {
          await this.host.ensureOutline();
        }
        this.host.fitToFocus();
      } else if (opts.fit === "national" && this.host.outline) {
        const b = this.host.outline.boundsMain ?? this.host.outline.bounds;
        this.host.fitToPlaces(
          [
            { gLat: b.minLat, gLng: b.minLng } as any,
            { gLat: b.maxLat, gLng: b.maxLng } as any,
          ],
          false
        );
      } else if (opts.fit === "points") {
        const vis = this.host.visiblePlaces();
        if (vis.length) this.host.fitToPlaces(vis, false);
      }

      // 屏幕那条比例尺会被一并画进离屏画布——落到图版上只有几个像素高，是条读不出的
      // 「假刻度」。图版会在版心重画一条，这里先关掉。
      const savedScaleBar = this.host.plugin.settings.outlineScaleBar;
      this.host.plugin.settings.outlineScaleBar = false;
      this.host.renderingPlate = true;
      this.host.stillExport = true;
      // 批量图版每一张有自己的年份：历史层跟着这张走，画完还原，别把屏幕上的年份带走
      const savedHistoryYears = opts.year !== undefined ? this.host.historyYearsSnapshot() : null;
      if (opts.year !== undefined) this.host.syncHistoryToYear(opts.year);
      try {
        if (!await this.host.awaitTerrainReady()) throw new Error("地形加载超时，已取消图版导出");
        this.host.draw();
      } finally {
        if (savedHistoryYears) this.host.restoreHistoryYears(savedHistoryYears);
        this.host.stillExport = false;
        this.host.renderingPlate = false;
        this.host.plugin.settings.outlineScaleBar = savedScaleBar;
      }

      const zoom = this.host.zoom;
      const centerLat = this.host.center.lat;
      const globe = this.host.globeActive;
      const cam = { center: { ...this.host.center }, zoom: this.host.zoom };

      this.host.ctx = saveCtx;
      this.host.w = saveW;
      this.host.h = saveH;
      this.host.dpr = saveDpr;
      this.host.year = saveYear;
      // 相机也一并还原：不还原的话，下一帧会用「格子的 zoom + 屏幕的尺寸」重绘，
      // 中间被 clamp 一次，拼版第 2 格起就换了尺度（踩过）
      this.host.setGlobeOrientation(saveOrientation);
      this.host.zoom = saveZoom;
      applyPaletteTheme(this.screenPalette());
      this.host.refreshLayerColors();
      // 还原屏幕底图：导出前屏幕用的什么就回什么。10m 缓存只在屏幕不在用时才扔
      if (screenWorld?.precision === 10) {
        this.host.world = screenWorld;
      } else {
        const restored = await loadWorldOutline(this.host.app, 110);
        this.host.world = restored ?? screenWorld;
        // 拼版循环里不扔：下一格直接命中缓存，省掉一次 5.7MB JSON 的 parse
        if (!opts.keepHiResCache) dropWorldOutline(10);
      }
      return { canvas: off, zoom, centerLat, globe, cam };
    } catch (e) {
      // 出错也要把宿主状态还原，否则屏幕会卡在导出态的尺寸上
      this.host.ctx = saveCtx;
      this.host.w = saveW;
      this.host.h = saveH;
      this.host.dpr = saveDpr;
      this.host.year = saveYear;
      this.host.setGlobeOrientation(saveOrientation);
      this.host.zoom = saveZoom;
      applyPaletteTheme(this.screenPalette());
      this.host.refreshLayerColors();
      this.host.world = screenWorld;
      throw e;
    }
  }

  /**
   * 导出「图版」：留白 + 标题 + 图例 + 出处。
   * 做法是先把地图按图版内框尺寸离屏重绘一遍（2×），而不是把屏幕截图放大。
   */
  /** 按需生成一张取景小图（镜头起/止预览用）；不参与逐帧绘制。 */
  async renderThumb(center: { lng: number; lat: number }, zoom: number, w = 168, h = 96): Promise<string | null> {
    try {
      const frame = await this.renderMapFrame({
        mapW: w,
        mapH: h,
        S: 1,
        year: this.host.year,
        fit: "keep",
        cam: { center: { lng: center.lng, lat: center.lat }, zoom },
        palette: "classic",
      });
      return frame.canvas.toDataURL("image/jpeg", 0.72);
    } catch (e) {
      console.warn("[fangyu] renderThumb 失败", e);
      return null;
    }
  }

  async exportPlate(opts: { year?: number; title?: string; dir?: string; figSub?: number } = {}): Promise<string> {
    const st = this.host.plugin.settings;
    // 简图模式：等轮廓就绪，否则图版里只有"加载中"
    // （要在排版之前等：全国图版要不要转横版，取决于当前是不是在看全国）
    if (!this.host.currentWorld && this.host.basemap === "outline" && !this.host.outline) {
      await this.host.ensureOutline();
    }
    // 全国图版自动横版：中国是横向的，A4 竖版上下会空掉一半。
    // 场景图版仍按用户设置（设定集多为竖版）。
    // 聚焦态不算全国图版——它按用户设置定向（聚焦对象形状各异，见下面取景分支）。
    const focus = this.host.plugin.effectiveFocus;
    const hasFocus = !!(focus.country || focus.admin1);
    const national =
      !this.host.plugin.index.scope && !this.host.currentWorld && this.host.basemap === "outline" && !hasFocus;
    // 图注来自场景笔记的 `图注:`。支持「共用一句」和「按年份分开」两种写法，
    // 取哪一句看这一张图印的是哪一年。有图注就把版心让出一行，图例会跟着下移。
    const caption = captionForYear(
      this.host.plugin.index.plateCaption,
      this.host.plugin.index.plateCaptions,
      opts.year ?? this.host.year
    );
    const figNo = figureLabel(this.host.plugin.index.plateNo, opts.figSub ?? null);
    const theme = (st.plateTheme ?? "blueprint") as PlateTheme;
    const layout = plateLayout({
      portrait: national ? false : !st.plateLandscape,
      legend: st.plateLegend,
      // 蓝图版把图注当成标题下的 lede，页脚不再单独留一行
      caption: theme === "blueprint" ? false : !!caption,
      theme,
    });
    const { W, H, M, mapX, mapY, mapW, mapH, capY, legendY } = layout;
    // 批量导出按给定年份出图；画完必须还原，不能把屏幕上的时间轴带走。
    const year = opts.year ?? this.host.year;
    const savedYear = this.host.year;
    if (opts.year !== undefined) this.host.year = year;

    // 图版倍率（R4.1）：原来固定 2 倍只当超采样，最后缩回 1× → 2263×1600 ≈ 194dpi，
    // 对 A4 横版不够。现在倍率直接决定成品尺寸（2 → 4526×3200 ≈ 388dpi）
    const S = clamp(st.plateScale ?? 2, 1, 3);
    // 取景与离屏重绘统一走 renderMapFrame（拼版也用它，两处必须同源）
    const saveCenter = { ...this.host.center };
    const saveZoom = this.host.zoom;
    const fit: "focus" | "national" | "points" = hasFocus ? "focus" : national ? "national" : "points";
    const frame = await this.renderMapFrame({ mapW, mapH, S, year, fit, palette: theme });
    const off = frame.canvas;
    this.host.center = saveCenter;
    this.host.zoom = saveZoom;
    this.host.invalidate();

    const plate = document.createElement("canvas");
    plate.width = Math.round(W * S);
    plate.height = Math.round(H * S);
    const p = plate.getContext("2d");
    if (!p) throw new Error("无法创建图版画布");
    // 之后所有绘制用 CSS px 坐标，由这一层缩放落到设备像素
    p.scale(S, S);

    // 主题调色板：绘制端只认 P.xxx，不写死颜色（2026-10-26 UI 焕新）
    const P = platePalette(theme);

    // 纸底
    p.fillStyle = P.paper;
    p.fillRect(0, 0, W, H);

    // 图框 / 分区标（先画，地图压上去也盖不到边角）
    if (theme === "blueprint") {
      drawBlueprintFrame(p, layout, P);
      drawBlueprintZones(p, layout, P);
    }

    // 地图本体
    p.drawImage(off, mapX, mapY, mapW, mapH);
    p.strokeStyle = theme === "blueprint" ? P.line : "#cfc7b8";
    p.lineWidth = theme === "blueprint" ? 0.75 : 1.5;
    p.strokeRect(mapX + 0.4, mapY + 0.4, mapW - 0.8, mapH - 0.8);

    // 标题链：用户指定 > 图片世界 > 聚焦对象（国/省）> 中国
    const focusName = focus.country
      ? (focus.country === "中国" ? "中国" : countryZh(focus.country)) +
        (focus.admin1 && focus.admin1 !== "全部" ? `·${focus.admin1}` : "")
      : "";
    const title = opts.title || this.host.currentWorld || focusName || "中国";

    // 「存 N 处」按画面上真有的算（隐藏层的点不画，别报进来）
    const vis = this.host.visiblePlaces();
    const n = vis.filter((pl) => year == null || this.host.aliveAt(pl, year)).length;
    const yearText = year == null ? "全部年代" : this.host.yearText(year);
    const now = new Date();
    const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const credit = this.creditLine();

    // 尺度：平面 111.32·cos(纬度)；球面球心 6371/R
    const kmPerPx = frame.globe
      ? 6371 / globeRadius(frame.zoom)
      : (111.32 * Math.cos((frame.centerLat * Math.PI) / 180)) / ((256 * Math.pow(2, frame.zoom)) / 360);
    // 比例分母：1 CSS px 对应纸上 paperMm/W 毫米，同一 px 又是 kmPerPx 公里 → 分母 = km×1e6 / mmPerPx
    const paperMm = layout.portrait ? 210 : 297;
    const scaleDenom =
      isFinite(kmPerPx) && kmPerPx > 0
        ? Math.round((kmPerPx * 1e6) / (paperMm / W) / 1000) * 1000
        : null;

    if (theme === "blueprint") {
      // ── 页眉：eyebrow / 主标题 / lede（=图注）/ 右上元信息 / 分隔线
      drawBlueprintMasthead(p, layout, P, {
        title,
        eyebrow: `SHEET ${String(this.host.plugin.index.plateNo ?? 1).padStart(2, "0")} · ${yearText}`,
        lede: caption,
        figNo,
        yearText,
        count: n,
        date: iso,
        scaleDenom,
      });

      // ── 图内：刻度比例尺（右下）/ 罗盘（右上）/ 读数（左下）
      const nice = niceScaleKm(kmPerPx, scaleBarMaxPx(mapW));
      if (nice) {
        drawRulerScaleBar(p, {
          right: mapX + mapW - 34,
          bottom: mapY + mapH - 42,
          km: nice.km,
          px: nice.px,
          font: `10px ${P.mono}`,
          color: P.accent,
        });
      }
      drawCompassRose(p, {
        cx: mapX + mapW - 54,
        cy: mapY + 54,
        r: 26,
        color: P.accent,
        faint: P.faint,
        mono: P.mono,
      });
      p.textAlign = "left";
      p.textBaseline = "alphabetic";
      p.fillStyle = P.dim;
      p.font = `9px ${P.mono}`;
      p.fillText(
        `LAT ${frame.cam.center.lat.toFixed(5)}  LNG ${frame.cam.center.lng.toFixed(5)}  Z ${frame.zoom.toFixed(2)}  ${frame.globe ? "ORTHO" : "MERC"}`,
        mapX + 16,
        mapY + mapH - 18
      );

      // ── 图例（符号方块 + 名称 + 计数）+ 图签
      if (st.plateLegend) {
        const counts = new Map<string, number>();
        for (const pl of vis) counts.set(pl.layer, (counts.get(pl.layer) ?? 0) + 1);
        drawBlueprintLegend(
          p,
          layout,
          P,
          [...this.host.layerColors].map(([name, color]) => ({ name, color, count: counts.get(name) ?? 0 }))
        );
      }
      drawBlueprintTitleBlock(p, layout, P, {
        title,
        eyebrow: "",
        lede: "",
        figNo,
        yearText,
        count: n,
        date: iso,
        scaleDenom,
      });

      // ── 出处（图签左侧，极淡）
      p.textAlign = "left";
      p.fillStyle = P.dim;
      p.font = `8px ${P.mono}`;
      p.fillText(credit, M, layout.H - layout.M - 6);
    } else {
      const serif = PLATE_SERIF;
      p.textAlign = "left";
      p.textBaseline = "alphabetic";
      p.fillStyle = "#2f2b25";
      p.font = `500 54px ${serif}`;
      p.fillText(title, M, M + 62);

      p.fillStyle = "#8a8172";
      p.font = `24px ${serif}`;
      p.fillText(`${yearText} · 存 ${n} 处`, M, M + 102);

      p.textAlign = "right";
      p.fillStyle = "#a89f8c";
      p.font = `20px ${serif}`;
      p.fillText("方舆 制", W - M, M + 62);

      // 比例尺 + 指北针
      const nice = niceScaleKm(kmPerPx, scaleBarMaxPx(mapW));
      if (nice) {
        drawPlateScaleBar(p, {
          right: mapX + mapW - PLATE_INSET,
          bottom: mapY + mapH - PLATE_INSET,
          km: nice.km,
          px: nice.px,
          font: plateGfxFont(serif),
        });
      }
      drawPlateNorth(p, {
        cx: mapX + mapW - PLATE_INSET - 16,
        cy: mapY + PLATE_INSET + 22,
        font: plateGfxFont(serif, 17),
      });

      // 图注 + 图号（地图正下方，图例之上）
      if (caption || figNo) {
        p.textAlign = "left";
        p.textBaseline = "alphabetic";
        let cx = M;
        if (figNo) {
          p.font = `600 24px ${serif}`;
          p.fillStyle = "#2f2b25";
          p.fillText(figNo, cx, capY);
          cx += p.measureText(figNo).width + 20;
        }
        if (caption) {
          p.font = `24px ${serif}`;
          p.fillStyle = "#5f5a50";
          p.fillText(ellipsize(caption, W - M - cx, (s2) => p.measureText(s2).width), cx, capY);
        }
      }

      if (st.plateLegend) {
        const font = `20px ${serif}`;
        p.font = font;
        const lay = layoutLegend(
          [...this.host.layerColors].map(([name, color]) => ({ name, color })),
          (s2) => p.measureText(s2).width,
          { x: M, y: legendY, width: W - M * 2, lineHeight: 34, maxLines: 2 }
        );
        drawLegend(p, lay, font, W - M);
      }

      p.textAlign = "left";
      p.fillStyle = "#a89f8c";
      p.font = `17px ${serif}`;
      p.fillText(`${credit} · ${iso}`, M, H - M + 10);
    }

    const buf = dataUrlPngBytes(plate.toDataURL("image/png"));

    const dir = (opts.dir ?? st.screenshotFolder ?? "工作区").replace(/\/$/, "");
    if (dir && !(await this.host.app.vault.adapter.exists(dir))) await this.host.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}${plateFileName(title, year)}`;
    await this.host.app.vault.adapter.writeBinary(path, buf.buffer as ArrayBuffer);
    if (opts.year !== undefined) {
      this.host.year = savedYear;
      this.host.syncTimeBar();
      this.host.invalidate();
    }
    return path;
  }

  /**
   * 批量导出图版：按场景笔记 `图版:` 的年份循环（同一取景只换年代）。
   * 版式由 plateLayout 固定，所以一组图拼进设定集时尺度和图例是对齐的。
   * （原「按图层复合导出」已随复合功能移除——视角统一由场景笔记的 `幕:` 定义。）
   */
  async exportPlateBatch(
    opts: { years?: number[]; title?: string; source?: "manual" | "chapters" } = {}
  ): Promise<string> {
    let years = opts.years;
    if (!years && opts.source === "chapters") {
      const scenePath = this.host.plugin.settings.activeScene;
      const ranges = this.host.plugin.showClipRangesOf(scenePath);
      const fromChapters = chapterYearsFrom(
        (this.host.plugin.index.storyTexts ?? []).map((t) => {
          const eff = effectiveRangeAt(`t:${t.id}`, { start: t.from, end: t.to }, ranges);
          return { from: eff.start ?? t.from };
        })
      );
      if (fromChapters.length) years = fromChapters;
      else new Notice("方舆：本场没有章节文字，已回退到手填的 `图版:` 年份");
    }
    years = years ?? this.host.plugin.index.plateYears ?? undefined;
    if (!years || !years.length) {
      new Notice("方舆：没有可导出的年份 —— 在故事笔记里写 `图版: [184, 208, 234, 280]` 或 `图版: 每20年`");
      throw new Error("方舆：图版年份为空");
    }
    const src = this.host.plugin.index.sceneSource || this.host.plugin.index.plateSource;
    const title = opts.title || (src ? src.split("/").slice(-2, -1)[0] || "图版" : "图版");
    const base = (this.host.plugin.settings.screenshotFolder || "工作区").replace(/\/$/, "");
    const dir = `${base ? base + "/" : ""}方舆图版-${safeFileName(title)}-${stampNow()}`;

    const saved = this.host.year;
    let done = 0;
    try {
      for (const y of years) {
        done++;
        // 批量导出自动补子号：`图版编号: 3` → 图 3-1、图 3-2…
        await this.exportPlate({ year: y, title, dir, figSub: done });
        this.host.setHudMessage(`图版 ${done}/${years.length} · ${this.host.yearText(y)}`);
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    } finally {
      this.host.year = saved;
      this.host.setHudMessage(null);
      this.host.syncTimeBar();
      this.host.invalidate();
    }
    new Notice(`方舆：已导出 ${done} 张图版 → ${dir}`);
    return dir;
  }

  /**
   * 导出「拼版」：一页 A4 上放 2–4 张同尺度图版（同一场景不同年份）。
   *
   * 为什么要单独做：设定集是「一本」，不是「一堆 PNG」。批量导出的四张图还得自己
   * 在排版软件里摆，摆完各张尺度还不一定齐。这里整页只取一次景（第一格 fit，
   * 其余 keep），每格都按同一 zoom/center 重绘 —— 疆域的变化才读得出来。
   */
  async exportPlateSheet(opts: { years?: number[]; title?: string; dir?: string } = {}): Promise<string> {
    const years = (opts.years ?? this.host.plugin.index.plateYears ?? []).slice(0, 4);
    if (!years.length) {
      new Notice("方舆：没有可拼版的年份 —— 在故事笔记里写 `图版: [184, 208, 234, 280]`");
      throw new Error("方舆：图版年份为空");
    }
    if (years.length === 1) return this.exportPlate({ year: years[0], title: opts.title, dir: opts.dir });

    const st = this.host.plugin.settings;
    const focus = this.host.plugin.effectiveFocus;
    const hasFocus = !!(focus.country || focus.admin1);
    const national =
      !this.host.plugin.index.scope && !this.host.currentWorld && this.host.basemap === "outline" && !hasFocus;
    const portrait = national ? false : !st.plateLandscape;
    const L = sheetLayout({ portrait, count: years.length, legend: st.plateLegend });
    const S = clamp(st.plateScale ?? 2, 1, 3);
    const serif = PLATE_SERIF;

    const sheet = document.createElement("canvas");
    sheet.width = Math.round(L.W * S);
    sheet.height = Math.round(L.H * S);
    const p = sheet.getContext("2d");
    if (!p) throw new Error("无法创建拼版画布");
    p.scale(S, S);
    p.fillStyle = "#fbfaf6";
    p.fillRect(0, 0, L.W, L.H);

    const savedYear = this.host.year;
    const saveCenter = { ...this.host.center };
    const saveZoom = this.host.zoom;
    const figBase = this.host.plugin.index.plateNo;
    const fitFirst: "focus" | "national" | "points" = hasFocus ? "focus" : national ? "national" : "points";

    // 整页一套取景：第一格算出来，后面几格原样喂回去（绝不依赖宿主相机的残留状态）
    let sheetCam: { center: { lng: number; lat: number }; zoom: number } | null = null;

    try {
      for (let i = 0; i < years.length; i++) {
        const y = years[i];
        const cell = L.cells[i];
        const frame = await this.renderMapFrame({
          mapW: cell.w,
          mapH: cell.h,
          S,
          year: y,
          fit: i === 0 ? fitFirst : "keep",
          cam: sheetCam,
          keepHiResCache: true,
        });
        if (!sheetCam) sheetCam = frame.cam;
        p.drawImage(frame.canvas, cell.x, cell.y, cell.w, cell.h);
        p.strokeStyle = "#cfc7b8";
        p.lineWidth = 1;
        p.strokeRect(cell.x + 0.5, cell.y + 0.5, cell.w - 1, cell.h - 1);

        // 格子说明：图号 · 年份 · 图注（放不下就截断）
        const cap = captionForYear(
          this.host.plugin.index.plateCaption,
          this.host.plugin.index.plateCaptions,
          y
        );
        const fig = figureLabel(figBase, i + 1);
        p.textAlign = "left";
        p.textBaseline = "alphabetic";
        let lx = cell.x;
        if (fig) {
          p.font = `600 17px ${serif}`;
          p.fillStyle = "#2f2b25";
          p.fillText(fig, lx, cell.labelY);
          lx += p.measureText(fig).width + 12;
        }
        p.font = `17px ${serif}`;
        p.fillStyle = "#8a8172";
        const yt = this.host.yearText(y);
        const rest = cap ? `${yt} · ${cap}` : yt;
        p.fillText(ellipsize(rest, cell.x + cell.w - lx, (str) => p.measureText(str).width), lx, cell.labelY);

        this.host.setHudMessage(`拼版 ${i + 1}/${years.length} · ${yt}`);
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    } finally {
      this.host.center = saveCenter;
      this.host.zoom = saveZoom;
      this.host.year = savedYear;
      this.host.setHudMessage(null);
      this.host.syncTimeBar();
      this.host.invalidate();
      // 循环结束后把 10m 缓存还回去：屏幕在低缩放时不该常驻这 5.7MB
      if (this.host.world?.precision !== 10) dropWorldOutline(10);
    }

    // 页眉
    const src = this.host.plugin.index.sceneSource || this.host.plugin.index.plateSource;
    const title = opts.title || (src ? src.split("/").slice(-2, -1)[0] || "图版" : "图版");
    p.textAlign = "left";
    p.fillStyle = "#2f2b25";
    p.font = `500 54px ${serif}`;
    p.fillText(title, L.M, L.titleY);
    p.fillStyle = "#8a8172";
    p.font = `24px ${serif}`;
    const first = this.host.yearText(years[0]);
    const last = this.host.yearText(years[years.length - 1]);
    p.fillText(`${years.length > 1 ? `${first} — ${last}` : first} · ${years.length} 幅`, L.M, L.subY);
    p.textAlign = "right";
    p.fillStyle = "#a89f8c";
    p.font = `20px ${serif}`;
    p.fillText("方舆 制", L.W - L.M, L.titleY);

    // 页脚：图例（一行）+ 出处
    if (st.plateLegend) {
      const legendFont = `17px ${serif}`;
      p.font = legendFont;
      p.textAlign = "left";
      const lay = layoutLegend(
        [...this.host.layerColors].map(([name, color]) => ({ name, color })),
        (s2) => p.measureText(s2).width,
        { x: L.M, y: L.legendY, width: L.W - L.M * 2, lineHeight: 26, maxLines: 1 }
      );
      drawLegend(p, lay, legendFont, L.W - L.M);
    }
    p.textAlign = "left";
    p.fillStyle = "#a89f8c";
    p.font = `14px ${serif}`;
    const credit = this.host.currentWorld
      ? "底图：自有图片"
      : this.host.basemap === "outline"
      ? "边界数据：DataV.GeoAtlas"
      : "底图：© 高德地图";
    p.fillText(`${credit} · ${new Date().toISOString().slice(0, 10)}`, L.M, L.H - L.M + 6);

    const buf = dataUrlPngBytes(sheet.toDataURL("image/png"));
    const dir = (opts.dir ?? st.screenshotFolder ?? "工作区").replace(/\/$/, "");
    if (dir && !(await this.host.app.vault.adapter.exists(dir))) await this.host.app.vault.adapter.mkdir(dir);
    const path = `${dir ? dir + "/" : ""}方舆拼版-${safeFileName(title)}-${stampNow()}.png`;
    await this.host.app.vault.adapter.writeBinary(path, buf.buffer as ArrayBuffer);
    new Notice(`方舆：已导出拼版 ${path}`);
    return path;
  }

  /**
   * 导出前等底图数据就绪。等中国轮廓不够——世界陆地（world-outline.json，
   * 近 1MB）也是异步的，没就绪就导出会静悄悄丢掉境外全部陆地与国界。
   */
  private async awaitBasemap() {
    if (this.host.currentWorld) {
      if (!this.host.worldImage) await this.host.loadWorldImage();
      return;
    }
    if (this.host.basemap !== "outline") return;
    if (!this.host.outline) await this.host.ensureOutline();
    const lv = boundaryLevelsAt(this.host.zoom, this.host.plugin.settings.outlineEnabled);
    if (lv.continent > 0.004 || lv.country > 0.004) await this.host.ensureWorld();
  }

  async exportSnapshot(): Promise<string> {
    // 刚创建的视图可能还没布局完，先等一帧拿到尺寸
    if (this.host.w === 0 || this.host.h === 0) {
      this.host.resize();
      if (this.host.w === 0 || this.host.h === 0) {
        await new Promise((r) => window.setTimeout(r, 350));
        this.host.resize();
      }
    }
    // 简图模式：等轮廓数据就绪，否则会导出"加载中"那一帧
    await this.awaitBasemap();
    if (!await this.host.awaitTerrainReady()) throw new Error("地形加载超时，已取消截图导出");

    // 停止动画（动画期间不加载瓦片），先画一帧再等缺块补齐
    if (this.host.anim) {
      cancelAnimationFrame(this.host.anim);
      this.host.anim = 0;
    }
    this.host.draw();
    const start = performance.now();
    while (
      (this.host.lastTileInfo.missing > 0 || this.host.tiles.stats().pending > 0) &&
      performance.now() - start < 12000
    ) {
      await new Promise((r) => window.setTimeout(r, 150));
      this.host.draw();
    }

    // 还有缺块就再试一轮（高德偶尔会瞬时拒绝）
    if (this.host.lastTileInfo.missing > 0) {
      this.host.tiles.retryFailed();
      const start2 = performance.now();
      while (this.host.lastTileInfo.missing > 0 && performance.now() - start2 < 8000) {
        await new Promise((r) => window.setTimeout(r, 200));
        this.host.draw();
      }
    }
    this.host.draw();

    const bytes = dataUrlPngBytes(this.host.canvas.toDataURL("image/png"));

    const folder = this.host.plugin.settings.screenshotFolder.replace(/\/$/, "");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const dir = folder || "";
    if (dir && !(await this.host.app.vault.adapter.exists(dir))) {
      await this.host.app.vault.adapter.mkdir(dir);
    }
    const path = `${dir ? dir + "/" : ""}方舆截图-${stamp}.png`;
    await this.host.app.vault.adapter.writeBinary(path, bytes.buffer as ArrayBuffer);

    const diag = {
      at: new Date().toISOString(),
      view: { center: this.host.center, zoom: this.host.zoom, size: [this.host.w, this.host.h], dpr: this.host.dpr, globeMode: this.host.globeActive, globeView: this.host.plugin.settings.globeView, basemap: this.host.basemap },
      world: { current: this.host.currentWorld, active: this.host.plugin.index.activeWorld, hasImage: !!this.host.worldImage },
      scene: {
        scope: this.host.plugin.index.scope?.folder ?? null,
        world: this.host.plugin.index.sceneWorld,
        source: this.host.plugin.index.sceneSource || null,
      },
      index: this.host.plugin.index.stats,
      visible: this.host.visiblePlaces().length,
      hiddenLayers: this.host.hiddenLayerNames(),
      tiles: { ...this.host.lastTileInfo, ...this.host.tiles.stats() },
      markers: this.host.lastMarkerInfo,
      labels: { ...this.host.lastLabelInfo },
      drawMs: Math.round(this.host.lastDrawMs * 10) / 10,
      lod: this.host.lastLodInfo,
      groups: this.host.bubbles.map((b) => ({ key: b.key, n: b.places.length })),
      routes: this.host.plugin.index.routes.map((r) => ({ name: r.name, stops: r.stops.length, missing: r.missing, pts: r.stops.map((s) => [Number(s.gLng.toFixed(3)), Number(s.gLat.toFixed(3))]) })),
      preview: this.host.selected && this.host.previewEl
        ? {
            path: this.host.selected.path,
            nodes: this.host.previewEl.childElementCount,
            imgs: this.host.previewEl.querySelectorAll("img").length,
            textLen: (this.host.previewEl.textContent || "").length,
            head: (this.host.previewEl.textContent || "").slice(0, 160),
          }
        : null,
      selected: this.host.selected?.path || null,
      lastFit: this.host.lastFit,
      interactions: this.host.interactions,
      year: this.host.year,
      aliveAtYear:
        this.host.year == null
          ? null
          : this.host.visiblePlaces().filter((p) => this.host.aliveAt(p, this.host.year!)).length,
      editStack: { undo: this.host.plugin.history.canUndo, redo: this.host.plugin.history.canRedo },
      layerColors: Object.fromEntries(this.host.layerColors),
      canvasTainted: false,
    };
    await this.host.app.vault.adapter.write(
      `${dir ? dir + "/" : ""}方舆截图-${stamp}.json`,
      JSON.stringify(diag, null, 2)
    );
    return path;
  }

  getState() {
    // 年份不持久化到视图状态：看板重开默认「全部年代」。
    // 旧版会把上次播放/自动初始化到的 max 年带回来，整库标点全部淡成幽灵。
    return {
      center: this.host.center,
      zoom: this.host.zoom,
      hidden: this.host.hiddenLayerNames(),
      world: this.host.currentWorld,
    };
  }

  async setState(state: any) {
    if (!state) return;
    // 有激活场景时场景取景优先：重启/重载恢复布局会把上次的手动视图
    // （例如缩到看洲的世界视图）原样恢复，盖掉场景取景——切换路径
    // （switchScope）切完会重取景，恢复这条路径同样要重取景
    const scopeActive = !!this.host.plugin.index.scope;
    if (!scopeActive) {
      if (state.center) this.host.center = state.center;
      if (typeof state.zoom === "number") this.host.zoom = state.zoom;
    } else {
      this.host.didFit = false;
    }
    if (Array.isArray(state.hidden)) {
      const want = new Set(state.hidden as string[]);
      for (const l of this.host.plugin.settings.layers) l.hidden = want.has(l.name) || (!!l.filter.type && want.has(l.filter.type));
      this.host.refreshLayerIndex();
      this.host.resolveLayers();
      this.host.panel.renderLayers();
      void this.host.plugin.saveSettings();
    }
    if (typeof state.world === "string" && state.world !== this.host.currentWorld) {
      this.host.setWorld(state.world);
    }
    // 无论旧状态里有没有 year，都从「全部年代」开场：年份只在本次会话里手选，
    // 关掉/重开地图不该把上一次 410 年（区间上限）的幽灵态带回来。
    this.host.year = null;
    // 用户手选年份存在 settings 里；视图恢复时补回来（自动初始化的 max 年不在其中）。
    if (!scopeActive) {
      const pref = this.host.plugin.settings.lastUserYear;
      if (typeof pref === "number") this.host.year = pref;
    }
    this.host.syncTimeBar();
    this.host.invalidate();
    // 场景激活：年份统一回「全部」（场景可能变过，旧年份未必落在新区间内，
    // 与 switchScope 一致），再让 refresh 的 first-fit 按场景取景
    if (scopeActive) {
      this.host.setYear(null);
      this.host.refresh();
    }
  }
}
