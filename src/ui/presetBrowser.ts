/** 预置素材包浏览器：先在弹窗里翻，再决定要不要复制进库。
 *
 *  浏览阶段读插件目录里的包（不碰库）；点「导入并浏览」才复制成普通笔记，
 *  导完进入只浏览态，并把演出台打开到演出册。 */

import { App, Modal, Notice } from "obsidian";
import type FangyuPlugin from "../main";
import {
  DEFAULT_PRESET_DEST,
  freePresetDest,
  installPreset,
  loadPresetCatalog,
  type PresetCatalog,
  type PresetItem,
} from "../pack/preset";
import { styleFangyuModal } from "./modalStyle";

type Tab = "story" | "route" | "place";

const TABS: Array<[Tab, string]> = [
  ["story", "演出"],
  ["route", "路线"],
  ["place", "标点"],
];

class PresetBrowserModal extends Modal {
  private catalog: PresetCatalog | null = null;
  private tab: Tab = "story";
  private selected: Record<Tab, string | null> = { story: null, route: null, place: null };
  private dest = "";
  private busy = false;
  private error = "";

  constructor(app: App, private plugin: FangyuPlugin) {
    super(app);
  }

  async onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-preset-modal");
    this.titleEl.empty();
    // 用户已经主动打开过浏览器，就别在下次开图再弹首次提示
    this.plugin.settings.presetIntroSeen = true;
    void this.plugin.saveData(this.plugin.settings);
    this.catalog = loadPresetCatalog(this.plugin);
    this.dest = await freePresetDest(this.app);
    this.selected.story = this.catalog?.stories[0]?.key ?? null;
    this.selected.route = this.catalog?.routes[0]?.key ?? null;
    this.selected.place = this.catalog?.places[0]?.key ?? null;
    this.render();
  }

  onClose() {
    this.contentEl.empty();
  }

  private listOf(tab: Tab): PresetItem[] {
    if (!this.catalog) return [];
    return tab === "story" ? this.catalog.stories : tab === "route" ? this.catalog.routes : this.catalog.places;
  }

  private current(): PresetItem | null {
    const list = this.listOf(this.tab);
    return list.find((x) => x.key === this.selected[this.tab]) ?? list[0] ?? null;
  }

  private render() {
    const c = this.catalog;
    const root = this.contentEl;
    root.empty();
    root.addClass("fy-preset");

    if (!c) {
      root.createDiv({ cls: "fy-preset-empty", text: "插件目录里没有找到 data/presets/三国.fangyu。重新安装插件时把 data/ 一起带上即可。" });
      const bar = root.createDiv({ cls: "fy-preset-foot" });
      const close = bar.createEl("button", { cls: "fy-preset-btn", text: "关闭" });
      close.onclick = () => this.close();
      return;
    }

    const head = root.createDiv({ cls: "fy-preset-head" });
    const kicker = head.createDiv({ cls: "kicker" });
    kicker.createSpan({ text: "PRESET PACK" });
    kicker.createSpan({ cls: "dot", text: "·" });
    kicker.createSpan({ text: "内置素材" });
    head.createEl("h2", { text: c.title });
    head.createEl("p", { cls: "desc", text: c.description });
    const stats = head.createDiv({ cls: "stats" });
    const stat = (n: number, label: string) => {
      const s = stats.createDiv({ cls: "stat" });
      s.createSpan({ cls: "n", text: String(n) });
      s.createSpan({ cls: "l", text: label });
    };
    stat(c.places.length, "标点");
    stat(c.routes.length, "路线");
    stat(c.stories.length, "演出");

    const tabs = root.createDiv({ cls: "fy-preset-tabs" });
    for (const [key, label] of TABS) {
      const b = tabs.createEl("button", {
        cls: "fy-preset-tab" + (this.tab === key ? " is-on" : ""),
      });
      b.createSpan({ text: label });
      b.createSpan({ cls: "count", text: String(this.listOf(key).length) });
      b.onclick = () => {
        this.tab = key;
        this.render();
      };
    }

    const body = root.createDiv({ cls: "fy-preset-bodygrid" });
    const list = body.createDiv({ cls: "fy-preset-list" });
    const items = this.listOf(this.tab);
    let lastGroup = "";
    for (const it of items) {
      if (ifGrouped(this.tab) && it.group !== lastGroup) {
        lastGroup = it.group;
        list.createDiv({ cls: "fy-preset-group", text: it.group });
      }
      const row = list.createDiv({
        cls: "fy-preset-item" + (it.key === this.current()?.key ? " is-on" : ""),
      });
      row.createDiv({ cls: "nm", text: it.title });
      row.createDiv({ cls: "meta", text: it.subtitle });
      row.onclick = () => {
        this.selected[this.tab] = it.key;
        this.render();
      };
    }
    if (!items.length) list.createDiv({ cls: "fy-preset-empty", text: "这个分类还没有内容。" });

    const preview = body.createDiv({ cls: "fy-preset-preview" });
    const cur = this.current();
    if (cur) {
      const ph = preview.createDiv({ cls: "head" });
      ph.createDiv({ cls: "nm", text: cur.title });
      ph.createDiv({ cls: "meta", text: cur.subtitle });
      const text = preview.createDiv({ cls: "text" });
      text.setText(cur.body || "（没有正文）");
    } else {
      preview.createDiv({ cls: "fy-preset-empty", text: "点左边一项看内容。" });
    }

    const guide = root.createDiv({ cls: "fy-preset-guide" });
    guide.createSpan({ cls: "k", text: "导览" });
    guide.createSpan({ cls: "v", text: "导入后默认只浏览整包；点演出册任一场才进入演出态，再点一次当前故事回到整包。" });

    const foot = root.createDiv({ cls: "fy-preset-foot" });
    const destWrap = foot.createDiv({ cls: "dest" });
    destWrap.createEl("label", { text: "导入到" });
    const input = destWrap.createEl("input", { type: "text" });
    input.value = this.dest;
    input.placeholder = DEFAULT_PRESET_DEST;
    input.oninput = () => {
      this.dest = input.value;
      this.error = "";
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void this.importNow();
      }
    };
    const hint = foot.createDiv({ cls: "hint" });
    hint.setText(this.error || "全部是普通笔记；导入后可拖、可改、可删。目标已存在时会自动换名。");

    const actions = foot.createDiv({ cls: "actions" });
    const later = actions.createEl("button", { cls: "fy-preset-btn", text: "只看不导入" });
    later.onclick = () => this.close();
    const go = actions.createEl("button", {
      cls: "fy-preset-btn is-primary",
      text: this.busy ? "正在导入…" : "导入并浏览",
    });
    go.disabled = this.busy;
    go.onclick = () => void this.importNow();
  }

  private async importNow() {
    if (this.busy || !this.catalog) return;
    this.busy = true;
    this.error = "";
    this.render();
    let closed = false;
    try {
      const r = await installPreset(this.plugin, this.catalog, this.dest);
      new Notice(`方舆：已导入「${r.title}」${r.files} 篇 → ${r.dest}`);
      this.close();
      closed = true;
      const view = await this.plugin.ensureView();
      if (view) {
        if (this.plugin.index.places.length) view.fitToPlaces(this.plugin.index.places, false);
        view.openShowEditor();
      }
    } catch (e: any) {
      this.error = String(e?.message || e);
      new Notice("方舆：" + this.error);
    } finally {
      this.busy = false;
      if (!closed) this.render();
    }
  }
}

/** 标点按分组加小标题；故事和路线按顺序平铺 */
function ifGrouped(tab: Tab): boolean {
  return tab === "place";
}

/** 首次打开地图时的轻提示：只在没有激活演出 / 浏览范围时出现一次。 */
export class PresetIntroModal extends Modal {
  constructor(app: App, private plugin: FangyuPlugin) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-preset-intro");
    this.titleEl.empty();
    const c = this.contentEl;
    c.empty();
    const kicker = c.createDiv({ cls: "kicker", text: "FANGYU · FIRST LOOK" });
    c.createEl("h2", { text: "插件自带一份《三国》素材包" });
    const catalog = loadPresetCatalog(this.plugin);
    const stats = catalog
      ? `${catalog.places.length} 个标点 · ${catalog.routes.length} 条路线 · ${catalog.stories.length} 场演出`
      : "48 个标点 · 10 条路线 · 5 场演出";
    c.createEl("p", { cls: "desc", text: `${stats}。从 184 年黄巾起事到 280 年三国归晋，全部是普通笔记；可以先浏览，再决定要不要导入自己的库。` });
    const bar = c.createDiv({ cls: "fy-preset-intro-bar" });
    const later = bar.createEl("button", { cls: "fy-preset-btn", text: "以后再说" });
    later.onclick = () => this.close();
    const go = bar.createEl("button", { cls: "fy-preset-btn is-primary", text: "浏览三国素材包" });
    go.onclick = () => {
      this.close();
      new PresetBrowserModal(this.app, this.plugin).open();
    };
  }

  onClose() {
    this.contentEl.empty();
  }
}

export function openPresetBrowser(plugin: FangyuPlugin) {
  new PresetBrowserModal(plugin.app, plugin).open();
}
