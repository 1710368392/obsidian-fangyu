import { App, Notice, PluginSettingTab, Setting } from "obsidian";
import { listEarthBackups, restoreEarthBackup } from "./store/earthWriter";
import { listNoteBackups } from "./store/noteBackup";
import { buildLookPreset, applyLookPreset, readLookPreset, writeLookPreset } from "./store/lookPreset";
import type FangyuPlugin from "./main";
import type { GlobeViewMode } from "./map/globe";
import { setDiagLevel, type DiagLevel } from "./util/diagTrace";
import { renderBrushLibrary } from "./ui/brushLibrary";
import { FX_STYLE_OPTIONS } from "./map/fx";
import { iconRulesAll } from "./map/icons";
import type { HistoryMaskStroke } from "./history/mask";
import { isTerrainTileSet } from "./map/render/terrain";
import {
  availableTerrainPacks,
  installTerrainPack,
  listInstalledTerrainPacks,
  removeInstalledTerrainPack,
  type AvailableTerrainPack,
} from "./map/terrainPack";

/** 一个可切换的底图世界：真实地理，或一张自有图片 */
export interface WorldDef {
  id: string;
  name: string;
  /** 图片世界必填：库内相对路径 */
  image?: string;
  /** 地理世界填 geo；图片世界留空 */
  kind?: "geo" | "image";
}

/** 当前缩放档的边界可见度（0–1）。档位由 zoom 自动计算，不持久化。 */
export interface OutlineLevels {
  continent: number;
  country: number;
  admin1: number;
  admin2: number;
  admin3: number;
}

export const LEVEL_LABELS: Array<[keyof OutlineLevels, string, string]> = [
  ["continent", "洲", "陆地与大洲海岸线（世界）"],
  ["country", "国", "国界与海岸线"],
  ["admin1", "省", "一级行政区：中国=省，外国=州/大区"],
  ["admin2", "市", "二级行政区：中国=地级市；外国=内置最细可用区划"],
  ["admin3", "县", "三级行政区：中国=区县"],
];

/** 哪些层级有数据可用（中国区级随插件内置；外国二级区按国家导入） */
export const LEVEL_AVAILABLE: Record<keyof OutlineLevels, boolean> = {
  continent: true,
  country: true,
  admin1: true,
  admin2: true,
  admin3: true,
};

export interface DockLayer {
  id: string;
  /** 显示名，可随时改；不改笔记里的「类型」 */
  name: string;
  groupId?: string;
  /** 栈内顺序：大 = 更靠上（更前、优先级更高） */
  order: number;
  /** 取内容的规则（AND 组合）；全空 = 匹配全部 */
  filter: { type?: string; tag?: string; dir?: string };
  /** 样式（P2 才有编辑 UI，先存） */
  style: {
    color?: string;
    shape?: "circle" | "square" | "diamond" | "triangle";
    size?: number;
    stroke?: boolean;
    /** 聚合气泡组名字号（旧语义，勿动） */
    labelSize?: number;
    /** 点名字号默认值；未设 = 权重公式（笔记 `样式:字号` 优先） */
    pointLabelSize?: number;
  };
  alpha: number;
  hidden: boolean;
  /** 锁定：不可选中、不可拖动 */
  locked: boolean;
  /** 迁移自动生成的层（自愈重排只动这些；用户手排/自建后清掉） */
  auto?: boolean;
  /** 图层图标（16 号：图层有自己的默认图标，右键缩略图可换）；
   *  空 = 默认文件夹图标。设置后该层标点的推导图标跟随它。 */
  icon?: string;
  /** 显式成员（笔记 path 列表，PS 式「把对象放进这层」）。
   *  与 filter 并存：命中规则 或 在成员表里都算本层。
   *  自建层默认无 filter，纯靠它收纳——「人物」「战役」这类层由用户自建，
   *  不再按笔记类型自动长出来（2026-10-24 用户要求空面板起步）。 */
  members?: string[];
  /** 本组挂靠的路线随播放头生长（属性面板「路线」开关） */
  routeTrace?: boolean;
  /** @deprecated 只保留 event 一种：本层没写 `动效:` 的点仍按 flash 爆闪。
   *  UI 已撤，新数据不再产生；`trace` 已并入 `routeTrace`（加载时自动迁移），
   *  `stage` / `note` 无任何使用点，一并移除（2026-12-03）。
   *  改动行为请直接写笔记的 `动效:`。 */
  role?: "event";
}

/** 废弃角色收敛（2026-12-03）：`role: trace` → `routeTrace: true`，
 *  `stage` / `note` 无使用点直接删，`event` 保留（替代它要改用户笔记）。
 *  返回是否有改动，调用方据此决定要不要落盘。 */
export function migrateLegacyLayerRoles(layers: DockLayer[]): boolean {
  let changed = false;
  for (const l of layers) {
    const legacy = (l as { role?: string }).role;
    if (!legacy) continue;
    if (legacy === "trace") {
      if (l.routeTrace !== true) { l.routeTrace = true; }
      delete (l as { role?: string }).role;
      changed = true;
    } else if (legacy !== "event") {
      delete (l as { role?: string }).role;
      changed = true;
    }
  }
  return changed;
}

export interface DockLayerGroup {
  id: string;
  name: string;
  order: number;
  collapsed?: boolean;
  hidden?: boolean;
  alpha?: number;
}

/** 视图书签：中心/缩放/年份或区间/聚焦/图层显隐；只存 settings，不写笔记。 */
export interface ViewBookmark {
  id: string;
  name: string;
  center: { lng: number; lat: number };
  zoom: number;
  year: number | null;
  range?: { start: number; end: number } | null;
  focus: { country: string; admin1: string };
  /** 被隐藏的图层 id（应用时其余图层恢复显示） */
  hiddenLayers: string[];
  at: number;
}

export type NewPlaceRecentMode = "obsidian" | "fangyu" | "mixed";

export interface NewPlaceRecentRecord {
  path: string;
  at: number;
}

export interface FangyuSettings {
  /** 用户图标库（导入的 SVG）：新建地点/图层面板里可选，渲染走同一个注册表 */
  customIcons?: import("./map/icons").CustomIcon[];
  /** 用户路线笔刷（新建/复制的笔刷）：路线笔记只存 brush id，渲染走注册表 */
  customRouteBrushes?: import("./index/routeBrushes").RouteBrush[];
  /** 新建路线的默认笔刷；空 = 按语义风格自动选 */
  defaultRouteBrushId?: string;
  /** 路线在组内的显示顺序：值大 = 更靠上 = 后画（压住下面的）。缺省按索引顺序 */
  routeOrder?: Record<string, number>;
  /** 栈序（16 号 PS 结构地基②）：元素 id（标点 place.id / 路线 path）→ 显式 z 值。
   *  面板拖行写入；小 = 先画 = 在下。缺省走 legacy 秩（路线整体在下、标点按索引在上）。 */
  stackOrder?: Record<string, number>;
  /** 行级显隐（16 号 PS 结构：每行有自己的眼睛）：元素 id → true = 不画。
   *  与组显隐叠加（组藏全藏，行眼可单独再关）；图版导出同受其约束。 */
  rowHidden?: Record<string, boolean>;
  /** 轨道锁：p:<id> / r:<path> / camera；演出台轨道头用 */
  rowLocked?: Record<string, boolean>;
  /** 底图模式：outline 只画轮廓（离线），online 用在线瓦片 */
  basemapMode: "outline" | "online";
  /** 简图上的离线纸色地形晕渲；球体/平面都生效，全球覆盖。 */
  terrainRelief?: boolean;
  /** 地形高清瓦片（z7 全球 / z9 中国与可选大洲包）；默认开，关掉回到三档旧图 */
  terrainTiles?: boolean;
  /** 地形强度：淡 / 标准 / 强 */
  terrainStrength?: "soft" | "normal" | "strong";
  /** 离线河流 / 湖泊（Natural Earth，公有领域） */
  waterLayer?: boolean;
  /** 湖面质感：距离场深浅（湖心深、近岸浅）；默认开，关掉回落纯平填 */
  waterTexture?: boolean;
  /** 历史政区层；数据在 data/history/ */
  historyLayer?: boolean;
  /** 切帧残影：旧疆域朱砂虚线短暂淡出（默认开） */
  historyGhost?: boolean;
  /** 历史范围：auto = 随视野在中国 / 世界之间切换 */
  historyScope?: "auto" | "cn" | "world";
  /** 历史年份跟随主时间轴（演出 / 播放 / 拖动） */
  historyFollowYear?: boolean;
  /** 政权配色覆盖：`packId:featureId` → #rrggbb */
  historyColors?: Record<string, string>;
  /** 自由涂抹蒙版：packId → frameYear → 笔画 */
  historyMasks?: Record<string, Record<string, HistoryMaskStroke[]>>;
  tileStyle: string;
  center: { lng: number; lat: number };
  zoom: number;
  screenshotFolder: string;
  /** 右键新建地点时写到哪个目录 */
  newNoteFolder: string;
  /** 新建地点的默认图层 */
  defaultLayer: string;
  /** 新建标点来源面板的「最近文件」规则 */
  newPlaceRecentMode: NewPlaceRecentMode;
  /** 方舆内编辑/使用过的笔记，按时间降序，最多保留 80 条 */
  newPlaceRecentNotes: NewPlaceRecentRecord[];
  /** 时间轴轨道面板（方案 C）开关 */
  showTracks?: boolean;
  /** 时间差分鬼影：上一年消失的点/路线用朱砂虚线留在图上作对照（只读） */
  timeGhosts?: boolean;
  /** 演出台高度（px）；缺省 540，拖动上限随地图高度 */
  showHeight?: number;
  /** 演出册（左列）宽度（px）；拉到最窄就只剩层号 */
  showPlWidth?: number;
  /** 属性面板「任务工作台」当前页签；跨类型共用，写盘保留 */
  propsWorkbenchTab?: "stage" | "look" | "data";
  /** 路线工作台：骨架 / 皮肤 / 动画（按图志隔离，不写路线笔记）
   *  旧字段：全库一份；新数据写 routeStudios，首次读取时自动迁移。 */
  routeStudio?: import("./show/routeStudioModel").RouteStudioData;
  /** 路线工作台数据：图志 id → 数据。切图志不串台。 */
  routeStudios?: Record<string, import("./show/routeStudioModel").RouteStudioData>;
  /** 骨架标号：在图上与图层面板的骨架行前显示序号（只作用于骨架，不含标点/路线） */
  lineNumbering?: boolean;
  /** 时间条左右控件组的横向位移（px，translateX）。只有用户亲手拖过、松手后才写这里，
   *  写了就固定在这个位置；没有这个字段 = 跟着画框贴边（按实际宽度现算，窗口变宽变窄都对齐）。
   *  窗口变窄时由 clampTimeGroups 夹回界内并回写。 */
  timeGroupX?: { left: number; right: number };
  /** 旧库演出册顺序兜底：故事笔记路径 → 序号。唯一权威是 `方舆/演出/index.json.showOrder`；
   *  这里只在索引缺失时用于读取、以及首次迁移的初始顺序，拖动不再写入。 */
  showOrder?: Record<string, number>;
  /** 演出数据落盘（v1）：轨道只写 `方舆/演出/`，顺序由 `index.json` 接管。
   *  默认开启；关闭 = 轨道/顺序只读（笔记 `轨道:` 只作只读回退，已写下的文件保留、不回删）。 */
  schemaV1?: boolean;
  /** 图数据（点位单一真源）：默认开；关时完全走笔记索引，读写都回退笔记。 */
  useEarthData?: boolean;
  /** 一次性迁移标记：扶正后把旧的 useEarthData=false 强制切到 true；之后用户手动关掉不再覆盖。 */
  earthPrimaryMigrated?: boolean;
  /** 用户最后一次手选年份：数字 = 该年；null = 全部年代；undefined = 从未手选过。
   *  自动播放/演出切场不写这里，避免下次重开停在自动初始化的上限年。 */
  lastUserYear?: number | null;
  /** 自定义世界（手绘图 / 扫描图） */
  worlds: WorldDef[];
  /** 底图地名总开关；具体显示国/省/市/县由缩放自动决定。 */
  outlineLabels: boolean;
  /** 边界总开关；具体显示哪一级由缩放自动决定。 */
  outlineEnabled: boolean;
  /** 简图：经纬网（仅平面模式，球体模式不画） */
  outlineGraticule: boolean;
  /** 球面经纬网：常规网格 + 赤道/本初子午线/180°经线 + 南北极（工具栏按钮切换，带渐强渐弱） */
  globeGraticule: boolean;
  /** 简图：比例尺 */
  outlineScaleBar: boolean;
  /** 简图：全国尺度下画南海诸岛小图 */
  outlineInset: boolean;
  /**
   * 球体视图：2026-10-28 起固定「始终球体」，不再提供自动/平面。
   * 字段保留给旧档迁移与导出序列化；引擎的 auto/flat 分支仅为兼容旧数据。
   */
  globeView: GlobeViewMode;
  /** 底图聚焦：只画这个国家（及其一级行政区）。空 = 不聚焦 */
  focus: { country: string; admin1: string };
  /** 右侧工具坞布局：收起(图标+浮窗)/展开(文字面板堆叠) 两态。
   *  slots = 图标栏/面板堆叠的槽位序列，一个槽位可只含一个工具，
   *  也可含多个「粘合成组」的工具（组内共享一个浮窗/面板，顶部标签切换） */
  toolDock: {
    mode: "collapsed" | "expanded";
    slots: Array<{
      tools: string[];
      /** 两态共享的开关状态：收起形态=浮窗显示；展开形态=内容展开 */
      open?: boolean;
      active?: string;
      /** 槽位脱离图标栏自由浮动（fx/fy = 浮动图标位置，浮窗贴其左缘） */
      floating?: boolean;
      /** 钉住（2026-10-25 Ⅳ·Q-B）：不被「点别的图标」互斥关掉、不被「点画布空白」收走；
       *  Esc 显式关闭照常。多个钉住浮窗可同屏（PS 多面板的折中） */
      pinned?: boolean;
      fx?: number;
      fy?: number;
      /** 浮窗宽度（左缘拖把手调，PS 式只往左扩）；缺省 264 */
      flyW?: number;
      /** 浮窗内容高度（下缘拖把手调）；缺省自适应（max-height 兜底） */
      flyH?: number;
    }>;
    /** 展开模式面板区宽度（可拖分隔条调节，上限跟随窗口） */
    panelW: number;
    /** 收起模式图标栏宽度（可拖分隔条调节；够宽时图标右侧显示工具名，对标 PS 宽栏） */
    railW?: number;
    /** 栏宽迁移标记：迁移过一次就不再判历史值，否则用户手动拖到该值会弹回。
     *  v3 = 30 那次（同时识别 46 与 26 两个历史默认） */
    railWv3?: boolean;
    /** 展开模式各工具调节后的内容高度（缺省用 TOOLS.defH） */
    heights: Record<string, number>;
  };
  /** 图层栈（方案 B）：order 大 = 更靠上（更前）；filter 决定从笔记里取哪些内容。
   *  内容永远来自笔记，这里只存「呈现与组织」——所以导出可复现。 */
  layers: DockLayer[];
  /** 图层组（P1 用，先落结构） */
  layerGroups: DockLayerGroup[];
  /** 图版：横版（默认竖版 A4） */
  plateLandscape: boolean;
  /** 图版：显示图例 */
  plateLegend: boolean;
  /** 图版风格（2026-10-26）：blueprint = 技术图纸（图框/分区/图签/刻度尺）；classic = 经典纸质 */
  plateTheme: "blueprint" | "classic";
  /** 图版导出倍率（1–3）：2 = A4 横版 388dpi（默认）；3 ≈ 580dpi，内存约 100MB，谨慎用 */
  plateScale: number;
  /** 按图层画图标（关闭则一律圆点） */
  markerIcons: boolean;
  /** 标点交互反馈档位（悬停/按下）。图版导出态永远关，与本字段无关。
   *  数值表在 `map/markerSpec.FEEDBACK`，这里只存档位名。 */
  markerFeedback: "off" | "subtle" | "medium" | "strong";
  /** 标点聚合早晚偏移 -2..2：正数更早抱团，负数更晚散开，0 保持原缩放档。
   *  只影响标点分档，不动底图瓦片层级。 */
  markerTierBias: number;
  /** 标点名字上图（视图类开关，不是长相）：关掉 = 只有点没有字。
   *  开与关都不改数据，权重档位在 `markerSpec.LABEL`。 */
  placeLabels: boolean;
  /** 点画布空白处时关闭浮窗（Q2 拍板：默认不关——浮窗是工作台，开着方便对照画布） */
  closeFlywinOnCanvasClick: boolean;
  /** 当前激活的演出笔记路径；空字符串 = 不点亮演出，继续浏览当前图志 */
  activeScene: string;
  /** 当前图志 id；空字符串 = 尚未建立成员表，由旧目录 scope 兼容推断。 */
  activeAtlasId?: string;
  /** 旧目录 scope 的兼容浏览范围；新图志成员与默认目录由图志文档决定。 */
  browseScope?: string;
  browseScopeName?: string;
  /** 三步上手的教练层是否已经出现/跳过过 */
  firstRunTourSeen?: boolean;
  /** 术语小注的一次性轻提示是否已经出现过 */
  termHintSeen?: boolean;
  /** 视图书签（中心/缩放/年份/区间/聚焦/图层显隐） */
  viewBookmarks?: ViewBookmark[];
  /** 演出音效开关（只在播放故事时出声；浏览地图不自动响） */
  soundEnabled?: boolean;
  /** 演出总音量 0–1 */
  soundVolume?: number;
  /** 演出画面特效开关（路线辉光 / 标点光环 / 交锋破阵 / 纸面氛围） */
  fxEnabled?: boolean;
  /** 画面特效强度 0.2–1.6（1 = 默认） */
  fxIntensity?: number;
  /** 画面风格：auto = 按故事名与素材推断 */
  fxStyle?: "auto" | "inkFire" | "goldStone" | "river" | "cavalry";
  /** 诊断追踪档位：off 不写日志 / lean（默认）只记生命周期 / full 连 draw 级高频事件与调用栈也记 */
  diagTrace?: DiagLevel;
}

export const DEFAULT_SETTINGS: FangyuSettings = {
  customIcons: [],
  customRouteBrushes: [],
  routeOrder: {},
  basemapMode: "outline",
  terrainRelief: false,
  terrainTiles: true,
  terrainStrength: "normal",
  waterLayer: true,
  waterTexture: true,
  historyLayer: false,
  historyScope: "auto",
  historyFollowYear: true,
  tileStyle: "8",
  center: { lng: 105, lat: 35 },
  zoom: 4.4,
  screenshotFolder: "工作区",
  newNoteFolder: "地图场景",
  defaultLayer: "场景参考",
  newPlaceRecentMode: "mixed",
  newPlaceRecentNotes: [],
  worlds: [],
  outlineLabels: true,
  outlineEnabled: true,
  outlineGraticule: true,
  globeGraticule: false,
  outlineScaleBar: true,
  outlineInset: true,
  globeView: "globe",
  focus: { country: "", admin1: "" },
  toolDock: {
    mode: "collapsed",
    // 默认分组与排序（上→下即栏内顺序）：图层 / 属性 / 绘制 / 历史。
    // 路线库已改成弹窗（从属性「外观」进入），不再占工具位。
    // 「图面」面板 2026-10-28 删除，能力全部搬到顶栏状态章；老档里的 canvas 槽
    // 由 dropLegacyTools 清掉；球面回正 2026-12-01 起放在时间条「演出台」之后。
    slots: [
      { tools: ["layers"] },
      { tools: ["props"], open: false },
      { tools: ["draw"], open: false },
      { tools: ["history"] },
    ],
    panelW: 300,
    railW: 30,
    heights: {},
  },
  layers: [],
  layerGroups: [],
  plateLandscape: false,
  plateLegend: true,
  plateTheme: "blueprint",
  plateScale: 2,
  markerIcons: true,
  placeLabels: true,
  markerFeedback: "subtle",
  markerTierBias: 0,
  closeFlywinOnCanvasClick: false,
  /** 时间轴轨道面板：默认收起，需要时从时间条上的「轨道」按钮开 */
  showTracks: false,
  timeGhosts: false,
  showHeight: 540,
  showPlWidth: 198,
  propsWorkbenchTab: "stage",
  routeStudio: { customPresets: [], skeletons: [], skins: {}, anims: {} },
  routeStudios: {},
  lineNumbering: false,
  showOrder: {},
  schemaV1: true,
  useEarthData: true,
  activeScene: "",
  activeAtlasId: "",
  browseScope: "",
  browseScopeName: "",
  firstRunTourSeen: false,
  termHintSeen: false,
  viewBookmarks: [],
  soundEnabled: true,
  soundVolume: 0.45,
  fxEnabled: true,
  fxIntensity: 1,
  fxStyle: "auto",
  diagTrace: "lean",
};

export class FangyuSettingTab extends PluginSettingTab {
  plugin: FangyuPlugin;
  /** 折叠状态只记在本次设置页实例里，不写 settings、不落盘。 */
  private collapsedSections = new Set<string>();

  constructor(app: App, plugin: FangyuPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    const searchBar = containerEl.createDiv({ cls: "fy-set-search" });
    const search = searchBar.createEl("input", {
      type: "search",
      placeholder: "搜索设置…（名称 / 说明）",
    });
    const searchCount = searchBar.createSpan({ cls: "fy-set-search-count" });

    new Setting(containerEl)
      .setName("显示模式")
      .setDesc(
        "只有两种：球体（离线简图，可旋转）与在线底图（高德瓦片，平铺）。" +
          "球体模式不提供平面投影——放大到任何一级都保持球面。"
      )
      .addDropdown((d) =>
        d
          .addOption("outline", "球体 · 离线简图")
          .addOption("online", "在线底图（高德瓦片）")
          .setValue(this.plugin.settings.basemapMode)
          .onChange(async (v) => {
            this.plugin.settings.basemapMode = v as "outline" | "online";
            await this.plugin.saveSettings();
            void this.plugin.applyBasemap();
          })
      );

    containerEl.createEl("h3", { text: "简图图面" });

    const toggles: Array<[keyof FangyuSettings, string, string]> = [
      [
        "terrainRelief",
        "地形晕渲（离线）",
        "纸色山体阴影，来自公共领域高程数据，不联网。球体与平面都生效；全球覆盖，中国及周边更细。",
      ],
      ["outlineEnabled", "边界（自动分档）", "按缩放自动显示大陆、国界、州/省界、市界、县界；上一级会逐渐退成淡参照。"],
      ["outlineLabels", "地名标注", "国名、省名、市名、区县名随边界档自动交接；挤不下时跳过。"],
      ["outlineGraticule", "经纬网（平面）", "每 10° 一条，极淡。球体模式另用工具栏的「经纬」按钮。"],
      [
        "globeGraticule",
        "经纬网（球体）",
        "常规网格 + 赤道、本初子午线、180° 经线与南北极；开关有渐强渐弱，强调线缓慢呼吸。与工具栏「经纬」按钮同源。",
      ],
      ["outlineScaleBar", "比例尺", "左下角，长度自动取整。"],
      ["outlineInset", "南海诸岛小图", "全国尺度下在右下角补一块南海，主图才框得满。"],
    ];
    for (const [key, name, desc] of toggles) {
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc)
        .addToggle((t) =>
          t.setValue(Boolean(this.plugin.settings[key])).onChange(async (v) => {
            (this.plugin.settings as any)[key] = v;
            await this.plugin.saveSettings();
            void this.plugin.applyBasemap();
          })
        );
    }

    new Setting(containerEl)
      .setName("地形强度")
      .setDesc("纸色晕渲的对比度；觉得太淡选「强」，太抢选「淡」。")
      .addDropdown((d) =>
        d
          .addOption("soft", "淡")
          .addOption("normal", "标准")
          .addOption("strong", "强")
          .setValue(this.plugin.settings.terrainStrength ?? "normal")
          .onChange(async (v) => {
            this.plugin.settings.terrainStrength = v as "soft" | "normal" | "strong";
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );

    // ---------- 地形细节（高清瓦片） ----------
    containerEl.createEl("h3", { text: "地形细节（高清）" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "全球 z7、中国 z9 按球面视野懒加载，只读离线。其他大洲的 z9 包可按需下载安装；" +
        "关闭总开关会回到全球 z4 / 亚洲 z6 / 中国 z7 三档。",
    });

    new Setting(containerEl)
      .setName("启用高清地形瓦片")
      .setDesc("默认开。关掉后不再加载任何分块，画面与升级前一致。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.terrainTiles !== false).onChange(async (v) => {
          this.plugin.settings.terrainTiles = v;
          await this.plugin.saveSettings();
          this.refreshTerrainPacks();
        })
      );

    const builtinTerrain = new Setting(containerEl).setName("内置：全球 z7 / 中国 z9");
    void (async () => {
      try {
        const dir = `${this.app.vault.configDir}/plugins/fangyu/data/terrain`;
        const doc = JSON.parse(await this.app.vault.adapter.read(`${dir}/tiles.json`));
        if (!isTerrainTileSet(doc)) throw new Error("tiles.json 结构不对");
        const parts = (doc.counts ?? []).map((c) => `z${c.zoom} ${c.tiles} 块`).join(" · ");
        const mb = ((doc.totalBytes ?? 0) / 1048576).toFixed(1);
        builtinTerrain.setDesc(`${parts || `${doc.tiles.length} 块`}；共 ${mb}MB。`);
      } catch {
        builtinTerrain.setDesc("内置清单缺失（data/terrain/tiles.json），请重新部署插件。");
      }
    })();

    const availTerrain = new Setting(containerEl).setName("可下载区域");
    void availableTerrainPacks(this.app).then((list: AvailableTerrainPack[]) => {
      availTerrain.setDesc(
        list.length
          ? list.map((r) => `${r.name} ${(r.bytes / 1048576).toFixed(1)}MB`).join(" · ") +
              "。下载后在下方「导入数据包」安装。"
          : "区域清单缺失（data/terrain/regions.json），请重新部署插件。"
      );
    });

    const terrainPackBox = containerEl.createDiv({ cls: "fy-set-terrainpacks" });
    const paintTerrainPacks = async () => {
      terrainPackBox.empty();
      let installed: Awaited<ReturnType<typeof listInstalledTerrainPacks>> = [];
      try {
        installed = await listInstalledTerrainPacks(this.app);
      } catch (e) {
        console.warn("[fangyu] 列出地形包失败", e);
      }
      if (!installed.length) {
        terrainPackBox.createEl("p", {
          cls: "setting-item-description",
          text: "尚未安装可选的 z9 大洲包。",
        });
        return;
      }
      for (const p of installed) {
        new Setting(terrainPackBox)
          .setName(p.name)
          .setDesc(`${p.tiles} 块 · ${(p.bytes / 1048576).toFixed(1)}MB`)
          .addButton((b) =>
            b
              .setButtonText("卸载")
              .setWarning()
              .onClick(async () => {
                if (!window.confirm(`卸载「${p.name}」地形包？卸载后该区域回到 z7。`)) return;
                try {
                  await removeInstalledTerrainPack(this.app, p.id);
                  this.refreshTerrainPacks();
                  await paintTerrainPacks();
                  new Notice(`方舆：已卸载 ${p.name}`);
                } catch (e) {
                  new Notice(`方舆：卸载失败\n${e instanceof Error ? e.message : String(e)}`, 9000);
                }
              })
          );
      }
    };
    void paintTerrainPacks();

    const terrainInput = containerEl.createEl("input", {
      attr: { type: "file", accept: ".fypack,application/octet-stream" },
    });
    terrainInput.style.display = "none";
    terrainInput.addEventListener("change", async () => {
      const f = terrainInput.files?.[0];
      if (!f) return;
      try {
        const rec = await installTerrainPack(this.app, await f.arrayBuffer(), f.name);
        this.refreshTerrainPacks();
        await paintTerrainPacks();
        new Notice(`方舆：已安装 ${rec.name}（${rec.tiles} 块）`);
      } catch (e) {
        new Notice(`方舆：安装失败\n${e instanceof Error ? e.message : String(e)}`, 9000);
      } finally {
        terrainInput.value = "";
      }
    });

    new Setting(containerEl)
      .setName("导入地形数据包")
      .setDesc("支持 .fypack（fangyu-terrain-pack/1），每洲一个文件。")
      .addButton((b) => b.setButtonText("选择文件…").onClick(() => terrainInput.click()));

    new Setting(containerEl)
      .setName("打开地形下载页")
      .setDesc("包与下载页放在库文件夹同级的 fangyu-terrain-packs/ 目录。")
      .addButton((b) => b.setButtonText("打开下载页").onClick(() => this.openTerrainPackPage()));

    new Setting(containerEl)
      .setName("地形数据来源与许可")
      .setDesc("AWS Terrain Tiles（SRTM / GMTED2010 / ETOPO1，公有领域高程）；晕渲图由方舆离线烘焙。");

    // ---------- 历史政区 ----------
    containerEl.createEl("h3", { text: "历史政区" });
    containerEl.createEl("p", {
      text: "中国历代与世界粗粒度两套数据包，均为简化示意，不是学术边界；现代国界仍按国标底图绘制。",
      cls: "setting-item-description",
    });
    new Setting(containerEl)
      .setName("开启历史政区")
      .setDesc("在地形之上叠政权填色与线义。顶栏「史」章可切范围与关键帧；时间条上方会出现历史时间轨。")
      .addToggle((t) =>
        t.setValue(!!this.plugin.settings.historyLayer).onChange(async (v) => {
          this.plugin.settings.historyLayer = v;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
          void this.plugin.applyBasemap();
        })
      );
    new Setting(containerEl)
      .setName("历史范围")
      .setDesc("自动 = 视野落在中国包范围内用中国数据，否则用世界数据；也可手动锁定。")
      .addDropdown((d) =>
        d
          .addOption("auto", "自动（随视野）")
          .addOption("cn", "中国")
          .addOption("world", "世界")
          .setValue(this.plugin.settings.historyScope ?? "auto")
          .onChange(async (v) => {
            this.plugin.settings.historyScope = v as "auto" | "cn" | "world";
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );
    new Setting(containerEl)
      .setName("跟随主时间轴")
      .setDesc("拖主时间条或播放演出时，历史年份同步到同一年（超出历史包范围的年份不跟随）。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.historyFollowYear !== false).onChange(async (v) => {
          this.plugin.settings.historyFollowYear = v;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("切帧残影")
      .setDesc("跳到下一个关键帧时，上一帧消失或变形的疆域以朱砂虚线短暂残影（约 0.9 秒）。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.historyGhost !== false).onChange(async (v) => {
          this.plugin.settings.historyGhost = v;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("配色与蒙版")
      .setDesc("政权配色按「数据包:政权」保存；蒙版是按帧保存的自由涂抹，只写插件设置，不改笔记。")
      .addButton((b) =>
        b.setButtonText("编辑当前帧配色").onClick(() => {
          void (this.plugin.app as any).commands?.executeCommandById?.("fangyu:history-edit-colors");
        })
      )
      .addButton((b) =>
        b.setButtonText("涂抹蒙版").onClick(() => {
          void (this.plugin.app as any).commands?.executeCommandById?.("fangyu:history-toggle-paint");
        })
      )
      .addButton((b) =>
        b.setButtonText("清除本帧蒙版").onClick(() => {
          void (this.plugin.app as any).commands?.executeCommandById?.("fangyu:history-clear-mask");
        })
      );

    // 球体视图固定在「始终球体」，不再给下拉（2026-10-28）

    // ---------- 边界数据 ----------
    containerEl.createEl("h3", { text: "边界数据" });
    containerEl.createEl("p", {
      text: "简图按层级画边界。中国区级与外国二级区都随插件内置，全部离线读取。",
      cls: "setting-item-description",
    });
    const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${(n / 1024).toFixed(0)}KB`);

    new Setting(containerEl)
      .setName("洲 / 国 / 省")
      .setDesc("已内置：世界陆地与 177 国（Natural Earth 1:110m，含中国）+ 中国省级（DataV），共约 700KB");

    new Setting(containerEl)
      .setName("外国一级行政区")
      .setDesc(
        "已内置：Natural Earth 1:10m admin-1，3.0MB（244 国 / 4388 个一级区，含中文名）。" +
          "世界视图下，一国在画面上够大就自动画出它的内部界；聚焦某国可在下拉里选到具体一级区。",
      );

    const citySetting = new Setting(containerEl).setName("市（中国地级市）");
    void this.plugin.admin2CacheInfo().then((info) => {
      citySetting.setDesc(
        info.cached
          ? `已内置离线包：${kb(info.size)}（475 个市/直辖市区）。点亮工具栏的「市」即可显示。`
          : "内置文件缺失（data/china-admin2.json），请重新部署插件。",
      );
    });

    const countySetting = new Setting(containerEl).setName("县（中国县级）");
    void this.plugin.admin3CacheInfo().then((info) => {
      countySetting.setDesc(
        info.cached
          ? `已内置离线包：${kb(info.size)}（2728 个区县）。点亮工具栏的「县」即可显示。`
          : "内置文件缺失（data/china-admin3.json），请重新部署插件。",
      );
    });

    // ---------- 外国二级区（全量内置） ----------
    containerEl.createEl("h3", { text: "外国二级区（高清内置）" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "全量随插件内置，离线读取，不需要导入或联网。每国取比现有 NE 一级区更细的一档（多数 ADM2，法国等用 ADM3），" +
        "几何抽稀 eps 0.003；聚焦该国并点亮工具栏「市」档即可看到内部界。",
    });

    const foreignSetting = new Setting(containerEl).setName("已内置：外国二级区高清");
    void this.plugin.foreignAdminInfo().then((info) => {
      foreignSetting.setDesc(
        info
          ? `${info.countries} 国 / ${info.units} 个单元 / ${kb(info.size)}。`
          : "内置清单缺失（data/world-admin2/manifest.json），请重新部署插件。",
      );
    });

    new Setting(containerEl)
      .setName("数据来源与许可")
      .setDesc(
        "geoBoundaries gbOpen（逐国许可不同，多数 CC BY 4.0 / PDDL）。随插件分发时保留来源与署名；" +
          "重新构建用 tools/build-foreign-admin.mjs --all --finest。",
      );

    containerEl.createEl("h3", { text: "工具坞" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "右侧工具坞的布局（图标栏/面板堆叠、槽位顺序、浮窗位置）会随操作自动记忆，无需在此配置。",
    });

    new Setting(containerEl)
      .setName("点画布空白处关闭浮窗")
      .setDesc("默认关：浮窗是工作台，开着方便对照画布（Photoshop 的浮动面板失焦会让位，这里把它变成可选）。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.closeFlywinOnCanvasClick).onChange(async (v) => {
          this.plugin.settings.closeFlywinOnCanvasClick = v;
          await this.plugin.saveSettings();
        })
      );

    containerEl.createEl("h3", { text: "标记" });

    new Setting(containerEl)
      .setName("按图层显示图标")
      .setDesc("院校画校舍、古迹画柱廊、餐馆画餐具……太小的地方仍用圆点。想强制某个地点用图标，在笔记里写「图标: school」。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.markerIcons).onChange(async (v) => {
          this.plugin.settings.markerIcons = v;
          await this.plugin.saveSettings();
          void this.plugin.applyBasemap();
        })
      );

    const iconRules = containerEl.createDiv({ cls: "fy-icon-rules" });
    iconRules.createDiv({
      cls: "fy-icon-rules-head",
      text: "图层名按下面顺序推导图标（先命中先用；笔记或图层显式指定的图标优先）",
    });
    for (const r of iconRulesAll()) {
      iconRules.createDiv({ cls: "fy-icon-rules-row", text: `${r.pattern} → ${r.label}` });
    }

    new Setting(containerEl)
      .setName("交互反馈")
      .setDesc("鼠标悬停 / 按下标点时的响应强度。图版导出与成片里永远不带反馈。")
      .addDropdown((d) =>
        d
          .addOption("off", "关")
          .addOption("subtle", "微（默认）")
          .addOption("medium", "中")
          .addOption("strong", "强")
          .setValue(this.plugin.settings.markerFeedback)
          .onChange(async (val) => {
            this.plugin.settings.markerFeedback = val as "off" | "subtle" | "medium" | "strong";
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );

    new Setting(containerEl)
      .setName("聚合早晚")
      .setDesc("正数更早抱团、负数更晚散开；0 是原来的缩放档。只动标点聚合，不改底图瓦片层级。")
      .addSlider((s) =>
        s.setLimits(-2, 2, 1)
          .setValue(this.plugin.settings.markerTierBias ?? 0)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.markerTierBias = v;
            await this.plugin.saveSettings();
            this.plugin.refreshViews();
          })
      );

    new Setting(containerEl)
      .setName("标点名字上图")
      .setDesc(
        "按权重自动分配，不占笔记也不占层样式：权重 3 必出（聚合时也单独画点带名）、权重 2 挤不下就让位、权重 1 只在选中时出。名字与省名共用同一套避让，数据注记优先。"
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.placeLabels).onChange(async (v) => {
          this.plugin.settings.placeLabels = v;
          await this.plugin.saveSettings();
          this.plugin.refreshViews();
        })
      );

    containerEl.createEl("h3", { text: "图版导出" });

    new Setting(containerEl)
      .setName("版式")
      .setDesc("竖版接近 A4，适合贴进文档；横版更宽，适合做封面。")
      .addDropdown((d) =>
        d
          .addOption("portrait", "竖版")
          .addOption("landscape", "横版")
          .setValue(this.plugin.settings.plateLandscape ? "landscape" : "portrait")
          .onChange(async (v) => {
            this.plugin.settings.plateLandscape = v === "landscape";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("显示图例")
      .setDesc("图版下方列出图层的颜色与名称。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.plateLegend).onChange(async (v) => {
          this.plugin.settings.plateLegend = v;
          await this.plugin.saveSettings();
        })
      );

    new Setting(containerEl)
      .setName("底图样式")
      .setDesc("高德栅格瓦片无需 key。两种样式的注记密度不同，切换后立即生效。")
      .addDropdown((d) =>
        d
          .addOption("8", "标准（含注记）")
          .addOption("7", "简洁（少注记）")
          .setValue(this.plugin.settings.tileStyle)
          .onChange(async (v) => {
            this.plugin.settings.tileStyle = v;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("新建地点目录")
      .setDesc("在地图上右键「在此新建地点」时，笔记写到这个目录（相对库根目录）。")
      .addText((t) =>
        t
          .setPlaceholder("地图场景")
          .setValue(this.plugin.settings.newNoteFolder)
          .onChange(async (v) => {
            this.plugin.settings.newNoteFolder = v.trim() || "地图场景";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("最近文件规则")
      .setDesc("新建标点来源面板置顶显示 20 条最近笔记。混合模式默认交替使用 Obsidian 与方舆的最近记录。")
      .addDropdown((d) =>
        d
          .addOption("obsidian", "Obsidian 最近")
          .addOption("fangyu", "方舆最近")
          .addOption("mixed", "混合（默认）")
          .setValue(this.plugin.settings.newPlaceRecentMode ?? "mixed")
          .onChange(async (v) => {
            this.plugin.settings.newPlaceRecentMode = v as NewPlaceRecentMode;
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("默认图层")
      .setDesc("新建地点时预选的图层，可填任意名字（不存在会自动成为新图层）。")
      .addText((t) =>
        t
          .setPlaceholder("场景参考")
          .setValue(this.plugin.settings.defaultLayer)
          .onChange(async (v) => {
            this.plugin.settings.defaultLayer = v.trim() || "未分类";
            await this.plugin.saveSettings();
          })
      );

    new Setting(containerEl)
      .setName("截图目录")
      .setDesc("导出的地图截图与诊断 JSON 存放位置（相对库根目录）。")
      .addText((t) =>
        t
          .setPlaceholder("工作区")
          .setValue(this.plugin.settings.screenshotFolder)
          .onChange(async (v) => {
            this.plugin.settings.screenshotFolder = v || "工作区";
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "路线笔刷库" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text:
        "笔刷是路线的视觉参数包（线型、箭头、流动、纹理、锥度……）。属性面板「外观」负责「用」，这里负责「管」：改名、换分组、复制、删除、整套导入导出。内置笔刷不可改，想调就先「另存为」。",
    });
    const brushBox = containerEl.createDiv({ cls: "fy-set-brush" });
    const paintBrush = () => {
      brushBox.empty();
      renderBrushLibrary(brushBox, { app: this.app, plugin: this.plugin, rerender: paintBrush });
    };
    paintBrush();

    containerEl.createEl("h3", { text: "素材包" });
    new Setting(containerEl)
      .setName("预置素材包 · 三国")
      .setDesc("插件自带一份三国图志示例：标点、路线册、五场演出。可以在弹窗里先浏览，再复制进自己的库；导入后全是普通笔记，能直接改。")
      .addButton((b) =>
        b
          .setButtonText("浏览 / 导入")
          .setCta()
          .onClick(() => this.plugin.openPresetBrowser())
      );

    containerEl.createEl("h3", { text: "声音" });
    new Setting(containerEl)
      .setName("演出音效")
      .setDesc("只在播放故事时出声：标点出现、路线出发、交战与章节。浏览地图不会自动响；首次播放需要点一下播放键解锁音频。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.soundEnabled !== false).onChange(async (v) => {
          this.plugin.settings.soundEnabled = v;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("音量")
      .setDesc("总音量；声音由程序化合成，不依赖外部音频文件。")
      .addSlider((sl) =>
        sl
          .setLimits(0, 100, 1)
          .setValue(Math.round((this.plugin.settings.soundVolume ?? 0.45) * 100))
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.soundVolume = v / 100;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "演出画面" });
    new Setting(containerEl)
      .setName("画面特效")
      .setDesc("播放故事时叠在地图上的路线辉光、行军彗尾、标点光环、交锋破阵与纸面氛围。只做屏幕效果，图版 / 截图导出不包含这一层。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.fxEnabled !== false).onChange(async (v) => {
          this.plugin.settings.fxEnabled = v;
          await this.plugin.saveSettings();
        })
      );
    new Setting(containerEl)
      .setName("画面风格")
      .setDesc("自动会按故事名和实际素材推断：战役 → 墨火，都邑/更替 → 金石，水战 → 江河水师，北伐/奔袭 → 铁骑尘土。")
      .addDropdown((d) => {
        for (const o of FX_STYLE_OPTIONS) d.addOption(o.value, o.label);
        return d.setValue(this.plugin.settings.fxStyle ?? "auto").onChange(async (v) => {
          this.plugin.settings.fxStyle = v as typeof this.plugin.settings.fxStyle;
          await this.plugin.saveSettings();
        });
      });
    new Setting(containerEl)
      .setName("画面强度")
      .setDesc("控制光晕、粒子与破阵的浓度；0.2 很克制，1.6 很浓烈。")
      .addSlider((sl) =>
        sl
          .setLimits(20, 160, 5)
          .setValue(Math.round((this.plugin.settings.fxIntensity ?? 1) * 100))
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.fxIntensity = v / 100;
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "图数据" });

    new Setting(containerEl)
      .setName("标点以 方舆/earth.yaml 为准")
      .setDesc(
        "开启后，标点的坐标 / 年代 / 图层 / 层级 / 权重 / 名称 / 外观从图数据读；新建标点、批量坐标化、拖点、属性面板、批量表（换层 / 改类型除外）都写回图数据。路线与演出仍留在笔记 / 演出 JSON。一篇笔记多个点的旧笔记继续读笔记，不会被图数据覆盖。图数据缺失或结构错误时，读写都自动回退笔记。"
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.useEarthData === true).onChange(async (v) => {
          this.plugin.settings.useEarthData = v;
          await this.plugin.saveSettings();
          await this.plugin.rebuildIndex();
        })
      );

    new Setting(containerEl)
      .setName("后台备份（插件管理）")
      .setDesc("图数据备份放在库根隐藏目录，最近 10 份、同一天只留最后一份，平时无需理会。")
      .addButton((b) =>
        b.setButtonText("查看备份").onClick(async () => {
          const list = await listEarthBackups(this.plugin.app);
          new Notice(
            list.length
              ? `方舆后台备份（${list.length} 份，最近在前）：\n` + list.slice(0, 10).map((x) => x.name).join("\n")
              : "方舆：暂无后台备份"
          );
        })
      )
      .addButton((b) =>
        b.setButtonText("恢复最近一份").onClick(async () => {
          const list = await listEarthBackups(this.plugin.app);
          if (!list.length) {
            new Notice("方舆：暂无可恢复的备份");
            return;
          }
          if (!window.confirm(`确定用「${list[0].name}」覆盖当前图数据？\n当前文件会先自动留底。`)) return;
          const r = await restoreEarthBackup(this.plugin.app, list[0].path);
          new Notice(r.message);
          if (r.ok) await this.plugin.rebuildIndex();
        })
      );

    containerEl.createEl("h3", { text: "数据安全" });

    new Setting(containerEl)
      .setName("批量写入留底")
      .setDesc(
        "批量表、批量坐标化、演出写回会先把原文留到库根隐藏目录；这里可查看或恢复最近一次。恢复前当前内容也会留底，恢复本身可回滚。"
      )
      .addButton((b) =>
        b.setButtonText("查看最近备份").onClick(async () => {
          const list = await listNoteBackups(this.plugin.app);
          if (!list.length) {
            new Notice("方舆：还没有批量写入备份");
            return;
          }
          new Notice(
            `方舆批量写入备份（${list.length} 份，最近在前）：\n` +
              list
                .slice(0, 5)
                .map((x) => {
                  const when = x.manifest.at.replace("T", " ").slice(0, 19);
                  return `${when} · ${x.manifest.label} · ${x.manifest.files.length} 篇`;
                })
                .join("\n"),
            12000
          );
        })
      )
      .addButton((b) =>
        b.setButtonText("恢复最近一次").onClick(async () => {
          await this.plugin.restoreLatestNoteBackup();
        })
      );

    containerEl.createEl("h3", { text: "外观 preset" });

    new Setting(containerEl)
      .setName("导出 / 导入外观")
      .setDesc(
        "把图层样式、层图标、不透明度导成 方舆/look.preset.json。换台机器或给朋友时套用；只搬长相，不动成员与筛选。"
      )
      .addButton((b) =>
        b.setButtonText("导出").onClick(async () => {
          const ok = await writeLookPreset(this.plugin.app, buildLookPreset(this.plugin.settings.layers));
          new Notice(ok ? "方舆：外观已导出到 方舆/look.preset.json" : "方舆：导出失败，看看控制台");
        })
      )
      .addButton((b) =>
        b.setButtonText("导入").onClick(async () => {
          const r = await readLookPreset(this.plugin.app);
          if (!r.preset) {
            new Notice(`方舆：${r.error ?? "读不到外观文件"}`);
            return;
          }
          const res = applyLookPreset(this.plugin.settings.layers, r.preset);
          this.plugin.settings.layers = res.layers;
          await this.plugin.saveSettings();
          await this.plugin.rebuildIndex();
          new Notice(
            `方舆：已套用 ${res.applied.length} 层${
              res.skipped.length ? `；${res.skipped.length} 层没有对应（${res.skipped.slice(0, 3).join("、")}）` : ""
            }`,
            8000
          );
        })
      );

    containerEl.createEl("h3", { text: "演出数据" });

    new Setting(containerEl)
      .setName("演出数据落盘（v1）")
      .setDesc(
        "把轨道写进 方舆/演出/，演出 id 与顺序改由 index.json 记；写入只落 JSON，笔记里的 `轨道:` 只作只读回退（迁移不删它）。文字/运镜/时基/调度仍写故事笔记。关闭 = 轨道/顺序一律只读，已写下的文件不会删。"
      )
      .addToggle((t) =>
        t.setValue(this.plugin.settings.schemaV1 !== false).onChange(async (v) => {
          this.plugin.settings.schemaV1 = v;
          await this.plugin.saveSettings();
          await this.plugin.syncShowData();
        })
      );

    containerEl.createEl("h3", { text: "诊断" });

    new Setting(containerEl)
      .setName("卡死追踪日志")
      .setDesc(
        "写 .obsidian/plugins/fangyu/diag-trace.log（超过 3MB 自动轮转，旧档留一份）。" +
          "精简=只记开图/重绘入口/切故事/切文字这类生命周期；完整=连每次重绘与调用栈一起记，只在排查卡死时开，日志会长得快。"
      )
      .addDropdown((d) =>
        d
          .addOption("off", "关闭")
          .addOption("lean", "精简（默认）")
          .addOption("full", "完整（含调用栈）")
          .setValue(this.plugin.settings.diagTrace ?? "lean")
          .onChange(async (v) => {
            const lvl = (v === "off" || v === "full" ? v : "lean") as DiagLevel;
            this.plugin.settings.diagTrace = lvl;
            setDiagLevel(lvl);
            await this.plugin.saveSettings();
          })
      );

    containerEl.createEl("h3", { text: "自定义世界" });
    containerEl.createEl("p", {
      cls: "setting-item-description",
      text: "把手绘图或扫描图当底图。笔记里写「世界: 名字」+「位置: 62%, 37%」就能挂上去，缩放、拖拽、时间轴都照常。",
    });

    const list = containerEl.createDiv({ cls: "fy-worlds" });
    this.renderWorlds(list);

    const addBar = containerEl.createDiv({ cls: "fy-world-add" });
    const nameInput = addBar.createEl("input", { type: "text", placeholder: "世界名，如 鬼宅" });
    const imgInput = addBar.createEl("input", { type: "text", placeholder: "底图路径，如 工作区/鬼宅平面图.png" });
    const addBtn = addBar.createEl("button", { text: "添加" });
    addBtn.onclick = async () => {
      const name = nameInput.value.trim();
      const image = imgInput.value.trim();
      if (!name) return;
      this.plugin.settings.worlds.push({ id: name, name, image: image || undefined, kind: "image" });
      await this.plugin.saveSettings();
      list.empty();
      this.renderWorlds(list);
      nameInput.value = "";
      imgInput.value = "";
    };

    const info = containerEl.createDiv({ cls: "fy-settings-info" });
    const st = this.plugin.index?.stats;
    info.setText(
      st
        ? `当前索引：${st.total} 个地点 · ${st.layers.length} 个图层 · 耗时 ${st.lastBuildMs}ms`
        : "索引尚未建立"
    );

    this.enhanceSettings(containerEl, search, searchCount);
  }

  /** 把 h3 之后到下一个 h3 之前的节点收进一个可折叠分节；顶部搜索框按名称/说明过滤。 */
  /** 地形包安装/卸载后：丢掉瓦片缓存与 GL 纹理，下一帧按新清单重读。 */
  private refreshTerrainPacks() {
    for (const leaf of this.app.workspace.getLeavesOfType("fangyu-map-view")) {
      const v = leaf.view as unknown as { refreshTerrainTiles?: () => void };
      v.refreshTerrainTiles?.();
    }
  }

  private openTerrainPackPage() {
    const base = (this.app.vault.adapter as any).basePath as string | undefined;
    if (!base) {
      new Notice("方舆：当前环境没有本地文件系统，无法打开下载页");
      return;
    }
    const root = base.replace(/[\\/][^\\/]+$/, "");
    const page = `${root}\\fangyu-terrain-packs\\index.html`;
    try {
      const req = (window as any).require ?? require;
      if (!req("fs").existsSync(page)) {
        new Notice(`方舆：没找到地形下载页\n${page}\n请先运行 tools/build-terrain-packs.py`, 9000);
        return;
      }
      void req("electron").shell.openPath(page);
    } catch (e) {
      new Notice(`方舆：打开下载页失败\n${e instanceof Error ? e.message : String(e)}`, 8000);
    }
  }

  private enhanceSettings(containerEl: HTMLElement, search: HTMLInputElement, countEl: HTMLElement) {
    const searchBar = search.parentElement;
    const blocks = Array.from(containerEl.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== searchBar
    );
    const sections: Array<{ root: HTMLElement; title: string }> = [];

    const makeSection = (
      title: string,
      before: HTMLElement,
      nodes: HTMLElement[],
      titleEl?: HTMLElement
    ) => {
      const root = containerEl.createDiv({ cls: "fy-set-section" });
      containerEl.insertBefore(root, before);
      const h = titleEl ?? root.createEl("h3", { cls: "fy-set-title", text: title });
      root.appendChild(h);
      h.addClass("fy-set-title");
      h.setAttribute("role", "button");
      h.setAttribute("tabindex", "0");
      h.createSpan({ cls: "fy-set-chevron", text: "▾" });
      for (const n of nodes) root.appendChild(n);
      const toggle = () => {
        const collapsed = !root.hasClass("is-collapsed");
        root.toggleClass("is-collapsed", collapsed);
        if (collapsed) this.collapsedSections.add(title);
        else this.collapsedSections.delete(title);
      };
      h.addEventListener("click", toggle);
      h.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          toggle();
        }
      });
      if (this.collapsedSections.has(title)) root.addClass("is-collapsed");
      sections.push({ root, title });
      return root;
    };

    const intro: HTMLElement[] = [];
    let current: HTMLElement | null = null;
    for (const el of blocks) {
      if (el.tagName === "H3") {
        const title = (el.textContent ?? "").trim();
        current = makeSection(title, el, [], el);
      } else if (current) {
        current.appendChild(el);
      } else {
        intro.push(el);
      }
    }
    if (intro.length) {
      current = makeSection("基础", intro[0], []);
      for (const n of intro) current.appendChild(n);
    }

    const apply = () => {
      const q = search.value.trim().toLowerCase();
      let total = 0;
      for (const s of sections) {
        const titleHit = !!q && s.title.toLowerCase().includes(q);
        const items = Array.from(s.root.querySelectorAll<HTMLElement>(".setting-item"));
        let visible = 0;
        for (const item of items) {
          const hit = !q || titleHit || (item.textContent ?? "").toLowerCase().includes(q);
          item.toggleClass("fy-set-hidden", !hit);
          if (hit) visible++;
        }
        if (!items.length) visible = q ? (titleHit ? 1 : 0) : 1;
        s.root.toggleClass("fy-set-hidden", !!q && !visible);
        // 搜索时临时展开，清空搜索后回到用户原来的折叠状态。
        if (q) s.root.removeClass("is-collapsed");
        else s.root.toggleClass("is-collapsed", this.collapsedSections.has(s.title));
        total += visible;
      }
      countEl.setText(q ? `${total} 项匹配` : "");
    };
    search.addEventListener("input", apply);
    apply();
  }

  private renderWorlds(list: HTMLElement) {
    list.empty();
    const worlds = this.plugin.settings.worlds;
    if (worlds.length === 0) {
      list.createDiv({ cls: "fy-muted", text: "还没有自定义世界" });
      return;
    }
    for (const w of worlds) {
      const row = list.createDiv({ cls: "fy-world-row" });
      row.createSpan({ cls: "fy-world-name", text: w.name });
      row.createSpan({ cls: "fy-world-img", text: w.image || "（未配底图）" });
      const del = row.createEl("button", { cls: "fy-btn", text: "删除" });
      del.onclick = async () => {
        this.plugin.settings.worlds = worlds.filter((x) => x.id !== w.id);
        await this.plugin.saveSettings();
        list.empty();
        this.renderWorlds(list);
      };
    }
  }
}
