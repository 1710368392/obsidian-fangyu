export class ItemView {
  leaf: any;
  constructor(leaf: any) {
    this.leaf = leaf;
  }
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
export class TFile {}
export class WorkspaceLeaf {}
export class Modal {
  app: any;
  contentEl: any = { empty() {}, createDiv() { return { createEl() { return { onclick: null }; }, setText() {} }; }, createEl() { return {}; } };
  titleEl: any = { setText() {} };
  scope: any = { register() {} };
  constructor(app?: any) {
    this.app = app;
  }
  open() {}
  close() {}
}
export class Setting {
  constructor(_c?: any) {}
  setName() {
    return this;
  }
  setDesc() {
    return this;
  }
  addText() {
    return this;
  }
  addDropdown() {
    return this;
  }
  addSlider() {
    return this;
  }
}
export async function requestUrl(): Promise<any> {
  throw new Error("no network in test");
}
