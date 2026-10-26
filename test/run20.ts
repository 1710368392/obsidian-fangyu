// 诊断追踪（批 1）：三档过滤 / 节流 / 3MB 轮转 / diag 子目录 / fs 绝对路径拼接
import fs from "fs";
import os from "os";
import path from "path";
import { diagFile, getDiagLevel, initDiagTrace, setDiagLevel, trace } from "../src/util/diagTrace";

let pass = 0;
let fail = 0;
const ok = (name: string, cond: boolean) => {
  if (cond) pass++;
  else {
    fail++;
    console.error(`  ✗ ${name}`);
  }
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DIR = ".obsidian/plugins/fangyu";

/** 假 adapter：记录每次 append/write/rename/mkdir，大小可控（轮转判定用） */
function fakeAdapter(size = 0) {
  const a = {
    appended: [] as string[],
    written: [] as string[],
    renamed: [] as [string, string][],
    removed: [] as string[],
    madeDirs: [] as string[],
    size,
    /** .1 备份在不在（轮转前要先删掉上一份） */
    bakExists: true,
    async exists(p: string) {
      return p !== `${DIR}/diag`;
    },
    async mkdir(p: string) {
      a.madeDirs.push(p);
    },
    async stat(p: string) {
      if (p.endsWith(".1") && !a.bakExists) return null;
      return { type: "file" as const, size: a.size, ctime: 0, mtime: 0 };
    },
    async append(_p: string, line: string) {
      a.appended.push(line);
      a.size += line.length;
    },
    async write(_p: string, data: string) {
      a.written.push(data);
    },
    async remove(p: string) {
      a.removed.push(p);
    },
    async rename(from: string, to: string) {
      a.renamed.push([from, to]);
      a.written.push("<<new>>");
      a.size = 0;
    },
    getBasePath() {
      return base;
    },
  };
  return a;
}

let base = "";
const appFor = (a: ReturnType<typeof fakeAdapter>) =>
  ({ vault: { adapter: a } }) as unknown as Parameters<typeof initDiagTrace>[0];

async function main() {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "fy-diag-"));

  // 1) lean（默认）：生命周期记、draw 级高频不记
  {
    const a = fakeAdapter(1000);
    // 真实环境里插件目录已存在；这里补出来才能让 fs 那条腿真的落盘
    fs.mkdirSync(path.join(base, DIR), { recursive: true });
    initDiagTrace(appFor(a), DIR, "lean");
    await sleep(30); // init 的 size 检查（含 traceInit 那一行）
    trace("refresh", "n=1");
    trace("invalidate", "z=4.4", 3);
    trace("syncDraw", "z=4.4", 3);
    trace("applyAct", "赤壁");
    await sleep(30);
    const all = a.appended.join("");
    ok("lean 记生命周期 refresh", all.includes(" refresh"));
    ok("lean 记切幕 applyAct", all.includes(" applyAct"));
    ok("lean 不记 invalidate", !all.includes("invalidate"));
    ok("lean 不记 syncDraw", !all.includes("syncDraw"));
    ok("fs 走绝对路径（库根拼接，不再落 cwd）", fs.existsSync(path.join(base, DIR, "diag-trace.log")));
    ok("init 会留一行 traceInit", a.appended.some((l) => l.includes("traceInit")));
  }

  // 2) full：高频 tag 回归，且带调用栈
  {
    const a = fakeAdapter(1000);
    initDiagTrace(appFor(a), DIR, "full");
    await sleep(30);
    trace("invalidate", "z=5.0", 3);
    await sleep(30);
    const line = a.appended.find((l) => l.includes("invalidate")) || "";
    ok("full 记 invalidate", line.includes("invalidate"));
    ok("full 带调用栈", line.includes(" | "));
    ok("档位可查", getDiagLevel() === "full");
  }

  // 3) off：一条都不写
  {
    const a = fakeAdapter(1000);
    initDiagTrace(appFor(a), DIR, "off");
    await sleep(30);
    trace("refresh", "n=1");
    trace("invalidate", "z=4.4", 3);
    await sleep(30);
    ok("off 完全不写", a.appended.length === 0);
    ok("运行期切档生效（off→lean）", setDiagLevel("lean") === "lean");
    trace("setWorld", "鬼宅");
    await sleep(30);
    ok("切到 lean 后重新开写", a.appended.some((l) => l.includes("setWorld")));
  }

  // 4) 同 tag 150ms 内只落一条（节流）
  {
    const a = fakeAdapter(1000);
    initDiagTrace(appFor(a), DIR, "full");
    await sleep(30);
    const before = a.appended.length;
    for (let i = 0; i < 50; i++) trace("resize", `wh=${i}x${i}`);
    await sleep(30);
    ok("节流：50 次同 tag 只写 1 条", a.appended.length - before === 1);
  }

  // 5) 超上限 → 改名 .1 保留现场 + 新档重写头
  {
    const a = fakeAdapter(4 * 1024 * 1024);
    initDiagTrace(appFor(a), DIR, "lean");
    await sleep(40);
    ok("超量触发轮转", a.renamed.length === 1);
    ok("旧档改名 .1", a.renamed[0][0] === `${DIR}/diag-trace.log` && a.renamed[0][1] === `${DIR}/diag-trace.log.1`);
    ok("新档写了轮转抬头", a.written.some((w) => w.includes("trace rotated")));
    ok("轮转抬头里带旧档体积", a.written.some((w) => /旧档 \d+MB/.test(w)));
    ok("上一份 .1 备份被清掉", a.removed.includes(`${DIR}/diag-trace.log.1`));
    trace("refresh", "after-rotate");
    await sleep(30);
    ok("轮转后继续写新档", a.appended.some((l) => l.includes("after-rotate")));
  }

  // 6) 轮转前先清掉上一份 .1，避免攒出两份大档
  {
    const a = fakeAdapter(4 * 1024 * 1024);
    a.bakExists = false; // 没有历史备份 → 不该调 remove
    initDiagTrace(appFor(a), DIR, "lean");
    await sleep(40);
    ok("无历史备份时不多删", a.removed.length === 0);
    ok("照样轮转", a.renamed.length === 1);
  }

  // 7) diagFile：目录懒建 + 返回库内相对路径
  {
    const a = fakeAdapter(0);
    initDiagTrace(appFor(a), DIR, "lean");
    await sleep(30);
    const p = await diagFile("plate-error.txt");
    ok("diagFile 落进 diag/ 子目录", p === `${DIR}/diag/plate-error.txt`);
    ok("diag/ 目录被创建", a.madeDirs.includes(`${DIR}/diag`));
  }

  fs.rmSync(base, { recursive: true, force: true });
  console.log(`诊断追踪（diag）：${pass} 项通过，${fail} 项失败`);
  if (fail > 0) process.exit(1);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
