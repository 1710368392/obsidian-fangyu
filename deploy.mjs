// 部署到 Obsidian 库的插件目录。
// 目标库可用环境变量覆盖：FANGYU_VAULT=D:/Obsidian/one
import { cp, mkdir, stat } from "node:fs/promises";
import path from "node:path";

const vault = process.env.FANGYU_VAULT || "D:/Obsidian/one";
const dest = path.join(vault, ".obsidian", "plugins", "fangyu");

await mkdir(dest, { recursive: true });

for (const f of ["main.js", "styles.css", "manifest.json"]) {
  await cp(f, path.join(dest, f));
}

// 地名库必须一起带过去，否则 P4 的批量坐标化会失效
await cp("data", path.join(dest, "data"), { recursive: true });

const gz = await stat(path.join(dest, "data", "gazetteer.json"));
console.log(`deployed → ${dest}`);
console.log(`  main.js / styles.css / manifest.json / data（${(gz.size / 1024).toFixed(0)}KB）`);
