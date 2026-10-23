// 跑两组逻辑单测：坐标回写（stub 掉 obsidian）与地名匹配（读真实库）
import { execSync } from "node:child_process";

const run = (cmd) => {
  process.stdout.write(`\n$ ${cmd}\n`);
  execSync(cmd, { stdio: "inherit" });
};

run("node node_modules/esbuild/bin/esbuild test/run.ts --bundle --platform=node --format=cjs --alias:obsidian=./test/stub.ts --outfile=test/out1.cjs --log-level=error");
run("node test/out1.cjs");
run("node node_modules/esbuild/bin/esbuild test/run2.ts --bundle --platform=node --format=esm --outfile=test/out2.mjs --log-level=error");
run("node test/out2.mjs");
run("node node_modules/esbuild/bin/esbuild test/run3.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out3.mjs --log-level=error");
run("node test/out3.mjs");
run("node node_modules/esbuild/bin/esbuild test/run4.ts --bundle --platform=node --format=esm --outfile=test/out4.mjs --log-level=error");
run("node test/out4.mjs");
run("node node_modules/esbuild/bin/esbuild test/run5.ts --bundle --platform=node --format=esm --outfile=test/out5.mjs --log-level=error");
run("node test/out5.mjs");
run("node node_modules/esbuild/bin/esbuild test/run6.ts --bundle --platform=node --format=esm --outfile=test/out6.mjs --log-level=error");
run("node test/out6.mjs");

console.log("\n全部测试通过");
