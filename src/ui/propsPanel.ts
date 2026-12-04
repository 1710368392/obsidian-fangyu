import { MarkdownRenderer, Menu, Modal, Notice, parseYaml, setIcon, TFile } from "obsidian";
import type { App, Component } from "obsidian";
import { FangyuRoute, Place, PlaceStyle, ROUTE_PRESETS, routeStopSlots } from "../index/placeIndex";
import type { PlaceEffect } from "../core/scene/types";
import { effectChannelOf } from "../index/placeEffects";
import { DockLayer, OutlineLevels } from "../settings";
import { LEVEL_LABELS } from "../settings";
import { NewIconModal } from "./newIconModal";
import { IconPickerModal } from "./iconPickerModal";
import { ChronicleEditModal } from "./chronicleEditModal";
import { PlaceEffectEditModal } from "./placeEffectEditModal";
import { makeSearchField, stepHits, type SearchField } from "./searchField";
import { formatTagInput, normalizeDatedTextRaw, parseTagInput } from "../index/placeFieldsEdit";
import { mountWorkbench } from "./propsWorkbench";
import {
  activeDrawPreset, allPresets, anchorsOf, BUILTIN_PRESETS, cloneStudio, defaultAnimWindow, defaultSkins,
  emptyRouteStudio, replaceStudio, routeStudioOf, skinLayersFromPreset, SKIN_PRESETS, studioForSave,
  stripStaleDrawPreset, type RouteAnimClip, type RouteSkinLayer, type RouteStudioData, type RouteBrushPreset,
} from "../show/routeStudioModel";
import { RoutePresetModal } from "./routePresetModal";
import { ConfirmModal } from "./confirmModal";
import { cleanRouteHealth, routeHealthOf } from "../show/routeHealth";
import { animKey, skeletonKey, skinKey } from "../show/routeMaterials";
import { NewRouteModal, SketchStop } from "./newRouteModal";
import { appendStopItem, removeStopItem, updateInlineStopCoord } from "../index/routeStops";
import { createNote, ensureFolder, patchNote, uniqueNotePath } from "../write/noteWrite";
import { LAYER_PALETTE, PLACE_PALETTE } from "./palette";
import { noteRefsOf, type NoteRefs } from "../index/backrefs";
import { placeAlmanac } from "../index/placeAlmanac";
import { formatDatedSpan, textAtYear } from "../index/datedText";
import { latToWorldY, lngToWorldX, TILE } from "../geo/mercator";
import {
  appendRouteBookItem,
  emptyRouteBook,
  findRouteItem,
  isRouteBookFrontmatter,
  newRouteId,
  readRouteBook,
  removeRouteBookItem,
  routeItemId,
  updateRouteBookItem,
  writeRouteBook,
} from "../index/routeBook";
import {
  cloneRouteItem,
  insertStopInItem,
  mergeRouteItems,
  moveStopInItem,
  removeStopInItem,
  reverseRouteItem,
  splitRouteItem,
  updateInlineStopInItem,
} from "../index/routeOps";
import {
  allRouteBrushes,
  customRouteBrushList,
  ROUTE_BRUSH_GROUPS,
  makeRouteBrush,
  brushForStyle,
  RouteBrush,
  RouteBrushSpec,
  routeBrushById,
  ROUTE_BRUSH_DEFAULTS,
  setCustomRouteBrushes,
} from "../index/routeBrushes";
import { NewPlaceData } from "./newPlaceModal";
import { drawRouteBrushPreview } from "./routeBrushPreview";
import { RouteBookMigrateModal } from "./routeBookMigrateModal";
import { styleFangyuModal } from "./modalStyle";
import { MergeRouteModal } from "./mergeRouteModal";
import { EngagementModal, engagementClashYear } from "./engagementModal";
import { PickPlacesModal } from "./pickPlacesModal";
import { setFieldLine, moveListBlockItem } from "../ai/extract";
import { setSegStyle } from "../index/styleBlock";
import { customIconList, iconDef, iconForLayer, iconLabel, iconNamesAll, iconPath, resolveIconKey, setCustomIcons } from "../map/icons";
import { formatSpan, formatSpansDisplay, formatSpansField, formatYear, spansOf } from "../core/geo/year";
import { parseCoord } from "../core/geo/coord";
import { fmtInterval } from "./timeTracks";
import { effectiveRange, type MaterialRange } from "../show/effectiveRange";
import { insertIntoLanes, type SpanOf } from "../show/laneFill";
import { lanesEqual } from "../core/scene/lanes";
import { routeLayerOf } from "../map/layers";
import type FangyuPlugin from "../main";
import type { ToolDock } from "./toolDock";
import type { LayerPanel } from "./layerPanel";

const uid = (prefix: string) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/** 属性面板能改的标点身份字段（写入实现只有一份，在视图里；状态栏走同一通道） */
export type PlaceFieldEdit =
  | { kind: "layer"; name: string }
  | { kind: "name"; value: string | null }
  | { kind: "hierarchy"; value: string | null }
  | { kind: "exists"; value: string | null }
  | { kind: "coord"; lat: number; lng: number }
  | { kind: "uid"; value: string | null }
  | { kind: "coordPrecision"; value: number | null }
  | { kind: "coordSource"; value: string | null }
  | { kind: "tags"; value: string[] }
  | { kind: "chronicles"; name: string | null; source: string | null }
  | { kind: "effects"; value: PlaceEffect[] }
  | { kind: "icon"; icon: string | null }
  | { kind: "weight"; value: number }
  /** 标点笔记卡片：常显（选中后一直挂）/ 悬停 / 关（null 删字段） */
  | { kind: "preview"; value: "always" | "hover" | null };

/** 属性面板 / 图标库 / 新建层与标点菜单：只通过 host 反查视图与另外两个 UI 模块。 */
export interface PropsPanelHost {
  afterLayerMembershipChange(): void;
  app: App;
  /** 渲染笔记正文要用：MarkdownRenderer 的第 5 参（生命周期宿主） */
  component: Component;
  canvas: HTMLCanvasElement;
  colorOf(name: string): string;
  /** 绘制态入口：只改内存，不写盘；Alt 拖拽仍走默认直线预设 */
  enterRouteDrawMode(presetId: string): void;
  exitRouteDrawMode(): void;
  currentWorld: string;
  focusRouteByPath(path: string | null): void;
  createPlace(lat: number, lng: number, d: NewPlaceData): Promise<string>;
  dock: ToolDock;
  ensureLayerNamed(name: string): DockLayer | null;
  /** 新建标点的三步流程（来源 → 地图候选点 → 确认）；地图右键/分组页图标/行右键共用 */
  startNewPlaceFlow(opts?: { defaultLayer?: string; seed?: { lng: number; lat: number } }): void;
  /** 新建标点弹窗的层选项与预选值（与地图右键同一份来源） */
  newPlaceLayerChoices(): { names: string[]; pick: string };
  hierarchyLevels(): [string[], string[], string[]];
  invalidate(): void;
  layerOf(p: Place): DockLayer | null;
  /** 标点身份字段写回（即时落盘 + 撤销项；false = 没写成，调用方把界面值退回） */
  writePlaceField(p: Place, op: PlaceFieldEdit): Promise<boolean>;
  /** 标点外观覆盖（样式: 块）：与状态栏快捷条同一份写入；null = 还原图层默认 */
  writePlaceStyle(p: Place, style: PlaceStyle | null): void;
  /** 行政反查：点落在哪个省 / 国家；没有边界数据时返回空串（界面整行不显示） */
  adminAreaOf(p: Place): string;
  /** 跳到某场演出（切场 + 打开演出台；对应轨道由演出台自己按素材 key 定位） */
  openShowRef(storyPath: string): void;
  mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null;
  mapPickBarEl: HTMLElement | null;
  mapWrap: HTMLElement;
  panel: LayerPanel;
  plugin: FangyuPlugin;
  /** 多选集合（图层页 Shift/Ctrl、左键框选都写这一份）：>1 时属性页只显示批量块 */
  selectedIds(): string[];
  /** 多选批量动作（隐藏/显示/定位/移动到图层）：与状态栏样式条共用一份实现 */
  renderMultiActions(container: HTMLElement, ids: string[]): void;
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  refresh(): void;
  refreshTracks(): void;
  /** 演出台独占的素材（文字 / 运镜 / 调度 / 时基）：属性面板整块交给它画，返回是否接管 */
  renderShowProps(container: HTMLElement): boolean;
  /** 标点 / 路线：地图铺完身份属性，演出台接着往下挂演出段（时间 / 动画 / 缓动） */
  appendShowProps(container: HTMLElement, id: string): void;
  routeColor(r: FangyuRoute): string;
  routeLocked(r: FangyuRoute): boolean;
  /** 进入「按段插站」的地图选点模式：新站插到第 at 位之前 */
  beginRouteInsertAt(at: number): void;
  selectedLayerId: string | null;
  selectedRoutePath: string | null;
  /** 当前选中的标点（地图点选 / 图层页点条目）：属性页据此切「标点模式」 */
  selected: Place | null;
  /** 地图当前缩放：居中时别把视图拉远 */
  zoom: number;
  colorOfPlace(p: Place): string;
  animateTo(center: { lng: number; lat: number }, zoom: number, ms: number): void;
  setYear(y: number | null): void;
  sketchStops: SketchStop[] | null;
  stopsPick: boolean;
  updateStatus(force?: boolean): void;
  writeRaw(path: string, raw: string): Promise<void>;
}

const ROUTE_STYLE_KEYS = [
  "线型", "线型图案", "线宽", "曲度", "箭头", "箭头形状", "箭头间距",
  "流动", "流动方式", "纹理", "锥度", "透明度", "衬底", "发光", "标签", "站点标记", "路线颜色", "颜色",
];

function totalOverridesOf(route: FangyuRoute): number {
  let n = Object.keys(route.brushOverrides ?? {}).length;
  for (const seg of Object.values(route.segStyles ?? {})) n += Object.keys(seg ?? {}).length;
  return n;
}

const SEG_KEY_CN: Record<string, string> = {
  color: "颜色", width: "宽", dash: "线型", dashPattern: "线型图案", flow: "流动",
  flowMode: "流动方式", arrow: "箭头", arrowShape: "箭头形状", arrowSpacing: "箭头间距",
  texture: "纹理", taper: "锥度", opacity: "透明度", casing: "衬底", glow: "发光",
  label: "标签", stopMarks: "站点标记", curve: "曲度",
};

const STYLE_KEY_CN: Record<string, string> = {
  color: "路线颜色", dash: "线型", dashPattern: "线型图案", width: "线宽", curve: "曲度",
  arrow: "箭头", arrowShape: "箭头形状", arrowSpacing: "箭头间距",
  flow: "流动", flowMode: "流动方式", texture: "纹理", taper: "锥度",
  opacity: "透明度", casing: "衬底", glow: "发光", label: "标签", stopMarks: "站点标记",
};

export class PropsPanel {
  private routeStudioFilter = "全部";
  private routeStudioSearch = "";
  /** ↑↓ 当前停在第几个命中的笔刷卡（0 基） */
  private routeBrushPos = 0;
  private routeStudioScope: number | null = null;
  private routeStudioPath: string | null = null;
  /** 事件检视：演出台选中事件时，属性面板临时切成事件详情 */

  constructor(private host: PropsPanelHost) {}

  iconOptsForModal() {
    return {
      iconChoices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      onCreateIcon: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
    };
  }

  /** 新建图标（图标库 / 新建地点里的「＋」都走这里）→ 回到新图标的 id */
  openNewIcon(initialName: string, done: (id: string) => void, onCancel?: () => void) {
    new NewIconModal(this.host.app, {
      initialName,
      onCancel,
      onSubmit: (d) => {
        const st = this.host.plugin.settings;
        const id = uid("CI");
        st.customIcons = [...(st.customIcons ?? []), { id, name: d.name, d: d.d, vb: d.vb }];
        setCustomIcons(st.customIcons);
        void this.host.plugin.saveSettings();
        this.host.invalidate();
        done(id);
      },
    }).open();
  }

  /* ═══════════════════════════════════════════════════════════
     路线库：笔刷 / 路线册入口。挂在右侧工具坞「路线库」里。
     单条路线的完整编辑在「属性」面板；绘制在独立「绘制」工具。
     ═══════════════════════════════════════════════════════════ */

  /** 独立绘制工具的内容滚动位置：与笔刷弹窗分开，互不覆盖 */
  private routeDrawScroll = 0;
  /** 笔刷库弹窗：P2 把原「路线库」工具的库页收成弹窗 */
  private brushModal: Modal | null = null;
  private brushModalBody: HTMLElement | null = null;
  private brushModalRoute: FangyuRoute | null = null;

  openRouteBrushModal(route: FangyuRoute | null = this.routeByPath(this.host.selectedRoutePath)) {
    if (this.brushModal) {
      this.brushModal.close();
      this.brushModal = null;
    }
    const modal = new Modal(this.host.app);
    modal.modalEl.addClass("fy-route-brush-modal");
    modal.titleEl.setText("笔刷库");
    const body = modal.contentEl.createDiv({ cls: "fy-rs-brush-modal-body" });
    this.brushModalBody = body;
    this.brushModalRoute = route;
    this.renderRouteLibrary(body, route);
    modal.onClose = () => {
      body.empty();
      modal.contentEl.empty();
      if (this.brushModalBody === body) this.brushModalBody = null;
      if (this.brushModal === modal) this.brushModal = null;
    };
    this.brushModal = modal;
    modal.open();
  }

  private closeBrushModal() {
    this.brushModal?.close();
    this.brushModal = null;
  }

  private refreshBrushModal() {
    const body = this.brushModalBody;
    if (!body) return;
    body.empty();
    this.renderRouteLibrary(body, this.brushModalRoute);
  }

  private getRouteStudio() {
    const studio = routeStudioOf(this.host.plugin.settings);
    stripStaleDrawPreset(studio);
    return studio;
  }

  /** 编辑事务：快照 → 改 → 落盘 → 一条撤销。所有结构性改动都走这里。 */
  private editStudio(label: string, mutate: () => void, opts: { refresh?: boolean } = {}) {
    const studio = this.getRouteStudio();
    const before = cloneStudio(studio);
    mutate();
    const after = cloneStudio(studio);
    this.commitStudio({ refresh: opts.refresh !== false });
    this.host.pushOp(label, () => this.restoreStudio(before), () => this.restoreStudio(after));
  }

  /** 撤销/重做回填：原地替换当前图志那一份，落盘后重画并刷新面板。 */
  private restoreStudio(snap: RouteStudioData) {
    replaceStudio(this.getRouteStudio(), snap);
    void this.host.plugin.saveData(studioForSave(this.host.plugin.settings));
    this.host.invalidate();
    this.host.dock.refreshToolBody("routes");
    this.host.dock.refreshToolBody("draw");
  }

  /** 滑杆手势：按下记一次快照，松手补一条撤销（拖一整下只占一步）。 */
  private gestureSnap: RouteStudioData | null = null;
  private beginGesture() {
    this.gestureSnap = cloneStudio(this.getRouteStudio());
  }
  private endGesture(label: string) {
    const before = this.gestureSnap;
    this.gestureSnap = null;
    if (!before) return;
    const after = cloneStudio(this.getRouteStudio());
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    this.host.pushOp(label, () => this.restoreStudio(before), () => this.restoreStudio(after));
  }

  /** 工作台唯一的写盘出口：走 plugin.saveData 串行队列 + 重画 + 需要时刷新路线面板。
   *  activePreset 是会话态，写盘副本里剥掉，避免跨会话残留。 */
  private studioSaveTimer = 0;
  private commitStudio(opts: { refresh?: boolean; debounceMs?: number; liveDraw?: boolean } = {}) {
    if (opts.liveDraw) this.host.invalidate(); // 滑杆先动画布，不等防抖
    const write = () => {
      void this.host.plugin.saveData(studioForSave(this.host.plugin.settings));
      this.host.invalidate();
      if (opts.refresh) {
        this.host.dock.refreshToolBody("routes");
        this.host.dock.refreshToolBody("draw");
      }
    };
    if (this.studioSaveTimer) {
      window.clearTimeout(this.studioSaveTimer);
      this.studioSaveTimer = 0;
    }
    if (opts.debounceMs) {
      this.studioSaveTimer = window.setTimeout(() => {
        this.studioSaveTimer = 0;
        write();
      }, opts.debounceMs);
    } else {
      write();
    }
  }

  /** 独立「绘制」工具：预设 → 骨架 → 皮肤层 → 动画段 → 途经（方案 B 三层）。 */
  renderRouteDraw(container: HTMLElement): void {
    container.empty();
    container.addClass("fy-route-studio");
    container.addClass("fy-route-draw");
    const studio = this.getRouteStudio();
    const head = container.createDiv({ cls: "fy-rs-head" });
    const title = head.createDiv({ cls: "fy-rs-title" });
    title.createSpan({ text: "绘制" });
    title.createSpan({ cls: "fy-rs-count", text: `骨架 · ${studio.skeletons.length} 条` });
    const body = container.createDiv({ cls: "fy-rs-body" });
    body.onscroll = () => { this.routeDrawScroll = body.scrollTop; };
    this.renderRouteDrawBody(body);
    body.scrollTop = this.routeDrawScroll;
  }

  private renderRouteDrawBody(body: HTMLElement): void {
    const studio = this.getRouteStudio();
    const drawing = activeDrawPreset();
    // 仅 UI 状态（选中哪条骨架）用这个：不产生撤销项
    const redraw = () => this.commitStudio({ refresh: true });

    const sec = (title: string) => body.createDiv({ cls: "fy-rsg", text: title });
    const row = (parent: HTMLElement) => parent.createDiv({ cls: "fy-rsr" });

    // 本场已加入的素材（骨架 / 皮肤 / 动画各自独立）；没点亮演出时按钮置灰
    const activeShow = this.host.plugin.settings.activeScene;
    const showKeys = new Set((activeShow ? this.host.plugin.showLanesOf(activeShow) : null)?.flat() ?? []);
    const inShow = (key: string) => showKeys.has(key);
    const toggleMaterial = (key: string, on: boolean) => {
      if (!activeShow) { new Notice("先点亮一场演出"); return; }
      void this.host.plugin.toggleShowMaterial(key, on).then((ok) => {
        if (ok) this.host.dock.refreshToolBody("draw");
      });
    };

    // 引用体检：只有坏引用时才出现（没坏不添乱）
    const health = routeHealthOf(studio, this.placeIdSet());
    if (!health.clean) {
      const bar = body.createDiv({ cls: "fy-rs-health" });
      const viaCount = health.missing.filter((m) => m.kind === "via").length;
      bar.createSpan({
        text: `引用体检：${health.brokenSkeletons.length} 条骨架端点失效` +
          ` · ${viaCount} 个途经失效 · ${health.orphanSkins.length + health.orphanAnims.length} 份孤儿皮肤/动画`,
      });
      const fix = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "清理" });
      fix.onclick = () => new ConfirmModal(this.host.app, {
        title: "清理骨架坏引用",
        body: `会删除 ${health.brokenSkeletons.length} 条端点失效的骨架、摘掉 ${viaCount} 个失效途经点，` +
          `并清掉 ${health.orphanSkins.length + health.orphanAnims.length} 份孤儿皮肤/动画。可用 Ctrl+Z 撤销。`,
        confirmText: "清理",
        danger: true,
        onConfirm: () => {
          let r = { droppedSkeletons: 0, droppedVias: 0, droppedOrphans: 0 };
          this.editStudio("清理骨架坏引用", () => {
            r = cleanRouteHealth(studio, this.placeIdSet());
          });
          new Notice(
            `已清理：骨架 ${r.droppedSkeletons} · 途经 ${r.droppedVias} · 孤儿皮肤/动画 ${r.droppedOrphans}`
          );
        },
      }).open();
    }

    const presetHead = sec("画笔预设 · 内置只读，自定义可编");
    presetHead.addClass("fy-rsg-h");
    const presetName = drawing ? allPresets(studio).find((p) => p.id === drawing)?.name ?? drawing : "";
    presetHead.createSpan({
      cls: "fy-rs-meta",
      text: drawing ? `绘制中：${presetName}` : "未绘制 · Alt 拖拽走默认直线",
    });
    const exitDraw = presetHead.createEl("button", { cls: "fy-btn fy-btn-mini", text: "退出绘制" });
    exitDraw.disabled = !drawing;
    exitDraw.onclick = () => { exitDraw.blur(); this.host.exitRouteDrawMode(); };

    const presetRow = row(body);
    for (const p of allPresets(studio)) {
      const on = drawing === p.id;
      const b = presetRow.createEl("button", {
        cls: "fy-btn fy-btn-mini" + (on ? " is-primary" : ""),
        text: p.name,
      });
      b.title = `${p.curve} · 采样 ${p.spacing}px · 吸附 ${p.snapPx}px${p.builtin ? "（内置）" : "（自定义）"}`;
      b.onclick = () => {
        if (on) this.host.exitRouteDrawMode();
        else this.host.enterRouteDrawMode(p.id);
        new Notice(on ? "已退出绘制模式" : `绘制预设「${p.name}」：按住标点起笔，拖到另一个标点松手`);
      };
    }
    const editPresets = presetRow.createEl("button", { cls: "fy-btn fy-btn-mini", text: "编辑预设…" });
    editPresets.onclick = () => {
      new RoutePresetModal(this.host.app, {
        presets: studio.customPresets,
        onSave: (next: RouteBrushPreset[]) => {
          this.editStudio("编辑画笔预设", () => {
            studio.customPresets = next.map((p) => ({ ...p }));
          });
        },
      }).open();
    };

    sec(`骨架 · ${studio.skeletons.length}`).addClass("fy-rsg-h");
    const list = body.createDiv({ cls: "fy-rslist" });
    if (!studio.skeletons.length) {
      list.createDiv({ cls: "fy-rs-hint", text: "选一个预设进入绘制态，在地图上按住标点拖到另一个标点松手；「退出绘制」或 Esc 退出。" });
    }
    for (const sk of studio.skeletons) {
      const r = row(list);
      r.toggleClass("is-on", studio.activeSkeleton === sk.id);
      r.createSpan({ text: sk.name });
      r.createSpan({ cls: "fy-rs-meta", text: `${sk.points.length} 点${sk.viaIds.length ? ` · 途经 ${sk.viaIds.length}` : ""}` });
      r.onclick = () => { studio.activeSkeleton = sk.id; redraw(); };
      const showBtn = r.createEl("button", {
        cls: "fy-btn fy-btn-mini" + (inShow(skeletonKey(sk.id)) ? " is-primary" : ""),
        text: inShow(skeletonKey(sk.id)) ? "出本场" : "入本场",
      });
      showBtn.title = "把整条骨架加入/移出正在点亮的演出";
      showBtn.disabled = !activeShow;
      showBtn.onclick = (ev) => {
        ev.stopPropagation();
        toggleMaterial(skeletonKey(sk.id), !inShow(skeletonKey(sk.id)));
      };
      const del = r.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删" });
      del.onclick = (ev) => {
        ev.stopPropagation();
        new ConfirmModal(this.host.app, {
          title: "删除骨架",
          body: `「${sk.name}」及其皮肤层、动画段会一起删除。删除后可用 Ctrl+Z 撤销。`,
          confirmText: "删除",
          danger: true,
          onConfirm: () => this.editStudio(`删除骨架「${sk.name}」`, () => {
            studio.skeletons = studio.skeletons.filter((x) => x.id !== sk.id);
            delete studio.skins[sk.id];
            delete studio.anims[sk.id];
            if (studio.activeSkeleton === sk.id) studio.activeSkeleton = studio.skeletons[0]?.id;
          }),
        }).open();
      };
    }

    const active = studio.skeletons.find((x) => x.id === studio.activeSkeleton);
    if (!active) return;

    sec(`皮肤层 · ${(studio.skins[active.id] ?? []).length}`).addClass("fy-rsg-h");
    const presetSkinRow = body.createDiv({ cls: "fy-rsr" });
    presetSkinRow.createSpan({ cls: "fy-rs-meta", text: "风格预设" });
    for (const p of SKIN_PRESETS) {
      const b = presetSkinRow.createEl("button", { cls: "fy-btn fy-btn-mini", text: p.name });
      b.title = p.hint;
      b.onclick = () => this.editStudio(`套用皮肤预设「${p.name}」`, () => {
        studio.skins[active.id] = skinLayersFromPreset(p.id);
      });
    }
    const skins = studio.skins[active.id] ?? [];
    for (const layer of skins) {
      const r = row(body);
      const on = r.createEl("button", { cls: "fy-btn fy-btn-mini" + (layer.on ? " is-primary" : ""), text: layer.on ? "开" : "关" });
      on.onclick = () => this.editStudio(`切换皮肤层「${layer.name}」`, () => { layer.on = !layer.on; });
      const color = r.createEl("input", { type: "color" });
      color.value = layer.color;
      color.onfocus = () => this.beginGesture();
      color.oninput = () => {
        layer.color = color.value;
        // 颜色拖动是高频输入：先重画，防抖落盘；一次手势只记一条撤销
        this.commitStudio({ liveDraw: true, debounceMs: 200 });
      };
      color.onchange = () => this.endGesture(`改皮肤层颜色「${layer.name}」`);
      const w = r.createEl("input", { type: "number" });
      w.value = String(layer.width); w.min = "0.5"; w.max = "16"; w.step = "0.5"; w.title = "线宽";
      w.onfocus = () => this.beginGesture();
      w.onchange = () => {
        layer.width = Number(w.value);
        this.commitStudio({ liveDraw: true });
        this.endGesture(`改皮肤层线宽「${layer.name}」`);
      };
      const op = r.createEl("input", { type: "range" });
      op.min = "0"; op.max = "1"; op.step = "0.05"; op.value = String(layer.opacity); op.title = "透明度";
      op.onpointerdown = () => this.beginGesture();
      op.oninput = () => { layer.opacity = Number(op.value); this.commitStudio({ liveDraw: true, debounceMs: 200 }); };
      op.onchange = () => this.endGesture(`改皮肤层透明度「${layer.name}」`);
      const arrow = r.createEl("select");
      arrow.title = "箭头";
      for (const [v, label] of [["none", "无箭头"], ["end", "末端箭头"], ["along", "沿线箭头"]] as const) {
        arrow.createEl("option", { text: label, value: v });
      }
      arrow.value = layer.arrow ?? "none";
      arrow.onchange = () => this.editStudio(`改箭头「${layer.name}」`, () => {
        layer.arrow = arrow.value === "end" || arrow.value === "along" ? arrow.value : "none";
      });
      // 段作用域：整条线 / 第 i 段（锚点 i→i+1）
      const segSel = r.createEl("select");
      segSel.title = "只画在哪一段（按站点顺序）";
      segSel.createEl("option", { text: "整条", value: "" });
      const anchorN = Math.max(2, anchorsOf(active).length);
      for (let i = 0; i < anchorN - 1; i++) {
        segSel.createEl("option", { text: `第${i + 1}段`, value: String(i) });
      }
      segSel.value = layer.segment == null ? "" : String(layer.segment);
      segSel.onchange = () => this.editStudio(`改皮肤层作用域「${layer.name}」`, () => {
        layer.segment = segSel.value === "" ? undefined : Number(segSel.value);
      });
      r.createSpan({ cls: "fy-rs-meta", text: layer.name });
      const skinShow = r.createEl("button", {
        cls: "fy-btn fy-btn-mini" + (inShow(skinKey(active.id, layer.id)) ? " is-primary" : ""),
        text: inShow(skinKey(active.id, layer.id)) ? "出" : "入",
      });
      skinShow.title = "只把这一层皮肤加入/移出本场";
      skinShow.disabled = !activeShow;
      skinShow.onclick = () => toggleMaterial(skinKey(active.id, layer.id), !inShow(skinKey(active.id, layer.id)));
      const del = r.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删" });
      del.onclick = () => this.editStudio(`删除皮肤层「${layer.name}」`, () => {
        studio.skins[active.id] = skins.filter((x) => x.id !== layer.id);
      });
    }
    const addSkin = body.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 皮肤层" });
    addSkin.onclick = () => this.editStudio("新增皮肤层", () => {
      const l: RouteSkinLayer = {
        id: "skin_" + Date.now().toString(36),
        name: `层 ${(studio.skins[active.id]?.length ?? 0) + 1}`,
        color: "#b04a35", width: 1.6, opacity: 0.6, dash: "dashed", on: true,
      };
      (studio.skins[active.id] ??= []).push(l);
    });

    sec(`动画 · ${(studio.anims[active.id] ?? []).length}`).addClass("fy-rsg-h");
    const anims = studio.anims[active.id] ?? [];
    if (!anims.length) {
      body.createDiv({ cls: "fy-rs-hint", text: "未设动画：骨架按素材年代常显。加一段后，年份落进区间才播放。" });
    }
    for (const a of anims) {
      const r = row(body);
      r.createSpan({ text: a.mode === "travel" ? "点沿线走" : "线生长" });
      const from = r.createEl("input", { type: "number" });
      from.value = String(a.from); from.title = "起年";
      from.onchange = () => {
        const v = Number(from.value);
        if (!Number.isFinite(v)) { from.value = String(a.from); return; }
        this.editStudio(`改动画起年「${active.name}」`, () => { a.from = Math.min(v, a.to); });
      };
      const to = r.createEl("input", { type: "number" });
      to.value = String(a.to); to.title = "止年";
      to.onchange = () => {
        const v = Number(to.value);
        if (!Number.isFinite(v)) { to.value = String(a.to); return; }
        this.editStudio(`改动画止年「${active.name}」`, () => { a.to = Math.max(v, a.from); });
      };
      const animShow = r.createEl("button", {
        cls: "fy-btn fy-btn-mini" + (inShow(animKey(active.id, a.id)) ? " is-primary" : ""),
        text: inShow(animKey(active.id, a.id)) ? "出" : "入",
      });
      animShow.title = "只把这一段动画加入/移出本场";
      animShow.disabled = !activeShow;
      animShow.onclick = () => toggleMaterial(animKey(active.id, a.id), !inShow(animKey(active.id, a.id)));
      const del = r.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删" });
      del.onclick = () => this.editStudio("删除动画段", () => {
        studio.anims[active.id] = anims.filter((x) => x.id !== a.id);
      });
    }
    const animRow = body.createDiv({ cls: "fy-rsr" });
    for (const [mode, label] of [["travel", "＋ 点沿线走"], ["grow", "＋ 线生长"]] as const) {
      const b = animRow.createEl("button", { cls: "fy-btn fy-btn-mini", text: label });
      b.onclick = () => this.editStudio(`新增${mode === "travel" ? "点沿线走" : "线生长"}动画`, () => {
        const w = this.animWindowOf(active);
        const clip: RouteAnimClip = { id: "anim_" + Date.now().toString(36), mode, from: w.start, to: w.end };
        (studio.anims[active.id] ??= []).push(clip);
      });
    }

    sec(`途经 · ${active.viaIds.length}`).addClass("fy-rsg-h");
    if (!active.viaIds.length) {
      body.createDiv({ cls: "fy-rs-hint", text: "绘制时，线附近（吸附半径内）的标点会自动记为途经，之后骨架始终穿过它们。" });
    }
    const viaRow = body.createDiv({ cls: "fy-rs-chips" });
    for (const id of active.viaIds) {
      const p = this.host.plugin.index.places.find((x) => x.id === id);
      const chip = viaRow.createEl("button", { cls: "fy-rs-chip is-on", text: `${p?.label || p?.title || "已失效"} ×` });
      chip.title = "从途经点里移除（不改骨架形状）";
      chip.onclick = () => this.editStudio(`移除途经「${p?.title ?? id}」`, () => {
        active.viaIds = active.viaIds.filter((x) => x !== id);
      });
    }

    // 战事（事件，不属于线本体）：读写 routeStudios.engagements[sk.id]
    const engLines = studio.engagements?.[active.id] ?? [];
    const engHead = sec(`战事 · ${engLines.length}`);
    engHead.addClass("fy-rsg-h");
    engHead.createSpan({ cls: "fy-rs-meta", text: "事件：引用本线的站点与年份" });
    const engBtn = body.createEl("button", {
      cls: "fy-btn fy-btn-mini",
      text: engLines.length ? "编排战事…" : "＋ 编排战事",
    });
    engBtn.onclick = () => {
      const names = anchorsOf(active).map((a) => a.name);
      new EngagementModal(this.host.app, active.name, names, engLines, async (lines) => {
        this.editStudio(`编排「${active.name}」的战事`, () => {
          const table = (studio.engagements ??= {});
          if (lines.length) table[active.id] = lines;
          else delete table[active.id];
        }, { refresh: true });
      }, this.host.plugin.settings.lastUserYear ?? 0).open();
    };
  }

  /** 当前图志全部标点 id（引用体检用） */
  private placeIdSet(): Set<string> {
    return new Set(this.host.plugin.index.places.map((p) => p.id));
  }

  /** 动画段默认时间窗：素材存在区间 → 本场区间 → 当前年份 +30 年。 */
  private animWindowOf(sk: { fromId: string; toId: string }): { start: number; end: number } {
    const rangeOf = (id: string) => {
      const p = this.host.plugin.index.places.find((x) => x.id === id);
      return p && p.start != null && p.end != null ? { start: p.start, end: p.end } : null;
    };
    const path = this.host.plugin.settings.activeScene;
    const n = this.host.plugin.index.sceneNotes.find((x) => x.path === path);
    return defaultAnimWindow({
      fromRange: rangeOf(sk.fromId),
      toRange: rangeOf(sk.toId),
      // 未点亮演出时不要把上一场的区间当默认值
      sceneRange: this.host.plugin.settings.activeScene ? n?.range ?? null : null,
      currentYear: this.host.plugin.settings.lastUserYear ?? null,
    });
  }

  private renderRouteLibrary(body: HTMLElement, route: FangyuRoute | null) {
    if (!route) {
      const hint = body.createDiv({ cls: "fy-rs-hint" });
      hint.setText("未选中路线：点一个笔刷，设成新路线的默认笔刷。");
    }
    const chips = body.createDiv({ cls: "fy-rs-chips" });
    const grid = body.createDiv({ cls: "fy-rs-grid" });
    // 搜索框与图层面板同款（刻度尺 + 命中跳转）；网格只放命中的笔刷，
    // 所以「命中数」就是卡片数，「总数」用全库笔刷数
    const sf = makeSearchField(body, {
      placeholder: "搜索笔刷 · 行军 / 水战 / 自定义",
      cls: "fy-rs-search",
      onChange: (q) => {
        this.routeStudioSearch = q;
        this.routeBrushPos = 0;
        this.renderRouteBrushGrid(grid, route);
        sf.report(grid.querySelectorAll(".fy-rs-card").length, allRouteBrushes().length);
      },
      onStep: (dir) => this.stepBrushHit(sf, dir, grid),
    });
    sf.setValue(this.routeStudioSearch);
    const paint = () => {
      for (const c of Array.from(chips.children)) {
        (c as HTMLElement).toggleClass("is-on", (c as HTMLElement).dataset.filter === this.routeStudioFilter);
      }
      this.renderRouteBrushGrid(grid, route);
      sf.report(grid.querySelectorAll(".fy-rs-card").length, allRouteBrushes().length);
    };
    const groups = ["全部", ...ROUTE_BRUSH_GROUPS];
    for (const g of groups) {
      const b = chips.createEl("button", { cls: "fy-rs-chip" + (this.routeStudioFilter === g ? " is-on" : ""), text: g });
      b.dataset.filter = g;
      b.onclick = () => {
        this.routeStudioFilter = g;
        paint();
      };
    }
    this.renderRouteBrushGrid(grid, route);

    const foot = body.createDiv({ cls: "fy-rs-foot" });
    const newBrush = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 当前存为笔刷" });
    newBrush.disabled = !route;
    newBrush.onclick = () => route && void this.createBrushFromRoute(route);
    const openBook = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "路线册" });
    openBook.onclick = () => { this.closeBrushModal(); void this.openRouteBook(route); };
    const merge = foot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "整理旧路线" });
    merge.onclick = () => { this.closeBrushModal(); new RouteBookMigrateModal(this.host.app, this.host.plugin).open(); };
    const newRoute = foot.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "新建路线" });
    newRoute.onclick = () => { this.closeBrushModal(); this.openNewRoute(); };
  }

  /** ↑↓ 跳到上/下一个命中的笔刷卡：滚进视野并标一下（不自动应用——应用是点击的事） */
  private stepBrushHit(sf: SearchField, dir: 1 | -1, grid: HTMLElement) {
    const cards = Array.from(grid.querySelectorAll<HTMLElement>(".fy-rs-card"));
    if (!cards.length) return;
    const i = stepHits(cards, dir, this.routeBrushPos, (el) => {
      grid.querySelectorAll(".is-hitpos").forEach((n) => n.removeClass("is-hitpos"));
      el.addClass("is-hitpos");
      el.scrollIntoView({ block: "nearest" });
    });
    if (i >= 0) {
      this.routeBrushPos = i;
      sf.setPos(i, cards.length);
    }
  }

  private renderRouteBrushGrid(grid: HTMLElement, route: FangyuRoute | null) {
    grid.empty();
    const q = this.routeStudioSearch.trim().toLowerCase();
    const all = allRouteBrushes();
    const list = all.filter((b) => {
      if (this.routeStudioFilter !== "全部" && b.group !== this.routeStudioFilter) return false;
      return !q || `${b.name} ${b.group}`.toLowerCase().includes(q);
    });
    if (!list.length) {
      grid.createDiv({ cls: "fy-rs-empty", text: "没有匹配的笔刷" });
      return;
    }
    const customIds = new Set(customRouteBrushList().map((b) => b.id));
    const isUserBrush = (id: string) => customIds.has(id);
    const defaultId = this.host.plugin.settings.defaultRouteBrushId;
    for (const brush of list) {
      const card = grid.createEl("button", {
        cls: "fy-rs-card" + (route?.brushId === brush.id ? " is-on" : "") + (!route && defaultId === brush.id ? " is-default" : ""),
        attr: { "aria-label": `应用笔刷 ${brush.name}` },
      });
      card.title = `${brush.name} · ${brush.group}${brush.builtin ? "" : " · 自定义"}`;
      const cv = card.createEl("canvas", { cls: "fy-rs-thumb" });
      drawRouteBrushPreview(cv, brush, { color: route ? this.host.routeColor(route) : "#8c6d4f", width: 240, height: 80 });
      const name = card.createDiv({ cls: "fy-rs-name" });
      name.createSpan({ text: brush.name });
      if (!route && defaultId === brush.id) name.createSpan({ cls: "fy-rs-badge", text: "默认" });
      else if (isUserBrush(brush.id)) name.createSpan({ cls: "fy-rs-badge", text: "自定义" });
      card.createDiv({ cls: "fy-rs-meta", text: `${brush.group} · ${brush.spec.dash === "custom" ? "断线" : brush.spec.dash === "solid" ? "实线" : brush.spec.dash === "dotted" ? "点线" : brush.spec.dash === "sparse" ? "疏点" : brush.spec.dash === "dashdot" ? "点划" : "虚线"}` });
      card.onclick = () => void this.applyRouteBrush(route, brush);
      if (customIds.has(brush.id)) {
        card.oncontextmenu = (ev) => {
          ev.preventDefault();
          const menu = new Menu();
          menu.addItem((mi) =>
            mi.setTitle("删除自定义笔刷").setIcon("trash-2").onClick(() => void this.deleteCustomBrush(brush))
          );
          menu.showAtMouseEvent(ev);
        };
      }
    }
  }

  private async applyRouteBrush(route: FangyuRoute | null, brush: RouteBrush) {
    if (!route) {
      this.host.plugin.settings.defaultRouteBrushId = brush.id;
      await this.host.plugin.saveSettings();
      this.host.dock.refreshToolBody("props");
      this.closeBrushModal();
      new Notice(`新路线默认笔刷：${brush.name}`);
      return;
    }
    this.routeStudioScope = null;
    const clearKeys = ROUTE_STYLE_KEYS;
    if (route.bookPath) {
      await this.editBookRoute(
        route,
        (item) => {
          item["笔刷"] = brush.id;
          for (const k of clearKeys) delete item[k];
        },
        `应用笔刷 · ${brush.name}`
      );
    } else {
      await this.patchRouteNote(
        route.path,
        (raw) => {
          let out = setFieldLine(raw, ["笔刷", "brush"], brush.id);
          for (const k of clearKeys) out = setFieldLine(out, [k], null);
          return out;
        },
        `应用笔刷 · ${brush.name}`
      );
    }
    this.host.focusRouteByPath(route.path);
    this.host.dock.refreshToolBody("props");
    this.closeBrushModal();
    new Notice(`已应用笔刷「${brush.name}」；整条覆盖已清空，段覆盖保留`);
  }

  private async createBrushFromRoute(route: FangyuRoute) {
    const spec = this.routeSpecOf(route, null);
    const brush = makeRouteBrush(`自定义·${route.name}`, spec);
    const st = this.host.plugin.settings;
    st.customRouteBrushes = [...(st.customRouteBrushes ?? []), brush];
    setCustomRouteBrushes(st.customRouteBrushes);
    await this.host.plugin.saveSettings();
    await this.applyRouteBrush(route, brush);
    this.host.dock.refreshToolBody("props");
    this.refreshBrushModal();
    new Notice(`已存为笔刷：${brush.name}`);
  }

  private async deleteCustomBrush(brush: RouteBrush) {
    const st = this.host.plugin.settings;
    const before = [...(st.customRouteBrushes ?? [])];
    const beforeDefault = st.defaultRouteBrushId;
    st.customRouteBrushes = before.filter((b) => b.id !== brush.id);
    if (st.defaultRouteBrushId === brush.id) delete st.defaultRouteBrushId;
    const after = [...st.customRouteBrushes];
    const afterDefault = st.defaultRouteBrushId;
    setCustomRouteBrushes(st.customRouteBrushes);
    await this.host.plugin.saveSettings();
    const restore = async (list: typeof before, defaultId: string | undefined) => {
      const s = this.host.plugin.settings;
      s.customRouteBrushes = list;
      if (defaultId) s.defaultRouteBrushId = defaultId;
      else delete s.defaultRouteBrushId;
      setCustomRouteBrushes(list);
      await this.host.plugin.saveSettings();
      this.host.refresh();
      this.host.dock.refreshToolBody("props");
      this.refreshBrushModal();
    };
    this.host.pushOp(`删除笔刷「${brush.name}」`, () => restore(before, beforeDefault), () => restore(after, afterDefault));
    this.host.dock.refreshToolBody("props");
    this.refreshBrushModal();
    new Notice(`已删除笔刷「${brush.name}」（Ctrl+Z 可撤销）`);
  }

  /** 读路线当前的 `交战:` 原文。编排器编辑的是文本 DSL 而不是解析结果——
   *  手写的 `站@lat,lng` 内联坐标只有原文里还在，从对象回写会把它丢掉。 */
  private async readEngagementLines(route: FangyuRoute): Promise<string[]> {
    const src = route.bookPath ?? route.path;
    const f = this.host.app.vault.getAbstractFileByPath(src);
    if (!(f instanceof TFile)) return [];
    const raw = await this.host.app.vault.read(f);
    let v: unknown;
    if (route.bookPath) {
      const doc = readRouteBook(raw);
      const hit = doc ? findRouteItem(doc, route.id, route.name) : null;
      v = hit?.item["交战"] ?? hit?.item["engagement"];
    } else {
      const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
      if (!m) return [];
      try {
        const fm = parseYaml(m[1]) as Record<string, any> | null;
        v = fm?.["交战"] ?? fm?.engagement;
      } catch {
        return [];
      }
    }
    if (v == null || v === "") return [];
    return (Array.isArray(v) ? v : [v]).map((x) => String(x));
  }

  private async writeEngagements(route: FangyuRoute, lines: string[]): Promise<boolean> {
    if (route.bookPath) {
      return this.editBookRoute(
        route,
        (item) => {
          if (lines.length) item["交战"] = lines;
          else {
            delete item["交战"];
            delete item["engagement"];
          }
        },
        "战事编排"
      );
    }
    // 旧笔记：单行 flow 数组，setFieldLine 只认字符串值
    const value = lines.length ? `[${lines.map((l) => JSON.stringify(l)).join(", ")}]` : null;
    return this.editRouteNote(route.path, (raw) => setFieldLine(raw, ["交战", "engagement"], value), "战事编排");
  }

  /** 打开战事编排器；保存后把播放头挪到最后命中年，演出立刻看得见 */
  openEngagementEditor(route: FangyuRoute) {
    void (async () => {
      const lines = await this.readEngagementLines(route);
      new EngagementModal(
        this.host.app,
        route.name,
        route.stops.map((s) => s.name),
        lines,
        async (next) => {
          if (!(await this.writeEngagements(route, next))) {
            new Notice("没写成：内容没变或文件读不到");
            return;
          }
          const year = engagementClashYear(next);
          if (year != null) this.host.setYear(year);
          new Notice(next.length ? `战事已保存：${next.length} 场 · Ctrl+Z 可撤销` : "已清空这条路线的战事");
        },
        route.start ?? 0
      ).open();
    })();
  }

  private async openRouteBook(route?: FangyuRoute | null) {
    const path = route ? (route.bookPath ?? route.path) : await this.ensureRouteBook();
    if (!path) return;
    const f = this.host.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await this.host.app.workspace.getLeaf(false).openFile(f);
  }

  private routeSpecOf(route: FangyuRoute, seg: number | null): RouteBrushSpec {
    const brush = routeBrushById(route.brushId);
    const segSt = seg == null ? undefined : route.segStyles?.[seg];
    const base: RouteBrushSpec = {
      ...ROUTE_BRUSH_DEFAULTS,
      ...(brush?.spec ?? {}),
      color: route.color ?? (brush && brush.spec.color !== "auto" ? brush.spec.color : "auto"),
      dash: route.dash,
      dashPattern: route.dashPattern ?? [10, 4],
      width: route.width,
      curve: route.curve,
      arrow: route.arrow,
      arrowShape: route.arrowShape ?? "tri",
      arrowSpacing: route.arrowSpacing ?? 0,
      flow: route.flow,
      flowMode: route.flowMode ?? "dash",
      texture: route.texture ?? "none",
      taper: route.taper ?? 0,
      opacity: route.opacity ?? 1,
      casing: route.casing !== false,
      glow: route.glow ?? 0,
      label: route.label ?? false,
      stopMarks: route.stopMarks !== false,
    };
    if (segSt) Object.assign(base, segSt);
    return base;
  }

  private async writeRouteStyleField(
    route: FangyuRoute,
    key: keyof RouteBrushSpec,
    value: string | number | boolean | number[] | null
  ) {
    const seg = this.routeStudioScope;
    const cn = (seg != null ? SEG_KEY_CN[key] : undefined) ?? STYLE_KEY_CN[key] ?? String(key);
    const label = `路线样式 · ${cn}`;
    if (seg != null) {
      const rawValue =
        value == null ? null : Array.isArray(value) ? value.join(",") : typeof value === "boolean" ? (value ? "是" : "否") : value;
      await this.writeSegStyle(route.path, seg, { [cn]: rawValue }, label);
      return;
    }
    if (route.bookPath) {
      await this.editBookRoute(
        route,
        (item) => {
          if (value == null) delete item[cn];
          else item[cn] = value;
          if (key === "dash" && value !== "custom") delete item["线型图案"];
        },
        label
      );
      return;
    }
    await this.patchRouteNote(
      route.path,
      (raw) => {
        const keys = key === "color" ? [cn, "颜色", String(key)] : [cn, String(key)];
        let out = setFieldLine(raw, keys, value == null ? null : this.yamlValue(value));
        if (key === "dash" && value !== "custom") out = setFieldLine(out, ["线型图案", "dashPattern"], null);
        return out;
      },
      label
    );
  }

  private yamlValue(value: string | number | boolean | number[]): string {
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "boolean") return value ? "是" : "否";
    return String(value);
  }

  private mutateRouteSpec(route: FangyuRoute, key: string, value: number | boolean | string) {
    if (this.routeStudioScope == null) {
      (route as any)[key] = value;
      return;
    }
    route.segStyles = route.segStyles ?? [];
    const cur = route.segStyles[this.routeStudioScope] ?? (route.segStyles[this.routeStudioScope] = {});
    (cur as any)[key] = value;
  }

  /** 路线样式控件。basic = 高频 6 项（与顶栏快捷条同一组字段）；
   *  full = 其余 11 项，默认折叠在「完整样式」里。 */
  private renderRouteStyleControls(body: HTMLElement, route: FangyuRoute, tier: "basic" | "full" = "full") {
    const seg = this.routeStudioScope;
    const spec = this.routeSpecOf(route, seg);
    const ov = seg == null ? (route.brushOverrides ?? {}) : ((route.segStyles?.[seg] as any) ?? {});
    const hasOv = (key: string) => Object.prototype.hasOwnProperty.call(ov, key);

    const group = (title: string) => {
      const g = body.createDiv({ cls: "fy-rs-group" });
      g.createDiv({ cls: "fy-rs-group-h", text: title });
      return g;
    };
    const row = (g: HTMLElement, label: string, key: string) => {
      const r = g.createDiv({ cls: "fy-rs-field" });
      r.createSpan({ cls: "fy-rs-k", text: label });
      const ctl = r.createDiv({ cls: "fy-rs-ctl" });
      r.createSpan({ cls: "fy-rs-ov" + (hasOv(key) ? " is-on" : "") });
      return ctl;
    };
    const segmented = (g: HTMLElement, key: keyof RouteBrushSpec, label: string, options: Array<[string, string]>) => {
      const ctl = row(g, label, key);
      const wrap = ctl.createDiv({ cls: "fy-props-seg" });
      for (const [text, value] of options) {
        const b = wrap.createEl("button", { cls: "fy-rs-segbtn" + (String(spec[key]) === value ? " is-on" : ""), text });
        b.onclick = () => void this.writeRouteStyleField(route, key, value);
      }
    };
    const range = (g: HTMLElement, key: keyof RouteBrushSpec, label: string, min: number, max: number, step: number, fmt: (v: number) => string) => {
      const ctl = row(g, label, key);
      const input = ctl.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: String(min), max: String(max), step: String(step) } });
      input.value = String(spec[key] ?? min);
      const val = ctl.createSpan({ cls: "fy-props-val", text: fmt(Number(spec[key] ?? min)) });
      input.oninput = () => {
        const v = Number(input.value);
        val.setText(fmt(v));
        this.mutateRouteSpec(route, key, v);
        this.host.invalidate();
      };
      input.onchange = () => void this.writeRouteStyleField(route, key, Number(input.value));
    };
    const toggle = (g: HTMLElement, key: keyof RouteBrushSpec, label: string) => {
      const ctl = row(g, label, key);
      const sw = ctl.createDiv({ cls: "fy-switch" + (spec[key] ? " on" : "") });
      sw.onclick = () => void this.writeRouteStyleField(route, key, !spec[key]);
    };
    const colorControl = (g: HTMLElement) => {
      const ctl = row(g, "颜色", "color");
      const sw = ctl.createDiv({ cls: "fy-props-sw" });
      const auto = sw.createEl("button", { cls: "fy-props-auto" + (spec.color === "auto" ? " is-on" : ""), text: "自动" });
      auto.title = "跟随笔刷 / 图层 / 风格色";
      auto.onclick = () => void this.writeRouteStyleField(route, "color", null);
      for (const c of LAYER_PALETTE) {
        const b = sw.createEl("button", { cls: "fy-props-color" + (String(spec.color).toLowerCase() === c.toLowerCase() ? " is-on" : "") });
        b.style.background = c;
        b.title = c;
        b.onclick = () => void this.writeRouteStyleField(route, "color", c);
      }
    };

    if (tier === "basic") {
      const basic = group("基础");
      segmented(basic, "dash", "线型", [["实线", "solid"], ["虚线", "dashed"], ["点线", "dotted"], ["点划", "dashdot"], ["疏点", "sparse"], ["自定义", "custom"]]);
      if (spec.dash === "custom") {
        basic.createDiv({ cls: "fy-rs-stop-hint", text: "自定义线型的图案在下方「完整样式」里改。" });
      }
      range(basic, "width", "线宽", 1, 5, 0.1, (v) => v.toFixed(1));
      if (seg == null) range(basic, "curve", "曲率", 0, 0.7, 0.01, (v) => Math.round(v * 100) + "%");
      colorControl(basic);
      if (seg == null) segmented(basic, "arrow", "箭头", [["无", "none"], ["终点", "end"], ["起点", "start"], ["双向", "both"]]);
      range(basic, "flow", "流速", 0, 3, 0.1, (v) => v.toFixed(1));
      return;
    }

    const line = group("线形 · 进阶");
    if (spec.dash === "custom") {
      const ctl = row(line, "图案", "dashPattern");
      const input = ctl.createEl("input", { type: "text", cls: "fy-rs-input" });
      input.value = (spec.dashPattern ?? [10, 4]).join(",");
      input.onchange = () => {
        const arr = input.value.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
        if (arr.length) void this.writeRouteStyleField(route, "dashPattern", arr);
      };
    }
    range(line, "taper", "锥度", 0, 0.6, 0.05, (v) => Math.round(v * 100) + "%");

    const ink = group("墨色");
    toggle(ink, "casing", "衬底");
    range(ink, "glow", "外发光", 0, 10, 0.5, (v) => v.toFixed(1));

    if (seg == null) {
      const arrow = group("箭头");
      segmented(arrow, "arrowShape", "形状", [["三角", "tri"], ["燕尾", "barb"], ["空心", "open"], ["沿线", "repeat"]]);
      range(arrow, "arrowSpacing", "间距", 0, 72, 6, (v) => (v ? `${v}px` : "端点"));
    }

    const flow = group("流动");
    segmented(flow, "flowMode", "方式", [["虚线", "dash"], ["粒子", "particles"], ["脉冲", "pulse"], ["无", "none"]]);
    segmented(flow, "texture", "纹理", [["无", "none"], ["枕木", "rail"], ["航迹", "wake"], ["足迹", "foot"], ["火星", "ember"]]);
    range(flow, "opacity", "透明", 0.2, 1, 0.05, (v) => Math.round(v * 100) + "%");

    if (seg == null) {
      const marks = group("标注");
      toggle(marks, "label", "路线标签");
      toggle(marks, "stopMarks", "站点标记");
    }
  }

  /** 批量：反向 / 复制 / 合并 走整条；插站 / 拆分 认当前选中的「段 N」作用域。 */
  private renderRouteBatch(body: HTMLElement, route: FangyuRoute) {
    const seg = this.routeStudioScope;
    const book = !!route.bookPath;
    const slots = routeStopSlots(route);
    // 「段 N」按已解析站选，但写进原文要用它的 srcIndex；有缺失站时两者不相等
    const atSrc = seg != null ? route.stops[seg + 1]?.srcIndex ?? null : null;
    const g = body.createDiv({ cls: "fy-rs-group fy-rs-batch" });
    g.createDiv({ cls: "fy-rs-group-h", text: "结构动作" });
    const row = g.createDiv({ cls: "fy-rs-batch-row" });
    const btn = (text: string, title: string, enabled: boolean, run: () => void) => {
      const b = row.createEl("button", { cls: "fy-btn fy-btn-mini", text, title });
      b.disabled = !enabled;
      b.onclick = () => run();
      return b;
    };
    const needBook = "旧「一条一篇」的路线不支持：先用「整理旧路线」并入路线册";
    btn("反向", book ? "站序整条反过来，逐段样式与箭头方向跟着翻" : needBook, book, () => void this.reverseRoute(route));
    btn("复制", book ? "在同册里造一条同样式同站点的副本" : needBook, book, () => void this.duplicateRoute(route));
    btn("合并", book ? "把册里另一条线接到这条尾巴上" : needBook, book, () => this.openMergePicker(route));
    btn(
      "在此段插站",
      seg == null ? "先在上方选一段（段 N = 第 N 站 → 第 N+1 站）" : book ? "到地图上点一个标记或空白处" : needBook,
      atSrc != null && book,
      () => { if (atSrc != null) this.host.beginRouteInsertAt(atSrc); }
    );
    const splitBlocked = slots.some((s) => s.kind === "missing");
    btn(
      "在此段拆分",
      seg == null
        ? "先在上方选一段"
        : splitBlocked
          ? "这条路线有缺站：先在笔记里修好再拆，切点才对得上原文停靠"
          : seg > route.stops.length - 3
            ? "最后一段拆不出两半：两侧都要留得住站"
            : book
              ? "在这一段的终点劈开：前半保住原 id，后半叫「· 后半」"
              : needBook,
      seg != null && book && !splitBlocked && seg <= route.stops.length - 3,
      () => { if (atSrc != null) void this.splitRoute(route, atSrc); }
    );
  }

  /** 战事（`交战:`）摘要 + 编排入口。路线册和旧笔记都能编。 */
  private renderRouteEngagements(body: HTMLElement, route: FangyuRoute) {
    const list = route.engagements ?? [];
    const g = body.createDiv({ cls: "fy-rs-group fy-rs-eng" });
    g.createDiv({ cls: "fy-rs-group-h", text: list.length ? `共 ${list.length} 场` : "尚未编排" });
    for (const [i, eng] of list.entries()) {
      const clash = Math.max(...eng.sides.map((s) => Math.max(s.start, s.end)));
      const row = g.createDiv({ cls: "fy-rs-eng-row" });
      row.createSpan({ cls: "fy-rs-eng-n", text: `第 ${i + 1} 场 · ${formatYear(clash)}` });
      row.createSpan({
        cls: "fy-rs-eng-t",
        text: eng.sides
          .map((s) => {
            const r0 = s.outcome === "lose" ? " 败" : s.outcome === "win" ? " 胜" : s.outcome === "draw" ? " 和" : "";
            const k = s.kind === "cavalry" ? "(骑)" : s.kind === "navy" ? "(水)" : "";
            const from = s.path[0]?.name ?? "?";
            const to = s.path[s.path.length - 1]?.name ?? "?";
            return `${s.name}${k} ${from}→${to}${r0}`;
          })
          .join("  ⚔  "),
      });
      row.title = `第 ${i + 1} 场命中年 ${formatYear(clash)}；点「编排战事…」改`;
    }
    const btns = g.createDiv({ cls: "fy-rs-batch-row" });
    const open = btns.createEl("button", {
      cls: "fy-btn fy-btn-mini" + (list.length ? "" : " is-primary"),
      text: list.length ? "编排战事…" : "＋ 编排战事",
    });
    open.onclick = () => this.openEngagementEditor(route);
    if (list.length) {
      const clash = Math.max(...list.flatMap((e) => e.sides.map((s) => Math.max(s.start, s.end))));
      const jump = btns.createEl("button", { cls: "fy-btn fy-btn-mini", text: `跳到 ${formatYear(clash)}`, title: "播放头挪到最后一场的命中年，地图上演会战" });
      jump.onclick = () => this.host.setYear(clash);
    }
    if (!list.length) {
      g.createDiv({ cls: "fy-rs-stop-hint", text: "一方可写成「名 | 甲 > 乙 | 184..188 | 胜 | 骑」，多方用 ; 分隔。" });
    }
  }

  private async resetRouteStyle(route: FangyuRoute) {
    const seg = this.routeStudioScope;
    if (seg != null) {
      if (route.bookPath) {
        await this.editBookRoute(route, (item) => {
          const key = ["线段样式", "segStyles"].find((k) => Array.isArray(item[k])) ?? "线段样式";
          const list = Array.isArray(item[key]) ? [...item[key]] : [];
          list[seg] = {};
          item[key] = list;
        }, "清空段覆盖");
      } else {
        const empty: Record<string, null> = {};
        for (const k of ["线型", "颜色", "宽", "流动", "流动方式", "箭头", "箭头形状", "箭头间距", "纹理", "锥度", "透明度", "衬底", "发光"]) empty[k] = null;
        await this.writeSegStyle(route.path, seg, empty, "清空段覆盖");
      }
      return;
    }
    if (route.bookPath) {
      await this.editBookRoute(route, (item) => {
        for (const k of ROUTE_STYLE_KEYS) delete item[k];
      }, "清空整条覆盖");
    } else {
      await this.patchRouteNote(route.path, (raw) => {
        let out = raw;
        for (const k of ROUTE_STYLE_KEYS) out = setFieldLine(out, [k], null);
        return out;
      }, "清空整条覆盖");
    }
  }

  /** 属性面板 · 路线模式：数据 / 外观 / 场中三页。
   *  原路线工作室「当前」页的身份、站点、样式、批量、战事全部并到这里；
   *  坐标归地图、年代归轨道，这里只读。 */
  renderRouteProps(container: HTMLElement, r: FangyuRoute) {
    // 作用域是「当前这条路线」的编辑上下文：换路线必须复位，段数变少也要夹回来
    if ((r.path ?? null) !== this.routeStudioPath) {
      this.routeStudioPath = r.path;
      this.routeStudioScope = null;
    }
    if (this.routeStudioScope != null && this.routeStudioScope >= r.stops.length - 1) {
      this.routeStudioScope = null;
    }

    const head = container.createDiv({ cls: "fy-props-head" });
    const sw = head.createDiv({ cls: "fy-route-swatch" });
    sw.style.background = this.host.routeColor(r);
    head.createSpan({ cls: "fy-props-title", text: r.name });
    head.createSpan({ cls: "fy-props-n", text: `${routeStopSlots(r).length} 站` });

    /** 每个块显式带页签：mountWorkbench 按 data-wb-tab 分组，不靠标题正则猜。 */
    const block = (tab: "stage" | "look" | "data", title: string): HTMLElement => {
      const b = container.createDiv({ cls: "fy-props-block" });
      b.dataset.wbTab = tab;
      b.createDiv({ cls: "fy-props-sec", text: title });
      return b;
    };
    const row = (parent: HTMLElement, label: string) => {
      const el = parent.createDiv({ cls: "fy-optrow fy-props-row" });
      el.createSpan({ cls: "fy-props-label", text: label });
      return el;
    };

    // ── 数据 · 身份：路线名 / 归属图层 / 坐标 / 年代 ──
    const idBlock = block("data", "数据 · 身份");
    const nameRow = row(idBlock, "路线名");
    const nameInp = nameRow.createEl("input", { cls: "fy-props-edit", type: "text" });
    nameInp.value = r.name;
    nameInp.spellcheck = false;
    nameInp.title = "只改这条路线自己的名字；站点的坐标/链接、演出里的引用都按路径走，不跟名字变";
    nameInp.onkeydown = (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        nameInp.blur();
      } else if (ev.key === "Escape") {
        nameInp.blur();
      }
    };
    nameInp.onchange = async () => {
      const v = nameInp.value.trim();
      if (!v) {
        new Notice("方舆：路线名称不能为空，未改动", 5000);
        nameInp.value = r.name;
        return;
      }
      if (v === r.name) return;
      await this.writeRouteField(r.path, ["名称", "name"], v, "重命名路线");
    };

    const layRow = row(idBlock, "归属图层");
    const lsel = layRow.createEl("select", { cls: "fy-props-select" });
    lsel.createEl("option", { text: "不挂靠", value: "" });
    for (const l of [...this.host.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      lsel.createEl("option", { text: l.name, value: l.name });
    }
    if (r.layer && !this.host.plugin.settings.layers.some((l) => l.name === r.layer)) {
      lsel.createEl("option", { text: r.layer, value: r.layer });
    }
    lsel.value = r.layer ?? "";
    lsel.title = "挂到哪个分组；显隐与颜色默认跟随那一层";
    lsel.onchange = () => void this.writeRouteField(r.path, ["挂靠", "layer"], lsel.value || null);

    const coordRow = row(idBlock, "坐标");
    coordRow.createSpan({ cls: "fy-props-ro", text: `由 ${routeStopSlots(r).length} 个站点决定` });
    coordRow.title = "路线没有独立坐标：站点的位置在地图上拖；这里不重复给输入框";

    const spanRow = row(idBlock, "年代");
    spanRow.createSpan({ cls: "fy-props-ro", text: formatSpan(r.start, r.end) || "无" });
    spanRow.title = "改区间请到「轨道」面板拖这条线";

    if (this.host.routeLocked(r)) {
      const ban = idBlock.createDiv({ cls: "fy-rs-locked" });
      ban.createSpan({ cls: "fy-rs-locked-t", text: `🔒 挂靠图层「${r.layer}」已锁定：地图上选不中这条线，站点也拖不动` });
      const unlock = ban.createEl("button", { cls: "fy-btn fy-btn-mini", text: "解锁" });
      unlock.onclick = () => {
        const l = routeLayerOf(this.host.plugin.settings.layers, r.layer);
        if (!l) return;
        l.locked = false;
        void this.host.plugin.saveSettings();
        this.host.panel.renderLayers();
        this.host.updateStatus(true);
        this.host.invalidate();
        this.host.dock.refreshToolBody("props");
      };
    }

    // ── 数据 · 站点：唯一一份可拖列表（补齐缺失/坐标徽标） ──
    const slots = routeStopSlots(r);
    const missing = slots.filter((s) => s.kind === "missing").length;
    const stopsBlock = block("data", `数据 · 站点 · ${slots.length}${missing ? `（缺 ${missing}）` : ""}`);
    this.renderRouteStopsEditable(stopsBlock, r);

    // ── 数据 · 结构：反向 / 复制 / 合并 / 插站 / 拆分 ──
    const batchBlock = block("data", "数据 · 结构");
    // 结构动作按「段 N」生效；作用域在本页也给一份，免得住返外观页
    this.renderRouteScopeRow(batchBlock, r);
    this.renderRouteBatch(batchBlock, r);
    const dataFoot = batchBlock.createDiv({ cls: "fy-rs-foot" });
    const openBook = dataFoot.createEl("button", { cls: "fy-btn fy-btn-mini", text: r.bookPath ? "打开路线册" : "打开笔记" });
    openBook.onclick = () => void this.openRouteBook(r);
    const newRoute = dataFoot.createEl("button", { cls: "fy-btn fy-btn-mini", text: "＋ 新路线" });
    newRoute.onclick = () => this.openNewRoute();

    // ── 外观 · 笔刷：预览 / 换笔刷 / 存为笔刷 / 打开路线册 ──
    const brushBlock = block("look", "外观 · 笔刷");
    this.renderRouteBrushCard(brushBlock, r);
    const styleRow = row(brushBlock, "语义风格");
    const sel = styleRow.createEl("select", { cls: "fy-props-select" });
    const keys = Object.keys(ROUTE_PRESETS);
    if (r.style && !keys.includes(r.style)) keys.unshift(r.style);
    for (const k of keys) sel.createEl("option", { text: k, value: k });
    sel.value = r.style;
    sel.title = "图例语义与配色兜底；实际线型/箭头/纹理由笔刷决定";
    sel.onchange = () => void this.writeRouteField(r.path, ["风格", "style"], sel.value);

    // ── 外观 · 样式：基础 6 项 + 完整样式折叠 ──
    const styleBlock = block("look", "外观 · 样式");
    this.renderRouteScopeRow(styleBlock, r);
    this.renderRouteStyleControls(styleBlock, r, "basic");
    const more = styleBlock.createEl("details", { cls: "fy-rs-more" });
    more.createEl("summary", { text: "完整样式 · 图案 / 锥度 / 衬底 / 发光 / 箭头形状 / 流动方式 / 纹理 / 透明度 / 标注" });
    this.renderRouteStyleControls(more, r, "full");
    const styleFoot = styleBlock.createDiv({ cls: "fy-rs-foot" });
    const reset = styleFoot.createEl("button", { cls: "fy-btn fy-btn-mini", text: this.routeStudioScope == null ? "清空整条覆盖" : "清空段覆盖" });
    reset.onclick = () => void this.resetRouteStyle(r);

    // ── 场中 · 本场：状态 / 有效起止 / 加入本场 ──
    const stageBlock = block("stage", "场中 · 本场");
    this.renderShowContext(stageBlock, "r:" + r.path, r, true);

    // ── 场中 · 战事：列表 / 编排 / 跳年 ──
    const engBlock = block("stage", "场中 · 战事");
    this.renderRouteEngagements(engBlock, r);
  }

  /** 路线笔刷卡：预览 + 换笔刷 + 存为笔刷 + 打开路线册。
   *  P0 仍把「换」指到「路线」工具的库页；P2 库改成弹窗后只换入口。 */
  private renderRouteBrushCard(box: HTMLElement, r: FangyuRoute) {
    const brush = routeBrushById(r.brushId);
    const link = box.createDiv({ cls: "fy-rs-brush-link" });
    const cv = link.createEl("canvas", { cls: "fy-rs-thumb" });
    drawRouteBrushPreview(
      cv,
      brush ?? { id: "local", name: "本地样式", group: "", builtin: true, spec: this.routeSpecOf(r, null) },
      { color: this.host.routeColor(r), width: 240, height: 80 }
    );
    const info = link.createDiv({ cls: "fy-rs-brush-info" });
    info.createDiv({ cls: "fy-rs-brush-name", text: brush?.name ?? "未链接笔刷" });
    info.createDiv({
      cls: "fy-rs-brush-sub",
      text: brush ? `已链接 · ${totalOverridesOf(r)} 项覆盖` : "使用风格预设 / 路线字段",
    });
    const actions = info.createDiv({ cls: "fy-rs-brush-actions" });
    const change = actions.createEl("button", { cls: "fy-btn fy-btn-mini", text: brush ? "换笔刷" : "选笔刷" });
    change.onclick = () => this.openRouteBrushModal(r);
    const save = actions.createEl("button", { cls: "fy-btn fy-btn-mini", text: "存为笔刷" });
    save.title = "把当前这条线的完整样式存成一个自定义笔刷";
    save.onclick = () => void this.createBrushFromRoute(r);
    const open = actions.createEl("button", { cls: "fy-btn fy-btn-mini", text: r.bookPath ? "路线册" : "打开笔记" });
    open.onclick = () => void this.openRouteBook(r);
  }

  /** 作用域：整条路线 / 段 N。样式与结构动作都读这一份。 */
  private renderRouteScopeRow(box: HTMLElement, r: FangyuRoute) {
    const scopeRow = box.createDiv({ cls: "fy-rs-scopes" });
    scopeRow.createSpan({ cls: "fy-rs-scopes-k", text: "作用域" });
    const mkScope = (label: string, scope: number | null) => {
      const b = scopeRow.createEl("button", {
        cls: "fy-rs-scope" + (this.routeStudioScope === scope ? " is-on" : ""),
        text: label,
      });
      b.onclick = () => {
        this.routeStudioScope = scope;
        this.host.dock.refreshToolBody("props");
      };
    };
    mkScope("整条路线", null);
    for (let i = 0; i < r.stops.length - 1; i++) mkScope(`段 ${i + 1}`, i);
  }

  /** 站点列表：唯一一份可拖版。序号按原文停靠，缺失站保留位置并标徽标。 */
  private renderRouteStopsEditable(box: HTMLElement, r: FangyuRoute) {
    const slots = routeStopSlots(r);
    const missing = slots.filter((s) => s.kind === "missing").length;
    box.createDiv({
      cls: "fy-rs-stop-hint",
      text: "拖动行改站序；序号对应笔记里的停靠原文。加站 / 删站用地图上方的编辑条。",
    });
    const list = box.createDiv({ cls: "fy-rs-stops-edit" });
    for (const slot of slots) {
      const si = slot.srcIndex;
      const el = list.createDiv({ cls: "fy-stop-row fy-rs-stop" + (slot.kind === "missing" ? " is-missing" : "") });
      el.draggable = true;
      el.createSpan({ cls: "fy-stop-grip", text: "⋮⋮" });
      el.createSpan({ cls: "fy-stop-i", text: String(si + 1) });
      el.createSpan({ cls: "fy-stop-n", text: slot.kind === "missing" ? slot.raw ?? slot.name : slot.name });
      if (slot.date) el.createSpan({ cls: "fy-stop-d", text: slot.date });
      const badge = slot.kind === "missing" ? "缺失" : slot.kind === "coord" ? "坐标" : "地点";
      const k = el.createSpan({ cls: `fy-rs-stop-k is-${slot.kind}`, text: badge });
      if (slot.kind === "missing") {
        el.title = `原文停靠第 ${si + 1} 项解析不到地点：${slot.raw ?? slot.name}`;
        k.title = "这一项仍有原始记录，只是没解析到地点；不会改写笔记，也不影响其它站的序号";
      } else if (slot.kind === "coord") {
        k.title = "只有内联坐标，没有对应地点笔记";
      } else {
        k.title = "已解析到地点笔记";
      }
      el.ondragstart = (ev) => {
        this.host.panel!.dragStopIdx = si;
        ev.dataTransfer?.setData("text/plain", String(si));
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
        el.addClass("is-dragging");
      };
      el.ondragend = () => {
        el.removeClass("is-dragging");
        this.clearStopDropMarks();
      };
      el.ondragover = (ev) => {
        if (this.host.panel!.dragStopIdx == null || this.host.panel!.dragStopIdx === si) return;
        ev.preventDefault();
        const rect = el.getBoundingClientRect();
        const after = ev.clientY - rect.top > rect.height / 2;
        this.clearStopDropMarks();
        el.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      el.ondrop = (ev) => {
        ev.preventDefault();
        const from = this.host.panel!.dragStopIdx;
        this.clearStopDropMarks();
        if (from == null || from === si) return;
        const rect = el.getBoundingClientRect();
        const after = ev.clientY - rect.top > rect.height / 2;
        // moveListBlockItem 的 to 是「移除之后」的下标
        const adj = from < si ? si - 1 : si;
        this.moveStop(r.path, from, after ? adj + 1 : adj);
      };
    }
    if (missing) {
      list.createDiv({ cls: "fy-rs-stop-hint is-warn", text: `${missing} 项停靠解析不到地点，已保留原位置；修好原文后会自动恢复。` });
    }
  }

  clearStopDropMarks() {
    this.host.mapWrap
      .querySelectorAll(".fy-stop-row.is-drop-before, .fy-stop-row.is-drop-after")
      .forEach((n) => n.classList.remove("is-drop-before", "is-drop-after"));
  }

  /** 改路线笔记（行级/块级），改完重建索引并刷新三处 */
  async patchRouteNote(path: string, fn: (raw: string) => string, label?: string) {
    const r = await patchNote(this.host.app, path, fn);
    if (!r.ok || !r.changed) return;
    if (label) this.host.pushOp(label, () => this.host.writeRaw(path, r.before), () => this.host.writeRaw(path, r.after));
    await this.host.plugin.rebuildIndex();
    this.refreshRouteViews();
  }

  /** 路线停靠块的结构化编辑：append/remove/update 返回 null 时绝不落盘。
   *  与 patchRouteNote 的区别是给调用方一个「成功/格式不支持」的布尔值。 */
  async editRouteNote(
    path: string,
    fn: (raw: string) => string | null,
    label?: string
  ): Promise<boolean> {
    const r = await patchNote(this.host.app, path, fn);
    if (!r.ok || !r.changed) return false;
    if (label) this.host.pushOp(label, () => this.host.writeRaw(path, r.before), () => this.host.writeRaw(path, r.after));
    await this.host.plugin.rebuildIndex();
    this.refreshRouteViews();
    return true;
  }

  /** 路线写回后的统一刷新：图层 / 属性 / 路线工作室 / 轨道 / 画布。
   *  路线册路线不再按「笔记路径」定位，但这些 UI 都按 route.path 查同一份索引。 */
  private refreshRouteViews() {
    this.host.panel!.renderLayers();
    this.host.dock!.refreshToolBody("props");
    this.host.dock!.refreshToolBody("routes");
    this.host.refreshTracks();
    this.host.updateStatus(true);
    this.host.invalidate();
  }

  private routeByPath(path: string | null): FangyuRoute | null {
    if (!path) return null;
    return this.host.plugin.index.routes.find((r) => r.path === path) ?? null;
  }

  private bookKeyFor(keys: string[]): string {
    const map: Record<string, string> = {
      name: "名称", 名称: "名称", route: "名称", title: "名称",
      style: "风格", 风格: "风格",
      layer: "挂靠", 挂靠: "挂靠", group: "挂靠", 分组: "挂靠",
      width: "线宽", 线宽: "线宽",
      dash: "线型", 线型: "线型",
      color: "路线颜色", 颜色: "路线颜色", 路线颜色: "路线颜色",
      arrow: "箭头", 箭头: "箭头",
      flow: "流动", 流动: "流动",
      curve: "曲度", 曲度: "曲度",
      brush: "笔刷", 笔刷: "笔刷",
    };
    for (const k of keys) {
      const hit = map[k] ?? map[k.toLowerCase()];
      if (hit) return hit;
    }
    return keys[0];
  }

  private stopKeyOf(item: Record<string, any>): string {
    return ["停靠", "途经", "stops", "路线点", "站点"].find((k) => Array.isArray(item[k])) ?? "停靠";
  }

  /** 当前场景/目录的路线册；没有就建一篇。 */
  async ensureRouteBook(): Promise<string | null> {
    const app = this.host.app;
    const scope = this.host.plugin.index.atlas
      ? this.host.plugin.index.atlas.defaultFolder ?? this.host.plugin.settings.newNoteFolder ?? "地图场景"
      : this.host.plugin.index.scope?.folder ?? this.host.plugin.settings.newNoteFolder ?? "地图场景";
    const folder = String(scope).replace(/\/$/, "");
    await ensureFolder(app, folder);
    const existing = app.vault.getMarkdownFiles().find((f) => {
      const dir = f.path.split("/").slice(0, -1).join("/");
      if (dir !== folder) return false;
      return isRouteBookFrontmatter(app.metadataCache.getFileCache(f)?.frontmatter);
    });
    if (existing) return existing.path;
    const path = await uniqueNotePath((p) => app.vault.adapter.exists(p), folder, "路线册");
    await createNote(app, path, emptyRouteBook());
    return path;
  }

  private async editBookRoute(
    route: FangyuRoute,
    fn: (item: Record<string, any>) => void | boolean,
    label?: string
  ): Promise<boolean> {
    if (!route.bookPath) return false;
    const r = await patchNote(this.host.app, route.bookPath, (raw) =>
      updateRouteBookItem(raw, route.id, fn, route.name)
    );
    if (!r.ok || !r.changed) return false;
    if (label) {
      this.host.pushOp(
        label,
        () => this.host.writeRaw(route.bookPath!, r.before),
        () => this.host.writeRaw(route.bookPath!, r.after)
      );
    }
    await this.host.plugin.rebuildIndex();
    this.refreshRouteViews();
    return true;
  }

  /** 路线册级批量写：一次改整册的路线数组（增/删/改条目），一次写盘 = 一条 Ctrl+Z。
   *  fn 返回 false = 放弃；返回字符串 = 操作后该选中的路线 id（拆分/合并会造出新 id）。
   *  返回落盘后的选中 path，null = 没写成。 */
  private async batchEditBook(
    route: FangyuRoute,
    label: string,
    fn: (items: Record<string, any>[], idx: number) => string | false | void
  ): Promise<string | null> {
    if (!route.bookPath) {
      new Notice("旧「一条一篇」的路线不支持批量操作：先在路线库点「整理旧路线」并入路线册");
      return null;
    }
    let selectId: string | undefined;
    const r = await patchNote(this.host.app, route.bookPath, (raw) => {
      const doc = readRouteBook(raw);
      if (!doc) return null;
      const idx = doc.routes.findIndex((it) => routeItemId(it) === route.id);
      if (idx < 0) return null;
      const picked = fn(doc.routes, idx);
      if (picked === false) return null;
      selectId = picked as string | undefined;
      return writeRouteBook(doc);
    });
    if (!r.ok || !r.changed) return null;
    this.host.pushOp(
      label,
      () => this.host.writeRaw(route.bookPath!, r.before),
      () => this.host.writeRaw(route.bookPath!, r.after)
    );
    await this.host.plugin.rebuildIndex();
    this.refreshRouteViews();
    return `${route.bookPath}#${selectId ?? route.id}`;
  }

  /** 批量操作统一收尾：把选中态挪到新路线上，并刷新工作室 */
  private async applyRouteBatch(
    route: FangyuRoute,
    label: string,
    fn: (items: Record<string, any>[], idx: number) => string | false | void
  ) {
    const path = await this.batchEditBook(route, label, fn);
    if (!path) return;
    this.host.selectedRoutePath = path;
    this.routeStudioScope = null;
    this.refreshRouteViews();
    new Notice(`${label}完成 · Ctrl+Z 可撤销`);
  }

  private async reverseRoute(route: FangyuRoute) {
    await this.applyRouteBatch(route, "反向路线", (items, idx) => {
      if (!reverseRouteItem(items[idx])) {
        new Notice("这条路线不足两站，反向没有意义");
        return false;
      }
      return undefined;
    });
  }

  private async duplicateRoute(route: FangyuRoute) {
    await this.applyRouteBatch(route, "复制路线", (items, idx) => {
      const copy = cloneRouteItem(items[idx]);
      items.splice(idx + 1, 0, copy);
      return String(copy["id"]);
    });
  }

  private async splitRoute(route: FangyuRoute, at: number) {
    await this.applyRouteBatch(route, "拆分路线", (items, idx) => {
      const tail = splitRouteItem(items[idx], at);
      if (!tail) {
        new Notice("两侧都要至少两站：切点选在两站之间");
        return false;
      }
      items.splice(idx + 1, 0, tail);
      return undefined;
    });
  }

  private async mergeRoute(route: FangyuRoute, otherId: string) {
    await this.applyRouteBatch(route, "合并路线", (items, idx) => {
      const oi = items.findIndex((it) => routeItemId(it) === otherId);
      if (oi < 0) return false;
      const r = mergeRouteItems(items[idx], items[oi]);
      if (!r) {
        new Notice("两条线都得至少两站才能合并");
        return false;
      }
      items.splice(oi, 1);
      new Notice(r.droppedShared ? "首尾同站，已并成一个站" : "两站之间接了一段桥接");
      return undefined;
    });
  }

  private async insertRouteStopAt(route: FangyuRoute, at: number, value: string) {
    await this.applyRouteBatch(route, "路线插站", (items, idx) => {
      if (!insertStopInItem(items[idx], at, value)) {
        new Notice("这条路线的停靠格式不支持插入");
        return false;
      }
      return undefined;
    });
  }

  /** 路线册里除自己以外的路线（合并的目标候选） */
  private mergeCandidates(route: FangyuRoute): Array<{ id: string; name: string; stops: number }> {
    if (!route.bookPath) return [];
    return this.host.plugin.index.routes
      .filter((r) => r.bookPath === route.bookPath && r.path !== route.path)
      .map((r) => ({ id: r.id ?? "", name: r.name, stops: r.stops.length }));
  }

  private openMergePicker(route: FangyuRoute) {
    const list = this.mergeCandidates(route);
    if (!list.length) {
      new Notice("同一本路线册里没有别的路线可合并");
      return;
    }
    new MergeRouteModal(this.host.app, route.name, list, (id) => void this.mergeRoute(route, id)).open();
  }

  /** 路线字段写回：路线册写对象字段，旧单路线笔记继续走行级改写。 */
  async writeRouteField(path: string, keys: string[], value: string | null, label?: string) {
    const route = this.routeByPath(path);
    if (route?.bookPath) {
      const key = this.bookKeyFor(keys);
      await this.editBookRoute(
        route,
        (item) => {
          if (value == null) delete item[key];
          else item[key] = value;
        },
        label ?? `路线 · ${keys[0]}`
      );
      return;
    }
    // 旧路线的名字字段是 `路线:`；图层面板仍传 `名称`，这里归一化，顺手修掉改名 bug。
    const legacyKeys = keys.some((k) => /^(名称|name)$/i.test(k)) ? ["路线", "route"] : keys;
    await this.patchRouteNote(path, (raw) => setFieldLine(raw, legacyKeys, value), label ?? `路线 · ${keys[0]}`);
  }

  /** 调整站序：from/to 都是**原文停靠序号**（srcIndex，缺失站也占一行）。
   *  缺失站按原文整行搬动，不经过解析、不补成地点。 */
  async moveStop(path: string, fromSrc: number, toSrc: number) {
    const route = this.routeByPath(path);
    if (route?.bookPath) {
      await this.editBookRoute(route, (item) => moveStopInItem(item, fromSrc, toSrc), "调整站序");
      return;
    }
    await this.patchRouteNote(
      path,
      (raw) => moveListBlockItem(raw, ["停靠", "途经", "stops", "路线点", "站点"], fromSrc, toSrc),
      "调整站序"
    );
  }

  /** 逐段样式写回：路线册改 `线段样式` 数组，旧笔记走行级块编辑。 */
  async writeSegStyle(path: string, idx: number, patch: Record<string, string | number | null>, label?: string) {
    const route = this.routeByPath(path);
    if (route?.bookPath) {
      await this.editBookRoute(
        route,
        (item) => {
          const key = ["线段样式", "segStyles"].find((k) => Array.isArray(item[k])) ?? "线段样式";
          const list = Array.isArray(item[key]) ? [...item[key]] : [];
          const cur = list[idx] && typeof list[idx] === "object" ? { ...list[idx] } : {};
          for (const [k, v] of Object.entries(patch)) {
            if (v == null || v === "") delete cur[k];
            else cur[k] = v;
          }
          list[idx] = cur;
          item[key] = list;
        },
        label ?? "改线段样式"
      );
      return;
    }
    await this.patchRouteNote(
      path,
      (raw) => {
        const out = setSegStyle(raw.split(/\r?\n/), idx, patch);
        return out ? out.join("\n") : raw;
      },
      label ?? "改线段样式"
    );
  }

  async addRouteStop(route: FangyuRoute, value: string, label = "路线加站", at?: number | null): Promise<boolean> {
    if (at != null) {
      // 插站要同步挪逐段样式的索引，只有路线册做得到
      await this.insertRouteStopAt(route, at, value);
      return true;
    }
    if (route.bookPath) {
      return this.editBookRoute(
        route,
        (item) => {
          const key = this.stopKeyOf(item);
          if (!Array.isArray(item[key])) item[key] = [];
          item[key].push(value);
        },
        label
      );
    }
    return this.editRouteNote(route.path, (raw) => appendStopItem(raw, value), label);
  }

  /** 删站：srcIndex 是**原文停靠序号**；删缺失站=删那一条原文，等于主动清掉坏站。 */
  async removeRouteStop(route: FangyuRoute, srcIndex: number, label = "路线删站"): Promise<boolean> {
    if (route.bookPath) {
      return this.editBookRoute(route, (item) => removeStopInItem(item, srcIndex), label);
    }
    return this.editRouteNote(route.path, (raw) => removeStopItem(raw, srcIndex), label);
  }

  /** 改内联坐标：srcIndex 是**原文停靠序号**；只动那一行的坐标段，缺失站不动。 */
  async updateRouteStopCoord(route: FangyuRoute, srcIndex: number, lat: number, lng: number, label = "移动路线站"): Promise<boolean> {
    if (route.bookPath) {
      return this.editBookRoute(route, (item) => updateInlineStopInItem(item, srcIndex, lat, lng), label);
    }
    return this.editRouteNote(route.path, (raw) => updateInlineStopCoord(raw, srcIndex, lat, lng), label);
  }

  async writeRouteInterval(route: FangyuRoute, s: number, e: number): Promise<boolean> {
    // 用共用的那一个：自己另写一份会漏掉「止端月份含月末」的换算（每拖一次漂 1/12 年）
    const value = fmtInterval(s, e);
    if (route.bookPath) {
      return this.editBookRoute(route, (item) => { item["存在"] = value; }, "路线 · 调整年代");
    }
    const f = this.host.app.vault.getAbstractFileByPath(route.path);
    if (!(f instanceof TFile)) return false;
    return this.editRouteNote(route.path, (raw) => setFieldLine(raw, ["存在", "存续", "existed", "period", "年代"], value), "路线 · 调整年代");
  }

  async deleteBookRoute(route: FangyuRoute): Promise<boolean> {
    if (!route.bookPath) return false;
    const r = await patchNote(this.host.app, route.bookPath, (raw) =>
      removeRouteBookItem(raw, route.id, route.name)
    );
    if (!r.ok || !r.changed) return false;
    this.host.pushOp(
      `删除路线 ${route.name}`,
      () => this.host.writeRaw(route.bookPath!, r.before),
      () => this.host.writeRaw(route.bookPath!, r.after)
    );
    this.host.focusRouteByPath(null);
    await this.host.plugin.rebuildIndex();
    this.refreshRouteViews();
    return true;
  }

  /** 当前属性页里的笔记正文容器（刷新会被换掉，异步回来要靠它认**最新**那个） */
  private noteBox: HTMLElement | null = null;
  /** 笔记路径 → 渲染好的正文 HTML：渲染过一次就同步复用，不必再等异步 */
  private noteHtml = new Map<string, string>();

  /** 「本场」上下文：这个标点/路线在当前打开的演出里处在哪条轨、有效起止是什么。
   *  只读演出文件；「加入本场」也只写 `方舆/演出/`，不动素材笔记。 */
  private renderShowContext(container: HTMLElement, key: string, material: MaterialRange, headless = false) {
    if (!headless) container.createDiv({ cls: "fy-props-sec", text: "本场" });
    const active = this.host.plugin.settings.activeScene;
    if (!active) {
      container.createDiv({ cls: "fy-muted", text: "当前没有打开的演出。" });
      return;
    }
    const story = this.host.app.vault.getAbstractFileByPath(active);
    const lanes = story instanceof TFile ? this.host.plugin.showLanesOf(active) : null;
    if (!lanes) {
      container.createDiv({ cls: "fy-muted", text: "这个演出没有可用的演出文件，引用失效。" });
      return;
    }
    const ranges = this.host.plugin.showClipRangesOf(active);
    const eff = effectiveRange(material, ranges.get(key));
    const laneIdx = lanes.findIndex((lane) => lane.includes(key));

    const row = (label: string) => {
      const el = container.createDiv({ cls: "fy-optrow fy-props-row" });
      el.createSpan({ cls: "fy-props-label", text: label });
      return el;
    };
    const state = row("状态");
    state.createSpan({
      cls: "fy-props-value",
      text: laneIdx >= 0 ? `在本场 · 第 ${laneIdx + 1} 轨` : "场外",
    });
    if (eff.overridden) state.createSpan({ cls: "fy-muted", text: " · 已覆盖" });
    row("有效起止").createSpan({
      cls: "fy-props-value",
      text: eff.start == null ? "未设年代" : fmtInterval(eff.start, eff.end ?? eff.start),
    });

    if (laneIdx >= 0) return;

    const pick = row("加入");
    const sel = pick.createEl("select", { cls: "fy-props-select" });
    for (let i = 0; i < lanes.length; i++) sel.createEl("option", { text: `第 ${i + 1} 轨`, value: String(i) });
    sel.createEl("option", { text: "新开一条", value: "new" });
    sel.value = lanes.length ? "0" : "new";
    sel.title = "从这一轨往下找空位；同轨不重叠，都撞车就新开一条";
    const add = pick.createEl("button", { cls: "fy-btn fy-btn-mini", text: "加入本场" });
    add.title = "把这个素材写进本场轨道（只改演出文件）";
    add.onclick = async () => {
      // 每次点击都按**当前**演出文件重算：不重选就再点，闭包里那份 lanes 已经是旧盘面，
      // 拿它插入会以为「刚加进去」、再写一遍盘，甚至报成另一个轨号。
      const cur = this.host.plugin.showLanesOf(active);
      if (!cur) {
        new Notice("方舆：演出数据已关闭，无法加入本场");
        return;
      }
      const hit = cur.findIndex((lane) => lane.includes(key));
      if (hit >= 0) {
        new Notice(`方舆：已在本场 · 第 ${hit + 1} 轨`);
        return;
      }
      const curRanges = this.host.plugin.showClipRangesOf(active);
      const live =
        (key.startsWith("p:") ? this.host.plugin.index.places.find((x) => "p:" + x.id === key) : null) ??
        (key.startsWith("r:") ? this.host.plugin.index.routes.find((x) => "r:" + x.path === key) : null) ??
        material;
      const curEff = effectiveRange(live, curRanges.get(key));
      const curSpanOf: SpanOf = (k) => {
        const p = k.startsWith("p:") ? this.host.plugin.index.places.find((x) => "p:" + x.id === k) ?? null : null;
        const rt = k.startsWith("r:") ? this.host.plugin.index.routes.find((x) => "r:" + x.path === k) ?? null : null;
        const m = p ?? rt;
        if (!m) return null;
        const e = effectiveRange(m, curRanges.get(k));
        return { start: e.start, end: e.end };
      };
      const before = cur.map((lane) => lane.slice());
      const at = sel.value === "new" ? before.length : Number(sel.value);
      const res = insertIntoLanes(
        before,
        key,
        { start: curEff.start, end: curEff.end },
        curSpanOf,
        at
      );
      if (lanesEqual(before, res.lanes)) {
        new Notice("方舆：已在本场，无需重复加入");
        return;
      }
      const ok = await this.host.plugin.writeStoryLanes(active, res.lanes);
      if (ok !== "v1") {
        new Notice("方舆：写入演出文件失败，素材没有加入本场");
        return;
      }
      this.host.plugin.pushShowUndo(`加入本场 · ${key}`, active, before, res.lanes);
      new Notice(`已加入本场 · 第 ${res.lane + 1} 轨`);
      this.host.refreshTracks();
      this.host.refresh();
      // 状态行 / 按钮区块换成「已在本场 · 第 N 轨」，不用关面板再开
      this.host.dock.refreshToolBody("props");
    };
  }

  /** 「属性」面板 · 标点模式：地图/列表里选中一个点时，先给它的身份卡与常用入口。
   *  图层样式仍在同一面板里：点分组行右侧「图层样式 →」切回层模式。 */
  private renderPlaceProps(container: HTMLElement, p: Place) {
    const l = this.host.layerOf(p);
    const head = container.createDiv({ cls: "fy-props-head" });
    const dot = head.createDiv({ cls: "fy-fly-dot" });
    dot.style.background = p.style?.color ?? this.host.colorOfPlace(p);
    head.createSpan({ cls: "fy-props-title", text: p.label || p.title });
    if (p.label && p.title && p.label !== p.title) {
      head.createSpan({ cls: "fy-props-n", text: `《${p.title}》` });
    }
    const sameNote = this.host.plugin.index.places.filter((x) => x.path === p.path).length;
    /** 四段固定骨架：身份 / 存在 / 外观 / 本场与动作 */
    const sec = (title: string) => container.createDiv({ cls: "fy-props-sec", text: title });
    const row = (label: string) => {
      const el = container.createDiv({ cls: "fy-optrow fy-props-row" });
      el.createSpan({ cls: "fy-props-label", text: label });
      return el;
    };
    const value = (el: HTMLElement, text: string, mono = false) =>
      el.createSpan({ cls: "fy-props-value" + (mono ? " is-mono" : ""), text });
    const commitOnEnter = (el: HTMLInputElement) => {
      el.spellcheck = false;
      el.onkeydown = (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          el.blur();
        } else if (ev.key === "Escape") {
          el.blur();
        }
      };
    };

    // ── ① 身份：名称 / 文件 · 路径 / 归属图层 ──
    sec("身份");
    // 多地点笔记的 `地点:` 列表项：层级/存在/名称 都是条目内字段，顶层改写会误伤同篇其它点
    const topLevel = p.source.field === "coord";

    const nameRow = row("显示名");
    {
      const inp = nameRow.createEl("input", { cls: "fy-props-edit", type: "text" });
      commitOnEnter(inp);
      inp.value = topLevel ? (p.name ?? "") : (p.label || p.title);
      inp.placeholder = p.title;
      inp.title = topLevel
        ? "点的显示名；留空回落到文件名（只改显示，不改文件名）"
        : "只改这一条的名称（写条目内 `名称`）；按名字匹配的路线站点会跟着变，写链接的站点不受影响";
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (topLevel) {
          if (v === (p.name ?? "")) return;
          const ok = await this.host.writePlaceField(p, { kind: "name", value: v || null });
          if (!ok) inp.value = p.name ?? "";
          return;
        }
        if (!v) {
          new Notice("方舆：列表项名称不能为空，未改动", 5000);
          inp.value = p.label || p.title;
          return;
        }
        if (v === (p.label || p.title)) return;
        const ok = await this.host.writePlaceField(p, { kind: "name", value: v });
        if (!ok) {
          inp.value = p.label || p.title;
          return;
        }
        new Notice(`已改名「${v}」：按名字引用它的路线/战事站点会跟着改名，仍写旧名的站点会变成缺失站`, 6000);
      };
    }
    if (!topLevel) {
      nameRow.createSpan({
        cls: "fy-props-n",
        text: ` · 改名会牵动按名字匹配的路线站点（写链接的不受影响）`,
      });
    }
    {
      const meta = container.createDiv({ cls: "fy-props-path" });
      meta.setText(`《${p.title}》${p.path ? ` · ${p.path}` : ""}`);
      meta.title = p.path;
    }
    // A2：显式稳定 id。改它会重置引用身份，写前明确提醒；留空回落路径#序号。
    {
      const uidRow = row("稳定标识");
      const inp = uidRow.createEl("input", { cls: "fy-props-edit is-mono", type: "text" });
      commitOnEnter(inp);
      inp.value = p.uid ?? "";
      inp.placeholder = "留空 = 路径#序号";
      inp.title = "写 frontmatter「标识:」。改标识会让旧引用按历史 id 继续找，新引用用新标识；库内重复则该条不生效";
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (v === (p.uid ?? "")) return;
        const ok = await this.host.writePlaceField(p, { kind: "uid", value: v || null });
        if (!ok) inp.value = p.uid ?? "";
      };
    }

    // 5 标签编辑：只写 frontmatter `tags`；正文里的 #标签 不会被同步或删除。
    {
      const tagRow = row("标签");
      const inp = tagRow.createEl("input", { cls: "fy-props-edit", type: "text" });
      commitOnEnter(inp);
      inp.value = formatTagInput(p.tags);
      inp.placeholder = "逗号分隔，例如：三国, 都邑";
      inp.title = "只写 frontmatter tags；正文 #标签 不会被同步或删除";
      inp.onchange = async () => {
        const next = parseTagInput(inp.value);
        const same = next.length === p.tags.length && next.every((t, i) => t === p.tags[i]);
        if (same) return;
        const ok = await this.host.writePlaceField(p, { kind: "tags", value: next });
        if (!ok) inp.value = formatTagInput(p.tags);
        else new Notice("已改 frontmatter tags；正文里的 #标签 不受影响", 5000);
      };
    }

    const layerRow = row("归属图层");
    {
      const layers = [...this.host.plugin.settings.layers].sort((a, b) => b.order - a.order);
      const names = layers.map((x) => x.name);
      const cur = l?.name ?? "";
      const stray = !cur && p.layer && !names.includes(p.layer) ? p.layer : "";
      // 多地点条目：成员表按路径存、整篇归属一层，逐条改会被成员表覆盖 → 只读并指路图层面板
      const listMember =
        p.source.field === "list"
          ? this.host.plugin.settings.layers.find((x) => (x.members ?? []).includes(p.path)) ?? null
          : null;
      if (listMember) {
        const v = layerRow.createEl("span", { cls: "fy-props-value", text: listMember.name });
        v.title = `整篇笔记在「${listMember.name}」成员表里，图层按整篇归属（同一篇的其它条目一起变）；要改请在图层面板移动整篇笔记`;
        const hint = layerRow.createEl("span", { cls: "fy-props-n", text: "· 整篇归属，到图层面板移动" });
        hint.title = v.title;
      } else {
        const sel = layerRow.createEl("select", { cls: "fy-props-edit" });
        if (stray) sel.createEl("option", { value: p.layer!, text: `${p.layer} · 未建层` });
        else if (!cur) sel.createEl("option", { value: "", text: "未收纳" });
        if (cur && !names.includes(cur)) sel.createEl("option", { value: cur, text: `${cur} · 未建层` });
        for (const n of names) sel.createEl("option", { value: n, text: n });
        sel.value = cur || stray;
        sel.title =
          p.source.field === "list"
            ? "只改这一条；行内对象 / 无管道单行写法不支持时会提示"
            : "改归属：笔记「图层:」与成员表一起改（两边同进同退）";
        sel.onchange = async () => {
          const next = sel.value;
          if (!next || next === (cur || stray)) {
            sel.value = cur || stray;
            return;
          }
          const ok = await this.host.writePlaceField(p, { kind: "layer", name: next });
          if (!ok) sel.value = cur || stray;
        };
      }
    }

    // ── ② 位置：坐标 / 层级 / 所属地 ──
    sec("位置");
    const coordRow = row("坐标");
    const curCoord = `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`;
    if (p.world) {
      value(coordRow, p.px != null && p.py != null ? `${(p.px * 100).toFixed(1)}%, ${(p.py * 100).toFixed(1)}%` : "未标位置", true);
      coordRow.createSpan({ cls: "fy-props-n", text: " · 归一化坐标，改它要连带底图和世界" });
    } else {
      const inp = coordRow.createEl("input", { cls: "fy-props-edit is-mono", type: "text" });
      commitOnEnter(inp);
      inp.value = curCoord;
      inp.placeholder = "纬度, 经度";
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (v === curCoord) return;
        const c = parseCoord(v);
        if (!c || Math.abs(c[0]) > 90 || Math.abs(c[1]) > 180) {
          new Notice(`方舆：坐标「${v}」读不出来，未写入（示例：33.11730, 112.21628）`, 6000);
          inp.value = curCoord;
          return;
        }
        const ok = await this.host.writePlaceField(p, { kind: "coord", lat: c[0], lng: c[1] });
        if (!ok) inp.value = curCoord;
      };
    }
    const copy = coordRow.createEl("button", { cls: "fy-btn fy-btn-mini", text: "复制" });
    copy.onclick = () => {
      void navigator.clipboard.writeText(curCoord);
      new Notice("坐标已复制");
    };
    if (!p.world) {
      const center = coordRow.createEl("button", { cls: "fy-btn fy-btn-mini", text: "居中" });
      center.title = "把地图移到这个点";
      center.onclick = () =>
        this.host.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.host.zoom, 11), 320);
    }
    if (p.world) value(row("世界"), p.world);
    // A1：坐标精度（米）与来源；精度 > 0 表示「约在这一带」，渲染按范围处理。
    {
      const pr = row("坐标精度");
      const inp = pr.createEl("input", { cls: "fy-props-edit is-mono", type: "number", attr: { min: "0", step: "10" } });
      commitOnEnter(inp);
      inp.value = p.coordPrecision != null ? String(p.coordPrecision) : "";
      inp.placeholder = "留空 = 精确点";
      inp.title = "frontmatter「坐标精度:」，单位米；填了表示这一点只精确到这个范围";
      inp.onchange = async () => {
        const raw = inp.value.trim();
        const v = raw ? Number(raw) : null;
        if (v != null && (!isFinite(v) || v < 0)) { inp.value = p.coordPrecision != null ? String(p.coordPrecision) : ""; return; }
        if (v === (p.coordPrecision ?? null)) return;
        const ok = await this.host.writePlaceField(p, { kind: "coordPrecision", value: v });
        if (!ok) inp.value = p.coordPrecision != null ? String(p.coordPrecision) : "";
      };
      const src = row("坐标来源");
      const si = src.createEl("input", { cls: "fy-props-edit", type: "text" });
      commitOnEnter(si);
      si.value = p.coordSource ?? "";
      si.placeholder = "自写 / 导入 / 推测…";
      si.title = "frontmatter「坐标来源:」，记录这个坐标是谁给的";
      si.onchange = async () => {
        const v = si.value.trim();
        if (v === (p.coordSource ?? "")) return;
        const ok = await this.host.writePlaceField(p, { kind: "coordSource", value: v || null });
        if (!ok) si.value = p.coordSource ?? "";
      };
    }

    const hierRow = row("层级");
    {
      const inp = hierRow.createEl("input", { cls: "fy-props-edit", type: "text" });
      commitOnEnter(inp);
      inp.value = p.hierarchy ?? "";
      inp.placeholder = "所属地 / 层级";
      inp.title = topLevel ? "" : "只改这一条；行内对象 / 无管道单行写法不支持时会提示";
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (v === (p.hierarchy ?? "")) return;
        const ok = await this.host.writePlaceField(p, { kind: "hierarchy", value: v || null });
        if (!ok) inp.value = p.hierarchy ?? "";
      };
    }
    {
      const area = this.host.adminAreaOf(p);
      if (area) {
        const r = row("所属地");
        r.createSpan({ cls: "fy-props-n", text: area });
        r.title = "按坐标落在哪一级行政区（只读；来自已加载的行政边界）";
      }
    }

    // ── ③ 存在区间（清空 = 一直存在）──
    sec("存在区间");
    const existsRow = row("存在");
    if (topLevel || p.source.field === "list") {
      const spans = spansOf(p);
      const curText = spans.some((s) => s.start != null || s.end != null) ? formatSpansField(spans) : "";
      const inp = existsRow.createEl("input", { cls: "fy-props-edit", type: "text" });
      commitOnEnter(inp);
      inp.value = curText;
      inp.placeholder = "一直存在（可写 1937..1945 / 1937.. / ..1945）";
      inp.title = topLevel ? "" : "只改这一条；行内对象 / 无管道单行写法不支持时会提示";
      inp.onchange = async () => {
        const v = inp.value.trim();
        if (v === curText) return;
        const ok = await this.host.writePlaceField(p, { kind: "exists", value: v || null });
        if (!ok) inp.value = curText;
      };
    } else {
      value(existsRow, p.start != null ? (spansOf(p).length > 1 ? formatSpansDisplay(spansOf(p)) : formatSpan(p)) : "一直存在");
    }

    container.createDiv({ cls: "fy-props-hint", text: "如 1937..1945 ；220..534 ；..1945 表示截至" });

    // ── ③b 特效子层（A）：像骨架的皮肤/动画一样挂在点上，不进演出轨 ──
    this.renderPlaceEffects(container, p);

    // ── ④ 外观：图标 / 样式入口（多地点整篇共享的提示放段首）──
    sec("外观");
    if (sameNote > 1) {
      const warn = container.createDiv({
        cls: "fy-props-n",
        text: `这篇笔记里还有 ${sameNote - 1} 个点：图标与样式写在笔记顶层，整篇共享，改一处全篇一起变`,
      });
      warn.style.color = "var(--text-warning)";
    }
    const iconRow = row("图标");
    {
      const eff = this.iconSourceOf(p, l);
      const name = eff.key ? iconLabel(eff.key) : "无图标";
      const card = iconRow.createDiv({ cls: "fy-icon-card" + (sameNote > 1 ? " is-shared" : "") });
      card.tabIndex = 0;
      card.setAttribute("role", "button");
      card.title =
        sameNote > 1
          ? `当前图标：${name}（${eff.source}）。整篇共享：点开改会同时改掉全篇 ${sameNote} 个点`
          : `当前图标：${name}（${eff.source}）。点整张卡换图标，写回笔记 frontmatter，可撤销`;
      const tile = card.createDiv({ cls: "fy-icon-card-tile" });
      const def = eff.key ? iconDef(eff.key) : null;
      if (def) {
        const NS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${def.vb} ${def.vb}`);
        svg.setAttribute("class", "fy-icon-card-svg");
        const path = document.createElementNS(NS, "path");
        path.setAttribute("d", def.d);
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        tile.appendChild(svg);
      } else {
        tile.createSpan({ cls: "fy-icon-card-none", text: "—" });
      }
      if (sameNote > 1) {
        const lock = tile.createSpan({ cls: "fy-icon-card-lock" });
        setIcon(lock, "lock");
      }
      const txt = card.createDiv({ cls: "fy-icon-card-txt" });
      txt.createDiv({ cls: "fy-icon-card-name", text: name });
      txt.createDiv({
        cls: "fy-icon-card-src",
        text: sameNote > 1 ? `整篇共享 · ${sameNote} 个点` : eff.source,
      });
      setIcon(card.createSpan({ cls: "fy-icon-card-go" }), "chevron-right");
      const openPicker = () => {
        if (sameNote <= 1) {
          this.pickIconFor(p);
          return;
        }
        new SharedIconConfirmModal(this.host.app, sameNote, (ok) => {
          // 等确认弹窗关掉再开选择器，避免两个 Modal 抢焦点
          if (ok) window.setTimeout(() => this.pickIconFor(p), 0);
        }).open();
      };
      card.onclick = openPicker;
      card.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          openPicker();
        }
      };
    }
    const st = p.style ?? {};

    const colorRow = row("颜色");
    {
      const sw = colorRow.createDiv({ cls: "fy-props-swatches" });
      const layerColor = l?.style.color;
      const cur = st.color ?? layerColor ?? "";
      for (const c of PLACE_PALETTE) {
        const i = sw.createEl("i", { attr: { style: `background:${c}` } });
        i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
        i.title = c === layerColor ? `${c}（层默认）` : c;
        i.onclick = () => this.host.writePlaceStyle(p, { ...st, color: c });
      }
    }

    const shapeRow = row("形状");
    {
      const seg = shapeRow.createDiv({ cls: "fy-props-seg" });
      const opts: Array<[string, string]> = [
        ["落点", ""],
        ["圆", "circle"],
        ["方", "square"],
        ["菱", "diamond"],
        ["三角", "triangle"],
      ];
      for (const [label, val] of opts) {
        const b = seg.createEl("button", { cls: "fy-lvbtn", text: label });
        b.toggleClass("on", (st.shape ?? "") === val);
        b.onclick = () => {
          const next = { ...st };
          if (val) next.shape = val as PlaceStyle["shape"];
          else delete next.shape;
          this.host.writePlaceStyle(p, next);
        };
      }
    }

    const sizeRow = row("大小");
    {
      const baseSize = l?.style.size ?? 6;
      const inp = sizeRow.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
      inp.value = String(st.size ?? baseSize);
      const val = sizeRow.createSpan({ cls: "fy-props-n", text: String(st.size ?? baseSize) });
      inp.onchange = () => {
        val.setText(String(inp.value));
        this.host.writePlaceStyle(p, { ...st, size: Number(inp.value) });
      };
    }

    const opacityRow = row("透明度");
    {
      const inp = opacityRow.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "100", step: "1" } });
      inp.value = String(Math.round((st.opacity ?? 1) * 100));
      const val = opacityRow.createSpan({ cls: "fy-props-n", text: `${inp.value}%` });
      inp.title = "点级透明度，与图层不透明度相乘；100% = 不覆盖";
      inp.onchange = () => {
        const next = { ...st };
        const pct = Number(inp.value);
        if (pct >= 100) delete next.opacity;
        else next.opacity = pct / 100;
        val.setText(`${inp.value}%`);
        this.host.writePlaceStyle(p, next);
      };
    }

    const fontRow = row("字号");
    {
      const layerFont = l?.style.pointLabelSize;
      const inp = fontRow.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "24", step: "1" } });
      inp.value = String(st.labelSize ?? 0);
      const val = fontRow.createSpan({
        cls: "fy-props-n",
        text: st.labelSize != null ? String(st.labelSize) : layerFont != null ? `${layerFont}·层` : "自动",
      });
      inp.title = "点名字号；0 = 自动（图层默认或按权重）";
      inp.onchange = () => {
        const v = Number(inp.value);
        const next = { ...st };
        if (v <= 0) delete next.labelSize;
        else next.labelSize = Math.max(8, Math.min(24, v));
        val.setText(v <= 0 ? (layerFont != null ? `${layerFont}·层` : "自动") : String(next.labelSize));
        this.host.writePlaceStyle(p, next);
      };
    }

    const showRow = row("显示名字");
    {
      const seg = showRow.createDiv({ cls: "fy-props-seg" });
      // B2：四档显式覆盖自动权重；「隐藏」连选中都不强出，「选中」只在选中/悬停出。
      const opts: Array<[string, PlaceStyle["labelMode"] | undefined]> = [
        ["自动", undefined], ["常显", "always"], ["隐藏", "never"], ["选中", "selected"],
      ];
      for (const [label, val] of opts) {
        const b = seg.createEl("button", { cls: "fy-lvbtn", text: label });
        b.toggleClass("on", (st.labelMode ?? "auto") === (val ?? "auto"));
        b.title = val === "never" ? "这个点永不显示名字（选中也不出）"
          : val === "selected" ? "只在选中或悬停时显示"
          : val === "always" ? "任何缩放下都显示"
          : "按权重与缩放自动决定（旧行为）";
        b.onclick = () => {
          const next = { ...st };
          delete next.showLabel; // 新档位接管旧的二态开关
          if (val == null || val === "auto") delete next.labelMode;
          else next.labelMode = val;
          this.host.writePlaceStyle(p, next);
        };
      }
    }

    const labelAlphaRow = row("名字浓度");
    {
      const inp = labelAlphaRow.createEl("input", {
        type: "range",
        cls: "fy-style-range",
        attr: { min: "0", max: "100", step: "5" },
      });
      inp.value = String(Math.round((st.labelAlpha ?? 1) * 100));
      const val = labelAlphaRow.createSpan({ cls: "fy-props-n", text: `${inp.value}%` });
      inp.title = "点级名字浓度，乘在自动浓度之上；100% = 不覆盖";
      inp.onchange = () => {
        const next = { ...st };
        const pct = Number(inp.value);
        if (pct >= 100) delete next.labelAlpha;
        else next.labelAlpha = pct / 100;
        val.setText(`${inp.value}%`);
        this.host.writePlaceStyle(p, next);
      };
    }

    const anchorRow = row("名字锚位");
    {
      const seg = anchorRow.createDiv({ cls: "fy-props-seg" });
      const opts: Array<[string, PlaceStyle["labelAnchor"] | undefined]> = [
        ["自动", undefined], ["右", "right"], ["左", "left"], ["下", "bottom"], ["上", "top"],
      ];
      for (const [label, val] of opts) {
        const b = seg.createEl("button", { cls: "fy-lvbtn", text: label });
        b.toggleClass("on", (st.labelAnchor ?? undefined) === val);
        b.title = "名字优先放在这个方向；放不下时仍会换到其它方向";
        b.onclick = () => {
          const next = { ...st };
          if (val == null) delete next.labelAnchor;
          else next.labelAnchor = val;
          this.host.writePlaceStyle(p, next);
        };
      }
    }

    // 笔记卡片：三态开关。写入笔记顶层 `预览:`（多地点笔记写进条目），改完立刻重绘本面板。
    const pvRow = row("预览");
    {
      const seg = pvRow.createDiv({ cls: "fy-props-seg" });
      const opts: Array<[string, "always" | "hover" | null, string]> = [
        ["常显", "always", "选中这个标点后卡片一直挂着，鼠标移开也不收起"],
        ["悬停", "hover", "鼠标经过标点时弹出卡片"],
        ["关", null, "不弹笔记卡片"],
      ];
      for (const [label, val, tip] of opts) {
        const b = seg.createEl("button", { cls: "fy-lvbtn", text: label });
        b.toggleClass("on", (p.preview ?? null) === val);
        b.title = tip;
        b.onclick = () => void this.host.writePlaceField(p, { kind: "preview", value: val });
      }
    }
    const weightRow = row("权重");
    {
      const cur = "";
      const inp = weightRow.createEl("input", {
        cls: "fy-props-edit is-mono",
        type: "number",
        attr: { min: "1", max: "3", step: "1" },
      });
      inp.value = cur;
      inp.placeholder = "2（默认）";
      inp.title = "1–3 的整数，2 是默认；写顶层「权重:」或条目内权重，可撤销";
      inp.onchange = async () => {
        const text = inp.value.trim();
        if (!text) {
          new Notice("方舆：权重不能为空（默认 2，不会写入空值）", 6000);
          inp.value = cur;
          return;
        }
        const n = Number(text);
        if (!Number.isInteger(n) || n < 1 || n > 3) {
          new Notice("方舆：权重只收 1–3 的整数，未写入", 6000);
          inp.value = cur;
          return;
        }
        if (cur && Number(cur) === n) return;
        const ok = await this.host.writePlaceField(p, { kind: "weight", value: n });
        if (!ok) inp.value = cur;
      };
    }
    container.createDiv({ cls: "fy-props-hint", text: "越高越优先出名称、标记越大；2 是默认，4 以上无额外效果" });

    // ── ⑤ 关系：本场 / 沿革（只读）/ 引用（只读反向表，点开可跳）──
    sec("关系");
    this.renderShowContext(container, "p:" + p.id, p, true);

    const fmFile = p.path ? this.host.app.vault.getAbstractFileByPath(p.path) : null;
    const fm = fmFile instanceof TFile ? this.host.app.metadataCache.getFileCache(fmFile)?.frontmatter : null;
    const alma = placeAlmanac(p, fm?.["出处"] ?? fm?.["来源"]);

    const almaCard = container.createDiv({ cls: "fy-almanac" });
    const almaHead = almaCard.createDiv({ cls: "fy-almanac-head" });
    almaHead.createSpan({ cls: "fy-almanac-title", text: "沿革" });
    const editChronicle = almaHead.createEl("button", { cls: "fy-btn fy-btn-mini", text: "编辑" });
    editChronicle.title = "编辑名称沿革 / 出处沿革（保留手写规则原文；写前自动备份，可 Ctrl+Z）";
    editChronicle.onclick = () => {
      new ChronicleEditModal(
        this.host.app,
        `编辑沿革 · ${p.label || p.title}`,
        { name: p.nameChronicle?.raw, source: p.sourceChronicle?.raw },
        (r) => {
          // 先在本地文字上规整一次（空行丢掉、分号统一），实际原样写回笔记 frontmatter
          const name = normalizeDatedTextRaw(r.name ?? "");
          const source = normalizeDatedTextRaw(r.source ?? "");
          void this.host.writePlaceField(p, { kind: "chronicles", name, source }).then((ok) => {
            if (ok) new Notice("沿革已保存（写前已留底，可撤销）", 5000);
          });
        }
      ).open();
    };
    const almaLine = (label: string, text: string): HTMLElement => {
      const r = almaCard.createDiv({ cls: "fy-almanac-row" });
      r.createSpan({ cls: "fy-almanac-k", text: label });
      return r.createSpan({ cls: "fy-almanac-v", text });
    };
    almaLine("存在", alma.exists);
    almaLine("别称", alma.aliases.length ? alma.aliases.join(" / ") : "—");
    const srcLine = almaLine("出处", alma.source || "未写出处");
    if (alma.source) srcLine.title = alma.source;

    // 名称沿革：只展示用户写下的规则，不自动编时间线；当前年份命中的那条高亮。
    // 出处沿革按同一行年份取值，没写就沿用顶层 `出处:`。
    const hostAny = this.host as any;
    const yearNow: number | null = hostAny.getYear?.() ?? hostAny.year ?? null;
    if (p.nameChronicle?.rules.length) {
      almaCard.createDiv({ cls: "fy-almanac-sub", text: "名称沿革 · 自定义" });
      p.nameChronicle.rules.forEach((r) => {
        const row = almaCard.createDiv({ cls: "fy-almanac-rule" });
        const current =
          yearNow != null && (r.start == null || yearNow >= r.start) && (r.end == null || yearNow <= r.end);
        if (current) row.addClass("is-current");
        row.createSpan({ cls: "fy-almanac-rule-year", text: formatDatedSpan(r) });
        row.createSpan({ cls: "fy-almanac-rule-name", text: r.text });
        const probe = yearNow ?? r.start ?? r.end ?? 0;
        const srcText = p.sourceChronicle ? textAtYear(p.sourceChronicle, probe, alma.source) : alma.source;
        const srcCell = row.createSpan({ cls: "fy-almanac-rule-src", text: srcText || "—" });
        if (srcText) srcCell.title = srcText;
        row.title = current ? "当前年份显示这个名字" : r.raw;
      });
    }
    const badRules = (p.nameChronicle?.issues.length ?? 0) + (p.sourceChronicle?.issues.length ?? 0);
    if (badRules) {
      almaCard.createDiv({ cls: "fy-almanac-warn", text: `${badRules} 条年代规则写法有问题，体检里可看原因` });
    }

    const refRow = almaCard.createDiv({ cls: "fy-almanac-row" });
    refRow.createSpan({ cls: "fy-almanac-k", text: "引用" });
    if (!p.path) {
      refRow.createSpan({ cls: "fy-almanac-v", text: "—" });
    } else {
      const refs = noteRefsOf(this.host.plugin, p.path);
      const total = refs.routes.length + refs.shows.length;
      if (!total) {
        refRow.createSpan({ cls: "fy-almanac-v", text: "未被引用" });
      } else {
        const v = refRow.createSpan({
          cls: "fy-almanac-v is-ref",
          text: `路线 ${refs.routes.length} 条 · 演出 ${refs.shows.length} 场`,
        });
        v.tabIndex = 0;
        v.setAttribute("role", "button");
        v.title = "只读：点开看逐条引用，可跳到路线或演出";
        const openRefs = () =>
          new NoteRefsModal(this.host.app, p, refs, {
            route: (path) => this.host.focusRouteByPath(path),
            show: (storyPath) => this.host.openShowRef(storyPath),
          }).open();
        v.onclick = openRefs;
        v.onkeydown = (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            openRefs();
          }
        };
      }
    }

    // 8 原文折叠区：只读展示这篇笔记 frontmatter 里的标点相关原文。
    // 目的不是再做一个编辑器，而是让没进 UI 的字段（动效 / 坐标系 / 沿革原文等）透明可见。
    {
      const details = container.createDiv({ cls: "fy-props-raw" });
      const summary = details.createEl("summary", { text: "查看笔记原文（只读）" });
      summary.title = "只读：展示 frontmatter 原文；要改请到笔记里改，或用上面的控件";
      const pre = details.createEl("pre", { cls: "fy-props-raw-pre" });
      pre.setText("读取中…");
      const file = this.host.app.vault.getAbstractFileByPath(p.path);
      if (!(file instanceof TFile)) pre.setText("（没有对应的笔记文件）");
      else {
        const path = p.path;
        void this.host.app.vault.cachedRead(file).then((raw) => {
          if (!pre.isConnected || pre.dataset.path && pre.dataset.path !== path) return;
          pre.dataset.path = path;
          const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
          pre.setText(m ? m[1] : "（这篇笔记没有 frontmatter）");
        }).catch(() => { if (pre.isConnected) pre.setText("（读取失败）"); });
      }
    }

    // ── 底部动作区（与上面用分隔线隔开；居中只留在坐标行）──
    container.createDiv({ cls: "fy-props-divider" });
    const actions = container.createDiv({ cls: "fy-props-actions" });
    const act = (text: string, title: string, fn: () => void) => {
      const b = actions.createEl("button", { cls: "fy-btn fy-btn-mini", text });
      b.title = title;
      b.onclick = fn;
    };
    act("打开笔记", "在右侧标签打开这篇地点笔记", () => this.openPlaceNote(p));
    act("复制行", "复制「名称 · 年代 · 所属地 · 坐标 · 链接」", () => this.copyPlaceLine(p));
    act("删除标点", "只摘插件字段（坐标 / 图层 / 层级 / 存在 / 图标），文件与正文保留，Ctrl+Z 可撤销", () =>
      void this.host.panel.unmarkPlace(p)
    );

    // 笔记正文（16 号计划批 2：预览面板下架，正文并进属性页）
    // 记下当前这个笔记容器：属性页刷新会被换掉，异步回来要靠它认**最新**那个
    this.noteBox = container.createDiv({ cls: "fy-props-note markdown-rendered" });
    this.noteBox.dataset.notePlace = p.path;
    void this.renderPlaceNoteInto(p, this.noteBox);
  }

  /** A：标点特效子层的编辑区。显式列表优先；没写时把旧 `动效:` 显示为一条只读兜底效果。 */
  private renderPlaceEffects(container: HTMLElement, p: Place): void {
    container.createDiv({ cls: "fy-props-sec", text: "特效" });
    const list = p.effects ? [...p.effects] : [];
    const legacy = !list.length && p.fx
      ? [{ id: "legacy", on: true, prim: p.fx.prim, start: null, end: null, ...p.fx } as PlaceEffect]
      : [];
    const shown = list.length ? list : legacy;

    const save = (next: PlaceEffect[], label: string) => {
      void this.host.writePlaceField(p, { kind: "effects", value: next }).then((ok) => {
        if (ok) new Notice(`${label}（写前已留底，可撤销）`, 5000);
      });
    };

    if (!shown.length) {
      container.createDiv({ cls: "fy-props-n", text: "没有特效。加一条可按年份叠加出现 / 脉冲 / 位移等效果。" });
    }
    shown.forEach((e, i) => {
      const r = container.createDiv({ cls: "fy-fx-rowitem" + (e.on === false ? " is-off" : "") });
      const toggler = r.createEl("button", { cls: "fy-lvbtn", text: e.on === false ? "关" : "开" });
      toggler.title = "开关这一条特效；关掉后仍保留参数";
      toggler.onclick = () => {
        const next = list.length ? list.map((x, k) => k === i ? { ...x, on: x.on === false } : x) : list;
        if (next.length) save(next, "特效已开关");
      };
      const label = e.name || `${e.prim || "presence"}${e.start != null ? ` · ${e.start}` : ""}`;
      r.createSpan({ cls: "fy-fx-name", text: label });
      r.createSpan({ cls: "fy-fx-n", text: `${effectChannelOf(e)} · ${e.id}` });
      const edit = r.createEl("button", { cls: "fy-btn fy-btn-mini", text: "编辑" });
      edit.onclick = () => {
        new PlaceEffectEditModal(this.host.app, e, (changed) => {
          const next = list.length ? list.map((x, k) => k === i ? changed : x) : [changed];
          save(next, "特效已保存");
        }).open();
      };
      if (list.length) {
        const del = r.createEl("button", { cls: "fy-btn fy-btn-mini", text: "删" });
        del.title = "删除这一条特效（可撤销）";
        del.onclick = () => save(list.filter((_, k) => k !== i), "特效已删除");
      }
    });

    const add = container.createDiv({ cls: "fy-props-actions" }).createEl("button", {
      cls: "fy-btn fy-btn-mini", text: "＋ 加特效",
    });
    add.title = "新增一条挂在点上的特效子层";
    add.onclick = () => {
      const fresh: PlaceEffect = {
        id: uid("fx"), name: "", on: true, prim: "pulse",
        start: null, end: null, dur: 520, aura: 2.6, times: 2,
      };
      new PlaceEffectEditModal(this.host.app, fresh, (changed) => save([...list, changed], "特效已新增")).open();
    };
  }

  /** 把地点笔记的正文渲染进容器（批 2：预览面板并进属性页，正文在这一页看）。
   *  与旧预览面板同一套读法：先剥掉 frontmatter，再交给 MarkdownRenderer。 */
  private async renderPlaceNoteInto(p: Place, el: HTMLElement) {
    const file = this.host.app.vault.getAbstractFileByPath(p.path);
    if (!(file instanceof TFile)) {
      el.createDiv({ cls: "fy-muted", text: "这个点没有对应的笔记" });
      return;
    }
    // 属性页刷新很频繁（选中变一次就整体重渲染），异步回来时容器早被下一次刷新换掉了，
    // 内容永远追不上。所以渲染过一次就把 HTML 存起来，之后同步落上去。
    const cached = this.noteHtml.get(p.path);
    if (cached != null) {
      const t = this.noteBoxOf(el, p);
      if (t) t.innerHTML = cached;
      return;
    }
    const raw = await this.host.app.vault.cachedRead(file);
    const text = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    const target = this.noteBoxOf(el, p);
    if (!target) return;
    target.empty();
    // 渲染目标必须已挂在 DOM 上——渲染到离屏 div 是不生效的（实测内容为空）
    await MarkdownRenderer.render(this.host.app, text, target, p.path, this.host.component);
    this.noteHtml.set(p.path, target.innerHTML);
  }

  /** 找回**当前**那个笔记容器：优先用传进来的，它被换掉就退回最近建的那个，最后按路径找 */
  private noteBoxOf(el: HTMLElement, p: Place): HTMLElement | null {
    if (el.isConnected) return el;
    if (this.noteBox?.isConnected) return this.noteBox;
    const boxes = el.ownerDocument.querySelectorAll<HTMLElement>(".fy-props-note");
    for (const b of Array.from(boxes)) if (b.dataset.notePlace === p.path) return b;
    return null;
  }

  /** 多选：只报「多选 · N 项」+ 批量动作，不再拿最后一个对象冒充单选 */
  private renderMultiProps(container: HTMLElement, ids: string[]) {
    const places = ids.filter((id) => this.host.plugin.index.places.some((p) => p.id === id)).length;
    const routes = ids.length - places;
    const kind = routes ? (places ? "（标点 + 连线）" : "（连线）") : "（标点）";
    container.createDiv({ cls: "fy-props-sec", text: `多选 · ${ids.length} 项${kind}` });
    const bar = container.createDiv({ cls: "fy-props-actions" });
    this.host.renderMultiActions(bar, ids);
    container.createDiv({
      cls: "fy-muted",
      text: "多选下不展开单个字段：先取消多选（点地图空白或 Esc）再看单个对象的身份与存在段。",
    });
  }

  /** 任务工作台外壳：页签状态写 settings，跨类型共用；节点由 mountWorkbench 搬运，事件不丢。 */
  private finishWorkbench(container: HTMLElement, kind: string, name: string, status: string): void {
    const p = this.host.plugin;
    const tab = p.settings.propsWorkbenchTab ?? "stage";
    mountWorkbench(container, {
      kind,
      name,
      status,
      tab,
      onTab: (t) => { p.settings.propsWorkbenchTab = t; void p.saveData(p.settings); },
    });
  }

  /** 「属性」面板：选中层的样式工作台（形状/颜色/大小/字号/描边/不透明度）。
   *  单独成面板而不是塞进图层行，是为了让层列表永远保持单行干净（方案 A）。 */
  renderPropsBody(container: HTMLElement) {
    container.empty();
    // 多选（图层页 Shift/Ctrl、左键框选）：只给批量块，不再渲染「最后点到的那个」
    const ids = this.host.selectedIds();
    if (ids.length > 1) {
      this.renderMultiProps(container, ids);
      this.finishWorkbench(container, "多选", `${ids.length} 项`, "");
      return;
    }
    // 演出对象（文字 / 运镜 / 调度 / 时基）：属性页只做摘要，完整编辑在演出台
    const showBox = container.createDiv();
    if (this.host.renderShowProps(showBox)) {
      // 工作台改造后这里展示的是完整字段（按任务排布），不再是"只有摘要"的占位说明
      container.appendChild(showBox);
      const code = showBox.querySelector(".ins-head .code")?.textContent?.trim() || "演出";
      const nm = showBox.querySelector(".ins-head .nm")?.textContent?.trim() || "演出对象";
      this.finishWorkbench(container, code, nm, "");
      return;
    }
    showBox.remove();
    // 选中路线时切「路线模式」：外观 + 归属 + 站序（坐标归地图、时间归轨道）
    const r = this.host.selectedRoutePath
      ? this.host.plugin.index.routes.find((x) => x.path === this.host.selectedRoutePath) ?? null
      : null;
    if (r) {
      this.renderRouteProps(container, r);
      this.host.appendShowProps(container, r.path);
      this.finishWorkbench(container, "路线", r.name, `${routeStopSlots(r).length} 站`);
      return;
    }
    // 选中标点时切「标点模式」：先给这个点的身份与入口，不把属性页空在那儿
    if (this.host.selected) {
      this.renderPlaceProps(container, this.host.selected);
      this.host.appendShowProps(container, this.host.selected.id);
      const p = this.host.selected;
      this.finishWorkbench(container, "标点", p.label || p.title, this.host.layerOf(p)?.name ?? "");
      return;
    }
    const s = this.host.plugin.settings;
    const l = this.host.selectedLayerId ? s.layers.find((x) => x.id === this.host.selectedLayerId) ?? null : null;
    if (!l) {
      container.createDiv({
        cls: "fy-muted",
        text: "在「图层」里选中一层，这里改它的样式：形状 / 颜色 / 大小 / 字号 / 描边 / 不透明度",
      });
      return;
    }
    const head = container.createDiv({ cls: "fy-props-head" });
    head.appendChild(this.host.panel!.layerThumb(l));
    head.createSpan({ cls: "fy-props-title", text: l.name });

    // 改完统一收口：落盘 + 列表缩略图跟着变 + 画布重绘
    const commit = () => {
      void this.host.plugin.saveSettings();
      this.host.panel!.renderLayers();
      this.host.invalidate();
      this.host.dock!.refreshToolBody("props");
    };
    const row = (label: string) => {
      const r = container.createDiv({ cls: "fy-optrow fy-props-row" });
      r.createSpan({ cls: "fy-props-label", text: label });
      return r;
    };

    // 形状
    const shapeRow = row("形状").createDiv({ cls: "fy-props-seg" });
    for (const sh of ["circle", "square", "diamond", "triangle"] as const) {
      const b = shapeRow.createEl("button", {
        cls: "fy-props-shape" + ((l.style.shape ?? "circle") === sh ? " is-on" : ""),
        attr: { "aria-label": sh },
      });
      const g = b.createDiv({ cls: "fy-shape-g fy-props-shape-g is-" + sh });
      b.title = sh;
      b.onclick = () => {
        l.style.shape = sh;
        commit();
      };
    }

    // 颜色（八色主色板 + 「自动」= 清掉自定义色，回落到按类型配色）
    const swRow = row("颜色").createDiv({ cls: "fy-props-sw" });
    const auto = swRow.createEl("button", {
      cls: "fy-props-auto" + (l.style.color ? "" : " is-on"),
      text: "自动",
    });
    auto.title = "自动（按类型配色）";
    auto.onclick = () => {
      delete l.style.color;
      commit();
    };
    for (const c of LAYER_PALETTE) {
      const b = swRow.createEl("button", { cls: "fy-props-color" + (l.style.color === c ? " is-on" : "") });
      b.style.background = c;
      b.title = c;
      b.onclick = () => {
        l.style.color = c;
        commit();
      };
    }

    // 大小（点半径；聚合气泡与标记同吃）
    const sizeRow = row("大小");
    const size = sizeRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "3", max: "14", step: "1" } });
    size.value = String(l.style.size ?? 6);
    const sizeVal = sizeRow.createSpan({ cls: "fy-props-val", text: String(l.style.size ?? 6) });
    size.oninput = () => {
      l.style.size = Number(size.value);
      sizeVal.setText(size.value);
      this.host.invalidate();
    };
    size.onchange = () => commit();

    // 字号（聚合气泡上的地名；缺省 12）
    const fontRow = row("字号");
    const font = fontRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "9", max: "18", step: "1" } });
    font.value = String(l.style.labelSize ?? 12);
    const fontVal = fontRow.createSpan({ cls: "fy-props-val", text: String(l.style.labelSize ?? 12) });
    font.oninput = () => {
      l.style.labelSize = Number(font.value);
      fontVal.setText(font.value);
      this.host.invalidate();
    };
    font.onchange = () => commit();

    // 点名字号：0 = 自动（权重公式）；否则覆盖本层所有点名字号（笔记 `样式:字号` 更优先）
    const pointFontRow = row("点名字号");
    const pointFont = pointFontRow.createEl("input", {
      type: "range",
      cls: "fy-props-range",
      attr: { min: "0", max: "24", step: "1" },
    });
    pointFont.value = String(l.style.pointLabelSize ?? 0);
    const pointFontVal = pointFontRow.createSpan({
      cls: "fy-props-val",
      text: l.style.pointLabelSize ? String(l.style.pointLabelSize) : "自动",
    });
    pointFont.oninput = () => {
      const n = Number(pointFont.value);
      if (n === 0) delete l.style.pointLabelSize;
      else l.style.pointLabelSize = Math.max(8, Math.min(24, n));
      pointFontVal.setText(n === 0 ? "自动" : String(n));
      this.host.invalidate();
    };
    pointFont.onchange = () => commit();

    // 描边（圈外一道白边，深底图上才分得清）
    const strokeRow = row("描边");
    const sw = strokeRow.createDiv({ cls: "fy-switch" + (l.style.stroke !== false ? " on" : "") });
    sw.title = "标记外圈白描边";
    sw.onclick = () => {
      l.style.stroke = l.style.stroke === false;
      commit();
    };

    // 路线随播放头生长（本图层挂靠的线，配合轨道拖播放头就是“演变动画”）
    const traceRow = row("路线");
    const traceSw = traceRow.createDiv({ cls: "fy-switch" + (l.routeTrace ? " on" : "") });
    traceSw.title = "本图层挂靠的路线随播放头生长（拖轨道或播放时线一点点画出来）";
    traceSw.onclick = () => {
      l.routeTrace = !l.routeTrace;
      commit();
    };

    // 不透明度（与顶部条同一字段，两处都可改——PS 的 Properties 也是）
    const opRow = row("不透明");
    const op = opRow.createEl("input", { type: "range", cls: "fy-props-range", attr: { min: "0", max: "100", step: "1" } });
    op.value = String(Math.round(l.alpha * 100));
    const opVal = opRow.createSpan({ cls: "fy-props-val", text: `${Math.round(l.alpha * 100)}%` });
    op.oninput = () => {
      l.alpha = Number(op.value) / 100;
      opVal.setText(`${op.value}%`);
      this.host.invalidate();
    };
    op.onchange = () => commit();
    this.finishWorkbench(container, "图层", l.name, "");
  }

  /** 通用小输入弹窗（新建/重命名图层、命名收编等） */
  openTinyPrompt(title: string, label: string, initial: string, cb: (v: string) => void) {
    const m = new Modal(this.host.app);
    const el = m.contentEl;
    el.addClass("fy-tinyprompt");
    el.createEl("div", { cls: "fy-pick-title", text: title });
    const row = el.createDiv({ cls: "fy-optrow" });
    row.createSpan({ text: label });
    const input = row.createEl("input", { cls: "fy-pick-input" });
    input.value = initial;
    const btns = el.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => m.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "确定" });
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      m.close();
      cb(v);
    };
    ok.onclick = submit;
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") submit();
    });
    m.open();
    setTimeout(() => input.focus(), 50);
  }

  /** 进入地图点选模式：顶部提示条 + 十字光标，点一下回调经纬度（WGS-84） */
  enterMapPick(hint: string, cb: (lng: number, lat: number) => void) {
    this.exitMapPick();
    this.host.mapPick = { hint, cb };
    const bar = this.host.dock!.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    bar.createSpan({ text: `${hint} · 点击地图 · Esc 取消` });
    const cancel = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.exitMapPick();
    this.host.mapPickBarEl = bar;
    this.host.canvas.addClass("is-picking");
  }

  exitMapPick() {
    this.host.mapPick = null;
    this.host.mapPickBarEl?.remove();
    this.host.mapPickBarEl = null;
    this.host.canvas.removeClass("is-picking");
  }

  /** 新建路线弹窗（Alt 连线 / 面板新建共用）。pickOnMap 模式下完成点选会带着站回来 */
  openNewRoute(initialStops?: SketchStop[]) {
    this.host.sketchStops = initialStops ?? [];
    const layerNames = this.host.plugin.settings.layers.map((l) => l.name);
    const reopen = () => this.openNewRoute();
    new NewRouteModal(this.host.app, {
      initialStops: this.host.sketchStops,
      layerNames,
      defaultLayer: this.commonLayerOfStops(this.host.sketchStops, layerNames),
      onPickOnMap: () => {
        // 关弹窗 → 地图点选建线模式（点击标记=引用站，空白=坐标站）
        new Notice("依次点击各站：标记点 = 引用笔记，空白处 = 坐标站");
        this.enterStopsPick();
      },
      onSubmit: (d) => void this.createRouteNote(d),
    }).open();
  }

  /** 停靠点共同所在的分组：全部站都归同一层时用它预填「挂靠分组」。
   *  站只存笔记名，所以按 title / 路径两种写法回查 index.places。 */
  private commonLayerOfStops(stops: SketchStop[], layerNames: string[]): string {
    const names = new Set<string>();
    for (const st of stops) {
      if (!st.ref) continue;
      const p = this.host.plugin.index.places.find(
        (x) => x.title === st.ref || x.path === st.ref || x.path === `${st.ref}.md`
      );
      const l = p ? this.host.layerOf(p) : null;
      if (l && layerNames.includes(l.name)) names.add(l.name);
      if (names.size > 1) return "";
    }
    return names.size === 1 ? [...names][0] : "";
  }

  /** 点选建线模式：独立于 enterMapPick（要区分标记/空白并支持多站） */
  enterStopsPick() {
    this.exitMapPick();
    this.host.stopsPick = true;
    this.host.sketchStops = this.host.sketchStops ?? [];
    const bar = this.host.dock!.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    const update = () => bar.querySelector(".fy-pickbar-n")?.setText(String(this.host.sketchStops?.length ?? 0));
    bar.createSpan({ text: "点选停靠站 · 已选 " });
    bar.createSpan({ cls: "fy-pickbar-n", text: "0" });
    bar.createSpan({ text: " 站 · Esc 结束" });
    const done = bar.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "完成" });
    done.onclick = () => {
      this.exitStopsPick();
      this.openNewRoute(this.host.sketchStops ?? []);
    };
    this.host.mapPickBarEl = bar;
    this.host.canvas.addClass("is-picking");
    update();
    void update;
  }

  exitStopsPick() {
    this.host.stopsPick = false;
    this.host.mapPickBarEl?.remove();
    this.host.mapPickBarEl = null;
    this.host.canvas.removeClass("is-picking");
  }

  /** 生成路线：写进当前场景的路线册，而不是一条路线一篇笔记。
   *  停靠仍用 `[[引用]]` / 内联坐标；写盘后等 metadata 刷新再重建索引并选中新路线。 */
  async createRouteNote(d: { name: string; style: string; layer: string; span: string; stops: SketchStop[] }) {
    const bookPath = await this.ensureRouteBook();
    if (!bookPath) {
      new Notice("创建失败：找不到可写的路线册目录");
      return;
    }
    const id = newRouteId();
    const world = this.host.currentWorld || "";
    const stops = d.stops.map((st) => {
      if (st.ref) return `[[${st.ref}]]${st.date ? ` | ${st.date}` : ""}`;
      if (world) {
        const x = (lngToWorldX(st.coord![1], 0) / TILE) * 100;
        const y = (latToWorldY(st.coord![0], 0) / TILE) * 100;
        return `${st.label} | ${x.toFixed(1)}%, ${y.toFixed(1)}%${st.date ? ` | ${st.date}` : ""}`;
      }
      return `${st.label} | ${st.coord![0].toFixed(4)}, ${st.coord![1].toFixed(4)}${st.date ? ` | ${st.date}` : ""}`;
    });
    const item: Record<string, any> = {
      id,
      名称: d.name,
      笔刷: this.host.plugin.settings.defaultRouteBrushId || brushForStyle(d.style),
      停靠: stops,
    };
    if (d.style) item["风格"] = d.style;
    if (world) item["世界"] = world;
    if (d.layer) item["挂靠"] = d.layer;
    if (d.span) item["存在"] = d.span;
    const r = await patchNote(this.host.app, bookPath, (raw) => appendRouteBookItem(raw, item));
    if (!r.ok) {
      new Notice("创建失败：路线册不可读");
      return;
    }
    if (r.reason === "patch-null") {
      new Notice("创建失败：路线册格式不标准");
      return;
    }
    if (!(await this.host.plugin.addAtlasMember("route", bookPath))) {
      new Notice("路线已写入，但图志素材成员保存失败；请检查「方舆/图志.yaml」", 9000);
    }
    await new Promise((r) => window.setTimeout(r, 260));
    await this.host.plugin.rebuildIndex();
    const created = this.host.plugin.index.routes.find((r) => r.bookPath === bookPath && r.id === id);
    if (created) this.host.focusRouteByPath(created.path);
    this.refreshRouteViews();
    new Notice(`已创建路线「${d.name}」（${d.stops.length} 站，写入路线册）`);
  }

  /** PS 式新建（空）图层：直接建出来，名字行内全选待改（默认「新建图层 N」） */
  addLayer(cb?: (l: DockLayer) => void) {
    const s = this.host.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
    const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
    const l: DockLayer = {
      id: uid("L"),
      name,
      order: maxOrder + 1,
      filter: {},
      style: {},
      alpha: 1,
      hidden: false,
      locked: false,
    };
    s.layers.push(l);
    this.host.selectedLayerId = l.id;
    this.host.panel!.editingLayerId = l.id;
    void this.host.plugin.saveSettings();
    this.host.panel!.renderLayers();
    this.host.invalidate();
    cb?.(l);
  }

  /** 「建层收编」：新建层并直接装成员（名字同样行内可改） */
  addLayerWithMembers(paths: string[]) {
    const s = this.host.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
    const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
    const l: DockLayer = {
      id: uid("L"),
      name,
      order: maxOrder + 1,
      filter: {},
      style: {},
      alpha: 1,
      hidden: false,
      locked: false,
      members: paths,
    };
    s.layers.push(l);
    this.host.selectedLayerId = l.id;
    this.host.panel!.editingLayerId = l.id;
    void this.host.plugin.saveSettings();
    this.host.afterLayerMembershipChange();
  }

  renameLayerInline(id: string) {
    this.host.panel!.editingLayerId = id;
    this.host.panel!.renderLayers();
  }

  // ---------- 右键标点：换层 / 建层 ----------

  /** 右键落在标点上时给的菜单：给它换层，或建一个包含它的新层。
   *  「添加到…」的候选列表是自绘浮层——Obsidian 的 Menu 没有子菜单 API，
   *  所以复用 .menu 的原生外观，hover 时贴在菜单右侧展开。 */
  showPlaceMenu(p: Place, ev: MouseEvent) {
    const cur = this.host.layerOf(p);
    const menu = new Menu();
    // 标题 + 元信息：右键时先确认没点错点
    menu.addItem((i) => i.setTitle(p.label || p.title).setIcon("map-pin").setIsLabel(true));
    const meta = [
      cur ? cur.name : "未收纳",
      formatSpan(p) || "无年代",
      `${p.lat.toFixed(2)}, ${p.lng.toFixed(2)}`,
    ].join(" · ");
    menu.addItem((i) => i.setTitle(meta).setIsLabel(true));
    menu.addSeparator();

    menu.addItem((i) =>
      i
        .setTitle("打开笔记")
        .setIcon("file-text")
        .onClick(() => this.openPlaceNote(p))
    );
    menu.addSeparator();

    // 归属：加 / 移出 / 新建。移出只在「成员表里真有它」时出现——
    // 规则命中的点移不走，给个假按钮只会让人困惑
    menu.addItem((i) => i.setTitle("添加到…").setIcon("corner-down-right"));
    if (cur?.members?.includes(p.path)) {
      menu.addItem((i) =>
        i
          .setTitle(`从此图层移出（${cur.name}）`)
          .setIcon("corner-up-left")
          .onClick(() => this.removeFromLayer(p, cur))
      );
    }
    menu.addItem((i) =>
      i
        .setTitle("新建图层（含此标点）")
        .setIcon("folder-plus")
        .onClick(() => {
          this.addLayerWithMembers([p.path]);
          new Notice(`已新建图层，放入「${p.label || p.title}」`);
        })
    );
    menu.addSeparator();

    // 呈现
    menu.addItem((i) =>
      i
        .setTitle(p.icon ? `设置图标…（当前 ${iconLabel(p.icon)}）` : "设置图标…")
        .setIcon("palette")
        .onClick(() => this.pickIconFor(p))
    );
    if (p.start != null) {
      const y = p.start;
      menu.addItem((i) =>
        i
          .setTitle(`跳到 ${formatYear(y)} 年`)
          .setIcon("calendar-clock")
          .onClick(() => {
            this.host.setYear(y);
            new Notice(`时间轴 → ${formatYear(y)}`);
          })
      );
    }
    menu.addSeparator();

    menu.addItem((i) =>
      i
        .setTitle("复制坐标")
        .setIcon("clipboard")
        .onClick(() => {
          void navigator.clipboard.writeText(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
          new Notice("已复制坐标");
        })
    );
    menu.addItem((i) =>
      i
        .setTitle("复制为 Markdown 行")
        .setIcon("text")
        .onClick(() => this.copyPlaceLine(p))
    );

    // 删除标点：只摘插件字段（多地点只摘对应那一项），文件与正文都保留
    menu.addSeparator();
    menu.addItem((i) =>
      i
        .setTitle("删除标点（只摘插件字段，文件保留）")
        .setIcon("eraser")
        .onClick(() => void this.host.panel!.unmarkPlace(p))
    );

    menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    this.wireLayerFlyout(p, menu);
  }

  /** 在右侧新标签打开这颗标点的笔记 */
  openPlaceNote(p: Place) {
    const f = this.host.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) {
      new Notice("找不到这篇笔记（可能已被移动或删除）");
      return;
    }
    void this.host.app.workspace.getLeaf("tab").openFile(f);
  }

  /** 从成员表里摘掉。规则命中的点摘了还会回来，如实提示。 */
  removeFromLayer(p: Place, l: DockLayer) {
    if (!l.members?.length) return;
    l.members = l.members.filter((x) => x !== p.path);
    this.host.afterLayerMembershipChange();
    const still = this.host.layerOf(p);
    if (still?.id === l.id) {
      new Notice(`已从「${l.name}」的成员表移出，但它符合这层的规则，仍然归这里`);
    } else {
      new Notice(`已从「${l.name}」移出`);
    }
  }

  /** 图标来源：与画布同一套优先级（本笔记覆盖 → 图层图标 → 按图层名推导）。
   *  返回的 key 就是画布上真正画出来的那个图标；空串 = 这层没配、也没推导出图标。 */
  private iconSourceOf(p: Place, l: DockLayer | null): { key: string; source: string } {
    const valid = (k: string | null | undefined): string => (k && iconDef(k) ? k : "");
    if (valid(p.icon)) return { key: p.icon!, source: "本笔记" };
    if (valid(l?.icon)) return { key: l!.icon!, source: `来自图层「${l!.name}」` };
    const auto = this.host.plugin.settings.markerIcons ? iconForLayer(p.layer ?? "") : "";
    return { key: valid(auto), source: "自动推导" };
  }

  /** 给单个标点选图标 → 行级改写 `图标:`（「无」= 删掉这行，回落到分组推导） */
  pickIconFor(p: Place) {
    new IconPickerModal(this.host.app, {
      current: resolveIconKey(p.icon ?? ""),
      choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
      customIds: customIconList().map((c) => c.id),
      onDelete: async (id) => {
        const st = this.host.plugin.settings;
        const before = [...(st.customIcons ?? [])];
        st.customIcons = before.filter((c) => c.id !== id);
        const after = [...st.customIcons];
        setCustomIcons(st.customIcons);
        await this.host.plugin.saveSettings();
        const restore = async (icons: typeof before) => {
          const s = this.host.plugin.settings;
          s.customIcons = icons;
          setCustomIcons(icons);
          await this.host.plugin.saveSettings();
          this.host.dock.refreshToolBody("props");
          this.host.invalidate();
        };
        this.host.pushOp(`删除图标「${iconLabel(id)}」`, () => restore(before), () => restore(after));
        this.host.invalidate();
        new Notice(`已删除图标「${iconLabel(id)}」；Ctrl+Z 可撤销，用到它的标点会退回图层推导的图标`);
      },
      onCreate: () =>
        new Promise<{ id: string; name: string } | null>((resolve) => {
          this.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
        }),
      onPick: (id) => void this.setPlaceIcon(p, id),
    }).open();
  }

  async setPlaceIcon(p: Place, iconId: string) {
    // 和其余身份字段同一条写入 + 撤销通道（图标统一写顶层 `图标:`，样式块旧写法同事务摘掉）
    const ok = await this.host.writePlaceField(p, { kind: "icon", icon: iconId || null });
    if (!ok) return;
    new Notice(iconId ? `图标已设为「${iconLabel(iconId)}」` : "已改回按图层推导图标");
  }

  /** 摘进正文用的一行：名称 · 年代 · 所属地 · 坐标 · 链接 */
  copyPlaceLine(p: Place) {
    const parts = [`- ${p.label || p.title}`];
    const span = formatSpan(p);
    if (span) parts.push(span);
    if (p.hierarchy) parts.push(p.hierarchy);
    parts.push(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`);
    parts.push(`[[${p.path}|${p.label || p.title}]]`);
    void navigator.clipboard.writeText(parts.join(" · "));
    new Notice("已复制 Markdown 行");
  }

  /** 给刚弹出的菜单挂 hover 浮层：等一帧菜单进 DOM，再找「添加到…」那一行当锚点 */
  wireLayerFlyout(p: Place, menu: Menu) {
    window.requestAnimationFrame(() => {
      const menus = Array.from(document.body.querySelectorAll(".menu")) as HTMLElement[];
      const host = menus[menus.length - 1];
      if (!host) return;
      const anchor = Array.from(host.querySelectorAll(".menu-item")).find((el) =>
        (el.textContent || "").includes("添加到")
      ) as HTMLElement | undefined;
      if (!anchor) return;

      let fly: HTMLElement | null = null;
      let timer = 0;
      const drop = () => {
        window.clearTimeout(timer);
        fly?.remove();
        fly = null;
      };
      const hideSoon = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(drop, 180);
      };
      const show = () => {
        window.clearTimeout(timer);
        if (fly) return;
        fly = this.buildLayerFlyout(p, () => { drop(); menu.hide(); });
        document.body.appendChild(fly);
        const r = anchor.getBoundingClientRect();
        const w = fly.offsetWidth || 170;
        const h = fly.offsetHeight || 200;
        // 右侧放不下就翻到左边，纵向不出视口
        let x = r.right + 2;
        if (x + w > window.innerWidth - 6) x = Math.max(6, r.left - w - 2);
        fly.style.left = `${x}px`;
        fly.style.top = `${Math.max(6, Math.min(r.top - 4, window.innerHeight - h - 6))}px`;
        fly.addEventListener("mouseenter", () => window.clearTimeout(timer));
        fly.addEventListener("mouseleave", hideSoon);
      };

      anchor.addEventListener("mouseenter", show);
      anchor.addEventListener("mouseleave", hideSoon);
      anchor.addEventListener("click", show);

      // 菜单本身关掉时浮层跟着走（菜单被移除 = 用户点了别处）
      const obs = new MutationObserver(() => {
        if (!document.body.contains(host)) {
          drop();
          obs.disconnect();
        }
      });
      obs.observe(document.body, { childList: true });
    });
  }

  /** 「添加到…」的候选列表：当前所有层（栈序）+ 最底下「新建图层」 */
  buildLayerFlyout(p: Place, onDone: () => void): HTMLElement {
    const s = this.host.plugin.settings;
    const cur = this.host.layerOf(p);
    const el = document.createElement("div");
    el.className = "menu fy-layer-flyout";
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    for (const l of layers) {
      const item = el.createDiv({ cls: "menu-item" });
      const dot = item.createDiv({ cls: "fy-fly-dot" });
      dot.style.background = l.style.color || this.host.colorOf(l.filter.type || l.name);
      item.createSpan({ cls: "fy-fly-name", text: l.name });
      if (cur?.id === l.id) item.createSpan({ cls: "fy-fly-cur", text: "当前" });
      item.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onDone();
        this.assignPlaceToLayer(p, l.id);
      };
      el.appendChild(item);
    }
    if (layers.length) el.createDiv({ cls: "fy-fly-sep" });
    const mk = el.createDiv({ cls: "menu-item" });
    setIcon(mk, "plus");
    mk.createSpan({ cls: "fy-fly-name", text: "新建图层…" });
    mk.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onDone();
      this.addLayerWithMembers([p.path]);
      new Notice(`已新建图层，放入「${p.label || p.title}」`);
    };
    el.appendChild(mk);
    return el;
  }

  /** 把一个标点挂到指定层：先从别的层的成员表摘掉（一个点只留一份成员归属），
   *  再写进目标层。规则命中的层不受成员表影响——B1 上层优先仍是最终裁判，
   *  所以可能出现「记进去了但画面上还在上层」，这时如实提示。 */
  assignPlaceToLayer(p: Place, layerId: string) {
    const s = this.host.plugin.settings;
    const target = s.layers.find((x) => x.id === layerId);
    if (!target) return;
    for (const l of s.layers) {
      if (l.id !== layerId && l.members?.length) l.members = l.members.filter((x) => x !== p.path);
    }
    const mem = new Set(target.members || []);
    mem.add(p.path);
    target.members = [...mem];
    this.host.afterLayerMembershipChange();
    const now = this.host.layerOf(p);
    if (now && now.id !== layerId) {
      new Notice(`已记入「${target.name}」，但上层「${now.name}」的规则优先，画面上仍归它`);
    } else {
      new Notice(`已加入图层「${target.name}」`);
    }
  }

  /** 引入已有标点：勾选列表 → members */
  importPlacesToLayer(id: string) {
    const l = this.host.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new PickPlacesModal(this.host.app, {
      layerName: l.name,
      places: this.host.plugin.index.places,
      already: new Set(l.members ?? []),
      onConfirm: (paths) => {
        l.members = paths;
        void this.host.plugin.saveSettings();
        this.host.afterLayerMembershipChange();
        new Notice(`「${l.name}」已收纳 ${paths.length} 篇`);
      },
    }).open();
  }

  /** 在选中层创建标点：与地图右键走同一套三步流程（来源 → 地图位置 → 确认）。 */
  createPlaceInLayer(id: string) {
    const l = this.host.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    this.host.startNewPlaceFlow({ defaultLayer: l.name });
  }

  /** 成员/层集合变化后的统一收尾 */

}

/** 多地点笔记改图标前的确认：`图标:` 写在笔记顶层，整篇一起变（2026-11-07 方案 C 图标卡）。
 *  确认后才进图标选择器；取消则什么都不动。 */
class SharedIconConfirmModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private count: number,
    private done: (ok: boolean) => void
  ) {
    super(app);
  }

  private finish(ok: boolean) {
    if (this.settled) return;
    this.settled = true;
    this.done(ok);
  }

  onOpen() {
    styleFangyuModal(this);
    this.titleEl.setText("改整篇的图标？");
    this.contentEl.createDiv({
      cls: "fy-form-desc",
      text: `这篇笔记里有 ${this.count} 个点：图标写在笔记顶层，整篇共享。改这一处会同时改掉全部 ${this.count} 个点。`,
    });
    const btns = this.contentEl.createDiv({ cls: "fy-props-actions" });
    const go = btns.createEl("button", { cls: "fy-btn is-primary", text: "继续选图标" });
    go.onclick = () => {
      this.finish(true);
      this.close();
    };
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => this.close();
  }

  onClose() {
    this.contentEl.empty();
    this.finish(false);
  }
}

/** 引用的逐条清单：只读展示，点一条就跳过去（路线选中聚焦 / 演出切场开台）。 */
class NoteRefsModal extends Modal {
  constructor(
    app: App,
    private place: Place,
    private refs: NoteRefs,
    private go: { route: (path: string) => void; show: (storyPath: string) => void }
  ) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.titleEl.setText(`引用 · ${this.place.label || this.place.title}`);
    const box = this.contentEl.createDiv({ cls: "fy-ref-list" });
    const section = (title: string) => box.createDiv({ cls: "fy-ref-sec", text: title });
    const rowOf = (name: string, sub: string, run: () => void) => {
      const b = box.createDiv({ cls: "fy-ref-row" });
      b.tabIndex = 0;
      b.setAttribute("role", "button");
      b.createSpan({ cls: "fy-ref-name", text: name });
      b.createSpan({ cls: "fy-ref-path", text: sub });
      const act = () => {
        this.close();
        run();
      };
      b.onclick = act;
      b.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          act();
        }
      };
    };
    if (this.refs.routes.length) {
      section(`路线 · ${this.refs.routes.length} 条`);
      for (const r of this.refs.routes) rowOf(r.name || r.path, r.path, () => this.go.route(r.path));
    }
    if (this.refs.shows.length) {
      section(`演出 · ${this.refs.shows.length} 场`);
      for (const s of this.refs.shows) rowOf(s.name || s.storyPath, s.storyPath, () => this.go.show(s.storyPath));
    }
    if (!this.refs.routes.length && !this.refs.shows.length) {
      box.createDiv({ cls: "fy-muted", text: "未被引用" });
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}
