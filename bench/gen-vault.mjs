#!/usr/bin/env node
/** 性能基准用的合成库生成器（只写库外目录，绝不碰主库）。
 *
 *  用法：
 *    node bench/gen-vault.mjs --dir <临时库目录> --places 10000 --routes 50
 *
 *  产物结构（全部在 <临时库目录> 下）：
 *    图志/点位/组01.md ...      每篇 500 个地点，`地点:` 列表；10 个分组（多层）
 *    图志/路线/路线01.md ...    M 条路线：流动 / 站点标记 / 逐段样式
 *    图志/故事.md               `类型: 故事`，`轨道:` 引用点位与路线（供演出台谱面）
 *    .obsidian/plugins/fangyu/  从仓库根拷 main.js + styles.css + 基准 data.json
 *
 *  坐标分布：4 个聚合密集区（每区约 10% 的点，间距 0.01°）+ 其余撒在全国范围，
 *  用来同时压「聚合/去重」与「满屏绘制」两条路径。
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PER_NOTE = 500;
const LAYERS = 10;

/** 4 个聚合密集区中心（纬度, 经度） */
const CLUSTERS = [
  [39.9, 116.4],
  [31.2, 121.5],
  [23.1, 113.3],
  [30.6, 104.1],
];

const pad = (n, w = 5) => String(n).padStart(w, "0");

function coordOf(i, n) {
  const dense = n >= 40 && i % 10 === 0; // 约 10% 落到密集区
  if (dense) {
    const c = CLUSTERS[(i / 10) % CLUSTERS.length];
    const ring = Math.floor(i / 40) % 8;
    const ang = ((i * 7) % 360) * (Math.PI / 180);
    const r = 0.002 + ring * 0.012;
    return [c[0] + Math.sin(ang) * r, c[1] + Math.cos(ang) * r];
  }
  // 撒在全国：用两条互质模数铺开，避免同篇笔记的点排成一条直线
  const lat = 18 + ((i * 37) % 3500) / 100;
  const lng = 75 + ((i * 61) % 6000) / 100;
  return [lat, lng];
}

function placeNote(noteIdx, count, firstGlobal) {
  const layer = `层${pad((noteIdx % LAYERS) + 1, 2)}`;
  const lines = [
    "---",
    "类型: 地点",
    `分组: ${layer}`,
    "层级: 省",
    "存在: 1000..1100",
    "tags:",
    "  - 基准",
    "地点:",
  ];
  for (let k = 0; k < count; k++) {
    const g = firstGlobal + k;
    const [lat, lng] = coordOf(g, 10000);
    lines.push(`  - 基准点-${pad(g)} | ${lat.toFixed(4)},${lng.toFixed(4)} | 1000..1100 | 省`);
  }
  lines.push("---", "", `# ${layer} 组 ${noteIdx + 1}`, "");
  return { layer, body: lines.join("\n") };
}

/** 逐段样式：交替的线型/颜色/线宽，逼出 segStyles 解析与逐段绘制 */
function segStyles(segCount) {
  const out = ["线段样式:"];
  for (let i = 0; i < segCount; i++) {
    out.push(`  - 线型: ${i % 3 === 0 ? "虚线" : i % 3 === 1 ? "点线" : "实线"}`);
    out.push(`    color: ${i % 2 ? '"#c0392b"' : '"#2c6e9b"'}`);
    out.push(`    线宽: ${i % 4 === 0 ? 2.4 : 1.4}`);
    if (i % 5 === 0) out.push("    flow: 1.4");
  }
  return out;
}

function routeNote(i, stops, layer) {
  const flow = i % 5 === 0;           // 1/5 带流动
  const stopMarks = i % 7 !== 0;      // 大多数带站点标记
  const lines = [
    "---",
    "类型: 路线",
    `路线: 基准路线 ${pad(i + 1, 3)}`,
    `挂靠: ${layer}`,
    flow ? "流动: 1.2" : "流动: 0",
    `站点标记: ${stopMarks}`,
    `线型: ${i % 2 ? "虚线" : "实线"}`,
    "曲线: 0.2",
    "线宽: 1.8",
    "停靠:",
  ];
  for (const s of stops) lines.push(`  - 基准点-${pad(s)} | ${1000 + (s % 50)}`);
  lines.push(...segStyles(Math.max(1, stops.length - 1)));
  lines.push("---", "", `# 基准路线 ${i + 1}`, "");
  return lines.join("\n");
}

function storyNote(noteCount, routeCount, lanes = 8) {
  const keys = [];
  for (let l = 0; l < lanes; l++) {
    const lane = [];
    for (let k = 0; k < 30; k++) {
      const note = (l * 30 + k) % noteCount;
      const idx = k % PER_NOTE;
      lane.push(`p:图志/点位/组${pad(note + 1, 2)}.md#${idx}`);
    }
    if (l < routeCount) lane.push(`r:图志/路线/路线${pad(l + 1, 2)}.md`);
    keys.push(`  - [${lane.join(", ")}]`);
  }
  return [
    "---",
    "类型: 故事",
    "名称: 基准演出",
    "存在: 1000..1100",
    "范围: 图志",
    "轨道:",
    ...keys,
    "---",
    "",
    "# 基准演出",
    "",
    "合成基准库的演出谱面。",
    "",
  ].join("\n");
}

const SETTINGS = {
  schemaV1: false,
  showTracks: false,
  // 默认不进故事态：接管态下画面只留谱面里的 ~120 个点，量不到「满屏 2 万点」。
  // 探针会在量完无接管的一组之后，自己 switchScope 进故事态再补一组「接管态」数据。
  activeScene: "",
  browseScope: "",
  basemapMode: "outline",
  tileStyle: "8",
  center: { lng: 105, lat: 35 },
  zoom: 4.2,
  placeLabels: true,
  outlineLabels: true,
  layers: [],
  showOrder: {},
  firstRunTourSeen: true,
  presetIntroSeen: true,
  termHintSeen: true,
  diagTrace: "off",
  defaultLayer: "基准",
  markerIcons: true,
  markerFeedback: "subtle",
};

export function generateVault(dir, opts = {}) {
  const places = opts.places ?? 1000;
  const routes = opts.routes ?? 50;
  const root = path.resolve(dir);

  // 只重建笔记内容；`.obsidian` 留着（窗口可能正开着这个库，删配置会把它弄懵）
  mkdirSync(root, { recursive: true });
  rmSync(path.join(root, "图志"), { recursive: true, force: true });
  mkdirSync(path.join(root, "图志/点位"), { recursive: true });
  mkdirSync(path.join(root, "图志/路线"), { recursive: true });

  const noteCount = Math.max(1, Math.ceil(places / PER_NOTE));
  for (let i = 0; i < noteCount; i++) {
    const first = i * PER_NOTE;
    const count = Math.min(PER_NOTE, places - first);
    if (count <= 0) break;
    const { layer, body } = placeNote(i, count, first);
    // 每篇笔记落在不同的层，跨笔记形成 10 个分组
    writeFileSync(path.join(root, `图志/点位/组${pad(i + 1, 2)}.md`), body, "utf8");
  }

  // 路线：每站取一个不同分组的点，跨区域画长线；站数 10..18
  for (let i = 0; i < routes; i++) {
    const n = 10 + (i % 9);
    const stops = [];
    for (let k = 0; k < n; k++) {
      stops.push(((i * 97 + k * 211) % places));
    }
    const layer = `层${pad((i % LAYERS) + 1, 2)}`;
    writeFileSync(path.join(root, `图志/路线/路线${pad(i + 1, 2)}.md`), routeNote(i, stops, layer), "utf8");
  }

  writeFileSync(path.join(root, "图志/故事.md"), storyNote(noteCount, routes), "utf8");

  // 插件：拷贝仓库产物 + 基准设置；community-plugins.json 直接启用（首开仍需信任）
  const pluginDir = path.join(root, ".obsidian/plugins/fangyu");
  mkdirSync(pluginDir, { recursive: true });
  for (const f of ["main.js", "styles.css", "manifest.json"]) {
    const src = path.join(ROOT, f);
    if (!existsSync(src)) throw new Error(`缺少 ${f}：先跑 npm run build`);
    cpSync(src, path.join(pluginDir, f));
  }
  writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify(SETTINGS, null, 2), "utf8");
  writeFileSync(path.join(root, ".obsidian/community-plugins.json"), JSON.stringify(["fangyu"]), "utf8");

  return { root, places, routes, noteCount };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const get = (k, d) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 ? args[i + 1] : d;
  };
  const dir = get("dir");
  if (!dir) {
    console.error("用法：node bench/gen-vault.mjs --dir <临时库目录> --places 10000 --routes 50");
    process.exit(1);
  }
  const r = generateVault(dir, { places: Number(get("places", 1000)), routes: Number(get("routes", 50)) });
  console.log(`已生成 ${r.root}：${r.places} 地点 / ${r.noteCount} 篇点位笔记 / ${r.routes} 条路线`);
}
