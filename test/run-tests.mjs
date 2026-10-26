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
run("node node_modules/esbuild/bin/esbuild test/run7.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out7.mjs --log-level=error");
run("node test/out7.mjs");
run("node node_modules/esbuild/bin/esbuild test/run8.ts --bundle --platform=node --format=esm --outfile=test/out8.mjs --log-level=error");
run("node test/out8.mjs");
run("node node_modules/esbuild/bin/esbuild test/run9.ts --bundle --platform=node --format=esm --outfile=test/out9.mjs --log-level=error");
run("node test/out9.mjs");
run("node node_modules/esbuild/bin/esbuild test/run10.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out10.mjs --log-level=error");
run("node test/out10.mjs");
run("node node_modules/esbuild/bin/esbuild test/run11.ts --bundle --platform=node --format=esm --outfile=test/out11.mjs --log-level=error");
run("node test/out11.mjs");
run("node node_modules/esbuild/bin/esbuild test/run12.ts --bundle --platform=node --format=esm --outfile=test/out12.mjs --log-level=error");
run("node test/out12.mjs");
run("node node_modules/esbuild/bin/esbuild test/run13.ts --bundle --platform=node --format=esm --outfile=test/out13.mjs --log-level=error");
run("node test/out13.mjs");
run("node node_modules/esbuild/bin/esbuild test/run14.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out14.mjs --log-level=error");
run("node test/out14.mjs");
run("node node_modules/esbuild/bin/esbuild test/run15.ts --bundle --platform=node --format=esm --outfile=test/out15.mjs --log-level=error");
run("node test/out15.mjs");
run("node node_modules/esbuild/bin/esbuild test/run16.ts --bundle --platform=node --format=esm --outfile=test/out16.mjs --log-level=error");
run("node test/out16.mjs");
run("node node_modules/esbuild/bin/esbuild test/run17.ts --bundle --platform=node --format=esm --outfile=test/out17.mjs --log-level=error");
run("node test/out17.mjs");
run("node node_modules/esbuild/bin/esbuild test/run18.ts --bundle --platform=node --format=esm --outfile=test/out18.mjs --log-level=error");
run("node test/out18.mjs");
run("node node_modules/esbuild/bin/esbuild test/run19.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out19.mjs --log-level=error");
run("node test/out19.mjs");
run("node node_modules/esbuild/bin/esbuild test/run20.ts --bundle --platform=node --format=esm --outfile=test/out20.mjs --log-level=error");
run("node test/out20.mjs");
run("node node_modules/esbuild/bin/esbuild test/run21.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out21.mjs --log-level=error");
run("node test/out21.mjs");
run("node node_modules/esbuild/bin/esbuild test/run22.ts --bundle --platform=node --format=esm --outfile=test/out22.mjs --log-level=error");
run("node test/out22.mjs");
run("node node_modules/esbuild/bin/esbuild test/run23.ts --bundle --platform=node --format=esm --outfile=test/out23.mjs --log-level=error");
run("node test/out23.mjs");
run("node node_modules/esbuild/bin/esbuild test/run24.ts --bundle --platform=node --format=esm --alias:obsidian=./test/stub.ts --outfile=test/out24.mjs --log-level=error");
run("node test/out24.mjs");

console.log("\n全部测试通过");
