import { Menu, Notice, setIcon, TFile } from "obsidian";
import type { App } from "obsidian";
import { patchNote, stripOnePlace } from "../write/noteWrite";
import { FangyuRoute, Place, PlaceStyle, routeStopSlots } from "../index/placeIndex";
import { DockLayer } from "../settings";
import { layerMatches } from "../map/layers";
import { iconLabel, iconNamesAll } from "../map/icons";
import { MARKER_BASE, mergeStack } from "../map/stack";
import { IconPickerModal } from "./iconPickerModal";
import { makeSearchField, stepHits, type SearchField } from "./searchField";
import { ensureScrollRail, syncScrollRail } from "./scrollRail";
import type { SketchStop } from "./newRouteModal";
import type FangyuPlugin from "../main";
import type { ToolDock } from "./toolDock";
import { NEW_PLACE_ICON } from "./newPlaceIcon";
import {
  cloneStudio, replaceStudio, routeStudioOf, studioForSave,
} from "../show/routeStudioModel";
import { detachSkeletonsAtPlace, type DetachAnchor } from "../show/routeDetach";
import { animKey, routeMaterialKeysOf, skeletonKey, skinKey } from "../show/routeMaterials";

/** 城市级缩放：与「视角：市」命令同一档（main.ts L519）。单击行成员至少拉到这一档。 */
const CITY_ZOOM = 10.4;

/** 图层面板：栈行、多选、拖拽排序/改归属、行内改名、层过滤、底部图标条。
 *  选区与编辑落盘仍由视图的 StyleBarCtx / 撤销栈承担，本类只管面板 DOM 与交互编排。 */
export interface LayerPanelHost {
  addLayer(cb?: (layer: DockLayer) => void): void;
  addLayerWithMembers(paths: string[]): void;
  afterLayerMembershipChange(): void;
  animateTo(center: { lng: number; lat: number }, zoom: number, ms: number): void;
  app: App;
  colorOfPlace(p: Place): string;
  createPlaceInLayer(id: string): void;
  /** 熄灭当前演出：与状态栏「退出演出」同一条路径，图层面板横幅按钮用 */
  exitShow(): void;
  dock: ToolDock;
  enterConnectMode(): void;
  fitToPlaces(places: Place[], animate?: boolean): void;
  focusLayerId(id: string | null): void;
  /** 临时悬停隔离：只影响渲染，不写设置、不改数据 */
  hoverLayer(id: string | null): void;
  focusLayerScroll: boolean;
  importPlacesToLayer(id: string): void;
  invalidate(): void;
  layerOf(p: Place): DockLayer | null;
  layersBarEl: HTMLElement;
  layersEl: HTMLElement;
  layersTopEl: HTMLElement;
  /** 调整站序：from/to 都是**原文停靠序号**（srcIndex），缺失站也占一行 */
  moveStop(path: string, from: number, to: number): void;
  deleteRoute(route: FangyuRoute): Promise<boolean>;
  openNewIcon(initialName: string, done: (id: string) => void, onCancel?: () => void): void;
  panelSelIds: Set<string>;
  placeLayer: Map<string, string>;
  playRoute(path: string): void;
  plugin: FangyuPlugin;
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  refreshLayerIndex(): void;
  renameLayerInline(id: string): void;
  restoreSettingsSnap(snap: string): void;
  routeColor(r: FangyuRoute): string;
  routePlay: { path: string; progress: number; raf: number; last: number; dur: number } | null;
  routesForDraw(list: FangyuRoute[]): FangyuRoute[];
  routesInGroup(name: string): FangyuRoute[];
  segSel: { path: string; idx: number } | null;
  select(p: Place | null, opts?: { fromPanel?: boolean }): void;
  /** 地图点线 / 图层点行共用的路线选中路径 */
  selectRouteFromMap(r: FangyuRoute, opts?: { fromPanel?: boolean }): void;
  /** 图层页选中了一个标点：演出台那份选中跟着走（全局只有一份，最后点到的那个） */
  onMapPlaceSelect(p: Place): void;
  selected: Place | null;
  selectedLayerId: string | null;
  selectedRoutePath: string | null;
  settingsSnap(): string;
  soloItemId: string | null;
  stopLegacyPlay(): void;
  updateCard(p: Place | null): void;
  updateStatus(force?: boolean): void;
  writeRaw(path: string, raw: string): Promise<void>;
  writeRouteField(path: string, keys: string[], value: string | null, label?: string): Promise<void>;
  zoom: number;
}

export class LayerPanel {
  /** 栈视图正在拖动的行（批③b）：跨组落点会改归属；多选拖动时 ids = 整个选集 */
  private dragRow: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] } | null = null;
  /** 正在行内改名的项（双击进入；place=改笔记名 / route=改「名称」字段） */
  private editingRowId: string | null = null;
  /** 三级展开（16 号点子）：展开的路线（路线行 caret 点开 → 站点/线段交替） */
  private openRouteIds = new Set<string>();
  /** 多选锚点：Shift 范围选的起点 */
  private panelAnchorId: string | null = null;

  /** 底部图标条上的「聚焦」按钮（选中才有焦可聚） */
  private focusBtn: HTMLButtonElement | null = null;
  /** 只看此层：当前 solo 的图层 id（P1 面板用） */
  private soloLayer: string | null = null;

  /** 图层搜索词（会话内，不落盘；只切行的 display，不重建 DOM） */
  private layerFilter = "";
  /** 搜索框组件（每次 renderLayers 重建，重渲染后按 layerFilter 回填） */
  private layerSearch: SearchField | null = null;
  /** ↑↓ 当前停在第几个命中（0 基） */
  private layerHitPos = 0;
  /** 「没有匹配的图层」提示（搜索过滤为空时显示） */
  private layersNoMatchEl?: HTMLElement;
  /** 正在拖的图层 id（HTML5 拖拽排序） */
  private dragLayerId: string | null = null;
  /** 展开内容清单的层 */
  private openLayerIds = new Set<string>();
  /** 正在行内改名的层（renderLayers 渲染成 input，全选待输入——PS 式） */
  editingLayerId: string | null = null;

  dragStopIdx: number | null = null;


  constructor(private host: LayerPanelHost) {}

  /** 点亮演出期间为真：显隐 / 眼睛 / 单独查看 / 不透明度 / 拖拽排序一律让位给演出 */
  private taken = false;

  renderLayers() {    if (!this.host.layersEl) return;
    // 每次重建都先撤掉临时隔离：旧行被移除时 mouseleave 不一定还会来
    this.host.hoverLayer(null);
    this.host.layersEl.empty();
    this.host.layersTopEl?.empty();
    this.host.layersBarEl?.empty();
    // 顶部属性条 = PS 的「混合模式 + 不透明度」；底部图标条 = PS 的 fx/新建/删除。
    // 两条都不在滚动区里（.fy-layers 只滚层列表），所以单独渲染
    this.renderLayersTop();
    this.host.refreshLayerIndex();
    const s = this.host.plugin.settings;
    // 演出接管：面板显示的是用户自己那套（没被改写），只是暂时不生效，熄灭即还原
    this.taken = !!(s.activeScene || "");
    this.host.layersEl.toggleClass("is-taken", this.taken);
    this.host.layersTopEl?.toggleClass("is-taken", this.taken);
    if (this.taken) {
      const nm = this.host.plugin.index.sceneNotes.find((n) => n.path === s.activeScene)?.name
        || String(s.activeScene).split("/").pop()?.replace(/\.md$/i, "") || "";
      const takenBar = this.host.layersEl.createDiv({ cls: "fy-layers-taken" });
      takenBar.createSpan({ cls: "fy-layers-taken-label", text: `画面由《${nm}》接管` });
      const offBtn = takenBar.createEl("button", {
        cls: "fy-btn fy-btn-mini",
        text: "熄灭",
        title: "熄灭演出，回到图层面板自己的显示状态",
        attr: { "aria-label": "熄灭演出，回到图层面板自己的显示状态" },
      });
      offBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.host.exitShow();
      });
    }
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    // 每层点数
    const counts = new Map<string, number>();
    for (const id of this.host.placeLayer.values()) counts.set(id, (counts.get(id) || 0) + 1);
    // 面板上显示的「条数」按**笔记路径**去重：成员表里的笔记通常同时也是地点，
    // 原来 members.length + places.length 会把同一篇算两遍（25 个战事显示成 50）
    const layerCount = new Map<string, number>();
    const seenPath = new Map<string, Set<string>>();
    const addPath = (lid: string, path: string) => {
      let set = seenPath.get(lid);
      if (!set) {
        set = new Set();
        seenPath.set(lid, set);
      }
      if (set.has(path)) return;
      set.add(path);
      layerCount.set(lid, (layerCount.get(lid) || 0) + 1);
    };
    for (const p of this.host.plugin.index.places) {
      const lid = this.host.placeLayer.get(p.id);
      if (lid) addPath(lid, p.path);
    }
    // 成员里只算**库里有坐标**的那些：没有坐标的成员笔记上不了图，前端不列也不计数
    // （它们仍然留在 settings.members 里，属于后端数据/待恢复状态，不占用户视线 —— 2026-10-27 用户要求）
    const placePathSet = new Set(this.host.plugin.index.places.map((p) => p.path));
    for (const l of layers) for (const m of l.members ?? []) if (placePathSet.has(m)) addPath(l.id, m);
    const unowned = this.host.plugin.index.places.filter((p) => !this.host.placeLayer.has(p.id)).length;

    if (layers.length === 0 && unowned === 0) {
      this.host.layersEl.createDiv({ cls: "fy-muted", text: "还没有图层——点左下 ＋ 新建一个（像 PS 一样自建，类型不再自动成层）" });
    }

    for (const l of layers) {
      const row = this.host.layersEl.createDiv({ cls: "fy-layer-row" });      row.dataset.name = l.name.toLowerCase();
      row.tabIndex = 0;
      row.setAttribute("role", "button");
      row.setAttribute("aria-label", `图层：${l.name}`);
      row.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        ev.stopPropagation();
        this.focusLayerRow(l.id);
      });
      row.toggleClass("is-off", l.hidden);
      // 悬停隔离：只把这一层留在正常亮度，松开即恢复；隐藏层不参与
      row.addEventListener("mouseenter", () => {
        if (!l.hidden) this.host.hoverLayer(l.id);
      });
      row.addEventListener("mouseleave", () => this.host.hoverLayer(null));
      // 拖拽排序（PS L1）：层序 = 绘制优先级（B1 上层优先），所以这是有语义的操作
      row.draggable = true;
      row.ondragstart = (ev) => {
        // 接管期间叠放顺序由 `轨道:` 说了算，面板不再接受拖排
        if (this.taken) { ev.preventDefault(); return; }
        this.dragLayerId = l.id;
        ev.dataTransfer?.setData("text/plain", l.id);
        if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
        row.addClass("is-dragging");
      };
      row.ondragend = () => {
        row.removeClass("is-dragging");
        this.clearDropMarks();
      };
      row.ondragover = (ev) => {
        // 行拖（批③b）优先：落进组顶 = 改归属 + 进栈顶
        if (this.dragRow) {
          if (this.dragRow.layerName !== l.name) {
            ev.preventDefault();
            this.clearDropMarks();
            row.addClass("is-drop-before");
          }
          return;
        }
        if (!this.dragLayerId || this.dragLayerId === l.id) return;
        ev.preventDefault();
        const r = row.getBoundingClientRect();
        const after = ev.clientY - r.top > r.height / 2;
        this.clearDropMarks();
        row.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const dragRow = this.dragRow;
        const dragId = this.dragLayerId;
        this.clearDropMarks();
        if (dragRow) {
          this.dropRowIntoGroup(dragRow, l.name);
          return;
        }
        if (!dragId || dragId === l.id) return;
        const r = row.getBoundingClientRect();
        this.moveLayer(dragId, l.id, ev.clientY - r.top > r.height / 2);
      };
      row.toggleClass("is-sel", this.host.selectedLayerId === l.id);
      // 双击行空白 = 取景到组内容；双击**名字** = 改名（名字自己的 ondblclick）
      row.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest("button, .fy-layer-caret, .fy-layer-name, .fy-layer-name-input")) return;
        const pts = [
          ...this.host.plugin.index.places
            .filter((pp) => this.host.placeLayer.get(pp.id) === l.id)
            .map((pp) => ({ gLat: pp.gLat, gLng: pp.gLng })),
          ...this.host.routesInGroup(l.name).flatMap((r) => r.stops),
        ];
        if (pts.length) this.host.fitToPlaces(pts as any);
      };
      const main = row.createDiv({ cls: "fy-layer-main" });

      // C 方案：**序号就是开关**——实心 = 出图，空心 = 撤版。
      // 文件夹不再用「眼睛」：眼睛是条目级的语义（单条显隐），两级混用会被读成同一件事
      // （2026-10-27 用户：文件夹不能跟夹内条目共用眼睛）。序号文字由 decorateRows 填。
      const plate = main.createEl("button", { cls: "fy-layer-plate" + (l.hidden ? " is-off" : "") });
      plate.title = l.hidden ? "已撤版：点一下重新出图" : "出图中：点一下撤版";
      plate.onclick = (ev) => {
        ev.stopPropagation();
        this.soloLayer = null;
        l.hidden = !l.hidden;
        void this.host.plugin.saveSettings();
        this.renderLayers();
        this.host.invalidate();
      };

      // 缩略图（PS 式）：小方块里画这层真实的形状+颜色+大小——纯色点看不出形状
      main.appendChild(this.layerThumb(l));
      // 图标右侧的「名字 / 程度条」两行容器：两行都待在这一列里，
      // 行高仍由图标（48px）决定，图标的上下留白才是各 1px（2026-10-27 用户指出被下压）
      const body = main.createDiv({ cls: "fy-layer-body" });

      // 行内改名（PS 式）：新建即编辑、右键重命名、F2——input 全选，Enter/点外部提交
      if (this.editingLayerId === l.id) {
        const input = main.createEl("input", { cls: "fy-layer-name-input", attr: { type: "text" } });
        input.value = l.name;
        const commit = async (restore: boolean) => {
          const oldName = l.name;
          if (!restore) {
            const nv = input.value.trim();
            if (nv && nv !== l.name) {
              // 重名追加序号，避免两层同名把路线挂靠搞混
              const names = new Set(this.host.plugin.settings.layers.filter((x) => x.id !== l.id).map((x) => x.name));
              l.name = names.has(nv) ? `${nv} 2` : nv;
            }
          }
          this.editingLayerId = null;
          void this.host.plugin.saveSettings();
          // 挂靠跟名：层改名后，挂靠在旧名上的路线笔记一起改写
          if (l.name !== oldName) {
            const attached = this.host.plugin.index.routes.filter((r) => r.layer === oldName);
            const before = this.host.settingsSnap();
            const raws: Record<string, string> = {};
            for (const r of attached) {
              const f = this.host.app.vault.getAbstractFileByPath(r.path);
              if (f instanceof TFile) raws[r.path] = await this.host.app.vault.read(f);
            }
            await this.writeRouteFields(attached.map((r) => r.path), ["挂靠", "layer"], l.name, `重命名图层 → ${l.name}`);
            const after = this.host.settingsSnap();
            this.host.pushOp(
              `重命名图层 → ${l.name}`,
              async () => {
                this.host.restoreSettingsSnap(before);
                for (const p of Object.keys(raws)) await this.host.writeRaw(p, raws[p]);
              },
              async () => {
                this.host.restoreSettingsSnap(after);
                await this.writeRouteFields(attached.map((r) => r.path), ["挂靠", "layer"], l.name, `重命名图层 → ${l.name}`);
              }
            );
          }
          this.renderLayers();
          this.host.dock!.refreshToolBody("props");
          this.host.invalidate();
        };
        input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        input.addEventListener("click", (ev) => ev.stopPropagation());
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") commit(false);
          else if (ev.key === "Escape") commit(true);
        });
        // blur 提交延迟一帧挂：focus() 在窗口刚激活/程序化渲染时会抖出一次假 blur
        setTimeout(() => {
          input.addEventListener("blur", () => {
            if (this.editingLayerId === l.id) commit(false);
          });
          input.focus();
          input.select();
        }, 0);
      } else {
        const name = body.createSpan({ cls: "fy-layer-name", text: l.name });
        name.title = "单击选中本层；双击名字改名；双击行空白取景到图层内容；右键更多操作";
        // 双击名字 = 直接进入改名（PS 式：双击名字改的是名字，不是打开属性）
        name.ondblclick = (ev) => {
          ev.stopPropagation();
          this.editingLayerId = l.id;
          this.renderLayers();
        };
      }
      const memberN = layerCount.get(l.id) || 0;
      // B 方案：数字做成「贴」跟在名字后面（卡头一行），不再放到第二行
      main.createSpan({ cls: "fy-layer-count", text: String(memberN) });
      const staleN = (l.members ?? []).filter((m) => !this.host.plugin.app.vault.getAbstractFileByPath(m)).length;
      if (staleN) {
        const badge = main.createSpan({ cls: "fy-layer-count", text: `失效 ${staleN}` });
        badge.style.color = "var(--text-error)";
        badge.title = "成员表里有路径对应的文件已改名或删除；展开本层可逐条清理";
      }
      // 尾部按钮槽：定宽，这样「条 + 数」的右端在每一行都落在同一条竖线上
      // （不包的话，有展开按钮的行比没有的窄 20px，一眼就看出不齐）
      const tail = main.createDiv({ cls: "fy-layer-tail" });
      // 角色徽标从行上拿掉了（2026-10-24 用户反馈太杂）：层行保持 PS 式干净
      // —— 眼睛/色点/名字/计数。角色在展开区（双击名字）设置，智能/成员状态
      // 通过右键菜单与展开区管理
      // 锁定（PS 行右那把锁）：点一下切换。锁定层不参与拾取与拖动
      const lockBtn = tail.createEl("button", {
        cls: "fy-icon-btn fy-layer-lockbtn" + (l.locked ? " is-on" : ""),
      });
      setIcon(lockBtn, l.locked ? "lock" : "unlock");
      lockBtn.title = l.locked ? "已锁定：不可选中、不可拖动（点击解锁）" : "锁定此图层（锁定后不参与拾取/拖动）";
      lockBtn.onclick = (ev) => {
        ev.stopPropagation();
        this.toggleLayerLock(l);
      };

      const solo = tail.createEl("button", { cls: "fy-solo fy-icon-btn" });
      setIcon(solo, "crosshair");
      solo.toggleClass("is-active", this.soloLayer === l.id);
      solo.title = this.soloLayer === l.id ? "退出只看此层" : "只看此层";
      solo.onclick = (ev) => {
        ev.stopPropagation();
        this.toggleSoloLayer(l);
      };

      // 层内容开关：展开显示层内标点与挂靠路线（点击飞行选中）。
      // 原来是文本 ▸/▾（10px，小到看不清），换成 lucide chevron 图标按钮
      // 层内容开关。空层也渲染（只 visibility:hidden 占位）——
      // 尾部少一个 20px 按钮的话，各行右对齐的「条 + 数」会错开一截
      const hasContent = (counts.get(l.id) || 0) > 0 || l.members?.length || this.host.plugin.index.routes.some((r) => r.layer === l.name);
      {
        const isOpen = this.openLayerIds.has(l.id);
        const caret = this.makeCaret(tail, isOpen, isOpen ? "收起层内容（标点 / 路线）" : "展开层内容（标点 / 路线）",
          () => this.toggleLayerOpenState(l));
        if (!hasContent) caret.classList.add("is-void");
      }
      // 窄宽（面板 <220）时缩略图与尾部三按钮让位，动作全收进这一枚 ⋯。
      // 宽版靠 CSS 隐藏、不是不渲染：这样行结构只有一套，动作实现也只有一套
      //（三个 toggle* 方法被按钮与菜单共用）。右键菜单仍走原那份，不并进来。
      const more = main.createEl("button", { cls: "fy-icon-btn fy-layer-menu", text: "⋯" });
      more.title = "锁定 / 只看此层 / 层内容";
      more.setAttribute("aria-label", `更多操作：${l.name}`);
      more.onclick = (ev) => {
        ev.stopPropagation();
        this.host.selectedLayerId = l.id;
        this.renderLayers();
        const open = this.openLayerIds.has(l.id);
        new Menu()
          .addItem((mi) =>
            mi
              .setTitle(l.locked ? "解锁本层（可拾取 / 可拖动）" : "锁定本层（不参与拾取 / 拖动）")
              .setIcon(l.locked ? "lock-open" : "lock")
              .onClick(() => this.toggleLayerLock(l))
          )
          .addItem((mi) =>
            mi
              .setTitle(this.soloLayer === l.id ? "退出只看此层" : "只看此层")
              .setIcon("crosshair")
              .onClick(() => this.toggleSoloLayer(l))
          )
          .addItem((mi) =>
            mi
              .setTitle(open ? "收起层内容（标点 / 路线）" : "展开层内容（标点 / 路线）")
              .setIcon("chevron-down")
              .onClick(() => {
                this.toggleLayerOpenState(l);
                this.renderLayers();
              })
          )
          .showAtMouseEvent(ev);
      };

      // 选中（单击）＝ PS 的高亮层，顶部属性条与「属性」面板跟着换对象；
      // 双击行 = 打开「属性」面板（PS 双击图层开图层样式）
      row.onclick = () => this.focusLayerRow(l.id);
      row.ondblclick = (ev) => {
        if ((ev.target as HTMLElement).closest("button, input, select")) return;
        this.host.selectedLayerId = l.id;
        this.renderLayers();
        this.host.dock!.revealTool("props");
      };
      row.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        this.host.selectedLayerId = l.id;
        this.renderLayers();
        new Menu()
          .addItem((mi) =>
            mi.setTitle("图层样式…").setIcon("sliders-horizontal").onClick(() => this.host.dock!.revealTool("props"))
          )
          .addItem((mi) =>
            mi.setTitle("重命名图层").setIcon("pencil").onClick(() => this.host.renameLayerInline(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("引入标点…").setIcon("list-plus").onClick(() => this.host.importPlacesToLayer(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("在此层创建标点").setIcon(NEW_PLACE_ICON).onClick(() => this.host.createPlaceInLayer(l.id))
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle(l.members?.length ? `清空成员表（${l.members.length} 篇）` : "清空成员表").setIcon("eraser").onClick(() => {
              l.members = [];
              void this.host.plugin.saveSettings();
              this.host.afterLayerMembershipChange();
            })
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle("删除图层").setIcon("trash-2").onClick(() => this.deleteLayer(l.id))
          )
          .showAtMouseEvent(ev);
      });

      // 角色与不透明度不再放在行内展开区——已上移到面板顶部属性条
      // （PS 的混合模式/不透明度位置），行保持「眼睛/锁/缩略图/名/计数」五格

      // 层内容：栈视图（16 号）——标点与路线是同层的两类行，按 z 降序交错列出
      // （上 = 后画 = 压上面，与 drawStack 同一秩源：显式 stackOrder 优先、缺省 legacy 秩）
      if (this.openLayerIds.has(l.id)) {
        // 内容是行的**兄弟**而不是子元素：选中/悬停只染组头一行，不再整组套色
        const content = this.host.layersEl.createDiv({ cls: "fy-layer-content" });
        const layerPlaces = this.host.plugin.index.places.filter((pp) => this.host.placeLayer.get(pp.id) === l.id);
        const items = this.stackItemsOf(l.name, layerPlaces, this.host.routesForDraw(this.host.routesInGroup(l.name)));
        // 面板从上往下显示 = z 降序（栈顶在最上，PS 同款）。
        // 展开先渲染前 60 行防 DOM 爆炸（55 点的层全画没必要）。
        // ⚠ 60 这个上限**只数标点、不数路线**：标点缺省 z = MARKER_BASE(1e9)，永远排在路线前面，
        //   层里标点一多，路线就被整个挤出前 60 行 —— 表现就是「文件夹里看不到路线」
        //   （2026-10-27 用户反馈）。路线通常只有几条，全部渲染不影响性能。
        const disp = items.slice().reverse();
        const CAP = 60;
        let shownPlaces = 0;
        let hiddenPlaces = 0;
        let hintEl: HTMLElement | null = null;
        for (const it of disp) {
          if (it.kind === 0) {
            // 路线：无条件列出（保持它在 z 序里的位置）
            this.renderStackChild(content, it.kind, it.ref, it.z, l.name);
            continue;
          }
          if (shownPlaces < CAP) {
            shownPlaces++;
            this.renderStackChild(content, it.kind, it.ref, it.z, l.name);
          } else {
            hiddenPlaces++;
            // 提示条插在「第一个被省略的标点」的位置，不要放到最底下——
            // 路线排在标点之后，提示条落在最后就等于让人以为「下面什么都没有」
            if (!hintEl) hintEl = content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "" });
          }
        }
        if (hintEl) hintEl.setText(`… 还有 ${hiddenPlaces} 个标点未列出；路线在下面继续列出`);

        // 行首那个数字 = 本层标的点 ∪ 成员里**有坐标**的笔记；但成员不一定挂在这一层：
        // 归属规则是「order 最高的匹配层获胜」，同一篇笔记可以同时是好几个组的成员，
        // 只在最高的那层出现。这些补成灰行并标明去向（`→ 别的组`），否则「57 个」展开只有 24 行。
        // 没有坐标的成员**不列**：上不了图的东西不该占用户的视线（2026-10-27 用户要求）。
        const assignedPaths = new Set(layerPlaces.map((p) => p.path));
        const placeByPath = new Map(this.host.plugin.index.places.map((p) => [p.path, p]));
        const memberRest = [...new Set(l.members ?? [])].filter(
          (path) => !assignedPaths.has(path) && placeByPath.has(path)
        );
        let hiddenMembers = 0;
        for (const path of memberRest) {
          if (shownPlaces >= CAP) {
            // 灰行也吃同一个上限，避免几百条成员把面板撑爆
            hiddenMembers++;
            continue;
          }
          shownPlaces++;
          const nm = path.split("/").pop()!.replace(/\.md$/, "");
          const pl = placeByPath.get(path);
          const ownerId = pl ? this.host.placeLayer.get(pl.id) : undefined;
          const ownerName = ownerId ? this.host.plugin.settings.layers.find((x) => x.id === ownerId)?.name ?? null : null;
          const where = ownerName ? `→ ${ownerName}` : "→ 未收纳";
          const r = content.createDiv({ cls: "fy-layer-item is-nowhere" });
          r.createSpan({ cls: "fy-nowhere-dot", text: "·" });
          r.createSpan({ cls: "fy-layer-item-name", text: nm });
          r.createSpan({ cls: "fy-n", text: where });
          r.title = `${path}\n是本图层成员，但按「栈位高者优先」显示在「${ownerName ?? "未收纳"}」里；点一下打开笔记`;
          r.onclick = () => void this.host.plugin.app.workspace.openLinkText(path, "", false);
        }
        if (hiddenMembers) {
          content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: `… 还有 ${hiddenMembers} 条成员笔记未列出` });
        }
        // 失效成员：文件被外部改名或删除后，members 里会留下永远对不上的旧路径。
        // 以前只能「清空成员表」；这里逐条显示，× 只摘这一条（不改笔记、不碰演出）。
        const staleMembers = Array.from(new Set(l.members ?? [])).filter(
          (path) => !this.host.plugin.app.vault.getAbstractFileByPath(path)
        );
        for (const path of staleMembers) {
          const nm = path.split("/").pop()!.replace(/\.md$/, "");
          const r = content.createDiv({ cls: "fy-layer-item is-nowhere" });
          r.createSpan({ cls: "fy-nowhere-dot", text: "!" });
          const nameEl = r.createSpan({ cls: "fy-layer-item-name", text: nm });
          nameEl.style.color = "var(--text-error)";
          r.createSpan({ cls: "fy-n", text: "路径失效" });
          r.title = `${path}\n文件已改名或删除；点 × 只从本层成员表摘掉这一条`;
          const del = r.createEl("button", { cls: "fy-icon-btn", text: "×" });
          del.title = "只从本层成员表移除这一条（不改笔记、不碰演出）";
          del.onclick = (ev) => {
            ev.stopPropagation();
            const layer = this.host.plugin.settings.layers.find((x) => x.id === l.id);
            if (!layer?.members) return;
            layer.members = layer.members.filter((m) => m !== path);
            void this.host.plugin.saveSettings();
            this.host.afterLayerMembershipChange();
          };
        }
        if (!items.length) {
          content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "空层——「引入」收标点，或地图 Alt 连线挂路线" });
        }
      }
    }

    // 未挂靠路线：没有层 / 层名已失效的**路线**（和下面「未收纳」是两类东西，
    // 所以标签里写明对象——原来只写「未挂靠」，和「未收纳」只差一个字，读起来像同义词）

    const loose = this.host.plugin.index.routes.filter((r) => !r.layer || !s.layers.some((l) => l.name === r.layer));
    if (loose.length) {
      const open = this.openLayerIds.has("__loose");
      const row = this.host.layersEl.createDiv({ cls: "fy-layer-row" });
      row.dataset.name = "未挂靠路线";
      const main = row.createDiv({ cls: "fy-layer-main" });
      this.makeCaret(main, open, "展开未挂靠的路线（拖进某层 = 挂靠）",
        () => {
          if (open) this.openLayerIds.delete("__loose");
          else this.openLayerIds.add("__loose");
        });
      const looseBody = main.createDiv({ cls: "fy-layer-body" });
      looseBody.createSpan({ cls: "fy-layer-name", text: "未挂靠路线" });
      main.createSpan({ cls: "fy-layer-count", text: String(loose.length) });
      // 空尾槽：让「条 + 数」与上面的真实层行落在同一条竖线上
      main.createDiv({ cls: "fy-layer-tail" });
      if (open) {
        const content = this.host.layersEl.createDiv({ cls: "fy-layer-content" });
        const items = this.stackItemsOf("", [], this.host.routesForDraw(loose));
        for (const it of items.slice().reverse()) this.renderStackChild(content, it.kind, it.ref, it.z, "");
      }
    }

    // 未收纳：不属于任何层的点（照常画在图上，颜色兜底）——PS 没有这个概念，
    // 地图上点不能消失，给一行虚拟入口 + 一键建层收编
    if (unowned > 0) {
      const open = this.openLayerIds.has("__loosePts");
      const row = this.host.layersEl.createDiv({ cls: "fy-layer-row is-unowned" });
      row.dataset.name = "未收纳标点";
      const main = row.createDiv({ cls: "fy-layer-main" });
      // 和「未挂靠路线」同构：左边一个展开箭头，展开就是这批标点的真实行
      // （原来只能「建层收编」，看不见里面有什么 —— 2026-10-27 用户反馈）
      this.makeCaret(main, open, "展开未收纳的标点（拖进某个图层 = 收进去）", () => {
        if (open) this.openLayerIds.delete("__loosePts");
        else this.openLayerIds.add("__loosePts");
      });
      const unBody = main.createDiv({ cls: "fy-layer-body" });
      unBody.createSpan({ cls: "fy-layer-name", text: "未收纳标点" });
      main.createSpan({ cls: "fy-layer-count", text: String(unowned) });
      const unownedTail = main.createDiv({ cls: "fy-layer-tail" });
      const btn = unownedTail.createEl("button", { cls: "fy-btn fy-btn-mini", text: "建层收编" });
      btn.title = "新建一个图层，把这批点全部收进去";
      btn.onclick = () => {
        const paths = [...new Set(this.host.plugin.index.places.filter((p) => !this.host.placeLayer.has(p.id)).map((p) => p.path))];
        this.host.addLayerWithMembers(paths);
      };
      row.title = "不属于任何图层的标点（新建 / 未匹配规则的笔记会落在这里）；路线那一摊在上面那行「未挂靠路线」";
      if (open) {
        const content = this.host.layersEl.createDiv({ cls: "fy-layer-content" });
        const pts = this.host.plugin.index.places.filter((p) => !this.host.placeLayer.has(p.id));
        const items = this.stackItemsOf("", pts, []).slice().reverse();
        const CAP = 60; // 同层内容：太多行先截断，防 DOM 爆炸
        for (let k = 0; k < items.length; k++) {
          if (k >= CAP) {
            content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: `… 还有 ${items.length - CAP} 项（收起再展开刷新）` });
            break;
          }
          const it = items[k];
          this.renderStackChild(content, it.kind, it.ref, it.z, "");
        }
      }
    }

    // 搜索过滤为空时的提示（默认隐藏）
    this.layersNoMatchEl = this.host.layersEl.createDiv({
      cls: "fy-muted fy-layers-nomatch",
      text: "没有匹配的图层",
    });
    this.layersNoMatchEl.style.display = "none";
    this.applyLayerFilter();
    // 层列表是 .fy-layers 自己滚，重绘后必须补一次轨（内容高度变了，播放头位置也要跟着算）
    ensureScrollRail(this.host.layersEl);

    // 图纸化：行首序号 + 程度条（2026-10-26）
    this.decorateRows();

    // 底部图标条（PS 式）：动作作用于选中层
    this.renderLayersBar();
    // 线（骨架 / 皮肤 / 动画）作为一组子元素挂在图层列表末尾
    this.renderLineTree();

    // 从地图/路线面板选过来的：把这一行滚进视野，别让人自己找。
    // 必须放在 decorateRows / renderLayersBar 之后——底部条一变高，列表视口会缩，
    // 先滚再改布局会把目标行又挤出可视区（2026-10-27 实测差 18px）。
    if (this.host.focusLayerScroll) {
      this.host.focusLayerScroll = false;
      // 先滚到选中项（比组头更具体），没有再滚到组头
      const item = this.host.layersEl.querySelector(".fy-layer-item.is-sel") as HTMLElement | null;
      if (item) item.scrollIntoView({ block: "nearest" });
      else {
        const sel = this.host.layersEl.querySelector(".fy-layer-row.is-sel") as HTMLElement | null;
        sel?.scrollIntoView({ block: "nearest" });
      }
    }
  }

  /** “线”父级：骨架 → 皮肤层 / 动画。展开与显隐都不改图层结构。 */
  private lineTreeOpen = false;
  private openLineIds = new Set<string>();

  private renderLineTree(): void {
    const studio = routeStudioOf(this.host.plugin.settings);
    const el = this.host.layersEl.createDiv({ cls: "fy-line-tree" });
    const setDrag = (node: HTMLElement, keys: string[]) => {
      if (!keys.length) return;
      node.draggable = true;
      node.ondragstart = (ev) => {
        try {
          ev.dataTransfer?.setData("application/x-fangyu-lines", JSON.stringify({ keys }));
          ev.dataTransfer?.setData("text/plain", keys[0] || "");
          if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copy";
        } catch { /* 合成拖拽时没有 dataTransfer */ }
      };
    };
    const root = el.createDiv({ cls: "fy-line-root" });
    root.createSpan({ cls: "fy-line-caret", text: this.lineTreeOpen ? "▾" : "▸" });
    root.createSpan({ cls: "fy-line-title", text: "线" });
    root.createSpan({ cls: "fy-line-count", text: `${studio.skeletons.length} 条骨架` });
    root.onclick = () => { this.lineTreeOpen = !this.lineTreeOpen; this.renderLayers(); };
    // 拖「线」= 整组复制：骨架 + 皮肤 + 动画一起进本场
    setDrag(root, studio.skeletons.flatMap((s) => routeMaterialKeysOf(studio, s)));
    if (!this.lineTreeOpen) return;
    if (!studio.skeletons.length) {
      el.createDiv({ cls: "fy-muted fy-line-empty", text: "还没有骨架：右侧「路线 → 绘制」里画一条" });
      return;
    }
    for (const [skIndex, sk] of studio.skeletons.entries()) {
      const skins = studio.skins[sk.id] ?? [];
      const anims = studio.anims[sk.id] ?? [];
      const row = el.createDiv({ cls: "fy-line-node" });
      row.toggleClass("is-on", studio.activeSkeleton === sk.id);
      const eye = row.createEl("button", {
        cls: "fy-line-eye",
        text: skins.some((l) => l.on) ? "◉" : "○",
        attr: { "aria-label": "显示或隐藏这条线" },
      });
      eye.onclick = (ev) => { ev.stopPropagation(); this.toggleLineVisible(sk.id); };
      const caret = row.createSpan({ cls: "fy-line-caret", text: this.openLineIds.has(sk.id) ? "▾" : "▸" });
      caret.onclick = (ev) => {
        ev.stopPropagation();
        if (this.openLineIds.has(sk.id)) this.openLineIds.delete(sk.id);
        else this.openLineIds.add(sk.id);
        this.renderLayers();
      };
      row.createSpan({
        cls: "fy-line-name",
        text: this.host.plugin.settings.lineNumbering === true ? `${skIndex + 1}. ${sk.name}` : sk.name,
      });
      row.createSpan({ cls: "fy-line-meta", text: `${skins.length} 皮肤 · ${anims.length} 动画` });
      row.onclick = () => this.focusSkeleton(sk.id);
      // 拖骨架行 = 只带骨架本身（不带皮肤/动画）
      setDrag(row, [skeletonKey(sk.id)]);
      if (!this.openLineIds.has(sk.id)) continue;

      for (const layer of skins) {
        const child = el.createDiv({ cls: "fy-line-child" });
        const le = child.createEl("button", { cls: "fy-line-eye", text: layer.on ? "◉" : "○" });
        le.onclick = (ev) => { ev.stopPropagation(); this.toggleSkinVisible(sk.id, layer.id); };
        const dot = child.createSpan({ cls: "fy-line-dot" });
        dot.style.background = layer.color;
        child.createSpan({ text: `皮肤 · ${layer.name}` });
        setDrag(child, [skinKey(sk.id, layer.id)]);
        this.lineShowButton(child, sk.id, layer.id, "skin");
      }
      for (const a of anims) {
        const child = el.createDiv({ cls: "fy-line-child" });
        child.createSpan({ cls: "fy-line-caret", text: "·" });
        child.createSpan({ text: `动画 · ${a.mode === "travel" ? "点沿线走" : "线生长"} ${a.from}–${a.to}` });
        setDrag(child, [animKey(sk.id, a.id)]);
        this.lineShowButton(child, sk.id, a.id, "anim");
      }
    }
  }

  /** 子项右侧的「入/出」：只把这一层/这一段加入或移出当前演出。 */
  private lineShowButton(parent: HTMLElement, skId: string, childId: string, kind: "skin" | "anim"): void {
    const show = this.host.plugin.settings.activeScene;
    const lanes = show ? this.host.plugin.showLanesOf(show) : null;
    const keys = new Set((lanes ?? []).flat());
    const key = kind === "skin" ? `skin:${skId}:${childId}` : `anim:${skId}:${childId}`;
    const on = keys.has(key);
    const b = parent.createEl("button", { cls: "fy-btn fy-btn-mini" + (on ? " is-primary" : ""), text: on ? "出" : "入" });
    b.title = "加入/移出当前演出（只这一条素材）";
    b.disabled = !show;
    b.onclick = (ev) => {
      ev.stopPropagation();
      void this.host.plugin.toggleShowMaterial(key, !on).then((ok) => { if (ok) this.renderLayers(); });
    };
  }

  private toggleLineVisible(skId: string): void {
    this.commitLineStudio("显示/隐藏这条线", () => {
      const studio = routeStudioOf(this.host.plugin.settings);
      const layers = studio.skins[skId] ?? [];
      const on = layers.some((l) => l.on);
      for (const l of layers) l.on = !on;
    });
  }

  private toggleSkinVisible(skId: string, layerId: string): void {
    this.commitLineStudio("显示/隐藏皮肤层", () => {
      const studio = routeStudioOf(this.host.plugin.settings);
      const layer = (studio.skins[skId] ?? []).find((l) => l.id === layerId);
      if (layer) layer.on = !layer.on;
    });
  }

  private commitLineStudio(label: string, mutate: () => void): void {
    const studio = routeStudioOf(this.host.plugin.settings);
    const before = cloneStudio(studio);
    mutate();
    const after = cloneStudio(studio);
    void this.host.plugin.saveData(studioForSave(this.host.plugin.settings));
    this.host.pushOp(label, () => this.restoreLineStudio(before), () => this.restoreLineStudio(after));
    this.host.invalidate();
    this.renderLayers();
  }

  private restoreLineStudio(snap: ReturnType<typeof cloneStudio>): void {
    const studio = routeStudioOf(this.host.plugin.settings);
    replaceStudio(studio, snap);
    void this.host.plugin.saveData(studioForSave(this.host.plugin.settings));
    this.host.invalidate();
    this.renderLayers();
  }

  private focusSkeleton(id: string): void {
    const s = this.host.plugin.settings;
    const studio = routeStudioOf(s);
    studio.activeSkeleton = id;
    s.routeStudioTab = "draw";
    this.host.dock?.revealTool?.("routes");
    this.host.dock?.refreshToolBody?.("routes");
    this.host.invalidate();
  }

  /** 图层行的图纸化装饰：`01` 式序号 + 一条细程度条（该层点数 / 最大层）。
   *  放在 renderLayers 末尾统一做，不改各处的行构建逻辑 —— 风险最小。 */
  /** 行控件的动作实现：宽版的按钮与窄宽的 ⋯ 菜单共用这一份，
   *  菜单里不要再抄一遍同样的状态改动。 */
  private toggleLayerLock(l: DockLayer): void {
    l.locked = !l.locked;
    void this.host.plugin.saveSettings();
    this.renderLayers();
    this.host.invalidate();
    this.host.updateStatus(true);
    this.host.dock!.refreshToolBody("props");
    this.host.dock!.refreshToolBody("routes");
  }

  private toggleSoloLayer(l: DockLayer): void {
    const s = this.host.plugin.settings;
    if (this.soloLayer === l.id) {
      this.soloLayer = null;
      for (const x of s.layers) x.hidden = false;
    } else {
      this.soloLayer = l.id;
      for (const x of s.layers) x.hidden = x.id !== l.id;
    }
    void this.host.plugin.saveSettings();
    this.renderLayers();
    this.host.invalidate();
  }

  /** 只翻状态：重渲染归调用方（makeCaret 点完自己 render；⋯ 菜单的回调里补一次） */
  private toggleLayerOpenState(l: DockLayer): void {
    if (this.openLayerIds.has(l.id)) this.openLayerIds.delete(l.id);
    else this.openLayerIds.add(l.id);
  }

  /** 展开/收起图标按钮。层行、未挂靠行、路线行三处共用——
   *  原先各写一个 10px 文本 ▸/▾，小到看不清（2026-10-26 用户反馈） */
  private makeCaret(parent: HTMLElement, isOpen: boolean, title: string, onToggle: () => void): HTMLElement {
    const caret = parent.createEl("button", { cls: "fy-layer-caret" });
    setIcon(caret, isOpen ? "chevron-down" : "chevron-right");
    caret.title = title;
    caret.onclick = (ev) => {
      ev.stopPropagation();
      onToggle();
      this.renderLayers();
    };
    return caret;
  }

  private decorateRows() {
    const host = this.host.layersEl;
    if (!host) return;
    const rows = Array.from(host.querySelectorAll<HTMLElement>(".fy-layer-row"));
    const counts = rows.map((r) => {
      const t = r.querySelector(".fy-layer-count")?.textContent ?? "";
      const n = Number(t.replace(/[^\d]/g, ""));
      return Number.isFinite(n) ? n : 0;
    });
    const max = Math.max(1, ...counts);
    rows.forEach((row, i) => {
      const main = row.querySelector<HTMLElement>(".fy-layer-main");
      if (!main || main.querySelector(".fy-layer-no")) return;
      // 序号：真层写进「目录号印」，虚拟行（未挂靠/未收纳）没有开关，用纯文本
      const label = String(i + 1).padStart(2, "0");
      const plate = main.querySelector<HTMLElement>(".fy-layer-plate");
      if (plate) plate.textContent = label;
      else {
        const no = document.createElement("span");
        no.className = "fy-layer-no";
        no.textContent = label;
        main.insertBefore(no, main.firstChild);
      }
      // 规模条（S 方案）：底纹画刻度、填充是**连续宽度**——所以边界那一格可以是半格，
      // 不是「每格非亮即灭」。精确条数仍在卡头的数字贴里。
      const ratio = counts[i] / max;
      const sub = document.createElement("div");
      sub.className = "fy-layer-scale";
      const fill = document.createElement("i");
      fill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
      sub.appendChild(fill);
      row.appendChild(sub);
    });
  }

  /** 栈视图行的日期格式（用户 2026-10-25 定）：年-月写 184/03，区间连 - */
  fmtSpanSlash(start: number | null, end: number | null): string {
    const EPS = 1e-9;
    const MONTHF = 1 / 12;
    const fy = (y: number) => {
      const neg = y < 0;
      const ay = Math.abs(y);
      const whole = Math.floor(ay + EPS);
      const frac = ay - whole;
      if (frac > EPS && frac < 1 - EPS) {
        const mi = Math.round(frac * 12);
        if (mi >= 1 && mi <= 11 && Math.abs(frac - mi * MONTHF) < 1e-5) {
          return `${neg ? "前" : ""}${whole}/${String(mi + 1).padStart(2, "0")}`;
        }
        return `${neg ? "前" : ""}${ay.toFixed(1)}`;
      }
      return `${neg ? "前" : ""}${whole}`;
    };
    if (start == null) return "";
    if (end == null) return `${fy(start)} 起`;
    let e = end;
    const isWhole = (v: number) => v - Math.floor(v + EPS) < EPS;
    const isMonthB = (v: number) => {
      const f = Math.abs(v) - Math.floor(Math.abs(v) + EPS);
      if (f <= EPS || f >= 1 - EPS) return false;
      const mi = Math.round(f * 12);
      return mi >= 1 && mi <= 11 && Math.abs(f - mi * MONTHF) < 1e-5;
    };
    if (e > start && isMonthB(e) && !isWhole(e)) e -= MONTHF;
    const a = fy(start);
    const b = fy(e);
    return a === b ? a : `${a}~${b}`;
  }

  /** 面板行单击 = 只选中（与地图点标记同一条共享路径）：
   *  不飞镜头、不聚焦、不隐藏其它标点/路线；再点同一行只是重新选中。
   *  高亮原地更新、**不重建面板 DOM**——重建会吃掉同一行的双击（改名 / 聚焦入口）。 */
  panelItemClick(pr: HTMLElement, id: string, selectFn: () => void) {
    this.host.panelSelIds.clear();
    this.panelAnchorId = id;
    this.host.panelSelIds.add(id);
    if (this.host.soloItemId) this.host.soloItemId = null; // 单击只选中，不单独查看
    selectFn();
    this.host.layersEl?.querySelectorAll(".fy-layer-item.is-sel, .fy-layer-row.is-sel").forEach((n) => n.removeClass("is-sel"));
    pr.addClass("is-sel");
    // 组头面包屑：内容块的.previousElementSibling 就是组头行
    const head = pr.closest(".fy-layer-content")?.previousElementSibling as HTMLElement | null;
    if (head?.classList.contains("fy-layer-row")) head.addClass("is-sel");
    this.host.updateStatus(true);
    this.updateFocusBtn();
  }

  /** 地图上选中标点 → 面板展开到它所在的那一行（真实层 / 未收纳），并高亮。
   *  没有归属层时展开「未收纳标点」；条目超过 60 条上限时退而把栈头滚出来。 */
  revealPlaceRow(p: Place, layerId: string | null) {
    if (layerId) this.openLayerIds.add(layerId);
    else this.openLayerIds.add("__loosePts");
    this.host.panelSelIds.clear();
    this.host.panelSelIds.add(p.id);
    this.host.focusLayerScroll = true;
    // 面板这会儿没开着就别重绘离屏 DOM：留着 focusLayerScroll，等打开时那一次 render 再滚
    if (!this.host.layersEl?.isConnected) return;
    this.renderLayers();
    if (!this.host.layersEl.querySelector(".fy-layer-item.is-sel")) {
      const head = this.host.layersEl.querySelector(".fy-layer-row.is-unowned") as HTMLElement | null;
      head?.scrollIntoView({ block: "nearest" });
    }
  }

  /** 点分组 / 搜索跳组：清掉标点行的单独高亮，面板主体换成这一层（属性页回图层样式） */
  focusLayerRow(id: string | null) {
    this.host.panelSelIds.clear();
    this.host.focusLayerId(id);
  }

  /** 标点退选（点地图空白）：只撤掉行高亮，不动分组选中 */
  clearItemSelection() {
    this.host.panelSelIds.clear();
    this.host.layersEl?.querySelectorAll(".fy-layer-item.is-sel").forEach((n) => n.removeClass("is-sel"));
    this.updateFocusBtn();
  }

  /** 底部「聚焦」按钮与行双击共用的一条规则：
   *  标点 → 至少城市级（当前更近就只平移）；路线 → 框住整条。
   *  只有这一个入口决定缩放，按钮和双击不会出现两套倍数。 */
  focusSelected() {
    const p = this.host.selected;
    if (p) {
      this.host.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.host.zoom, CITY_ZOOM), 420);
      return;
    }
    const path = this.host.selectedRoutePath;
    if (!path) return;
    const route = this.host.plugin.index.routes.find((r) => r.path === path);
    if (route?.stops.length) this.host.fitToPlaces(route.stops as unknown as Place[]);
  }

  /** 聚焦按钮的可用态：选中了标点或路线才亮，否则置灰 */
  private updateFocusBtn() {
    const b = this.focusBtn;
    if (!b) return;
    const ok = !!(this.host.selected || this.host.selectedRoutePath);
    b.toggleClass("is-disabled", !ok);
    b.title = ok
      ? "聚焦：标点至少飞到城市级（已经更近就只平移），路线框住整条"
      : "聚焦（先选中一个标点或路线）";
  }

  /** 行内改名输入（双击项/组进入）：Enter 提交、Esc 取消、失焦提交 */
  renderRowNameInput(container: HTMLElement, current: string, commit: (nv: string) => void) {
    const input = container.createEl("input", { cls: "fy-layer-name-input", attr: { type: "text" } });
    input.value = current;
    let done = false;
    const finish = (apply: boolean) => {
      if (done) return;
      done = true;
      this.editingRowId = null;
      this.editingLayerId = null;
      if (apply) {
        const nv = input.value.trim();
        if (nv && nv !== current) commit(nv);
      }
      this.renderLayers();
    };
    input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    input.addEventListener("click", (ev) => ev.stopPropagation());
    input.addEventListener("dblclick", (ev) => ev.stopPropagation());
    input.addEventListener("keydown", (ev) => {
      ev.stopPropagation();
      if (ev.key === "Enter") finish(true);
      else if (ev.key === "Escape") finish(false);
    });
    // blur 延迟一帧挂 + focus 也延迟：程序化渲染瞬间会抖出一次假 blur（层改名同款）
    setTimeout(() => {
      input.addEventListener("blur", () => finish(true));
      input.focus();
      input.select();
    }, 0);
  }

  /** 「发送至图层…」的层清单（含不挂靠）——路线挂靠与标点移动共用 */
  sendToLayerMenu(menu: Menu, includeDetach: boolean, onPick: (name: string | null) => void) {
    if (includeDetach) {
      menu.addItem((mi) => mi.setTitle("不挂靠").setIcon("circle-off").onClick(() => onPick(null)));
    }
    for (const l of [...this.host.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      menu.addItem((mi) => mi.setTitle(l.name).setIcon("folder").onClick(() => onPick(l.name)));
    }
  }

  /** 路线「发送至图层」的落点：写笔记挂靠字段（入撤销栈） */
  async attachRouteMenuPick(route: FangyuRoute, name: string | null) {
    const label = `移动 ${route.name} → ${name || "未挂靠"}`;
    const before = this.host.settingsSnap();
    try {
      await this.host.writeRouteField(route.path, ["挂靠", "layer"], name, label);
    } catch (e) {
      new Notice(`${label}失败：${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const after = this.host.settingsSnap();
    this.host.pushOp(label, () => this.host.restoreSettingsSnap(before), () => this.host.restoreSettingsSnap(after));
    this.renderLayers();
  }

  /** 删除标点：只摘插件字段（坐标 / 图层 / 层级 / 存在 / 图标 / 类型…），
   *  不删文件、不动正文；多地点只摘对应那一项。整次操作可一次撤销。 */
  async unmarkPlace(p: Place) {
    const label = p.label || p.title;
    const f = this.host.app.vault.getAbstractFileByPath(p.path);
    if (!(f instanceof TFile)) {
      new Notice("方舆：笔记文件不存在，未删除");
      return;
    }
    const r = await patchNote(this.host.app, p.path, (raw) => stripOnePlace(raw, p.source));
    if (r.reason === "no-file") {
      new Notice("方舆：笔记文件不存在，未删除");
      return;
    }
    if (r.reason === "patch-null") {
      new Notice("方舆：找不到要摘除的坐标行，未删除", 6000);
      return;
    }
    if (!r.changed) {
      new Notice("方舆：这篇笔记已经没有标点字段了");
      return;
    }
    // 骨架联动：删点只断与它相连的那一段，且与摘字段同占一条撤销
    const plugin = this.host.plugin;
    const studio = routeStudioOf(plugin.settings);
    const anchors = new Map<string, DetachAnchor>();
    for (const pl of plugin.index.places) {
      anchors.set(pl.id, { id: pl.id, lng: pl.lng, lat: pl.lat, name: pl.label || pl.title });
    }
    const studioBefore = cloneStudio(studio);
    const detach = detachSkeletonsAtPlace(studio, p.id, anchors);
    const studioAfter = detach.changed ? cloneStudio(studio) : null;
    const restoreStudio = async (snap: typeof studioBefore) => {
      replaceStudio(routeStudioOf(plugin.settings), snap);
      await plugin.saveData(studioForSave(plugin.settings));
    };
    if (this.host.soloItemId === p.id) this.host.soloItemId = null;
    if (this.host.selected?.id === p.id) this.host.select(null);
    this.host.panelSelIds.delete(p.id);
    this.host.pushOp(
      `删除标点「${label}」`,
      async () => {
        await this.host.writeRaw(p.path, r.before);
        if (studioAfter) await restoreStudio(studioBefore);
      },
      async () => {
        await this.host.writeRaw(p.path, r.after);
        if (studioAfter) await restoreStudio(studioAfter);
      }
    );
    if (studioAfter) {
      await plugin.saveData(studioForSave(plugin.settings));
      plugin.refreshViews?.();
      new Notice(
        `骨架已随之调整：删除 ${detach.dropped} 条 · 截短 ${detach.trimmed} 条（Ctrl+Z 与标点一起还原）`,
        6000
      );
    }
    new Notice(`「${label}」已从笔记摘除标点字段（文件与正文未动，Ctrl+Z 可撤销）`);
    await this.host.plugin.rebuildIndex();
    this.renderLayers();
    this.host.updateStatus(true);
    this.host.invalidate();
  }

  /** 删除路线：路线册删条目；旧单路线笔记移入系统回收站。 */
  async trashRoute(r: FangyuRoute) {
    if (r.bookPath) {
      const ok = await this.host.deleteRoute(r);
      if (ok) {
        if (this.host.selectedRoutePath === r.path) this.host.selectedRoutePath = null;
        if (this.host.soloItemId === r.path) this.host.soloItemId = null;
        this.host.panelSelIds.delete(r.path);
        this.host.updateStatus(true);
        new Notice(`「${r.name}」已从路线册删除（Ctrl+Z 可撤销）`);
      }
      return;
    }
    const f = this.host.app.vault.getAbstractFileByPath(r.path);
    if (!(f instanceof TFile)) return;
    if (this.host.selectedRoutePath === r.path) this.host.selectedRoutePath = null;
    if (this.host.soloItemId === r.path) this.host.soloItemId = null;
    this.host.panelSelIds.delete(r.path);
    await this.host.app.vault.trash(f, true);
    new Notice(`「${r.name}」已移入系统回收站`);
    await this.host.plugin.rebuildIndex();
    this.renderLayers();
    this.host.updateStatus(true);
    this.host.invalidate();
  }

  /** 图层缩略图的图标菜单（右键缩略图）：更改 / 恢复默认 */
  layerIconMenu(l: DockLayer, ev: MouseEvent) {
    new Menu()
      .addItem((mi) =>
        mi.setTitle("更改图标…").setIcon("image").onClick(() => {
          new IconPickerModal(this.host.app, {
            current: l.icon,
            choices: iconNamesAll().map((k) => ({ id: k, name: iconLabel(k) })),
            onCreate: () =>
              new Promise<{ id: string; name: string } | null>((resolve) => {
                this.host.openNewIcon("", (id) => resolve({ id, name: iconLabel(id) }), () => resolve(null));
              }),
            onPick: (id) => {
              const before = this.host.settingsSnap();
              l.icon = id;
              const after = this.host.settingsSnap();
              void this.host.plugin.saveSettings();
              this.host.pushOp(`改图层图标 · ${l.name}`, () => this.host.restoreSettingsSnap(before), () => this.host.restoreSettingsSnap(after));
              this.renderLayers();
              this.host.invalidate();
            },
          }).open();
        })
      )
      .addItem((mi) =>
        mi.setTitle("恢复默认图标").setIcon("rotate-ccw").onClick(() => {
          const before = this.host.settingsSnap();
          delete l.icon;
          const after = this.host.settingsSnap();
          void this.host.plugin.saveSettings();
          this.host.pushOp(`恢复图层图标 · ${l.name}`, () => this.host.restoreSettingsSnap(before), () => this.host.restoreSettingsSnap(after));
          this.renderLayers();
          this.host.invalidate();
        })
      )
      .showAtMouseEvent(ev);
  }

  /** Shift（范围）/Ctrl（加·减选）点击 = 多选；返回 true 表示已处理 */
  panelMultiMaybe(ev: MouseEvent, id: string): boolean {
    if (!ev.shiftKey && !ev.ctrlKey && !ev.metaKey) return false;
    if (this.host.soloItemId) this.host.soloItemId = null; // 多选是在比着看，退出单独查看
    const order = this.panelRowOrder();
    if (ev.shiftKey && this.panelAnchorId && this.panelAnchorId !== id) {
      const a = order.indexOf(this.panelAnchorId);
      const b = order.indexOf(id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        this.host.panelSelIds.clear();
        for (let i = lo; i <= hi; i++) this.host.panelSelIds.add(order[i]);
      }
    } else {
      // Ctrl/Cmd：加选 / 减选；加选时单选通道跟手（状态栏可用）
      if (this.host.panelSelIds.has(id)) {
        this.host.panelSelIds.delete(id);
      } else {
        this.host.panelSelIds.add(id);
        this.panelAnchorId = id;
        const place = this.host.plugin.index.places.find((pp) => pp.id === id);
        const route = place ? null : this.host.plugin.index.routes.find((r) => r.path === id);
        if (place) this.host.select(place);
        else if (route) {
          this.host.selectedRoutePath = route.path;
          this.host.updateStatus(true);
        }
      }
    }
    this.renderLayers();
    this.host.updateStatus(true);
    return true;
  }

  /** 当前面板显示序（自上而下）的行 id——Shift 范围选的尺子 */
  panelRowOrder(): string[] {
    return Array.from(this.host.layersEl?.querySelectorAll<HTMLElement>(".fy-layer-item[data-id]") ?? [])
      .map((n) => n.dataset.id ?? "")
      .filter(Boolean);
  }

  /** 某一层的栈条目（与 drawStack 同源：显式 stackOrder 优先，缺省 legacy 秩）。
   *  面板显示与拖拽落点计算共用同一份秩——「所见即所叠」的锚点。 */
  stackItemsOf(layerName: string, layerPlaces: Place[], drawOrder: FangyuRoute[]) {
    const so = this.host.plugin.settings.stackOrder ?? {};
    const placeIdx = new Map(this.host.plugin.index.places.map((pp, i) => [pp.id, i]));
    return mergeStack(
      drawOrder,
      layerPlaces,
      (r, i) => so[r.path] ?? i,
      (pp, i) => so[pp.id] ?? MARKER_BASE + (placeIdx.get(pp.id) ?? i)
    );
  }

  /** 路线缩略图：按站点真实经纬度画形状，等比缩放到 26×16 的小框里。
   *  原来这里是一条写死的贝塞尔（`M1 6 C 6 1, 10 1, 15 4`），所有路线长得一模一样，
   *  等于挂了个装饰图标 —— 用户要的是「这条路线长什么样」。 */
  private routeThumbSvg(route: FangyuRoute): SVGElement {
    const NS = "http://www.w3.org/2000/svg";
    const W = 26;
    const H = 16;
    const PAD = 2;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    const color = this.host.routeColor(route);

    const pts = route.stops.filter((s) => isFinite(s.gLng) && isFinite(s.gLat));
    // 不足两站（正在建线 / 站点都没坐标）：画个点表示「还没成形」
    if (pts.length < 2) {
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", String(W / 2));
      dot.setAttribute("cy", String(H / 2));
      dot.setAttribute("r", "2");
      dot.setAttribute("fill", color);
      svg.appendChild(dot);
      return svg;
    }

    const lngs = pts.map((p) => p.gLng);
    const lats = pts.map((p) => p.gLat);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const spanLng = Math.max(maxLng - minLng, 1e-9);
    const spanLat = Math.max(maxLat - minLat, 1e-9);
    // 等比缩放：取较小的一边，形状不能被拉扁（东西长南北短的路线一眼能认出来）
    const k = Math.min((W - PAD * 2) / spanLng, (H - PAD * 2) / spanLat);
    const ox = (W - spanLng * k) / 2;
    const oy = (H - spanLat * k) / 2;
    const sx = (lng: number) => ox + (lng - minLng) * k;
    const sy = (lat: number) => H - (oy + (lat - minLat) * k); // 纬度大在上：屏幕 y 要翻过来

    const path = document.createElementNS(NS, "path");
    path.setAttribute(
      "d",
      pts.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.gLng).toFixed(1)} ${sy(p.gLat).toFixed(1)}`).join(" ")
    );
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "1.4");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  /** 栈视图的一行（16 号）：行眼 + 白底缩略图 + 名 + 元信息 + 拖行改序/改归属。
   *  z 传条目自身的栈值（拖拽落点取邻行中点时要用）。 */
  renderStackChild(container: HTMLElement, kind: 0 | 1, ref: FangyuRoute | Place, z: number, layerName: string) {
    const s = this.host.plugin.settings;
    const route = kind === 0 ? (ref as FangyuRoute) : null;
    const place = kind === 1 ? (ref as Place) : null;
    const id = route ? route.path : place!.id;
    const rowHidden = !!s.rowHidden?.[id];
    const pr = container.createDiv({ cls: "fy-layer-item" });
    pr.toggleClass("is-off", rowHidden);
    pr.toggleClass("is-sel", this.host.panelSelIds.has(id));
    pr.dataset.id = id;
    pr.draggable = true;
    const eye = pr.createEl("button", { cls: "fy-eye fy-icon-btn" });
    setIcon(eye, rowHidden ? "eye-off" : "eye");
    eye.title = rowHidden ? "显示此行" : "隐藏此行（只藏这一个，图层显隐不受影响）";
    eye.onclick = (ev) => {
      ev.stopPropagation();
      const label = route ? route.name : place!.label || place!.title;
      const before = this.host.settingsSnap();
      const h = (s.rowHidden ??= {});
      if (h[id]) delete h[id];
      else h[id] = true;
      const after = this.host.settingsSnap();
      void this.host.plugin.saveSettings();
      this.host.pushOp(`${h[id] ? "隐藏" : "显示"} ${label}`, () => this.host.restoreSettingsSnap(before), () => this.host.restoreSettingsSnap(after));
      this.renderLayers();
      this.host.invalidate();
    };
    if (route) {
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      glyph.appendChild(this.routeThumbSvg(route));
      if (this.editingRowId === id) {
        this.renderRowNameInput(pr, route.name, (nv) => {
          void this.host
            .writeRouteField(route.path, ["名称", "name"], nv, `重命名连线`)
            .catch((e) => new Notice(`重命名连线失败：${e instanceof Error ? e.message : String(e)}`));
        });
      } else {
        const nameEl = pr.createSpan({ cls: "fy-layer-item-name", text: route.name });
        nameEl.title = "双击改名";
        nameEl.ondblclick = (ev) => {
          ev.stopPropagation();
          this.editingRowId = id;
          this.renderLayers();
        };
      }
      // 三级展开（站点/线段交替，16 号点子）
      const routeOpen = this.openRouteIds.has(route.path);
      this.makeCaret(pr, routeOpen, "展开站点与线段",
        () => {
          if (this.openRouteIds.has(route.path)) this.openRouteIds.delete(route.path);
          else this.openRouteIds.add(route.path);
        });
      const rmeta = pr.createSpan({ cls: "fy-n", text: route.start != null ? this.fmtSpanSlash(route.start, route.end) : "" });
      // 单击 = 只选中（与地图点线共用同一条选中路径；不飞镜头、不聚焦）；双击 = 改名
      pr.onclick = (ev) => {
        if (this.panelMultiMaybe(ev, id)) return;
        this.panelItemClick(pr, id, () => this.host.selectRouteFromMap(route, { fromPanel: true }));
      };
      // 双击行空白 = 聚焦全线；规则与底部「聚焦」按钮同一份
      pr.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest(".fy-layer-item-name, .fy-layer-name-input")) return;
        this.focusSelected();
      };
      pr.oncontextmenu = (ev) => {
        ev.preventDefault();
        const menu = new Menu();
        menu.addItem((mi) => mi.setTitle("播放此线（单线行进）").setIcon("play").onClick(() => this.host.playRoute(route.path)));
        if (this.host.routePlay?.path === route.path) {
          menu.addItem((mi) => mi.setTitle("停止播放").setIcon("square").onClick(() => this.host.stopLegacyPlay()));
        }
        menu.addItem((mi) =>
          mi.setTitle("发送至图层…").setIcon("corner-down-right").onClick(() => {
            const m = new Menu();
            this.sendToLayerMenu(m, true, (name) => this.attachRouteMenuPick(route, name));
            m.showAtMouseEvent(ev);
          })
        );
        menu.addItem((mi) => mi.setTitle(rowHidden ? "显示此线" : "隐藏此线").setIcon(rowHidden ? "eye" : "eye-off").onClick(() => eye.onclick!(ev)));
        menu.addSeparator();
        menu.addItem((mi) =>
          mi.setTitle(route.bookPath ? "删除路线（可撤销）" : "删除（移入系统回收站）").setIcon("trash-2").onClick(() => void this.trashRoute(route))
        );
        menu.showAtMouseEvent(ev);
      };
      // 三级展开（站点 / 线段交替）——内容挂在路线行后面（同级兄弟，缩进更深）
      if (this.openRouteIds.has(route.path)) {
        const sub = container.createDiv({ cls: "fy-layer-content fy-route-stops" });
        // 站点行用原文全表（含缺失站），拖动调序按 srcIndex 写回；段行仍按已解析站，线段样式约定不变
        for (const slot of routeStopSlots(route)) {
          const si = slot.srcIndex;
          const ri = route.stops.findIndex((s) => s.srcIndex === si);
          const stop = ri >= 0 ? route.stops[ri] : null;
          const isMissing = slot.kind === "missing" || !stop;
          const stRow = sub.createDiv({ cls: "fy-layer-item fy-stop-row2" + (isMissing ? " is-missing" : "") });
          stRow.dataset.stopIdx = String(si);
          stRow.draggable = true;
          const sthumb = stRow.createSpan({ cls: "fy-thumb" });
          const sd = sthumb.createSpan({ cls: "fy-row-pin" });
          sd.style.background = this.host.routeColor(route);
          stRow.createSpan({ cls: "fy-layer-item-name", text: isMissing ? slot.raw ?? slot.name : stop!.name });
          if (slot.date) stRow.createSpan({ cls: "fy-n", text: slot.date });
          if (isMissing) {
            stRow.createSpan({ cls: "fy-n", text: "缺失" });
            stRow.title = `原文停靠第 ${si + 1} 项解析不到地点：${slot.raw ?? slot.name}；拖动只整行搬走`;
          } else {
            stRow.title = "拖动调序；点击定位到站";
            stRow.onclick = () => this.host.animateTo({ lng: stop!.gLng, lat: stop!.gLat }, Math.max(this.host.zoom, 8), 420);
          }
          stRow.ondragstart = (ev) => {
            this.dragStopIdx = si;
            ev.dataTransfer?.setData("text/plain", String(si));
            if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
            stRow.addClass("is-dragging");
          };
          stRow.ondragend = () => stRow.removeClass("is-dragging");
          stRow.ondragover = (ev) => {
            if (this.dragStopIdx == null || this.dragStopIdx === si) return;
            ev.preventDefault();
            const r = stRow.getBoundingClientRect();
            this.clearDropMarks();
            stRow.addClass(ev.clientY - r.top > r.height / 2 ? "is-drop-after" : "is-drop-before");
          };
          stRow.ondrop = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const from = this.dragStopIdx;
            this.clearDropMarks();
            if (from == null || from === si) return;
            const r = stRow.getBoundingClientRect();
            const after = ev.clientY - r.top > r.height / 2;
            let to = si + (after ? 1 : 0);
            if (from < to) to -= 1;
            this.dragStopIdx = null;
            this.host.moveStop(route.path, from, to);
          };
          // 段行（已解析站 ri → ri+1）：点选进状态栏改该段样式
          if (!isMissing && ri + 1 < route.stops.length) {
            const segSt = route.segStyles?.[ri] ?? {};
            const segSelNow = this.host.segSel?.path === route.path && this.host.segSel.idx === ri;
            const segRow = sub.createDiv({ cls: "fy-layer-item fy-seg-row2" });
            segRow.toggleClass("is-sel", segSelNow);
            const g2 = segRow.createSpan({ cls: "fy-thumb" });
            const svg2 = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            svg2.setAttribute("viewBox", "0 0 16 8");
            svg2.setAttribute("preserveAspectRatio", "none");
            const p2 = document.createElementNS("http://www.w3.org/2000/svg", "path");
            p2.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
            p2.setAttribute("fill", "none");
            p2.setAttribute("stroke", segSt.color ?? this.host.routeColor(route));
            p2.setAttribute("stroke-width", "1.6");
            if (segSt.dash && segSt.dash !== "solid") p2.setAttribute("stroke-dasharray", "4 3");
            svg2.appendChild(p2);
            g2.appendChild(svg2);
            segRow.createSpan({ cls: "fy-layer-item-name", text: `${stop!.name} → ${route.stops[ri + 1].name}` });
            const ov: string[] = [];
            if (segSt.dash) ov.push(segSt.dash === "solid" ? "实线" : segSt.dash === "dotted" ? "点线" : "虚线");
            if (segSt.width != null) ov.push(`宽${segSt.width}`);
            if (segSt.color) ov.push("改色");
            segRow.createSpan({ cls: "fy-n", text: ov.length ? ov.join(" · ") : "跟随整条" });
            segRow.title = "点击选中这一段，状态栏改它的样式";
            segRow.onclick = (ev) => {
              if (this.panelMultiMaybe(ev, `seg:${route.path}:${ri}`)) return;
              this.host.selectedRoutePath = route.path;
              this.host.segSel = { path: route.path, idx: ri };
              this.host.updateStatus(true);
              this.renderLayers();
            };
          }
        }
        if (route.stops.length < 2) {
          const more = sub.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "站点不足两站——点这里选中，用地图上方「＋ 加站」补齐" });
          more.title = "选中这条路线，地图上方编辑条会出现「＋ 加站」";
          more.onclick = () => {
            this.host.selectedRoutePath = route.path;
            this.host.updateStatus(true);
            this.host.dock!.refreshToolBody("routes");
            this.host.invalidate();
            new Notice("已选中：点地图上方编辑条的「＋ 加站」，再到地图上点标记或空白补站");
          };
        }
      }
    } else {
      const pp = place!;
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      const dot = glyph.createSpan({ cls: "fy-row-pin" });
      dot.style.background = pp.style?.color ?? this.host.colorOfPlace(pp);
      const multi = this.host.plugin.index.places.filter((x) => x.path === pp.path).length > 1;
      const nameEl = pr.createSpan({ cls: "fy-layer-item-name", text: pp.label || pp.title });
      nameEl.title = multi
        ? "多地点条目：名字在所属笔记的「地点:」列表里改（不改文件名）"
        : "显示名在属性面板「名称」里改；文件名不动";
      if (pp.start != null) {
        const spans = pp.spans && pp.spans.length > 1 ? pp.spans : null;
        const spanTxt = spans
          ? spans.map((s) => this.fmtSpanSlash(s.start, s.end)).join("；")
          : this.fmtSpanSlash(pp.start, pp.end);
        const span = pr.createSpan({ cls: "fy-n", text: spanTxt });
        span.title = `存在区间：${spanTxt}（笔记的「存在:」字段${spans ? "，多段生命" : ""}）`;
      }
      // 单击 = 只选中（与地图点标记同一条路径）；双击行空白才飞过去（与「聚焦」同一规则）
      pr.onclick = (ev) => {
        if (this.panelMultiMaybe(ev, id)) return;
        this.panelItemClick(pr, id, () => this.host.select(pp, { fromPanel: true }));
      };
      pr.oncontextmenu = (ev) => {
        ev.preventDefault();
        const menu = new Menu();
        menu.addItem((mi) =>
          mi.setTitle("发送至图层…").setIcon("corner-down-right").onClick(() => {
            const m = new Menu();
            this.sendToLayerMenu(m, false, (name) => {
              if (!name) return;
              const before = this.host.settingsSnap();
              this.movePlaceToLayer(pp, name);
              const after = this.host.settingsSnap();
              this.host.pushOp(`移动 ${pp.label || pp.title} → ${name}`, () => this.host.restoreSettingsSnap(before), () => this.host.restoreSettingsSnap(after));
              this.renderLayers();
            });
            m.showAtMouseEvent(ev);
          })
        );
        menu.addItem((mi) => {
          mi.setTitle(rowHidden ? "显示" : "隐藏").setIcon(rowHidden ? "eye" : "eye-off");
          mi.onClick(() => eye.onclick!(ev));
        });
        menu.addSeparator();
        menu.addItem((mi) =>
          mi
            .setTitle("删除标点（只摘插件字段，文件保留）")
            .setIcon("eraser")
            .onClick(() => void this.unmarkPlace(pp))
        );
        menu.showAtMouseEvent(ev);
      };
      // 双击行空白 = 聚焦到点；双击**名字** = 改名（名字自己的 ondblclick）
      // 单击已经只选中，这里补一次选中再走与「聚焦」按钮同一份规则
      pr.ondblclick = (ev) => {
        const t = ev.target as HTMLElement | null;
        if (t?.closest(".fy-layer-item-name, .fy-layer-name-input")) return;
        this.host.select(pp, { fromPanel: true });
        this.focusSelected();
      };
    }
    // 拖行（批③b）：落下取邻行 z 中点写 stackOrder；跨组落点顺带改归属。
    // 拖的是多选集里的一项 = 整个多选一起拖（PS 同款）
    pr.ondragstart = (ev) => {
      const ids = this.host.panelSelIds.has(id) && this.host.panelSelIds.size > 1 ? [...this.host.panelSelIds] : [id];
      this.dragRow = { kind, id, layerName, label: route ? route.name : place!.label || place!.title, ids };
      ev.dataTransfer?.setData("text/plain", id);
      // 演出台谱面只认这个类型：p:<place id> / r:<route path>。
      // 图层行自己的拖拽仍靠 dragRow 状态，不依赖 dataTransfer。
      ev.dataTransfer?.setData("application/x-fangyu-material", (route ? "r:" : "p:") + id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "copyMove";
      pr.addClass("is-dragging");
    };
    pr.ondragend = () => {
      pr.removeClass("is-dragging");
      this.dragRow = null;
      this.clearDropMarks();
    };
    pr.ondragover = (ev) => {
      if (!this.dragRow || this.dragRow.id === id) return;
      ev.preventDefault();
      const r = pr.getBoundingClientRect();
      const after = ev.clientY - r.top > r.height / 2;
      this.clearDropMarks();
      pr.addClass(after ? "is-drop-after" : "is-drop-before");
    };
    pr.ondrop = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const drag = this.dragRow;
      this.clearDropMarks();
      if (!drag || drag.id === id) return;
      const r = pr.getBoundingClientRect();
      this.dropRowOn(drag, z, layerName, ev.clientY - r.top > r.height / 2, id);
    };
  }

  /** 行落点：与目标行的显示邻域取 z 中点写 stackOrder；跨组顺带改归属。
   *  面板显示序 = z 降序，落下位置换算回画序的邻域再取中点。 */
  dropRowOn(
    drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] },
    targetZ: number,
    targetLayerName: string,
    after: boolean,
    targetId: string
  ) {
    if (!targetLayerName && drag.kind === 1) return; // 未挂靠组只收路线
    const layerPlaces = this.host.plugin.index.places.filter((pp) => this.host.placeLayer.get(pp.id) === targetLayerName);
    const disp = this.stackItemsOf(targetLayerName, layerPlaces, this.host.routesForDraw(this.host.routesInGroup(targetLayerName))).slice().reverse();
    const ti = disp.findIndex((it) => (it.kind === 0 ? (it.ref as FangyuRoute).path : (it.ref as Place).id) === targetId);
    if (ti < 0) return;
    let z: number;
    if (!after) {
      const above = disp[ti - 1];
      z = above ? (above.z + disp[ti].z) / 2 : disp[0].z + 1;
    } else {
      const below = disp[ti + 1];
      z = below ? (disp[ti].z + below.z) / 2 : disp[disp.length - 1].z - 1;
    }
    void this.moveRowsToGroup(drag, targetLayerName);
    const snapBefore = this.host.settingsSnap();
    const so = (this.host.plugin.settings.stackOrder ??= {});
    for (const mid of drag.ids) so[mid] = z;
    const snapAfter = this.host.settingsSnap();
    void this.host.plugin.saveSettings();
    this.host.pushOp(`拖动 ${drag.ids.length > 1 ? `${drag.ids.length} 项` : drag.ids.length === 1 ? drag.label : "选区"}`, () => this.host.restoreSettingsSnap(snapBefore), () => this.host.restoreSettingsSnap(snapAfter));
    this.renderLayers();
    this.host.invalidate();
  }

  /** 行落进组头：进该组栈顶（z = 组内最高 + 1；空组 = 标点基线） */
  dropRowIntoGroup(drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] }, layerName: string) {
    if (!layerName && drag.kind === 1) return;
    const snapBefore = this.host.settingsSnap();
    void this.moveRowsToGroup(drag, layerName);
    const layerPlaces = this.host.plugin.index.places.filter((pp) => this.host.placeLayer.get(pp.id) === layerName);
    const items = this.stackItemsOf(layerName, layerPlaces, this.host.routesForDraw(this.host.routesInGroup(layerName)));
    const top = items.length ? Math.max(...items.map((it) => it.z)) : MARKER_BASE - 1;
    const so = (this.host.plugin.settings.stackOrder ??= {});
    for (const mid of drag.ids) so[mid] = top + 1;
    const snapAfter = this.host.settingsSnap();
    void this.host.plugin.saveSettings();
    this.host.pushOp(`移动 ${drag.ids.length > 1 ? `${drag.ids.length} 项` : drag.ids.length === 1 ? drag.label : "选区"} → ${layerName || "未挂靠"}`, () => this.host.restoreSettingsSnap(snapBefore), () => this.host.restoreSettingsSnap(snapAfter));
    this.renderLayers();
    this.host.invalidate();
  }

  /** 跨组拖的归属半边：路线写笔记「挂靠」，标点走成员表手术（选集内逐个） */
  async moveRowsToGroup(drag: { kind: 0 | 1; id: string; layerName: string; label: string; ids: string[] }, layerName: string) {
    const writes: string[] = [];
    for (const mid of drag.ids) {
      if (mid === drag.id && drag.ids.length > 1) continue; // 目标行自己最后统一处理
      const place = this.host.plugin.index.places.find((pp) => pp.id === mid);
      if (place) this.movePlaceToLayer(place, layerName);
      else writes.push(mid);
    }
    await this.writeRouteFields(writes, ["挂靠", "layer"], layerName || null, `移动 ${drag.label} → ${layerName || "未挂靠"}`);
  }

  /** 标点跨层拖动：目标层 members 收进、源层 members 移除（PS 式收纳）。
   *  若源层靠筛选规则命中该点，规则会继续把它算回去——如实提示。 */
  movePlaceToLayer(p: Place, targetLayerName: string) {
    const s = this.host.plugin.settings;
    const dst = s.layers.find((l) => l.name === targetLayerName);
    if (!dst) return;
    const src = this.host.layerOf(p);
    if (src?.id === dst.id) return;
    let filterBound = false;
    if (src) {
      if (src.members?.length) src.members = src.members.filter((x) => x !== p.path);
      if (layerMatches(src.filter, p, src.members)) filterBound = true;
    }
    dst.members = [...new Set([...(dst.members ?? []), p.path])];
    this.host.afterLayerMembershipChange();
    if (filterBound) new Notice(`「${p.label || p.title}」仍被「${src!.name}」的筛选规则命中——彻底移出请调整该层规则`);
    else new Notice(`「${p.label || p.title}」已移入「${dst.name}」`);
  }

  /** 搜索过滤：只切行的 display，不重建 DOM（输入框不会失焦）。
   *  「未收纳」是虚拟行，搜索时一并收起。 */
  applyLayerFilter() {
    const q = this.layerFilter.trim().toLowerCase();
    let shown = 0;
    const listEl = this.host.layersEl;
    // 展开组的内容块是行的**兄弟**：行被过滤掉时内容必须一起藏，
    // 否则筛剩 1 行仍然溢出、竖轨收不掉
    const setRow = (row: HTMLElement, on: boolean) => {
      row.style.display = on ? "" : "none";
      const next = row.nextElementSibling as HTMLElement | null;
      if (next && next.parentElement === listEl && next.classList.contains("fy-layer-content"))
        next.style.display = on ? "" : "none";
    };
    listEl?.querySelectorAll<HTMLElement>(".fy-layer-row").forEach((row) => {
      if (row.classList.contains("is-unowned")) {
        setRow(row, !q);
        return;
      }
      const hit = !q || (row.dataset.name || "").includes(q);
      setRow(row, hit);
      if (hit) shown++;
    });
    if (this.layersNoMatchEl) this.layersNoMatchEl.style.display = q && shown === 0 ? "" : "none";
    syncScrollRail(listEl);
  }

  /** 当前过滤下可见的层行（虚拟行不算命中，它没有层名可匹配） */
  private layerHitRows(): HTMLElement[] {
    const q = this.layerFilter.trim().toLowerCase();
    if (!q) return [];
    return Array.from(
      this.host.layersEl?.querySelectorAll<HTMLElement>(".fy-layer-row") ?? []
    ).filter((r) => !r.classList.contains("is-unowned") && r.style.display !== "none");
  }

  private layerHitCount(): number {
    return this.layerHitRows().length;
  }

  /** ↑↓ 跳到上/下一个命中的分组：滚进视野 + 选中（与点行的语义一致） */
  private stepLayerHit(sf: SearchField, dir: 1 | -1) {
    const rows = this.layerHitRows();
    if (!rows.length) return;
    const i = stepHits(rows, dir, this.layerHitPos, (el) => {
      el.scrollIntoView({ block: "nearest" });
      const name = el.dataset.name || "";
      const l = this.host.plugin.settings.layers.find((x) => x.name.toLowerCase() === name);
      if (l) this.focusLayerRow(l.id);
    });
    if (i >= 0) {
      this.layerHitPos = i;
      sf.setPos(i, rows.length);
    }
  }

  clearDropMarks() {
    this.host.layersEl?.querySelectorAll(".is-drop-before, .is-drop-after").forEach((n) => {
      n.classList.remove("is-drop-before", "is-drop-after");
    });
  }

  /** 拖动排序：把 dragId 插到 targetId 的上/下，然后把整串 order 重写成 10 的步长。
   *  重写而不是插小数，是为了不让 order 越用越碎（旧档里已经有一堆 maxOrder+1）。 */
  moveLayer(dragId: string, targetId: string, after: boolean) {
    const sorted = [...this.host.plugin.settings.layers].sort((a, b) => b.order - a.order);
    const from = sorted.findIndex((x) => x.id === dragId);
    if (from < 0) return;
    const [moved] = sorted.splice(from, 1);
    let to = sorted.findIndex((x) => x.id === targetId);
    if (to < 0) return;
    if (after) to += 1;
    sorted.splice(to, 0, moved);
    // 栈顶 order 最大：从上往下递减
    sorted.forEach((l, i) => {
      l.order = (sorted.length - i) * 10;
    });
    // 层序变了 → 点的归属可能换层（B1 上层优先）
    this.host.afterLayerMembershipChange();
  }

  /** 图层行缩略图（PS 式）：小方块里画这一层真实的形状+颜色+大小。
   *  比纯色点多给出「形状」「大小」两个信息，扫列表时能直接认出层。 */
  layerThumb(l: DockLayer): HTMLElement {
    const box = document.createElement("div");
    box.className = "fy-layer-thumb fy-layer-thumb-ico";
    // 图层有自己的图标（默认文件夹，右键可换）——不再与成员项共用形状缩略图
    setIcon(box, l.icon || "folder");
    box.title = "图层图标（右键更改）";
    box.oncontextmenu = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.layerIconMenu(l, ev);
    };
    return box;
  }

  /** 图层顶部属性条：PS 图层面板顶部的「混合模式 + 不透明度」。
   *  混合模式那一格换成**演出角色**（语义最接近：这层怎么和下面的层合成），
   *  右边是不透明度，作用于选中层；没选中时整条禁用（PS 同）。 */
  renderLayersTop() {
    const el = this.host.layersTopEl;
    if (!el) return;
    const s = this.host.plugin.settings;
    const sel = this.host.selectedLayerId ? s.layers.find((x) => x.id === this.host.selectedLayerId) ?? null : null;

    // ① 搜索行（刻度尺式共用组件）：按名字过滤列表。
    //    不重建 DOM——只切行的 display，输入框才不会每敲一个字就失焦
    const sf = makeSearchField(el, {
      placeholder: "搜索图层",
      cls: "fy-layers-search",
      onChange: (q) => {
        this.layerFilter = q;
        this.layerHitPos = 0;
        this.applyLayerFilter();
        sf.report(this.layerHitCount(), this.host.plugin.settings.layers.length);
      },
      onStep: (dir) => this.stepLayerHit(sf, dir),
      onEscape: () => sf.input.blur(),
    });
    this.layerSearch = sf;
    sf.setValue(this.layerFilter);

    // ② 不透明度那一行（PS 的混合模式槽不再放枚举——动效挪去「属性」面板按参数调）
    const blend = el.createDiv({ cls: "fy-layers-blend" });
    blend.createSpan({ cls: "fy-layers-lbl", text: "不透明" });

    const slider = blend.createEl("input", { type: "range", cls: "fy-layers-op", attr: { min: "0", max: "100" } });
    slider.value = String(Math.round((sel?.alpha ?? 1) * 100));
    slider.disabled = !sel;
    const val = blend.createSpan({ cls: "fy-layers-opval", text: `${Math.round((sel?.alpha ?? 1) * 100)}%` });
    slider.title = sel ? "不透明度（双击恢复 100%）" : "先选中一个图层";
    slider.oninput = () => {
      if (!sel) return;
      sel.alpha = Number(slider.value) / 100;
      val.setText(`${slider.value}%`);
      this.host.invalidate();
    };
    slider.onchange = () => {
      if (sel) void this.host.plugin.saveSettings();
    };
    slider.ondblclick = () => {
      if (!sel) return;
      sel.alpha = 1;
      slider.value = "100";
      val.setText("100%");
      void this.host.plugin.saveSettings();
      this.host.invalidate();
    };
  }

  /** 图层底部图标条：PS 的 fx / 新建 / 删除 那一排（无文字，靠 tooltip）。
   *  方舆多两个领域动作：引入标点、在此层创建标点。 */
  renderLayersBar() {
    const bar = this.host.layersBarEl;
    if (!bar) return;
    bar.empty();
    const sel = this.host.selectedLayerId ? this.host.plugin.settings.layers.find((x) => x.id === this.host.selectedLayerId) ?? null : null;
    const mk = (icon: string, title: string, fn: () => void, needSel = false) => {
      const b = bar.createEl("button", { cls: "fy-layer-bar-btn", attr: { "aria-label": title } });
      setIcon(b, icon);
      if (needSel && !sel) {
        b.addClass("is-disabled");
        b.title = `${title}（先选中一个图层）`;
      } else {
        b.title = title;
        b.onclick = () => fn();
      }
      return b;
    };
    mk("plus", "新建图层", () => this.host.addLayer());
    mk("route", "连线模式：在地图上点两个标记建线（Esc 退出）；弹窗建线见原「路线」面板", () => this.host.enterConnectMode());
    const numbering = this.host.plugin.settings.lineNumbering === true;
    const numBtn = mk("hash", numbering ? "关闭标号：不在图上与「线」上显示序号" : "开启标号：在图上与「线」子项上显示骨架序号", () => {
      this.host.plugin.settings.lineNumbering = !numbering;
      void this.host.plugin.saveData(this.host.plugin.settings);
      this.renderLayers();
      this.host.invalidate();
    });
    numBtn.toggleClass("is-active", numbering);
    mk("map-pin", "引入标点：把库里已有的标点笔记收进这层", () => this.host.importPlacesToLayer(this.host.selectedLayerId!), true);
    mk(NEW_PLACE_ICON, "在此层新建标点：点地图定位 → 起名，写一篇普通地点笔记", () => this.host.createPlaceInLayer(this.host.selectedLayerId!), true);
    bar.createSpan({ cls: "fy-layer-bar-sp" });
    // 聚焦：选中了标点/路线才亮；规则与行双击共用 focusSelected()
    this.focusBtn = mk("crosshair", "聚焦", () => this.focusSelected());
    this.updateFocusBtn();
    mk("trash-2", "删除图层（只删层，笔记不动）", () => this.deleteLayer(this.host.selectedLayerId!), true);
  }

  /** 批量写路线字段：等全部落盘，失败的条目汇总提示（M3） */
  private async writeRouteFields(paths: string[], keys: string[], value: string | null, label: string): Promise<void> {
    if (!paths.length) return;
    const results = await Promise.allSettled(paths.map((path) => this.host.writeRouteField(path, keys, value, label)));
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    if (!failed.length) return;
    const reason = failed[0].reason;
    new Notice(
      `${label}：${failed.length}/${paths.length} 条写回失败${reason instanceof Error ? `（${reason.message}）` : ""}`
    );
  }

  /** 删层：只动 settings.layers，笔记与坐标一律不动；Ctrl+Z 可撤销 */
  deleteLayer(id: string) {
    const s = this.host.plugin.settings;
    const l = s.layers.find((x) => x.id === id);
    if (!l) return;
    const before = this.host.settingsSnap();
    const idx = s.layers.indexOf(l);
    if (idx >= 0) s.layers.splice(idx, 1);
    if (this.host.selectedLayerId === id) this.host.selectedLayerId = null;
    const after = this.host.settingsSnap();
    this.host.afterLayerMembershipChange();
    this.host.pushOp(
      `删除图层「${l.name}」`,
      () => this.host.restoreSettingsSnap(before),
      () => this.host.restoreSettingsSnap(after)
    );
    new Notice(`已删除图层「${l.name}」（Ctrl+Z 可撤销；标点笔记不受影响）`);
  }

  /** 打开某个工具面板（不存在就补一个槽位）——双击图层行 = 打开「属性」 */
  /** 新建地点弹窗的图标候选：内置在前、自定义在后；并给一个「新建图标」回调 */

}
