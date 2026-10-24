#!/usr/bin/env node
/** 卡死现场探针（CDP）：连 Obsidian 调试端口，轮询 window.__fyDiag。
 *
 *  背景：地图页激活时点标签栏「+」新建 leaf → 整个 Obsidian 无响应。
 *  用法：
 *    node tools/freeze-probe.mjs              # 探针模式：每 150ms 读一次 __fyDiag 并打印
 *    node tools/freeze-probe.mjs --cpu        # 同时采样 Obsidian 主进程 CPU 占用
 *    node tools/freeze-probe.mjs --catch      # 探针连续超时 3 次 = 卡死，自动 Debugger.pause 抓栈
 *    node tools/freeze-probe.mjs --focus-map  # 先激活方舆地图 leaf 再开始探针
 *
 *  前置：Obsidian 以 --remote-debugging-port=9222 启动。
 */
import { execSync } from "node:child_process";

const httpJson = (url) =>
  new Promise((res, rej) => {
    fetch(url).then((r) => r.json()).then(res, rej);
  });

const ARGS = process.argv.slice(2);
const WITH_CPU = ARGS.includes("--cpu");
const CATCH = ARGS.includes("--catch");
const FOCUS_MAP = ARGS.includes("--focus-map");

async function pickPage() {
  const pages = await httpJson("http://127.0.0.1:9222/json");
  const page =
    pages.find((p) => p.type === "page" && p.title.includes("Obsidian")) ??
    pages.find((p) => p.type === "page");
  if (!page) throw new Error("没有 Obsidian page target（调试端口没开？）");
  return page;
}

/** 极简 CDP：WebSocket + id 路由，事件进 events 数组 */
class MiniCDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
    this.ws.addEventListener("close", () => {
      for (const { rej } of this.pending.values()) rej(new Error("ws closed"));
      this.pending.clear();
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  /** 带超时的 evaluate：卡死时主线程不响应，这个 promise 会 reject */
  eval(expr, timeoutMs = 2000) {
    return Promise.race([
      this.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: false }),
      new Promise((_, rej) => setTimeout(() => rej(new Error("eval timeout")), timeoutMs)),
    ]);
  }
}

const obsidianCpuSec = () => {
  // 进程累计 CPU 秒（所有 Obsidian.exe 之和），两次采样的差 = 区间 CPU 时间
  const out = execSync(
    `powershell -NoProfile -Command "(Get-Process Obsidian -ErrorAction SilentlyContinue | Measure-Object CPU -Sum).Sum"`,
    { encoding: "utf8" }
  );
  return Number(String(out).trim().replace(",", "")) || 0;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 输出双写：控制台 + 日志文件（后台跑时管道会丢输出，文件是唯一可靠记录）
const LOG_PATH = process.env.FREEZE_LOG || "D:/Obsidian/fangyu-dev/freeze-probe.log";
let logStream = null;
try {
  logStream = (await import("node:fs")).createWriteStream(LOG_PATH, { flags: "a" });
  logStream.write(`\n==== ${new Date().toISOString()} 探针启动 (pid ${process.pid}) ====\n`);
} catch {}
const out = (s) => {
  console.log(s);
  if (logStream) logStream.write(s + "\n");
};

(async () => {
  const page = await pickPage();
  out("target:", page.title, page.url.slice(0, 60));
  const cdp = new MiniCDP(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send("Runtime.enable");

  if (FOCUS_MAP) {
    const r = await cdp.eval(`(() => {
      const l = app.workspace.getLeavesOfType('fangyu-map')[0];
      if (!l) return 'no-map-leaf';
      app.workspace.setActiveLeaf(l, { focus: true });
      return 'map-active:' + !!document.querySelector('.fy-canvas');
    })()`);
    out("focus-map:", r.result?.value);
  }

  out("== 探针开始（150ms/次）。去 Obsidian 里点标签栏 + 号复现 ==");
  if (WITH_CPU) out("== CPU 采样开启 ==");

  let fails = 0;
  let lastCpu = WITH_CPU ? obsidianCpuSec() : 0;
  let lastCpuAt = Date.now();
  let round = 0;

  while (true) {
    round++;
    let line = `#${String(round).padStart(4)}`;
    if (WITH_CPU) {
      const cpu = obsidianCpuSec();
      const now = Date.now();
      const dt = (now - lastCpuAt) / 1000;
      const pct = dt > 0 ? ((cpu - lastCpu) / dt) * 100 : 0;
      lastCpu = cpu;
      lastCpuAt = now;
      line += ` cpu=${pct.toFixed(0).padStart(3)}%`;
    }
    try {
      const r = await cdp.eval(`JSON.stringify(window.__fyDiag)`, 1500);
      const d = JSON.parse(r.result.value);
      fails = 0;
      line +=
        ` inv=${d.invalidate} sync=${d.syncDraw} draw=${d.draw} dMax=${d.drawMsMax.toFixed(0)}ms` +
        ` rsz=${d.resize} rsz0=${d.resizeZero} onRsz=${d.onResize} ro=${d.ro} eSz=${d.ensureSize}` +
        ` sPrec=${d.syncPrec}/${d.syncPrecLoad} ref=${d.refresh} setW=${d.setWorld} fit=${d.fit} anim=${d.animate}` +
        ` lastDraw=${d.lastDrawAt ? ((performance.now() - d.lastDrawAt) / 1000).toFixed(1) + "s前" : "-"}`;
    } catch (e) {
      fails++;
      line += ` [探针失败 ${fails}/3: ${String(e.message || e).slice(0, 40)}]`;
      if (fails >= 3 && CATCH) {
        out(line);
        out("== 判定卡死，抓栈 ==");
        try {
          await cdp.send("Debugger.enable");
          const paused = new Promise((res) => {
            const h = (ev) => {
              const m = JSON.parse(ev.data);
              if (m.method === "Debugger.paused") res(m.params);
            };
            cdp.ws.addEventListener("message", h);
            setTimeout(() => res(null), 4000);
          });
          await cdp.send("Debugger.pause").catch((e2) => out("pause 失败:", e2.message));
          const p = await paused;
          if (p && p.callFrames) {
            for (const f of p.callFrames.slice(0, 25)) {
              out(
                `  ${f.functionName || "(anonymous)"}  ${f.url.replace(/^.*\//, "")}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1}`
              );
            }
            await cdp.send("Debugger.resume").catch(() => {});
          } else {
            out("  Debugger.pause 无响应——主线程同步死循环，抓不到栈");
          }
        } catch (e2) {
          out("  抓栈异常:", String(e2.message || e2).slice(0, 200));
        }
        break;
      }
    }
    out(line);
    await sleep(150);
  }
  cdp.ws.close();
})().catch((e) => {
  out("探针启动失败: " + e.message);
  process.exit(1);
});
