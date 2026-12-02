// 第 6 项 CDP 实点（临时脚本，跑完删除）：在临时库开第二个窗口，实点表格/筛选/多选/预览/写入/撤销/行内存在。
import { cpSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const ROOT = "D:/ObsidianWork/fangyu-dev";
const VAULT = path.join(tmpdir(), "fangyu-cdp6");
const SHOT = path.join(tmpdir(), "fy-cdp6-shots");
const PORT = 9222;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ── 临时库 ──────────────────────────────────────────────────────────────
rmSync(VAULT, { recursive: true, force: true });
rmSync(SHOT, { recursive: true, force: true });
mkdirSync(path.join(VAULT, ".obsidian", "plugins", "fangyu"), { recursive: true });
mkdirSync(SHOT, { recursive: true });
for (const f of ["main.js", "styles.css", "manifest.json"]) cpSync(path.join(ROOT, f), path.join(VAULT, ".obsidian", "plugins", "fangyu", f));
cpSync(path.join(ROOT, "data"), path.join(VAULT, ".obsidian", "plugins", "fangyu", "data"), { recursive: true });
writeFileSync(path.join(VAULT, ".obsidian", "community-plugins.json"), JSON.stringify(["fangyu"]), "utf8");

const NOTES = {
  "A-top.md": `---
类型: 地点
分组: 都邑
坐标: 34.1, 108.9
存在: 100..200；300..400
图标: 塔
样式:
  颜色: "#aa0000"
  形状: 方
  描边: 开
摘要: A 的摘要
---
A 正文第一行
A 正文第二行
`,
  "B-scalar-list.md": `---
类型: 战役
地点:
  - 乙一 | 34.2, 108.8 | 120..180 | 省
  - 乙二 | 34.3, 109.1 | 150..250
摘要: B
---
B 正文
`,
  "C-object-list.md": `---
类型: 地名
地点:
  - 名称: 丙一
    坐标: 34.1, 108.9
    存在: 100..200；300..400
  - 名称: 丙二
    坐标: 34.3, 109.1
    存在: 150..250
摘要: C
---
C 正文
`,
  "D-plain.md": `---
类型: 建筑
坐标: 30.0, 100.0
图标: dot
摘要: D
---
D 正文
`,
  "E-style.md": `---
类型: 山川
分组: 山川
坐标: 31.0, 101.0
存在: 50..150
样式:
  颜色: "#00aa00"
  描边: 开
---
E 正文
`,
  "route-book.md": `---
类型: 路线册
版本: 1
路线:
  - id: r1
    名称: 丝路
    挂靠: 交通
    风格: 行军
    笔刷: b1
    停靠:
      - "[[A-top]]"
      - "[[D-plain]]"
      - "[[不存在的点]]"
  - id: r2
    名称: 海路
    风格: 航行
    停靠:
      - "[[A-top]]"
      - "[[E-style]]"
---
路线册正文
`,
  "route-legacy.md": `---
类型: 路线
名称: 旧路
挂靠: 交通
风格: 行军
笔刷: b1
停靠:
  - "[[A-top]]"
  - "[[D-plain]]"
---
旧路正文
`,
};
for (const [n, raw] of Object.entries(NOTES)) writeFileSync(path.join(VAULT, n), raw, "utf8");

// ── CDP ─────────────────────────────────────────────────────────────────
async function pages() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json`);
  return r.json();
}
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      const cb = this.pending.get(msg.id);
      if (cb) {
        this.pending.delete(msg.id);
        cb(msg);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    return new Promise((res) => {
      const id = ++this.id;
      this.pending.set(id, res);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async ev(expr) {
    const r = await this.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
    return r.result?.result?.value;
  }
  async shot(name) {
    const r = await this.send("Page.captureScreenshot", { format: "png" });
    const out = path.join(SHOT, name);
    writeFileSync(out, Buffer.from(r.result.data, "base64"));
    return out;
  }
}

const targets = await pages();
const main = targets.find((t) => t.type === "page" && /Obsidian/.test(t.title)) ?? targets.find((t) => t.type === "page");
if (!main) throw new Error("没有 Obsidian 页面");
const mainCdp = new Cdp(main.webSocketDebuggerUrl);
await mainCdp.ev(`(()=>{window.electron.ipcRenderer.sendSync('vault-open', ${JSON.stringify(VAULT)}, false); return 'ok';})()`);

let temp = null;
for (let i = 0; i < 40 && !temp; i++) {
  await sleep(500);
  temp = (await pages()).find((t) => t.type === "page" && t.title.includes("fangyu-cdp6"));
}
if (!temp) throw new Error("临时库窗口没起来");
const cdp = new Cdp(temp.webSocketDebuggerUrl);
const log = { shots: [], steps: {} };

// 关受限模式 + 重载，等插件索引就绪
await cdp.ev(`(async()=>{try{await app.plugins.setEnable(true)}catch(e){}; return 'ok';})()`);
await cdp.send("Page.reload", { ignoreCache: true });
let ready = false;
for (let i = 0; i < 60 && !ready; i++) {
  await sleep(500);
  try {
    ready = await cdp.ev(`!!(app.plugins.plugins.fangyu && app.plugins.plugins.fangyu.index && app.plugins.plugins.fangyu.index.places.length >= 5)`);
  } catch {}
}
if (!ready) throw new Error("插件索引没就绪");
log.steps.places = await cdp.ev(`app.plugins.plugins.fangyu.index.places.length`);
log.steps.routes = await cdp.ev(`app.plugins.plugins.fangyu.index.routes.length`);

const waitFor = async (expr, ms = 4000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await cdp.ev(expr)) return true;
    await sleep(150);
  }
  return false;
};

// 打开面板
await cdp.ev(`app.commands.executeCommandById('fangyu:batch-table')`);
await waitFor(`!!document.querySelector('.fy-bt-modal')`);
await sleep(300);
log.shots.push(await cdp.shot("01-open.png"));
log.steps.tabs = await cdp.ev(`[...document.querySelectorAll('.fy-bt-tab')].map(b=>b.textContent)`);

// 筛选：图层 + 搜索
await cdp.ev(`(()=>{const s=document.querySelector('[data-filter="layer"]'); s.value='都邑'; s.dispatchEvent(new Event('change',{bubbles:true})); return s.value})()`);
await sleep(200);
await cdp.ev(`(()=>{const i=document.querySelector('[data-filter="query"]'); i.value='A-top'; i.dispatchEvent(new Event('input',{bubbles:true})); return i.value})()`);
await sleep(200);
log.steps.filterCount = await cdp.ev(`document.querySelector('.fy-bt-selcount').textContent`);
log.shots.push(await cdp.shot("02-filter.png"));

// 清空筛选，多选两条不同笔记
await cdp.ev(`document.querySelector('[data-act="clear-filter"]').click()`);
await sleep(200);
await cdp.ev(`(()=>{
  const bs=[...document.querySelectorAll('[data-act="sel-row"]')];
  const seen=new Set(); let n=0;
  for (const b of bs){ const k=b.getAttribute('data-key'); const p=k.split('#')[0]; if (seen.has(p)) continue; seen.add(p); b.click(); n++; if(n===3) break; }
  return n;
})()`);
await sleep(200);
log.steps.selCount = await cdp.ev(`document.querySelector('.fy-bt-selcount').textContent`);
log.shots.push(await cdp.shot("03-select.png"));

// 填批量值：图层 = CDP层
await cdp.ev(`(()=>{const s=document.querySelector('[data-form="place.layerMode"]'); s.value='set'; s.dispatchEvent(new Event('change',{bubbles:true})); return s.value})()`);
await sleep(250);
await cdp.ev(`(()=>{const i=document.querySelector('[data-form="place.layer"]'); i.value='CDP层'; i.dispatchEvent(new Event('input',{bubbles:true})); return i.value})()`);
await sleep(150);
await cdp.ev(`document.querySelector('[data-act="preview"]').click()`);
await waitFor(`!!document.querySelector('.fy-bt-preview-canvas')`);
await sleep(300);
log.steps.previewSummary = await cdp.ev(`document.querySelector('.fy-bt-summary').textContent.replace(/\\s+/g,' ').trim()`);
log.steps.previewRows = await cdp.ev(`[...document.querySelectorAll('.fy-bt-prow .dd')].slice(0,4).map(e=>e.textContent)`);
log.shots.push(await cdp.shot("04-preview.png"));

// 确认写入
await cdp.ev(`document.querySelector('[data-act="apply"]').click()`);
await waitFor(`!!document.querySelector('.fy-bt-resultcanvas')`);
await sleep(300);
log.steps.resultSummary = await cdp.ev(`document.querySelector('.fy-bt-summary').textContent.replace(/\\s+/g,' ').trim()`);
log.shots.push(await cdp.shot("05-result.png"));

const writtenBytes = readdirSync(VAULT).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(VAULT, f), "utf8")]);
log.steps.writtenContainsLayer = writtenBytes.filter(([, raw]) => /分组: CDP层|图层: CDP层/.test(raw)).map(([f]) => f);

// 撤销这一批
await cdp.ev(`document.querySelector('[data-act="undo-batch"]').click()`);
await waitFor(`!!document.querySelector('.fy-bt-scroll')`);
await sleep(400);
const undoBytes = readdirSync(VAULT).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(VAULT, f), "utf8")]);
log.steps.undoExact = Object.keys(NOTES).every((n) => undoBytes.find(([f]) => f === n)[1] === NOTES[n]);
log.shots.push(await cdp.shot("06-undo.png"));

// 路线表
await cdp.ev(`document.querySelector('[data-tab="routes"]').click()`);
await sleep(300);
log.steps.routeRows = await cdp.ev(`document.querySelector('.fy-bt-selcount').textContent`);
log.shots.push(await cdp.shot("07-routes.png"));
await cdp.ev(`(()=>{const s=document.querySelector('[data-filter="issue"]'); s.value='broken'; s.dispatchEvent(new Event('change',{bubbles:true})); return s.value})()`);
await sleep(300);
log.steps.routeBroken = await cdp.ev(`document.querySelector('.fy-bt-selcount').textContent`);
log.shots.push(await cdp.shot("08-routes-filter.png"));

// 行内存在编辑（回到点表）
await cdp.ev(`document.querySelector('[data-tab="places"]').click()`);
await sleep(250);
const inlineKey = await cdp.ev(`(()=>{const b=document.querySelector('[data-act="edit-exists"]'); b.click(); const i=document.querySelector('.fy-bt-exists-input'); return i ? i.getAttribute('data-key') : null})()`);
await sleep(200);
await cdp.ev(`(()=>{const i=document.querySelector('.fy-bt-exists-input'); i.value='222..333'; i.dispatchEvent(new Event('input',{bubbles:true})); i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return i.value})()`);
await sleep(600);
const inlineBytes = readdirSync(VAULT).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(VAULT, f), "utf8")]);
log.steps.inlineKey = inlineKey;
log.steps.inlineWrote = inlineBytes.filter(([, raw]) => raw.includes("222..333")).map(([f]) => f);
log.shots.push(await cdp.shot("09-inline.png"));

await cdp.ev(`app.commands.executeCommandById('fangyu:undo-edit')`);
await sleep(600);
const inlineUndo = readdirSync(VAULT).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(VAULT, f), "utf8")]);
log.steps.inlineUndoExact = Object.keys(NOTES).every((n) => inlineUndo.find(([f]) => f === n)[1] === NOTES[n]);
log.shots.push(await cdp.shot("10-inline-undo.png"));

log.steps.consoleErrors = await cdp.ev(`(window.__fyErr||[]).slice(-20)`).catch(() => null);

console.log(JSON.stringify(log, null, 2));
try {
  await cdp.ev(`window.close()`);
} catch {}
process.exit(0);
