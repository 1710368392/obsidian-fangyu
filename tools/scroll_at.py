"""把窗口置前、鼠标移到指定坐标、滚若干格轮（谱面滚动这类验证用）。

用法：python tools/scroll_at.py X Y 格数 [up|down]
"""
import os, sys, ctypes, time

if os.name == "nt":
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from ctypes import wintypes

u32 = ctypes.windll.user32
MOUSEEVENTF_WHEEL = 0x0800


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
        return True  # 必须返回 True，否则 EnumWindows 会中断并刷一堆回调异常

    u32.EnumWindows(EnumWindowsProc(cb), 0)
    return out


needle = "Obsidian"
wins = [(h, t) for h, t in list_windows() if needle in t]
if not wins:
    print("没找到标题含 %r 的窗口" % needle)
    sys.exit(1)

h = wins[0][0]
print("命中窗口：", wins[0][1][:80])
# ALT trick：骗过 Windows 的前台锁定，否则 SetForegroundWindow 会被忽略
u32.keybd_event(0x12, 0, 0, 0)
u32.SetForegroundWindow(h)
u32.keybd_event(0x12, 0, 2, 0)
time.sleep(0.8)

x, y = int(sys.argv[1]), int(sys.argv[2])
times = int(sys.argv[3]) if len(sys.argv) > 3 else 10
up = len(sys.argv) > 4 and sys.argv[4] == "up"

u32.SetCursorPos(x, y)
time.sleep(0.2)
delta = 120 if up else -120
for _ in range(times):
    u32.mouse_event(MOUSEEVENTF_WHEEL, 0, 0, delta, 0)
    time.sleep(0.05)

print("滚了 %d 格（%s）@ (%d,%d)" % (times, "上" if up else "下", x, y))
