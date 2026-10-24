/** 卡死现场追踪：把关键路径写进 diag-trace.log。
 *
 *  为什么不用 console / 纯 async 写盘：主线程被卡死时 console 没开 DevTools 就看不
 *  到，async 写的未决条目会随进程消失——只有同步写能留下「死亡前最后一条」。
 *
 *  **双写策略（2026-10-25 修正）**：
 *  ① `fs.appendFileSync`（同步）——但 Obsidian 渲染进程被 Electron sandbox 挡着 fs，
 *     真实库里这条会静默失败（只在开发/影子环境可用）；
 *  ② `vault.adapter.append`（异步）——Obsidian 原生通道，真实环境唯一可靠的，
 *     卡死时已入队的写最终会落盘（最后 1-2 条可能丢，可接受）。
 *  节流：每个 tag 150ms 最多一条（draw 级高频事件不记，只记事件源）。 */
import fs from "fs";
import path from "path";
import type { App } from "obsidian";

let logPath = "";
let logApp: App | null = null;
const lastAt = new Map<string, number>();
const THROTTLE_MS = 150;
/** 日志上限：超过就截断重写（地图开着它会每 150ms 一条，不设限一周能涨到几十 MB） */
const MAX_BYTES = 3 * 1024 * 1024;
let sinceSizeCheck = 0;

/** 插件 onload 时调一次：dir = <vault>/.obsidian/plugins/fangyu */
export function initDiagTrace(app: App, dir: string) {
  logApp = app;
  try {
    logPath = path.join(dir, "diag-trace.log");
    fs.appendFileSync(logPath, `\n==== ${new Date().toISOString()} trace init ====\n`);
  } catch {
    // 渲染进程 fs 被沙箱（Obsidian 真实环境）：logPath 照记，trace 走 adapter.append
  }
  // adapter 兜底确认通道可用（真实环境只有这条）
  void app.vault.adapter.append(logPath, `==== ${new Date().toISOString()} trace init (adapter) ====\n`);
}

/** tag = 事件名；extra = 补充信息；stackDepth = 取调用栈前几帧（定位谁在狂调） */
export function trace(tag: string, extra = "", stackDepth = 0) {
  if (!logPath) return;
  const now = Date.now();
  const last = lastAt.get(tag) ?? 0;
  if (now - last < THROTTLE_MS) return;
  lastAt.set(tag, now);
  let stack = "";
  if (stackDepth > 0) {
    const e = new Error();
    stack =
      " | " +
      (e.stack || "")
        .split("\n")
        .slice(2, 2 + stackDepth)
        .map((l) => l.trim().replace(/^at\s+/, "").replace(/\s*\(.*\)$/, ""))
        .join(" < ");
  }
  const d = (globalThis as typeof globalThis & { __fyDiag?: Record<string, number> }).__fyDiag;
  const snap = d
    ? ` || inv=${d.invalidate} sync=${d.syncDraw} draw=${d.draw} dMax=${d.drawMsMax.toFixed(0)} rsz=${d.resize}/0:${d.resizeZero} onRsz=${d.onResize} ro=${d.ro} sPrec=${d.syncPrec}/${d.syncPrecLoad} fit=${d.fit} ref=${d.refresh} setW=${d.setWorld}`
    : "";
  const line = `${new Date().toISOString().slice(11, 23)} ${tag}${extra ? " " + extra : ""}${stack}${snap}\n`;
  // ① 同步写（影子/开发环境生效；真实 Obsidian 被 sandbox 挡，静默失败）
  try {
    if (++sinceSizeCheck >= 500) {
      sinceSizeCheck = 0;
      if (fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_BYTES) {
        fs.writeFileSync(logPath, `==== ${new Date().toISOString()} trace truncated ====\n`);
      }
    }
    fs.appendFileSync(logPath, line);
  } catch {
    /* 走 adapter */
  }
  // ② adapter 异步写（真实 Obsidian 的唯一可靠通道）
  try {
    if (logApp) void logApp.vault.adapter.append(logPath, line);
  } catch {
    /* 磁盘写失败不能拖死主线程 */
  }
}
