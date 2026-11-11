import { Menu, setIcon } from "obsidian";
import { FangyuRoute, Place, PlaceStyle } from "../index/placeIndex";
import { DockLayer } from "../settings";
import type FangyuPlugin from "../main";
import { PLACE_PALETTE, QUICK_COLORS } from "./palette";

/** 状态栏右侧情境样式条：高频 6–7 件，全量编辑仍归属性面板。
 *  只通过本接口读写视图状态，不直接依赖 FangyuMapView。 */
export interface StyleBarCtx {
  el: HTMLElement;
  w: number;
  plugin: FangyuPlugin;
  selected: Place | null;
  selectedRoutePath: string | null;
  segSel: { path: string; idx: number } | null;
  setSegSel(x: { path: string; idx: number } | null): void;
  panelSelIds: Set<string>;
  routeColor(r: FangyuRoute): string;
  layerOf(p: Place): DockLayer | null;
  colorOfPlace(p: Place): string;
  writePlaceStyle(p: Place, style: PlaceStyle | null): void;
  /** 多选批量样式：一次写入 + 一条撤销；宿主没实现时回退逐个写 */
  writePlaceStyleMany?(places: Place[], makeStyle: (p: Place) => PlaceStyle | null, label: string): void;
  writeRouteField(path: string, keys: string[], value: string | null, label?: string): Promise<void>;
  writeSegStyle(path: string, idx: number, patch: Record<string, string | number | null>, label?: string): Promise<void>;
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  settingsSnap(): string;
  restoreSettingsSnap(snap: string): void;
  movePlaceToLayer(p: Place, targetLayerName: string): void;
  fitToPlaces(pts: Array<{ gLat: number; gLng: number }>): void;
  renderLayers(): void;
  invalidate(): void;
  updateStatus(force?: boolean): void;
  revealTool(id: string): void;
}

/** 多选批量动作需要的能力（状态栏样式条与属性面板共用同一份实现） */
export interface MultiActionHost {
  plugin: FangyuPlugin;
  settingsSnap(): string;
  restoreSettingsSnap(snap: string): void;
  pushOp(label: string, undo: () => Promise<void> | void, redo: () => Promise<void> | void): void;
  movePlaceToLayer(p: Place, targetLayerName: string): void;
  writeRouteField(path: string, keys: string[], value: string | null, label?: string): Promise<void>;
  fitToPlaces(pts: Array<{ gLat: number; gLng: number }>): void;
  renderLayers(): void;
  invalidate(): void;
}

/** 多选批量动作：隐藏 / 显示 / 定位 / 移动到图层（点走成员表，线写「挂靠」） */
export function renderMultiActions(el: HTMLElement, host: MultiActionHost, ids: string[]): void {
  const places = ids
    .map((id) => host.plugin.index.places.find((p) => p.id === id))
    .filter((p): p is Place => !!p);
  const hasRoute = ids.length > places.length;
  const hide = el.createSpan({ cls: "fy-style-chip", text: "隐藏" });
  hide.onclick = () => {
    const before = host.settingsSnap();
    const h = (host.plugin.settings.rowHidden ??= {});
    for (const id of ids) h[id] = true;
    const after = host.settingsSnap();
    void host.plugin.saveSettings();
    host.pushOp(`批量隐藏 ${ids.length} 项`, () => host.restoreSettingsSnap(before), () => host.restoreSettingsSnap(after));
    host.renderLayers();
    host.invalidate();
  };
  const show = el.createSpan({ cls: "fy-style-chip", text: "显示" });
  show.onclick = () => {
    const before = host.settingsSnap();
    const h = host.plugin.settings.rowHidden ?? {};
    for (const id of ids) delete h[id];
    const after = host.settingsSnap();
    void host.plugin.saveSettings();
    host.pushOp(`批量显示 ${ids.length} 项`, () => host.restoreSettingsSnap(before), () => host.restoreSettingsSnap(after));
    host.renderLayers();
    host.invalidate();
  };
  // 定位：取景到所选（点取各自坐标 + 路线取全部站）
  const fit = el.createSpan({ cls: "fy-style-chip", text: "定位" });
  fit.onclick = () => {
    const pts = [
      ...places.map((p) => ({ gLat: p.gLat, gLng: p.gLng })),
      ...ids
        .filter((id) => !places.some((p) => p.id === id))
        .map((id) => host.plugin.index.routes.find((r) => r.path === id))
        .filter((r): r is FangyuRoute => !!r)
        .flatMap((r) => r.stops),
    ];
    if (pts.length) host.fitToPlaces(pts);
  };
  // 移动到图层…：路线写「挂靠」、标点走成员表（跨层拖的同款机制批量版）
  const mv = el.createSpan({ cls: "fy-style-chip", text: "移动到图层…" });
  mv.onclick = (ev) => {
    const menu = new Menu();
    if (hasRoute) {
      menu.addItem((mi) => mi.setTitle("不挂靠").setIcon("circle-off").onClick(() => {
        for (const id of ids) {
          if (places.some((p) => p.id === id)) continue;
          void host.writeRouteField(id, ["挂靠", "layer"], null);
        }
        host.renderLayers();
      }));
    }
    for (const l of [...host.plugin.settings.layers].sort((a, b) => b.order - a.order)) {
      menu.addItem((mi) =>
        mi.setTitle(l.name).setIcon("folder").onClick(() => {
          for (const p of places) host.movePlaceToLayer(p, l.name);
          for (const id of ids) {
            if (places.some((p) => p.id === id)) continue;
            void host.writeRouteField(id, ["挂靠", "layer"], l.name);
          }
          host.renderLayers();
        })
      );
    }
    menu.showAtMouseEvent(ev);
  };
}

export function renderStyleBar(el: HTMLElement, host: StyleBarCtx): void {
  el.empty();
  {
    const route = host.selectedRoutePath
      ? host.plugin.index.routes.find((r) => r.path === host.selectedRoutePath) ?? null
      : null;
    const sel = host.selected;
    const narrow = host.w > 0 && host.w < 1100;
    if (narrow) {
      if (sel || route) {
        const b = el.createEl("button", { cls: "fy-btn fy-icon-btn" });
        setIcon(b, "sliders-horizontal");
        b.title = "样式（窄窗已收起，点开属性面板）";
        b.onclick = () => host.revealTool("props");
      }
      return;
    }
    // 多选（Shift/Ctrl）：批量安全件——显隐 + 纯标点时的批量颜色
    if (host.panelSelIds.size > 1) {
      const ids = [...host.panelSelIds];
      const places = ids
        .map((id) => host.plugin.index.places.find((p) => p.id === id))
        .filter((p): p is Place => !!p);
      const hasRoute = ids.length > places.length;
      const hdr = el.createSpan({ cls: "fy-sel-hdr" });
      hdr.createSpan({ text: `多选 · ${ids.length} 项${hasRoute ? "（含连线）" : places.length ? "（标点）" : ""}` });
      el.createSpan({ cls: "fy-style-sep" });
      renderMultiActions(el, host, ids);
      // 纯标点：批量颜色 + 批量大小 + 批量形状 + 批量透明度/字号（写各自的 样式: 覆盖块）
      if (places.length && !hasRoute) {
        // 多选批量样式：整批一次写入 + 一条撤销（2026-11-11 反馈：原来撤一次只回一个点）
        const applyAll = (make: (p: Place) => PlaceStyle | null, label: string) => {
          if (host.writePlaceStyleMany) host.writePlaceStyleMany(places, make, label);
          else for (const p of places) host.writePlaceStyle(p, make(p));
        };
        el.createSpan({ cls: "fy-style-sep" });
        const cwid = el.createSpan({ cls: "fy-style-ctl" });
        cwid.createSpan({ cls: "fy-style-k", text: "颜色" });
        const sw = cwid.createSpan({ cls: "fy-style-sw" });
        for (const c of QUICK_COLORS) {
          const i = sw.createEl("i", { attr: { style: `background:${c}` } });
          i.onclick = () => {
            applyAll((p) => ({ ...(p.style ?? {}), color: c }), `批量改颜色 · ${places.length} 个点`);
          };
        }
        const szw = el.createSpan({ cls: "fy-style-ctl" });
        szw.createSpan({ cls: "fy-style-k", text: "大小" });
        const sz = szw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
        sz.value = String(places[0]?.style?.size ?? 7);
        sz.title = "批量设置大小（以滑块当前值为准）";
        sz.onchange = () => {
          applyAll((p) => ({ ...(p.style ?? {}), size: Number(sz.value) }), `批量改大小 · ${places.length} 个点`);
        };
        const shw = el.createSpan({ cls: "fy-style-ctl" });
        shw.createSpan({ cls: "fy-style-k", text: "形状" });
        const shseg = shw.createSpan({ cls: "fy-style-seg" });
        for (const [label, val] of [["落点", ""], ["圆", "circle"], ["方", "square"], ["菱", "diamond"], ["三角", "triangle"]] as Array<[string, string]>) {
          const sp = shseg.createSpan({ text: label });
          sp.onclick = () => {
            applyAll((p) => {
              const next = { ...(p.style ?? {}) };
              if (val) next.shape = val as PlaceStyle["shape"];
              else delete next.shape;
              return next;
            }, `批量改形状 · ${places.length} 个点`);
          };
        }
        const opw = el.createSpan({ cls: "fy-style-ctl" });
        opw.createSpan({ cls: "fy-style-k", text: "透明" });
        const op = opw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "100", step: "1" } });
        op.value = String(Math.round((places[0]?.style?.opacity ?? 1) * 100));
        const opv = opw.createSpan({ cls: "fy-style-val", text: `${op.value}%` });
        op.title = "批量设置点级透明度（与图层不透明度相乘）";
        op.onchange = () => {
          opv.textContent = `${op.value}%`;
          const v = Number(op.value) / 100;
          applyAll((p) => {
            const next = { ...(p.style ?? {}) };
            if (v >= 1) delete next.opacity;
            else next.opacity = v;
            return next;
          }, `批量改透明度 · ${places.length} 个点`);
        };
        const lw = el.createSpan({ cls: "fy-style-ctl" });
        lw.createSpan({ cls: "fy-style-k", text: "字号" });
        const ls = lw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "24", step: "1" } });
        ls.value = String(places[0]?.style?.labelSize ?? 0);
        const lv = lw.createSpan({ cls: "fy-style-val", text: ls.value === "0" ? "自动" : ls.value });
        ls.title = "批量点名字号；0 = 自动";
        ls.onchange = () => {
          const v = Number(ls.value);
          lv.textContent = v <= 0 ? "自动" : String(v);
          applyAll((p) => {
            const next = { ...(p.style ?? {}) };
            if (v <= 0) delete next.labelSize;
            else next.labelSize = Math.max(8, Math.min(24, v));
            return next;
          }, `批量改字号 · ${places.length} 个点`);
        };
      }
      return;
    }
    // 线段件：选中某一段时优先（比整条路线的样式条更具体）
    if (host.segSel && (!route || host.selectedRoutePath === host.segSel.path)) {
      const segRoute = host.plugin.index.routes.find((r) => r.path === host.segSel!.path);
      if (segRoute && host.segSel.idx < segRoute.stops.length - 1) {
        renderSegStyles(el, segRoute, host.segSel.idx);
        return;
      }
      host.setSegSel(null);
    }
    if (route) {
      renderRouteStyles(el, route);
    } else if (sel) {
      renderPlaceStyles(el, sel);
    }
  }

  /** 线段件：这一段自己的线型 / 颜色 / 宽 / 流速 —— 写 `线段样式:` 第 idx 项 */
  function renderSegStyles(el: HTMLElement, route: FangyuRoute, idx: number) {
    const a = route.stops[idx];
    const b = route.stops[idx + 1];
    const segSt = route.segStyles?.[idx] ?? {};
    const seg = (patch: Record<string, string | number | null> | null) => {
      if (patch) void host.writeSegStyle(route.path, idx, patch, `改线段样式 · ${route.name} 第${idx + 1}段`);
    };
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const glyph = hdr.createSpan({ cls: "fy-style-line" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 8");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", segSt.color ?? host.routeColor(route));
    path.setAttribute("stroke-width", "2");
    svg.appendChild(path);
    glyph.appendChild(svg);
    hdr.createSpan({ text: `线段 · ${a?.name ?? "?"} → ${b?.name ?? "?"}` });
    el.createSpan({ cls: "fy-style-sep" });

    const dw = el.createSpan({ cls: "fy-style-ctl" });
    dw.createSpan({ cls: "fy-style-k", text: "线型" });
    const seg1 = dw.createSpan({ cls: "fy-style-seg" });
    for (const [label, val] of [["实线", "solid"], ["虚线", "dashed"], ["点线", "dotted"]] as Array<[string, string]>) {
      const sp = seg1.createSpan({ text: label });
      sp.toggleClass("on", (segSt.dash ?? route.dash) === val);
      sp.onclick = () => seg({ 线型: val });
    }
    const cwid = el.createSpan({ cls: "fy-style-ctl" });
    cwid.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cwid.createSpan({ cls: "fy-style-sw" });
    const cur = segSt.color ?? host.routeColor(route);
    for (const c of QUICK_COLORS) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.onclick = () => seg({ 颜色: c });
    }
    const wwid = el.createSpan({ cls: "fy-style-ctl" });
    wwid.createSpan({ cls: "fy-style-k", text: "宽" });
    const w = wwid.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "1", max: "5", step: "0.2" } });
    w.value = String(segSt.width ?? route.width ?? 1.6);
    const wv = wwid.createSpan({ cls: "fy-style-val", text: (segSt.width ?? route.width ?? 1.6).toFixed(1) });
    w.onchange = () => {
      wv.textContent = Number(w.value).toFixed(1);
      seg({ 宽: Number(w.value) });
    };
    const fwid = el.createSpan({ cls: "fy-style-ctl" });
    fwid.createSpan({ cls: "fy-style-k", text: "流速" });
    const fv = fwid.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "200", step: "10" } });
    fv.value = String(Math.round((segSt.flow ?? route.flow ?? 0) * 100));
    const fvv = fwid.createSpan({ cls: "fy-style-val", text: String(segSt.flow ?? route.flow ?? 0) });
    fv.onchange = () => {
      fvv.textContent = String(Number(fv.value) / 100);
      seg({ 流动: Number(fv.value) / 100 });
    };
    el.createSpan({ cls: "fy-style-sep" });
    const reset = el.createEl("button", { cls: "fy-btn fy-icon-btn", attr: { "aria-label": "还原为整条样式" } });
    setIcon(reset, "rotate-ccw");
    reset.title = "还原为整条样式（删掉这一段的覆盖）";
    reset.onclick = () => seg(null);
    const more = el.createEl("button", { cls: "fy-style-chip", text: "整条 →" });
    more.title = "去改整条路线的样式";
    more.onclick = () => {
      host.setSegSel(null);
      host.updateStatus(true);
    };
  }

  /** 选中标点的样式条：颜色 / 形状 / 大小 —— 写笔记 样式: 覆盖块 */
  function renderPlaceStyles(el: HTMLElement, p: Place) {
    const st: PlaceStyle = { ...(p.style ?? {}) };
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const dot = hdr.createSpan({ cls: "fy-sel-dot" });
    dot.style.background = st.color ?? host.colorOfPlace(p);
    hdr.createSpan({ text: `标点 · ${p.label || p.title}` });
    // 多地点笔记：这些外观键写在笔记顶层 `样式:` / `图标:`，改一条等于改整篇。
    // 提示放在动手之前，别等用户看到一片点全变色才发现。
    const sameNote = host.plugin.index.places.filter((x) => x.path === p.path).length;
    if (sameNote > 1) {
      const warn = el.createSpan({ cls: "fy-sel-warn", text: `整篇共享 · 本笔记 ${sameNote} 个点` });
      warn.style.color = "var(--text-warning)";
      warn.title = "颜色 / 形状 / 大小 / 透明度 / 字号 / 图标写在本篇笔记的 `样式:` 与 `图标:`，会同时作用于这篇里的所有点";
    }
    el.createSpan({ cls: "fy-style-sep" });

    // 颜色（层色 = 删覆盖键）
    const cw = el.createSpan({ cls: "fy-style-ctl" });
    cw.createSpan({ cls: "fy-style-k", text: "颜色" });
    const sw = cw.createSpan({ cls: "fy-style-sw" });
    const layerColor = host.layerOf(p)?.style.color;
    const colors = PLACE_PALETTE;
    const cur = st.color ?? layerColor ?? "";
    for (const c of colors) {
      const i = sw.createEl("i", { attr: { style: `background:${c}` } });
      i.toggleClass("on", c.toLowerCase() === cur.toLowerCase());
      i.title = c === layerColor ? `${c}（层默认）` : c;
      i.onclick = () => host.writePlaceStyle(p, { ...st, color: c });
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
        host.writePlaceStyle(p, next);
      };
    }

    // 大小（层默认值起步）
    const szw = el.createSpan({ cls: "fy-style-ctl" });
    szw.createSpan({ cls: "fy-style-k", text: "大小" });
    const sz = szw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "4", max: "14", step: "1" } });
    const baseSize = host.layerOf(p)?.style.size ?? 6;
    sz.value = String(st.size ?? baseSize);
    const szv = szw.createSpan({ cls: "fy-style-val", text: String(st.size ?? baseSize) });
    sz.onchange = () => {
      const v = Number(sz.value);
      szv.textContent = String(v);
      host.writePlaceStyle(p, { ...st, size: v });
    };

    // 透明度（点级 0–1，与图层不透明度相乘；100% = 删覆盖键）
    const opw = el.createSpan({ cls: "fy-style-ctl" });
    opw.createSpan({ cls: "fy-style-k", text: "透明" });
    const op = opw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "100", step: "1" } });
    op.value = String(Math.round((st.opacity ?? 1) * 100));
    const opv = opw.createSpan({ cls: "fy-style-val", text: `${op.value}%` });
    op.title = "点级透明度，与图层不透明度相乘";
    op.onchange = () => {
      const v = Number(op.value) / 100;
      opv.textContent = `${op.value}%`;
      const next = { ...st };
      if (v >= 1) delete next.opacity;
      else next.opacity = v;
      host.writePlaceStyle(p, next);
    };

    // 字号（点名字号；0 = 自动 / 走图层默认或权重公式）
    const lw = el.createSpan({ cls: "fy-style-ctl" });
    lw.createSpan({ cls: "fy-style-k", text: "字号" });
    const ls = lw.createEl("input", { type: "range", cls: "fy-style-range", attr: { min: "0", max: "24", step: "1" } });
    ls.value = String(st.labelSize ?? 0);
    const layerFont = host.layerOf(p)?.style.pointLabelSize;
    const lv = lw.createSpan({
      cls: "fy-style-val",
      text: st.labelSize != null ? String(st.labelSize) : layerFont != null ? `${layerFont}·层` : "自动",
    });
    ls.title = "点名字号；0 = 自动（图层默认或按权重）";
    ls.onchange = () => {
      const v = Number(ls.value);
      const next = { ...st };
      if (v <= 0) delete next.labelSize;
      else next.labelSize = Math.max(8, Math.min(24, v));
      lv.textContent = v <= 0 ? (layerFont != null ? `${layerFont}·层` : "自动") : String(next.labelSize);
      host.writePlaceStyle(p, next);
    };

    el.createSpan({ cls: "fy-style-sep" });
    const undo = el.createEl("button", { cls: "fy-btn fy-icon-btn", attr: { "aria-label": "还原为层默认" } });
    setIcon(undo, "rotate-ccw");
    undo.title = "还原为层默认（删掉样式覆盖块）";
    undo.onclick = () => host.writePlaceStyle(p, null);
    const more = el.createEl("button", { cls: "fy-style-chip", text: "属性 →" });
    more.onclick = () => host.revealTool("props");
  }

  /** 选中连线的样式条：线型 / 颜色 / 宽 / 箭头 / 曲率 / 流速 —— 写路线笔记字段 */
  function renderRouteStyles(el: HTMLElement, r: FangyuRoute) {
    const hdr = el.createSpan({ cls: "fy-sel-hdr" });
    const glyph = hdr.createSpan({ cls: "fy-style-line" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 8");
    svg.setAttribute("preserveAspectRatio", "none");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", host.routeColor(r));
    path.setAttribute("stroke-width", "2");
    svg.appendChild(path);
    glyph.appendChild(svg);
    hdr.createSpan({ text: `连线 · ${r.name}` });
    el.createSpan({ cls: "fy-style-sep" });

    const field = (keys: string[], value: string | null): void => void host.writeRouteField(r.path, keys, value);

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
    const cur = host.routeColor(r);
    for (const c of QUICK_COLORS) {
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
    more.onclick = () => host.revealTool("props");
  }


}
