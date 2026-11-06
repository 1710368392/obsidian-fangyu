// 把「壳笔记」上的标点标记搬到它正文里引用的那篇真实笔记上。
//
// 壳笔记 = 带标点字段、正文几乎只有一个 [[链接]] / ![[嵌入]] 的笔记。
// 这个脚本只读扫描；--apply 只在你给的目录（演习用的临时库）里写，不碰主库。
//
// 用法：
//   node tools/migrate_shell_places.mjs scan  "<vault>"
//   node tools/migrate_shell_places.mjs apply "<vault>" ["<report.json>"]
//   node tools/migrate_shell_places.mjs verify "<vault>" ["<report.json>"]
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const mode = args[0];
const root = args[1];
const reportPath = args[2];
/** 当前图志范围前缀（例如「地图场景/三国」）；给了就检查目标是否在范围内 */
const scopePrefix = (args[3] ?? "").replace(/\/+$/, "");
if (!mode || !root) {
  console.error("用法: scan|apply|verify <vault> [report.json] [scopePrefix]");
  process.exit(2);
}

const MOVE_KEYS = [
  "坐标", "经纬度", "coordinates", "coordinate", "location", "geo",
  "世界", "world", "位置", "pos", "position",
  "地点", "多处", "places", "locations", "sites",
  "图层", "分组", "group", "类别", "layer", "category",
  "层级", "归属", "hierarchy", "region",
  "存在", "存续", "existed", "period", "年代",
  "图标", "icon",
  "权重", "weight",
  "坐标系", "crs", "coord_system",
  "类型", "type", "kind",
];
const LIST_KEYS = ["地点", "多处", "places", "locations", "sites"];
const POS_KEYS = ["坐标", "经纬度", "coordinates", "coordinate", "location", "geo", "位置", "pos", "position", "世界", "world"];
const TYPE_KEYS = ["类型", "type", "kind"];

const esc = (k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const reKey = (keys) => new RegExp(`^(?:${keys.map(esc).join("|")})\\s*[:：]`);
const eolOf = (raw) => (raw.includes("\r\n") ? "\r\n" : "\n");

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    // 隐藏目录（.obsidian / .trash / .fangyu-backup …）不是正文数据，不参与迁移
    if (ent.name.startsWith(".") || ent.name === "node_modules") continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.toLowerCase().endsWith(".md")) out.push(p);
  }
  return out;
}

function splitFm(raw) {
  const lines = raw.split(/\r?\n/);
  if (!/^---\s*$/.test(lines[0] ?? "")) return { lines, start: -1, end: -1, fm: "", body: raw };
  for (let i = 1; i < lines.length; i++) {
    if (/^---\s*$/.test(lines[i])) {
      return { lines, start: 1, end: i, fm: lines.slice(1, i).join("\n"), body: lines.slice(i + 1).join("\n") };
    }
  }
  return { lines, start: -1, end: -1, fm: "", body: raw };
}

/** 顶层键 → 它的原始行范围（列表块整段一起算） */
function topKeyBlocks(lines, start, end) {
  const blocks = [];
  for (let i = start; i < end; i++) {
    const m = /^([^\s#\-][^:：]*?)\s*[:：]/.exec(lines[i]);
    if (!m) continue;
    const key = m[1].trim();
    if (reKey([key]).test(lines[i]) === false) continue;
    let j = i + 1;
    while (j < end) {
      const l = lines[j];
      if (!l.trim()) { j++; continue; }
      if (/^\s/.test(l) || /^-\s/.test(l)) { j++; continue; }
      break;
    }
    blocks.push({ key, from: i, to: j - 1 });
    i = j - 1;
  }
  return blocks;
}

function linksIn(body) {
  const embeds = [...body.matchAll(/!\[\[([^\]\n|#]+)(?:[|#][^\]\n]*)?\]\]/g)].map((m) => m[1].trim());
  const plain = [...body.matchAll(/(?<![!])\[\[([^\]\n|#]+)(?:[|#][^\]\n]*)?\]\]/g)].map((m) => m[1].trim());
  return { embeds, plain };
}

/** `预览:` 在旧壳里也可能直接写真实笔记名（新模型已不再写这个键）。
 *  只认「像一个笔记名」的值，明确是显示模式的（悬停/常显/关…）不算。 */
const PREVIEW_MODES = new Set(["悬停", "常显", "关", "", "hover", "always", "off"]);
function previewTarget(fm) {
  for (const line of fm.split(/\r?\n/)) {
    const m = /^(?:预览|preview)\s*[:：]\s*(.+)$/i.exec(line.trim());
    if (!m) continue;
    const v = m[1].trim().replace(/^["']|["']$/g, "");
    const link = /\[\[([^\]|#]+)(?:[|#][^\]\n]*)?\]\]/.exec(v);
    if (link) return link[1].trim();
    if (!PREVIEW_MODES.has(v)) return v;
  }
  return null;
}

function isShellBody(body) {
  // 去掉空白与非链接文字（允许一句说明），正文实质只有链接即视为壳
  const withoutLinks = body
    .replace(/!\[\[[^\]\n]*\]\]/g, "")
    .replace(/\[\[[^\]\n]*\]\]/g, "")
    .replace(/[#>*`\-\s]/g, "");
  return withoutLinks.length <= 24;
}

function markerKeys(fm) {
  const keys = new Set();
  const lines = fm.split(/\r?\n/);
  for (const l of lines) {
    const m = /^([^\s#\-][^:：]*?)\s*[:：]/.exec(l);
    if (!m) continue;
    const k = m[1].trim();
    if (MOVE_KEYS.includes(k)) keys.add(k);
  }
  return [...keys];
}

function conflictKeys(fm) {
  const keys = markerKeys(fm);
  return keys.filter((k) => !TYPE_KEYS.includes(k));
}

function titleOf(file) {
  return path.basename(file, ".md");
}

function buildReport(vault) {
  const files = walk(vault);
  const byBase = new Map();
  for (const f of files) {
    const b = titleOf(f).normalize("NFC");
    if (!byBase.has(b)) byBase.set(b, []);
    byBase.get(b).push(f);
  }
  const entries = [];
  for (const f of files) {
    const raw = fs.readFileSync(f, "utf8");
    const { fm, body } = splitFm(raw);
    if (!fm) continue;
    const keys = markerKeys(fm);
    if (!keys.length) continue;
    const { embeds, plain } = linksIn(body);
    if (!isShellBody(body)) continue;
    let targets = [...new Set([...embeds, ...plain])];
    let targetSource = "正文链接";
    if (!targets.length) {
      const pv = previewTarget(fm);
      if (!pv) continue; // 正文没链接、预览也没指向笔记 = 普通标点笔记，不是壳
      targets = [pv];
      targetSource = "预览:";
    }
    let target = null;
    let conflicts = [];
    let note = "";
    let status = "ok";
    if (targets.length > 1) { status = "ambiguous"; note = `正文有 ${targets.length} 个不同链接：${targets.join(" / ")}`; }
    else {
      const name = targets[0].split("/").pop().replace(/\.md$/i, "");
      const hits = byBase.get(name.normalize("NFC")) ?? [];
      if (hits.length === 0) { status = "missing-target"; note = `找不到笔记「${name}」`; }
      else if (hits.length > 1) { status = "ambiguous-target"; note = `「${name}」有 ${hits.length} 篇同名笔记`; }
      else {
        target = hits[0];
        if (path.resolve(target) === path.resolve(f)) { status = "self"; note = "链接指向自己"; target = null; }
        else {
          const rel = path.relative(vault, target).replace(/\\/g, "/");
          const outside = scopePrefix ? !rel.startsWith(scopePrefix + "/") : false;
          const tfm = splitFm(fs.readFileSync(target, "utf8")).fm;
          conflicts = conflictKeys(tfm);
          if (conflicts.length) { status = "conflict"; note = `目标已有：${conflicts.join(" / ")}`; }
          if (outside) {
            status = conflicts.length ? "conflict+outside-scope" : "outside-scope";
            note = `${note ? note + "；" : ""}目标不在当前图志范围（${scopePrefix}）内，搬过去也不会出现在这张图上`;
          }
        }
      }
    }
    entries.push({
      shell: path.relative(vault, f).replace(/\\/g, "/"),
      target: target ? path.relative(vault, target).replace(/\\/g, "/") : null,
      targetSource,
      keys,
      conflicts,
      status,
      note,
    });
  }
  return { vault, scanned: files.length, entries };
}

function applyEntry(vault, e) {
  const shellPath = path.join(vault, e.shell);
  const targetPath = path.join(vault, e.target);
  const shellRaw = fs.readFileSync(shellPath, "utf8");
  const targetRaw = fs.readFileSync(targetPath, "utf8");
  const sh = splitFm(shellRaw);
  const tg = splitFm(targetRaw);
  if (sh.start < 0) return { ...e, applied: false, why: "壳没有 frontmatter" };

  // 搬：把壳上这些键的原始行（含列表块）搬进目标 frontmatter 末尾
  const blocks = topKeyBlocks(sh.lines, sh.start, sh.end).filter((b) => e.keys.includes(b.key));
  const tgKeys = new Set(
    tg.start < 0 ? [] : topKeyBlocks(tg.lines, tg.start, tg.end).map((b) => b.key)
  );
  const append = [];
  for (const b of blocks) {
    if (tgKeys.has(b.key)) continue;
    append.push(...sh.lines.slice(b.from, b.to + 1));
  }
  if (!append.length) return { ...e, applied: false, why: "没有可搬的键" };

  // 目标：没有 frontmatter 就新建一个；有就插在结尾 --- 之前
  const tgOut = tg.start < 0
    ? ["---", ...append, "---", "", ...tg.lines]
    : [...tg.lines.slice(0, tg.end), ...append, ...tg.lines.slice(tg.end)];
  fs.writeFileSync(targetPath, tgOut.join(eolOf(targetRaw)), "utf8");

  // 壳：剥掉全部标点标记（含 预览），正文不动
  fs.writeFileSync(shellPath, stripShell(shellRaw), "utf8");
  return { ...e, applied: true, movedKeys: append.map((l) => l.split(/[:：]/)[0].trim()) };
}

function stripShell(raw) {
  const sh = splitFm(raw);
  if (sh.start < 0) return raw;
  const nl = eolOf(raw);
  const out = [];
  for (let i = 0; i < sh.lines.length; i++) {
    if (i === 0 || i >= sh.end) { out.push(sh.lines[i]); continue; }
    const line = sh.lines[i];
    const m = /^([^\s#\-][^:：]*?)\s*[:：]/.exec(line);
    const key = m?.[1]?.trim();
    if (key && (MOVE_KEYS.includes(key) || key === "预览" || key === "预览层级" || key === "preview" || key === "previewTier")) {
      // 列表块整段跳过
      if (LIST_KEYS.includes(key)) {
        while (i + 1 < sh.end && (/^\s/.test(sh.lines[i + 1]) || /^-\s/.test(sh.lines[i + 1]))) i++;
      }
      continue;
    }
    if (TYPE_KEYS.includes(key) && /(地点|事件)/.test(line)) continue;
    out.push(line);
  }
  // frontmatter 被摘空 → 整块去掉，留成普通笔记（不留一对空 ---）
  const tailStart = out.length - (sh.lines.length - sh.end);
  const fmBody = out.slice(sh.start, tailStart);
  if (fmBody.every((l) => !l.trim())) {
    out.splice(0, tailStart + 1); // 开头 --- + 空键 + 结尾 ---
    while (out.length && !out[0].trim()) out.shift();
  }
  return out.join(nl);
}

const report = buildReport(root);
if (mode === "scan" || mode === "apply" || mode === "verify") {
  fs.writeFileSync(reportPath ?? path.join(root, "..", "shell-migration-report.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
}
if (mode === "apply") {
  const results = [];
  // 「ok」才动；冲突 / 歧义 / 找不到目标一律只报不改
  for (const e of report.entries) {
    if (e.status !== "ok") { results.push({ ...e, applied: false, why: `跳过（${e.status}）` }); continue; }
    results.push(applyEntry(root, e));
  }
  fs.writeFileSync(
    reportPath ?? path.join(root, "..", "shell-migration-report.json"),
    JSON.stringify({ ...report, apply: results }, null, 2) + "\n",
    "utf8"
  );
}
const summary = {
  scanned: report.scanned,
  candidates: report.entries.length,
  ok: report.entries.filter((e) => e.status === "ok").length,
  conflict: report.entries.filter((e) => e.status === "conflict" || e.status === "conflict+outside-scope").length,
  outsideScope: report.entries.filter((e) => e.status === "outside-scope" || e.status === "conflict+outside-scope").length,
  ambiguous: report.entries.filter((e) => e.status === "ambiguous" || e.status === "ambiguous-target").length,
  missing: report.entries.filter((e) => e.status === "missing-target").length,
  noLink: report.entries.filter((e) => e.status === "no-link").length,
};
console.log(JSON.stringify(summary, null, 2));
for (const e of report.entries) {
  console.log(`${e.status}\t${e.shell} → ${e.target ?? "-"}${e.note ? `\t(${e.note})` : ""}`);
}
