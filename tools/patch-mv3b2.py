import io

p = 'src/map/mapView.ts'
s = io.open(p, encoding='utf-8').read()

# ── 1) 层头行也接收行拖拽：落进组顶 ──
old = """      row.ondragover = (ev) => {
        if (!this.dragLayerId || this.dragLayerId === l.id) return;
        ev.preventDefault();
        const r = row.getBoundingClientRect();
        const after = ev.clientY - r.top > r.height / 2;
        this.clearDropMarks();
        row.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const dragId = this.dragLayerId;
        this.clearDropMarks();
        if (!dragId || dragId === l.id) return;
        const r = row.getBoundingClientRect();
        this.moveLayer(dragId, l.id, ev.clientY - r.top > r.height / 2);
      };"""
new = """      row.ondragover = (ev) => {
        // 行拖（批③b）优先：落进组顶 = 改归属 + 进栈顶
        if (this.dragRow) {
          if (this.dragRow.layerName !== l.name) {
            ev.preventDefault();
            this.clearDropMarks();
            row.addClass("is-drop-before");
          }
          return;
        }
        if (!this.dragLayerId || this.dragLayerId === l.id) return;
        ev.preventDefault();
        const r = row.getBoundingClientRect();
        const after = ev.clientY - r.top > r.height / 2;
        this.clearDropMarks();
        row.addClass(after ? "is-drop-after" : "is-drop-before");
      };
      row.ondrop = (ev) => {
        ev.preventDefault();
        const dragRow = this.dragRow;
        const dragId = this.dragLayerId;
        this.clearDropMarks();
        if (dragRow) {
          this.dropRowIntoGroup(dragRow, l.name);
          return;
        }
        if (!dragId || dragId === l.id) return;
        const r = row.getBoundingClientRect();
        this.moveLayer(dragId, l.id, ev.clientY - r.top > r.height / 2);
      };"""
assert s.count(old) == 1, 'layer drop handlers'
s = s.replace(old, new)

# ── 2) ⌇ 连线模式：pointerdown 挂钩 ──
old = """      // Alt + 标记 = 连线草稿（从此点拖出一条线到另一个标记，松开弹新建路线）
      if (hit && ev.altKey) {
        ev.preventDefault();
        ev.stopPropagation();
        this.routeSketch = { from: hit, mouse: null };
        this.invalidate();
        return;
      }"""
new = """      // Alt（或 ⌇ 连线模式）+ 标记 = 连线草稿（从此点拖到另一标记，松开弹新建路线）
      if (hit && (ev.altKey || this.connectMode)) {
        ev.preventDefault();
        ev.stopPropagation();
        this.connectMode = false;
        this.updateStatus(true);
        this.routeSketch = { from: hit, mouse: null };
        this.invalidate();
        return;
      }"""
assert s.count(old) == 1, 'pointerdown hook'
s = s.replace(old, new)

# ── 3) Esc 退出连线模式 ──
old = """      // 点选/连线草稿优先退出（不带走浮窗）
      if (this.routeSketch) {"""
new = """      // 点选/连线草稿优先退出（不带走浮窗）
      if (this.connectMode) {
        this.connectMode = false;
        this.updateStatus(true);
      }
      if (this.routeSketch) {"""
assert s.count(old) == 1, 'esc'
s = s.replace(old, new)

# ── 4) 底栏 route 按钮 = 连线模式 ──
old = """    mk("route", "新建连线：弹窗建线；也可在地图上按住 Alt 拖两个标记", () => this.openNewRoute());"""
new = """    mk("route", "连线模式：在地图上点两个标记建线（Esc 退出）；弹窗建线见原「路线」面板", () => this.enterConnectMode());"""
assert s.count(old) == 1, 'footer route btn'
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('part4 ok')
