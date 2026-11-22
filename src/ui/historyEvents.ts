import { App, FuzzySuggestModal, Notice, TFile } from "obsidian";
import { historyYearLabel, type HistoryEvent, type HistoryPack } from "../history/pack";
import { styleFangyuModal } from "./modalStyle";

class HistoryEventModal extends FuzzySuggestModal<HistoryEvent> {
  constructor(
    app: App,
    private pack: HistoryPack,
    private year: number,
    private onPick: (e: HistoryEvent) => void
  ) {
    super(app);
    this.setPlaceholder("选择历史事件：回车跳转年份");
    this.setInstructions([
      { command: "↑↓", purpose: "选择" },
      { command: "↵", purpose: "跳转 / 打开笔记" },
    ]);
  }

  onOpen(): void {
    styleFangyuModal(this);
    super.onOpen();
  }

  getItems(): HistoryEvent[] {
    const list = this.pack.events ?? [];
    return list.slice().sort((a, b) => Math.abs(a.year - this.year) - Math.abs(b.year - this.year) || a.year - b.year);
  }

  getItemText(e: HistoryEvent): string {
    return `${historyYearLabel(e.year)} · ${e.title}`;
  }

  onChooseItem(e: HistoryEvent): void {
    this.onPick(e);
    if (e.note) {
      const f = this.app.vault.getAbstractFileByPath(e.note);
      if (f instanceof TFile) {
        void this.app.workspace.getLeaf(false).openFile(f);
        return;
      }
    }
    if (e.text) new Notice(`${historyYearLabel(e.year)} · ${e.title}\n${e.text}`, 6000);
  }
}

export function openHistoryEvents(app: App, pack: HistoryPack, year: number, onPick: (e: HistoryEvent) => void): void {
  if (!pack.events?.length) {
    new Notice("方舆：这个历史包没有事件");
    return;
  }
  new HistoryEventModal(app, pack, year, onPick).open();
}
