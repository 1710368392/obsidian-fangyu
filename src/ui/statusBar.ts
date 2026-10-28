import { Menu, setIcon } from "obsidian";
import { formatYear } from "../geo/year";
import { depthName } from "../settings";

export interface StatusBarModel {
  basemapMode: "outline" | "online";
  /** 图世界 / 球体 / 平面 */
  globe: string;
  scopeText: string;
  year: number | null;
  activeActName: string | null;
  solo: boolean;
  count: number;
  graticule: boolean;
  provinceTiers: boolean;
  levelText: string;
  focusText: string;
  selectedText: string;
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
    kebab.onclick = (ev) => {
      new Menu()
        .addItem((mi) =>
          mi.setTitle("重建索引").setIcon("refresh-cw").onClick(async () => {
            await this.host.rebuildIndex();
          })
        )
        .addItem((mi) =>
          mi.setTitle("聚焦：重置为全世界").setIcon("globe").onClick(async () => {
            await this.host.resetFocus();
          })
        )
        .addItem((mi) =>
          mi
            .setTitle(this.host.tracksVisible() ? "隐藏时间轴轨道" : "显示时间轴轨道")
            .setIcon("gantt-chart")
            .onClick(() => this.host.toggleTracks())
        )
        .addItem((mi) =>
          mi
            .setTitle("向右分屏")
            .setIcon("split-square-horizontal")
            .onClick(() => this.host.splitRight())
        )
        .showAtMouseEvent(ev);
    };
    this.update(true);
  }

  update(force = false): void {
    if (!this.bar) return;
    const m = this.host.model();
    const key = [
      m.basemapMode,
      m.globe,
      m.scopeText,
      m.year,
      m.count,
      m.graticule,
      m.provinceTiers,
      m.levelText,
      m.focusText,
      m.selectedText,
      m.selectedRoutePath,
      m.selectedStyleJson,
      m.solo,
      m.segKey,
    ].join("|");
    if (!force && key === this.lastKey) return;
    this.lastKey = key;

    if (this.brandName) this.brandName.setText(m.scopeText || "方舆 · 图志");

    const chips = this.chips;
    chips.empty();
    const chip = (txt: string, cls?: string) =>
      chips.createSpan({ cls: "fy-chip" + (cls ? " " + cls : ""), text: txt });
    chip(`视图：${m.basemapMode === "outline" ? "简图" : "在线"} · ${m.globe}`);
    if (m.scopeText) chip(m.scopeText);
    chip(m.year == null ? "全部年代" : formatYear(m.year));
    if (m.activeActName) chip(`幕：${m.activeActName}`, "fy-chip-act");
    if (m.solo) chip("单独查看", "fy-chip-act");
    chip(`${m.count} 个地点`);
    if (m.graticule) chip("经纬网 开");
    if (m.provinceTiers) chip("省名 开");
    // 边界层级换成可以点的按钮组（原来只是「边界：洲国省」的只读文字）。
    // chips 是 flex 容器，appendChild 就是把它插到「省名」之后、「聚焦」之前。
    chips.appendChild(this.levelsEl);
    this.renderLevels();
    if (m.focusText) chip(m.focusText);
    chip(m.selectedText, m.selectedText === "未选中元素" ? "fy-chip-dim" : "fy-chip-sel");

    // 窄窗溢出：放不下的 chip 收进「⋯」（保底保留首个「视图」与末尾「选中」）。
    // clientWidth 为 0 = 还没布局（onOpen 首次调用），这时不判断，等 resize 的强制刷新
    const chipEls = Array.from(chips.querySelectorAll<HTMLElement>(".fy-chip"));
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
