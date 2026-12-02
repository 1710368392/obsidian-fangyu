// 迁移第 5 步：把图数据写成 `<库根>/方舆/earth.yaml`，并**逐字段读回校验**。
//
// 2026-11-11 改拍（docs/03-路线图.md §四、23 号方案 §3.3）：从隐藏 `.fangyu-data/`
// 改到**可见目录 + 非 md 扩展名**，绕开「隐藏目录 vault.on('modify') 是否触发待实测」；
// 备份放 `<库根>/.fangyu-data/备份/`（11-11 拍板：备份是后台的事，不进用户视野）。
// 主文件仍可见（要被 vault 监听）；备份只写不监听，运行时走 vault.adapter 即可。
//
// 数据源是**正在运行的插件索引**（CDP dump），不是拿脚本再解析一遍笔记——
// 再解析就会有两套解析器，而"两套各自理解同一份数据"正是这次要消灭的东西。
// 默认只预览（写 verify/earth.preview.yaml，目录不在时自动重建；该目录已归档、gitignore）；加 --apply 才写库根。
// 笔记侧那一行 `方舆: <id>` 属后续步骤，本脚本不碰笔记。
import { dump as yamlDump, load as yamlLoad } from "js-yaml";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { connect } = await import(pathToFileURL("D:/Code/Skills/obsidian-plugin-cdp-ui-verify/scripts/obsidian-cdp.mjs").href);

const VAULT = "D:/ObsidianWork/one";
const DATA_DIR = VAULT + "/方舆";
const BACKUP_DIR = VAULT + "/.fangyu-data/备份";
const APPLY = process.argv.includes("--apply");
const TODAY = new Date().toISOString().slice(0, 10);

// 文件头注释：2026-11-11 改成真话（原文写「改完插件会读回」，当时读侧根本没接线）。
// 运行时写侧（第二步守卫）整篇 dump 时必须照 withHeader() 保留这段头，别把注释冲掉。
const EARTH_HEADER = [
  "# 方舆 · 地球图数据（可手改；写回前会比对 mtime/哈希，冲突自动留底）",
  "# 位置：库内可见目录，扩展名 .yaml 不是 .md，Obsidian 不会把它当笔记。",
  "# 备份由插件在后台保留（最近 10 份、同一天只留最后一份），无需手动管理。",
  "# 状态：当前仍是迁移样本（插件读侧未接线）；以 fangyu-dev/docs/03-路线图.md 为准。",
].join("\n") + "\n";

/** 保留已有文件的头部注释；首次写入用 EARTH_HEADER。整篇 dump 会丢注释，所以必须走这里。 */
function withHeader(path, body) {
  try {
    const lines = [];
    for (const line of readFileSync(path, "utf-8").split("\n")) {
      if (!line.startsWith("#")) break;
      lines.push(line);
    }
    if (lines.length) return lines.join("\n") + "\n" + body;
  } catch {
    // 目标文件还不存在：用默认头
  }
  return EARTH_HEADER + body;
}

// ---- 1. 从运行中的索引取数 ---------------------------------------------------
const c = await connect({});
const raw = await c.evalRaw(`(() => {
  const p = app.plugins.plugins['fangyu'];
  const idx = p.index;
  const v = app.workspace.getLeavesOfType('fangyu-map-view')[0].view;
  const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  return JSON.stringify({
    places: idx.places.map(pl => {
      const g = v.layerOf(pl);
      const look = {};
      const st = pl.style || {};
      for (const k of ['color', 'shape', 'size', 'stroke', 'labelSize']) if (st[k] !== undefined && st[k] !== null) look[k] = st[k];
      if (pl.icon) look.icon = pl.icon;
      return {
        note: pl.path,
        name: pl.name ?? null,
        at: [num(pl.lng), num(pl.lat)],   // 数据层一律 WGS-84；渲染前再转 GCJ-02
        crs: pl.crs || 'wgs84',
        span: (pl.start == null && pl.end == null) ? null : [num(pl.start), num(pl.end)],
        where: pl.hierarchy || null,
        group: g ? g.name : null,
        weight: num(pl.weight) ?? 1,
        look: Object.keys(look).length ? look : null,
        tags: (pl.tags || []).length ? pl.tags : null,
        title: pl.title || null,
      };
    }),
    layers: (p.settings.layers || []).map(l => ({
      id: l.id, name: l.name, order: l.order ?? 0, match: l.filter || {},
      memberPaths: l.members || [], look: l.style || null, icon: l.icon || null,
      alpha: l.alpha ?? 1, hidden: !!l.hidden, locked: !!l.locked,
    })),
    routes: idx.routes.length,
  });
})()`);
c.close();

const src = JSON.parse(raw);

// ---- 2. 确定性短码 id（同一篇笔记永远得到同一个码）---------------------------
/** FNV-1a 32 位 → base36。不用随机：id 一漂，笔记里那一行就成孤儿 */
function shortId(path) {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return "p" + h.toString(36).padStart(7, "0").slice(-6);
}
const idOf = new Map();
const collisions = [];
for (const pl of src.places) {
  const id = shortId(pl.note);
  if (idOf.has(id)) collisions.push(`${id} ← ${pl.note} 与 ${idOf.get(id)}`);
  idOf.set(id, pl.note);
}
if (collisions.length) {
  console.error("短码撞了，必须先加长再落盘：\n  " + collisions.join("\n  "));
  process.exit(1);
}

// ---- 3. 组装配 --------------------------------------------------------------
const points = src.places.map((pl) => {
  const o = { id: shortId(pl.note), note: pl.note, at: pl.at, crs: pl.crs };
  if (pl.span) o.span = pl.span;
  if (pl.where) o.where = pl.where;
  if (pl.group) o.group = pl.group;
  if ((pl.weight ?? 1) !== 1) o.weight = pl.weight;
  if (pl.look) o.look = pl.look;
  if (pl.tags) o.tags = pl.tags;
  return o;
});
const groups = src.layers.map((l) => {
  const members = l.memberPaths.map((p) => {
    const hit = src.places.find((x) => x.note === p);
    return hit ? shortId(p) : null;
  });
  const dropped = l.memberPaths.length - members.filter(Boolean).length;
  const o = { id: l.id, name: l.name, order: l.order, match: l.match };
  if (members.length) o.members = members;
  if (l.look) o.look = l.look;
  if (l.icon) o.icon = l.icon;
  if ((l.alpha ?? 1) !== 1) o.alpha = l.alpha;
  if (l.hidden) o.hidden = true;
  if (l.locked) o.locked = true;
  if (dropped) o._droppedMembers = dropped; // 成员表里指向已删笔记的条目，读回校验要看得到
  return o;
});

const doc = {
  format: "fangyu-map/1",
  schema: 1,
  map: "earth",
  generated: new Date().toISOString(),
  // §八#5 拍的「删库 = 删图」提示落在 note 字段；顶部注释另有说明，见 EARTH_HEADER
  note: "方舆的全部图数据在这里。删库即删图，插件会在后台自动留底。笔记里只留一行 `方舆: <id>`。",
  points,
  groups,
  // 本轮不搬的两块：演出数据仍活在场景笔记里，路线仍活在路线册里（23 §八 与干跑结论）
  shows: [],
  routesInFile: false,
  routesCount: src.routes,
};
const yaml = withHeader(DATA_DIR + "/earth.yaml", yamlDump(doc, { lineWidth: 200, noRefs: true, quotingType: '"', flowLevel: 3 }));

// ---- 4. 落盘或预览 ----------------------------------------------------------
const outPath = APPLY ? DATA_DIR + "/earth.yaml" : "verify/earth.preview.yaml";
mkdirSync(APPLY ? BACKUP_DIR : "verify", { recursive: true });
writeFileSync(outPath, yaml);
if (APPLY) writeFileSync(BACKUP_DIR + "/earth-" + TODAY + ".yaml", yaml);
console.log(`${APPLY ? "已写" : "预览写到"} ${outPath}：points ${points.length} · groups ${groups.length} · ${(yaml.length / 1024).toFixed(1)} KB`);

// ---- 5. 逐字段读回校验 ------------------------------------------------------
const back = yamlLoad(yaml);
let bad = 0;
const say = (cond, msg) => {
  if (!cond) {
    bad++;
    console.log("  ✗ " + msg);
  }
};
say(back.format === "fangyu-map/1" && back.schema === 1, "format/schema 读不回原值");
say(back.points.length === src.places.length, `points 数量 ${back.points.length} ≠ ${src.places.length}`);
for (const p of back.points) {
  const s = src.places.find((x) => x.note === p.note);
  say(!!s, `读回来的点找不到源：${p.note}`);
  if (!s) continue;
  say(s.at[0] === p.at[0] && s.at[1] === p.at[1], `${p.note} 坐标读回不一致 ${p.at} vs ${s.at}`);
  say(JSON.stringify(s.span ?? null) === JSON.stringify(p.span ?? null), `${p.note} span 读回不一致`);
  // 字段级校验（docs/03 §3.1）：读回一致不代表值合法，跨度倒置必须拦下
  const segs = Array.isArray(p.span) && Array.isArray(p.span[0]) ? p.span : Array.isArray(p.span) ? [p.span] : [];
  for (const seg of segs) {
    const [a, b] = seg;
    say(!(typeof a === "number" && typeof b === "number" && a > b), `${p.note} 跨度倒置 ${a} > ${b}`);
  }
  say(s.group === (p.group ?? null) || (s.group == null && p.group == null), `${p.note} group 读回不一致`);
  say((s.weight ?? 1) === (p.weight ?? 1), `${p.note} weight 读回不一致`);
  say(JSON.stringify(s.look ?? null) === JSON.stringify(p.look ?? null), `${p.note} look 读回不一致`);
  say(/^p[0-9a-z]{6}$/.test(p.id), `${p.note} 的 id 不像短码：${p.id}`);
  say(p.id === shortId(p.note), `${p.note} 的 id 不是由路径确定性派生（会漂）`);
}
for (const g of back.groups) {
  const s = src.layers.find((x) => x.id === g.id);
  say(!!s, `组找不到源：${g.id}`);
  if (!s) continue;
  const want = s.memberPaths.map(shortId).filter((x) => back.points.some((p) => p.id === x));
  say(JSON.stringify(want) === JSON.stringify(g.members ?? []), `组 ${g.name} 成员 id 表读回不一致`);
  say(JSON.stringify(s.look ?? null) === JSON.stringify(g.look ?? null), `组 ${g.name} look 读回不一致`);
}
const droppedTotal = groups.reduce((n, g) => n + (g._droppedMembers || 0), 0);
console.log(`读回校验：${bad === 0 ? "全部一致" : bad + " 项不一致"}；成员表里指向已不存在笔记的条目 ${droppedTotal} 条（保留原样，不静默丢）`);
if (APPLY && bad === 0) {
  copyFileSync(outPath, BACKUP_DIR + "/earth-verified-" + TODAY + ".yaml");
  console.log("已另存一份校验通过的快照，下一步（写笔记那一行 id）以此为对照。");
}
process.exit(bad ? 1 : 0);
