# -*- coding: utf-8 -*-
# 一次性补丁：renderLayers 重写为 PS 式（写在文件里执行，避免 heredoc 截断）
import io, sys

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

start = src.index('  private renderLayers() {')
end = src.index('  // ---------- 图层栈（方案 B）：迁移 / 归属解析 / 查询 ----------')

new_block = u'''  /** 选中层（PS 式：底部工具条的动作作用于选中层） */
  private selectedLayerId: string | null = null;

  private renderLayers() {
    if (!this.layersEl) return;
    this.layersEl.empty();
    this.refreshLayerIndex();
    const s = this.plugin.settings;
    const layers = [...s.layers].sort((a, b) => b.order - a.order);
    // 每层点数
    const counts = new Map<string, number>();
    for (const id of this.placeLayer.values()) counts.set(id, (counts.get(id) || 0) + 1);
    const unowned = this.plugin.index.places.filter((p) => !this.placeLayer.has(p.id)).length;

    if (layers.length === 0 && unowned === 0) {
      this.layersEl.createDiv({ cls: "fy-muted", text: "还没有图层——点下方「新建图层」开始（像 PS 一样自建，类型不再自动成层）" });
    }

    for (const l of layers) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row" });
      row.toggleClass("is-off", l.hidden);
      row.toggleClass("is-sel", this.selectedLayerId === l.id);
      const main = row.createDiv({ cls: "fy-layer-main" });

      const eye = main.createEl("button", { cls: "fy-eye fy-icon-btn" });
      setIcon(eye, l.hidden ? "eye-off" : "eye");
      eye.title = l.hidden ? "显示此图层" : "隐藏此图层";
      eye.onclick = (ev) => {
        ev.stopPropagation();
        this.soloLayer = null;
        l.hidden = !l.hidden;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
      };

      const dot = main.createDiv({ cls: "fy-dot" });
      dot.style.background = l.style.color || this.colorOf(l.filter.type || l.name);

      const name = main.createSpan({ cls: "fy-layer-name", text: l.name });
      name.title = "点击选中；双击名字展开样式；右键更多操作";
      const memberN = (l.members?.length ?? 0) + (counts.get(l.id) || 0);
      main.createSpan({ cls: "fy-layer-count", text: String(memberN) });
      // 演出角色徽标：有角色的层一眼可辨（盘/事/迹/注）
      if (l.role) {
        const badge = main.createSpan({ cls: "fy-layer-role", text: LAYER_ROLE_BADGE[l.role] });
        badge.title = `演出角色：${LAYER_ROLE_LABEL[l.role]}（${LAYER_ROLE_DESC[l.role]}）`;
      }
      if (l.members?.length) {
        const mb = main.createSpan({ cls: "fy-layer-members", text: `纳${l.members.length}` });
        mb.title = `显式成员 ${l.members.length} 篇（右键可清空）`;
      }
      if (l.locked) {
        const lock = main.createEl("span", { cls: "fy-layer-lock" });
        setIcon(lock, "lock");
        lock.title = "已锁定：不可选中、不可拖动";
      }

      const solo = main.createEl("button", { cls: "fy-solo fy-icon-btn" });
      setIcon(solo, "crosshair");
      solo.toggleClass("is-active", this.soloLayer === l.id);
      solo.title = this.soloLayer === l.id ? "退出只看此层" : "只看此层";
      solo.onclick = (ev) => {
        ev.stopPropagation();
        if (this.soloLayer === l.id) {
          this.soloLayer = null;
          for (const x of s.layers) x.hidden = false;
        } else {
          this.soloLayer = l.id;
          for (const x of s.layers) x.hidden = x.id !== l.id;
        }
        void this.plugin.saveSettings();
        this.renderLayers();
        this.invalidate();
      };

      // 选中（单击）＝ PS 的高亮层；双击空白＝展开样式/角色
      row.onclick = () => {
        this.selectedLayerId = l.id;
        this.renderLayers();
      };
      row.ondblclick = (ev) => {
        if ((ev.target as HTMLElement).closest("button, input, select")) return;
        this.selectedLayerId = l.id;
        this.renderLayers();
        const ex = this.layersEl?.querySelector(".fy-layer-row.is-sel .fy-layer-extra") as HTMLElement | null;
        if (ex) ex.removeClass("is-hidden");
      };
      row.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        this.selectedLayerId = l.id;
        this.renderLayers();
        new Menu()
          .addItem((mi) =>
            mi.setTitle("重命名图层").setIcon("pencil").onClick(() => this.renameLayerInline(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("引入标点…").setIcon("list-plus").onClick(() => this.importPlacesToLayer(l.id))
          )
          .addItem((mi) =>
            mi.setTitle("在此层创建标点").setIcon("map-pin").onClick(() => this.createPlaceInLayer(l.id))
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle(l.members?.length ? `清空成员表（${l.members.length} 篇）` : "清空成员表").setIcon("eraser").onClick(() => {
              l.members = [];
              void this.plugin.saveSettings();
              this.afterLayerMembershipChange();
            })
          )
          .addSeparator()
          .addItem((mi) =>
            mi.setTitle("删除图层").setIcon("trash-2").onClick(() => {
              const idx = s.layers.indexOf(l);
              if (idx >= 0) s.layers.splice(idx, 1);
              if (this.selectedLayerId === l.id) this.selectedLayerId = null;
              void this.plugin.saveSettings();
              this.afterLayerMembershipChange();
              new Notice(`已删除图层「${l.name}」（标点笔记不受影响）`);
            })
          )
          .showAtMouseEvent(ev);
      });

      // 不透明度 + 演出角色：双击名字展开
      const extra = row.createDiv({ cls: "fy-layer-extra is-hidden" });
      name.onclick = (ev) => {
        ev.stopPropagation();
        extra.toggleClass("is-hidden", !extra.hasClass("is-hidden"));
      };

      const roleRow = extra.createDiv({ cls: "fy-optrow" });
      roleRow.createSpan({ text: "演出角色" });
      const roleSel = roleRow.createEl("select", { cls: "fy-role-select" });
      for (const [val, label] of [["", "—"], ["stage", "盘面 · 常显背景"], ["event", "事件 · 到年爆闪"], ["trace", "轨迹 · 随线生长"], ["note", "注记 · 辅助信息"]] as const) {
        const opt = roleSel.createEl("option", { text: label });
        opt.value = val;
      }
      roleSel.value = l.role ?? "";
      roleSel.title =
        "event：没写「动效:」的点自动按 flash 爆闪出现；trace：挂靠本层的路线跟随播放头生长；盘面/注记暂为标记（三期演出编排用）";
      roleSel.onchange = () => {
        l.role = (roleSel.value || undefined) as DockLayer["role"];
        void this.plugin.saveSettings();
        // 角色影响动效轨道缓存（event 继承），清了重编
        this.trackCache.clear();
        this.emphasisCache.clear();
        this.invalidate();
      };
      const op = l.alpha;
      const slider = extra.createEl("input", { type: "range", cls: "fy-layer-slider" });
      slider.min = "0";
      slider.max = "100";
      slider.value = String(Math.round(op * 100));
      const val = extra.createSpan({ cls: "fy-layer-op", text: `${Math.round(op * 100)}%` });
      slider.oninput = () => {
        l.alpha = Number(slider.value) / 100;
        val.setText(`${slider.value}%`);
        void this.plugin.saveSettings();
        this.invalidate();
      };
      slider.title = "双击恢复 100%";
      slider.ondblclick = () => {
        slider.value = "100";
        if (slider.oninput) slider.oninput(new Event("input"));
      };
    }

    // 未收纳：不属于任何层的点（照常画在图上，颜色兜底）——PS 没有这个概念，
    // 地图上点不能消失，给一行虚拟入口 + 一键建层收编
    if (unowned > 0) {
      const row = this.layersEl.createDiv({ cls: "fy-layer-row is-unowned" });
      const main = row.createDiv({ cls: "fy-layer-main" });
      main.createSpan({ cls: "fy-layer-name", text: "未收纳" });
      main.createSpan({ cls: "fy-layer-count", text: String(unowned) });
      const btn = main.createEl("button", { cls: "fy-btn fy-btn-mini", text: "建层收编" });
      btn.title = "新建一个图层，把这批点全部收进去";
      btn.onclick = () => {
        const paths = [...new Set(this.plugin.index.places.filter((p) => !this.placeLayer.has(p.id)).map((p) => p.path))];
        this.addLayerWithMembers(paths);
      };
      row.title = "不属于任何图层的标点（新建/未匹配规则的笔记会落在这里）";
    }

    // 底部工具条（PS 式）：动作作用于选中层
    const bar = this.layersEl.createDiv({ cls: "fy-layer-bar" });
    const mk = (icon: string, label: string, title: string, fn: () => void, needSel = false) => {
      const b = bar.createEl("button", { cls: "fy-layer-bar-btn", title });
      setIcon(b, icon);
      b.createSpan({ text: label });
      const sel = this.selectedLayerId ? s.layers.find((x) => x.id === this.selectedLayerId) : null;
      if (needSel && !sel) {
        b.addClass("is-disabled");
        b.title = "先点击选中一个图层";
      } else {
        b.onclick = () => fn();
      }
      return b;
    };
    mk("plus", "新建", "新建空图层（可再引入标点或创建标点）", () => this.addLayer());
    mk("list-plus", "引入", "把已有标点笔记收进选中层", () => this.importPlacesToLayer(this.selectedLayerId!), true);
    mk("map-pin", "标点", "在选中层创建新标点（点地图选位置）", () => this.createPlaceInLayer(this.selectedLayerId!), true);
  }

  /** PS 式新建（空）图层 */
  private addLayer(cb?: (l: DockLayer) => void) {
    this.openTinyPrompt("新建图层", "图层名（如：人物 / 战役 / 建筑风貌）", "", (name) => {
      const s = this.plugin.settings;
      const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
      const l: DockLayer = {
        id: uid("L"),
        name,
        order: maxOrder + 1,
        filter: {},
        style: {},
        alpha: 1,
        hidden: false,
        locked: false,
      };
      s.layers.push(l);
      this.selectedLayerId = l.id;
      void this.plugin.saveSettings();
      this.renderLayers();
      this.invalidate();
      cb?.(l);
    });
  }

  /** 「建层收编」：新建层并直接装成员 */
  private addLayerWithMembers(paths: string[]) {
    this.openTinyPrompt("建层收编", `图层名（收 ${paths.length} 篇）`, "未命名", (name) => {
      const s = this.plugin.settings;
      const maxOrder = s.layers.reduce((m, l) => Math.max(m, l.order), 0);
      const l: DockLayer = {
        id: uid("L"),
        name,
        order: maxOrder + 1,
        filter: {},
        style: {},
        alpha: 1,
        hidden: false,
        locked: false,
        members: paths,
      };
      s.layers.push(l);
      this.selectedLayerId = l.id;
      void this.plugin.saveSettings();
      this.afterLayerMembershipChange();
    });
  }

  private renameLayerInline(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    this.openTinyPrompt("重命名图层", "新名字", l?.name ?? "", (name) => {
      if (!l) return;
      l.name = name;
      void this.plugin.saveSettings();
      this.renderLayers();
      this.invalidate();
    });
  }

  /** 引入已有标点：勾选列表 → members */
  private importPlacesToLayer(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new PickPlacesModal(this.app, {
      layerName: l.name,
      places: this.plugin.index.places,
      already: new Set(l.members ?? []),
      onConfirm: (paths) => {
        l.members = paths;
        void this.plugin.saveSettings();
        this.afterLayerMembershipChange();
        new Notice(`「${l.name}」已收纳 ${paths.length} 篇`);
      },
    }).open();
  }

  /** 在选中层创建标点：先点地图选位置（顶部提示条），再弹新建表单（预填层名），
   *  落盘后把笔记收进 members——新层无规则也立刻能看到这个点。 */
  private createPlaceInLayer(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    if (!l) return;
    new Notice("点地图选一个位置（Esc 取消）");
    this.enterMapPick("点选新标点位置", (lng, lat) => {
      const layers = [...new Set([l.name, ...this.plugin.index.stats.layers.map((x) => x.name)])];
      new NewPlaceModal(this.app, {
        lat,
        lng,
        layers,
        defaultLayer: l.name,
        onSubmit: (d) =>
          void this.createPlace(lat, lng, d).then(() => {
            const ll = this.plugin.settings.layers.find((x) => x.id === id);
            if (!ll) return;
            const found = this.plugin.index.places.find(
              (p) => p.layer === d.layer && p.title === d.name && !this.placeLayer.has(p.id)
            );
            if (found) {
              ll.members = [...new Set([...(ll.members ?? []), found.path])];
              void this.plugin.saveSettings();
              this.afterLayerMembershipChange();
            }
          }),
      }).open();
    });
  }

  /** 成员/层集合变化后的统一收尾 */
  private afterLayerMembershipChange() {
    this.refreshLayerIndex();
    this.resolveLayers();
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
  }

'''

src = src[:start] + new_block + src[end:]
old = 'import { NewPlaceData, NewPlaceModal } from "../ui/newPlaceModal";'
assert src.count(old) == 1
src = src.replace(old, 'import { NewPlaceData, NewPlaceModal } from "../ui/newPlaceModal";\nimport { PickPlacesModal } from "../ui/pickPlacesModal";')
io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('renderLayers rewritten')
