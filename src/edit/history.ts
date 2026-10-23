import { App } from "obsidian";

export interface CoordRef {
  source: { key: string; field: "coord" | "list"; index: number };
  label: string;
  title: string;
  lat: number;
  lng: number;
}

export interface CoordEdit extends CoordRef {
  path: string;
  crs: string;
  before: { lat: number; lng: number };
  after: { lat: number; lng: number };
  at: number;
}

/** 坐标修改的撤销/重做栈。只记坐标，不碰正文。 */
export class EditHistory {
  private undoStack: CoordEdit[] = [];
  private redoStack: CoordEdit[] = [];
  private limit = 60;

  constructor(private app: App) {}

  push(op: CoordEdit) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  peekUndo(): CoordEdit | null {
    return this.undoStack[this.undoStack.length - 1] || null;
  }

  peekRedo(): CoordEdit | null {
    return this.redoStack[this.redoStack.length - 1] || null;
  }

  /** 只读快照：已做的修改（旧 → 新）。历史面板列表用 */
  undoEntries(): CoordEdit[] {
    return [...this.undoStack];
  }

  /** 只读快照：待重做的修改（将来的执行顺序）。历史面板列表用 */
  redoEntries(): CoordEdit[] {
    return [...this.redoStack];
  }

  takeUndo(): CoordEdit | null {
    const op = this.undoStack.pop();
    if (!op) return null;
    this.redoStack.push(op);
    return op;
  }

  takeRedo(): CoordEdit | null {
    const op = this.redoStack.pop();
    if (!op) return null;
    this.undoStack.push(op);
    return op;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
