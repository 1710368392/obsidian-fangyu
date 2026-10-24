# -*- coding: utf-8 -*-
# A 收尾：智能层徽标 + 层内容展开（标点/路线清单）
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 1) 智能层徽标：filter 有规则内容的层标 ⚡
old = '''      if (l.members?.length) {
        const mb = main.createSpan({ cls: "fy-layer-members", text: `纳${l.members.length}` });
        mb.title = `显式成员 ${l.members.length} 篇（右键可清空）`;
      }'''
new = '''      if (l.members?.length) {
        const mb = main.createSpan({ cls: "fy-layer-members", text: `纳${l.members.length}` });
        mb.title = `显式成员 ${l.members.length} 篇（右键可清空）`;
      }
      // 智能层：按规则（类型/标签/目录）动态匹配的层——旧自动层全属于这类
      if (l.filter.type || l.filter.tag || l.filter.dir) {
        const sm = main.createSpan({ cls: "fy-layer-smart", text: "⚡" });
        const parts = [
          l.filter.type ? `类型=${l.filter.type}` : "",
          l.filter.tag ? `标签=${l.filter.tag}` : "",
          l.filter.dir ? `目录=${l.filter.dir}` : "",
        ].filter(Boolean);
        sm.title = `智能层：按规则动态匹配（${parts.join("，")}）`;
      }'''
assert src.count(old) == 1
src = src.replace(old, new)

# 2) 层内容展开：行左侧 caret，展开显示层内点+挂靠路线
old = '''      // 选中（单击）＝ PS 的高亮层；双击空白＝展开样式/角色
      row.onclick = () => {
        this.selectedLayerId = l.id;
        this.renderLayers();
      };'''
new = '''      // 层内容开关（▸）：展开显示层内标点与挂靠路线（点击飞行选中）
      const hasContent = (counts.get(l.id) || 0) > 0 || l.members?.length || this.plugin.index.routes.some((r) => r.layer === l.name);
      if (hasContent) {
        const caret = main.createSpan({ cls: "fy-layer-caret", text: this.openLayerIds.has(l.id) ? "▾" : "▸" });
        caret.onclick = (ev) => {
          ev.stopPropagation();
          if (this.openLayerIds.has(l.id)) this.openLayerIds.delete(l.id);
          else this.openLayerIds.add(l.id);
          this.renderLayers();
        };
        caret.title = "展开层内容（标点 / 路线）";
      }

      // 选中（单击）＝ PS 的高亮层；双击空白＝展开样式/角色
      row.onclick = () => {
        this.selectedLayerId = l.id;
        this.renderLayers();
      };'''
assert src.count(old) == 1
src = src.replace(old, new)

# 3) 内容列表渲染（插在 extra 区之后 = 行循环末尾 slider.ondblclick 后）
old = '''      slider.title = "双击恢复 100%";
      slider.ondblclick = () => {
        slider.value = "100";
        if (slider.oninput) slider.oninput(new Event("input"));
      };
    }'''
new = '''      slider.title = "双击恢复 100%";
      slider.ondblclick = () => {
        slider.value = "100";
        if (slider.oninput) slider.oninput(new Event("input"));
      };

      // 层内容：标点清单（显式成员 + 规则命中，每层最多 40 条）+ 挂靠路线
      if (this.openLayerIds.has(l.id)) {
        const content = row.createDiv({ cls: "fy-layer-content" });
        const layerPlaces = this.plugin.index.places.filter((pp) => this.placeLayer.get(pp.id) === l.id);
        for (const pp of layerPlaces.slice(0, 40)) {
          const pr = content.createDiv({ cls: "fy-layer-item" });
          pr.createSpan({ cls: "fy-trk-ico", text: "📍" });
          pr.createSpan({ cls: "fy-layer-item-name", text: pp.label || pp.title });
          if (pp.start != null) pr.createSpan({ cls: "fy-n", text: fmtSpan(pp.start, pp.end) });
          pr.onclick = () => {
            this.select(pp);
            this.animateTo({ lng: pp.gLng, lat: pp.gLat }, Math.max(this.zoom, 8), 420);
          };
        }
        if (layerPlaces.length > 40) {
          content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: `… 还有 ${layerPlaces.length - 40} 个（搜索/过滤器待三期）` });
        }
        for (const rr of this.plugin.index.routes.filter((x) => x.layer === l.name)) {
          const pr = content.createDiv({ cls: "fy-layer-item" });
          pr.createSpan({ cls: "fy-trk-ico", text: "⤳" });
          pr.createSpan({ cls: "fy-layer-item-name", text: rr.name });
          pr.createSpan({ cls: "fy-n", text: `${rr.stops.length} 站${rr.missing ? ` · 缺${rr.missing}` : ""}` });
          pr.onclick = () => {
            if (rr.stops.length) this.fitToPlaces(rr.stops as any);
          };
        }
        if (!layerPlaces.length && !this.plugin.index.routes.some((x) => x.layer === l.name)) {
          content.createDiv({ cls: "fy-layer-item fy-layer-item-more", text: "空层——「引入」收标点，或地图 Alt 连线挂路线" });
        }
      }
    }'''
assert src.count(old) == 1
src = src.replace(old, new)

# 4) openLayerIds 状态字段
old = '''  /** 选中层（PS 式：底部工具条的动作作用于选中层） */
  private selectedLayerId: string | null = null;'''
new = '''  /** 选中层（PS 式：底部工具条的动作作用于选中层） */
  private selectedLayerId: string | null = null;
  /** 展开内容清单的层 */
  private openLayerIds = new Set<string>();'''
assert src.count(old) == 1
src = src.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('layer content ok')
