# -*- coding: utf-8 -*-
# 交互补丁 part3：pointerup 收线 + 绘制 + 点选模式 + openTinyPrompt + 路线入口
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 1) end 前处理草稿收线
old = '''    const end = (ev: PointerEvent) => {
      if (!this.dragging) return;
      this.dragging = false;'''
new = '''    const end = (ev: PointerEvent) => {
      // 连线草稿收线：松手在另一个标记上 → 新建路线（两站已引用填好）
      if (this.routeSketch) {
        const rect = c.getBoundingClientRect();
        const to = this.hitTest(ev.clientX - rect.left, ev.clientY - rect.top);
        const from = this.routeSketch.from;
        this.routeSketch = null;
        this.invalidate();
        if (to && to.id !== from.id) {
          this.openNewRoute([
            { ref: from.title, label: from.label || from.title },
            { ref: to.title, label: to.label || to.title },
          ]);
        }
        return;
      }
      // 地图点选模式（选位置/选站）：单击（没拖动）才触发
      if (this.mapPick) {
        const rect = c.getBoundingClientRect();
        const p = this.unproject(ev.clientX - rect.left, ev.clientY - rect.top);
        if (p && !this.moved) {
          const cb = this.mapPick.cb;
          let lng = p.lng;
          let lat = p.lat;
          if (!this.currentWorld) [lng, lat] = gcj02ToWgs84(p.lng, p.lat);
          this.exitMapPick();
          cb(lng, lat);
        }
        return;
      }
      if (!this.dragging) return;
      this.dragging = false;'''
assert src.count(old) == 1
src = src.replace(old, new)

# 2) 橡皮筋绘制：drawHud 里画（drawCore 末尾两条路径都调用 drawHud）
old = '''  private drawHud(ctx: CanvasRenderingContext2D) {'''
new = '''  /** 连线草稿的橡皮筋：从起点到当前鼠标的虚线 + 端点高亮 */
  private drawRouteSketch(ctx: CanvasRenderingContext2D) {
    if (!this.routeSketch) return;
    const a = this.project(this.routeSketch.from);
    const m = this.routeSketch.mouse ?? a;
    ctx.save();
    ctx.strokeStyle = "rgba(59,130,246,0.9)";
    ctx.lineWidth = 2 * this.unit;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(59,130,246,0.9)";
    ctx.beginPath();
    ctx.arc(a.x, a.y, 4.5 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m.x, m.y, 3 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawHud(ctx: CanvasRenderingContext2D) {'''
assert src.count(old) == 1
src = src.replace(old, new)

# drawHud 开头加调用
old = '''  private drawHud(ctx: CanvasRenderingContext2D) {
    this.drawRouteSketch(ctx);'''
if src.count(old) == 0:
    old2 = new[len('''  /** 连线草稿的橡皮筋：从起点到当前鼠标的虚线 + 端点高亮 */
  private drawRouteSketch(ctx: CanvasRenderingContext2D) {
    if (!this.routeSketch) return;
    const a = this.project(this.routeSketch.from);
    const m = this.routeSketch.mouse ?? a;
    ctx.save();
    ctx.strokeStyle = "rgba(59,130,246,0.9)";
    ctx.lineWidth = 2 * this.unit;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(m.x, m.y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(59,130,246,0.9)";
    ctx.beginPath();
    ctx.arc(a.x, a.y, 4.5 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(m.x, m.y, 3 * this.unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  '''):]
    src = src.replace(old2, old2.replace('  private drawHud(ctx: CanvasRenderingContext2D) {', '  private drawHud(ctx: CanvasRenderingContext2D) {\n    this.drawRouteSketch(ctx);', 1), 1)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)
print('part3 ok')
