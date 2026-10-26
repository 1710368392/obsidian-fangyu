/** 卡死现场追踪：把关键路径写进 diag-trace.log。
 *
 *  为什么不用 console / 纯 async 写盘：主线程被卡死时 console 没开 DevTools 就看不
 *  到，async 写的未决条目会随进程消失——只有同步写能留下「死亡前最后一条」。
 *
 *  **双写策略（2026-10-25 修正）**：
 *  ① `fs.appendFileSync`（同步）——Obsidian 渲染进程被 Electron sandbox 挡着 fs，
 *     真实库里静默失败；绝对路径由 `adapter.getBasePath()` 拼（相对路径会落到
 *     Electron 的 cwd，等于从来没写成过）；
 *  ② `vault.adapter.append`（异步）——Obsidian 原生通道，真实环境唯一可靠的，
 *     卡死时已入队的写最终会落盘（最后 1-2 条可能丢，可接受）。
 *
 *  **三档（2026-10-26）**：`off` 不写；`lean`（默认）只记生命周期事件；`full` 连
 *  draw 级高频事件（invalidate/syncDraw/ro/相机推近）也记，且带调用栈。
 *  节流：每个 tag 150ms 最多一条。
 *
 *  **轮转**：每 500 次写查一次大小，超过 3MB 把旧档改名 `.1`（保留最近一次现场）
 *  再开新档；加载时也查一次——曾经因为「上限判定写在 fs 分支里、真实环境只走
 *  adapter」涨到 90MB。 */
import fs from "fs";
import path from "path";
import type { App } from "obsidian";

export type DiagLevel = "off" | "lean" | "full";

/** 只有 full 档才记的高频 tag：lean 记它们等于自杀（invalidate 每次重绘一跳） */
const FULL_ONLY = new Set([
  "invalidate",
  "syncDraw",
  "ro",
  "animateTo",
  "fitToPlaces",
  "fitToFocus",
  "syncPrec",
]);

/** 日志上限：超了就轮转（旧档改名 .1，最多占两倍空间） */
const MAX_BYTES = 3 * 1024 * 1024;
/** 每隔多少次写查一次大小（stat 是异步 IO，每条都查就是新增开销） */
const SIZE_CHECK_EVERY = 500;
const THROTTLE_MS = 150;

let app: App | null = null;
let baseDir = "";
/** 库内相对路径（adapter 用） */
let logRel = "";
/** 绝对路径（fs 同步写用；拿不到就只剩 adapter 一条腿） */
let logAbs = "";
let level: DiagLevel = "lean";
const lastAt = new Map<string, number>();
let sinceSizeCheck = 0;
let rotating = false;
/** 轮转期间的写入先攒着，转完补上，避免落进已改名的旧档 */
const pending: string[] = [];

/** 插件 onload 时调一次：dir = <vault>/.obsidian/plugins/fangyu（库内相对路径） */
export function initDiagTrace(a: App, dir: string, lvl: DiagLevel = "lean") {
  app = a;
  baseDir = dir;
  logRel = `${dir}/diag-trace.log`;
  level = lvl;
  if (level === "off") return;
  try {
    // getBasePath 只在桌面 FileSystemAdapter 上（DataAdapter 接口没声明）；
    // 末尾可能带分隔符，交给 path.join 归一
    const getBase = (a.vault.adapter as unknown as { getBasePath?: () => string }).getBasePath;
    logAbs = typeof getBase === "function" ? path.join(getBase.call(a.vault.adapter), logRel) : "";
  } catch {
    logAbs = "";
  }
  void checkSize(true);
}

/** 运行期改档位（设置项与命令都走这里），返回新档位 */
export function setDiagLevel(lvl: DiagLevel): DiagLevel {
  level = lvl;
  if (lvl !== "off") void checkSize(true);
  return lvl;
}

export function getDiagLevel(): DiagLevel {
  return level;
}

/** 诊断类落盘文件的库内相对路径：<插件目录>/diag/<name>（目录懒建）。
 *  diag.json 不在这里——freeze-probe 探针按老路径读它，保持原位。 */
export async function diagFile(name: string): Promise<string> {
  if (!app || !baseDir) return `diag-${name}`;
  const dir = `${baseDir}/diag`;
  try {
    if (!(await app.vault.adapter.exists(dir))) await app.vault.adapter.mkdir(dir);
  } catch {
    /* 建目录失败就退回插件根目录，别把诊断本身搞挂 */
    return `${baseDir}/${name}`;
  }
  return `${dir}/${name}`;
}

/** atInit=true：加载时查一次，把历史遗留的超量日志当场轮转掉 */
async function checkSize(atInit = false) {
  if (!app || rotating) return;
  rotating = true;
  try {
    const st = await app.vault.adapter.stat(logRel);
    const size = st && st.type === "file" ? st.size : 0;
    if (size > MAX_BYTES) {
      const bak = `${logRel}.1`;
      try {
        const old = await app.vault.adapter.stat(bak);
        if (old) await app.vault.adapter.remove(bak);
      } catch {
        /* 删不掉旧备份就继续，rename 会自己决定覆盖与否 */
      }
      await app.vault.adapter.rename(logRel, bak);
      const head = `==== ${new Date().toISOString()} trace rotated（旧档 ${Math.round(size / 1048576)}MB → diag-trace.log.1）====\n`;
      await app.vault.adapter.write(logRel, head);
      if (logAbs) {
        try {
          fs.writeFileSync(logAbs, head);
        } catch {
          /* 沙箱环境走 adapter */
        }
      }
    } else if (atInit) {
      trace("traceInit", `level=${level} size=${Math.round(size / 1024)}KB`);
    }
  } catch {
    /* 轮转失败不能拖死主线程 */
  } finally {
    rotating = false;
    const flush = pending.splice(0, pending.length);
    if (app && logRel) {
      for (const line of flush) void app.vault.adapter.append(logRel, line).catch(() => {});
    }
  }
}

/** tag = 事件名；extra = 补充信息；stackDepth = 取调用栈前几帧（定位谁在狂调） */
export function trace(tag: string, extra = "", stackDepth = 0) {
  if (level === "off" || !logRel) return;
  if (level === "lean" && FULL_ONLY.has(tag)) return;
  const now = Date.now();
  const last = lastAt.get(tag) ?? 0;
  if (now - last < THROTTLE_MS) return;
  lastAt.set(tag, now);
  let stack = "";
  // lean 档不建 Error：取栈本身有可测成本，只有 full（排查狂调）才要
  if (level === "full" && stackDepth > 0) {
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
  // ① 同步写（桌面影子环境生效；真实 Obsidian 被 sandbox 挡，静默失败）
  if (logAbs) {
    try {
      fs.appendFileSync(logAbs, line);
    } catch {
      /* 走 adapter */
    }
  }
  // ② adapter 异步写（真实 Obsidian 的唯一可靠通道）
  try {
    if (rotating) {
      pending.push(line);
    } else {
      void app!.vault.adapter.append(logRel, line).catch(() => {});
    }
    if (++sinceSizeCheck >= SIZE_CHECK_EVERY) {
      sinceSizeCheck = 0;
      void checkSize();
    }
  } catch {
    /* 磁盘写失败不能拖死主线程 */
  }
}
