# -*- coding: utf-8 -*-
# mapView 交互基建补丁：TinyPrompt / 地图点选 / Alt 连线 / 新建路线入口
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 0) import NewRouteModal + Modal
old = 'import { ItemView, MarkdownRenderer, Menu, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";'
assert src.count(old) == 1
src = src.replace(old, 'import { ItemView, MarkdownRenderer, Menu, Modal, Notice, setIcon, TFile, WorkspaceLeaf } from "obsidian";')

old = 'import { PickPlacesModal } from "../ui/pickPlacesModal";'
assert src.count(old) == 1
src = src.replace(old, 'import { PickPlacesModal } from "../ui/pickPlacesModal";\nimport { NewRouteModal, SketchStop, routeNoteYaml } from "../ui/newRouteModal";')

# 1) 状态字段（放 newLayerIds 附近；顺带删掉 newLayerIds 的残留声明）
old = '''  private newLayerIds = new Set<string>();'''
assert src.count(old) == 1
src = src.replace(old, '''  /** 地图点选模式（点一个位置回调）：选位置（建标点）/ 选站（连线）共用 */
  private mapPick: { hint: string; cb: (lng: number, lat: number) => void } | null = null;
  private mapPickBarEl: HTMLElement | null = null;
  /** 连线草稿（Alt 从标记拖出）：从哪一点拖、当前鼠标位置 */
  private routeSketch: { from: Place; mouse: { x: number; y: number } | null } | null = null;
  /** 点选建线的草稿站（跨 modal 保存） */
  private sketchStops: SketchStop[] | null = null;''')

# 2) 残留 newLayerIds 引用清理（renderDock 里的旧角标逻辑若有）
src = src.replace('''        if (this.newLayerIds.has(l.id)) {
          const badge = main.createSpan({ cls: "fy-layer-new", text: "新" });
          badge.title = "新类型自动补的层（点本行任意处取消标记）";
        }
''', '')

# 3) canvas pointerdown：Alt+标记 = 连线草稿（拦截普通拖拽）
old = '''    c.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const rect = c.getBoundingClientRect();
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);

      // 点画布空白 = 完成一次交互：按设置让浮窗让位（Q2 拍板默认不关，设置里可开）
      if (!hit && this.plugin.settings.closeFlywinOnCanvasClick) this.closeAllFlywins();

      this.dragging = true;'''
new = '''    c.addEventListener("pointerdown", (ev: PointerEvent) => {
      if (ev.button !== 0) return;
      const rect = c.getBoundingClientRect();
      const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);

      // Alt + 标记 = 连线草稿（从此点拖出一条线到另一个标记，松开弹新建路线）
      if (hit && ev.altKey) {
        ev.preventDefault();
        ev.stopPropagation();
        this.routeSketch = { from: hit, mouse: null };
        this.invalidate();
        return;
      }

      // 点画布空白 = 完成一次交互：按设置让浮窗让位（Q2 拍板默认不关，设置里可开）
      if (!hit && this.plugin.settings.closeFlywinOnCanvasClick) this.closeAllFlywins();

      this.dragging = true;'''
assert src.count(old) == 1
src = src.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('part1 ok')
