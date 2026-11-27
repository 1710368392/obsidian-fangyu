import { Menu, setIcon } from "obsidian";
import { depthName } from "../settings";
import { bindTermHints, decorateTerm } from "./termHint";

export interface StatusBarModel {
  basemapMode: "outline" | "online";
  debugBaseLayers: { paper: boolean; sea: boolean; land: boolean; terrain: boolean };
  /** 简图地形晕渲开关（只在地形模式/简图下有效） */
  terrainRelief: boolean;
  /** 离线河流 / 湖泊开关 */
  waterOn: boolean;
  /** 历史政区：范围 + 当前年份 + 本期事件数 */
  history: {
    label: string;
    year: number;
    scope: "cn" | "world";
    scopeLabel: string;
    events: number;
  } | null;
  /** 图世界 / 球体 / 在线 */
  globe: string;
  showText: string;
  activeActName: string | null;
  solo: boolean;
  graticule: boolean;
  provinceTiers: boolean;
  /** 标点名字上图（顶栏「名字」章） */
  placeLabels: boolean;
  /** 演出声音 / 画面特效（与设置页写的是同一对设置项） */
  soundOn: boolean;
  fxOn: boolean;
  levelText: string;
  focusText: string;
  /** 浏览 / 演出 / 演示 + 当前年份，状态章第一枚 */
  modeText: string;
  modeKind: "browse" | "show" | "present";
  canExitShow: boolean;
  /** 聚焦不是空/全世界时才显示清除 × */
  focusClearable: boolean;
  selectedText: string;
  /** 「选中」章的素材色：跟谱面条同一套颜色（标点=层色 / 路线色 / 文字 / 镜头）；空 = 不染色 */
  selectedColor: string;
  /** 选中标点的样式快照，用来让 key 感知样式编辑 */
  selectedStyleJson: string;
  selectedRoutePath: string;
  segKey: string;
}

export interface StatusBarHost {
  model(): StatusBarModel;
  rebuildIndex(): Promise<void>;
  /** 只读扫描坏引用 / 空白故事 / 成员路径 */
  checkData(): void;
  /** 存当前视图书签 / 跳已有书签 */
  saveBookmark(): void;
  bookmarks(): Array<{ id: string; name: string; sub: string }>;
  applyBookmark(id: string): void;
  manageBookmarks(): void;
  resetFocus(): Promise<void>;
  exitShow(): void;
  tracksVisible(): boolean;
  toggleTracks(): void;
  splitRight(): void;
  runCommand(id: string): void;
  renderStyles(): void;
  /** 底图切换：简图（离线轮廓）/ 在线（高德瓦片） */
  setBasemap(mode: "outline" | "online"): void;
  /** 临时底图四层开关，不写设置 */
  toggleDebugBaseLayer(layer: "paper" | "sea" | "land" | "terrain"): void;
  /** 简图地形晕渲开关 */
  toggleTerrainRelief(): void;
  /** 离线河流 / 湖泊开关 */
  toggleWater(): void;
  /** 历史政区：循环到下一 / 上一关键帧（direction 默认 1） */
  cycleHistoryYear(direction?: number): void;
  /** 历史政区：中国 / 世界 / 自动 三档循环 */
  cycleHistoryScope(): void;
  /** 历史政区：打开本期事件 */
  openHistoryEvents(): void;
  /** 球面经纬网开关（球体模式） */
  toggleGraticule(): void;
  /** 省名分层显示开关 */
  toggleProvinceTiers(): void;
  /** 标点名字上图开关 */
  togglePlaceLabels(): void;
  /** 演出声音开关（唯一入口：状态栏；设置页与命令面板也读写同一项） */
  toggleSound(): void;
  /** 演出画面特效开关（唯一入口：状态栏；设置页与命令面板也读写同一项） */
  toggleFx(): void;
  /** 打开聚焦选择器（国家 / 一级行政区） */
  openFocusPicker(): void;
  /** 自定义底图世界（⋯ 菜单里的手动切换） */
  worlds(): Array<{ id: string; name: string }>;
  currentWorld(): string;
  setWorld(id: string): void;
  /** 打开插件设置页 */
  openSettings(): void;
  /** 打开预置素材包浏览器 */
  openPresets(): void;
  /** 当前边界档位：-1 关 / 0 省 / 1 市 / 2 县 */
  depth(): number;
  /** 循环下一档：关 → 省 → 市 → 县 → 关 */
  cycleDepth(): void;
}

/** 顶部状态栏：纯状态显示 + ⋯ 菜单。内容没变就不动 DOM（draw 每帧都会调）。 */
export class StatusBar {
  private bar!: HTMLElement;
  /** 图纸标题栏左侧的图名（2026-10-26） */
  private brandName!: HTMLElement;
  private chips!: HTMLElement;
  /** 边界层级按钮组（独立于 chips：chips 放不下会折叠，按钮不能跟着消失） */
  private levelsEl!: HTMLElement;
  private lastKey = "";
  stylesEl: HTMLElement | null = null;

  constructor(root: HTMLElement, private host: StatusBarHost) {
    this.build(root);
  }

  private build(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "fy-statusbar" });
    // 图纸标题栏：左边是「图名」，右边才是状态芯片（原来是光秃秃一排小字）
    const brand = bar.createDiv({ cls: "fy-sb-brand" });
    brand.createDiv({ cls: "l1", text: "FANGYU · WORKBENCH" });
    this.brandName = brand.createDiv({ cls: "l2", text: "方舆" });
    this.chips = bar.createDiv({ cls: "fy-status-chips" });
    // 边界层级：从「图面」面板搬一份到顶栏（面板里那份留着，两处同步）。
    // 挂进 chips 而不是 statusbar —— 它要排在「24 个地点」之后、「聚焦」之前那个位置，
    // 挂在外层会被 chips 的 flex 挤到整条栏的最右端去。
    this.levelsEl = this.chips.createDiv({ cls: "fy-sb-levels" });
    this.stylesEl = bar.createDiv({ cls: "fy-status-styles" });
    this.bar = bar;
    bindTermHints(bar);
    const kebab = bar.createEl("button", { cls: "fy-btn fy-icon-btn fy-status-more" });
    setIcon(kebab, "more-vertical");
    kebab.title = "更多";
    // 菜单的「点外面关闭」和按钮自己的 click 会抢同一下：记一下关闭时间，
    // 短时间内再点按钮只当成「刚才那下已经把菜单关了」，不要立刻又弹出来。
    let openMenu: Menu | null = null;
    let hiddenAt = 0;
    kebab.onclick = (ev) => {
      ev.stopPropagation();
      if (openMenu) {
        openMenu.hide();
        return;
      }
      if (performance.now() - hiddenAt < 180) return;
      const menu = new Menu();
      menu.addItem((mi) =>
        mi.setTitle("方舆设置").setIcon("settings").onClick(() => this.host.openSettings())
      );
      menu.addItem((mi) =>
        mi.setTitle("预置素材包").setIcon("package").onClick(() => this.host.openPresets())
      );
      menu.addItem((mi) =>
        mi.setTitle("快速跳转：标点 / 路线 / 演出…").setIcon("search").onClick(() => this.host.runCommand("quick-jump"))
      );
      menu.addItem((mi) =>
        mi.setTitle("保存当前视图书签…").setIcon("bookmark-plus").onClick(() => this.host.saveBookmark())
      );
      menu.addItem((mi) =>
        mi
          .setTitle("演示模式：只留字幕和播放条")
          .setIcon("play")
          .onClick(() => this.host.runCommand("show-mode"))
      );
      const bms = this.host.bookmarks();
      if (bms.length) {
        menu.addSeparator();
        menu.addItem((mi) => mi.setTitle("视图书签").setDisabled(true));
        for (const b of bms.slice(0, 8)) {
          menu.addItem((mi) =>
            mi.setTitle(`${b.name} · ${b.sub}`).setIcon("bookmark").onClick(() => this.host.applyBookmark(b.id))
          );
        }
        menu.addItem((mi) =>
          mi.setTitle("管理视图书签…").setIcon("list").onClick(() => this.host.manageBookmarks())
        );
      }
      const model = this.host.model();
      if (model.canExitShow) {
        menu.addItem((mi) =>
          mi.setTitle("退出演出，回到浏览").setIcon("undo-2").onClick(() => this.host.exitShow())
        );
      }
      menu.addSeparator();
      menu.addItem((mi) => mi.setTitle("交付 / 导出（屏幕特效不参与）").setDisabled(true));
      menu.addItem((mi) =>
        mi
          .setTitle("导出当前截图（不含屏幕特效）")
          .setIcon("camera")
          .onClick(() => this.host.runCommand("export-screenshot"))
      );
      menu.addItem((mi) =>
        mi
          .setTitle("导出图版 A4（不含屏幕特效）")
          .setIcon("file-image")
          .onClick(() => this.host.runCommand("export-plate"))
      );
      menu.addItem((mi) =>
        mi
          .setTitle("批量导出图版（选择年份来源）")
          .setIcon("images")
          .onClick(() => this.host.runCommand("export-plates"))
      );
      menu.addItem((mi) =>
        mi
          .setTitle("拼版：一页多图")
          .setIcon("layout-grid")
          .onClick(() => this.host.runCommand("export-plate-sheet"))
      );
      menu.addItem((mi) =>
        mi
          .setTitle("导出叙事笔记（章节 + 深链）")
          .setIcon("file-text")
          .onClick(() => this.host.runCommand("export-narrative"))
      );
      menu.addSeparator();
      menu.addItem((mi) =>
        mi.setTitle("重建索引").setIcon("refresh-cw").onClick(async () => {
          await this.host.rebuildIndex();
        })
      );
      menu.addItem((mi) =>
        mi.setTitle("检查数据健康").setIcon("shield-check").onClick(() => this.host.checkData())
      );
      menu.addItem((mi) =>
        mi.setTitle("聚焦：重置为全世界").setIcon("globe").onClick(async () => {
          await this.host.resetFocus();
        })
      );
      menu.addItem((mi) =>
        mi
          .setTitle(this.host.tracksVisible() ? "隐藏时间轴轨道" : "显示时间轴轨道")
          .setIcon("gantt-chart")
          .onClick(() => this.host.toggleTracks())
      );
      menu.addItem((mi) =>
        mi
          .setTitle("向右分屏")
          .setIcon("split-square-horizontal")
          .onClick(() => this.host.splitRight())
      );
      // 地图切换（内置 / 自定义世界）：左上角只显示当前演出，地图入口收在这里
      menu.addSeparator();
      menu.addItem((mi) =>
        mi
          .setTitle("地图：内置 · 真实地理")
          .setChecked(!this.host.currentWorld())
          .onClick(() => this.host.setWorld(""))
      );
      for (const w of this.host.worlds()) {
        menu.addItem((mi) =>
          mi
            .setTitle(`地图：${w.name}`)
            .setChecked(this.host.currentWorld() === w.id)
            .onClick(() => this.host.setWorld(w.id))
        );
      }
      openMenu = menu;
      menu.onHide(() => {
        if (openMenu === menu) openMenu = null;
        hiddenAt = performance.now();
      });
      menu.showAtMouseEvent(ev);
    };
    this.update(true);
  }

  update(force = false): void {
    if (!this.bar) return;
    const m = this.host.model();
    const key = [
      m.basemapMode,
      m.terrainRelief,
      m.history?.label ?? "",
      m.history?.year ?? "",
      m.history?.scope ?? "",
      m.history?.events ?? 0,
      m.globe,
      m.showText,
      m.graticule,
      m.provinceTiers,
      m.soundOn,
      m.fxOn,
      m.levelText,
      m.focusText,
      m.modeText,
      m.modeKind,
      m.canExitShow,
      m.focusClearable,
      m.selectedText,
      m.selectedColor,
      m.selectedRoutePath,
      m.selectedStyleJson,
      m.solo,
      m.segKey,
    ].join("|");
    if (!force && key === this.lastKey) return;
    this.lastKey = key;

    if (this.brandName) this.brandName.setText(m.showText || "方舆 · 图志");

    const chips = this.chips;
    chips.empty();
    const chip = (txt: string, cls?: string) =>
      chips.createSpan({ cls: "fy-chip" + (cls ? " " + cls : ""), text: txt });
    /** 卷宗顶栏的分区脊：竖排小字 + 一条虚线，先有线再有留白 */
    const zone = (label: string) => {
      const z = chips.createSpan({ cls: "fy-sb-zone", text: label });
      z.setAttribute("aria-hidden", "true");
    };
    zone("MODE");
    // 模式章：浏览/演出/演示 + 年份；演出态点一下直接退出。
    if (m.canExitShow) {
      const modeBtn = chips.createEl("button", {
        cls: `fy-chip fy-sb-mode ${m.modeKind}`,
        text: m.modeText,
      });
      modeBtn.title = "当前是演出态 · 点击退出演出";
      modeBtn.onclick = (ev) => {
        ev.stopPropagation();
        modeBtn.blur();
        this.host.exitShow();
      };
    } else {
      chips.createSpan({ cls: `fy-chip fy-sb-mode ${m.modeKind}`, text: m.modeText });
      if (m.modeKind === "browse" && m.modeText.includes("全部年代")) {
        const modeHelp = chips.createEl("button");
        modeHelp.type = "button";
        decorateTerm(modeHelp, "全部年代");
      }
    }
    zone("VIEW");
    // 视图章兼底图开关（图面面板那组分段按钮搬到这里）：两个形态，点一下换一个
    const viewBtn = chips.createEl("button", {
      cls: "fy-chip fy-sb-view",
      text: `视图：${m.basemapMode === "outline" ? "简图" : "在线"} · ${m.globe}`,
    });
    viewBtn.title = "点一下切换底图：简图 ↔ 在线";
    viewBtn.onclick = (ev) => {
      ev.stopPropagation();
      viewBtn.blur();
      this.host.setBasemap(m.basemapMode === "outline" ? "online" : "outline");
    };
    const layersBtn = chips.createEl("button", { cls: "fy-chip fy-sb-toggle", text: "分层" });
    layersBtn.title = "临时底图四层开关（不写设置）";
    layersBtn.onclick = (ev) => {
      ev.stopPropagation();
      layersBtn.blur();
      const menu = new Menu();
      const items: Array<["paper" | "sea" | "land" | "terrain", string]> = [
        ["paper", "1 纸底＋网格"],
        ["sea", "2 海面"],
        ["land", "3 陆地"],
        ["terrain", "4 地形"],
      ];
      for (const [key, label] of items) {
        menu.addItem((item) => item
          .setTitle(label)
          .setChecked(m.debugBaseLayers[key])
          .onClick(() => this.host.toggleDebugBaseLayer(key)));
      }
      menu.showAtMouseEvent(ev);
    };
    // 年份与地点数在地图左下角标（fy-hud）里有，也不再占章。
    if (m.activeActName) chip(`文字：${m.activeActName}`, "fy-chip-act");
    if (m.solo) chip("单独查看", "fy-chip-act");
    // 地点数在地图左下角标（fy-hud）里有，状态栏不再重复
    // 注记章兼开关（图面面板那组搬到这里）：关的时候也留着，否则没法再打开
    const toggleChip = (txt: string, on: boolean, title: string, toggle: (ev: MouseEvent) => void) => {
      const b = chips.createEl("button", {
        cls: "fy-chip fy-sb-toggle" + (on ? "" : " off"),
        text: txt,
      });
      b.title = title;
      b.onclick = (ev) => {
        ev.stopPropagation();
        b.blur();
        toggle(ev);
      };
    };
    if (m.basemapMode === "outline") {
      toggleChip(
        `地形 ${m.terrainRelief ? "开" : "关"}`,
        m.terrainRelief,
        "点一下开关离线纸色地形晕渲（球体 / 平面都生效，全球覆盖）",
        () => this.host.toggleTerrainRelief()
      );
      toggleChip(
        `水系 ${m.waterOn ? "开" : "关"}`,
        m.waterOn,
        "点一下开关离线河流 / 湖泊（Natural Earth，公有领域；全球覆盖，中国更细）",
        () => this.host.toggleWater()
      );
    }
    if (m.history) {
      toggleChip(
        `史 ${m.history.scopeLabel}`,
        true,
        "历史范围：中国 / 世界 / 自动（随视野）；点一下切换",
        () => this.host.cycleHistoryScope()
      );
      toggleChip(
        m.history.label,
        true,
        "历史政区：点一下换到下一关键帧，Shift+点回上一帧",
        (ev) => this.host.cycleHistoryYear(ev.shiftKey ? -1 : 1)
      );
      if (m.history.events > 0) {
        toggleChip(
          `事 ${m.history.events}`,
          true,
          "本期事件：点击选择并跳转",
          () => this.host.openHistoryEvents()
        );
      }
    }
    toggleChip(
      `经纬网 ${m.graticule ? "开" : "关"}`,
      m.graticule,
      "点一下开关球面经纬网（赤道 / 本初子午线 / 南北极）",
      () => this.host.toggleGraticule()
    );
    toggleChip(
      `省名 ${m.provinceTiers ? "开" : "关"}`,
      m.provinceTiers,
      "点一下开关省名分层显示",
      () => this.host.toggleProvinceTiers()
    );
    toggleChip(
      `名字 ${m.placeLabels ? "开" : "关"}`,
      m.placeLabels,
      "点一下开关标点名字上图（按权重自动分配：3 必出、2 挤不下就让位、1 只在选中时出）",
      () => this.host.togglePlaceLabels()
    );
    // 声音 / 特效只有这一处开关按钮（时间条与演出台上的同名按钮已撤），
    // 读写的是设置页同一对字段，状态始终一致。
    toggleChip(
      `声音 ${m.soundOn ? "开" : "关"}`,
      m.soundOn,
      "点一下开关演出音效（与设置页「演出音效」是同一项；只在播放故事时出声）",
      () => this.host.toggleSound()
    );
    toggleChip(
      `特效 ${m.fxOn ? "开" : "关"}`,
      m.fxOn,
      "点一下开关演出画面特效（与设置页「画面特效」是同一项；只在播放故事时生效）",
      () => this.host.toggleFx()
    );
    // 边界层级换成可以点的按钮组（原来只是「边界：洲国省」的只读文字）。
    // chips 是 flex 容器，appendChild 就是把它插到「省名」之后、「聚焦」之前。
    chips.appendChild(this.levelsEl);
    this.renderLevels();
    // 聚焦章兼入口：没聚焦时也要留着（否则没有地方再设聚焦）
    const focusBtn = chips.createEl("button", {
      cls: "fy-chip fy-sb-focus",
      text: m.focusText || "聚焦：全世界",
    });
    focusBtn.title = "点一下选择聚焦国家 / 一级行政区";
    focusBtn.onclick = (ev) => {
      ev.stopPropagation();
      focusBtn.blur();
      this.host.openFocusPicker();
    };
    const focusHelp = chips.createEl("button");
    focusHelp.type = "button";
    decorateTerm(focusHelp, "聚焦");
    if (m.focusClearable) {
      const clear = chips.createEl("button", {
        cls: "fy-chip fy-sb-focus-clear",
        text: "×",
      });
      clear.title = "清除聚焦，回到全世界";
      clear.onclick = (ev) => {
        ev.stopPropagation();
        clear.blur();
        void this.host.resetFocus();
      };
    }
    zone("DATA");
    const selChip = chip(m.selectedText, m.selectedText === "未选中元素" ? "fy-chip-dim" : m.selectedColor ? "fy-chip-tint" : "fy-chip-sel");
    // 颜色来自图层设置（用户可编辑），只认十六进制，别把任意字符串塞进 CSS 自定义属性
    if (m.selectedColor && /^#[0-9a-f]{3,8}$/i.test(m.selectedColor)) selChip.style.setProperty("--tint", m.selectedColor);

    // 窄窗溢出：放不下的**纯显示**章收进「⋯」（保底保留首个「视图」与末尾「选中」）。
    // clientWidth 为 0 = 还没布局（onOpen 首次调用），这时不判断，等 resize 的强制刷新。
    // 可点的章（视图 / 注记 / 聚焦）不能折：折进「⋯」就点不到了，而面板已经删掉，
    // 这里是唯一入口；边界按钮也带 fy-chip 类但嵌在 fy-sb-levels 里，同样不在折叠范围。
    const chipEls = Array.from(chips.querySelectorAll<HTMLElement>(":scope > .fy-chip:not(button)"));
    if (chipEls.length > 2 && chips.clientWidth > 0 && chips.scrollWidth > chips.clientWidth + 1) {
      const hidden: string[] = [];
      for (let i = chipEls.length - 2; i >= 1; i--) {
        if (chips.scrollWidth <= chips.clientWidth + 1) break;
        hidden.unshift(chipEls[i].textContent || "");
        chipEls[i].remove();
      }
      if (hidden.length) {
        const more = chips.createSpan({ cls: "fy-chip fy-chip-more", text: "⋯" });
        more.title = `状态栏放不下，已折叠 ${hidden.length} 项`;
        chips.insertBefore(more, chipEls[chipEls.length - 1]);
        more.onclick = (ev) => {
          const menu = new Menu();
          for (const t of hidden) menu.addItem((mi) => mi.setTitle(t).setDisabled(true));
          menu.showAtMouseEvent(ev);
        };
      }
    }
    this.host.renderStyles();
    this.bar.querySelectorAll<HTMLElement>("[title]:not([aria-label])").forEach((el) => {
      if (el.title) el.setAttribute("aria-label", el.title);
    });
  }

  /** 边界档位按钮（2026-10-28 改成单按钮循环）。
   *  以前是五个独立开关，能点出「只开县、不开省」这种没意义的状态；
   *  现在只有一个档位：点一下换一档，关 → 省 → 市 → 县 → 关。 */
  private renderLevels(): void {
    if (!this.levelsEl) return;
    this.levelsEl.empty();
    const d = this.host.depth();
    // 带上 fy-chip 类：外观、内边距、字号全部跟旁边的状态章一致，不另立一套
    const b = this.levelsEl.createEl("button", {
      cls: "fy-chip fy-sb-depth" + (d < 0 ? " off" : ""),
      text: `边界：${depthName(d)}`,
    });
    b.title = "点一下换一档：关 → 省 → 市 → 县 → 关（关只关界线，陆地与地形仍在）";
    b.onclick = (ev) => {
      ev.stopPropagation();
      b.blur(); // 点完不留在焦点上，否则空格/方向键会被这个按钮吃掉
      this.host.cycleDepth();
    };
  }
}
