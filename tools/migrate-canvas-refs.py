"""16 号计划批 1：图面入口合并后，把散在 mapView 里的旧工具 id 刷新调用统一改成 canvas。

每处替换都带 assert，条数对不上就当场炸，不静默失败。
（旧版 5 个入口各自刷新自己的面板 → 现在共用一个 canvas 面板）
"""
import io, os, sys

if os.name == "nt":
    import ctypes
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TARGET = os.path.join(ROOT, "src", "map", "mapView.ts")

PAIRS = [
    # 面板刷新：旧 id → canvas
    ('this.dock!.refreshToolBody("focus")', 'this.dock!.refreshToolBody("canvas")', 3),
    ('this.dock!.refreshToolBody("levels")', 'this.dock!.refreshToolBody("canvas")', 1),
    ('this.dock!.refreshToolBody("basemap")', 'this.dock!.refreshToolBody("canvas")', 1),
    ('this.dock!.refreshToolBody("labels")', 'this.dock!.refreshToolBody("canvas")', 1),
    ('this.dock!.refreshToolBody("grid")', 'this.dock!.refreshToolBody("canvas")', 1),
    # 四个 sync 函数的注释：它们现在刷的都是图面面板
    ('/** 详细度面板开着就重渲染（亮灭由面板自身状态表达） */',
     '/** 图面面板开着就重渲染（16 号批 1：详细度并进图面；亮灭由面板自身状态表达） */', 1),
    ('/** 底图面板开着就重渲染（简图/在线分段按钮状态） */',
     '/** 图面面板开着就重渲染（简图/在线分段按钮状态） */', 1),
    ('/** 省名面板开着就重渲染 */', '/** 图面面板开着就重渲染 */', 1),
    ('/** 经纬网面板开着就重渲染 */', '/** 图面面板开着就重渲染 */', 1),
    ('/** 聚焦第一级变化后：就地重渲染聚焦面板（面板构建器自己拉最新数据） */',
     '/** 聚焦第一级变化后：就地重渲染图面面板（面板构建器自己拉最新数据） */', 1),
    ('/** 聚焦第二级变化后：就地重渲染聚焦面板 */',
     '/** 聚焦第二级变化后：就地重渲染图面面板 */', 1),
]

with io.open(TARGET, encoding="utf-8", newline="") as f:
    s = f.read()

for old, new, n in PAIRS:
    c = s.count(old)
    assert c == n, "条数对不上：%r 期望 %d 处，实际 %d 处" % (old, n, c)
    s = s.replace(old, new)

# 换行一律保持 LF（git 提示过：工作副本是 LF，提交时才转 CRLF）
with io.open(TARGET, "w", encoding="utf-8", newline="") as f:
    f.write(s)

print("mapView.ts：%d 处替换完成" % len(PAIRS))
