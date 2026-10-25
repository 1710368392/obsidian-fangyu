import io

p = 'src/map/mapView.ts'
s = io.open(p, encoding='utf-8').read()

# ── 1) 历史面板适配通用操作 ──
old = """    if (!done.length && !future.length) {
      el.createDiv({ cls: "fy-muted", text: "还没有坐标修改。拖动标记改坐标后，这里可以逐步回退。" });
      return;
    }
    done.forEach((op, i) => {
      const row = el.createDiv({ cls: "fy-history-row" });
      row.createSpan({ cls: "fy-history-idx", text: String(i + 1) });
      row.createSpan({ cls: "fy-history-name", text: op.label || op.title });
      row.createSpan({
        cls: "fy-history-meta",
        text: `${op.after.lat.toFixed(3)}, ${op.after.lng.toFixed(3)}`,
      });
      row.title = `点击回退到第 ${i + 1} 步之后的状态`;
      row.onclick = () => void this.jumpHistoryBack(i);
    });"""
new = """    if (!done.length && !future.length) {
      el.createDiv({ cls: "fy-muted", text: "还没有修改记录。拖标记改坐标、面板里改样式/归属/排序后，这里可以逐步回退。" });
      return;
    }
    done.forEach((op, i) => {
      const row = el.createDiv({ cls: "fy-history-row" });
      row.createSpan({ cls: "fy-history-idx", text: String(i + 1) });
      const generic = "kind" in op && op.kind === "generic";
      row.createSpan({ cls: "fy-history-name", text: generic ? op.label : op.label || op.title });
      if (!generic) {
        row.createSpan({
          cls: "fy-history-meta",
          text: `${op.after.lat.toFixed(3)}, ${op.after.lng.toFixed(3)}`,
        });
      }
      row.title = `点击回退到第 ${i + 1} 步之后的状态`;
      row.onclick = () => void this.jumpHistoryBack(i);
    });"""
assert s.count(old) == 1, 'history rows'
s = s.replace(old, new)

old = """      const row = el.createDiv({ cls: "fy-history-row is-redo" });
      row.createSpan({ cls: "fy-history-idx", text: "↷" });
      row.createSpan({ cls: "fy-history-name", text: op.label || op.title });"""
new = """      const row = el.createDiv({ cls: "fy-history-row is-redo" });
      row.createSpan({ cls: "fy-history-idx", text: "↷" });
      row.createSpan({ cls: "fy-history-name", text: "kind" in op && op.kind === "generic" ? op.label : op.label || op.title });"""
assert s.count(old) == 1, 'history redo rows'
s = s.replace(old, new)

# ── 2) 撤销基建：pushOp / settingsSnap / restoreSettingsSnap / writeRaw ──
anchor = """  /** 标点笔记行级补丁：fn 返回 null = 无需改动 */
  private async patchPlaceNote(path: string, fn: (lines: string[]) => string[] | null) {"""
helpers = """  // ---------- 撤销覆盖（Ctrl+Z/Y）：面板操作以闭包入栈 ----------

  /** 面板操作入撤销栈：undo/redo 各自负责恢复与重放 */
  private pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void) {
    this.plugin.history.pushGeneric({ kind: "generic", label, at: Date.now(), undo, redo });
  }

  /** 影响面板操作的三张设置图快照（层成员含在其中） */
  private settingsSnap(): string {
    const s = this.plugin.settings;
    return JSON.stringify({ stackOrder: s.stackOrder ?? null, rowHidden: s.rowHidden ?? null, layers: s.layers });
  }

  /** 恢复快照并走一遍成员变化收尾（重建索引 + 全量刷新） */
  private restoreSettingsSnap(snap: string) {
    const d = JSON.parse(snap) as {
      stackOrder: Record<string, number> | null;
      rowHidden: Record<string, boolean> | null;
      layers: unknown;
    };
    const s = this.plugin.settings;
    s.stackOrder = d.stackOrder ?? undefined;
    s.rowHidden = d.rowHidden ?? undefined;
    s.layers = d.layers as typeof s.layers;
    this.afterLayerMembershipChange();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 整文件原文写回（撤销/重做闭包用：原始字节就是快照） */
  private async writeRaw(path: string, raw: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    await this.app.vault.modify(f, raw);
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.updateStatus(true);
    this.invalidate();
  }

  /** 标点笔记行级补丁：fn 返回 null = 无需改动。label 给了就入撤销栈 */
  private async patchPlaceNote(path: string, fn: (lines: string[]) => string[] | null, label?: string) {"""
assert s.count(anchor) == 1, 'patchPlaceNote anchor'
s = s.replace(anchor, helpers)

# patchPlaceNote 内部：modify 后入栈
old = """    const raw = await this.app.vault.read(f);
    const next = fn(raw.split(/\\r?\\n/));
    if (!next) return;
    await this.app.vault.modify(f, next.join("\\n"));
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.updateStatus(true);
    this.invalidate();
  }"""
new = """    const raw = await this.app.vault.read(f);
    const next = fn(raw.split(/\\r?\\n/));
    if (!next) return;
    const after = next.join("\\n");
    await this.app.vault.modify(f, after);
    if (label) {
      this.pushOp(
        label,
        () => this.writeRaw(path, raw),
        () => this.writeRaw(path, after)
      );
    }
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.updateStatus(true);
    this.invalidate();
  }"""
assert s.count(old) == 1, 'patchPlaceNote body'
s = s.replace(old, new)

# ── 3) writePlaceStyle：带 label 入栈 ──
old = """  private writePlaceStyle(p: Place, style: PlaceStyle | null) {
    void this.patchPlaceNote(p.path, (lines) => spliceStyleBlock(lines, style));
  }"""
new = """  private writePlaceStyle(p: Place, style: PlaceStyle | null) {
    const what = style ? `改样式 · ${p.label || p.title}` : `还原样式 · ${p.label || p.title}`;
    void this.patchPlaceNote(p.path, (lines) => spliceStyleBlock(lines, style), what);
  }"""
assert s.count(old) == 1, 'writePlaceStyle'
s = s.replace(old, new)

# ── 4) patchRouteNote：label 参数 + 入栈；writeRouteField/moveStop 接线 ──
old = """  private async patchRouteNote(path: string, fn: (raw: string) => string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = fn(raw);
    if (next === raw) return;
    await this.app.vault.modify(f, next);
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.invalidate();
  }

  private writeRouteField(path: string, keys: string[], value: string | null) {
    return this.patchRouteNote(path, (raw) => setFieldLine(raw, keys, value));
  }

  private moveStop(path: string, from: number, to: number) {
    void this.patchRouteNote(path, (raw) =>
      moveListBlockItem(raw, ["停靠", "途经", "stops", "路线点", "站点"], from, to)
    );
  }"""
new = """  private async patchRouteNote(path: string, fn: (raw: string) => string, label?: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = fn(raw);
    if (next === raw) return;
    await this.app.vault.modify(f, next);
    if (label) this.pushOp(label, () => this.writeRaw(path, raw), () => this.writeRaw(path, next));
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.invalidate();
  }

  private writeRouteField(path: string, keys: string[], value: string | null, label?: string) {
    return this.patchRouteNote(path, (raw) => setFieldLine(raw, keys, value), label ?? `路线 · ${keys[0]}`);
  }

  private moveStop(path: string, from: number, to: number) {
    void this.patchRouteNote(path, (raw) =>
      moveListBlockItem(raw, ["停靠", "途经", "stops", "路线点", "站点"], from, to), "调整站序"
    );
  }"""
assert s.count(old) == 1, 'patchRouteNote'
s = s.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('patch12 ok')
