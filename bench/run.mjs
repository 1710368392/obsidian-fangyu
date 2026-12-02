#!/usr/bin/env node
/** 一万标点性能基准：生成合成库 → 冷启动 → 在渲染进程里量 6 项 → 落 JSON。
 *
 *  只读约束：合成库在库外临时目录（默认 %TEMP%\fy-bench-lib），从不读写主库 `one`
 *  的笔记；唯一的外部接触是创建/删除这个临时库窗口，以及最后从 obsidian.json 摘掉它。
 *
 *  用法：
 *    node bench/run.mjs --scales 1000 --runs 3 --routes 50 --out D:/ObsidianWork/docs-archive/backup-2026-11-05-light/bench-raw.json
 *    node bench/run.mjs --scales 5000,10000,20000
 *
 *  每个 scale × run 都重新生成笔记内容并整窗 reload（冷启动），然后注入 bench/probe.js。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WS from "ws";
import { generateVault } from "./gen-vault.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(__dirname);
const PORT = Number(process.env.FY_BENCH_PORT || 9222);
const DIR = process.env.FY_BENCH_LIB || path.join(os.tmpdir(), "fy-bench-lib");
const FILTER = "fy-bench-lib";
const PROBE = readFileSync(path.join(__dirname, "probe.js"), "utf8");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function args() {
  const a = process.argv.slice(2);
  const get = (k, d) => {
    const i = a.indexOf(`--${k}`);
    return i >= 0 ? a[i + 1] : d;
  };
  return {
    scales: String(get("scales", "1000,5000,10000,20000"))
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((x) => x > 0),
    runs: Number(get("runs", 3)),
    routes: Number(get("routes", 50)),
    out: get("out", path.join(REPO, "bench-raw.json")),
    reuse: a.includes("--reuse"),
  };
}

async function cdpTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return (await r.json()).filter((t) => t.type === "page");
}

/** 在标题匹配 filter 的窗口里求值（awaitPromise），返回结构化值 */
async function evalInPage(filter, expr, timeoutMs = 300000) {
  const pages = await cdpTargets();
  const page = pages.find((t) => t.title.includes(filter));
  if (!page) throw new Error(`找不到窗口：${filter}（现有：${pages.map((p) => p.title).join(" | ")}）`);
  const ws = new WS(page.webSocketDebuggerUrl);
  let id = 0;
  const waiters = new Map();
  ws.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.id && waiters.has(m.id)) {
      waiters.get(m.id)(m);
      waiters.delete(m.id);
    }
  });
  const call = (method, params = {}) =>
    new Promise((res, rej) => {
      const mid = ++id;
      waiters.set(mid, res);
      ws.send(JSON.stringify({ id: mid, method, params }));
      setTimeout(() => {
        if (waiters.has(mid)) {
          waiters.delete(mid);
          rej(new Error(`${method} 超时（${timeoutMs}ms）`));
        }
      }, timeoutMs);
    });
  try {
    await new Promise((r, j) => {
      ws.on("open", r);
      ws.on("error", j);
    });
    const m = await call("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (m.result?.exceptionDetails) {
      throw new Error(
        "页面异常：" + JSON.stringify(m.result.exceptionDetails).slice(0, 1200)
      );
    }
    return m.result?.result?.value;
  } finally {
    ws.close();
  }
}

async function reloadBench(timeoutMs = 40000) {
  const page = (await cdpTargets()).find((t) => t.title.includes(FILTER));
  if (!page) throw new Error("bench 窗口不存在，先跑 setup");
  const ws = new WS(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.on("open", r);
    ws.on("error", j);
  });
  ws.send(JSON.stringify({ id: 1, method: "Page.reload", params: { ignoreCache: true } }));
  await sleep(Math.min(timeoutMs, 1200));
  ws.close();
}

/** 把基准窗口抬到最前：被别的库窗口盖住时 document.hidden=true，rAF 会停 */
async function bringToFront() {
  const page = (await cdpTargets()).find((t) => t.title.includes(FILTER));
  if (!page) return;
  const ws = new WS(page.webSocketDebuggerUrl);
  await new Promise((r, j) => {
    ws.on("open", r);
    ws.on("error", j);
  });
  ws.send(JSON.stringify({ id: 1, method: "Page.bringToFront" }));
  await sleep(400);
  ws.close();
  await sleep(200);
}

/** 等插件索引就绪；返回冷启动观察值。
 *  只等 places 总数不够：冷启动时 Obsidian 还在逐个解析笔记，先到齐的批次会让索引先建一版
 *  （路线只解析出一部分）。所以同时要求路线数也对上，才算「完整的第一版索引」。 */
async function waitReady(n, routes = 0, timeoutMs = 90000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeoutMs) {
    await sleep(200);
    try {
      last = await evalInPage(
        FILTER,
        `(()=>{const p=app.plugins.plugins.fangyu; if(!p||!p.index) return {ready:false};
         const st=p.index.stats||{};
         return {ready: (st.total||0)>=${n} && (p.index.routes.length||0)>=${routes},
                 total: st.total||0, routes: p.index.routes.length||0, lastBuildMs: st.lastBuildMs??null,
                 perf: performance.now(), files: app.vault.getMarkdownFiles().length};})()`,
        30000
      );
      if (last && last.ready) {
        return { ...last, coldMs: Date.now() - t0 };
      }
    } catch (e) {
      // 页面还在加载
    }
  }
  throw new Error(`等待索引就绪超时：last=${JSON.stringify(last)}`);
}

async function ensureBenchWindow() {
  const existing = (await cdpTargets()).find((t) => t.title.includes(FILTER));
  if (existing) return;
  const pages = await cdpTargets();
  const host = pages.find((t) => /Obsidian/.test(t.title)) || pages[0];
  if (!host) throw new Error("没有可用的 Obsidian 窗口");
  await evalInPage(
    host.title,
    `(()=>{window.electron.ipcRenderer.sendSync('vault-open', ${JSON.stringify(DIR)}, false); return 'ok';})()`,
    20000
  );
  console.log(`已打开基准库窗口：${DIR}`);
  for (let i = 0; i < 30; i++) {
    await sleep(1000);
    if ((await cdpTargets()).some((t) => t.title.includes(FILTER))) break;
  }
}

async function setup() {
  await ensureBenchWindow();
  // 关掉受限模式（localStorage 按 appId 存），首次可能还需 reload 让清单位置生效
  await evalInPage(
    FILTER,
    `(async()=>{try{await app.plugins.setEnable(true)}catch(e){};return localStorage.getItem('enable-plugin-'+app.appId);})()`,
    30000
  );
  await reloadBench();
  const ready = await waitReady(1);
  const env = await evalInPage(
    FILTER,
    `(()=>({app:app.version, electron:process.versions.electron, chrome:process.versions.chrome,
       argv:process.argv.filter(a=>/js-flags|debugging|disable-/i.test(a)),
       hidden:document.hidden, appId:app.appId,
       cores:navigator.hardwareConcurrency, memGb:navigator.deviceMemory,
       gpu:(()=>{try{const c=document.createElement('canvas').getContext('webgl');
         const d=c.getExtension('WEBGL_debug_renderer_info');
         return d?c.getParameter(d.UNMASKED_RENDERER_WEBGL):null}catch(e){return null}})(),
       devicePixelRatio:window.devicePixelRatio}))()`,
    30000
  );
  return { ready, env };
}

async function main() {
  const opt = args();
  const rawPath = path.resolve(opt.out);
  mkdirSync(path.dirname(rawPath), { recursive: true });
  const raw = existsSync(rawPath)
    ? JSON.parse(readFileSync(rawPath, "utf8"))
    : { env: null, runs: [] };

  if (!raw.env) {
    generateVault(DIR, { places: opt.scales[0], routes: opt.routes });
    const s = await setup();
    raw.env = {
      ...s.env,
      host: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      cpu: os.cpus()[0]?.model ?? "?",
      cores: os.cpus().length,
      totalmemGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      node: process.version,
      vaultDir: DIR,
      build: "production（npm run build，esbuild 无 minify 变化以外的 dev 开关）",
      port: PORT,
      measuredAt: new Date().toISOString(),
    };
    console.log("环境：", JSON.stringify(raw.env));
  }

  const flush = () => writeFileSync(rawPath, JSON.stringify(raw, null, 2), "utf8");

  for (const scale of opt.scales) {
    for (let run = 1; run <= opt.runs; run++) {
      console.log(`\n=== ${scale} × run ${run}/${opt.runs} ===`);
      const info = generateVault(DIR, { places: scale, routes: opt.routes });
      await sleep(300);
      const tReload = Date.now();
      await reloadBench();
      const ready = await waitReady(scale, opt.routes, 180000);
      const cold = {
        scale,
        run,
        reloadToReadyMs: Date.now() - tReload,
        coldStartMs: Math.round(ready.perf),
        readyPerfMs: Math.round(ready.perf),
        files: ready.files,
        routes: ready.routes,
        lastBuildMs: ready.lastBuildMs,
      };
      console.log(
        `冷启动：页面导航→完整索引 ${cold.coldStartMs}ms（轮询粒度 200ms；插件内全量重建 lastBuildMs=${cold.lastBuildMs}ms，${ready.files} 篇 / ${ready.routes} 条路线）`
      );

      await bringToFront();
      const expr = PROBE.replace(/__BENCH_N__/g, String(scale));
      const tProbe = Date.now();
      const json = await evalInPage(FILTER, expr, 300000);
      const res = JSON.parse(json);
      console.log(`探针 ${Math.round((Date.now() - tProbe) / 1000)}s：` + JSON.stringify({
        rebuildWarm: res.rebuildWarm,
        edit: res.edit,
        dragFull: res.dragFull,
        dragEmpty: res.dragEmpty,
        dragDense: res.dragDense,
        dragHold: res.dragHold,
        hold: res.hold,
        showOpen: res.showOpen,
        profile: res.profFull && { total: res.profFull.total, parts: res.profFull.parts, visible: res.profFull.visiblePlaces },
        ablDense: res.ablDense,
        ablFull: res.ablFull,
        overhead: res.overhead,
        mem: res.memory,
      }));

      raw.runs.push({ ...cold, ...res, routes: opt.routes, notes: info.noteCount });
      flush();
    }
  }
  console.log(`\n原始结果：${rawPath}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  }
);
