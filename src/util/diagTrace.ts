/** 卡死现场追踪：把关键路径写进 diag-trace.log。
 *
 *  为什么不用 console：主线程被卡死时 console 没开 DevTools 就看不到；
 *  只有同步写能留下「死亡前最后一条」。
 *
 *  **只走 Node fs（2026-10-30 改）**：原先的 `vault.adapter.append` 和
 *  `fs.appendFileSync` 双写同一个文件，Windows 上偶发一次 append 永久挂起，
 *  就把 Obsidian 整个文件操作队列堵死——演出台拖拽、笔记写回全排在它后面，
 *  表现为「拖完没反应，十秒后超时」。诊断是可选能力，绝不能拦住用户写盘：
 *  现在只用绝对路径 + fs 同步写，拿不到路径就静默不记。
 *
 *  **三档（2026-10-26）**：`off` 不写；`lean`（默认）只记生命周期事件；
 *  `full` 连 draw 级高频事件（invalidate/syncDraw/ro/相机推近）也记，且带调用栈。
 *  节流：每个 tag 150ms 最多一条。
 *
 *  **轮转**：每 500 次写查一次大小，超过 3MB 把旧档改名 `.1`（保留最近一次现场）
 *  再开新档。
 */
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
/** 每隔多少次写查一次大小（stat 是同步 IO，每条都查就是新增开销） */
const SIZE_CHECK_EVERY = 500;
const THROTTLE_MS = 150;

let app: App | null = null;
let baseDir = "";
/** 绝对路径；拿不到就只剩静默不记 */
let logAbs = "";
let level: DiagLevel = "lean";
const lastAt = new Map<string, number>();
let sinceSizeCheck = 0;

/** 插件 onload 时调一次：dir = <vault>/.obsidian/plugins/fangyu（库内相对路径） */
export function initDiagTrace(a: App, dir: string, lvl: DiagLevel = "lean") {
  app = a;
  baseDir = dir;
  level = lvl;
  if (level === "off") return;
  try {
    // getBasePath 只在桌面 FileSystemAdapter 上（DataAdapter 接口没声明）；
    // 末尾可能带分隔符，交给 path.join 归一
    const getBase = (a.vault.adapter as unknown as { getBasePath?: () => string }).getBasePath;
    logAbs = typeof getBase === "function" ? path.join(getBase.call(a.vault.adapter), `${dir}/diag-trace.log`) : "";
  } catch {
    logAbs = "";
  }
  checkSize(true);
}

/** 运行期改档位（设置项与命令都走这里），返回新档位 */
export function setDiagLevel(lvl: DiagLevel): DiagLevel {
  level = lvl;
  if (lvl !== "off") checkSize(true);
  return lvl;
}

export function getDiagLevel(): DiagLevel {
  return level;
}

/** 诊断类落盘文件的库内相对路径：<插件目录>/diag/<name>（目录懒建）。
 *  diag.json 不在这里——main.ts 的两个诊断命令一直写在插件目录根，路径保持不动。 */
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

/** atInit=true：加载时查一次，把历史遗留的超量日志当场轮转掉。
 *  同步执行：和 trace 同一线程，不存在「轮转中又写进旧档」的竞态。 */
function checkSize(atInit = false) {
  if (!logAbs) return;
  try {
    const st = fs.statSync(logAbs, { throwIfNoEntry: false });
    const size = st && st.isFile() ? st.size : 0;
    if (size > MAX_BYTES) {
      const bak = `${logAbs}.1`;
      try {
        fs.rmSync(bak, { force: true });
      } catch {
        /* 删不掉旧备份就继续，rename 会自己决定覆盖与否 */
      }
      try {
        fs.renameSync(logAbs, bak);
      } catch {
        /* rename 失败就继续往原文件写，别把诊断搞挂 */
      }
      const head = `==== ${new Date().toISOString()} trace rotated（旧档 ${Math.round(size / 1048576)}MB → diag-trace.log.1）====\n`;
      try {
        fs.writeFileSync(logAbs, head);
      } catch {
        /* 磁盘写失败不能拖死主线程 */
      }
    } else if (atInit) {
      trace("traceInit", `level=${level} size=${Math.round(size / 1024)}KB`);
    }
  } catch {
    /* 轮转失败不能拖死主线程 */
  }
}

/** tag = 事件名；extra = 补充信息；stackDepth = 取调用栈前几帧（定位谁在狂调） */
export function trace(tag: string, extra = "", stackDepth = 0) {
  if (level === "off" || !logAbs) return;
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
  try {
    fs.appendFileSync(logAbs, line);
  } catch {
    /* 磁盘写失败不能拖死主线程 */
  }
  if (++sinceSizeCheck >= SIZE_CHECK_EVERY) {
    sinceSizeCheck = 0;
    checkSize();
  }
}
