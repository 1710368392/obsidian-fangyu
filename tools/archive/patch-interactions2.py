# -*- coding: utf-8 -*-
# mapView 交互补丁 part2：move/up、橡皮筋绘制、点选条、openTinyPrompt、路线入口
import io

p = 'src/map/mapView.ts'
src = io.open(p, encoding='utf-8').read()

# 1) pointermove：更新草稿线鼠标位置
old = '''    c.addEventListener("pointermove", (ev: PointerEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;'''
new = '''    c.addEventListener("pointermove", (ev: PointerEvent) => {
      const rect = c.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      if (this.routeSketch) {
        this.routeSketch.mouse = { x: mx, y: my };
        this.invalidate();
        return;
      }'''
assert src.count(old) == 1
src = src.replace(old, new)

io.open(p, 'w', encoding='utf-8', newline='\n').write(src)

# 2) pointerup：草稿收线。先找 pointerup 监听的结构
import re
m = re.search(r'c\.addEventListener\("pointerup"', src)
print('pointerup at', m.start() if m else 'NOT FOUND')
