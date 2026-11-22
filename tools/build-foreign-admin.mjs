// 构建外国二级/三级行政区离线包（G4）：geoBoundaries gbOpen → data/world-admin2/<ISO>.json
//
//  数据源：geoBoundaries（CC BY 4.0，逐国元数据里会写明许可）。
//  运行时 Obsidian 连不上 geoBoundaries（2026-10-24 实测），所以数据由本工具
//  在开发机下载、抽稀、写盘；插件只读本地包，不联网。
//
//  用法：
//    node tools/build-foreign-admin.mjs --catalog
//    node tools/build-foreign-admin.mjs --iso VNM
//    node tools/build-foreign-admin.mjs --countries FRA,DEU,JPN --level ADM2
//    node tools/build-foreign-admin.mjs --continent Europe --eps 0.003
//    node tools/build-foreign-admin.mjs --all --finest --eps 0.003
//
//  产出：
//    data/world-admin2/<ISO>.json      Fangyu 数据包（WGS84 环）
//    data/world-admin2/index.json      { "<NE 国名>": "<ISO>" }
//    data/world-admin2/catalog.json    ISO → NE 国名 + 单元数
//    data/world-admin2/manifest.json   已构建包的数量/体积统计
//
//  **许可**：geoBoundaries 逐国许可不同（多数 CC BY 4.0 / PDDL），包内保留
//  source/license；公开分发时按来源署名。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const API = "https://www.geoboundaries.org/api/current/gbOpen";
const NE_PATH = "data/world-outline-10m.json";
/** 下载缓存（库外，可重复构建/断点续跑） */
const CACHE_DIR = path.join(os.tmpdir(), "fangyu-gb-cache");

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const OUT_DIR = argOf("--out", "data/world-admin2");
const CATALOG = path.join(OUT_DIR, "catalog.json");
const INDEX = path.join(OUT_DIR, "index.json");
const MANIFEST = path.join(OUT_DIR, "manifest.json");
/** 中国已有内置区划包；台湾目前不并入外国包 */
const EXCLUDE = new Set(["CHN", "TWN"]);
const EPS = Number(argOf("--eps", "0.005"));
const LEVEL = String(argOf("--level", "ADM2")).toUpperCase();
const CONCURRENCY = 4;
const FORCE = args.includes("--force");

/** geoBoundaries 国名与 Natural Earth 的差异（23 个；其余 157 个同名） */
const ALIAS = {
  BIH: "Bosnia and Herz.",
  BOL: "Bolivia",
  BRN: "Brunei",
  CAF: "Central African Rep.",
  COD: "Dem. Rep. Congo",
  DOM: "Dominican Rep.",
  FSM: "Micronesia",
  GNQ: "Eq. Guinea",
  IRN: "Iran",
  KOR: "South Korea",
  LAO: "Laos",
  MNP: "N. Mariana Is.",
  PRK: "North Korea",
  PSE: "Palestine",
  RUS: "Russia",
  SLB: "Solomon Is.",
  SSD: "S. Sudan",
  STP: "São Tomé and Principe",
  SWZ: "eSwatini",
  SYR: "Syria",
  TZA: "Tanzania",
  VEN: "Venezuela",
  VNM: "Vietnam",
};

const round = (n, d = 3) => {
  const m = 10 ** d;
  return Math.round(n * m) / m;
};

/** 迭代式 RDP（与 build-china-admin 同一套） */
function rdp(points, eps) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const eps2 = eps * eps;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop();
    if (j <= i + 1) continue;
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let best = -1;
    let bestD = 0;
    for (let k = i + 1; k < j; k++) {
      const [px, py] = points[k];
      let d2;
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        let t = ((px - ax) * dx + (py - ay) * dy) / len2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        d2 = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (d2 > bestD) {
        bestD = d2;
        best = k;
      }
    }
    if (bestD > eps2) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

function ringsOf(geom, eps) {
  const out = [];
  const push = (ring) => {
    if (!Array.isArray(ring) || ring.length < 4) return;
    const pts = ring.map((p) => [Number(p[0]), Number(p[1])]);
    const simp = rdp(pts, eps);
    if (simp.length < 4) return;
    const flat = [];
    for (const [x, y] of simp) flat.push(round(x), round(y));
    if (flat.length >= 8) out.push(flat);
  };
  if (!geom) return out;
  if (geom.type === "Polygon") (geom.coordinates || []).forEach(push);
  else if (geom.type === "MultiPolygon") {
    for (const poly of geom.coordinates || []) for (const ring of poly) push(ring);
  }
  return out;
}

function boxOf(rings) {
  let minX = 999, maxX = -999, minY = 999, maxY = -999;
  for (const r of rings) {
    for (let i = 0; i < r.length; i += 2) {
      minX = Math.min(minX, r[i]);
      maxX = Math.max(maxX, r[i]);
      minY = Math.min(minY, r[i + 1]);
      maxY = Math.max(maxY, r[i + 1]);
    }
  }
  return [minX, minY, maxX, maxY];
}

const nameOf = (p) => {
  const names = [p.NAME_1, p.NAME_2, p.NAME_3, p.NAME_4].filter(Boolean);
  return {
    n: String(names[names.length - 1] || p.shapeName || p.name || "").trim(),
    p: String(names[names.length - 2] || "").trim(),
  };
};

/** GitHub raw 抖动时的镜像：同一 commit 的 jsDelivr 地址 */
function mirrorOf(url) {
  const m = /^https:\/\/github\.com\/wmgeolab\/geoBoundaries\/raw\/([^/]+)\/(.+)$/.exec(url);
  return m ? `https://cdn.jsdelivr.net/gh/wmgeolab/geoBoundaries@${m[1]}/${m[2]}` : "";
}

/** 部分 release 文件是 Git LFS 指针，真实内容要走 media.githubusercontent.com */
function mediaOf(url) {
  const m = /^https:\/\/github\.com\/wmgeolab\/geoBoundaries\/raw\/([^/]+)\/(.+)$/.exec(url);
  return m ? `https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/${m[1]}/${m[2]}` : "";
}

const cacheFile = (url) => path.join(CACHE_DIR, `${crypto.createHash("sha1").update(url).digest("hex")}.json`);

async function fetchText(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30000);
  try {
    const res = await fetch(url, {
      signal: ctl.signal,
      headers: { "user-agent": "fangyu/0.6 build-foreign-admin" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, tries = 3) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const cf = cacheFile(url);
  if (!FORCE && fs.existsSync(cf)) {
    try {
      return JSON.parse(fs.readFileSync(cf, "utf8"));
    } catch {
      /* 坏缓存重下 */
    }
  }
  const urls = [...new Set([url, mediaOf(url), mirrorOf(url), mediaOf(mirrorOf(url))].filter(Boolean))];
  let lastErr;
  for (let i = 0; i < tries; i++) {
    for (const u of urls) {
      try {
        const text = await fetchText(u);
        if (text.startsWith("version https://git-lfs")) throw new Error("Git LFS pointer");
        const doc = JSON.parse(text);
        fs.writeFileSync(cf, text);
        return doc;
      } catch (e) {
        lastErr = e;
      }
    }
    await new Promise((r) => setTimeout(r, 1200 * (i + 1)));
  }
  throw lastErr;
}

async function pool(items, n, worker) {
  let i = 0;
  const runners = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      await worker(items[k], k);
    }
  });
  await Promise.all(runners);
}

function neNames() {
  const d = JSON.parse(fs.readFileSync(NE_PATH, "utf8"));
  return new Set((d.countries || []).map((c) => c.n));
}

/** NE 一级区数量：用来判断 ADM2 是否已经和一级区重复（法国 96 省 ≈ 101） */
function admin1Counts() {
  const d = JSON.parse(fs.readFileSync("data/world-admin1.json", "utf8"));
  return new Map((d.countries || []).map((c) => [c.n, (c.a || []).length]));
}

function neNameFor(iso, gbName, ne) {
  if (ne.has(gbName)) return gbName;
  if (ALIAS[iso]) return ALIAS[iso];
  return "";
}

function readIndex() {
  try {
    return JSON.parse(fs.readFileSync(INDEX, "utf8"));
  } catch {
    return {};
  }
}

function writeIndex(idx) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(INDEX, JSON.stringify(idx, null, 1));
}

function writePack(doc) {
  const target = path.join(OUT_DIR, `${doc.iso}.json`);
  fs.writeFileSync(target, JSON.stringify(doc));
  const bytes = fs.statSync(target).size;
  const pts = doc.units.reduce((n, u) => n + u.rings.reduce((m, r) => m + r.length / 2, 0), 0);
  console.log(`${doc.iso} ${doc.country}: ${doc.units.length} 单元 / ${pts} 点 → ${target} (${(bytes / 1024).toFixed(0)}KB)`);
  return { bytes, pts };
}

function packOf(meta, gj, eps, level) {
  const feats = gj.features || [];
  const units = [];
  for (const f of feats) {
    const rings = ringsOf(f.geometry, eps);
    if (!rings.length) continue;
    const nm = nameOf(f.properties || {});
    units.push({ n: nm.n, p: nm.p, b: boxOf(rings).map((x) => round(x)), rings });
  }
  if (!units.length) throw new Error(`${meta.boundaryISO} 没有可用要素`);
  return {
    format: "fangyu-admin2/1",
    iso: meta.boundaryISO,
    country: "",
    level: level === "ADM3" ? 3 : 2,
    source: "geoBoundaries gbOpen (simplified)",
    license: meta.boundaryLicense || "见 geoBoundaries 元数据",
    generated: new Date().toISOString().slice(0, 10),
    units,
  };
}

async function buildCountry(iso, ne, level) {
  const target = path.join(OUT_DIR, `${iso}.json`);
  if (!FORCE && fs.existsSync(target)) {
    const doc = JSON.parse(fs.readFileSync(target, "utf8"));
    const bytes = fs.statSync(target).size;
    const idx = readIndex();
    for (const [k, v] of Object.entries(idx)) if (v === iso) delete idx[k];
    idx[doc.country || neNameFor(iso, doc.country || "", ne) || iso] = iso;
    writeIndex(idx);
    console.log(`${iso} ${doc.country}: 已存在，跳过（${(bytes / 1024).toFixed(0)}KB）`);
    return { iso, name: doc.country, bytes, pts: 0 };
  }
  const meta = await fetchJson(`${API}/${iso}/${level}/`);
  const gj = await fetchJson(meta.simplifiedGeometryGeoJSON);
  const doc = packOf(meta, gj, EPS, level);
  const name = neNameFor(iso, meta.boundaryName, ne) || meta.boundaryName;
  doc.country = name;
  const stat = writePack(doc);
  const idx = readIndex();
  for (const [k, v] of Object.entries(idx)) if (v === iso) delete idx[k];
  idx[name] = iso;
  writeIndex(idx);
  return { iso, name, ...stat };
}

/** 扫描目录里所有国家包，写 manifest（设置页只读统计用；不读 80MB 包） */
function writeManifest() {
  const files = fs.readdirSync(OUT_DIR).filter((f) => /^[A-Z]{2,4}\.json$/.test(f));
  const countries = [];
  let totalBytes = 0;
  let totalUnits = 0;
  for (const f of files) {
    const p = path.join(OUT_DIR, f);
    try {
      const d = JSON.parse(fs.readFileSync(p, "utf8"));
      const bytes = fs.statSync(p).size;
      countries.push({ i: d.iso, n: d.country || d.iso, level: d.level, units: d.units?.length ?? 0, bytes });
      totalBytes += bytes;
      totalUnits += d.units?.length ?? 0;
    } catch {
      /* 坏包跳过，由构建日志定位 */
    }
  }
  countries.sort((a, b) => a.n.localeCompare(b.n));
  // 并发构建时逐国写 index 会互相覆盖；最后按实际包重建一次
  const idx = {};
  for (const c of countries) idx[c.n] = c.i;
  fs.writeFileSync(INDEX, JSON.stringify(idx, null, 1));
  const doc = {
    format: "fangyu-admin2-manifest/1",
    generated: new Date().toISOString().slice(0, 10),
    countries: countries.length,
    totalUnits,
    totalBytes,
    packs: countries,
  };
  fs.writeFileSync(MANIFEST, JSON.stringify(doc, null, 1));
  console.log(`manifest: ${countries.length} 国 / ${totalUnits} 单元 / ${(totalBytes / 1024 / 1024).toFixed(2)}MB`);
}

async function buildCatalog() {
  const ne = neNames();
  const byIso = new Map();
  for (const level of ["ADM2", "ADM3"]) {
    const list = await fetchJson(`${API}/ALL/${level}/`);
    console.log(`${level}: ${list.length} 国`);
    for (const e of list) {
      const iso = e.boundaryISO;
      if (!iso) continue;
      const hit = byIso.get(iso) || { i: iso, n: "", c: "", a2: 0, a3: 0 };
      if (!hit.n) {
        const mapped = neNameFor(iso, e.boundaryName, ne);
        if (!mapped) console.warn(`  未匹配 NE 国名：${iso} ${e.boundaryName}`);
        hit.n = mapped || e.boundaryName;
      }
      hit.c = e.Continent || hit.c || "";
      if (level === "ADM2") hit.a2 = Number(e.admUnitCount) || 0;
      else hit.a3 = Number(e.admUnitCount) || 0;
      byIso.set(iso, hit);
    }
  }
  const countries = [...byIso.values()].sort((a, b) => a.n.localeCompare(b.n));
  const doc = {
    format: "fangyu-admin2-catalog/1",
    source: "geoBoundaries gbOpen",
    license: "逐国许可不同，多数 CC BY 4.0 / PDDL；分发时按来源保留署名",
    generated: new Date().toISOString().slice(0, 10),
    countries,
  };
  fs.writeFileSync(CATALOG, JSON.stringify(doc));
  const matched = countries.filter((c) => ne.has(c.n)).length;
  console.log(`catalog: ${countries.length} 国（NE 匹配 ${matched}）→ ${CATALOG} (${(fs.statSync(CATALOG).size / 1024).toFixed(0)}KB)`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  if (args.includes("--catalog")) {
    await buildCatalog();
    return;
  }
  const ne = neNames();
  const fin = args.includes("--finest");
  const all = args.includes("--all") || fin;
  const one = argOf("--iso", "");
  const many = argOf("--countries", "");
  const continent = argOf("--continent", "");
  const catPath = fs.existsSync(CATALOG) ? CATALOG : "data/world-admin2/catalog.json";
  const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
  const byIso = new Map(cat.countries.map((c) => [c.i, c]));
  const a1Counts = admin1Counts();
  /** 比现有 NE 一级区再细一档：ADM2 与一级区重复、且 ADM3 没有爆量时用 ADM3（法国等） */
  const levelFor = (iso) => {
    if (!fin) return LEVEL;
    const c = byIso.get(iso);
    const a2 = c?.a2 ?? 0;
    const a3 = c?.a3 ?? 0;
    const a1 = a1Counts.get(c?.n ?? "") ?? 0;
    if (a3 <= 0) return "ADM2";
    if (a2 <= 0) return "ADM3";
    return a1 > 0 && a2 >= a1 * 0.8 && a3 <= a2 * 4 ? "ADM3" : "ADM2";
  };
  let jobs = [];
  if (all || continent) {
    jobs = cat.countries
      .filter((c) => !EXCLUDE.has(c.i))
      .filter((c) => (fin ? c.a2 > 0 || c.a3 > 0 : (LEVEL === "ADM3" ? c.a3 : c.a2) > 0))
      .filter((c) => !continent || (c.c || "").toLowerCase() === continent.toLowerCase())
      .map((c) => ({ iso: c.i, level: levelFor(c.i) }));
  }
  if (one) jobs = [{ iso: one, level: levelFor(one) }];
  else if (many) jobs = many.split(",").map((s) => s.trim()).filter(Boolean).map((iso) => ({ iso, level: levelFor(iso) }));
  if (!jobs.length) {
    console.log("用法：--iso VNM | --countries FRA,DEU | --continent Europe | --all --finest | --catalog");
    process.exit(1);
  }
  console.log(`构建 ${jobs.length} 国 / ${fin ? "比一级区更细一档（法国等用 ADM3，其余 ADM2）" : LEVEL} / eps ${EPS}`);
  const rows = [];
  await pool(jobs, CONCURRENCY, async (job) => {
    try {
      rows.push(await buildCountry(job.iso, ne, job.level));
    } catch (e) {
      console.warn(`  ${job.iso} 失败：${e.message}`);
    }
  });
  const bytes = rows.reduce((n, r) => n + r.bytes, 0);
  console.log(`完成 ${rows.length}/${jobs.length} 国，合计 ${(bytes / 1024 / 1024).toFixed(2)}MB`);
  writeManifest();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
