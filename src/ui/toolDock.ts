import { Notice, setIcon } from "obsidian";
import { depthName, LEVEL_AVAILABLE, LEVEL_LABELS, OutlineLevels } from "../settings";
import { countryZh } from "../map/countryNames";
import type { GlobeViewMode } from "../map/globe";
import type FangyuPlugin from "../main";
import type { Outline } from "../map/outline";
import type { WorldAdmin1, WorldOutline } from "../map/worldOutline";
import type { Place } from "../index/placeIndex";
import { ensureRailsIn } from "./scrollRail";

/* ---------------------------------------------------------------------------
 * 图标栏宽度（2026-10-26）
 * 30 = 图标 24 + 两侧各 3px。原来 46（两侧各 14px），用户反馈留白过多。
 * 上限 220 保留，那是「拖宽显示工具名」的空间。
 * 注意：宽度是 JS 写的内联样式，CSS 改不动 —— 想调只能改这里。
 * --fy-rail-w 也要跟着写：overlay 的右边界靠它贴住栏/面板（见 setRightColWidth）。
 * ------------------------------------------------------------------------- */
const RAIL_W_DEFAULT = 30;
const RAIL_W_MAX = 220;
/** 面板最小宽度：图层行（眼睛/缩略图/名字/计数/独显/锁）实测 211px，
 *  加上内边距与滚动条，低于 240 会裁掉右侧控件（180 时实测裁 22px）。 */
const PANEL_W_MIN = 240;
const PANEL_W_DEFAULT = 300;
/** 历史默认值：46（最初）/ 26（上一轮）。设置里若还存着这两个值，视同「没调过」 */
const RAIL_W_LEGACY = 46;
const RAIL_W_LEGACY2 = 26;

function clampRailW(raw: number | undefined, legacyCheck: boolean): number {
  const v = raw ?? RAIL_W_DEFAULT;
  // legacyCheck 只在「还没迁移过」时为真：否则用户手动拖到 46 会被误判成旧默认值，
  // 松手后又弹回 26（用户实测：拖到底 46，一松手闪一下变窄）
  const eff =
    legacyCheck && (v === RAIL_W_LEGACY || v === RAIL_W_LEGACY2) ? RAIL_W_DEFAULT : v;
  return Math.min(RAIL_W_MAX, Math.max(RAIL_W_DEFAULT, eff));
}

export type ToolDockSlot = {
  tools: string[];
  open?: boolean;
  active?: string;
  /** 槽位脱离图标栏自由浮动（fx/fy = 浮动图标位置，浮窗永远贴其左缘） */
  floating?: boolean;
  fx?: number;
  fy?: number;
  /** 浮窗宽度（左缘拖把手调）；缺省 264 */
  flyW?: number;
  /** 浮窗内容高度（下缘拖把手调）；缺省自适应 */
  flyH?: number;
};

/* ---------------------------------------------------------------------------
 * 图面入口合并的槽位迁移（[[16-工具坞与演出台整合]] 批 1，2026-10-28）
 *
 * 旧版五个图面入口（底图 / 详细度 / 经纬网 / 省名 / 聚焦）各占一个一级槽，
 * 现在合成一个「图面」。三条规矩：
 *  ① 合并成**单槽**，不是五个同名槽；
 *  ② 位置取被合并槽中**最靠上的那个**，否则用户排过的顺序会被冲掉；
 *  ③ 五个旧 id 从 TOOLS 表**真删**——留着不渲染会被规范化当缺失工具补回栏里。
 * 必须在通用规范化**之前**跑：否则 canvas 会被当缺失工具补到栏尾。
 * ------------------------------------------------------------------------- */
const CANVAS_MERGE = ["basemap", "levels", "grid", "labels", "focus"];
/** 直接丢掉的入口：能力都另有出口，槽位不留空壳（否则栏里竖着一块没内容的面板）
 *  - view：缩放=滚轮、全部地点=fit-all 命令、镜头跟随=toggle-camera-follow 命令、
 *          导出截图=export-screenshot 命令
 *  - icons：换图标与自定义图标的增/删都进属性页的「选图标…」弹窗
 *  - preview：笔记正文并进属性页
 */
const DROP_TOOLS = ["view", "icons", "preview"];

function migrateCanvasSlots(slots: ToolDockSlot[] | undefined): ToolDockSlot[] {
  if (!Array.isArray(slots)) return [];
  const out: ToolDockSlot[] = slots
    .filter((sl) => sl && Array.isArray(sl.tools))
    .map((sl) => ({ ...sl, tools: sl.tools.filter((t) => !DROP_TOOLS.includes(t)) }))
    .filter((sl) => sl.tools.length > 0);
  const hits: number[] = [];
  out.forEach((sl, i) => {
    if (sl.tools.some((t) => CANVAS_MERGE.includes(t))) hits.push(i);
  });
  if (!hits.length) return out;
  const first = hits[0];
  // 组内用户自己粘进来的其它工具保留，跟在 canvas 后面——迁移不该顺手吞掉它们
  const extra: string[] = [];
  for (const i of hits) {
    for (const t of out[i].tools) {
      if (!CANVAS_MERGE.includes(t) && !extra.includes(t)) extra.push(t);
    }
  }
  // 继承最靠上那个槽的状态（浮动/钉住/开合），active 作废后自然落到 canvas
  const merged: ToolDockSlot = { ...out[first], tools: ["canvas", ...extra] };
  delete merged.active;
  const res: ToolDockSlot[] = [];
  for (let i = 0; i < out.length; i++) {
    if (i === first) res.push(merged);
    else if (hits.includes(i)) continue;
    else res.push(out[i]);
  }
  return res;
}

/** 工具坞只通过这个 host 反查视图；这里显式列出它真正用到的成员，
 *  避免 `any` 把字段改名/方法签名变更悄悄放过去。 */
export interface DockHost {
  plugin: FangyuPlugin;
  contentEl: HTMLElement;
  mapWrap: HTMLElement;
  w: number;
  h: number;
  year: number | null;
  cameraFollow: boolean;
  basemap: "outline" | "online";
  currentWorld: string;
  gridFade: number;
  labelMix: number;
  outline: Outline | null;
  world: WorldOutline | null;
  worldAdmin1: WorldAdmin1 | null;
  selected: Place | null;
  layersEl?: HTMLElement;
  layersTopEl?: HTMLElement;
  layersBarEl?: HTMLElement;
  previewEl?: HTMLElement;
  historyEl?: HTMLElement;
  invalidate(): void;
  updateStatus(force?: boolean): void;
  /** 边界档位循环（关 → 洲 → 国 → 省 → 市 → 县 → 关），顶栏那个按钮也走它 */
  cycleOutlineDepth(): void;
  ensureGrid(): void;
  ensureWorld(): Promise<void>;
  ensureWorldAdmin1(): Promise<void>;
  exportSnapshot(): Promise<string>;
  fitAll(animate?: boolean): void;
  fitToFocus(): void;
  refreshTracks(): void;
  renderLayers(): void;
  renderPreview(p: Place): Promise<void>;
  renderPreviewEmpty(): void;
  renderPropsBody(container: HTMLElement): void;
  renderRouteStudio(container: HTMLElement): void;
  renderHistory(): void;
  setBasemap(mode: "outline" | "online"): void;
  setWorld(id: string): void;
  syncBaseBtn(): void;
  syncGridBtn(): void;
  syncLabelBtn(): void;
  syncLevelBtns(): void;
  applyCamera(y: number): void;
  zoomBy(d: number): void;
}

export class ToolDock {
  private static readonly TOOLS: Record<string, { icon: string; name: string; defH: number; defFold?: boolean; minH?: number }> = {
    // minH：内容的最小高度。图层板有三条固定结构（顶部条/列表/图标条），
    // 空着也要留出两条标点的位置（PS 同）；其余面板用统一下限
    layers: { icon: "layers", name: "图层", defH: 420, minH: 150 },
    props: { icon: "sliders-horizontal", name: "属性", defH: 300, minH: 140 },
    routes: { icon: "route", name: "路线", defH: 430, minH: 220 },
    history: { icon: "history", name: "历史", defH: 300 },
    /** 图面 = 旧版「底图 + 详细度 + 经纬网 + 省名 + 聚焦」五个入口合并（[[16-工具坞与演出台整合]] 批 1）。
     *  被合并的五个 id 已从表里**真删**——留着不渲染会被规范化当缺失工具补回栏里。 */
    // 460 = 四组（底图 / 边界 / 注记 / 聚焦）全部展开实测所需；380 时聚焦组落在视野外
    canvas: { icon: "image", name: "图面", defH: 460, minH: 220 },
  };
  /** 浮动图标/浮窗的宿主层：覆盖整个右侧区域（含图标栏），**不受 mapWrap 的 overflow 裁切**，
   *  这样浮动单元才能被拖到工具栏上方自由移动（2026-10-24 用户要求） */
  dockOverlayEl!: HTMLElement;
  /** 右侧工具坞：图标仓库（收起）/ 文字面板堆叠（展开）/ 分隔条 + 内容浮窗 */
  private railEl?: HTMLElement;
  private dockPanelEl?: HTMLElement;
  private dockHeadEl?: HTMLElement;
  private panelBodyEl?: HTMLElement;
  private dividerEl?: HTMLElement;
  /** 工具坞拖拽状态机：slot=收起模式槽图标；exhead=展开模式面板标题条；flywin=拖动浮窗 */
  toolDrag: {
    kind: "rail" | "float" | "exhead";
    el: HTMLElement;
    idx?: number;
    /** rail：拖的具体工具（一个图标 = 一个工具，组是图标紧挨的那一段） */
    tool?: string;
    /** 按下那一瞬间，被按的槽是不是开着——按下会先全关，单击时靠它还原「开/关」语义 */
    wasOpen?: boolean;
    slot?: ToolDockSlot;
    sx: number;
    sy: number;
    moved: boolean;
    /** flywin：抓取点在浮窗内的偏移 */
    gx?: number;
    gy?: number;
    /** 拖动中记录的粘合目标槽位索引（up 时先读它再清高亮，顺序不能反） */
    mergeIdx?: number;
    /** rail：拖动中算出的落位计划（并入哪个组第几位 / 组内排序 / 独立成组），up 时执行 */
    dropPlan?: { kind: "merge" | "reorder" | "new" | "none"; slotIdx?: number; index?: number; boundary?: number; flat?: number };
    /** Esc 取消时的还原闭包——只有动过 settings 结构的来源才挂
     *  （脱离/剥离改了 slots，位置拖动只改 fx/fy；没挂 = 纯视觉拖动，清样式即可） */
    undo?: () => void;
  } | null = null;
  private slotCaret: HTMLElement | null = null;
  /** 拖影：跟手的图标副本，纯视觉（不动 slots、不参与落点判定）。见模式 A 拍板 2026-10-26 */
  private dragGhost: HTMLElement | null = null;
  /** 并入预告的「光环」：罩住目标整组的一圈描边+辉光（对标 PS，2026-10-24 用户要求） */
  private mergeHaloEl: HTMLElement | null = null;
  private exCaret: HTMLElement | null = null;
  private mergeSlotEl: HTMLElement | null = null;
  /** 栏内图标连点两次的记录（双击 = 进展开模式定位该工具的面板，见 onToolDragUp） */
  private lastRailClick: { idx: number; tool?: string; t: number } | null = null;
  /** 本次 renderCollapsedDock 要给哪个槽的浮窗放淡入动画（只有开合 transition 才放，
   *  切标签/排序等全量重渲染不放——否则每次交互所有浮窗都闪一遍）。渲染后即清。 */
  private flywinAnimSlot: number | null = null;
  /** 当前显示浮窗的激活工具 id（吸附浮窗同屏一个；脱离浮窗各自持久） */
  private lastFlyId: string | null = null;

  constructor(private host: DockHost, body: HTMLElement) {
    this.dividerEl = body.createDiv({ cls: "fy-dock-divider" });
    this.dividerEl.style.display = "none";
    this.dockPanelEl = body.createDiv({ cls: "fy-dockpanel" });
    this.dockPanelEl.style.display = "none";
    this.dockHeadEl = this.dockPanelEl.createDiv({ cls: "fy-dockhead" });
    this.panelBodyEl = this.dockPanelEl.createDiv({ cls: "fy-dockbody" });
    this.railEl = body.createDiv({ cls: "fy-toolrail" });
    this.dockOverlayEl = body.createDiv({ cls: "fy-dock-overlay" });
    this.buildToolDock();
    this.wireDivider();
    this.wireToolDrag();
  }

  /** Esc 关浮窗：先关栏内当前显示的吸附浮窗（lastFlyId），再关最后面的浮动单元 */
  closeTopmostFlywin() {
    const s = this.host.plugin.settings.toolDock;
    let target: ToolDockSlot | null = null;
    if (this.lastFlyId != null) {
      target = s.slots.find((sl) => !sl.floating && sl.open && sl.tools.includes(this.lastFlyId!)) ?? null;
    }
    if (!target) {
      for (let i = s.slots.length - 1; i >= 0; i--) {
        if (s.slots[i].open) {
          target = s.slots[i];
          break;
        }
      }
    }
    if (!target) return;
    target.open = false;
    if (this.lastFlyId != null && target.tools.includes(this.lastFlyId)) this.lastFlyId = null;
    this.saveToolDock();
    this.renderDock();
  }

  /** 点画布空白处（设置开启时）：所有浮窗让位——钉住的除外 */
  closeAllFlywins() {
    const s = this.host.plugin.settings.toolDock;
    let changed = false;
    for (const sl of s.slots) {
      if (sl.open && !sl.pinned) {
        sl.open = false;
        changed = true;
      }
    }
    if (!changed) return;
    this.lastFlyId = null;
    this.saveToolDock();
    this.renderDock();
  }

  /** 记下「本次渲染给哪个槽的浮窗放淡入」——在 open 由 false 转 true 的处置位，
   *  紧邻 renderDock 之前调用；renderCollapsedDock 消费后即清 */
  markFlywinAnim(slot: ToolDockSlot) {
    this.flywinAnimSlot = this.host.plugin.settings.toolDock.slots.indexOf(slot);
  }

  /** 展开模式里把某个槽的面板滚到可见（双击栏内图标进展开态后定位用） */
  scrollPanelIntoView(idx: number) {
    const panel = this.panelBodyEl?.querySelector(`.fy-expanel[data-slot="${idx}"]`) as HTMLElement | null;
    panel?.scrollIntoView({ block: "nearest" });
  }

  buildToolDock() {
    try {
      this.buildToolDockInner();
    } catch (e) {
      // 诊断期：坞构建失败不能把整个视图拖死（onOpen 后续的 bindEvents/resize 都要活）。
      // 错误弹 Notice——窗口右上角能截到。定位到根因后这段保留为兜底。
      new Notice("方舆：坞构建失败 " + (e instanceof Error ? e.message : String(e)));
      console.error("[fangyu] buildToolDock failed", e);
    }
  }

  buildToolDockInner() {
    const s = this.host.plugin.settings.toolDock;
    const known = Object.keys(ToolDock.TOOLS);
    // 图面入口合并的槽位迁移（16 号批 1）：必须在通用规范化**之前**跑，
    // 否则 canvas 会被当缺失工具补到栏尾，用户排过的顺序全部作废
    s.slots = migrateCanvasSlots(s.slots);
    // 规范化槽位：过滤未知工具、去重（同一工具只归一个槽）、补齐缺失
    s.slots = (s.slots || []).filter(
      (sl) => sl && Array.isArray(sl.tools) && sl.tools.length && sl.tools.every((t) => known.includes(t))
    );
    const seen = new Set<string>();
    for (const sl of s.slots) sl.tools = sl.tools.filter((t) => (seen.has(t) ? false : (seen.add(t), true)));
    for (const id of known) {
      if (seen.has(id)) continue;
      // 「属性」面板是图层的工作台（PS 的 Layers + Properties），补位时贴着图层槽，
      // 别甩到面板列末尾——老档升级后才找得到
      if (id === "props") {
        // 默认收起：老档升级后不该凭空多出一块浮窗。点底部 fx 或双击图层行才开
        const i = s.slots.findIndex((sl) => sl.tools.includes("layers"));
        const slot = { tools: [id], open: false };
        if (i >= 0) s.slots.splice(i + 1, 0, slot);
        else s.slots.push(slot);
      } else s.slots.push({ tools: [id] });
    }
    // 稳定分区：停靠槽在前（栏内/面板列的顺序），浮动槽一律挪到尾部。
    // 不变式：面板列/图标栏只渲染停靠槽 → 「列里的插位下标」=「slots 下标」，
    // 浮动单元在展开态也能直接拖回列里停靠（2026-10-23 用户实拍反馈：展开态不该把
    // 散出去的浮动单元一网打尽收回，见 09-PS对标清单 / 08 P1d）
    const docked = s.slots.filter((sl) => !sl.floating);
    const floats = s.slots.filter((sl) => sl.floating);
    s.slots = [...docked, ...floats];
    if (s.mode !== "expanded") s.mode = "collapsed";
    // 不变式：收起态同屏只允许一个**栏内**浮窗（浮动的各管各的）。
    // 早先拖动并入会把目标组也打开，和原已开的拼成两个面板（2026-10-24 用户反馈）
    if (s.mode === "collapsed") {
      let opened = false;
      for (const sl of s.slots) {
        if (sl.floating || !sl.open) continue;
        // 钉住的浮窗不占「同屏一个」的名额：允许钉住的面板与另一个并排
        // （否则点新图标时新面板会被这条不变式立刻关掉，看起来像点了没反应）
        if (sl.pinned) continue;
        if (opened) sl.open = false;
        else opened = true;
      }
    }
    // 钳制与 divider/CSS 对齐；展开态上限跟随窗口（拖动时再按实时宽度收），
    // 收起态上限 220（够显出工具名）
    s.panelW = Math.min(2000, Math.max(PANEL_W_MIN, s.panelW || PANEL_W_DEFAULT));
    s.railW = this.ensureRailW(s);
    if (!s.heights) s.heights = {};
    // 旧图面入口的面板高度**不继承**给 canvas：那 96px 是「只有一排层级按钮」的小面板
    // 调出来的，套到合并后的图面上会矮到没法用。一律删掉，让 canvas 从 defH 重新起算。
    for (const t of [...CANVAS_MERGE, ...DROP_TOOLS]) delete s.heights[t];
    // 同理清掉「继承来就太小」的 canvas 高度（含本函数早期版本错误写入的那些）。
    // 用 minH 卡下限，用户后来自己拖大的高度不受影响。
    const canvasMinH = ToolDock.TOOLS.canvas.minH ?? 0;
    if (typeof s.heights.canvas === "number" && s.heights.canvas < canvasMinH) delete s.heights.canvas;
    this.lastFlyId = null;
    // 两态共享的 open：从未动过的槽按 defFold 给默认（defFold 工具默认收起），用户动过的不碰
    for (const sl of s.slots) {
      if (sl.open === undefined) sl.open = !ToolDock.TOOLS[this.slotActive(sl)].defFold;
    }
    this.renderDock();
    void this.host.ensureWorld().then(() => {
      this.refreshToolBody("canvas");
      const fc0 = this.host.plugin.settings.focus.country;
      if (fc0 && fc0 !== "中国") void this.host.ensureWorldAdmin1();
    });
  }

  slotActive(slot: ToolDockSlot): string {
    return slot.active && slot.tools.includes(slot.active) ? slot.active : slot.tools[0];
  }

  /** 按模式渲染整个工具坞：收起 = 图标栏 + 浮窗；展开 = 停靠槽的面板列。
   *  **浮动单元跨形态保留**：进展开态只收走停靠槽的浮窗（它们变成面板），
   *  浮动单元（图标+浮窗）原样留在画布上——PS 的浮动面板也是拖出去就自己浮着，
   *  不因为坞展开而被收回（2026-10-23 用户实拍反馈） */
  renderDock() {
    // 全量重建 = 被拖的原节点要被换掉，此时拖影失去意义（兜底，正常路径 pointerup 已清）
    this.hideDragGhost();
    const s = this.host.plugin.settings.toolDock;
    const expanded = s.mode === "expanded";
    // 两种形态都能拖宽：展开态 = 面板区宽度（最大铺满视图），收起态 = 图标栏宽度
    // （≥92px 显示工具名，对标 PS 的可调宽面板栏）
    const bodyW = this.host.mapWrap.parentElement?.clientWidth ?? this.host.w;
    // 留 6px 让分隔条还能抓到（零宽分隔条的命中区向地图侧扩 6px）
    const panelMax = Math.max(PANEL_W_MIN, bodyW - 6);
    const panelW = Math.min(panelMax, Math.max(PANEL_W_MIN, s.panelW || PANEL_W_DEFAULT));
    this.dockPanelEl!.style.flex = `0 0 ${panelW}px`;
    const railW = this.ensureRailW(s);
    this.railEl!.style.width = `${railW}px`;
    this.railEl!.style.flex = `0 0 ${railW}px`;
    this.railEl!.classList.toggle("is-wide", railW >= 92);
    // overlay 的右边界 = 当前右列（收起=图标栏 / 展开=面板列）的左缘
    this.setRightColWidth(expanded ? panelW : railW);
    this.railEl!.style.display = expanded ? "none" : "flex";
    this.dockPanelEl!.style.display = expanded ? "flex" : "none";
    // 分隔条两态都在：展开态调面板宽度，收起态调图标栏宽度
    this.dividerEl!.style.display = "";
    if (expanded) {
      // 只收走停靠槽的浮窗（.floating 是浮动单元的，留着）；收起态则由
      // renderCollapsedDock 全量重建（含浮动单元）。
      // 停靠浮窗现在挂在 slotbox 里，不在 overlay —— 只查 overlay 会留下隐藏的旧 DOM
      this.host.contentEl.querySelectorAll(".fy-flywin:not(.floating)").forEach((n) => n.remove());
      this.renderExpandedPanels();
    } else {
      this.dockOverlayEl.querySelectorAll(".fy-flywin, .fy-floaticon").forEach((n) => n.remove());
      this.renderCollapsedDock();
    }
    // 覆盖层竖轨：谁在滚就挂谁身上（幂等，已挂的只补 sync）
    ensureRailsIn(this.host.contentEl);
  }

  /** 收起模式：图标栏（栏内槽位）+ 浮动单元（拖出栏外的槽位：图标+浮窗一体）+ 浮窗。
   *  浮窗**永远紧贴它的按钮左缘**：栏内 = 贴图标栏；浮动 = 贴浮动图标。 */
  /** 组间分隔：一条向下垂的圆弧（中间实、向两端渐隐）。
   *  用 SVG 画弧 + CSS mask 做两端淡出——直线换成弧线是用户 2026-10-24 的要求 */
  makeRailSep(): SVGSVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "fy-rail-sep");
    svg.setAttribute("width", "100%");
    svg.setAttribute("height", "5");
    svg.setAttribute("viewBox", "0 0 46 5");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M 1.2 1.1 Q 23 4.4 45 1.2");
    path.setAttribute("fill", "none");
    // 比 border 重一档：用 text-muted 混透明，弧线才看得清（用户 2026-10-24「表现再重一点」）
    path.setAttribute("stroke", "color-mix(in srgb, var(--text-muted) 70%, transparent)");
    path.setAttribute("stroke-width", "1.3");
    path.setAttribute("stroke-linecap", "round");
    svg.appendChild(path);
    return svg;
  }

  renderCollapsedDock() {
    const s = this.host.plugin.settings.toolDock;
    const rail = this.railEl!;
    rail.empty();
    this.dockOverlayEl.querySelectorAll(".fy-flywin, .fy-floaticon").forEach((n) => n.remove());
    const expand = rail.createEl("button", { cls: "fy-rt fy-railmode" });
    setIcon(expand, "chevrons-left");
    expand.title = "展开为面板模式（文字按钮 + 面板堆叠）";
    expand.onclick = () => {
      s.mode = "expanded";
      this.lastFlyId = null;
      void this.host.plugin.saveSettings();
      this.renderDock();
    };
    const mwr = this.host.mapWrap.getBoundingClientRect();
    // slot.fx/fy 存的是 **mapWrap 坐标**，但图标与浮窗是挂在这层覆盖层上的 CSS 绝对定位，
    // 覆盖层的原点并不等于 mapWrap 的原点（视图标题条 + 画布内边距，实测差 42 / 16）。
    // 不补这一截，图标在屏上就永远比光标「早上偏左」一截——看起来就是拖动不跟手（2026-10-27 定位）。
    const cOff = this.canvasOffset();
    let dockedRailL = 0; // 停靠态的栏左缘（mapWrap 坐标）：宽度要按它夹取
    s.slots.forEach((slot, i) => {
      let slotBox: HTMLElement | null = null;
      const active = this.slotActive(slot);
      let ix = 0;
      let iy = 0;
      let wx = 0;
      let wy = 0;
      if (!slot.floating) {
        // 组与组之间一条割断线（PS 工具栏式）：第一个停靠组前不加线
        if (rail.querySelector(".fy-rt:not(.fy-railmode)")) rail.appendChild(this.makeRailSep());
        // 【方案 A】每组一个容器：面板与按钮在同一个盒子里（用户说的「畸形窗口」）。
        // 面板用 right:100% 定位，右边缘 = 盒子左边缘 —— 零计算、不可能错位。
        slotBox = document.createElement("div");
        slotBox.className = "fy-slotbox";
        rail.appendChild(slotBox);
        // 一个工具一个图标、全部常显；同组图标紧挨、组间有线——不用数字徽标。
        // is-cur 只给「浮窗正开着的那一组」的当前工具：否则每组都常亮，
        // 10 个图标 8 个灰底（2026-10-23 用户反馈「很多按钮常态就是灰色」）
        for (const tid of slot.tools) {
          const t = document.createElement("div");
          t.className = "fy-rt" + (slot.open && tid === active ? " is-cur" : "");
          t.dataset.slot = String(i);
          t.dataset.tool = tid;
          setIcon(t, ToolDock.TOOLS[tid].icon);
          // 宽栏（≥92px）时图标右侧显示工具名——对标 PS 的可调宽面板栏
          t.createSpan({ cls: "fy-rt-name", text: ToolDock.TOOLS[tid].name });
          t.title =
            ToolDock.TOOLS[tid].name +
            (slot.tools.length > 1
              ? `（同组：${slot.tools.map((x) => ToolDock.TOOLS[x].name).join(" / ")}）`
              : "") +
            " · 点击弹出浮窗；拖到别的图标上并入那一组，拖到空位独立成组，拖出栏 = 脱离成浮动单元";
          (slotBox ?? rail).appendChild(t);
        }
        // 浮窗锚定在「组内第一个工具」的图标上——组合面板跟整组按钮一体，
        // 切标签不挪窝（Photoshop 式：工具组的选项面板始终从组顶按钮展开）。
        // 原来锚「当前激活工具」，切一个标签面板就往下跳一格（2026-10-24 用户反馈）
        const anchor = rail.querySelector(`.fy-rt[data-slot="${i}"][data-tool="${slot.tools[0]}"]`) as HTMLElement | null;
        const ir = (anchor ?? rail.lastElementChild)!.getBoundingClientRect();
        ix = ir.left - mwr.left;
        iy = ir.top - mwr.top;
        // 吸附：浮窗右缘严格贴住图标栏左缘（无缝），纵向与图标对齐
        dockedRailL = this.railEl!.getBoundingClientRect().left - mwr.left;
        wx = dockedRailL - (slot.flyW ?? 264);
        wy = iy - 4;
      } else {
        // 浮动单元：浮窗贴浮动图标左缘。覆盖层不裁切，只保底 4px
        ix = Math.max(4, slot.fx ?? 80);
        iy = Math.max(4, slot.fy ?? 90);
        slot.fx = ix;
        slot.fy = iy;
        wx = ix - (slot.flyW ?? 264);
        // 纵向齐平：面板顶边 = 图标顶边。原来减 4 是为了避开左上那枚裁切标记，
        // 但看起来就是「图标吊在面板下面」（2026-10-27 用户要求齐平）
        wy = iy;
      }
      // 浮动图标先挂出来：浮窗关着它也必须在（点它才能再打开）。
      // 早先这块在 open 检查之后——浮动槽一关浮窗就图标带浮窗全消失，
      // 工具既不在栏内也不在画布上，直接失联（2026-10-23 修）
      if (slot.floating) {
        const fi = document.createElement("div");
        fi.className = "fy-rt fy-floaticon";
        fi.dataset.slot = String(i);
        setIcon(fi, ToolDock.TOOLS[active].icon);
        fi.title = "点它开/关浮窗；拖动移动；拖回工具栏插回";
        // 位置就是 fx/fy 本身（拖拽时也是这个值）——曾经写 +266，重渲染会让图标
        // 往右跳 266px 和浮窗脱开（浮窗在 fx-264，本应贴图标左缘）
        fi.style.left = ix + cOff.x + "px";
        fi.style.top = iy + cOff.y + "px";
        this.dockOverlayEl.appendChild(fi);
      }
      if (!slot.open) return;
      const win = document.createElement("div");
      win.className = "fy-flywin" + (slot.floating ? " floating" : "") + (slot.pinned ? " is-pinned" : "");
      // 只有本次开合 transition 涉及的槽放淡入（切标签/排序等重渲染不闪）
      if (this.flywinAnimSlot === i) win.classList.add("fy-flyin");
      win.dataset.slot = String(i);
      const wantW = slot.flyW ?? 264;
      // 停靠态：把面板压进「栏左缘以左」的空间里。栏被拖宽时面板跟着收，
      // 而不是原地不动被栏盖住（2026-10-24 用户：按钮和它的面板是一体的）。
      // ⚠ 不能用 this.host.w —— 首次渲染时视图还没 resize，它是 0，
      // 于是 Math.max(160, -34) = 160，用户存好的 1099 宽面板一重载就被压成 160（2026-10-27 定位）。
      const availW = this.host.w > 40 ? this.host.w : this.host.mapWrap.clientWidth || this.dockOverlayEl.getBoundingClientRect().width || 1200;
      const flyW = slot.floating ? wantW : Math.min(wantW, Math.max(160, availW - 34));
      /** 这块面板内容的最小高度（图层 150 / 属性 140 / 其他 96） */
      const minH = ToolDock.TOOLS[active].minH ?? 96;
      win.dataset.wantW = String(wantW);
      win.style.width = flyW + "px";
      if (slot.floating || !slotBox) {
        // 浮动单元：仍用画布坐标（它本来就不属于栏）。
        // 左缘要按**真实宽度**算——早先这里用 slot.flyW ?? 264，把面板拉宽到 700 之后
        // 图标就落在面板中间（2026-10-27 用户反馈）
        win.style.position = "absolute";
        win.style.left = Math.max(4, slot.floating ? this.floatWinLeft(ix, flyW) : wx) + cOff.x + "px";
        win.style.top = Math.max(4, Math.min(wy, Math.max(4, this.overlayH() - 200))) + cOff.y + "px";
      } else {
        // 停靠态：水平交给 CSS（right:100% 以栏为基准），纵向用按钮的 offsetTop
        win.style.left = "auto";
        win.style.right = "";
        const anchorEl = slotBox?.firstElementChild as HTMLElement | null;
        win.style.top = `${Math.max(0, (anchorEl?.offsetTop ?? 0) - 2)}px`;
      }
      this.wireFlywinResize(win, slot, i, minH);
      const tabs = win.createDiv({ cls: "fy-flytabs" + (slot.tools.length === 1 ? " is-single" : "") });
      for (const tid of slot.tools) {
        const tab = tabs.createEl("button", {
          cls: "fy-flytab" + (tid === active ? " on" : ""),
          text: ToolDock.TOOLS[tid].name,
        });
        tab.dataset.tool = tid;
        // 多工具 = 组（标签切换 + 拖标签剥离）；单工具 = 标题栏（拖它 = 拆成浮动单元）
        tab.title =
          slot.tools.length > 1
            ? "点击切换；按住拖出去 = 剥离成独立单元"
            : "按住拖出去 = 拆成浮动单元（拖回右栏归队）";
        tab.onclick = () => {
          if (!tab.isConnected) return; // 拖动剥离后原标签已离场
          slot.active = tid;
          this.lastFlyId = tid;
          this.saveToolDock();
          this.renderDock();
        };
        this.wireFlyTab(win, slot, tab, tid);
      }
      const pin = tabs.createEl("button", {
        cls: "fy-flypin" + (slot.pinned ? " is-on" : ""),
        attr: { title: slot.pinned ? "已钉住：不被互斥/点空白关闭（点击解除）" : "钉住此浮窗：点别的图标、点画布空白都不收它" },
      });
      setIcon(pin, "pin");
      pin.onclick = (ev) => {
        ev.stopPropagation();
        slot.pinned = !slot.pinned;
        this.saveToolDock();
        this.renderDock();
      };
      const bodyEl = win.createDiv({ cls: "fy-flybody" });
      bodyEl.dataset.tool = active;
      if (slot.flyH) bodyEl.style.maxHeight = "none";
      if (slot.flyH) bodyEl.style.height = slot.flyH + "px";
      this.renderToolBody(active, bodyEl);
      // 底边拉伸条：无缝的 6px 命中区（没有可见的条/抓手，只有光标变化）。
      // 之前拖不动不是它的问题，是 .fy-flybody 的 flex-basis 盖掉了 height
      const edge = win.createDiv({ cls: "fy-rsz fy-rsz-s", attr: { title: "拖动下缘调整高度；双击回到适应内容" } });
      this.wireFlywinHeight(edge, win, slot, minH);
      // 【方案 A 关键】停靠态挂进同组的 slotbox —— 与按钮成为兄弟，
      // CSS 的 right:100% 才有意义。浮动单元仍挂 overlay（它不属于栏）。
      const winParent: HTMLElement = slot.floating || !slotBox ? this.dockOverlayEl : slotBox;
      winParent.appendChild(win);
    });
    this.flywinAnimSlot = null;
    this.layoutDockedFlywins();
  }

  /** 多个停靠浮窗同时打开（钉住 + 另一个）时，后开的向左让位，避免互相盖住。
   *  只在纵向确实重叠时才错开；错开后仍保证不越过视图左缘。 */
  private layoutDockedFlywins(): void {
    const wins = Array.from(
      this.railEl!.querySelectorAll<HTMLElement>(".fy-slotbox > .fy-flywin")
    );
    const placed: Array<{ l: number; r: number; t: number; b: number }> = [];
    for (const win of wins) {
      win.style.transform = "";
      const r = win.getBoundingClientRect();
      let shift = 0;
      for (let guard = 0; guard < 8; guard++) {
        const l = r.left - shift;
        const rr = r.right - shift;
        const hit = placed.some((p) => rr > p.l && l < p.r && r.bottom > p.t && r.top < p.b);
        if (!hit) break;
        shift += r.width + 8;
        const maxShift = Math.max(0, r.left - 4);
        if (shift >= maxShift) {
          shift = maxShift;
          break;
        }
      }
      if (shift) win.style.transform = `translateX(-${shift}px)`;
      placed.push({ l: r.left - shift, r: r.right - shift, t: r.top, b: r.bottom });
    }
  }

  /** 画布坐标系（mapWrap）→ 覆盖层坐标系（dockOverlay）的位移。
   *  两者原点不重合（视图标题条 + 画布内边距），浮动单元的 fx/fy 是画布坐标，
   *  而图标/浮窗是覆盖层里的绝对定位，必须补这一截，否则永远「偏左上」= 不跟手。 */
  private canvasOffset(): { x: number; y: number } {
    const o = this.dockOverlayEl.getBoundingClientRect();
    const m = this.host.mapWrap.getBoundingClientRect();
    return { x: Math.round(m.left - o.left), y: Math.round(m.top - o.top) };
  }

  /** 纵向可用高度：**不要用 this.host.h** —— 首次渲染时视图还没 resize，它是 0，
   *  于是 `Math.max(4, h - 200)` 变成 4，所有浮窗一律被夹到画布顶部（2026-10-27 定位到）。
   *  覆盖层的实测高度才是可信的；两者都没量出来时按 800 兜底。 */
  private overlayH(): number {
    const h = this.dockOverlayEl.getBoundingClientRect().height;
    if (h > 40) return h;
    return this.host.h > 40 ? this.host.h : 800;
  }

  /** 浮动单元窗口的左缘：**窗口右缘 = 图标左缘**（面板贴在图标左边）。
   *  ⚠ 宽度必须传真实宽度：早先渲染与拖拽都写死 264，把面板拉宽到 700+ 之后
   *  图标就落进面板中间，而且拖完不重渲染会一直错着（2026-10-27 用户反馈）。
   *  左边实在放不下（图标贴画布左缘）就翻到图标右侧，宁可换边也不让面板盖住图标。 */
  private floatWinLeft(fx: number, w: number): number {
    const left = fx - w;
    if (left >= 4) return left;
    const ovw = this.dockOverlayEl.getBoundingClientRect().width || 1200;
    // 翻到右侧时同样「贴着」：窗口左缘 = 图标右缘（图标宽 34），不留缝。
    // 留 6px 缝看着像两个不相干的控件，和正常态的「严丝合缝」不一致（2026-10-27 反馈）。
    const right = fx + 34;
    return right + w <= ovw - 2 ? right : 4;
  }

  /** 落到画布时浮动图标的位置：把「在源图标上的抓取点」**按比例**映射到 34px 图标上。
   *  固定 17（=34/2）在窄栏（24px）只差几个像素，宽栏（图标+文字）松手会横跳几十像素，
   *  看着就是「拖的时候是一个位置，松手蹦到另一个位置」（2026-10-27 反馈「不跟手」）。 */
  private floatDropAt(
    d: { el: HTMLElement; gx?: number; gy?: number },
    ev: PointerEvent,
    mwr: { left: number; top: number }
  ): { fx: number; fy: number } {
    const r = d.el?.getBoundingClientRect?.();
    const relX = r && d.gx != null ? d.gx / Math.max(1, r.width) : 0.5;
    const relY = r && d.gy != null ? d.gy / Math.max(1, r.height) : 0.5;
    return {
      fx: Math.max(4, ev.clientX - mwr.left - Math.round(relX * 34)),
      fy: Math.max(4, ev.clientY - mwr.top - Math.round(relY * 34)),
    };
  }

  /** 浮窗拉伸把手（PS 式）：右缘贴栏、上缘贴按钮——只能往左拖宽、往下拖高。
   *  拖动中直接改 style（左缘随宽联动，右缘恒贴栏），松手存 slot 再重渲染对齐。 */
  wireFlywinResize(win: HTMLElement, slot: ToolDockSlot, idx: number, minH: number) {
    const mk = (cls: string, dir: "w" | "s" | "sw") => {
      const h = win.createDiv({ cls: `fy-rsz fy-rsz-${cls}` });
      if (dir === "w" || dir === "sw") h.title = "往左拖加宽";
      if (dir === "s" || dir === "sw") h.title = "往下拖加高";
      h.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        h.addClass("on");
        const mwr = this.host.mapWrap.getBoundingClientRect();
        const railL = this.railEl ? this.railEl.getBoundingClientRect().left - mwr.left : mwr.width;
        const rightEdge = slot.floating
          ? (slot.fx ?? 80)
          : railL; // 浮窗右缘的世界坐标（docked = 栏左缘；floating = 图标 x）
        const w0 = slot.flyW ?? 264;
        const h0 = win.getBoundingClientRect().height;
        const x0 = ev.clientX;
        const y0 = ev.clientY;
        const move = (e: PointerEvent) => {
          if (dir === "w" || dir === "sw") {
            const w = Math.max(
              PANEL_W_MIN,
              Math.min(w0 + (x0 - e.clientX), Math.max(PANEL_W_MIN, rightEdge - 8))
            );
            slot.flyW = Math.round(w);
            win.dataset.wantW = String(slot.flyW); // 同步给「贴栏」逻辑，别用旧的期望宽
            win.style.width = w + "px";
            win.style.left = Math.max(4, rightEdge - w) + "px";
          }
          if (dir === "s" || dir === "sw") {
            // 上限用 overlay 的视口矩形算（原来把 mapWrap.height 和视口 top 混在一起，
            // 某些窗口尺寸下算出的上限比当前高度还小 → 看起来「拉不动」）
            const ovr = this.dockOverlayEl.getBoundingClientRect();
            const top0 = win.getBoundingClientRect().top;
            const tabsH = (win.querySelector(".fy-flytabs") as HTMLElement | null)?.getBoundingClientRect().height ?? 26;
            const maxBody = Math.max(minH, ovr.bottom - top0 - tabsH - 8);
            const hh = Math.max(minH, Math.min(h0 + (e.clientY - y0), maxBody));
            slot.flyH = Math.round(hh);
            const body = win.querySelector(".fy-flybody") as HTMLElement | null;
            if (body) {
              body.style.maxHeight = "none";
              body.style.height = hh + "px";
            }
          }
        };
        const up = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
          h.removeClass("on");
          this.saveToolDock();
          this.renderDock();
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      });
      // 双击底边 = 回到内容高度（auto）
      if (dir === "s" || dir === "sw") {
        h.addEventListener("dblclick", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          delete slot.flyH;
          this.saveToolDock();
          this.renderDock();
        });
        h.title = "往下拖加高；双击回到适应内容";
      }
      return h;
    };
    mk("w", "w");
    void idx;
  }

  /** 浮窗底边拉伸条（在流里的一行）：上下拖动改内容高度，双击回到适应内容。
   *  这条能长多高：到 overlay 底边为止——也就是铺满整个视图。 */
  wireFlywinHeight(foot: HTMLElement, win: HTMLElement, slot: ToolDockSlot, minH: number) {
    foot.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      foot.addClass("on");
      const body = win.querySelector(".fy-flybody") as HTMLElement | null;
      const h0 = body?.getBoundingClientRect().height ?? win.getBoundingClientRect().height;
      const y0 = ev.clientY;
      const move = (e: PointerEvent) => {
        const ovr = this.dockOverlayEl.getBoundingClientRect();
        const top0 = win.getBoundingClientRect().top;
        const tabsH = (win.querySelector(".fy-flytabs") as HTMLElement | null)?.getBoundingClientRect().height ?? 26;
        const footH = foot.getBoundingClientRect().height || 13;
        const maxBody = Math.max(minH, ovr.bottom - top0 - tabsH - footH - 8);
        const hh = Math.max(minH, Math.min(h0 + (e.clientY - y0), maxBody));
        slot.flyH = Math.round(hh);
        if (body) {
          body.style.maxHeight = "none";
          body.style.height = hh + "px";
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        foot.removeClass("on");
        this.saveToolDock();
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    foot.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      delete slot.flyH;
      this.saveToolDock();
      this.renderDock();
    });
  }

  /** 展开模式：**只渲染停靠槽**的面板堆叠。贪心分配高度——顶部优先完整展示，放不下的保底成标题条。
   *  浮动单元不进列（它们以图标+浮窗形态留在画布上，可随时拖回列里停靠） */
  renderExpandedPanels() {
    const s = this.host.plugin.settings.toolDock;
    this.dockHeadEl!.empty();
    this.dockHeadEl!.createSpan({ cls: "fy-docktitle", text: "面板" });
    const collapseBtn = this.dockHeadEl!.createSpan({ cls: "fy-dockclose", text: "»" });
    collapseBtn.title = "收起为图标模式";
    collapseBtn.onclick = () => {
      s.mode = "collapsed";
      this.lastFlyId = null;
      void this.host.plugin.saveSettings();
      this.renderDock();
    };
    const body = this.panelBodyEl!;
    body.empty();
    const HEAD = 30;
    /** 每块面板除内容外的固定开销：resize 条 5 + 边框 2 + 外距 6 */
    const CHROME = 13;
    /** 面板内容的最小高度。PS 里图层板空着也留几条空行的位置，
     *  不会因为没内容（或窗口矮）就缩成一条标题。 */
    const MIN_H = 96;
    // 上下各 6px 内边距不算可用高度
    const avail = Math.max(160, (body.clientHeight || 560) - 12);
    let remaining = avail;
    s.slots.forEach((slot, i) => {
      if (slot.floating) return; // 浮动单元在画布上，不进面板列
      const active = this.slotActive(slot);
      // 下面还有几块面板要各占一条标题：把它们预留出来，最后一块才能吃满整个高度
      const below = s.slots.slice(i + 1).filter((x) => !x.floating).length * (HEAD + CHROME);
      const manual = s.heights[active] != null;
      const want = s.heights[active] ?? ToolDock.TOOLS[active].defH;
      // 默认尺寸：给下面几块的标题留位（版面紧凑、不出滚动条）；
      // 用户手动拖过的高度：允许吃满整个剩余空间，代价是下面几块挤到标题/滚动区外
      const roomTight = Math.max(0, remaining - HEAD - CHROME - below);
      const roomFull = Math.max(0, remaining - HEAD - CHROME);
      const room = manual ? roomFull : roomTight;
      const minH = ToolDock.TOOLS[active].minH ?? MIN_H;
      // 连最小高度都放不下才收成一条标题；否则至少 minH，最多把剩余空间吃满
      const folded = !slot.open || room < minH;
      const h = folded ? 0 : Math.max(minH, Math.min(want, room));
      const panel = body.createDiv({ cls: "fy-expanel" + (folded ? " is-fold" : "") });
      panel.dataset.slot = String(i);
      const head = panel.createDiv({ cls: "fy-exhead" });
      if (slot.tools.length > 1) {
        // 组：标题条就是切换标签
        for (const tid of slot.tools) {
          const tab = head.createEl("button", {
            cls: "fy-extab" + (tid === active ? " on" : ""),
            text: ToolDock.TOOLS[tid].name,
          });
          tab.onclick = () => {
            slot.active = tid;
            this.saveToolDock();
            this.renderDock();
          };
        }
      } else {
        head.createSpan({ cls: "fy-exhead-title", text: ToolDock.TOOLS[active].name });
      }
      if (!folded) {
        const bodyEl = panel.createDiv({ cls: "fy-toolbody" });
        bodyEl.dataset.tool = active;
        bodyEl.style.height = h + "px";
        this.renderToolBody(active, bodyEl);
        // 拖拽上限给 roomFull：拖到底就是铺满整个面板列（下面几块被挤到标题/滚动区外）
        this.wirePanelResize(panel.createDiv({ cls: "fy-exresize" }), bodyEl, active, h, roomFull, minH);
        remaining -= HEAD + CHROME + h;
      } else {
        // 收起的面板没有 resize 条，只占标题 + 边框 + 外距
        remaining -= HEAD + 8;
      }
    });
  }

  /** 面板底边拖拽调高（记忆到 heights，松手重渲染 → 空间按优先级重新分配）。
   *  minH = 最小内容高度（PS：图层板空着也不缩成一条标题）；
   *  maxH = 这块面板能长的上限（已经扣掉下面几块的标题位）——拖到底就是铺满窗口。 */
  wirePanelResize(handle: HTMLElement, bodyEl: HTMLElement, toolId: string, baseH: number, maxH: number, minH: number) {
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const startY = ev.clientY;
      const move = (e: PointerEvent) => {
        const h = Math.max(minH, Math.min(Math.max(minH, maxH), baseH + (e.clientY - startY)));
        this.host.plugin.settings.toolDock.heights[toolId] = h;
        bodyEl.style.height = h + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.saveToolDock();
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 浮窗顶部标签：点击切换；按住拖出 = 剥离成独立浮动单元（图标+浮窗一体，跟手），
   *  拖回栏内插回，落到别的浮动单元上 = 组合并（由 float 拖拽分支处理） */
  wireFlyTab(win: HTMLElement, slot: ToolDockSlot, tab: HTMLElement, tid: string) {
    tab.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      const sx = ev.clientX;
      const sy = ev.clientY;
      let detached = false;
      const move = (e: PointerEvent) => {
        if (detached) return;
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 8) return;
        detached = true;
        const st = this.host.plugin.settings.toolDock;
        const idx = st.slots.indexOf(slot);
        if (idx < 0) return;
        // 留底：Esc 取消剥离时把工具还回原来的组（连同 active 与槽位序）
        const fromTools = slot.tools.slice();
        const fromActive = slot.active;
        slot.tools = slot.tools.filter((x) => x !== tid);
        if (slot.active === tid) slot.active = slot.tools[0];
        const mwr = this.host.mapWrap.getBoundingClientRect();
        // 标签比浮动图标宽得多：按「抓取点在标签上的相对位置」映射到 34px 图标，
        // 否则松手瞬间图标会横跳一截（同栏内拖出那条路径的处理）
        const tr = tab.getBoundingClientRect();
        const relX = Math.min(1, Math.max(0, (e.clientX - tr.left) / Math.max(1, tr.width)));
        const relY = Math.min(1, Math.max(0, (e.clientY - tr.top) / Math.max(1, tr.height)));
        const ns: ToolDockSlot = {
          tools: [tid],
          open: true,
          active: tid,
          floating: true,
          fx: e.clientX - mwr.left - Math.round(relX * 34),
          fy: e.clientY - mwr.top - Math.round(relY * 34),
          flyW: slot.flyW, // 宽度跟原组走
        };
        st.slots.push(ns); // 浮动槽一律在尾部（不变式）
        if (slot.tools.length === 0) st.slots.splice(idx, 1);
        this.saveToolDock();
        this.markFlywinAnim(ns);
        this.renderDock();
        const fi = this.dockOverlayEl.querySelector(`.fy-floaticon[data-slot="${st.slots.indexOf(ns)}"]`) as HTMLElement | null;
        if (fi) {
          this.toolDrag = {
            kind: "float",
            el: fi,
            idx: st.slots.indexOf(ns),
            slot: ns,
            sx: e.clientX,
            sy: e.clientY,
            moved: true,
            gx: 17,
            gy: 17,
            undo: () => {
              const i = st.slots.indexOf(ns);
              if (i >= 0) st.slots.splice(i, 1);
              slot.tools = fromTools;
              slot.active = fromActive;
              if (!st.slots.includes(slot)) st.slots.splice(Math.min(idx, st.slots.length), 0, slot);
            },
          };
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** overlay 的右边界靠这个变量贴住右列左缘：
   *  收起 = 图标栏宽，展开 = 面板列宽。栏/面板变宽时同步，浮动单元才不会钻进栏底。 */
  private setRightColWidth(w: number): void {
    this.host.mapWrap.parentElement?.style.setProperty("--fy-rail-w", `${w}px`);
  }

  /** 栏宽迁移（只跑一次）：老设置里的 46 视同「没调过」，跟到新默认 30。
   *  迁移后打标记，之后用户手动拖到 46 就保留 46 —— 否则松手会弹回 30。 */
  private ensureRailW(s: { railW?: number; railWv3?: boolean }): number {
    if (!s.railWv3) {
      s.railW = clampRailW(s.railW, true);
      s.railWv3 = true;
      void this.host.plugin.saveSettings();
      return s.railW;
    }
    return clampRailW(s.railW, false);
  }

  /** 分隔条拖动 = 分屏式拉开/收窄面板 */
  wireDivider() {
    const s = this.host.plugin.settings.toolDock;
    this.dividerEl!.title = "拖动调整宽度（展开=面板宽度，收起=图标栏宽度）；双击恢复默认";
    this.dividerEl!.addEventListener("dblclick", () => {
      if (s.mode === "expanded") s.panelW = PANEL_W_DEFAULT;
      else s.railW = RAIL_W_DEFAULT;
      void this.host.plugin.saveSettings();
      this.renderDock();
    });
    this.dividerEl!.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      this.dividerEl!.classList.add("on");
      const expanded = s.mode === "expanded";
      const move = (e: PointerEvent) => {
        const bodyR = this.host.mapWrap.parentElement!.getBoundingClientRect();
        if (expanded) {
          // 展开态：想拉多宽拉多宽，最大铺满整个视图（只留 6px 让分隔条可抓）
          const max = Math.max(PANEL_W_MIN, bodyR.width - 6);
          const w = Math.min(max, Math.max(PANEL_W_MIN, bodyR.right - e.clientX));
          s.panelW = w;
          this.dockPanelEl!.style.flex = `0 0 ${w}px`;
          this.setRightColWidth(w);
        } else {
          // 收起态：30（图标一点点余量）~ 220（够显工具名）
          const w = Math.min(RAIL_W_MAX, Math.max(RAIL_W_DEFAULT, bodyR.right - e.clientX));
          s.railW = w;
          this.railEl!.style.width = `${w}px`;
          this.railEl!.style.flex = `0 0 ${w}px`;
          this.railEl!.classList.toggle("is-wide", w >= 92);
          this.setRightColWidth(w);
          // 栏在变宽，停靠浮窗必须同步左移/收窄——否则原地不动被栏压住
          this.syncDockedFlywinsToRail();
        }
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        this.dividerEl!.classList.remove("on");
        void this.host.plugin.saveSettings();
        // 松手重排：宽度夹取、面板高度分配都按新宽度重算
        this.renderDock();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  }

  /** 收起态拖动栏宽时的实时跟随：停靠浮窗的右缘始终贴住图标栏左缘。
   *  只有渲染时才定位的话，拖宽过程中面板会停在原地被栏盖住（用户实测）。
   *  宽度用创建时记下的 wantW 按可用空间夹取，不会因为一次拖窄就把用户的面板宽度改小。 */
  syncDockedFlywinsToRail() {
    if (!this.railEl) return;
    if (this.host.plugin.settings.toolDock.mode === "expanded") return;
    const s = this.host.plugin.settings.toolDock;
    const ovl = this.dockOverlayEl.getBoundingClientRect();
    const railLeft = this.railEl.getBoundingClientRect().left - ovl.left;
    const avail = Math.max(160, railLeft - 8);
    this.dockOverlayEl.querySelectorAll<HTMLElement>(".fy-flywin").forEach((n) => {
      if (n.classList.contains("floating")) return; // 浮动单元不跟栏走
      const want = Number(n.dataset.wantW || 0) || n.getBoundingClientRect().width;
      const w = Math.min(want, avail);
      n.style.width = `${w}px`;
      // 视口坐标定位：right = 窗口宽 - 栏的视口左边缘。
      // 之前用 overlay 的 rect 算，而 overlay 与栏并不在同一个坐标系里（差了页边距），
      // 所以面板总是漂一段。fixed + window.innerWidth 是唯一一致的基准。
      const railViewLeft = this.railEl!.getBoundingClientRect().left;
      n.style.position = "fixed";
      n.style.left = "auto";
      n.style.right = `${Math.max(4, window.innerWidth - railViewLeft)}px`;
      // 纵向也钉在「组内第一个图标」上：栏换行/变宽导致图标动了，面板跟着动，
      // 否则一道栏里上下对不齐（按钮和面板是一个整体，两个轴都要粘住）
      const idx = Number(n.dataset.slot);
      const slot = s.slots[idx];
      if (!slot) return;
      const anchor = this.railEl!.querySelector(
        `.fy-rt[data-slot="${idx}"][data-tool="${slot.tools[0]}"]`
      ) as HTMLElement | null;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const top = Math.max(4, Math.min(r.top - ovl.top - 4, Math.max(4, this.overlayH() - 200)));
      n.style.top = `${top}px`;
    });
  }

  /** 面板内容：每个工具一份，重渲染即可刷新状态 */
  renderToolBody(id: string, container: HTMLElement) {
    container.empty();
    container.dataset.tool = id;
    if (id === "layers") {
      // 三段固定结构（PS 式）：顶部属性条 / 可滚层列表 / 底部图标条
      this.host.layersTopEl = container.createDiv({ cls: "fy-layers-top" });
      this.host.layersEl = container.createDiv({ cls: "fy-layers" });
      this.host.layersBarEl = container.createDiv({ cls: "fy-layer-bar" });
      this.host.renderLayers();
    } else if (id === "props") {
      this.host.renderPropsBody(container);
    } else if (id === "routes") {
      this.host.renderRouteStudio(container);
    } else if (id === "history") {
      const row = container.createDiv({ cls: "fy-history-btns" });
      const undo = row.createEl("button", { cls: "fy-btn", text: "↶ 撤销" });
      undo.disabled = !this.host.plugin.history.canUndo;
      undo.onclick = () => void this.host.plugin.undoEdit();
      const redo = row.createEl("button", { cls: "fy-btn", text: "重做 ↷" });
      redo.disabled = !this.host.plugin.history.canRedo;
      redo.onclick = () => void this.host.plugin.redoEdit();
      this.host.historyEl = container.createDiv({ cls: "fy-history" });
      this.host.renderHistory();
    } else if (id === "canvas") {
      this.buildCanvasBody(container);
    }
  }

  /** 图面：四组设置拼成一页（底图 / 边界 / 注记 / 聚焦）。
   *  只放设置，不放动作——动作另有出口（滚轮缩放、`fit-all` 命令、
   *  `toggle-camera-follow` 命令、`export-screenshot` 命令），避免变成杂物抽屉。 */
  buildCanvasBody(container: HTMLElement) {
    const grp = (label: string) => container.createDiv({ cls: "fy-muted", text: label });
    grp("底图");
    this.buildBasemapBody(container);
    grp("边界");
    this.buildLevelsBody(container);
    grp("注记");
    this.buildGridLabelBody(container);
    grp("聚焦");
    this.buildFocusBody(container);
  }

  /** 该工具的所有打开宿主（浮窗 / 展开面板）就地重渲染 */
  refreshToolBody(id: string) {
    if (id === "layers") this.host.refreshTracks();
    // 停靠浮窗挂在每组 slotbox 里，浮动单元挂在 .fy-dock-overlay 里；
    // 早先这里只查 mapWrap，两种都查不到 → 浮窗永远不随选中刷新（2026-10-27 属性页）。
    this.host.contentEl.querySelectorAll(`.fy-flybody[data-tool="${id}"]`).forEach((el) => this.renderToolBody(id, el as HTMLElement));
    this.dockPanelEl?.querySelectorAll(`.fy-toolbody[data-tool="${id}"]`).forEach((el) => this.renderToolBody(id, el as HTMLElement));
    // 内容换了 → 可滚高度也换了，轨要重挂/重算
    ensureRailsIn(this.host.contentEl);
    this.host.updateStatus();
  }

  /** 注记组：经纬网 + 省名。旧版这两个各占一个一级入口，而各自只有一个开关 */
  buildGridLabelBody(container: HTMLElement) {
    this.buildSwitchBody(container, "grid", "球面经纬网", "常规网格 + 赤道 / 本初子午线 / 180° 经线 / 南北极（球体模式）");
    this.buildSwitchBody(container, "labels", "省名分层显示", "大盘省常显，小盘省随缩放淡入");
  }

  buildSwitchBody(container: HTMLElement, id: "grid" | "labels", name: string, desc: string) {
    const s = this.host.plugin.settings;
    const on = id === "grid" ? s.globeGraticule : s.provinceLabelTiers;
    const row = container.createDiv({ cls: "fy-optrow" });
    row.createSpan({ text: name });
    const sw = row.createDiv({ cls: "fy-switch" + (on ? " on" : "") });
    sw.onclick = () => {
      // 开关外观自己翻：早先只改设置不重绘，点了看不出变化（合并进图面后一页两个开关，更明显）。
      // 翻完**不**调 syncGridBtn/syncLabelBtn——那会整页重建，顺带把聚焦下拉也重建掉
      if (id === "grid") {
        s.globeGraticule = !s.globeGraticule;
        sw.toggleClass("on", s.globeGraticule);
        void this.host.plugin.saveSettings();
        this.host.ensureGrid();
        if (this.host.gridFade <= 0.004) this.host.invalidate();
      } else {
        s.provinceLabelTiers = !s.provinceLabelTiers;
        sw.toggleClass("on", s.provinceLabelTiers);
        void this.host.plugin.saveSettings();
        this.host.ensureGrid();
        if (this.host.labelMix <= 0.004) this.host.invalidate();
      }
    };
    container.createDiv({ cls: "fy-muted", text: desc });
  }

  /** 边界档位（2026-10-28 从五个独立开关改成单档位循环）。
   *  以前能点出「只开县、不开省」这种画面上什么都没有的组合；档位天然是包含关系。 */
  buildLevelsBody(container: HTMLElement) {
    container.createDiv({ cls: "fy-muted", text: "边界画到哪一级（点一下换一档）：" });
    const row = container.createDiv({ cls: "fy-lvwrap" });
    const d = this.host.plugin.settings.outlineDepth ?? 2;
    const b = row.createEl("button", { cls: "fy-lvbtn fy-lvcycle" + (d < 0 ? " off" : ""), text: `边界：${depthName(d)}` });
    b.title = "点一下换一档：关 → 陆 → 国 → 省 → 市 → 县 → 关";
    b.onclick = () => {
      this.host.cycleOutlineDepth();
      // 档位改名之后按钮自己的文字也得跟着换
      this.refreshToolBody("canvas");
    };
    container.createDiv({ cls: "fy-muted", text: "「市」「县」这两档要先聚焦到某个省才画得出来。" });
  }

  buildBasemapBody(container: HTMLElement) {
    const s = this.host.plugin.settings;
    const worlds = s.worlds || [];
    if (worlds.length > 0) {
      const rowW = container.createDiv({ cls: "fy-optrow" });
      rowW.createSpan({ text: "世界" });
      const selW = rowW.createEl("select", { cls: "dropdown" });
      selW.createEl("option", { value: "", text: "真实地理" });
      for (const w of worlds) selW.createEl("option", { value: w.id, text: w.name });
      selW.value = this.host.currentWorld;
      selW.onchange = () => this.host.setWorld(selW.value);
    }
    const rowB = container.createDiv({ cls: "fy-optrow" });
    rowB.createSpan({ text: "底图" });
    const seg = rowB.createDiv({ cls: "fy-seg" });
    const mkSeg = (mode: "outline" | "online", label: string, title: string) => {
      const b = seg.createEl("button", { cls: "fy-btn", text: label });
      b.toggleClass("on", this.host.basemap === mode);
      b.title = title;
      b.onclick = () => {
        // setBasemap 内部已 sync（整页重建）——分段按钮的亮灭靠那一次
        this.host.setBasemap(mode);
      };
    };
    mkSeg("outline", "简图", "离线轮廓绘制（球体）");
    mkSeg("online", "在线", "高德瓦片（需网络，无球面）");
    const rowG = container.createDiv({ cls: "fy-optrow" });
    rowG.createSpan({ text: "球体视图" });
    const gv = rowG.createEl("select", { cls: "dropdown" });
    for (const [v, label] of [["auto", "自动"], ["globe", "始终球体"], ["flat", "始终平面"]] as const) {
      gv.createEl("option", { value: v, text: label });
    }
    gv.value = s.globeView;
    gv.onchange = () => {
      s.globeView = gv.value as GlobeViewMode;
      void this.host.plugin.saveSettings();
      this.host.invalidate();
      this.host.updateStatus();
    };
    container.createDiv({ cls: "fy-muted", text: "自动：缩放低于 6.5 画成球体，以上展成平面（简图才有球面）" });
  }

  buildFocusBody(container: HTMLElement) {
    const s = this.host.plugin.settings;
    const row1 = container.createDiv({ cls: "fy-optrow" });
    row1.createSpan({ text: "国家" });
    const sel = row1.createEl("select", { cls: "dropdown" });
    sel.createEl("option", { value: "", text: "全世界（不聚焦）" });
    sel.createEl("option", { value: "中国", text: "中国" });
    const names = (this.host.world?.countries || [])
      .map((c) => ({ value: c.name, label: countryZh(c.name) }))
      .sort((a, b) => a.label.localeCompare(b.label, "zh"));
    for (const { value, label } of names) sel.createEl("option", { value, text: label });
    sel.value = s.focus.country || "";
    sel.onchange = async () => {
      s.focus = { country: sel.value, admin1: "" };
      await this.host.plugin.saveSettings();
      if (sel.value && sel.value !== "中国") await this.host.ensureWorldAdmin1();
      this.renderToolBody("canvas", container);
      this.host.fitToFocus();
      this.host.invalidate();
      this.host.updateStatus();
    };
    if (s.focus.country) {
      const row2 = container.createDiv({ cls: "fy-optrow" });
      row2.createSpan({ text: "一级行政区" });
      const sel2 = row2.createEl("select", { cls: "dropdown" });
      sel2.createEl("option", { value: "", text: "全部" });
      if (s.focus.country === "中国") {
        for (const p of this.host.outline?.provinces || []) sel2.createEl("option", { value: p.name, text: p.name });
      } else if (this.host.worldAdmin1) {
        // 外国：列出该国全部一级区，显示中文名 + 类型（State / Province / Governorate…）
        const c = this.host.worldAdmin1.byCountry.get(s.focus.country);
        for (const a of c?.areas || []) {
          const label = a.zh ? (a.type ? `${a.zh}（${a.type}）` : a.zh) : a.name;
          sel2.createEl("option", { value: a.name, text: label });
        }
      }
      sel2.value = s.focus.admin1 || "";
      sel2.onchange = async () => {
        s.focus.admin1 = sel2.value;
        await this.host.plugin.saveSettings();
        this.host.fitToFocus();
        this.host.invalidate();
        this.host.updateStatus();
      };
      if (s.focus.country !== "中国" && !this.host.worldAdmin1) {
        void this.host.ensureWorldAdmin1().then(() => this.refreshToolBody("canvas"));
      }
    }
    container.createDiv({ cls: "fy-muted", text: "聚焦后底图只画选中地域（数据笔记不受影响）" });
  }

  // ---------- 工具坞拖拽状态机 ----------
  // 落点规则：放到空位 = 排序（不粘合）；落到别的工具/标题上 = 粘合成组

  clearDragUi() {
    if (this.slotCaret) {
      this.slotCaret.remove();
      this.slotCaret = null;
    }
    if (this.exCaret) {
      this.exCaret.remove();
      this.exCaret = null;
    }
    if (this.mergeHaloEl) {
      this.mergeHaloEl.remove();
      this.mergeHaloEl = null;
    }
    // 并入反馈可能点亮整组图标/整块面板（多元素），统一在视图根里清
    this.host.contentEl.querySelectorAll(".merge-hot").forEach((el) => el.classList.remove("merge-hot"));
    this.mergeSlotEl = null;
  }

  saveToolDock() {
    void this.host.plugin.saveSettings();
  }

  /** 拖影（模式 A，2026-10-26 拍板）：原图标留在原位变淡当锚点，另画一个跟手的副本。
   *  纯视觉——不在这途中改 slots，所以不会重现 10-24 那条「拖出一团影子还顺手改了数据」。 */
  private showDragGhost(ev: PointerEvent) {
    const d = this.toolDrag;
    if (!d) return;
    if (!this.dragGhost) {
      const r0 = d.el.getBoundingClientRect();
      const g = d.el.cloneNode(true) as HTMLElement;
      g.className = "fy-drag-ghost";
      g.removeAttribute("data-slot");
      g.removeAttribute("data-tool");
      g.style.width = Math.round(r0.width) + "px";
      g.style.height = Math.round(r0.height) + "px";
      document.body.appendChild(g);
      this.dragGhost = g;
    }
    const w = parseFloat(this.dragGhost.style.width) || 26;
    const h = parseFloat(this.dragGhost.style.height) || 26;
    this.dragGhost.style.left = ev.clientX - (d.gx ?? w / 2) + "px";
    this.dragGhost.style.top = ev.clientY - (d.gy ?? h / 2) + "px";
  }

  private hideDragGhost() {
    if (this.dragGhost) {
      this.dragGhost.remove();
      this.dragGhost = null;
    }
  }

  /** 按下图标的**那一刹那**就把所有栏内浮窗收掉：拖动时旁边不留竞品面板。
   *  只改 open 并直接摘掉浮窗 DOM，不整栏重渲染——重渲染会把正被按的图标节点换掉。
   *  单击的「开/关」语义由 callers 用 wasOpen 还原（见 onToolDragUp）。
   *  （用户 2026-10-24 的方案） */
  closeAllDockedFlywins() {
    const s = this.host.plugin.settings.toolDock;
    let closed = false;
    s.slots.forEach((sl, i) => {
      // 钉住的槽不被互斥关掉（Ⅳ·Q-B：钉住 = 抗自动关闭，显式 Esc 照常）
      if (sl.floating || !sl.open || sl.pinned) return;
      sl.open = false;
      closed = true;
      // 停靠浮窗挂在 slotbox 里（不在 overlay），只查 overlay 会漏掉它，
      // 导致按下另一个图标时旧面板还留在屏上直到松手
      this.host.contentEl.querySelectorAll(`.fy-flywin[data-slot="${i}"]`).forEach((n) => n.remove());
    });
    if (closed) this.saveToolDock();
  }

  wireToolDrag() {
    // 来源一：栏内工具图标（一个图标 = 一个工具；拖拽在工具粒度上做排序/并入组/脱离）
    this.railEl!.addEventListener("pointerdown", (ev) => {
      const rt = (ev.target as HTMLElement).closest(".fy-rt:not(.fy-railmode)") as HTMLElement | null;
      if (!rt) return;
      if (ev.button !== 0) return; // 右键留给上下文菜单（P2）
      ev.preventDefault();
      const idx0 = Number(rt.dataset.slot);
      const wasOpen = !!this.host.plugin.settings.toolDock.slots[idx0]?.open;
      const rtr = rt.getBoundingClientRect();
      this.closeAllDockedFlywins();
      this.toolDrag = {
        kind: "rail",
        el: rt,
        idx: idx0,
        tool: rt.dataset.tool,
        wasOpen,
        sx: ev.clientX,
        sy: ev.clientY,
        moved: false,
        gx: ev.clientX - rtr.left,
        gy: ev.clientY - rtr.top,
      };
    });
    // 来源二：浮动单元的图标（移动 / 拖回栏插入）。图标住在覆盖层里，监听必须挂覆盖层
    this.dockOverlayEl.addEventListener("pointerdown", (ev) => {
      const fi = (ev.target as HTMLElement).closest(".fy-floaticon") as HTMLElement | null;
      if (!fi) return;
      if (ev.button !== 0) return;
      ev.preventDefault();
      this.closeAllDockedFlywins();
      const r = fi.getBoundingClientRect();
      const idx = Number(fi.dataset.slot);
      const slot0 = this.host.plugin.settings.toolDock.slots[idx];
      // Esc 取消 = 回到拖动前位置（move 里直接改的是 slot.fx/fy，得留原值）
      const ox = slot0?.fx;
      const oy = slot0?.fy;
      this.toolDrag = {
        kind: "float",
        el: fi,
        idx,
        slot: slot0,
        sx: ev.clientX,
        sy: ev.clientY,
        moved: false,
        gx: ev.clientX - r.left,
        gy: ev.clientY - r.top,
        undo: slot0
          ? () => {
              if (ox != null) slot0.fx = ox;
              if (oy != null) slot0.fy = oy;
            }
          : undefined,
      };
    });
    // 来源三：展开模式的面板标题条（排序 / 粘合 / 点击开合）
    this.panelBodyEl!.addEventListener("pointerdown", (ev) => {
      const head = (ev.target as HTMLElement).closest(".fy-exhead") as HTMLElement | null;
      if (!head || (ev.target as HTMLElement).closest("button")) return;
      const panel = head.closest(".fy-expanel") as HTMLElement | null;
      if (!panel) return;
      ev.preventDefault();
      this.toolDrag = { kind: "exhead", el: panel, idx: Number(panel.dataset.slot), sx: ev.clientX, sy: ev.clientY, moved: false };
    });
    window.addEventListener("pointermove", (ev) => this.onToolDragMove(ev));
    window.addEventListener("pointerup", (ev) => this.onToolDragUp(ev));
    // 手势被系统抢走（触控板捏合 / 窗口失焦）时不会再来 pointerup，拖影会留在屏上
    window.addEventListener("pointercancel", () => this.hideDragGhost());
  }

  /** 从槽里摘掉一个工具；槽空了就删槽。返回被删槽的索引（没删返回 -1） */
  takeTool(slotIdx: number, tool: string): number {
    const s = this.host.plugin.settings.toolDock;
    const slot = s.slots[slotIdx];
    if (!slot || !slot.tools.includes(tool)) return -1;
    slot.tools = slot.tools.filter((x) => x !== tool);
    if (slot.active === tool) slot.active = slot.tools[0];
    if (slot.tools.length === 0) {
      const i = s.slots.indexOf(slot);
      if (i >= 0) {
        s.slots.splice(i, 1);
        return i;
      }
    }
    return -1;
  }

  /** 光标上方最近的图标属于哪个停靠槽（新槽插到它后面） */
  slotAboveCursor(clientY: number): ToolDockSlot | null {
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    let found: ToolDockSlot | null = null;
    for (const el of icons) {
      const r = el.getBoundingClientRect();
      if (clientY > r.top + r.height / 2) {
        const sl = this.host.plugin.settings.toolDock.slots[Number(el.dataset.slot)];
        if (sl) found = sl;
      }
    }
    return found;
  }

  onToolDragMove(ev: PointerEvent) {
    const d = this.toolDrag;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 5) return;
      d.moved = true;
      d.el.classList.add("dragging");
      d.el.style.pointerEvents = "none";
    }
    const s = this.host.plugin.settings.toolDock;

    if (d.kind === "float") {
      const slot = s.slots[d.idx!];
      if (!slot) return;
      // 拖拽途中若有别处触发了 renderDock（例如贴近右缘时 onResize 夹取 fx/fy 后重渲染），
      // d.el 会被换成新节点：此时继续改旧节点的样式，图标就停在原地、只剩面板跟着走 =「分离」。
      // 所以每次先确认节点还连着，断开就按 slot 重新查一次（2026-10-27 用户反馈）。
      if (!d.el.isConnected) {
        const fresh = this.dockOverlayEl.querySelector<HTMLElement>(`.fy-floaticon[data-slot="${d.idx}"]`);
        if (!fresh) return;
        d.el = fresh;
        d.el.classList.add("dragging");
        d.el.style.pointerEvents = "none";
      }
      const mwr = this.host.mapWrap.getBoundingClientRect();
      // 现在挂在覆盖层里、不再被 mapWrap 裁切，可以自由拖到工具栏上方；
      // 但要在画布内留出 40px（=图标 34 + 余量），否则会撞上 onResize 的「夹回界内 + 重渲染」
      const maxX = Math.max(4, (this.host.w > 40 ? this.host.w : this.dockOverlayEl.getBoundingClientRect().width) - 40);
      const maxY = Math.max(4, (this.host.h > 40 ? this.host.h : this.overlayH()) - 40);
      slot.fx = Math.min(maxX, Math.max(4, ev.clientX - mwr.left - (d.gx ?? 0)));
      slot.fy = Math.min(maxY, Math.max(4, ev.clientY - mwr.top - (d.gy ?? 0)));
      const off = this.canvasOffset();
      d.el.style.left = slot.fx + off.x + "px";
      d.el.style.top = slot.fy + off.y + "px";
      // 浮窗贴着图标左缘跟动。宽度用**实测值**（面板可能被拉到 700+，写死 264 会让图标陷进面板里）
      const win = this.dockOverlayEl.querySelector(`.fy-flywin[data-slot="${d.idx}"]`) as HTMLElement | null;
      if (win) {
        const w = win.offsetWidth || slot.flyW || 264;
        win.style.left = Math.max(4, this.floatWinLeft(slot.fx!, w)) + off.x + "px";
        win.style.top = Math.max(4, slot.fy!) + off.y + "px";
      }
      // 拖回栏内：插位线；压在别的浮动单元上：粘合预览
      this.clearDragUi();
      const rr = this.railEl!.getBoundingClientRect();
      const railVisible = this.railEl!.style.display !== "none";
      if (railVisible && ev.clientX > rr.left - 10 && ev.clientY > rr.top - 8 && ev.clientY < rr.bottom + 8) {
        // 浮动单元拖回栏：插位线画在光标上方那个图标所属组之后
        const anchor = this.slotAboveCursor(ev.clientY);
        const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
        let flat = icons.length;
        if (anchor) {
          const lastOfAnchor = icons.map((el, i) => ({ el, i })).filter(({ el }) => this.host.plugin.settings.toolDock.slots[Number(el.dataset.slot)] === anchor).pop();
          if (lastOfAnchor) flat = lastOfAnchor.i + 1;
        } else flat = 0;
        this.showRailCaret(flat);
        return;
      }
      // 展开态：栏子藏着，拖到面板列上 = 停靠回去（插位线落在列里）
      if (!railVisible) {
        const pr = this.dockPanelEl!.getBoundingClientRect();
        if (ev.clientX > pr.left - 10 && ev.clientX < pr.right + 10 && ev.clientY > pr.top - 8 && ev.clientY < pr.bottom + 8) {
          this.showExCaret(ev.clientY);
          return;
        }
      }
      const others = (Array.from(this.dockOverlayEl.querySelectorAll(".fy-floaticon")) as HTMLElement[]).filter(
        (f) => Number(f.dataset.slot) !== d.idx
      );
      const overF = others.find((f) => {
        const r = f.getBoundingClientRect();
        return ev.clientX > r.left - 4 && ev.clientX < r.right + 4 && ev.clientY > r.top - 4 && ev.clientY < r.bottom + 4;
      });
      if (overF) {
        this.mergeSlotEl = overF;
        overF.classList.add("merge-hot");
        d.mergeIdx = Number(overF.dataset.slot);
      } else {
        d.mergeIdx = undefined;
      }
      return;
    }

    if (d.kind === "rail") {
      const rr = this.railEl!.getBoundingClientRect();
      const inRail = ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      this.clearDragUi();
      // 拖动中只画落点，不做任何转换：落点在栏内 = 插入线/整组高亮；
      // 落点在栏外 = 什么都不画，松手时才脱离成浮动单元（早先这里是「拖出即转浮动+跟手」，
      // 会拖出一团影子、还会在途中就改 slots（2026-10-24 用户反馈「一直跟随太奇怪」）
      if (inRail) {
        const plan = this.planRailDrop(ev.clientY);
        d.dropPlan = plan;
        this.showRailPlan(plan);
      }
      this.showDragGhost(ev);
      return;
    }

    if (d.kind === "exhead") {
      this.clearDragUi();
      const heads = (Array.from(this.panelBodyEl!.querySelectorAll(".fy-exhead")) as HTMLElement[]).filter(
        (h) => Number((h.closest(".fy-expanel") as HTMLElement).dataset.slot) !== d.idx
      );
      const over = heads.find((h) => {
        const r = h.getBoundingClientRect();
        return ev.clientY > r.top - 4 && ev.clientY < r.bottom + 4;
      });
      if (over) {
        // 并入反馈 = 整块面板高亮（对标 PS：拖组落到组上时整块亮框）
        const panel = over.closest(".fy-expanel") as HTMLElement;
        this.mergeSlotEl = panel;
        panel.classList.add("merge-hot");
        d.mergeIdx = Number(panel.dataset.slot);
      } else {
        d.mergeIdx = undefined;
        if (ev.clientX > this.host.mapWrap.getBoundingClientRect().right - 70) {
          this.showExCaret(ev.clientY);
        }
      }
      return;
    }
  }

  onToolDragUp(ev: PointerEvent) {
    const d = this.toolDrag;
    if (!d) return;
    this.toolDrag = null;
    const mergeIdx = d.mergeIdx; // ⚠️ 必须在 clearDragUi 之前取（它会清掉 mergeSlotEl）
    this.clearDragUi();
    this.hideDragGhost();
    const s = this.host.plugin.settings.toolDock;

    if (!d.moved) {
      // 点击（未拖动）
      if (d.kind === "rail") {
        const slot = s.slots[d.idx!];
        if (slot) {
          // 双击（350ms 内再点同一图标）= 进展开模式并把该工具的面板展开、滚到可见；
          // 单击仍是开/关浮窗。open 是两态共享状态，双击不会留下「闪一下浮窗」的中间态
          const now = Date.now();
          const isDbl =
            !!this.lastRailClick &&
            this.lastRailClick.idx === d.idx! &&
            this.lastRailClick.tool === d.tool &&
            now - this.lastRailClick.t < 350;
          if (isDbl) {
            this.lastRailClick = null;
            slot.open = true;
            s.mode = "expanded";
            this.ensureExpandedFit(slot);
            this.lastFlyId = this.slotActive(slot);
            this.saveToolDock();
            this.renderDock();
            this.scrollPanelIntoView(d.idx!);
            return;
          }
          this.lastRailClick = { idx: d.idx!, tool: d.tool, t: now };
          // 按下那一刻已经全关了（closeAllDockedFlywins），所以开/关语义看 wasOpen：
          // 本来开着：点的是同组另一个成员 = 切标签（面板不关，位置也不动——
          //   组合面板跟整组按钮一体，2026-10-24 用户反馈）；点的是当前工具 = 收起。
          // 本来关着 = 打开并把这个工具设为当前
          if (d.wasOpen) {
            if (d.tool && d.tool !== slot.active) {
              slot.active = d.tool;
              this.lastFlyId = d.tool;
              // 不 markFlywinAnim：切标签不闪淡入
            } else {
              if (this.lastFlyId != null && slot.tools.includes(this.lastFlyId)) this.lastFlyId = null;
            }
          } else {
            if (d.tool) slot.active = d.tool;
            slot.open = true;
            this.markFlywinAnim(slot);
            this.lastFlyId = d.tool ?? this.slotActive(slot);
          }
          this.saveToolDock();
          this.renderDock();
        }
      } else if (d.kind === "float") {
        const slot = s.slots[d.idx!];
        if (slot) {
          // 点浮动图标 = 开/关它的浮窗（浮窗永远贴着图标）
          slot.open = !slot.open;
          if (slot.open) this.markFlywinAnim(slot);
          this.saveToolDock();
          this.renderDock();
        }
      } else if (d.kind === "exhead") {
        const slot = s.slots[d.idx!];
        if (slot) {
          slot.open = !slot.open;
          if (slot.open) {
            this.ensureExpandedFit(slot);
            this.markFlywinAnim(slot);
            this.lastFlyId = this.slotActive(slot);
          }
          this.saveToolDock();
          this.renderDock();
        }
      }
      return;
    }
    d.el.classList.remove("dragging");
    d.el.style.pointerEvents = "";

    if (d.kind === "rail") {
      d.el.style.transform = "";
      d.el.style.zIndex = "";
      const rr = this.railEl!.getBoundingClientRect();
      const inRail = ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      const src = s.slots[d.idx!];
      const tool = d.tool;
      if (!src || !tool || !src.tools.includes(tool)) return;
      if (!inRail) {
        // 落到画布上（move 里通常已转成 float 拖拽，这里兜底）：脱离成只含它的浮动单元
        this.takeTool(d.idx!, tool);
        const mwr = this.host.mapWrap.getBoundingClientRect();
        const at = this.floatDropAt(d, ev, mwr);
        const ns: ToolDockSlot = {
          tools: [tool],
          open: true,
          active: tool,
          floating: true,
          fx: at.fx,
          fy: at.fy,
          // 宽度跟源槽走：否则每次「拖出去」都掉回默认 264，用户拉好的宽面板白调
          flyW: src.flyW,
        };
        s.slots.push(ns);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // 按最终光标位置重算计划（拖动中缓存的 dropPlan 可能停在旧位置）
      const plan = this.planRailDrop(ev.clientY, d);
      if (!plan || plan.kind === "none") return; // 落回原组/无效：什么都不动
      if (plan.kind === "merge") {
        // 并入：插在第几位由落点决定（图标上半=之前、下半=之后）
        const target = s.slots[plan.slotIdx!];
        if (!target || target === src) return;
        const at = Math.max(0, Math.min(plan.index ?? target.tools.length, target.tools.length));
        this.takeTool(d.idx!, tool);
        target.tools.splice(at, 0, tool);
        // 不自动开浮窗：整理坞时弹面板很干扰，还会和已开的拼成两个（用户 2026-10-24 反馈）
        target.active = tool;
        this.markFlywinAnim(target);
        this.lastFlyId = tool;
        this.saveToolDock();
        this.renderDock();
        new Notice(`方舆：已并入一组（共 ${target.tools.length} 个工具，第 ${at + 1} 位）`);
        return;
      }
      if (plan.kind === "reorder") {
        // 组内排序
        const slot = s.slots[plan.slotIdx!];
        if (!slot || slot !== src) return;
        const from = slot.tools.indexOf(tool);
        if (from < 0) return;
        let to = Math.max(0, Math.min(plan.index ?? from, slot.tools.length));
        slot.tools.splice(from, 1);
        if (to > from) to--;
        slot.tools.splice(Math.max(0, Math.min(to, slot.tools.length)), 0, tool);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // new：这个工具独立成一组，插在边界处（原本就在组里 = 从组里拆出来）
      const wasSingle = src.tools.length === 1;
      const srcIdx = s.slots.indexOf(src);
      let at = Math.max(0, plan.boundary ?? 0);
      if (wasSingle && srcIdx >= 0 && srcIdx < at) at--;
      this.takeTool(d.idx!, tool);
      const ns: ToolDockSlot = { tools: [tool], open: false, active: tool };
      s.slots.splice(Math.max(0, Math.min(at, s.slots.length)), 0, ns);
      this.lastFlyId = tool;
      this.saveToolDock();
      this.renderDock();
      return;
    }

    if (d.kind === "float") {
      const slot = s.slots[d.idx!];
      if (!slot) return;
      const rr = this.railEl!.getBoundingClientRect();
      const railVisible = this.railEl!.style.display !== "none";
      const overRail =
        railVisible && ev.clientY >= rr.top - 8 && ev.clientY <= rr.bottom + 8 && ev.clientX > rr.left - 40;
      if (overRail) {
        // 拖回栏：插在光标上方那个图标所属组之后（工具图标一格一个，插位按组算）
        const anchor = this.slotAboveCursor(ev.clientY);
        const idx = anchor ? s.slots.indexOf(anchor) + 1 : 0;
        slot.floating = false;
        slot.fx = undefined;
        slot.fy = undefined;
        const i = s.slots.indexOf(slot);
        if (i >= 0) s.slots.splice(i, 1);
        s.slots.splice(Math.min(idx, s.slots.length), 0, slot);
        this.saveToolDock();
        this.renderDock();
        return;
      }
      // 展开态：拖进面板列 = 停靠成列中的一节（插位下标即 slots 下标：停靠槽是前缀）
      if (!railVisible) {
        const pr = this.dockPanelEl!.getBoundingClientRect();
        if (ev.clientX > pr.left - 10 && ev.clientX < pr.right + 10 && ev.clientY > pr.top - 8 && ev.clientY < pr.bottom + 8) {
          const idx = this.exInsertIndex(ev.clientY);
          slot.floating = false;
          slot.fx = undefined;
          slot.fy = undefined;
          const i = s.slots.indexOf(slot);
          if (i >= 0) s.slots.splice(i, 1);
          s.slots.splice(Math.min(idx, s.slots.length), 0, slot);
          this.saveToolDock();
          this.renderDock();
          new Notice("方舆：已停靠进面板列");
          return;
        }
      }
      if (mergeIdx !== undefined) {
        // 落在别的浮动单元上：组组合并（tools 拼接，保留目标开合状态）
        const target = s.slots[mergeIdx];
        if (target && target !== slot) {
          target.tools = [...target.tools, ...slot.tools];
          if (slot.open) {
            target.open = true;
            this.markFlywinAnim(target);
            this.lastFlyId = this.slotActive(target);
          }
          const i = s.slots.indexOf(slot);
          if (i >= 0) s.slots.splice(i, 1);
          this.saveToolDock();
          this.renderDock();
          new Notice(`方舆：已粘合成组（${target.tools.length} 个工具）`);
        }
        return;
      }
      // 位置记忆 + 重渲染：拖动中直接改的是 win.style.left（按实测宽度算），
      // 松手后让 render 按「窗口右缘 = 图标左缘」重新归一（左边放不下时它会翻到右侧）。
      // 不重渲染的话，之前写死的 264 会一直留在 DOM 上——图标就卡在面板中间。
      this.saveToolDock();
      this.renderDock();
      return;
    }

    if (d.kind === "exhead") {
      const src = s.slots[d.idx!];
      if (!src) return;
      if (mergeIdx !== undefined && mergeIdx !== d.idx) {
        // 落在别的标题条上：粘合成组
        const target = s.slots[mergeIdx];
        if (target && target !== src) {
          target.tools = [...target.tools, ...src.tools];
          const j = s.slots.indexOf(src);
          if (j >= 0) s.slots.splice(j, 1);
          this.saveToolDock();
          this.renderDock();
          new Notice(`方舆：已粘合成组（${target.tools.length} 个工具，标题条可切换）`);
        }
        return;
      }
      // 面板间隙：排序
      const idx = this.exInsertIndex(ev.clientY);
      const i = s.slots.indexOf(src);
      if (i >= 0) {
        s.slots.splice(i, 1);
        s.slots.splice(Math.min(idx > i ? idx - 1 : idx, s.slots.length), 0, src);
      }
      this.saveToolDock();
      this.renderDock();
      return;
    }
  }

  /** 展开形态：打开 slot 后保证放得下——放不下就自下而上关闭其他已打开面板（保底标题条） */
  ensureExpandedFit(slot: ToolDockSlot) {
    const st = this.host.plugin.settings.toolDock;
    const body = this.panelBodyEl;
    const HEAD = 30;
    const avail = Math.max(160, (body && body.clientHeight) || 560);
    const need = (sl: ToolDockSlot) =>
      HEAD + (st.heights[this.slotActive(sl)] ?? ToolDock.TOOLS[this.slotActive(sl)].defH);
    let guard = 60;
    while (guard-- > 0) {
      let total = 0;
      // 只算停靠槽：浮动单元的画布浮窗不占面板列的高度预算
      for (const sl of st.slots) if (!sl.floating && sl.open) total += need(sl);
      if (total <= avail) break;
      const openIdx = st.slots.map((sl, i) => (!sl.floating && sl.open && sl !== slot ? i : -1)).filter((i) => i >= 0);
      if (openIdx.length === 0) break;
      st.slots[openIdx[openIdx.length - 1]].open = false; // 最底部的先关
    }
  }

  /** 收起态落位计划：光标处应该发生什么 + 插入线画在哪。
   *  用户 2026-10-24 定的规则：并入的顺序跟落点走（图标上半区=插在前面、下半区=插在后面）；
   *  同组内部拖动 = 组内排序；跨组之间的空位 = 独立成组 */
  planRailDrop(clientY: number, d = this.toolDrag): {
    kind: "merge" | "reorder" | "new" | "none";
    slotIdx?: number;
    index?: number;
    boundary?: number;
    flat?: number;
  } {
    if (!d || d.kind !== "rail" || d.tool == null) return { kind: "none" };
    const s = this.host.plugin.settings.toolDock;
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    if (!icons.length) return { kind: "none" };
    // 1) 光标真的落在某个图标框里（±2px 容差）：并入它所在的组，
    //    插在它前（上半区）或后（下半区）。**组首图标的上半区也算并入 index 0**——
    //    早先只判「上下邻同组」，落在组首上半区会退化成"独立成组"（2026-10-24 修）
    for (let i = 0; i < icons.length; i++) {
      const el = icons[i];
      const r = el.getBoundingClientRect();
      if (clientY >= r.top - 2 && clientY <= r.bottom + 2) {
        const si = Number(el.dataset.slot);
        const slot = s.slots[si];
        if (!slot) break;
        const local = Math.max(0, slot.tools.indexOf(el.dataset.tool!));
        const upper = clientY < r.top + r.height / 2;
        const idx = upper ? local : local + 1;
        const flat = i + (upper ? 0 : 1);
        if (si === d.idx) return { kind: "reorder", slotIdx: si, index: idx, flat };
        return { kind: "merge", slotIdx: si, index: idx, flat };
      }
    }
    // 2) 落在图标之间的空位：同组内部 = 组内排序；跨组 = 独立成组
    let flat = icons.length;
    for (let i = 0; i < icons.length; i++) {
      const r = icons[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        flat = i;
        break;
      }
    }
    const above = flat > 0 ? icons[flat - 1] : null;
    const below = flat < icons.length ? icons[flat] : null;
    if (above && below && above.dataset.slot === below.dataset.slot) {
      const si = Number(below.dataset.slot);
      const slot = s.slots[si];
      if (slot) {
        const localIdx = Math.max(0, slot.tools.indexOf(below.dataset.tool!));
        if (si === d.idx) return { kind: "reorder", slotIdx: si, index: localIdx, flat };
        return { kind: "merge", slotIdx: si, index: localIdx, flat };
      }
    }
    return { kind: "new", boundary: above ? Number(above.dataset.slot) + 1 : 0, flat };
  }

  /** 按落位计划画反馈：并入 = 整组高亮；插入线 = 覆盖式细线（不挤开任何图标） */
  showRailPlan(plan: { kind: string; slotIdx?: number; flat?: number }) {
    if (plan.kind === "none" || plan.flat == null) return;
    if (plan.kind === "merge" && plan.slotIdx != null) this.showMergeHalo(plan.slotIdx);
    this.showRailCaret(plan.flat);
  }

  /** 并入光环：罩住目标组的**整段图标**（一个圆角框+辉光），不像素级给每个图标描边——
   *  对标 PS 拖面板落到组上时「整组亮起一圈」的预告 */
  showMergeHalo(slotIdx: number) {
    const icons = Array.from(this.railEl!.querySelectorAll(`.fy-rt[data-slot="${slotIdx}"]`)) as HTMLElement[];
    if (!icons.length) return;
    const railR = this.railEl!.getBoundingClientRect();
    const top = icons[0].getBoundingClientRect().top - railR.top;
    const bottom = icons[icons.length - 1].getBoundingClientRect().bottom - railR.top;
    if (!this.mergeHaloEl || this.mergeHaloEl.parentNode !== this.railEl) {
      this.mergeHaloEl = document.createElement("div");
      this.mergeHaloEl.className = "fy-merge-halo";
      this.railEl!.appendChild(this.mergeHaloEl);
    }
    this.mergeHaloEl.style.top = `${Math.max(0, top - 3)}px`;
    this.mergeHaloEl.style.height = `${bottom - top + 6}px`;
  }

  /** 插入线：绝对定位覆盖在图标之间，不参与 flex 流（不挤开图标） */
  showRailCaret(flatIdx: number) {
    const icons = Array.from(this.railEl!.querySelectorAll(".fy-rt:not(.fy-railmode)")) as HTMLElement[];
    const railR = this.railEl!.getBoundingClientRect();
    const r0 = flatIdx > 0 ? icons[flatIdx - 1]?.getBoundingClientRect() : null;
    const r1 = flatIdx < icons.length ? icons[flatIdx]?.getBoundingClientRect() : null;
    let y: number | null = null;
    if (r0 && r1) y = (r0.bottom + r1.top) / 2 - railR.top;
    else if (r0) y = r0.bottom + 5 - railR.top;
    else if (r1) y = r1.top - 5 - railR.top;
    if (y == null) return;
    if (!this.slotCaret || this.slotCaret.parentNode !== this.railEl) {
      this.slotCaret = document.createElement("div");
      this.slotCaret.className = "fy-rt-caret";
      this.railEl!.appendChild(this.slotCaret);
    }
    this.slotCaret.style.top = `${Math.max(0, y - 1.5)}px`;
  }

  exInsertIndex(clientY: number): number {
    const panels = Array.from(this.panelBodyEl!.querySelectorAll(".fy-expanel")) as HTMLElement[];
    for (let i = 0; i < panels.length; i++) {
      const r = panels[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) return i;
    }
    return panels.length;
  }

  /** 展开态插入线：绝对定位覆盖在面板之间，不挤开面板（对标 PS 拖组时的蓝线） */
  showExCaret(clientY: number) {
    const panels = Array.from(this.panelBodyEl!.querySelectorAll(".fy-expanel")) as HTMLElement[];
    const bodyR = this.panelBodyEl!.getBoundingClientRect();
    let idx = panels.length;
    for (let i = 0; i < panels.length; i++) {
      const r = panels[i].getBoundingClientRect();
      if (clientY < r.top + r.height / 2) {
        idx = i;
        break;
      }
    }
    const r0 = idx > 0 ? panels[idx - 1]?.getBoundingClientRect() : null;
    const r1 = idx < panels.length ? panels[idx]?.getBoundingClientRect() : null;
    let y: number | null = null;
    if (r0 && r1) y = (r0.bottom + r1.top) / 2 - bodyR.top;
    else if (r0) y = r0.bottom + 4 - bodyR.top;
    else if (r1) y = r1.top - 4 - bodyR.top;
    if (y == null) return;
    if (!this.exCaret || this.exCaret.parentNode !== this.panelBodyEl) {
      this.exCaret = document.createElement("div");
      this.exCaret.className = "fy-excaret";
      this.panelBodyEl!.appendChild(this.exCaret);
    }
    this.exCaret.style.top = `${Math.max(0, y - 1.5)}px`;
  }
  revealTool(id: string) {
    const s = this.host.plugin.settings.toolDock;
    let slot = s.slots.find((sl) => sl.tools.includes(id));
    if (!slot) {
      slot = { tools: [id] };
      const i = s.slots.findIndex((sl) => sl.tools.includes("layers"));
      if (i >= 0) s.slots.splice(i + 1, 0, slot);
      else s.slots.push(slot);
    }
    if (id === "routes") {
      slot.flyW = slot.flyW ?? 320;
      slot.flyH = slot.flyH ?? 420;
    }
    slot.open = true;
    slot.active = id;
    // 收起态同屏只允许一个栏内浮窗（与 buildToolDockInner 的不变式一致）：
    // 双击图层行开属性面板时，把别的栏内浮窗关掉，别拼成两块
    if (s.mode !== "expanded") {
      for (const sl of s.slots) if (!sl.floating && sl !== slot) sl.open = false;
    }
    void this.host.plugin.saveSettings();
    this.renderDock();
  }


}
