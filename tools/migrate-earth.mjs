// 迁移第 5 步：把图数据写成 `<库根>/.fangyu-data/earth.yaml`，并**逐字段读回校验**。
//
// 数据源是**正在运行的插件索引**（CDP dump），不是拿脚本再解析一遍笔记——
// 再解析就会有两套解析器，而"两套各自理解同一份数据"正是这次要消灭的东西。
// 默认只预览（写 verify/earth.preview.yaml，目录不在时自动重建；该目录已归档、gitignore）；加 --apply 才写库根。
// 笔记侧那一行 `方舆: <id>` 是第 6 步，本脚本不碰笔记。
import { dump as yamlDump, load as yamlLoad } from "js-yaml";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const { connect } = await import(pathToFileURL("D:/Code/Skills/obsidian-plugin-cdp-ui-verify/scripts/obsidian-cdp.mjs").href);

const VAULT = "D:/Obsidian/one";
const DATA_DIR = VAULT + "/.fangyu-data";
const APPLY = process.argv.includes("--apply");
const TODAY = new Date().toISOString().slice(0, 10);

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
        at: [num(pl.gLng), num(pl.gLat)],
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
  // 顶部注释就是 §八#5 拍的那句提示的落点：删库 = 删图
  note: "方舆的全部图数据在这里。删库即删图，快照在 snapshots/。笔记里只留一行 `方舆: <id>`。",
  points,
  groups,
  // 本轮不搬的两块：演出数据仍活在场景笔记里，路线仍活在路线册里（23 §八 与干跑结论）
  shows: [],
  routesInFile: false,
  routesCount: src.routes,
};
const yaml = "# 方舆 · 地球图数据（由 tools/migrate-earth.mjs 生成，可手改，改完插件会读回）\n" + yamlDump(doc, { lineWidth: 200, noRefs: true, quotingType: '"', flowLevel: 3 });

// ---- 4. 落盘或预览 ----------------------------------------------------------
const outPath = APPLY ? DATA_DIR + "/earth.yaml" : "verify/earth.preview.yaml";
mkdirSync(APPLY ? DATA_DIR + "/snapshots" : "verify", { recursive: true });
writeFileSync(outPath, yaml);
if (APPLY) writeFileSync(DATA_DIR + "/snapshots/earth-" + TODAY + ".yaml", yaml);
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
  copyFileSync(outPath, DATA_DIR + "/snapshots/earth-verified-" + TODAY + ".yaml");
  console.log("已另存一份校验通过的快照，第 6 步（写笔记那一行 id）以此为对照。");
}
process.exit(bad ? 1 : 0);
