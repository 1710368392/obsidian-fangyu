// 诊断追踪（批 2）：三档过滤 / 节流 / 3MB 轮转 / diag 子目录 / fs 绝对路径拼接
// 2026-10-30 起诊断只走 Node fs（不再用 vault.adapter.append，避免挂起堵死整库写回），
// 因此断言改为直接读临时目录里的 diag-trace.log；adapter 只剩 diagFile 建目录会用到。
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

const DIR = ".obsidian/plugins/fangyu";

/** 假 adapter：只服务 getBasePath 与 diagFile 的 exists/mkdir；日志本身走 fs */
function fakeAdapter() {
  const a = {
    madeDirs: [] as string[],
    async exists(p: string) {
      return p !== `${DIR}/diag`;
    },
    async mkdir(p: string) {
      a.madeDirs.push(p);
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

const logPath = () => path.join(base, DIR, "diag-trace.log");
const readLog = () => {
  try {
    return fs.readFileSync(logPath(), "utf8");
  } catch {
    return "";
  }
};
const resetLog = () => {
  try {
    fs.unlinkSync(logPath());
  } catch {
    /* 首次没有 */
  }
  try {
    fs.unlinkSync(`${logPath()}.1`);
  } catch {
    /* 首次没有 */
  }
};
const linesWith = (tag: string) => readLog().split("\n").filter((l) => l.includes(` ${tag}`));

async function main() {
  base = fs.mkdtempSync(path.join(os.tmpdir(), "fy-diag-"));
  fs.mkdirSync(path.join(base, DIR), { recursive: true });

  // 1) lean（默认）：生命周期记、draw 级高频不记
  {
    resetLog();
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "lean");
    trace("refresh", "n=1");
    trace("invalidate", "z=4.4", 3);
    trace("syncDraw", "z=4.4", 3);
    trace("applyAct", "赤壁");
    const all = readLog();
    ok("lean 记生命周期 refresh", all.includes(" refresh"));
    ok("lean 记切幕 applyAct", all.includes(" applyAct"));
    ok("lean 不记 invalidate", !all.includes("invalidate"));
    ok("lean 不记 syncDraw", !all.includes("syncDraw"));
    ok("fs 走绝对路径（库根拼接，不再落 cwd）", fs.existsSync(logPath()));
    ok("init 会留一行 traceInit", all.includes("traceInit"));
  }

  // 2) full：高频 tag 回归，且带调用栈
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "full");
    trace("invalidate", "z=5.0", 3);
    const line = linesWith("invalidate")[0] || "";
    ok("full 记 invalidate", line.includes("invalidate"));
    ok("full 带调用栈", line.includes(" | "));
    ok("档位可查", getDiagLevel() === "full");
  }

  // 3) off：一条都不写
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "off");
    trace("refresh", "n=1");
    trace("invalidate", "z=4.4", 3);
    ok("off 完全不写", readLog() === "");
    ok("运行期切档生效（off→lean）", setDiagLevel("lean") === "lean");
    trace("setWorld", "鬼宅");
    ok("切到 lean 后重新开写", readLog().includes(" setWorld"));
  }

  // 4) 同 tag 150ms 内只落一条（节流）
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "full");
    for (let i = 0; i < 50; i++) trace("resize", `wh=${i}x${i}`);
    ok("节流：50 次同 tag 只写 1 条", linesWith("resize").length === 1);
  }

  // 5) 超上限 → 改名 .1 保留现场 + 新档重写头
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    fs.writeFileSync(logPath(), Buffer.alloc(4 * 1024 * 1024, 0x20));
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "lean");
    ok("超量触发轮转", fs.existsSync(`${logPath()}.1`));
    ok("旧档改名后体积保留", fs.statSync(`${logPath()}.1`).size === 4 * 1024 * 1024);
    const head = readLog();
    ok("新档写了轮转抬头", head.includes("trace rotated"));
    ok("轮转抬头里带旧档体积", /旧档 \d+MB/.test(head));
    trace("refresh", "after-rotate");
    ok("轮转后继续写新档", readLog().includes("after-rotate"));
  }

  // 6) 轮转前先清掉上一份 .1，避免攒出两份大档
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    fs.writeFileSync(logPath(), Buffer.alloc(4 * 1024 * 1024, 0x20));
    fs.writeFileSync(`${logPath()}.1`, "old backup");
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "lean");
    ok("旧 .1 被新现场替换（只剩一份）", fs.statSync(`${logPath()}.1`).size === 4 * 1024 * 1024);
  }

  // 7) diagFile：目录懒建 + 返回库内相对路径
  {
    await new Promise((r) => setTimeout(r, 160));
    resetLog();
    const a = fakeAdapter();
    initDiagTrace(appFor(a), DIR, "lean");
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
