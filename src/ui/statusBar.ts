import { Menu, setIcon } from "obsidian";
import { bindTermHints } from "./termHint";

/** 把完整 title 压成一句短提示：只取第一个分句，去掉「点一下」这类动词，过长截断。
 *  这样视图内任何带 title 的控件都能进读数框，又不会甩出一整段说明。 */
function shortHint(raw: string | null | undefined): string {
  let s = (raw ?? "").trim();
  if (!s) return "";
  s = s.split(/[（(，,。；;·]/)[0].trim();
  s = s.replace(/^(点一下|点击|单击|按一下)/, "").trim();
  return s.length > 14 ? s.slice(0, 13) + "…" : s;
}

export interface StatusBarModel {
  basemapMode: "outline" | "online";
  /** 简图地形晕渲开关（只在地形模式/简图下有效） */
  terrainRelief: boolean;
  /** 图世界 / 球体 / 在线 */
  globe: string;
  showText: string;
  activeActName: string | null;
  solo: boolean;
  graticule: boolean;
  labelsOn: boolean;
  outlineEnabled: boolean;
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
  /** 底图切换：简图（离线球体）/ 在线（瓦片平面） */
  setBasemap(mode: "outline" | "online"): void;
  /** 简图地形晕渲开关 */
  toggleTerrainRelief(): void;
  /** 指针所在位置的即时读数：地图给经纬度、时间轴给时期 + 年份 */
  readout(clientX: number, clientY: number, target: HTMLElement | null): string;
  /** 球面经纬网开关（球体模式） */
  toggleGraticule(): void;
  /** 底图地名总开关 */
  toggleLabels(): void;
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
  worldSwitchLocked?(): boolean;
  setWorld(id: string): void;
  /** 打开插件设置页 */
  openSettings(): void;
  /** 切换 / 新建图志 */
  openAtlasSwitcher(): void;
  /** 边界总开关；具体级别由缩放自动决定。 */
  toggleOutline(): void;
}

/** 顶部状态栏：纯状态显示 + ⋯ 菜单。内容没变就不动 DOM（draw 每帧都会调）。 */
export class StatusBar {
  private bar!: HTMLElement;
  /** 图纸标题栏左侧的图名（2026-10-26） */
  private brandName!: HTMLElement;
  private chips!: HTMLElement;
  /** 边界层级按钮组（独立于 chips：chips 放不下会折叠，按钮不能跟着消失） */
  private levelsEl!: HTMLElement;
  /** 情境读数章：取代原「浏览」，指针到哪就报哪里的信息。 */
  private readoutEl: HTMLElement | null = null;
  private readoutInner: HTMLElement | null = null;
  private readoutRaf = 0;
  private pointerRaf = 0;
  private readoutText = "";
  /** 选中素材作为读数框的基底状态；指针没有更具体的读数时显示它。 */
  private selectionReadout = "";
  private lastKey = "";
  stylesEl: HTMLElement | null = null;

  /** 只改一个文本节点，不走整条状态栏的 key 重建（指针每帧都在动）。
   *  超宽与否在下一帧量一次，量完才决定是否挂跑马灯。 */
  private setReadout(text: string): void {
    const next = text.trim();
    if (next === this.readoutText) return;
    this.readoutText = next;
    if (!this.readoutInner || !this.readoutEl) return;
    this.readoutInner.setText(next || "—");
    if (this.readoutRaf) cancelAnimationFrame(this.readoutRaf);
    this.readoutRaf = requestAnimationFrame(() => {
      this.readoutRaf = 0;
      const long = this.readoutInner!.scrollWidth > this.readoutEl!.clientWidth - 2;
      this.readoutEl!.toggleClass("is-long", long);
    });
  }

  constructor(root: HTMLElement, private host: StatusBarHost) {
    this.build(root);
  }

  private build(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "fy-statusbar" });
    // 图纸标题栏：左边是「图名」，右边才是状态芯片（原来是光秃秃一排小字）
    const brand = bar.createDiv({ cls: "fy-sb-brand" });
    brand.createDiv({ cls: "l1", text: "FANGYU · WORKBENCH" });
    this.brandName = brand.createDiv({ cls: "l2 fy-sb-atlas-btn", text: "方舆" });
    this.brandName.title = "切换或新建图志";
    this.brandName.setAttr("role", "button");
    this.brandName.setAttr("tabindex", "0");
    this.brandName.setAttr("aria-label", "切换或新建图志");
    this.brandName.onclick = () => this.host.openAtlasSwitcher();
    this.brandName.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        this.host.openAtlasSwitcher();
      }
    });
    this.chips = bar.createDiv({ cls: "fy-status-chips" });
    // 情境读数：委托在整块视图上，图面/时间轴/控件各按自己的语义报数。
    // 命中带 title 的按钮时直接讲这个控件是干什么的，避免把长说明塞回按钮本身。
    root.addEventListener("pointermove", (ev) => {
      const target = ev.target instanceof HTMLElement ? ev.target : null;
      const hint = target?.closest<HTMLElement>("[data-fy-hint]")?.getAttribute("data-fy-hint");
      if (hint) { this.setReadout(hint); return; }
      // 只有裸画布与时间滑轨让 host.readout 报精确数值；面板里的控件（含演出台、
      // 演示 HUD、掩码工具条等虽挂在 mapWrap 下）仍按自己的 title/aria 报用途。
      const titled = target?.closest<HTMLElement>("[title], [aria-label]");
      if (titled && !titled.closest(".fy-canvas, .fy-range-wrap, .fy-timebar-axis, .fy-history-paint")) {
        const hint = shortHint(titled.getAttribute("title") || titled.getAttribute("aria-label"));
        if (hint) { this.setReadout(hint); return; }
      }
      // 图面命中要遍历路线/疆域几何：按帧合并，别在每个 pointermove 上都算。
      const x = ev.clientX, y = ev.clientY;
      if (this.pointerRaf) cancelAnimationFrame(this.pointerRaf);
      this.pointerRaf = requestAnimationFrame(() => {
        this.pointerRaf = 0;
        const info = this.host.readout(x, y, target);
        this.setReadout(info || this.selectionReadout);
      });
    });
    root.addEventListener("pointerleave", () => {
      if (this.pointerRaf) { cancelAnimationFrame(this.pointerRaf); this.pointerRaf = 0; }
      this.setReadout(this.selectionReadout);
    });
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
      // 图片图志锁定自带底图，不提供地球／其他世界切换。
      if (!this.host.worldSwitchLocked?.()) {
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
      m.globe,
      m.showText,
      m.graticule,
      m.labelsOn,
      m.outlineEnabled,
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
    zone("INFO");
    // 浏览态首位让给情境读数：图面报经纬度、时间轴报时期+年份、控件报用途。
    // 演出 / 演示态仍保留模式章（要一眼看到正在放哪一幕，并能点一下退出）。
    if (m.modeKind !== "browse") {
      if (m.canExitShow) {
        const modeBtn = chips.createEl("button", {
          cls: `fy-chip fy-sb-mode ${m.modeKind} is-active`,
          text: m.modeText,
        });
        modeBtn.title = "当前是演出态 · 点击退出演出";
        modeBtn.dataset.fyHint = "演出：点击退出";
        modeBtn.onclick = (ev) => {
          ev.stopPropagation();
          modeBtn.blur();
          this.host.exitShow();
        };
      } else {
        chips.createSpan({ cls: `fy-chip fy-sb-mode ${m.modeKind} is-active`, text: m.modeText });
      }
    } else {
      this.readoutEl = chips.createSpan({ cls: "fy-chip fy-sb-readout" });
      this.readoutInner = this.readoutEl.createSpan({ cls: "fy-sb-readout-txt", text: this.readoutText || "—" });
      this.readoutEl.title = "指针读数：经纬度 / 时期与年份 / 控件短提示";
    }
    zone("VIEW");
    // 视图章只报形态：球体（离线简图）或在线（瓦片平面），点一下互换。
    const viewBtn = chips.createEl("button", {
      cls: "fy-chip fy-sb-view",
      text: m.globe === "球体" ? "球体" : "在线",
    });
    viewBtn.title = "点一下切换视图：球体（离线简图） ↔ 在线（瓦片平面）";
    viewBtn.dataset.fyHint = "视图：切换形态";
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
    const toggleChip = (txt: string, on: boolean, title: string, toggle: (ev: MouseEvent) => void) => {
      const b = chips.createEl("button", {
        cls: "fy-chip fy-sb-toggle" + (on ? " is-on" : " off"),
        text: txt,
      });
      b.title = title;
      b.dataset.fyHint = `${txt}：开关`;
      b.onclick = (ev) => {
        ev.stopPropagation();
        b.blur();
        toggle(ev);
      };
    };
    if (m.basemapMode === "outline") {
      toggleChip(
        "地形",
        m.terrainRelief,
        "蓝色=开，灰色=关。点一下开关离线纸色地形晕渲（全球覆盖）",
        () => this.host.toggleTerrainRelief()
      );
    }
    toggleChip(
      "经纬网",
      m.graticule,
      "蓝色=开，灰色=关。点一下开关球面经纬网（赤道 / 本初子午线 / 南北极）",
      () => this.host.toggleGraticule()
    );
    toggleChip(
      "地名",
      m.labelsOn,
      "蓝色=开，灰色=关。点一下开关底图地名；国/省/市/县随缩放自动交接",
      () => this.host.toggleLabels()
    );
    toggleChip(
      "名字",
      m.placeLabels,
      "蓝色=开，灰色=关。点一下开关标点名字上图（按权重自动分配：3 必出、2 挤不下就让位、1 只在选中时出）",
      () => this.host.togglePlaceLabels()
    );
    // 声音 / 特效只有这一处开关按钮（时间条与演出台上的同名按钮已撤），
    // 读写的是设置页同一对字段，状态始终一致。
    toggleChip(
      "声音",
      m.soundOn,
      "蓝色=开，灰色=关。点一下开关演出音效（与设置页「演出音效」是同一项）",
      () => this.host.toggleSound()
    );
    toggleChip(
      "特效",
      m.fxOn,
      "蓝色=开，灰色=关。点一下开关演出画面特效（与设置页「画面特效」是同一项）",
      () => this.host.toggleFx()
    );
    // 边界层级换成可以点的按钮组（原来只是「边界：洲国省」的只读文字）。
    // chips 是 flex 容器，appendChild 就是把它插到「省名」之后、「聚焦」之前。
    chips.appendChild(this.levelsEl);
    this.renderLevels();
    // 聚焦章兼入口：没聚焦时也要留着（否则没有地方再设聚焦）
    const focusBtn = chips.createEl("button", {
      cls: "fy-chip fy-sb-focus" + (m.focusClearable ? " is-active" : ""),
      text: m.focusText || "聚焦：全世界",
    });
    focusBtn.title = "点一下选择聚焦国家 / 一级行政区";
    focusBtn.dataset.fyHint = "聚焦：选地区";
    focusBtn.onclick = (ev) => {
      ev.stopPropagation();
      focusBtn.blur();
      this.host.openFocusPicker();
    };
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
    // 选中状态不再占一枚芯片：收进情境读数框当基底状态，指针移开就自动回来。
    this.selectionReadout = m.selectedText === "未选中元素" ? "" : m.selectedText;

    // 窄窗溢出：放不下的**纯显示**章收进「⋯」（保底保留首个「视图」与末尾「选中」）。
    // clientWidth 为 0 = 还没布局（onOpen 首次调用），这时不判断，等 resize 的强制刷新。
    // 可点的章（视图 / 注记 / 聚焦）不能折：折进「⋯」就点不到了，而面板已经删掉，
    // 这里是唯一入口；边界按钮也带 fy-chip 类但嵌在 fy-sb-levels 里，同样不在折叠范围。
    const chipEls = Array.from(chips.querySelectorAll<HTMLElement>(":scope > .fy-chip:not(button):not(.fy-sb-readout)"));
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

  /** 边界总开关；显示级别由缩放自动决定。 */
  private renderLevels(): void {
    if (!this.levelsEl) return;
    this.levelsEl.empty();
    const m = this.host.model();
    const on = m.outlineEnabled;
    const b = this.levelsEl.createEl("button", {
      cls: "fy-chip fy-sb-depth" + (on ? " is-on" : " off"),
      text: "边界",
    });
    b.title = `蓝色=开，灰色=关。边界总开关；当前档位：${m.levelText}（大陆/国界/省界/市界/县界随缩放自动交接）`;
    b.dataset.fyHint = "边界：总开关";
    b.onclick = (ev) => {
      ev.stopPropagation();
      b.blur();
      this.host.toggleOutline();
    };
  }
}
