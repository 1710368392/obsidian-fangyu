// 历史包构建期差异工具：对比相邻关键帧，按 feature id 输出增/删/改。
// 只读，不写任何文件。用法：
//   node tools/history-diff.mjs                       # 默认看 data/history/china.json + world.json
//   node tools/history-diff.mjs data/history/china.json
//   node tools/history-diff.mjs --json data/history/china.json
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const files = args.filter((a) => !a.startsWith("--"));
if (!files.length) files.push("data/history/china.json", "data/history/world.json");

function sameRings(a, b) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i];
    const rb = b[i];
    if (ra.length !== rb.length) return false;
    for (let j = 0; j < ra.length; j++) if (ra[j] !== rb[j]) return false;
  }
  return true;
}

function diff(prev, next) {
  const prevById = new Map(prev.features.map((f) => [f.id, f]));
  const nextById = new Map(next.features.map((f) => [f.id, f]));
  const added = next.features.filter((f) => !prevById.has(f.id)).map((f) => f.id);
  const removed = prev.features.filter((f) => !nextById.has(f.id)).map((f) => f.id);
  const changed = prev.features
    .filter((f) => {
      const n = nextById.get(f.id);
      return n ? !sameRings(f.rings, n.rings) : false;
    })
    .map((f) => f.id);
  return { added, removed, changed };
}

const reports = [];
for (const file of files) {
  if (!fs.existsSync(file)) {
    console.error(`找不到 ${file}`);
    process.exit(1);
  }
  const pack = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(pack.keyframes) || pack.keyframes.length < 2) {
    console.error(`${file} 不是可用的历史包（缺少关键帧）`);
    process.exit(1);
  }
  const rows = [];
  for (let i = 1; i < pack.keyframes.length; i++) {
    const prev = pack.keyframes[i - 1];
    const next = pack.keyframes[i];
    const d = diff(prev, next);
    const total = d.added.length + d.removed.length + d.changed.length;
    rows.push({ from: prev.year, to: next.year, label: next.label, total, ...d });
  }
  reports.push({ file, id: pack.id, frames: pack.keyframes.length, rows });
}

if (asJson) {
  console.log(JSON.stringify(reports, null, 2));
  process.exit(0);
}

for (const r of reports) {
  console.log(`\n== ${r.file}  (${r.id}, ${r.frames} 帧)`);
  for (const row of r.rows) {
    const tag = row.total === 0 ? "无变化" : `+${row.added.length} -${row.removed.length} ~${row.changed.length}`;
    console.log(`${String(row.from).padStart(6)} → ${String(row.to).padStart(6)}  ${tag}  ${row.label || ""}`);
    if (row.added.length) console.log(`  新增: ${row.added.join(", ")}`);
    if (row.removed.length) console.log(`  消失: ${row.removed.join(", ")}`);
    if (row.changed.length) console.log(`  变形: ${row.changed.join(", ")}`);
  }
}
