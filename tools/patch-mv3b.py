import io

p = 'src/map/mapView.ts'
s = io.open(p, encoding='utf-8').read()

anchor = """    // 底部图标条（PS 式）：动作作用于选中层
    this.renderLayersBar();
  }
"""
methods = """    // 底部图标条（PS 式）：动作作用于选中层
    this.renderLayersBar();
  }

  /** 某一层的栈条目（与 drawStack 同源：显式 stackOrder 优先，缺省 legacy 秩）。
   *  面板显示与拖拽落点计算共用同一份秩——「所见即所叠」的锚点。 */
  private stackItemsOf(layerName: string, layerPlaces: Place[], drawOrder: FangyuRoute[]) {
    const so = this.plugin.settings.stackOrder ?? {};
    const placeIdx = new Map(this.plugin.index.places.map((pp, i) => [pp.id, i]));
    return mergeStack(
      drawOrder,
      layerPlaces,
      (r, i) => so[r.path] ?? i,
      (pp, i) => so[pp.id] ?? MARKER_BASE + (placeIdx.get(pp.id) ?? i)
    );
  }

  /** 栈视图的一行（16 号）：行眼 + 白底缩略图 + 名 + 元信息 + 拖行改序/改归属。
   *  z 传条目自身的栈值（拖拽落点取邻行中点时要用）。 */
  private renderStackChild(container: HTMLElement, kind: 0 | 1, ref: FangyuRoute | Place, z: number, layerName: string) {
    const s = this.plugin.settings;
    const route = kind === 0 ? (ref as FangyuRoute) : null;
    const place = kind === 1 ? (ref as Place) : null;
    const id = route ? route.path : place!.id;
    const rowHidden = !!s.rowHidden?.[id];
    const pr = container.createDiv({ cls: "fy-layer-item" });
    pr.toggleClass("is-off", rowHidden);
    pr.draggable = true;
    const eye = pr.createEl("button", { cls: "fy-eye fy-icon-btn" });
    setIcon(eye, rowHidden ? "eye-off" : "eye");
    eye.title = rowHidden ? "显示此行" : "隐藏此行（只藏这一个，组显隐不受影响）";
    eye.onclick = (ev) => {
      ev.stopPropagation();
      const h = (s.rowHidden ??= {});
      if (h[id]) delete h[id];
      else h[id] = true;
      void this.plugin.saveSettings();
      this.renderLayers();
      this.invalidate();
    };
    if (route) {
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 16 8");
      svg.setAttribute("preserveAspectRatio", "none");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M1 6 C 6 1, 10 1, 15 4");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", this.routeColor(route));
      path.setAttribute("stroke-width", "1.6");
      svg.appendChild(path);
      glyph.appendChild(svg);
      pr.createSpan({ cls: "fy-layer-item-name", text: route.name });
      pr.createSpan({ cls: "fy-n", text: `${route.stops.length} 站${route.start != null ? ` · ${formatSpan(route.start, route.end)}` : ""}${route.missing ? ` · 缺${route.missing}` : ""}` });
      pr.onclick = () => {
        if (route.stops.length) this.fitToPlaces(route.stops as any);
      };
      pr.oncontextmenu = (ev) => {
        ev.preventDefault();
        new Menu()
          .addItem((mi) => mi.setTitle("挂靠到…").setIcon("corner-down-right").onClick(() => this.attachRouteMenu(route, ev)))
          .addItem((mi) => mi.setTitle(rowHidden ? "显示此线" : "隐藏此线").setIcon(rowHidden ? "eye" : "eye-off").onClick(() => eye.onclick!(ev)))
          .showAtMouseEvent(ev);
      };
    } else {
      const pp = place!;
      const glyph = pr.createSpan({ cls: "fy-thumb" });
      const dot = glyph.createSpan({ cls: "fy-row-pin" });
      dot.style.background = pp.style?.color ?? this.colorOfPlace(pp);
      pr.createSpan({ cls: "fy-layer-item-name", text: pp.label || pp.title });
      if (pp.start != null) pr.createSpan({ cls: "fy-n", text: formatSpan(pp.start, pp.end) });
      pr.onclick = () => {
        this.select(pp);
        this.animateTo({ lng: pp.gLng, lat: pp.gLat }, Math.max(this.zoom, 8), 420);
      };
    }
    // 拖行（批③b）：落下取邻行 z 中点写 stackOrder；跨组落点顺带改归属
    pr.ondragstart = (ev) => {
      this.dragRow = { kind, id, layerName, label: route ? route.name : place!.label || place!.title };
      ev.dataTransfer?.setData("text/plain", id);
      if (ev.dataTransfer) ev.dataTransfer.effectAllowed = "move";
      pr.addClass("is-dragging");
    };
    pr.ondragend = () => {
      pr.removeClass("is-dragging");
      this.dragRow = null;
      this.clearDropMarks();
    };
    pr.ondragover = (ev) => {
      if (!this.dragRow || this.dragRow.id === id) return;
      ev.preventDefault();
      const r = pr.getBoundingClientRect();
      const after = ev.clientY - r.top > r.height / 2;
      this.clearDropMarks();
      pr.addClass(after ? "is-drop-after" : "is-drop-before");
    };
    pr.ondrop = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const drag = this.dragRow;
      this.clearDropMarks();
      if (!drag || drag.id === id) return;
      const r = pr.getBoundingClientRect();
      this.dropRowOn(drag, z, layerName, ev.clientY - r.top > r.height / 2, id);
    };
  }

  /** 行落点：与目标行的显示邻域取 z 中点写 stackOrder；跨组顺带改归属。
   *  面板显示序 = z 降序，落下位置换算回画序的邻域再取中点。 */
  private dropRowOn(
    drag: { kind: 0 | 1; id: string; layerName: string },
    targetZ: number,
    targetLayerName: string,
    after: boolean,
    targetId: string
  ) {
    if (!targetLayerName && drag.kind === 1) return; // 未挂靠组只收路线
    const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === targetLayerName);
    const disp = this.stackItemsOf(targetLayerName, layerPlaces, this.routesForDraw(this.routesInGroup(targetLayerName))).slice().reverse();
    const ti = disp.findIndex((it) => (it.kind === 0 ? (it.ref as FangyuRoute).path : (it.ref as Place).id) === targetId);
    if (ti < 0) return;
    let z: number;
    if (!after) {
      const above = disp[ti - 1];
      z = above ? (above.z + disp[ti].z) / 2 : disp[0].z + 1;
    } else {
      const below = disp[ti + 1];
      z = below ? (disp[ti].z + below.z) / 2 : disp[disp.length - 1].z - 1;
    }
    this.moveRowToGroup(drag, targetLayerName);
    const so = (this.plugin.settings.stackOrder ??= {});
    so[drag.id] = z;
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
  }

  /** 行落进组头：进该组栈顶（z = 组内最高 + 1；空组 = 标点基线） */
  private dropRowIntoGroup(drag: { kind: 0 | 1; id: string; layerName: string }, layerName: string) {
    if (!layerName && drag.kind === 1) return;
    const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === layerName);
    const items = this.stackItemsOf(layerName, layerPlaces, this.routesForDraw(this.routesInGroup(layerName)));
    const top = items.length ? Math.max(...items.map((it) => it.z)) : MARKER_BASE - 1;
    this.moveRowToGroup(drag, layerName);
    const so = (this.plugin.settings.stackOrder ??= {});
    so[drag.id] = top + 1;
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
  }

  /** 跨组拖的归属半边：路线写笔记「挂靠」，标点走成员表手术 */
  private moveRowToGroup(drag: { kind: 0 | 1; id: string; layerName: string }, layerName: string) {
    if (drag.layerName === layerName) return;
    if (drag.kind === 0) {
      void this.writeRouteField(drag.id, ["挂靠", "layer"], layerName || null);
    } else {
      const p = this.plugin.index.places.find((pp) => pp.id === drag.id);
      if (p) this.movePlaceToLayer(p, layerName);
    }
  }

  /** 标点跨层拖动：目标层 members 收进、源层 members 移除（PS 式收纳）。
   *  若源层靠筛选规则命中该点，规则会继续把它算回去——如实提示。 */
  private movePlaceToLayer(p: Place, targetLayerName: string) {
    const s = this.plugin.settings;
    const dst = s.layers.find((l) => l.name === targetLayerName);
    if (!dst) return;
    const src = this.layerOf(p);
    if (src?.id === dst.id) return;
    let filterBound = false;
    if (src) {
      if (src.members?.length) src.members = src.members.filter((x) => x !== p.path);
      if (layerMatches(src.filter, p, src.members)) filterBound = true;
    }
    dst.members = [...new Set([...(dst.members ?? []), p.path])];
    this.afterLayerMembershipChange();
    if (filterBound) new Notice(`「${p.label || p.title}」仍被「${src!.name}」的筛选规则命中——彻底移出请调整该层规则`);
    else new Notice(`「${p.label || p.title}」已移入「${dst.name}」`);
  }
"""
assert s.count(anchor) == 1, 'anchor not found'
s = s.replace(anchor, methods)

io.open(p, 'w', encoding='utf-8', newline='').write(s)
print('methods inserted')
