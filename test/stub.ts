import { load, dump } from "js-yaml";

export class ItemView {
  leaf: any;
  constructor(leaf: any) {
    this.leaf = leaf;
  }
  getViewType(): string {
    return "stub";
  }
  getDisplayText(): string {
    return "stub";
  }
  onOpen(): Promise<void> {
    return Promise.resolve();
  }
  onClose(): Promise<void> {
    return Promise.resolve();
  }
  get containerEl(): any {
    return el();
  }
}
function el(): any {
  return {
    empty() {},
    createDiv() {
      return el();
    },
    createEl() {
      return el();
    },
    createSpan() {
      return el();
    },
    setText() {},
    setAttr() {},
    addClass() {},
    removeClass() {},
    style: {},
    dataset: {},
    children: [] as any[],
    appendChild() {},
    addEventListener() {},
    removeEventListener() {},
  };
}
export class MarkdownRenderer {
  static render() {}
}
export class Menu {
  addItem() {
    return this;
  }
  showAtPosition() {}
}
export class Notice {
  constructor(_m?: any) {}
}
export function setIcon() {}
export function addIcon() {}
export class TFile {}
export class WorkspaceLeaf {}
export class Modal {
  app: any;
  contentEl: any = el();
  titleEl: any = el();
  scope: any = { register() {} };
  constructor(app?: any) {
    this.app = app;
  }
  open() {}
  close() {}
}
export class FuzzySuggestModal<T = any> {
  constructor(public app: any) {}
  open(): void {}
  close(): void {}
  setPlaceholder(_t: string): void {}
  getItems(): T[] { return []; }
  getItemText(_f: T): string { return ''; }
  onChooseItem(_f: T): void {}
}

export class SuggestModal<T = any> {
  app: any;
  contentEl: any = el();
  scope: any = { register() {} };
  constructor(app?: any) {
    this.app = app;
  }
  open() {}
  close() {}
  getItems(_query: string): T[] {
    return [];
  }
  onChooseSuggestion(_item: T, _ev: any) {}
  renderSuggestion(_item: T, _el: any) {}
}
export class Setting {
  constructor(_c?: any) {}
  setName() {
    return this;
  }
  setDesc() {
    return this;
  }
  setHeading() {
    return this;
  }
  setClass() {
    return this;
  }
  setDisabled() {
    return this;
  }
  addText(cb?: (t: any) => void) {
    cb?.({
      setPlaceholder() {
        return this;
      },
      setValue() {
        return this;
      },
      onChange() {
        return this;
      },
    });
    return this;
  }
  addDropdown(cb?: (d: any) => void) {
    cb?.({
      addOption() {
        return this;
      },
      setValue() {
        return this;
      },
      onChange() {
        return this;
      },
    });
    return this;
  }
  addSlider(cb?: (s: any) => void) {
    cb?.({
      setLimits() {
        return this;
      },
      setValue() {
        return this;
      },
      setDynamicTooltip() {
        return this;
      },
      onChange() {
        return this;
      },
    });
    return this;
  }
  addToggle(cb?: (t: any) => void) {
    cb?.({
      setValue() {
        return this;
      },
      onChange() {
        return this;
      },
      setTooltip() {
        return this;
      },
    });
    return this;
  }
  addButton(cb?: (b: any) => void) {
    cb?.({
      setButtonText() {
        return this;
      },
      setCta() {
        return this;
      },
      setWarning() {
        return this;
      },
      onClick() {
        return this;
      },
    });
    return this;
  }
}
export class PluginSettingTab {
  app: any;
  containerEl: any = el();
  constructor(app?: any, _plugin?: any) {
    this.app = app;
  }
  display() {}
  hide() {}
}
export class Plugin {
  app: any = {
    vault: {
      adapter: {
        async exists() {
          return false;
        },
        async mkdir() {},
        async read() {
          return "";
        },
        async readBinary() {
          return new ArrayBuffer(0);
        },
        async write() {},
        async writeBinary() {},
        async remove() {},
      },
      configDir: ".obsidian",
      getName() {
        return "stub-vault";
      },
      getMarkdownFiles(): any[] {
        return [];
      },
      getAbstractFileByPath(): any {
        return null;
      },
      async read() {
        return "";
      },
      async cachedRead() {
        return "";
      },
      async readBinary() {
        return new ArrayBuffer(0);
      },
      async create() {
        return {} as any;
      },
      async modify() {},
      on() {
        return { unsubscribe() {} } as any;
      },
    },
    workspace: {
      getLeaf() {
        return new WorkspaceLeaf();
      },
      getLeavesOfType(): any[] {
        return [];
      },
      onLayoutReady(cb?: () => void) {
        cb?.();
      },
      async openLinkText() {},
    },
    metadataCache: {
      getFileCache(): any {
        return null;
      },
      getFirstLinkpathDest(): any {
        return null;
      },
      on() {
        return { unsubscribe() {} } as any;
      },
    },
  };
  addRibbonIcon() {
    return el();
  }
  addCommand() {}
  addSettingTab() {}
  registerView() {}
  registerExtensions() {}
  loadData() {
    return Promise.resolve({});
  }
  saveData() {
    return Promise.resolve();
  }
}
export const Platform = {
  isMobile: false,
  isDesktop: true,
};
export class DataAdapter {}
export async function requestUrl(): Promise<any> {
  throw new Error("no network in test");
}

export function parseYaml(yaml: string): any {
  return load(yaml);
}
export function stringifyYaml(obj: any): string {
  return dump(obj, { lineWidth: -1, noRefs: true });
}
