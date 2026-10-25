import io

p = 'src/map/mapView.ts'
s = io.open(p, encoding='utf-8').read()

# ── 1) 状态栏 DOM：chips 与 kebab 之间插样式区 ──
old = """    const bar = root.createDiv({ cls: "fy-statusbar" });
    bar.createDiv({ cls: "fy-status-chips" });
    this.statusEl = bar;"""
new = """    const bar = root.createDiv({ cls: "fy-statusbar" });
    bar.createDiv({ cls: "fy-status-chips" });
    this.statusStylesEl = bar.createDiv({ cls: "fy-status-styles" });
    this.statusEl = bar;"""
assert s.count(old) == 1, 'statusbar dom'
s = s.replace(old, new)

# ── 2) updateStatus：key 带选中物样式 + 收尾刷样式区 ──
old = """    const key = [
      s.basemapMode, globe, scopeTxt, this.year, count,
      s.globeGraticule, s.provinceLabelTiers, lvOn, focusTxt, selTxt,
    ].join("|");
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;"""
new = """    const key = [
      s.basemapMode, globe, scopeTxt, this.year, count,
      s.globeGraticule, s.provinceLabelTiers, lvOn, focusTxt, selTxt,
      this.selectedRoutePath ?? "", sel ? JSON.stringify(sel.style ?? null) : "",
    ].join("|");
    if (!force && key === this.lastStatusKey) return;
    this.lastStatusKey = key;"""
assert s.count(old) == 1, 'status key'
s = s.replace(old, new)

# updateStatus 收尾：找到窄窗溢出块结束后的函数收尾。溢出块结束后是 updateStatus 的 "  }"——
# 精确锚点：窄窗逻辑最后一段
old = """      if (hidden.length) {
        const more = chips.createSpan({ cls: "fy-chip fy-chip-more", text: "⋯" });
        more.title = `状态栏放不下，已折叠 ${hidden.length} 项`;"""
new = """      if (hidden.length) {
        const more = chips.createSpan({ cls: "fy-chip fy-chip-more", text: "⋯" });
        more.title = `状态栏放不下，已折叠 ${hidden.length} 项`;
        /*styles-hook*/"""
assert s.count(old) == 1, 'status tail'
s = s.replace(old, new)

# ── 3) 新方法群：挂在 updateStatus 之后（搜 "  private updateStatus" 的方法尾不便，
#     直接挂到 attachRouteMenu 前）──
anchor = """  /** 路线行右键 · 挂靠到…：改写路线笔记的「挂靠/分组」字段（16 号栈视图的归属入口） */"""
methods = """  /** 标点笔记行级补丁：fn 返回 null = 无需改动 */
  private async patchPlaceNote(path: string, fn: (lines: string[]) => string[] | null) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return;
    const raw = await this.app.vault.read(f);
    const next = fn(raw.split(/\\r?\\n/));
    if (!next) return;
    await this.app.vault.modify(f, next.join("\\n"));
    await this.plugin.rebuildIndex();
    this.renderLayers();
    this.refreshToolBody("props");
    this.invalidate();
  }

  /** 写标点样式覆盖块（17 号状态栏 / 属性面板共用；null = 删块还原层默认） */
  private writePlaceStyle(p: Place, style: PlaceStyle | null) {
    void this.patchPlaceNote(p.path, (lines) => spliceStyleBlock(lines, style));
  }

  /** 状态栏右侧（17 号）：随选中物变身的情境样式条。左状态右样式，互不侵犯。
   *  高频 6–7 件，全量编辑仍归属性面板；<1100px 收成一颗 ⋯（左侧状态永远保得住）。 */
  private renderStatusStyles() {
    const el = this.statusStylesEl;
    if (!el) return;
    el.empty();
    const route = this.selectedRoutePath
      ? this.plugin.index.routes.find((r) => r.path === this.selectedRoutePath) ?? null
      : null;
    const sel = this.selected;
    const narrow = this.w > 0 && this.w < 1100;
    if (narrow) {
      if (sel || route) {
        const b = el.createEl("button", { cls: "fy-btn fy-icon-btn" });
        setIcon(b, "sliders-horizontal");
        b.title = "样式（窄窗已收起，点开属性面板）";
        b.onclick = () => this.revealTool("props");
      }
      return;
    }
    if (route) {
      this.renderRouteStyles(el, route);
    } else if (sel) {
      this.renderPlaceStyles(el, sel);
    }
  }

  /** 选中标点的样式条：颜色 / 形状 / 大小 —— 写笔记 样式: 覆盖块 */
  private renderPlaceStyles(el: HTMLElement, p: Place) {
    const st: PlaceStyle = { ...(p.style ?? {}) };
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const dot = hdr.createSpan({ cls: "fy-sel-dot" });
    dot.style.background = st.color ?? this.colorOfPlace(p);
    hdr.createSpan({ text: `标点 · ${p.label || p.title}` });
    el.createSpan({ cls: "fy-style-sep" });

    // 颜色（层色 = 删覆盖键）
    const cw = el.createSpan({ cls: "fy-style-ctl" });
    cw.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cw.createSpan({ cls: "fy-style-sw" });
    const layerColor = this.layerOf(p)?.style.color;
    const colors = ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a", "#a06a8a", "#8a6a4a"];
    const cur = st.color ?? layerColor ?? "";
    for (const c of colors) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.title = c === layerColor ? `${c}（层默认）` : c;
      i.onclick = () => this.writePlaceStyle(p, { ...st, color: c });
    }

    // 形状
    const shw = el.createSpan({ cls: "fy-style-ctl" });
    shw.createSpan({ cls: "fy-style-k", text: "形状" });
    const seg = shw.createSpan({ cls: "fy-style-seg" });
    const shapes: Array<[string, string]> = [
      ["落点", ""], ["圆", "circle"], ["方", "square"], ["菱", "diamond"], ["三角", "triangle"],
    ];
    for (const [label, val] of shapes) {
      const sp = seg.createSpan({ text: label });
      sp.toggleClass("on", (st.shape ?? "") === val);
      sp.onclick = () => {
        const next = { ...st };
        if (val) next.shape = val as PlaceStyle["shape"];
        else delete next.shape;
        this.writePlaceStyle(p, next);
      };
    }

    // 大小（层默认值起步）
    const szw = el.createSpan({ cls: "fy-style-ctl" });
    szw.createSpan({ cls: "fy-style-k", text: "大小" });
    const sz = szw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
    const baseSize = this.layerOf(p)?.style.size ?? 6;
    sz.value = String(st.size ?? baseSize);
    const szv = szw.createSpan({ cls: "fy-style-val", text: String(st.size ?? baseSize) });
    sz.onchange = () => {
      const v = Number(sz.value);
      szv.textContent = String(v);
      this.writePlaceStyle(p, { ...st, size: v });
    };

    el.createSpan({ cls: "fy-style-sep" });
    const undo = el.createEl("button", { cls: "fy-btn fy-icon-btn", attr: { "aria-label": "还原为层默认" } });
    setIcon(undo, "rotate-ccw");
    undo.title = "还原为层默认（删掉样式覆盖块）";
    undo.onclick = () => this.writePlaceStyle(p, null);
    const more = el.createEl("button", { cls: "fy-style-chip", text: "属性 →" });
    more.onclick = () => this.revealTool("props");
  }

  /** 选中连线的样式条：线型 / 颜色 / 宽 / 箭头 / 曲率 / 流速 —— 写路线笔记字段 */
  private renderRouteStyles(el: HTMLElement, r: FangyuRoute) {
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const glyph = hdr.createSpan({ cls: "fy-style-line" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 8");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", this.routeColor(r));
    path.setAttribute("stroke-width", "2");
    svg.appendChild(path);
    glyph.appendChild(svg);
    hdr.createSpan({ text: `连线 · ${r.name}` });
    el.createSpan({ cls: "fy-style-sep" });

    const field = (keys: string[], value: string | null) => void this.writeRouteField(r.path, keys, value);

    // 线型（高频三档；dashdot/longdash 走属性面板）
    const dw = el.createSpan({ cls: "fy-style-ctl" });
    dw.createSpan({ cls: "fy-style-k", text: "线型" });
    const seg = dw.createSpan({ cls: "fy-style-seg" });
    const dashes: Array<[string, string]> = [["实线", "solid"], ["虚线", "dashed"], ["点线", "dotted"]];
    for (const [label, val] of dashes) {
      const sp = seg.createSpan({ text: label });
      sp.toggleClass("on", (r.dash ?? "solid") === val);
      sp.onclick = () => field(["线型", "dash"], val);
    }

    // 颜色
    const cw = el.createSpan({ cls: "fy-style-ctl" });
    cw.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cw.createSpan({ cls: "fy-style-sw" });
    const cur = this.routeColor(r);
    for (const c of ["#c25b4e", "#5b7fb4", "#6a9a5f", "#b08b3e", "#8d6ac2", "#4a8a8a"]) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.onclick = () => field(["路线颜色", "颜色", "color"], c);
    }

    // 宽
    const ww = el.createSpan({ cls: "fy-style-ctl" });
    ww.createSpan({ cls: "fy-style-k", text: "宽" });
    const w = ww.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "1", max: "5", step: "0.2" } });
    w.value = String(r.width ?? 1.6);
    const wv = ww.createSpan({ cls: "fy-style-val", text: (r.width ?? 1.6).toFixed(1) });
    w.onchange = () => {
      wv.textContent = Number(w.value).toFixed(1);
      field(["线宽", "width"], w.value);
    };

    // 箭头
    const aw = el.createSpan({ cls: "fy-style-ctl" });
    aw.createSpan({ cls: "fy-style-k", text: "箭头" });
    const aseg = aw.createSpan({ cls: "fy-style-seg" });
    const arrows: Array<[string, string]> = [["无", "none"], ["终点", "end"], ["双向", "both"], ["起点", "start"]];
    for (const [label, val] of arrows) {
      const sp = aseg.createSpan({ text: label });
      sp.toggleClass("on", (r.arrow ?? "end") === val);
      sp.onclick = () => field(["箭头", "arrow"], val);
    }

    // 曲率（0–60%）
    const cvw = el.createSpan({ cls: "fy-style-ctl" });
    cvw.createSpan({ cls: "fy-style-k", text: "曲率" });
    const cv = cvw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "60", step: "1" } });
    cv.value = String(Math.round((r.curve ?? 0.18) * 100));
    const cvv = cvw.createSpan({ cls: "fy-style-val", text: `${Math.round((r.curve ?? 0.18) * 100)}` });
    cv.onchange = () => {
      cvv.textContent = cv.value;
      field(["曲度", "curve"], String(Number(cv.value) / 100));
    };

    // 流速（0–2）
    const fw = el.createSpan({ cls: "fy-style-ctl" });
    fw.createSpan({ cls: "fy-style-k", text: "流速" });
    const fv = fw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "200", step: "10" } });
    fv.value = String(Math.round((r.flow ?? 0) * 100));
    const fwv = fw.createSpan({ cls: "fy-style-val", text: String(r.flow ?? 0) });
    fw.onchange = () => {
      fwv.textContent = String(Number(fv.value) / 100);
      field(["流动", "flow"], String(Number(fv.value) / 100));
    };

    el.createSpan({ cls: "fy-style-sep" });
    const more = el.createEl("button", { cls: "fy-style-chip", text: "属性 →" });
    more.onclick = () => this.revealTool("props");
  }

  /** 路线行右键 · 挂靠到…：改写路线笔记的「挂靠/分组」字段（16 号栈视图的归属入口） */"""
assert s.count(anchor) == 1, 'methods anchor'
s = s.replace(anchor, methods)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('part5 ok')
