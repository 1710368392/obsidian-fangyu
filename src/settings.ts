import { App, PluginSettingTab, Setting } from "obsidian";
import type FangyuPlugin from "./main";
import { GLOBE_SWITCH_ZOOM, type GlobeViewMode } from "./map/globe";

/** 一个可切换的底图世界：真实地理，或一张自有图片 */
export interface WorldDef {
  id: string;
  name: string;
  /** 图片世界必填：库内相对路径 */
  image?: string;
  /** 地理世界填 geo；图片世界留空 */
  kind?: "geo" | "image";
}

/** 简图详细度：点亮的层级才画。
 *  键用中性名（admin1/2/3），界面按中国习惯显示 省/市/县——
 *  将来接外国一级行政区（美国的州、法国的大区）时不用再改结构。 */
export interface OutlineLevels {
  continent: boolean;
  country: boolean;
  admin1: boolean;
  admin2: boolean;
  admin3: boolean;
}

export const LEVEL_LABELS: Array<[keyof OutlineLevels, string, string]> = [
  ["continent", "洲", "陆地与大洲海岸线（世界）"],
  ["country", "国", "国界与海岸线"],
  ["admin1", "省", "一级行政区：中国=省，外国=州/大区"],
  ["admin2", "市", "二级行政区：中国=地级市（首次使用需联网下载约 4MB）"],
  ["admin3", "县", "三级行政区：中国=县（首次使用需联网下载约 10MB）"],
];

/** 哪些层级有数据可用（admin2 靠首次使用时下载） */
export const LEVEL_AVAILABLE: Record<keyof OutlineLevels, boolean> = {
  continent: true,
  country: true,
  admin1: true,
  admin2: true,
  admin3: true,
};

export interface FangyuSettings {
  /** 底图模式：outline 只画轮廓（离线），online 用在线瓦片 */
  basemapMode: "outline" | "online";
  tileStyle: string;
  center: { lng: number; lat: number };
  zoom: number;
  screenshotFolder: string;
  /** 右键新建地点时写到哪个目录 */
  newNoteFolder: string;
  /** 新建地点的默认图层 */
  defaultLayer: string;
  /** 自定义世界（手绘图 / 扫描图） */
  worlds: WorldDef[];
  /** 简图：省名标注 */
  outlineLabels: boolean;
  /** 简图：经纬网 */
  outlineGraticule: boolean;
  /** 简图：比例尺 */
  outlineScaleBar: boolean;
  /** 简图：全国尺度下画南海诸岛小图 */
  outlineInset: boolean;
  /** 简图详细度：哪些层级的边界参与绘制 */
  outlineLevels: OutlineLevels;
  /**
   * 球体视图：auto = 缩放过阈值自动在球/平面间切换（简图即球体）；
   * globe = 始终球体；flat = 始终平面（老行为）。
   */
  globeView: GlobeViewMode;
  /** 底图聚焦：只画这个国家（及其一级行政区）。空 = 不聚焦 */
  focus: { country: string; admin1: string };
  /** 图版：横版（默认竖版 A4） */
  plateLandscape: boolean;
  /** 图版：显示图例 */
  plateLegend: boolean;
  /** 按图层画图标（关闭则一律圆点） */
  markerIcons: boolean;
  /** 当前激活的场景笔记路径；空字符串 = 全库一图 */
  activeScene: string;
}

export const DEFAULT_SETTINGS: FangyuSettings = {
  basemapMode: "outline",
  tileStyle: "8",
  center: { lng: 105, lat: 35 },
  zoom: 4.4,
  screenshotFolder: "工作区",
  newNoteFolder: "地图场景",
  defaultLayer: "场景参考",
  worlds: [],
  outlineLabels: true,
  outlineGraticule: true,
  outlineScaleBar: true,
  outlineInset: true,
  outlineLevels: { continent: false, country: true, admin1: true, admin2: false, admin3: false },
  globeView: "auto",
  focus: { country: "", admin1: "" },
  plateLandscape: false,
  plateLegend: true,
  markerIcons: true,
  activeScene: "",
};

export class FangyuSettingTab extends PluginSettingTab {
  plugin: FangyuPlugin;

  constructor(app: App, plugin: FangyuPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName("底图模式")
      .setDesc("简图只画国界省界，没有道路和注记，完全离线；在线地图用于核对具体位置。")
      .addDropdown((d) =>
        d
          .addOption("outline", "简图（轮廓 · 离线）")
          .addOption("online", "在线地图（高德瓦片）")
          .setValue(this.plugin.settings.basemapMode)
          .onChange(async (v) => {
            this.plugin.settings.basemapMode = v as "outline" | "online";
            await this.plugin.saveSettings();
            void this.plugin.applyBasemap();
          })
      );

    containerEl.createEl("h3", { text: "简图图面" });

    const toggles: Array<[keyof FangyuSettings, string, string]> = [
      ["outlineLabels", "省名标注", "空间够时显示省名简称，挤不下就跳过。"],
      ["outlineGraticule", "经纬网", "每 10° 一条，很淡。"],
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

    // 球体视图：简图本身就是球，缩放过阈值自动展成平面
    new Setting(containerEl)
      .setName("球体视图")
      .setDesc(
        `自动：缩放低于 ${GLOBE_SWITCH_ZOOM} 画成球（拖拽旋转），以上展成平面——简图即球体。也可强制始终球体或始终平面。`
      )
      .addDropdown((d) =>
        d
          .addOption("auto", "自动（球 ↔ 平面）")
          .addOption("globe", "始终球体")
          .addOption("flat", "始终平面")
          .setValue(this.plugin.settings.globeView)
          .onChange(async (v) => {
            this.plugin.settings.globeView = v as GlobeViewMode;
            await this.plugin.saveSettings();
            void this.plugin.applyBasemap();
          })
      );

    // ---------- 边界数据 ----------
    containerEl.createEl("h3", { text: "边界数据" });
    containerEl.createEl("p", {
      text: "简图按层级画边界。内置的随插件分发；市级数据较大，首次使用时联网下载，之后离线。",
      cls: "setting-item-description",
    });
    const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${(n / 1024).toFixed(0)}KB`);

    new Setting(containerEl)
      .setName("洲 / 国 / 省")
      .setDesc("已内置：世界陆地与 176 国（Natural Earth 1:110m）+ 中国省级（DataV），共约 700KB");

    new Setting(containerEl)
      .setName("外国一级行政区")
      .setDesc("已内置：Natural Earth 50m admin-1，881KB（目前覆盖俄/美/印/印尼/巴西/加/南非/澳）");

    const citySetting = new Setting(containerEl).setName("市（中国地级市）");
    const refreshCityDesc = async () => {
      const info = await this.plugin.admin2CacheInfo();
      citySetting.setDesc(
        info.cached
          ? `已下载缓存（${kb(info.size)}）。数据源更新后可重新下载。`
          : "未下载。点亮工具栏的「市」或在下面点「下载」。",
      );
    };
    void refreshCityDesc();
    citySetting
      .addButton((b) =>
        b.setButtonText("下载 / 更新").onClick(async () => {
          b.setDisabled(true);
          await this.plugin.redownloadAdmin2();
          b.setDisabled(false);
          void refreshCityDesc();
        }),
      )
      .addButton((b) =>
        b.setButtonText("清除缓存").onClick(async () => {
          await this.plugin.clearAdmin2Cache();
          void refreshCityDesc();
        }),
      );

    const countySetting = new Setting(containerEl).setName("县（中国县级）");
    const refreshCountyDesc = async () => {
      const info = await this.plugin.admin3CacheInfo();
      countySetting.setDesc(
        info.cached
          ? `已下载缓存（${kb(info.size)}）。数据源更新后可重新下载。`
          : "未下载。点亮工具栏的「县」或在下面点「下载」（数据量大，需要几分钟）。",
      );
    };
    void refreshCountyDesc();
    countySetting
      .addButton((b) =>
        b.setButtonText("下载 / 更新").onClick(async () => {
          b.setDisabled(true);
          await this.plugin.redownloadAdmin3();
          b.setDisabled(false);
          void refreshCountyDesc();
        }),
      )
      .addButton((b) =>
        b.setButtonText("清除缓存").onClick(async () => {
          await this.plugin.clearAdmin3Cache();
          void refreshCountyDesc();
        }),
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
