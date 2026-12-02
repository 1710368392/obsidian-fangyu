import { App, SuggestModal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";

export interface SceneChoice {
  /** 空字符串 = 不点亮演出，继续浏览当前图志 */
  path: string;
  name: string;
  folder: string;
}

/** 切换演出：不点亮，或某个故事；不改变当前图志。 */
export class SceneSwitchModal extends SuggestModal<SceneChoice> {
  constructor(
    app: App,
    private items: SceneChoice[],
    private onPick: (c: SceneChoice) => void
  ) {
    super(app);
    this.setPlaceholder("选择演出（输入可筛选；第一项熄灭演出）");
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
    el.createEl("small", { text: item.folder ? `目录：${item.folder}` : "当前图志全部素材" });
  }

  onChooseSuggestion(item: SceneChoice) {
    this.onPick(item);
  }
}
