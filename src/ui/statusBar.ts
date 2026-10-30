import { Menu, setIcon } from "obsidian";
import { depthName } from "../settings";

export interface StatusBarModel {
  basemapMode: "outline" | "online";
  /** 图世界 / 球体 / 平面 */
  globe: string;
  showText: string;
  activeActName: string | null;
  solo: boolean;
  graticule: boolean;
  provinceTiers: boolean;
  levelText: string;
  focusText: string;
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
  resetFocus(): Promise<void>;
  tracksVisible(): boolean;
  toggleTracks(): void;
  splitRight(): void;
  renderStyles(): void;
  /** 底图切换：简图（离线轮廓）/ 在线（高德瓦片） */
  setBasemap(mode: "outline" | "online"): void;
  /** 球面经纬网开关（球体模式） */
  toggleGraticule(): void;
  /** 省名分层显示开关 */
  toggleProvinceTiers(): void;
  /** 打开聚焦选择器（国家 / 一级行政区） */
  openFocusPicker(): void;
  /** 自定义底图世界（⋯ 菜单里的手动切换） */
  worlds(): Array<{ id: string; name: string }>;
  currentWorld(): string;
  setWorld(id: string): void;
  /** 打开插件设置页 */
  openSettings(): void;
  /** 当前边界档位：-1 关 / 0 洲 / 1 国 / 2 省 / 3 市 / 4 县 */
  depth(): number;
  /** 循环下一档：关 → 洲 → 国 → 省 → 市 → 县 → 关 */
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
      menu.addSeparator();
      menu.addItem((mi) =>
        mi.setTitle("重建索引").setIcon("refresh-cw").onClick(async () => {
          await this.host.rebuildIndex();
        })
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
      m.globe,
      m.showText,
      m.graticule,
      m.provinceTiers,
      m.levelText,
      m.focusText,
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
    // 年份与地点数在地图左下角标（fy-hud）里有，也不再占章。
    if (m.activeActName) chip(`文字：${m.activeActName}`, "fy-chip-act");
    if (m.solo) chip("单独查看", "fy-chip-act");
    // 地点数在地图左下角标（fy-hud）里有，状态栏不再重复
    // 注记章兼开关（图面面板那组搬到这里）：关的时候也留着，否则没法再打开
    const toggleChip = (txt: string, on: boolean, title: string, toggle: () => void) => {
      const b = chips.createEl("button", {
        cls: "fy-chip fy-sb-toggle" + (on ? "" : " off"),
        text: txt,
      });
      b.title = title;
      b.onclick = (ev) => {
        ev.stopPropagation();
        b.blur();
        toggle();
      };
    };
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
  }

  /** 边界档位按钮（2026-10-28 改成单按钮循环）。
   *  以前是五个独立开关，能点出「只开县、不开省」这种没意义的状态；
   *  现在只有一个档位：点一下换一档，关 → 陆 → 国 → 省 → 市 → 县 → 关。 */
  private renderLevels(): void {
    if (!this.levelsEl) return;
    this.levelsEl.empty();
    const d = this.host.depth();
    // 带上 fy-chip 类：外观、内边距、字号全部跟旁边的状态章一致，不另立一套
    const b = this.levelsEl.createEl("button", {
      cls: "fy-chip fy-sb-depth" + (d < 0 ? " off" : ""),
      text: `边界：${depthName(d)}`,
    });
    b.title = "点一下换一档：关 → 陆 → 国 → 省 → 市 → 县 → 关";
    b.onclick = (ev) => {
      ev.stopPropagation();
      b.blur(); // 点完不留在焦点上，否则空格/方向键会被这个按钮吃掉
      this.host.cycleDepth();
    };
  }
}
