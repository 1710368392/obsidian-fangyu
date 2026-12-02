// 迁移第 4 步（修数据）：把被探针拖坏的 `存在` 按**内置包原值**还原。
//
// 为什么不手工编年代：`data/presets/三国.fangyu/` 里每个点都带着建包时的 `存在`，
// 库内那批笔记就是从它导入的——原值是可查的，不是猜的。
// 默认只出对照表；加 --apply 才写盘（写之前请确认 .fangyu-backup/ 已经做好）。
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const VAULT = "D:/ObsidianWork/one";
const SCENE = join(VAULT, "地图场景/三国");
const PRESET = "D:/ObsidianWork/fangyu-dev/data/presets/三国.fangyu";
const APPLY = process.argv.includes("--apply");

const walk = (dir) => {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
};

/** 读 `存在:` 那一行：支持 `200..200`、`261..275-03`、单值、`年` 后缀 */
const readSpan = (text) => {
  const m = /^存在:\s*(.+)$/m.exec(text);
  if (!m) return null;
  return m[1].trim();
};
/** `208` / `208-03` / `-151-02..398-01` → 十进制年。
 *  先按 `..` 切两侧再各解析「年-月」：早先用全局数字匹配，`-151-02` 会被读成
 *  -151 与 -2，跨度算错——邓艾那篇（跨 549 年）就是这么从网眼里漏掉的。 */
const side = (t) => {
  const m = /^\s*(-?\d{1,4})(?:-(\d{1,2}))?\s*$/.exec(t || "");
  if (!m) return null;
  const y = Number(m[1]);
  const mo = m[2] ? Number(m[2]) : 0;
  return y + (mo > 0 ? (mo - 1) / 12 : 0);
};
const parse = (raw) => {
  const parts = String(raw).split("..");
  const a = side(parts[0]);
  const b = parts.length > 1 ? side(parts[1]) : a;
  return a == null || b == null ? null : [a, b];
};
/** 库内文件名带序号前缀（06-官渡之战.md），建包不带；两边都再去掉一次前缀 */
const key = (name) => name.replace(/\.md$/, "").replace(/^\d+[-_.]\s*/, "");

const presetBy = new Map();
for (const f of walk(PRESET)) {
  const text = readFileSync(f, "utf8");
  presetBy.set(key(f.split(/[\\/]/).pop()), { file: f, span: readSpan(text) });
}

const rows = [];
for (const f of walk(SCENE)) {
  const text = readFileSync(f, "utf8");
  const cur = readSpan(text);
  if (!cur) continue;
  const cs = parse(cur);
  if (!cs) continue;
  const d = cs[1] - cs[0];
  // 坏签名：拖拽按 14 天步进，经时间基换算成约 14.2 年；整条平移的会跨几百年
  const bad = (d >= 13.9 && d <= 14.5) || d > 200;
  if (!bad) continue;
  const k = key(f.split(/[\\/]/).pop());
  const pre = presetBy.get(k);
  rows.push({ file: f, cur, d, pre: pre ? pre.span : null, preFile: pre ? pre.file.replace(PRESET + "/", "") : null, text });
}

console.log(`# 修数据对照表（${APPLY ? "已写盘" : "预演，未写盘"}）\n`);
console.log("| 库内笔记 | 现在 | 建包原值 | 判 |");
console.log("|---|---|---|---|");
let changed = 0;
for (const r of rows) {
  const verdict = r.pre == null ? "建包里没有同名点 → 交人工判" : r.pre === r.cur ? "两边一致（不是拖坏的）" : "还原成建包原值";
  console.log(`| ${r.file.replace(VAULT + "/", "")} | \`${r.cur}\`（跨 ${r.d.toFixed(1)} 年） | \`${r.pre}\` | ${verdict} |`);
  if (r.pre != null && r.pre !== r.cur) {
    changed++;
    if (APPLY) {
      const next = r.text.replace(/^存在:\s*.+$/m, `存在: ${r.pre}`);
      if (next === r.text) {
        console.log(`  ✗ 没找到可替换的行，跳过 ${r.file}`);
        changed--;
        continue;
      }
      writeFileSync(r.file, next);
      const after = readSpan(readFileSync(r.file, "utf8"));
      console.log(`  → 写回并读回：${after === r.pre ? "OK" : "✗ 读回不一致 " + after}`);
      if (after !== r.pre) process.exitCode = 1;
    }
  }
}
// 全量对照：与建包不一致、但**不像拖坏**的（可能是用户自己改的年代）——只列不改
const drift = [];
for (const f of walk(SCENE)) {
  const text = readFileSync(f, "utf8");
  const cur = readSpan(text);
  if (!cur || rows.some((r) => r.file === f)) continue;
  const pre = presetBy.get(key(f.split(/[\\/]/).pop()));
  if (!pre || pre.span == null || pre.span === cur) continue;
  drift.push(`| ${f.replace(VAULT + "/", "")} | \`${cur}\` | \`${pre.span}\` |`);
}
if (drift.length) {
  console.log("\n## 与建包不一致、但不像拖坏的（只列不改，交人工判）\n");
  console.log("| 库内笔记 | 现在 | 建包原值 |\n|---|---|---|");
  console.log(drift.join("\n"));
}
console.log(`\n共 ${rows.length} 篇命中坏签名，其中 ${changed} 篇${APPLY ? "已" : "可"}还原；另有 ${drift.length} 篇与建包不同但不自动改。`);
if (!APPLY) console.log("（确认这张表之后再跑 `node tools/migrate-fix-spans.mjs --apply`）");
