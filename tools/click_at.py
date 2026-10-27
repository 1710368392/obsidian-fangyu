"""在指定屏幕坐标点一下，等窗口响应后截屏（方舆 UI 验证用）。

用法：python tools/click_at.py <x> <y> <输出png> [等待毫秒]
点之前先把 Obsidian 置前（ALT trick），否则点击落在别的窗口上。
"""
import os, sys, ctypes

if os.name == "nt":
    ctypes.windll.kernel32.SetConsoleOutputCP(65001)
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from ctypes import wintypes
from PIL import ImageGrab

u32 = ctypes.windll.user32

EnumWindowsProc = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
wins = []


def cb(h, l):
    if u32.IsWindowVisible(h):
        n = u32.GetWindowTextLengthW(h)
        if n:
            b = ctypes.create_unicode_buffer(n + 1)
            u32.GetWindowTextW(h, b, n + 1)
            if "Obsidian" in b.value:
                wins.append(h)
    return True


u32.EnumWindows(EnumWindowsProc(cb), 0)
if wins:
    u32.keybd_event(0x12, 0, 0, 0)
    u32.SetForegroundWindow(wins[0])
    u32.keybd_event(0x12, 0, 2, 0)
    ctypes.windll.kernel32.Sleep(500)

x, y = int(sys.argv[1]), int(sys.argv[2])
out = sys.argv[3]
wait = int(sys.argv[4]) if len(sys.argv) > 4 else 1200

u32.SetCursorPos(x, y)
u32.mouse_event(2, 0, 0, 0, 0)  # LEFTDOWN
u32.mouse_event(4, 0, 0, 0, 0)  # LEFTUP
ctypes.windll.kernel32.Sleep(wait)

img = ImageGrab.grab(all_screens=False)
img.save(out)
print("clicked (%d,%d) → %s  %s" % (x, y, out, img.size))
