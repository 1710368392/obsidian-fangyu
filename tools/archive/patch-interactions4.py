# -*- coding: utf-8 -*-
# 交互补丁 part4：enterMapPick / openTinyPrompt / openNewRoute / 点选建线 / 路线面板入口
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

anchor = '''  /** PS 式新建（空）图层 */'''
assert src.count(anchor) == 1

block = '''  /** 通用小输入弹窗（新建/重命名图层、命名收编等） */
  private openTinyPrompt(title: string, label: string, initial: string, cb: (v: string) => void) {
    const m = new Modal(this.app);
    const el = m.contentEl;
    el.addClass("fy-tinyprompt");
    el.createEl("div", { cls: "fy-pick-title", text: title });
    const row = el.createDiv({ cls: "fy-optrow" });
    row.createSpan({ text: label });
    const input = row.createEl("input", { cls: "fy-pick-input" });
    input.value = initial;
    const btns = el.createDiv({ cls: "fy-pick-btns" });
    const cancel = btns.createEl("button", { cls: "fy-btn", text: "取消" });
    cancel.onclick = () => m.close();
    const ok = btns.createEl("button", { cls: "fy-btn is-primary", text: "确定" });
    const submit = () => {
      const v = input.value.trim();
      if (!v) return;
      m.close();
      cb(v);
    };
    ok.onclick = submit;
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") submit();
    });
    m.open();
    setTimeout(() => input.focus(), 50);
  }

  /** 进入地图点选模式：顶部提示条 + 十字光标，点一下回调经纬度（WGS-84） */
  private enterMapPick(hint: string, cb: (lng: number, lat: number) => void) {
    this.exitMapPick();
    this.mapPick = { hint, cb };
    const bar = this.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    bar.createSpan({ text: `${hint} · 点击地图 · Esc 取消` });
    const cancel = bar.createEl("button", { cls: "fy-btn fy-btn-mini", text: "取消" });
    cancel.onclick = () => this.exitMapPick();
    this.mapPickBarEl = bar;
    this.canvas.addClass("is-picking");
  }

  private exitMapPick() {
    this.mapPick = null;
    this.mapPickBarEl?.remove();
    this.mapPickBarEl = null;
    this.canvas.removeClass("is-picking");
  }

  /** 新建路线弹窗（Alt 连线 / 面板新建共用）。pickOnMap 模式下完成点选会带着站回来 */
  private openNewRoute(initialStops?: SketchStop[]) {
    this.sketchStops = initialStops ?? [];
    const layerNames = this.plugin.settings.layers.map((l) => l.name);
    const reopen = () => this.openNewRoute();
    new NewRouteModal(this.app, {
      initialStops: this.sketchStops,
      layerNames,
      onPickOnMap: () => {
        // 关弹窗 → 地图点选建线模式（点击标记=引用站，空白=坐标站）
        new Notice("依次点击各站：标记点 = 引用笔记，空白处 = 坐标站");
        this.enterStopsPick();
      },
      onSubmit: (d) => void this.createRouteNote(d),
    }).open();
  }

  /** 点选建线模式：独立于 enterMapPick（要区分标记/空白并支持多站） */
  private stopsPick = false;

  private enterStopsPick() {
    this.exitMapPick();
    this.stopsPick = true;
    this.sketchStops = this.sketchStops ?? [];
    const bar = this.dockOverlayEl.createDiv({ cls: "fy-pickbar" });
    const update = () => bar.querySelector(".fy-pickbar-n")?.setText(String(this.sketchStops?.length ?? 0));
    bar.createSpan({ text: "点选停靠站 · 已选 " });
    bar.createSpan({ cls: "fy-pickbar-n", text: "0" });
    bar.createSpan({ text: " 站 · Esc 结束" });
    const done = bar.createEl("button", { cls: "fy-btn fy-btn-mini is-primary", text: "完成" });
    done.onclick = () => {
      this.exitStopsPick();
      this.openNewRoute(this.sketchStops ?? []);
    };
    this.mapPickBarEl = bar;
    this.canvas.addClass("is-picking");
    update();
    void update;
  }

  private exitStopsPick() {
    this.stopsPick = false;
    this.mapPickBarEl?.remove();
    this.mapPickBarEl = null;
    this.canvas.removeClass("is-picking");
  }

  /** 生成路线笔记（停靠用 [[引用]] / 内联坐标），写盘后重建索引并打开它 */
  private async createRouteNote(d: { name: string; style: string; layer: string; span: string; stops: SketchStop[] }) {
    const folder = (this.plugin.settings.newNoteFolder || "地图场景").replace(/\\/$/, "");
    if (folder && !(await this.app.vault.adapter.exists(folder))) {
      await this.app.vault.adapter.mkdir(folder);
    }
    const safe = d.name.replace(/[\\\\/:*?"<>|]/g, "_").slice(0, 60) || "未命名路线";
    let path = folder ? `${folder}/${safe}.md` : `${safe}.md`;
    let i = 2;
    while (await this.app.vault.adapter.exists(path)) {
      path = folder ? `${folder}/${safe} ${i++}.md` : `${safe} ${i++}.md`;
    }
    await this.app.vault.create(path, routeNoteYaml(d));
    await new Promise((r) => window.setTimeout(r, 260));
    await this.plugin.rebuildIndex();
    this.refreshToolBody("routes");
    this.invalidate();
    new Notice(`已创建路线「${d.name}」（${d.stops.length} 站）`);
  }

  /** PS 式新建（空）图层 */'''

src = src.replace(anchor, block, 1)

# canvas click：点选建线模式（标记→引用站 / 空白→坐标站）——放 end 里 mapPick 旁不合适，
# 它需要区分 hit；放在 end 的 mapPick 分支前
old = '''      // 地图点选模式（选位置/选站）：单击（没拖动）才触发
      if (this.mapPick) {'''
new = '''      // 点选建线：标记 = 引用站，空白 = 坐标站
      if (this.stopsPick) {
        const rect = c.getBoundingClientRect();
        const hit = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
        if (hit) {
          this.sketchStops!.push({ ref: hit.title, label: hit.label || hit.title });
        } else {
          const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
          if (p) {
            let lng = p.lng;
            let lat = p.lat;
            if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
            this.sketchStops!.push({ ref: undefined, label: `站${this.sketchStops!.length + 1}`, coord: [lat, lng] });
          }
        }
        const n = this.mapPickBarEl?.querySelector(".fy-pickbar-n");
        if (n) n.setText(String(this.sketchStops!.length));
        return;
      }
      // 地图点选模式（选位置/选站）：单击（没拖动）才触发
      if (this.mapPick) {'''
assert src.count(old) == 1
src = src.replace(old, new)

# Esc：退出点选模式（找现有 Esc 处理）
io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('part4 ok')
