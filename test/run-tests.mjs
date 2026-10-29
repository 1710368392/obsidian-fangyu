// 串跑 test/run*.ts：esbuild 打包到系统临时目录，跑完清理。
// 统一 alias obsidian=test/stub.ts —— 需要 Obsidian API 的组不会碰真运行环境。
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const outDir = path.join(tmpdir(), `fangyu-tests-${process.pid}`);

const num = (f) => {
  const m = /^run(\d*)\.ts$/.exec(f);
  return m ? (m[1] ? Number(m[1]) : 1) : Infinity;
};
const files = readdirSync("test")
  .filter((f) => /^run\d*\.ts$/.test(f))
  .sort((a, b) => num(a) - num(b));

const run = (cmd, args) => {
  process.stdout.write(`\n$ ${[cmd, ...args].join(" ")}\n`);
  execFileSync(cmd, args, { stdio: "inherit" });
};

try {
  mkdirSync(outDir, { recursive: true });
  files.forEach((file, i) => {
    const out = path.join(outDir, `run${i + 1}.mjs`);
    run("node", [
      "node_modules/esbuild/bin/esbuild",
      path.join("test", file),
      "--bundle",
      "--platform=node",
      "--format=esm",
      "--alias:obsidian=./test/stub.ts",
      `--outfile=${out}`,
      "--log-level=error",
    ]);
    run("node", [out]);
  });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

console.log(`\n全部测试通过（${files.length} 组）`);
