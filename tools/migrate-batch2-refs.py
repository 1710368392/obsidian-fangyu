"""16 号计划批 2：删掉 4 处「刷新预览面板」的调用。

预览面板已下架。这 4 处**后面都紧跟 props 刷新**（属性页才是真正要跟着更新的那个，
笔记正文现在就在它里面），所以删掉即可，不必改指向——改指向反而会重复刷一次。

每处都带 assert，条数对不上就当场炸。
"""
import io, os, sys, ctypes

if os.name == "nt":
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
done = 0


def load(p):
    with io.open(p, "rb") as f:
        raw = f.read().decode("utf-8")
    return raw, "\r\n" in raw[:500]


def save(p, s, crlf):
    # 换行按文件原样保留：仓库里 LF / CRLF 混着，统一化会污染 diff
    if crlf:
        s = s.replace("\n", "\r\n")
    with io.open(p, "wb") as f:
        f.write(s.encode("utf-8"))


def drop(s, old, n):
    c = s.count(old)
    assert c == n, "条数对不上：%r 期望 %d 处，实际 %d 处" % (old[:60], n, c)
    return s.replace(old, "")


# ------ interaction.ts：选中标点 / 选中分组 / 选中路线 三处 ------
p = os.path.join(ROOT, "src", "map", "interaction.ts")
raw, crlf = load(p)
s = raw.replace("\r\n", "\n")
s = drop(s, '    // 预览浮窗/面板若开着，就地刷新内容\n    this.host.dock.refreshToolBody("preview");\n', 1)
s = drop(s, '      this.host.dock.refreshToolBody("preview");\n', 2)
save(p, s, crlf)
done += 3

# ------ layerPanel.ts：面板里点条目选中 ------
p = os.path.join(ROOT, "src", "ui", "layerPanel.ts")
raw, crlf = load(p)
s = raw.replace("\r\n", "\n")
s = drop(s, '    this.host.dock!.refreshToolBody("preview");\n', 1)
save(p, s, crlf)
done += 1

print("删掉 %d 处 preview 刷新（属性页的刷新本来就在，不受影响）" % done)
