/** 全局快速跳转：一个模糊搜索同时找标点 / 路线 / 演出。
 *  不新造索引，直接用当前图志索引；演出命中后走 switchScope，和命令面板同一条路。 */
import { FuzzySuggestModal } from "obsidian";
import type FangyuPlugin from "../main";
import type { FangyuRoute, Place } from "../index/placeIndex";
import { formatYearShort } from "../core/geo/year";
import { allDatedTexts } from "../index/datedText";
import { styleFangyuModal } from "./modalStyle";

type JumpKind = "place" | "route" | "show" | "bookmark";

interface JumpItem {
  kind: JumpKind;
  path: string;
  title: string;
  sub: string;
  place?: Place;
  route?: FangyuRoute;
}

const KIND_LABEL: Record<JumpKind, string> = {
  place: "标点",
  route: "路线",
  show: "演出",
  bookmark: "书签",
};

export function openQuickJump(plugin: FangyuPlugin): void {
  new QuickJumpModal(plugin).open();
}

class QuickJumpModal extends FuzzySuggestModal<JumpItem> {
  constructor(private plugin: FangyuPlugin) {
    super(plugin.app);
    this.setPlaceholder("跳转到标点 / 路线 / 演出 / 书签…");
    this.limit = 100;
  }

  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
    this.modalEl.addClass("fy-quick-jump");
    this.setInstructions([
      { command: "↑↓", purpose: "选择" },
      { command: "↵", purpose: "跳转" },
      { command: "esc", purpose: "关闭" },
    ]);
  }

  getItems(): JumpItem[] {
    const idx = this.plugin.index;
    const out: JumpItem[] = [];
    for (const b of this.plugin.settings.viewBookmarks ?? []) {
      const span = b.range
        ? `${formatYearShort(b.range.start)}–${formatYearShort(b.range.end)}`
        : b.year == null
        ? "全部年代"
        : formatYearShort(b.year);
      out.push({ kind: "bookmark", path: b.id, title: b.name, sub: `${span} · 视图书签` });
    }
    for (const p of idx.places) {
      out.push({
        kind: "place",
        path: p.path,
        title: p.label || p.title,
        sub: [p.layer, p.hierarchy].filter(Boolean).join(" · "),
        place: p,
      });
    }
    for (const r of idx.routes) {
      out.push({
        kind: "route",
        path: r.path,
        title: r.name,
        sub: [r.layer, `${r.stops.length} 站`].filter(Boolean).join(" · "),
        route: r,
      });
    }
    for (const s of idx.sceneNotes) {
      out.push({
        kind: "show",
        path: s.path,
        title: s.name,
        sub: [s.folder, s.inactive ? "未激活包" : ""].filter(Boolean).join(" · "),
      });
    }
    return out;
  }

  getItemText(item: JumpItem): string {
    // 古今名互搜：规则里写过的旧名也进搜索文本，列表仍显示默认名。
    const names = item.place ? allDatedTexts(item.place.nameChronicle, item.title) : [item.title];
    return `${names.join(" ")} ${item.sub} ${item.path} ${KIND_LABEL[item.kind]}`;
  }

  renderSuggestion(match: { item: JumpItem }, el: HTMLElement): void {
    const item = match.item;
    el.empty();
    el.addClass("fy-qj-item");
    const row = el.createDiv({ cls: `fy-qj-row ${item.kind}` });
    row.createSpan({ cls: "fy-qj-k", text: KIND_LABEL[item.kind] });
    row.createSpan({ cls: "fy-qj-t", text: item.title });
    row.createSpan({ cls: "fy-qj-m", text: item.sub });
  }

  onChooseItem(item: JumpItem): void {
    void this.go(item);
  }

  private async go(item: JumpItem): Promise<void> {
    const view = await this.plugin.ensureView();
    if (!view) return;
    if (item.kind === "place" && item.place) {
      view.jumpToPlace(item.place);
      return;
    }
    if (item.kind === "route" && item.route) {
      view.jumpToRoute(item.route);
      return;
    }
    if (item.kind === "show") {
      await this.plugin.switchScope(item.path, item.title);
      return;
    }
    if (item.kind === "bookmark") {
      view.applyViewBookmark(item.path);
    }
  }
}
