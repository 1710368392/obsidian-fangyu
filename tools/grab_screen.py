"""把标题含指定关键字的窗口置前并截屏（方舆 UI 验证用）。

用法：python tools/grab_screen.py [标题关键字] [输出路径]
抓到的图再用 tools/crop_png.py 按 1:1 裁局部——读图工具会缩图，直接看全屏会误判。
"""
import os, sys, ctypes

if os.name == "nt":
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from ctypes import wintypes
from PIL import ImageGrab

u32 = ctypes.windll.user32


def list_windows():
    EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    out = []

    def cb(h, l):
        if u32.IsWindowVisible(h):
            n = u32.GetWindowTextLengthW(h)
            if n:
                b = ctypes.create_unicode_buffer(n + 1)
                u32.GetWindowTextW(h, b, n + 1)
                out.append((h, b.value))
        return True

    u32.EnumWindows(EnumWindowsProc(cb), 0)
    return out


needle = sys.argv[1] if len(sys.argv) > 1 else "Obsidian"
wins = [(h, t) for h, t in list_windows() if needle in t]
if not wins:
    print("没找到标题含 %r 的窗口。当前可见窗口：" % needle)
    for _h, t in list_windows():
        print("  ", t[:90])
    sys.exit(1)

h = wins[0][0]
print("命中窗口：", wins[0][1][:90])
# ALT trick：模拟按键骗过 Windows 的前台锁定，否则 SetForegroundWindow 会被直接忽略
u32.keybd_event(0x12, 0, 0, 0)
u32.SetForegroundWindow(h)
u32.keybd_event(0x12, 0, 2, 0)
ctypes.windll.kernel32.Sleep(800)  # 等窗口重绘完
img = ImageGrab.grab(all_screens=False)
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join("verify", "grab.png")
os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
img.save(out)
print("已保存：%s  %s" % (out, img.size))
