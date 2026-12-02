import { MarkdownRenderer, Menu, Notice, TFile } from "obsidian";
import type { App, Component } from "obsidian";
import { isImageTarget, parseExcerptBody } from "../ui/excerpt";
import type { FangyuRoute, Place } from "../index/placeIndex";
import type { DockLayer } from "../settings";
import { clamp, latToWorldY, lngToWorldX, TILE, worldXToLng, worldYToLat } from "../geo/mercator";
import { deltaLng, wrapLng } from "../geo/wrap";
import { angleLabel, constrainToRay, AXIS_DEADZONE, type RayAngle } from "../geo/axis";
import { gcj02ToWgs84 } from "../geo/gcj02";
import { formatSpan } from "../core/geo/year";
import { textAtYear } from "../index/datedText";
import type { SketchStop } from "../ui/newRouteModal";
import {
  activeDrawPreset, canCommitSketch, presetOf, routeStudioOf, stripStaleDrawPreset,
} from "../show/routeStudioModel";
import type { LayerPanel } from "../ui/layerPanel";
import type { PropsPanel } from "../ui/propsPanel";
import type { ToolDock } from "../ui/toolDock";
import type FangyuPlugin from "../main";
import { NEW_PLACE_ICON } from "../ui/newPlaceIcon";

export interface ScreenPoint {
  x: number;
  y: number;
  /** 球模式下背面点 visible=false（平面模式恒 true）。调用方必须跳过不可见点。 */
  visible?: boolean;
}

export interface InteractionBubble {
  x: number;
  y: number;
  r: number;
  key: string;
  places: Place[];
}

/** 画布交互（拖拽 / 缩放 / 右键 / 悬停卡 / 选中）与预览面板的只读+共享状态入口。
 *  指针状态仍留在视图（渲染与快捷键要读），这里用 getter/setter 转发。 */
export interface InteractionHost {
  /** 悬停轨：浏览态也要有（名字上图与反馈环都吃它），画不画由档位决定 */
  markerHover(p: Place | null): void;
  /** 按下轨：pointerdown 命中标点时给一枚，松手给 null */
  markerPress(p: Place | null): void;
  /** 点气泡 → 散开 / 收回；返回是否消费了这次点击 */
  toggleSpiderAt(mx: number, my: number): boolean;
  /** 散开态里按屏幕位命中成员 */
  spiderPlaceAt(mx: number, my: number): Place | null;
  /** 点空白处：收回散开的那一组 */
  collapseSpider(): void;
  /** 当前摊开的是哪一组（null = 没有） */
  readonly spiderKey: string | null;
  plugin: FangyuPlugin;
  app: App;
  /** MarkdownRenderer 需要的宿主 Component（视图自身） */
  component: Component;
  canvas: HTMLCanvasElement;
  mapWrap: HTMLElement;
  setHudMessage(msg: string | null): void;
  panel: LayerPanel;
  propsPanel: PropsPanel;
  dock: ToolDock;
  w: number;
  /** 画布 CSS 高度：卡片四向避让要判断下方/侧边还剩多少空间 */
  h: number;
  zoom: number;
  minZoom: number;
  maxZoom: number;
  center: { lng: number; lat: number };
  year: number | null;
  currentWorld: string;
  globeActive: boolean;
  selected: Place | null;
  /** 连线/点选模式下当前悬停的标记：画布环 + 顶部提示都读它 */
  hoverPlace: Place | null;
  previewEl: HTMLElement | null;
  bubbles: InteractionBubble[];
  dragging: boolean;
  moved: boolean;
  lastPointer: ScreenPoint;
  dragMode: "none" | "pan" | "place" | "box";
  /** 左键框选：框内的标点进入多选（沿用图层页的多选集合与状态栏/样式条） */
  boxSelect(ids: string[]): void;
  draggingPlace: Place | null;
  dragCoord: { lat: number; lng: number } | null;
  rotating: boolean;
  interactions: number;
  connectMode: boolean;
  routeSketch: {
    from: Place;
    mouse: { x: number; y: number } | null;
    /** 工作台绘制模式：记录自由轨迹（屏幕坐标）与所用预设 */
    points?: { x: number; y: number }[];
    presetId?: string;
    drawMode?: boolean;
  } | null;
  /** 工作台绘制完成：保存骨架，返回 true 表示已接管，不再打开新建路线弹窗 */
  commitRouteSketch?: (from: Place, to: Place, points: { x: number; y: number }[], presetId: string) => boolean;
  /** 按预设 snapPx 在松手处吸附终点（只服务绘制态；普通 Alt 仍走 hitTest） */
  snapRouteTargetAt(mx: number, my: number, radius: number): Place | null;
  stopsPick: boolean;
  sketchStops: SketchStop[] | null;
  mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null;
  mapPickBarEl: HTMLElement | null;
  selectedLayerId: string | null;
  selectedRoutePath: string | null;
  routeAddMode: boolean;
  focusLayerScroll: boolean;
  routeAt(mx: number, my: number): FangyuRoute | null;
  /** 画布坐标落在哪条文字素材上（文字盖在标点之上，命中它就不该再选标点） */
  textHitAt(mx: number, my: number): string | null;
  /** 单击画布上的文字 = 选中出框；双击 = 顺带进打字态 */
  onTextCanvasClick(id: string, edit: boolean): void;
  /** 点画布空白 = 退出选中 */
  onCanvasBlankClick(): void;
  /** 地图上选中了标点 / 路线：演出台那份选中跟着走（全局只有一份，最后点到的那个） */
  onMapPlaceSelect(p: Place): void;
  onMapRouteSelect(r: FangyuRoute): void;
  selectRouteFromMap(r: FangyuRoute): void;
  clearRouteSelection(): void;
  routeStopHit(mx: number, my: number): { route: FangyuRoute; index: number } | null;
  beginRouteStopDrag(hit: { route: FangyuRoute; index: number }, mx: number, my: number): void;
  isRouteStopDragging(): boolean;
  moveRouteStop(mx: number, my: number): void;
  endRouteStopDrag(): void;
  addRouteStopAt(mx: number, my: number, hit: Place | null): void;
  routeAddPlaceAt(mx: number, my: number): Place | null;
  unproject(sx: number, sy: number): { lng: number; lat: number } | null;
  project(pt: { gLng: number; gLat: number }): ScreenPoint;
  visiblePlaces(): Place[];
  effectiveTier(places: Place[]): number;
  markerHitRadius(p: Place): number;
  markerInteractive(p: Place): boolean;
  layerOf(p: Place): DockLayer | null;
  invalidate(): void;
  updateStatus(force?: boolean): void;
  animateTo(center: { lng: number; lat: number }, zoom: number, ms: number): void;
  rotateGlobe(dx: number, dy: number): void;
  rollGlobe(direction: -1 | 1, degrees?: number): void;
  anchorGlobe(before: { lng: number; lat: number }, after: { lng: number; lat: number }): void;
  fitToPlaces(places: Place[], animate?: boolean): void;
  commitPlaceCoord(p: Place, lat: number, lng: number): Promise<void>;
  openNewPlaceModal(lat: number, lng: number): void;
  refreshTracks(): void;
  aliveAt(p: Place, y: number): boolean;
  yearText(y: number): string;
  colorOf(layer: string): string;
}

export class Interaction {
  /** 标点预览卡（frontmatter `预览:` / `预览层级:`） */
  private mcardEl?: HTMLElement;
  private mcardPlace: Place | null = null;
  /** 悬停卡按年份取名与出处：年份变了也要重画标题，不然拖时间轴卡片还是旧名 */
  private mcardYear: number | null = null;
  private noteExcerpt = new Map<string, { text: string; image: string | null }>();
  /** 钉住：点空白不丢预览 */
  private pinned = false;
  /** 逐个浏览游标 */
  private cursor = -1;
  /** 鼠标按下的位置（**只用来算位移方向**，不当作约束线本身） */
  private pressScreen: ScreenPoint | null = null;
  /** 标点的起始屏幕位置（**约束线过这一点**）。
   *  直线移动 = 从标点自己的原位出发沿主轴走，而不是吸附到一条过鼠标起点的十字线上；
   *  两者差着一个「抓取偏移」（图钉图形画在针尖上方，抓头部时天然差几十像素），
   *  用错基准会让标记一按 Shift 就先跳一下。 */
  private markerStartScreen: ScreenPoint | null = null;
  /** 本次拖拽已锁定的射线角度（弧度，8 向之一）；松手或松开 Shift 即清空 */
  private dragAngle: RayAngle = null;
  /** 左键框选起点（画布内坐标）；非空 = 这次拖动在拉选框，不平移地图 */
  private boxStart: ScreenPoint | null = null;
  /** 选框元素（挂在 mapWrap 上，pointer-events:none） */
  private boxEl: HTMLElement | null = null;
  /** 右键按下拖动：moved 为真才算平移；松手据此决定要不要压掉 contextmenu */
  private rightPan: { moved: boolean } | null = null;
  /** 一次右键拖动结束后紧随其后的那次 contextmenu 要吞掉 */
  private suppressContext = false;
  private rollWheelRemainder = 0;
  private rollWheelReset = 0;
  /** 连线/绘制草稿按住的指针：捕获后即使移出画布也能收到 move/up，取消时据此释放 */
  private sketchPointerId: number | null = null;

  constructor(private host: InteractionHost) {}

  /** Esc / 面板退出 / 切场：取消草稿，顺手清掉悬停环与顶部提示条。
   *  不提交任何骨架——取消永远不是「松手在终点上」。 */
  cancelRouteSketch(): void {
    if (!this.host.routeSketch) return;
    this.host.routeSketch = null;
    const id = this.sketchPointerId;
    this.sketchPointerId = null;
    if (id != null) {
      try { this.host.canvas.releasePointerCapture(id); } catch { /* 指针已失效 */ }
    }
    this.setHover(null);
    this.host.setHudMessage(null);
    this.host.invalidate();
  }

  bindEvents() {
    const c = this.host.canvas;

    c.addEventListener("pointerdown", (ev: PointerEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      // 右键按住 = 拖动平移（超过阈值才算拖动）；没移动就抬起由 contextmenu 照旧弹菜单
      if (ev.button === 2) {
        if (this.host.routeAddMode || this.host.stopsPick || this.host.mapPick || this.host.routeSketch) return;
        this.rightPan = { moved: false };
        this.host.dragging = true;
        this.host.moved = false;
        this.host.lastPointer = { x: ev.clientX, y: ev.clientY };
        this.host.dragMode = "pan";
        this.host.draggingPlace = null;
        this.host.dragCoord = null;
        this.host.markerPress(null);
        this.pressScreen = { x: mx, y: my };
        this.markerStartScreen = null;
        this.dragAngle = null;
        try { c.setPointerCapture(ev.pointerId); } catch (e) { /* 合成指针/窗口切换时没有活动 pointer */ }
        return;
      }
      if (ev.button !== 0) return;
      this.suppressContext = false; // 新的一次左键交互，清掉上回右键拖动留下的吞菜单标记
      // 加站模式：这一下只等 pointerup 落站，不拖地图/标点
      if (this.host.routeAddMode) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }
      // 已选中路线时，站点手柄优先于标点本体——手柄就是编辑入口
      const stop = this.host.routeStopHit(mx, my);
      if (stop) {
        ev.preventDefault();
        ev.stopPropagation();
        this.host.beginRouteStopDrag(stop, mx, my);
        try { c.setPointerCapture(ev.pointerId); } catch (e) { /* 合成指针/窗口切换时没有活动 pointer */ }
        return;
      }
      const hit = this.hitTest(mx, my);

      // Alt（或 ⌇ 连线模式）+ 标记 = 连线草稿（从此点拖到另一标记，松开弹新建路线）
      if (hit && (ev.altKey || this.host.connectMode)) {
        ev.preventDefault();
        ev.stopPropagation();
        this.host.connectMode = false;
        this.host.updateStatus(true);
        const studio = routeStudioOf(this.host.plugin.settings);
        stripStaleDrawPreset(studio);
        // 只有本次会话显式选过画笔才进绘制态；旧数据里残留的 activePreset 不劫持 Alt。
        const presetId = activeDrawPreset();
        const drawMode = !!presetId;
        // 起点取命中标记的投影中心，而不是用户按下的那个像素。
        const start = this.host.project(hit);
        this.host.routeSketch = {
          from: hit,
          mouse: null,
          points: drawMode && start.visible !== false ? [{ x: start.x, y: start.y }] : undefined,
          presetId: drawMode ? presetId : undefined,
          drawMode,
        };
        this.sketchPointerId = ev.pointerId;
        // 捕获指针：拖出画布后 move/up 仍然回到画布，不会卡在草稿态等一个收不到的 up。
        try { c.setPointerCapture(ev.pointerId); } catch { /* 合成指针/窗口切换时没有活动 pointer */ }
        this.host.invalidate();
        return;
      }

      // 点画布空白 = 完成一次交互：按设置让浮窗让位（Q2 拍板默认不关，设置里可开）
      if (!hit && this.host.plugin.settings.closeFlywinOnCanvasClick) this.host.dock.closeAllFlywins();

      this.host.dragging = true;
      this.host.moved = false;
      this.host.lastPointer = { x: ev.clientX, y: ev.clientY };
      // 鼠标左键：压在标点上 = 拖标记；空白 = 框选（不再平移）。
      // 触屏 / 手写笔保持原样：单指拖动 = 平移（它们没有右键可用，不能把平移抢走）
      const mouse = ev.pointerType === "mouse";
      this.host.dragMode = hit ? "place" : mouse ? "box" : "pan";
      this.boxStart = !hit && mouse ? { x: mx, y: my } : null;
      this.host.draggingPlace = hit;
      this.host.markerPress(hit);
      this.host.dragCoord = hit ? { lat: hit.gLat, lng: hit.gLng } : null;
      // 拖拽基准：按下点用来算位移方向，标点原位用来定约束线
      this.pressScreen = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      this.markerStartScreen = hit ? this.host.project({ gLng: hit.gLng, gLat: hit.gLat }) : null;
      this.dragAngle = null;
      try { c.setPointerCapture(ev.pointerId); } catch (e) { /* 合成指针/窗口切换时没有活动 pointer */ }
      c.addClass("is-dragging");
    });

    c.addEventListener("pointermove", (ev: PointerEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      if (this.host.routeAddMode) {
        // 加站模式：也让用户看清「这一下会加在哪个标记上」
        this.setHover(this.hitTest(mx, my));
        return;
      }
      if (this.host.isRouteStopDragging()) {
        this.host.moveRouteStop(mx, my);
        return;
      }
      if (this.host.routeSketch) {
        const sk = this.host.routeSketch;
        // 拖线途中：悬停到另一个标记＝「松手就连到这里」
        this.setHover(this.hitTest(mx, my));
        // 球模式：鼠标跑到球面外/背面时不记采样、也不画橡皮筋，避免跨背断线。
        const g = sk.drawMode ? this.host.unproject(mx, my) : null;
        const surf = g ? this.host.project({ gLng: g.lng, gLat: g.lat }) : null;
        sk.mouse = surf && surf.visible !== false ? { x: surf.x, y: surf.y } : null;
        if (sk.drawMode && sk.points && sk.mouse) {
          const preset = presetOf(routeStudioOf(this.host.plugin.settings), sk.presetId);
          const last = sk.points[sk.points.length - 1];
          if (Math.hypot(sk.mouse.x - last.x, sk.mouse.y - last.y) >= preset.spacing) sk.points.push(sk.mouse);
        }
        this.host.invalidate();
        return;
      }

      if (!this.host.dragging) {
        // 悬停在标记上时给个抓手提示 + 标点预览卡（frontmatter `预览: 悬停`）
        const over = this.hitTest(mx, my);
        c.toggleClass("is-over-marker", !!over);
        // T3：光标随当前语义变——连线/选点模式是准星，普通浏览是抓手（CSS 里）
        c.toggleClass("is-crosshair", !!(this.host.connectMode || this.host.stopsPick || this.host.mapPick));
        // 悬停一律记录：连线/点选模式要画候选环，浏览态要喂名字与反馈环。
        // 预览卡只在非连线模式弹（否则压住标记）。
        const picking = this.host.connectMode || this.host.stopsPick;
        this.setHover(over);
        this.updateCard(picking ? null : over);
        return;
      }

      const dx = ev.clientX - this.host.lastPointer.x;
      const dy = ev.clientY - this.host.lastPointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) this.host.moved = true;
      if (this.host.moved) this.host.interactions++;
      this.host.lastPointer = { x: ev.clientX, y: ev.clientY };
      if (this.rightPan) this.rightPan.moved = this.host.moved;

      // 左键框选：只画选框，地图不动
      if (this.host.dragMode === "box") {
        if (this.host.moved) this.paintBox(mx, my);
        return;
      }

      if (this.host.dragMode === "place" && this.host.draggingPlace) {
        // 拖标记：只改临时坐标，松手才写库。
        //
        // 位置 = 标点原位 + 鼠标位移（抓取偏移全程不变）。这样按下那一刻标记不动，
        // 拖起来是「贴着手指走」，不会像「对准鼠标」那样先跳一下。
        // Shift = 把位移的副轴分量抹掉 → 标记沿**自己的**水平/垂直方向走，
        // 真正的直线移动，而不是吸附到过鼠标起点的十字线。
        const m = this.markerStartScreen;
        const press = this.pressScreen;
        let tx = mx;
        let ty = my;
        let angle: RayAngle = null;

        if (m && press) {
          const dx = mx - press.x;
          const dy = my - press.y;
          if (ev.shiftKey) {
            // constrainToRay 的 origin 传 (0,0)：这时它返回的就是「约束后的位移」。
            // 射线从**标点原位**出发，角度吸附 8 向后本次拖拽内不再变——
            // 想换方向就松开 Shift 重按，而不是拖到一半被硬切过去。
            const r = constrainToRay({ x: 0, y: 0 }, { x: dx, y: dy }, this.dragAngle, AXIS_DEADZONE);
            this.dragAngle = r.angle;
            angle = r.angle;
            tx = m.x + r.x;
            ty = m.y + r.y;
          } else {
            this.dragAngle = null; // 松开 Shift = 立刻回到自由拖，再按下重新定向
            tx = m.x + dx;
            ty = m.y + dy;
          }
        }

        let p = this.host.unproject(tx, ty);
        if (!p && angle !== null) {
          // 约束后的点落到球面外（贴着球缘拖的时候会发生）：
          // 退回自由拖，绝不能让标记冻在原地
          p = this.host.unproject(mx, my);
          angle = null;
          this.dragAngle = null;
        }
        if (!p) return; // 连自由点都在球外：没有地理意义，忽略这一帧
        this.host.dragCoord = { lat: p.lat, lng: p.lng };
        const lock = angle !== null ? ` · ⇧ ${angleLabel(angle)}` : "";
        this.host.setHudMessage(`${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}${lock} · 松手写回笔记`);
        this.host.invalidate();
        return;
      }

      if (this.host.globeActive) {
        // 球模式拖拽 = 空间轨迹球；orientation 是唯一朝向真源，可自然越极。
        this.host.rotateGlobe(dx, dy);
        this.host.rotating = true;
        this.host.invalidate();
        return;
      }

      const z = Math.round(this.host.zoom);
      const scale = Math.pow(2, this.host.zoom - z);
      const wx = lngToWorldX(this.host.center.lng, z) - dx / scale;
      const wy = latToWorldY(this.host.center.lat, z) - dy / scale;
      // 归一化经度：向东拖过 180° 中心落到 -179°，地图继续而不是撞到边界
      this.host.center = { lng: wrapLng(worldXToLng(wx, z)), lat: worldYToLat(wy, z) };
      this.host.invalidate();
    });

    c.addEventListener("pointerleave", () => this.setHover(null));

    const end = (ev: PointerEvent) => {
      // 右键平移收尾：真拖动过就压掉紧随其后的 contextmenu，没移动则照旧弹菜单
      if (this.rightPan) {
        const panned = this.rightPan.moved;
        this.rightPan = null;
        this.host.dragging = false;
        this.host.moved = false;
        this.host.dragMode = "none";
        this.host.markerPress(null);
        this.host.rotating = false; // 松手那一帧就把一级区/省界/省名补回来
        c.removeClass("is-dragging");
        try {
          c.releasePointerCapture(ev.pointerId);
        } catch (e) {
          /* ignore */
        }
        this.suppressContext = panned && ev.type === "pointerup";
        return;
      }
      if (this.host.routeAddMode) {
        const rect = c.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        // 加站不套用聚合/层级门槛：用户点的是看得见的标记，就应该绑成引用站
        const hit = this.host.routeAddPlaceAt(mx, my);
        this.host.addRouteStopAt(mx, my, hit);
        return;
      }
      if (this.host.isRouteStopDragging()) {
        this.host.endRouteStopDrag();
        try {
          c.releasePointerCapture(ev.pointerId);
        } catch {}
        c.removeClass("is-dragging");
        return;
      }
      this.pressScreen = null; // 拖拽基准只对本次有效，松手即失效
      this.markerStartScreen = null;
      this.dragAngle = null;
      // 连线草稿收线：松手在另一个标记上 → 新建路线（两站已引用填好）
      if (this.host.routeSketch) {
        const rect = c.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        const sk = this.host.routeSketch;
        const from = sk.from;
        const presetId = sk.presetId ?? "smooth";
        const preset = presetOf(routeStudioOf(this.host.plugin.settings), presetId);
        // 绘制态按预设 snapPx 吸附终点；普通 Alt 连线仍用原来的命中半径，语义不变。
        const to = sk.drawMode ? this.host.snapRouteTargetAt(mx, my, preset.snapPx) : this.hitTest(mx, my);
        const cancelled = ev.type === "pointercancel";
        this.host.routeSketch = null;
        this.sketchPointerId = null;
        this.setHover(null);
        this.host.setHudMessage(null);
        try { c.releasePointerCapture(ev.pointerId); } catch { /* 指针已失效 */ }
        this.host.invalidate();
        const hasTarget = !!to && to.id !== from.id;
        if (!canCommitSketch({ cancelled, hasTarget, drawMode: !!sk.drawMode })) return;
        if (this.host.commitRouteSketch) {
          const ok = this.host.commitRouteSketch(from, to!, sk.points ?? [], presetId);
          if (ok) return;
        }
        this.host.propsPanel.openNewRoute([
          { ref: from.title, label: from.label || from.title },
          { ref: to!.title, label: to!.label || to!.title },
        ]);
        return;
      }
      // 点选建线：标记 = 引用站，空白 = 坐标站
      if (this.host.stopsPick) {
        const rect = c.getBoundingClientRect();
        const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
        if (hit) {
          this.host.sketchStops!.push({ ref: hit.title, label: hit.label || hit.title });
        } else {
          const p = this.host.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
          if (p) {
            let lng = p.lng;
            let lat = p.lat;
            if (!this.host.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
            this.host.sketchStops!.push({
              ref: undefined,
              label: `站${this.host.sketchStops!.length + 1}`,
              coord: [lat, lng],
            });
          }
        }
        const n = this.host.mapPickBarEl?.querySelector(".fy-pickbar-n");
        if (n) n.setText(String(this.host.sketchStops!.length));
        return;
      }
      // 地图点选模式（选位置/选站）：单击（没拖动）才触发
      if (this.host.mapPick) {
        const rect = c.getBoundingClientRect();
        const p = this.host.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
        if (p && !this.host.moved) {
          const cb = this.host.mapPick.cb;
          let lng = p.lng;
          let lat = p.lat;
          if (!this.host.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
          this.host.propsPanel.exitMapPick();
          cb(lng, lat);
        }
        return;
      }
      if (!this.host.dragging) return;
      // 左键框选：松手才定选；空框不动现有选区（松手不顺手退选）
      if (this.host.dragMode === "box") {
        const start = this.boxStart;
        this.boxStart = null;
        this.clearBox();
        if (ev.type === "pointerup" && start && this.host.moved) {
          const rect = c.getBoundingClientRect();
          const ids = this.boxIds(start, { x: ev.clientX - rect.left, y: ev.clientY - rect.top });
          if (ids.length) this.host.boxSelect(ids);
        }
      }
      this.host.dragging = false;
      this.host.markerPress(null);
      this.host.rotating = false; // R5.2：松手那一帧就把一级区/省界/省名补回来
      this.host.setHudMessage(null);
      c.removeClass("is-dragging");
      try {
        c.releasePointerCapture(ev.pointerId);
      } catch (e) {
        /* ignore */
      }

      if (this.host.dragMode === "place" && this.host.draggingPlace && this.host.dragCoord && this.host.moved) {
        void this.host.commitPlaceCoord(this.host.draggingPlace, this.host.dragCoord.lat, this.host.dragCoord.lng);
        this.host.dragMode = "none";
        this.host.draggingPlace = null;
        this.host.dragCoord = null;
        return;
      }

      this.host.dragMode = "none";
      this.host.draggingPlace = null;
      this.host.dragCoord = null;
      if (!this.host.moved) this.handleClick(ev);
      // R5.2：松手必重绘一帧——否则画布停在降级帧上，一级区/省界/省名要等
      // 下一次交互才补回来
      this.host.invalidate();
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);

    c.addEventListener("contextmenu", (ev: MouseEvent) => {
      ev.preventDefault();
      // 右键拖动平移后系统补发的那一次菜单：吞掉，别在松手处弹出来
      if (this.suppressContext) {
        this.suppressContext = false;
        return;
      }
      const rect = c.getBoundingClientRect();
      // 右键落在标点上 = 标点菜单（换层 / 建一个含它的新层）；
      // 落在空白处才是地图菜单（在此新建地点 / 复制坐标）
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
      if (hit) {
        this.host.propsPanel.showPlaceMenu(hit, ev);
        return;
      }
      // 右键落在气泡上：这一组的两个入口都在这儿（摊开/收回、缩放到这一组）。
      // 「缩放到这一组」以前是左键点气泡的默认行为，2026-11-02 让位给 spiderfy。
      const bx = ev.clientX - rect.left;
      const by = ev.clientY - rect.top;
      const bubble = this.host.bubbles.find((b) => Math.hypot(b.x - bx, b.y - by) <= b.r + 4);
      if (bubble) {
        const open = this.host.spiderKey === bubble.key;
        const menu = new Menu();
        menu.addItem((i) => i.setTitle(`${bubble.key} · ${bubble.places.length} 个地点`).setDisabled(true));
        menu.addItem((i) =>
          i
            .setTitle(open ? "收起这一组" : "摊开这一组")
            .setIcon(open ? "collapse" : "expand")
            .onClick(() => this.host.toggleSpiderAt(bx, by))
        );
        menu.addItem((i) =>
          i
            .setTitle("缩放到这一组")
            .setIcon("zoom-to-selection")
            .onClick(() => this.host.fitToPlaces(bubble.places))
        );
        menu.showAtMouseEvent(ev);
        return;
      }
      const p = this.host.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
      if (!p) return; // 球模式点在球面外：不给菜单
      // 图片世界直接用平面坐标；真实地理反算回 WGS-84，避免显示火星坐标
      let lat = p.lat;
      let lng = p.lng;
      if (!this.host.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);

      const menu = new Menu();
      menu.addItem((i) =>
        i
          .setTitle("在此新建地点")
          .setIcon(NEW_PLACE_ICON)
          .onClick(() => this.host.openNewPlaceModal(lat, lng))
      );
      menu.addItem((i) =>
        i
          .setTitle("复制坐标")
          .setIcon("clipboard")
          .onClick(() => {
            void navigator.clipboard.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`);
            new Notice("已复制坐标");
          })
      );
      menu.showAtPosition({ x: ev.clientX, y: ev.clientY });
    });

    c.addEventListener(
      "wheel",
      (ev: WheelEvent) => {
        ev.preventDefault();
        if (ev.ctrlKey && this.host.globeActive) {
          const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? Math.max(100, this.host.w / 8) : 1;
          this.rollWheelRemainder += ev.deltaY * unit;
          const steps = Math.trunc(this.rollWheelRemainder / 100);
          if (steps !== 0) {
            this.rollWheelRemainder -= steps * 100;
            this.host.interactions++;
            this.host.rollGlobe(steps < 0 ? 1 : -1, Math.abs(steps) * 10);
          }
          if (this.rollWheelReset) window.clearTimeout(this.rollWheelReset);
          this.rollWheelReset = window.setTimeout(() => {
            this.rollWheelRemainder = 0;
            this.rollWheelReset = 0;
          }, 140);
          return;
        }
        const rect = c.getBoundingClientRect();
        const mx = ev.clientX - rect.left;
        const my = ev.clientY - rect.top;
        const before = this.host.unproject(mx, my);
        const dz = -ev.deltaY * 0.0022;
        this.host.interactions++;
        this.host.zoom = clamp(this.host.zoom + dz, this.host.minZoom, this.host.maxZoom);
        const after = this.host.unproject(mx, my);
        // 光标下的地理点不动：经度偏移走最短差值，跨日界线缩放不会跳一圈
        // （球模式光标在球面外时 before/after 为 null，跳过校正只缩放）
        if (before && after) {
          if (this.host.globeActive) this.host.anchorGlobe(before, after);
          else {
            this.host.center = {
              lng: wrapLng(this.host.center.lng + deltaLng(after.lng, before.lng)),
              lat: this.host.center.lat + (before.lat - after.lat),
            };
          }
        }
        this.host.invalidate();
      },
      { passive: false }
    );

    // 单击画布上的文字素材 = 选中它（出编辑框）；点空白 = 退出选中
    c.addEventListener("click", (ev: MouseEvent) => {
      if (ev.detail >= 2) return;   // 双击由下面接管
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      const id = this.host.textHitAt(mx, my);
      if (id) { this.host.onTextCanvasClick(id, false); return; }
      // 压在标点或路线上不算「点空白」：上面 pointerup 那次 handleClick 已经把选中推给演出台了
      if (this.hitTest(mx, my) || this.host.routeAt(mx, my)) return;
      this.host.onCanvasBlankClick();
    });

    c.addEventListener("dblclick", (ev: MouseEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      // 双击落在文字素材上 = 进打字态，不再当作「放大一档」
      const id = this.host.textHitAt(mx, my);
      if (id) { this.host.onTextCanvasClick(id, true); return; }
      const p = this.host.unproject(mx, my);
      if (!p) return; // 球模式双击在球面外：不飞
      this.host.animateTo(p, clamp(this.host.zoom + 1.4, this.host.minZoom, this.host.maxZoom), 260);
    });
  }

  private hitTest(mx: number, my: number): Place | null {
    // 文字素材画在标点之上：落在文字上就不算点到标点，否则一次点击同时选中两个东西
    if (this.host.textHitAt(mx, my)) return null;
    const places = this.host.visiblePlaces();
    if (this.host.effectiveTier(places) > 0) {
      // 散开态（点过气泡）：成员是真画出来的点，优先按摊开位命中
      return this.host.spiderPlaceAt(mx, my);
    }
    let best: Place | null = null;
    let bestD = Infinity;
    for (const p of places) {
      // 锁定图层不参与拾取（P0 先接上语义，右键菜单在 P1）
      if (this.host.layerOf(p)?.locked || !this.host.markerInteractive(p)) continue;
      const s = this.host.project(p);
      if (s.visible === false) continue; // 球模式背面点不参与拾取
      const d = Math.hypot(s.x - mx, s.y - my);
      const lim = this.host.markerHitRadius(p);
      if (d <= lim && d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** 框选矩形：画在 mapWrap 上（坐标要算画布在容器里的偏移） */
  private paintBox(x: number, y: number) {
    const s = this.boxStart;
    if (!s) return;
    if (!this.boxEl) this.boxEl = this.host.mapWrap.createDiv({ cls: "fy-boxselect" });
    const cr = this.host.canvas.getBoundingClientRect();
    const wr = this.host.mapWrap.getBoundingClientRect();
    const ox = cr.left - wr.left;
    const oy = cr.top - wr.top;
    this.boxEl.style.left = `${ox + Math.min(s.x, x)}px`;
    this.boxEl.style.top = `${oy + Math.min(s.y, y)}px`;
    this.boxEl.style.width = `${Math.abs(x - s.x)}px`;
    this.boxEl.style.height = `${Math.abs(y - s.y)}px`;
  }

  private clearBox() {
    this.boxEl?.remove();
    this.boxEl = null;
  }

  /** 框内标点：与单击同一套可见性门槛——聚合/散开态不选、锁定层与球背面点跳过 */
  private boxIds(a: ScreenPoint, b: ScreenPoint): string[] {
    if (this.host.effectiveTier(this.host.visiblePlaces()) > 0) return [];
    const x0 = Math.min(a.x, b.x);
    const x1 = Math.max(a.x, b.x);
    const y0 = Math.min(a.y, b.y);
    const y1 = Math.max(a.y, b.y);
    const out: string[] = [];
    for (const p of this.host.visiblePlaces()) {
      if (this.host.layerOf(p)?.locked || !this.host.markerInteractive(p)) continue;
      const s = this.host.project(p);
      if (s.visible === false) continue;
      if (s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) out.push(p.id);
    }
    return out;
  }

  private handleClick(ev: PointerEvent) {
    const rect = this.host.canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;

    // 先判气泡：完全重合的点不做 fitToPlaces（零面积包围盒会冲到 zoom 14），
    // 直接弹选择菜单，让用户选得到下面那几个。
    const bubble = this.host.bubbles.find((b) => Math.hypot(b.x - mx, b.y - my) <= b.r + 4);
    if (bubble) {
      // 左键点气泡＝**摊开这一组**（spiderfy）。原来这两条路——重合点弹列表、
      // 否则缩放到这一组——都还留着：摊开之后成员本身就是可点的点，重合的也
      // 被环带分开了；「缩放到这一组」搬到气泡的右键菜单里。
      this.host.toggleSpiderAt(mx, my);
      return;
    }

    // 摊开的成员已经被环带分开了，再走「重合点菜单」等于把 spiderfy 白做
    const spread = this.host.spiderPlaceAt(mx, my);
    if (spread) {
      this.select(spread);
      return;
    }

    const hit = this.hitTest(mx, my);
    if (hit) {
      const stack = this.stackAt(mx, my);
      if (stack.length > 1) {
        this.showStackPicker(stack, ev);
        return;
      }
    }
    if (!hit) {
      const route = this.host.routeAt(mx, my);
      if (route) {
        this.host.selectRouteFromMap(route);
        return;
      }
    }
    if (!hit) this.host.collapseSpider(); // 点空白：把摊开的那一组收回去
    if (!hit && this.pinned) return; // 钉住时点空白不丢预览
    if (!hit && this.host.selectedRoutePath) this.host.clearRouteSelection();
    this.select(hit);
  }

  /** 点到的位置附近有哪些可见标点（屏幕 10px 内）。用于同坐标/紧邻标记的选择。 */
  private stackAt(mx: number, my: number): Place[] {
    const out: Place[] = [];
    for (const p of this.host.visiblePlaces()) {
      if (this.host.layerOf(p)?.locked) continue;
      const s = this.host.project(p);
      if (s.visible === false) continue;
      if (Math.hypot(s.x - mx, s.y - my) <= 10) out.push(p);
    }
    return out;
  }

  /** 同坐标点多于一个时弹一个小列表：地图点击只能取最近一个，不列出来另外几个永远点不到。 */
  private showStackPicker(places: Place[], ev: MouseEvent) {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle(`${places.length} 个地点重合`).setDisabled(true));
    for (const p of places) {
      menu.addItem((i) =>
        i
          .setTitle(`${p.label || p.title}${p.layer ? ` · ${p.layer}` : ""}`)
          .setIcon("map-pin")
          .onClick(() => {
            this.select(p);
          })
      );
    }
    menu.showAtMouseEvent(ev);
  }

  // ---------- 标点预览卡（frontmatter `预览:` / `预览层级:`）----------
  /** 贴在标记上方的一张卡：标题 + 层级/年代 + 笔记开头。
   *  触发：`预览: 悬停` 鼠标压上去；`预览: 常显` 选中后一直挂着。
   *  门槛：`预览层级` 决定缩放到哪一级才显示（国 4 / 省 6.6 / 市 9）。 */
  private previewZoomOk(p: Place): boolean {
    const need = p.previewTier === "国" ? 4 : p.previewTier === "市" ? 9 : 6.6;
    return this.host.zoom >= need;
  }

  /** 连线/点选模式下的候选标记（画布环 + 顶部提示）；同 id 不重复触发重绘 */
  private setHover(p: Place | null) {
    const cur = this.host.hoverPlace;
    if ((cur?.id ?? null) === (p?.id ?? null)) return;
    this.host.hoverPlace = p;
    this.host.markerHover(p);
    this.host.invalidate();
  }

  /** 谁该显示：悬停优先级最高，其次是「常显」且正被选中的那个 */
  updateCard(hovered: Place | null) {
    const pinned =
      this.host.selected && this.host.selected.preview === "always" && this.previewZoomOk(this.host.selected)
        ? this.host.selected
        : null;
    const target = hovered && hovered.preview === "hover" && this.previewZoomOk(hovered) ? hovered : pinned;
    if (target) this.showCard(target);
    else this.hideCard();
  }

  private showCard(p: Place) {
    const el = this.ensureCard();
    const year = this.host.year;
    const name = textAtYear(p.nameChronicle, year, p.label || p.title);
    const changed =
      this.mcardPlace?.path !== p.path || this.mcardPlace?.label !== p.label || this.mcardYear !== year;
    this.mcardPlace = p;
    this.mcardYear = year;
    el.removeClass("is-hidden");
    if (changed) {
      el.empty();
      el.createDiv({ cls: "fy-mcard-title", text: name });
      const meta = el.createDiv({ cls: "fy-mcard-meta" });
      if (p.layer) meta.createSpan({ cls: "fy-mcard-layer", text: p.layer });
      if (p.hierarchy) meta.createSpan({ text: p.hierarchy });
      const span = formatSpan(p);
      if (span) meta.createSpan({ cls: "fy-mcard-span", text: span });
      const src = this.sourceAt(p, year);
      if (src) el.createDiv({ cls: "fy-mcard-src", text: `出处：${src}` });
      const body = el.createDiv({ cls: "fy-mcard-body", text: "…" });
      void this.loadExcerpt(p).then((ex) => {
        if (this.mcardPlace?.path !== p.path) return;
        if (ex.image) {
          const img = el.createEl("img", { cls: "fy-mcard-img", attr: { src: ex.image, alt: "" } });
          img.onerror = () => img.remove();
          el.insertBefore(img, body);
        }
        if (ex.text) body.setText(ex.text);
        else if (ex.image) body.remove();
        else body.setText("（这篇笔记没有正文）");
        this.syncCardPosition();
      });
    }
    this.syncCardPosition();
  }

  /** 悬停卡出处：按当前年份取，没写出处沿革就用顶层 `出处:` / `来源:` */
  private sourceAt(p: Place, year: number | null): string {
    const file = p.path ? this.host.app.vault.getAbstractFileByPath(p.path) : null;
    const fm = file instanceof TFile ? this.host.app.metadataCache.getFileCache(file)?.frontmatter : null;
    const v = fm?.["出处"] ?? fm?.["来源"];
    const fallback = Array.isArray(v) ? v.map((x) => String(x)).join("、") : String(v ?? "").trim();
    return p.sourceChronicle ? textAtYear(p.sourceChronicle, year, fallback) : fallback;
  }

  private hideCard() {
    this.mcardPlace = null;
    this.mcardYear = null;
    this.mcardEl?.addClass("is-hidden");
  }

  /** 每帧重贴：先试上方，再试下 / 右 / 左，取第一个完全放得下的方向；
   *  四向都放不下就取溢出最小的那一向，最后整体夹进视口。 */
  syncCardPosition() {
    const el = this.mcardEl;
    const p = this.mcardPlace;
    if (!el || !p || el.hasClass("is-hidden")) return;
    const s = this.host.project(p);
    if (!s || s.visible === false) {
      el.addClass("is-hidden");
      return;
    }
    const w = el.offsetWidth || 232;
    const h = el.offsetHeight || 80;
    const W = this.host.w;
    const H = this.host.h;
    const M = 8; // 卡片与画布边缘的最小留白
    const GAP = 14; // 卡片与标记的间距
    const cands = [
      { left: s.x - w / 2, top: s.y - h - GAP }, // 上（默认）
      { left: s.x - w / 2, top: s.y + GAP + 2 }, // 下
      { left: s.x + GAP, top: s.y - h / 2 }, // 右
      { left: s.x - w - GAP, top: s.y - h / 2 }, // 左
    ];
    let best = cands[0];
    let bestOverflow = Infinity;
    for (const c of cands) {
      const ox = Math.max(0, M - c.left) + Math.max(0, c.left + w - (W - M));
      const oy = Math.max(0, M - c.top) + Math.max(0, c.top + h - (H - M));
      const ov = ox * 2 + oy * 3; // 纵向溢出更伤，权重更高
      if (ov === 0) {
        best = c;
        break;
      }
      if (ov < bestOverflow) {
        bestOverflow = ov;
        best = c;
      }
    }
    const left = clamp(best.left, M, Math.max(M, W - w - M));
    const top = clamp(best.top, M, Math.max(M, H - h - M));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  private ensureCard(): HTMLElement {
    if (!this.mcardEl) this.mcardEl = this.host.mapWrap.createDiv({ cls: "fy-mcard is-hidden" });
    return this.mcardEl;
  }

  /** 笔记开头当摘要 + 首张封面图：剥 frontmatter / 链接语法，取前 160 字。
   *  正文只有 `![[别的笔记]]` 时（这篇笔记本身没字），跟着嵌入走两层 —— 否则卡片会说「没有正文」，
   *  可用户在笔记里明明看得到内容（2026-10-27 混乱图书馆）。
   *  图片同理：笔记自己嵌了图就用第一张；自己没图时，从跟进去的那篇里取。 */
  private async loadExcerpt(p: Place, depth = 0): Promise<{ text: string; image: string | null }> {
    const hit = this.noteExcerpt.get(p.path);
    if (hit != null) return hit;
    let text = "";
    let embeds: string[] = [];
    let image: string | null = null;
    const f = this.host.app.vault.getAbstractFileByPath(p.path);
    if (f instanceof TFile) {
      try {
        const raw = await this.host.app.vault.cachedRead(f);
        ({ text, embeds } = parseExcerptBody(raw));
        image = this.embedImage(embeds, p.path);
      } catch {
        text = "";
      }
    }
    // 自己没有正文：找第一个「能解析成 md 笔记」的嵌入，用它的摘要顶上（最多两层，防环）
    if (!text && depth < 2) {
      for (const link of embeds) {
        if (isImageTarget(link)) continue;
        const dest = this.host.app.metadataCache.getFirstLinkpathDest(link, p.path);
        if (!(dest instanceof TFile) || dest.extension !== "md") continue;
        const sub = await this.loadExcerpt({ path: dest.path } as Place, depth + 1);
        if (!text && sub.text) text = sub.text;
        if (!image && sub.image) image = sub.image;
        if (text) break;
      }
    }
    const out = { text, image };
    this.noteExcerpt.set(p.path, out);
    return out;
  }

  /** 嵌入列表里第一张解析得到的图片 → 可直接塞进 <img src> 的 URL */
  private embedImage(embeds: string[], sourcePath: string): string | null {
    for (const link of embeds) {
      if (!isImageTarget(link)) continue;
      const dest =
        this.host.app.metadataCache.getFirstLinkpathDest(link, sourcePath) ??
        this.host.app.vault.getAbstractFileByPath(link);
      if (dest instanceof TFile) return this.host.app.vault.getResourcePath(dest);
    }
    return null;
  }

  select(p: Place | null, opts?: { fromPanel?: boolean }) {
    this.host.selected = p;
    this.host.invalidate();
    this.host.updateStatus();
    this.updateCard(null);
    // 共享选中：点中一个标点 → 图层页展开到它那一行、属性页切到标点模式。
    // 点空白（p=null）不清分组选中——PS 里选着图层点画布空白，图层不会掉。
    if (p) {
      const l = this.host.layerOf(p);
      this.host.selectedRoutePath = null;
      this.host.updateStatus(true);
      this.host.selectedLayerId = l?.id ?? null;
      // 面板里单击 = 只选中：行高亮由面板原地更新，不重建 DOM
      // （重建会吃掉同一行的双击改名 / 双击聚焦）。
      if (!opts?.fromPanel) this.host.panel.revealPlaceRow(p, l?.id ?? null);
      this.host.refreshTracks();
      // 先让演出台跟上，再刷属性面板：面板里那段演出检视要按新选中画
      this.host.onMapPlaceSelect(p);
    } else {
      this.host.panel.clearItemSelection();
      // 退选只换属性面板内容，不替用户换工具坞页签（refreshToolBody 不动 slot.active）
      this.host.dock.refreshToolBody("props");
      return;
    }
    this.host.dock.refreshToolBody("props");
  }

  /** 选中一个分组：地图 / 分组 / 路线 / 属性 / 轨道 五处一起走 */
  focusLayerId(id: string | null) {
    // 面板主体换成层：标点退选（属性页回图层样式，画布也不留选中环）
    if (this.host.selected) {
      this.host.selected = null;
      this.updateCard(null);
      this.host.invalidate();
    }
    this.host.selectedLayerId = id;
    this.host.selectedRoutePath = null;
    this.host.focusLayerScroll = true;
    this.host.updateStatus(true);
    this.host.panel.renderLayers();
    this.host.dock.refreshToolBody("props");
    this.host.dock.refreshToolBody("routes");
    this.host.refreshTracks();
  }

  /** 选中一条路线：顺带选中它挂靠的组。
   *  opts.fromPanel=true：面板里单击行，不重建面板 DOM（保留行内双击）。 */
  focusRoutePath(r: FangyuRoute, opts?: { fromPanel?: boolean }) {
    if (this.host.selected) {
      this.host.selected = null;
      this.updateCard(null);
      this.host.invalidate();
    }
    this.host.selectedRoutePath = r.path;
    this.host.onMapRouteSelect(r);
    const gl = this.host.plugin.settings.layers.find((l) => l.name === r.layer);
    this.host.selectedLayerId = gl?.id ?? null;
    this.host.focusLayerScroll = true;
    this.host.updateStatus(true);
    if (!opts?.fromPanel) this.host.panel.renderLayers();
    this.host.dock.refreshToolBody("props");
    this.host.refreshTracks();
  }

  /** 逐个浏览：飞到下一个地点并选中 */
  flyNext(): string | null {
    const places = this.host.visiblePlaces();
    if (places.length === 0) return null;
    this.cursor = (this.cursor + 1) % places.length;
    const p = places[this.cursor];
    this.host.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(11.5, this.host.zoom), 460);
    this.select(p);
    return p.label || p.title;
  }

  /** 预览面板的空态（面板没打开时 previewEl 未挂载，直接跳过） */
  renderPreviewEmpty() {
    if (!this.host.previewEl) return;
    this.host.previewEl.empty();
    this.host.previewEl.createDiv({ cls: "fy-muted", text: "点击地图上的点，这里显示详情" });
  }

  async renderPreview(p: Place) {
    const el = this.host.previewEl;
    if (!el) return;
    el.empty();

    const head = el.createDiv({ cls: "fy-preview-head" });
    const dot = head.createDiv({ cls: "fy-dot" });
    dot.style.background = this.host.colorOf(p.layer);
    head.createSpan({ cls: "fy-preview-title", text: p.label || p.title });

    const chips = el.createDiv({ cls: "fy-chips" });
    chips.createSpan({ cls: "fy-chip", text: p.layer });
    if (p.label && p.label !== p.title) chips.createSpan({ cls: "fy-chip", text: `来自《${p.title}》` });
    if (p.hierarchy) chips.createSpan({ cls: "fy-chip", text: p.hierarchy });
    if (p.start != null) {
      chips.createSpan({ cls: "fy-chip", text: formatSpan(p) });
    }
    chips.createSpan({ cls: "fy-chip fy-chip-mono", text: `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}` });
    if (p.crs === "gcj02") chips.createSpan({ cls: "fy-chip", text: "GCJ-02" });
    if (this.host.year != null) {
      const alive = this.host.aliveAt(p, this.host.year);
      chips.createSpan({
        cls: alive ? "fy-chip fy-chip-ok" : "fy-chip fy-chip-dim",
        text: alive ? `${this.host.yearText(this.host.year)}时存在` : `${this.host.yearText(this.host.year)}时尚不存在`,
      });
    }

    const body = el.createDiv({ cls: "fy-preview-body markdown-rendered" });
    const file = this.host.app.vault.getAbstractFileByPath(p.path);
    if (file instanceof TFile) {
      const raw = await this.host.app.vault.cachedRead(file);
      const text = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
      await MarkdownRenderer.render(this.host.app, text, body, p.path, this.host.component);
    }

    const actions = el.createDiv({ cls: "fy-preview-actions" });
    const open = actions.createEl("button", { cls: "fy-btn", text: "打开笔记" });
    open.onclick = () => {
      if (file instanceof TFile) void this.host.app.workspace.getLeaf(true).openFile(file);
    };
    const focus = actions.createEl("button", { cls: "fy-btn", text: "居中" });
    focus.onclick = () => this.host.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.host.zoom, 11), 320);
    const pin = actions.createEl("button", {
      cls: this.pinned ? "fy-btn is-active" : "fy-btn",
      text: this.pinned ? "已钉住" : "钉住",
    });
    pin.onclick = () => {
      this.pinned = !this.pinned;
      pin.setText(this.pinned ? "已钉住" : "钉住");
      pin.toggleClass("is-active", this.pinned);
    };
  }
}
