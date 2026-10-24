/** 卡死现场追踪：把关键路径同步追加进 diag-trace.log。
 *
 *  为什么不用 console / async 写盘：主线程被卡死时，console 没开 DevTools 就看不
 *  到，async adapter.append 的未决写入会随进程一起消失——只有 appendFileSync 能
 *  留下「死亡前最后一条」。杀进程后读文件尾部即可定位死在哪一步。
 *
 *  节流：每个 tag 150ms 最多一条（draw 级高频事件不记，只记事件源）。 */
import fs from "fs";
import path from "path";

let logPath = "";
const lastAt = new Map<string, number>();
const THROTTLE_MS = 150;
/** 日志上限：超过就截断重写（地图开着它会每 150ms 一条，不设限一周能涨到几十 MB） */
const MAX_BYTES = 3 * 1024 * 1024;
let sinceSizeCheck = 0;

/** 插件 onload 时调一次：dir = <vault>/.obsidian/plugins/fangyu */
export function initDiagTrace(dir: string) {
  try {
    logPath = path.join(dir, "diag-trace.log");
    fs.appendFileSync(logPath, `\n==== ${new Date().toISOString()} trace init ====\n`);
  } catch {
    logPath = "";
  }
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
  try {
    // 每 500 条量一次体积，超限就截断重写（保住现场的同时不无限涨）
    if (++sinceSizeCheck >= 500) {
      sinceSizeCheck = 0;
      if (fs.statSync(logPath).size > MAX_BYTES) {
        fs.writeFileSync(logPath, `==== ${new Date().toISOString()} trace truncated ====\n`);
      }
    }
    fs.appendFileSync(
      logPath,
      `${new Date().toISOString().slice(11, 23)} ${tag}${extra ? " " + extra : ""}${stack}${snap}\n`
    );
  } catch {
    /* 磁盘写失败不能拖死主线程 */
  }
}
