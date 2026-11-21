#!/usr/bin/env node
/** 方舆 Agent 索引查询（零依赖、只读、离线）。
 *
 *  用法：
 *    node tools/agent-query.mjs --stats
 *    node tools/agent-query.mjs --year 208
 *    node tools/agent-query.mjs --place 赤壁
 *    node tools/agent-query.mjs --year 208 --layer 三国战事
 *    node tools/agent-query.mjs --search 赤壁 --json
 *
 *  默认读库根目录下的 `方舆/agent/index.json`；可用 `--file <路径>` 覆盖。
 *  本工具只读这一份 JSON，不联网、不写文件、不访问笔记。
 */
import fs from "node:fs";
import path from "node:path";
import { normalizeAgentIndex, queryAgentIndex } from "./agent-lib.mjs";

const USAGE = `用法: node tools/agent-query.mjs [选项]

选项:
  --file <路径>     索引文件（默认 方舆/agent/index.json）
  --year <年>       只看这一年还在的标点 / 路线 / 故事
  --place <名字>    按标点名 / 笔记路径 / id 匹配，并列出经过它的路线
  --layer <图层>    只看该图层下的标点 / 路线
  --search <文字>   在名称、路径、故事文字里做包含匹配
  --limit <n>       每个列表最多返回 n 条；0 = 不限（默认 30）
  --json            输出 JSON
  --stats           只打印索引统计
  --help, -h        显示本帮助`;

const args = process.argv.slice(2);
let file = path.join("方舆", "agent", "index.json");
let json = false;
let stats = false;
const query = {};
let hasFilter = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--file") file = args[++i] ?? file;
  else if (a === "--year") {
    const raw = args[++i];
    const n = Number(raw);
    if (raw == null || raw === "" || !Number.isFinite(n)) {
      console.error(`--year 需要数字，收到：${raw ?? "空"}`);
      process.exit(2);
    }
    query.year = n;
    hasFilter = true;
  } else if (a === "--place") {
    query.place = args[++i] ?? "";
    hasFilter = true;
  } else if (a === "--layer") {
    query.layer = args[++i] ?? "";
    hasFilter = true;
  } else if (a === "--search") {
    query.search = args[++i] ?? "";
    hasFilter = true;
  } else if (a === "--limit") {
    const raw = args[++i];
    const n = Number(raw);
    if (raw == null || raw === "" || !Number.isFinite(n) || n < 0) {
      console.error(`--limit 需要非负数字，收到：${raw ?? "空"}`);
      process.exit(2);
    }
    query.limit = n;
  } else if (a === "--json") json = true;
  else if (a === "--stats") stats = true;
  else if (a === "--help" || a === "-h") {
    console.log(USAGE);
    process.exit(0);
  } else {
    console.error(`未知参数：${a}`);
    console.error(USAGE);
    process.exit(2);
  }
}

if (!fs.existsSync(file)) {
  console.error(`找不到 Agent 索引：${file}`);
  console.error("先在 Obsidian 执行「方舆：导出 Agent 索引（JSON）」，再运行本工具。");
  process.exit(2);
}

let index;
try {
  index = normalizeAgentIndex(JSON.parse(fs.readFileSync(file, "utf8")));
} catch (e) {
  console.error(`Agent 索引读不出来：${e.message}`);
  process.exit(2);
}

const fmtCounts = (c) => `${c.places} 点 / ${c.routes} 路线 / ${c.stories} 故事`;
const fmtCoord = (n) => String(Number(n.toFixed(4)));
const fmtRange = (from, to) => `${from == null ? "" : from}..${to == null ? "" : to}`;

function printStats() {
  console.log(`方舆 Agent 索引 v${index.version}`);
  console.log(`文件：${file}`);
  console.log(`生成：${index.generatedAt}；插件：${index.pluginVersion}`);
  console.log(`合计：${fmtCounts(index.counts)} / ${index.counts.layers} 图层`);
  if (index.activeStory) console.log(`当前故事：${index.activeStory.name}  · ${index.activeStory.note}`);
  if (index.layers.length) {
    console.log("图层：");
    for (const layer of index.layers) console.log(`  · ${layer.name}：${layer.places} 点 / ${layer.routes} 路线`);
  }
}

if (stats || (!hasFilter && !json)) {
  printStats();
  if (!hasFilter && !stats) console.log(`\n${USAGE}`);
  process.exit(0);
}

const result = queryAgentIndex(index, query);
if (query.place && result.totals.total === 0) {
  console.error(`没有匹配「${query.place}」的标点、路线或故事。`);
  process.exit(1);
}

if (json) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

const bits = [];
if (result.query.year != null) bits.push(`年 ${result.query.year}`);
if (query.place) bits.push(`地点「${query.place}」`);
if (query.layer) bits.push(`图层「${query.layer}」`);
if (query.search) bits.push(`关键词「${query.search}」`);
console.log(`索引：${file}`);
console.log(`查询：${bits.length ? bits.join("；") : "全部"}`);
console.log(`命中：${fmtCounts(result.totals)}${result.query.limit > 0 ? `（每类最多 ${result.query.limit} 条）` : ""}`);

if (result.places.length) {
  console.log("\n标点：");
  for (const p of result.places) {
    console.log(`  · ${p.name}  [${p.layer}]  ${fmtCoord(p.lat)}, ${fmtCoord(p.lng)}  ${fmtRange(p.from, p.to)}  · ${p.note}`);
  }
}
if (result.routes.length) {
  console.log("\n路线：");
  for (const r of result.routes) {
    const layer = r.layer ? `[${r.layer}]  ` : "";
    console.log(`  · ${r.name}  ${layer}${fmtRange(r.from, r.to)}  ${r.stops.length} 站  · ${r.note}`);
    if (r.stops.length) console.log(`      ${r.stops.map((s) => s.name).join(" → ")}`);
    for (const e of r.engagements ?? []) {
      const sides = e.sides.map((s) => `${s.name}${s.outcome ? `(${s.outcome})` : ""}`).join(" vs ");
      console.log(`      交战 ${e.clash}：${sides}`);
    }
  }
}
if (result.stories.length) {
  console.log("\n故事：");
  for (const s of result.stories) {
    const tb = s.timebase == null ? "" : `, 1秒=${s.timebase}年`;
    console.log(`  · ${s.name}  (${fmtRange(s.from, s.to)}${tb})  · ${s.note}`);
    console.log(`      文字 ${s.texts.length} 条；运镜 ${s.cameras.length} 段${s.inactive ? "；未激活包" : ""}`);
  }
}
if (!result.places.length && !result.routes.length && !result.stories.length) {
  console.log("\n没有命中。");
}
