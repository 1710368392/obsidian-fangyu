#!/usr/bin/env node
/** 改完立刻重载 —— 本项目的标准收尾动作。
 *
 *  为什么需要它：Obsidian 只在启动时读一次 main.js / styles.css，而且运行中的插件
 *  会在任何设置变更时用**内存里的旧设置**回写 data.json。所以「改完不重载」等于没改，
 *  甚至会把刚才写进 data.json 的改动冲掉。
 *
 *  用法：
 *    node tools/deploy-reload.mjs              # 类型检查 + 构建 + 拷贝 + 重载
 *    node tools/deploy-reload.mjs --no-reload  # 只做到拷贝（没开调试端口时）
 *    node tools/deploy-reload.mjs --verify     # 重载后再探一次 DOM 状态
 *
 *  调试端口（Obsidian 没在跑时）：
 *    D:\Obsidian\Obsidian.exe --remote-debugging-port=9222
 *  已在跑但没端口：taskkill /IM Obsidian.exe /F 后用上面命令重启。
 */
import { execSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url)).replace(/[\\/]$/, "");
const VAULT_PLUGIN = "D:/ObsidianWork/one/.obsidian/plugins/fangyu";
const FILES = ["main.js", "styles.css"];

const log = (s) => console.log(`\n=== ${s} ===`);

// 1) 类型检查 + 构建
log("tsc");
execSync("npx tsc --noEmit", { cwd: ROOT, stdio: "inherit" });
log("build");
execSync("npm run build", { cwd: ROOT, stdio: "inherit" });

// 2) 拷贝进库
if (!existsSync(VAULT_PLUGIN)) {
  console.error(`插件目录不存在：${VAULT_PLUGIN}`);
  process.exit(1);
}
for (const f of FILES) {
  copyFileSync(`${ROOT}/${f}`, `${VAULT_PLUGIN}/${f}`);
  console.log(`拷贝 ${f} → ${VAULT_PLUGIN}`);
}

// 3) 让运行中的 Obsidian 重载
if (process.argv.includes("--no-reload")) {
  console.log("\n--no-reload：跳过重载。Obsidian 里手动 Ctrl+R 或下次启动生效。");
  process.exit(0);
}

log("reload");
const { cdpEval } = await import(pathToFileURL(`${ROOT}/tools/cdp-client.mjs`).href);
try {
  await cdpEval(`app.commands.executeCommandById('app:reload')`);
  console.log("已发送 app:reload");
} catch (e) {
  console.error("重载失败（调试端口没开？）：", String(e).slice(0, 200));
  console.error("起法：D:\\Obsidian\\Obsidian.exe --remote-debugging-port=9222");
  process.exit(1);
}

// 4) 可选：等一会儿探一下 DOM，确认新代码真的跑起来了
if (process.argv.includes("--verify")) {
  log("verify");
  await new Promise((r) => setTimeout(r, 16000));
  try {
    const info = await cdpEval(`JSON.stringify({
      plugin: !!app.plugins.plugins.fangyu,
      canvas: document.querySelectorAll('canvas').length,
      groups: [...document.querySelectorAll('.fy-layer-row')].map(r =>
        r.querySelector('.fy-layer-name').textContent + ':' + (r.querySelector('.fy-layer-count')||{}).textContent),
      routeSecs: document.querySelectorAll('.fy-route-sec').length,
      actbar: (document.querySelector('.fy-actbar')||{}).textContent || null
    })`);
    console.log(info);
  } catch (e) {
    console.error("探测失败：", String(e).slice(0, 200));
  }
}
