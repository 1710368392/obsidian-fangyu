# -*- coding: utf-8 -*-
# mapView 接入 TimeTracks：实例/开关/回写/同步
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 1) import
old = 'import { NewRouteModal, SketchStop, routeNoteYaml } from "../ui/newRouteModal";'
assert src.count(old) == 1
src = src.replace(old, '''import { NewRouteModal, SketchStop, routeNoteYaml } from "../ui/newRouteModal";
import { TimeTracks, TrackLayer, fmtInterval } from "../ui/timeTracks";''')

# 2) 字段 + 实例化（buildTimeBar 后建 tracks，默认隐藏）
old = '''    this.buildTimeBar();

    // 右侧工具坞：分隔条 + 可展开面板 + 图标仓库（悬浮工具条浮在画布上）'''
new = '''    this.buildTimeBar();
    this.buildTracks();

    // 右侧工具坞：分隔条 + 可展开面板 + 图标仓库（悬浮工具条浮在画布上）'''
assert src.count(old) == 1
src = src.replace(old, new)

# 3) 方法组（插在 buildTimeBar 定义前）
old = '''  private buildTimeBar() {'''
new = '''  /** 时间轴轨道面板（方案 C）：图层=轨道，区间条=笔记的存在区间，拖拽直改 */
  private tracks: TimeTracks | null = null;

  private buildTracks() {
    this.tracks = new TimeTracks(this.mapWrap, {
      setYear: (y) => this.setYear(y),
      getYear: () => this.year,
      getRange: () => ({ min: this.timeMin, max: this.timeMax }),
      focusPlace: (p) => {
        this.select(p);
        this.animateTo({ lng: p.gLng, lat: p.gLat }, Math.max(this.zoom, 8), 420);
      },
      toggleLayer: (id) => {
        const l = this.plugin.settings.layers.find((x) => x.id === id);
        if (!l) return;
        l.hidden = !l.hidden;
        void this.plugin.saveSettings();
        this.renderLayers();
        this.refreshTracks();
        this.invalidate();
      },
      writeInterval: (path, s, e) => this.writePlaceInterval(path, s, e),
      scheduleRebuild: () => {
        window.clearTimeout(this._trkRebuild);
        this._trkRebuild = window.setTimeout(() => {
          void this.plugin.rebuildIndex().then(() => {
            this.refreshTracks();
            this.invalidate();
          });
        }, 420);
      },
    });
    this.tracks.setVisible(!!this.plugin.settings.showTracks);
  }

  private _trkRebuild = 0;

  toggleTracks() {
    const on = !this.tracks?.visible;
    this.plugin.settings.showTracks = on;
    void this.plugin.saveSettings();
    this.tracks?.setVisible(on);
    if (on) this.refreshTracks();
  }

  /** 轨道数据：图层 → （层内点 + 挂靠路线）。收起全部年代头也是一层轨道。 */
  private refreshTracks() {
    if (!this.tracks?.visible) return;
    const s = this.plugin.settings;
    const layers: TrackLayer[] = [...s.layers]
      .sort((a, b) => b.order - a.order)
      .map((l) => {
        const places = this.plugin.index.places.filter((p) => this.placeLayer.get(p.id) === l.id);
        const routes = this.plugin.index.routes.filter((r) => r.layer === l.name || (!r.layer && false));
        return {
          id: l.id,
          name: l.name,
          color: l.style.color || this.colorOf(l.filter.type || l.name),
          hidden: l.hidden,
          places,
          routes,
        };
      });
    // 未挂靠的路线进「未收纳路线」虚拟轨道
    const loose = this.plugin.index.routes.filter((r) => !layers.some((l) => l.routes.includes(r)));
    if (loose.length) {
      layers.push({ id: "__loose", name: "路线（未挂靠）", color: "var(--text-muted)", hidden: false, places: [], routes: loose });
    }
    this.tracks.refresh(layers);
  }

  /** 区间条回写：行级替换「存在:」行（别名键也认），其余字节不动 */
  private async writePlaceInterval(path: string, s: number, e: number): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!file || !(file instanceof TFile)) return false;
    const before = await this.app.vault.read(file);
    const val = fmtInterval(s, e);
    // 别名键：存在/存续/existed/period/年代
    const re = /^(\\s*)(存在|存续|existed|period|年代)\\s*[:：]\\s*.*$/m;
    const after = re.test(before) ? before.replace(re, (_m, sp: string) => `${sp}存在: ${val}`) : null;
    if (!after || after === before) {
      new Notice("笔记里没找到「存在:」行，无法回写区间");
      return false;
    }
    await this.app.vault.modify(file as TFile, after);
    return true;
  }

  private buildTimeBar() {'''
assert src.count(old) == 1
src = src.replace(old, new)

# 4) setYear / onFrame 同步播放头
old = '''  private setYear('''
new = '''  private setYear('''
# 找 setYear 方法体第一行加同步——先看签名再插（保守：在 setYear 定义后调）
import re
m = re.search(r'(  setYear\([^)]*\)\s*\{)', src)
assert m, "setYear not found"
src = src.replace(m.group(1), m.group(1) + '''
    this.tracks?.syncPlayhead();''', 1)

# 5) 状态栏 kebab 菜单加开关
old = '''        .addItem((mi) =>
          mi.setTitle("向右分屏")'''
new = '''        .addItem((mi) =>
          mi.setTitle(this.tracks?.visible ? "隐藏时间轴轨道" : "显示时间轴轨道")
            .setIcon("gantt-chart")
            .onClick(() => this.toggleTracks())
        )
        .addItem((mi) =>
          mi.setTitle("向右分屏")'''
assert src.count(old) == 1
src = src.replace(old, new)

# 6) 索引/图层变化后刷新轨道：refreshToolBody 里挂
old = '''  /** 该工具的所有打开宿主（浮窗 / 展开面板）就地重渲染 */
  private refreshToolBody(id: string) {'''
new = '''  /** 该工具的所有打开宿主（浮窗 / 展开面板）就地重渲染 */
  private refreshToolBody(id: string) {
    if (id === "layers" || id === "routes") this.refreshTracks();'''
assert src.count(old) == 1
src = src.replace(old, new)

# 7) settings 加 showTracks
p2 = 'src/settings.ts'
s2 = io.open(p2, encoding='utf-8').read()
old2 = '''  /** 新建地点的默认图层 */
  defaultLayer: string;'''
assert s2.count(old2) == 1
s2 = s2.replace(old2, '''  /** 新建地点的默认图层 */
  defaultLayer: string;
  /** 时间轴轨道面板（方案 C）开关 */
  showTracks?: boolean;''')
io.open(p2, 'w', encoding='utf-8', newline='\n').write(s2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('tracks wired')
