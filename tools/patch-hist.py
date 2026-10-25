import io

# ============ edit/history.ts：通用操作入栈 ============
p = 'src/edit/history.ts'
s = io.open(p, encoding='utf-8').read()

old = """/** 坐标修改的撤销/重做栈。只记坐标，不碰正文。 */
export class EditHistory {
  private undoStack: CoordEdit[] = [];
  private redoStack: CoordEdit[] = [];
  private limit = 60;

  constructor(private app: App) {}

  push(op: CoordEdit) {"""
new = """/** 面板/样式等操作的通用撤销项：闭包自带恢复与重放 */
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

  push(op: CoordEdit) {"""
assert s.count(old) == 1, 'class head'
s = s.replace(old, new)

old = """  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}"""
new = """  /** 面板操作入栈（同一段闭包做 undo 与 redo，栈行为与坐标一致） */
  pushGeneric(op: GenericOp) {
    this.undoStack.push(op);
    while (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}"""
assert s.count(old) == 1, 'pushGeneric'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('history ok')

# ============ main.ts：undo/redo 分流通用操作 ============
p = 'src/main.ts'
s = io.open(p, encoding='utf-8').read()

old = """  async undoEdit() {
    const op = this.history.takeUndo();
    if (!op) {
      new Notice("方舆：没有可撤销的坐标修改");
      return;
    }
    await this.applyEdit(op, "undo");
  }

  async redoEdit() {
    const op = this.history.takeRedo();
    if (!op) {
      new Notice("方舆：没有可重做的坐标修改");
      return;
    }
    await this.applyEdit(op, "redo");
  }"""
new = """  async undoEdit() {
    const op = this.history.takeUndo();
    if (!op) {
      new Notice("方舆：没有可撤销的修改");
      return;
    }
    // 面板操作（闭包版）：undo 自己负责恢复与刷新
    if ("undo" in op) {
      await op.undo();
      this.refreshViews();
      return;
    }
    await this.applyEdit(op, "undo");
  }

  async redoEdit() {
    const op = this.history.takeRedo();
    if (!op) {
      new Notice("方舆：没有可重做的修改");
      return;
    }
    if ("redo" in op) {
      await op.redo();
      this.refreshViews();
      return;
    }
    await this.applyEdit(op, "redo");
  }"""
assert s.count(old) == 1, 'main undo/redo'
s = s.replace(old, new)
io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('main ok')
