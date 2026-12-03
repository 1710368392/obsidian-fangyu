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

/** 演出轨道改动：精确到「哪一场 + 改前改后矩阵」，undo/redo 由插件写回同一份演出文件。
 *  同一次操作若顺带写了故事笔记（套模板 / 改文字带轨道），原文也一并记在这里，
 *  保证「一次操作 = 一次撤销」。 */
export interface ShowOp {
  kind: "show";
  label: string;
  at: number;
  storyPath: string;
  showId?: string;
  beforeLanes: string[][];
  afterLanes: string[][];
  beforeRaw?: string | null;
  afterRaw?: string | null;
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
}

/** 演出册拖动顺序：改前改后的故事路径序列（索引顺序 + settings 兜底顺序一起回滚）。 */
export interface ShowOrderOp {
  kind: "show-order";
  label: string;
  at: number;
  beforePaths: string[];
  afterPaths: string[];
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
}

export type HistoryOp = CoordEdit | GenericOp | ShowOp | ShowOrderOp;

/** 撤销/重做栈：坐标修改（结构化）+ 面板/演出操作（闭包，带结构化回滚信息）。 */
export class EditHistory {
  private undoStack: HistoryOp[] = [];
  private redoStack: HistoryOp[] = [];
  /** 上限对所有类型一致：60 步。演出改动体积小（只存 key 矩阵），不单独调低。 */
  private limit = 60;
  /** 栈变化回调：右侧历史面板靠它实时重画（入栈 / 撤销 / 重做 / 清空）。 */
  onChange?: () => void;

  constructor(private app: App) {}

  private notify() { this.onChange?.(); }

  push(op: CoordEdit) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.notify();
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }

  get canRedo() {
    return this.redoStack.length > 0;
  }

  peekUndo(): HistoryOp | null {
    return this.undoStack[this.undoStack.length - 1] || null;
  }

  peekRedo(): HistoryOp | null {
    return this.redoStack[this.redoStack.length - 1] || null;
  }

  /** 只读快照：已做的修改（旧 → 新）。历史面板列表用 */
  undoEntries(): HistoryOp[] {
    return [...this.undoStack];
  }

  /** 只读快照：待重做的修改（将来的执行顺序）。历史面板列表用 */
  redoEntries(): HistoryOp[] {
    return [...this.redoStack];
  }

  takeUndo(): HistoryOp | null {
    const op = this.undoStack.pop();
    if (!op) return null;
    this.redoStack.push(op);
    this.notify();
    return op;
  }

  takeRedo(): HistoryOp | null {
    const op = this.redoStack.pop();
    if (!op) return null;
    this.undoStack.push(op);
    this.notify();
    return op;
  }

  /** 面板操作入栈（同一段闭包做 undo 与 redo，栈行为与坐标一致） */
  pushGeneric(op: GenericOp) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.notify();
  }

  /** 演出改动入栈：栈上限、清空重做与其它类型完全一致。 */
  pushShow(op: ShowOp | ShowOrderOp) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.notify();
  }

  /** 给最近一步补上附加回滚：同一次手势里「区间 + 轨道结构」两处写入只占一条撤销。
   *  返回 false = 栈是空的，调用方应自己补一条完整撤销项。 */
  attachLast(undo: () => Promise<void> | void, redo: () => Promise<void> | void): boolean {
    const last = this.undoStack[this.undoStack.length - 1];
    // 坐标类撤销项没有闭包，不能附挂；返回 false 让调用方自己补一条
    if (!last || !("undo" in last)) return false;
    const prevUndo = last.undo.bind(last);
    const prevRedo = last.redo.bind(last);
    last.undo = async () => {
      await prevUndo();
      await undo();
    };
    last.redo = async () => {
      await prevRedo();
      await redo();
    };
    this.notify();
    return true;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.notify();
  }
}
