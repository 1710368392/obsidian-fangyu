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

/** 面板/样式等操作的通用撤销项：闭包自带恢复与重放 */
export interface GenericOp {
  kind: "generic";
  label: string;
  at: number;
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
}

/** 撤销/重做栈：坐标修改（结构化）+ 面板操作（通用闭包）。 */
export class EditHistory {
  private undoStack: Array<CoordEdit | GenericOp> = [];
  private redoStack: Array<CoordEdit | GenericOp> = [];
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

  peekUndo(): CoordEdit | GenericOp | null {
    return this.undoStack[this.undoStack.length - 1] || null;
  }

  peekRedo(): CoordEdit | GenericOp | null {
    return this.redoStack[this.redoStack.length - 1] || null;
  }

  /** 只读快照：已做的修改（旧 → 新）。历史面板列表用 */
  undoEntries(): Array<CoordEdit | GenericOp> {
    return [...this.undoStack];
  }

  /** 只读快照：待重做的修改（将来的执行顺序）。历史面板列表用 */
  redoEntries(): Array<CoordEdit | GenericOp> {
    return [...this.redoStack];
  }

  takeUndo(): CoordEdit | GenericOp | null {
    const op = this.undoStack.pop();
    if (!op) return null;
    this.redoStack.push(op);
    return op;
  }

  takeRedo(): CoordEdit | GenericOp | null {
    const op = this.redoStack.pop();
    if (!op) return null;
    this.undoStack.push(op);
    return op;
  }

  /** 面板操作入栈（同一段闭包做 undo 与 redo，栈行为与坐标一致） */
  pushGeneric(op: GenericOp) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
