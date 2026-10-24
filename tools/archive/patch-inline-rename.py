# -*- coding: utf-8 -*-
# 新建图层/重命名 → PS 式行内编辑（不弹窗）
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 1) 状态字段：正在编辑名字的层
old = '''  /** 展开内容清单的层 */
  private openLayerIds = new Set<string>();'''
new = '''  /** 展开内容清单的层 */
  private openLayerIds = new Set<string>();
  /** 正在行内改名的层（renderLayers 渲染成 input，全选待输入——PS 式） */
  private editingLayerId: string | null = null;'''
assert src.count(old) == 1
src = src.replace(old, new)

# 2) 行内编辑渲染：name span 处替换
old = '''      const name = main.createSpan({ cls: "fy-layer-name", text: l.name });
      name.title = "点击选中；双击名字展开样式；右键更多操作";'''
new = '''      // 行内改名（PS 式）：新建即编辑、右键重命名、F2——input 全选，Enter/点外部提交
      if (this.editingLayerId === l.id) {
        const input = main.createEl("input", { cls: "fy-layer-name-input", attr: { type: "text" } });
        input.value = l.name;
        const commit = (restore: boolean) => {
          if (!restore) {
            const nv = input.value.trim();
            if (nv && nv !== l.name) {
              // 重名追加序号，避免两层同名把路线挂靠搞混
              const names = new Set(this.plugin.settings.layers.filter((x) => x.id !== l.id).map((x) => x.name));
              l.name = names.has(nv) ? `${nv} 2` : nv;
            }
          }
          this.editingLayerId = null;
          void this.plugin.saveSettings();
          this.renderLayers();
          this.invalidate();
        };
        input.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        input.addEventListener("click", (ev) => ev.stopPropagation());
        input.addEventListener("keydown", (ev) => {
          ev.stopPropagation();
          if (ev.key === "Enter") commit(false);
          else if (ev.key === "Escape") commit(true);
        });
        input.addEventListener("blur", () => {
          if (this.editingLayerId === l.id) commit(false);
        });
        setTimeout(() => {
          input.focus();
          input.select();
        }, 0);
      }
      const name = main.createSpan({ cls: "fy-layer-name", text: l.name });
      name.title = "点击选中；双击名字展开样式；右键更多操作";
      // 双击名字 = 直接进入改名（不必去右键）
      name.ondblclick = (ev) => {
        ev.stopPropagation();
        this.editingLayerId = l.id;
        this.renderLayers();
      };'''
assert src.count(old) == 1
src = src.replace(old, new)

# 3) addLayer：内联创建（默认名 唯一化），不再弹窗
old = '''  /** PS 式新建（空）图层 */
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
  }'''
new = '''  /** PS 式新建（空）图层：直接建出来，名字行内全选待改（默认「新建图层 N」） */
  private addLayer(cb?: (l: DockLayer) => void) {
    const s = this.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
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
    this.editingLayerId = l.id;
    void this.plugin.saveSettings();
    this.renderLayers();
    this.invalidate();
    cb?.(l);
  }'''
assert src.count(old) == 1
src = src.replace(old, new)

# 4) 建层收编：同内联（默认名收编层）
old = '''  /** 「建层收编」：新建层并直接装成员 */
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
  }'''
new = '''  /** 「建层收编」：新建层并直接装成员（名字同样行内可改） */
  private addLayerWithMembers(paths: string[]) {
    const s = this.plugin.settings;
    const names = new Set(s.layers.map((x) => x.name));
    let n = 1;
    let name = "新建图层";
    while (names.has(name)) name = `新建图层 ${++n}`;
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
    this.editingLayerId = l.id;
    void this.plugin.saveSettings();
    this.afterLayerMembershipChange();
  }'''
assert src.count(old) == 1
src = src.replace(old, new)

# 5) 右键重命名 → 同一机制
old = '''  private renameLayerInline(id: string) {
    const l = this.plugin.settings.layers.find((x) => x.id === id);
    this.openTinyPrompt("重命名图层", "新名字", l?.name ?? "", (name) => {
      if (!l) return;
      l.name = name;
      void this.plugin.saveSettings();
      this.renderLayers();
      this.invalidate();
    });
  }'''
new = '''  private renameLayerInline(id: string) {
    this.editingLayerId = id;
    this.renderLayers();
  }'''
assert src.count(old) == 1
src = src.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('inline rename ok')
