// 把已构建的外国二级区国家包按大洲打成可下载的区域包（G4 可选安装）。
//
//  输入：data/world-admin2/<ISO>.json + manifest.json + catalog.json
//  输出：
//    <out>/regions/<key>.json      fangyu-admin2-region/1（多国包）
//    <out>/index.html              本地下载页
//    data/world-admin2/regions.json  区域元数据（插件设置页显示可用区域）
//
//  用法：node tools/build-foreign-regions.mjs [--out D:/Obsidian/fangyu-packs]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const SRC = "data/world-admin2";
const OUT = argOf("--out", "D:/Obsidian/fangyu-packs");
const REGION_DIR = path.join(OUT, "regions");

const REGIONS = {
  Europe: { key: "europe", name: "欧洲" },
  Asia: { key: "asia", name: "亚洲" },
  Africa: { key: "africa", name: "非洲" },
  "Latin America and the Caribbean": { key: "latam", name: "拉丁美洲" },
  "Northern America": { key: "north-america", name: "北美" },
  Oceania: { key: "oceania", name: "大洋洲" },
};

const manifest = JSON.parse(fs.readFileSync(`${SRC}/manifest.json`, "utf8"));
const catalog = JSON.parse(fs.readFileSync(`${SRC}/catalog.json`, "utf8"));
const contOf = new Map(catalog.countries.map((c) => [c.i, c.c]));

fs.mkdirSync(REGION_DIR, { recursive: true });
const groups = new Map();
for (const p of manifest.packs) {
  const cont = contOf.get(p.i) || "";
  const r = REGIONS[cont] || { key: "other", name: "其他" };
  const g = groups.get(r.key) || { ...r, packs: [], units: 0 };
  const doc = JSON.parse(fs.readFileSync(`${SRC}/${p.i}.json`, "utf8"));
  g.packs.push(doc);
  g.units += doc.units.length;
  groups.set(r.key, g);
}

const meta = [];
for (const g of [...groups.values()].sort((a, b) => a.key.localeCompare(b.key))) {
  const bundle = {
    format: "fangyu-admin2-region/1",
    region: g.key,
    name: g.name,
    generated: new Date().toISOString().slice(0, 10),
    countries: g.packs.length,
    units: g.units,
    packs: g.packs,
  };
  const file = path.join(REGION_DIR, `${g.key}.json`);
  fs.writeFileSync(file, JSON.stringify(bundle));
  const bytes = fs.statSync(file).size;
  meta.push({ key: g.key, name: g.name, countries: g.packs.length, units: g.units, bytes, file: `regions/${g.key}.json` });
  console.log(`${g.name}: ${g.packs.length} 国 / ${g.units} 单元 → ${file} (${(bytes / 1048576).toFixed(2)}MB)`);
}

const regionsDoc = {
  format: "fangyu-admin2-regions/1",
  generated: new Date().toISOString().slice(0, 10),
  source: "geoBoundaries gbOpen；逐国许可不同，多数 CC BY 4.0 / PDDL",
  regions: meta,
};
fs.writeFileSync(`${SRC}/regions.json`, JSON.stringify(regionsDoc, null, 1));

const total = meta.reduce((n, r) => n + r.bytes, 0);
const cards = meta
  .map(
    (r) => `    <article class="card">
      <h2>${r.name}</h2>
      <p class="meta">${r.countries} 国 · ${r.units.toLocaleString("zh-CN")} 个单元 · ${(r.bytes / 1048576).toFixed(1)}MB</p>
      <a class="btn" href="${r.file}" download>下载 ${r.name}数据包</a>
    </article>`
  )
  .join("\n");

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>方舆 · 外国二级区高清数据包</title>
<style>
  :root { --paper:#f9f6ee; --ink:#3d3a33; --line:#d8d1c2; --accent:#7f7666; }
  * { box-sizing: border-box; }
  body { margin:0; padding:48px 24px; background:var(--paper); color:var(--ink);
         font:15px/1.7 "Noto Serif SC", "Songti SC", serif; }
  main { max-width: 920px; margin: 0 auto; }
  h1 { font-size: 28px; letter-spacing: .08em; margin: 0 0 8px; }
  .lead { color:#6d675c; margin: 0 0 32px; }
  .grid { display:grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap:16px; }
  .card { border:1px solid var(--line); background:#fffdf7; padding:20px; border-radius:6px; }
  .card h2 { font-size:20px; margin:0 0 6px; }
  .meta { color:#7b7468; margin:0 0 16px; font-size:13px; }
  .btn { display:inline-block; padding:8px 14px; border:1px solid var(--accent); color:var(--ink);
         text-decoration:none; border-radius:4px; font-size:14px; }
  .btn:hover { background:var(--accent); color:#fff; }
  .note { margin-top:32px; padding:16px 18px; border-left:3px solid var(--accent);
          background:#f3eee2; color:#5f594e; font-size:13px; }
  code { font-family: ui-monospace, Consolas, monospace; background:#efe9dc; padding:1px 5px; border-radius:3px; }
</style>
</head>
<body>
<main>
  <h1>方舆 · 外国二级区高清数据包</h1>
  <p class="lead">按大洲下载，然后在方舆「设置 → 边界数据 → 外国二级区」里用「导入数据包」安装；也可以卸载。</p>
  <div class="grid">
${cards}
  </div>
  <p class="note">
    数据来源：geoBoundaries gbOpen（逐国许可不同，多数 CC BY 4.0 / PDDL）。<br>
    合计 ${meta.length} 个区域 / ${total > 0 ? (total / 1048576).toFixed(1) : 0}MB；文件格式 <code>fangyu-admin2-region/1</code>。<br>
    安装后写到插件旁 <code>user-admin2/</code>，不会覆盖内置文件；中国区级数据仍随插件内置。
  </p>
</main>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, "index.html"), html);
console.log(`区域元数据 → ${SRC}/regions.json`);
console.log(`下载页 → ${path.join(OUT, "index.html")}`);
