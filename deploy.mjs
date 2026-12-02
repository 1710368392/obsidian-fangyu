// 部署到 Obsidian 库的插件目录。
// 目标库可用环境变量覆盖：FANGYU_VAULT=D:/ObsidianWork/one
//
// data/ 走增量：只复制「大小或 mtime 变了」的文件，从不整目录覆盖、也从不删除目标文件。
// 原因：沙箱的 safe-delete 会把 cp 覆盖 50+ 个 preset 文件判成批量删除，整条部署失败
// （2026-12-02 实测）。增量同步同时让日常部署不再需要 FANGYU_SKIP_DATA=1。
import { cp, mkdir, stat, readdir, copyFile } from "node:fs/promises";
import path from "node:path";

const vault = process.env.FANGYU_VAULT || "D:/ObsidianWork/one";
const dest = path.join(vault, ".obsidian", "plugins", "fangyu");

await mkdir(dest, { recursive: true });

for (const f of ["main.js", "styles.css", "manifest.json"]) {
  await cp(f, path.join(dest, f));
}

let copied = 0;
let skipped = 0;

async function syncDir(src, dst) {
  await mkdir(dst, { recursive: true });
  const entries = await readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) {
      await syncDir(s, d);
      continue;
    }
    if (!e.isFile()) continue;
    const ss = await stat(s);
    let ds = null;
    try { ds = await stat(d); } catch { /* 目标不存在 */ }
    if (ds && ds.size === ss.size && Math.abs(ds.mtimeMs - ss.mtimeMs) < 1000) {
      skipped++;
      continue;
    }
    await copyFile(s, d);
    copied++;
  }
}

if (process.env.FANGYU_SKIP_DATA === "1") {
  console.log("skip data/（FANGYU_SKIP_DATA=1）：只同步代码与样式");
} else {
  await syncDir("data", path.join(dest, "data"));
  console.log(`  data/ 增量：复制 ${copied} / 跳过 ${skipped}`);
}

const gz = await stat(path.join(dest, "data", "gazetteer.json"));
console.log(`deployed → ${dest}`);
console.log(`  main.js / styles.css / manifest.json / data（${(gz.size / 1024).toFixed(0)}KB）`);
