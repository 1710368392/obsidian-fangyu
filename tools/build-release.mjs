// 打 GitHub Release 资产。
//
//   npm run release               # 构建 + 打两个 zip（代码资产 / 离线数据）
//   npm run release -- --skip-build   # 复用现有 main.js
//   npm run release -- --no-data      # 只打代码资产（约 6MB，秒出）
//   npm run release -- --out D:/tmp   # 换输出目录
//
// 产物（dist/release/，gitignored）：
//   fangyu-<version>.zip        main.js + manifest.json + styles.css
//                               给 Obsidian 社区安装 / BRAT 用；Release 里这三个文件也要单独挂一份
//   fangyu-data-<version>.zip   data/ 全量（terrain / world-admin2 / water / presets / gazetteer）
//                               社区安装拿不到 data，用户装完插件再下这个包
//   fangyu-<version>/           未压缩的三个文件，方便直接拖进插件目录
//
// 为什么 zip 交给 Python：Windows 自带的 Compress-Archive 会把中文文件名写成
// 本地代码页，解压后乱码（data/presets/三国.fangyu/ 就是中文名）。
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const opt = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};

const ASSETS = ["main.js", "manifest.json", "styles.css"];

function run(cmd, args, label) {
  try {
    execFileSync(cmd, args, { cwd: root, stdio: "inherit" });
  } catch (err) {
    console.error(`[release] ${label} 失败：${err.message}`);
    process.exit(1);
  }
}

const sizeMb = async (p) => (await stat(p)).size / 1048576;

// 1. 构建
if (!has("--skip-build")) {
  console.log("[release] 构建 main.js …");
  run(process.execPath, ["esbuild.config.mjs"], "构建");
}

// 2. 读清单，先把明显的问题拦下来
const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
const version = manifest.version;
if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(`[release] manifest.version 不是 x.y.z：${version}`);
  process.exit(1);
}
for (const key of ["id", "name", "author", "authorUrl", "description", "minAppVersion"]) {
  if (!manifest[key]) console.warn(`[release] 警告：manifest.${key} 为空`);
}

const mainJs = path.join(root, "main.js");
const mainSize = (await stat(mainJs)).size;
if (mainSize < 1024 * 1024) {
  console.error(`[release] main.js 只有 ${(mainSize / 1024).toFixed(0)}KB，像是没构建成功`);
  process.exit(1);
}

// 3. 组装未压缩目录
const outRoot = path.resolve(root, opt("--out", "dist/release"));
const stage = path.join(outRoot, `fangyu-${version}`);
await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });
for (const f of ASSETS) {
  await cp(path.join(root, f), path.join(stage, f));
}

// 4. 打包（UTF-8 文件名由 tools/zip-utf8.py 保证）
const python = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");
const zip = (out, base, rels) => {
  console.log(`[release] 打包 ${path.basename(out)} …`);
  run(python, [path.join(root, "tools", "zip-utf8.py"), out, base, ...rels], "打包");
};

const assetsZip = path.join(outRoot, `fangyu-${version}.zip`);
await zip(assetsZip, stage, ASSETS);

let dataZip = null;
if (!has("--no-data")) {
  dataZip = path.join(outRoot, `fangyu-data-${version}.zip`);
  await zip(dataZip, root, ["data"]);
}

// 5. 汇总
console.log("\n[release] 产物：");
console.log(`  ${path.relative(root, stage)}\\   (${ASSETS.join(", ")})`);
console.log(`  ${path.relative(root, assetsZip)}   ${(await sizeMb(assetsZip)).toFixed(2)}MB`);
if (dataZip) {
  console.log(`  ${path.relative(root, dataZip)}   ${(await sizeMb(dataZip)).toFixed(1)}MB`);
}

const ghAssets = [
  path.relative(root, assetsZip),
  dataZip ? path.relative(root, dataZip) : null,
  ...ASSETS,
]
  .filter(Boolean)
  .join(" ");

console.log(`
[release] 下一步：
  1. 建 tag 并推送
       git tag ${version} && git push origin main --tags
  2. 挂 Release（一行，PowerShell 可直接粘）
       gh release create ${version} ${ghAssets} --title "${version}" --generate-notes

  注意：Obsidian 社区安装只取 main.js / manifest.json / styles.css，
  data/ 必须另外下载（fangyu-data-${version}.zip），否则水系、地形、地名库不可用。
`);
