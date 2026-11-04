import { App, SuggestModal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface SceneChoice {
  /** 空字符串 = 全库一图 */
  path: string;
  name: string;
  folder: string;
}

/** 切换「图志范围」：全库，或某个故事所辖的目录 */
export class SceneSwitchModal extends SuggestModal<SceneChoice> {
  constructor(
    app: App,
    private items: SceneChoice[],
    private onPick: (c: SceneChoice) => void
  ) {
    super(app);
    this.setPlaceholder("选择故事 / 图志范围（输入可筛选；第一项恢复全库）");
  }

  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
  }

  getSuggestions(query: string): SceneChoice[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.items;
    return this.items.filter(
      (i) => i.name.toLowerCase().includes(q) || i.folder.toLowerCase().includes(q)
    );
  }

  renderSuggestion(item: SceneChoice, el: HTMLElement) {
    el.createDiv({ text: item.name });
    el.createEl("small", { text: item.folder ? `范围：${item.folder}` : "所有笔记" });
  }

  onChooseSuggestion(item: SceneChoice) {
    this.onPick(item);
  }
}
