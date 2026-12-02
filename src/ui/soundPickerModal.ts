/** 音效库选择器：按分类列出条目，点一下试听并回填。 */

import { App, Modal } from "obsidian";
import { styleFangyuModal } from "./modalStyle";
import { SOUND_CATEGORIES, SOUND_LIBRARY, soundsByCategory } from "../audio/soundLibrary";

export interface SoundPickerOpts {
  onPick: (soundId: string) => void;
  onPreview: (soundId: string) => void;
}

export class SoundPickerModal extends Modal {
  constructor(app: App, private opts: SoundPickerOpts) {
    super(app);
  }

  onOpen() {
    styleFangyuModal(this);
    this.modalEl.addClass("fy-sound-picker");
    this.titleEl.setText("音效库");
    this.contentEl.createEl("p", {
      cls: "fy-rs-hint",
      text: "点名称试听；「放入本场」把它加到播放头所在的年份。",
    });
    for (const cat of SOUND_CATEGORIES) {
      const list = soundsByCategory(cat);
      if (!list.length) continue;
      const sec = this.contentEl.createDiv({ cls: "fy-sound-cat" });
      sec.createDiv({ cls: "fy-sound-cat-title", text: cat });
      for (const s of list) {
        const row = sec.createDiv({ cls: "fy-sound-row" });
        const name = row.createEl("button", { cls: "fy-sound-name", text: s.name });
        name.onclick = () => this.opts.onPreview(s.id);
        const add = row.createEl("button", { cls: "fy-btn fy-btn-mini", text: "放入本场" });
        add.onclick = () => {
          this.opts.onPick(s.id);
          this.close();
        };
      }
    }
  }

  onClose() {
    this.contentEl.empty();
  }
}

void SOUND_LIBRARY;
