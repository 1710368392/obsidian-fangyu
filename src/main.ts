import { initDiagTrace, diagFile } from "./util/diagTrace";
import { App, Modal, Notice, Plugin, TFile, WorkspaceLeaf } from "obsidian";
import { FangyuMapView, VIEW_TYPE_FANGYU_MAP } from "./map/mapView";
import { rewriteCoord } from "./index/coordWrite";
import { writePlaceCoord, ensureEarthPointForPlace } from "./write/placeCoordWrite";
import { patchNote } from "./write/noteWrite";
import { PlaceIndex, type Place } from "./index/placeIndex";
import { ExistNoticeGate, existNoticeText, existStatusText, summarizeExistIssues } from "./index/existNotice";
import { CoordEdit, EditHistory, type ShowOp, type ShowOrderOp } from "./edit/history";
import { getGazetteerSync, loadGazetteer } from "./ai/gazetteer";
import { extractForFile, findPlaces, insertCoordField, setCoordLine } from "./ai/extract";
import { BatchCoordModal, BatchRow } from "./ui/batchCoordModal";
import { BatchTableModal } from "./ui/batchTableModal";
import { SceneChoice, SceneSwitchModal } from "./ui/sceneSwitchModal";
import { RouteBookMigrateModal } from "./ui/routeBookMigrateModal";
import { migrateLegacyRoutes, LegacyRouteCandidate } from "./index/routeBookMigrate";
import { migrateStoryTimebase } from "./scene/migrateTimebase";
import { clearLegacyCamera, setSceneLanes } from "./write/storyWrite";
import { lanesEqual } from "./core/scene/lanes";
import { PACK_SCHEMA, exportPack } from "./pack/pack";
import { buildLookPreset } from "./store/lookPreset";
import { openPresetBrowser } from "./ui/presetBrowser";
import { sanitizeMasks } from "./history/mask";
import { EARTH_PATH, earthPointForNote, earthPointFromPlace } from "./store/earthStore";
import {
  appendEarthPoints,
  ensureEarthPointForNote,
  parseEarthBody,
  readEarthSnapshot,
} from "./store/earthWriter";
import { createNoteBackup, listNoteBackups, restoreNoteBackup } from "./store/noteBackup";
import {
  ATLAS_PATH,
  SYSTEM_ATLAS_ID,
  SYSTEM_ATLAS_NAME,
  addAtlasMember as addAtlasMemberToDoc,
  atlasAllowsPath,
  atlasIdForScope,
  copyAtlasImage,
  createAtlasEntry,
  cloneAtlasVisual,
  emptyAtlasVisual,
  ensureSystemAtlas,
  isLegacySanguoAtlas,
  mergeLegacySanguoAtlas,
  newAtlasId,
  readAtlasDoc,
  remapAtlasDocPaths,
  seedAtlas,
  writeAtlasDoc,
  type AtlasDoc,
  type AtlasEntry,
  type AtlasMemberKind,
  type AtlasVisualConfig,
} from "./store/atlasStore";
import { openQuickJump } from "./ui/quickJump";
import { buildDeepLink, parseDeepLinkParams } from "./core/deepLink";
import { setCustomIcons } from "./map/icons";
import { setCustomRouteBrushes } from "./index/routeBrushes";
import {
  adoptStory,
  applyStoryRename,
  dropShow,
  duplicateShow,
  ensureShowData,
  loadShowIndex,
  loadShowRuntime,
  showClipRanges,
  showSoundsOf as showSoundsOfStore,
  writeShowSounds,
  writeShowType,
  showClipGhosts,
  showClipHidden,
  showClipKeyframes,
  showLaneKeys,
  summarizeIssues,
  writeShowClipGhost,
  writeShowClipHidden,
  writeShowClipKeyframes,
  writeShowClipRanges,
  writeShowLanes,
  writeShowOrder,
  type ShowRuntime,
  type ShowSoundV1,
} from "./store/showStore";
import { offModeStatusText, shouldLockShowEdits, writeBackRows, type WriteBackRow } from "./store/showGuard";
import type { IndexIssue } from "./core/schema/indexFile";
import { normalizeStoryPath } from "./core/schema/id";
import { showFileRelPath, type ClipKeyframeV1, type RangeV1, type ShowIndexV1, type ShowV1 } from "./core/schema/types";
import { fromClipKeys } from "./show/clipKeys";
import { SoundLibrary } from "./audio/soundLibrary";
import { clipRangeOf, effectiveSpans } from "./show/effectiveRange";
import { formatSpansField, isMultiLife, spansOf } from "./core/geo/year";
import { fmtInterval } from "./ui/timeTracks";
import {
  DEFAULT_SETTINGS,
  FangyuSettings,
  FangyuSettingTab,
  migrateLegacyLayerRoles,
} from "./settings";
import { pruneRecentRecords, touchRecentRecord } from "./ui/sourceTree";
import { normalizeRouteStudios } from "./show/routeStudioModel";
import { routeStudioOf, studioForAtlas, replaceStudio, studioForSave, cloneStudio } from "./show/routeStudioModel";
import { routeToSkeleton } from "./show/routeMigrate";
import { newSkeletonId } from "./show/routeHealth";
import { newRouteSkeleton } from "./show/routeStudioModel";
import {
  SKELETON_NOTE_DIR, mergeSkeletonNote, parseSkeletonNote, skeletonNotePath, skeletonNoteText,
} from "./show/routeSkeletonNote";
import { mergePackedStudio } from "./show/routeStudioTransfer";
import { appendKeysToLanes, routeMaterialKeysOf, skeletonKey } from "./show/routeMaterials";
import { ensureNewPlaceIcon } from "./ui/newPlaceIcon";

export default class FangyuPlugin extends Plugin {
  settings!: FangyuSettings;
  /** 音效库：采样文件在插件目录 data/audio/，首次播放时懒解码。 */
  soundLibrary!: SoundLibrary;
  index!: PlaceIndex;
  history!: EditHistory;
  /** 演出幕接管的聚焦：运行期覆盖，不写 settings、不落盘。
   *  演出熄灭 / 切场 / 停止时清空，画面回到用户自己的 settings.focus。 */
  private actFocus: { country: string; admin1: string } | null = null;
  /** 设置写盘串行链：并发 saveData 的完成顺序不确定，旧调后完成会把新状态覆盖回去。 */
  private saveQueue: Promise<void> = Promise.resolve();
  /** 图志成员表写队列：导入动作串行，避免读改写互相覆盖。 */
  private atlasQueue: Promise<void> = Promise.resolve();
  /** 当前已装载到 settings 的图志视觉配置指纹，用于避免重复写盘。 */
  private atlasVisualSig = "";
  /** 演出数据（`方舆/演出/`）的内存视图：索引 + 最近一次体检告警。 */
  private showIndex: ShowIndexV1 | null = null;
  private showIssues: IndexIssue[] = [];
  /** 演出同步串行链：索引重建与改名事件都会触发，避免并发写同一份索引。 */
  private showQueue: Promise<void> = Promise.resolve();
  /** 状态栏告警入口；无告警时隐藏。 */
  private showStatus: HTMLElement | null = null;
  /** 非法 `存在:` 段的状态栏入口；有段读不出来才显示。 */
  private existStatus: HTMLElement | null = null;
  /** 非法段提示的会话内去重闸门：同一批问题只弹一次 Notice。 */
  private existGate = new ExistNoticeGate();
  /** `方舆/演出/` 的内存视图：读取端同步取轨道与顺序，写回后就地更新。 */
  private showRuntime: ShowRuntime = {
    index: null,
    byPath: new Map<string, ShowV1>(),
    orderPaths: [],
    issues: [],
  };
  /** 上次同步的轨道/顺序指纹：只有真的变了才重绘视图，避免每次元数据变更都多刷一遍。 */
  private showRuntimeSig = "";
  /** 片段关键帧每次写盘自增；视图端用它失效采样缓存 */
  private keyframeRevNum = 0;
  get keyframeRev(): number { return this.keyframeRevNum; }

  /** 图数据真正可用：开关开 + 文件读到且校验通过。缺文件/坏文件时读写两侧都回退笔记。 */
  get earthMode(): boolean {
    return this.settings.useEarthData === true && this.index?.earthSnapshot != null;
  }

  private visualFromSettings(): AtlasVisualConfig {
    return cloneAtlasVisual({
      layers: this.settings.layers,
      layerGroups: this.settings.layerGroups,
      defaultLayer: this.settings.defaultLayer,
      routeOrder: this.settings.routeOrder ?? {},
      stackOrder: this.settings.stackOrder ?? {},
      rowHidden: this.settings.rowHidden ?? {},
      basemapMode: this.settings.basemapMode,
      terrainRelief: this.settings.terrainRelief !== false,
      terrainTiles: this.settings.terrainTiles !== false,
      terrainStrength: this.settings.terrainStrength ?? "strong",
      waterLayer: this.settings.waterLayer === true,
      waterTexture: this.settings.waterTexture !== false,
      historyLayer: this.settings.historyLayer === true,
      historyGhost: this.settings.historyGhost !== false,
      historyScope: this.settings.historyScope ?? "auto",
      historyFollowYear: this.settings.historyFollowYear !== false,
      historyColors: this.settings.historyColors ?? {},
      historyMasks: this.settings.historyMasks ?? {},
      outlineLabels: this.settings.outlineLabels,
      outlineEnabled: this.settings.outlineEnabled,
      outlineGraticule: this.settings.outlineGraticule,
      globeGraticule: this.settings.globeGraticule,
      outlineScaleBar: this.settings.outlineScaleBar,
      outlineInset: this.settings.outlineInset,
      tileStyle: this.settings.tileStyle,
    });
  }

  private applyAtlasVisual(atlas: AtlasEntry | null): void {
    if (!atlas?.visual) return;
    const v = cloneAtlasVisual(atlas.visual);
    this.settings.layers = v.layers;
    this.settings.layerGroups = v.layerGroups;
    this.settings.defaultLayer = v.defaultLayer;
    this.settings.routeOrder = v.routeOrder;
    this.settings.stackOrder = v.stackOrder;
    this.settings.rowHidden = v.rowHidden;
    this.settings.basemapMode = v.basemapMode;
    this.settings.terrainRelief = v.terrainRelief;
    this.settings.terrainTiles = v.terrainTiles;
    this.settings.terrainStrength = v.terrainStrength;
    this.settings.waterLayer = v.waterLayer;
    this.settings.waterTexture = v.waterTexture;
    this.settings.historyLayer = v.historyLayer;
    this.settings.historyGhost = v.historyGhost;
    this.settings.historyScope = v.historyScope;
    this.settings.historyFollowYear = v.historyFollowYear;
    this.settings.historyColors = v.historyColors;
    this.settings.historyMasks = sanitizeMasks(v.historyMasks);
    this.settings.outlineLabels = v.outlineLabels;
    this.settings.outlineEnabled = v.outlineEnabled;
    this.settings.outlineGraticule = v.outlineGraticule;
    this.settings.globeGraticule = v.globeGraticule;
    this.settings.outlineScaleBar = v.outlineScaleBar;
    this.settings.outlineInset = v.outlineInset;
    this.settings.tileStyle = v.tileStyle;
    this.atlasVisualSig = JSON.stringify(v);
  }

  applyActiveAtlasVisual(): void {
    this.applyAtlasVisual(this.index?.atlas ?? null);
  }

  private async syncActiveAtlasVisualToDisk(): Promise<void> {
    const atlas = this.index?.atlas;
    if (!this.atlasVisualSig || !atlas?.visual || atlas.id !== this.settings.activeAtlasId) return;
    const visual = this.visualFromSettings();
    const sig = JSON.stringify(visual);
    if (sig === this.atlasVisualSig) return;
    await this.enqueueAtlas(async () => {
      const doc = await readAtlasDoc(this.app);
      const target = doc?.atlases.find((a) => a.id === atlas.id);
      if (!doc || !target) return;
      target.visual = visual;
      if (await writeAtlasDoc(this.app, doc)) {
        atlas.visual = cloneAtlasVisual(visual);
        this.atlasVisualSig = sig;
      }
    });
  }

  private async backupAtlasFile(): Promise<boolean> {
    try {
      const text = await this.app.vault.adapter.read(ATLAS_PATH);
      const dir = ".fangyu-data/备份";
      if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      await this.app.vault.adapter.write(`${dir}/atlas-before-sanguo-merge-${stamp}.yaml`, text);
      return true;
    } catch {
      return false;
    }
  }

  async onload() {
    ensureNewPlaceIcon();
    await this.loadSettings();
    this.soundLibrary = new SoundLibrary(`${this.audioBaseDir()}/data/audio`);
    this.soundLibrary.setVolume(this.settings.soundVolume ?? 0.45);
    // 档位来自设置，所以必须排在 loadSettings 之后
    initDiagTrace(this.app, `${this.app.vault.configDir}/plugins/fangyu`, this.settings.diagTrace ?? "lean");
    this.index = new PlaceIndex(this.app);
    this.index.setEarthDataEnabled(this.settings.useEarthData === true);
    this.history = new EditHistory(this.app);
    // 栈一变就让右侧历史面板重画（入栈 / 撤销 / 重做都算）
    this.history.onChange = () => {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
        const v = leaf.view;
        if (v instanceof FangyuMapView) v.refreshHistory();
      }
    };

    // 演出索引体检的可见入口：有「索引冲突 / 疑似孤儿」才显示，点开看详情。
    this.showStatus = this.addStatusBarItem();
    this.showStatus.addClass("mod-clickable");
    this.showStatus.onclick = () => this.reportShowIssues();
    this.renderShowStatus();

    // 非法 `存在:` 段的可见入口：索引重建后刷新，有段读不出来才显示；点击开健康页。
    this.existStatus = this.addStatusBarItem();
    this.existStatus.addClass("mod-clickable");
    this.existStatus.onclick = () => void this.openExistHealth();
    this.renderExistStatus();

    this.registerView(VIEW_TYPE_FANGYU_MAP, (leaf: WorkspaceLeaf) => new FangyuMapView(leaf, this));
    this.registerObsidianProtocolHandler("fangyu", (params) => void this.handleFangyuProtocol(params));

    this.addRibbonIcon("map", "打开方舆地图", () => void this.activateView());

    // 诊断命令：把地图视图的渲染计数器写成 diag.json（卡死排查用）。
    // 主线程被卡死时这个命令不会被执行 → REST API 调它超时本身就是卡死的客观证据。
    this.addCommand({
      id: "debug-jump",
      name: "调试：跳到 data.json 里的 debugJump",
      callback: async () => {
        const view = await this.mapView();
        if (!view) return;
        try {
          const path = `${this.app.vault.configDir}/plugins/fangyu/data.json`;
          const raw = await this.app.vault.adapter.read(path);
          const doc = JSON.parse(raw) as {
            debugJump?: { lng?: number; lat?: number; zoom?: number };
            debugYear?: number;
          };
          if (Number.isFinite(doc.debugYear)) view.debugSetYear(doc.debugYear as number);
          const j = doc.debugJump;
          if (!j || !Number.isFinite(j.lng) || !Number.isFinite(j.lat) || !Number.isFinite(j.zoom)) {
            new Notice("方舆：data.json 缺少 debugJump {lng,lat,zoom}");
            return;
          }
          view.debugJump(j.lng as number, j.lat as number, j.zoom as number);
          new Notice(`方舆：已跳到 ${j.lng},${j.lat} · z${j.zoom}`);
        } catch (e) {
          new Notice(`方舆：调试跳转失败 ${String(e)}`);
        }
      },
    });

    this.addCommand({
      id: "diag-terrain",
      name: "诊断：导出地形层与瓦片状态",
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP);
        const view = leaves[0]?.view as unknown as { debugTerrain?: () => unknown } | undefined;
        if (!view?.debugTerrain) {
          new Notice("方舆：地图视图未打开");
          return;
        }
        const p = `${this.app.vault.configDir}/plugins/fangyu/terrain-diag.json`;
        await this.app.vault.adapter.write(p, JSON.stringify(view.debugTerrain(), null, 1));
        new Notice("方舆：地形诊断 → terrain-diag.json");
      },
    });

    this.addCommand({
      id: "diag-dump",
      name: "诊断：导出渲染计数器",
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP);
        const view = leaves[0]?.view;
        const d = (window as any).__fyDiag;
        const st = this.settings;
        const snap = {
          t: Date.now(),
          hasMapLeaf: leaves.length > 0,
          mapLeafActive: !!leaves[0] && this.app.workspace.activeLeaf === leaves[0],
          activeLeafType: (this.app.workspace.activeLeaf as any)?.view?.getViewType?.() ?? null,
          documentHidden: document.hidden,
          fyDiag: d ? { ...d } : null,
          // 文字调度状态（排查「文字为什么不切」）+ 演出窗口（③入场/④出场）
          act: {
            active: (view as unknown as { activeAct?: { name: string } | null })?.activeAct?.name ?? null,
            textCount: this.index.storyTexts.length,
            timebase: this.index.storyTimebase,
            texts: this.index.storyTexts.map((t) => ({ text: t.text, from: t.from, to: t.to, layers: t.layers?.length ?? 0, hasView: !!t.view, enter: t.enter ?? null })),
            actEnter: (() => {
              const e = (view as unknown as { actEnter?: { at: number; fx: string; layers: Set<string> } | null }).actEnter;
              return e ? { fx: e.fx, layers: [...e.layers], ms: Math.round(performance.now() - e.at) } : null;
            })(),
            actExit: (() => {
              const e = (view as unknown as { actExit?: { at: number; layers: Set<string> } | null }).actExit;
              return e ? { layers: [...e.layers], ms: Math.round(performance.now() - e.at) } : null;
            })(),
          },
          // 坞的状态快照（排查「设置读了吗」类问题）
          dockProbe: (() => {
            const rail = document.querySelector(".fy-toolrail")?.getBoundingClientRect();
            const fly = document.querySelector(".fy-flywin")?.getBoundingClientRect();
            const ovl = document.querySelector(".fy-dock-overlay")?.getBoundingClientRect();
            const r2 = (x?: DOMRect) =>
              x ? { l: Math.round(x.left), r: Math.round(x.right), w: Math.round(x.width) } : null;
            return {
              rail: r2(rail as DOMRect),
              fly: r2(fly as DOMRect),
              ovl: r2(ovl as DOMRect),
              win: window.innerWidth,
            };
          })(),
          dock: {
            mode: st.toolDock.mode,
            slots: st.toolDock.slots.length,
            openSlots: st.toolDock.slots.filter((s) => s.open).length,
            pinnedSlots: st.toolDock.slots.filter((s) => s.pinned).length,
            // 每个浮窗 / 浮动图标的位置与归属（排查「图标跟不跟手、贴没贴上」时直接看这里，
            // 不用再从截图像素反推）。left/top 是内联值，rect 是实际渲染值。
            geom: (() => {
              const box = (n: Element) => {
                const r = n.getBoundingClientRect();
                const el = n as HTMLElement;
                return {
                  slot: el.dataset.slot,
                  cls: el.className,
                  left: el.style.left,
                  top: el.style.top,
                  rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
                };
              };
              return {
                wins: Array.from(document.querySelectorAll(".fy-flywin")).map(box),
                icons: Array.from(document.querySelectorAll(".fy-floaticon")).map(box),
                // 浮窗落位用的视口尺寸（排查「窗口被夹到顶」时要看这两个数）
                viewH: (view as unknown as { h?: number })?.h ?? null,
                overlayH: Math.round(document.querySelector(".fy-dock-overlay")?.getBoundingClientRect().height ?? 0),
              };
            })(),
          },
          // UI 探针：拆分后用来确认坞/图层行/状态栏真的渲染出来了
          ui: {
            timebar: document.querySelectorAll(".fy-timebar").length,
            historyRail: document.querySelectorAll(".fy-history-rail").length,
            periodUnderlay: document.querySelectorAll(".fy-period-underlay").length,
            periodBands: document.querySelectorAll(".fy-period-band").length,
            periodLabels: Array.from(document.querySelectorAll(".fy-period-band")).map((b) => (b.textContent || "").trim()).filter(Boolean),
            periodCurrent: (() => {
              const el = document.querySelector(".fy-period-band.is-current") as HTMLElement | null;
              return el ? el.dataset.period ?? (el.textContent || "").trim() : null;
            })(),
            periodUnderlayGeom: (() => {
              const u = document.querySelector(".fy-period-underlay") as HTMLElement | null;
              const w = document.querySelector(".fy-range-wrap") as HTMLElement | null;
              const r = document.querySelector(".fy-range") as HTMLElement | null;
              if (!u || !w || !r) return null;
              const ur = u.getBoundingClientRect();
              const wr = w.getBoundingClientRect();
              const rr = r.getBoundingClientRect();
              return {
                underlay: [Math.round(ur.left), Math.round(ur.top), Math.round(ur.width), Math.round(ur.height)],
                wrap: [Math.round(wr.left), Math.round(wr.top), Math.round(wr.width), Math.round(wr.height)],
                range: [Math.round(rr.left), Math.round(rr.top), Math.round(rr.width), Math.round(rr.height)],
              };
            })(),
            // historyPlay 探针已撤：按钮从时间条移除（功能仍在命令面板）
            railIcons: document.querySelectorAll(".fy-rt").length,
            layerRows: document.querySelectorAll(".fy-layer-row").length,
            layerItems: document.querySelectorAll(".fy-layer-item").length,
            statusChips: document.querySelectorAll(".fy-status-chips .fy-chip").length,
            // 图层列表的可见结构（排查「展开没反应」这类问题：数内容块比看截图快）
            layerRowTexts: Array.from(document.querySelectorAll(".fy-layer-row")).map((r) => (r.textContent || "").trim()).slice(0, 24),
            layerContentBlocks: document.querySelectorAll(".fy-layer-content").length,
            // 每一层行 / 行内展开按钮的位置（自动化点选时别再靠截图像素猜）
            layerRowGeom: Array.from(document.querySelectorAll(".fy-layer-row")).map((r) => {
              const rr = r.getBoundingClientRect();
              const c = r.querySelector(".fy-layer-caret")?.getBoundingClientRect();
              return {
                name: (r.querySelector(".fy-layer-name")?.textContent || "").trim(),
                kids: Array.from(r.querySelector(".fy-layer-main")?.children ?? []).map((c) => c.tagName.toLowerCase() + "." + (c.className || "")).slice(0, 6),
                row: [Math.round(rr.left), Math.round(rr.top), Math.round(rr.height)],
                caret: c ? [Math.round(c.left), Math.round(c.top), Math.round(c.width), Math.round(c.height)] : null,
              };
            }),
            // 每个展开块里的文本摘要（判断某个路线/标点到底有没有列出来）
            layerContentTexts: Array.from(document.querySelectorAll(".fy-layer-content")).map((c) => (c.textContent || "").replace(/\s+/g, " ").slice(0, 600)),
            styleChips: document.querySelectorAll(".fy-status-styles .fy-style-chip").length,
            // 键盘 scope 只在「view 持有焦点」时生效（Ctrl+Z 不响就是这个条件没满足）
            activeEl: (() => {
              const el = document.activeElement as HTMLElement | null;
              if (!el) return null;
              return `${el.tagName.toLowerCase()}.${(el.className || "").toString().split(" ").filter(Boolean).join(".") || "(no-class)"}`;
            })(),
            viewFocused: (() => {
              const leaf = this.app.workspace.getLeavesOfType("fangyu-map-view")[0];
              const cont = leaf?.view?.containerEl;
              const act = document.activeElement;
              return !!(cont && act && cont.contains(act));
            })(),
          },
          layers: st.layers.length,
          focus: st.focus,
          terrain: (view as unknown as { debugTerrain?: () => unknown })?.debugTerrain?.() ?? null,
        };
        await this.app.vault.adapter.write(
          `${this.app.vault.configDir}/plugins/fangyu/diag.json`,
          JSON.stringify(snap)
        );
        // 快照取完清零，下一次 dump 拿到的是「这之间最慢的一帧」——
        // 排查换档卡顿时要知道单次峰值，而不是历史最大值。
        if (d) d.drawMsMax = 0;
      },
    });

    // 诊断命令：文字调度回归——seek 每条文字中点年，记录「是否激活 + 聚焦 + 相机」。
    // 用法：库里有带 `文字:` 的演出笔记时，REST 触发本命令后读 diag.json 的 actTest 段。
    this.addCommand({
      id: "diag-act-test",
      name: "诊断：文字调度回归（seek 每条文字中点年）",
      callback: async () => {
        try {
          const view = await this.ensureView();
          if (!view) {
            new Notice("方舆：地图视图创建失败");
            return;
          }
          const acts = view.plugin.index.storyTexts ?? [];
          if (!acts.length) {
            new Notice("方舆：当前故事没有文字素材——先在演出台加一条文字");
            return;
          }
          const v = view as unknown as {
            setYear: (y: number | null) => void;
            activeAct: { name: string } | null;
            zoom: number;
            center: { lng: number; lat: number };
          };
          const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
          const steps: Array<Record<string, unknown>> = [];
          for (const a of acts) {
            const y = Math.floor((a.from + a.to) / 2);
            v.setYear(y);
            await sleep(700); // 等 animateTo 落定（420ms）+ 余量
            steps.push({
              want: a.text,
              year: y,
              hit: v.activeAct?.name ?? null,
              focus: JSON.stringify(view.plugin.settings.focus),
              zoom: Number(v.zoom.toFixed(2)),
              center: [Number(v.center.lng.toFixed(1)), Number(v.center.lat.toFixed(1))],
            });
          }
          v.setYear(null);
          await sleep(300);
          await this.app.vault.adapter.write(
            `${this.app.vault.configDir}/plugins/fangyu/diag.json`,
            JSON.stringify({ t: Date.now(), actTest: steps, actCount: acts.length })
          );
          new Notice(`方舆：文字调度回归完成（${steps.length} 条）→ diag.json`);
        } catch (e: any) {
          console.error("[fangyu] act test failed", e);
          await this.app.vault.adapter.write(
            `${this.app.vault.configDir}/plugins/fangyu/diag.json`,
            JSON.stringify({ t: Date.now(), actTestError: String(e?.stack || e) })
          );
          new Notice("方舆：分镜回归失败 " + (e?.message ?? String(e)));
        }
      },
    });

    // 诊断命令：帧时基准——几个典型机位各连画 30 帧，记录 avg/p50/max 毫秒。
    // R5.3 预烘焙的性能验收入口：改造前后各跑一遍对比（REST 触发，读 diag.json 的 bench 段）。
    this.addCommand({
      id: "diag-frame-bench",
      name: "诊断：帧时基准（典型机位 × 30 帧）",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new Notice("方舆：地图视图创建失败");
          return;
        }
        const v = view as unknown as {
          center: { lng: number; lat: number };
          zoom: number;
          draw: () => void;
          invalidate: () => void;
          world: { precision: number } | null;
        };
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const scenes = [
          { name: "世界球-z4.6-中国", lng: 105, lat: 35, zoom: 4.6 },
          { name: "世界球-z6.0-日本", lng: 138, lat: 37, zoom: 6.0 },
          { name: "世界球-z5.2-西欧", lng: 10, lat: 50, zoom: 5.2 },
          { name: "世界球-z6.4-西欧", lng: 5, lat: 46, zoom: 6.4 },
        ];
        const out: Array<Record<string, unknown>> = [];
        for (const sc of scenes) {
          v.center = { lng: sc.lng, lat: sc.lat };
          v.zoom = sc.zoom;
          v.invalidate();
          v.draw();
          await sleep(900); // 等 10m 底图异步加载落地（z≥4.8 触发）+ 首帧烘焙
          v.draw(); // 数据到位后的第一帧（可能含一次性 pack 成本，不计入）
          await sleep(50);
          const N = 30;
          const t: number[] = [];
          for (let i = 0; i < N; i++) {
            const t0 = performance.now();
            v.draw();
            t.push(performance.now() - t0);
          }
          t.sort((a, b) => a - b);
          out.push({
            ...sc,
            precision: v.world?.precision ?? null,
            avg: +(t.reduce((a, b) => a + b, 0) / N).toFixed(2),
            p50: +t[Math.floor(N / 2)].toFixed(2),
            max: +t[N - 1].toFixed(2),
          });
        }
        await this.app.vault.adapter.write(
          `${this.app.vault.configDir}/plugins/fangyu/diag.json`,
          JSON.stringify({ t: Date.now(), bench: out })
        );
        new Notice("方舆：帧时基准完成 → diag.json");
      },
    });

    this.addCommand({
      id: "open-map",
      name: "打开地图",
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "open-presets",
      name: "素材包：浏览预置素材包",
      callback: () => this.openPresetBrowser(),
    });
    this.addCommand({
      id: "quick-jump",
      name: "快速跳转：标点 / 路线 / 演出…",
      callback: () => openQuickJump(this),
    });
    this.addCommand({
      id: "copy-view-link",
      name: "复制当前视图链接",
      callback: () => void this.copyViewLink(),
    });
    this.addCommand({
      id: "check-data",
      name: "检查数据健康",
      callback: async () => {
        const v = await this.mapView();
        v?.openHealthCheck();
      },
    });
    this.addCommand({
      id: "export-audit",
      name: "导出数据审计报告（JSON）",
      callback: async () => {
        const v = await this.mapView();
        await v?.exportAuditReport();
      },
    });
    this.addCommand({
      id: "export-agent-index",
      name: "导出 Agent 索引（JSON）",
      callback: async () => {
        const v = await this.mapView();
        await v?.exportAgentIndex();
      },
    });
    this.addCommand({
      id: "toggle-time-range",
      name: "只看一段年份（区间筛选）",
      callback: async () => {
        const v = await this.mapView();
        v?.toggleTimeRange();
      },
    });
    this.addCommand({
      id: "save-bookmark",
      name: "保存当前视图书签…",
      callback: async () => {
        const v = await this.mapView();
        v?.saveViewBookmark();
      },
    });
    this.addCommand({
      id: "toggle-sound",
      name: "声音：开/关",
      callback: async () => {
        const view = await this.ensureView();
        view?.toggleSound();
      },
    });
    this.addCommand({
      id: "toggle-fx",
      name: "画面特效：开/关",
      callback: async () => {
        const view = await this.ensureView();
        view?.toggleFx();
      },
    });
    this.addCommand({
      id: "toggle-terrain",
      name: "地形晕渲：开/关（离线）",
      callback: async () => {
        const view = await this.mapView();
        await view?.toggleTerrainRelief();
      },
    });
    this.addCommand({
      id: "toggle-history-layer",
      name: "历史政区：开/关",
      callback: async () => {
        const view = await this.mapView();
        await view?.toggleHistoryLayer();
      },
    });
    this.addCommand({
      id: "next-history-keyframe",
      name: "历史政区：下一关键帧",
      callback: async () => {
        const view = await this.mapView();
        view?.cycleHistoryYear();
      },
    });
    this.addCommand({
      id: "prev-history-keyframe",
      name: "历史政区：上一关键帧",
      callback: async () => {
        const view = await this.mapView();
        view?.cycleHistoryYear(-1);
      },
    });
    this.addCommand({
      id: "history-play",
      name: "历史政区：播放 / 暂停关键帧",
      callback: async () => {
        const view = await this.mapView();
        view?.toggleHistoryPlay();
      },
    });
    this.addCommand({
      id: "history-cycle-scope",
      name: "历史政区：切换中国 / 世界 / 自动",
      callback: async () => {
        const view = await this.mapView();
        view?.cycleHistoryScope();
      },
    });
    this.addCommand({
      id: "history-edit-colors",
      name: "历史政区：编辑当前帧配色",
      callback: async () => {
        const view = await this.mapView();
        view?.openHistoryColors();
      },
    });
    this.addCommand({
      id: "history-events",
      name: "历史政区：当前时期事件",
      callback: async () => {
        const view = await this.mapView();
        view?.openHistoryEvents();
      },
    });
    this.addCommand({
      id: "history-toggle-paint",
      name: "历史蒙版：涂抹开/关",
      callback: async () => {
        const view = await this.mapView();
        await view?.toggleHistoryPaint();
      },
    });
    this.addCommand({
      id: "history-clear-mask",
      name: "历史蒙版：清除本帧",
      callback: async () => {
        const view = await this.mapView();
        view?.clearMaskFrame();
      },
    });
    this.addCommand({
      id: "open-route-studio",
      name: "打开路线属性",
      callback: async () => {
        const v = await this.mapView();
        v?.openRouteStudio();
      },
    });
    this.addCommand({
      id: "open-route-draw",
      name: "打开绘制工具",
      callback: async () => {
        const v = await this.mapView();
        v?.openRouteDraw();
      },
    });
    this.addCommand({
      id: "merge-route-books",
      name: "整理路线笔记到路线册",
      callback: () => new RouteBookMigrateModal(this.app, this).open(),
    });
    this.addCommand({
      id: "rebuild-index",
      name: "重建地点索引",
      callback: async () => {
        const st = await this.rebuildIndex();
        const failed = this.index.placeIssues.length;
        new Notice(
          `方舆：${st.total} 个地点，${st.layers.length} 个图层，${st.lastBuildMs}ms` +
            (failed ? `\n坐标解析失败 ${failed} 条（不会上图；打开「检查数据健康」看明细）` : "")
        );
      },
    });

    this.addCommand({
      id: "earth-fill-missing",
      name: "图数据：把缺失的标点补进 earth.yaml（只增不改）",
      callback: () => void this.fillMissingEarthPoints(),
    });

    this.addCommand({
      id: "restore-note-backup",
      name: "数据安全：恢复最近一次批量写入备份",
      callback: () => void this.restoreLatestNoteBackup(),
    });

    this.addCommand({
      id: "export-screenshot",
      name: "导出当前地图截图",
      callback: async () => {
        // REST 触发时命令可能静默挂起：每步落一行进度，卡在哪一步一目了然
        const prog = await diagFile("export-progress.log");
        const log = (m: string) =>
          this.app.vault.adapter
            .append(prog, `${new Date().toISOString()} ${m}\n`)
            .catch(() => {});
        await log("export-screenshot 开始");
        try {
          const view = await this.ensureView();
          if (!view) {
            await log("ensureView → null");
            new Notice("方舆：地图视图创建失败");
            return;
          }
          await log("ensureView 完成，调 exportSnapshot");
          const p = await view.exportSnapshot();
          await log(`exportSnapshot 完成 → ${p}`);
          new Notice("方舆：已导出 " + p);
        } catch (e: any) {
          await log("EX " + (e?.stack || e));
          console.error("[fangyu] 截图导出失败", e);
          new Notice("方舆：截图导出失败，详见控制台");
        }
      },
    });

    this.addCommand({
      id: "fit-all",
      name: "缩放到全部地点",
      callback: () => {
        void this.mapView().then((v) => v?.fitAll());
      },
    });

    this.addCommand({
      id: "batch-table",
      name: "打开点表 / 路线表（批量编辑）",
      callback: () => {
        new BatchTableModal(this.app, this).open();
      },
    });

    // 16 号计划批 1：取景面板下架，镜头跟随原本只有面板那一个入口，改走命令保住能力
    this.addCommand({
      id: "toggle-camera-follow",
      name: "切换镜头跟随",
      callback: () => {
        void this.mapView().then((v) => {
          if (!v) return;
          new Notice(`方舆：镜头跟随 ${v.toggleCameraFollow() ? "开" : "关"}`);
        });
      },
    });

    // 16 号计划批 5：演出模式（藏起工具坞 / 状态栏 / 演出台，只留画面 + 播放条）
    this.addCommand({
      id: "show-mode",
      name: "演出模式（藏起面板，只留播放条）",
      callback: () => {
        void this.mapView().then((v) => v?.toggleShowMode());
      },
    });

    this.addCommand({
      id: "fly-next",
      name: "逐个浏览地点",
      callback: () => {
        void this.mapView().then((v) => {
          const t = v?.flyNext();
          if (t) new Notice("方舆：" + t);
        });
      },
    });

    this.addCommand({
      id: "undo-edit",
      name: "撤销上次坐标修改",
      callback: () => void this.undoEdit(),
    });

    this.addCommand({
      id: "redo-edit",
      name: "重做坐标修改",
      callback: () => void this.redoEdit(),
    });

    this.addCommand({
      id: "writeback-shows",
      name: "迁移：把演出数据写回演出笔记（会写笔记，一次性）",
      callback: () => void this.writeBackShowsToNotes(),
    });

    this.addCommand({
      id: "migrate-place-keyframes-to-clips",
      name: "迁移：把标点关键帧写进本场片段（一次性）",
      callback: () => void this.migratePlaceKeysToClips(),
    });

    this.addCommand({
      id: "migrate-routes-to-skeletons",
      name: "迁移：把老路线转成线（骨架+皮肤+战事，一次性）",
      callback: () => void this.migrateRoutesToSkeletons(),
    });

    this.addCommand({
      id: "seed-skeleton-demo",
      name: "测试素材：生成一条示范线（骨架 + 皮肤 + 动画）",
      callback: () => this.seedSkeletonDemo(),
    });

    const levels: Array<[string, string, number]> = [
      ["level-globe", "视角：地球", 2.2],
      ["level-asia", "视角：亚洲", 3.4],
      ["level-china", "视角：中国", 4.6],
      ["level-province", "视角：省", 7.2],
      ["level-city", "视角：市", 10.4],
    ];
    for (const [id, name, z] of levels) {
      this.addCommand({
        id,
        name,
        callback: () => void this.mapView().then((v) => v?.setZoomLevel(z)),
      });
    }

    this.addCommand({
      id: "all-years",
      name: "显示全部年代",
      callback: () => {
        void this.mapView().then((v) => v?.setYear(null));
      },
    });

    this.addCommand({
      id: "this-year",
      name: "跳到现在",
      callback: () => {
        void this.mapView().then((v) => v?.setYear(new Date().getFullYear()));
      },
    });

    this.addCommand({
      id: "batch-geocode",
      name: "地名：批量识别地名并写坐标",
      callback: () => void this.runBatchGeocode(),
    });

    this.addCommand({
      id: "export-narrative",
      name: "导出叙事笔记（章节 + 深链）",
      callback: () => void this.exportNarrative(),
    });

    this.addCommand({
      id: "cycle-world",
      name: "切换底图世界",
      callback: () => void this.mapView().then((v) => v?.cycleWorld()),
    });

    this.addCommand({
      id: "toggle-graticule",
      name: "切换球面经纬网（赤道 / 本初子午线 / 南北极）",
      callback: async () => {
        this.settings.globeGraticule = !this.settings.globeGraticule;
        await this.saveSettings();
        const v = await this.mapView();
        v?.applyGraticuleSetting();
        new Notice(`方舆：球面经纬网 → ${this.settings.globeGraticule ? "开" : "关"}`);
      },
    });

    this.addCommand({
      id: "roll-globe-ccw",
      name: "球体逆时针旋转 5°",
      callback: () => void this.mapView().then((v) => v?.rollGlobe(1)),
    });

    this.addCommand({
      id: "roll-globe-cw",
      name: "球体顺时针旋转 5°",
      callback: () => void this.mapView().then((v) => v?.rollGlobe(-1)),
    });

    this.addCommand({
      id: "rebuild-view",
      name: "重建地图视图",
      callback: async () => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP);
        for (const l of leaves) l.detach();
        await new Promise((r) => window.setTimeout(r, 300));
        await this.ensureView();
      },
    });

    this.addCommand({
      id: "export-plate",
      name: "导出图版（带标题图例）",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new Notice("方舆：地图视图创建失败");
          return;
        }
        try {
          const p = await view.exportPlate();
          new Notice("方舆：已导出 " + p);
        } catch (e: any) {
          console.error("[fangyu] 图版导出失败", e);
          try {
            await this.app.vault.adapter.write(
              await diagFile("plate-error.txt"),
              String(e?.stack || e)
            );
          } catch (e2) {
            /* ignore */
          }
          new Notice("方舆：图版导出失败，详见控制台");
        }
      },
    });


    this.addCommand({
      id: "export-plates",
      name: "批量导出图版（选择年份来源）",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new Notice("方舆：地图视图创建失败");
          return;
        }
        const run = async (source: "manual" | "chapters") => {
          try {
            const p = await view.exportPlateBatch({ source });
            new Notice("方舆：图版已导出 → " + p);
          } catch (e: any) {
            console.error("[fangyu] 批量图版导出失败", e);
            try {
              await this.app.vault.adapter.write(
                await diagFile("plates-error.txt"),
                String(e?.stack || e)
              );
            } catch (e2) {
              /* ignore */
            }
            new Notice("方舆：" + (e?.message || "批量图版导出失败，详见控制台"));
          }
        };
        new PlateBatchSourceModal(this.app, (source) => void run(source)).open();
      },
    });

    this.addCommand({
      id: "export-plate-sheet",
      name: "导出拼版（一页多图：按 `图版:` 年份排 2×2 或 1×2）",
      callback: async () => {
        const view = await this.ensureView();
        if (!view) {
          new Notice("方舆：地图视图创建失败");
          return;
        }
        try {
          const p = await view.exportPlateSheet();
          new Notice("方舆：拼版已导出 → " + p);
        } catch (e: any) {
          console.error("[fangyu] 拼版导出失败", e);
          try {
            await this.app.vault.adapter.write(
              await diagFile("sheet-error.txt"),
              String(e?.stack || e)
            );
          } catch (e2) {
            /* ignore */
          }
          new Notice("方舆：" + (e?.message || "拼版导出失败，详见控制台"));
        }
      },
    });

    this.addCommand({
      id: "export-pack",
      name: "导出地图包（当前演出 → <演出>.fangyu）",
      callback: async () => {
        const scope = this.index.scope;
        if (!this.settings.activeScene || !scope) {
          new Notice("方舆：先点亮一场演出再打包（命令「切换演出」）");
          return;
        }
        try {
          const title = scope.folder.split("/").filter(Boolean).pop() || "图志";
          const base = (this.settings.screenshotFolder || "工作区").replace(/\/$/, "");
          const r = await exportPack(this.app, {
            folder: scope.folder,
            scenePath: this.index.sceneSource || null,
            title,
            version: this.manifest.version,
            destRoot: `${base ? base + "/" : ""}方舆包`,
            world: this.index.sceneWorld,
            lanesOf: (p) => this.showLanesOf(p),
            overrideOf: (p) => this.activeOverrideField(p),
            look: buildLookPreset(this.settings.layers),
            // 骨架/皮肤/动画随包走：解包到别处也能看到同样的路线绘制
            routeStudio: routeStudioOf(this.settings),
          });
          new Notice(`方舆：已打包 ${r.files} 篇 → ${r.dir}`);
        } catch (e: any) {
          console.error("[fangyu] 打包失败", e);
          new Notice("方舆：" + (e?.message || "打包失败"));
        }
      },
    });

    this.addCommand({
      id: "route-skeleton-export",
      name: "路线：导出骨架到笔记",
      callback: () => void this.exportRouteSkeletonsToNote(),
    });

    this.addCommand({
      id: "route-skeleton-import",
      name: "路线：从笔记恢复骨架",
      callback: () => void this.importRouteSkeletonsFromNotes(),
    });

    this.addCommand({
      id: "route-studio-import-pack",
      name: "路线：从地图包导入骨架",
      callback: () => void this.importPackedRouteStudio(),
    });

    this.addCommand({
      id: "route-skeletons-to-show",
      name: "路线：把骨架加入本场",
      callback: () => void this.addRouteSkeletonsToShow(),
    });

    // 聚焦的重置入口：聚焦状态存在设置里，用命令可以一键回全世界
    this.addCommand({
      id: "focus-reset",
      name: "聚焦：重置为全世界",
      callback: async () => {
        this.settings.focus = { country: "", admin1: "" };
        await this.saveSettings();
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
          const v = leaf.view;
          if (v instanceof FangyuMapView) {
            v.fitToFocus();
            v.invalidate();
          }
        }
        new Notice("方舆：聚焦已重置为全世界");
      },
    });

    // 时间条控件组：拖开之后想回到贴边，用这条清掉锁定的位移
    this.addCommand({
      id: "time-group-reset-edge",
      name: "时间条：控件组恢复贴边",
      callback: async () => {
        delete this.settings.timeGroupX;
        await this.saveSettings();
        const v = await this.mapView();
        v?.resetTimeGroupPosition();
        new Notice("方舆：时间条控件组已恢复贴边");
      },
    });

    this.addCommand({
      id: "migrate-timebase",
      name: "维护：旧演出升级到固定时基（保总时长）",
      callback: async () => {
        const scenes = this.index.sceneNotes.slice();
        let changed = 0;
        let skipped = 0;
        const rows: string[] = [];
        for (const s of scenes) {
          try {
            const r = await migrateStoryTimebase(this.app, s);
            if (!r) continue;
            if (r.skipped) skipped++;
            else {
              changed++;
              rows.push(`${r.name} → 1秒=${r.timebase}年 · ${r.texts} 条文字`);
            }
          } catch (e) {
            console.error("[fangyu] migrate timebase failed", s.path, e);
          }
        }
        await this.rebuildIndex();
        this.refreshViews();
        new Notice(`方舆：${changed} 个故事已升级到固定时基${skipped ? `（${skipped} 个已有）` : ""}`);
        if (rows.length) console.info("[fangyu] timebase migration\n" + rows.join("\n"));
      },
    });

    this.addCommand({
      id: "clear-legacy-camera",
      name: "维护：清空旧镜头关键帧（镜头改为运镜片段）",
      callback: async () => {
        let n = 0;
        for (const s of this.index.sceneNotes.slice()) {
          try {
            if (await clearLegacyCamera(this.app, s.path)) n++;
          } catch (e) {
            console.error("[fangyu] clear camera failed", s.path, e);
          }
        }
        await this.rebuildIndex();
        this.refreshViews();
        new Notice(`方舆：已清空 ${n} 个故事的旧镜头关键帧`);
      },
    });

    this.addCommand({
      id: "switch-scene",
      name: "切换演出（不点亮 / 某一场）",
      callback: () => {
        const items: SceneChoice[] = [{ path: "", name: "不点亮演出", folder: "" }];
        for (const s of this.index.sceneNotes) {
          items.push({ path: s.path, name: s.name, folder: s.folder });
        }
        if (items.length === 1) {
          new Notice("方舆：还没发现 `类型: 故事` 的笔记");
          return;
        }
        new SceneSwitchModal(this.app, items, (c) => void this.switchScope(c.path, c.name)).open();
      },
    });

    this.addSettingTab(new FangyuSettingTab(this.app, this));

    // 监听要在 onload 里无条件注册：插件若在布局就绪之后才加载（在设置里启用、
    // 或热重载），onLayoutReady 的回调不会再触发，索引就永远不建、也不更新。
    this.registerEvent(
      this.app.metadataCache.on("changed", () => {
        this.index.scheduleRebuild(() => this.afterIndexChange());
      })
    );
    this.registerEvent(
      this.app.vault.on("delete", () => {
        this.pruneRecentNotes();
        this.index.scheduleRebuild(() => this.afterIndexChange());
      })
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile) || !file.path.toLowerCase().endsWith(".md")) return;
        // 只有方舆地图处于活动状态时，才把这次写入视为「方舆内编辑」。
        if (this.app.workspace.activeLeaf?.view?.getViewType?.() === VIEW_TYPE_FANGYU_MAP) {
          this.touchRecentNote(file.path);
        }
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        // 插件不改文件名，只是跟着 Obsidian 的 rename 走：成员表存的是路径，
        // 不重映射的话，笔记一改名就立刻跳出原图层、变成「未收纳」。
        this.remapLayerMembers(oldPath, file.path);
        this.remapRecentNotes(oldPath, file.path);
        void this.remapAtlasPaths(oldPath, file.path).finally(() => {
          this.index.scheduleRebuild(() => this.afterIndexChange());
        });
        // 演出 id 不重算：rename/move 显式走索引映射（只认 markdown，且开关开启）。
        if (
          this.settings.schemaV1 !== false &&
          file instanceof TFile &&
          file.path.toLowerCase().endsWith(".md")
        ) {
          this.enqueueShowTask(() => this.handleStoryRename(oldPath, file.path));
        }
      })
    );

    if (this.app.workspace.layoutReady) {
      await this.rebuildIndex();
    } else {
      this.app.workspace.onLayoutReady(() => void this.rebuildIndex());
    }
  }

  /** 底图模式变了：通知打开的视图重画 */
  async applyBasemap() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.applyBasemapMode();
    }
  }

  /** 跟随 Obsidian 的 rename：把 `layers[].members` 里的旧路径换成新路径。
   *  文件与文件夹改名都走这里（文件夹按前缀整体替换）。只改 settings，不改笔记正文，
   *  也不动演出 `p:` / `clip.id`——那两处如果对不上，由健康页报出来。 */
  private remapLayerMembers(oldPath: string, newPath: string): void {
    if (!oldPath || oldPath === newPath) return;
    const prefix = oldPath + "/";
    let changed = false;
    for (const l of this.settings.layers) {
      const members = l.members;
      if (!members?.length) continue;
      let hit = false;
      const next = members.map((m) => {
        if (m === oldPath) {
          hit = true;
          return newPath;
        }
        if (m.startsWith(prefix)) {
          hit = true;
          return newPath + "/" + m.slice(prefix.length);
        }
        return m;
      });
      if (hit) {
        l.members = Array.from(new Set(next));
        changed = true;
      }
    }
    if (!changed) return;
    void this.saveSettings();
    this.refreshViews();
  }

  private enqueueAtlas<T>(task: () => Promise<T>): Promise<T> {
    const run = this.atlasQueue.catch(() => undefined).then(task);
    this.atlasQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private atlasSettingsSig(): string {
    return JSON.stringify([
      this.settings.activeAtlasId,
      this.settings.activeScene,
      this.settings.browseScope,
      this.settings.browseScopeName,
    ]);
  }

  async rebuildIndex() {
    this.index.setEarthDataEnabled(this.settings.useEarthData === true);
    let stats = await this.index.rebuild({
      activeScene: this.settings.activeScene,
      browseScope: this.settings.browseScope,
      atlasId: this.settings.activeAtlasId,
    });
    if (await this.ensureAtlasForCurrentContext()) {
      stats = await this.index.rebuild({
        activeScene: this.settings.activeScene,
        browseScope: this.settings.browseScope,
        atlasId: this.settings.activeAtlasId,
      });
    }
    this.applyActiveAtlasVisual();
    this.afterIndexChange();
    return stats;
  }

  /** 浅复制一场演出的数据（轨道 / 区间 / 关键帧 / 章节）：素材仍引用原笔记。
   *  笔记由调用方创建——这里只负责 `方舆/演出/` 那一半。 */
  async duplicateShowData(fromPath: string, toPath: string, name: string): Promise<boolean> {
    const index = await loadShowIndex(this.app);
    if (!index) return false;
    const fromId = index.storyMap?.[normalizeStoryPath(fromPath)];
    if (!fromId) return false;
    const r = await duplicateShow(this.app, index, { fromId, storyPath: toPath, name });
    if (!r.ok && r.issue) console.warn("[fangyu] 复制演出失败：", r.issue.message);
    return r.ok;
  }

  /** 撤掉一场演出的数据（撤销复制用）；笔记由调用方移入回收站。 */
  async dropShowData(notePath: string): Promise<void> {
    const index = await loadShowIndex(this.app);
    if (!index) return;
    const id = index.storyMap?.[normalizeStoryPath(notePath)];
    if (!id) return;
    await dropShow(this.app, index, id);
  }

  /** 骨架导出到笔记层（`方舆/骨架/<图志>.md`）：换库/只用笔记备份时不丢。 */
  async exportRouteSkeletonsToNote(): Promise<void> {
    const atlasId = this.settings.activeAtlasId || SYSTEM_ATLAS_ID;
    const studio = routeStudioOf(this.settings);
    const dir = SKELETON_NOTE_DIR;
    const path = skeletonNotePath(atlasId);
    try {
      if (!(await this.app.vault.adapter.exists(dir))) await this.app.vault.adapter.mkdir(dir);
      await this.app.vault.adapter.write(path, skeletonNoteText(atlasId, studio));
      new Notice(`方舆：已导出 ${studio.skeletons.length} 条骨架 → ${path}`);
    } catch (e) {
      new Notice(`方舆：导出骨架失败\n${e instanceof Error ? e.message : String(e)}`, 8000);
    }
  }

  /** 从骨架笔记读回：同 id 覆盖、缺失补入；笔记里没有的保留不动。 */
  async importRouteSkeletonsFromNotes(): Promise<void> {
    const dir = SKELETON_NOTE_DIR;
    try {
      if (!(await this.app.vault.adapter.exists(dir))) {
        new Notice("方舆：还没有骨架笔记（先用「导出骨架到笔记」）");
        return;
      }
      const listing = await this.app.vault.adapter.list(dir);
      const files = listing.files.filter((p) => p.toLowerCase().endsWith(".md"));
      if (!files.length) {
        new Notice("方舆：骨架目录里没有 .md 文件");
        return;
      }
      let added = 0;
      let updated = 0;
      let touched = 0;
      for (const file of files) {
        const parsed = parseSkeletonNote(await this.app.vault.adapter.read(file));
        if (!parsed) continue;
        const target = studioForAtlas(this.settings, parsed.atlasId);
        const merged = mergeSkeletonNote(target, parsed.studio);
        replaceStudio(target, merged.studio);
        added += merged.added;
        updated += merged.updated;
        if (merged.added || merged.updated) touched++;
      }
      if (!touched) {
        new Notice("方舆：骨架笔记读回来了，但没有新内容");
        return;
      }
      await this.saveData(studioForSave(this.settings));
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
        const v = leaf.view;
        if (v instanceof FangyuMapView) {
          v.refreshRoutePanels();
        }
      }
      new Notice(`方舆：骨架已恢复 · 新增 ${added} / 更新 ${updated}`);
    } catch (e) {
      new Notice(`方舆：恢复骨架失败\n${e instanceof Error ? e.message : String(e)}`, 8000);
    }
  }

  /** 单条素材（骨架 / 皮肤 / 动画）加入或移出当前演出；可撤销。 */
  async toggleShowMaterial(key: string, on: boolean): Promise<boolean> {
    const story = this.settings.activeScene;
    if (!story) {
      new Notice("方舆：先点亮一场演出");
      return false;
    }
    if (this.settings.schemaV1 === false) {
      new Notice("方舆：演出数据（v1）关闭时轨道只读");
      return false;
    }
    const lanes = this.showLanesOf(story);
    if (!lanes) {
      new Notice("方舆：这一场还没有演出文件；先在演出台改一次轨道再试");
      return false;
    }
    const before = lanes.map((lane) => [...lane]);
    const next = on
      ? appendKeysToLanes(before, [key])
      : before.map((lane) => lane.filter((k) => k !== key));
    if (JSON.stringify(next) === JSON.stringify(before)) return true;
    const r = await this.writeStoryLanes(story, next);
    if (r !== "v1") {
      new Notice("方舆：写入演出文件失败（演出索引可能尚未就绪）");
      return false;
    }
    this.pushShowUndo(on ? "加入素材到本场" : "从本场移出素材", story, before, next);
    this.refreshViews();
    return true;
  }

  /** 把当前图志的全部骨架加入正在点亮的演出（写演出文件，可撤销）。 */
  async addRouteSkeletonsToShow(): Promise<void> {
    const story = this.settings.activeScene;
    if (!story) {
      new Notice("方舆：先点亮一场演出再加入骨架");
      return;
    }
    if (this.settings.schemaV1 === false) {
      new Notice("方舆：演出数据（v1）关闭时轨道只读，无法加入素材");
      return;
    }
    const studio = routeStudioOf(this.settings);
    if (!studio.skeletons.length) {
      new Notice("方舆：当前图志还没有骨架");
      return;
    }
    const lanes = this.showLanesOf(story);
    if (!lanes) {
      new Notice("方舆：这一场还没有演出文件；先在演出台改一次轨道再试");
      return;
    }
    const before = lanes.map((lane) => [...lane]);
    const next = appendKeysToLanes(before, studio.skeletons.flatMap((s) => routeMaterialKeysOf(studio, s)));
    const added = next.flat().length - before.flat().length;
    if (!added) {
      new Notice("方舆：骨架都已经在本场里");
      return;
    }
    const r = await this.writeStoryLanes(story, next);
    if (r !== "v1") {
      new Notice("方舆：写入演出文件失败（演出索引可能尚未就绪）");
      return;
    }
    this.pushShowUndo("把骨架加入本场", story, before, next);
    this.refreshViews();
    new Notice(`方舆：已把 ${added} 条骨架加入本场（演出谱面会出现新轨）`);
  }

  /** 从地图包（`.fangyu/manifest.json`）取最新一份的 routeStudio，合并进当前图志。
   *  只增不覆盖：id 冲突就换新 id，皮肤与动画跟着搬。 */
  async importPackedRouteStudio(): Promise<void> {
    const candidates = this.app.vault.getFiles().filter(
      (f) => f.path.includes(".fangyu/") && f.name === "manifest.json"
    );
    if (!candidates.length) {
      new Notice("方舆：库里没有找到 .fangyu 地图包");
      return;
    }
    candidates.sort((a, b) => (b.stat?.mtime ?? 0) - (a.stat?.mtime ?? 0));
    let packed: unknown = null;
    let picked = candidates[0];
    for (const f of candidates) {
      try {
        const mf = JSON.parse(await this.app.vault.adapter.read(f.path));
        if (mf?.routeStudio) {
          packed = mf.routeStudio;
          picked = f;
          break;
        }
      } catch {
        /* 坏包跳过 */
      }
    }
    if (!packed) {
      new Notice("方舆：找到地图包，但里面没有骨架数据");
      return;
    }
    const studio = routeStudioOf(this.settings);
    const merged = mergePackedStudio(studio, packed);
    replaceStudio(studio, merged.studio);
    await this.saveData(studioForSave(this.settings));
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) {
        v.refreshRoutePanels();
      }
    }
    new Notice(
      `方舆：从「${picked.path.split("/").slice(-2, -1)[0] ?? "包"}」导入 ${merged.added} 条骨架` +
        `${merged.renamed ? `（${merged.renamed} 条因 id 冲突已重命名）` : ""}`
    );
  }

  /** 旧目录 scope 的懒迁移：首次可见集就是默认成员；系统地球壹号始终存在。 */
  async ensureAtlasForCurrentContext(): Promise<boolean> {
    const before = this.atlasSettingsSig();
    const changed = await this.enqueueAtlas(() => this.ensureAtlasForCurrentContextUnlocked());
    if (this.atlasSettingsSig() !== before) await this.saveData(this.settings);
    return changed;
  }

  private async ensureAtlasForCurrentContextUnlocked(): Promise<boolean> {
    const doc = await readAtlasDoc(this.app);
    const scope = this.index.scope?.folder ?? this.settings.browseScope ?? "";
    const legacyVisual = this.visualFromSettings();

    if (!doc) {
      if (await this.app.vault.adapter.exists(ATLAS_PATH).catch(() => false)) return false;
      const next: AtlasDoc = {
        format: "fangyu-atlas/1",
        schema: 1,
        atlases: [],
      };
      ensureSystemAtlas(next, legacyVisual);
      let activeId = SYSTEM_ATLAS_ID;
      if (scope) {
        const legacy = seedAtlas(
          atlasIdForScope(scope),
          this.settings.browseScopeName || scope.split("/").pop() || "图志",
          scope,
          this.index.places.map((p) => p.path),
          this.index.routes.map((r) => r.bookPath ?? r.path),
          emptyAtlasVisual()
        );
        next.atlases.push(legacy);
        activeId = legacy.id;
      } else {
        this.settings.browseScope = "";
        this.settings.browseScopeName = SYSTEM_ATLAS_NAME;
      }
      if (!(await writeAtlasDoc(this.app, next))) return false;
      this.settings.activeAtlasId = activeId;
      return true;
    }

    let changed = ensureSystemAtlas(doc, legacyVisual);
    const legacySanguo = doc.atlases.find(isLegacySanguoAtlas);
    if (legacySanguo) {
      if (!(await this.backupAtlasFile())) return false;
      const merged = mergeLegacySanguoAtlas(doc);
      if (merged) {
        changed = true;
        if (this.settings.activeAtlasId === merged.legacyId) {
          this.settings.activeAtlasId = SYSTEM_ATLAS_ID;
          this.settings.activeScene = "";
          this.settings.browseScope = "";
          this.settings.browseScopeName = SYSTEM_ATLAS_NAME;
        }
      }
    }

    const current = doc.atlases.find((a) => a.id === this.settings.activeAtlasId) ?? null;
    if (current && !current.visual) {
      current.visual = current.id === SYSTEM_ATLAS_ID ? legacyVisual : emptyAtlasVisual();
      changed = true;
    }
    if (current?.membershipReady) {
      if (changed && !(await writeAtlasDoc(this.app, doc))) return false;
      return changed;
    }

    if (!current && !scope) {
      this.settings.activeAtlasId = SYSTEM_ATLAS_ID;
      this.settings.browseScope = "";
      this.settings.browseScopeName = SYSTEM_ATLAS_NAME;
      if (changed && !(await writeAtlasDoc(this.app, doc))) return false;
      return true;
    }

    const matched = doc.atlases.find((a) => (a.legacyScope ?? "") === scope) ?? null;
    if (matched && !matched.visual) {
      matched.visual = matched.id === SYSTEM_ATLAS_ID ? legacyVisual : emptyAtlasVisual();
      changed = true;
    }
    if (matched?.membershipReady) {
      this.settings.activeAtlasId = matched.id;
      if (changed && !(await writeAtlasDoc(this.app, doc))) return false;
      return true;
    }

    const atlas = matched ?? seedAtlas(
      atlasIdForScope(scope),
      this.settings.browseScopeName || scope.split("/").pop() || "图志",
      scope,
      [],
      [],
      emptyAtlasVisual()
    );
    atlas.placePaths = [...new Set([...atlas.placePaths, ...this.index.places.map((p) => p.path)])].sort();
    atlas.routePaths = [...new Set([...atlas.routePaths, ...this.index.routes.map((r) => r.bookPath ?? r.path)])].sort();
    atlas.membershipReady = true;
    atlas.defaultFolder = scope;
    atlas.legacyScope = scope;
    if (!matched) doc.atlases.push(atlas);
    if (!(await writeAtlasDoc(this.app, doc))) return false;
    this.settings.activeAtlasId = atlas.id;
    return true;
  }

  async addAtlasMember(kind: AtlasMemberKind, path: string): Promise<boolean> {
    const before = this.atlasSettingsSig();
    const result = await this.enqueueAtlas(async () => {
      await this.ensureAtlasForCurrentContextUnlocked();
      return addAtlasMemberToDoc(this.app, this.settings.activeAtlasId ?? "", kind, path);
    });
    if (this.atlasSettingsSig() !== before) await this.saveData(this.settings);
    return result;
  }

  async listAtlases(): Promise<AtlasEntry[]> {
    await this.atlasQueue.catch(() => undefined);
    return (await readAtlasDoc(this.app))?.atlases ?? [];
  }

  async createAtlas(name: string, imagePath: string, scopePaths: string[], folder: string): Promise<boolean> {
    const cleanName = name.trim();
    if (!cleanName || !imagePath.trim()) return false;
    const scope = folder.trim().replace(/^\/+|\/+$/g, "");
    const id = newAtlasId();
    const image = await copyAtlasImage(this.app, id, imagePath);
    if (!image) return false;
    const ok = await this.enqueueAtlas(async () => {
      const doc = await readAtlasDoc(this.app);
      if (!doc && (await this.app.vault.adapter.exists(ATLAS_PATH).catch(() => false))) return false;
      const next = doc ?? { format: "fangyu-atlas/1" as const, schema: 1 as const, atlases: [] };
      ensureSystemAtlas(next, this.visualFromSettings());
      if (next.atlases.some((a) => a.name === cleanName)) return false;
      const atlas = createAtlasEntry(cleanName, scope, id, emptyAtlasVisual(), scopePaths, image);
      next.atlases.push(atlas);
      return writeAtlasDoc(this.app, next);
    });
    if (!ok) return false;
    this.settings.activeAtlasId = id;
    this.settings.activeScene = "";
    this.settings.browseScope = scope;
    this.settings.browseScopeName = cleanName;
    this.setActFocus(null);
    await this.saveData(this.settings);
    await this.rebuildIndex();
    this.refreshViews();
    return true;
  }

  async updateAtlas(
    id: string,
    name: string,
    imagePath: string,
    scopePaths: string[] | undefined,
    folder: string
  ): Promise<boolean> {
    if (id === SYSTEM_ATLAS_ID) return false;
    const cleanName = name.trim();
    if (!cleanName) return false;
    const ok = await this.enqueueAtlas(async () => {
      const doc = await readAtlasDoc(this.app);
      const atlas = doc?.atlases.find((a) => a.id === id);
      if (!doc || !atlas) return false;
      if (doc.atlases.some((a) => a.id !== id && a.name === cleanName)) return false;
      let image: import("./store/atlasStore").AtlasImage | undefined = atlas.image;
      if (imagePath.trim() && imagePath !== image?.path) {
        const copied = await copyAtlasImage(this.app, id, imagePath);
        if (!copied) return false;
        image = copied;
      }
      if (!image) return false;
      atlas.name = cleanName;
      if (scopePaths !== undefined) {
        atlas.scopePaths = [...new Set(scopePaths.map((p) => p.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "")).filter(Boolean))].sort();
      }
      atlas.defaultFolder = folder.trim().replace(/^\/+|\/+$/g, "");
      atlas.legacyScope = atlas.defaultFolder;
      atlas.image = image;
      return writeAtlasDoc(this.app, doc);
    });
    if (!ok) return false;
    if (this.settings.activeAtlasId === id) {
      this.settings.browseScope = folder.trim().replace(/^\/+|\/+$/g, "");
      this.settings.browseScopeName = cleanName;
      await this.saveData(this.settings);
      await this.rebuildIndex();
      this.refreshViews();
    }
    return true;
  }

  async deleteAtlas(id: string): Promise<boolean> {
    if (id === SYSTEM_ATLAS_ID) return false;
    const ok = await this.enqueueAtlas(async () => {
      const doc = await readAtlasDoc(this.app);
      const atlas = doc?.atlases.find((a) => a.id === id);
      if (!doc || !atlas) return false;
      if (!(await this.backupAtlasFile())) return false;
      doc.atlases = doc.atlases.filter((a) => a.id !== id);
      return writeAtlasDoc(this.app, doc);
    });
    if (!ok) return false;
    if (this.settings.activeAtlasId === id) {
      this.settings.activeAtlasId = SYSTEM_ATLAS_ID;
      this.settings.activeScene = "";
      this.settings.browseScope = "";
      this.settings.browseScopeName = SYSTEM_ATLAS_NAME;
      this.setActFocus(null);
      await this.saveData(this.settings);
      await this.rebuildIndex();
      this.refreshViews();
    }
    return true;
  }

  async switchAtlas(id: string): Promise<boolean> {
    await this.atlasQueue.catch(() => undefined);
    const atlas = (await readAtlasDoc(this.app))?.atlases.find((a) => a.id === id);
    if (!atlas) return false;
    this.settings.activeAtlasId = atlas.id;
    this.settings.activeScene = "";
    this.settings.browseScope = atlas.defaultFolder ?? atlas.legacyScope ?? "";
    this.settings.browseScopeName = atlas.name;
    this.setActFocus(null);
    await this.saveData(this.settings);
    await this.rebuildIndex();
    this.refreshViews();
    return true;
  }

  private async remapAtlasPaths(oldPath: string, newPath: string): Promise<void> {
    await this.enqueueAtlas(async () => {
      const doc = await readAtlasDoc(this.app);
      if (!doc || !remapAtlasDocPaths(doc, oldPath, newPath)) return;
      await writeAtlasDoc(this.app, doc);
    });
  }

  /** 一键恢复最近一次批量写入留底；恢复前当前内容也会留底。 */
  async restoreLatestNoteBackup(): Promise<void> {
    const list = await listNoteBackups(this.app);
    const entry = list.find((x) => x.manifest.label !== "恢复前留底") ?? list[0];
    if (!entry) {
      new Notice("方舆：还没有批量写入备份");
      return;
    }
    const when = entry.manifest.at.replace("T", " ").slice(0, 19);
    if (
      !window.confirm(
        `确定恢复「${entry.manifest.label}」（${when}，${entry.manifest.files.length} 篇）？\n恢复前当前内容会先留底。`
      )
    ) {
      return;
    }
    const r = await restoreNoteBackup(this.app, entry);
    new Notice(r.message, 12000);
    if (r.written) await this.rebuildIndex();
  }

  /** 图数据扶正：把索引里有、earth.yaml 里没有的标点补进去。
   *  只增不改：已有字段一律不动；一篇笔记多个点跳过（earth 的 note 是唯一键）。 */
  async fillMissingEarthPoints(): Promise<void> {
    if (this.settings.useEarthData !== true) {
      new Notice("方舆：图数据模式已关闭，未执行补点");
      return;
    }
    const snap = await readEarthSnapshot(this.app);
    if (!snap) {
      new Notice("方舆：找不到 方舆/earth.yaml，未执行补点");
      return;
    }
    const doc = parseEarthBody(snap.text);
    const points = Array.isArray(doc.points) ? doc.points : [];
    const existingNotes = new Set(
      points
        .map((p) => (typeof p?.note === "string" ? p.note.replace(/\\/g, "/") : ""))
        .filter(Boolean)
    );
    const ids = points.map((p) => (typeof p?.id === "string" ? p.id : "")).filter(Boolean);

    const byPath = new Map<string, Place[]>();
    for (const p of this.index.places) {
      if (p.world) continue; // 图片世界的百分比坐标不属于地球图数据
      const key = p.path.replace(/\\/g, "/");
      const list = byPath.get(key) ?? [];
      list.push(p);
      byPath.set(key, list);
    }

    const adds: ReturnType<typeof earthPointFromPlace>[] = [];
    let multi = 0;
    for (const [path, list] of byPath) {
      if (list.length > 1) {
        multi++;
        continue;
      }
      if (existingNotes.has(path)) continue;
      const point = earthPointFromPlace(list[0], ids);
      ids.push(point.id);
      adds.push(point);
    }

    if (!adds.length) {
      new Notice(
        `方舆：没有需要补的标点${multi ? `；${multi} 篇多地点笔记继续读笔记` : ""}`,
        8000
      );
      return;
    }

    const result = await appendEarthPoints(this.app, adds, snap);
    if (!result?.wrote) {
      new Notice("方舆：补点失败，图数据未改动", 8000);
      return;
    }
    const after = await readEarthSnapshot(this.app);
    this.index.earthSnapshot = after;
    if (after) {
      const beforeText = snap.text;
      const afterText = after.text;
      this.history.pushGeneric({
        kind: "generic",
        label: `图数据补 ${result.addedIds.length} 个点`,
        at: Date.now(),
        undo: async () => {
          await this.app.vault.adapter.write(EARTH_PATH, beforeText);
          this.index.earthSnapshot = await readEarthSnapshot(this.app);
          await this.rebuildIndex();
        },
        redo: async () => {
          await this.app.vault.adapter.write(EARTH_PATH, afterText);
          this.index.earthSnapshot = await readEarthSnapshot(this.app);
          await this.rebuildIndex();
        },
      });
    }
    await this.rebuildIndex();
    new Notice(
      `方舆：已补 ${result.addedIds.length} 个点${multi ? `；${multi} 篇多地点笔记继续读笔记` : ""}` +
        (result.issues.length ? `；${result.issues.length} 条未补（${result.issues[0]}）` : ""),
      10000
    );
  }

  /** 每次索引重建后：刷新视图 + 体检演出数据（首次迁移也在这里发生）。 */
  private afterIndexChange(): void {
    this.applyActiveAtlasVisual();
    this.refreshViews();
    this.syncExistNotice();
    this.announceEarthIssues();
    this.announceEarthMultiPoint();
    void this.syncShowData();
  }

  /** 一篇笔记多个点：earth 的 note 是唯一键，这些点只能继续读笔记；同一批只提示一次。 */
  private earthMultiPointSig = "";
  private announceEarthMultiPoint(): void {
    const notes = this.index.earthMultiPointNotes;
    if (!notes.length) {
      this.earthMultiPointSig = "";
      return;
    }
    const sig = notes.slice().sort().join("|");
    if (sig === this.earthMultiPointSig) return;
    this.earthMultiPointSig = sig;
    new Notice(
      `方舆：${notes.length} 篇笔记有多个点，图数据一个笔记只能放一个点；这些点继续读笔记，不会被图数据覆盖。`,
      12000
    );
  }

  /** 图数据校验失败时提示一次（同一批问题只提示一次，修好后重置）。
   *  与 syncExistNotice 的 existGate 同一思路：不在每次重建索引时刷屏。 */
  private earthIssueSig = "";
  private announceEarthIssues(): void {
    const errors = this.index.earthIssues.filter((i) => i.level === "error");
    if (!errors.length) {
      this.earthIssueSig = "";
      return;
    }
    const sig = errors.map((i) => `${i.path}|${i.message}`).join(";");
    if (sig === this.earthIssueSig) return;
    this.earthIssueSig = sig;
    const first = errors[0];
    const where = first.index ? `第 ${first.index} 个点（${first.path}）` : first.path;
    new Notice(
      `方舆：图数据有 ${errors.length} 处问题，已回退到笔记索引 —— ${where}：${first.message}`,
      12000
    );
  }

  /** 演出数据同步（`方舆/演出/`）：首次迁移，之后只体检并刷新状态栏。
   *  串行执行，失败停在原地不覆盖已有索引。开关关闭时什么都不写。 */
  syncShowData(): Promise<void> {
    return this.enqueueShowTask(async () => {
      if (this.settings.schemaV1 === false) {
        this.showIndex = null;
        this.showIssues = [];
        // 关闭状态下仍只读地扫一遍演出文件：只用于「是否还有 v1 记录」的告警、
        // 轨道只读判定和反向写回清单。这里不写任何文件。
        this.showRuntime = await loadShowRuntime(this.app);
        this.showRuntimeSig = "";
        this.renderShowStatus();
        return;
      }
      // 未激活包（`*.fangyu` 里的打包副本）不算故事：否则打包产物会被反复报「疑似孤儿」，
      // 首次迁移时还会被当成新演出重复导入。当前激活的包 inactive=false，照常参与。
      const sceneNotes = this.index.sceneNotes
        .filter((s) => !s.inactive)
        .map((s) => ({ path: s.path, name: s.name }));
      try {
        const result = await ensureShowData({
          app: this.app,
          sceneNotes,
          settingsOrder: this.settings.showOrder,
        });
        this.showIndex = result.index;
        this.showIssues = result.issues;
        await this.reloadShowRuntime();
      } catch (e) {
        // 索引解析失败或写盘失败：不重建、不覆盖，保留旧数据让用户决定。
        this.showIndex = null;
        this.showIssues = [
          {
            code: "invalid-index",
            severity: "error",
            message: `演出数据同步中止：${e instanceof Error ? e.message : String(e)}`,
          },
        ];
      }
      this.renderShowStatus();
    });
  }

  /** 重读 `方舆/演出/`；轨道/顺序真变了才重绘视图（元数据变更很频繁，不能每次都多刷一遍）。 */
  private async reloadShowRuntime(): Promise<void> {
    const runtime = await loadShowRuntime(this.app);
    this.showRuntime = runtime;
    const sig = JSON.stringify({
      order: runtime.orderPaths,
      lanes: Array.from(runtime.byPath, ([path, show]) => [path, showLaneKeys(show)]),
      ranges: Array.from(runtime.byPath, ([path, show]) => [path, Array.from(showClipRanges(show))]),
    });
    if (sig !== this.showRuntimeSig) {
      this.showRuntimeSig = sig;
      this.refreshViews();
    }
  }

  /** 同步读 v1 轨道；null = 没有 v1 记录，调用方回退读演出笔记 `轨道:`。 */
  showLanesOf(storyPath: string): string[][] | null {
    if (this.settings.schemaV1 === false || !storyPath) return null;
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return show ? showLaneKeys(show) : null;
  }

  /** 插件目录的绝对路径：manifest.dir 是相对库的，fs 需要绝对路径。 */
  private audioBaseDir(): string {
    const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
    const base = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    const dir = this.manifest.dir ?? `\.obsidian/plugins/${this.manifest.id}`;
    return base ? `${base}/${dir}`.replace(/\\/g, "/") : dir;
  }

  /** 写演出类型（`extensions.type`）；右键菜单改类型走这里。 */
  async writeStoryType(storyPath: string, type: string): Promise<boolean> {
    const from = normalizeStoryPath(storyPath);
    const r = await this.enqueueShowTask(async () => {
      const index = this.showRuntime.index ?? this.showIndex;
      if (!index) return { ok: false, issue: undefined as IndexIssue | undefined };
      const res = await writeShowType(this.app, index, from, type);
      if (res.show) this.showRuntime.byPath.set(from, res.show);
      return res;
    });
    if (!r.ok) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.refreshViews();
    return true;
  }

  /** 本场音效（`extensions.sounds`）；没演出或没写就是空表。 */
  showSoundsOf(storyPath: string): ShowSoundV1[] {
    if (!storyPath) return [];
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return showSoundsOfStore(show);
  }

  /** 演出类型（`extensions.type`）。 */
  showTypeOf(storyPath: string): string {
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    const t = show?.extensions?.type;
    return typeof t === "string" ? t : "";
  }

  /** 写本场音效；成功后就地更新运行时缓存。 */
  async writeStorySounds(storyPath: string, sounds: ShowSoundV1[]): Promise<boolean> {
    const from = normalizeStoryPath(storyPath);
    const r = await this.enqueueShowTask(async () => {
      const index = this.showRuntime.index ?? this.showIndex;
      if (!index) return { ok: false, issue: undefined as IndexIssue | undefined };
      const res = await writeShowSounds(this.app, index, from, sounds);
      if (res.show) this.showRuntime.byPath.set(from, res.show);
      return res;
    });
    if (!r.ok) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.refreshViews();
    return true;
  }

  /** v1 索引里的演出册名次；null = 该故事没在 v1 索引里（按路径兜底排序）。 */
  showRankOf(storyPath: string): number | null {
    if (this.settings.schemaV1 === false) return null;
    const i = this.showRuntime.orderPaths.indexOf(normalizeStoryPath(storyPath));
    return i < 0 ? null : i;
  }

  /** 轨道读取落点：该故事已有 v1 演出文件 → "v1"；否则 "legacy"（演出笔记 `轨道:` 只读回退）。
   *  写入不再看这个返回值：`writeStoryLanes` 在 v1 开启时会显式登记缺失的演出，再写 `方舆/演出/`。 */
  showLaneTarget(storyPath: string): "v1" | "legacy" {
    if (this.settings.schemaV1 === false || !storyPath) return "legacy";
    return this.showRuntime.byPath.has(normalizeStoryPath(storyPath)) ? "v1" : "legacy";
  }

  /** 只读：v1 演出全表（属性面板的引用反查用；v1 关闭时为空，不回退旧格式）。 */
  allShows(): ShowV1[] {
    if (this.settings.schemaV1 === false) return [];
    return Array.from(this.showRuntime.byPath.values());
  }

  /** 把轨道写进演出文件；成功后就地更新内存缓存，地图/谱面下一次 refresh 立即读到。
   *  这是轨道的**唯一写路径**：v1 开启时，缺失演出映射会先显式登记再写；v1 关闭时只读，不写笔记。 */
  async writeStoryLanes(storyPath: string, lanes: string[][]): Promise<"v1" | "legacy" | "failed"> {
    if (this.settings.schemaV1 === false || !storyPath) return "legacy";
    const from = normalizeStoryPath(storyPath);
    const r = await this.enqueueShowTask(async () => {
      let index = this.showRuntime.index ?? this.showIndex;
      if (!index) {
        return {
          ok: false,
          issue: {
            code: "mapping-missing" as const,
            severity: "warning" as const,
            message: "演出索引尚未就绪，轨道没有写入（稍后重试）",
            storyPath: from,
          },
        };
      }
      // 显式编辑触发登记：新建/复制/旧的孤儿故事也能落到唯一写路径。
      if (!(index.storyMap ?? {})[from]) {
        const f = this.app.vault.getAbstractFileByPath(storyPath);
        const frontmatter = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter ?? {} : {};
        const a = await adoptStory(this.app, index, {
          storyPath: from,
          name: f instanceof TFile ? f.basename : "",
          frontmatter,
        });
        if (!a.ok || !a.index) return { ok: false, issue: a.issue };
        index = a.index;
        this.showIndex = index;
      }
      this.showIndex = index;
      return writeShowLanes(this.app, index, storyPath, lanes);
    });
    if (!r.ok || !r.show) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return "failed";
    }
    this.showRuntime = {
      ...this.showRuntime,
      index: this.showIndex,
      byPath: new Map(this.showRuntime.byPath).set(normalizeStoryPath(storyPath), r.show),
    };
    this.showRuntimeSig = "";
    return "v1";
  }

  /** 撤销/重做写回轨道：失败时明确提示，成功后刷新视图。
   *  与 `pushShowUndo` 的 restore 共用，避免两条路径的提示口径分叉。 */
  async restoreShowLanes(storyPath: string, lanes: string[][]): Promise<void> {
    const r = await this.writeStoryLanes(storyPath, lanes);
    if (r !== "v1") new Notice("方舆：撤销未能写回演出文件（演出数据可能已关闭）");
    this.refreshViews();
  }

  /** 本场片段显式覆盖过的区间（key → range）；没有覆盖的片段不在里面。 */
  showClipRangesOf(storyPath: string): Map<string, RangeV1> {
    if (this.settings.schemaV1 === false || !storyPath) return new Map();
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return show ? showClipRanges(show) : new Map();
  }

  /** 本场开了时间差分虚影的片段 key（`extensions.ghost`）。 */
  showClipGhostsOf(storyPath: string): Set<string> {
    if (this.settings.schemaV1 === false || !storyPath) return new Set();
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return show ? showClipGhosts(show) : new Set();
  }

  /** 本场片段自己的显隐；不读图层面板的 hidden / rowHidden。 */
  showClipHiddenOf(storyPath: string): Record<string, boolean> {
    if (this.settings.schemaV1 === false || !storyPath) return {};
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return show ? showClipHidden(show) : {};
  }

  showClipKeyframesOf(storyPath: string): Record<string, ClipKeyframeV1[]> {
    if (this.settings.schemaV1 === false || !storyPath) return {};
    const show = this.showRuntime.byPath.get(normalizeStoryPath(storyPath));
    return show ? showClipKeyframes(show) : {};
  }

  /** 只写某片段的时间差分开关；不动 range / 轨序。 */
  async writeStoryClipGhost(storyPath: string, key: string, on: boolean): Promise<boolean> {
    if (this.showLaneTarget(storyPath) !== "v1") return false;
    const index = this.showRuntime.index ?? this.showIndex;
    if (!index) return false;
    const r = await this.enqueueShowTask(() => writeShowClipGhost(this.app, index, storyPath, key, on));
    if (!r.ok || !r.show) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.showRuntime = {
      ...this.showRuntime,
      index,
      byPath: new Map(this.showRuntime.byPath).set(normalizeStoryPath(storyPath), r.show),
    };
    this.showRuntimeSig = "";
    this.refreshViews();
    return true;
  }

  /** 只写本场片段的显隐；不动轨序 / 区间 / 其他扩展字段。 */
  async writeStoryClipHidden(storyPath: string, key: string, on: boolean): Promise<boolean> {
    if (this.showLaneTarget(storyPath) !== "v1") return false;
    const index = this.showRuntime.index ?? this.showIndex;
    if (!index) return false;
    const r = await this.enqueueShowTask(() => writeShowClipHidden(this.app, index, storyPath, key, on));
    if (!r.ok || !r.show) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.showRuntime = {
      ...this.showRuntime,
      index,
      byPath: new Map(this.showRuntime.byPath).set(normalizeStoryPath(storyPath), r.show),
    };
    this.showRuntimeSig = "";
    this.refreshViews();
    return true;
  }

  /** 只写片段区间，不动轨序；`null` = 恢复跟随素材笔记。 */
  async writeStoryClipRange(storyPath: string, key: string, range: RangeV1 | null): Promise<boolean> {
    if (this.showLaneTarget(storyPath) !== "v1") return false;
    const index = this.showRuntime.index ?? this.showIndex;
    if (!index) return false;
    const patch: Record<string, RangeV1 | null> = {};
    patch[key] = clipRangeOf(range?.start ?? null, range?.end ?? null, !!range?.fuzzyStart, !!range?.fuzzyEnd);
    const r = await this.enqueueShowTask(() => writeShowClipRanges(this.app, index, storyPath, patch));
    if (!r.ok || !r.show) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.showRuntime = {
      ...this.showRuntime,
      index,
      byPath: new Map(this.showRuntime.byPath).set(normalizeStoryPath(storyPath), r.show),
    };
    this.showRuntimeSig = "";
    return true;
  }

  async restoreStoryClipRange(storyPath: string, key: string, range: RangeV1 | null): Promise<void> {
    if (!(await this.writeStoryClipRange(storyPath, key, range))) {
      new Notice("方舆：撤销未能写回片段区间（演出数据可能已关闭）");
    }
    this.refreshViews();
  }

  /** 记一笔「改片段区间」的撤销项：只存一个片段的改前改后，不重写整场轨道。 */
  pushClipRangeUndo(
    label: string,
    storyPath: string,
    key: string,
    before: RangeV1 | null,
    after: RangeV1 | null
  ): void {
    const norm = (r: RangeV1 | null) =>
      JSON.stringify([r?.start ?? null, r?.end ?? null, !!r?.fuzzyStart, !!r?.fuzzyEnd]);
    if (norm(before) === norm(after)) return;
    const path = normalizeStoryPath(storyPath);
    this.history.pushGeneric({
      kind: "generic",
      label,
      at: Date.now(),
      undo: () => this.restoreStoryClipRange(path, key, before),
      redo: () => this.restoreStoryClipRange(path, key, after),
    });
  }

  /** 只写本场某片段的关键帧（`ClipV1.keyframes`）；v1 未开时返回 false。 */
  async writeStoryClipKeyframes(storyPath: string, key: string, frames: ClipKeyframeV1[]): Promise<boolean> {
    const before = this.showClipKeyframesOf(storyPath)[key] ?? [];
    const same = JSON.stringify(before.map((f) => f.at)) === JSON.stringify(frames.map((f) => f.at));
    const ok = await this.applyStoryClipKeyframes(storyPath, key, frames);
    if (ok && !same) {
      this.history.pushGeneric({
        kind: "generic",
        label: "改片段关键帧",
        at: Date.now(),
        undo: async () => { await this.applyStoryClipKeyframes(storyPath, key, before); },
        redo: async () => { await this.applyStoryClipKeyframes(storyPath, key, frames); },
      });
    }
    return ok;
  }

  /** 真写盘；不记撤销，供上面的包装与 undo/redo 复用。 */
  private async applyStoryClipKeyframes(storyPath: string, key: string, frames: ClipKeyframeV1[]): Promise<boolean> {
    if (this.showLaneTarget(storyPath) !== "v1") return false;
    const index = this.showRuntime.index ?? this.showIndex;
    if (!index) return false;
    const r = await this.enqueueShowTask(() => writeShowClipKeyframes(this.app, index, storyPath, key, frames));
    if (!r.ok || !r.show) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.showRuntime = {
      ...this.showRuntime,
      index,
      byPath: new Map(this.showRuntime.byPath).set(normalizeStoryPath(storyPath), r.show),
    };
    this.showRuntimeSig = "";
    this.keyframeRevNum++;
    this.refreshViews();
    return true;
  }

  /** 一次性迁移：把本场各标点笔记里的 `关键帧:` 写进对应片段。
   *  只处理还没有片段帧的片段；素材笔记本身不改。 */
  async migratePlaceKeysToClips(): Promise<void> {
    const story = this.settings.activeScene;
    if (!story || this.showLaneTarget(story) !== "v1") {
      new Notice("先点亮一场启用了演出数据的演出");
      return;
    }
    const show = this.showRuntime.byPath.get(normalizeStoryPath(story));
    if (!show) { new Notice("找不到本场演出数据"); return; }
    let moved = 0;
    let skipped = 0;
    for (const lane of show.lanes) {
      for (const clip of lane.clips) {
        const key = String(clip.key);
        if (!key.startsWith("p:")) continue;
        if (clip.keyframes?.length) { skipped++; continue; }
        const place = this.index.places.find((p) => "p:" + p.id === key);
        if (!place?.keys?.length) continue;
        const s = clip.range?.start ?? place.start ?? 0;
        const e = clip.range?.end ?? place.end ?? s + 1;
        const frames = fromClipKeys(
          place.keys.map((k) => ({ t: k.t, ease: k.ease, props: { ...(k.props ?? {}) } as Record<string, number> })),
          s,
          e
        );
        if (await this.writeStoryClipKeyframes(story, key, frames)) moved++;
      }
    }
    new Notice(`已迁移 ${moved} 个标点的关键帧到本场片段${skipped ? `，跳过 ${skipped} 个已有片段帧` : ""}`);
  }

  /** 一次性迁移：老路线笔记 → 当前图志的线（骨架 + 皮肤段 + 战事事件表）。
   *  不删改笔记；先写一份完整备份到插件目录，转过的路线记在骨架上不重复转。 */
  async migrateRoutesToSkeletons(): Promise<void> {
    // 老路线已停用（ROUTES_RETIRED），`index.routes` 恒为空；
    // 迁移要读解析结果的全量快照 `allRoutes`，否则停用后就没法把旧数据搬过来了。
    const source = this.index.allRoutes?.length ? this.index.allRoutes : this.index.routes;
    if (!source.length) { new Notice("方舆：库里没有可迁移的路线"); return; }
    const studio = routeStudioOf(this.settings);
    const migrated = new Set(studio.skeletons.map((s) => s.migratedFrom).filter(Boolean));
    const pending = source.filter((r) => !migrated.has(r.path));
    if (!pending.length) { new Notice("方舆：路线都已经迁移过"); return; }
    const before = cloneStudio(studio);
    // 备份到库内数据目录（与图志备份同一处）；插件目录部署时会被覆盖，不能放那
    const backupDir = ".fangyu-data/备份";
    try {
      if (!(await this.app.vault.adapter.exists(backupDir))) await this.app.vault.adapter.mkdir(backupDir);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      await this.app.vault.adapter.write(
        `${backupDir}/route-studio-before-migrate-${stamp}.json`,
        JSON.stringify(before, null, 2)
      );
    } catch (e) {
      new Notice(`方舆：备份失败，已中止迁移（${e instanceof Error ? e.message : String(e)}）`, 8000);
      return;
    }
    const layerByName = new Map(this.settings.layers.map((l) => [l.name, l.id]));
    let added = 0;
    let unresolvedTotal = 0;
    for (const r of pending) {
      const res = routeToSkeleton(r, r.layer ? layerByName.get(r.layer) ?? undefined : undefined, this.index.places);
      res.skeleton.migratedFrom = r.path;
      studio.skeletons.push(res.skeleton);
      studio.skins[res.skeleton.id] = res.skins;
      studio.anims[res.skeleton.id] = [];
      if (res.engagements.length) (studio.engagements ??= {})[res.skeleton.id] = res.engagements;
      unresolvedTotal += res.unresolved.length;
      added++;
    }
    await this.saveData(studioForSave(this.settings));
    for (const leaf of this.app.workspace.getLeavesOfType("fangyu-map-view")) {
      (leaf.view as any).refreshRoutePanels?.();
    }
    new Notice(
      `方舆：已迁移 ${added} 条路线为线${unresolvedTotal ? `，${unresolvedTotal} 个站名未匹配（已标缺失，原文未动）` : ""}；备份在插件目录 backups/`,
      9000
    );
  }

  /** 测试素材：在当前图志生成一条示范线（骨架 + 两条皮肤 + 一段动画）。
   *  锚点优先取库里前三个有坐标的标点；一个都没有就围绕地图中心造三个点。
   *  只写 `settings.routeStudio`，不碰任何笔记；可反复运行，每次追加一条。
   *  用途：老路线停用后，验证「骨架是本体、皮肤和动画叠上去」这条新链路。 */
  seedSkeletonDemo(): void {
    const studio = routeStudioOf(this.settings);
    const use = this.index.places.filter((p) => isFinite(p.gLat) && isFinite(p.gLng)).slice(0, 3);
    const center = { lng: this.settings.center?.lng ?? 112, lat: this.settings.center?.lat ?? 32 };
    const geo = use.length >= 2
      ? use.map((p) => ({ lng: p.gLng, lat: p.gLat }))
      : [
          { lng: center.lng - 2, lat: center.lat - 1 },
          { lng: center.lng, lat: center.lat + 0.8 },
          { lng: center.lng + 2, lat: center.lat - 1 },
        ];
    const id = newSkeletonId();
    const from = use[0];
    const to = use[use.length - 1];
    const sk = newRouteSkeleton({
      id,
      fromId: from?.id ?? "",
      toId: to?.id ?? "",
      fromName: from ? from.label || from.title : "起点",
      toName: to ? to.label || to.title : "终点",
      presetId: "smooth",
      points: geo,
      createdAt: Date.now(),
      viaIds: use.length >= 3 ? [use[1].id] : [],
      layerId: this.settings.layers[0]?.id,
    });
    studio.skeletons.push(sk);
    studio.skins[id] = [
      {
        id: `${id}_skin1`, name: "主线", color: "#1b3fa0", width: 3, opacity: 1,
        dash: "solid", on: true, arrow: "end", taper: 0.35, casing: 2,
      },
      {
        id: `${id}_skin2`, name: "虚线影", color: "#b04a35", width: 1.4, opacity: 0.85,
        dash: "dashed", on: true,
      },
    ];
    studio.anims[id] = [{ id: `${id}_anim1`, mode: "grow", from: 1900, to: 1912 }];
    studio.activeSkeleton = id;
    void this.saveData(studioForSave(this.settings));
    for (const leaf of this.app.workspace.getLeavesOfType("fangyu-map-view")) {
      (leaf.view as any).refreshRoutePanels?.();
    }
    new Notice(`方舆：已生成测试线「${sk.name}」（2 皮肤 · 1 动画，锚点 ${geo.length} 个）`, 6000);
  }

  /** 打包用：当前故事里被片段覆盖的素材笔记 → 有效 `存在:` 写法（只改包内副本）。 */
  activeOverrideField(notePath: string): string | null {
    const story = this.settings.activeScene;
    if (!story) return null;
    const ranges = this.showClipRangesOf(story);
    if (!ranges.size) return null;
    const place = this.index.places.find((p) => p.path === notePath);
    const route = place ? null : this.index.routes.find((r) => r.path === notePath || r.bookPath === notePath);
    const key = place ? `p:${place.id}` : route ? `r:${route.path}` : `r:${notePath}`;
    const range = ranges.get(key);
    if (!range || range.start == null) return null;
    // 多段生命：片段与生命期各段取交集；交集为空就不折算——返回 null 让打包保留原笔记，
    // 由体检另报「片段整段落在空档」。
    if (place && isMultiLife(place)) {
      const eff = effectiveSpans(spansOf(place), range);
      if (!eff.length) return null;
      return formatSpansField(eff);
    }
    const end = range.end == null ? range.start : range.end;
    return fmtInterval(range.start, end);
  }

  /** 演出册拖动顺序：写索引 `showOrder`（v1 开启时），旧 settings.showOrder 仍由视图侧同步保留。 */
  async saveShowOrder(paths: string[]): Promise<boolean> {
    if (this.settings.schemaV1 === false) return false;
    const index = this.showRuntime.index ?? this.showIndex;
    if (!index) return false;
    // 先乐观把新顺序放进内存：拖动结束的那次重绘不该看到旧序。
    const ids = paths
      .map((p) => (index.storyMap ?? {})[normalizeStoryPath(p)])
      .filter((id): id is string => !!id);
    const optimistic: ShowIndexV1 = {
      ...index,
      showOrder: [...ids, ...index.showOrder.filter((id) => !ids.includes(id))],
    };
    this.showRuntime = { ...this.showRuntime, index: optimistic, orderPaths: this.orderPathsOf(optimistic) };
    const r = await this.enqueueShowTask(() => writeShowOrder(this.app, index, paths));
    if (!r.ok || !r.index) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return false;
    }
    this.showIndex = r.index;
    this.showRuntime = { ...this.showRuntime, index: r.index, orderPaths: this.orderPathsOf(r.index) };
    this.showRuntimeSig = "";
    return true;
  }

  /** 记一笔「改演出轨道」的撤销项：存哪场 + 改前改后矩阵，undo/redo 直接写回同一份演出文件。
   *  同一次操作顺带写了笔记原文时（套模板 / 改文字带轨道），原文一起记，保证一次操作一次撤销。 */
  pushShowUndo(
    label: string,
    storyPath: string,
    before: string[][],
    after: string[][],
    note?: { before: string | null; after: string | null }
  ): void {
    const path = normalizeStoryPath(storyPath);
    // 逐项比较：轨数变化（哪怕新增的轨是空的）也算改动，不能被当成「无操作」吞掉
    const sameLanes = lanesEqual(before, after);
    const sameNote = (note?.before ?? null) === (note?.after ?? null);
    if (sameLanes && sameNote) return;
    const showId = (this.showRuntime.index?.storyMap ?? {})[path];
    const restore = async (lanes: string[][], raw?: string | null) => {
      if (raw != null) {
        const f = this.app.vault.getAbstractFileByPath(path);
        if (f instanceof TFile) await this.app.vault.modify(f, raw);
      }
      if (!sameLanes) await this.restoreShowLanes(path, lanes);
      else this.refreshViews();
    };
    const op: ShowOp = {
      kind: "show",
      label,
      at: Date.now(),
      storyPath: path,
      showId,
      beforeLanes: before,
      afterLanes: after,
      beforeRaw: note?.before ?? null,
      afterRaw: note?.after ?? null,
      undo: () => restore(before, note?.before ?? null),
      redo: () => restore(after, note?.after ?? null),
    };
    this.history.pushShow(op);
  }

  /** 记一笔「拖动演出册顺序」的撤销项：只回滚索引顺序（`index.json` 是唯一权威）。
   *  `settings.showOrder` 是旧库只读兜底，不再随拖动写入。 */
  pushShowOrderUndo(label: string, before: string[], after: string[]): void {
    if (before.join("\n") === after.join("\n")) return;
    const apply = async (paths: string[]) => {
      await this.saveShowOrder(paths);
      this.refreshViews();
    };
    const op: ShowOrderOp = {
      kind: "show-order",
      label,
      at: Date.now(),
      beforePaths: before,
      afterPaths: after,
      undo: () => apply(before),
      redo: () => apply(after),
    };
    this.history.pushShow(op);
  }

  /** 演出册当前顺序（撤销项取「改前」用）。 */
  currentShowOrderPaths(): string[] {
    return [...this.showRuntime.orderPaths];
  }

  /** 关闭 v1 = 轨道/顺序一律只读；演出笔记 `轨道:` 仅作只读回退。
   *  不传路径时判断整库（拖动顺序用）。 */
  showEditLocked(storyPath?: string): boolean {
    if (storyPath) {
      return shouldLockShowEdits(this.settings.schemaV1, this.showRuntime.byPath.has(normalizeStoryPath(storyPath)));
    }
    return shouldLockShowEdits(this.settings.schemaV1, this.showRuntime.byPath.size > 0);
  }

  /** 演出文件比演出笔记新的场次数（关闭状态下的提示用）。 */
  private newerShowCount(): number {
    let n = 0;
    for (const [storyPath, show] of this.showRuntime.byPath) {
      const sf = this.app.vault.getAbstractFileByPath(showFileRelPath(show.id));
      const nf = this.app.vault.getAbstractFileByPath(storyPath);
      if (sf instanceof TFile && nf instanceof TFile && sf.stat.mtime > nf.stat.mtime) n++;
    }
    return n;
  }

  /** 一次性反向写回：把 `方舆/演出/` 的轨道写进演出笔记 `轨道:`。先预览、再确认，不自动同步。 */
  async writeBackShowsToNotes(): Promise<void> {
    const runtime = await this.enqueueShowTask(() => loadShowRuntime(this.app));
    const rows = writeBackRows(
      runtime.orderPaths.map((path) => ({
        path,
        lanes: runtime.byPath.get(path) ? showLaneKeys(runtime.byPath.get(path)!) : [],
      }))
    );
    if (!rows.length) {
      new Notice("方舆：没有可写回的演出轨道（方舆/演出/ 下没有记录）");
      return;
    }
    new ShowWriteBackModal(this.app, rows, () => this.applyShowWriteBack(rows)).open();
  }

  private async applyShowWriteBack(rows: WriteBackRow[]): Promise<void> {
    const before: Array<{ path: string; raw: string }> = [];
    const after: Array<{ path: string; raw: string }> = [];
    let done = 0;
    const backup = await createNoteBackup(
      this.app,
      rows.map((r) => r.path),
      "演出写回"
    );
    if (!backup) {
      new Notice("方舆：写前留底失败，已中止写回", 10000);
      return;
    }
    for (const row of rows) {
      const f = this.app.vault.getAbstractFileByPath(row.path);
      if (!(f instanceof TFile)) continue;
      let raw = "";
      try {
        raw = await this.app.vault.read(f);
      } catch {
        continue;
      }
      if (!(await setSceneLanes(this.app, row.path, row.lanes))) continue;
      before.push({ path: row.path, raw });
      done++;
      try {
        after.push({ path: row.path, raw: await this.app.vault.read(f) });
      } catch {
        /* 读不到就不记这一步的重做 */
      }
    }
    if (!done) {
      new Notice("方舆：没有写回任何笔记（目标笔记可能缺少 frontmatter）");
      return;
    }
    const restore = async (items: Array<{ path: string; raw: string }>) => {
      for (const it of items) {
        const f = this.app.vault.getAbstractFileByPath(it.path);
        if (f instanceof TFile) await this.app.vault.modify(f, it.raw);
      }
      this.refreshViews();
    };
    this.history.pushGeneric({
      kind: "generic",
      label: `写回演出数据（${done} 场）`,
      at: Date.now(),
      undo: () => restore(before),
      redo: () => restore(after),
    });
    await this.rebuildIndex();
    new Notice(`方舆：已把 ${done} 场演出轨道写回演出笔记（一次性，之后不会再自动同步）`, 6000);
  }

  private orderPathsOf(index: ShowIndexV1): string[] {
    const idToPath = new Map<string, string>();
    for (const [path, id] of Object.entries(index.storyMap ?? {})) {
      if (!idToPath.has(id)) idToPath.set(id, normalizeStoryPath(path));
    }
    const out: string[] = [];
    const seen = new Set<string>();
    for (const id of index.showOrder) {
      const p = idToPath.get(id);
      if (!p || seen.has(p)) continue;
      seen.add(p);
      out.push(p);
    }
    for (const path of this.showRuntime.byPath.keys()) {
      if (seen.has(path)) continue;
      seen.add(path);
      out.push(path);
    }
    return out;
  }

  /** 新建演出后的显式登记：只给刚创建的那篇故事建演出文件 + 索引映射。 */
  async adoptShow(storyPath: string, name: string): Promise<void> {
    if (this.settings.schemaV1 === false) return;
    const f = this.app.vault.getAbstractFileByPath(storyPath);
    const frontmatter = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter ?? {} : {};
    const index = this.showRuntime.index ?? this.showIndex;
    const r = await this.enqueueShowTask(() =>
      adoptStory(this.app, index, { storyPath, name, frontmatter })
    );
    if (!r.ok) {
      if (r.issue) {
        this.showIssues = [...this.showIssues, r.issue];
        this.renderShowStatus();
      }
      return;
    }
    if (r.index) this.showIndex = r.index;
    await this.reloadShowRuntime();
  }

  /** rename / move：只改索引里的路径映射，不重算演出 id。 */
  private async handleStoryRename(fromPath: string, toPath: string): Promise<void> {
    if (this.settings.schemaV1 === false) return;
    let index = this.showIndex;
    if (!index) {
      try {
        index = await loadShowIndex(this.app);
      } catch (e) {
        this.showIssues = [
          {
            code: "invalid-index",
            severity: "error",
            message: `演出索引无法读取：${e instanceof Error ? e.message : String(e)}`,
          },
        ];
        this.renderShowStatus();
        return;
      }
    }
    // 还没迁移过：留给紧随其后的 syncShowData 按新路径首次落盘。
    if (!index) return;

    // 只处理「演出」的改名：有 id 映射的旧路径，或刚才还在演出册里的演出笔记。
    // 普通笔记改名不产生演唱出告警，否则状态栏会被无关告警塞满。
    const from = fromPath.replace(/\\/g, "/");
    const mapped = (index.storyMap ?? {})[from];
    const wasStory = this.index.sceneNotes.some((s) => s.path === from);
    if (!mapped && !wasStory) return;

    const applied = await applyStoryRename(this.app, index, fromPath, toPath);
    if (applied.result.ok) this.showIndex = applied.result.index;
    this.showIssues = applied.issues;
    this.renderShowStatus();
    await this.reloadShowRuntime();
  }

  private enqueueShowTask<T>(task: () => Promise<T>): Promise<T> {
    const run = this.showQueue.then(task, task);
    this.showQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  private renderShowStatus(): void {
    const el = this.showStatus;
    if (!el) return;
    const text =
      this.settings.schemaV1 === false
        ? offModeStatusText(this.showRuntime.byPath.size, this.newerShowCount())
        : summarizeIssues(this.showIssues);
    if (!text) {
      el.setText("");
      el.hide();
      return;
    }
    el.setText(text);
    el.setAttribute(
      "aria-label",
      this.settings.schemaV1 === false ? "方舆：演出数据已关闭，点击查看说明" : "方舆：点击查看演出索引告警"
    );
    el.show();
  }

  /** 非法 `存在:` 段：状态栏常驻 + 同一批只弹一次 Notice。 */
  private syncExistNotice(): void {
    const issues = this.index.existIssues;
    this.renderExistStatus();
    if (!this.existGate.shouldAnnounce(issues)) return;
    new Notice(existNoticeText(summarizeExistIssues(issues)), 10000);
  }

  private renderExistStatus(): void {
    const el = this.existStatus;
    if (!el) return;
    const issues = this.index.existIssues;
    if (!issues.length) {
      el.setText("");
      el.hide();
      return;
    }
    el.setText(existStatusText(summarizeExistIssues(issues)));
    el.setAttribute("aria-label", "方舆：有 存在: 段读不出来，点击打开数据健康页");
    el.show();
  }

  /** 状态栏点击：复用已有的数据健康页入口；地图还没开就先打开视图。 */
  private async openExistHealth(): Promise<void> {
    let view = await this.mapView();
    if (!view) {
      await this.activateView();
      view = await this.mapView();
    }
    view?.openHealthCheck();
  }

  /** 状态栏点击：把最近一次体检结果摊开给用户看。 */
  private reportShowIssues(): void {
    if (this.settings.schemaV1 === false) {
      const n = this.showRuntime.byPath.size;
      if (!n) {
        new Notice("方舆：演出数据落盘已关闭（设置 → 演出数据）");
        return;
      }
      const newer = this.newerShowCount();
      new Notice(
        `方舆：演出数据落盘已关闭，另有 ${n} 场 v1 演出记录不在旧读法里（${newer} 场比笔记新）。\n` +
          `为避免改动写进笔记后又被 v1 覆盖，这些故事的改轨与演出册排序已置为只读。\n` +
          `要回到旧读法：命令面板执行「方舆：把演出数据写回演出笔记」，先预览、确认后一次性写回。`,
        12000
      );
      return;
    }
    if (!this.showIssues.length) {
      new Notice(`方舆：演出索引正常（${this.showIndex?.showOrder.length ?? 0} 场）`);
      return;
    }
    const head = this.showIssues.slice(0, 8).map((i) => `· ${i.message}`).join("\n");
    const more = this.showIssues.length > 8 ? `\n…还有 ${this.showIssues.length - 8} 条` : "";
    new Notice(`方舆演出索引告警（${this.showIssues.length}）\n${head}${more}`, 10000);
  }

  /** 市级离线包状态（给设置面板显示；G3 起随插件内置，不下载） */
  async admin2CacheInfo(): Promise<{ cached: boolean; size: number }> {
    return this.builtinDataInfo("china-admin2.json");
  }

  async admin3CacheInfo(): Promise<{ cached: boolean; size: number }> {
    return this.builtinDataInfo("china-admin3.json");
  }

  /** 外国二级区内置包状态（G4 起高清全量内置；只读 manifest，不解析包体） */
  async foreignAdminInfo(): Promise<{ countries: number; units: number; size: number } | null> {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/world-admin2/manifest.json`;
    try {
      const d = JSON.parse(await this.app.vault.adapter.read(p)) as {
        countries?: number;
        totalUnits?: number;
        totalBytes?: number;
      };
      return {
        countries: Number(d.countries) || 0,
        units: Number(d.totalUnits) || 0,
        size: Number(d.totalBytes) || 0,
      };
    } catch {
      return null;
    }
  }

  private async builtinDataInfo(file: string): Promise<{ cached: boolean; size: number }> {
    const p = `${this.app.vault.configDir}/plugins/fangyu/data/${file}`;
    try {
      if (!(await this.app.vault.adapter.exists(p))) return { cached: false, size: 0 };
      const text = await this.app.vault.adapter.read(p);
      return { cached: true, size: text.length };
    } catch {
      return { cached: false, size: 0 };
    }
  }

  /** 切换演出：只换故事引用，不改变当前图志及其素材成员。 */
  async switchScope(path: string, name: string) {
    this.settings.activeScene = path;
    const atlasId = this.settings.activeAtlasId || SYSTEM_ATLAS_ID;
    this.settings.activeAtlasId = atlasId;
    await this.saveSettings();
    let st = await this.index.rebuild({
      activeScene: path,
      browseScope: this.settings.browseScope,
      atlasId,
    });
    if (await this.ensureAtlasForCurrentContext()) {
      st = await this.index.rebuild({
        activeScene: path,
        browseScope: this.settings.browseScope,
        atlasId: this.settings.activeAtlasId,
      });
    }
    this.applyActiveAtlasVisual();
    this.refreshViews();

    // 包里带 schema 版本：比插件新就明确提示，不做静默降级
    let credit = "";
    const cut = path.indexOf(".fangyu/");
    if (cut > 0) {
      try {
        const root = path.slice(0, cut + ".fangyu".length);
        const mf = JSON.parse(await this.app.vault.adapter.read(`${root}/manifest.json`));
        if (Number(mf?.schema) > PACK_SCHEMA) {
          new Notice(`方舆：这个包是 v${mf.schema} 格式，当前插件只支持到 v${PACK_SCHEMA}，可能有字段读不出来`);
        } else {
          credit = mf?.author || mf?.license
            ? ` · ${mf?.author || "作者未声明"} · ${mf?.license || "许可未声明"}`
            : " · 作者与许可未声明（让原作者在场景笔记补 `作者:` / `许可:` 两行）";
          if (mf?.rights) new Notice(`方舆 · 授权说明：${mf.rights}`, 7000);
        }
      } catch (e) {
        /* 没有 manifest 就当普通目录 */
      }
    }
    // 切范围后年份会落在旧区间外，统一回到「全部年代」再重新取景：
    // 场景取景按范围里的点，全库仍按轮廓
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (!(v instanceof FangyuMapView)) continue;
      v.setYear(null);
      if (path && this.index.places.length) v.fitToPlaces(this.index.places, false);
      else if (this.index.atlasWorld) v.fitWorld();
      else v.fitAll(false);
    }
    new Notice(path ? `方舆：演出 → ${name}（${st.total} 点）${credit}` : `方舆：未点亮演出 · 浏览当前图志（${st.total} 点）`);
  }

  /**
   * 应用一次坐标修改（撤销/重做共用）。
   * 只做行级替换，不重排 YAML。
   */
  async applyEdit(op: CoordEdit, dir: "undo" | "redo"): Promise<boolean> {
    const current = dir === "undo" ? op.after : op.before;
    const target = dir === "undo" ? op.before : op.after;

    const same = this.index.places.filter((p) => p.path === op.path);
    if (this.earthMode && same.length <= 1) {
      // 图数据模式：撤销 / 重做同样只写 earth.yaml，笔记 frontmatter 不动。
      // 点不在图数据里就先补一条；补不上再退回笔记。
      if (same[0]) {
        const ensured = await ensureEarthPointForPlace(this.app, same[0], this.index.earthSnapshot);
        if (ensured.snapshot) this.index.earthSnapshot = ensured.snapshot;
      }
      const fresh = await writePlaceCoord(this.app, op.path, target.lat, target.lng, this.index.earthSnapshot);
      if (fresh) {
        this.index.earthSnapshot = fresh;
      } else {
        const file = this.app.vault.getAbstractFileByPath(op.path);
        if (!(file instanceof TFile)) {
          new Notice("方舆：原笔记已不存在，无法" + (dir === "undo" ? "撤销" : "重做"));
          return false;
        }
        const r = await patchNote(this.app, op.path, (raw) =>
          rewriteCoord(raw, op as unknown as Place, target.lat, target.lng)
        );
        if (!r.ok) return false;
      }
    } else {
      const file = this.app.vault.getAbstractFileByPath(op.path);
      if (!(file instanceof TFile)) {
        new Notice("方舆：原笔记已不存在，无法" + (dir === "undo" ? "撤销" : "重做"));
        return false;
      }
      const content = await this.app.vault.read(file);
      const next = rewriteCoord(content, { ...op, lat: current.lat, lng: current.lng }, target.lat, target.lng);
      if (!next) {
        new Notice("方舆：没找到坐标字段，未写入");
        return false;
      }
      await this.app.vault.modify(file, next);
    }

    const place = this.index.places.find(
      (p) => p.path === op.path && p.source.field === op.source.field && p.source.index === op.source.index
    );
    if (place) {
      this.index.updateLocal(place, target.lat, target.lng);
      this.refreshViews();
    } else {
      await this.index.scheduleRebuild(() => this.refreshViews());
    }

    const label = op.label || op.title;
    new Notice(
      `${dir === "undo" ? "已撤销" : "已重做"}「${label}」→ ${target.lat.toFixed(5)}, ${target.lng.toFixed(5)}`
    );
    return true;
  }

  async undoEdit() {
    const op = this.history.takeUndo();
    if (!op) {
      new Notice("方舆：没有可撤销的修改");
      return;
    }
    // 面板操作（闭包版）：undo 自己负责恢复与刷新
    if ("undo" in op) {
      await op.undo();
      this.refreshViews();
      return;
    }
    await this.applyEdit(op, "undo");
  }

  async redoEdit() {
    const op = this.history.takeRedo();
    if (!op) {
      new Notice("方舆：没有可重做的修改");
      return;
    }
    if ("redo" in op) {
      await op.redo();
      this.refreshViews();
      return;
    }
    await this.applyEdit(op, "redo");
  }

  /** 视图里拖完一个点后记账 */
  recordEdit(op: CoordEdit) {
    this.history.push(op);
    this.refreshViews();
  }

  /** 方舆内编辑/使用过的笔记：只存路径与时间，供新建标点来源面板的「最近文件」使用。 */
  touchRecentNote(path: string, at = Date.now()) {
    if (!path || !path.toLowerCase().endsWith(".md")) return;
    const first = this.settings.newPlaceRecentNotes?.[0];
    if (first?.path === path && at - first.at < 1000) return;
    const next = touchRecentRecord(this.settings.newPlaceRecentNotes ?? [], path, at);
    this.settings.newPlaceRecentNotes = next;
    void this.saveSettings();
  }

  pruneRecentNotes() {
    const valid = new Set(this.app.vault.getMarkdownFiles().map((f) => f.path));
    const next = pruneRecentRecords(this.settings.newPlaceRecentNotes ?? [], valid);
    if (next.length === (this.settings.newPlaceRecentNotes ?? []).length) return;
    this.settings.newPlaceRecentNotes = next;
    void this.saveSettings();
  }

  remapRecentNotes(oldPath: string, newPath: string) {
    const records = this.settings.newPlaceRecentNotes ?? [];
    if (!records.some((r) => r.path === oldPath)) return;
    this.settings.newPlaceRecentNotes = records.map((r) => r.path === oldPath ? { ...r, path: newPath } : r);
    void this.saveSettings();
  }


  /** 扫描全库，用离线地名库找候选，交给用户确认后再写 */
  async runBatchGeocode() {
    let gaz: Map<string, [number, number]>;
    try {
      gaz = await loadGazetteer(this.app);
    } catch (e) {
      new Notice("方舆：地名库缺失，检查 .obsidian/plugins/fangyu/data/gazetteer.json");
      return;
    }

    const withCoord = new Set(this.index.places.map((p) => p.path));
    const files = this.app.vault.getMarkdownFiles();
    const rows: BatchRow[] = [];
    const t0 = performance.now();

    for (const f of files) {
      if (withCoord.has(f.path)) continue;
      if (!atlasAllowsPath(this.index.atlas, f.path)) continue;
      if (f.path.startsWith(this.app.vault.configDir + "/")) continue;
      try {
        const raw = await this.app.vault.cachedRead(f);
        const found = await extractForFile(f, raw, gaz);
        if (found.length) rows.push({ file: f, candidates: found, chosen: 0, checked: true });
      } catch (e) {
        /* 单篇失败不影响整体 */
      }
    }

    const ms = Math.round(performance.now() - t0);

    // 诊断：把扫描结果落盘，便于排查（不含正文）
    try {
      await this.app.vault.adapter.write(
        await diagFile("last-batch.json"),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            gazetteerEntries: gaz.size,
            files: files.length,
            matched: rows.length,
            ms,
            rows: rows.slice(0, 40).map((r) => ({
              path: r.file.path,
              picks: r.candidates.map((c) => `${c.name}(${c.score})`),
            })),
          },
          null,
          2
        )
      );
    } catch (e) {
      console.error("[fangyu] 写扫描诊断失败", e);
    }

    if (rows.length === 0) {
      new Notice(`方舆：扫了 ${files.length} 篇，没找到可识别的写法（${ms}ms）`);
      return;
    }

    new BatchCoordModal(this.app, rows, async (chosen) => {
      if (!chosen.length) return;
      const backup = await createNoteBackup(
        this.app,
        chosen.map((r) => r.file.path),
        "批量坐标化"
      );
      if (!backup) {
        new Notice("方舆：写前留底失败，为保证数据安全已中止写入", 10000);
        return;
      }
      let n = 0;
      let earthN = 0;
      const writtenPaths: string[] = [];
      for (const r of chosen) {
        const c = r.candidates[r.chosen];
        try {
          const raw = await this.app.vault.read(r.file);
          await this.app.vault.modify(r.file, insertCoordField(raw, c.lat, c.lng));
          n++;
          writtenPaths.push(r.file.path);
          // 图数据模式：坐标是截图源，同时把缺失的点补进 earth.yaml；
          // 图数据缺失 / 写失败时笔记坐标仍在，读侧会回退笔记，不会丢点。
          if (this.earthMode) {
            const fm = (this.app.metadataCache.getFileCache(r.file)?.frontmatter ?? {}) as Record<string, unknown>;
            const text = (v: unknown) => (v == null ? "" : String(v));
            const snap = this.index.earthSnapshot;
            const doc = snap ? parseEarthBody(snap.text) : null;
            const ids = (Array.isArray(doc?.points) ? doc!.points : [])
              .map((p) => (typeof p?.id === "string" ? p.id : ""))
              .filter(Boolean);
            const point = earthPointForNote({
              path: r.file.path,
              lng: c.lng,
              lat: c.lat,
              layer: text(fm["图层"] ?? fm["分组"]),
              hierarchy: text(fm["层级"]),
              exists: text(fm["存在"]),
              existingIds: ids,
            });
            const res = await ensureEarthPointForNote(this.app, { note: r.file.path, point }, snap);
            if (res.snapshot) {
              this.index.earthSnapshot = res.snapshot;
              earthN++;
            }
          }
        } catch (e) {
          console.error("[fangyu] 写坐标失败", r.file.path, e);
        }
      }
      let memberFailed = 0;
      for (const path of writtenPaths) {
        if (!(await this.addAtlasMember("place", path))) memberFailed++;
      }
      await this.rebuildIndex();
      new Notice(
        `方舆：已写入 ${n} 条坐标${earthN ? `，图数据补 ${earthN} 个点` : ""}` +
          (memberFailed ? `；${memberFailed} 条未写入图志成员` : "")
      );
    }).open();
  }

  /** 取视图；没有就新建一个（导出这类命令不该要求用户先手动打开） */
  async ensureView(): Promise<FangyuMapView | null> {
    const existing = await this.mapView();
    if (existing) return existing;
    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: VIEW_TYPE_FANGYU_MAP, active: true });
    return leaf.view instanceof FangyuMapView ? leaf.view : null;
  }

  /** 深链入口：obsidian://fangyu?year=208&place=赤壁&center=113.9,29.7&zoom=6.2 */
  private async handleFangyuProtocol(params: Record<string, string>): Promise<void> {
    const link = parseDeepLinkParams(params);
    const hasAny =
      link.year != null || !!link.place || !!link.path || !!link.center || link.zoom != null;
    if (!hasAny) {
      new Notice("方舆：链接里没有 year / place / center / zoom");
      return;
    }

    await this.activateView();
    const view = await this.ensureView();
    if (!view) {
      new Notice("方舆：打不开地图视图");
      return;
    }

    let place: Place | null = null;
    let miss: "none" | "many" | null = null;
    if (link.place || link.path) {
      const r = this.resolveDeepLinkPlace(link.place, link.path);
      if (r.kind === "one") place = r.place;
      else miss = r.kind;
    }

    const ok = view.applyDeepLink({
      year: link.year,
      place,
      center: link.center,
      zoom: link.zoom,
    });
    if (!ok) {
      new Notice("方舆：地图还没准备好，请再点一次链接");
      return;
    }

    if (miss) {
      const q = link.place ?? link.path ?? "";
      new Notice(
        miss === "many"
          ? `方舆：链接里的「${q}」有多个匹配，已打开快速跳转`
          : `方舆：没有找到「${q}」，已打开快速跳转`,
        6000
      );
      openQuickJump(this);
      return;
    }
    new Notice("方舆：已打开链接视图", 4000);
  }

  /** 把当前地图视图复制成可再次打开的链接；没有打开地图时不新建空白视图。 */
  private async copyViewLink(): Promise<void> {
    const view = await this.mapView();
    if (!view) {
      new Notice("方舆：请先打开地图，再复制当前视图链接");
      return;
    }
    const link = buildDeepLink(view.deepLinkState());
    try {
      await navigator.clipboard.writeText(link);
      new Notice(`方舆：已复制视图链接\n${link}`, 8000);
    } catch {
      new Notice(`方舆：复制失败，可手动复制：\n${link}`, 12000);
    }
  }

  /** 深链地点解析：路径优先，其次显示名/标题/路径精确匹配；不猜近似。 */
  private resolveDeepLinkPlace(
    name?: string | null,
    path?: string | null
  ): { kind: "one"; place: Place } | { kind: "none" } | { kind: "many" } {
    const norm = (s: string) => s.replace(/\\/g, "/").trim();
    const places = this.index.places;
    const wantedPath = norm(path ?? "");
    if (wantedPath) {
      const hits = places.filter((p) => norm(p.path) === wantedPath);
      if (hits.length === 1) return { kind: "one", place: hits[0] };
      if (hits.length > 1) return { kind: "many" };
    }

    const q = (name ?? "").trim();
    if (!q) return { kind: "none" };
    const exact = places.filter(
      (p) => p.label === q || p.title === q || norm(p.path) === norm(q)
    );
    if (exact.length === 1) return { kind: "one", place: exact[0] };
    if (exact.length > 1) return { kind: "many" };

    const lower = q.toLocaleLowerCase();
    const ci = places.filter(
      (p) =>
        p.label.toLocaleLowerCase() === lower || p.title.toLocaleLowerCase() === lower
    );
    if (ci.length === 1) return { kind: "one", place: ci[0] };
    if (ci.length > 1) return { kind: "many" };
    return { kind: "none" };
  }

  async exportNarrative() {
    const v = await this.mapView();
    if (!v) {
      new Notice("方舆：请先打开地图");
      return;
    }
    const p = await v.exportNarrative();
    if (p) new Notice("方舆：已生成 " + p);
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)) {
      const v = leaf.view;
      if (v instanceof FangyuMapView) v.refresh();
    }
  }

  /** 演出幕接管聚焦（只在内存里生效；null = 收回覆盖，回到用户设置） */
  setActFocus(focus: { country: string; admin1: string } | null): void {
    this.actFocus = focus;
  }

  /** 取景 / 渲染读的聚焦：演出覆盖优先，否则用户自己写的 settings.focus */
  get effectiveFocus(): { country: string; admin1: string } {
    return this.actFocus ?? this.settings.focus;
  }

  /**
   * 取地图视图。Obsidian 恢复工作区时标签页可能是「延迟视图」，
   * 此时 leaf.view 不是真正的视图，必须先 loadIfDeferred()。
   */
  private async mapView(): Promise<FangyuMapView | null> {
    const leaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)[0];
    if (!leaf) return null;
    const l: any = leaf;
    if (typeof l.loadIfDeferred === "function" && !(leaf.view instanceof FangyuMapView)) {
      try {
        await l.loadIfDeferred();
      } catch (e) {
        /* ignore */
      }
    }
    return leaf.view instanceof FangyuMapView ? leaf.view : null;
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf: WorkspaceLeaf | null = workspace.getLeavesOfType(VIEW_TYPE_FANGYU_MAP)[0] || null;
    if (!leaf) {
      leaf = workspace.getLeaf(true);
      await leaf.setViewState({ type: VIEW_TYPE_FANGYU_MAP, active: true });
    }
    workspace.revealLeaf(leaf);
  }

  /** 预置素材包浏览器（命令 / 设置页 / 图志弹窗共用） */
  openPresetBrowser() {
    openPresetBrowser(this);
  }

  /** 整理旧路线到路线册；传入 candidates 可只整理指定目录（测试/脚本用）。 */
  async migrateRoutesToBooks(candidates?: LegacyRouteCandidate[]) {
    return migrateLegacyRoutes(this, candidates);
  }

  async loadSettings() {
    const raw = (await this.loadData()) as Record<string, unknown> | null;
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw ?? {});
    // 图数据扶正（2026-11-22）：旧 data.json 里明确写着 false 的也一次性切到 true。
    // 之后用户手动关掉不再覆盖；earth.yaml 缺失/损坏时读写两侧都会回退笔记。
    let earthPrimaryMigrated = false;
    if (this.settings.earthPrimaryMigrated !== true) {
      this.settings.useEarthData = true;
      this.settings.earthPrimaryMigrated = true;
      earthPrimaryMigrated = true;
    }
    // 手写 / 旧版 data.json 里的蒙版先过一道消毒，避免坏色或超长笔画糊住画布
    this.settings.historyMasks = sanitizeMasks(this.settings.historyMasks);
    // 自定义图标进渲染注册表（Path2D 缓存按它清）
    setCustomIcons(this.settings.customIcons);
    setCustomRouteBrushes(this.settings.customRouteBrushes);
    // 旧档只迁移一次：手动边界档 → 边界总开关；层级改由缩放自动计算。
    const legacy = raw ?? {};
    const hadLegacyBoundary = legacy.outlineDepth !== undefined || legacy.outlineLevels !== undefined;
    if (typeof legacy.outlineEnabled !== "boolean") {
      if (typeof legacy.outlineDepth === "number") this.settings.outlineEnabled = legacy.outlineDepth >= 0;
      else if (legacy.outlineLevels && typeof legacy.outlineLevels === "object") {
        this.settings.outlineEnabled = Object.values(legacy.outlineLevels as Record<string, unknown>).some(Boolean);
      } else this.settings.outlineEnabled = DEFAULT_SETTINGS.outlineEnabled;
    }
    delete legacy.outlineDepth;
    delete legacy.outlineDepthV2;
    delete legacy.outlineLevels;
    delete legacy.provinceLabelTiers;
    const mergedLegacy = this.settings as unknown as Record<string, unknown>;
    delete mergedLegacy.outlineDepth;
    delete mergedLegacy.outlineDepthV2;
    delete mergedLegacy.outlineLevels;
    delete mergedLegacy.provinceLabelTiers;
    if (hadLegacyBoundary) await this.saveData(this.settings);
    // 开启就补一次镜像：库里已有骨架但还没有笔记时，不等人手动导出
    if (this.settings.routeStudios && Object.values(this.settings.routeStudios).some((s) => s && s.skeletons.length)) {
      this.scheduleSkeletonSync();
    }
    // 旧默认音量 0.55 调低到 0.45（2026-12-02 用户拍板）；显式改过其他值的保留。
    if (this.settings.soundVolume === 0.55) {
      this.settings.soundVolume = 0.45;
      await this.saveData(this.settings);
    }
    // 路线工作台：每个图志一份骨架/皮肤/动画。旧档只有全局 routeStudio，
    // 这里只做消毒；迁移在第一次按图志取用时发生（routeStudioOf）。
    if (normalizeRouteStudios(this.settings)) await this.saveData(this.settings);
    // 球体视图固定「始终球体」（2026-10-28）：旧档的 auto / flat 一次性迁过来
    if (this.settings.globeView !== "globe") {
      this.settings.globeView = "globe";
      await this.saveData(this.settings);
    }
    // 废弃角色收敛（2026-12-03）：trace → routeTrace；stage/note 无使用点直接删；
    // event 保留（替代它要给每个标点笔记写 `动效:`，不在这里动用户笔记）。
    if (migrateLegacyLayerRoles(this.settings.layers ?? [])) await this.saveData(this.settings);
    if (earthPrimaryMigrated) await this.saveData(this.settings);
  }

  /** 串行落盘：调用方可以 `void saveData`，但实际写入按调用顺序排队。
   *  演出切换、拖浮窗、拖动时间轴都会高频写 data.json；并发时先发的旧写后完成，
   *  会把刚改好的 activeScene / showOrder 冲回旧值（真机重载时踩到过）。 */
  async saveData(data: any): Promise<void> {
    // 骨架自动镜像（只写不读）：骨架变了就防抖写入 方舆/骨架/<图志>.md
    if (data && typeof data === "object" && (data as { routeStudios?: unknown }).routeStudios) {
      this.scheduleSkeletonSync();
    }
    this.saveQueue = this.saveQueue.catch(() => {}).then(async () => {
      await this.syncActiveAtlasVisualToDisk();
      await super.saveData(data);
    });
    return this.saveQueue;
  }

  /** 骨架镜像定时器：编辑后 2 秒写一次，连续拖动只落一次盘。 */
  private skeletonSyncTimer = 0;

  private scheduleSkeletonSync(): void {
    if (this.skeletonSyncTimer) window.clearTimeout(this.skeletonSyncTimer);
    this.skeletonSyncTimer = window.setTimeout(() => {
      this.skeletonSyncTimer = 0;
      void this.syncSkeletonNote();
    }, 2000);
  }

  /** 只写不读：把当前图志的骨架镜像到笔记，不反向覆盖设置。
   *  空骨架时写空表（不删文件），避免旧文件把已删的骨架又请回来。 */
  private async syncSkeletonNote(): Promise<void> {
    try {
      const atlasId = this.settings.activeAtlasId || SYSTEM_ATLAS_ID;
      const studio = routeStudioOf(this.settings);
      const dir = SKELETON_NOTE_DIR;
      const path = skeletonNotePath(atlasId);
      if (!(await this.app.vault.adapter.exists(dir))) {
        if (!studio.skeletons.length) return;
        await this.app.vault.adapter.mkdir(dir);
      }
      if (!studio.skeletons.length && !(await this.app.vault.adapter.exists(path))) return;
      await this.app.vault.adapter.write(path, skeletonNoteText(atlasId, studio));
      this.lastSkeletonSyncAt = Date.now();
    } catch (e) {
      console.warn("[fangyu] 骨架自动同步失败", e);
    }
  }

  /** 最近一次自动镜像时间（诊断用，不落盘） */
  lastSkeletonSyncAt = 0;

  async saveSettings() {
    // 注册表跟着设置走：任何改 customRouteBrushes 的路径（面板、设置页、直接改 data.json 后重载）
    // 都不该出现「磁盘上一份、内存里一份」——笔刷库的显示与渲染都以注册表为准
    setCustomRouteBrushes(this.settings.customRouteBrushes);
    await this.saveData(this.settings);
    this.refreshViews();
  }
}

/** 批量图版导出的年份来源：手填（笔记 `图版:`）/ 本场章节（只读演出文字素材）。 */
class PlateBatchSourceModal extends Modal {
  constructor(app: App, private onPick: (source: "manual" | "chapters") => void) {
    super(app);
  }

  onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText("批量导出图版 · 年份来源");
    contentEl.createEl("p", {
      text:
        "「本场章节」只读当前演出的文字素材起年（去重升序），不改任何笔记；" +
        "没有章节文字时回退到演出笔记里的 `图版:` 年份。",
    });
    const bar = contentEl.createDiv({ cls: "modal-button-container" });
    bar.createEl("button", { text: "演出笔记手填（图版:）" }).onclick = () => {
      this.close();
      this.onPick("manual");
    };
    const ch = bar.createEl("button", { text: "本场章节（只读）", cls: "mod-cta" });
    ch.onclick = () => {
      this.close();
      this.onPick("chapters");
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}

/** 反向写回的预览与确认：只做一次性，看完清单再点写回，不自动同步。 */
class ShowWriteBackModal extends Modal {
  constructor(
    app: App,
    private rows: WriteBackRow[],
    private onConfirm: () => void | Promise<void>
  ) {
    super(app);
  }

  onOpen() {
    const { contentEl, titleEl } = this;
    titleEl.setText("把演出数据写回演出笔记（一次性）");
    contentEl.createEl("p", {
      text:
        `将把 ${this.rows.length} 场演出当前轨道写进各自笔记的「轨道:」字段。` +
        "笔记原有轨道会被覆盖；`方舆/演出/` 不删，也不会再自动同步。",
    });
    const list = contentEl.createEl("ul");
    for (const r of this.rows) {
      list.createEl("li", { text: `${r.path} · ${r.laneCount} 轨 / ${r.clipCount} 条素材` });
    }
    const bar = contentEl.createDiv({ cls: "modal-button-container" });
    bar.createEl("button", { text: "取消" }).onclick = () => this.close();
    const ok = bar.createEl("button", { text: "写回", cls: "mod-cta" });
    ok.onclick = () => {
      this.close();
      void this.onConfirm();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}
